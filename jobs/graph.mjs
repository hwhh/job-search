// The dashboard's three answers, from roles, emails and Calendar events: who is waiting on your reply, where each
// company stands, and what is coming up in the next 14 days. The one place for these rules; the dashboard only shows
// them (GET /api/graph). Reads link.mjs's fields (replied, cancelled, foldedInto) as they are. Never writes.
//   node jobs/graph.mjs [--json | --counts] [--now <ISO>]   --counts prints numbers only, no names
import { fileURLToPath } from "node:url"
import * as db from "../server/db.mjs"
import { CANCEL, INVITE, LINKEDIN, SERVICE, WEBMAIL, companyKey, personKey, personName, personalNotice, sameCompany, sameFirm, topic } from "./keys.mjs"
import { cancelledBookings, interview, inviteKey, meetingRules, practiceMail } from "./meetings.mjs"
import { pipeline } from "./pipeline.mjs"

const DAY = 864e5
const LINKEDIN_MESSAGE = /messaged you|sent you a (new )?message|inmail|waiting for your response|message replied/i
// These ask you to act, from any sender (an ATS's "book a time" too); a recruiter's pitch only from a person.
const ASK_TYPES = new Set(["interview_request", "assessment", "offer"])
const PITCH_TYPES = new Set(["lead", "recruiter_message"])
const INTERVIEW_TYPES = new Set(["interview_booked", "interview_request"])
// Mail that says nothing about a process: it never makes a company row.
const HIDDEN_TYPES = new Set(["not_job", "job_alert", "interview_cancelled"])
// A card in process: mail linked to one is a conversation you are in. Shortlist and applied cards link cold pitches by company name alone.
const ENGAGED_STAGES = new Set(["screen", "loop", "final", "offer"])
const RANK = ["lead", "applied", "in_process", "offer"]
const STAGE_STATUS = { shortlist: "lead", applied: "applied", screen: "in_process", loop: "in_process", final: "in_process", offer: "offer" }
// A card on the board: its stage is one the board shows (unknown and closed stages don't count).
const isOpenCard = (r) => typeof r.stage === "string" && Object.hasOwn(STAGE_STATUS, r.stage)
const TYPE_STATUS = { lead: "lead", recruiter_message: "lead", application: "applied", interview_request: "in_process", interview_booked: "in_process", assessment: "in_process", offer: "offer" }
// Until the parse step marks reschedules itself: a move to a day, or a reschedule, new time or updated invitation.
const RESCHEDULE = /\b(moved to (mon|tue|wed|thu|fri|sat|sun)\w*|moved to \d+|reschedul\w*|new time|updated invitation)\b/i
// Dismissed on a Reply row, these still say the company is in play; only a dismissed pitch is a turned-down suggestion.
const IN_PLAY = new Set(["interview_request", "interview_booked", "assessment", "offer"])
const ORDER = ["offer", "in_process", "applied", "lead", "rejected"]

// Model output can be any JSON: a field that should be text and isn't counts as absent.
const TEXT = ["company", "fromName", "from", "subject", "type", "summary", "role", "messageId", "at", "title", "calendar", "body"]
const clean = (doc) => Object.fromEntries(Object.entries(doc).filter(([k, v]) => !TEXT.includes(k) || typeof v === "string"))
const time = (s) => (typeof s === "string" ? Date.parse(s) : NaN)
const iso = (t) => new Date(t).toISOString()
// Local YYYY-MM-DD, the shape of parsed email dates.
const dayKey = (t) => {
  const d = new Date(t)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}
// A real calendar day ("2026-02-30" is not), as local midnight; NaN otherwise.
const dayTime = (s) => {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return NaN
  const t = new Date(`${s}T00:00`).getTime()
  return dayKey(t) === s ? t : NaN
}
const domainOf = (from) => (from ?? "").split("@")[1]?.toLowerCase() ?? ""
const isLinkedIn = (e) => LINKEDIN.test(e.from ?? "")
// A firm's own address: not webmail, LinkedIn or a service.
const firmOf = (e) => {
  const domain = domainOf(e.from)
  return domain && !WEBMAIL.test(domain) && !isLinkedIn(e) && !SERVICE.test(e.from) ? domain : ""
}

// A named person writing: never a role mailbox (recruitment@, team@, hr@), even with a display name; a service
// address only through a relay that carries the person's name ("Sam Reyes via Calendly").
const ROLE_MAILBOX = /^(mailer-daemon|recruit\w*([._-].*)?|(hello|info|support|team|jobs?|careers?|talent|people|hiring|hr)(\d*|[._-].*|(team|ops|acquisition)\d*))$/i
const isRoleMailbox = (e) => ROLE_MAILBOX.test((e.from ?? "").split("@")[0].split("+")[0])
const namedPerson = (e) =>
  isRoleMailbox(e) || (SERVICE.test(e.from ?? "") && !/\svia\s/i.test(e.fromName ?? "")) ? "" : personName(e)

// A firm's short name: the first label of its domain.
const firmLabel = (domain) => domain.split(".")[0]

// The company's own domain, not an agency's: "marlow.example", "marlowhq.example" or "joinmarlow.example" for
// "Marlow", but not "asapstaffing.example" for "SAP".
const ownDomain = (domain, names) => names.some((name) => {
  const key = companyKey(name).replace(/-/g, "")
  const own = (label) => label === key || (key.length >= 4 && label.startsWith(key)) || ["join", "get", "try", "use"].some((p) => label === p + key)
  return sameFirm(domain, name) || (!!key && (domain ?? "").split(".").slice(0, -1).some((label) => own(label.replace(/[^a-z0-9]/g, ""))))
})

// Whether text names a person in full ("Alex and Sam Lane" names Sam Lane); a lone first name is too loose.
const mentions = (text, person) => {
  const words = person.split(/\s+/)
  return words.length > 1 && new RegExp(`(?<![\\p{L}\\p{N}])${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+")}(?![\\p{L}\\p{N}])`, "iu").test(text)
}

// The one counterparty an email is from, so a recruiter on LinkedIn, by email and through a booking tool is one row.
function counterparty(e) {
  const person = isRoleMailbox(e) ? "" : personName(e)
  if (person && personKey(person)) return { key: `person:${personKey(person)}`, name: person }
  const firm = firmOf(e)
  if (firm) return { key: `firm:${firm}`, name: e.fromName?.trim() || firm }
  if (companyKey(e.company)) return { key: `co:${companyKey(e.company)}`, name: e.company }
  return { key: `mail:${e.from}`, name: e.fromName?.trim() || e.from }
}

function conversations(emails, roles, events, now) {
  const linkedinMessage = (e) => isLinkedIn(e) && LINKEDIN_MESSAGE.test(e.subject ?? "")
  // A person: not a service address, or a named person writing through one ("Sam Reyes via Calendly").
  const pitch = (e) => PITCH_TYPES.has(e.type) && (!SERVICE.test(e.from) || (/\svia\s/i.test(e.fromName ?? "") && !!personName(e)))
  const ask = (e) => personalNotice(e) || linkedinMessage(e) || ASK_TYPES.has(e.type) || pitch(e)
  // A booking, confirmation or rejection is never an ask, but it is grouped so it closes an earlier ask from the same counterparty.
  const grouped = emails.filter((e) => {
    const t = time(e.received)
    if (e.status === "unparsed" || e.backfill || !(t > now - 30 * DAY && t <= now) || !(e.from ?? "").includes("@")) return false
    return ask(e) || e.type === "interview_booked" || e.type === "rejection"
  })
  // A later booking or rejection closes an ask about the same job: its card, or its company when either has no card.
  // A booking answers only an interview request or a pitch, from any sender when it is on the ask's card (a generic
  // Cal.com address), or from the same counterparty when it names no job ("Sam Reyes via Calendly"). A cancelled
  // booking answers nothing.
  const bookable = (a) => a.type === "interview_request" || PITCH_TYPES.has(a.type)
  const sameJob = (x, a) => (x.roleId && a.roleId ? x.roleId === a.roleId : sameCompany(x.company, a.company))
  const noJob = (x) => !x.roleId && !companyKey(x.company)
  // A Calendar event answers an ask when it is on its card, at its company or names its person in full ("Alex and
  // Sam Lane"), and you booked it after the ask came (calendar.mjs's seenAt) or the call took place after it.
  // An event booked before the ask leaves it open: the recruiter is writing about something new. An assessment or
  // offer stays open till you answer it.
  const met = (a) => bookable(a) && events.some((ev) => {
    const [start, received] = [time(ev.start), time(a.received)]
    return start > received && (time(ev.seenAt) > received || start <= now) && (sameJob(ev, a) || mentions(ev.title ?? "", personName(a)))
  })
  const closed = (a, list) => met(a) || list.concat(grouped.filter((x) => a.roleId && x.roleId === a.roleId)).some((x) => time(x.received) > time(a.received)
    && ((x.type === "interview_booked" && !x.cancelled && bookable(a) && (sameJob(x, a) || ((noJob(x) || noJob(a)) && list.includes(x)))) || (x.type === "rejection" && sameJob(x, a))))
  const job = (a) => a.roleId || companyKey(a.company)
  const repliedNotice = (e) => isLinkedIn(e) && /^message replied:/i.test(e.subject ?? "")
  const answered = (e) => e.replied || e.dismissed
  // Engagement and the firm come from all of a counterparty's mail, not only the 30-day window.
  const all = Map.groupBy(emails, (e) => counterparty(e).key)
  const stageOf = new Map(roles.map((r) => [r.id, r.stage]))
  // The card an ask is about: a stage on the board is open (unknown and closed stages don't count). The employer is
  // chosen as statuses() does: the linked card wins unless the email names another employer that isn't the sender's
  // own firm. Then that card if open, else the employer's single open card; two or more is "on the board" with none.
  const openCards = new Map(roles.filter(isOpenCard).map((r) => [r.id, r]))
  // The employer an email is about, as statuses() chooses: the linked card wins unless the email names another
  // employer that isn't the sender's own firm.
  const employerOf = ({ roleId, company, from }) => {
    const linked = roles.find((r) => r.id === roleId)
    const named = companyKey(company) && !(linked && sameCompany(company, linked.company)) && !ownDomain(domainOf(from), [company])
    return { named, employer: !named && linked ? linked.company : company }
  }
  const cardFor = (e) => {
    const { roleId } = e, { named, employer } = employerOf(e)
    if (!named && openCards.has(roleId)) return { roleId, cards: 1 }
    // The company is decided over every card, closed ones too: its own name first, else a near name ("Halberd LP")
    // only when it is one company. Then its open cards.
    const key = companyKey(employer), keys = roles.map((r) => companyKey(r.company))
    const near = new Set(roles.filter((r) => sameCompany(r.company, employer)).map((r) => companyKey(r.company)))
    const own = keys.includes(key) ? key : near.size === 1 ? [...near][0] : ""
    const cards = own ? [...openCards.values()].filter((r) => companyKey(r.company) === own) : []
    return cards.length === 1 ? { roleId: cards[0].id, cards: 1 } : cards.length ? { cards: cards.length } : undefined
  }
  const out = [], typedInHouse = new Set() // rows whose mail the parser typed in-house: never a via, whatever the domain
  for (const [key, list] of Map.groupBy(grouped, (e) => counterparty(e).key)) {
    // The newest ask about each job (not a folded copy), then those still open, newest first.
    const isOpen = (a) => !answered(a) && !closed(a, list)
    const asks = [...Map.groupBy(list.sort((a, b) => time(b.received) - time(a.received)).filter(ask), job).values()]
      .map((group) => group.find((a) => !a.foldedInto) ?? group[0])
    const open = asks.filter(isOpen).sort((a, b) => time(b.received) - time(a.received))
    if (!open.length) continue
    const e = open.find((a) => ASK_TYPES.has(a.type)) ?? open.find((a) => !personalNotice(a)) ?? open[0]
    const mail = all.get(key), { company, roleId } = e
    const firm = mail.map(firmOf).find(Boolean)
    const replied = mail.filter((x) => x.replied === true)
    const repliedAt = replied.length ? Math.max(...replied.map((x) => time(x.received))) : NaN
    // "Message replied: ..." means they answered a message you sent; its own time says nothing about when you replied.
    const engaged = replied.length > 0 || mail.some(repliedNotice) || mail.some((x) => ENGAGED_STAGES.has(stageOf.get(x.roleId)))
    // An open ask-type ask is yours even when it also names a colleague.
    const personal = personalNotice(e) && !open.some((a) => ASK_TYPES.has(a.type))
    const turn = personal ? "personal"
      : repliedNotice(e) ? "yours"
      : open.some((a) => ASK_TYPES.has(a.type)) || (engaged && (Number.isNaN(repliedAt) || time(e.received) > repliedAt) && e.type !== "not_job") ? "yours" : "cold"
    const names = mail.map((x) => x.company).filter(companyKey)
    // The displayed ask, when the parser typed it, decides; otherwise any typed mail on the row does.
    const senders = new Set(e.sender_type ? [e.sender_type] : mail.map((x) => x.sender_type))
    const kind = personal ? "personal"
      : senders.has("agency") ? "agency"
      : senders.has("in-house") ? "in-house"
      : firm && !ownDomain(firm, names) ? "agency"
      : mail.some((x) => companyKey(x.company) && ownDomain(domainOf(x.from), [x.company])) ? "in-house" : null
    if (!personal && !senders.has("agency") && senders.has("in-house")) typedInHouse.add(key)
    // The mail "Not interested" / "Handled" dismisses: the row's open pitches or notices, or on your turn every ask
    // about an open ask's job (an older request too, or it would come back in Coming up); nothing else from this
    // person (a booking) is touched.
    const dismissIds = turn === "cold"
      ? list.filter((x) => pitch(x) && !personalNotice(x) && !answered(x) && (!x.roleId || x.id === e.id) && !closed(x, list)).map((x) => x.id)
      : turn === "personal" ? list.filter((x) => personalNotice(x) && !x.dismissed).map((x) => x.id)
      : list.filter((x) => ask(x) && !answered(x) && open.some((a) => job(a) === job(x))).map((x) => x.id)
    const board = cardFor(e)
    const newest = { id: e.id, subject: e.subject ?? "", summary: e.summary ?? "", received: iso(time(e.received)), from: e.from, ...(e.messageId ? { messageId: e.messageId } : {}), linkedin: isLinkedIn(e), type: e.type ?? "" }
    out.push({
      key, name: counterparty(e).name, kind, ...(firm ? { firm } : {}), ...(company ? { company } : {}), ...(roleId ? { roleId } : {}), ...(board ? { board } : {}), turn, engaged,
      ...(repliedAt ? { repliedAt: iso(repliedAt) } : {}), dismissIds, newest,
    })
  }
  // Each row from a recruiting firm says which one and how many of its people write to you: the rows that get a via,
  // by distinct person: key (a team@ mailbox is not a person). The employer is employerOf's, so an agency
  // naming itself is still an agency; with none known, only an agency-typed row gets a via.
  const via = out.filter((r) => {
    const employer = employerOf({ roleId: r.roleId, company: r.company, from: r.newest.from }).employer
    return r.turn !== "personal" && !typedInHouse.has(r.key) && r.firm && (employer ? !ownDomain(r.firm, [employer]) : r.kind === "agency")
  })
  const people = Map.groupBy(via.filter((r) => r.key.startsWith("person:")), (r) => r.firm)
  for (const r of via) r.via = { name: firmLabel(r.firm), people: new Set(people.get(r.firm)?.map((x) => x.key)).size }
  return out.sort((a, b) => b.newest.received.localeCompare(a.newest.received))
}

function statuses(roles, emails, events) {
  const nodes = new Map(), roleNodes = [], byRole = new Map()
  const make = (key, name) => {
    const n = { key, name: name.trim(), roles: [], evidence: [], rejections: [], agencies: new Map(), people: new Map(), inHouse: new Set(), live: false, titles: new Set() }
    nodes.set(key, n)
    return n
  }
  for (const r of roles) {
    const key = companyKey(r.company)
    if (!key) continue
    const n = nodes.get(key) ?? make(key, r.company)
    if (!n.roles.length) roleNodes.push(n)
    n.roles.push(r)
    n.live = true
    byRole.set(r.id, n)
  }
  // A name joins the one role company it matches ("Halberd Media" -> "Halberd"), never a chain of them.
  const nodeFor = (name) => {
    const key = companyKey(name)
    if (!key) return null
    if (nodes.has(key)) return nodes.get(key)
    const match = roleNodes.filter((n) => sameCompany(n.name, name))
    if (match.length === 1) return nodes.set(key, match[0]).get(key)
    return make(key, name)
  }
  for (const n of roleNodes) for (const r of n.roles) {
    if (r.title) n.titles.add(r.title)
    if (STAGE_STATUS[r.stage]) n.evidence.push({ status: STAGE_STATUS[r.stage], t: r.stageAt ?? r.updated ?? 0 })
  }
  for (const e of emails) {
    if (personalNotice(e) && !ASK_TYPES.has(e.type)) continue
    if (e.type === "interview_booked" && e.cancelled) continue
    const t = time(e.received)
    // The linked card wins (link.mjs puts agency mail that names only the agency there), unless the email names
    // another employer that is not the sender's own firm: a recruiter's Alpha pitch on a Beta card is Alpha's.
    const card = e.roleId && byRole.get(e.roleId)
    const named = companyKey(e.company) && !(card && sameCompany(e.company, card.name)) && !ownDomain(domainOf(e.from), [e.company])
    const n = e.type && !HIDDEN_TYPES.has(e.type) && ((!named && card) || nodeFor(e.company) || card)
    if (!n) continue
    if (!e.dismissed || IN_PLAY.has(e.type)) n.live = true
    if (e.type === "rejection") n.rejections.push(t)
    else if (TYPE_STATUS[e.type]) n.evidence.push({ status: TYPE_STATUS[e.type], t })
    if (!n.roles.length && e.role) n.titles.add(e.role)
    const firm = firmOf(e)
    // The email's company counts as this company's name only when it is one (an agency names itself on agency mail).
    const names = [n.name, ...n.roles.map((r) => r.company), ...(sameCompany(e.company, n.name) ? [e.company] : [])]
    if (firm && !ownDomain(firm, names)) {
      const person = personName(e), name = person || firmLabel(firm)
      // One recruiter is one agency, however the name is cased or spaced; the first spelling stays. With no person,
      // the firm's full domain tells two agencies with the same first label apart.
      const key = person ? person.toLowerCase().split(/\s+/).join(" ") : firm
      if (!n.agencies.has(key)) n.agencies.set(key, { name, firm })
    }
    // Every named person whose mail lands here, whatever its age or state; the firm's label only from an agency's mail.
    const who = namedPerson(e), pkey = `person:${personKey(who)}`
    if (who && personKey(who)) {
      // Explicit in-house typing on any of a contact's mail beats an untyped domain guess, in either order.
      if (e.sender_type === "in-house") n.inHouse.add(pkey)
      const via = firm && !n.inHouse.has(pkey) && !ownDomain(firm, names) ? firmLabel(firm) : undefined, had = n.people.get(pkey)
      if (had && n.inHouse.has(pkey)) delete had.via
      if (!had) n.people.set(pkey, { key: pkey, name: who, ...(via ? { via } : {}) })
      else if (via && !had.via) had.via = via
    }
  }
  for (const ev of events) {
    const t = time(ev.start)
    const n = (ev.roleId && byRole.get(ev.roleId)) || nodeFor(ev.company)
    if (!n || Number.isNaN(t)) continue
    n.live = true
    n.evidence.push({ status: "in_process", t })
  }
  // A company with no card whose every email was dismissed is a suggestion the user turned down.
  return [...new Set(nodes.values())].filter((n) => n.live).map((n) => {
    // Only what came after the latest rejection counts: a later pitch is a lead, not a revived offer.
    const rejected = Math.max(-Infinity, ...n.rejections)
    const after = n.evidence.filter((x) => x.t > rejected)
    const closed = n.roles.length > 0 && n.roles.every((r) => r.stage === "closed")
    const status = closed || !after.length ? "rejected" : RANK[Math.max(...after.map((x) => RANK.indexOf(x.status)))]
    const last = Math.max(0, ...n.evidence.map((x) => x.t), ...n.rejections)
    const open = n.roles.filter(isOpenCard), people = [...n.people.values()]
    return {
      key: n.key, name: n.name, status, roleIds: n.roles.map((r) => r.id), ...(open.length === 1 ? { card: open[0].id } : {}), titles: [...n.titles], agencies: [...n.agencies.values()],
      ...(people.length ? { people } : {}), last: iso(last),
    }
  }).sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || b.last.localeCompare(a.last))
}

// An invite matching both the calendar title and instant identifies the employer even when the
// attendee's domain points elsewhere. A later move can leave the old slot in Apple Calendar.
function reconcileEvents(events, emails, rules) {
  const invites = new Map()
  for (const e of emails) {
    if (!["interview_booked", "interview_cancelled"].includes(e.type) || !Number.isFinite(time(e.at)) || practiceMail(e)) continue
    const title = inviteKey(e.subject)
    if (!title) continue
    if (!invites.has(title)) invites.set(title, [])
    invites.get(title).push(e)
  }
  return events.flatMap((ev) => {
    const related = invites.get(inviteKey(ev.title)) ?? []
    const at = time(ev.start)
    const same = related.filter((e) => time(e.at) === at && rules.compatible(ev, e)).sort((a, b) => time(b.received) - time(a.received))
    const latest = same[0]
    if (!latest) return [ev]
    if (same.some((a) => same.some((b) => !rules.compatible(a, b)))) return [ev]
    if (!companyKey(latest.company) || same.some((e) => e.company && !sameCompany(e.company, latest.company))) return [ev]
    const conflict = companyKey(ev.company) && !sameCompany(ev.company, latest.company)
    if (latest.type === "interview_cancelled" || latest.cancelled) return conflict ? [ev] : []
    if (related.some((e) => e.reschedule && time(e.received) > time(latest.received)
      && time(e.at) !== at && sameCompany(e.company, latest.company) && rules.compatible(e, latest) && rules.compatible(ev, e))) return conflict ? [ev] : []
    if (sameCompany(ev.company, latest.company) || (ev.roleId && ev.roleId === latest.roleId)) return [ev]
    if (ev.company && inviteKey(ev.title).includes(ev.company.toLowerCase()) && !inviteKey(ev.title).includes(latest.company.toLowerCase())) return [ev]
    return [{ ...ev, company: latest.company, roleId: latest.roleId }]
  })
}

// `eligible` limits which mail may be listed, before the same-day dedupe; every mail still counts for supersession.
function upcoming(roles, emails, events, now, rules, days = 14, eligible = () => true, hidden) {
  const end = now + days * DAY, today = dayTime(dayKey(now))
  // Mail with a stored instant is placed by it; without one, by its local day.
  const when = (e) => time(e.at) || dayTime(e.date)
  const roleOf = (id) => roles.find((r) => r.id === id)
  const titled = (company, title) => (company && !title.toLowerCase().includes(company.toLowerCase()) ? `${company} · ${title}` : title || company || "")
  const booked = events.flatMap((ev) => {
    const t = time(ev.start)
    return Number.isNaN(t) ? [] : [{ ev, t, day: dayKey(t), company: roleOf(ev.roleId)?.company ?? ev.company }]
  })
  // An all-day event (local midnight, as agenda.ts shows it) stays listed for its whole day.
  const allDay = (t) => new Date(t).getHours() === 0 && new Date(t).getMinutes() === 0
  const out = booked.filter((b) => (allDay(b.t) ? b.day >= dayKey(now) : b.t >= now) && b.t < end).map(({ ev, t, company }) => ({
    id: `event-${ev.id}`, start: ev.start, timed: true, title: titled(company, ev.title ?? ""), ...(company ? { company } : {}), ...(ev.roleId ? { roleId: ev.roleId } : {}), source: "calendar", detail: ev.calendar, sort: t,
  }))
  const shown = []
  // Handled on a Reply row dismisses a request (gone here) and its grouped confirmations (kept). A confirmation beats
  // a request for the same company and day.
  const mail = emails.filter((e) => INTERVIEW_TYPES.has(e.type) && eligible(e) && !e.cancelled && !e.foldedInto && !(e.dismissed && e.type === "interview_request") && dayTime(e.date) >= today && when(e) < end)
  // A later dated email from the same counterparty (same company and card when both name one) replaces an earlier
  // booking on the same day or when it reads as a reschedule, even a cancelled one: the old date is gone either way.
  // A later booking also replaces an earlier proposal. A plain new booking replaces no other booking.
  const live = emails.filter((e) => INTERVIEW_TYPES.has(e.type) && !e.foldedInto && e.from && !Number.isNaN(dayTime(e.date)))
  const moved = (e) => e.reschedule || RESCHEDULE.test(`${e.subject ?? ""} ${e.summary ?? ""} ${e.title ?? ""}`)
  // A booking tool's own confirmation comes from its address, so it counts as the person's when it names them
  // ("Meeting scheduled for Alex <> Sam Lane").
  const names = (e, p) => mentions(`${e.subject ?? ""} ${e.summary ?? ""}`, p)
  const sameCounterparty = (e, l) => counterparty(e).key === counterparty(l).key || names(e, personName(l)) || (SERVICE.test(l.from) && names(l, personName(e)))
  // A calendar invitation's event, without its " @ time" tail: two titles apart are two rounds, not a move.
  // Cancellation prefix first, then invitation: "Cancelled event: Updated invitation: Phone screen @ Tue".
  const round = (e) => {
    const t = topic(e.subject)
    if (!INVITE.test(t) && !CANCEL.test(t)) return ""
    return t.replace(CANCEL, "").trim().replace(INVITE, "").split(" @ ")[0].trim()
  }
  const otherRound = (e, l) => !!round(e) && !!round(l) && round(e) !== round(l)
  const related = (e, l) => time(l.received) > time(e.received) && sameCounterparty(e, l)
    && !(companyKey(l.company) && companyKey(e.company) && !sameCompany(l.company, e.company))
    && !otherRound(e, l) && rules.compatible(e, l) && practiceMail(e) === practiceMail(l)
  const superseded = new Set()
  for (const request of live.sort((a, b) => time(a.received) - time(b.received))) {
    const candidates = live.filter((e) => !e.cancelled && !superseded.has(e.id) && related(e, request))
    const booking = request.type === "interview_booked" && !request.cancelled
    for (const e of candidates) {
      const differentTimes = e.at && request.at && time(e.at) !== time(request.at)
      const sameSlot = booking && request.date === e.date && !differentTimes
      if (e.type === "interview_booked" ? moved(request) || sameSlot : booking) superseded.add(e.id)
    }
    // An informal request can replace a reminder only when it identifies a single outstanding slot.
    if (request.type !== "interview_request" || request.cancelled) continue
    const clauses = [request.subject, request.summary].flatMap((text) => (text ?? "").split(/[.!?;,]/))
    const affirmative = clauses.some((clause) => !/\b(?:no|not|never|cannot|\w+n['’]t|without)\b/i.test(clause)
      && /\b(?:please|(?:asks?|requests?)\s+(?:\w+\s+)?to|would you mind|can you|could you)\s+rebook(?:ing)?\b/i.test(clause))
    if (!affirmative) continue
    const received = time(request.received)
    const prior = candidates.filter((e) => e.type === "interview_booked" && !superseded.has(e.id)
      && (e.at ? time(e.at) >= received : dayTime(e.date) >= dayTime(dayKey(received))))
    const rounds = new Set(prior.map(round).filter(Boolean))
    if (rounds.size > 1 || new Set(prior.map(when)).size > 1) continue
    for (const e of prior) superseded.add(e.id)
  }
  const confirmed = (e) => Number(e.type === "interview_booked")
  for (const e of mail.filter((e) => !superseded.has(e.id)).sort((a, b) => confirmed(b) - confirmed(a) || time(b.received) - time(a.received))) {
    const same = (x) => x.date === e.date && (!x.at || !e.at || time(x.at) === time(e.at))
      && !otherRound(x, e) && rules.compatible(x, e) && practiceMail(x) === practiceMail(e)
      && (x.roleId && e.roleId ? x.roleId === e.roleId : sameCompany(x.company, e.company) || (!companyKey(e.company) && x.from === e.from))
    // Mail with no company or card, at the very minute of a Calendar event with neither, is that event.
    const unnamed = !e.roleId && !companyKey(e.company)
    const inCalendar = (b) => (b.day === e.date && (!e.at || b.t === time(e.at)) && rules.matches(b.ev, e))
      || (unnamed && !b.ev.roleId && !companyKey(b.company) && b.t === time(e.at))
    if (shown.some(same) || booked.some(inCalendar)) continue
    shown.push(e)
    out.push({ id: `email-${e.id}`, start: e.date, timed: false, title: titled(e.company, e.summary || e.subject || ""), ...(e.company ? { company: e.company } : {}), ...(e.roleId ? { roleId: e.roleId } : {}), source: "email", ...(typeof e.time === "string" ? { time: e.time } : {}), ...(e.type === "interview_request" ? { proposed: true } : {}), detail: e.subject ?? "", sort: when(e) })
  }
  if (hidden) {
    const shownIds = new Set(shown.map((e) => e.id))
    for (const e of mail) if (!shownIds.has(e.id)) hidden.push(e.id)
  }
  return out.sort((a, b) => a.sort - b.sort).map(({ sort: _sort, ...u }) => u)
}

// Interviews to come at a company with no open card, earliest first, one per company: Calendar events that read like
// an interview or have a matching confirmation, and booking mail (never a request). Rides on upcoming() so a
// booking's event and its confirmation are one row, over the Calendar's 60 days ahead, in its order.
const bookable = (e, now) => e.type === "interview_booked" && !e.dismissed && !(time(e.at) < now) && !(e.sender_type === "agency" && ownDomain(domainOf(e.from), [e.company]))
function bookings(roles, emails, events, now, rules) {
  // A booking in the mail, not a request, nor one dismissed, already past or an agency's own: judged before the same-day dedupe,
  // or a dismissed confirmation could win it and hide a valid one.
  const out = []
  for (const u of upcoming(roles, emails, events, now, rules, 60, (e) => bookable(e, now))) {
    const key = companyKey(u.company)
    if (!key || roles.some((r) => r.stage !== "closed" && sameCompany(r.company, u.company)) || out.some((r) => sameCompany(r.company, u.company))) continue
    out.push({ key, company: u.company, start: u.start, timed: u.timed, ...(u.time ? { time: u.time } : {}), title: u.title, source: u.source, ...(u.roleId ? { roleId: u.roleId } : {}) })
  }
  return out
}

// An email's event day and time are read in the local zone from its stored instant (`at`), so they follow the user's
// zone; without one the parsed `date` stands and there is no time.
function withLocalWhen(e) {
  const t = time(e.at)
  if (Number.isNaN(t)) return e
  const d = new Date(t)
  return { ...e, date: dayKey(t), time: `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` }
}

export function buildGraph({ roles = [], emails = [], events = [] }, now = Date.now()) {
  // Mail with no readable received time is skipped everywhere.
  const mail = emails.map(clean).map(withLocalWhen).filter((e) => !Number.isNaN(time(e.received)))
  const saved = roles.map(clean)
  const cancelled = cancelledBookings(saved, mail)
  for (const e of mail) if (cancelled.has(e.id)) e.cancelled = true
  const rules = meetingRules(saved, mail)
  const dated = reconcileEvents(events.map(clean).filter((ev) => !ev.cancelled), mail, rules)
  const interviews = dated.filter((ev) => interview(ev) || rules.confirmation(ev))
  const jobMail = mail.filter((e) => !INTERVIEW_TYPES.has(e.type) || !practiceMail(e))
  const hiddenEmailIds = []
  const byId = new Map(mail.map((e) => [`email-${e.id}`, e]))
  const withInstant = (m) => byId.get(m.id)?.at ? { ...m, at: byId.get(m.id).at } : m
  const meetings = upcoming(saved, jobMail, interviews, now, rules, Infinity, (e) => bookable(e, now)).map(withInstant)
  const { cards, meetingRoles } = pipeline(saved, jobMail, interviews, now, meetings, rules)
  const attach = (m, id = m.id) => {
    const assigned = meetingRoles.get(id)
    if (assigned) return { ...m, roleId: assigned.id, company: assigned.company }
    if (meetingRoles.has(id)) return { ...m, roleId: undefined }
    const linked = cards.find((r) => r.id === m.roleId)
    const company = m.company || linked?.company
    if (!companyKey(company)) return m
    const matches = cards.filter((r) => isOpenCard(r) && sameCompany(r.company, company))
    const card = matches.includes(linked) ? linked : matches.length === 1 ? matches[0] : null
    return card ? { ...m, roleId: card.id, company: card.company } : m
  }
  const upcomingRows = upcoming(saved, mail, dated, now, rules, Infinity, () => true, hiddenEmailIds)
  const end = now + 14 * DAY
  const near = upcomingRows.filter((u) => (u.timed ? time(u.start) : time(byId.get(u.id)?.at) || dayTime(u.start)) < end)
    .map(withInstant)
  const status = statuses(cards, jobMail, interviews)
  // Inferred cards should not replace the spelling already established by the conversation.
  const names = new Map()
  for (const e of mail) if (companyKey(e.company) && !names.has(companyKey(e.company))) names.set(companyKey(e.company), e.company)
  for (const row of status) {
    if (row.roleIds.length && row.roleIds.every((id) => cards.find((r) => r.id === id)?.automatic)) row.name = names.get(row.key) ?? row.name
  }
  return {
    version: 2, now: iso(now), roles: cards, events: dated.map((ev) => attach(ev, `event-${ev.id}`)),
    meetings: meetings.filter((m) => meetingRoles.has(m.id)).map((m) => attach(m)), hiddenEmailIds,
    conversations: conversations(jobMail, cards, dated, now), status,
    upcoming: near.map((m) => attach(m)), booked: bookings(saved, jobMail, interviews, now, rules),
  }
}

export const readGraph = (now = Date.now()) => buildGraph({ roles: db.all("roles"), emails: db.all("emails"), events: db.all("events") }, now)

// Numbers only, safe to paste anywhere.
const turns = (g, turn) => g.conversations.filter((c) => c.turn === turn).length
export const counts = (g) => ({
  yourTurn: turns(g, "yours"), cold: turns(g, "cold"), personal: turns(g, "personal"), upcoming14: g.upcoming.length, booked: g.booked.length, companies: g.status.length,
  status: Object.fromEntries(ORDER.map((s) => [s, g.status.filter((x) => x.status === s).length])),
})

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), at = args.indexOf("--now")
  const now = at >= 0 ? Date.parse(args[at + 1]) : Date.now()
  if (Number.isNaN(now)) {
    console.error("--now needs an ISO date, e.g. 2026-12-09T12:00:00Z")
    process.exit(2)
  }
  const g = readGraph(now)
  console.log(JSON.stringify(args.includes("--counts") ? counts(g) : g, null, 2))
}
