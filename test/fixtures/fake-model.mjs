// Stands in for the model CLI named in config.json: answers parse prompts from canned classifications,
// keyed by email subject (emails.json, parse-answers.json). Emails it has no answer for are left out, as a confused
// model would. In an answer, "+3d" is the date three days from today ("+3dT11:00:00Z" adds a time) and "repeat:N" is N characters, so fixtures
// stay valid as time passes and can carry oversized fields. A batch holding the subject "Garbled model output" gets
// text that is not JSON. Each call is logged in model-calls.log of the data folder.
import { appendFileSync, readFileSync } from "node:fs"
import { join } from "node:path"

const read = (f) => JSON.parse(readFileSync(new URL(`./${f}`, import.meta.url)))
const answers = { ...read("emails.json").answers, ...read("parse-answers.json") }
const expand = (v) => {
  if (Array.isArray(v)) return v.map(expand)
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, expand(x)]))
  if (typeof v !== "string") return v
  const day = v.match(/^\+(\d+)d$/)
  if (day) return new Date(Date.now() + day[1] * 864e5).toISOString().slice(0, 10)
  const at = v.match(/^\+(\d+)d(T.*)$/) // "+3dT11:00:00Z": that day, at that time
  if (at) return `${new Date(Date.now() + at[1] * 864e5).toISOString().slice(0, 10)}${at[2]}`
  const n = v.match(/^repeat:(\d+)$/)
  return n ? "A".repeat(Number(n[1])) : v
}
let prompt = ""
for await (const chunk of process.stdin) prompt += chunk
const asked = [...prompt.matchAll(/=== EMAIL id=(\S+)[\s\S]*?\nSubject: (.*)\n/g)]
appendFileSync(join(process.env.JOB_SEARCH_DATA, "model-calls.log"), `${asked.length}\n`)
if (asked.some(([, , subject]) => subject === "Garbled model output")) {
  console.log("Sorry, I cannot do that.")
  process.exit(0)
}
const out = asked.filter(([, , subject]) => answers[subject]).map(([, id, subject]) => ({ id, ...expand(answers[subject]) }))
console.log("```json\n" + JSON.stringify(out) + "\n```")
