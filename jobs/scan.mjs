// Fetches open roles from companies' official public job boards (Greenhouse, Ashby, Lever), keeps engineering
// roles in your places (fit.mjs), and syncs them into the "suggestions" collection: new roles are added and
// scored against your CV by match.mjs, closed "new" ones removed, tracked/dismissed kept. A role already
// on a pipeline card is not suggested. A board that fails is skipped and named in meta/scan.errors.
import * as db from "../server/db.mjs"
import { BOARDS } from "./boards.mjs"
import { keep } from "./fit.mjs"
import { config } from "./llm.mjs"
import { sameCompany, titleKey } from "./keys.mjs"
import { matchSuggestions } from "./match.mjs"
import { tagCompanies } from "./tags.mjs"

const { companies } = config
const EXCERPT = 2500

const results = await Promise.allSettled(
  companies.map(async (c) => (await BOARDS[c.board](c.token)).filter(keep).map((j) => ({ ...j, id: `${c.token}-${j.id}`, company: c.name, sponsor: c.sponsor }))),
)
const jobs = results.flatMap((r) => (r.status === "fulfilled" ? r.value : []))
const failed = new Set(results.flatMap((r, i) => (r.status === "rejected" ? [companies[i].name] : [])))
const errors = results.flatMap((r, i) => (r.status === "rejected" ? [`${companies[i].name}: ${r.reason.message}`] : []))

const now = Date.now()
const seen = new Set(jobs.map((j) => j.id))
const existing = new Map(db.all("suggestions").map((s) => [s.id, s]))
const roles = db.all("roles")
const onBoard = (j) => roles.some((r) => r.suggestionId === j.id || (sameCompany(r.company, j.company) && titleKey(r.title) === titleKey(j.title)))
const texts = new Map(jobs.map((j) => [j.id, j.text.slice(0, EXCERPT)]))
let added = 0, removed = 0
db.transaction(() => {
  for (const j of jobs) {
    if (existing.has(j.id) || onBoard(j)) continue
    db.set("suggestions", j.id, { company: j.company, title: j.title.trim(), location: j.location.slice(0, 120), url: j.url, sponsor: j.sponsor, source: "career board", firstSeen: now, status: "new" })
    added++
  }
  // A board that failed this time keeps its roles; LinkedIn-email suggestions are the mail parser's.
  for (const s of existing.values()) {
    if (s.status === "new" && s.source === "career board" && !seen.has(s.id) && !failed.has(s.company)) { db.del("suggestions", s.id); removed++ }
  }
})
const match = await matchSuggestions(texts)
// Also companies that only the mail parser suggested (LinkedIn emails), so the sector and stage chips cover them.
const tags = await tagCompanies([...companies.map((c) => c.name), ...db.all("suggestions").map((s) => s.company)])
db.set("meta", "scan", { scannedAt: new Date(now).toISOString(), count: jobs.length, errors, match, tags })
console.log(`scan: ${jobs.length} roles on ${companies.length - failed.size}/${companies.length} boards, ${added} new, ${removed} closed removed; ${match.scored} scored in ${match.calls} model calls${match.failed ? `, ${match.failed} left for next run` : ""}; ${tags.tagged} companies tagged in ${tags.calls} model calls${tags.failed ? `, ${tags.failed} left for next run` : ""}${errors.length ? `; skipped: ${errors.join("; ")}` : ""}`)
