// Facts that templated mail states exactly, read by fixed rules. Each is an allowlist: it decides only when sure and
// otherwise returns null, leaving the model's answer. parse.mjs lets these have the final say on what they decide.
import { CANCEL, INVITE } from "./keys.mjs"

// The one sender LinkedIn's job-alert digests come from; its mail is never sent to the model.
export const isJobAlert = (e) => (e.from ?? "").toLowerCase() === "jobalerts-noreply@linkedin.com"

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 }
// Google's line: "Tuesday Dec 8, 2026 ⋅ 12:30pm – 12:45pm (Eastern Time - New York)".
const WHEN = /\b([A-Z][a-z]{2}) (\d{1,2}), (\d{4}) ⋅ (\d{1,2})(?::(\d{2}))?(am|pm)\b[^\n(]*\([^()\n]* - ([^()\n]+)\)/
const zones = Intl.supportedValuesOf("timeZone")
const parts = (ms, zone) => Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(ms).map((p) => [p.type, Number(p.value)]))
const offset = (ms, zone) => { const p = parts(ms, zone); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - ms }
// The instant at which a zone's clock reads this wall time; null when that time never happens there (a DST gap) or happens
// twice (a DST overlap). The offsets a day either side are the two candidates: exactly one distinct instant must fit.
function wallToInstant(wall, zone) {
  const fits = [...new Set([offset(wall - 864e5, zone), offset(wall + 864e5, zone)])].map((o) => wall - o).filter((t) => offset(t, zone) === wall - t)
  return new Set(fits).size === 1 ? fits[0] : null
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
// Only the time: whether an invite is an interview (and not a team lunch) is the model's call.
export function invite(e) {
  const s = e.subject ?? ""
  if (!INVITE.test(s) || CANCEL.test(s) || /^(accepted|declined)/i.test(s)) return null
  const at = inviteTime(e.body)
  return at ? { at } : null
}

