// The company tagger through its real entry point (`npm run tags`) on a throwaway data folder, faking only the model CLI.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { after, test } from "node:test"

const dir = mkdtempSync(join(tmpdir(), "job-search-tags-"))
after(() => rmSync(dir, { recursive: true, force: true }))

// Proves every untagged company goes out in one call, tagged ones are never re-sent, a reworded name is matched by position, and an answer with a value
// outside the allowlist is not stored and is retried next run.
test("tags tags each company once and retries only invalid answers", () => {
  const board = (name) => ({ name, board: "greenhouse", token: name.toLowerCase() })
  writeFileSync(join(dir, "config.json"), JSON.stringify({ llm: { parse: [process.execPath, new URL("./fixtures/fake-tags-model.mjs", import.meta.url).pathname] }, companies: ["Acme", "Globex, Inc.", "Pine & Co", "Badco"].map(board) }))
  const tags = () => {
    const db = new DatabaseSync(join(dir, "jobs.db"))
    const rows = db.prepare("SELECT id, data FROM docs WHERE collection = 'companies'").all()
    db.close()
    return Object.fromEntries(rows.map((r) => [r.id, JSON.parse(r.data)]))
  }
  const calls = () => readFileSync(join(dir, "calls.log"), "utf8").trim().split("\n").map(JSON.parse)
  const run = () => execFileSync(process.execPath, [new URL("../jobs/tags.mjs", import.meta.url).pathname], { env: { ...process.env, JOB_SEARCH_DATA: dir }, encoding: "utf8" })

  assert.match(run(), /3 companies tagged in 1 model calls, 1 left for next run/)
  assert.equal(calls().length, 1, "one batched call")
  assert.deepEqual(Object.keys(tags()).sort(), ["acme", "globex", "pine"], "doc id is the company key; invalid answer not stored")
  assert.equal(tags().pine.name, "Pine & Co", "reworded answer stored under the name we sent")
  assert.deepEqual([tags().acme.sector, tags().acme.stage, tags().globex.name], ["AI lab", "early-stage startup", "Globex, Inc."])

  assert.match(run(), /0 companies tagged in 1 model calls, 1 left/)
  assert.equal(calls().length, 2)
  assert.deepEqual([...calls()[1].matchAll(/^- (.*)$/gm)].map((m) => m[1]), ["Badco"], "only the invalid one is re-sent")
})

// Proves a reply that both rewords a name and reverses the order never stores one company's tags under another.
test("tags never stores a reordered and reworded answer under the wrong company", () => {
  const other = mkdtempSync(join(tmpdir(), "job-search-tags-"))
  after(() => rmSync(other, { recursive: true, force: true }))
  const board = (name) => ({ name, board: "greenhouse", token: name.toLowerCase() })
  writeFileSync(join(other, "config.json"), JSON.stringify({ llm: { parse: [process.execPath, new URL("./fixtures/fake-tags-model.mjs", import.meta.url).pathname] }, companies: ["Pine & Co", "Acme"].map(board) }))
  execFileSync(process.execPath, [new URL("../jobs/tags.mjs", import.meta.url).pathname], { env: { ...process.env, JOB_SEARCH_DATA: other, FAKE_REVERSE: "1" }, encoding: "utf8" })
  const db = new DatabaseSync(join(other, "jobs.db"))
  const rows = Object.fromEntries(db.prepare("SELECT id, data FROM docs WHERE collection = 'companies'").all().map((r) => [r.id, JSON.parse(r.data)]))
  db.close()
  assert.equal(rows.acme?.sector, "AI lab")
  assert.notEqual(rows.pine?.sector, "AI lab", "Pine is never stored with Acme's tags")
})
