// Job email helpers shared by the Inbox and the Pipeline board: company matching, Inbox grouping, and the
// "From your mail" suggestions (job mail from companies with no open card).
import { daysSince } from "./dates"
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

// A conversation (one person, by email or on LinkedIn, from jobs/link.mjs), or one company's mail from a service.
const person = (e: Email) => (e.thread && !e.thread.startsWith("email:") ? e.thread : "")
// Mail from a person, so there is someone to answer (not a job site's confirmation).
export const fromPerson = (e: Email) => !!person(e)
export const senderName = (e: Email) => e.fromName.replace(/\s+via LinkedIn$/i, "") || e.from
// What a group of emails is about: the company any of them names, else the person writing.
const nameFor = (emails: Email[]) => emails.find((e) => e.company)?.company || senderName(emails[0])
export const isLinkedIn = (e: Email) => LINKEDIN.test(e.from)

// Why a suggestion is out of the way: you answered the newest email, you dismissed it, or nothing happened for weeks.
export const STALE_DAYS = 21
export type Hidden = "replied" | "dismissed" | "stale"
export type Suggestion = MailGroup & { hidden?: Hidden }
const hiddenWhy = (newest: Email): Hidden | undefined =>
  newest.dismissed ? "dismissed" : newest.replied ? "replied" : daysSince(Date.parse(newest.received)) >= STALE_DAYS ? "stale" : undefined

// Mail that says you are (or could be) in a process with no open card: one suggestion per conversation, named after
// the company it is about, or the recruiter when they haven't said. A company that rejected you after its newest
// such email is left out, so a year of backfilled mail doesn't revive old applications. Handled and stale ones
// come back marked hidden, so the board can tuck them away without deleting anything.
const SUGGEST: EmailType[] = ["application_received", "recruiter_outreach", "interview_request", "interview_scheduled", "assessment", "offer"]
export function mailSuggestions(emails: Email[], roles: Role[]): Suggestion[] {
  const open = roles.filter((r) => r.stage !== "closed")
  const rejections = emails.filter((e) => e.type === "rejection")
  const candidates = emails.filter((e) => SUGGEST.includes(e.type!) && !e.roleId && !e.cancelled && (e.company || person(e)) && !open.some((r) => sameCompany(r.company, e.company)))
  const groups: (MailGroup & { person: string })[] = []
  for (const e of [...candidates].sort(byNewest)) {
    const p = person(e)
    const g = groups.find((x) => (p ? x.person === p : !x.person && sameCompany(x.name, e.company)))
    if (g) g.emails.push(e)
    else groups.push({ key: e.id, name: e.company || senderName(e), person: p, emails: [e] })
  }
  return groups
    .map(({ person: _, ...g }) => ({ ...g, name: nameFor(g.emails) }))
    .filter((g) => !rejections.some((r) => sameCompany(r.company, g.name) && r.received > g.emails[0].received))
    .map((g) => ({ ...g, hidden: hiddenWhy(g.emails[0]) }))
}

// The stage a card made from this mail starts in: the furthest step any of its emails shows.
function stageFor(emails: Email[]): Stage {
  const types = new Set(emails.map((e) => e.type))
  if (types.has("offer")) return "offer"
  if (["interview_request", "interview_scheduled", "assessment"].some((t) => types.has(t as EmailType))) return "screen"
  if (types.has("application_received")) return "applied"
  return "shortlist"
}

// Makes the card for a group of emails and links them to it, named as the suggestion is. The id comes from the
// newest email, so adding the same suggestion twice (two clicks, or from the Inbox and the board) writes one card.
export async function addFromMail(emails: Email[]) {
  const sorted = [...emails].sort(byNewest), e = sorted[0]
  const id = `r-email-${e.id}`
  const stage = stageFor(emails)
  const at = Date.parse(e.received)
  await saveDoc("roles", id, {
    company: nameFor(sorted), title: e.role ?? "", stage, stageAt: at, updated: Date.now(),
    source: e.type === "recruiter_outreach" ? "Recruiter" : LINKEDIN.test(e.from) ? "LinkedIn" : "Career site",
    ...(e.type !== "application_received" ? { next: (e.summary ?? e.subject).slice(0, 80), ...(e.date ? { nextDate: e.date } : {}) } : {}),
  })
  await Promise.all(emails.map((x) => patchDoc("emails", x.id, { roleId: id })))
}

export const dismissMail = (emails: Email[], dismissed = true) => Promise.all(emails.map((e) => patchDoc("emails", e.id, { dismissed })))

// Mail.app opens a message from its Message-ID; LinkedIn mail can only point at your LinkedIn inbox (Mail strips its links).
export const mailLink = (e: Email) => (e.messageId ? `message://%3c${encodeURIComponent(e.messageId.replace(/^<|>$/g, ""))}%3e` : "")
export const LINKEDIN_MESSAGES = "https://www.linkedin.com/messaging/"
// Email text as Mail gives it, without the invisible padding characters newsletters and LinkedIn add.
export const cleanBody = (s?: string) => (s ?? "").replace(/[\u034f\u180e\u200b-\u200f\u2060\u00ad\ufeff\ufffc]/g, "").replace(/\u00a0/g, " ").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim()
