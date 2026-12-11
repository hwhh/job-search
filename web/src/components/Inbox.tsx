import { useState } from "react"
import { Plus, X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ConversationRow, ago } from "@/components/ConversationRow"
import { dayKey, shortDate } from "@/lib/dates"
import { eventTime } from "@/lib/agenda"
import type { BookedRow, Conversation, Graph } from "@/lib/graph"
import { companyKey } from "@/lib/mail"
import { Exists, createDoc, patchDoc, type Email, type Role } from "@/lib/store"
import { chip } from "@/lib/tone"

// Dismisses mail one by one so a stale id fails alone: the rest stay dismissed and the error names how many didn't.
async function dismiss(ids: string[]) {
  const done = await Promise.allSettled(ids.map((id) => patchDoc("emails", id, { dismissed: true })))
  const failed = done.filter((d) => d.status === "rejected").length
  if (failed) throw new Error(`${failed} of ${ids.length} emails couldn't be dismissed`)
}

// The pitches a "Not interested" dismisses: the row's open pitch emails, else its mail not on a card.
const pitchesOf = (c: Conversation, emails: Email[]) => c.pitchIds.length ? c.pitchIds : c.emailIds.filter((id) => !emails.find((e) => e.id === id)?.roleId)

// The Inbox tab: everything in your job mail that wants something from you, from the graph (jobs/graph.mjs):
// replies you owe, interviews booked with no card, cold pitches, and personal notices.
export function Inbox({ graph, roles, emails, onOpenRole }: { graph: Graph; roles: Role[]; emails: Email[]; onOpenRole: (id: string) => void }) {
  const [error, setError] = useState("")
  const [cold, setCold] = useState(false)
  const [personal, setPersonal] = useState(false)
  const act = (p: Promise<unknown>) => p.catch((e) => setError(e.message))
  const of = (turn: Conversation["turn"]) => graph.conversations.filter((c) => c.turn === turn)
  const [yours, pitches, notices] = [of("yours"), of("cold"), of("personal")]
  const groups = pitches.reduce<Conversation[][]>((out, c) => {
    const g = c.firm && out.find((x) => x[0].firm === c.firm)
    if (g) g.push(c)
    else out.push([c])
    return out
  }, [])
  return (
    <div className="mx-auto grid w-full max-w-3xl gap-4">
      {error && <p className="text-sm text-destructive">{error}</p>}
      <Card>
        <CardHeader><CardTitle>Your turn <Count n={yours.length} /></CardTitle><CardDescription>People waiting on a reply from you</CardDescription></CardHeader>
        <CardContent className="grid gap-1">
          {yours.length === 0 && <p className="text-sm text-muted-foreground">No one is waiting on you.</p>}
          {yours.map((c) => <ConversationRow key={c.key} c={c} role={roles.find((r) => r.id === c.roleId)} email={emails.find((e) => e.id === c.newest.id)} onOpenRole={onOpenRole} onError={setError} />)}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Booked, no card <Count n={graph.booked.length} /></CardTitle><CardDescription>Interviews coming up at companies that aren't on your board</CardDescription></CardHeader>
        <CardContent className="grid gap-1">
          {graph.booked.length === 0 && <p className="text-sm text-muted-foreground">Every booked interview has a card.</p>}
          {graph.booked.map((b) => <BookedItem key={b.key} b={b} roles={roles} />)}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Cold pitches <Count n={pitches.length} /></CardTitle>
          <CardDescription>Recruiters writing first. No reply seen from you.</CardDescription>
          {pitches.length > 0 && <Button size="xs" variant="ghost" className="w-fit text-muted-foreground" aria-expanded={cold} onClick={() => setCold((v) => !v)}>{cold ? "Hide" : `Show ${pitches.length}`}</Button>}
        </CardHeader>
        <CardContent className="grid gap-1">
          {pitches.length === 0 && <p className="text-sm text-muted-foreground">No cold pitches.</p>}
          {cold && groups.map((g) => (
            <div key={g[0].key} className={g.length > 1 ? "grid gap-0.5 rounded-lg border border-dashed p-1" : "grid"}>
              {g.length > 1 && (
                <div className="flex items-center gap-2 px-2 pt-1 text-xs text-muted-foreground">
                  <span className="font-medium">{g[0].firm}</span>{g.length} people
                  <Button size="xs" variant="ghost" className="ml-auto" onClick={() => act(dismiss(g.flatMap((c) => pitchesOf(c, emails))))}><X />Not interested in all</Button>
                </div>
              )}
              {g.map((c) => (
                <div key={c.key} className="grid gap-0.5 rounded-md px-2 py-1.5 hover:bg-muted/60">
                  <div className="flex items-baseline gap-2">
                    <span className="truncate text-sm font-medium">{c.name}</span>
                    {(c.company || c.firm) && <span className="truncate text-xs text-muted-foreground">{[c.company, c.firm].filter(Boolean).join(" · ")}</span>}
                    <span className="shrink-0 text-[11px] text-muted-foreground">No reply seen</span>
                    <span className="ml-auto shrink-0 text-[11px] tabular-nums text-muted-foreground">{ago(c.newest.received)}</span>
                    <Button size="xs" variant="ghost" className="shrink-0 text-muted-foreground" onClick={() => act(dismiss(pitchesOf(c, emails)))}><X />Not interested</Button>
                  </div>
                  <p className="line-clamp-1 text-xs text-muted-foreground">{c.newest.summary || c.newest.subject}</p>
                </div>
              ))}
            </div>
          ))}
        </CardContent>
      </Card>

      <div className="grid gap-1">
        <Button size="sm" variant="ghost" className="w-fit text-muted-foreground" aria-expanded={personal} onClick={() => setPersonal((v) => !v)}>{notices.length} personal</Button>
        {personal && (
          <Card>
            <CardContent className="grid gap-1">
              {notices.length === 0 && <p className="text-sm text-muted-foreground">No personal notices.</p>}
              {notices.map((c) => (
                <div key={c.key} className="flex items-baseline gap-2 rounded-md px-2 py-1.5 hover:bg-muted/60">
                  <span className="shrink-0 text-sm font-medium">{c.name}</span>
                  <span className="truncate text-xs text-muted-foreground">{c.newest.summary || c.newest.subject}</span>
                  <Button size="xs" variant="ghost" className="ml-auto shrink-0 text-muted-foreground" onClick={() => act(dismiss(c.emailIds))}>Handled</Button>
                </div>
              ))}
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  )
}

const Count = ({ n }: { n: number }) => <span className="tabular-nums text-muted-foreground">{n}</span>

// A booking at a company with no card. The card's id is the company and day, and the write is create-only, so a
// double click (or a card added since the page loaded) can't make a second card or overwrite one.
function BookedItem({ b, roles }: { b: BookedRow; roles: Role[] }) {
  const [state, setState] = useState<"idle" | "busy" | "exists" | string>("idle")
  const day = b.timed ? dayKey(new Date(b.start)) : b.start
  const id = `r-booked-${companyKey(b.company)}-${day}`
  const add = () => {
    if (state === "busy" || roles.some((r) => r.id === id)) return setState("exists")
    setState("busy")
    const now = Date.now()
    createDoc("roles", id, { company: b.company, title: "", stage: "screen", stageAt: now, updated: now, next: b.title, nextDate: day })
      .catch((e) => setState(e instanceof Exists ? "exists" : e.message))
  }
  return (
    <div className="flex items-baseline gap-2 rounded-md px-2 py-1.5 hover:bg-muted/60">
      <span className="truncate text-sm font-medium">{b.company}</span>
      <Badge variant="outline" className={chip("violet")}>{shortDate(day)}{b.timed ? ` ${eventTime(b.start)}` : b.time ? ` ${b.time}` : ""}</Badge>
      <span className="truncate text-xs text-muted-foreground">{b.title}</span>
      {state === "exists" && <span className="shrink-0 text-xs text-muted-foreground">Already on the board</span>}
      {state !== "idle" && state !== "busy" && state !== "exists" && <span className="shrink-0 text-xs text-destructive">{state}</span>}
      <Button size="xs" className="ml-auto shrink-0" disabled={state === "busy" || state === "exists"} onClick={add}><Plus />Add card</Button>
    </div>
  )
}
