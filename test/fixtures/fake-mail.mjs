// Stands in for the Mail app reader (jobs/mail-app.js, run by osascript): takes the same JSON argument (last) and
// prints the same {mine, messages, sent, errors}, from a fixture file (mail-messages.json unless named first)
// dated minutesAgo before today. Mail in a Sent folder comes back as `sent`, as the real reader returns it (`to` holds To and Cc addresses, lower-cased). One
// folder always fails, as a huge folder can time out in Mail, to prove the rest still syncs.
import { readFileSync } from "node:fs"

const file = process.argv.length > 3 ? process.argv[2] : "mail-messages.json"
const { since, skip } = JSON.parse(process.argv.at(-1))
const SENT = /^(sent|sent items|sent mail|sent messages)$/i
const today = Math.floor(Date.now() / 864e5) * 864e5 // fixed for the whole test, as real Mail dates are
const all = JSON.parse(readFileSync(new URL(`./${file}`, import.meta.url)))
  .map(({ minutesAgo, ...m }) => ({ ...m, received: new Date(today - minutesAgo * 60_000).toISOString() }))
  .filter((m) => m.received > since)
const messages = all.filter((m) => !SENT.test(m.mailbox) && !skip.includes(m.mailbox))
const sent = all.filter((m) => SENT.test(m.mailbox)).map((m) => ({ to: [...(m.to ?? []), ...(m.cc ?? [])].map((a) => a.toLowerCase()), subject: m.subject, at: m.received }))
console.log(JSON.stringify({ mine: ["Me@Example.com"], messages, sent, errors: ["Google/Receipts: AppleEvent timed out"] }))
