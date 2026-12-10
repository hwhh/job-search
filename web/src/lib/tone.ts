// One colour vocabulary for the whole dashboard. Class names are written out in full so Tailwind finds them.
import type { EmailType, Stage } from "./store"

export type Tone = "slate" | "sky" | "blue" | "indigo" | "violet" | "amber" | "emerald" | "rose"

export const TONE: Record<Tone, { chip: string; dot: string; edge: string; soft: string; text: string }> = {
  slate: { chip: "bg-slate-100 text-slate-700 dark:bg-slate-400/15 dark:text-slate-300", dot: "bg-slate-400", edge: "border-t-slate-400", soft: "bg-slate-50 dark:bg-slate-400/5", text: "text-slate-600 dark:text-slate-300" },
  sky: { chip: "bg-sky-100 text-sky-800 dark:bg-sky-400/15 dark:text-sky-300", dot: "bg-sky-500", edge: "border-t-sky-500", soft: "bg-sky-50 dark:bg-sky-400/5", text: "text-sky-700 dark:text-sky-300" },
  blue: { chip: "bg-blue-100 text-blue-800 dark:bg-blue-400/15 dark:text-blue-300", dot: "bg-blue-500", edge: "border-t-blue-500", soft: "bg-blue-50 dark:bg-blue-400/5", text: "text-blue-700 dark:text-blue-300" },
  indigo: { chip: "bg-indigo-100 text-indigo-800 dark:bg-indigo-400/15 dark:text-indigo-300", dot: "bg-indigo-500", edge: "border-t-indigo-500", soft: "bg-indigo-50 dark:bg-indigo-400/5", text: "text-indigo-700 dark:text-indigo-300" },
  violet: { chip: "bg-violet-100 text-violet-800 dark:bg-violet-400/15 dark:text-violet-300", dot: "bg-violet-500", edge: "border-t-violet-500", soft: "bg-violet-50 dark:bg-violet-400/5", text: "text-violet-700 dark:text-violet-300" },
  amber: { chip: "bg-amber-100 text-amber-800 dark:bg-amber-400/15 dark:text-amber-300", dot: "bg-amber-500", edge: "border-t-amber-500", soft: "bg-amber-50 dark:bg-amber-400/5", text: "text-amber-700 dark:text-amber-300" },
  emerald: { chip: "bg-emerald-100 text-emerald-800 dark:bg-emerald-400/15 dark:text-emerald-300", dot: "bg-emerald-500", edge: "border-t-emerald-500", soft: "bg-emerald-50 dark:bg-emerald-400/5", text: "text-emerald-700 dark:text-emerald-300" },
  rose: { chip: "bg-rose-100 text-rose-800 dark:bg-rose-400/15 dark:text-rose-300", dot: "bg-rose-500", edge: "border-t-rose-500", soft: "bg-rose-50 dark:bg-rose-400/5", text: "text-rose-700 dark:text-rose-300" },
}

// Stages run cool to warm to green as a process gets closer to an offer.
export const STAGE_TONE: Record<Stage, Tone> = { shortlist: "slate", applied: "sky", screen: "blue", loop: "violet", final: "amber", offer: "emerald", closed: "slate" }

export const EMAIL_TONE: Record<EmailType, Tone> = {
  job_alert: "slate", lead: "blue", application: "sky", interview_request: "violet", interview_booked: "violet", interview_cancelled: "slate",
  assessment: "amber", rejection: "rose", offer: "emerald", recruiter_message: "blue", not_job: "slate",
}

export const AREA_TONE: Record<string, Tone> = { Coding: "blue", "System design": "violet", Behavioral: "amber" }

// Confidence 0-5: red when shaky, green when solid.
export const confidenceTone = (c: number): Tone => (c <= 1 ? "rose" : c <= 3 ? "amber" : "emerald")

export const chip = (t: Tone) => `border-transparent ${TONE[t].chip}`
