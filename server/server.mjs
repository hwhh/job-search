// Local dashboard server: serves the built web app and a tiny JSON API over the SQLite doc store,
// and runs the background jobs on timers while it is up. Listens on 127.0.0.1 only and accepts
// writes only from its own origin.
import { execFile, spawn } from "node:child_process"
import { closeSync, createReadStream, existsSync, openSync, statSync } from "node:fs"
import { createServer } from "node:http"
import { extname, join, normalize } from "node:path"
import { promisify } from "node:util"
import { INTERVIEWING, briefDue, companyName, dueCompanies, roleTitle, slug } from "../jobs/brief.mjs"
import { configured, loadConfig } from "../jobs/config.mjs"
import { readGraph } from "../jobs/graph.mjs"
import * as db from "./db.mjs"
import { seedDemo } from "./demo.mjs"
import * as setup from "./setup.mjs"

// JOB_SEARCH_DATA is for tests only; a leftover one would quietly serve a different database.
if (process.env.JOB_SEARCH_DATA) throw new Error("JOB_SEARCH_DATA is set (tests only): unset it before npm start")
const PORT = Number(process.env.PORT ?? 4321)
const ORIGIN = `http://localhost:${PORT}`
const DIST = new URL("../web/dist/", import.meta.url).pathname
const READABLE = new Set(["roles", "suggestions", "meta", "emails", "research", "readiness", "companies", "events"])
const WRITABLE = new Set(["roles", "suggestions", "readiness", "emails"])
const JOBS = { scan: ["jobs/scan.mjs"], research: ["jobs/research.mjs"], sync: ["jobs/sync.mjs"], calendar: ["jobs/calendar.mjs"] }
const ROOT = new URL("..", import.meta.url).pathname
const running = new Set()
const researchQueue = new Map()
const researchStatus = new Map()
let researchVersion = 0
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".json": "application/json" }

const send = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" })
  res.end(JSON.stringify(body))
}

async function readJson(req) {
  let raw = ""
  for await (const chunk of req) raw += chunk
  const body = JSON.parse(raw || "{}")
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("body must be a JSON object")
  return body
}

const localHour = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}T${String(d.getHours()).padStart(2, "0")}`

async function api(req, res, parts) {
  const [collection, id] = parts
  // The hour is part of the version so Home's time-dependent answers refresh at least hourly with no write.
  if (collection === "version" && req.method === "GET") return send(res, 200, { version: `${db.version()}|${localHour()}|${researchVersion}` })
  if (collection === "researchStatus" && req.method === "GET") return send(res, 200, id ? researchStatus.get(id) ?? null : [...researchStatus.values()])
  if (collection === "graph") return req.method === "GET" ? send(res, 200, readGraph()) : send(res, 405, { error: "method not allowed" })
  if (collection === "run" && req.method === "POST") return runJob(req, res, id)
  if (collection === "reply" && req.method === "POST") return replyApi(req, res, id)
  if (collection === "setup") return setupApi(req, res, id)
  if (!READABLE.has(collection)) return send(res, 404, { error: "unknown collection" })
  if (req.method === "GET") return id ? send(res, 200, db.get(collection, id)) : send(res, 200, db.all(collection))

  // Writes: same-origin JSON only, so other sites open in the browser cannot change data.
  const origin = req.headers.origin
  if ((origin && origin !== ORIGIN) || !req.headers["content-type"]?.startsWith("application/json")) return send(res, 403, { error: "forbidden" })
  if (!WRITABLE.has(collection) || !id) return send(res, 405, { error: "not writable" })
  if (req.method === "DELETE") {
    db.del(collection, id)
    return send(res, 200, { ok: true })
  }
  const body = await readJson(req)
  const before = db.get(collection, id)
  // Create-only write: a stale "add" must not overwrite a doc that has appeared since the page loaded.
  if (req.method === "PUT" && req.headers["if-none-match"] === "*" && before) return send(res, 412, { error: "exists" })
  if (req.method === "PUT") db.set(collection, id, body)
  else if (req.method === "PATCH") {
    if (!db.patch(collection, id, body)) return send(res, 404, { error: "not found" })
  } else return send(res, 405, { error: "method not allowed" })
  if (collection === "roles") researchOnEntry(before, db.get("roles", id))
  send(res, 200, { ok: true })
}

// A card that moves past Applied (recruiter screen onwards) has its company researched at once, unless its brief
// is still fresh or already on its way. The timed research batch picks up any that fail.
function researchOnEntry(before, role) {
  if (!INTERVIEWING.includes(role.stage) || INTERVIEWING.includes(before?.stage)) return
  if (!companyName(role.company) || !configured()) return
  if (briefDue(role.company, loadConfig().research.refreshDays)) enqueueResearch({ company: role.company, title: roleTitle(role.title) })
}

// A single queue for all triggers. A manual refresh bypasses the cache, and a failed automatic
// run waits for the next daily scan instead of retrying on every mail or calendar sync.
function enqueueResearch({ company, title }, { manual = false, retry = false } = {}) {
  const id = slug(company)
  const previous = researchStatus.get(id)
  if (previous?.status === "running" || (previous && !manual && !retry)) return false
  researchStatus.set(id, { id, company, status: "running", at: Date.now() })
  researchVersion++
  researchQueue.set(id, { company, title, manual })
  nextResearch()
  return true
}

function nextResearch() {
  if (running.has("research") || !researchQueue.size) return
  const [id, { company, title, manual }] = researchQueue.entries().next().value
  researchQueue.delete(id)
  const finish = (code) => {
    if (code === 0) researchStatus.delete(id)
    else researchStatus.set(id, { id, company, status: "failed", error: "Research failed. Try again.", at: Date.now() })
    researchVersion++
    nextResearch()
  }
  if (!manual && !briefDue(company, loadConfig().research.refreshDays)) return finish(0)
  start("research", ["--one", company, title], finish)
}

function scheduleResearch(meetingsOnly = false) {
  const config = loadConfig()
  if (meetingsOnly && !(config.everyMinutes.research > 0)) return
  for (const target of dueCompanies(readGraph(), config.research, meetingsOnly)) {
    enqueueResearch(target, { retry: !meetingsOnly })
  }
  if (!meetingsOnly) db.set("meta", "jobs", { ...db.get("meta", "jobs"), research: Date.now() })
}

const runKey = (job, args = []) => [job, ...args.map(String)].join(" ")

// Starts a job in the background. Output goes to data/<job>.log. Only a timed run (no arguments) records its start
// time in meta/jobs, so researching one company does not put off the daily batch.
function start(job, args = [], finish) {
  const log = openSync(`${ROOT}data/${job}.log`, "a")
  const child = spawn(process.execPath, [...JOBS[job], ...args.map(String)], { cwd: ROOT, stdio: ["ignore", log, log] })
  closeSync(log)
  const key = job === "research" ? job : runKey(job, args)
  running.add(key)
  child.on("error", () => console.error(`Could not start ${job}`))
  child.on("close", (code) => {
    running.delete(key)
    finish?.(code)
    if (code === 0 && (job === "sync" || job === "calendar")) scheduleResearch(true)
  })
  if (!args.length) db.set("meta", "jobs", { ...db.get("meta", "jobs"), [job]: Date.now() })
}

// Setup wizard: GET its state; POST /api/setup/check runs one check, POST /api/setup saves config.json.
async function setupApi(req, res, action) {
  if (req.method === "GET" && !action) return send(res, 200, await setup.state())
  if (req.method !== "POST" || req.headers.origin !== ORIGIN) return send(res, 403, { error: "forbidden" })
  const body = await readJson(req)
  if (action === "check") return send(res, 200, await setup.check(body))
  if (action) return send(res, 404, { error: "unknown setup action" })
  setup.save(body)
  send(res, 200, { ok: true })
}

// "Research now" and "Sync mail" in the dashboard.
async function runJob(req, res, job) {
  if (req.headers.origin !== ORIGIN) return send(res, 403, { error: "forbidden" })
  if (!Object.hasOwn(JOBS, job ?? "")) return send(res, 404, { error: "unknown job" })
  if (!configured()) return send(res, 409, { error: "finish Setup first" })
  const args = (await readJson(req)).args ?? []
  if (job === "research") {
    if (!Array.isArray(args) || args.some((name) => !companyName(name))) return send(res, 400, { error: "Invalid company name" })
    if (!args.length) scheduleResearch()
    else {
      const { roles } = readGraph()
      const added = args.map((name) => {
        const company = companyName(name)
        const role = roles.find((r) => companyName(r.company) && slug(r.company) === slug(company))
        return enqueueResearch({ company, title: roleTitle(role?.title) }, { manual: true })
      })
      if (!added.some(Boolean)) return send(res, 409, { error: "Research is already running" })
    }
    return send(res, 202, { started: job })
  }
  if (running.has(runKey(job, args))) return send(res, 409, { error: `${runKey(job, args)} is already running` })
  start(job, args)
  send(res, 202, { started: job })
}

// "Draft reply" and "Copy and open reply in Mail": jobs/reply.mjs does the work, owns the Setup check and the
// timeouts, and fails with one stderr line, which the catch in createServer turns into a 400 the page shows.
async function replyApi(req, res, action) {
  if (req.headers.origin !== ORIGIN) return send(res, 403, { error: "forbidden" })
  if (action !== "draft" && action !== "open") return send(res, 404, { error: "unknown reply action" })
  const { emailId, hint } = await readJson(req)
  if (typeof emailId !== "string" || !emailId || (hint !== undefined && typeof hint !== "string")) return send(res, 400, { error: "emailId and hint must be strings" })
  const { stdout } = await promisify(execFile)(process.execPath, ["jobs/reply.mjs", action, emailId, ...(action === "draft" ? [hint ?? ""] : [])], { cwd: ROOT })
    .catch((e) => { throw new Error(e.stderr?.trim() || e.message) })
  send(res, 200, JSON.parse(stdout))
}

// Runs each job when its interval (config.json "everyMinutes"; 0 turns it off) has passed since it last started, so
// opening the dashboard after a while catches up at once. Nothing runs until Setup has saved config.json.
function tick(startup = false) {
  if (!configured()) return
  const config = loadConfig()
  const last = db.get("meta", "jobs") ?? {}
  for (const [job, minutes] of Object.entries(config.everyMinutes)) {
    if (!(minutes > 0)) continue // 0 turns a job off
    if (running.has(job)) continue
    const due = Date.now() - (last[job] ?? 0) >= minutes * 60_000
    if (job === "research" && (due || startup)) scheduleResearch(!due)
    else if (due) start(job)
  }
}

function serveStatic(req, res) {
  const path = normalize(decodeURIComponent(new URL(req.url, ORIGIN).pathname)).replace(/^(\.\.[/\\])+/, "")
  let file = join(DIST, path)
  if (!file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory()) file = join(DIST, "index.html")
  if (!existsSync(file)) {
    res.writeHead(500, { "content-type": "text/plain" })
    return res.end("Dashboard not built. Run: npm run build")
  }
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" })
  createReadStream(file).pipe(res)
}

createServer(async (req, res) => {
  const url = new URL(req.url, ORIGIN)
  if (!url.pathname.startsWith("/api/")) return serveStatic(req, res)
  try {
    await api(req, res, url.pathname.slice(5).split("/").filter(Boolean).map(decodeURIComponent))
  } catch (e) {
    send(res, 400, { error: e.message })
  }
}).listen(PORT, "127.0.0.1", () => {
  console.log(`Job search dashboard: ${ORIGIN}`)
  if (!configured() && seedDemo()) console.log("No config.json yet: showing demo data until you finish Setup in the dashboard")
  tick(true)
  setInterval(tick, 60_000)
})
