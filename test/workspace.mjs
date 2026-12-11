// A throwaway data folder for driving the real jobs (`node jobs/<job>.mjs`) with only the process boundaries faked:
// the model CLI and the Mail app. Shared by the end-to-end tests.
import { execFileSync, spawnSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { after } from "node:test"

export const fixture = (f) => new URL(`./fixtures/${f}`, import.meta.url).pathname
const dirs = []
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })))

export function workspace(mailFile = "mail-messages.json", env = {}) {
  const dir = mkdtempSync(join(tmpdir(), "job-search-test-"))
  dirs.push(dir)
  writeFileSync(join(dir, "config.json"), JSON.stringify({ profile: { roles: "Senior software engineer", places: ["New York"], remoteUS: true }, llm: { parse: [process.execPath, fixture("fake-model.mjs")] }, mail: { lookbackDays: 14, reader: [process.execPath, fixture("fake-mail.mjs"), mailFile], skipMailboxes: [], backfillOnlyMailboxes: ["All Mail"] } }))
  const db = new DatabaseSync(join(dir, "jobs.db"))
  db.exec("CREATE TABLE docs (collection TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY (collection, id))")
  const runWith = (more, job, ...args) => execFileSync(process.execPath, [new URL(`../jobs/${job}.mjs`, import.meta.url).pathname, ...args], { env: { ...process.env, ...env, ...more, JOB_SEARCH_DATA: dir }, stdio: "pipe" })
  const run = (job, ...args) => runWith({}, job, ...args)
  return {
    dir,
    put: (collection, id, data) => db.prepare("INSERT OR REPLACE INTO docs VALUES (?, ?, ?, 0)").run(collection, id, JSON.stringify(data)),
    del: (collection, id) => db.prepare("DELETE FROM docs WHERE collection = ? AND id = ?").run(collection, id),
    rows: (collection) => db.prepare("SELECT id, data FROM docs WHERE collection = ? ORDER BY id").all(collection).map((r) => ({ id: r.id, ...JSON.parse(r.data) })),
    // What any write would move: the doc count and the newest write time.
    stamp: () => db.prepare("SELECT COUNT(*) AS n, MAX(updated) AS max FROM docs").get(),
    run,
    // Run a job under other environment variables, such as another time zone.
    runWith,
    // The job's exit code and stderr, whether or not it fails.
    runFails: (job, ...args) => {
      const r = spawnSync(process.execPath, [new URL(`../jobs/${job}.mjs`, import.meta.url).pathname, ...args], { env: { ...process.env, ...env, JOB_SEARCH_DATA: dir }, encoding: "utf8" })
      return { status: r.status, stderr: r.stderr }
    },
  }
}
