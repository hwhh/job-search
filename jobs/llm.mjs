// Runs whichever model CLI config.json names for a task ("parse" or "research"), feeding the prompt
// on stdin, and returns the JSON value found in its answer. Pick Claude or Codex in the dashboard's Setup.
import { spawn } from "node:child_process"
import { PROVIDERS, aiOf, loadConfig } from "./config.mjs"

export const config = loadConfig()

// Claude reports account and quota errors as plain text, sometimes even with exit status zero.
const unavailable = (text) => {
  const message = text.trim().replace(/^error:\s*/i, "")
  return /^you(?:'ve| have) hit your (?:\w+ ){0,3}limit\b/i.test(message)
    || /^(?:usage |rate |daily |weekly )?limit (?:reached|exceeded)|^rate[ _-]limit(?:ed|[ _-]error)?\b/i.test(message)
    || /^(?:not logged in|please (?:run )?\/login|authentication (?:failed|required)|invalid api key)/i.test(message)
    || /^(?:api error:\s*)?(?:401|403|429|50[234]|529)\b/i.test(message)
    || /^(?:service|model|claude) unavailable|^overloaded/i.test(message)
}

function runCommand([cmd, ...args], prompt, { timeoutMs = 300_000, checkAvailability = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"], cwd: new URL("..", import.meta.url).pathname })
    let out = "", err = ""
    const timer = setTimeout(() => {
      child.kill(checkAvailability ? "SIGKILL" : "SIGTERM")
      reject(Object.assign(new Error(`${cmd} timed out after ${timeoutMs / 1000}s`), { code: "ETIMEDOUT" }))
    }, timeoutMs)
    child.stdout.on("data", (d) => (out += d))
    child.stderr.on("data", (d) => (err += d))
    child.on("error", (e) => {
      clearTimeout(timer)
      reject(e)
    })
    child.on("close", (code) => {
      clearTimeout(timer)
      const silentFailure = code === 1 && !out.trim() && !err.trim()
      if (checkAvailability && (silentFailure || [out, err].some(unavailable))) {
        return reject(Object.assign(new Error("Claude unavailable"), { code: "UNAVAILABLE" }))
      }
      if (code !== 0) return reject(new Error(`${cmd} exited ${code}: ${err.slice(-500)}`))
      resolve(out)
    })
    child.stdin.on("error", () => {}) // a CLI that exits before reading its prompt: the close handler reports its exit code
    child.stdin.end(prompt)
  })
}

export const runModel = (task, prompt, opts) => runCommand(config.llm[task], prompt, opts)

// Models wrap JSON in prose or code fences; take the outermost {...} or [...] and parse it.
export function extractJson(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/)
  const body = fenced ? fenced[1] : text
  const start = body.search(/[[{]/)
  const end = Math.max(body.lastIndexOf("}"), body.lastIndexOf("]"))
  if (start < 0 || end < start) throw new Error(`no JSON in model output: ${text.slice(0, 200)}`)
  return JSON.parse(body.slice(start, end + 1))
}

export const askJson = async (task, prompt, opts) => extractJson(await runModel(task, prompt, opts))

export const modelName = (task) => config.llm[task].slice(0, 4).join(" ")

export async function askResearch(prompt, opts) {
  let command = config.llm.research
  const claude = aiOf(command).provider === "claude"
  let answer
  try {
    answer = await runCommand(command, prompt, { ...opts, checkAvailability: claude })
  } catch (e) {
    if (!claude || !["ENOENT", "EACCES", "ETIMEDOUT", "UNAVAILABLE"].includes(e.code)) throw e
    console.log("research: Claude unavailable, trying Codex")
    command = PROVIDERS.codex().research
    answer = await runCommand(command, prompt, opts)
  }
  const { provider, model } = aiOf(command)
  return { result: extractJson(answer), model: model ? `${provider} ${model}` : provider }
}
