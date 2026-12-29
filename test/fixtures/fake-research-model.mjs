// Stands in for the research model CLI named in config.json: notes the company it was asked about in the file
// named by its argument, then answers with a small valid brief. "Failing Co" gets no answer, as when the model errors.
import { appendFileSync } from "node:fs"

let prompt = ""
for await (const chunk of process.stdin) prompt += chunk
if (process.argv[3]) appendFileSync(process.argv[3], prompt)
const company = prompt.match(/interview process at (.*?) for a "/)[1]
appendFileSync(process.argv[2], `${company}\n`)
if (company === "Failing Co") process.exit(1)
console.log(JSON.stringify({ about: `${company} makes things.`, summary: "Two rounds.", stages: [], sources: [], confidence: "low" }))
