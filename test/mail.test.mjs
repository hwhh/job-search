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
  assert.equal(sync().added, 2, "the interview (in two folders) and the confirmation")
  assert.deepEqual(rows("emails").map((e) => e.subject).sort(), ["Staff Engineer interview", "Your application to Larkworks"])
  const again = sync()
  assert.deepEqual([again.added, again.bodies], [0, 0], "nothing new, and no body read again")
  sync(300) // mail with no Message-ID relies on the real reader taking the shift off its dates, which this fake skips
  assert.equal(rows("emails").filter((e) => e.subject === "Staff Engineer interview").length, 1, "Mail's dates shifted 5 hours: still one row")
})
