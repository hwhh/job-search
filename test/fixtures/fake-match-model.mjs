// Stands in for the model CLI for match prompts: scores each role 7, except titles containing "Skipped",
// which it leaves out as a confused model would. Logs each prompt to calls.log in the test data folder.
import { appendFileSync } from "node:fs"
import { join } from "node:path"

let prompt = ""
for await (const chunk of process.stdin) prompt += chunk
appendFileSync(join(process.env.JOB_SEARCH_DATA, "calls.log"), JSON.stringify(prompt) + "\n")
const out = [...prompt.matchAll(/=== ROLE id=(\S+)\n[\s\S]*?\nTitle: (.*)\n/g)]
  .filter(([, , title]) => !title.includes("Skipped"))
  .map(([, id]) => ({ id, score: 7, why: "Backend platform role in New York." }))
console.log("```json\n" + JSON.stringify(out) + "\n```")
