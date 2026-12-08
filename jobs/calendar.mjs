// Calendar bridge over the Mac Calendar app (read-only): puts the events about your pipeline in "events", so
// they show on their card, the Calendar tab and Today. Runs on its own (config.json everyMinutes.calendar):
// Calendar answers slowly, so a full read takes minutes.
// An event belongs to an open card when, in this order, one attendee is someone whose mail is on that card, an
// attendee's address is at that company's domain, or the title names the company. An event on no card is kept
// only when its title reads like an interview; everything else in your calendar is never stored.
// Each run replaces what it read: an event moved or deleted in Calendar goes, and past events stay once read.
import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { promisify } from "node:util"
import * as db from "../server/db.mjs"
import { SERVICE, WEBMAIL, companyKey, sameFirm } from "./keys.mjs"
import { config } from "./llm.mjs"

const { reader, pastDays, aheadDays } = config.calendar
const ROOT = new URL("..", import.meta.url).pathname
const INTERVIEW = /interview|phone screen|technical screen|recruiter|hiring manager|onsite|on-site|system design|take-home/i
const LINKEDIN = /linkedin\.com$/i
const domainOf = (address) => address.split("@")[1] ?? ""
const words = (s) => ` ${(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `

async function readCalendar(from, to) {
  const [cmd, ...args] = reader
  const { stdout } = await promisify(execFile)(cmd, [...args, JSON.stringify({ from, to })], { cwd: ROOT, maxBuffer: 64 * 2 ** 20, timeout: 15 * 60_000 })
  return JSON.parse(stdout)
}

// The one card a rule picks, or none when it picks several.
const only = (roles) => (new Set(roles.map((r) => r.id)).size === 1 ? roles[0] : null)

function roleFor(event, roles, contacts) {
  const attendees = event.attendees.map((a) => a.toLowerCase())
  const byContact = only(attendees.flatMap((a) => contacts.get(a) ?? []))
  if (byContact) return byContact
  const domains = attendees.filter((a) => !SERVICE.test(a)).map(domainOf).filter((d) => d && !WEBMAIL.test(d))
  const byDomain = only(roles.filter((r) => domains.some((d) => sameFirm(d, r.company))))
  if (byDomain) return byDomain
  const title = words(event.title)
  return only(roles.filter((r) => companyKey(r.company) && title.includes(words(companyKey(r.company)))))
}

const now = Date.now()
const from = new Date(now - pastDays * 864e5).toISOString(), to = new Date(now + aheadDays * 864e5).toISOString()
const { events, errors } = await readCalendar(from, to)
const roles = db.all("roles").filter((r) => r.stage !== "closed")
// People whose mail is on a card: an address on two cards picks neither.
const contacts = new Map()
for (const e of db.all("emails")) {
  const role = e.roleId && roles.find((r) => r.id === e.roleId)
  if (!role || SERVICE.test(e.from) || LINKEDIN.test(e.from)) continue
  contacts.set(e.from, [...(contacts.get(e.from) ?? []), role])
}

let linked = 0
const kept = new Map()
for (const event of events) {
  const role = roleFor(event, roles, contacts)
  if (!role && !INTERVIEW.test(event.title)) continue
  const id = createHash("sha1").update(`${event.calendar}|${event.title}|${event.start}`).digest("hex").slice(0, 24)
  kept.set(id, { title: event.title, start: event.start, calendar: event.calendar, ...(role ? { roleId: role.id, company: role.company } : {}) })
  if (role) linked++
}
db.transaction(() => {
  for (const [id, event] of kept) db.set("events", id, event)
  // A calendar that failed to read keeps its events till a run reads it.
  const failed = new Set(errors.map((e) => e.split(":")[0]))
  for (const e of db.all("events")) {
    if (!kept.has(e.id) && e.start >= from && e.start < to && !failed.has(e.calendar)) db.del("events", e.id)
  }
  db.set("meta", "calendar", { syncedAt: new Date(now).toISOString(), read: events.length, kept: kept.size, linked, errors })
})
console.log(`calendar: ${events.length} events read, ${kept.size} kept, ${linked} on a card${errors.length ? `; skipped: ${errors.join("; ")}` : ""}`)
