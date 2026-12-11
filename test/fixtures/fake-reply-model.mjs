// Stands in for the model CLI for reply prompts. Logs each prompt to calls.log in the data folder, then by the
// subject of the email to answer: "FAIL" exits non-zero with two stderr lines, "PROSE" answers with no JSON,
// "EMPTY" answers an empty text, anything else a short reply. With the argument "early" it exits at once, unread.
import { appendFileSync } from "node:fs"
import { join } from "node:path"

// The test data folder; under the real server (which refuses JOB_SEARCH_DATA) the checkout's data/.
const dir = process.env.JOB_SEARCH_DATA ?? new URL("../../data", import.meta.url).pathname

if (process.argv[2] === "early") process.exit(3)
let prompt = ""
for await (const chunk of process.stdin) prompt += chunk
appendFileSync(join(dir, "calls.log"), JSON.stringify(prompt) + "\n")
const subject = prompt.match(/=== EMAIL TO ANSWER\n[\s\S]*?\nSubject: (.*)/)?.[1] ?? ""
if (subject.includes("FAIL")) {
  console.error("model blew up\nsecond line of the stack")
  process.exit(2)
}
if (subject.includes("PROSE")) console.log("Sure, here you go.\nHope that helps.")
else console.log(JSON.stringify({ text: subject.includes("EMPTY") ? "" : "Thanks, [your name]" }))
