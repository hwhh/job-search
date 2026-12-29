// End to end through the real jobs, as sync.mjs and `npm run mail:backfill` run them, each on a throwaway
// data folder with only the process boundaries faked: the model CLI and the Mail app.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { fixture, workspace } from "./workspace.mjs"

const fixtures = JSON.parse(readFileSync(fixture("emails.json")))
// Mail-app fixture subjects by short name, so assertions can name the email they check.
const subjectId = {
  "Thank you for applying to Stripe": "AAMk-stripe", "Thank you for your application to Datadog": "AAMk-datadog",
  "Datadog: we received your application": "AAMk-datadog2", "Thanks for applying to Plaid!": "AAMk-plaid",
  "Thank you for your application": "AAMk-palantir", "": "AAMk-malformed", "Your weekly digest": "AAMk-news",
  "Thank you for applying to Figma": "AAMk-figma", "Update on your application to Plaid": "AAMk-plaid-no",
  "Re: Thanks for applying to Plaid!": "AAMk-myreply", "Update on your Stripe application": "AAMk-stripe-no",
}

// Proves LinkedIn mail lands on the existing card, repeats of one thread leave one Inbox item, re-running
// changes nothing, and malformed emails are skipped.
test("LinkedIn mail updates the existing card once, with one Inbox item per thread", () => {
  const { put, rows, run } = workspace()
  const sync = () => (run("parse"), run("link"))
  put("roles", "r-ramp", { company: "Ramp", title: "Senior Software Engineer, Payments", stage: "screen" })
  put("roles", "r-stripe", { company: "Stripe", title: "Senior Software Engineer", stage: "applied" })
  put("roles", "r-old", { company: "Ramp", title: "Staff Engineer", stage: "closed" })
  for (const id of ["inmail", "interview", "viewed", "malformed", "garbled", "agencyRamp", "agencyStripe"]) put("emails", id, fixtures.emails[id])
  sync()
  put("emails", "reminder", fixtures.emails.reminder) // same thread arrives days later
  sync()
  const before = JSON.stringify([rows("roles"), rows("emails")])
  sync() // nothing new: must change nothing
  assert.equal(JSON.stringify([rows("roles"), rows("emails")]), before)

  const roles = rows("roles")
  assert.equal(roles.length, 3, "no card created")
  const activity = (id) => roles.find((r) => r.id === id).activity.map((a) => a.emailId)
  assert.deepEqual(activity("r-ramp"), ["agencyRamp", "inmail", "interview", "viewed", "reminder"])
  assert.deepEqual(activity("r-stripe"), ["agencyStripe"])
  assert.equal(roles.find((r) => r.id === "r-old").activity, undefined, "closed card untouched")

  const emails = Object.fromEntries(rows("emails").map((e) => [e.id, e]))
  const inbox = Object.values(emails).filter((e) => e.status === "new").map((e) => e.id).sort()
  // The reminder replaces the InMail it repeats; the interview request in that thread and the agency
  // recruiter's two different companies stay separate. "Application viewed" is filed on the card, not the Inbox.
  assert.deepEqual(inbox, ["agencyRamp", "agencyStripe", "garbled", "interview", "reminder"])
  assert.equal(emails.inmail.foldedInto, "reminder")
  for (const id of ["inmail", "interview", "reminder", "viewed", "agencyRamp"]) assert.equal(emails[id].roleId, "r-ramp")
  assert.equal(emails.agencyStripe.roleId, "r-stripe")
  assert.equal(emails.garbled.roleId, undefined, "bad thread link and no company: kept, linked to nothing")
  assert.equal(emails.malformed.status, "unparsed")
  assert.equal(emails.malformed.roleId, undefined)
})

// Proves the backfill reads past the normal window and stores mail found in two folders once, files confirmations
// on the card you have (even when the name differs), never creates a card (mail from companies with no card
// becomes a board suggestion in the dashboard), keeps history out of the Inbox, skips your own replies and a
// malformed email, takes a live confirmation for a card out of the Inbox once it is on the card, and makes
// nothing new when run again.
test("mail backfill files confirmations on existing cards and never creates one", () => {
  const { put, rows, run } = workspace()
  const link = () => run("link")
  const backfill = () => (run("mail", "backfill", "365"), run("parse"), link())
  put("roles", "r-stripe", { company: "Stripe", title: "Staff Engineer, Payments", stage: "loop", stageAt: Date.now() - 300 * 864e5 })
  put("roles", "r-palantir", { company: "Palantir", title: "Software Engineer, Backend", stage: "applied" })
  put("roles", "r-figma", { company: "Figma", title: "Software Engineer", stage: "closed" })
  backfill()
  const before = JSON.stringify([rows("roles"), rows("emails")])
  backfill()
  assert.equal(JSON.stringify([rows("roles"), rows("emails")]), before, "second run changes nothing")

  const roles = Object.fromEntries(rows("roles").map((r) => [r.id, r]))
  assert.deepEqual(Object.keys(roles), ["r-figma", "r-palantir", "r-stripe"], "no card created")
  const emails = Object.fromEntries(rows("emails").map((e) => [subjectId[e.subject] ?? e.id, e]))
  assert.ok(rows("emails").some((e) => e.subject === "Thanks for applying to Notion"), "archived Gmail (All Mail) is read by the backfill")
  assert.equal(emails["AAMk-datadog"].roleId, undefined, "no card to join: left for the board's suggestions")
  assert.equal(rows("emails").filter((e) => e.subject === "Thank you for applying to Stripe").length, 1, "one email in two folders is stored once")
  assert.equal(rows("emails").filter((e) => e.subject === "Thanks for applying to Plaid!").length, 2, "two emails with one sender and subject are both kept")
  assert.equal(roles["r-figma"].stage, "closed", "closed card not reopened")
  assert.equal(roles["r-stripe"].stage, "loop", "a past rejection never closes a card")
  assert.equal(emails["AAMk-stripe"].roleId, "r-stripe", "confirmation after a manual card reuses it")
  assert.equal(emails["AAMk-palantir"].roleId, "r-palantir", "\"Palantir Technologies Inc.\" is the Palantir card")
  assert.equal(emails["AAMk-malformed"].status, "unparsed")
  assert.equal(emails["AAMk-news"], undefined, "non-job mail is not stored")
  assert.equal(emails["AAMk-palantir"].from, "no-reply@hire.lever.co")
  assert.equal(emails["AAMk-myreply"], undefined, "your own reply is not stored")
  assert.deepEqual(rows("emails").filter((e) => e.status === "new"), [], "history stays out of the Inbox")

  put("roles", "r-quillmark", { company: "Quillmark", title: "Staff Engineer, Payments", stage: "loop" })
  put("emails", "quillmark-live", { subject: "Thanks for applying to Quillmark", from: "no-reply@us.greenhouse-mail.io", fromName: "Quillmark", received: new Date().toISOString(), body: "", status: "new", type: "application", company: "Quillmark", role: "Staff Engineer, Payments", summary: "Quillmark received your application." })
  link()
  const live = rows("emails").find((e) => e.id === "quillmark-live")
  assert.equal(live.status, "done", "a confirmation for a card you have leaves the Inbox")
  assert.ok(rows("roles").find((r) => r.id === "r-quillmark").activity.some((a) => a.emailId === "quillmark-live"), "and is on the card's activity")
})

// Proves an agency recruiter's conversation (by email and on LinkedIn) lands on the client's card even where an
// email names only the agency, a "Canceled:" invite cancels the booking before it, a colleague at that agency is
// picked up although the subject has no job words, while an employer's staff, personal mail, personal invites and
// people you wrote to about something else are not,
// replies are detected from Sent mail, Mail's replied flag and LinkedIn's "Message replied", and LinkedIn
// repeats about one company leave one Inbox item.
test("agency conversations join the client's card, and replies are detected", () => {
  const { put, rows, run } = workspace("agency-messages.json")
  const sync = () => (run("mail"), run("parse"), run("link"))
  put("roles", "r-kestrel", { company: "Kestrel Labs", title: "Staff Engineer", stage: "screen" })
  put("roles", "r-vale", { company: "Vale Systems", title: "Staff Engineer", stage: "screen" })
  sync()
  const subjects = () => rows("emails").map((e) => e.subject)
  assert.ok(!subjects().includes("Quick catch up"), "first sync: the colleague's firm is not known yet")
  sync() // now Northvale is a recruiter firm in your job mail
  const before = JSON.stringify(rows("emails"))
  sync()
  assert.equal(JSON.stringify(rows("emails")), before, "re-running changes nothing")

  const by = Object.fromEntries(rows("emails").map((e) => [e.subject, e]))
  assert.ok(by["Quick catch up"], "a colleague at a known recruiting firm is read without job words")
  for (const s of ["Dinner on Saturday", "Lunch?", "Pick up milk", "Invitation: Pat's birthday dinner @ Sat 7pm", "Parking", "Your X-ray results"]) assert.equal(by[s], undefined, `not job mail: ${s}`)
  assert.ok(by["Alex and Quinn"], "an invite you accepted is read though its title is just two names")
  for (const s of ["Staff role for you", "Re: Staff role for you", "Staff Engineer @ Kestrel between Sam Reyes and Alex"]) assert.equal(by[s].roleId, "r-kestrel", s)
  assert.equal(by["Staff role for you"].thread, by["Re: Staff role for you"].thread, "one conversation")
  assert.equal(by["Staff role in New York"].thread, by["Staff role for you"].thread, "the same recruiter on LinkedIn is the same conversation")
  assert.equal(by["Staff role in New York"].roleId, "r-kestrel")
  assert.equal(by["Invitation: Alex and Jordan Lee @ Fri"].cancelled, true, "a later \"Canceled:\" cancels the booking")
  assert.equal(by["Quick catch up"].roleId, undefined, "another recruiter's conversation stays a suggestion")
  assert.deepEqual(rows("roles")[0].activity.map((a) => a.summary.split(" ")[0]), ["Sam", "Sam", "Sam", "Call", "Riley"])

  assert.equal(by["Staff role for you"].replied, true, "replied from Sent mail")
  assert.equal(by["Re: Staff role for you"].replied, false, "their answer is still waiting for you")
  assert.equal(by["Quick catch up"].replied, true, "Mail's replied flag")
  assert.equal(by["Platform role at Orchid"].replied, true, "LinkedIn says they answered your reply")
  assert.equal(by["Platform role at Orchid"].foldedInto, by["Message replied: Platform role at Orchid"].id)
  // Wider ingest: intro threads, Paraform and group-calendar senders; any later sent mail or an accepted invite is a reply.
  for (const s of ["Alex<>Sam", "Reminder: Sam and Alex @ Thu 2pm", "Your call with Riley is confirmed"]) assert.ok(by[s], `stored: ${s}`)
  for (const s of ["quick call?", "Please DocuSign: Lease agreement"]) assert.equal(by[s], undefined, `not job mail: ${s}`)
  assert.equal(by["Alex<>Sam"].replied, true, "replied by Sent mail")
  assert.equal(by["Next steps"].replied, true, "any later sent mail to the sender counts, whatever its subject")
  assert.equal(by["Following up on next steps"].replied, false, "arrived after your last sent mail to them")
  assert.equal(by["Invitation: Orbit onsite @ Tue"].replied, true, "an accepted invite is replied")
  assert.equal(by["Invitation: Panel @ Mon"].replied, false, "an acceptance sent before the invite arrived is not its reply")
  assert.equal(by["Invitation: Technical interview"].replied, true)
  assert.equal(by["Updated invitation: Technical interview"].replied, false, "accepting one employer's invite does not answer another's of the same title")
  assert.equal(by["Invitation: Team sync"].replied, true)
  assert.equal(by["Updated invitation: Team sync"].replied, false, "one shared calendar domain holds many organizers")
  assert.equal(by["Staff role at Cedar"].replied, true, "sent mail that Cc'd the sender counts")
  const [booked, intro] = ["Paraform call booked: Vale Systems", "Paraform call booked: intro"].map((s) => by[s])
  assert.equal(booked.roleId, "r-vale")
  assert.equal(intro.roleId, undefined, "one shared Paraform mailbox is not one conversation")
  assert.notEqual(booked.thread, intro.thread)
  assert.ok(rows("emails").every((e) => e.messageId !== undefined), "Mail's message id is kept for Open in Mail")
})

// Proves mail never joins another company's card through a shared mailbox name ("Hiring Team"), a cancellation
// cancels only the event it names, and one person's separate bookings or pitches for different companies each
// keep their own Inbox item.
test("unrelated mail stays off a card, and cancellations and folds stay scoped", () => {
  const { put, rows, run } = workspace()
  put("roles", "r-acme", { company: "Acme", title: "Staff Engineer", stage: "screen" })
  const email = (id, at, from, fromName, subject, type, company) =>
    put("emails", id, { subject, from, fromName, received: `2026-12-0${at}T15:00:00.000Z`, body: "", status: ["not_job", "interview_cancelled"].includes(type) ? "done" : "new", type, company, summary: subject })
  email("acme", 1, "hiring@acme.example", "Hiring Team", "Your Acme interview", "interview_request", "Acme")
  email("beta", 2, "hiring@beta.example", "Hiring Team", "Update from Beta", "rejection", "Beta")
  email("gamma", 2, "donotreply@icims.example", "Talent Acquisition", "Thanks for applying to Gamma", "application", "Gamma")
  email("part1", 3, "jane@acme.example", "Jane Doe", "Invitation: Acme onsite part 1 @ Tue", "interview_booked", "Acme")
  email("part2", 4, "jane@acme.example", "Jane Doe", "Invitation: Acme onsite part 2 @ Wed", "interview_booked", "Acme")
  email("cancel2", 5, "jane@acme.example", "Jane Doe", "Canceled: Acme onsite part 2 @ Wed", "interview_cancelled", "Acme")
  email("zeta", 6, "jane@acme.example", "Jane Doe", "Intro to my friend at Zeta", "lead", "Zeta")
  email("other-jane", 6, "jane@zeta.example", "Jane Doe", "Hello from Zeta", "lead", "Zeta")
  email("noreply", 6, "do-not-reply@zeta.example", "Jane Doe", "Your Zeta account", "lead", null)
  email("beta-int", 7, "hiring@beta.example", "Hiring Team", "Invitation: Technical Interview @ Thu Dec 10", "interview_booked", "Beta")
  email("acme-int", 7, "jane@acme.example", "Jane Doe", "Invitation: Technical Interview @ Thu Dec 10", "interview_booked", "Acme")
  email("beta-cancel", 8, "hiring@beta.example", "Hiring Team", "Canceled event: Technical Interview @ Thu Dec 10", "interview_cancelled", "Beta")
  email("delta", 3, "inmail-hit-reply@linkedin.com", "Lee Park via LinkedIn", "Platform role at Delta", "lead", "Delta")
  email("echo", 4, "inmail-hit-reply@linkedin.com", "Lee Park via LinkedIn", "Platform role at Echo", "lead", "Echo")
  run("link")
  const by = Object.fromEntries(rows("emails").map((e) => [e.id, e]))
  assert.equal(by.acme.roleId, "r-acme")
  for (const id of ["beta", "gamma", "zeta", "other-jane", "noreply"]) assert.deepEqual([by[id].roleId, by[id].status], [undefined, "new"], id)
  assert.notEqual(by.beta.thread, by.acme.thread, "a shared mailbox name is not a person")
  assert.equal(by.part2.cancelled, true)
  assert.equal(by.part1.cancelled, undefined, "a cancellation names its event")
  assert.deepEqual([by["beta-int"].cancelled, by["acme-int"].cancelled], [true, undefined], "and comes from its organiser")
  assert.deepEqual([by.part1.status, by.part2.status], ["new", "new"], "two bookings are two Inbox items")
  assert.deepEqual([by.delta.status, by.echo.status], ["new", "new"], "pitches for two companies are two Inbox items")
  assert.deepEqual(rows("roles")[0].activity.map((a) => a.emailId), ["acme", "part1", "part2", "acme-int"], "the cancellation itself is not activity")
})

test("an email typed interview_cancelled cancels the earlier booking whatever its subject says", () => {
  const { put, rows, run } = workspace()
  const email = (id, at, subject, type) => put("emails", id, { subject, from: "jane@larkspur.example", fromName: "Jane Doe", received: `2026-12-0${at}T15:00:00.000Z`, body: "", status: "new", type, company: "Larkspur Labs", summary: subject })
  email("invite", 1, "Invitation: Larkspur interview", "interview_booked")
  email("other-event", 1, "Invitation: Larkspur onsite", "interview_booked")
  email("cancel", 2, "Interview cancellation: Larkspur interview", "interview_cancelled")
  run("link")
  const by = Object.fromEntries(rows("emails").map((e) => [e.id, e]))
  assert.deepEqual([by.invite.cancelled, by["other-event"].cancelled], [true, undefined])
})

// Each guard in the cancellation rule has a case only it decides.
const booking = (put) => (id, at, from, subject, type, company) =>
  put("emails", id, { subject, from, fromName: "Scheduler", received: `2026-12-0${at[0]}T${at[1]}:00:00.000Z`, body: "", status: "new", type, company, summary: subject })

test("a cancellation cancels only the latest booking of its own company, once, and trailing markers are ignored", () => {
  const { put, rows, run } = workspace()
  const email = booking(put)
  const from = "bookings@scheduler.example"
  email("larkspur-old", [1, "09"], from, "Invitation: Technical Interview", "interview_booked", "Larkspur Labs")
  email("larkspur-new", [2, "10"], from, "Invitation: Technical Interview", "interview_booked", "Larkspur Labs")
  email("quill", [2, "15"], from, "Invitation: Technical Interview", "interview_booked", "Quill Works") // newer, same title, another company
  email("cancel", [3, "09"], from, "Technical Interview Cancelled", "interview_cancelled", "Larkspur Labs")
  run("link")
  run("link") // idempotent: a second run does not reach back to the older booking
  const by = Object.fromEntries(rows("emails").map((e) => [e.id, e]))
  assert.deepEqual([by["larkspur-new"].cancelled, by["larkspur-old"].cancelled, by.quill.cancelled], [true, undefined, undefined])
})

const orbitInvite = (put) => (id, day, role, at, more = {}) => put("emails", id, {
  from: "jane@orbit.example", fromName: "Jane Doe", subject: "Invitation: Interview", company: "Orbit",
  type: "interview_booked", status: "new", received: `2026-12-0${day}T10:00:00Z`, role, at, ...more,
})
const first = "2026-12-10T14:00:00Z"

test("link restores distinct bookings and folds only repeats of the same position and slot", () => {
  const { put, rows, run } = workspace()
  const invite = orbitInvite(put)
  invite("old", 1, "Engineer", first, { status: "done", foldedInto: "repeat" })
  invite("designer", 2, "Designer", first)
  invite("later", 3, "Engineer", "2026-12-11T14:00:00Z")
  invite("afternoon", 4, "Engineer", "2026-12-10T16:00:00Z")
  invite("repeat", 5, "Engineer", "2026-12-11T14:00:00.000Z")
  invite("day-only", 6, "Engineer", null, { date: "2026-12-12" })
  invite("next-day", 7, "Engineer", null, { date: "2026-12-13" })
  run("link")
  const by = Object.fromEntries(rows("emails").map((e) => [e.id, e]))
  assert.equal(by.later.foldedInto, "repeat")
  const graph = JSON.parse(run("graph", "--now", "2026-12-09T12:00:00Z"))
  assert.deepEqual(graph.upcoming.map((e) => e.id).sort(),
    ["email-afternoon", "email-day-only", "email-designer", "email-next-day", "email-old", "email-repeat"])
  run("link")
  assert.deepEqual(rows("emails"), Object.values(by))
})

test("a newly booked position does not advance the only saved card at the company", () => {
  const { put, run } = workspace()
  put("roles", "saved", { company: "Orbit", title: "Engineer", stage: "applied" })
  orbitInvite(put)("design", 1, "Designer", first)
  run("link")
  const graph = JSON.parse(run("graph", "--now", "2026-12-09T12:00:00Z"))
  assert.equal(graph.roles.find((r) => r.id === "saved").stage, "applied")
  const meeting = graph.meetings.find((m) => m.id === "email-design")
  assert.equal(graph.roles.find((r) => r.id === meeting.roleId).title, "Designer")
})

test("a cancellation without a position cannot choose between simultaneous bookings", () => {
  for (const roles of [["Engineer", "Designer"], ["Designer", "Engineer"]]) {
    const { put, rows, run } = workspace()
    const invite = orbitInvite(put)
    roles.forEach((role, i) => invite(role, i + 1, role, first))
    invite("cancel", 3, null, first, { type: "interview_cancelled", subject: "Cancelled: Interview" })
    run("link")
    assert.ok(!rows("emails").some((e) => e.cancelled))
  }
})

test("a cancellation with a different time format picks the matching position and instant", () => {
  const { put, rows, run } = workspace()
  const invite = orbitInvite(put)
  const subject = "Invitation: Interview @ Thu 10am"
  invite("archived", 1, "Engineer", first, { subject, status: "done", backfill: true })
  invite("engineer", 2, "Engineer", first, { subject })
  invite("designer", 3, "Designer", first, { subject })
  invite("later", 3, "Engineer", "2026-12-17T14:00:00Z", { subject })
  invite("cancel", 4, "Engineer", first, { type: "interview_cancelled", subject: "Cancelled event: Interview @ Thu 10:00" })
  run("link")
  assert.deepEqual(rows("emails").filter((e) => e.cancelled).map((e) => e.id), ["archived", "engineer"])
})

test("only an email typed interview_cancelled cancels", () => {
  const { put, rows, run } = workspace()
  const email = booking(put)
  email("held", [1, "09"], "dana@gamma.example", "Invitation: Gamma call", "interview_booked", "Gamma")
  email("lunch-ish", [2, "09"], "dana@gamma.example", "Canceled: Gamma call", "not_job", "Gamma")
  run("link")
  assert.equal(rows("emails").find((e) => e.id === "held").cancelled, undefined)
})

test("a cancellation needs the same organizer, not just a shared domain", () => {
  const { put, rows, run } = workspace()
  const email = booking(put)
  email("alpha", [1, "09"], "alpha-team@group.calendar.google.com", "Invitation: Team sync", "interview_booked", null)
  email("beta-cancel", [2, "09"], "beta-team@group.calendar.google.com", "Canceled: Team sync", "interview_cancelled", null)
  email("gamma", [1, "10"], "dana@gamma.example", "Invitation: Gamma call", "interview_booked", null)
  email("gamma-cancel", [2, "10"], "dana@gamma.example", "Canceled: Gamma call", "interview_cancelled", null)
  run("link")
  const by = Object.fromEntries(rows("emails").map((e) => [e.id, e]))
  assert.deepEqual([by.alpha.cancelled, by.gamma.cancelled], [undefined, true])
})

test("an email naming a company links to the card with exactly that name before any near match", () => {
  const { put, rows, run } = workspace()
  put("roles", "r-scale", { company: "Scale", title: "Engineer", stage: "applied" })
  put("roles", "r-scale-ai", { company: "Scale AI", title: "Engineer", stage: "applied" })
  const mail = (id, company) => put("emails", id, { subject: id, from: `${id}@scale.example`, fromName: `${id} Person`, received: "2026-12-09T12:00:00.000Z", status: "new", type: "lead", company, summary: id })
  mail("exact", "Scale AI")
  mail("near", "Scale AI Labs")
  mail("none", null)
  run("link")
  const emails = Object.fromEntries(rows("emails").map((e) => [e.id, e.roleId]))
  assert.deepEqual(emails, { exact: "r-scale-ai", near: undefined, none: undefined })
})
