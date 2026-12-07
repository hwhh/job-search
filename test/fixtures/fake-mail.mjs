// Stands in for the Mail app reader (jobs/mail-app.js, run by osascript): takes the same JSON argument and
// prints the same {mine, messages, errors}, from mail-messages.json dated minutesAgo before today. One folder
// always fails, as a huge folder can time out in Mail, to prove the rest still syncs.
import { readFileSync } from "node:fs"

const { since, skip } = JSON.parse(process.argv[2])
const today = Math.floor(Date.now() / 864e5) * 864e5 // fixed for the whole test, as real Mail dates are
const messages = JSON.parse(readFileSync(new URL("./mail-messages.json", import.meta.url)))
  .map(({ minutesAgo, ...m }) => ({ ...m, received: new Date(today - minutesAgo * 60_000).toISOString() }))
  .filter((m) => m.received > since && !skip.includes(m.mailbox))
console.log(JSON.stringify({ mine: ["Me@Example.com"], messages, errors: ["Google/Receipts: AppleEvent timed out"] }))
