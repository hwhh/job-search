import { ExternalLink } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { daysSince } from "@/lib/dates"
import { TOPICS, keyOf, problemUrl, total, type Progress, type Topic } from "@/lib/readiness"
import { saveDoc, type Research, type Role } from "@/lib/store"
import { ACTIVE } from "@/lib/model"
import { findBrief } from "@/components/Brief"
import { AREA_TONE, chip, confidenceTone } from "@/lib/tone"

// Which companies you're interviewing with lean on each topic, from their research briefs.
function demand(roles: Role[], research: Research[]) {
  const companies = [...new Set(roles.filter((r) => ACTIVE.includes(r.stage)).map((r) => r.company))]
  const map = new Map<string, string[]>()
  for (const c of companies) for (const t of findBrief(research, c)?.focusAreas ?? []) map.set(t, [...(map.get(t) ?? []), c])
  return map
}

export function PrepView({ roles, research, progress }: { roles: Role[]; research: Research[]; progress: Progress[] }) {
  const prog = new Map(progress.map((p) => [p.id, p]))
  const need = demand(roles, research)
  const ranked = TOPICS.map((t) => {
    const by = need.get(t.id) ?? []
    return { t, by, priority: (5 - (prog.get(t.id)?.confidence ?? 0)) * (1 + by.length) }
  }).sort((a, b) => b.priority - a.priority)

  return (
    <Card>
      <CardHeader>
        <CardTitle>What to practise next</CardTitle>
        <CardDescription>Lowest confidence first, weighted by how many of your interviews test it. Each company's interview brief is on its card.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-2">
        {ranked.map(({ t, by }) => <TopicRow key={t.id} topic={t} p={prog.get(t.id)} by={by} />)}
      </CardContent>
    </Card>
  )
}

function TopicRow({ topic: t, p, by }: { topic: Topic; p?: Progress; by: string[] }) {
  const done = new Set(p?.done ?? [])
  const save = (patch: Partial<Progress>) => saveDoc("readiness", t.id, { ...p, ...patch, lastPracticed: Date.now() })
  const toggle = (key: string) => {
    const next = new Set(done)
    if (!next.delete(key)) next.add(key)
    save({ done: [...next] })
  }
  const n = total(t)
  const ticked = Array.from({ length: n }, (_, i) => keyOf(t, i)).filter((k) => done.has(k)).length

  return (
    <details className="rounded-lg border">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 hover:bg-muted">
        <span className="min-w-0 flex-1 text-sm font-medium">{t.name}</span>
        {by.length > 0 && <span className="text-xs text-muted-foreground" title={by.join(", ")}>{by.length === 1 ? by[0] : `${by.length} companies`}</span>}
        <Badge variant="outline" className={chip(AREA_TONE[t.area])}>{t.area}</Badge>
        <span className="text-xs tabular-nums text-muted-foreground">{ticked}/{n}</span>
        <span className="flex gap-0.5" onClick={(e) => e.preventDefault()}>
          {[0, 1, 2, 3, 4, 5].map((c) => (
            <button key={c} aria-label={`Confidence ${c}`} title={`Confidence ${c}`} onClick={() => save({ confidence: c })}
              className={`size-6 rounded text-xs tabular-nums ${(p?.confidence ?? 0) === c ? chip(confidenceTone(c)) + " font-semibold" : "text-muted-foreground hover:bg-background"}`}>{c}</button>
          ))}
        </span>
      </summary>
      <div className="grid gap-3 border-t px-3 py-3">
        <div className="flex flex-wrap gap-3 text-xs">
          {t.links.map((l) => <a key={l.url} href={l.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline underline-offset-2">{l.label}<ExternalLink className="size-3" /></a>)}
          {p?.lastPracticed && <span className="text-muted-foreground">Last practised {daysSince(p.lastPracticed) === 0 ? "today" : `${daysSince(p.lastPracticed)} days ago`}</span>}
        </div>
        <ul className="grid gap-1 sm:grid-cols-2">
          {Array.from({ length: n }, (_, i) => {
            const key = keyOf(t, i), prob = t.problems?.[i]
            return (
              <li key={key} className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="size-4 accent-primary" checked={done.has(key)} onChange={() => toggle(key)} aria-label={prob?.title ?? t.items![i]} />
                {prob ? (
                  <a href={problemUrl(prob.slug)} target="_blank" rel="noreferrer" className={`hover:underline ${done.has(key) ? "text-muted-foreground line-through" : ""}`}>{prob.title}</a>
                ) : (
                  <span className={done.has(key) ? "text-muted-foreground line-through" : ""}>{t.items![i]}</span>
                )}
                {prob && <span className="text-xs text-muted-foreground">{prob.level}</span>}
              </li>
            )
          })}
        </ul>
      </div>
    </details>
  )
}
