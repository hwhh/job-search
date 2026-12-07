// Ties parsed job emails to the pipeline, after parse.mjs. Safe to run any number of times.
// - Links each email to its open role (email.roleId) by company key, so the Inbox acts on the right card.
// - Never creates a card: job mail from a company with no open card shows on the Pipeline board as a
//   suggestion you add or dismiss (web/src/lib/mail.ts).
// - An application confirmation for a card you have is done once it is on that card's activity, so the
//   Inbox only holds mail that needs you.
// - Folds repeats of one LinkedIn thread ("X is waiting for your response") into one Inbox item: the newest.
// - Records each linked email once on the role's activity list.
import * as db from "../server/db.mjs"
import { companyKey, sameCompany, titleKey } from "./keys.mjs"

const LINKEDIN = /@(?:[a-z0-9-]+\.)*linkedin\.com$/i
const SKIP_TYPES = new Set(["job_alert", "other"])

// One conversation: LinkedIn's own thread id when the email links to it, else the person writing about one
// company over LinkedIn. Anything else is its own thread.
function threadKey(e) {
  if (!LINKEDIN.test(e.from)) return `email:${e.id}`
  const thread = e.body?.match(/messaging\/thread\/([A-Za-z0-9_%=-]+)/)?.[1]
  if (thread) return `thread:${thread}`
  const person = (e.fromName ?? "").replace(/\s+via LinkedIn$/i, "").trim()
  if (person && e.company && !/^linkedin/i.test(person)) return `person:${companyKey(person)}:${companyKey(e.company)}`
  return `email:${e.id}`
}

// The open role for this email: the only open role at the company, or the one whose title matches.
function findRole(e, roles) {
  const same = roles.filter((r) => r.stage !== "closed" && sameCompany(r.company, e.company))
  if (same.length <= 1) return same[0] ?? null
  return same.find((r) => titleKey(r.title) === titleKey(e.role)) ?? null
}

let seen = 0, linked = 0, filed = 0, folded = 0, logged = 0

db.transaction(() => {
  const emails = db.all("emails")
    .filter((e) => e.status !== "unparsed" && !SKIP_TYPES.has(e.type) && !Number.isNaN(Date.parse(e.received)))
    .sort((a, b) => a.received.localeCompare(b.received))
  const roles = db.all("roles")
  seen = emails.length
  // Only same-kind repeats fold, so an interview request is never hidden behind a later "still waiting" reminder.
  const foldKey = (e) => `${e.thread}|${e.type}|${e.roleId ?? ""}`
  const newest = new Map()
  for (const e of emails) {
    const thread = threadKey(e)
    const role = e.roleId || !companyKey(e.company) ? null : findRole(e, roles)
    const file = e.type === "application_received" && e.status === "new" && (e.roleId || role) ? { status: "done" } : {}
    if (thread !== e.thread || role || file.status) db.patch("emails", e.id, { thread, ...(role ? { roleId: role.id } : {}), ...file })
    if (role) linked++
    if (file.status) filed++
    Object.assign(e, { thread, roleId: e.roleId ?? role?.id, ...file })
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
    db.patch("emails", e.id, { status: "done", foldedInto: keep.id })
    folded++
  }
})
console.log(`link: ${seen} job emails, ${linked} newly linked to a role, ${logged} added to role activity, ${filed} confirmations filed on their card, ${folded} repeats folded`)
