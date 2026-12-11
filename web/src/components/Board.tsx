import { useState } from "react"
import { CalendarClock, ChevronDown, ExternalLink, Mail, Plus, RotateCcw, Search, X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ReplyDraft } from "@/components/ReplyDraft"
import { dayKey, daysSince, daysUntil, relDays, shortDate } from "@/lib/dates"
import { STAGES } from "@/lib/model"
import { EMAIL_LABEL, LINKEDIN_MESSAGES, STALE_DAYS, addFromMail, cleanBody, dismissMail, fromPerson, isLinkedIn, mailLink, mailSuggestions, senderName, type Hidden, type Suggestion } from "@/lib/mail"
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
  const [showHidden, setShowHidden] = useState(false)
  const q = query.trim().toLowerCase()
  const matches = (r: Role) => !q || `${r.company} ${r.title ?? ""}`.toLowerCase().includes(q)
  const columns = STAGES.filter((s) => showClosed || s.key !== "closed")
  const suggested = mailSuggestions(emails, roles).filter((g) => !q || g.name.toLowerCase().includes(q))
  const fromMail = suggested.filter((g) => !g.hidden)
  const hidden = suggested.filter((g) => g.hidden)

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
      {suggested.length > 0 && (
        <section aria-label="From your mail" className="grid gap-2 rounded-xl border border-dashed p-3">
          <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold">
            <Mail className="size-4 text-muted-foreground" />From your mail
            <span className="font-normal text-muted-foreground">· {fromMail.length} with no card yet</span>
            {hidden.length > 0 && (
              <Button variant="ghost" size="xs" className="ml-auto font-normal text-muted-foreground" aria-expanded={showHidden} onClick={() => setShowHidden((v) => !v)}
                title={`Replied to, dismissed, or quiet for ${STALE_DAYS} days or more`}>
                {showHidden ? "Hide handled" : `Show ${hidden.length} handled`}
              </Button>
            )}
          </h3>
          {fromMail.length === 0 && !showHidden && <p className="text-xs text-muted-foreground">Nothing waiting on you here.</p>}
          <div className="grid items-start gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {[...fromMail, ...(showHidden ? hidden : [])].map((g) => <MailSuggestion key={g.key} group={g} onError={setError} />)}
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

const HIDDEN_LABEL: Record<Hidden, string> = { replied: "You replied", dismissed: "Dismissed", stale: "Gone quiet" }

// One conversation with no card: what it is, whether the newest email still needs your reply, and its emails on demand.
function MailSuggestion({ group: g, onError }: { group: Suggestion; onError: (m: string) => void }) {
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const e = g.emails[0]
  const target = g.emails.find(fromPerson)
  const run = (p: () => Promise<unknown>) => { setBusy(true); p().then(() => setBusy(false), (err) => { onError(err.message); setBusy(false) }) }
  return (
    <div className={`grid content-start gap-1.5 rounded-lg border bg-card p-3 text-left shadow-xs ${g.hidden ? "opacity-75" : ""}`}>
      <div className="flex items-center gap-2">
        <span className="min-w-0 truncate text-sm font-semibold leading-tight">{g.name}</span>
        <Badge variant="outline" className={chip(EMAIL_TONE[e.type!] ?? "slate")}>{EMAIL_LABEL[e.type!]}</Badge>
        <span className="ml-auto shrink-0 text-xs text-muted-foreground">{shortDate(dayKey(new Date(e.received)))}</span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        {g.hidden ? <span className="font-medium text-muted-foreground">{HIDDEN_LABEL[g.hidden]} ·</span>
          : fromPerson(e) && <span className={`font-medium ${TONE.amber.text}`}>Awaiting your reply ·</span>}
        <span className="text-muted-foreground">{senderName(e)}{isLinkedIn(e) ? " on LinkedIn" : ""}</span>
      </div>
      <p className="line-clamp-2 text-xs text-muted-foreground">{e.summary || e.subject}</p>
      <div className="flex flex-wrap gap-1">
        <Button size="xs" disabled={busy} onClick={() => run(() => addFromMail(g.emails))}><Plus />Add</Button>
        {g.hidden === "dismissed"
          ? <Button size="xs" variant="ghost" disabled={busy} onClick={() => run(() => dismissMail(g.emails, false))}><RotateCcw />Restore</Button>
          : <Button size="xs" variant="ghost" disabled={busy} onClick={() => run(() => dismissMail(g.emails))}><X />Dismiss</Button>}
        <Button size="xs" variant="ghost" className="ml-auto" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {g.emails.length > 1 ? `${g.emails.length} emails` : "Email"}<ChevronDown className={`transition-transform ${open ? "rotate-180" : ""}`} />
        </Button>
      </div>
      {target && <ReplyDraft key={target.id} email={target} />}
      {open && (
        <ol className="grid max-h-96 gap-3 overflow-y-auto border-t pt-2">
          {g.emails.map((m) => (
            <li key={m.id} className="grid gap-1 text-xs">
              <div className="flex items-baseline gap-2">
                <span className="min-w-0 truncate font-medium">{m.subject || "(no subject)"}</span>
                <span className="ml-auto shrink-0 text-muted-foreground">{shortDate(dayKey(new Date(m.received)))}</span>
              </div>
              <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                <span>{m.fromName || m.from}</span>
                {m.replied && <span className={TONE.emerald.text}>Replied</span>}
                {mailLink(m) && <a href={mailLink(m)} className="inline-flex items-center gap-1 underline underline-offset-2">Open in Mail<ExternalLink className="size-3" /></a>}
                {isLinkedIn(m) && <a href={LINKEDIN_MESSAGES} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline underline-offset-2">LinkedIn messages<ExternalLink className="size-3" /></a>}
              </div>
              <p className="whitespace-pre-wrap break-words rounded-md bg-muted/50 p-2 leading-relaxed">{cleanBody(m.body) || m.summary || m.subject}</p>
            </li>
          ))}
        </ol>
      )}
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
