import { useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ConversationRow } from "@/components/ConversationRow"
import { eventTime } from "@/lib/agenda"
import { daysUntil, relDays, shortDate } from "@/lib/dates"
import type { CompanyStatus, Graph, UpcomingRow } from "@/lib/graph"
import { runJob, type Email, type MailMeta, type Role } from "@/lib/store"
import { TONE, chip, type Tone } from "@/lib/tone"

const STATUS: { key: CompanyStatus; label: string; tone: Tone }[] = [
  { key: "offer", label: "Offer", tone: "emerald" },
  { key: "in_process", label: "In process", tone: "violet" },
  { key: "applied", label: "Applied", tone: "sky" },
  { key: "lead", label: "Lead", tone: "slate" },
  { key: "rejected", label: "Rejected", tone: "rose" },
]

// The Overview tab: what waits on your reply, what's coming up, and where each company stands (jobs/graph.mjs).
export function Overview({ graph, roles, emails, mail, onOpenRole }: { graph: Graph; roles: Role[]; emails: Email[]; mail: MailMeta | null; onOpenRole: (id: string) => void }) {
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <div className="grid gap-4">
        <ReplyCard graph={graph} roles={roles} emails={emails} mail={mail} onOpenRole={onOpenRole} />
        <UpcomingCard graph={graph} onOpenRole={onOpenRole} />
      </div>
      <StatusCard graph={graph} onOpenRole={onOpenRole} />
    </div>
  )
}

function ReplyCard({ graph, roles, emails, mail, onOpenRole }: { graph: Graph; roles: Role[]; emails: Email[]; mail: MailMeta | null; onOpenRole: (id: string) => void }) {
  const [error, setError] = useState("")
  const act = (p: Promise<unknown>) => p.catch((e) => setError(e.message))
  const yours = graph.conversations.filter((c) => c.turn === "yours")
  const synced = mail?.syncedAt ? `Mail synced ${new Date(mail.syncedAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : "Mail not synced yet"
  return (
    <Card>
      <CardHeader>
        <CardTitle>Needs your reply <span className="tabular-nums text-muted-foreground">{yours.length}</span></CardTitle>
        <CardDescription>{synced}</CardDescription>
        <CardAction><Button size="sm" variant="ghost" onClick={() => act(runJob("sync"))}>Sync now</Button></CardAction>
      </CardHeader>
      <CardContent className="grid gap-1">
        {error && <p className="text-sm text-destructive">{error}</p>}
        {yours.length === 0 && <p className="text-sm text-muted-foreground">No one is waiting on you.</p>}
        {yours.map((r) => <ConversationRow key={r.key} c={r} role={roles.find((x) => x.id === r.board?.roleId)} email={emails.find((e) => e.id === r.newest.id)} onOpenRole={onOpenRole} onError={setError} />)}
      </CardContent>
    </Card>
  )
}

function UpcomingCard({ graph, onOpenRole }: { graph: Graph; onOpenRole: (id: string) => void }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Upcoming</CardTitle>
        <CardDescription>Interviews in the next 14 days</CardDescription>
      </CardHeader>
      <CardContent>
        {graph.upcoming.length === 0 && <p className="text-sm text-muted-foreground">Nothing booked in the next two weeks.</p>}
        <UpcomingList rows={graph.upcoming} onOpenRole={onOpenRole} />
      </CardContent>
    </Card>
  )
}

// Interviews by day and time; a click opens the card (Overview and Today).
export function UpcomingList({ rows, onOpenRole }: { rows: UpcomingRow[]; onOpenRole: (id: string) => void }) {
  return (
    <ol className="grid">
      {rows.map((u) => {
        const day = u.timed ? new Date(u.start).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }) : shortDate(u.start)
        return (
          <li key={u.id}>
            <button disabled={!u.roleId} onClick={() => u.roleId && onOpenRole(u.roleId)} className="grid w-full grid-cols-[6.5rem_1fr] gap-3 rounded-md px-2 py-2 text-left enabled:hover:bg-muted">
              <span className="grid text-sm font-semibold tabular-nums">{day}<span className="text-xs font-normal text-muted-foreground">{u.timed ? eventTime(u.start) : u.time ?? relDays(daysUntil(u.start))}</span></span>
              <span className="grid">
                <span className="text-sm font-medium">{u.title}</span>
                <span className="text-xs text-muted-foreground">{u.proposed ? "requested, " : ""}from {u.source}</span>
              </span>
            </button>
          </li>
        )
      })}
    </ol>
  )
}

function StatusCard({ graph, onOpenRole }: { graph: Graph; onOpenRole: (id: string) => void }) {
  const [rejected, setRejected] = useState(false)
  return (
    <Card>
      <CardHeader>
        <CardTitle>Status</CardTitle>
        <CardDescription>Where each company stands, from your cards, mail and calendar</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {graph.status.length === 0 && <p className="text-sm text-muted-foreground">No companies yet. Track a suggestion or sync your mail.</p>}
        {STATUS.map((s) => {
          const list = graph.status.filter((c) => c.status === s.key)
          if (!list.length) return null
          const shown = s.key !== "rejected" || rejected
          return (
            <section key={s.key} aria-label={s.label} className="grid">
              <h3 className="flex items-center gap-2 px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                <span className={`size-2 rounded-full ${TONE[s.tone].dot}`} />{s.label}<span className="font-medium tabular-nums">{list.length}</span>
                {s.key === "rejected" && <button className="ml-auto normal-case tracking-normal hover:text-foreground" aria-expanded={rejected} onClick={() => setRejected((o) => !o)}>{rejected ? "Hide" : "Show"}</button>}
              </h3>
              {shown && list.map((c) => (
                <button key={c.key} disabled={!c.roleIds.length} onClick={() => onOpenRole(c.roleIds[0])} className="grid gap-0.5 rounded-md px-2 py-1.5 text-left enabled:hover:bg-muted">
                  <span className="text-sm font-medium">{c.name}</span>
                  {c.titles.length > 0 && <span className="truncate text-xs text-muted-foreground">{c.titles.join(" · ")}</span>}
                  {c.agencies.length > 0 && (
                    <span className="flex flex-wrap gap-1 pt-0.5">
                      {c.agencies.map((a) => <Badge key={`${a.name}|${a.firm}`} variant="outline" className={chip("slate")} title={a.firm}>{a.name}</Badge>)}
                    </span>
                  )}
                </button>
              ))}
            </section>
          )
        })}
      </CardContent>
    </Card>
  )
}
