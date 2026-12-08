// End to end through the real calendar job on a throwaway data folder, with only the Calendar app faked.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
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
  // An agency recruiter whose mail is on the client's card, someone writing about two cards, and a closed card's contact.
  put("emails", "e1", { from: "sam@northvale.example", roleId: "r-kestrel" })
  put("emails", "e2", { from: "jo@both.example", roleId: "r-kestrel" })
  put("emails", "e3", { from: "jo@both.example", roleId: "r-orbit" })
  put("emails", "e4", { from: "kim@tidewater.example", roleId: "r-tide" })
  run("calendar-events.json")
  assert.deepEqual(stored(), {
    "Alex and Sam Reyes": "r-kestrel", // an attendee's mail is on the card
    "Catch up": "r-kestrel", // an attendee is at the company's domain
    "Orbit Mobility onsite": "r-orbit", // the title names the company
    "Kestrel Labs final round": "r-kestrel",
    "Phone screen": "-", // reads like an interview, on no card
  })
  // Not stored: a dentist, a friend on webmail (not Proton Labs), a closed card's contact, a contact on two cards, a title naming two companies.

  // Later: the onsite moved a day, the phone screen was deleted, one calendar failed to read, and an event from
  // before the window stays.
  put("events", "old", { title: "Orbit Mobility recruiter call", start: new Date(Date.now() - 40 * 864e5).toISOString(), calendar: "Home", roleId: "r-orbit" })
  const onsite = rows("events").find((e) => e.title === "Orbit Mobility onsite").start
  run("calendar-events-later.json")
  assert.deepEqual(stored(), {
    "Alex and Sam Reyes": "r-kestrel",
    "Catch up": "r-kestrel",
    "Orbit Mobility onsite": "r-orbit",
    "Kestrel Labs final round": "r-kestrel",
    "Orbit Mobility recruiter call": "r-orbit",
  })
  assert.notEqual(rows("events").find((e) => e.title === "Orbit Mobility onsite").start, onsite, "moved event replaced")
  assert.equal(rows("events").filter((e) => e.title === "Orbit Mobility onsite").length, 1)
  assert.deepEqual(rows("meta").find((m) => m.id === "calendar").errors, ["Shared: AppleEvent timed out"])
})
