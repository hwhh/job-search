// End to end through `node jobs/graph.mjs` on a throwaway data folder: who waits on a reply, where each company
// stands and what is coming up, from seeded roles, emails and Calendar events.
import assert from "node:assert/strict"
import { test } from "node:test"
import { workspace } from "./workspace.mjs"

process.env.TZ = "America/New_York" // "same day" and "next 14 days" are local; pin them
const NOW = "2026-12-09T17:00:00.000Z"
const ago = (days) => new Date(Date.parse(NOW) - days * 864e5).toISOString()

function seed(put) {
  const role = (id, company, stage) => put("roles", id, { company, title: `Engineer at ${company}`, stage, stageAt: Date.parse(ago(20)) })
  role("r-lead", "Larkspur", "shortlist")
  role("r-applied", "Fennel Works", "applied")
  role("r-proc", "Kestrel Labs", "screen")
  role("r-offer", "Cobalt Health", "offer")
  role("r-closed", "Tidewater", "closed")
  role("r-bb", "Bloomberg", "applied")
  const mail = (id, days, from, fromName, subject, type, company, more = {}) =>
    put("emails", id, { subject, from, fromName, received: ago(days), status: "new", type, company, summary: subject, ...more })
  // One recruiter on LinkedIn and by email (the booking tool joins in the tests below).
  mail("sam1", 5, "inmail-hit-reply@linkedin.com", "Sam Reyes via LinkedIn", "Staff role in New York", "recruiter_outreach", "Kestrel Labs")
  mail("sam2", 3, "sam.reyes@agency.example", "Sam Reyes", "Staff role for you", "recruiter_outreach", "Kestrel Labs", { messageId: "<m2@agency.example>" })
  mail("riley", 2, "riley@northvale.example", "Riley Chen", "Platform role", "recruiter_outreach", null, { replied: true })
  mail("jordan", 2, "jordan@harbor.example", "Jordan Park", "Data role", "recruiter_outreach", null, { dismissed: true })
  mail("casey", 2, "casey@quill.example", "Casey Lin", "Infra role", "recruiter_outreach", null, { status: "done" })
  mail("priya", 1, "messages-noreply@linkedin.com", "Priya Shah via LinkedIn", "Priya Shah messaged you", "other", null, { status: "done" })
  mail("ats-int", 2.5, "no-reply@us.greenhouse-mail.io", "Acme Hiring Team", "Excited to chat, book a time", "interview_request", "Acme")
  mail("ats-ack", 2, "no-reply@greenhouse.io", "Fennel Works", "Thanks for applying", "application_received", "Fennel Works")
  mail("bb", 2, "pat@bloomberg.example", "Pat Kim", "Interview for the platform team", "interview_request", "Bloomberg LP")
  // With no card, "Quarry, L.P." and "Quarry" are one company only by dropping the legal suffix.
  mail("quarry1", 4, "no-reply@quarry.example", "Quarry", "About your profile", "recruiter_outreach", "Quarry, L.P.")
  mail("quarry2", 3, "no-reply@quarry.example", "Quarry", "Thanks for applying", "application_received", "Quarry")
  mail("orchid1", 10, "lee@orchid.example", "Lee Moss", "Role at Orchid", "recruiter_outreach", "Orchid", { replied: true })
  mail("orchid2", 2, "no-reply@orchid.example", "Orchid", "Update on your application", "rejection", "Orchid")
  // Upcoming: a booking also in the calendar, a cancelled one, one too far out, and one to show.
  put("events", "ev-kestrel", { title: "Technical interview", start: "2026-12-11T15:00:00.000Z", calendar: "Work", roleId: "r-proc", company: "Kestrel Labs" })
  mail("kint", 1, "no-reply@kestrel.example", "Kestrel Labs", "Interview confirmed", "interview_scheduled", "Kestrel Labs", { date: "2026-12-11" })
  mail("gone", 1, "no-reply@kestrel.example", "Kestrel Labs", "Interview booked", "interview_scheduled", "Kestrel Labs", { date: "2026-12-12", cancelled: true })
  mail("far", 1, "no-reply@cobalt.example", "Cobalt Health", "Interview on the 29th", "interview_scheduled", "Cobalt Health", { date: "2026-12-29" })
  mail("cobalt-int", 1, "no-reply@cobalt.example", "Cobalt Health", "Offer call", "interview_scheduled", "Cobalt Health", { date: "2026-12-15" })
  // Bad input: none of it may crash the run or make a row.
  mail("bad-from", 1, "", "", "Hi", "recruiter_outreach", null)
  mail("bad-received", 1, "x@garbage.example", "Bad Received", "Hi", "recruiter_outreach", "Garbage Co", { received: "garbage" })
  mail("bad-long", 1, "no-reply@long.example", "A".repeat(5000), "Hi", "interview_scheduled", null)
  mail("bad-date", 1, "no-reply@calendar.example", "Scheduler", "Hi", "interview_scheduled", null, { date: "2026-02-30" })
}

const graph = (run) => JSON.parse(run("graph", "--json", "--now", NOW))

test("graph: one row per recruiter, company status, and upcoming interviews once", () => {
  const { put, run } = workspace()
  seed(put)
  let g = graph(run)
  assert.deepEqual(g.reply.map((r) => r.name), ["Pat Kim", "Acme", "Sam Reyes"], "replied, dismissed, legacy Done, ATS confirmations and bookings make no row")
  const sam = g.reply.find((r) => r.name === "Sam Reyes")
  assert.deepEqual([sam.newest.id, sam.emailIds.sort(), sam.firm], ["sam2", ["sam1", "sam2"], "agency.example"])
  assert.deepEqual(g.checkLinkedin.map((r) => r.name), ["Priya Shah"])

  const status = Object.fromEntries(g.status.map((s) => [s.name, s.status]))
  assert.deepEqual(status, { Larkspur: "lead", "Fennel Works": "applied", "Kestrel Labs": "in_process", Acme: "in_process", Bloomberg: "in_process", "Cobalt Health": "offer", Tidewater: "rejected", Orchid: "rejected", "Quarry, L.P.": "applied" })
  assert.deepEqual(g.status.map((s) => s.status), ["offer", "in_process", "in_process", "in_process", "applied", "applied", "lead", "rejected", "rejected"])
  const company = (name) => g.status.find((s) => s.name === name)
  assert.deepEqual(company("Kestrel Labs").agencies, [{ name: "Sam Reyes", firm: "agency.example" }])
  assert.deepEqual([company("Bloomberg").roleIds, company("Bloomberg").agencies], [["r-bb"], []], "Bloomberg LP mail is the Bloomberg card's")

  assert.deepEqual(g.upcoming.map((u) => [u.id, u.timed, u.source]), [["event-ev-kestrel", true, "calendar"], ["email-cobalt-int", false, "email"]])
  assert.equal(g.upcoming[0].title, "Kestrel Labs · Technical interview")
  assert.ok(!JSON.stringify(g).includes('"bad-') && !JSON.stringify(g).includes("Garbage Co"), "bad input makes no row")

  // A newer LinkedIn message moves Sam to "Check LinkedIn".
  put("emails", "sam4", { subject: "Sam Reyes sent you a new message", from: "messages-noreply@linkedin.com", fromName: "Sam Reyes via LinkedIn", received: ago(0.5), status: "done", type: "other" })
  g = graph(run)
  assert.deepEqual([g.reply.map((r) => r.name), g.checkLinkedin.map((r) => r.name)], [["Pat Kim", "Acme"], ["Sam Reyes", "Priya Shah"]])
})

// Each reply rule on its own, so each fails alone when it breaks.
const replyNames = (...extra) => {
  const { put, run } = workspace()
  seed(put)
  for (const [id, days, from, fromName, subject, type, company] of extra) put("emails", id, { subject, from, fromName, received: ago(days), status: "new", type, company, summary: subject })
  return graph(run).reply.map((r) => r.name)
}

test("graph: an ATS no-reply interview request asks for a reply", () => {
  assert.ok(replyNames().includes("Acme"))
})

test("graph: a later booking from the same counterparty closes the ask", () => {
  const names = replyNames(["sam3", 1, "notifications@calendly.com", "Sam Reyes via Calendly", "New Event: Sam Reyes and Alex", "interview_scheduled", "Kestrel Labs"])
  assert.ok(!names.includes("Sam Reyes"), "Sam Reyes via Calendly is Sam, and a booking answers his pitch")
})

test("graph: an invite or booking confirmation alone asks for nothing", () => {
  const names = replyNames(
    ["invite", 1, "jane@larkspur.example", "Jane Doe", "Invitation: Interview @ Fri Dec 11", "interview_scheduled", "Larkspur"],
    ["booked", 1, "notifications@calendly.com", "Dana Fox via Calendly", "Appointment booked", "interview_scheduled", null],
  )
  assert.ok(!names.includes("Jane Doe") && !names.includes("Dana Fox"), names.join(", "))
})

test("graph --counts: integers only, no names, never writes", () => {
  const { put, run, stamp } = workspace()
  seed(put)
  const before = stamp()
  const out = run("graph", "--counts", "--now", NOW).toString()
  assert.deepEqual(stamp(), before, "the DB is unchanged")
  const leaves = (o) => Object.values(o).flatMap((v) => (typeof v === "object" ? leaves(v) : [v]))
  assert.ok(leaves(JSON.parse(out)).every(Number.isInteger))
  for (const name of ["Sam", "Reyes", "Kestrel", "Bloomberg", "Priya", "Orchid", "Larkspur", "agency"]) assert.ok(!out.includes(name), name)

  const empty = workspace()
  const zero = JSON.parse(empty.run("graph", "--counts"))
  assert.ok(leaves(zero).length > 0 && leaves(zero).every((n) => n === 0))
})
