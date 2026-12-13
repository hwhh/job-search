// End to end through the real parse job (and mail and link, as sync.mjs runs them) with only the model CLI and the
// Mail app faked: the v2 categories, the cutover of stored mail, the backstops and bad model output.
import assert from "node:assert/strict"
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { fixture, workspace } from "./workspace.mjs"

const NEW_ENUM = ["lead", "application", "interview_request", "interview_booked", "interview_cancelled", "assessment", "rejection", "offer", "recruiter_message", "not_job"]
const calls = (dir) => readFileSync(join(dir, "model-calls.log"), "utf8").trim().split("\n").length
const mail = (subject, more = {}) => ({ subject, from: "sam@northvale.example", fromName: "Sam Ortiz", received: "2026-12-01T10:00:00.000Z", body: "Hello.", status: "unparsed", ...more })
const byId = (rows) => Object.fromEntries(rows.map((e) => [e.id, e]))

test("parse re-classifies v1 mail once into the new enum and touches nothing else", () => {
  const { dir, put, rows, run, runFails } = workspace("mail-messages.json", { TZ: "UTC" })
  put("roles", "r-1", { company: "Larkspur Labs", title: "Staff Engineer", stage: "applied" })
  const recent = new Date(Date.now() - 864e5).toISOString()
  const v1 = (subject, type, more = {}) => mail(subject, { type, company: "Old Co", status: "new", received: recent, ...more })
  put("emails", "m1", v1("Role at Larkspur Labs", "recruiter_outreach", { roleId: "r-1", replied: true, messageId: "<m1@northvale.example>", jobsAdded: 0 }))
  put("emails", "m2", v1("Weekend plans", "other", { status: "done", jobsAdded: 0 }))
  put("emails", "m3", v1("Interview booked: Larkspur Labs", "interview_scheduled", { status: "done", jobsAdded: 0 })) // the user's old Done
  put("emails", "m4", v1("Thanks for applying to Larkspur Labs", "application_received", { status: "done", roleId: "r-1", jobsAdded: 0 }))
  put("emails", "m5", v1("Role at Larkspur Labs", "recruiter_outreach", { status: "done", foldedInto: "m1", jobsAdded: 0 }))
  put("emails", "m6", v1("Interview booked: Larkspur Labs", "interview_scheduled", { status: "done", backfill: true, jobsAdded: 0 }))
  put("emails", "m7", v1("Role at Larkspur Labs", "recruiter_outreach", { dismissed: true, jobsAdded: 0 }))
  put("emails", "m8", v1("The model skips this one", "recruiter_outreach", { jobsAdded: 0 }))
  put("emails", "m9", v1("Alert: Platform jobs", "job_alert", { status: "done", jobsAdded: 1 }))
  const before = byId(rows("emails"))

  assert.equal(runFails("parse").status, 0, "a partial parse still exits 0")
  const check = runFails("parse", "--check")
  assert.equal(check.status, 1, "but the restart check reports the email the model skipped")
  const after = byId(rows("emails"))
  assert.equal(Object.keys(after).length, 9, "no email lost or added")
  assert.equal(rows("suggestions").length, 0, "re-parsing an alert adds no suggestion again")
  for (const [id, e] of Object.entries(after)) {
    if (id === "m8") {
      assert.equal(e.v, undefined, "the skipped email stays non-v2")
      assert.equal(e.type, "recruiter_outreach")
      continue
    }
    assert.equal(e.v, 2, id)
    assert.ok([...NEW_ENUM, "job_alert"].includes(e.type), `${id}: ${e.type}`)
    for (const k of ["roleId", "replied", "messageId", "status", "foldedInto", "backfill", "received", "subject"]) assert.equal(e[k], before[id][k], `${id}.${k} untouched`)
  }
  assert.deepEqual(Object.values(after).filter((e) => e.dismissed).map((e) => e.id), ["m3", "m7"], "only the user's legacy Done becomes dismissed, and an earlier dismissal stays")
  assert.deepEqual([after.m1.type, after.m2.type, after.m3.type, after.m4.type, after.m9.type], ["lead", "not_job", "interview_booked", "application", "job_alert"])
  assert.deepEqual([after.m1.sender_type, after.m1.opportunities.length, after.m3.at, after.m3.date], ["agency", 2, "2026-12-18T14:30:00.000Z", "2026-12-18"])

  put("emails", "m8", { ...after.m8, v: 2 }) // classified by hand: the restart check is clean, and a second run asks nothing
  const asked = calls(dir)
  assert.equal(runFails("parse", "--check").status, 0, "the restart check is clean")
  assert.equal(runFails("parse").status, 0)
  assert.equal(calls(dir), asked, "a second run makes no model call")
  assert.deepEqual(byId(rows("emails")).m1, after.m1)
})

test("fresh mail synced through mail, parse and link lands where its type says, on its card", () => {
  const { put, rows, run } = workspace("c1-messages.json", { TZ: "UTC" })
  put("roles", "r-quill", { company: "Quill Works", title: "Backend Engineer", stage: "screen" })
  put("roles", "r-larkspur", { company: "Larkspur Labs", title: "Staff Engineer", stage: "screen" })
  run("mail")
  run("parse")
  run("link")
  const emails = rows("emails")
  assert.equal(emails.length, 2)
  assert.deepEqual(emails.map((e) => [e.status, e.v, e.roleId]).sort(), [["new", 2, "r-larkspur"], ["new", 2, "r-quill"]])
  const g = JSON.parse(run("graph", "--json"))
  assert.deepEqual(g.conversations.map((r) => [r.name, r.roleId]), [["Riley Cho", "r-quill"]], "an interview request asks for a reply")
  assert.deepEqual(g.upcoming.map((u) => [u.company, u.time, u.proposed ?? false]).sort(), [["Larkspur Labs", "16:00", false], ["Quill Works", "11:00", true]])
})

test("a visible email the model now calls not_job leaves the reply list and the status board", () => {
  const { put, run } = workspace()
  put("emails", "pitch", mail("Platform role at Harbor Works", { type: "lead", company: "Harbor Works", status: "new", fromName: "Pat Kim", from: "pat@harbor.example", received: new Date(Date.now() - 864e5).toISOString() }))
  const seen = () => JSON.parse(run("graph", "--json"))
  assert.deepEqual([seen().conversations.length, seen().status.length], [1, 1], "before: it asks for a reply and makes a company row")
  run("parse")
  assert.deepEqual([seen().conversations.length, seen().status.length], [0, 0])
})

test("backstops: LinkedIn messages and cancellations", () => {
  const { put, rows, run } = workspace()
  put("emails", "li", mail("Sam Ortiz messaged you", { from: "messages-noreply@linkedin.com", fromName: "Sam Ortiz via LinkedIn" }))
  put("emails", "cancel", mail("Canceled: Interview @ Thu", { from: "no-reply@larkspur.example" }))
  run("parse")
  const e = byId(rows("emails"))
  assert.equal(e.li.type, "recruiter_message", "a LinkedIn message the model called not_job")
  assert.equal(e.li.status, "new", "and it stays visible")
  assert.equal(e.cancel.type, "interview_cancelled", "a Canceled: subject the model called not_job")
  assert.equal(e.cancel.status, "done")
})

test("bad model output is nulled, clamped or left unwritten, never stored", () => {
  const { put, rows, runFails } = workspace()
  put("emails", "bad", mail("Bad fields"))
  put("emails", "words", mail("Time in words"))
  const run = runFails("parse")
  assert.equal(run.status, 0)
  const e = byId(rows("emails"))
  assert.deepEqual([e.bad.at, e.bad.date, e.bad.sender_type, e.words.at], [null, null, null, null], "'25:61', '2026-13-45', an unknown sender_type and '3pm'")
  assert.equal(e.bad.company.length, 120, "a 5000-character company is clamped")
  assert.equal(e.bad.opportunities.length, 10, "opportunities are capped, junk entries dropped")
  assert.ok(e.bad.opportunities.every((o) => (o.company ?? "").length <= 120 && o.role.length <= 160 && typeof o.client_hint === "string"))
})

test("a garbled batch and an unknown type are warnings; the rest is classified and nothing is lost", () => {
  const { put, rows, runFails } = workspace()
  // Batches of eight, oldest first: the first holds the garbled answer, the second the unknown type and a good email.
  put("emails", "garbled", mail("Garbled model output", { received: "2026-12-01T00:00:00.000Z" }))
  for (let i = 1; i < 8; i++) put("emails", `fill${i}`, mail("Fine one", { received: `2026-12-01T00:0${i}:00.000Z` }))
  put("emails", "maybe", mail("Unknown type", { received: "2026-12-02T00:00:00.000Z" }))
  put("emails", "good", mail("Fine one", { received: "2026-12-02T00:01:00.000Z" }))
  assert.equal(runFails("parse").status, 0, "warnings, not a failure")
  const e = byId(rows("emails"))
  assert.equal(Object.keys(e).length, 10)
  assert.deepEqual(["garbled", "fill1", "fill7", "maybe"].map((id) => [e[id].status, e[id].v, e[id].type]), Array(4).fill(["unparsed", undefined, undefined]), "left to retry, out of the visible mail")
  assert.deepEqual([e.good.status, e.good.v, e.good.type], ["new", 2, "lead"])
})

test("a partial parse does not stop link: the classified mail is linked", () => {
  const { put, rows, run, runFails } = workspace()
  put("roles", "r-quill", { company: "Quill Works", title: "Backend Engineer", stage: "screen" })
  const recent = new Date(Date.now() - 864e5).toISOString()
  put("emails", "maybe", mail("Unknown type", { received: recent }))
  put("emails", "good", mail("Interview times for Quill Works", { received: recent, from: "riley@quillworks.example", fromName: "Riley Cho" }))
  assert.equal(runFails("parse").status, 0)
  run("link")
  assert.equal(byId(rows("emails")).good.roleId, "r-quill")
})

test("the restart check counts non-v2 mail in the lookback window and any future interview, whatever its status", () => {
  const { put, runFails } = workspace()
  const day = (n) => { const d = new Date(Date.now() + n * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }
  const old = new Date(Date.now() - 400 * 864e5).toISOString()
  put("emails", "ancient", mail("Weekend plans", { received: old, status: "done", type: "other" }))
  assert.equal(runFails("parse", "--check").status, 0, "old mail outside the window is not counted")
  put("emails", "booked", mail("The model skips this", { received: old, status: "done", type: "interview_scheduled", date: day(5) }))
  assert.equal(runFails("parse", "--check").status, 1, "a done legacy interview with a future date")
  put("emails", "booked", mail("The model skips this", { received: old, status: "done", type: "interview_scheduled", date: day(-5) }))
  assert.equal(runFails("parse", "--check").status, 0, "a past one is not")
  put("emails", "recent", mail("The model skips this", { received: new Date().toISOString(), status: "unparsed" }))
  assert.equal(runFails("parse", "--check").status, 1, "recent mail")
})

test("a cancelled team lunch stays not_job; a cancellation of a held interview by the same organizer is cancelled", () => {
  const { put, rows, run } = workspace()
  put("emails", "lunch", mail("Canceled: Team lunch", { from: "dana@quillworks.example" }))
  put("emails", "held", mail("Invitation: Quill sync", { type: "interview_booked", status: "new", v: 2, received: "2026-11-30T10:00:00.000Z" }))
  put("emails", "sync", mail("Canceled: Quill sync", { from: "dana@northvale.example" }))
  // The same title from a different domain names another organizer's event.
  put("emails", "other-held", mail("Invitation: Weekly sync", { type: "interview_booked", status: "new", v: 2, from: "lee@harbor.example", received: "2026-11-30T10:00:00.000Z" }))
  put("emails", "other-sync", mail("Canceled: Weekly sync", { from: "dana@quillworks.example" }))
  run("parse")
  const e = byId(rows("emails"))
  assert.equal(e.lunch.type, "not_job")
  assert.equal(e.sync.type, "interview_cancelled", "the title matches a booking from the same organizer's domain")
  assert.equal(e["other-sync"].type, "not_job", "a matching title from another organizer's domain is not enough")
})

test("an alert whose jobs field is malformed is left to retry and does not stop the rest", () => {
  const { put, rows, runFails } = workspace()
  put("emails", "alert", mail("Alert with a bad jobs field", { received: "2026-12-01T00:00:00.000Z" }))
  put("emails", "good", mail("Fine one", { received: "2026-12-01T00:01:00.000Z" }))
  assert.equal(runFails("parse").status, 0)
  const e = byId(rows("emails"))
  assert.deepEqual([e.alert.status, e.alert.v], ["unparsed", undefined])
  assert.deepEqual([e.good.v, e.good.type], [2, "lead"])
  assert.equal(rows("suggestions").length, 0)
})

test("the event's instant is stored as the local day and time, whatever zone the email states", () => {
  const { put, rows, run } = workspace("mail-messages.json", { TZ: "Europe/London" })
  put("emails", "et", mail("Call 10:00 ET Dec 17")) // 10:00 in New York is 15:00 in London
  put("emails", "pt", mail("Call 8pm PT Dec 17")) // 20:00 on the 17th in Los Angeles is already the 18th in London
  put("emails", "moved", mail("Thursday interview moved")) // no time given: the model's date stands
  run("parse")
  const e = byId(rows("emails"))
  assert.deepEqual([e.et.date, e.et.at], ["2026-12-17", "2026-12-17T15:00:00.000Z"])
  assert.deepEqual([e.pt.date, e.pt.at], ["2026-12-18", "2026-12-18T04:00:00.000Z"])
  assert.deepEqual([e.moved.date, e.moved.at, e.moved.reschedule, e.et.reschedule], ["2026-12-18", null, true, false], "reschedule is stored as a boolean")
})

test("an instant on a day that does not exist keeps the model's date and gives no time", () => {
  const { put, rows, run } = workspace()
  put("emails", "feb", mail("Call on a day that does not exist"))
  run("parse")
  assert.deepEqual([rows("emails")[0].date, rows("emails")[0].at], ["2026-12-18", null])
})

test("the stored instant follows the user's time zone: parsed in London, graphed in Los Angeles, it is its Calendar copy's day and shows once", () => {
  const { put, run, runWith } = workspace("mail-messages.json", { TZ: "Europe/London" })
  put("emails", "pt", mail("Call 8pm PT Dec 17", { received: "2026-12-14T10:00:00.000Z", status: "new" })) // 04:00Z on the 18th: the 18th in London, the 17th in Los Angeles
  run("parse")
  put("events", "ev", { title: "Quill Works call", start: "2026-12-18T04:00:00.000Z", calendar: "Work", company: "Quill Works" })
  const upcoming = (tz) => JSON.parse(runWith({ TZ: tz }, "graph", "--json", "--now", "2026-12-15T12:00:00Z")).upcoming
  assert.deepEqual(upcoming("America/Los_Angeles").map((u) => u.source), ["calendar"], "the email is the Calendar event's day there, so it shows once")
  assert.deepEqual(upcoming("Europe/London").map((u) => u.source), ["calendar"], "and in London")
})

test("a Canceled: subject that only says screen share is not an interview cancellation", () => {
  const { put, rows, run } = workspace()
  put("emails", "share", mail("Canceled: Team screen share", { from: "dana@quillworks.example" }))
  run("parse")
  assert.equal(rows("emails")[0].type, "not_job")
})

test("a batch that leaves an email out is a warning naming it", () => {
  const { put, runFails } = workspace()
  put("emails", "silent", mail("The model has no answer for this"))
  const r = runFails("parse")
  assert.equal(r.status, 0)
  assert.match(r.stderr, /warning: no answer for silent/)
})

test("alert entries that are not jobs are dropped and the alert still completes", () => {
  const { put, rows, runFails } = workspace()
  put("emails", "list", mail("Alert with an entry that is a list", { received: "2026-12-01T00:00:00.000Z" }))
  put("emails", "mixed", mail("Alert with one job and one without a url", { received: "2026-12-01T00:01:00.000Z" }))
  assert.equal(runFails("parse").status, 0)
  const e = byId(rows("emails"))
  assert.deepEqual([e.list.v, e.list.type, e.mixed.v, e.mixed.jobsAdded], [2, "job_alert", 2, 1])
  assert.equal(rows("suggestions").length, 1, "only the entry with a title and url")
  assert.equal(runFails("parse", "--check").status, 0, "nothing is left to retry")
})

test("a model command that cannot start (missing or not executable) fails parse", () => {
  for (const cmd of ["/nonexistent/model", fixture("fake-model.mjs")]) {
    const { dir, put, runFails } = workspace()
    const config = JSON.parse(readFileSync(join(dir, "config.json")))
    writeFileSync(join(dir, "config.json"), JSON.stringify({ ...config, llm: { parse: [cmd] } }))
    put("emails", "a", mail("Fine one"))
    assert.notEqual(runFails("parse").status, 0, cmd)
  }
})

test("a re-parsed email that is an alert now adds its roles even though jobsAdded is 0", () => {
  const { put, rows, run } = workspace()
  put("emails", "was-lead", mail("Alert: Platform jobs", { type: "recruiter_outreach", status: "new", jobsAdded: 0, from: "jobs-noreply@linkedin.com" }))
  run("parse")
  assert.equal(rows("suggestions").length, 1)
  assert.equal(rows("emails")[0].jobsAdded, 1)
})

test("rules have the final say on templated mail: an alert skips the model, a Google invite's time", () => {
  const { dir, put, rows, runFails } = workspace("mail-messages.json", { TZ: "UTC" })
  const google = { from: "calendar-notification@google.com", fromName: "Google Calendar", received: "2026-03-10T10:00:00.000Z" }
  put("emails", "alert", mail("Jobs for you in New York", { from: "jobalerts-noreply@linkedin.com", fromName: "LinkedIn Job Alerts" }))
  put("emails", "lunch", mail("Invitation: Team lunch @ Wed Mar 18, 2026 12pm - 1pm (EDT)", { from: "dana@quillworks.example", received: "2026-03-10T10:00:00.000Z", body: "Team lunch\n\nWednesday Mar 18, 2026 ⋅ 12pm – 1pm (Eastern Time - New York)\n" }))
  put("emails", "invite", mail("Invitation: Intro call @ Mon Mar 16, 2026 10:30am - 11am (EDT)", { ...google, body: "Intro call\n\nMonday Mar 16, 2026 ⋅ 10:30am – 11am (Eastern Time - New York)\n" }))
  put("emails", "notime", mail("Invitation: Chat @ Tue Mar 17, 2026", { ...google, body: "Chat\n\nTuesday Mar 17, 2026 ⋅ 9am – 9:30am (Atlantis Time - Nowhere)\n" }))
  put("emails", "notinvite", mail("Notes for Tue Mar 17", { ...google, body: "Notes\n\nTuesday Mar 17, 2026 ⋅ 9am – 9:30am (Eastern Time - New York)\n" }))
  put("emails", "gap", mail("Invitation: Gap call @ Sun Mar 8, 2026 2:30am - 3am (EST)", { ...google, body: "Gap call\n\nSunday Mar 8, 2026 ⋅ 2:30am – 3am (Eastern Time - New York)\n" }))
  put("emails", "overlap", mail("Invitation: Overlap call @ Sun Nov 1, 2026 1:30am - 2am (EDT)", { ...google, body: "Overlap call\n\nSunday Nov 1, 2026 ⋅ 1:30am – 2am (Eastern Time - New York)\n" }))
  assert.equal(runFails("parse").status, 0)
  const e = byId(rows("emails"))
  assert.deepEqual([e.alert.type, e.alert.company, e.alert.summary, e.alert.model, e.alert.v, e.alert.jobsAdded, e.alert.status], ["job_alert", null, "LinkedIn job alert", "rules", 2, 0, "done"], "the model called it a lead")
  assert.equal(readFileSync(join(dir, "model-calls.log"), "utf8").trim(), "6", "one batch, of the six other emails: the alert is not in it")
  assert.deepEqual([e.lunch.type, e.lunch.at], ["not_job", "2026-03-18T16:00:00.000Z"], "an invite from a work address is the model's call; its time line is read")
  assert.deepEqual([e.invite.at, e.invite.date], ["2026-03-16T14:30:00.000Z", "2026-03-16"], "10:30 in New York after the clocks change is 14:30Z, not the model's 15:30Z")
  assert.deepEqual([e.notime.type, e.notime.at], ["interview_booked", "2026-03-17T09:00:00.000Z"], "no readable time line: the model's time stands")
  assert.equal(e.notinvite.at, "2026-03-17T08:00:00.000Z", "a time line in mail that is not an invite: the model's time stands")
  assert.equal(e.gap.at, "2026-03-08T08:00:00.000Z", "2:30am on the night the clocks go forward never happens: the model's time stands")
  assert.equal(e.overlap.at, "2026-11-01T06:00:00.000Z", "1:30am on the night they go back happens twice: the model's time stands")
})
