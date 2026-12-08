// Ties parsed job emails to the pipeline, after parse.mjs. Safe to run any number of times.
// - Groups emails into conversations (email.thread): one LinkedIn thread or person, or one person's address.
// - Links each email to its open role (email.roleId) by company key, so the Inbox acts on the right card. An
//   email that names no company, or only the recruiter's own agency, joins the card the rest of its
//   conversation is on (an agency recruiter's "Re: staff role" belongs to the client's card).
// - Never creates a card: job mail from a company with no open card shows on the Pipeline board as a
//   suggestion you add or dismiss (web/src/lib/mail.ts).
// - An application confirmation for a card you have is done once it is on that card's activity, so the
//   Inbox only holds mail that needs you.
// - Folds repeats in one conversation ("X is waiting for your response") into one Inbox item: the newest.
// - LinkedIn's "Message replied: …" means they answered you, so the earlier mail in that conversation is marked replied.
// - A "Canceled: …" invite marks the earlier bookings in its conversation cancelled.
// - Records each linked email once on the role's activity list.
import * as db from "../server/db.mjs"
import { companyKey, sameCompany, titleKey } from "./keys.mjs"

const LINKEDIN = /@(?:[a-z0-9-]+\.)*linkedin\.com$/i
const SKIP_TYPES = new Set(["job_alert", "other"])
const CANCELED = /^(canceled|cancelled)( event)?:/i
// A service sends this, not a person: each email from it stands alone (an ATS writes for many companies).
const SERVICE = /no-?reply|notifications?@|^(hello|info|support|team|jobs?|careers|talent|recruiting)@|greenhouse|ashbyhq|lever\.co|workday|cal\.com$|calendly/i

// One conversation: LinkedIn's own thread id when the email links to it, else the person writing, by name, so a
// recruiter who writes both on LinkedIn and by email is one conversation; else their address. Mail from a
// service is its own thread.
function threadKey(e) {
  const linkedin = LINKEDIN.test(e.from)
  const thread = linkedin && e.body?.match(/messaging\/thread\/([A-Za-z0-9_%=-]+)/)?.[1]
  if (thread) return `thread:${thread}`
  if (!linkedin && SERVICE.test(e.from)) return `email:${e.id}`
  const person = (e.fromName ?? "").replace(/\s+via LinkedIn$/i, "").trim()
  if (/^\S+\s+\S+/.test(person) && !/linkedin/i.test(person)) return `person:${companyKey(person)}`
  return linkedin ? `email:${e.id}` : `mail:${e.from}`
}

// The open role for this email: the only open role at the company, or the one whose title matches.
function findRole(e, roles) {
  const same = roles.filter((r) => r.stage !== "closed" && sameCompany(r.company, e.company))
  if (same.length <= 1) return same[0] ?? null
  return same.find((r) => titleKey(r.title) === titleKey(e.role)) ?? null
}

// No company, or the sender's own firm ("Northvale" from sam@northvale.example): the email is about whatever the
// conversation is about, not a company of its own.
const noClient = (e) => !companyKey(e.company) || companyKey(e.from.split("@")[1]?.split(".")[0]) === companyKey(e.company)

let seen = 0, linked = 0, filed = 0, folded = 0, logged = 0, replied = 0, cancelled = 0

db.transaction(() => {
  const emails = db.all("emails")
    .filter((e) => e.status !== "unparsed" && (!SKIP_TYPES.has(e.type) || CANCELED.test(e.subject ?? "")) && !Number.isNaN(Date.parse(e.received)))
    .sort((a, b) => a.received.localeCompare(b.received))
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
  // Conversations on exactly one open card pull in their emails that name no other company.
  const conversations = Map.groupBy(emails, (e) => e.thread)
  for (const [thread, list] of conversations) {
    const cards = new Set(list.map((e) => e.roleId).filter((id) => open.has(id)))
    if (thread.startsWith("email:") || cards.size !== 1) continue
    const [roleId] = cards
    for (const e of list) if (!e.roleId && noClient(e)) { patch(e, { roleId }); linked++ }
  }
  for (const list of conversations.values()) {
    const last = list.findLast((e) => /^message replied:/i.test(e.subject ?? ""))
    for (const e of list) if (last && e.received < last.received && !e.replied) { patch(e, { replied: true }); replied++ }
    const cancel = list.findLast((e) => CANCELED.test(e.subject ?? ""))
    for (const e of list) if (cancel && e.type === "interview_scheduled" && e.received < cancel.received && !e.cancelled) { patch(e, { cancelled: true }); cancelled++ }
  }

  // Only same-kind repeats about one company fold, so an interview request is never hidden behind a later
  // "still waiting" reminder, nor one agency pitch behind another.
  const foldKey = (e) => `${e.thread}|${e.type}|${e.roleId ?? ""}|${companyKey(e.company)}`
  const newest = new Map()
  for (const e of emails) {
    if (e.type === "application_received" && e.status === "new" && e.roleId) { patch(e, { status: "done" }); filed++ }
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
