import { INTERVIEW, sameCompany, titleKey } from "./keys.mjs"

const practice = /\b(prep|practice|mock|study|review session)\b/i
const cancelled = /\bcancell?ed\b/i
// Summaries can mention prep instructions for the real thing. Use the event's name.
export const practiceMail = (e) => practice.test(e.subject || e.summary)
const eligible = (ev) => !practice.test(ev.title) && !cancelled.test(ev.title)
export const interview = (ev) => eligible(ev) && INTERVIEW.test(ev.title)

// An explicit position can come from the parsed mail, the linked card or the event title.
// A company and a time alone cannot settle a conflict between two positions.
export function meetingRules(roles, emails) {
  const byId = new Map(roles.map((r) => [r.id, r]))
  const positions = [...roles, ...emails.map((e) => ({ company: e.company, title: e.role }))]
  const position = (item) => {
    const linked = byId.get(item.roleId)
    if (item.type) return titleKey(item.role || linked?.title)
    if (linked?.title) return titleKey(linked.title)
    const text = `-${titleKey(item.title)}-`
    const named = positions.filter((r) => sameCompany(r.company, item.company) && titleKey(r.title)
      && text.includes(`-${titleKey(r.title)}-`))
    const titles = new Set(named.map((r) => titleKey(r.title)))
    return titles.size === 1 ? [...titles][0] : ""
  }
  const compatible = (a, b) => {
    if (a.roleId && b.roleId && a.roleId !== b.roleId) return false
    const x = position(a), y = position(b)
    return !x || !y || x === y
  }
  const candidate = (ev, e) => {
    if (!eligible(ev) || practiceMail(e) || !compatible(ev, e)) return false
    return (ev.roleId && ev.roleId === e.roleId) || sameCompany(ev.company || byId.get(ev.roleId)?.company, e.company)
  }
  const confirmation = (ev) => {
    const bookings = emails.filter((e) => e.type === "interview_booked" && !e.dismissed && !e.cancelled
      && !e.foldedInto && e.status !== "unparsed" && Date.parse(e.at) === Date.parse(ev.start) && candidate(ev, e))
    if (bookings.some((a) => bookings.some((b) => !compatible(a, b)))) return undefined
    return bookings[0]
  }
  const matches = (ev, e) => candidate(ev, e) && (!e.at || e.type !== "interview_booked" || !!confirmation(ev))
  return { compatible, matches, confirmation }
}
