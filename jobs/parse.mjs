// Classifies unparsed job emails with the configured "parse" model. LinkedIn job-alert roles become
// suggestions; everything else is kept on the email for the dashboard's Inbox, where you act on it.
import { createHash } from "node:crypto"
import * as db from "../server/db.mjs"
import { keep } from "./fit.mjs"
import { askJson, config, modelName } from "./llm.mjs"

const TYPES = ["job_alert", "application_received", "rejection", "interview_request", "interview_scheduled", "assessment", "recruiter_outreach", "offer", "other"]
const BATCH = 8
const sponsors = new Map(config.companies.map((c) => [c.name.toLowerCase(), c.sponsor]))
const { roles: seeking, places } = config.profile

const prompt = (emails) => `Classify each job-search email below for a job seeker looking for ${seeking || "software engineering roles"}${places.length ? ` in ${places[0]}` : ""}. Reply with ONLY a JSON array, one object per email, in the same order:
{"id": "<the email id>", "type": one of ${TYPES.map((t) => `"${t}"`).join(", ")}, "company": "hiring company or null", "role": "job title or null", "date": "YYYY-MM-DD of any interview, deadline or event mentioned, else null", "summary": "one plain sentence, max 140 characters, saying what happened and what (if anything) to do", "jobs": [only for job_alert: {"title": "...", "company": "...", "location": "...", "url": "https://... job link exactly as written in the email"}]}
Use only facts in the email. Never invent links, dates or companies.

${emails.map((e) => `=== EMAIL id=${e.id}\nFrom: ${e.fromName} <${e.from}>\nDate: ${e.received}\nSubject: ${e.subject}\n\n${e.body.slice(0, 5000)}`).join("\n\n")}`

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

const pending = db.all("emails").filter((e) => e.status === "unparsed").sort((a, b) => a.received.localeCompare(b.received))
let parsed = 0, roles = 0
for (let i = 0; i < pending.length; i += BATCH) {
  const batch = pending.slice(i, i + BATCH)
  let results
  try {
    results = await askJson("parse", prompt(batch))
  } catch (e) {
    console.error(`parse: batch failed, will retry next run: ${e.message}`)
    process.exitCode = 1
    continue
  }
  const byId = new Map((Array.isArray(results) ? results : []).map((r) => [r.id, r]))
  for (const e of batch) {
    const r = byId.get(e.id)
    if (!r || !TYPES.includes(r.type)) continue
    const added = r.type === "job_alert" ? addAlertJobs(r.jobs, e.received) : 0
    roles += added
    db.patch("emails", e.id, {
      // Mail older than the normal sync window (from the backfill) is history: it updates cards, not the Inbox.
      status: r.type === "job_alert" || r.type === "other" || e.backfill ? "done" : "new",
      type: r.type, company: r.company ?? null, role: r.role ?? null,
      date: /^\d{4}-\d{2}-\d{2}$/.test(r.date ?? "") ? r.date : null,
      summary: String(r.summary ?? "").slice(0, 200), jobsAdded: added, model: modelName("parse"),
    })
    parsed++
  }
}
console.log(`parse: ${parsed}/${pending.length} emails classified, ${roles} LinkedIn roles added`)
