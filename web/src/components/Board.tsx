import { useState } from "react"
import { CalendarClock, Mail, Plus, Search, X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { dayKey, daysSince, daysUntil, relDays, shortDate } from "@/lib/dates"
import { STAGES } from "@/lib/model"
import { EMAIL_LABEL, addFromMail, dismissMail, mailSuggestions, type MailGroup } from "@/lib/mail"
import { patchDoc, type Email, type Role, type Stage } from "@/lib/store"
import { EMAIL_TONE, STAGE_TONE, TONE, chip } from "@/lib/tone"

const PAGE = 10

// Cards with a dated next step come first (soonest first); the rest are newest-in-stage first.
const byUrgency = (a: Role, b: Role) => (a.nextDate || "9").localeCompare(b.nextDate || "9") || (b.stageAt ?? 0) - (a.stageAt ?? 0)

// Kanban board: one column per stage, showing the first 10 cards. Drag a card to move it; click it for details
// and the company brief (and to move it on touch screens). Job mail from companies with no open card shows above
// the columns, to add with one click or dismiss.
export function PipelineBoard({ roles, emails, onOpenRole, onAdd }: { roles: Role[]; emails: Email[]; onOpenRole: (id: string) => void; onAdd: () => void }) {
  const [showClosed, setShowClosed] = useState(false)
  const [over, setOver] = useState<Stage | null>(null)
  const [error, setError] = useState("")
  const [query, setQuery] = useState("")
  const [shown, setShown] = useState<Partial<Record<Stage, number>>>({})
  const q = query.trim().toLowerCase()
  const matches = (r: Role) => !q || `${r.company} ${r.title ?? ""}`.toLowerCase().includes(q)
  const columns = STAGES.filter((s) => showClosed || s.key !== "closed")
  const fromMail = mailSuggestions(emails, roles).filter((g) => !q || g.name.toLowerCase().includes(q))

  const move = (id: string, stage: Stage) => {
    const role = roles.find((r) => r.id === id)
    if (!role || role.stage === stage) return
    patchDoc("roles", id, { stage, stageAt: Date.now(), updated: Date.now() }).catch((e) => setError(e.message))
  }

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative mr-auto w-full sm:w-64">
          <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a company or role" aria-label="Find a company or role" className="pl-8" />
        </div>
        <Button variant="ghost" size="sm" onClick={() => setShowClosed((v) => !v)}>{showClosed ? "Hide closed" : `Show closed (${roles.filter((r) => r.stage === "closed").length})`}</Button>
        <Button size="sm" onClick={onAdd}><Plus />Add role</Button>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {fromMail.length > 0 && (
        <section aria-label="From your mail" className="grid gap-2 rounded-xl border border-dashed p-3">
          <h3 className="flex items-center gap-2 text-sm font-semibold"><Mail className="size-4 text-muted-foreground" />From your mail <span className="font-normal text-muted-foreground">· {fromMail.length} with no card yet</span></h3>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {fromMail.map((g) => <MailSuggestion key={g.key} group={g} onError={setError} />)}
          </div>
        </section>
      )}
      <div className="grid auto-cols-[minmax(12rem,1fr)] grid-flow-col gap-3 overflow-x-auto pb-2">
        {columns.map((s) => {
          const tone = TONE[STAGE_TONE[s.key]]
          const cards = roles.filter((r) => r.stage === s.key && matches(r)).sort(byUrgency)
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
              {cards.slice(0, limit).map((r) => <RoleCard key={r.id} role={r} onOpen={() => onOpenRole(r.id)} />)}
              {cards.length > limit && <Button variant="ghost" size="sm" onClick={() => setShown((m) => ({ ...m, [s.key]: limit + PAGE }))}>{cards.length - limit <= PAGE ? `Show ${cards.length - limit} more` : `Show ${PAGE} more · ${cards.length - limit} hidden`}</Button>}
              {cards.length === 0 && <p className="px-1 py-4 text-center text-xs text-muted-foreground">{q ? "No matches" : "Drop here"}</p>}
            </section>
          )
        })}
      </div>
    </div>
  )
}

function MailSuggestion({ group: g, onError }: { group: MailGroup; onError: (m: string) => void }) {
  const [busy, setBusy] = useState(false)
  const e = g.emails[0]
  const run = (p: () => Promise<unknown>) => { setBusy(true); p().catch((err) => { onError(err.message); setBusy(false) }) }
  return (
    <div className="grid content-start gap-1.5 rounded-lg border bg-card p-3 text-left shadow-xs">
      <div className="flex items-center gap-2">
        <span className="text-sm font-semibold leading-tight">{e.company}</span>
        <Badge variant="outline" className={chip(EMAIL_TONE[e.type!] ?? "slate")}>{EMAIL_LABEL[e.type!]}</Badge>
        <span className="ml-auto text-xs text-muted-foreground">{shortDate(dayKey(new Date(e.received)))}</span>
      </div>
      <p className="line-clamp-2 text-xs text-muted-foreground">{e.summary || e.subject}{g.emails.length > 1 ? ` (+${g.emails.length - 1} more)` : ""}</p>
      <div className="flex gap-1">
        <Button size="xs" disabled={busy} onClick={() => run(() => addFromMail(g.emails))}><Plus />Add</Button>
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => run(() => dismissMail(g.emails))}><X />Dismiss</Button>
      </div>
    </div>
  )
}

function RoleCard({ role: r, onOpen }: { role: Role; onOpen: () => void }) {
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
