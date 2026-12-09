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
