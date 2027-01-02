// End to end through the real mail job with the Mail app faked: which inbound mail counts as job mail.
import assert from "node:assert/strict"
import { test } from "node:test"
import { workspace } from "./workspace.mjs"

test("mail reads intros, availability requests and candidate-search agencies, and still skips personal mail", () => {
  const { rows, run } = workspace("widen-messages.json")
  run("mail")
  const subjects = rows("emails").map((e) => e.subject)
  assert.ok(subjects.includes("Alex <> Dana"), "an intro subject with <>")
  assert.ok(subjects.includes("Zenith - Availability Request"), "an availability request")
  assert.ok(subjects.includes("Quick hello"), "a sender at a candidate-search firm")
  assert.ok(subjects.includes("Larkworks Introductory Call - Alex Doe"), "an employer's first email asking for an intro call")
  assert.ok(subjects.includes("Request - Technical Screen - Alex Doe"), "a technical screen")
  assert.ok(!subjects.includes("Final Call: order by 8pm tonight"), "a shop's last call stays out")
  assert.ok(!subjects.includes("Dinner Saturday?"), "personal mail stays out")
  assert.ok(!subjects.includes("Availability for your MRI"), "medical mail stays out")
})

// The Mac's time zone changed while Mail kept running, so Mail reported every date shifted and each email was stored
// again under a new key. Mail is matched by Message-ID now, mail with no Message-ID still stores once, and a
// sync that finds nothing new reads no body it already has.
test("mail stores each email once, across folders, a time zone shift and a missing Message-ID, and re-reads no bodies", () => {
  const { rows, run } = workspace("sync-messages.json")
  const sync = (skew = 0) => {
    process.env.FAKE_MAIL_SKEW_MINUTES = String(skew)
    try { run("mail") } finally { delete process.env.FAKE_MAIL_SKEW_MINUTES }
    return rows("meta").find((m) => m.id === "mail")
  }
  assert.equal(sync().added, 3, "the interview (in two folders), the confirmation and the relayed message")
  assert.deepEqual(rows("emails").map((e) => e.subject).sort(), ["Message from Casey: Senior Engineer role", "Staff Engineer interview", "Your application to Larkworks"])
  const again = sync()
  assert.deepEqual([again.added, again.bodies], [0, 0], "nothing new, and no body read again")
  sync(300) // mail with no Message-ID relies on the real reader taking the shift off its dates, which this fake skips
  assert.equal(rows("emails").filter((e) => e.subject === "Staff Engineer interview").length, 1, "Mail's dates shifted 5 hours: still one row")
})

// Later syncs read only mail since the last one, less a day; a reply Mail flags on older mail (sent to a relay
// address, so Sent never names the sender) still marks it replied, after you archived it too.
test("mail reads only since the last sync, and still sees Mail's replied flag on older mail", () => {
  const { rows, run } = workspace("sync-messages.json")
  const sync = (env = {}) => {
    Object.assign(process.env, { FAKE_MAIL_OK: "1", ...env })
    try { run("mail") } finally { for (const k of ["FAKE_MAIL_OK", ...Object.keys(env)]) delete process.env[k] }
    return rows("meta").find((m) => m.id === "mail")
  }
  const first = sync()
  const relayed = () => rows("emails").find((e) => e.messageId === "relay-7@linkpost.example")
  assert.equal(relayed().replied, false)
  const later = sync({ FAKE_MAIL_REPLIED: "1" })
  assert.ok(later.scanned < first.scanned, "only mail since the last sync, less a day, is read: not the three-day-old relayed message")
  assert.equal(relayed().replied, true, "Mail's replied flag, though the mail was archived since")
})
