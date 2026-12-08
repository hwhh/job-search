// Company, title and mail keys for telling whether two records are the same job or conversation, shared by
// link.mjs, mail.mjs and scan.mjs.
const LEGAL = /,?\s+(inc|llc|ltd|limited|corp|corporation|co|plc|gmbh)\.?$/i

// Same shape as research.mjs's slug, after dropping a legal suffix: "Stripe, Inc." and "Stripe" -> "stripe".
export const companyKey = (name) => (name ?? "").trim().replace(LEGAL, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
export const titleKey = (t) => (t ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
// "Palantir" and "Palantir Technologies" are one company: equal keys, or one is the other plus more words.
export const sameCompany = (a, b) => {
  const [x, y] = [companyKey(a), companyKey(b)]
  return !!x && !!y && (x === y || x.startsWith(`${y}-`) || y.startsWith(`${x}-`))
}

// Mail keys shared by mail.mjs and link.mjs.
// A service sends this, not a person: an ATS, a booking tool, a no-reply or team address.
export const SERVICE = /no-?reply|do-?not-?reply|no_reply|notifications?@|^(hello|info|support|team|jobs?|careers|talent|recruiting|mailer-daemon)@|greenhouse|ashbyhq|lever\.co|workday|icims|cal\.com$|calendly/i
// Calendar mail: Google, Outlook, Calendly and Cal.com invites, updates, replies and cancellations.
export const INVITE = /^((updated )?invitation( with note)?|new event|accepted|declined)( event)?:/i
export const CANCEL = /^(canceled|cancelled)( event)?( with note)?:/i
// "Re: Fwd: Staff role" and "staff role" are one topic.
export const topic = (s) => (s ?? "").replace(/^\s*((re|fwd?|fw|aw)\s*:\s*)+/i, "").trim().toLowerCase()
// The event an invite or cancellation is about: "Canceled: Alex and Sam @ Fri 2pm" -> "alex and sam".
export const eventTitle = (s) => topic(s).replace(INVITE, "").replace(CANCEL, "").replace(/\s+@\s.*$/, "").trim()
