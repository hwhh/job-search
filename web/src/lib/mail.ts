// Job email helpers for the Inbox, quick search and the reply draft: company matching, links and labels.
import type { Email, EmailType } from "./store"

// Same rules as jobs/keys.mjs (the server's copy), so the board and link.mjs agree on what one company is.
const LEGAL = /,?\s+(inc|llc|ltd|limited|corp|corporation|co|plc|gmbh|lp|llp|l\.p|pbc)\.?$/i
export const companyKey = (name?: string | null) => (name ?? "").trim().replace(LEGAL, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
export const sameCompany = (a?: string | null, b?: string | null) => {
  const [x, y] = [companyKey(a), companyKey(b)]
  return !!x && !!y && (x === y || x.startsWith(`${y}-`) || y.startsWith(`${x}-`))
}

export const EMAIL_LABEL: Record<EmailType, string> = {
  job_alert: "Job alert", lead: "Lead", application: "Applied", interview_request: "Interview request", interview_booked: "Interview booked",
  interview_cancelled: "Interview cancelled", assessment: "Assessment", rejection: "Rejection", offer: "Offer", recruiter_message: "Recruiter message", not_job: "Not a job",
}

// What an email is searched by in quick search.
export const emailText = (e: Email) => `${e.company ?? ""} ${e.fromName} ${e.subject} ${e.summary ?? ""}`

const LINKEDIN = /@(?:[a-z0-9-]+\.)*linkedin\.com$/i

// A conversation (one person, by email or on LinkedIn, from jobs/link.mjs), or one company's mail from a service.
const person = (e: Email) => (e.thread && !e.thread.startsWith("email:") ? e.thread : "")
// Mail from a person, so there is someone to answer (not a job site's confirmation).
export const fromPerson = (e: Email) => !!person(e)
export const senderName = (e: Email) => e.fromName.replace(/\s+via\s+\S.*$/i, "") || e.from
export const isLinkedIn = (e: Email) => LINKEDIN.test(e.from)

// Mail.app opens a message from its Message-ID; LinkedIn mail can only point at your LinkedIn inbox (Mail strips its links).
export const mailLink = (e: Pick<Email, "messageId">) => (e.messageId ? `message://%3c${encodeURIComponent(e.messageId.replace(/^<|>$/g, ""))}%3e` : "")
export const LINKEDIN_MESSAGES = "https://www.linkedin.com/messaging/"
