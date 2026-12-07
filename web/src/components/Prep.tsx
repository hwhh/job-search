import { ExternalLink, Target } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { daysSince } from "@/lib/dates"
import { AREAS, TOPICS, keyOf, problemUrl, total, type Progress, type Topic } from "@/lib/readiness"
import { saveDoc, type Research, type Role } from "@/lib/store"
import { ACTIVE } from "@/lib/model"
import { CompanyBrief, confidenceChip, findBrief } from "@/components/Brief"
import { AREA_TONE, TONE, chip, confidenceTone } from "@/lib/tone"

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
    const conf = prog.get(t.id)?.confidence ?? 0
    const by = need.get(t.id) ?? []
    return { t, conf, by, priority: (5 - conf) * (1 + by.length) }
  }).filter((x) => x.priority > 0).sort((a, b) => b.priority - a.priority)

  return (
    <div className="grid gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Brush up next</CardTitle>
          <CardDescription>Lowest confidence first, weighted by how many of your active interviews test it</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {ranked.slice(0, 6).map(({ t, conf, by }) => (
            <a key={t.id} href={`#topic-${t.id}`} className={`grid gap-1 rounded-lg border border-l-4 px-3 py-2 hover:bg-muted ${TONE[AREA_TONE[t.area]].edge.replace("border-t-", "border-l-")}`}>
              <span className="flex items-center gap-2 text-sm font-medium"><Target className="size-4 text-muted-foreground" />{t.name}</span>
              <span className="text-xs text-muted-foreground"><span className={`font-medium ${TONE[confidenceTone(conf)].text}`}>Confidence {conf}/5</span>{by.length ? ` · ${by.join(", ")}` : ""}</span>
            </a>
          ))}
          {ranked.length === 0 && <p className="text-sm text-muted-foreground">Every topic is at 5/5. Keep practising to stay sharp.</p>}
        </CardContent>
      </Card>

      <CompanyIntel roles={roles} research={research} />

      {AREAS.map((area) => (
        <Card key={area}>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><span className={`size-2.5 rounded-full ${TONE[AREA_TONE[area]].dot}`} />{area}</CardTitle>
            <CardDescription>Rate yourself 0 to 5 and tick items off as you practise</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2">
            {TOPICS.filter((t) => t.area === area).map((t) => <TopicRow key={t.id} topic={t} p={prog.get(t.id)} by={need.get(t.id) ?? []} />)}
          </CardContent>
        </Card>
      ))}
    </div>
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
    <details id={`topic-${t.id}`} className="group rounded-lg border">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 hover:bg-muted">
        <span className="min-w-0 flex-1 text-sm font-medium">{t.name}</span>
        {by.length > 0 && <Badge variant="outline" className={chip(AREA_TONE[t.area])}>{by.length === 1 ? by[0] : `${by.length} companies`}</Badge>}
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

// Briefs for roles that are actually interviewing. Any other role's brief is in its window on the board.
function CompanyIntel({ roles, research }: { roles: Role[]; research: Research[] }) {
  const companies = [...new Set(roles.filter((r) => ACTIVE.includes(r.stage)).map((r) => r.company))]
  return (
    <Card>
      <CardHeader>
        <CardTitle>Interview intel</CardTitle>
        <CardDescription>The loop at each company you're interviewing with, researched from public sources</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3 lg:grid-cols-2">
        {companies.length === 0 && <p className="text-sm text-muted-foreground lg:col-span-2">Shows up here once a role reaches recruiter screen. Until then, open any card on the Pipeline board to see that company's brief.</p>}
        {companies.map((c) => {
          const r = findBrief(research, c)
          return (
            <details key={c} className="rounded-lg border">
              <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-3 py-2 hover:bg-muted">
                <span className="text-sm font-medium">{c}</span>
                {r ? <><span className="text-sm text-muted-foreground">{r.stages.length} stages</span><Badge variant="outline" className={confidenceChip(r.confidence)}>{r.confidence} confidence</Badge></> : <span className="text-sm text-muted-foreground">not researched yet</span>}
              </summary>
              <div className="border-t px-3 py-3"><CompanyBrief company={c} brief={r} /></div>
            </details>
          )
        })}
      </CardContent>
    </Card>
  )
}
