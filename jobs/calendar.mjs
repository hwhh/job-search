// Calendar bridge over the Mac Calendar app (read-only): puts the events about your pipeline in "events", so
// they show on their card, the Calendar tab and Upcoming. Runs on its own (config.json everyMinutes.calendar):
// Calendar answers slowly, so a full read takes minutes.
// An event whose title names exactly one employer you know (an open card's company or one in your job mail) is that
// employer's: on its card when it has one, else on none, under that name. Otherwise it belongs to an open card when, in this order, one attendee is someone whose mail is on that card, an
// attendee's address is at that company's domain, or the title names the company (and the event has attendees or
// reads like an interview, so "Package from <company>" is not one). An event on no card is kept when an attendee
// at a work address is someone in your job mail (a recruiter with no card yet, under the company their mail is
// about; a friend who once referred you writes from webmail, so their birthday is not one) or its title reads
// like an interview; everything else in your calendar is never stored.
// Each run replaces what it read: an event moved or deleted in Calendar goes, and past events stay once read.
import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { promisify } from "node:util"
import * as db from "../server/db.mjs"
import { INTERVIEW, SERVICE, WEBMAIL, companyKey, sameCompany } from "./keys.mjs"
import { config } from "./llm.mjs"

const { reader, pastDays, aheadDays } = config.calendar
const ROOT = new URL("..", import.meta.url).pathname
const GENERIC = new Set(["team", "company", "recruiting", "hiring", "confidential", "stealth", "interview"])
const NOT_JOB = new Set(["job_alert", "not_job"])
const LINKEDIN = /linkedin\.com$/i
const domainOf = (address) => address.split("@")[1] ?? ""
const words = (s) => ` ${(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `
const squash = (s) => s.replace(/[^a-z0-9]/g, "")
// Whether a domain is the company's own: a label is its whole name ("kestrellabs.com" for "Kestrel Labs") or its
// first word ("kestrel.ai"). Stricter than keys.mjs's sameFirm, which only sorts mail already about a job: here
// it decides whether a private event is stored at all, so "sky.com" is no Skyscanner and "boxhilldental" no Box.
const ownDomain = (domain, company) => {
  const key = companyKey(company), first = key.split("-")[0]
  return domain.split(".").slice(0, -1).some((label) => label === squash(key) || (first.length >= 4 && label === first))
}

async function readCalendar(from, to) {
  const [cmd, ...args] = reader
  const { stdout } = await promisify(execFile)(cmd, [...args, JSON.stringify({ from, to })], { cwd: ROOT, maxBuffer: 64 * 2 ** 20, timeout: 15 * 60_000 })
  return JSON.parse(stdout)
}

// The one card a rule picks, or none when it picks several.
const only = (roles) => (new Set(roles.map((r) => r.id)).size === 1 ? roles[0] : null)

// The one known employer a title names, as its name; "Kestrel" inside "Kestrel Labs" is the longer one.
function namedIn(title, employers) {
  const t = words(title)
  const hit = [...employers.keys()].filter((k) => t.includes(words(k)))
  const one = hit.filter((k) => !hit.some((o) => o !== k && words(o).includes(words(k))))
  return one.length === 1 ? employers.get(one[0]) : null
}

// { role, titled }: the card (if any), and the employer name when the title decided.
function roleFor(event, roles, contacts, employers) {
  const attendees = event.attendees.map((a) => a.toLowerCase())
  const titled = attendees.length || INTERVIEW.test(event.title) ? namedIn(event.title, employers) : null
  if (titled) return { role: only(roles.filter((r) => sameCompany(r.company, titled))), titled }
  const role = byAttendeeOrTitle(event, attendees, roles, contacts)
  return { role }
}

function byAttendeeOrTitle(event, attendees, roles, contacts) {
  const byContact = only(attendees.flatMap((a) => contacts.get(a) ?? []))
  if (byContact) return byContact
  const domains = attendees.filter((a) => !SERVICE.test(a)).map(domainOf).filter((d) => d && !WEBMAIL.test(d))
  const byDomain = only(roles.filter((r) => domains.some((d) => ownDomain(d, r.company))))
  if (byDomain) return byDomain
  if (!attendees.length && !INTERVIEW.test(event.title)) return null
  const title = words(event.title)
  return only(roles.filter((r) => companyKey(r.company) && title.includes(words(companyKey(r.company)))))
}

const now = Date.now()
const from = new Date(now - pastDays * 864e5).toISOString(), to = new Date(now + aheadDays * 864e5).toISOString()
const { events, failed, errors } = await readCalendar(from, to)
const roles = db.all("roles").filter((r) => r.stage !== "closed")
// People whose mail is on a card (an address on two cards picks neither), and everyone in your job mail, with the
// company their latest mail is about.
const contacts = new Map(), people = new Map(), employers = new Map()
const known = (name) => {
  const key = companyKey(typeof name === "string" ? name : "")
  if (key.length >= 3 && !GENERIC.has(key) && !employers.has(key)) employers.set(key, name.trim())
}
roles.forEach((r) => known(r.company))
for (const e of db.all("emails").sort((a, b) => (a.received ?? "").localeCompare(b.received ?? ""))) {
  if (e.type && e.type !== "interview_cancelled" && !NOT_JOB.has(e.type)) known(e.company)
  if (!e.type || NOT_JOB.has(e.type) || SERVICE.test(e.from) || LINKEDIN.test(e.from)) continue
  people.set(e.from, e.company || people.get(e.from) || "")
  const role = e.roleId && roles.find((r) => r.id === e.roleId)
  if (role) contacts.set(e.from, [...(contacts.get(e.from) ?? []), role])
}

let linked = 0
const kept = new Map()
for (const event of events) {
  const { role, titled } = roleFor(event, roles, contacts, employers)
  const person = event.attendees.map((a) => a.toLowerCase()).find((a) => people.has(a) && !WEBMAIL.test(domainOf(a)))
  if (!role && !person && !INTERVIEW.test(event.title)) continue
  const company = role?.company || titled || (person && people.get(person))
  // One meeting invited to two accounts sits in two calendars: stored once.
  const id = createHash("sha1").update(`${event.title}|${event.start}`).digest("hex").slice(0, 24)
  if (kept.has(id)) continue
  kept.set(id, { title: event.title, start: event.start, calendar: event.calendar, ...(role ? { roleId: role.id } : {}), ...(company ? { company } : {}) })
  if (role) linked++
}
db.transaction(() => {
  for (const [id, event] of kept) db.set("events", id, event)
  // A calendar that failed to read keeps its events till a run reads it.
  for (const e of db.all("events")) {
    if (!kept.has(e.id) && e.start >= from && e.start < to && !failed.includes(e.calendar)) db.del("events", e.id)
  }
  db.set("meta", "calendar", { syncedAt: new Date(now).toISOString(), read: events.length, kept: kept.size, linked, errors })
})
console.log(`calendar: ${events.length} events read, ${kept.size} kept, ${linked} on a card${errors.length ? `; skipped: ${errors.join("; ")}` : ""}`)
