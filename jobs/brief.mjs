// Which companies get an interview brief and when one is due, shared by the research job and the server.
import * as db from "../server/db.mjs"

export const slug = (company) => company.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
// The stages past Applied: recruiter screen onwards.
export const INTERVIEWING = ["screen", "loop", "final", "offer"]
// Missing, or older than refreshDays.
export const briefDue = (company, refreshDays) => {
  const brief = db.get("research", slug(company))
  return !brief || Date.now() - brief.researchedAt > refreshDays * 864e5
}
