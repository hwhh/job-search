// Which companies get an interview brief and when one is due, shared by the research job and the server.
import * as db from "../server/db.mjs"

export const slug = (company) => company.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
// The stages past Applied: recruiter screen onwards.
export const INTERVIEWING = ["screen", "loop", "final", "offer"]
// Missing, or older than refreshDays.
export const briefDue = (company, refreshDays) => {
  const brief = db.get("research", slug(company))
  return !Number.isFinite(brief?.researchedAt) || Date.now() - brief.researchedAt > refreshDays * 864e5
}

// Only short names and role titles go to the model, never a meeting title, address, link or mail body.
const label = (s) => typeof s === "string" && /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} .,&'’+()#!™®©\/-]{0,119}$/u.test(s.trim()) ? s.trim() : ""
export const companyName = (name) => label(name) && !name.includes("/") && slug(name) ? name.trim() : ""
export const roleTitle = (title) => label(title)

// Bookings are already ordered by the graph. Keep the first role for each company and reserve
// the configured batch limit for the extra, stage-based refreshes.
export function dueCompanies({ meetings, roles }, { refreshDays, maxPerRun }, meetingsOnly = false) {
  const byId = new Map(roles.map((r) => [r.id, r]))
  const due = new Map()
  const add = (name, title) => {
    const company = companyName(name)
    if (!company || due.has(slug(company)) || !briefDue(company, refreshDays)) return
    due.set(slug(company), { company, title: roleTitle(title) })
  }
  for (const m of meetings) add(m.company, byId.get(m.roleId)?.title)
  if (!meetingsOnly) {
    // A proposal can project an Applied card to Screen. Keep the original stage trigger
    // for cards without a confirmed booking, and exclude cards the graph has closed.
    const limit = due.size + maxPerRun
    for (const role of roles) {
      if (due.size >= limit) break
      if (role.automatic || !INTERVIEWING.includes(role.stage)) continue
      if (INTERVIEWING.includes(db.get("roles", role.id)?.stage)) add(role.company, role.title)
    }
  }
  return [...due.values()]
}
