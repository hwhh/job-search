// Classifies job emails with the configured "parse" model: every email not yet at v: 2 (new mail, and once, mail
// classified under the old types). LinkedIn job-alert roles become suggestions; everything else is kept on the email.
// A re-parse writes only the classification fields (and a legacy Done as dismissed): never roleId, replied,
// dismissed-already, messageId or a status.
import { createHash } from "node:crypto"
import * as db from "../server/db.mjs"
import { keep } from "./fit.mjs"
import { CANCEL, cancelTitle, eventTitle, sameParty, topic } from "./keys.mjs"
import { askJson, config, modelName } from "./llm.mjs"

const TYPES = ["lead", "application", "interview_request", "interview_booked", "interview_cancelled", "assessment", "rejection", "offer", "recruiter_message", "not_job"]
const BATCH = 8
const sponsors = new Map(config.companies.map((c) => [c.name.toLowerCase(), c.sponsor]))
const { roles: seeking, places } = config.profile
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
// Local days, as graph.mjs reads them: an evening email in New York is already tomorrow in UTC.
const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
const weekday = (iso) => DAYS[new Date(iso).getDay()]

const prompt = (emails) => `Classify each job-search email below for a job seeker looking for ${seeking || "software engineering roles"}${places.length ? ` in ${places[0]}` : ""}. Reply with ONLY a JSON array, one object per email, in the same order:
{"id": "<the email id>", "type": one of ${[...TYPES, "job_alert"].map((t) => `"${t}"`).join(", ")}, "company": "hiring company or null", "role": "job title or null", "date": "YYYY-MM-DD of any interview, deadline or event mentioned, else null", "time": "HH:MM, 24 hour, of that event exactly as written in the email, else null", "reschedule": "true only when the email moves an already booked interview to a new time, else false", "summary": "one plain sentence, max 140 characters, saying what happened and what (if anything) to do", "sender_type": "in-house if the sender works for the hiring company or its job site, agency if they recruit for other companies, else null", "opportunities": [each role a recruiter pitches: {"company": "hiring company, or null when undisclosed", "client_hint": "what the email says about an undisclosed client, else empty", "role": "job title"}], "jobs": [only for job_alert: {"title": "...", "company": "...", "location": "...", "url": "https://... job link exactly as written in the email"}]}
Types: lead = a new, specific opportunity from a recruiter or company; application = confirmation that your application was received; interview_request = a request to schedule or reschedule an interview, or one proposing time slots; interview_booked = a confirmed interview or call with a time; interview_cancelled = a cancelled interview; assessment = a take-home, coding test or similar; rejection; offer; recruiter_message = a person writing about a role you discussed, or replying; job_alert = a digest of job listings; not_job = everything else, such as rental applications, shopping, fitness, newsletters and mail from a former employer.
Each email's Date line ends with the weekday it was received. Use only facts in the email. Never invent links, dates or companies.

${emails.map((e) => `=== EMAIL id=${e.id}\nFrom: ${e.fromName} <${e.from}>\nDate: ${e.received} (${weekday(e.received)})\nSubject: ${e.subject}\n\n${e.body.slice(0, 5000)}`).join("\n\n")}`

const jobId = (url) => url.match(/jobs\/view\/(\d+)/)?.[1] ?? createHash("sha1").update(url).digest("hex").slice(0, 16)

function addAlertJobs(jobs, received) {
  let n = 0
  for (const j of jobs ?? []) {
    // Same title and location rules as the board scan; match.mjs scores it on the next scan.
    if (!/^https:\/\//.test(j?.url ?? "") || !j.title || !keep({ title: j.title, location: j.location ?? "" })) continue
    const id = `li-${jobId(j.url)}`
    if (db.get("suggestions", id)) continue
    db.set("suggestions", id, {
      company: j.company ?? "", title: j.title, location: (j.location ?? "").slice(0, 120), url: j.url.split("?")[0],
      sponsor: sponsors.get((j.company ?? "").toLowerCase()) ?? "", source: "linkedin email",
      firstSeen: Date.parse(received) || Date.now(), status: "new",
    })
    n++
  }
  return n
}

// The model's output is untrusted: anything that is not the right shape becomes null, strings are clamped.
const clamp = (v, n) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : null)
const realDay = (s) => {
  const t = typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) ? Date.parse(`${s}T00:00Z`) : NaN
  return !Number.isNaN(t) && new Date(t).toISOString().startsWith(s) ? s : null
}
const realTime = (s) => (typeof s === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(s) ? s : null)
const opportunities = (list) => (Array.isArray(list) ? list : []).filter((o) => o && typeof o === "object").slice(0, 10)
  .map((o) => ({ company: clamp(o.company, 120), client_hint: clamp(o.client_hint, 160) ?? "", role: clamp(o.role, 160) ?? "" }))

// Deterministic backstops, run after the model.
const LINKEDIN = /@(?:[a-z0-9-]+\.)*linkedin\.com$/i
const LINKEDIN_MESSAGE = /messaged you|sent you a (new )?message|inmail|waiting for your response/i
// Ambiguity can block a correction but never drive one: Mon, Sat and Sun (also names and words: "Sun Life") count as
// weekdays named, but only a full name or Tue, Tues, Wed, Thu, Thur, Thurs, Fri can say which day to correct to.
const WEEKDAY = /\b(?:(mon|tues|wednes|thurs|fri|satur|sun)day|(tue|tues|wed|thu|thur|thurs|fri)|(mon|sat|sun))\b/gi
// A "Canceled:" subject is an interview cancellation only when it names an interview we hold, or says so; a
// cancelled team lunch from a work address stays not_job.
const INTERVIEW_WORDS = /interview|phone screen|screening|technical screen|call with|onsite|recruit/i
const isInterviewCancel = (e) => CANCEL.test(topic(e.subject)) && (INTERVIEW_WORDS.test(e.subject) || db.all("emails").some((x) => ["interview_booked", "interview_request"].includes(x.type) && x.received < e.received && sameParty(x.from, e.from) && eventTitle(x.subject) === cancelTitle(e.subject)))
function settleType(e, type) {
  if (isInterviewCancel(e)) return "interview_cancelled"
  if (LINKEDIN.test(e.from) && LINKEDIN_MESSAGE.test(e.subject ?? "") && (type === "not_job" || type === "lead")) return "recruiter_message"
  return type
}
// A subject or summary that names a weekday ("Thu 10:00am") fixes a date on another weekday: the next such weekday on
// or after the local day the email arrived. Not when the text also names a day of the month ("Friday, December 18"):
// then the model's date is the one the email gives.
const MONTH = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?"
const DAY_OF_MONTH = new RegExp(`\\b(?:${MONTH})\\.?\\s+\\d{1,2}\\b|\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?:${MONTH})\\b|\\b\\d{1,2}/\\d{1,2}\\b|\\b\\d{1,2}(?:st|nd|rd|th)\\b|\\b\\d{4}-\\d{2}-\\d{2}\\b`, "i")
function settleDate(date, e, summary, reschedule) {
  const text = `${e.subject} ${summary}`
  // Exactly one weekday is named ("Thu 10:00am"): "from Monday to Wednesday" or a reschedule says more than one.
  const tokens = [...text.matchAll(WEEKDAY)]
  const named = new Set(tokens.map((m) => (m[1] ?? m[2] ?? m[3]).slice(0, 3).toLowerCase()))
  const received = new Date(e.received)
  if (!date || reschedule || named.size !== 1 || !tokens.some((m) => m[1] || m[2]) || DAY_OF_MONTH.test(text) || Number.isNaN(received.getTime())) return date
  const want = DAYS.findIndex((d) => d.toLowerCase() === [...named][0])
  const [y, m, d] = date.split("-").map(Number)
  if (new Date(y, m - 1, d).getDay() === want) return date
  const day = new Date(received.getFullYear(), received.getMonth(), received.getDate())
  day.setDate(day.getDate() + ((want - day.getDay() + 7) % 7))
  return dayKey(day)
}

// An alert's jobs: the entries that are objects with a text title and url (digests often link no single job). Anything
// that is not a list is malformed: null here, so the email is left to retry.
const jobList = (jobs) => jobs == null ? [] : !Array.isArray(jobs) ? null
  : jobs.filter((j) => j && typeof j === "object" && !Array.isArray(j) && typeof j.title === "string" && typeof j.url === "string" && ["company", "location"].every((k) => j[k] == null || typeof j[k] === "string"))

// Before v2 a user's "Done" was status done on mail link.mjs had not folded; from here that is dismissed.
const legacyDone = (e) => e.status === "done" && !e.foldedInto && !e.backfill && !["job_alert", "other"].includes(e.type) && !(e.type === "application_received" && e.roleId)
// Mail that needs no reading: a new email of these types, or from the backfill, starts out done.
const HIDDEN = new Set(["job_alert", "not_job", "interview_cancelled"])

// Every email that is not v2 yet: new mail, and the one-off re-parse of mail classified under the old types.
const lookbackMs = config.mail.lookbackDays * 864e5
const INTERVIEW_TYPES = ["interview_scheduled", "interview_booked", "interview_request"]
if (process.argv[2] === "--check") {
  // The cutover's restart condition: mail the model has not classified that still matters, whatever its status.
  const today = dayKey(new Date())
  const open = db.all("emails").filter((e) => e.v !== 2 && (Date.parse(e.received) >= Date.now() - lookbackMs || (INTERVIEW_TYPES.includes(e.type) && e.date >= today)))
  console.log(`parse: ${open.length} emails are not v2`)
  process.exit(open.length ? 1 : 0)
}

const pending = db.all("emails").filter((e) => e.v !== 2).sort((a, b) => a.received.localeCompare(b.received))
let parsed = 0, roles = 0
for (let i = 0; i < pending.length; i += BATCH) {
  const batch = pending.slice(i, i + BATCH)
  let results
  try {
    results = await askJson("parse", prompt(batch))
  } catch (e) {
    if (e.syscall?.startsWith("spawn")) throw e // the model command cannot start (missing, not executable): nothing can be classified
    console.error(`parse: warning: batch failed, will retry next run: ${e.message}`)
    continue
  }
  const byId = new Map((Array.isArray(results) ? results : []).filter((r) => r && typeof r === "object").map((r) => [r.id, r]))
  for (const e of batch) {
    const r = byId.get(e.id)
    if (!r) {
      console.error(`parse: warning: no answer for ${e.id}`)
      continue
    }
    if (!TYPES.includes(r.type) && r.type !== "job_alert") {
      console.error(`parse: warning: ${e.id}: unknown type ${JSON.stringify(r.type)}, left as it was`)
      continue
    }
    const jobs = r.type === "job_alert" ? jobList(r.jobs) : []
    if (!jobs) {
      console.error(`parse: warning: ${e.id}: malformed jobs list, left to retry`)
      continue
    }
    const type = settleType(e, r.type)
    const summary = clamp(r.summary, 200) ?? ""
    // Alert roles are added once per alert; mail that was not an alert before counts as a new one (the id dedupes).
    const alert = type === "job_alert" && (e.type !== "job_alert" || e.jobsAdded === undefined)
    const added = alert ? addAlertJobs(jobs, e.received) : 0
    roles += added
    db.patch("emails", e.id, {
      ...(e.status === "unparsed" ? { status: HIDDEN.has(type) || e.backfill ? "done" : "new" } : {}),
      ...(legacyDone(e) ? { dismissed: true } : {}),
      ...(alert || e.jobsAdded === undefined ? { jobsAdded: added } : {}),
      type, reschedule: r.reschedule === true, company: clamp(r.company, 120), role: clamp(r.role, 160),
      date: settleDate(realDay(r.date), e, summary, r.reschedule === true), time: realTime(r.time), summary,
      sender_type: ["in-house", "agency"].includes(r.sender_type) ? r.sender_type : null, opportunities: opportunities(r.opportunities),
      model: modelName("parse"), v: 2,
    })
    parsed++
  }
}
console.log(`parse: ${parsed}/${pending.length} emails classified, ${roles} LinkedIn roles added`)
