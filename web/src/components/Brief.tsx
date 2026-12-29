import { useState } from "react"
import { ExternalLink, RefreshCw } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { daysSince } from "@/lib/dates"
import { TOPICS } from "@/lib/readiness"
import { runJob, useDoc, type Research } from "@/lib/store"
import { chip } from "@/lib/tone"

export const slug = (company: string) => company.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
export const findBrief = (research: Research[], company: string) => research.find((r) => r.id === slug(company))
export const confidenceChip = (c: Research["confidence"]) => chip(c === "high" ? "emerald" : c === "medium" ? "sky" : "amber")
const topicName = new Map(TOPICS.map((t) => [t.id, t.name]))

// The server owns the queue, including work that started before the dialog opened.
export function ResearchButton({ company, hasBrief }: { company: string; hasBrief: boolean }) {
  const job = useDoc<{ status: "running" | "failed"; error?: string }>("researchStatus", slug(company))
  const [sending, setSending] = useState(false)
  const [error, setError] = useState("")
  const busy = sending || job?.status === "running"
  async function go() {
    setSending(true)
    setError("")
    try {
      await runJob("research", [company])
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start research.")
    } finally {
      setSending(false)
    }
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2" aria-live="polite">
      {busy && <span className="text-xs text-muted-foreground">Research queued or running…</span>}
      {!busy && (error || job?.error) && <span className="text-xs text-destructive">{error || job?.error}</span>}
      <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={go}><RefreshCw className={busy ? "animate-spin" : ""} />{hasBrief ? "Refresh" : "Research now"}</Button>
    </span>
  )
}

// What the company is and what its interview loop looks like, from the research job.
export function CompanyBrief({ company, brief }: { company: string; brief?: Research }) {
  if (!brief) return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed px-3 py-3 text-sm text-muted-foreground">
      Not researched yet.
      <ResearchButton company={company} hasBrief={false} />
    </div>
  )
  const r = brief
  return (
    <div className="grid gap-4 text-sm">
      {r.about && <p>{r.about}</p>}
      <div className="grid gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="font-semibold">Interview process</h4>
          <Badge variant="outline" className={confidenceChip(r.confidence)}>{r.confidence} confidence</Badge>
        </div>
        <p className="text-muted-foreground">{r.summary}</p>
      </div>
      <ol className="grid gap-2">
        {r.stages.map((s, i) => (
          <li key={i} className="grid grid-cols-[1.5rem_1fr]">
            <span className="tabular-nums text-muted-foreground">{i + 1}.</span>
            <span><span className="font-medium">{s.name}</span>{s.format && <span className="text-muted-foreground"> · {s.format}</span>}<br /><span className="text-muted-foreground">{s.focus}</span></span>
          </li>
        ))}
      </ol>
      {r.focusAreas.length > 0 && (
        <div className="grid gap-1">
          <h4 className="font-semibold">What to prepare</h4>
          <div className="flex flex-wrap gap-1">{r.focusAreas.map((t) => <Badge key={t} variant="outline">{topicName.get(t) ?? t}</Badge>)}</div>
        </div>
      )}
      {r.tips.length > 0 && (
        <div className="grid gap-1">
          <h4 className="font-semibold">Tips</h4>
          <ul className="grid list-disc gap-1 pl-5">{r.tips.map((t, i) => <li key={i}>{t}</li>)}</ul>
        </div>
      )}
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
        {r.sources.map((s) => <a key={s.url} href={s.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline underline-offset-2">{s.title}<ExternalLink className="size-3" /></a>)}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>Researched {daysSince(r.researchedAt) === 0 ? "today" : `${daysSince(r.researchedAt)} days ago`} by {r.model}. Check sources before relying on it.</span>
        <ResearchButton company={company} hasBrief />
      </div>
    </div>
  )
}
