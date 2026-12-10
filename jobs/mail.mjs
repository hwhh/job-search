// Mail bridge over the Mac Mail app (read-only): pulls job-related emails from every account and folder
// you have in Mail into "emails". Parsing happens in parse.mjs. No Microsoft or Google sign-in needed.
//   node jobs/mail.mjs                   sync mail since the last sync, less a day; the first sync reads mail.lookbackDays
//                                        (used by the scheduler; Sent folders are always read over mail.lookbackDays)
//   node jobs/mail.mjs backfill [days]   one-off sweep of the last [days] (default 365); `npm run mail:backfill`
import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { promisify } from "node:util"
import * as db from "../server/db.mjs"
import { CANCEL, INVITE, SERVICE, WEBMAIL, eventTitle, sameFirm, topic } from "./keys.mjs"
import { config } from "./llm.mjs"

const { lookbackDays, reader, skipMailboxes, backfillOnlyMailboxes } = config.mail
const ROOT = new URL("..", import.meta.url).pathname
// Each sync starts a day before the last one did: mail that arrived mid-read, or that a time zone change shifted, is
// still caught. It costs little, as mail already stored is matched by header and its body never re-read.
const OVERLAP = 864e5

// Job mail: ATS, LinkedIn, Paraform, Google group-calendar and booking-tool senders, a subject that reads like hiring, a calendar invite from a
// work address (personal invites from webmail stay out), or a sender already in your job mail (knownContacts).
// Everything else is ignored; the model sorts out the rest.
const JOB_SENDER = /linkedin\.com|greenhouse|ashbyhq|lever\.co|myworkday|workday|smartrecruiters|icims|gem\.com|goodtime|calendly|cal\.com|paraform|group\.calendar\.google\.com|hire|talent|recruit|careers|jobs|candidate/i
const JOB_SUBJECT = /application|applied|applying|candidacy|interview|engineer|hiring|recruit|opportunit|position|roles?\b|offer|next steps|assessment|coding challenge|hackerrank|codesignal|karat|onsite|phone screen|candidate|job alert|jobs? (for|you)|<>|availability request|interview availability/i
// Mail you sent with one of these subjects makes its recipients known: words that rarely mean anything but a job.
const SENT_JOB = /interview|recruit|hiring|roles?\b|position|opportunit|candida|onsite|phone screen/i
// A call or intro thread you replied to ("Re: Alex<>Sam") makes its recipients known too, but not on webmail,
// where such subjects are friends.
const SENT_INTRO = /<>|\bcall\b|\bchat\b|\bintro|catch up/i
// An invite you accepted from a work address is read even when its title is just two names, as recruiters' calls
// often are; only that event's mail, not everything from its organiser.
const ACCEPTED = /^accepted( event)?:/i
const NOT_JOB = new Set(["job_alert", "other"])
const domainOf = (address) => address.split("@")[1] ?? ""
const isInvite = (from, subject) => (INVITE.test(topic(subject)) || CANCEL.test(topic(subject))) && !WEBMAIL.test(domainOf(from))

// Mail gives "Jane Doe via LinkedIn <messages-noreply@linkedin.com>", "a@b.com (Name)" or a bare address.
const parseSender = (s) => {
  const from = (s.match(/<([^>]+)>/)?.[1] ?? s.match(/[^\s<>()"]+@[^\s<>()"]+/)?.[0] ?? s).trim().toLowerCase()
  const fromName = (s.match(/^\s*"?([^"<]*?)"?\s*</)?.[1] ?? s.match(/\(([^)]*)\)/)?.[1] ?? "").trim()
  return { from, fromName }
}

// People you already have job mail with, so their next email counts even when it doesn't say "role". An agency's
// whole firm counts (its recruiters write from several addresses): a recruiter whose firm is not the company they
// write about. An employer's domain never does, or all of its staff mail would be read.
function knownContacts() {
  const known = new Set()
  for (const e of db.all("emails")) {
    if (!e.type || NOT_JOB.has(e.type) || SERVICE.test(e.from) || /linkedin\.com$/i.test(e.from)) continue
    known.add(e.from)
    const domain = domainOf(e.from)
    if (e.type === "recruiter_outreach" && e.company && !WEBMAIL.test(domain) && !sameFirm(domain, e.company)) known.add(domain)
  }
  return known
}

// Gmail's "All Mail" is the only home of archived Gmail, but Mail takes minutes to search it, so only the
// one-off backfill reads it (backfillOnlyMailboxes); copies in other folders share a key and are stored once.
async function readMail(since, sentSince, backfill, known, have, watch) {
  const skip = backfill ? skipMailboxes : [...skipMailboxes, ...backfillOnlyMailboxes]
  const arg = JSON.stringify({ since, sentSince, sender: JOB_SENDER.source, subject: `${JOB_SUBJECT.source}|${INVITE.source}|${CANCEL.source}`, sentSubject: `${SENT_JOB.source}|${ACCEPTED.source}`, sentIntro: SENT_INTRO.source, webmail: WEBMAIL.source, skip, known: [...known], have, watch })
  const [cmd, ...args] = reader
  const { stdout } = await promisify(execFile)(cmd, [...args, arg], { cwd: ROOT, maxBuffer: 256 * 2 ** 20, timeout: 60 * 60_000 })
  return JSON.parse(stdout)
}

async function syncMail(days, backfill) {
  const known = knownContacts()
  const started = new Date(), last = db.get("meta", "mail")?.cursor
  const sentSince = new Date(started - days * 864e5).toISOString()
  const since = backfill || !last ? sentSince : new Date(Math.max(Date.parse(sentSince), Date.parse(last) - OVERLAP)).toISOString()
  // Mail already stored is matched by Message-ID whatever its date says. The reader skips the body of stored mail:
  // `have` lists recent mail by Message-ID and by sender|date|subject, as a copy in another folder can lack the ID.
  const emails = db.all("emails"), byMessageId = new Map(emails.filter((e) => e.messageId).map((e) => [e.messageId, e]))
  const recent = new Date(Date.parse(since) - OVERLAP).toISOString()
  const have = emails.filter((e) => e.received >= recent).flatMap((e) => [e.messageId, `${e.from}|${e.received}|${e.subject}`].filter(Boolean))
  // Stored mail still awaiting your reply: the reader checks Mail's replied flag in these folders over the lookback.
  const watch = [...new Set(emails.filter((e) => !e.replied && e.messageId && e.received >= sentSince).map((e) => e.mailbox))]
  const { mine, messages, sent, repliedIds, errors } = await readMail(since, sentSince, backfill, known, have, watch)
  for (const s of sent) for (const a of s.to) if (SENT_JOB.test(s.subject) || (SENT_INTRO.test(s.subject) && !WEBMAIL.test(domainOf(a)))) known.add(a)
  // Your sent "Accepted: <title>" replies; each goes to the event's organizer.
  const accepts = sent.filter((s) => ACCEPTED.test(topic(s.subject)))
    .map((s) => ({ title: eventTitle(s.subject.replace(/^(re|fwd?|fw):\s*/i, "").replace(ACCEPTED, "")), at: s.at, to: s.to }))
  // You accepted this sender's invite (after `after`): same title, sent to the sender or to their firm's own domain,
  // so accepting one employer's "Technical interview" does not answer another's. Webmail, services and shared
  // calendars hold many organizers under one domain, so there only the exact address counts.
  const SHARED = /calendar\.google\.com$/i
  const sameParty = (a, from) => a === from || (!WEBMAIL.test(domainOf(from)) && !SERVICE.test(from) && !SHARED.test(domainOf(from)) && domainOf(a) === domainOf(from))
  const accepted = (from, subject, after = "") => accepts.some((x) => x.title === eventTitle(subject) && x.at > after && x.to.some((a) => sameParty(a, from)))
  const acceptedInvite = (from, subject) => !WEBMAIL.test(domainOf(from)) && accepted(from, subject)
  const isJob = (from, subject) => JOB_SENDER.test(from) || JOB_SUBJECT.test(subject ?? "") || isInvite(from, subject) || acceptedInvite(from, subject) || known.has(from) || known.has(domainOf(from))
  const own = new Set(mine.map((a) => a.toLowerCase()))
  const cutoff = Date.now() - lookbackDays * 864e5
  // You replied to an email when Mail flags it so, when you sent its sender any mail after it arrived (a reply
  // from your phone or the web leaves no flag in Mail), or, for an invite, when you sent "Accepted: <its title>" after it arrived.
  const answered = (from, subject, received) => sent.some((s) => s.at > received && s.to.includes(from)) || (INVITE.test(topic(subject)) && accepted(from, subject, received))
  let added = 0
  for (const m of messages) {
    const { from, fromName } = parseSender(m.from ?? "")
    if (own.has(from) || m.received < since || !isJob(from, m.subject)) continue
    // One email in two folders, moved to Deleted Items later, or read again after a time zone change, is stored once:
    // it is matched by its Message-ID. Mail with none falls back to sender + time + subject, the key every row
    // was stored under before (rows keep their ids, so cards, links and dismissals stay put).
    const id = byMessageId.get(m.messageId)?.id ?? createHash("sha1").update(`${from}|${m.received}|${m.subject}`).digest("hex").slice(0, 24)
    const replied = !!m.replied || answered(from, m.subject, m.received)
    const stored = db.get("emails", id)
    if (stored) {
      if ((replied && !stored.replied) || (m.messageId && !stored.messageId)) db.patch("emails", id, { replied: replied || !!stored.replied, messageId: stored.messageId || m.messageId })
      continue
    }
    db.set("emails", id, {
      subject: m.subject ?? "", from, fromName, received: m.received,
      body: (m.content ?? "").replace(/\n{3,}/g, "\n\n").slice(0, 8000),
      mailbox: `${m.account}/${m.mailbox}`, messageId: m.messageId ?? "", replied, status: "unparsed",
      ...(Date.parse(m.received) < cutoff ? { backfill: true } : {}),
    })
    if (m.messageId) byMessageId.set(m.messageId, { id })
    added++
  }
  // Mail stored by an earlier sync is no longer read, but a reply you sent it since still counts.
  const flagged = new Set(repliedIds)
  for (const e of db.all("emails")) if (!e.replied && e.received >= sentSince && ((e.messageId && flagged.has(e.messageId)) || answered(e.from, e.subject, e.received))) db.patch("emails", e.id, { replied: true })
  // The next sync starts here; after a folder failed it starts where this one did, so that folder is read again.
  const bodies = messages.filter((m) => m.content !== undefined).length
  return { since, scanned: messages.length, bodies, added, errors, cursor: errors.length ? last : started.toISOString() }
}

const backfill = process.argv[2] === "backfill"
const days = backfill ? Number(process.argv[3] ?? 365) : lookbackDays
if (!(days > 0)) throw new Error("mail: days must be a positive number")
const { since, ...mail } = await syncMail(days, backfill)
if (!backfill) db.set("meta", "mail", { syncedAt: new Date().toISOString(), ...mail })
console.log(`mail${backfill ? " backfill" : ""}: ${mail.scanned} job-looking emails since ${since}, ${mail.bodies} bodies read, ${mail.added} new${mail.errors.length ? `; skipped: ${mail.errors.join("; ")}` : ""}`)
