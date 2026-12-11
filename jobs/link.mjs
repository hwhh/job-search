// Ties parsed job emails to the pipeline, after parse.mjs. Safe to run any number of times.
// - Groups emails into conversations (email.thread): one LinkedIn thread, one person by name (on LinkedIn or by
//   email), or one address.
// - Links each email to its open role (email.roleId) by company key, so the Inbox acts on the right card. An
//   email that names no company, or only the recruiter's own agency, joins the card the rest of its
//   conversation is on (an agency recruiter's "Re: staff role" belongs to the client's card).
// - Never creates a card: job mail from a company with no open card stays on the Inbox tab (jobs/graph.mjs).
// - An application confirmation for a card you have is done once it is on that card's activity, so the
//   Inbox only holds mail that needs you.
// - Folds repeats in one conversation ("X is waiting for your response", "Re: …") into one Inbox item: the newest.
// - LinkedIn's "Message replied: …" means they answered you, so the earlier mail in that conversation is marked replied.
// - A "Canceled: …" email marks earlier bookings of the same event cancelled.
// - Records each linked email once on the role's activity list.
import * as db from "../server/db.mjs"
import { CANCEL, LINKEDIN, SERVICE, cancelTitle, companyKey, eventTitle, personKey, personName, sameCompany, sameFirm, sameParty, titleKey, topic } from "./keys.mjs"

const SKIP_TYPES = new Set(["job_alert", "not_job", "interview_cancelled"])
// One conversation: LinkedIn's own thread id when the email links to it, else the person writing, by name, so a
// recruiter who writes both on LinkedIn and by email is one conversation; else their address. Mail from a
// service is its own thread.
function threadKey(e) {
  const linkedin = LINKEDIN.test(e.from)
  const thread = linkedin && e.body?.match(/messaging\/thread\/([A-Za-z0-9_%=-]+)/)?.[1]
  if (thread) return `thread:${thread}`
  if (!linkedin && SERVICE.test(e.from)) return `email:${e.id}`
  const person = personName(e)
  if (person && personKey(person)) return `person:${personKey(person)}`
  return linkedin ? `email:${e.id}` : `mail:${e.from}`
}
const domainOf = (e) => (LINKEDIN.test(e.from) ? "" : e.from.split("@")[1] ?? "")

// The open role for this email: of the open roles at the company, those named exactly ("Scale AI" over "Scale")
// first; then the only one, or the one whose title matches.
function findRole(e, roles) {
  const near = roles.filter((r) => r.stage !== "closed" && sameCompany(r.company, e.company))
  const exact = near.filter((r) => companyKey(r.company) === companyKey(e.company))
  const same = exact.length ? exact : near
  if (same.length <= 1) return same[0] ?? null
  return same.find((r) => titleKey(r.title) === titleKey(e.role)) ?? null
}

// The email is about whatever its conversation is about when it names no company, or names only the sender's
// own firm ("Northvale" from sam@northvale.example) while the conversation's mail on the card is from that firm
// or only on LinkedIn: an agency writing about its client.
const aboutConversation = (e, linkedMail) => {
  if (!companyKey(e.company)) return true
  const domain = domainOf(e)
  return !!domain && sameFirm(domain, e.company) && linkedMail.some((x) => domainOf(x) === domain || !domainOf(x))
}

let seen = 0, linked = 0, filed = 0, folded = 0, logged = 0, replied = 0, cancelled = 0

db.transaction(() => {
  const parsed = db.all("emails")
    .filter((e) => e.status !== "unparsed" && !Number.isNaN(Date.parse(e.received)))
    .sort((a, b) => a.received.localeCompare(b.received))
  const emails = parsed.filter((e) => !SKIP_TYPES.has(e.type))
  const roles = db.all("roles")
  const open = new Set(roles.filter((r) => r.stage !== "closed").map((r) => r.id))
  seen = emails.length
  const patches = new Map()
  const patch = (e, p) => { Object.assign(e, p); patches.set(e.id, { ...patches.get(e.id), ...p }) }

  for (const e of emails) {
    const thread = threadKey(e)
    if (thread !== e.thread) patch(e, { thread })
    const role = e.roleId || !companyKey(e.company) ? null : findRole(e, roles)
    if (role) { patch(e, { roleId: role.id }); linked++ }
  }
  // Conversations on exactly one open card pull in their emails about no other company.
  const conversations = Map.groupBy(emails, (e) => e.thread)
  for (const [thread, list] of conversations) {
    const onCard = list.filter((e) => open.has(e.roleId))
    const cards = new Set(onCard.map((e) => e.roleId))
    if (thread.startsWith("email:") || cards.size !== 1) continue
    const [roleId] = cards
    for (const e of list) if (!e.roleId && aboutConversation(e, onCard)) { patch(e, { roleId }); linked++ }
  }
  for (const list of conversations.values()) {
    const last = list.findLast((e) => /^message replied:/i.test(e.subject ?? ""))
    for (const e of list) if (last && e.received < last.received && !e.replied) { patch(e, { replied: true }); replied++ }
  }
  // A cancellation (an email typed interview_cancelled, often from a booking tool)
  // cancels the latest earlier booking of its event from the same sender's domain, never one for another company
  // when both name one (a scheduling service sends many companies' bookings from one domain).
  for (const c of parsed.filter((e) => e.type === "interview_cancelled")) {
    const booked = emails.filter((e) => e.type === "interview_booked" && e.received < c.received && sameParty(e.from, c.from) && eventTitle(e.subject) === cancelTitle(c.subject)
      && !(companyKey(e.company) && companyKey(c.company) && !sameCompany(e.company, c.company)))
    const latest = booked.sort((a, b) => b.received.localeCompare(a.received))[0]
    if (!latest || latest.cancelled) continue
    patch(latest, { cancelled: true })
    cancelled++
  }

  // Only same-kind repeats on one topic about one company fold, so an interview request is never hidden behind a
  // later "still waiting" reminder (a recruiter's message and their pitch are one kind), nor one booking or agency pitch behind another. LinkedIn's notices all have
  // different subjects ("Priya is waiting for your response"), so there the topic is the conversation.
  const foldKey = (e) => `${e.thread}|${e.type === "recruiter_message" ? "lead" : e.type}|${e.roleId ?? ""}|${companyKey(e.company)}|${LINKEDIN.test(e.from) ? "" : topic(e.subject)}`
  const newest = new Map()
  for (const e of emails) {
    if (e.type === "application" && e.status === "new" && e.roleId) { patch(e, { status: "done" }); filed++ }
    const k = foldKey(e)
    if (e.status === "new" && (!newest.has(k) || newest.get(k).received < e.received)) newest.set(k, e)

    const r = roles.find((x) => x.id === e.roleId && x.stage !== "closed")
    if (!r || (r.activity ?? []).some((a) => a.emailId === e.id)) continue
    const entry = { emailId: e.id, at: e.received, type: e.type, from: (e.fromName ?? "").replace(/\s+via LinkedIn$/i, ""), summary: e.summary || e.subject || "" }
    r.activity = [...(r.activity ?? []), entry].sort((a, b) => a.at.localeCompare(b.at))
    db.patch("roles", r.id, { activity: r.activity })
    logged++
  }
  for (const e of emails) {
    const keep = newest.get(foldKey(e))
    if (e.status !== "new" || keep.id === e.id) continue
    patch(e, { status: "done", foldedInto: keep.id })
    folded++
  }
  for (const [id, p] of patches) db.patch("emails", id, p)
})
console.log(`link: ${seen} job emails, ${linked} newly linked to a role, ${logged} added to role activity, ${filed} confirmations filed on their card, ${folded} repeats folded, ${replied} marked replied, ${cancelled} bookings cancelled`)
