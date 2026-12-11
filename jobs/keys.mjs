// Company, title and mail keys for telling whether two records are the same job or conversation, shared by
// link.mjs, mail.mjs and scan.mjs.
const LEGAL = /,?\s+(inc|llc|ltd|limited|corp|corporation|co|plc|gmbh|lp|llp|l\.p|pbc)\.?$/i

// Same shape as brief.mjs's slug, after dropping a legal suffix: "Stripe, Inc." and "Stripe" -> "stripe".
export const companyKey = (name) => (name ?? "").trim().replace(LEGAL, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
// One person by name, in any script: "Sam Reyes" -> "sam-reyes", "张 伟" -> "张-伟". "" when the name has no letters or digits.
export const personKey = (name) => (name ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "")
export const titleKey = (t) => (t ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
// "Palantir" and "Palantir Technologies" are one company: equal keys, or one is the other plus more words.
export const sameCompany = (a, b) => {
  const [x, y] = [companyKey(a), companyKey(b)]
  return !!x && !!y && (x === y || x.startsWith(`${y}-`) || y.startsWith(`${x}-`))
}

// Mail keys shared by mail.mjs and link.mjs.
// A service sends this, not a person: an ATS, a booking tool, a no-reply or team address.
export const SERVICE = /no-?reply|do-?not-?reply|no_reply|notifications?@|^(hello|info|support|team|jobs?|careers|talent|recruiting|mailer-daemon)@|greenhouse|ashbyhq|lever\.co|workday|icims|cal\.com$|calendly|paraform/i
// A personal mailbox: a mail provider's or ISP's consumer domain, listed exactly so the companies' own domains
// (att.com, a "mail.dev" startup) are not one. Its domain says nothing about a company.
export const WEBMAIL = /^(gmail\.com|googlemail\.com|(outlook|hotmail|live|yahoo|aol|gmx|yandex)\.(com|net|(co|com)\.[a-z]{2}|[a-z]{2})|msn\.com|ymail\.com|icloud\.com|me\.com|mac\.com|proton\.me|protonmail\.(com|ch)|pm\.me|web\.de|mail\.(com|ru)|zohomail\.com|fastmail\.(com|fm)|hey\.com|duck\.com|privaterelay\.appleid\.com|att\.net|verizon\.net|comcast\.net|sbcglobal\.net|bellsouth\.net|cox\.net|charter\.net|optonline\.net|earthlink\.net|virgin\.net|virginmedia\.com|sky\.com|btinternet\.com|talktalk\.net|free\.fr|orange\.fr|wanadoo\.fr|t-online\.de|libero\.it|telus\.net|shaw\.ca|bigpond\.(com|net\.au))$/i
// "Hiring Team", "Talent Acquisition", "The Acme Team": a mailbox, not a person, so never a conversation by name.
const NOT_A_PERSON = /\b(team|talent|hiring|recruit\w*|people|hr|careers?|jobs?|acquisition|the|notifications?|support|staffing|linkedin|interviews?|scheduling|scheduler|candidates?|experience|coordinat\w*|operations|ops|office|admin|desk|reply)\b/i
// The person writing, by name: "Sam Reyes via LinkedIn" (or via Calendly, Paraform...) -> "Sam Reyes"; "" for a mailbox.
export const personName = (e) => {
  const name = (e.fromName ?? "").normalize("NFC").replace(/\s+via\s+\S.*$/i, "").trim()
  return /^[\p{L}\p{M}'.-]+(\s+[\p{L}\p{M}'.-]+){1,3}$/u.test(name) && !NOT_A_PERSON.test(name) ? name : ""
}
// Calendar mail: Google, Outlook, Calendly and Cal.com invites, updates, replies and cancellations.
export const INVITE = /^((updated )?invitation( with note)?|new event|accepted|declined)( event)?:/i
export const CANCEL = /^(canceled|cancelled)( event)?( with note)?:/i
// "Re: Fwd: Staff role" and "staff role" are one topic.
export const topic = (s) => (s ?? "").replace(/^\s*((re|fwd?|fw|aw)\s*:\s*)+/i, "").trim().toLowerCase()
// The event an invite or cancellation is about, with its time when the subject has one:
// "Canceled event: Interview @ Thu Dec 10 2pm" -> "interview @ thu dec 10 2pm".
export const eventTitle = (s) => topic(s).replace(INVITE, "").replace(CANCEL, "").trim()
// The event a typed cancellation is about: "Canceled: X", "Interview cancellation: X" and "X Cancelled" all name X.
export const cancelTitle = (s) => eventTitle(s).replace(/^[^:]*cancell?(?:ed|ation)[^:]*:\s*/i, "").replace(/[\s\-\u2013:(\[]*cancell?(?:ed|ation)[)\]]*$/i, "").trim()
// The same organizer: the same address, or the same work domain (not webmail, a service or a shared calendar).
const SHARED = /calendar\.google\.com$/i
const domainOf = (address) => (address ?? "").split("@")[1] ?? ""
export const sameParty = (a, from) => a === from || (!WEBMAIL.test(domainOf(from)) && !SERVICE.test(from) && !SHARED.test(domainOf(from)) && domainOf(a) === domainOf(from))
// Whether a sender's domain is the company's own: "kiteworks.example" or "mail.kiteworks.com" for "Kite Works".
const squash = (s) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "")
export const sameFirm = (domain, company) => {
  const c = squash(companyKey(company))
  return !!c && (domain ?? "").split(".").slice(0, -1).map(squash).some((label) => label.length >= 3 && (label.startsWith(c) || c.startsWith(label)))
}
// A LinkedIn address, and a LinkedIn notice that names a colleague ("You both work at X"): about someone you know, not a job pitch.
export const LINKEDIN = /@(?:[a-z0-9-]+\.)*linkedin\.com$/i
export const personalNotice = (e) => LINKEDIN.test(e.from ?? "") && typeof e.body === "string" && /\byou\s+both\s+work\s+at\s+\S/i.test(e.body)

// Titles that read like an interview, for Calendar events (calendar.mjs and graph.mjs).
export const INTERVIEW = /interview|phone screen|technical screen|recruiter|hiring manager|onsite|on-site|system design|take-home|(first|second|final|next) round/i
