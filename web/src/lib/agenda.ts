// What's on each day (Calendar tab), from roles, parsed emails and Calendar events.
// Deterministic rules only: every item says where it came from.
import { dayKey, daysSince } from "./dates"
import type { Graph } from "./graph"
import { AWAITING, COLD_DAYS, FOLLOW_UP_DAYS, REFERRED } from "./model"
import type { CalEvent, Email, EmailType, Role } from "./store"
import type { Tone } from "./tone"

export type Kind = "interview" | "email" | "step" | "followup"
export const KIND: Record<Kind, { label: string; tone: Tone }> = {
  interview: { label: "Interview", tone: "violet" },
  step: { label: "Next step", tone: "blue" },
  followup: { label: "Follow up", tone: "amber" },
  email: { label: "From email", tone: "sky" },
}

// `at` is the item's instant when it has a time; a day's list runs by it.
// `short` is the company (or the title without one), for a month cell; `company` is only set when one is named.
export type AgendaItem = { id: string; day: string; kind: Kind; title: string; short: string; detail: string; company?: string; roleId?: string; at?: string }

export type ItemDetails = Pick<AgendaItem, "id" | "title" | "detail" | "day" | "company" | "roleId" | "at">

const INTERVIEW: EmailType[] = ["interview_booked", "interview_request"]
const DATED: EmailType[] = [...INTERVIEW, "assessment", "offer", "lead", "recruiter_message"]

const who = (r: Role) => (r.title ? `${r.company}, ${r.title}` : r.company)
const key = (s?: string | null) => (s ?? "").trim().toLowerCase()
const emailWho = (e: Email) => e.company || e.fromName || e.from
const live = (roles: Role[]) => roles.filter((r) => r.stage !== "closed")
export const openRole = (roles: Role[], roleId?: string) => roles.find((r) => r.id === roleId && r.stage !== "closed")
const roleFor = (e: Pick<Email, "company" | "roleId">, roles: Role[]) => {
  const linked = openRole(roles, e.roleId)
  if (linked || !key(e.company)) return linked
  const matches = live(roles).filter((r) => key(r.company) === key(e.company))
  return matches.length === 1 ? matches[0] : undefined
}

// A silent process with no next step is worth a nudge 7 days after it last moved, until it goes cold at 30.
// An application on a career site has no one to nudge: the board shows how long it has been quiet. Once due it sits
// on today until the card moves.
function followUp(r: Role) {
  const since = r.lastActivity ?? r.stageAt ?? r.updated
  if (!since || !AWAITING.includes(r.stage) || r.nextDate || r.meetingAt) return null // a dated step, even a past one, already covers it
  if (r.stage === "applied" && !REFERRED.includes(r.source ?? "")) return null
  const quiet = daysSince(since)
  return quiet >= FOLLOW_UP_DAYS && quiet <= COLD_DAYS ? quiet : null
}

// Calendar gives no all-day flag here: an event at local midnight is shown as all day.
export const eventTime = (start: string) => {
  const d = new Date(start)
  return d.getHours() || d.getMinutes() ? d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : "All day"
}

export function agendaItems(roles: Role[], emails: Email[], events: CalEvent[] = [], graph?: Pick<Graph, "hiddenEmailIds" | "meetings">): AgendaItem[] {
  const out: AgendaItem[] = []
  // A calendar event or confirmed booking covers the same card's next step for the day.
  // Keep separate confirmed times even when they share a company.
  const seen = new Set<string>()
  // A booking without a roleId is deliberately unresolved, even if the company has one open card.
  const bookings = new Map(graph?.meetings?.map((m) => [m.id, m]))
  const unnamedAt = new Set(events.filter((ev) => !ev.company && !ev.roleId).map((ev) => Date.parse(ev.start)).filter((t) => !Number.isNaN(t)))
  for (const ev of events) {
    const id = `event-${ev.id}`
    const booking = bookings.get(id)
    const day = dayKey(new Date(ev.start))
    const role = booking ? openRole(roles, booking.roleId) : roleFor(ev, roles)
    const company = role?.company ?? ev.company?.trim()
    const title = ev.title?.trim() || "Meeting"
    if (company) seen.add(`${day}|${key(company)}`)
    if (role) seen.add(`${day}|${role.id}`)
    out.push({ id, day, kind: "interview", title: company && !key(title).includes(key(company)) ? `${company} · ${title}` : title, short: company || title, company, detail: `${eventTime(ev.start)} · ${ev.calendar || "Calendar"}`, roleId: role?.id, at: ev.start })
  }
  for (const booking of bookings.values()) {
    if (booking.source === "email" && booking.roleId) seen.add(`${booking.start}|${booking.roleId}`)
  }
  for (const r of live(roles)) {
    if (r.nextDate && !seen.has(`${r.nextDate}|${r.id}`)) {
      seen.add(`${r.nextDate}|${key(r.company)}`)
      out.push({ id: `step-${r.id}`, day: r.nextDate, kind: "step", title: `${r.company} · ${r.next || "Next step"}`, short: r.company, company: r.company, detail: who(r), roleId: r.id })
    }
    const quiet = followUp(r)
    if (quiet) out.push({ id: `follow-${r.id}`, day: dayKey(new Date()), kind: "followup", title: `Follow up with ${r.company}`, short: r.company, company: r.company, detail: `No movement in ${quiet} days · ${who(r)}`, roleId: r.id })
  }
  const hidden = new Set(graph?.hiddenEmailIds)
  for (const e of [...emails].sort((a, b) => b.received.localeCompare(a.received))) {
    // The day is the local day of the parsed instant (`at`), so it follows the user's time zone.
    const date = e.at && !Number.isNaN(Date.parse(e.at)) ? dayKey(new Date(e.at)) : e.date
    if (!date || !e.type || !DATED.includes(e.type) || e.foldedInto || e.cancelled || hidden.has(e.id)) continue
    const booking = bookings.get(`email-${e.id}`)
    const k = `${date}|${key(emailWho(e))}`
    const card = booking ? openRole(roles, booking.roleId) : roleFor(e, roles)
    // A booking with no company or card, at the very minute of a Calendar event with neither, is that event (as in jobs/graph.mjs).
    if (!booking && (seen.has(k) || (card && seen.has(`${date}|${card.id}`)) || (INTERVIEW.includes(e.type) && !e.company && !e.roleId && unnamedAt.has(Date.parse(e.at ?? ""))))) continue
    seen.add(k)
    const kind: Kind = INTERVIEW.includes(e.type) ? "interview" : "email"
    const company = booking?.company ?? e.company ?? undefined
    const short = company || emailWho(e)
    const title = kind === "interview" ? "Interview" : e.type === "lead" || e.type === "recruiter_message" ? "Recruiter" : e.type === "offer" ? "Offer" : "Assessment"
    const at = e.at && !Number.isNaN(Date.parse(e.at)) ? e.at : undefined
    out.push({ id: `email-${e.id}`, day: date, kind, title: `${short} · ${title}`, short, company, detail: e.summary || e.subject, roleId: card?.id, at })
  }
  // Within a day: timed items by time, then untimed ones by kind.
  const order = Object.keys(KIND)
  const time = (it: AgendaItem) => (it.at ? Date.parse(it.at) : Infinity)
  return out.sort((a, b) => a.day.localeCompare(b.day) || time(a) - time(b) || order.indexOf(a.kind) - order.indexOf(b.kind))
}

export const monthDays = (month: Date) => {
  // Six weeks starting on the Monday on or before the 1st.
  const first = new Date(month.getFullYear(), month.getMonth(), 1)
  const start = new Date(first)
  start.setDate(1 - ((first.getDay() + 6) % 7))
  return Array.from({ length: 42 }, (_, i) => {
    const d = new Date(start)
    d.setDate(start.getDate() + i)
    return d
  })
}
