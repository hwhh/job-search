// The matcher through its real entry point (`npm run match`) on a throwaway data folder, faking only the model CLI.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { after, test } from "node:test"

const fixture = (f) => new URL(`./fixtures/${f}`, import.meta.url).pathname
const dir = mkdtempSync(join(tmpdir(), "job-search-match-"))
after(() => rmSync(dir, { recursive: true, force: true }))

// Proves new roles are scored in one batched call, scored roles are never re-sent, a role the model skipped is
// retried next run, and the CV reaches the model without contact details.
test("match scores new roles once and retries only what the model skipped", () => {
  writeFileSync(join(dir, "config.json"), JSON.stringify({ llm: { parse: [process.execPath, fixture("fake-match-model.mjs")] }, profile: { cv: fixture("cv.txt"), preferences: "Senior backend in NYC.", places: ["New York"], remoteUS: true, sponsorship: true } }))
  const db = new DatabaseSync(join(dir, "jobs.db"))
  db.exec("CREATE TABLE docs (collection TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY (collection, id))")
  const put = (id, data) => db.prepare("INSERT INTO docs VALUES ('suggestions', ?, ?, 0)").run(id, JSON.stringify({ company: "Stripe", location: "New York", status: "new", ...data }))
  const rows = () => Object.fromEntries(db.prepare("SELECT id, data FROM docs WHERE collection = 'suggestions'").all().map((r) => [r.id, JSON.parse(r.data)]))
  const calls = () => readFileSync(join(dir, "calls.log"), "utf8").trim().split("\n").map(JSON.parse)
  const match = () => execFileSync(process.execPath, [new URL("../jobs/match.mjs", import.meta.url).pathname], { env: { ...process.env, JOB_SEARCH_DATA: dir }, stdio: "pipe" })

  put("a", { title: "Senior Software Engineer, Platform", score: 12, reasons: ["backend / infra"] }) // regex-scored before the matcher
  put("b", { title: "Staff Engineer, Developer Productivity" })
  put("c", { title: "Skipped Role" })
  put("d", { title: "Backend Engineer", score: 4, why: "Already scored." })
  match()
  let s = rows()
  assert.equal(calls().length, 1, "one batched call")
  assert.deepEqual([s.a.score, s.a.why, s.b.score], [7, "Backend platform role in New York.", 7])
  assert.equal(s.c.why, undefined, "skipped role left unscored")
  assert.equal(s.d.score, 4, "scored role untouched")
  assert.match(calls()[0], /developer infrastructure/)
  assert.doesNotMatch(calls()[0], /jane@example\.com|555/, "no contact details sent")
  assert.doesNotMatch(calls()[0], /id=d\n/, "scored role not sent")

  match()
  assert.equal(calls().length, 2)
  assert.deepEqual([...calls()[1].matchAll(/=== ROLE id=(\S+)/g)].map((m) => m[1]), ["c"], "only the skipped role is re-sent")
  assert.equal(JSON.stringify(rows().a), JSON.stringify(s.a))
})
