// Mail bridge over the Mac Mail app (read-only): pulls job-related emails from every account and folder
// you have in Mail into "emails". Parsing happens in parse.mjs. No Microsoft or Google sign-in needed.
//   node jobs/mail.mjs                   sync the last mail.lookbackDays (used by the scheduler)
//   node jobs/mail.mjs backfill [days]   one-off sweep of the last [days] (default 365); `npm run mail:backfill`
import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { promisify } from "node:util"
import * as db from "../server/db.mjs"
import { config } from "./llm.mjs"

const { lookbackDays, reader, skipMailboxes, backfillOnlyMailboxes } = config.mail
const ROOT = new URL("..", import.meta.url).pathname

// Job mail: ATS and LinkedIn senders, or a subject that reads like hiring. Everything else is ignored.
const JOB_SENDER = /linkedin\.com|greenhouse|ashbyhq|lever\.co|myworkday|workday|smartrecruiters|icims|gem\.com|goodtime|calendly|hire|talent|recruit|careers|jobs/i
const JOB_SUBJECT = /application|applied|applying|candidacy|interview|engineer|hiring|recruit|opportunit|position|role\b|offer|next steps|assessment|coding challenge|hackerrank|codesignal|karat|onsite|phone screen|candidate|job alert|jobs? (for|you)/i

// Mail gives "Jane Doe via LinkedIn <messages-noreply@linkedin.com>", "a@b.com (Name)" or a bare address.
const parseSender = (s) => {
  const from = (s.match(/<([^>]+)>/)?.[1] ?? s.match(/[^\s<>()"]+@[^\s<>()"]+/)?.[0] ?? s).trim().toLowerCase()
  const fromName = (s.match(/^\s*"?([^"<]*?)"?\s*</)?.[1] ?? s.match(/\(([^)]*)\)/)?.[1] ?? "").trim()
  return { from, fromName }
}

// Gmail's "All Mail" is the only home of archived Gmail, but Mail takes minutes to search it, so only the
// one-off backfill reads it (backfillOnlyMailboxes); copies in other folders share a key and are stored once.
async function readMail(days, backfill) {
  const since = new Date(Date.now() - days * 864e5).toISOString()
  const skip = backfill ? skipMailboxes : [...skipMailboxes, ...backfillOnlyMailboxes]
  const arg = JSON.stringify({ since, sender: JOB_SENDER.source, subject: JOB_SUBJECT.source, skip })
  const [cmd, ...args] = reader
  const { stdout } = await promisify(execFile)(cmd, [...args, arg], { cwd: ROOT, maxBuffer: 256 * 2 ** 20, timeout: 60 * 60_000 })
  return { since, ...JSON.parse(stdout) }
}

async function syncMail(days, backfill) {
  const { since, mine, messages, errors } = await readMail(days, backfill)
  const own = new Set(mine.map((a) => a.toLowerCase()))
  const cutoff = Date.now() - lookbackDays * 864e5
  let added = 0
  for (const m of messages) {
    const { from, fromName } = parseSender(m.from ?? "")
    if (own.has(from) || m.received < since || (!JOB_SENDER.test(from) && !JOB_SUBJECT.test(m.subject ?? ""))) continue
    // Mail has no stable id for Exchange mail, so sender + time + subject is the key: one email in two
    // folders, or moved to Deleted Items later, is stored once.
    const id = createHash("sha1").update(`${from}|${m.received}|${m.subject}`).digest("hex").slice(0, 24)
    if (db.get("emails", id)) continue
    db.set("emails", id, {
      subject: m.subject ?? "", from, fromName, received: m.received,
      body: (m.content ?? "").replace(/\n{3,}/g, "\n\n").slice(0, 8000),
      mailbox: `${m.account}/${m.mailbox}`, status: "unparsed",
      ...(Date.parse(m.received) < cutoff ? { backfill: true } : {}),
    })
    added++
  }
  return { scanned: messages.length, added, errors }
}

const backfill = process.argv[2] === "backfill"
const days = backfill ? Number(process.argv[3] ?? 365) : lookbackDays
if (!(days > 0)) throw new Error("mail: days must be a positive number")
const mail = await syncMail(days, backfill)
if (!backfill) db.set("meta", "mail", { syncedAt: new Date().toISOString(), ...mail })
console.log(`mail${backfill ? " backfill" : ""}: ${mail.scanned} job-looking emails in the last ${days} days, ${mail.added} new${mail.errors.length ? `; skipped: ${mail.errors.join("; ")}` : ""}`)
