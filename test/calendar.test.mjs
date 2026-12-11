// End to end through the real calendar job on a throwaway data folder, with only the Calendar app faked.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { after, test } from "node:test"

const fixture = (f) => new URL(`./fixtures/${f}`, import.meta.url).pathname
const dir = mkdtempSync(join(tmpdir(), "job-search-cal-"))
after(() => rmSync(dir, { recursive: true, force: true }))
const db = new DatabaseSync(join(dir, "jobs.db"))
db.exec("CREATE TABLE docs (collection TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY (collection, id))")
const put = (collection, id, data) => db.prepare("INSERT OR REPLACE INTO docs VALUES (?, ?, ?, 0)").run(collection, id, JSON.stringify(data))
const rows = (collection) => db.prepare("SELECT id, data FROM docs WHERE collection = ? ORDER BY id").all(collection).map((r) => ({ id: r.id, ...JSON.parse(r.data) }))
const run = (events) => {
  writeFileSync(join(dir, "config.json"), JSON.stringify({ calendar: { pastDays: 30, aheadDays: 60, reader: [process.execPath, fixture("fake-calendar.mjs"), events] } }))
  execFileSync(process.execPath, [new URL("../jobs/calendar.mjs", import.meta.url).pathname], { env: { ...process.env, JOB_SEARCH_DATA: dir }, stdio: "pipe" })
}
// What is stored, as "title -> card" (no card: "-").
const stored = () => Object.fromEntries(rows("events").map((e) => [e.title, e.roleId ?? "-"]))

test("calendar events land on the right card; personal events are never stored", () => {
  put("roles", "r-kestrel", { company: "Kestrel Labs", stage: "screen" })
  put("roles", "r-orbit", { company: "Orbit Mobility", stage: "applied" })
  put("roles", "r-tide", { company: "Tidewater", stage: "closed" })
  put("roles", "r-proton", { company: "Proton Labs", stage: "applied" }) // shares its name with a webmail provider
  // Short names inside other words and domains: "Search party", "sky.com", "boxhilldental".
  put("roles", "r-arch", { company: "Arch", stage: "applied" })
  put("roles", "r-sky", { company: "Skyline Freight", stage: "applied" })
  put("roles", "r-box", { company: "Box, Inc.", stage: "applied" })
  put("roles", "r-virgin", { company: "Virgin Rockets", stage: "applied" }) // shares its first word with an ISP
  put("roles", "r-bluesky", { company: "Bluesky Labs", stage: "applied" }) // its domain ends like an ISP's (sky.com)
  put("roles", "r-den", { company: "Den Labs", stage: "applied" }) // a first word too short to be a domain
  put("roles", "r-free", { company: "Free Labs", stage: "applied" }) // free.fr is personal mail; free.ai is this company
  // An agency recruiter whose mail is on the client's card, someone writing about two cards, and a closed card's contact.
  const mail = (from, more) => ({ from, type: "lead", received: "2026-01-01T00:00:00Z", ...more })
  put("emails", "e1", mail("sam@northvale.example", { roleId: "r-kestrel" }))
  put("emails", "e2", mail("jo@both.example", { roleId: "r-kestrel" }))
  put("emails", "e3", mail("jo@both.example", { roleId: "r-orbit" }))
  put("emails", "e4", mail("kim@tidewater.example", { roleId: "r-tide", company: "" }))
  // A recruiter with no card yet, and a friend whose mail the parser filed as not about a job.
  put("emails", "e5", mail("casey@harborsearch.example", { company: "Juniper" }))
  put("emails", "e6", mail("lou@friendly.example", { type: "not_job" }))
  put("emails", "e9", mail("riley.friend@gmail.com", { company: "Kestrel Labs" })) // a friend's referral, from webmail
  // A booking tool's and LinkedIn's mail on cards: neither address is a person.
  put("emails", "e7", mail("no-reply@scheduler.example", { roleId: "r-orbit" }))
  put("emails", "e8", mail("inmail-hit-reply@linkedin.com", { roleId: "r-kestrel" }))
  run("calendar-events.json")
  assert.deepEqual(stored(), {
    "Alex and Sam Reyes": "r-kestrel", // an attendee's mail is on the card
    "Catch up": "r-kestrel", // an attendee is at the company's domain
    "Orbit Mobility onsite": "r-orbit", // the title names the company
    "Kestrel Labs final round": "r-kestrel",
    "Phone screen": "-", // reads like an interview, on no card
    "Alex and Casey Park": "-", // a recruiter from your job mail, on no card yet
    "Tidewater intro": "-", // the closed card's contact is still someone from your job mail
    "Coffee": "-", // so is a contact on two cards
    "Alex, Sam and Zed": "r-kestrel", // an attendee on the card beats another at a company's domain
    "Intro": "r-bluesky",
    "Catch-up call": "r-free",
  })
  assert.equal(rows("events").find((e) => e.title === "Alex and Casey Park").company, "Juniper", "under the company their mail is about")
  assert.equal(rows("events").filter((e) => e.title === "Alex and Sam Reyes").length, 1, "one meeting in two calendars is stored once")
  // Not stored: a dentist, a friend on webmail (not Proton Labs), a friend whose mail is not about a job, a title
  // naming two companies, a parcel naming a company with no attendees, a booking tool's and LinkedIn's addresses,
  // a no-reply address at a company, people at two companies' domains, short names inside other words, a friend
  // who once referred you (webmail), and a friend at an ISP that shares a card's name.

  // Later: the onsite moved a day, the phone screen was deleted, one calendar failed to read, and an event from
  // before the window stays.
  put("events", "old", { title: "Orbit Mobility recruiter call", start: new Date(Date.now() - 40 * 864e5).toISOString(), calendar: "Home", roleId: "r-orbit" })
  put("events", "far", { title: "Orbit Mobility offer call", start: new Date(Date.now() + 70 * 864e5).toISOString(), calendar: "Home", roleId: "r-orbit" })
  const onsite = rows("events").find((e) => e.title === "Orbit Mobility onsite").start
  const seen = rows("events").find((e) => e.title === "Kestrel Labs final round").seenAt
  const onsiteSeen = rows("events").find((e) => e.title === "Orbit Mobility onsite").seenAt
  run("calendar-events-later.json")
  assert.deepEqual(stored(), {
    "Alex and Sam Reyes": "r-kestrel",
    "Catch up": "r-kestrel",
    "Orbit Mobility onsite": "r-orbit",
    "Kestrel Labs final round": "r-kestrel",
    "Orbit Mobility recruiter call": "r-orbit",
    "Orbit Mobility offer call": "r-orbit", // after the window: not read, so kept
  })
  assert.notEqual(rows("events").find((e) => e.title === "Orbit Mobility onsite").start, onsite, "moved event replaced")
  assert.ok(seen && rows("events").find((e) => e.title === "Kestrel Labs final round").seenAt === seen, "an event keeps when it was first seen")
  assert.equal(rows("events").find((e) => e.title === "Orbit Mobility onsite").seenAt, onsiteSeen, "a moved event keeps it too")
  assert.equal(rows("events").filter((e) => e.title === "Orbit Mobility onsite").length, 1)
  assert.deepEqual(rows("meta").find((m) => m.id === "calendar").errors, ["Team: Shared: AppleEvent timed out"])
})

test("a title naming exactly one known employer decides the card, over an attendee's mail", () => {
  db.exec("DELETE FROM docs")
  put("roles", "r-google", { company: "Google", stage: "applied" })
  put("roles", "r-kestrel", { company: "Kestrel Labs", stage: "screen" })
  // A recruiter whose mail is on the Google card, writing about Mercor; and two short or generic company names.
  put("emails", "e1", { from: "rae@recruit.example", type: "interview_request", company: "Mercor", roleId: "r-google", received: "2026-01-01T00:00:00Z" })
  put("roles", "r-heron", { company: "Heron", stage: "applied" })
  put("emails", "e3", { from: "sol@other.example", type: "lead", company: "Heron", roleId: "r-heron", received: "2026-01-01T00:00:00Z" })
  put("emails", "e2", { from: "x@ab.example", type: "lead", company: "AB", received: "2026-01-01T00:00:00Z" })
  // The copy a run before this rule stored: same event, on the Google card.
  const start = new Date(Math.floor(Date.now() / 864e5) * 864e5 + 15 * 3600_000 + 2 * 864e5).toISOString()
  const title = "Interview with Mercor - Applied AI"
  put("events", createHash("sha1").update(`${title}|${start}`).digest("hex").slice(0, 24), { title, start, calendar: "Work", roleId: "r-google", company: "Google" })
  const status = () => JSON.parse(execFileSync(process.execPath, [new URL("../jobs/graph.mjs", import.meta.url).pathname, "--json"], { env: { ...process.env, JOB_SEARCH_DATA: dir }, stdio: "pipe" })).status.find((s) => s.name === "Google").status
  assert.equal(status(), "in_process", "the mislinked event counts as evidence for Google")
  run("calendar-titles.json")
  const event = (t) => rows("events").find((e) => e.title === t)
  assert.deepEqual([event(title).company, event(title).roleId], ["Mercor", undefined], "named employer without a card: no card")
  assert.equal(rows("events").filter((e) => e.title === title).length, 1)
  assert.equal(status(), "applied", "the overwritten event is no evidence for Google")
  assert.equal(event("Interview with Kestrel Labs").roleId, "r-kestrel", "its own card, though the attendee is on another")
  assert.equal(event("Kestrel Labs or Mercor interview").roleId, "r-heron", "two employers named: the attendee decides as before")
  for (const t of ["Interview with the team", "Interview with AB"]) assert.deepEqual([event(t).roleId, event(t).company], [undefined, undefined], t)
  assert.equal(event("Mercor"), undefined, "a bare company name with no attendee or interview word is private")
  put("roles", "r-mercor", { company: "Mercor", stage: "screen" })
  run("calendar-titles.json")
  assert.equal(event(title).roleId, "r-mercor", "with an open card it links there")
})

test("a title naming one employer picks among its cards by attendee; a shorter name counts only when it stands alone", () => {
  db.exec("DELETE FROM docs")
  put("roles", "r-orbit-a", { company: "Orbit", stage: "applied" })
  put("roles", "r-orbit-b", { company: "Orbit", stage: "screen" })
  put("roles", "r-kestrel", { company: "Kestrel", stage: "applied" })
  put("roles", "r-labs", { company: "Kestrel Labs", stage: "applied" })
  put("roles", "r-acme", { company: "Acme", stage: "applied" })
  put("emails", "e1", { from: "lee@orbit-recruit.example", type: "lead", company: "Orbit", roleId: "r-orbit-b", received: "2026-01-01T00:00:00Z" })
  put("emails", "e2", { from: "sol@other.example", type: "lead", company: "Kestrel", roleId: "r-kestrel", received: "2026-01-01T00:00:00Z" })
  // An agency's own mail: its firm is not an employer, so its attendee's event stays on the client's card.
  put("emails", "e3", { from: "sam@hays.example", type: "lead", company: "Hays", sender_type: "agency", roleId: "r-acme", received: "2026-01-01T00:00:00Z" })
  put("roles", "r-palantir", { company: "Palantir Technologies", stage: "applied" })
  put("emails", "e4", { from: "pat@somewhere.example", type: "lead", company: "Palantir", received: "2026-01-01T00:00:00Z" })
  put("emails", "e5", { from: "sam@hays-recruitment.example", type: "lead", company: "Hays Recruitment", sender_type: "agency", roleId: "r-acme", received: "2026-01-01T00:00:00Z" })
  run("calendar-employers.json")
  assert.deepEqual(stored(), {
    "Palantir interview": "r-palantir", // "Palantir" in mail, "Palantir Technologies" on the card
    "Hays Recruitment interview": "r-acme", // a hyphenated agency domain is still the agency's own
    "Interview with Orbit": "r-orbit-b", // two Orbit cards: the attendee's mail picks one
    "Kestrel Labs interview": "r-labs", // "Kestrel" only inside "Kestrel Labs"
    "Kestrel / Kestrel Labs interview": "r-kestrel", // two employers named: the attendee decides as before
    "Hays interview": "r-acme",
  })
})

test("an employer's name used as a plain word in a title does not override the attendee's card", () => {
  db.exec("DELETE FROM docs")
  put("roles", "r-k", { company: "Kestrel Labs", stage: "screen" })
  put("roles", "r-g", { company: "Google", stage: "applied" })
  put("roles", "r-zi", { company: "ZoomInfo", stage: "applied" })
  put("emails", "e1", { from: "sam@northvale.example", type: "lead", company: "Kestrel Labs", roleId: "r-k", received: "2026-01-01T00:00:00Z" })
  for (const [i, company] of ["LinkedIn", "Block", "Meta"].entries()) put("emails", `m${i}`, { from: `x${i}@job.example`, type: "lead", company, received: "2026-01-01T00:00:00Z" })
  // Agency mail with a non-text company must not stop the run.
  put("emails", "bad", { from: "a@agency.example", type: "lead", company: 5, sender_type: "agency", received: "2026-01-01T00:00:00Z" })
  run("calendar-platforms.json")
  const event = (t) => rows("events").find((e) => e.title === t)
  const cardAndCompany = (t) => [event(t)?.roleId, event(t)?.company]
  assert.deepEqual(cardAndCompany("Intro (Google Meet)"), ["r-k", "Kestrel Labs"])
  assert.deepEqual(cardAndCompany("Recruiter call (via LinkedIn)"), ["r-k", "Kestrel Labs"])
  assert.deepEqual(cardAndCompany("Interview prep block"), [undefined, undefined])
  assert.deepEqual(cardAndCompany("Mock interview: Meta style system design"), [undefined, undefined])
  assert.equal(event("Interview with Google - Staff").roleId, "r-g", "a real interview title still decides")
  assert.deepEqual(cardAndCompany("Recruiter call - LinkedIn"), ["r-k", "Kestrel Labs"], "a job source is never the employer")
  assert.equal(event("Interview with ZoomInfo").roleId, "r-zi", "a company whose name starts with a platform's is still named")
})
