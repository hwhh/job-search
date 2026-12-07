// Stands in for the model CLI named in config.json: answers parse prompts from canned classifications,
// keyed by email subject. Emails it has no answer for are left out, as a confused model would.
import { readFileSync } from "node:fs"

const answers = JSON.parse(readFileSync(new URL("./emails.json", import.meta.url))).answers
let prompt = ""
for await (const chunk of process.stdin) prompt += chunk
const out = [...prompt.matchAll(/=== EMAIL id=(\S+)[\s\S]*?\nSubject: (.*)\n/g)]
  .filter(([, , subject]) => answers[subject])
  .map(([, id, subject]) => ({ id, ...answers[subject] }))
console.log("```json\n" + JSON.stringify(out) + "\n```")
