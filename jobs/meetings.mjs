import { INTERVIEW, INVITE, cancelTitle, companyKey, eventTitle, sameCompany, sameParty, titleKey } from "./keys.mjs"

const practice = /\b(prep|practice|mock|study|review session)\b/i
const cancelled = /\bcancell?ed\b/i
// Summaries can mention prep instructions for the real thing. Use the event's name.
export const practiceMail = (e) => practice.test(e.subject || e.summary)
const eligible = (ev) => !practice.test(ev.title) && !cancelled.test(ev.title)
export const interview = (ev) => eligible(ev) && INTERVIEW.test(ev.title)
export const inviteKey = (s) => cancelTitle(s).split(" @ ")[0].replace(/\s+/g, " ").trim()

// An instant disambiguates identical subjects and lets the organizer reformat the time.
function sameEvent(booking, cancellation) {
  const at = Date.parse(booking.at), target = Date.parse(cancellation.at)
  if (Number.isFinite(at) && Number.isFinite(target)) {
    const title = inviteKey(booking.subject)
    return at === target && !!title && title === inviteKey(cancellation.subject)
  }
  if (booking.date && cancellation.date && booking.date !== cancellation.date) return false
  return eventTitle(booking.subject) === cancelTitle(cancellation.subject)
}

export function cancelledBookings(roles, emails) {
  const { compatible } = meetingRules(roles, emails)
  const bookings = emails.filter((e) => e.type === "interview_booked" && e.status !== "unparsed")
  const ids = new Set(bookings.filter((e) => e.cancelled).map((e) => e.id))
  for (const c of emails) {
    if (c.type !== "interview_cancelled" || c.status === "unparsed") continue
    const matches = bookings.filter((e) => Date.parse(e.received) < Date.parse(c.received)
      && sameParty(e.from, c.from) && sameEvent(e, c) && compatible(e, c)
      && !(companyKey(e.company) && companyKey(c.company) && !sameCompany(e.company, c.company)))
    if (matches.some((a) => matches.some((b) => !compatible(a, b)))) continue
    const latest = matches.sort((a, b) => Date.parse(b.received) - Date.parse(a.received))[0]
    if (!latest) continue
    ids.add(latest.id)
    // A backfilled copy can still be visible alongside the latest confirmation.
    for (const e of matches) {
      if (Date.parse(e.at) === Date.parse(latest.at) && companyKey(e.company) === companyKey(latest.company)
        && compatible(e, latest)) ids.add(e.id)
    }
  }
  return ids
}

// Only extract a job phrase, never a person's name or a whole calendar title.
const job = /\b(?:(?:senior|staff|principal|lead|junior|software|backend|frontend|full.stack|product|platform|data|infrastructure|ai|ml|ux|ui)\s+){0,3}(?:engineer|developer|designer|scientist|analyst|product manager)\b/i

// An explicit position can come from the parsed mail, the linked card or the event title.
// A company and a time alone cannot settle a conflict between two positions.
export function meetingRules(roles, emails) {
  const byId = new Map(roles.map((r) => [r.id, r]))
  const positions = [...roles, ...roles.map((r) => ({ company: r.company, title: r.originalTitle })),
    ...emails.map((e) => ({ company: e.company, title: e.role }))]
  const eventTitle = (ev) => {
    const text = `-${titleKey(ev.title)}-`
    const named = positions.filter((r) => sameCompany(r.company, ev.company) && titleKey(r.title)
      && text.includes(`-${titleKey(r.title)}-`))
    const titles = new Map(named.map((r) => [titleKey(r.title), r.title]))
    if (titles.size === 1) return [...titles.values()][0]
    return ev.title?.match(job)?.[0]
  }
  const position = (item) => {
    const linked = byId.get(item.roleId)
    if (item.type) return titleKey(item.role || linked?.title)
    return titleKey(eventTitle(item) || linked?.originalTitle || linked?.title)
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
    if (bookings.some((a) => bookings.some((b) => !compatible(a, b)))) {
      // An exact calendar invitation can settle the slot even when follow-up mail
      // disagrees about the role. Keep the meeting without guessing its position.
      const invites = bookings.filter((e) => INVITE.test(e.subject))
      if (invites.length === 1 && !position(invites[0]) && inviteKey(invites[0].subject) === inviteKey(ev.title)) return invites[0]
      return undefined
    }
    return bookings[0]
  }
  const matches = (ev, e) => candidate(ev, e) && (!e.at || e.type !== "interview_booked" || !!confirmation(ev))
  return { compatible, matches, confirmation, eventTitle }
}
