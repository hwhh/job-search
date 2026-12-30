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
  role("r-hb", "Halberd", "applied")
  const mail = (id, days, from, fromName, subject, type, company, more = {}) =>
    put("emails", id, { subject, from, fromName, received: ago(days), status: "new", type, company, summary: subject, ...more })
  // One recruiter on LinkedIn and by email (the booking tool joins in the tests below).
  mail("sam1", 5, "inmail-hit-reply@linkedin.com", "Sam Reyes via LinkedIn", "Staff role in New York", "lead", "Kestrel Labs")
  mail("sam2", 3, "sam.reyes@agency.example", "Sam Reyes", "Staff role for you", "lead", "Kestrel Labs", { messageId: "<m2@agency.example>" })
  mail("riley", 2, "riley@northvale.example", "Riley Chen", "Platform role", "lead", null, { replied: true })
  mail("avery", 2, "avery@harbor.example", "Avery Park", "Data role", "lead", null, { dismissed: true })
  mail("casey", 2, "casey@quill.example", "Casey Lin", "Infra role", "lead", null, { dismissed: true })
  mail("priya", 1, "messages-noreply@linkedin.com", "Priya Shah via LinkedIn", "Priya Shah messaged you", "recruiter_message", null, {})
  mail("ats-int", 2.5, "no-reply@us.greenhouse-mail.io", "Acme Hiring Team", "Excited to chat, book a time", "interview_request", "Acme")
  mail("ats-ack", 2, "no-reply@greenhouse.io", "Fennel Works", "Thanks for applying", "application", "Fennel Works")
  mail("hb", 2, "pat@halberd.example", "Pat Kim", "Interview for the platform team", "interview_request", "Halberd LP")
  // With no card, "Quarry, L.P." and "Quarry" are one company only by dropping the legal suffix.
  mail("quarry1", 4, "no-reply@quarry.example", "Quarry", "About your profile", "lead", "Quarry, L.P.")
  mail("quarry2", 3, "no-reply@quarry.example", "Quarry", "Thanks for applying", "application", "Quarry")
  mail("orchid1", 10, "lee@orchid.example", "Lee Moss", "Role at Orchid", "lead", "Orchid", { replied: true })
  mail("orchid2", 2, "no-reply@orchid.example", "Orchid", "Update on your application", "rejection", "Orchid")
  // Upcoming: a booking also in the calendar, a cancelled one, one too far out, and one to show.
  put("events", "ev-kestrel", { title: "Technical interview", start: "2026-12-11T15:00:00.000Z", calendar: "Work", roleId: "r-proc", company: "Kestrel Labs" })
  mail("kint", 1, "no-reply@kestrel.example", "Kestrel Labs", "Interview confirmed", "interview_booked", "Kestrel Labs", { date: "2026-12-11" })
  mail("gone", 1, "no-reply@kestrel.example", "Kestrel Labs", "Interview booked", "interview_booked", "Kestrel Labs", { date: "2026-12-12", cancelled: true })
  mail("far", 1, "no-reply@cobalt.example", "Cobalt Health", "Interview on the 29th", "interview_booked", "Cobalt Health", { date: "2026-12-29" })
  mail("cobalt-int", 1, "no-reply@cobalt.example", "Cobalt Health", "Offer call", "interview_booked", "Cobalt Health", { date: "2026-12-15" })
  // Bad input: none of it may crash the run or make a row.
  mail("bad-from", 1, "", "", "Hi", "lead", null)
  mail("bad-received", 1, "x@garbage.example", "Bad Received", "Hi", "lead", "Garbage Co", { received: "garbage" })
  mail("bad-long", 1, "no-reply@long.example", "A".repeat(5000), "Hi", "interview_booked", null)
  mail("bad-date", 1, "no-reply@calendar.example", "Scheduler", "Hi", "interview_booked", null, { date: "2026-02-30" })
}

const graph = (run) => JSON.parse(run("graph", "--json", "--now", NOW))

test("graph: one row per recruiter, company status, and upcoming interviews once", () => {
  const { put, run } = workspace()
  seed(put)
  let g = graph(run)
  const plain = (g) => g.conversations.filter((r) => !r.newest.linkedin)
  assert.deepEqual(plain(g).map((r) => r.name), ["Pat Kim", "Acme", "Sam Reyes"], "replied, dismissed, dismissed, ATS confirmations and bookings make no row")
  const sam = g.conversations.find((r) => r.name === "Sam Reyes")
  assert.deepEqual([sam.newest.id, sam.dismissIds.sort(), sam.firm], ["sam2", ["sam1", "sam2"], "agency.example"])
  assert.deepEqual(g.conversations.filter((r) => r.newest.linkedin).map((r) => r.name), ["Priya Shah"])

  const status = Object.fromEntries(g.status.map((s) => [s.name, s.status]))
  assert.deepEqual(status, { Larkspur: "lead", "Fennel Works": "applied", "Kestrel Labs": "in_process", Acme: "in_process", Halberd: "in_process", "Cobalt Health": "offer", Tidewater: "rejected", Orchid: "rejected", "Quarry, L.P.": "applied" })
  assert.deepEqual(g.status.map((s) => s.status), ["offer", "in_process", "in_process", "in_process", "applied", "applied", "lead", "rejected", "rejected"])
  const company = (name) => g.status.find((s) => s.name === name)
  assert.deepEqual(company("Kestrel Labs").agencies, [{ name: "Sam Reyes", firm: "agency.example" }])
  assert.deepEqual([company("Halberd").roleIds, company("Halberd").agencies], [["r-hb"], []], "Halberd LP mail is the Halberd card's")

  assert.deepEqual(g.upcoming.map((u) => [u.id, u.timed, u.source]), [["event-ev-kestrel", true, "calendar"], ["email-cobalt-int", false, "email"]])
  assert.equal(g.upcoming[0].title, "Kestrel Labs · Technical interview")
  assert.ok(!JSON.stringify(g).includes('"bad-') && !JSON.stringify(g).includes("Garbage Co"), "bad input makes no row")

  // A newer LinkedIn message moves Sam to "Check LinkedIn".
  put("emails", "sam4", { subject: "Sam Reyes sent you a new message", from: "messages-noreply@linkedin.com", fromName: "Sam Reyes via LinkedIn", received: ago(0.5), status: "new", type: "recruiter_message" })
  g = graph(run)
  assert.deepEqual([plain(g).map((r) => r.name), g.conversations.filter((r) => r.newest.linkedin).map((r) => r.name)], [["Pat Kim", "Acme"], ["Sam Reyes", "Priya Shah"]])
})

// The seed plus a few more docs, so each rule is proved on its own and fails alone when it breaks.
function graphWith({ emails = [], events = [], roles = [], now = NOW } = {}) {
  const { put, run } = workspace()
  seed(put)
  for (const { id, days, ...e } of emails) put("emails", id, { status: "new", summary: e.subject, ...e, received: ago(days) })
  for (const { id, ...ev } of events) put("events", id, ev)
  for (const { id, ...r } of roles) put("roles", id, r)
  return JSON.parse(run("graph", "--json", "--now", now))
}
const email = (id, days, from, fromName, subject, type, company, more = {}) => ({ id, days, from, fromName, subject, type, company, ...more })
const replyNames = (...extra) => graphWith({ emails: extra.map((x) => email(...x)) }).conversations.filter((r) => !r.newest.linkedin).map((r) => r.name)
const statusOf = (g, name) => g.status.find((s) => s.name === name)

test("graph: an ATS no-reply interview request asks for a reply", () => {
  assert.ok(replyNames().includes("Acme"))
})

test("graph: a later booking from the same counterparty closes the ask", () => {
  const names = replyNames(["sam3", 1, "notifications@calendly.com", "Sam Reyes via Calendly", "New Event: Sam Reyes and Alex", "interview_booked", "Kestrel Labs"])
  assert.ok(!names.includes("Sam Reyes"), "Sam Reyes via Calendly is Sam, and a booking answers his pitch")
})

test("graph: a Calendar event after an ask closes it: on its card, or naming its person", () => {
  const ask = (id, name, type, more = {}) => email(id, 3, `${id}@ashby.example`, name, "Next round?", type, "Kestrel Labs", { roleId: "r-proc", ...more })
  const event = (id, title, start, more = {}) => ({ id, title, start, calendar: "Work", seenAt: ago(2), ...more })
  const names = (emails, events) => graphWith({ emails, events }).conversations.filter((r) => r.turn === "yours").map((r) => r.name)
  const later = "2026-12-16T15:00:00.000Z", earlier = ago(4), justAfter = ago(1)
  const request = ask("kl-req", "Kai Lowe", "interview_request")
  assert.ok(names([request], []).includes("Kai Lowe"))
  assert.ok(!names([request], [event("e1", "Interview with Kestrel", later, { roleId: "r-proc" })]).includes("Kai Lowe"), "booked on the card")
  assert.ok(names([request], [event("e2", "Interview with Kestrel", earlier, { roleId: "r-proc" })]).includes("Kai Lowe"), "an event before the ask answers nothing")
  assert.ok(names([request], [event("e3", "Interview", later, { roleId: "r-lead" })]).includes("Kai Lowe"), "another card's event answers nothing")
  assert.ok(names([request], [event("e7", "Interview with Kestrel", later, { roleId: "r-proc", seenAt: ago(5) })]).includes("Kai Lowe"), "booked before the ask: it is about something new")
  assert.ok(names([ask("kl-test", "Kai Lowe", "assessment")], [event("e4", "Interview", later, { roleId: "r-proc" })]).includes("Kai Lowe"), "an assessment stays open")
  // A LinkedIn reply with no card: a call with the person, after it, answered it; a first name alone does not.
  const reply = email("nv", 3, "hit-reply@linkedin.com", "Nora Vance via LinkedIn", "Message replied: Staff role", "recruiter_message", null)
  assert.ok(names([reply], []).includes("Nora Vance"))
  assert.ok(!names([reply], [event("e5", "Alex Kim and Nora Vance", justAfter, { seenAt: ago(10) })]).includes("Nora Vance"), "the call took place after it")
  assert.ok(names([reply], [event("e6", "Coffee with Nora", justAfter)]).includes("Nora Vance"))
})

test("graph: an invite or booking confirmation alone asks for nothing", () => {
  const names = replyNames(
    ["invite", 1, "jane@larkspur.example", "Jane Doe", "Invitation: Interview @ Fri Dec 11", "interview_booked", "Larkspur"],
    ["booked", 1, "notifications@calendly.com", "Dana Fox via Calendly", "Appointment booked", "interview_booked", null],
  )
  assert.ok(!names.includes("Jane Doe") && !names.includes("Dana Fox"), names.join(", "))
})

test("graph: a model field of the wrong type is ignored, and the rest still shows", () => {
  const g = graphWith({ emails: [email("bad-obj", 1, "x@odd.example", { a: 1 }, ["x"], {}, { name: "Odd Co" })] })
  assert.ok(g.conversations.some((r) => r.name === "Pat Kim") && g.status.length > 0)
})

test("graph: agency mail on a card advances the employer, not the agency", () => {
  const g = graphWith({ emails: [email("agency-fennel", 1, "dana@brightpath.example", "Dana Fox", "Interview with the team", "interview_request", "Brightpath", { roleId: "r-applied" })] })
  assert.deepEqual([statusOf(g, "Fennel Works").status, statusOf(g, "Fennel Works").agencies, statusOf(g, "Brightpath")], ["in_process", [{ name: "Dana Fox", firm: "brightpath.example" }], undefined])
})

test("graph: a later rejection from the same counterparty closes the ask", () => {
  assert.ok(!replyNames(["acme-no", 1, "no-reply@greenhouse.io", "Acme", "Update on your application", "rejection", "Acme"]).includes("Acme"))
})

test("graph: a later booking on the same card closes the ask, from any sender", () => {
  const names = replyNames(
    ["hb", 2, "pat@halberd.example", "Pat Kim", "Interview for the platform team", "interview_request", "Halberd LP", { roleId: "r-hb" }],
    ["calcom", 1, "hello@cal.com", "Cal.com", "Booking confirmed", "interview_booked", null, { roleId: "r-hb" }],
  )
  assert.ok(!names.includes("Pat Kim"), names.join(", "))
})

test("graph: a dismissed LinkedIn row goes, and a newer message brings it back", () => {
  const priya = ["priya", 1, "messages-noreply@linkedin.com", "Priya Shah via LinkedIn", "Priya Shah messaged you", "recruiter_message", null, { dismissed: true }]
  const linkedin = (...extra) => graphWith({ emails: [priya, ...extra].map((x) => email(...x)) }).conversations.filter((r) => r.newest.linkedin).map((r) => r.name)
  assert.deepEqual(linkedin(), [])
  assert.deepEqual(linkedin(["priya2", 0.5, "messages-noreply@linkedin.com", "Priya Shah via LinkedIn", "Priya Shah sent you a new message", "recruiter_message", null, {}]), ["Priya Shah"])
})

test("graph: after a rejection only newer evidence counts, so a later pitch is a lead", () => {
  const g = graphWith({ emails: [
    email("pc-offer", 10, "no-reply@pinecrest.example", "Pinecrest", "Your offer", "offer", "Pinecrest"),
    email("pc-no", 5, "no-reply@pinecrest.example", "Pinecrest", "Offer withdrawn", "rejection", "Pinecrest"),
    email("pc-pitch", 1, "robin@pinecrest.example", "Robin Hale", "Another team is hiring", "lead", "Pinecrest"),
  ] })
  assert.equal(statusOf(g, "Pinecrest").status, "lead")
})

test("graph: upcoming keeps dismissed confirmations and marks requested dates", () => {
  const g = graphWith({ emails: [
    email("lark-int", 1, "no-reply@larkspur.example", "Larkspur", "Interview confirmed", "interview_booked", "Larkspur", { date: "2026-12-16", dismissed: true }),
    email("fennel-req", 1, "no-reply@fennel.example", "Fennel Works", "Pick a slot by the 17th", "interview_request", "Fennel Works", { date: "2026-12-17" }),
  ] })
  const row = (id) => g.upcoming.find((u) => u.id === id)
  assert.deepEqual([!!row("email-lark-int"), row("email-lark-int")?.proposed, row("email-fennel-req")?.proposed], [true, undefined, true])
})

test("graph: an all-day event stays upcoming for its whole day", () => {
  const g = graphWith({ events: [{ id: "ev-allday", title: "Take-home due", start: "2026-12-09T05:00:00.000Z", calendar: "Work", roleId: "r-offer" }] })
  assert.ok(g.upcoming.some((u) => u.id === "event-ev-allday"))
})

test("graph: today's all-day interview stays on the board and in the research list", () => {
  const start = "2026-12-09T05:00:00.000Z"
  const g = graphWith({ events: [{ id: "orbit", title: "Orbit interview", start, company: "Orbit" }] })
  const meeting = g.meetings.find((m) => m.id === "event-orbit")
  assert.equal(g.roles.find((r) => r.id === meeting.roleId).meetingAt, start)
})

test("graph: an in-house recruiter at a lookalike domain is not an agency; a real agency is", () => {
  const g = graphWith({ roles: [{ id: "r-marlow", company: "Marlow Systems", title: "Engineer", stage: "applied", stageAt: Date.parse(ago(20)) }], emails: [
    email("m-hq", 2, "talent@marlowhq.example", "Avery Lee", "Platform role", "lead", "Marlow"),
    email("m-join", 2, "kit@joinmarlow.example", "Kit Moss", "Platform role", "lead", "Marlow"),
    email("m-agency", 2, "dana@brightpath.example", "Dana Fox", "Marlow is hiring", "lead", "Marlow Systems"),
  ] })
  assert.deepEqual(statusOf(g, "Marlow Systems").agencies, [{ name: "Dana Fox", firm: "brightpath.example" }])
})

test("graph: a booking never answers an assessment, and a cancelled one answers nothing", () => {
  const names = replyNames(
    ["quill-test", 3, "no-reply@quill-ats.example", "Quill", "Your take-home", "assessment", "Quill"],
    ["quill-book", 1, "no-reply@quill-ats.example", "Quill", "Debrief booked", "interview_booked", "Quill"],
    ["acme-book", 1, "no-reply@us.greenhouse-mail.io", "Acme Hiring Team", "Interview booked", "interview_booked", "Acme", { cancelled: true }],
  )
  assert.ok(names.includes("Quill") && names.includes("Acme"), names.join(", "))
})

test("graph: a recruiter's rejection for one company leaves their ask for another", () => {
  const names = replyNames(
    ["delta-test", 3, "robin@brightpath.example", "Robin Hale", "Delta take-home", "assessment", "Delta"],
    ["gamma-no", 1, "robin@brightpath.example", "Robin Hale", "Gamma went another way", "rejection", "Gamma"],
  )
  assert.ok(names.includes("Robin Hale"), names.join(", "))
})

test("graph: mail on a card naming another employer gives that employer its own row", () => {
  const g = graphWith({ emails: [email("alpha", 1, "dana@brightpath.example", "Dana Fox", "Alphawave is hiring", "lead", "Alphawave", { roleId: "r-applied" })] })
  assert.deepEqual([statusOf(g, "Alphawave")?.status, statusOf(g, "Fennel Works").status], ["lead", "applied"])
})

test("graph: upcoming drops a dismissed request, and a confirmation beats a request that day", () => {
  const g = graphWith({ emails: [
    email("lark-req", 1, "no-reply@larkspur.example", "Larkspur", "Pick a time", "interview_request", "Larkspur", { date: "2026-12-16", dismissed: true }),
    email("fen-conf", 2, "no-reply@fennel.example", "Fennel Works", "Interview confirmed", "interview_booked", "Fennel Works", { date: "2026-12-17" }),
    email("fen-req", 1, "no-reply@fennel.example", "Fennel Works", "Still need a slot?", "interview_request", "Fennel Works", { date: "2026-12-17" }),
  ] })
  assert.deepEqual(g.upcoming.filter((u) => /lark|fen/.test(u.id)).map((u) => u.id), ["email-fen-conf"])
})

test("graph: an all-day event lasts its whole local day across a DST change", () => {
  // Nov 1 2026 is 25 hours long in New York; 23:30 local is 04:30Z on Nov 2.
  const g = graphWith({ now: "2026-11-02T04:30:00.000Z", events: [{ id: "ev-dst", title: "Take-home due", start: "2026-11-01T04:00:00.000Z", calendar: "Work", roleId: "r-offer" }] })
  assert.ok(g.upcoming.some((u) => u.id === "event-ev-dst"))
})

test("graph: a staffing firm whose name merely contains the company's is an agency", () => {
  const g = graphWith({ roles: [{ id: "r-sap", company: "SAP", title: "Engineer", stage: "applied", stageAt: Date.parse(ago(20)) }],
    emails: [email("sap-pitch", 2, "pat@asapstaffing.example", "Pat Lane", "SAP is hiring", "lead", "SAP")] })
  assert.deepEqual(statusOf(g, "SAP").agencies, [{ name: "Pat Lane", firm: "asapstaffing.example" }])
})

test("graph: a row's job comes from its open ask, and only that job's mail closes it", () => {
  const g = graphWith({ emails: [
    // A pitch for Alphawave, then a rejection for another company: still open, still about Alphawave.
    email("cr-alpha", 3, "casey.rowe@brightpath.example", "Casey Rowe", "Alphawave is hiring", "lead", "Alphawave"),
    email("cr-beta-no", 1, "casey.rowe@brightpath.example", "Casey Rowe", "Betacorp went another way", "rejection", "Betacorp"),
    // Older mail on the Fennel Works card, a pitch for Alphawave with no card, then a booking on the Fennel Works card.
    email("jc-fennel", 6, "jamie.cole@harborpeople.example", "Jamie Cole", "Fennel Works role", "lead", "Fennel Works", { roleId: "r-applied" }),
    email("jc-alpha", 3, "jamie.cole@harborpeople.example", "Jamie Cole", "Alphawave is hiring", "lead", "Alphawave"),
    email("jc-book", 1, "hello@cal.com", "Cal.com", "Booking confirmed", "interview_booked", null, { roleId: "r-applied" }),
  ] })
  const row = (name) => g.conversations.find((r) => r.name === name)
  assert.deepEqual([row("Casey Rowe")?.company, row("Jamie Cole")?.company, row("Jamie Cole")?.roleId], ["Alphawave", "Alphawave", undefined])
})

test("graph: upcoming treats a request and a confirmation for one company that day as one", () => {
  const g = graphWith({ emails: [
    email("k-conf", 2, "no-reply@wren.example", "Wren Labs", "Interview confirmed", "interview_booked", "Wren Labs", { date: "2026-12-18" }),
    email("k-req", 1, "no-reply@wren.example", "Wren", "Pick a time", "interview_request", "Wren", { date: "2026-12-18" }),
  ] })
  assert.deepEqual(g.upcoming.filter((u) => u.start === "2026-12-18").map((u) => u.id), ["email-k-conf"])
})

test("graph: a rescheduled call is one upcoming row, on the new date", () => {
  const g = graphWith({ emails: [
    email("mv-invite", 3, "dana@brightpath.example", "Dana Fox", "Invitation: Intro call", "interview_booked", null, { date: "2026-12-14" }),
    email("mv-confirm", 2.9, "no-reply@slotwise.example", "Dana Fox via Slotwise", "Your call is confirmed", "interview_booked", null, { date: "2026-12-14" }),
    email("mv-tool", 2.8, "noreply@booking.example", "Slotwise", "Meeting scheduled for Alex <> Dana Fox", "interview_booked", null, { date: "2026-12-14" }),
    email("mv-moved", 1, "dana@brightpath.example", "Dana Fox", "Call moved to Tue 15 Dec", "interview_request", null, { date: "2026-12-15" }),
  ] })
  assert.deepEqual(g.upcoming.filter((u) => u.id.startsWith("email-mv-")).map((u) => [u.id, u.start, u.proposed]), [["email-mv-moved", "2026-12-15", true]])
})

test("graph: separate bookings from one counterparty stay separate rows", () => {
  const g = graphWith({ emails: [
    email("rd-1", 3, "no-reply@ats.example", "Pine Hiring", "Round one confirmed", "interview_booked", "Pine Co", { date: "2026-12-11" }),
    email("rd-2", 2, "no-reply@ats.example", "Pine Hiring", "Round two confirmed", "interview_booked", "Pine Co", { date: "2026-12-14" }),
    email("cl-1", 3, "dana@brightpath.example", "Dana Fox", "Call with Alder", "interview_booked", "Alder", { date: "2026-12-12" }),
    email("sd-1", 2, "dana@brightpath.example", "Dana Fox", "Call with Cedar", "interview_booked", "Cedar", { date: "2026-12-17" }),
    email("sd-2", 1.5, "dana@brightpath.example", "Dana Fox", "Call with Dune", "interview_booked", "Dune", { date: "2026-12-17" }),
    email("cl-2", 1, "dana@brightpath.example", "Dana Fox", "Call with Birch", "interview_booked", "Birch", { date: "2026-12-15" }),
  ] })
  assert.deepEqual(g.upcoming.filter((u) => /^email-(rd|cl|sd)-/.test(u.id)).map((u) => u.id).sort(), ["email-rd-1", "email-cl-1", "email-rd-2", "email-cl-2", "email-sd-1", "email-sd-2"].sort())
})

test("graph: a lone first name in a booking tool's subject does not tie it to a recruiter", () => {
  const g = graphWith({ emails: [
    email("fn-tool", 3, "noreply@booking.example", "Slotwise", "Meeting scheduled for Alex <> Sam", "interview_booked", null, { date: "2026-12-14" }),
    email("fn-moved", 1, "sam@brightpath.example", "Sam", "Call moved to Tue 15 Dec", "interview_request", null, { date: "2026-12-15" }),
    email("fn-two", 3, "noreply@booking.example", "Slotwise", "Meeting scheduled for Alex <> Sam Reed", "interview_booked", null, { date: "2026-12-16" }),
    email("fn-moved2", 1, "sam@brightpath.example", "Sam Reed", "Call moved to Fri 18 Dec", "interview_request", null, { date: "2026-12-18" }),
  ] })
  assert.deepEqual(g.upcoming.filter((u) => u.id.startsWith("email-fn-")).map((u) => u.id).sort(), ["email-fn-moved", "email-fn-moved2", "email-fn-tool"])
})

const rowsOf = (prefix, ...extra) => graphWith({ emails: extra.map((x) => email(...x)) }).upcoming.filter((u) => u.id.startsWith(`email-${prefix}-`)).map((u) => [u.id, u.start])
const dana = ["dana@brightpath.example", "Dana Fox"]

test("graph: a dated rebooking request replaces the old reminder across calendar senders", () => {
  const role = { roleId: "orbit", role: "Engineer" }
  const reminder = (id, days, at) => email(id, days, ...dana, "Upcoming interview", "interview_booked", "Orbit", { ...role, at })
  const start = "2026-12-17T17:00:00Z"
  const old = reminder("old", 4, "2026-12-12T15:00:00Z")
  const request = email("move", 2, ...dana, "No availability this week", "interview_request", "Orbit",
    { ...role, date: "2026-12-14", summary: "No problem, please rebook for the week of December 14." })
  const next = reminder("next", 1, start)
  const events = [{ id: "slot", title: "Orbit interview", start, company: "Orbit", roleId: "orbit" }]
  const invite = email("invite", 0.5, "calendar@example.org", "Calendar", "Updated invitation: Orbit interview",
    "interview_booked", "Orbit", { ...role, at: start, reschedule: true })
  const roles = [{ id: "orbit", title: "Engineer", company: "Orbit", stage: "loop" }]
  const past = reminder("past", 3, "2026-12-07T11:00:00Z")
  const g = graphWith({ roles, events, emails: [past, old, request, next, invite] })
  for (const rows of [g.upcoming, g.meetings]) {
    assert.deepEqual(rows.filter((m) => m.company === "Orbit").map((m) => m.id), ["event-slot"])
  }
  assert.ok(g.hiddenEmailIds.includes("old"))
  assert.equal(g.roles.find((r) => r.id === "orbit").meetingAt, "2026-12-17T17:00:00.000Z")
  const other = graphWith({ roles, emails: [old, { ...request, role: "Designer" }, next] })
  assert.ok(other.meetings.some((m) => m.id === "email-old"))
})

test("graph: a request to book another round explicitly keeping the first is not a rebooking", () => {
  const old = email("screen", 3, ...dana, "Screen booked", "interview_booked", "Orbit", { date: "2026-12-14", role: "Engineer" })
  for (const phrase of ["No need to rebook", "We can't rebook", "We cannot rebook", "No need to ask Alex to rebook"]) {
    const request = email("technical", 1, ...dana, "Technical round", "interview_request", "Orbit", {
      date: "2026-12-17", role: "Engineer", summary: `${phrase} the screen. Please book the technical interview.`
    })
    const g = graphWith({ emails: [old, request] })
    assert.ok(g.meetings.some((m) => m.id === "email-screen"), phrase)
    assert.ok(!g.hiddenEmailIds.includes("screen"))
  }
})

test("graph: an unlabelled rebooking cannot erase two distinct rounds", () => {
  const book = (id, days, subject, date) => email(id, days, ...dana, subject, "interview_booked", "Orbit", { date, role: "Engineer" })
  const screen = book("screen", 4, "Invitation: Screen @ Tuesday", "2026-12-12")
  const technical = book("technical", 3, "Invitation: Technical @ Wednesday", "2026-12-13")
  const request = email("request", 2, ...dana, "Technical interview", "interview_request", "Orbit", {
    date: "2026-12-15", role: "Engineer", summary: "Please rebook the technical interview for Friday."
  })
  const update = book("update", 1, "Updated invitation: Technical @ Friday", "2026-12-15")
  for (const date of ["2026-12-13", screen.date]) {
    const g = graphWith({ emails: [screen, { ...technical, date }, request, update] })
    assert.deepEqual(g.meetings.filter((m) => m.company === "Orbit").map((m) => m.id), ["email-screen", "email-update"])
  }
})

test("graph: a previous move does not leave a second candidate for rebooking", () => {
  const book = (id, days, subject, date) => email(id, days, ...dana, subject, "interview_booked", "Orbit", { date })
  const old = book("first", 3, "Invitation: Screen @ Tuesday", "2026-12-10")
  const moved = book("second", 2, "Updated invitation: Screen @ Friday", "2026-12-11")
  const request = email("request", 1, ...dana, "Next steps", "interview_request", "Orbit",
    { date: "2026-12-12", summary: "Please rebook for Saturday." })
  const g = graphWith({ emails: [request, old, moved] })
  assert.ok(!g.meetings.some((m) => m.company === "Orbit"))
  assert.ok(g.hiddenEmailIds.includes("second"))
})

test("graph: an undated reschedule request erases no booking", () => {
  assert.deepEqual(rowsOf("ud", ["ud-a", 3, ...dana, "Call booked", "interview_booked", "Alder", { date: "2026-12-14" }], ["ud-b", 1, ...dana, "Can we reschedule?", "interview_request", "Alder"]), [["email-ud-a", "2026-12-14"]])
})

test("graph: a replacement dated past the window still supersedes", () => {
  assert.deepEqual(rowsOf("fw", ["fw-a", 3, ...dana, "Call booked", "interview_booked", "Alder", { date: "2026-12-14" }], ["fw-b", 1, ...dana, "Call rescheduled to January", "interview_booked", "Alder", { date: "2027-01-12" }]), [])
})

test("graph: conflicting cards never supersede each other", () => {
  assert.deepEqual(rowsOf("rc", ["rc-a", 3, ...dana, "Call booked", "interview_booked", null, { date: "2026-12-14", roleId: "r-applied" }], ["rc-b", 1, ...dana, "Call booked", "interview_booked", null, { date: "2026-12-14", roleId: "r-lead" }], ["rc-c", 2, ...dana, "Call rescheduled", "interview_booked", null, { date: "2026-12-16", roleId: "r-proc" }]).map((r) => r[0]).sort(), ["email-rc-a", "email-rc-b", "email-rc-c"])
})

test("graph: a cancelled reschedule still retires the booking it replaced", () => {
  assert.deepEqual(rowsOf("cx", ["cx-a", 3, ...dana, "Call booked", "interview_booked", "Alder", { date: "2026-12-14" }], ["cx-b", 1, ...dana, "Updated invitation: call", "interview_booked", "Alder", { date: "2026-12-15", cancelled: true }]), [])
})

test("graph: a later booking replaces an earlier proposal", () => {
  assert.deepEqual(rowsOf("pr", ["pr-a", 3, ...dana, "Call booked", "interview_booked", "Alder", { date: "2026-12-14" }], ["pr-b", 2, ...dana, "Call rescheduled to the 15th", "interview_request", "Alder", { date: "2026-12-15" }], ["pr-c", 1, ...dana, "Call confirmed", "interview_booked", "Alder", { date: "2026-12-16" }]), [["email-pr-c", "2026-12-16"]])
})

test("graph: a cancelled invitation for another round removes no booking", () => {
  assert.deepEqual(rowsOf("rn", ["rn-a", 3, ...dana, "Invitation: Phone screen @ Mon Dec 14 2pm", "interview_booked", "Alder", { date: "2026-12-14" }], ["rn-b", 1, ...dana, "Cancelled event: Updated invitation: Technical panel @ Tue Dec 15", "interview_booked", "Alder", { date: "2026-12-15", cancelled: true }]), [["email-rn-a", "2026-12-14"]])
})

test("graph: a confirmation for one round leaves another round's proposal", () => {
  assert.deepEqual(rowsOf("rp", ["rp-a", 3, ...dana, "Invitation: Technical panel @ Tue Dec 15", "interview_request", "Alder", { date: "2026-12-15" }], ["rp-b", 1, ...dana, "Invitation: Phone screen @ Wed Dec 16", "interview_booked", "Alder", { date: "2026-12-16" }]).map((r) => r[0]).sort(), ["email-rp-a", "email-rp-b"])
})

test("graph: a booking tool's confirmation naming an earlier proposer replaces the proposal", () => {
  assert.deepEqual(rowsOf("sy", ["sy-a", 3, ...dana, "Call on the 14th?", "interview_request", null, { date: "2026-12-14" }], ["sy-b", 1, "noreply@booking.example", "Cal.com", "Meeting scheduled for Alex <> Dana Fox", "interview_booked", null, { date: "2026-12-16" }]), [["email-sy-b", "2026-12-16"]])
})

test("graph: a cancelled update of the same round retires the earlier booking", () => {
  assert.deepEqual(rowsOf("sr", ["sr-a", 3, ...dana, "Invitation: Phone screen @ Mon Dec 14 2pm", "interview_booked", "Alder", { date: "2026-12-14" }], ["sr-b", 1, ...dana, "Cancelled event: Updated invitation: Phone screen @ Tue Dec 15 2pm", "interview_booked", "Alder", { date: "2026-12-15", cancelled: true }]), [])
})

test("graph: two rounds for one company on one day are two rows", () => {
  assert.deepEqual(rowsOf("dr", ["dr-a", 3, "no-reply@alder.example", "Alder", "Invitation: Systems design @ Wed Dec 16", "interview_request", "Alder", { date: "2026-12-16" }], ["dr-b", 1, "no-reply@alder.example", "Alder", "Invitation: Coding interview @ Wed Dec 16", "interview_booked", "Alder", { date: "2026-12-16" }]).map((r) => r[0]).sort(), ["email-dr-a", "email-dr-b"])
})

test("graph: a person's mail naming an earlier sender does not replace their proposal", () => {
  assert.deepEqual(rowsOf("pn", ["pn-a", 3, ...dana, "Call on the 14th?", "interview_request", null, { date: "2026-12-14" }], ["pn-b", 1, "riley@brightpath.example", "Riley Chen", "Intro call confirmed", "interview_booked", null, { date: "2026-12-16", summary: "Intro with Dana Fox" }]).map((r) => r[0]).sort(), ["email-pn-a", "email-pn-b"])
})

test("graph: a move to the final round is not a reschedule, nor is a changed dress code", () => {
  assert.deepEqual(rowsOf("fr", ["fr-a", 3, ...dana, "Phone screen confirmed", "interview_booked", "Alder", { date: "2026-12-14" }], ["fr-b", 1, ...dana, "You have moved to the final round, free on the 18th?", "interview_request", "Alder", { date: "2026-12-18" }]).map((r) => r[0]).sort(), ["email-fr-a", "email-fr-b"])
  assert.deepEqual(rowsOf("dc", ["dc-a", 3, ...dana, "Onsite booked", "interview_booked", "Alder", { date: "2026-12-14" }], ["dc-b", 1, ...dana, "Onsite booked; dress code changed to casual", "interview_booked", "Alder", { date: "2026-12-16" }]).map((r) => r[0]).sort(), ["email-dc-a", "email-dc-b"])
})

test("graph: a dismissed booking or request keeps its company in play, a dismissed pitch does not", () => {
  const g = graphWith({ emails: [
    email("dp-1", 3, "lee@sedge.example", "Lee Moss", "Call booked", "interview_booked", "Sedge", { dismissed: true, date: "2026-12-14" }),
    email("dp-2", 2, "lee@sedge.example", "Lee Moss", "Pick a time", "interview_request", "Sedge", { dismissed: true }),
    email("dp-3", 2, "lee@reed.example", "Lee Moss", "Role at Reed", "lead", "Reed", { dismissed: true }),
  ] })
  assert.deepEqual([statusOf(g, "Sedge")?.status, !!statusOf(g, "Reed")], ["in_process", false])
})

test("graph: agencies with no named person stay apart by full domain", () => {
  const g = graphWith({ emails: [
    email("fd-1", 2, "sam@recruiting.brightpath.example", "Brightpath", "Interview with the team", "interview_request", "Fennel Works", { roleId: "r-applied" }),
    email("fd-2", 1, "sam@recruiting.fairway.example", "Fairway", "Interview with the team", "interview_request", "Fennel Works", { roleId: "r-applied" }),
  ] })
  assert.deepEqual(statusOf(g, "Fennel Works").agencies.map((a) => a.firm).sort(), ["recruiting.brightpath.example", "recruiting.fairway.example"])
})

test("graph: an interview email with no sender or company supersedes nothing", () => {
  const g = graphWith({ emails: [
    email("nf-a", 3, "", "", "Call booked", "interview_booked", null, { date: "2026-12-14" }),
    email("nf-b", 1, undefined, undefined, "Call booked", "interview_booked", null, { date: "2026-12-15" }),
    email("nf-c", 2, "dana@brightpath.example", "Dana Fox", "Call booked", "interview_booked", null, { date: "2026-12-16" }),
  ] })
  assert.deepEqual(g.upcoming.filter((u) => u.id.startsWith("email-nf-c")).length, 1)
})

test("graph: a company with no card whose every email was dismissed is not listed", () => {
  const g = graphWith({ emails: [
    email("dm-1", 3, "lee@sedge.example", "Lee Moss", "Role at Sedge", "lead", "Sedge", { dismissed: true }),
    email("dm-2", 2, "lee@sedge.example", "Lee Moss", "Role at Sedge, again", "lead", "Sedge", { dismissed: true }),
    email("dm-3", 2, "lee@reed.example", "Lee Moss", "Role at Reed", "lead", "Reed", { dismissed: true }),
    email("dm-4", 1, "lee@reed.example", "Lee Moss", "Reed follow-up", "lead", "Reed"),
    email("dm-5", 1, "lee@larkspur.example", "Lee Moss", "Role at Larkspur", "lead", "Larkspur", { dismissed: true }),
  ] })
  assert.deepEqual([!!statusOf(g, "Sedge"), !!statusOf(g, "Reed"), !!statusOf(g, "Larkspur")], [false, true, true], "a live email or a card keeps the company")
})

test("graph: one recruiter is one agency, however the name is cased", () => {
  const g = graphWith({ emails: [
    email("ag-1", 2, "tamsin@brightpath.example", "Tamsin Orr", "Interview with the team", "interview_request", "Fennel Works", { roleId: "r-applied" }),
    email("ag-2", 1, "tamsin@brightpath.example", "tamsin  orr", "Interview with the team", "interview_request", "Fennel Works", { roleId: "r-applied" }),
  ] })
  assert.deepEqual(statusOf(g, "Fennel Works").agencies.map((a) => a.name.toLowerCase()), ["tamsin orr"])
})

test("graph --counts: integers only, no names, never writes", () => {
  const { put, run, stamp } = workspace()
  seed(put)
  const before = stamp()
  const out = run("graph", "--counts", "--now", NOW).toString()
  assert.deepEqual(stamp(), before, "the DB is unchanged")
  const leaves = (o) => Object.values(o).flatMap((v) => (typeof v === "object" ? leaves(v) : [v]))
  const c = JSON.parse(out)
  assert.ok(leaves(c).every(Number.isInteger))
  assert.deepEqual([c.yourTurn, c.cold, c.personal], [2, 2, 0], "Pat and Acme are yours; Sam and Priya's pitches are cold")
  assert.equal(workspace().runFails("graph", "--now", "garbage").status, 2)
  for (const name of ["Sam", "Reyes", "Kestrel", "Halberd", "Priya", "Orchid", "Larkspur", "agency"]) assert.ok(!out.includes(name), name)

  const empty = workspace()
  const zero = JSON.parse(empty.run("graph", "--counts"))
  assert.ok(leaves(zero).length > 0 && leaves(zero).every((n) => n === 0))
})

test("graph: a booking from the same counterparty closes a request that names no company", () => {
  const request = ["req", 3, "dana@willow.example", "Dana Okafor", "Availability for an interview", "interview_request", null]
  assert.ok(!replyNames(request, ["book", 1, "dana@willow.example", "Dana Okafor", "Interview booked", "interview_booked", "Quill Works"]).includes("Dana Okafor"))
  assert.ok(replyNames(request, ["other", 1, "lee@elsewhere.example", "Lee Moss", "Interview booked", "interview_booked", "Quill Works"]).includes("Dana Okafor"), "another counterparty's booking does not")
})

const conv = (g, name) => g.conversations.find((r) => r.name === name)
const pitchFrom = (id, days, name, more = {}) => email(id, days, `${id}@talent.example`, name, "Role for you", "lead", "Sable", more)

test("graph: turn is yours for an open ask type, even first contact, and the row's newest is that ask", () => {
  const g = graphWith({ emails: [email("pk-pitch", 0.5, "pat@halberd.example", "Pat Kim", "Another role", "lead", "Other Co")] })
  const pat = conv(g, "Pat Kim")
  assert.deepEqual([pat.turn, pat.newest.id, pat.newest.type], ["yours", "hb", "interview_request"], "the newer pitch about another job does not hide the request")
  assert.deepEqual([conv(g, "Sam Reyes").turn, conv(g, "Sam Reyes").engaged, conv(g, "Sam Reyes").dismissIds.sort()], ["cold", false, ["sam1", "sam2"]])
})

test("graph: an engaged person's pitch after their last reply is yours, one before it is cold", () => {
  const g = graphWith({ emails: [pitchFrom("qa-old", 40, "Quinn Ames", { replied: true }), pitchFrom("qa-new", 1, "Quinn Ames", { company: "Sable Two" })] })
  assert.deepEqual([conv(g, "Quinn Ames").turn, conv(g, "Quinn Ames").repliedAt], ["yours", new Date(Date.parse(NOW) - 40 * 864e5).toISOString()])
  // The pitch is about Alpha, received before a replied email about Beta: an open row, but cold.
  const h = graphWith({ emails: [
    pitchFrom("rb-pitch", 5, "Rory Bell", { company: "Alpha" }),
    pitchFrom("rb-replied", 2, "Rory Bell", { company: "Beta", replied: true }),
  ] })
  assert.deepEqual([conv(h, "Rory Bell").turn, conv(h, "Rory Bell").engaged, conv(h, "Rory Bell").newest.id], ["cold", true, "rb-pitch"])
})

test("graph: a replied flag that is not exactly true, or is another person's, is not engagement", () => {
  const g = graphWith({ emails: [
    pitchFrom("qa-old", 40, "Quinn Ames", { replied: "yes" }), pitchFrom("qa-new", 1, "Quinn Ames", { company: "Sable Two" }),
    pitchFrom("lo-new", 1, "Lou Ames"), pitchFrom("sk-old", 40, "Skye Ames", { replied: true }),
  ] })
  assert.deepEqual([conv(g, "Quinn Ames").turn, conv(g, "Lou Ames").turn, conv(g, "Quinn Ames").repliedAt], ["cold", "cold", undefined])
})

test("graph: mail on a card in process engages a pitcher, a shortlist card does not", () => {
  const g = graphWith({ emails: [pitchFrom("on-screen", 1, "Ona Reed", { roleId: "r-proc" }), pitchFrom("on-list", 1, "Lia Reed", { roleId: "r-lead" })] })
  assert.deepEqual([conv(g, "Ona Reed").turn, conv(g, "Lia Reed").turn, conv(g, "Lia Reed").engaged], ["yours", "cold", false])
})

const linkedinNotice = (id, name, body) => email(id, 1, "messages-noreply@linkedin.com", `${name} via LinkedIn`, `${name} messaged you`, "recruiter_message", "Coinbase", { body })

test("graph: a LinkedIn notice that you both work at a company is personal and makes no company row", () => {
  const g = graphWith({ emails: [linkedinNotice("mm", "Manjiri Moghe", "You both work at Coinbase")] })
  assert.deepEqual([conv(g, "Manjiri Moghe").turn, conv(g, "Manjiri Moghe").kind], ["personal", "personal"])
  assert.deepEqual(conv(g, "Manjiri Moghe").dismissIds, ["mm"])
  assert.ok(!statusOf(g, "Coinbase"))
  const { put, run } = workspace()
  put("emails", "mm", { subject: "Manjiri Moghe messaged you", from: "messages-noreply@linkedin.com", fromName: "Manjiri Moghe via LinkedIn", received: ago(1), status: "new", type: "recruiter_message", company: "Coinbase", body: "You both work at Coinbase" })
  assert.equal(JSON.parse(run("graph", "--counts", "--now", NOW)).personal, 1)
})

test("graph: a non-string body is ignored, and only a LinkedIn sender can be personal", () => {
  const g = graphWith({ emails: [
    linkedinNotice("mm-num", "Num Person", 42), linkedinNotice("mm-obj", "Obj Person", { a: 1 }),
    email("intro", 1, "ian@sable.example", "Ian Bloom", "Intro", "lead", "Sable", { body: "I'd like to introduce you both. You both work at Sable" }),
  ] })
  assert.deepEqual(["Num Person", "Obj Person", "Ian Bloom"].map((n) => conv(g, n).turn), ["cold", "cold", "cold"])
  assert.ok(statusOf(g, "Sable"), "the non-LinkedIn pitch still makes its company row")
})

test("graph: a replied reschedule request hides the original request for the same job", () => {
  const g = graphWith({ emails: [
    email("rs-1", 5, "ada@orchid.example", "Ada Lowe", "Interview times", "interview_request", "Orchid"),
    email("rs-2", 1, "ada@orchid.example", "Ada Lowe", "New times", "interview_request", "Orchid", { replied: true }),
  ] })
  assert.equal(conv(g, "Ada Lowe"), undefined)
})

test("graph: a LinkedIn 'Message replied' notice alone is engagement, so the row is yours", () => {
  const g = graphWith({ emails: [email("mr-1", 1, "messages-noreply@linkedin.com", "Orla Finn via LinkedIn", "Message replied: Platform role at Orchid", "recruiter_message", "Orchid")] })
  assert.equal(conv(g, "Orla Finn").turn, "yours")
})

test("graph: people whose names have no Latin letters are separate conversations", () => {
  const g = graphWith({ emails: [
    email("zh-old", 20, "wei@alpha.example", "张 伟", "Role at Alpha", "lead", "Alpha", { replied: true }),
    email("zh-mid", 1, "wei@alpha.example", "张 伟", "Another role at Alpha", "lead", "Alpha"),
    email("zh-new", 1, "na@beta.example", "李 娜", "Role at Beta", "lead", "Beta"),
  ] })
  const rows = g.conversations.filter((r) => ["张 伟", "李 娜"].includes(r.name)).sort((x, y) => x.name.localeCompare(y.name))
  assert.deepEqual(rows.map((r) => [r.name, r.turn]), [["张 伟", "yours"], ["李 娜", "cold"]], "one person's reply does not engage the other")
  assert.notEqual(rows[0].key, rows[1].key)
})

test("graph: an ask-type LinkedIn email that is also a personal notice is still yours", () => {
  const g = graphWith({ emails: [email("pa-1", 1, "messages-noreply@linkedin.com", "Pia Ward via LinkedIn", "Pia Ward messaged you", "interview_request", "Coinbase", { body: "Interview? You both work at Coinbase" })] })
  assert.equal(conv(g, "Pia Ward").turn, "yours")
  assert.equal(statusOf(g, "Coinbase")?.status, "in_process")
})

test("graph: a folded older copy of an answered ask does not resurface", () => {
  const g = graphWith({ emails: [
    email("fo-old", 3, "fay@orchid.example", "Fay Moss", "Interview times", "interview_request", "Orchid", { status: "done", foldedInto: "fo-new" }),
    email("fo-new", 1, "fay@orchid.example", "Fay Moss", "Interview times", "interview_request", "Orchid", { replied: true }),
  ] })
  assert.equal(conv(g, "Fay Moss"), undefined)
})

test("graph: two non-Latin recruiters at one firm stay separate rows", () => {
  const g = graphWith({ emails: [
    email("fz-old", 20, "wei@firm.example", "张 伟", "Role at Alpha", "lead", "Alpha", { replied: true }),
    email("fz-mid", 1, "wei@firm.example", "张 伟", "Another role at Alpha", "lead", "Alpha"),
    email("fz-new", 1, "na@firm.example", "李 娜", "Role at Beta", "lead", "Beta"),
  ] })
  const rows = g.conversations.filter((r) => ["张 伟", "李 娜"].includes(r.name)).sort((x, y) => x.name.localeCompare(y.name))
  assert.deepEqual(rows.map((r) => [r.name, r.turn]), [["张 伟", "yours"], ["李 娜", "cold"]])
})

test("graph: a 'Message replied' notice the model typed not_job is still yours", () => {
  const g = graphWith({ emails: [email("mr-nj", 1, "messages-noreply@linkedin.com", "Quin Ray via LinkedIn", "Message replied: hello", "not_job", null)] })
  assert.equal(conv(g, "Quin Ray").turn, "yours")
})

test("graph: a newer personal notice does not hide an engaged person's open pitch", () => {
  const g = graphWith({ emails: [
    pitchFrom("pp-old", 30, "Pru Hale", { replied: true }),
    pitchFrom("pp-pitch", 3, "Pru Hale", { company: "Sable Two" }),
    email("pp-note", 1, "messages-noreply@linkedin.com", "Pru Hale via LinkedIn", "Pru Hale messaged you", "recruiter_message", "Coinbase", { body: "You both work at Coinbase" }),
  ] })
  assert.deepEqual([conv(g, "Pru Hale").turn, conv(g, "Pru Hale").newest.id], ["yours", "pp-pitch"])
})

test("graph: names with combining marks are people, and stay separate rows", () => {
  const g = graphWith({ emails: [
    email("cm-old", 20, "a@firm.example", "Jose\u0301 Diaz", "Role at Alpha", "lead", "Alpha", { replied: true }),
    email("cm-mid", 1, "a@firm.example", "Jose\u0301 Diaz", "Another role", "lead", "Alpha"),
    email("cm-new", 1, "b@firm.example", "Rene\u0301 Roy", "Role at Beta", "lead", "Beta"),
  ] })
  const rows = g.conversations.filter((r) => /Diaz|Roy/.test(r.name)).map((r) => [r.name.normalize("NFC"), r.turn]).sort()
  assert.deepEqual(rows, [["José Diaz", "yours"], ["René Roy", "cold"]])
})

test("graph: a later rejection on the same card closes an ask from any sender, another card's does not", () => {
  const ask = email("rj-ask", 4, "rec@brightpath.example", "Rae Cole", "Interview?", "interview_request", "Fennel Works", { roleId: "r-applied" })
  const reject = (roleId) => email("rj-no", 1, "no-reply@greenhouse.io", "Fennel Works Recruiting", "Your application", "rejection", "Fennel Works", { roleId })
  assert.equal(conv(graphWith({ emails: [ask, reject("r-applied")] }), "Rae Cole"), undefined)
  assert.equal(conv(graphWith({ emails: [ask, reject("r-proc")] }), "Rae Cole")?.turn, "yours")
})

test("graph: booked is future interviews at companies with no open card, one per company", () => {
  const at = (day) => `2026-12-${day}T15:00:00.000Z`
  const events = [
    { id: "b-mercor", title: "Interview with Mercor", start: at(14), calendar: "Work", company: "Mercor" },
    { id: "b-coffee", title: "Coffee with Sam", start: at(14), calendar: "Work", company: "Zephyr" }, // company from an attendee's mail, not the title
    { id: "b-past", title: "Interview with Plover", start: "2026-12-01T15:00:00.000Z", calendar: "Work", company: "Plover" },
    { id: "b-none", title: "Phone screen", start: at(16), calendar: "Work" },
    { id: "b-pdt", title: "PDT Partners Interview Confirmation", start: at(15), calendar: "Work", company: "PDT Partners" },
    { id: "b-card", title: "Interview with Orchard", start: at(15), calendar: "Work", company: "Orchard" },
  ]
  const dated = (id, company, type, date, more = {}) => email(id, 1, `no-reply@${id}.example`, company, "Interview", type, company, { date, ...more })
  const emails = [
    dated("pdt", "PDT Partners", "interview_booked", "2026-12-15"),
    dated("quokka", "Quokka", "interview_request", "2026-12-15"),
    dated("plover", "Plover", "interview_booked", "2026-12-01"),
    dated("heron", "Heron", "interview_booked", "2026-12-15", { cancelled: true }),
    dated("dismissed", "Gannet", "interview_booked", "2026-12-15", { dismissed: true }),
    dated("feb", "Egret", "interview_booked", "2026-02-30"),
    dated("nocompany", null, "interview_booked", "2026-12-15"),
    dated("kite", "Kite", "interview_booked", "2026-12-20"),
    email("own", 1, "dana@brightpath.example", "Dana Fox", "Interview", "interview_booked", "Brightpath", { date: "2026-12-15", sender_type: "agency" }),
    dated("orchard", "Orchard", "interview_booked", "2026-12-15"),
  ]
  const roles = [{ id: "r-orchard", company: "Orchard", stage: "screen" }, { id: "r-kite", company: "Kite", stage: "closed" }]
  const g = graphWith({ emails, events, roles })
  assert.deepEqual(g.booked.map((b) => [b.company, b.source]), [["Mercor", "calendar"], ["PDT Partners", "calendar"], ["Kite", "email"]], "a card at Orchard removes it, a closed one at Kite does not")
  assert.ok(g.upcoming.some((u) => u.id === "event-b-coffee"), "the coffee stays in upcoming")
  assert.ok(!g.booked.some((b) => b.company === "Zephyr"), "a company named only by an attendee's mail books nothing")
  assert.equal(JSON.stringify(g.booked).includes("roleId"), false)
})

test("graph: the board, calendar and research use the same confirmed slot even when Calendar still has the old one", () => {
  const start = "2026-12-14T15:00:00.000Z"
  const moved = "2026-12-14T18:00:00.000Z"
  const title = "Interview with Birch"
  const invite = (id, days, at, more = {}) => email(id, days, "no-reply@birch.example", "Birch", `Invitation: ${title} @ ${at}`, "interview_booked", "Birch", { at, ...more })
  const g = graphWith({
    events: [
      { id: "old", title, company: "Birch", start },
      { id: "new", title, company: "Fennel Works", roleId: "r-applied", start: moved },
      { id: "other", title: "Interview with Cedar", company: "Cedar", start },
    ],
    emails: [invite("initial", 3, start), invite("moved", 1, moved, { reschedule: true }),
      email("bad", 1, "x@example.org", "X", "Booked", "interview_booked", "Broken", { date: "2026-02-30" })],
  })
  const card = g.roles.find((r) => r.company === "Birch")
  assert.equal(card.meetingAt, moved)
  assert.deepEqual(g.events.filter((e) => ["old", "new", "other"].includes(e.id)).map((e) => [e.id, e.company]), [["new", "Birch"], ["other", "Cedar"]])
  assert.deepEqual(g.meetings.filter((m) => m.company === "Birch").map((m) => m.roleId), [card.id])
  assert.deepEqual(g.upcoming.filter((m) => m.company === "Birch").map((m) => m.id), ["event-new"])
  assert.ok(g.hiddenEmailIds.includes("initial"))
  assert.ok(!g.meetings.some((m) => m.company === "Broken"))
})

test("graph: research includes future meetings beyond Home, excludes proposals and respects separate rounds", () => {
  const booking = (id, at) => email(id, 1, "interviews@rotor.example", "Rotor", "Interview confirmed", "interview_booked", "Rotor", { at })
  const g = graphWith({ emails: [
    booking("first", "2027-01-12T15:00:00.000Z"), booking("second", "2027-01-12T17:00:00.000Z"),
    email("proposed", 1, "contact@pine.example", "Pine", "Available?", "interview_request", "Pine", { date: "2026-12-12" }),
  ] })
  assert.deepEqual(g.meetings.filter((m) => m.company === "Rotor").map((m) => m.id), ["email-first", "email-second"])
  assert.ok(!g.meetings.some((m) => m.company === "Pine"))
  assert.ok(!g.upcoming.some((m) => m.company === "Rotor"))
})

test("graph: a cancellation or move at another company cannot erase a calendar meeting", () => {
  const start = "2026-12-14T15:00:00.000Z"
  const invite = (id, company, type, more = {}) => email(id, 2, "recruiter@example.org", "Recruiter",
    `${type === "interview_cancelled" ? "Cancelled event" : "Invitation"}: Interview @ 10:00`, type, company, { at: start, ...more })
  const events = [{ id: "orbit", company: "Orbit", title: "Interview", start }]
  const cancel = invite("cancel", "Finch", "interview_cancelled")
  const booked = invite("booked", "Finch", "interview_booked")
  const moved = invite("move", "Finch", "interview_booked", { days: 1, at: ago(-6), reschedule: true })
  for (const emails of [[cancel], [booked, moved], [cancel, invite("other", "Cedar", "interview_booked")]]) {
    const g = graphWith({ events, emails })
    assert.ok(g.meetings.some((m) => m.id === "event-orbit" && m.company === "Orbit"))
  }
  const cancelled = graphWith({ events, emails: [invite("match", "Orbit", "interview_cancelled")] })
  assert.ok(!cancelled.events.some((e) => e.id === "orbit"))
})

test("graph: a cancellation with a reformatted time clears the booking with or without a calendar entry", () => {
  const start = ago(-3)
  const emails = [
    email("first", 2, "recruiter@orbit.example", "Recruiter", "Invitation: Interview @ Thu 10am", "interview_booked", "Orbit", { at: start }),
    email("cancel", 1, "recruiter@orbit.example", "Recruiter", "Cancelled event: Interview @ Thu 10:00", "interview_cancelled", "Orbit", { at: start }),
  ]
  for (const events of [[], [{ id: "orbit", title: "Interview", start, company: "Orbit" }]]) {
    const g = graphWith({ emails, events })
    assert.ok(!g.meetings.some((m) => m.company === "Orbit"))
    assert.ok(!g.upcoming.some((m) => m.company === "Orbit"))
    assert.ok(!g.roles.some((r) => r.company === "Orbit"))
  }
})

test("graph: each meeting opens its own role even when another role starts at the same time", async (t) => {
  const roles = ["Engineer", "Designer"].map((title) => ({ id: title, company: "Orbit", title, stage: "applied" }))
  const early = "2026-12-14T14:00:00.000Z", late = "2026-12-14T16:00:00.000Z"
  const slots = [["first", "Engineer", early], ["second", "Engineer", late], ["other", "Designer", late]]
  const events = slots.map(([id, roleId, start]) => ({ id, roleId, start, company: "Orbit", title: "Interview" }))
  const emails = slots.map(([id, role, at]) => email(id, 1, "recruiter@orbit.example", "Recruiter",
    "Interview confirmed", "interview_booked", "Orbit", { at, role }))
  for (const input of [{ roles, events }, { roles, emails }]) await t.test(input.events ? "calendar" : "email", () => {
    const g = graphWith(input)
    for (const [id, roleId] of slots) {
      const rowId = input.events ? "event-" + id : "email-" + id
      if (input.events) assert.equal(g.events.find((e) => e.id === id).roleId, roleId)
      for (const rows of [g.meetings, g.upcoming]) assert.equal(rows.find((m) => m.id === rowId)?.roleId, roleId)
    }
  })
})

test("graph: a same-time confirmation belongs only to the named position", () => {
  const roles = ["Engineer", "Designer"].map((title) => ({ id: title, company: "Orbit", title, stage: "applied" }))
  const start = ago(-3)
  const events = roles.map(({ id }) => ({ id, roleId: id, company: "Orbit", title: `Orbit ${id} interview`, start }))
  const emails = [email("design", 1, "recruiter@orbit.example", "Recruiter",
    "Interview confirmed", "interview_booked", "Orbit", { at: start, role: "Designer" })]
  for (const [slots, id] of [[events, "event-Designer"], [events.slice(0, 1), "email-design"]]) {
    const g = graphWith({ roles, emails, events: slots })
    for (const rows of [g.meetings, g.upcoming]) {
      assert.deepEqual(rows.filter((m) => m.company === "Orbit").map((m) => [m.id, m.roleId]).sort(),
        [["event-Engineer", "Engineer"], [id, "Designer"]].sort())
    }
    assert.equal(g.hiddenEmailIds.includes("design"), slots.length === 2)
  }
})

test("graph: a rejected application cannot open a different role's card", () => {
  const at = ago(-3)
  const emails = ["Engineer", "Designer"].map((role) => email(role, 2, "recruiter@orbit.example", "Recruiter",
    "Interview confirmed", "interview_booked", "Orbit", { at, role }))
  emails.push(email("reject", 1, "recruiter@orbit.example", "Recruiter", "Update", "rejection", "Orbit", { role: "Engineer" }))
  const g = graphWith({ emails })
  for (const rows of [g.meetings, g.upcoming]) {
    assert.equal(rows.find((m) => m.id === "email-Engineer").roleId, undefined)
    assert.equal(rows.find((m) => m.id === "email-Designer").roleId, g.roles.find((r) => r.title === "Designer").id)
  }
})

test("graph: a matching calendar invitation wins over conflicting descriptions of one slot", () => {
  const start = ago(-3)
  const events = [{ id: "orbit", title: "Interview with Orbit", company: "Orbit", start }]
  const emails = ["Engineer", "Designer", null].map((role, i) => email(String(i), 1, "recruiter@orbit.example", "Recruiter",
    role ? "Interview confirmed" : "Invitation: Interview with Orbit @ Thu 10am", "interview_booked", "Orbit", { at: start, role }))
  const g = graphWith({ events, emails })
  assert.deepEqual(g.meetings.filter((m) => m.company === "Orbit").map((m) => m.id), ["event-orbit"])
  assert.equal(g.roles.filter((r) => r.company === "Orbit").length, 1)
})

test("graph: an ambiguous calendar title cannot hide either of two simultaneous invitations", () => {
  const start = ago(-3)
  const events = [{ id: "orbit", title: "Interview", company: "Orbit", start }]
  const emails = ["Engineer", "Designer"].map((role) => email(role, 1, "recruiter@orbit.example", "Recruiter",
    "Interview confirmed", "interview_booked", "Orbit", { at: start, role }))
  const g = graphWith({ events, emails })
  assert.equal(g.meetings.find((m) => m.id === "event-orbit").roleId, undefined)
  for (const e of emails) {
    assert.ok(g.meetings.some((m) => m.id === "email-" + e.id))
    assert.ok(!g.hiddenEmailIds.includes(e.id))
  }
})

test("graph: a cancelled move retires only the original slot for its position", () => {
  const start = ago(-3), events = [{ id: "orbit", title: "Interview", company: "Orbit", start }]
  const invite = (id, days, role, at, more = {}) => email(id, days, "recruiter@orbit.example", "Recruiter",
    `Invitation: Interview @ ${at}`, "interview_booked", "Orbit", { at, role, ...more })
  const original = invite("original", 2, "Engineer", start)
  for (const [role, cancelled, keep] of [["Designer", false, true], ["Engineer", true, false]]) {
    const moved = invite("move", 1, role, ago(-4), { reschedule: true, cancelled })
    const g = graphWith({ events, emails: [original, moved] })
    assert.equal(g.events.some((e) => e.id === "orbit"), keep)
    assert.equal(g.meetings.some((m) => m.id === "event-orbit"), keep)
    assert.equal(g.upcoming.some((m) => m.id === "event-orbit"), keep)
  }
})

test("graph: ordinary events stay clickable without changing the board or triggering research", () => {
  const roles = [{ id: "orbit", title: "Engineer", company: "Orbit", stage: "applied" }]
  const events = [
    { id: "lunch", title: "Orbit team lunch", company: "Orbit", start: ago(-3) },
    { id: "linked", title: "Coffee", roleId: "orbit", company: "Orbit", start: ago(-4) },
  ]
  const g = graphWith({ roles, events })
  assert.equal(g.roles.find((r) => r.id === "orbit").stage, "applied")
  assert.equal(statusOf(g, "Orbit").status, "applied")
  assert.ok(!g.meetings.some((m) => m.company === "Orbit"))
  assert.ok(!g.booked.some((m) => m.company === "Orbit"))
  assert.deepEqual(g.upcoming.filter((u) => u.company === "Orbit").map((u) => u.roleId), ["orbit", "orbit"])
})

test("graph: a booking confirms a calendar call named for its participants", () => {
  for (const title of ["Alex Kim and Sam Reyes", "Alex Kim / Sam Reyes"]) {
    const start = ago(-2)
    const g = graphWith({
      events: [{ id: "call", title, company: "Orbit", start }],
      emails: [email("invite", 1, "sam@orbit.example", "Sam Reyes", "Interview confirmed", "interview_booked", "Orbit", { at: start })],
    })
    const card = g.roles.find((r) => r.company === "Orbit")
    assert.equal(card.meetingAt, start)
    assert.equal(g.meetings.find((m) => m.company === "Orbit").id, "event-call")
    assert.equal(g.booked.find((m) => m.company === "Orbit").source, "calendar")
  }
})

test("graph: a generic summary cannot turn a practice session into an interview", () => {
  const subject = "Orbit mock interview"
  const g = graphWith({ emails: [email("practice", 1, "coach@orbit.example", "Coach", subject,
    "interview_booked", "Orbit", { at: ago(-3), summary: "Interview confirmed" })] })
  assert.equal(g.upcoming.find((u) => u.id === "email-practice").detail, subject)
  assert.ok(!g.roles.some((r) => r.company === "Orbit"))
  assert.ok(!g.meetings.some((m) => m.company === "Orbit"))
  assert.ok(!g.booked.some((m) => m.company === "Orbit"))
  assert.equal(statusOf(g, "Orbit"), undefined)
})

test("graph: prep instructions in the confirmation do not turn the interview into practice", () => {
  const g = graphWith({ emails: [email("booking", 1, "recruiter@orbit.example", "Recruiter",
    "Interview confirmed", "interview_booked", "Orbit", { at: ago(-3), summary: "Interview confirmed. Prep notes attached.", body: "Prep for the call." })] })
  assert.equal(g.meetings.find((m) => m.company === "Orbit").id, "email-booking")
  assert.equal(g.roles.find((r) => r.company === "Orbit").stage, "screen")
})

test("graph: an email-only booking supplies activity on the first projection", () => {
  const g = graphWith({ emails: [email("booking", 1, "recruiter@orbit.example", "Recruiter",
    "Interview confirmed", "interview_booked", "Orbit", { at: ago(-3), role: "Engineer" })] })
  assert.deepEqual(g.roles.find((r) => r.company === "Orbit").activity.map((a) => a.emailId), ["booking"])
})

test("graph: handling an offer or request clears the ask and proposal but keeps the process", () => {
  const emails = [
    email("offer", 1, "recruiter@orbit.example", "Recruiter", "Offer", "offer", "Orbit", { dismissed: true }),
    email("ask", 1, "recruiter@finch.example", "Recruiter", "Interview", "interview_request", "Finch", { dismissed: true, date: "2026-12-14" }),
  ]
  const g = graphWith({ emails })
  assert.equal(g.roles.find((r) => r.company === "Orbit")?.stage, "offer")
  assert.equal(g.roles.find((r) => r.company === "Finch")?.stage, "screen")
  assert.ok(!g.conversations.some((c) => emails.some((e) => e.id === c.newest.id)))
  assert.ok(!g.upcoming.some((m) => m.id === "email-ask"))
})

test("graph: a cancelled booking alone cannot make a company row", () => {
  const g = graphWith({ emails: [email("gone", 1, "recruiter@orbit.example", "Recruiter",
    "Interview", "interview_booked", "Orbit", { cancelled: true, date: "2026-12-14" })] })
  assert.equal(statusOf(g, "Orbit"), undefined)
})

test("graph: counts.booked counts the booked rows", () => {
  const { put, run } = workspace()
  seed(put)
  put("events", "c-mercor", { title: "Interview with Mercor", start: "2026-12-14T15:00:00.000Z", calendar: "Work", company: "Mercor" })
  assert.equal(JSON.parse(run("graph", "--counts", "--now", NOW)).booked, 1)
})

test("graph: a dismissed confirmation does not hide another sender's booking for the same company and day", () => {
  const g = graphWith({ emails: [
    email("zen-a", 1, "no-reply@zenith.example", "Zenith", "Interview confirmed", "interview_booked", "Zenith", { date: "2026-12-15", dismissed: true }),
    email("zen-b", 2, "kai@zenith.example", "Kai Moss", "Your interview is booked", "interview_booked", "Zenith", { date: "2026-12-15" }),
  ] })
  assert.deepEqual(g.booked.filter((b) => b.company === "Zenith").map((b) => b.source), ["email"])
})

test("graph: a booking earlier today has gone, and booked rows follow the stored time", () => {
  const at = (hours) => new Date(Date.parse(NOW) + hours * 3600_000).toISOString()
  const booking = (id, company, hours, days = 1) => email(id, days, `no-reply@${id}.example`, company, "Interview confirmed", "interview_booked", company, { date: "2026-12-09", ...(hours === null ? {} : { at: at(hours) }) })
  const g = graphWith({ emails: [
    booking("yarrow", "Yarrow", -2), // ended two hours ago
    booking("walnut", "Walnut", 3),
    booking("vale", "Vale", 1, 2), // the older mail, the earlier slot
    booking("quince", "Quince", null), // no time: stays for its day
  ] })
  const names = g.booked.map((b) => b.company).filter((c) => ["Yarrow", "Walnut", "Vale", "Quince"].includes(c))
  assert.deepEqual(names, ["Quince", "Vale", "Walnut"])
})

test("graph: booking mail naming no company at a Calendar event's minute is that event, and one naming a company isn't hidden by it", () => {
  const at = (hours) => new Date(Date.parse(NOW) + hours * 3600_000).toISOString()
  const booked = (id, hours, name, company) => email(id, 1, `${id}@x.example`, name, "Call booked", "interview_booked", company, { date: "2026-12-10", at: at(hours) })
  const g = graphWith({
    emails: [booked("tw-same", 24, "Dana Fox", null), booked("tw-other", 25, "Riley Chen", null), booked("tw-named", 24, "Lee Moss", "Alder")],
    events: [{ id: "tw-ev", title: "Alex and Dana Fox", start: at(24), calendar: "Work" }],
  })
  // A double booking is two rows: the mail is on one card, the event on another, or only the event has a company.
  const both = (mail, ev) => graphWith({ emails: [email("db-mail", 1, "dana@x.example", "Dana Fox", "Call booked", "interview_booked", null, { date: "2026-12-10", at: at(24), ...mail })], events: [{ id: "db-ev", title: "Intro", start: at(24), calendar: "Work", ...ev }] }).upcoming.filter((u) => u.id.includes("db-")).length
  assert.deepEqual([both({ roleId: "r-applied" }, { roleId: "r-proc" }), both({}, { company: "Beta" }), both({ roleId: "r-applied" }, {})], [2, 2, 2])
  assert.deepEqual(g.upcoming.map((u) => u.id).filter((id) => id.includes("tw-")).sort(), ["email-tw-named", "email-tw-other", "event-tw-ev"])
})

test("graph: a finished morning slot does not hide the same company's afternoon one", () => {
  const at = (hours) => new Date(Date.parse(NOW) + hours * 3600_000).toISOString()
  const g = graphWith({ emails: [
    email("pe-am", 1, "no-reply@peony.example", "Peony", "Interview confirmed", "interview_booked", "Peony", { date: "2026-12-09", at: at(-3) }),
    email("pe-pm", 2, "kai@peony.example", "Kai Moss", "Second interview", "interview_booked", "Peony", { date: "2026-12-09", at: at(3) }),
  ] })
  assert.deepEqual(g.booked.filter((b) => b.company === "Peony").map((b) => b.time), ["15:00"])
})

test("graph: dismissIds is the row's open pitches or personal notices, never a booking from the same person", () => {
  const g = graphWith({ emails: [
    pitchFrom("dp-pitch", 3, "Dee Park"), email("dp-book", 1, "dee@talent.example", "Dee Park", "Interview booked", "interview_booked", "Other Co"),
    linkedinNotice("pn1", "Pia Nash", "You both work at Coinbase"), linkedinNotice("pn2", "Pia Nash", "You both work at Coinbase"),
    email("pn-book", 1, "pia@elsewhere.example", "Pia Nash", "Interview booked", "interview_booked", "Other Co"),
  ] })
  assert.deepEqual(conv(g, "Dee Park").dismissIds, ["dp-pitch"])
  assert.deepEqual(conv(g, "Pia Nash").dismissIds.sort(), ["pn1", "pn2"])
})

test("graph: dismissIds on a your-turn row is its open asks, never a booking from the same person", () => {
  const emails = [
    email("dr-old", 5, "dee@rowan.example", "Dee Rowan", "Interview on the 15th?", "interview_request", "Alder", { date: "2026-12-15" }), // an older ask, same job
    email("dr-ask", 3, "dee@rowan.example", "Dee Rowan", "Can we talk on the 15th?", "interview_request", "Alder", { date: "2026-12-15" }),
    email("dr-book", 1, "dee@rowan.example", "Dee Rowan", "Interview booked", "interview_booked", "Other Co"),
  ]
  const g = graphWith({ emails })
  assert.deepEqual([conv(g, "Dee Rowan").turn, conv(g, "Dee Rowan").dismissIds.sort()], ["yours", ["dr-ask", "dr-old"]])
  // Handled: the row goes, and so does its proposed date in Upcoming.
  const handled = graphWith({ emails: emails.map((e) => (g.conversations.some((c) => c.dismissIds.includes(e.id)) ? { ...e, dismissed: true } : e)) })
  assert.deepEqual([conv(handled, "Dee Rowan"), handled.upcoming.filter((u) => u.company === "Alder")], [undefined, []])
})

test("graph: booked rows sort timed ones by their instant and date-only ones by their local day, over the full window", () => {
  const booking = (id, company, more) => email(id, 1, `no-reply@${id}.example`, company, "Interview confirmed", "interview_booked", company, more)
  const g = graphWith({
    events: [{ id: "b-tern", title: "Interview with Tern", start: "2026-12-10T01:00:00.000Z", calendar: "Work", company: "Tern" }], // 8pm tonight
    emails: [
      booking("umber", "Umber", { date: "2026-12-10" }), // tomorrow, no time
      booking("wren", "Wren", { date: "2027-02-07", at: "2027-02-07T14:00:00.000Z" }), // the window's last day, before it ends at noon
      booking("yew", "Yew", { date: "2027-02-07", at: "2027-02-07T18:00:00.000Z" }), // the same day, after the window
    ],
  })
  assert.deepEqual(g.booked.map((b) => b.company).filter((c) => ["Tern", "Umber", "Wren", "Yew"].includes(c)), ["Tern", "Umber", "Wren"])
})

test("graph: board follows the card: the linked open card, else the company's single open card, else on the board with none", () => {
  const ask = (id, name, company, more = {}) => email(id, 2, `${id}@${id}.example`, name, "Interview?", "interview_request", company, more)
  const g = graphWith({
    roles: [
      { id: "r-tw2", company: "Tidewater", title: "SRE", stage: "applied" },
      { id: "r-pk1", company: "Pike", title: "A", stage: "applied" }, { id: "r-pk2", company: "Pike", title: "B", stage: "applied" },
      { id: "r-pk3", company: "Pike", title: "C", stage: "archived" }, { id: "r-pk4", company: "Pike", title: "D" }, { id: "r-pk5", company: "Pike", title: "E", stage: "constructor" }, { id: "r-pk6", company: "Pike", title: "F", stage: ["screen"] },
      { id: "r-kes", company: "Kestrel", title: "Eng", stage: "applied" },
      { id: "r-nk", company: "Nimbus", title: "Eng", stage: "closed" }, { id: "r-nkl", company: "Nimbus Labs", title: "Eng", stage: "applied" },
      { id: "r-aw", company: "Alphawave", title: "Eng", stage: "applied" },
      { id: "r-sole", company: "Sole Co", title: "Eng", stage: "closed" },
    ],
    emails: [
      ask("gone", "Gail Stone", "Kestrel Labs", { roleId: "r-gone" }),
      ask("closed-only", "Cleo Marsh", "Sole Co", { roleId: "r-sole" }),
      ask("closed-other", "Cass Ford", "Tidewater", { roleId: "r-closed" }),
      ask("pike", "Pia Pike", "Pike"),
      ask("moved", "Mo Vane", "Alphawave", { roleId: "r-hb", from: "mo@talent.example" }),
      ask("agency", "Bea Wright", "Brightpath", { roleId: "r-applied", from: "bea@brightpath.example" }),
      ask("kes", "Kes Short", "Kestrel"), ask("kesl", "Kes Long", "Kestrel Labs"),
      ask("nim", "Nim Short", "Nimbus"),
      ask("n42", "Nan Fourty", 42, { roleId: "r-gone" }),
      ask("nul", "Nina Null", null),
      pitchFrom("lk", 2, "Lou Kane", { company: "Larkspur" }),
      ask("d1", "Dana Both", "Kestrel Labs"), ask("d2", "Dana Both", "Cobalt Health", { from: "d2@d2.example" }),
    ],
  })
  const board = (name) => conv(g, name).board
  assert.deepEqual(board("Pat Kim"), { roleId: "r-hb", cards: 1 }, "no roleId: Halberd LP is Halberd's one open card")
  assert.deepEqual(board("Lou Kane"), { roleId: "r-lead", cards: 1 }, "a cold pitch naming Larkspur")
  assert.equal(board("Gail Stone").roleId, "r-proc", "a stale roleId falls back to the company's card")
  assert.equal(board("Cleo Marsh"), undefined, "a closed card is not on the board")
  assert.equal(board("Cass Ford").roleId, "r-tw2", "a closed roleId yields to the company's one open card")
  assert.deepEqual(board("Pia Pike"), { cards: 2 }, "two open Pike cards; archived, no-stage and unknown-stage cards don't count")
  assert.deepEqual(board("Kes Short"), { roleId: "r-kes", cards: 1 }, "an exact company name beats a near name")
  assert.deepEqual(board("Kes Long"), { roleId: "r-proc", cards: 1 })
  assert.equal(board("Nim Short"), undefined, "a closed Nimbus card is the company: the pitch doesn't jump to Nimbus Labs")
  assert.equal(board("Mo Vane").roleId, "r-aw", "an email naming another employer is that employer's, not the linked card's")
  assert.equal(board("Bea Wright").roleId, "r-applied", "an agency naming itself stays on the card it is linked to")
  assert.equal(board("Nan Fourty"), undefined, "company 42 counts as absent, and a stale roleId links nothing")
  assert.equal(board("Nina Null"), undefined)
  assert.equal(conv(g, "Dana Both").board.cards, 1, "one row, one card")
  assert.ok(conv(g, "Dana Both").board.roleId === "r-proc" || conv(g, "Dana Both").board.roleId === "r-offer")
})

test("graph: via names the agency and its people", () => {
  const talent = (id, name, from, company, more = {}) => email(id, 2, from, name, "Role for you", "lead", company, more)
  const g = graphWith({ emails: [
    talent("cl1", "Ann One", "ann@candidatelabs.example", "Sable"), talent("cl2", "Bo Two", "bo@candidatelabs.example", "Sable"),
    talent("bp1", "Dana Fox", "dana@brightpath.example", "Brightpath", { roleId: "r-applied", sender_type: "agency" }),
    talent("bp2", "Eli Fox", "eli@brightpath.example", "Brightpath", { roleId: "r-applied" }),
    // One named recruiter plus an unnamed mailbox at one firm is one person.
    talent("tm1", "Tia Moss", "tia@teamfirm.example", "Sable"), talent("tm2", "Talent Team", "team@teamfirm.example", "Sable"), talent("tm3", "Jane Smith", "team-uk@teamfirm.example", "Sable"),
    // Bad input: a webmail sender typed agency, an employer's own domain typed agency, and LinkedIn-only mail.
    talent("gm", "Gus Mail", "gus@gmail.com", "Sable", { sender_type: "agency" }),
    talent("own", "Olga Own", "olga@sable.example", "Sable", { sender_type: "agency" }),
  ] })
  const via = (name) => conv(g, name)?.via
  assert.deepEqual([via("Ann One"), via("Bo Two")], [{ name: "candidatelabs", people: 2 }, { name: "candidatelabs", people: 2 }])
  assert.deepEqual(via("Sam Reyes"), { name: "agency", people: 1 })
  assert.equal(via("Pat Kim"), undefined, "an in-house recruiter at the employer's own domain")
  assert.deepEqual([via("Dana Fox")?.name, via("Eli Fox")?.name], ["brightpath", "brightpath"], "an agency naming itself on a Fennel Works card, typed or not")
  assert.deepEqual(via("Tia Moss"), { name: "teamfirm", people: 1 })
  assert.deepEqual([via("Gus Mail"), via("Olga Own"), via("Priya Shah")], [undefined, undefined, undefined])
  assert.deepEqual(statusOf(g, "Kestrel Labs").agencies, [{ name: "Sam Reyes", firm: "agency.example" }])
})

test("graph: via's employer is the linked card's company at any stage, and people count only rows that get a via", () => {
  const card = (id, company, stage) => ({ id, company, title: "Engineer", stage, stageAt: Date.parse(ago(20)) })
  const naming = (id, name, roleId) => email(id, 2, `${id}@brightpath.example`, name, "Role for you", "lead", "Brightpath", { roleId })
  const g = graphWith({
    roles: [card("r-zeta", "Zeta Corp", "closed"), card("r-y0", "Yarn Co", "closed"), card("r-y1", "Yarn Co", "applied"), card("r-y2", "Yarn Co", "applied")],
    emails: [
      naming("cz", "Cora Zed", "r-zeta"), naming("cy", "Yuri Yarn", "r-y0"),
      // Same firm, but in-house at its own domain and a personal notice: neither is an agency person.
      email("cl1", 2, "ann@candidatelabs.example", "Ann One", "Role for you", "lead", "Sable"),
      email("cl2", 2, "bo@candidatelabs.example", "Bo Own", "Role for you", "lead", "Candidatelabs"),
      email("pm1", 9, "pam@candidatelabs.example", "Pam Pale", "Old pitch", "lead", "Sable", { dismissed: true }),
      email("pm2", 1, "messages-noreply@linkedin.com", "Pam Pale via LinkedIn", "Pam Pale messaged you", "recruiter_message", null, { body: "You both work at Sable" }),
    ],
  })
  assert.equal(conv(g, "Cora Zed").board, undefined)
  assert.equal(conv(g, "Cora Zed").via?.name, "brightpath", "a closed linked card still names the employer")
  assert.deepEqual([conv(g, "Yuri Yarn").board, conv(g, "Yuri Yarn").via?.name], [{ cards: 2 }, "brightpath"], "two open cards: still not the agency's own")
  assert.equal(conv(g, "Pam Pale").turn, "personal")
  assert.deepEqual(conv(g, "Bo Own").via, undefined)
  assert.deepEqual(conv(g, "Ann One").via, { name: "candidatelabs", people: 1 })
})

test("graph: status lists a company's named people and single card", () => {
  const card = (id, company, stage) => ({ id, company, title: "Engineer", stage, stageAt: Date.parse(ago(20)) })
  const lead = (id, name, from, company, more = {}) => email(id, 8, from, name, "Role for you", "lead", company, { dismissed: true, ...more })
  const g = graphWith({
    roles: [card("r-pk1", "Pike", "applied"), card("r-pk2", "Pike", "applied")],
    emails: [
      lead("cb", "Kit Moss", "kit@candidatelabs.example", "Cobalt Health"), // handled, but the company has a card
      lead("g1", "Ria Cole", "careers@agency.example", "Kestrel Labs"), // a display name on a role-style mailbox
      lead("g2", "", "careers@agency.example", "Kestrel Labs"),
      lead("g3", "Talent Team", "team@agency.example", "Kestrel Labs"),
      lead("g4", "张 伟", "zw@agency.example", "Kestrel Labs"), lead("g5", "李 娜", "ln@agency.example", "Kestrel Labs"),
      lead("g6", "Nan Fourty", "nan@agency.example", 42),
      lead("ghost", "Gil Hart", "gil@candidatelabs.example", "Ghost Co"), // only a dismissed pitch, no card
      email("pn", 1, "messages-noreply@linkedin.com", "Pam Pale via LinkedIn", "Pam Pale messaged you", "recruiter_message", "Kestrel Labs", { body: "You both work at Kestrel Labs" }),
    ],
  })
  const people = (name) => (statusOf(g, name).people ?? []).map((p) => [p.name, p.via])
  assert.deepEqual(people("Kestrel Labs").sort(), [["Sam Reyes", "agency"], ["张 伟", "agency"], ["李 娜", "agency"]].sort(), "Sam once, though current and agency; no mailbox, notice or company 42")
  assert.deepEqual(statusOf(g, "Kestrel Labs").people.find((p) => p.name === "Sam Reyes").key, "person:sam-reyes")
  assert.deepEqual(people("Cobalt Health"), [["Kit Moss", "candidatelabs"]])
  assert.deepEqual(people("Halberd"), [["Pat Kim", undefined]], "in-house: no via")
  assert.deepEqual([statusOf(g, "Kestrel Labs").card, statusOf(g, "Cobalt Health").card, statusOf(g, "Halberd").card], ["r-proc", "r-offer", "r-hb"])
  assert.deepEqual([statusOf(g, "Pike").card, statusOf(g, "Tidewater").card, statusOf(g, "Pike").people], [undefined, undefined, undefined], "two open cards, or only a closed one: no single card")
  assert.equal(statusOf(g, "Ghost Co"), undefined, "known limit: a dismissed pitch with no card is not in status, so its recruiter is not searchable")
  assert.ok(!JSON.stringify(g.status).includes("Gil Hart") && !JSON.stringify(g.status).includes("Pam Pale") && !JSON.stringify(g.status).includes("Nan Fourty"))
})

test("graph: via uses the one employer rule: the email's named employer beats a linked card, and an unknown employer needs an agency", () => {
  const g = graphWith({
    roles: [{ id: "r-hbx", company: "Halberd", title: "Engineer", stage: "closed", stageAt: Date.parse(ago(20)) }],
    emails: [
      email("al", 2, "kim@halberd.example", "Kim Alpha", "Role at Alphawave", "lead", "Alphawave", { roleId: "r-hbx" }),
      email("ih", 2, "ian@workco.example", "Ian Home", "Role for you", "lead", null, { sender_type: "in-house" }),
      email("ag", 2, "ada@recruitco.example", "Ada Gent", "Role for you", "lead", null, { sender_type: "agency" }),
    ],
  })
  assert.equal(conv(g, "Kim Alpha").via?.name, "halberd", "judged against Alphawave, not the stale Halberd card")
  assert.equal(conv(g, "Ian Home").via, undefined, "an in-house sender with no employer")
  assert.equal(conv(g, "Ada Gent").via?.name, "recruitco")
})

test("graph: a company's people stay once their mail is old, replied or dismissed; role mailboxes are never people", () => {
  const g = graphWith({
    emails: [
      email("hb-old", 60, "ann@halberd.example", "Ann Hale", "Intro", "lead", "Halberd", { replied: true, dismissed: true }),
      email("rm1", 2, "recruitment@agency.example", "Ria Cole", "Role", "lead", "Kestrel Labs"),
      email("rm2", 2, "team@agency.example", "Sam via Team", "Role", "lead", "Kestrel Labs"),
      email("rm3", 2, "hr@agency.example", "Hal Reed", "Role", "lead", "Kestrel Labs"),
      email("rm4", 2, "no-reply@agency.example", "Nora Vale", "Role", "lead", "Kestrel Labs"), // a plain no-reply with a name
      email("rl", 2, "no-reply@calendly.com", "Cy Dunn via Calendly", "Invitation", "interview_request", "Kestrel Labs"), // a relay carrying a person's name
    ],
  })
  const names = (c) => (statusOf(g, c).people ?? []).map((p) => p.name).sort()
  assert.deepEqual(names("Halberd"), ["Ann Hale", "Pat Kim"], "an old, replied, dismissed in-house contact stays")
  assert.deepEqual(names("Kestrel Labs"), ["Cy Dunn", "Sam Reyes"])
})

test("graph: a plus-tagged role mailbox is no person, and a LinkedIn interview request that names a colleague still lists its sender", () => {
  const g = graphWith({ emails: [
    email("pt", 2, "careers+kestrel@agency.example", "Ria Cole", "Role", "lead", "Kestrel Labs"),
    email("li-ask", 1, "messages-noreply@linkedin.com", "Lia Voss via LinkedIn", "Lia Voss messaged you", "interview_request", "Kestrel Labs", { body: "Interview? You both work at Kestrel Labs" }),
  ] })
  assert.deepEqual((statusOf(g, "Kestrel Labs").people ?? []).map((p) => p.name).sort(), ["Lia Voss", "Sam Reyes"])
})

test("graph: a role mailbox is not a person, however it is spelled, and a name that starts like one is", () => {
  const card = { id: "r-vx", company: "Vexler", title: "Engineer", stage: "applied", stageAt: Date.parse(ago(20)) }
  const lead = (id, name, from) => email(id, 3, from, name, "Role for you", "lead", "Vexler", { dismissed: true })
  const g = graphWith({ roles: [card], emails: [
    lead("rm1", "Jane Smith", "talent-acquisition@acme.example"), lead("rm2", "Jane Smith", "peopleops+x@acme.example"),
    lead("rm3", "Jane Smith", "hiring-team@acme.example"), lead("rm4", "Jane Smith", "talentteam@acme.example"),
    lead("rm5", "Hrishi Rao", "hrishi@acme.example"), lead("rm6", "Peter Vale", "peter@acme.example"),
  ] })
  assert.deepEqual(statusOf(g, "Vexler").people.map((p) => p.name).sort(), ["Hrishi Rao", "Peter Vale"])
})

test("graph: in-house mail never gets a via, even from a domain that is not the company's name", () => {
  const g = graphWith({ emails: [
    email("blk", 2, "kai@squareup.example", "Kai Moore", "Role for you", "lead", "Block", { sender_type: "in-house" }),
    email("agy", 2, "lee@staffco.example", "Lee Park", "Role for you", "lead", "Block", { sender_type: "agency" }),
  ] })
  assert.deepEqual([conv(g, "Kai Moore").via, conv(g, "Lee Park").via?.name], [undefined, "staffco"])
  const viaOf = (name) => statusOf(g, "Block").people.find((p) => p.name === name)?.via
  assert.deepEqual([viaOf("Kai Moore"), viaOf("Lee Park")], [undefined, "staffco"], "the People list agrees")
})

test("graph: a role mailbox is spelled out, not guessed from a prefix: peoples@ is a person, recruiting2@ is not", () => {
  const lead = (id, name, from) => email(id, 3, from, name, "Role for you", "lead", "Vexler", { dismissed: true })
  const g = graphWith({ roles: [{ id: "r-vx", company: "Vexler", title: "Engineer", stage: "applied", stageAt: Date.parse(ago(20)) }], emails: [
    lead("pe1", "Jane Peoples", "peoples@acme.example"), lead("pe2", "Sam Lee", "recruiting2@acme.example"),
    lead("pe3", "Ann Roe", "hr-team@acme.example"), lead("pe4", "Bo Roe", "hrteam@acme.example"),
    lead("pe5", "Cy Roe", "careers2024@acme.example"), lead("pe6", "Di Roe", "recruiter.team@acme.example"),
    lead("pe7", "Hrishi Rao", "hrishi@acme.example"), lead("pe8", "Peter Vale", "peter@acme.example"),
    lead("pe9", "Jane Smith", "team-uk@acme.example"), lead("pe10", "Jane Smith", "support.emea@acme.example"), lead("pe11", "Jane Smith", "jobs2@acme.example"),
  ] })
  assert.deepEqual(statusOf(g, "Vexler").people.map((p) => p.name).sort(), ["Hrishi Rao", "Jane Peoples", "Peter Vale"])
})

test("graph: a role mailbox at a firm is keyed by its address, so it adds no person to via", () => {
  const g = graphWith({ emails: [
    email("sf1", 2, "sam@staffco.example", "Sam Rowe", "Role for you", "lead", "Sable", { sender_type: "agency" }),
    email("sf2", 2, "talent-acquisition@staffco.example", "Jane Smith", "Another role", "lead", "Sable", { sender_type: "agency" }),
  ] })
  assert.deepEqual([conv(g, "Sam Rowe").via, g.conversations.filter((r) => r.firm === "staffco.example").length], [{ name: "staffco", people: 1 }, 2])
})

test("graph: a booking from one role mailbox at a firm closes a request from another", () => {
  const g = graphWith({ emails: [
    email("rq", 3, "talent@acme.example", "Ann Lo", "Call about Sable?", "interview_request", "Sable"),
    email("bk", 1, "interviews@acme.example", "Sable Interviews", "Interview booked", "interview_booked", "Sable", { date: "2026-12-16" }),
  ] })
  assert.deepEqual(g.conversations.filter((r) => r.name === "Ann Lo"), [])
})

test("graph: the displayed open ask's typing decides in-house or agency, not a newer dismissed mail about another job", () => {
  const g = graphWith({ emails: [
    email("ag-open", 3, "pat@staffco.example", "Pat Quinn", "Role for you", "lead", "Sable", { sender_type: "agency" }),
    email("ag-newer", 1, "pat@staffco.example", "Pat Quinn", "Other role", "lead", "Other Co", { sender_type: "in-house", dismissed: true }),
  ] })
  assert.equal(conv(g, "Pat Quinn").via?.name, "staffco")
})

test("graph: explicit in-house typing on any of a contact's mail beats an untyped domain guess, in either order", () => {
  const typed = email("lp-t", 2, "lee@workco.example", "Lee Park", "Role", "lead", "Sable", { sender_type: "in-house" })
  const untyped = email("lp-u", 3, "lee@workco.example", "Lee Park", "Hello", "lead", "Sable")
  for (const emails of [[typed, untyped], [untyped, typed]]) {
    assert.equal(statusOf(graphWith({ emails }), "Sable").people.find((p) => p.name === "Lee Park").via, undefined)
  }
})
