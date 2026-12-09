// Stands in for the research model CLI named in config.json: notes the company it was asked about in the file
// named by its argument, then answers with a small valid brief.
import { appendFileSync } from "node:fs"

let prompt = ""
for await (const chunk of process.stdin) prompt += chunk
const company = prompt.match(/interview process at (.*?) for a "/)[1]
appendFileSync(process.argv[2], `${company}\n`)
console.log(JSON.stringify({ about: `${company} makes things.`, summary: "Two rounds.", stages: [], sources: [], confidence: "low" }))
