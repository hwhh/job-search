// Scores suggestions against your CV and preferences (config.json "profile") with the configured model:
// a 1–10 fit and a one-line reason, written to the suggestion as `score` and `why`. A suggestion with a
// `why` is never sent again, so a re-poll only pays for new roles; one the model skipped or a failed call
// is retried next run. scan.mjs calls this with posting text; `npm run match` scores what is left.
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { pathToFileURL } from "node:url"
import * as db from "../server/db.mjs"
import { askJson, config, modelName } from "./llm.mjs"

const BATCH = 15
const PARALLEL = 4

// The CV's text (PDF read with macOS PDFKit, or a .txt), without email addresses or phone numbers.
export function cvText(file) {
  const path = file.replace(/^~(?=\/)/, homedir())
  const text = path.endsWith(".pdf")
    ? execFileSync("osascript", ["-l", "JavaScript", "-e", 'ObjC.import("PDFKit"); function run(a) { return $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(a[0])).string.js }', path], { encoding: "utf8" })
    : readFileSync(path, "utf8")
  return text.replace(/\S+@\S+/g, "").replace(/\+?\d[\d ().-]{8,}\d/g, "").trim()
}

const SPONSOR = { often: "often sponsors H-1B", check: "H-1B record unclear" }

const { preferences, sponsorship } = config.profile
const prompt = (cv, roles, texts) => `You match job postings to one candidate. Their CV:
<cv>
${cv}
</cv>
What they want: ${preferences}${sponsorship ? " They need H-1B visa sponsorship." : ""}

Score each role 1 to 10 for how well it fits this candidate and how likely they are to get an interview:
9-10 squarely what they want (level, domain, location, company); 7-8 a good fit with one gap; 5-6 plausible but off target;
1-4 wrong level, domain or location${sponsorship ? ", or the posting rules out visa sponsorship or needs citizenship or a clearance" : ""}.
Reply with ONLY a JSON array, one object per role, in the same order:
{"id": "<role id>", "score": <integer 1-10>, "why": "<one plain sentence, max 120 characters, giving the deciding reason>"}
Use only facts in the CV and the posting.

${roles.map((s) => `=== ROLE id=${s.id}
Company: ${s.company}${sponsorship && SPONSOR[s.sponsor] ? ` (${SPONSOR[s.sponsor]})` : ""}
Title: ${s.title}
Location: ${s.location}${texts.get(s.id) ? `\nPosting: ${texts.get(s.id)}` : ""}`).join("\n\n")}`

// texts: suggestion id -> plain posting text, when the source has one.
export async function matchSuggestions(texts = new Map()) {
  const todo = db.all("suggestions").filter((s) => typeof s.why !== "string")
  const result = { scored: 0, calls: 0, failed: 0 }
  if (todo.length === 0) return result
  if (!config.profile.cv) {
    console.error("match: no CV set; add it in the dashboard's Setup")
    return { ...result, failed: todo.length }
  }
  let cv
  try {
    cv = cvText(config.profile.cv)
  } catch (e) {
    console.error(`match: can't read the CV at ${config.profile.cv}; fix it in Setup (${e.message.split("\n")[0]})`)
    return { ...result, failed: todo.length }
  }
  const batches = []
  for (let i = 0; i < todo.length; i += BATCH) batches.push(todo.slice(i, i + BATCH))
  for (let i = 0; i < batches.length; i += PARALLEL) {
    await Promise.all(batches.slice(i, i + PARALLEL).map(async (batch) => {
      result.calls++
      let answers
      try {
        answers = await askJson("parse", prompt(cv, batch, texts))
      } catch (e) {
        console.error(`match: batch of ${batch.length} failed, retried next run: ${e.message}`)
        result.failed += batch.length
        return
      }
      const byId = new Map((Array.isArray(answers) ? answers : []).map((a) => [a?.id, a]))
      for (const s of batch) {
        const a = byId.get(s.id)
        if (!Number.isInteger(a?.score) || a.score < 1 || a.score > 10 || typeof a.why !== "string") { result.failed++; continue }
        db.patch("suggestions", s.id, { score: a.score, why: a.why.slice(0, 160), model: modelName("parse") })
        result.scored++
      }
    }))
  }
  return result
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const r = await matchSuggestions()
  console.log(`match: ${r.scored} roles scored in ${r.calls} model calls${r.failed ? `, ${r.failed} left for next run` : ""}`)
}
