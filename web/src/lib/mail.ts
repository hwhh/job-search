// Job email helpers shared by the Inbox and the Pipeline board: company matching, Inbox grouping, and the
// "From your mail" suggestions (job mail from companies with no open card).
import { patchDoc, saveDoc, type Email, type EmailType, type Role, type Stage } from "./store"

// Same rules as jobs/keys.mjs (the server's copy), so the board and link.mjs agree on what one company is.
const LEGAL = /,?\s+(inc|llc|ltd|limited|corp|corporation|co|plc|gmbh)\.?$/i
export const companyKey = (name?: string | null) => (name ?? "").trim().replace(LEGAL, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
export const sameCompany = (a?: string | null, b?: string | null) => {
  const [x, y] = [companyKey(a), companyKey(b)]
  return !!x && !!y && (x === y || x.startsWith(`${y}-`) || y.startsWith(`${x}-`))
}

export const EMAIL_LABEL: Record<EmailType, string> = {
  job_alert: "Job alert", application_received: "Applied", rejection: "Rejection", interview_request: "Interview request",
  interview_scheduled: "Interview booked", assessment: "Assessment", recruiter_outreach: "Recruiter", offer: "Offer", other: "Other",
}

// What an email is searched by, in the Inbox and in quick search.
export const emailText = (e: Email) => `${e.company ?? ""} ${e.fromName} ${e.subject} ${e.summary ?? ""}`

const byNewest = (a: Email, b: Email) => b.received.localeCompare(a.received)
const LINKEDIN = /@(?:[a-z0-9-]+\.)*linkedin\.com$/i

// Emails about one company (or one sender, when no company was parsed), newest first.
export type MailGroup = { key: string; name: string; emails: Email[] }

function groupBy(emails: Email[], kind: (e: Email) => string): MailGroup[] {
  const groups: (MailGroup & { kind: string })[] = []
  for (const e of [...emails].sort(byNewest)) {
    const name = e.company || e.fromName || e.from
    const k = kind(e)
    const g = groups.find((x) => x.kind === k && sameCompany(x.name, name))
    if (g) g.emails.push(e)
    else groups.push({ key: e.id, name, kind: k, emails: [e] })
  }
  return groups.map(({ kind: _, ...g }) => g)
}

// Inbox rows: one per company and email type, so a booking and its reminder are one row with the older folded.
export const inboxGroups = (emails: Email[]) => groupBy(emails, (e) => e.type ?? "")

// Mail that says you are (or could be) in a process with a company that has no open card. A company that
// rejected you after its newest such email is left out, so a year of backfilled mail doesn't revive old applications.
const SUGGEST: EmailType[] = ["application_received", "recruiter_outreach", "interview_request", "interview_scheduled", "assessment", "offer"]
export function mailSuggestions(emails: Email[], roles: Role[]): MailGroup[] {
  const open = roles.filter((r) => r.stage !== "closed")
  const rejections = emails.filter((e) => e.type === "rejection")
  return groupBy(
    emails.filter((e) => SUGGEST.includes(e.type!) && e.company && !e.roleId && !e.dismissed && !open.some((r) => sameCompany(r.company, e.company))),
    () => "",
  ).filter((g) => !rejections.some((r) => sameCompany(r.company, g.name) && r.received > g.emails[0].received))
}

// The stage a card made from this mail starts in: the furthest step any of its emails shows.
function stageFor(emails: Email[]): Stage {
  const types = new Set(emails.map((e) => e.type))
  if (types.has("offer")) return "offer"
  if (["interview_request", "interview_scheduled", "assessment"].some((t) => types.has(t as EmailType))) return "screen"
  if (types.has("application_received")) return "applied"
  return "shortlist"
}

// Makes the card for a group of emails and links them to it. The id comes from the newest email, so adding
// the same suggestion twice (two clicks, or from the Inbox and the board) writes one card.
export async function addFromMail(emails: Email[]) {
  const e = [...emails].sort(byNewest)[0]
  const id = `r-email-${e.id}`
  const stage = stageFor(emails)
  const at = Date.parse(e.received)
  await saveDoc("roles", id, {
    company: e.company, title: e.role ?? "", stage, stageAt: at, updated: Date.now(),
    source: e.type === "recruiter_outreach" ? "Recruiter" : LINKEDIN.test(e.from) ? "LinkedIn" : "Career site",
    ...(e.type !== "application_received" ? { next: (e.summary ?? e.subject).slice(0, 80), ...(e.date ? { nextDate: e.date } : {}) } : {}),
  })
  await Promise.all(emails.map((x) => patchDoc("emails", x.id, { roleId: id })))
}

export const dismissMail = (emails: Email[]) => Promise.all(emails.map((e) => patchDoc("emails", e.id, { dismissed: true })))
