// Tags each company once with a sector and stage from the model's general knowledge, written to the "companies"
// collection (id = companyKey(name)) so the Suggestions tab can filter and search by them. A company with a
// doc is never sent again; one the model skipped or answered with an unknown value is retried next run.
// scan.mjs calls this after matching; `npm run tags` tags what is left.
import { pathToFileURL } from "node:url"
import * as db from "../server/db.mjs"
import { companyKey } from "./keys.mjs"
import { askJson, config, modelName } from "./llm.mjs"

const BATCH = 40
export const SECTORS = ["AI lab", "AI product", "dev tools", "data/infra", "fintech", "trading", "other"]
export const STAGES = ["early-stage startup", "late-stage startup", "established"]

const prompt = (names) => `Classify each company by sector and stage, using your general knowledge. Reply with ONLY a JSON array, one object per company, in the same order:
{"name": "<company name exactly as given>", "sector": "<one of: ${SECTORS.join(", ")}>", "stage": "<one of: ${STAGES.join(", ")}>"}
Sectors: "AI lab" trains its own foundation models; "AI product" builds products on AI; "dev tools" sells developer tooling; "data/infra" sells data or cloud infrastructure; "fintech" is financial products or payments; "trading" is trading firms, market makers and hedge funds; "other" is anything else.
Stages: "early-stage startup" is seed to Series B or under about 300 people; "late-stage startup" is a later-stage private company; "established" is a public company, big tech, or a large trading firm or hedge fund.

${names.map((n) => `- ${n}`).join("\n")}`

export async function tagCompanies(names) {
  const known = new Set(db.all("companies").map((c) => c.id))
  const todo = [...new Map(names.map((n) => [companyKey(n), n])).entries()].filter(([key]) => key && !known.has(key)).map(([, n]) => n)
  const result = { tagged: 0, calls: 0, failed: 0 }
  for (let i = 0; i < todo.length; i += BATCH) {
    const batch = todo.slice(i, i + BATCH)
    result.calls++
    let answers
    try {
      answers = await askJson("parse", prompt(batch))
    } catch (e) {
      console.error(`tags: batch of ${batch.length} failed, retried next run: ${e.message}`)
      result.failed += batch.length
      continue
    }
    const list = Array.isArray(answers) ? answers : []
    const byKey = new Map(list.map((a) => [companyKey(a?.name), a]))
    // The model may reword a name ("Pine & Co" -> "Pine and Co"); an equal-length reply is in batch order, so fall back to position,
    // unless that answer names another company of this batch (reordered and reworded), which would store the wrong tags.
    const inOrder = list.length === batch.length
    const batchKeys = new Set(batch.map(companyKey))
    for (const [i, name] of batch.entries()) {
      const byPosition = inOrder && !batchKeys.has(companyKey(list[i]?.name)) ? list[i] : undefined
      const a = byKey.get(companyKey(name)) ?? byPosition
      if (!SECTORS.includes(a?.sector) || !STAGES.includes(a?.stage)) { result.failed++; continue }
      db.set("companies", companyKey(name), { name, sector: a.sector, stage: a.stage, model: modelName("parse") })
      result.tagged++
    }
  }
  return result
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const r = await tagCompanies(config.companies.map((c) => c.name))
  console.log(`tags: ${r.tagged} companies tagged in ${r.calls} model calls${r.failed ? `, ${r.failed} left for next run` : ""}`)
}
