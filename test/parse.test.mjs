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
  const { dir, put, rows, run, runFails } = workspace()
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
  assert.deepEqual([after.m1.sender_type, after.m1.opportunities.length, after.m3.time, after.m3.date], ["agency", 2, "14:30", "2026-12-18"])

  put("emails", "m8", { ...after.m8, v: 2 }) // classified by hand: the restart check is clean, and a second run asks nothing
  const asked = calls(dir)
  assert.equal(runFails("parse", "--check").status, 0, "the restart check is clean")
  assert.equal(runFails("parse").status, 0)
  assert.equal(calls(dir), asked, "a second run makes no model call")
  assert.deepEqual(byId(rows("emails")).m1, after.m1)
})

test("fresh mail synced through mail, parse and link lands where its type says, on its card", () => {
  const { put, rows, run } = workspace("c1-messages.json")
  put("roles", "r-quill", { company: "Quill Works", title: "Backend Engineer", stage: "screen" })
  put("roles", "r-larkspur", { company: "Larkspur Labs", title: "Staff Engineer", stage: "screen" })
  run("mail")
  run("parse")
  run("link")
  const emails = rows("emails")
  assert.equal(emails.length, 2)
  assert.deepEqual(emails.map((e) => [e.status, e.v, e.roleId]).sort(), [["new", 2, "r-larkspur"], ["new", 2, "r-quill"]])
  const g = JSON.parse(run("graph", "--json"))
  assert.deepEqual(g.reply.map((r) => [r.name, r.roleId]), [["Riley Cho", "r-quill"]], "an interview request asks for a reply")
  assert.deepEqual(g.upcoming.map((u) => [u.company, u.time, u.proposed ?? false]).sort(), [["Larkspur Labs", "16:00", false], ["Quill Works", "11:00", true]])
})

test("a visible email the model now calls not_job leaves the reply list and the status board", () => {
  const { put, run } = workspace()
  put("emails", "pitch", mail("Platform role at Harbor Works", { type: "lead", company: "Harbor Works", status: "new", fromName: "Pat Kim", from: "pat@harbor.example", received: new Date(Date.now() - 864e5).toISOString() }))
  const seen = () => JSON.parse(run("graph", "--json"))
  assert.deepEqual([seen().reply.length, seen().status.length], [1, 1], "before: it asks for a reply and makes a company row")
  run("parse")
  assert.deepEqual([seen().reply.length, seen().status.length], [0, 0])
})

test("backstops: LinkedIn messages, cancellations, times and a weekday the model got wrong", () => {
  const { put, rows, run } = workspace()
  put("emails", "li", mail("Sam Ortiz messaged you", { from: "messages-noreply@linkedin.com", fromName: "Sam Ortiz via LinkedIn" }))
  put("emails", "cancel", mail("Canceled: Interview @ Thu", { from: "no-reply@larkspur.example" }))
  put("emails", "wed", mail("Intro call Thu 10:00am", { received: "2026-12-09T15:00:00.000Z" })) // received on a Wednesday
  put("emails", "fri", mail("Onsite Fri", { received: "2026-12-09T15:00:00.000Z" }))
  run("parse")
  const e = byId(rows("emails"))
  assert.equal(e.li.type, "recruiter_message", "a LinkedIn message the model called not_job")
  assert.equal(e.li.status, "new", "and it stays visible")
  assert.equal(e.cancel.type, "interview_cancelled", "a Canceled: subject the model called not_job")
  assert.equal(e.cancel.status, "done")
  assert.deepEqual([e.wed.type, e.wed.time, e.wed.date], ["interview_booked", "10:00", "2026-12-10"], "model date a week late moves to Thursday")
  assert.deepEqual([e.fri.time, e.fri.date], ["09:30", "2026-12-11"], "a date already on the named weekday is kept")
})

test("the weekday backstop counts the local day the email arrived, not the UTC day", () => {
  const { put, rows, run } = workspace("mail-messages.json", { TZ: "America/New_York" })
  // Thursday 21:30 in New York is already Friday in UTC; the model put the call on that Friday.
  put("emails", "late", mail("Late call Thu 10:00pm", { received: "2026-12-11T02:30:00.000Z" }))
  run("parse")
  assert.equal(rows("emails")[0].date, "2026-12-10")
})

test("bad model output is nulled, clamped or left unwritten, never stored", () => {
  const { put, rows, runFails } = workspace()
  put("emails", "bad", mail("Bad fields"))
  put("emails", "words", mail("Time in words"))
  const run = runFails("parse")
  assert.equal(run.status, 0)
  const e = byId(rows("emails"))
  assert.deepEqual([e.bad.time, e.bad.date, e.bad.sender_type, e.words.time], [null, null, null, null], "'25:61', '2026-13-45', an unknown sender_type and '3pm'")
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

test("a day of the month in the text beats the weekday backstop", () => {
  const { put, rows, run } = workspace()
  put("emails", "moved", mail("Thursday interview moved", { received: "2026-12-09T15:00:00.000Z" }))
  run("parse")
  assert.equal(rows("emails")[0].date, "2026-12-18")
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

test("an ISO date in the text beats the weekday backstop, and reschedule is stored as a boolean", () => {
  const { put, rows, run } = workspace()
  put("emails", "iso", mail("Thursday interview now on an ISO date", { received: "2026-12-09T15:00:00.000Z" }))
  put("emails", "moved", mail("Thursday interview moved", { received: "2026-12-09T15:10:00.000Z" }))
  run("parse")
  const e = byId(rows("emails"))
  assert.equal(e.iso.date, "2026-12-18")
  assert.deepEqual([e.moved.reschedule, e.iso.reschedule], [true, false])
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

test("the weekday backstop only corrects a date when exactly one weekday is named and it is not a reschedule", () => {
  const { put, rows, run } = workspace()
  const monday = "2026-12-07T15:00:00.000Z"
  const subjects = { range: "Can we move your interview from Monday to Wednesday?", sun: "Interview with Sun Life confirmed", two: "Mon prep call, Thu onsite", move: "Moving our call from Thursday to Monday" }
  for (const [id, subject] of Object.entries(subjects)) put("emails", id, mail(subject, { received: monday }))
  run("parse")
  const e = byId(rows("emails"))
  assert.deepEqual([e.range.date, e.sun.date, e.two.date, e.move.date], ["2026-12-09", "2026-12-15", "2026-12-10", "2026-12-14"], "the model's dates are kept")
})

test("an ambiguous weekday never drives a correction, and a reschedule with one weekday is left alone", () => {
  const { put, rows, run } = workspace()
  const wednesday = "2026-12-09T15:00:00.000Z"
  const subjects = { mon: "Can we move your interview to Mon instead of Thu?", sun: "Interview Thu with Sun Life", life: "Sun Life interview confirmed", moved: "Interview moved to Friday" }
  for (const [id, subject] of Object.entries(subjects)) put("emails", id, mail(subject, { received: wednesday }))
  run("parse")
  const e = byId(rows("emails"))
  assert.deepEqual([e.mon.date, e.sun.date, e.life.date, e.moved.date], ["2026-12-14", "2026-12-15", "2026-12-15", "2026-12-15"], "the model's dates are kept")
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
