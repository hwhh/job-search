import { ChevronRight, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { CardStage, ago, viaText } from "@/components/ConversationRow"
import { Count } from "@/components/Count"
import type { Conversation } from "@/lib/graph"
import { patchDoc, type Role } from "@/lib/store"

// Dismisses mail one by one so a stale id fails alone: the rest stay dismissed and the error names how many didn't.
async function dismiss(ids: string[]) {
  const done = await Promise.allSettled(ids.map((id) => patchDoc("emails", id, { dismissed: true })))
  const failed = done.filter((d) => d.status === "rejected").length
  if (failed) throw new Error(`${failed} of ${ids.length} emails couldn't be dismissed`)
}

// A list that waits behind its count until you open it; nothing at all when it's empty.
function Folded({ title, n, children }: { title: string; n: number; children: React.ReactNode }) {
  if (!n) return null
  return (
    <Card className="py-0">
      <details className="group">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-medium hover:bg-muted/60 [&::-webkit-details-marker]:hidden">
          <ChevronRight className="size-4 text-muted-foreground transition-transform group-open:rotate-90" />{title} <Count n={n} />
        </summary>
        <CardContent className="grid gap-1 pb-4">{children}</CardContent>
      </details>
    </Card>
  )
}

// Recruiters who wrote first and have no reply from you, grouped by recruiting firm.
export function Pitches({ pitches, roles, onOpenRole, onError }: { pitches: Conversation[]; roles: Role[]; onOpenRole: (id: string) => void; onError: (m: string) => void }) {
  const drop = (cs: Conversation[]) => dismiss(cs.flatMap((c) => c.dismissIds)).catch((e) => onError(e.message))
  const groups = pitches.reduce<Conversation[][]>((out, c) => {
    const g = c.firm && out.find((x) => x[0].firm === c.firm)
    if (g) g.push(c)
    else out.push([c])
    return out
  }, [])
  return (
    <Folded title="Cold pitches" n={pitches.length}>
      {groups.map((g) => (
        <div key={g[0].key} className={g.length > 1 ? "grid min-w-0 gap-0.5 rounded-lg border border-dashed p-1" : "grid min-w-0"}>
          {g.length > 1 && (
            <div className="flex items-center gap-2 px-2 pt-1 text-xs text-muted-foreground">
              <span className="font-medium">{g[0].via?.name ?? g[0].firm}</span>{g.length} people
              <Button size="xs" variant="ghost" className="ml-auto" onClick={() => drop(g)}><X />Not interested in all</Button>
            </div>
          )}
          {g.map((c) => <PitchRow key={c.key} c={c} role={roles.find((r) => r.id === c.board?.roleId)} onOpenRole={onOpenRole} onDismiss={() => drop([c])} />)}
        </div>
      ))}
    </Folded>
  )
}

// A recruiter who wrote first. A pitch at a company you have a card for says so, and the stage opens the card.
export function PitchRow({ c, role, onOpenRole, onDismiss }: { c: Conversation; role?: Role; onOpenRole: (id: string) => void; onDismiss: () => void }) {
  return (
    <div className="grid min-w-0 gap-0.5 rounded-md px-2 py-1.5 hover:bg-muted/60">
      <div className="flex min-w-0 items-baseline gap-2">
        <span className="truncate text-sm font-medium">{c.name}</span>
        {(c.company || c.via) && <span className="truncate text-xs text-muted-foreground">{[c.company, viaText(c)].filter(Boolean).join(" · ")}</span>}
        {c.board && <span className="shrink-0 text-[11px] text-muted-foreground">on your board</span>}
        <CardStage role={role} onOpen={onOpenRole} />
        <span className="ml-auto shrink-0 text-[11px] tabular-nums text-muted-foreground">{ago(c.newest.received)}</span>
        <Button size="xs" variant="ghost" className="shrink-0 text-muted-foreground" onClick={onDismiss}><X />Not interested</Button>
      </div>
      <p className="line-clamp-1 text-xs text-muted-foreground">{c.newest.summary || c.newest.subject}</p>
    </div>
  )
}

// LinkedIn notes that are personal, not about a job.
export function Notices({ notices, onError }: { notices: Conversation[]; onError: (m: string) => void }) {
  return (
    <Folded title="Personal" n={notices.length}>
      {notices.map((c) => (
        <div key={c.key} className="flex min-w-0 items-baseline gap-2 rounded-md px-2 py-1.5 hover:bg-muted/60">
          <span className="shrink-0 text-sm font-medium">{c.name}</span>
          <span className="truncate text-xs text-muted-foreground">{c.newest.summary || c.newest.subject}</span>
          <Button size="xs" variant="ghost" className="ml-auto shrink-0 text-muted-foreground" onClick={() => dismiss(c.dismissIds).catch((e) => onError(e.message))}>Handled</Button>
        </div>
      ))}
    </Folded>
  )
}
