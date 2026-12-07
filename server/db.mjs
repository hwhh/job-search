// One SQLite file, used as a small document store: each row is a JSON doc in a named collection.
// Shared by the HTTP server and every job, so the dashboard and the bridges see the same data.
import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"

// Test only: JOB_SEARCH_DATA points the jobs at a throwaway data folder (npm test sets it per child process).
export const dataDir = process.env.JOB_SEARCH_DATA || new URL("../data/", import.meta.url).pathname
mkdirSync(dataDir, { recursive: true })
const file = join(dataDir, "jobs.db")

const db = new DatabaseSync(file)
db.exec(`PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS docs (
    collection TEXT NOT NULL,
    id TEXT NOT NULL,
    data TEXT NOT NULL,
    updated INTEGER NOT NULL,
    PRIMARY KEY (collection, id)
  );`)

const q = {
  all: db.prepare("SELECT id, data FROM docs WHERE collection = ? ORDER BY id"),
  get: db.prepare("SELECT data FROM docs WHERE collection = ? AND id = ?"),
  set: db.prepare("INSERT INTO docs (collection, id, data, updated) VALUES (?, ?, ?, ?) ON CONFLICT (collection, id) DO UPDATE SET data = excluded.data, updated = excluded.updated"),
  del: db.prepare("DELETE FROM docs WHERE collection = ? AND id = ?"),
  version: db.prepare("SELECT COALESCE(MAX(updated), 0) AS v, COUNT(*) AS n FROM docs"),
}

export const all = (collection) => q.all.all(collection).map((r) => ({ id: r.id, ...JSON.parse(r.data) }))
export const get = (collection, id) => {
  const r = q.get.get(collection, id)
  return r ? JSON.parse(r.data) : null
}
export const set = (collection, id, data) => {
  q.set.run(collection, id, JSON.stringify(data), Date.now())
}
export const patch = (collection, id, data) => {
  const cur = get(collection, id)
  if (!cur) return false
  set(collection, id, { ...cur, ...data })
  return true
}
export const del = (collection, id) => {
  q.del.run(collection, id)
}
// Changes whenever any doc is written or deleted; the dashboard polls it to know when to refetch.
export const version = () => {
  const { v, n } = q.version.get()
  return `${v}-${n}`
}
export const transaction = (fn) => {
  db.exec("BEGIN IMMEDIATE")
  try {
    fn()
    db.exec("COMMIT")
  } catch (e) {
    db.exec("ROLLBACK")
    throw e
  }
}
