// Runs whichever model CLI config.json names for a task ("parse" or "research"), feeding the prompt
// on stdin, and returns the JSON value found in its answer. Pick Claude or Codex in the dashboard's Setup.
import { spawn } from "node:child_process"
import { loadConfig } from "./config.mjs"

export const config = loadConfig()

export function runModel(task, prompt, { timeoutMs = 300_000 } = {}) {
  const [cmd, ...args] = config.llm[task]
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"], cwd: new URL("..", import.meta.url).pathname })
    let out = "", err = ""
    const timer = setTimeout(() => {
      child.kill("SIGTERM")
      reject(new Error(`${cmd} timed out after ${timeoutMs / 1000}s`))
    }, timeoutMs)
    child.stdout.on("data", (d) => (out += d))
    child.stderr.on("data", (d) => (err += d))
    child.on("error", (e) => {
      clearTimeout(timer)
      reject(e)
    })
    child.on("close", (code) => {
      clearTimeout(timer)
      if (code !== 0) return reject(new Error(`${cmd} exited ${code}: ${err.slice(-500)}`))
      resolve(out)
    })
    child.stdin.on("error", () => {}) // a CLI that exits before reading its prompt: the close handler reports its exit code
    child.stdin.end(prompt)
  })
}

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
