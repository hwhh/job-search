// Classifies job emails with the configured "parse" model: every email not yet at v: 2 (new mail, and once, mail
// classified under the old types). LinkedIn job-alert roles become suggestions; everything else is kept on the email.
// A re-parse writes only the classification fields (and a legacy Done as dismissed): never roleId, replied,
// dismissed-already, messageId or a status.
import { createHash } from "node:crypto"
import * as db from "../server/db.mjs"
import { keep } from "./fit.mjs"
import { CANCEL, LINKEDIN, cancelTitle, eventTitle, sameCompany, sameParty, topic } from "./keys.mjs"
import { askJson, config, modelName } from "./llm.mjs"
import { decide, isJobAlert } from "./rules.mjs"

const TYPES = ["lead", "application", "interview_request", "interview_booked", "interview_cancelled", "assessment", "rejection", "offer", "recruiter_message", "not_job"]
const BATCH = 8
const sponsors = new Map(config.companies.map((c) => [c.name.toLowerCase(), c.sponsor]))
const { roles: seeking, places } = config.profile
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
// Local days, as graph.mjs reads them: an evening email in New York is already tomorrow in UTC.
const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
const weekday = (iso) => DAYS[new Date(iso).getDay()]

const prompt = (emails) => `Classify each job-search email below for a job seeker looking for ${seeking || "software engineering roles"}${places.length ? ` in ${places[0]}` : ""}. Reply with ONLY a JSON array, one object per email, in the same order:
{"id": "<the email id>", "type": one of ${[...TYPES, "job_alert"].map((t) => `"${t}"`).join(", ")}, "company": "hiring company or null", "role": "job title or null", "date": "YYYY-MM-DD of any interview, deadline or event mentioned, else null", "at": "ISO 8601 date-time with the UTC offset of the time zone the email states, e.g. 2026-12-17T10:00-05:00 for 10am ET in December; with no stated zone, the offset of the sender's likely zone; null if no time is given", "reschedule": "true only when the email moves an already booked interview to a new time, else false", "summary": "one plain sentence, max 140 characters, saying what happened and what (if anything) to do", "sender_type": "in-house if the sender works for the hiring company or its job site, agency if they recruit for other companies, else null", "opportunities": [each role a recruiter pitches: {"company": "hiring company, or null when undisclosed", "client_hint": "what the email says about an undisclosed client, else empty", "role": "job title"}], "jobs": [only for job_alert: {"title": "...", "company": "...", "location": "...", "url": "https://... job link exactly as written in the email"}]}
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
const opportunities = (list) => (Array.isArray(list) ? list : []).filter((o) => o && typeof o === "object").slice(0, 10)
  .map((o) => ({ company: clamp(o.company, 120), client_hint: clamp(o.client_hint, 160) ?? "", role: clamp(o.role, 160) ?? "" }))

// Deterministic backstops, run after the model.
const LINKEDIN_MESSAGE = /messaged you|sent you a (new )?message|inmail|waiting for your response/i
// A "Canceled:" subject is an interview cancellation only when it names an interview we hold, or says so; a
// cancelled team lunch from a work address stays not_job.
const INTERVIEW_WORDS = /interview|phone screen|screening|technical screen|call with|onsite|recruit/i
const isInterviewCancel = (e) => CANCEL.test(topic(e.subject)) && (INTERVIEW_WORDS.test(e.subject) || db.all("emails").some((x) => ["interview_booked", "interview_request"].includes(x.type) && x.received < e.received && sameParty(x.from, e.from) && eventTitle(x.subject) === cancelTitle(e.subject)))
function settleType(e, type) {
  if (isInterviewCancel(e)) return "interview_cancelled"
  if (LINKEDIN.test(e.from) && LINKEDIN_MESSAGE.test(e.subject ?? "") && (type === "not_job" || type === "lead")) return "recruiter_message"
  return type
}
// The event's instant, as the model gives it with an explicit UTC offset ("2026-12-17T10:00-05:00"), stored as a UTC
// ISO string in `at`; readers derive the local day and time from it, so moving time zones moves nothing stored. `date`
// is its local day now, and the model's own date when there is no valid instant.
const AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/
function settleAt(at, date) {
  const t = typeof at === "string" && AT.test(at) && realDay(at.slice(0, 10)) ? Date.parse(at) : NaN
  return Number.isNaN(t) ? { date, at: null } : { date: dayKey(new Date(t)), at: new Date(t).toISOString() }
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

// Writes one classification. Rules have the final say over the model on application type, company and interview time; the model's
// answer fills the rest.
function save(e, r, model) {
  const rule = decide(e) ?? {}
  const type = rule.type ?? settleType(e, r.type)
  // The subject's name can be shorter than the company's ("Shield" for "Shield AI"): then the model's stands.
  const company = rule.company && !sameCompany(r.company, rule.company) ? rule.company : clamp(r.company, 120)
  const summary = clamp(r.summary, 200) ?? ""
  // Alert roles are added once per alert; mail that was not an alert before counts as a new one (the id dedupes).
  const alert = type === "job_alert" && (e.type !== "job_alert" || e.jobsAdded === undefined)
  const added = alert ? addAlertJobs(r.jobs, e.received) : 0
  roles += added
  db.patch("emails", e.id, {
    ...(e.status === "unparsed" ? { status: HIDDEN.has(type) || e.backfill ? "done" : "new" } : {}),
    ...(legacyDone(e) ? { dismissed: true } : {}),
    ...(alert || e.jobsAdded === undefined ? { jobsAdded: added } : {}),
    type, reschedule: r.reschedule === true, company, role: clamp(r.role, 160),
    ...settleAt(rule.at ?? r.at, realDay(r.date)), summary,
    sender_type: ["in-house", "agency"].includes(r.sender_type) ? r.sender_type : null, opportunities: opportunities(r.opportunities),
    model, v: 2,
  })
  parsed++
}

// LinkedIn's job-alert digests never yield a role and are not worth a model call.
const alerts = pending.filter(isJobAlert)
for (const e of alerts) save(e, { type: "job_alert", summary: "LinkedIn job alert", jobs: [] }, "rules")
const todo = pending.filter((e) => !isJobAlert(e))
for (let i = 0; i < todo.length; i += BATCH) {
  const batch = todo.slice(i, i + BATCH)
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
    save(e, { ...r, jobs }, modelName("parse"))
  }
}
console.log(`parse: ${parsed}/${pending.length} emails classified, ${roles} LinkedIn roles added`)
