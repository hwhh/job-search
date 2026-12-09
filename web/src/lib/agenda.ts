// What's on each day (Calendar tab) and what to do first (Today card), from roles, parsed emails and Calendar events.
// Deterministic rules only: every item says where it came from, so the ranking is predictable.
import { dayKey, daysSince, daysUntil, shortDate } from "./dates"
import { STRONG_MATCH, fit } from "./fit"
import { ACTIVE, AWAITING, COLD_DAYS, FOLLOW_UP_DAYS } from "./model"
import type { CalEvent, Email, EmailType, Role, Suggestion } from "./store"
import type { Tone } from "./tone"

export type Kind = "interview" | "email" | "step" | "followup"
export const KIND: Record<Kind, { label: string; tone: Tone }> = {
  interview: { label: "Interview", tone: "violet" },
  step: { label: "Next step", tone: "blue" },
  followup: { label: "Follow up", tone: "amber" },
  email: { label: "From email", tone: "sky" },
}

export type AgendaItem = { id: string; day: string; kind: Kind; title: string; detail: string; roleId?: string; overdue: boolean }

const INTERVIEW: EmailType[] = ["interview_scheduled", "interview_request"]
const DATED: EmailType[] = [...INTERVIEW, "assessment", "offer", "recruiter_outreach"]
// Inbox items that wait on you to answer.
const REPLY: EmailType[] = ["offer", "interview_request", "assessment", "recruiter_outreach"]
const URGENT_REPLY: EmailType[] = ["offer", "interview_request", "assessment"]

const who = (r: Role) => (r.title ? `${r.company}, ${r.title}` : r.company)
const key = (s?: string | null) => (s ?? "").trim().toLowerCase()
const emailWho = (e: Email) => e.company || e.fromName || e.from
const live = (roles: Role[]) => roles.filter((r) => r.stage !== "closed")
const roleFor = (e: Email, roles: Role[]) => (e.roleId && roles.find((r) => r.id === e.roleId)) || live(roles).find((r) => key(r.company) === key(e.company)) || undefined

// A silent application with no next step is worth a nudge 7 days after it last moved, until it goes cold at 30.
// A nudge is never "overdue": once due it sits on today until the card moves.
function followUp(r: Role) {
  const since = r.stageAt ?? r.updated
  if (!since || !AWAITING.includes(r.stage) || r.nextDate) return null // a dated step, even an overdue one, already covers it
  const quiet = daysSince(since)
  if (quiet > COLD_DAYS) return null
  const due = new Date(since)
  due.setDate(due.getDate() + FOLLOW_UP_DAYS)
  return { day: quiet >= FOLLOW_UP_DAYS ? dayKey(new Date()) : dayKey(due), quiet }
}

// Calendar gives no all-day flag here: an event at local midnight is shown as all day.
export const eventTime = (start: string) => {
  const d = new Date(start)
  return d.getHours() || d.getMinutes() ? d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : "All day"
}

export function agendaItems(roles: Role[], emails: Email[], events: CalEvent[] = []): AgendaItem[] {
  const out: AgendaItem[] = []
  const stepDays = new Set<string>()
  for (const r of live(roles)) {
    if (r.nextDate) {
      stepDays.add(`${r.nextDate}|${key(r.company)}`)
      out.push({ id: `step-${r.id}`, day: r.nextDate, kind: "step", title: `${r.company} · ${r.next || "Next step"}`, detail: who(r), roleId: r.id, overdue: daysUntil(r.nextDate) < 0 })
    }
    const f = followUp(r)
    if (f) out.push({ id: `follow-${r.id}`, day: f.day, kind: "followup", title: `Follow up with ${r.company}`, detail: `${f.quiet ? `No movement in ${f.quiet} days` : "Moved today"} · ${who(r)}`, roleId: r.id, overdue: false })
  }
  // One item per company per day: a booking and its reminder, or an email already set as a card's next step or
  // in your calendar, show once.
  const seen = new Set(stepDays)
  for (const ev of events) {
    const day = dayKey(new Date(ev.start)), role = live(roles).find((r) => r.id === ev.roleId), company = role?.company ?? ev.company
    if (company) seen.add(`${day}|${key(company)}`)
    if (role) seen.add(`${day}|${role.id}`)
    out.push({ id: `event-${ev.id}`, day, kind: "interview", title: company && !key(ev.title).includes(key(company)) ? `${company} · ${ev.title}` : ev.title, detail: `${eventTime(ev.start)} · in your calendar`, roleId: role?.id, overdue: false })
  }
  for (const e of [...emails].sort((a, b) => b.received.localeCompare(a.received))) {
    if (!e.date || !e.type || !DATED.includes(e.type) || e.foldedInto || e.cancelled) continue
    const k = `${e.date}|${key(emailWho(e))}`, card = roleFor(e, roles)
    if (seen.has(k) || (card && seen.has(`${e.date}|${card.id}`))) continue
    seen.add(k)
    const kind: Kind = INTERVIEW.includes(e.type) ? "interview" : "email"
    out.push({ id: `email-${e.id}`, day: e.date, kind, title: `${emailWho(e)} · ${kind === "interview" ? "Interview" : e.type === "recruiter_outreach" ? "Recruiter" : e.type === "offer" ? "Offer" : "Assessment"}`, detail: e.summary || e.subject, roleId: roleFor(e, roles)?.id, overdue: false })
  }
  const order = Object.keys(KIND)
  return out.sort((a, b) => a.day.localeCompare(b.day) || order.indexOf(a.kind) - order.indexOf(b.kind))
}

// kind picks the icon, colour and section in the Today panel; day is the date it shows (due, booked or received).
export type Priority = { id: string; kind: Kind | "overdue" | "reply" | "nostep" | "matches"; title: string; detail: string; why: string; day?: string; roleId?: string; tab?: string; urgent?: boolean }

// The Today card: one ranked list, lower rank first (ties keep the soonest or newest first):
// interview today, overdue step, offer/interview request/assessment to answer, step today, interview tomorrow,
// step tomorrow, active role with no step, follow-up, recruiter to answer, strong new matches.
export function buildPriorities(roles: Role[], emails: Email[], suggestions: Suggestion[], events: CalEvent[] = []): Priority[] {
  const ranked: (Priority & { rank: number })[] = []
  for (const it of agendaItems(roles, emails, events)) {
    const d = daysUntil(it.day)
    if (it.kind === "interview" && (d === 0 || d === 1)) ranked.push({ ...it, rank: d === 0 ? 0 : 4, why: `Interview ${d === 0 ? "today" : "tomorrow"}` })
    if (it.kind === "step" && it.overdue) ranked.push({ ...it, kind: "overdue", rank: 1, urgent: true, why: `Was due ${shortDate(it.day)}` })
    if (it.kind === "step" && d === 0) ranked.push({ ...it, rank: 3, why: "Next step due today" })
    if (it.kind === "step" && d === 1) ranked.push({ ...it, rank: 5, why: "Next step due tomorrow" })
    if (it.kind === "followup" && d === 0) ranked.push({ ...it, rank: 7, why: "No reply yet" })
  }
  const inbox = emails.filter((e) => e.status === "new" && e.type && REPLY.includes(e.type)).sort((a, b) => b.received.localeCompare(a.received))
  for (const e of inbox) {
    const role = roleFor(e, roles)
    ranked.push({ id: `reply-${e.id}`, kind: "reply", rank: URGENT_REPLY.includes(e.type!) ? 2 : 8, title: `Reply to ${emailWho(e)}`, detail: e.summary || e.subject, day: dayKey(new Date(e.received)), why: `In your Inbox since ${shortDate(dayKey(new Date(e.received)))}`, roleId: role?.id, tab: role ? undefined : "overview" })
  }
  for (const r of live(roles)) {
    if (ACTIVE.includes(r.stage) && !r.nextDate) ranked.push({ id: `nostep-${r.id}`, kind: "nostep", rank: 6, title: `Set a next step for ${r.company}`, detail: who(r), why: "In process with nothing scheduled", roleId: r.id })
  }
  const fresh = suggestions.filter((s) => s.status === "new" && fit(s) >= STRONG_MATCH && daysSince(s.firstSeen) <= 2)
  if (fresh.length) ranked.push({ id: "new-matches", kind: "matches", rank: 9, title: `Review ${fresh.length} strong new ${fresh.length === 1 ? "match" : "matches"}`, detail: [...new Set(fresh.map((s) => s.company))].slice(0, 5).join(", "), why: "From career boards in the last 2 days", tab: "suggestions" })
  return ranked.sort((a, b) => a.rank - b.rank).map(({ rank: _rank, ...p }) => (void _rank, p))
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
