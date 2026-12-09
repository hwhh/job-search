// End to end through the real jobs, as sync.mjs and `npm run mail:backfill` run them, each on a throwaway
// data folder with only the process boundaries faked: the model CLI and the Mail app.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { after, test } from "node:test"

const fixture = (f) => new URL(`./fixtures/${f}`, import.meta.url).pathname
const fixtures = JSON.parse(readFileSync(fixture("emails.json")))
// Mail-app fixture subjects by short name, so assertions can name the email they check.
const subjectId = {
  "Thank you for applying to Stripe": "AAMk-stripe", "Thank you for your application to Datadog": "AAMk-datadog",
  "Datadog: we received your application": "AAMk-datadog2", "Thanks for applying to Plaid!": "AAMk-plaid",
  "Thank you for your application": "AAMk-palantir", "": "AAMk-malformed", "Your weekly digest": "AAMk-news",
  "Thank you for applying to Figma": "AAMk-figma", "Update on your application to Plaid": "AAMk-plaid-no",
  "Re: Thanks for applying to Plaid!": "AAMk-myreply", "Update on your Stripe application": "AAMk-stripe-no",
}
const dirs = []
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })))

function workspace(mailFile = "mail-messages.json") {
  const dir = mkdtempSync(join(tmpdir(), "job-search-test-"))
  dirs.push(dir)
  writeFileSync(join(dir, "config.json"), JSON.stringify({ profile: { roles: "Senior software engineer", places: ["New York"], remoteUS: true }, llm: { parse: [process.execPath, fixture("fake-model.mjs")] }, mail: { lookbackDays: 14, reader: [process.execPath, fixture("fake-mail.mjs"), mailFile], skipMailboxes: [], backfillOnlyMailboxes: ["All Mail"] } }))
  const db = new DatabaseSync(join(dir, "jobs.db"))
  db.exec("CREATE TABLE docs (collection TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY (collection, id))")
  return {
    put: (collection, id, data) => db.prepare("INSERT OR REPLACE INTO docs VALUES (?, ?, ?, 0)").run(collection, id, JSON.stringify(data)),
    del: (collection, id) => db.prepare("DELETE FROM docs WHERE collection = ? AND id = ?").run(collection, id),
    rows: (collection) => db.prepare("SELECT id, data FROM docs WHERE collection = ? ORDER BY id").all(collection).map((r) => ({ id: r.id, ...JSON.parse(r.data) })),
    run: (job, ...args) => execFileSync(process.execPath, [new URL(`../jobs/${job}.mjs`, import.meta.url).pathname, ...args], { env: { ...process.env, JOB_SEARCH_DATA: dir }, stdio: "pipe" }),
  }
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

  put("emails", "stripe-live", { subject: "Thanks for applying to Stripe", from: "no-reply@us.greenhouse-mail.io", fromName: "Stripe", received: new Date().toISOString(), body: "", status: "new", type: "application_received", company: "Stripe", role: "Staff Engineer, Payments", summary: "Stripe received your application." })
  link()
  const live = rows("emails").find((e) => e.id === "stripe-live")
  assert.equal(live.status, "done", "a confirmation for a card you have leaves the Inbox")
  assert.ok(rows("roles").find((r) => r.id === "r-stripe").activity.some((a) => a.emailId === "stripe-live"), "and is on the card's activity")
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
    put("emails", id, { subject, from, fromName, received: `2026-12-0${at}T15:00:00.000Z`, body: "", status: type === "other" ? "done" : "new", type, company, summary: subject })
  email("acme", 1, "hiring@acme.example", "Hiring Team", "Your Acme interview", "interview_request", "Acme")
  email("beta", 2, "hiring@beta.example", "Hiring Team", "Update from Beta", "rejection", "Beta")
  email("gamma", 2, "donotreply@icims.example", "Talent Acquisition", "Thanks for applying to Gamma", "application_received", "Gamma")
  email("part1", 3, "jane@acme.example", "Jane Doe", "Invitation: Acme onsite part 1 @ Tue", "interview_scheduled", "Acme")
  email("part2", 4, "jane@acme.example", "Jane Doe", "Invitation: Acme onsite part 2 @ Wed", "interview_scheduled", "Acme")
  email("cancel2", 5, "jane@acme.example", "Jane Doe", "Canceled: Acme onsite part 2 @ Wed", "other", "Acme")
  email("zeta", 6, "jane@acme.example", "Jane Doe", "Intro to my friend at Zeta", "recruiter_outreach", "Zeta")
  email("other-jane", 6, "jane@zeta.example", "Jane Doe", "Hello from Zeta", "recruiter_outreach", "Zeta")
  email("noreply", 6, "do-not-reply@zeta.example", "Jane Doe", "Your Zeta account", "recruiter_outreach", null)
  email("beta-int", 7, "hiring@beta.example", "Hiring Team", "Invitation: Technical Interview @ Thu Dec 10", "interview_scheduled", "Beta")
  email("acme-int", 7, "jane@acme.example", "Jane Doe", "Invitation: Technical Interview @ Thu Dec 10", "interview_scheduled", "Acme")
  email("beta-cancel", 8, "hiring@beta.example", "Hiring Team", "Canceled event: Technical Interview @ Thu Dec 10", "other", "Beta")
  email("delta", 3, "inmail-hit-reply@linkedin.com", "Lee Park via LinkedIn", "Platform role at Delta", "recruiter_outreach", "Delta")
  email("echo", 4, "inmail-hit-reply@linkedin.com", "Lee Park via LinkedIn", "Platform role at Echo", "recruiter_outreach", "Echo")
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
