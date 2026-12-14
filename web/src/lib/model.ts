// Stage vocabulary, H-1B labels and the thresholds the Calendar rules use (lib/agenda.ts).
import type { Stage } from "./store"

export const STAGES: { key: Stage; label: string }[] = [
  { key: "shortlist", label: "Shortlist" },
  { key: "applied", label: "Applied" },
  { key: "screen", label: "Recruiter screen" },
  { key: "loop", label: "Interviews" },
  { key: "final", label: "Final round" },
  { key: "offer", label: "Offer" },
  { key: "closed", label: "Closed" },
]
export const stageLabel = (s: Stage) => STAGES.find((x) => x.key === s)?.label ?? s
export const ACTIVE: Stage[] = ["screen", "loop", "final", "offer"]
export const AWAITING: Stage[] = ["applied", "screen", "loop", "final"]
// Sources that come with someone to chase before a recruiter screen.
export const REFERRED = ["Referral", "Recruiter"]
export const SOURCES = ["Referral", "LinkedIn", "Career site", "Recruiter", "Direct"]

export const SPONSOR: Record<string, { label: string; tone: "good" | "check" }> = {
  often: { label: "Sponsors H-1B", tone: "good" },
  check: { label: "Check H-1B", tone: "check" },
}

export const FOLLOW_UP_DAYS = 7
// Past this, a silent application has gone cold: a nudge is noise (and backfilled cards can be months old).
export const COLD_DAYS = 30
export const STRONG_MATCH = 8

export const safeUrl = (u?: string) => (u && /^https:\/\//.test(u) ? u : undefined)

// Company tags written by jobs/tags.mjs (same allowlists), in the order the filter chips show them.
export const COMPANY_SECTORS = ["AI lab", "AI product", "dev tools", "data/infra", "fintech", "trading", "other"]
export const COMPANY_STAGES = ["early-stage startup", "late-stage startup", "established"]
