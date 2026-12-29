// End to end through the real server and research job, on a throwaway copy of server/ and jobs/ (the server
// only ever serves the data folder beside it), with only the model CLI faked.
import assert from "node:assert/strict"
import { execFileSync, spawn } from "node:child_process"
import { once } from "node:events"
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, test } from "node:test"

const repo = (f) => new URL(`../${f}`, import.meta.url).pathname
let server, dir, asked
afterEach(async () => {
  if (server && server.exitCode === null) {
    server.kill()
    await once(server, "exit")
  }
  server = undefined
  rmSync(dir, { recursive: true, force: true })
})

async function freePort() {
  const s = createServer().listen(0, "127.0.0.1")
  await once(s, "listening")
  const { port } = s.address()
  s.close()
  return port
}

async function boot({ minutes = 0, seed = [], calendar } = {}) {
  dir = mkdtempSync(join(tmpdir(), "job-search-test-"))
  asked = join(dir, "asked.txt")
  for (const f of ["server", "jobs", "config.example.json"]) cpSync(repo(f), join(dir, f), { recursive: true })
  writeFileSync(asked, "")
  const reader = [process.execPath, "-e", `console.log(JSON.stringify({ events: ${JSON.stringify(calendar ?? [])}, failed: [], errors: [] }))`]
  writeFileSync(join(dir, "config.json"), JSON.stringify({
    profile: { places: ["New York"], cv: "Confidential" },
    llm: {
      parse: [process.execPath, "-e", 'process.env.JOB_SEARCH_DATA = process.argv[1]; import(process.argv[2])', dir, repo("test/fixtures/fake-model.mjs")],
      research: [process.execPath, repo("test/fixtures/fake-research-model.mjs"), asked, join(dir, "prompts")],
    },
    mail: { ...JSON.parse(readFileSync(join(dir, "config.example.json"))).mail, reader: [process.execPath, repo("test/fixtures/fake-mail.mjs")] },
    calendar: { reader, pastDays: 30, aheadDays: 60 },
    everyMinutes: { scan: 0, sync: 0, research: minutes, calendar: 0 },
  }))
  const port = await freePort()
  const { JOB_SEARCH_DATA: _, ...env } = process.env
  if (seed.length) {
    execFileSync(process.execPath, ["--input-type=module", "-e",
      'import * as db from "./server/db.mjs"; for (const row of JSON.parse(process.argv[1])) db.set(...row)', JSON.stringify(seed)],
      { cwd: dir, env })
  }
  server = spawn(process.execPath, [join(dir, "server/server.mjs")], { env: { ...env, PORT: port }, stdio: ["ignore", "pipe", "inherit"] })
  await once(server.stdout, "data")
  const call = (method, path, body, headers) => fetch(`http://127.0.0.1:${port}/api/${path}`, { method, headers: { "content-type": "application/json", ...headers }, body })
  return {
    write: async (method, id, role) => (await call(method, `roles/${id}`, JSON.stringify(role))).status,
    create: async (id, role) => (await call("PUT", `roles/${id}`, JSON.stringify(role), { "if-none-match": "*" })).status,
    run: async (job, args = []) => (await call("POST", `run/${job}`, JSON.stringify({ args }), { origin: `http://localhost:${port}` })).status,
    read: async (path) => (await call("GET", path)).json(),
    get: async (id) => (await call("GET", `roles/${id}`)).json(),
    raw: async (method, id, body) => (await call(method, `roles/${id}`, body)).status,
    brief: (id) => until(`a brief for ${id}`, async () => (await call("GET", `research/${id}`)).json()),
    // The job's own log (data/research.log) says when a run ended without a brief.
    failed: (company) => until(`a failed run for ${company}`, () => existsSync(join(dir, "data/research.log")) && readFileSync(join(dir, "data/research.log"), "utf8").includes(`research: ${company} failed`)),
  }
}

async function until(what, check) {
  for (let i = 0; i < 200; i++) {
    const found = await check()
    if (found) return found
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error(`no ${what} after 10s`)
}

// Proves a card is researched when it moves past Applied and at no other time: not while it sits in Applied, not
// again while its brief is fresh or as it moves on through later stages, and not for a write the server rejects
// or a card with no usable company.
test("a card that moves past Applied has its company researched once", async () => {
  const api = await boot()
  assert.equal(await api.write("PUT", "a", { company: "Acme", title: "Staff Engineer", stage: "applied" }), 200)
  assert.equal(await api.write("PATCH", "a", { stage: "screen" }), 200)
  assert.equal((await api.brief("acme")).company, "Acme")

  // A failed run leaves no brief. Moving on to the next stage is not a new start: the daily batch retries it.
  assert.equal(await api.write("PUT", "g", { company: "Failing Co", title: "Engineer", stage: "screen" }), 200)
  await api.failed("Failing Co")
  assert.equal(await api.write("PUT", "b", { company: "Acme", title: "Engineer", stage: "final" }), 200) // brief is fresh
  assert.equal(await api.raw("PATCH", "a", '{"stage": "off'), 400) // malformed body
  assert.equal(await api.write("PATCH", "missing", { company: "Nowhere", stage: "screen" }), 404)
  assert.equal(await api.write("PUT", "c", { title: "No company", stage: "screen" }), 200)
  assert.equal(await api.write("PUT", "d", { company: 42, stage: "screen" }), 200)
  assert.equal(await api.write("PUT", "h", { company: " - ", stage: "screen" }), 200) // nothing to look up
  assert.equal(await api.write("PUT", "e", { company: "Beta", stage: "applied" }), 200)
  assert.equal(await api.write("PATCH", "e", { stage: "interviewing" }), 200) // not a stage
  assert.equal(await api.write("PATCH", "g", { stage: "loop" }), 200) // already interviewing

  // A create-only write (Inbox "Add card") never overwrites: 412 when the id exists, and the card is untouched.
  assert.equal(await api.create("n", { company: "New Co", stage: "applied" }), 200)
  assert.equal(await api.create("n", { company: "Other", stage: "shortlist" }), 412)
  assert.equal((await api.get("n")).company, "New Co")

  // A card added straight into a later stage counts too. It started last, so the runs above (if any) are done.
  assert.equal(await api.write("PUT", "f", { company: "Gamma Labs", title: "Engineer", stage: "offer" }), 200)
  await api.brief("gamma-labs")
  assert.deepEqual(readFileSync(asked, "utf8").split("\n").filter(Boolean).sort(), ["Acme", "Failing Co", "Gamma Labs"])
})

const future = (days) => new Date(Date.now() + days * 864e5).toISOString()
const booking = (company, days, extra = {}) => ["emails", company, {
  company, v: 2, type: "interview_booked", received: future(-1), at: future(days),
  subject: "Interview with private@example.com", from: "recruiter@example.com", ...extra,
}]

test("startup researches all confirmed companies before the capped stale-card batch", async () => {
  const companies = ["Acme", "Beta", "Cedar", "Delta", "Elm"]
  const api = await boot({ minutes: 1440, seed: [
    ...companies.map((company, i) => booking(company, 2 + i * 5)),
    booking("ACME", 3), booking("Fresh", 2), booking("Cancelled", 1, { cancelled: true }),
    booking("Proposed", 1, { type: "interview_request" }), booking("Past", -1),
    booking("invalid@example.com", 1), booking("Company\nprivate", 1),
    ["research", "fresh", { researchedAt: Date.now() }],
    ["research", "beta", { researchedAt: Date.now() - 22 * 864e5 }],
    ["roles", "a", { company: "Active", stage: "screen" }],
    ["roles", "p", { company: "Proposed", stage: "applied" }],
  ] })
  await api.brief("active")
  assert.deepEqual(readFileSync(asked, "utf8").trim().split("\n"), [...companies, "Active"])
  assert.ok((await api.read("meta/jobs")).research)
})

test("research accepts company punctuation", async () => {
  const api = await boot()
  assert.equal(await api.run("research", ["Yahoo!", "Orbit™", "Finch®"]), 202)
  await api.brief("finch")
  assert.deepEqual(readFileSync(asked, "utf8").trim().split("\n"), ["Yahoo!", "Orbit™", "Finch®"])
})

test("research rejects contact details, links and multiline input", async () => {
  const api = await boot()
  for (const name of ["x@example.com", "https://example.com", "example.com/jobs", "Orbit\nFinch"]) {
    assert.equal(await api.run("research", [name]), 400)
  }
})

test("only real interviews trigger research, including a named meeting without a saved card", async () => {
  const event = (company, title, days, extra = {}) => ["events", company, { title, company, start: future(days), ...extra }]
  const api = await boot({ minutes: 1440, seed: [
    event("Orbit", "Orbit mock interview", 1), event("Cedar", "Interview", 2, { cancelled: true }),
    event("Aspen", "Team lunch", 3), event("Finch", "Interview with Finch", 4),
  ] })
  await api.brief("finch")
  assert.equal(readFileSync(asked, "utf8"), "Finch\n")
})

test("recent daily scan still catches new bookings at startup and after calendar and mail imports", async () => {
  const last = Date.now()
  const api = await boot({ minutes: 1440, seed: [
    ["meta", "jobs", { research: last }], booking("Offline", 3),
    ["emails", "mail", {
      received: future(-1), from: "recruiter@larkspur.example", subject: "Interview confirmed with Larkspur Labs",
      status: "unparsed", body: "Private meeting details",
    }],
    ["roles", "b", { company: "Beta", stage: "applied" }],
  ], calendar: [{ title: "Beta interview", start: future(4), attendees: [], calendar: "Work" }] })
  await api.brief("offline")
  assert.equal(await api.run("calendar"), 202)
  await api.brief("beta")
  assert.equal(await api.run("sync"), 202)
  await api.brief("larkspur-labs")
  assert.equal((await api.read("meta/jobs")).research, last)
  assert.deepEqual(readFileSync(asked, "utf8").trim().split("\n"), ["Offline", "Beta", "Larkspur Labs"])
  const prompts = readFileSync(join(dir, "prompts"), "utf8")
  assert.match(prompts, /Larkspur Labs for a "Staff Engineer" role in New York/)
  assert.doesNotMatch(prompts, /private@example.com|Confidential|Private meeting details|Beta interview/)
})

test("disabled schedule, duplicate requests, bad arguments and manual failure leave the old brief intact", async () => {
  const old = { company: "Failing Co", summary: "Original", researchedAt: Date.now() }
  const api = await boot({ seed: [booking("Offline", 3), ["research", "failing-co", old]] })
  assert.equal(await api.run("research", ["x@example.com"]), 400)
  assert.equal(await api.run("research", ["Failing Co", "FAILING-CO"]), 202)
  const status = await until("failure", async () => {
    const current = await api.read("researchStatus/failing-co")
    return current?.status === "failed" && current
  })
  assert.ok(status.error)
  assert.deepEqual(await api.read("research/failing-co"), old)
  assert.equal(readFileSync(asked, "utf8"), "Failing Co\n")
  assert.equal(await api.run("research", ["Failing Co"]), 202)
  await until("retry", () => readFileSync(asked, "utf8") === "Failing Co\nFailing Co\n")
})

test("only unavailable Claude research falls back to restricted Codex, with the actual provider recorded", () => {
  dir = mkdtempSync(join(tmpdir(), "job-search-provider-"))
  const claude = join(dir, "claude"), codex = join(dir, "codex")
  const log = join(dir, "args")
  const env = { ...process.env, JOB_SEARCH_DATA: dir, PATH: dir }
  const script = (file, body) => writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 })
  const run = (company) => execFileSync(process.execPath, [repo("jobs/research.mjs"), company], { env, encoding: "utf8", stdio: "pipe" })
  writeFileSync(join(dir, "config.json"), JSON.stringify({ llm: { research: [claude] } }))
  script(codex, `printf '%s\\n' "$@" > "${log}"\nexec "${process.execPath}" "${repo("test/fixtures/fake-research-model.mjs")}" "${join(dir, "asked")}"`)
  run("Missing")
  script(claude, `echo "You've hit your monthly spend limit · raise it at clau.de/usage-credits" >&2\nexit 1`)
  run("Limited")
  script(claude, "exit 1")
  run("Silent")
  script(claude, "echo 'Not logged in · Please run /login'")
  run("Login")
  assert.throws(() => execFileSync(process.execPath, ["--input-type=module", "-e",
    'import { askJson } from "./jobs/llm.mjs"; await askJson("parse", "classify")'], { env, stdio: "pipe" }))
  script(claude, "echo 'not valid JSON'")
  assert.throws(() => run("Malformed"))
  assert.deepEqual(readFileSync(join(dir, "asked"), "utf8").trim().split("\n"), ["Missing", "Limited", "Silent", "Login"])
  const args = readFileSync(log, "utf8").split("\n")
  assert.ok(args.includes("--search") && args.includes("--ignore-user-config") && args.includes("read-only"))
  for (const off of ["shell_tool", "apps", "plugins", "view_image"]) assert.equal(args[args.indexOf(off) - 1], "--disable")
  const models = execFileSync(process.execPath, ["--input-type=module", "-e",
    'import * as db from "./server/db.mjs"; console.log(JSON.stringify(db.all("research").map((r) => r.model)))'], { env, encoding: "utf8" })
  assert.deepEqual(JSON.parse(models), ["codex", "codex", "codex", "codex"])
})
