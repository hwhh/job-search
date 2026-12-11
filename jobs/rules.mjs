// Facts that templated mail states exactly, read by fixed rules. Each is an allowlist: it decides only when sure and
// otherwise returns null, leaving the model's answer. parse.mjs lets these have the final say on what they decide.
import { CANCEL, INVITE, SERVICE, WEBMAIL, sameFirm } from "./keys.mjs"

const domainOf = (e) => (e.from ?? "").split("@")[1] ?? ""

// The one sender LinkedIn's job-alert digests come from; its mail is never sent to the model.
export const isJobAlert = (e) => (e.from ?? "").toLowerCase() === "jobalerts-noreply@linkedin.com"

// "Thank you for applying to X", "Thanks for your application @ X", "X: Application Received", "X | Application Received",
// in any case, with decoration (emoji, "!", ", Henry") and a trailing " | job title" dropped.
const APPLIED = [/^(?:thanks?|thank you) for (?:applying to|your application (?:to|@|at)) (.+)$/i, /^(.+?)\s*[:|]\s*application received$/i]
const LEGAL_WORD = /^(inc|llc|ltd|limited|corp|co|plc|gmbh|lp|llp)\.?$/i
function appliedCompany(subject) {
  if (/^\s*(re|fwd?|fw|aw)\s*:/i.test(subject)) return null
  const s = subject.trim().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N})]+$/gu, "")
  const m = APPLIED.map((re) => s.match(re)).find(Boolean)
  if (!m) return null
  const company = m[1].split(" | ")[0].replace(/,\s*(\p{Lu}\p{L}+)$/u, (all, w) => (LEGAL_WORD.test(w) ? all : "")).trim()
  return company && company.length <= 80 && !/[?\u2014\u2013]/.test(company) ? company : null
}
export function application(e) {
  const company = appliedCompany(e.subject ?? "")
  if (!company) return null
  // A person writing "Thanks for applying to Acme, want to chat?" from a webmail address is a message, not a confirmation.
  const own = !WEBMAIL.test(domainOf(e)) && sameFirm(domainOf(e), company)
  return SERVICE.test(e.from ?? "") || own ? { type: "application", company } : null
}

// A calendar invitation (not a cancellation or a reply) is a booked event.
const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 }
// Google's line: "Tuesday Dec 8, 2026 ⋅ 12:30pm – 12:45pm (Eastern Time - New York)".
const WHEN = /\b([A-Z][a-z]{2}) (\d{1,2}), (\d{4}) ⋅ (\d{1,2})(?::(\d{2}))?(am|pm)\b[^\n(]*\([^()\n]* - ([^()\n]+)\)/
const zones = Intl.supportedValuesOf("timeZone")
const parts = (ms, zone) => Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(ms).map((p) => [p.type, Number(p.value)]))
const offset = (ms, zone) => { const p = parts(ms, zone); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - ms }
// The instant at which a zone's clock reads this wall time; null when that time never happens there (a DST gap).
function wallToInstant(wall, zone) {
  const guess = wall - offset(wall - offset(wall, zone), zone)
  return offset(guess, zone) + guess === wall ? guess : null
}
export function inviteTime(body) {
  const m = (body ?? "").match(WHEN)
  const month = MONTHS[m?.[1].toLowerCase()]
  if (month === undefined) return null
  const found = zones.filter((z) => z.split("/").at(-1) === m[7].trim().replace(/ /g, "_"))
  const hour = Number(m[4])
  if (found.length !== 1 || hour < 1 || hour > 12 || Number(m[5] ?? 0) > 59) return null
  const wall = Date.UTC(Number(m[3]), month, Number(m[2]), (hour % 12) + (m[6] === "pm" ? 12 : 0), Number(m[5] ?? 0))
  if (new Date(wall).getUTCDate() !== Number(m[2])) return null
  const t = wallToInstant(wall, found[0])
  return t === null ? null : new Date(t).toISOString()
}
export function invite(e) {
  const s = e.subject ?? ""
  if (!INVITE.test(s) || CANCEL.test(s) || /^(accepted|declined)/i.test(s)) return null
  const at = inviteTime(e.body)
  return { type: "interview_booked", ...(at ? { at } : {}) }
}

// What the rules decide for an email: any of type, company, at.
export const decide = (e) => application(e) ?? invite(e)
