// Stands in for the model CLI for tag prompts: tags every company "AI lab" / "early-stage startup", except
// "Badco", which it answers with an unknown sector as a confused model would, and rewords "&" to "and" in names. Logs each prompt to calls.log.
import { appendFileSync } from "node:fs"
import { join } from "node:path"

let prompt = ""
for await (const chunk of process.stdin) prompt += chunk
appendFileSync(join(process.env.JOB_SEARCH_DATA, "calls.log"), JSON.stringify(prompt) + "\n")
const out = [...prompt.matchAll(/^- (.*)$/gm)].map(([, name]) => ({ name: name.replace(" & ", " and "), sector: name === "Badco" ? "space" : "AI lab", stage: "early-stage startup" }))
console.log("```json\n" + JSON.stringify(out) + "\n```")
