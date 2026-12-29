import { companyKey, sameCompany, sameFirm, titleKey } from "./keys.mjs"
import { interview, meetingRules, practiceMail } from "./meetings.mjs"

const DAY = 864e5
const stages = ["shortlist", "applied", "screen", "loop", "final", "offer"]
const rank = (stage) => stages.indexOf(stage)
const key = (r) => companyKey(r.company)
const title = (r) => titleKey(r.title)
const starts = (row) => Date.parse(row.at || (row.timed ? row.start : `${row.start}T${row.time || "00:00"}`))
const day = (ms) => new Date(ms).toDateString()

function interviewStage(text) {
  if (/\bfinal (round|interview)\b/i.test(text)) return "final"
  if (/\b(on-?site|system design|technical interview|coding interview|second round|interview loop)\b/i.test(text)) return "loop"
  return "screen"
}

// A date-only booking has a local day but no known hour. Keep it for that day.
function evidence(mail, events, meetings, now, rules) {
  const byMail = new Map(mail.map((e) => [e.id, e]))
  const byEvent = new Map(events.map((e) => [e.id, e]))
  const items = []
  for (const e of mail) {
    const at = Date.parse(e.received)
    if (!(at <= now) || e.status === "unparsed" || e.cancelled || e.foldedInto) continue
    if (e.sender_type === "agency" && !e.roleId && sameFirm(e.from?.split("@")[1], e.company)) continue
    const text = `${e.subject ?? ""} ${e.summary ?? ""}`
    const stage = e.type === "application" ? "applied" : e.type === "offer" ? "offer"
      : e.type === "assessment" ? "screen"
      : ["interview_request", "interview_booked"].includes(e.type) ? interviewStage(text) : undefined
    if (!stage && e.type !== "rejection" && !(e.type === "recruiter_message" && e.roleId && !e.dismissed)) continue
    const booked = e.type === "interview_booked"
    if (booked && practiceMail(e)) continue
    if (e.type === "assessment" && (e.dismissed || e.replied || e.status === "done")) continue
    if (e.backfill && !e.roleId && e.type !== "rejection") continue
    const start = booked ? Date.parse(e.at || `${e.date}T00:00`) : NaN
    // Future dates and superseded bookings are resolved by the graph, including Calendar deduplication.
    const pending = booked && (!Number.isFinite(start) || start > now || (day(start) === day(now) && !e.at))
    items.push({ company: e.company, title: e.type === "recruiter_message" ? undefined : e.role, roleId: e.roleId, mail: e,
      at: start <= now && !pending ? Math.max(at, start) : at, stage: pending ? undefined : stage })
  }
  const future = new Set(meetings.filter((row) => row.source === "calendar").map((row) => row.id))
  for (const ev of events) {
    const at = Date.parse(ev.start)
    if (!(at <= now) || future.has(`event-${ev.id}`) || ev.cancelled || !interview(ev)) continue
    items.push({ company: ev.company, roleId: ev.roleId, title: rules.eventTitle(ev), at, stage: interviewStage(ev.title), event: ev })
  }
  for (const row of meetings) {
    const start = starts(row)
    // The graph already filters calendar events, keeping all-day events until local midnight.
    if (row.proposed || row.cancelled ||
        !(row.timed || start >= now || (!row.time && day(start) === day(now)))) continue
    const ev = row.source === "calendar" ? byEvent.get(row.id?.slice(6)) : undefined
    const e = row.source === "email" ? byMail.get(row.id?.slice(6)) : undefined
    if (ev?.cancelled || e?.cancelled || e?.dismissed || (e && practiceMail(e))) continue
    const confirmed = ev && rules.confirmation(ev)
    if (ev && !confirmed && !interview(ev)) continue
    const at = Date.parse(ev?.seenAt || e?.received || confirmed?.received)
    const title = e?.role || confirmed?.role || (ev && rules.eventTitle(ev))
    items.push({ company: row.company, roleId: row.roleId || confirmed?.roleId, title, event: ev, mail: e,
      at: at <= now ? at : 0, stage: interviewStage(row.title), meeting: row, start })
  }
  return items
}

// Resolve each spelling against the original companies, never by chaining near matches.
function employers(roles, items) {
  const manual = new Set(roles.map(key))
  const names = new Set(items.map(key).filter(Boolean))
  const groups = new Map()
  for (const name of names) {
    if (manual.has(name)) {
      groups.set(name, name)
      continue
    }
    const near = [...manual].filter((k) => sameCompany(k, name))
    if (near.length > 1) continue
    const longer = [...names].filter((k) => k.startsWith(name + "-"))
    if (!near.length && longer.length > 1) continue
    groups.set(name, near[0] ?? longer[0] ?? name)
  }
  return groups
}

// A named position outweighs a company-only link. A job title in a calendar entry can
// distinguish two processes even when neither has a link yet.
function match(cards, item) {
  const named = title(item)
  const exact = cards.filter((r) => named && (title(r) === named || titleKey(r.originalTitle) === named))
  const linked = cards.find((r) => r.id === item.roleId)
  const open = cards.filter((r) => r.stage !== "closed")
  if (exact.length) {
    if (exact.includes(linked)) return linked
    const live = exact.filter((r) => rank(r.stage) >= 0)
    return live.length === 1 ? live[0] : exact.length === 1 ? exact[0] : null
  }
  if (named) {
    // A company-only link from the importer cannot override an explicit position.
    if (linked && !item.meeting && !item.event && item.mail?.type !== "application" && item.mail?.type !== "rejection") return linked
    const similar = cards.filter((r) => !title(r) || named.startsWith(title(r) + "-") || title(r).startsWith(named + "-"))
    if (similar.length) return similar.length === 1 ? similar[0] : null
    return undefined
  }
  if (item.event || item.meeting) {
    const text = "-" + titleKey(item.event?.title || item.meeting?.title) + "-"
    const inTitle = open.filter((r) => title(r) && text.includes("-" + title(r) + "-"))
    if (inTitle.length) return inTitle.length === 1 ? inTitle[0] : null
    if (linked) return linked
    const interviewing = open.filter((r) => rank(r.stage) >= rank("screen"))
    if (interviewing.length === 1) return interviewing[0]
  }
  if (linked && linked.stage !== "closed") return linked
  if (linked && item.mail?.type === "rejection") return linked
  if (open.length === 1) return open[0]
  return cards.length === 1 ? cards[0] : cards.length ? null : undefined
}

function project(card, items, cutoff, owners) {
  const rejected = items.filter((x) => x.mail?.type === "rejection").at(-1)?.at ?? -Infinity
  const progress = items.filter((x) => x.stage && x.at > rejected && (x.at > cutoff || x.meeting) &&
    !(Number.isFinite(rejected) && x.mail?.type === "interview_request" && !title(x)))
  const next = progress.filter((x) => x.meeting).sort((a, b) => a.start - b.start)[0]
  const activity = new Map()
  for (const entry of Array.isArray(card.activity) ? card.activity : []) {
    if (entry && (!owners.has(entry.emailId) || owners.get(entry.emailId) === card)) activity.set(entry.emailId, entry)
  }
  for (const { mail: e, at } of items) {
    if (!e || activity.has(e.id) || (card.automatic && at <= rejected)) continue
    activity.set(e.id, { emailId: e.id, at: e.received, type: e.type, from: e.fromName || e.from || "", summary: e.summary || e.subject || "" })
  }
  const history = [...activity.values()].map((a) => Date.parse(a.at) || 0)
  const lastActivity = Math.max(0, Number(card.updated) || 0, Number(card.stageAt) || 0, ...items.map((i) => i.at), ...history)
  if (card.automatic && !progress.length) return null
  const result = { ...card, lastActivity }
  if (activity.size || card.activity) result.activity = [...activity.values()].sort((a, b) => String(a.at).localeCompare(String(b.at)))
  if (card.stage === "closed") return result
  if (rejected > (card.stageAt ?? card.updated ?? 0) && !progress.length) {
    return { ...result, stage: "closed", stageAt: rejected }
  }
  for (const x of progress) {
    if (x.at <= card.stageAt || rank(x.stage) <= rank(result.stage)) continue
    result.stage = x.stage
    result.stageAt = x.at
  }
  if (next) {
    result.meetingAt = new Date(next.start).toISOString()
    result.meetingTitle = next.meeting.title
  }
  return result
}

// Read-only board. Named evidence goes first so a titleless confirmation can't create
// a second card or pick a role based on the order the mailbox returned its messages.
export function pipeline(roles, mail, events, now, meetings, rules = meetingRules(roles, mail)) {
  const items = evidence(mail, events, meetings, now, rules)
  const byId = new Map(roles.map((r) => [r.id, r]))
  for (const item of items) {
    const linked = byId.get(item.roleId)
    if (linked && (!key(item) || sameFirm(item.mail?.from?.split("@")[1], item.company)
      || (item.mail?.type === "interview_booked" && /^(linkedin|google|zoom)$/.test(key(item))))) item.company = linked.company
  }
  const groups = employers(roles, items)
  const cards = Map.groupBy(roles.filter((r) => typeof r.id === "string" && r.id.trim() && (rank(r.stage) >= 0 || r.stage === "closed")), key)
  const rejections = Map.groupBy(items.filter((x) => x.mail?.type === "rejection"), (x) => groups.get(key(x)))
  const activity = new Map()
  const owners = new Map()
  const meetingRoles = new Map(items.filter((x) => x.meeting).map((x) => [x.meeting.id, null]))
  const ordered = items.sort((a, b) => Number(!!title(b)) - Number(!!title(a)) || a.at - b.at)
  for (const item of ordered) {
    const company = groups.get(key(item))
    if (!company) continue
    const local = cards.get(company) ?? []
    let card = match(local, item)
    if (card === null) continue
    if (card?.stage === "closed" && (item.stage || item.mail?.type === "rejection") && item.at > (card.stageAt ?? card.updated ?? Infinity)) {
      const named = title(item) || (item.mail?.type === "rejection" ? title(card) : "")
      const reopened = local.filter((r) => r.stage !== "closed" && title(r) === named)
      card = reopened.length === 1 ? reopened[0] : undefined
    }
    if (!card) {
      // Old calendar events can update an existing card, but a new one needs live evidence.
      if (!item.meeting && (item.mail?.type === "interview_booked" || item.event)) continue
      if (!item.stage || (item.at <= now - 30 * DAY && !item.meeting)) continue
      if (item.mail?.type === "interview_request" && item.mail.replied) continue
      if (item.mail?.type === "interview_request" && !title(item) && rejections.has(company)) continue
      const id = `auto-${company}:${title(item)}`
      card = { id, company: item.company, title: item.title || "", automatic: true, stage: "shortlist" }
      local.push(card)
      cards.set(company, local)
    }
    if (!activity.has(card)) activity.set(card, [])
    activity.get(card).push(item)
    if (item.mail) owners.set(item.mail.id, card)
  }
  const result = []
  for (const [company, local] of cards) {
    for (const card of local) {
      const history = (activity.get(card) ?? []).sort((a, b) => a.at - b.at)
      if (card.automatic && !title(card) && local.length === 1) {
        for (const rejection of rejections.get(company) ?? []) {
          if (!history.includes(rejection)) history.push(rejection)
        }
        history.sort((a, b) => a.at - b.at)
      }
      const projected = project(card, history, now - 30 * DAY, owners)
      if (!projected) continue
      const first = history.find((x) => x.stage && (x.at > now - 30 * DAY || x.meeting))
      if (card.automatic && !title(first)) projected.id = `auto-${company}:`
      while (card.automatic && byId.has(projected.id)) projected.id += ":"
      byId.set(projected.id, projected)
      if (projected.stage !== "closed") {
        for (const item of history) if (item.meeting) meetingRoles.set(item.meeting.id, projected)
      }
      result.push(projected)
    }
  }
  result.sort((a, b) => b.lastActivity - a.lastActivity || a.id.localeCompare(b.id))
  return { cards: result, meetingRoles }
}
