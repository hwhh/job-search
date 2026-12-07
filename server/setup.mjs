// The dashboard's Setup: reads what config.json holds, runs the checks behind each step (CV, Mail, model
// CLIs, job boards) and saves config.json. API keys are never stored: the model CLIs keep their own login.
import { execFile } from "node:child_process"
import { existsSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { promisify } from "node:util"
import { BOARDS } from "../jobs/boards.mjs"
import { configured, loadConfig, localConfig, localFile } from "../jobs/config.mjs"
import { cvText } from "../jobs/match.mjs"
import * as db from "./db.mjs"
import { clearDemo, demoCount } from "./demo.mjs"

const run = promisify(execFile)

// The command lines each model CLI runs headless with the prompt on stdin. `--setting-sources project`
// keeps your own Claude hooks out of these calls.
const PROVIDERS = {
  claude: (model) => {
    const base = ["claude", "-p", "--model", model || "haiku", "--output-format", "text"]
    const tail = ["--permission-mode", "dontAsk", "--setting-sources", "project"]
    return { parse: [...base, ...tail], research: [...base, "--allowedTools", "WebSearch,WebFetch", ...tail] }
  },
  codex: (model) => {
    const exec = ["exec", "--skip-git-repo-check", "--ephemeral", "-s", "read-only", ...(model ? ["-m", model] : []), "-"]
    return { parse: ["codex", ...exec], research: ["codex", "--search", ...exec] }
  },
}

const onPath = async (cmd) => {
  try {
    return (await run("/bin/sh", ["-c", `command -v ${cmd}`])).stdout.trim() || null
  } catch {
    return null
  }
}

const currentAi = (llm) => {
  const [provider, ...args] = llm.parse
  const flag = args.findIndex((a) => a === "--model" || a === "-m")
  return { provider, model: flag >= 0 ? args[flag + 1] : "" }
}

export async function state() {
  const c = loadConfig()
  return {
    configured: configured(),
    profile: c.profile,
    ai: currentAi(c.llm),
    found: { claude: await onPath("claude"), codex: await onPath("codex") },
    skipMailboxes: c.mail.skipMailboxes,
    companies: c.companies,
    linkedinEmails: db.all("emails").filter((e) => !e.demo && /linkedin\.com/i.test(e.from)).length,
    demo: demoCount(),
  }
}

// Lists Mail's enabled accounts and their folders. The first call makes macOS ask to let this app control Mail.
const LIST_MAIL = `function run() {
  return JSON.stringify(Application("Mail").accounts().filter((a) => a.enabled()).map((a) => ({ name: a.name(), mailboxes: a.mailboxes().map((b) => b.name()) })))
}`

async function checkMail() {
  if (process.platform !== "darwin") return { error: "Reading mail needs the Mac Mail app (macOS only)." }
  try {
    const { stdout } = await run("osascript", ["-l", "JavaScript", "-e", LIST_MAIL], { timeout: 120_000 })
    const accounts = JSON.parse(stdout)
    return accounts.length ? { accounts } : { error: "Mail has no enabled accounts. Add one in System Settings > Internet Accounts." }
  } catch (e) {
    if (/-1743|not authori[sz]ed/i.test(e.message)) return { error: "Not allowed to read Mail. In System Settings > Privacy & Security > Automation, let your terminal control Mail, then check again." }
    return { error: `Mail check failed: ${e.message.split("\n").slice(-2).join(" ").slice(0, 300)}` }
  }
}

function checkCv(path) {
  if (!path) return { error: "Enter the path to your CV (.pdf or .txt)." }
  if (!existsSync(path.replace(/^~(?=\/)/, homedir()))) return { error: "No file at that path." }
  try {
    const chars = cvText(path).length
    return chars > 200 ? { chars } : { error: "Could not read text from that file. Try a text-based PDF or a .txt." }
  } catch (e) {
    return { error: `Could not read the CV: ${e.message.slice(0, 200)}` }
  }
}

const TOKEN = /^[a-z0-9._-]+$/i
async function checkBoard(board, token) {
  if (!Object.hasOwn(BOARDS, board ?? "")) return { error: "Board must be greenhouse, ashby or lever." }
  if (!TOKEN.test(token ?? "")) return { error: "Token is the board's id from its URL, e.g. stripe in boards.greenhouse.io/stripe." }
  try {
    return { roles: (await BOARDS[board](token)).length }
  } catch (e) {
    return { error: `No ${board} board "${token}" (${e.message}).` }
  }
}

export function check(body) {
  if (body.kind === "mail") return checkMail()
  if (body.kind === "cv") return checkCv(String(body.path ?? "").trim())
  if (body.kind === "board") return checkBoard(body.board, String(body.token ?? "").trim())
  throw new Error("unknown check")
}

const strings = (v) => (Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean) : [])

// Writes config.json from the wizard. Keys the wizard doesn't own (everyMinutes, research…) are kept.
export function save(body) {
  const { profile = {}, ai = {}, skipMailboxes, companies, clearDemo: clear } = body
  if (!Object.hasOwn(PROVIDERS, ai.provider ?? "")) throw new Error("pick claude or codex")
  const list = Array.isArray(companies) ? companies : []
  if (list.some((c) => !c?.name || !Object.hasOwn(BOARDS, c.board ?? "") || !TOKEN.test(c.token ?? ""))) throw new Error("each company needs a name, board and token")
  const base = loadConfig()
  const next = {
    ...localConfig(),
    profile: {
      roles: String(profile.roles ?? "").trim(),
      preferences: String(profile.preferences ?? "").trim(),
      cv: String(profile.cv ?? "").trim(),
      places: strings(profile.places),
      remoteUS: !!profile.remoteUS,
      sponsorship: !!profile.sponsorship,
    },
    llm: PROVIDERS[ai.provider](String(ai.model ?? "").trim()),
    mail: { ...base.mail, skipMailboxes: strings(skipMailboxes) },
    companies: list.map(({ name, board, token, sponsor }) => ({ name: String(name).trim(), board, token, ...(sponsor ? { sponsor } : {}) })),
  }
  writeFileSync(localFile, JSON.stringify(next, null, 2) + "\n")
  if (clear) clearDemo()
}
