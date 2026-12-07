// Researches a company and its interview process with the configured research model and web search.
// Writes research/<company-slug>. Usage: node jobs/research.mjs [company ...]
// With no args (the timer): companies you're interviewing with (recruiter screen onwards) whose brief is
// missing or stale. Anything else is researched on demand from the role window.
import * as db from "../server/db.mjs"
import { askJson, config, modelName } from "./llm.mjs"

export const TOPICS = ["arrays-hashing", "two-pointers", "sliding-window", "stack", "binary-search", "linked-list", "trees", "tries", "heap", "backtracking", "graphs", "dp", "intervals", "greedy", "bit-math", "practical-coding", "concurrency", "system-design", "infra-design", "ai-systems", "behavioral"]

export const slug = (company) => company.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")

const place = config.profile.places[0] || "the US"
const prompt = (company, title) => `You are researching the software engineering interview process at ${company} for a "${title || "Senior Software Engineer"}" role in ${place}, for a candidate preparing to interview.

Use web search. Prefer, in order: ${company}'s own careers pages and published interview guides, its engineering blog, then reputable public write-ups from the last three years. Do not log in to anything and do not use content behind a login. If sources disagree or are thin, say so in "confidence" and "summary". Never invent stages or questions.

Reply with ONLY a JSON object, no prose:
{
  "about": "2 sentences: what ${company} does and its products, its size and stage (public, late-stage private, etc.), and whether it has an engineering office in ${place}",
  "summary": "2-3 sentences: what the loop is like overall and what ${company} weighs most",
  "stages": [{"name": "e.g. Recruiter call", "format": "length, medium, who", "focus": "what is assessed"}],
  "focusAreas": [ up to 6 of exactly these ids, most important first: ${TOPICS.map((t) => `"${t}"`).join(", ")} ],
  "tips": ["up to 5 short, specific, actionable tips"],
  "sources": [{"title": "page title", "url": "https://..."}],
  "confidence": "high" | "medium" | "low"
}`

const valid = (r) => r && typeof r.summary === "string" && Array.isArray(r.stages) && Array.isArray(r.sources)

async function researchOne(company, title) {
  const r = await askJson("research", prompt(company, title), { timeoutMs: 600_000 })
  if (!valid(r)) throw new Error(`unexpected research shape for ${company}`)
  const clean = {
    company,
    about: String(r.about ?? ""),
    summary: r.summary,
    stages: r.stages.slice(0, 10).map((s) => ({ name: String(s.name ?? ""), format: String(s.format ?? ""), focus: String(s.focus ?? "") })),
    focusAreas: (r.focusAreas ?? []).filter((t) => TOPICS.includes(t)).slice(0, 6),
    tips: (r.tips ?? []).map(String).slice(0, 5),
    sources: r.sources.filter((s) => /^https:\/\//.test(s?.url ?? "")).slice(0, 8).map((s) => ({ title: String(s.title ?? s.url), url: s.url })),
    confidence: ["high", "medium", "low"].includes(r.confidence) ? r.confidence : "low",
    researchedAt: Date.now(),
    model: modelName("research"),
  }
  db.set("research", slug(company), clean)
  return clean
}

const asked = process.argv.slice(2)
const ACTIVE = ["screen", "loop", "final", "offer"]
const roles = db.all("roles")
const titles = new Map(roles.map((r) => [r.company, r.title]))
const interviewing = [...new Set(roles.filter((r) => ACTIVE.includes(r.stage)).map((r) => r.company))]
const stale = (c) => {
  const r = db.get("research", slug(c))
  return !r || Date.now() - r.researchedAt > config.research.refreshDays * 864e5
}
const todo = asked.length ? asked : interviewing.filter(stale).slice(0, config.research.maxPerRun)

for (const company of todo) {
  try {
    const r = await researchOne(company, titles.get(company))
    console.log(`research: ${company} done (${r.stages.length} stages, ${r.sources.length} sources, ${r.confidence} confidence)`)
  } catch (e) {
    console.error(`research: ${company} failed: ${e.message}`)
    process.exitCode = 1
  }
}
if (!todo.length) console.log("research: nothing to do")
