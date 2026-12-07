// Stands in for the model CLI for tag prompts: tags every company "AI lab" / "early-stage startup", except
// "Badco", which it answers with an unknown sector as a confused model would, and rewords "&" to "and" in names, tags "Pine" as fintech, and answers in reverse order when FAKE_REVERSE is set. Logs each prompt to calls.log.
import { appendFileSync } from "node:fs"
import { join } from "node:path"

let prompt = ""
for await (const chunk of process.stdin) prompt += chunk
appendFileSync(join(process.env.JOB_SEARCH_DATA, "calls.log"), JSON.stringify(prompt) + "\n")
let out = [...prompt.matchAll(/^- (.*)$/gm)].map(([, name]) => ({ name: name.replace(" & ", " and "), sector: name === "Badco" ? "space" : name.startsWith("Pine") ? "fintech" : "AI lab", stage: "early-stage startup" }))
if (process.env.FAKE_REVERSE) out = out.reverse()
console.log("```json\n" + JSON.stringify(out) + "\n```")
