// End to end through the real server and research job, on a throwaway copy of server/ and jobs/ (the server
// only ever serves the data folder beside it), with only the model CLI faked.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, test } from "node:test"

const repo = (f) => new URL(`../${f}`, import.meta.url).pathname
const dir = mkdtempSync(join(tmpdir(), "job-search-test-"))
const asked = join(dir, "asked.txt")
let server
after(() => {
  server?.kill()
  rmSync(dir, { recursive: true, force: true })
})

async function freePort() {
  const s = createServer().listen(0, "127.0.0.1")
  await once(s, "listening")
  const { port } = s.address()
  s.close()
  return port
}

async function boot() {
  for (const f of ["server", "jobs", "config.example.json"]) cpSync(repo(f), join(dir, f), { recursive: true })
  writeFileSync(asked, "")
  writeFileSync(join(dir, "config.json"), JSON.stringify({ llm: { research: [process.execPath, repo("test/fixtures/fake-research-model.mjs"), asked] }, everyMinutes: { scan: 0, sync: 0, research: 0, calendar: 0 } }))
  const port = await freePort()
  const { JOB_SEARCH_DATA: _, ...env } = process.env
  server = spawn(process.execPath, [join(dir, "server/server.mjs")], { env: { ...env, PORT: port }, stdio: ["ignore", "pipe", "inherit"] })
  await once(server.stdout, "data")
  const call = (method, path, body) => fetch(`http://127.0.0.1:${port}/api/${path}`, { method, headers: { "content-type": "application/json" }, body })
  return {
    write: async (method, id, role) => (await call(method, `roles/${id}`, JSON.stringify(role))).status,
    raw: async (method, id, body) => (await call(method, `roles/${id}`, body)).status,
    brief: async (id) => {
      for (let i = 0; i < 200; i++) {
        const brief = await (await call("GET", `research/${id}`)).json()
        if (brief) return brief
        await new Promise((r) => setTimeout(r, 50))
      }
      throw new Error(`no brief for ${id} after 10s`)
    },
  }
}

// Proves a card is researched when it moves past Applied and at no other time: not while it sits in Applied, not
// again while its brief is fresh, and not for a write the server rejects or a card with no usable company.
test("a card that moves past Applied has its company researched once", async () => {
  const api = await boot()
  assert.equal(await api.write("PUT", "a", { company: "Acme", title: "Staff Engineer", stage: "applied" }), 200)
  assert.equal(await api.write("PATCH", "a", { stage: "screen" }), 200)
  assert.equal((await api.brief("acme")).company, "Acme")

  assert.equal(await api.write("PATCH", "a", { stage: "loop" }), 200) // already interviewing
  assert.equal(await api.write("PUT", "b", { company: "Acme", title: "Engineer", stage: "final" }), 200) // brief is fresh
  assert.equal(await api.raw("PATCH", "a", '{"stage": "off'), 400) // malformed body
  assert.equal(await api.write("PATCH", "missing", { company: "Nowhere", stage: "screen" }), 404)
  assert.equal(await api.write("PUT", "c", { title: "No company", stage: "screen" }), 200)
  assert.equal(await api.write("PUT", "d", { company: 42, stage: "screen" }), 200)
  assert.equal(await api.write("PUT", "e", { company: "Beta", stage: "applied" }), 200)
  assert.equal(await api.write("PATCH", "e", { stage: "interviewing" }), 200) // not a stage

  // A card added straight into a later stage counts too. It started last, so the runs above (if any) are done.
  assert.equal(await api.write("PUT", "f", { company: "Gamma Labs", title: "Engineer", stage: "offer" }), 200)
  await api.brief("gamma-labs")
  assert.deepEqual(readFileSync(asked, "utf8").trim().split("\n").sort(), ["Acme", "Gamma Labs"])
})
