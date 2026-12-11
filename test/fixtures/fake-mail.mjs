// Stands in for the Mail app reader (jobs/mail-app.js, run by osascript): takes the same JSON argument (last) and
// prints the same {mine, messages, sent, errors}, from a fixture file (mail-messages.json unless named first)
// dated minutesAgo before today. Mail in a Sent folder comes back as `sent` from sentSince on, as the real reader returns it (`to` holds To and Cc addresses, lower-cased);
// other mail from since on, with no body when it is in `have` (by Message-ID, or sender|date|subject with none), and
// as repliedIds the Message-IDs of mail flagged replied in those folders since sentSince. One folder fails, as a huge folder can
// time out in Mail, to prove the rest still syncs (FAKE_MAIL_OK=1: none fails). FAKE_MAIL_SKEW_MINUTES shifts every
// date, as Mail does when its time zone and the reader's differ; FAKE_MAIL_REPLIED=1 flags all inbox mail
// replied and moves it to Archive, as replying and then archiving does.
import { readFileSync } from "node:fs"

const file = process.argv.length > 3 ? process.argv[2] : "mail-messages.json"
const { since, sentSince, skip, have } = JSON.parse(process.argv.at(-1))
const SENT = /^(sent|sent items|sent mail|sent messages)$/i
const today = Math.floor(Date.now() / 864e5) * 864e5 // fixed for the whole test, as real Mail dates are
const skew = Number(process.env.FAKE_MAIL_SKEW_MINUTES ?? 0) * 60_000
const all = JSON.parse(readFileSync(new URL(`./${file}`, import.meta.url)))
  .map(({ minutesAgo, ...m }) => ({ ...m, received: new Date(today - minutesAgo * 60_000 + skew).toISOString(), ...(process.env.FAKE_MAIL_REPLIED && /^inbox$/i.test(m.mailbox) ? { replied: true, mailbox: "Archive" } : {}) }))
const messages = all.filter((m) => !SENT.test(m.mailbox) && !skip.includes(m.mailbox) && m.received > since)
  .map(({ content, ...m }) => (have.includes(m.messageId || `${(m.from.match(/<([^>]+)>/)?.[1] ?? m.from).toLowerCase()}|${m.received}|${m.subject}`) ? m : { ...m, content }))
const sent = all.filter((m) => SENT.test(m.mailbox) && m.received > sentSince).map((m) => ({ to: [...(m.to ?? []), ...(m.cc ?? [])].map((a) => a.toLowerCase()), subject: m.subject, at: m.received }))
const repliedIds = all.filter((m) => !SENT.test(m.mailbox) && !skip.includes(m.mailbox) && m.replied && m.received > sentSince).map((m) => m.messageId ?? "")
console.log(JSON.stringify({ mine: ["Me@Example.com"], messages, sent, repliedIds, errors: process.env.FAKE_MAIL_OK ? [] : ["Google/Receipts: AppleEvent timed out"] }))
