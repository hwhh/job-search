import { useState } from "react"
import { CalendarClock, Plus } from "lucide-react"
import { AddCard } from "@/components/AddCard"
import { Button } from "@/components/ui/button"
import { Count } from "@/components/Count"
import type { CompanyStatus, Graph } from "@/lib/graph"
import { daysSince, daysUntil, relDays, shortDate } from "@/lib/dates"
import { companyKey } from "@/lib/mail"
import { STAGES } from "@/lib/model"
import { patchDoc, type Role, type Stage } from "@/lib/store"
import { STAGE_TONE, TONE } from "@/lib/tone"

const PAGE = 10

// Cards with a dated next step come first (soonest first); the rest are newest-in-stage first.
const byUrgency = (a: Role, b: Role) => (a.nextDate || "9").localeCompare(b.nextDate || "9") || (b.stageAt ?? 0) - (a.stageAt ?? 0)

// Kanban board: one column per stage, showing the first 10 cards. Drag a card to move it; click it for details
// and the company brief (and to move it on touch screens).
export function PipelineBoard({ roles, graph, onOpenRole, onAdd }: { roles: Role[]; graph: Graph; onOpenRole: (id: string) => void; onAdd: () => void }) {
  const [showClosed, setShowClosed] = useState(false)
  const [over, setOver] = useState<Stage | null>(null)
  const [error, setError] = useState("")
  const [shown, setShown] = useState<Partial<Record<Stage, number>>>({})
  const columns = STAGES.filter((s) => showClosed || s.key !== "closed").map((s) => ({ ...s, cards: roles.filter((r) => r.stage === s.key).sort(byUrgency) }))

  const move = (id: string, stage: Stage) => {
    const role = roles.find((r) => r.id === id)
    if (!role || role.stage === stage) return
    patchDoc("roles", id, { stage, stageAt: Date.now(), updated: Date.now() }).catch((e) => setError(e.message))
  }

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={() => setShowClosed((v) => !v)}>{showClosed ? "Hide closed" : `Show closed (${roles.filter((r) => r.stage === "closed").length})`}</Button>
        <Button size="sm" onClick={onAdd}><Plus />Add role</Button>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {/* An empty stage keeps a narrow column to drop on. */}
      <div className="grid gap-3 overflow-x-auto pb-2" style={{ gridTemplateColumns: columns.map((s) => (s.cards.length ? "minmax(12rem, 1fr)" : "9rem")).join(" ") }}>
        {columns.map((s) => {
          const tone = TONE[STAGE_TONE[s.key]]
          const { cards } = s
          const limit = shown[s.key] ?? PAGE
          return (
            <section
              key={s.key}
              aria-label={s.label}
              onDragOver={(e) => { e.preventDefault(); setOver(s.key) }}
              onDragLeave={() => setOver((o) => (o === s.key ? null : o))}
              onDrop={(e) => { e.preventDefault(); setOver(null); move(e.dataTransfer.getData("text/plain"), s.key) }}
              className={`flex min-h-64 flex-col gap-2 rounded-xl border border-t-4 p-2 transition-colors ${tone.edge} ${over === s.key ? tone.soft + " ring-2 ring-ring/40" : "bg-muted/40"}`}
            >
              <header className="flex items-center gap-2 px-1 pt-1">
                <span className={`size-2 rounded-full ${tone.dot}`} />
                <h3 className="text-sm font-semibold">{s.label}</h3>
                <span className="ml-auto rounded-full bg-background px-2 text-xs tabular-nums text-muted-foreground">{cards.length}</span>
              </header>
              {cards.slice(0, limit).map((r) => <RoleCard key={r.id} role={r} waiting={graph.conversations.filter((c) => c.turn === "yours" && c.board?.roleId === r.id).map((c) => c.name)} onOpen={() => onOpenRole(r.id)} />)}
              {cards.length > limit && <Button variant="ghost" size="sm" onClick={() => setShown((m) => ({ ...m, [s.key]: limit + PAGE }))}>{cards.length - limit <= PAGE ? `Show ${cards.length - limit} more` : `Show ${PAGE} more · ${cards.length - limit} hidden`}</Button>}
              {cards.length === 0 && <p className="px-1 py-4 text-center text-xs text-muted-foreground">Drop here</p>}
            </section>
          )
        })}
      </div>
      <OffBoard graph={graph} roles={roles} />
    </div>
  )
}

const OFF_BOARD: Partial<Record<CompanyStatus, { label: string; stage: Stage }>> = {
  offer: { label: "Offer", stage: "offer" },
  in_process: { label: "In process", stage: "screen" },
  applied: { label: "Applied", stage: "applied" },
  lead: { label: "Lead", stage: "shortlist" },
}

// Companies in your mail and calendar with no card, so the board misses nothing. A cold pitch waits on Home instead.
function OffBoard({ graph, roles }: { graph: Graph; roles: Role[] }) {
  const cold = new Set(graph.conversations.filter((c) => c.turn === "cold").map((c) => companyKey(c.company)))
  const rows = graph.status.filter((s) => !s.roleIds.length && OFF_BOARD[s.status] && !(s.status === "lead" && cold.has(companyKey(s.name))))
  if (!rows.length) return null
  return (
    <section aria-label="Not on your board" className="grid gap-1 rounded-xl border p-4">
      <h3 className="px-2 text-sm font-semibold">Not on your board <Count n={rows.length} /></h3>
      <p className="px-2 pb-1 text-xs text-muted-foreground">Companies in your mail or calendar with no card</p>
      <div className="grid gap-x-6 sm:grid-cols-2">
        {rows.map((s) => {
          const { label, stage } = OFF_BOARD[s.status]!
          return (
            <div key={s.key} className="flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted/60">
              <span className="shrink-0 text-sm font-medium">{s.name}</span>
              <span className={`shrink-0 rounded-full px-1.5 text-[11px] font-medium ${TONE[STAGE_TONE[stage]].chip}`}>{label}</span>
              <span className="mr-auto truncate text-xs text-muted-foreground">{[...(s.people ?? []).map((p) => p.name), ...s.titles].join(" · ")}</span>
              <AddCard company={s.name} title={s.titles[0]} stage={stage} booking={graph.booked.find((b) => companyKey(b.company) === companyKey(s.name))} roles={roles} />
            </div>
          )
        })}
      </div>
    </section>
  )
}

function RoleCard({ role: r, waiting, onOpen }: { role: Role; waiting: string[]; onOpen: () => void }) {
  const d = r.nextDate ? daysUntil(r.nextDate) : null
  const dateTone = d === null ? "" : d < 0 ? "text-destructive" : d <= 2 ? TONE.amber.text : "text-muted-foreground"
  const quiet = r.stageAt ? daysSince(r.stageAt) : null
  return (
    <button
      draggable
      onDragStart={(e) => { e.dataTransfer.setData("text/plain", r.id); e.dataTransfer.effectAllowed = "move" }}
      onClick={onOpen}
      className="grid cursor-grab gap-1.5 rounded-lg border bg-card p-3 text-left shadow-xs transition hover:border-ring/60 hover:shadow-sm active:cursor-grabbing"
    >
      <span className="text-sm font-semibold leading-tight">{r.company}</span>
      {r.title && <span className="line-clamp-2 text-xs text-muted-foreground">{r.title}</span>}
      {waiting.length > 0 && (
        <span className="flex items-center gap-1.5 text-xs" title={waiting.join(", ")}>
          <span className={`size-2 shrink-0 rounded-full ${TONE.rose.dot}`} />
          <span className="line-clamp-1">{waiting.length} waiting · {waiting.join(", ")}</span>
        </span>
      )}
      {(r.next || r.nextDate) && (
        <span className="flex items-start gap-1.5 text-xs">
          <CalendarClock className={`mt-px size-3.5 shrink-0 ${dateTone || "text-muted-foreground"}`} />
          <span className="grid">
            <span className="line-clamp-2">{r.next || "Next step"}</span>
            {r.nextDate && <span className={dateTone}>{shortDate(r.nextDate)} · {relDays(d!)}</span>}
          </span>
        </span>
      )}
      {quiet !== null && quiet > 0 && <span className="justify-self-end text-[11px] tabular-nums text-muted-foreground" title="Days in this stage">{quiet}d</span>}
    </button>
  )
}
