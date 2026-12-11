import { useState } from "react"
import { Check, ExternalLink } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ReplyDraft } from "@/components/ReplyDraft"
import { eventTime } from "@/lib/agenda"
import { daysSince, daysUntil, relDays, shortDate } from "@/lib/dates"
import type { CompanyStatus, Graph, ReplyRow } from "@/lib/graph"
import { LINKEDIN_MESSAGES, fromPerson, mailLink } from "@/lib/mail"
import { stageLabel } from "@/lib/model"
import { patchDoc, runJob, type Email, type MailMeta, type Role } from "@/lib/store"
import { STAGE_TONE, TONE, chip, type Tone } from "@/lib/tone"

const STATUS: { key: CompanyStatus; label: string; tone: Tone }[] = [
  { key: "offer", label: "Offer", tone: "emerald" },
  { key: "in_process", label: "In process", tone: "violet" },
  { key: "applied", label: "Applied", tone: "sky" },
  { key: "lead", label: "Lead", tone: "slate" },
  { key: "rejected", label: "Rejected", tone: "rose" },
]
const ago = (iso: string) => relDays(-daysSince(Date.parse(iso)))
const fold = "mx-2 rounded-md px-1 py-1 text-left text-xs font-medium text-muted-foreground hover:text-foreground"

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

// The Pipeline card a reply row is about, as the board has it: its stage, and a click opens it.
function CardStage({ role, onOpen }: { role?: Role; onOpen: (id: string) => void }) {
  if (!role) return null
  return <button onClick={() => onOpen(role.id)} title={`Open the ${role.company} card`} className={`shrink-0 rounded-full px-1.5 text-[11px] font-medium hover:underline ${TONE[STAGE_TONE[role.stage]].chip}`}>{stageLabel(role.stage)}</button>
}

function ReplyCard({ graph, roles, emails, mail, onOpenRole }: { graph: Graph; roles: Role[]; emails: Email[]; mail: MailMeta | null; onOpenRole: (id: string) => void }) {
  const [error, setError] = useState("")
  const [linkedin, setLinkedin] = useState(false)
  const act = (p: Promise<unknown>) => p.catch((e) => setError(e.message))
  const cardOf = (r: ReplyRow) => roles.find((x) => x.id === r.roleId)
  const handled = (r: ReplyRow) => act(Promise.all(r.emailIds.map((id) => patchDoc("emails", id, { dismissed: true }))))
  const synced = mail?.syncedAt ? `Mail synced ${new Date(mail.syncedAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : "Mail not synced yet"
  return (
    <Card>
      <CardHeader>
        <CardTitle>Needs your reply <span className="tabular-nums text-muted-foreground">{graph.reply.length}</span></CardTitle>
        <CardDescription>{synced}</CardDescription>
        <CardAction><Button size="sm" variant="ghost" onClick={() => act(runJob("sync"))}>Sync now</Button></CardAction>
      </CardHeader>
      <CardContent className="grid gap-1">
        {error && <p className="text-sm text-destructive">{error}</p>}
        {graph.reply.length === 0 && <p className="text-sm text-muted-foreground">No one is waiting on you.</p>}
        {graph.reply.map((r) => {
          const href = mailLink(r.newest)
          const email = emails.find((e) => e.id === r.newest.id)
          return (
            <div key={r.key} className="grid gap-0.5 rounded-lg px-2 py-2 hover:bg-muted/60">
              <div className="flex items-baseline gap-2">
                <span className="truncate text-sm font-medium">{r.name}</span>
                {(r.company || r.firm) && <span className="truncate text-xs text-muted-foreground">{[r.company, r.firm].filter(Boolean).join(" · ")}</span>}
                <CardStage role={cardOf(r)} onOpen={onOpenRole} />
                <span className="ml-auto shrink-0 text-[11px] tabular-nums text-muted-foreground">{ago(r.newest.received)}</span>
              </div>
              <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">{r.newest.summary || r.newest.subject}</p>
              <div className="mt-1 flex gap-1">
                {href && <Button size="xs" variant="outline" asChild><a href={href}><ExternalLink />Open in Mail</a></Button>}
                <Button size="xs" variant="ghost" className="text-muted-foreground" onClick={() => handled(r)}><Check />Handled</Button>
              </div>
              {email && fromPerson(email) && <ReplyDraft key={email.id} email={email} />}
            </div>
          )
        })}
        {graph.checkLinkedin.length > 0 && (
          <section className="grid pt-2">
            <button className={fold} aria-expanded={linkedin} onClick={() => setLinkedin((o) => !o)}>Check LinkedIn ({graph.checkLinkedin.length})</button>
            {linkedin && graph.checkLinkedin.map((r) => (
              <div key={r.key} className="flex items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-muted">
                <a href={LINKEDIN_MESSAGES} target="_blank" rel="noreferrer" className="flex min-w-0 flex-1 items-baseline gap-2">
                  <span className="truncate">{r.name}</span>
                  <span className="truncate text-xs text-muted-foreground">{r.newest.subject}</span>
                  <span className="ml-auto shrink-0 text-[11px] tabular-nums text-muted-foreground">{ago(r.newest.received)}</span>
                </a>
                <CardStage role={cardOf(r)} onOpen={onOpenRole} />
                <Button size="xs" variant="ghost" className="text-muted-foreground" onClick={() => handled(r)}><Check />Handled</Button>
              </div>
            ))}
          </section>
        )}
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
        <ol className="grid">
          {graph.upcoming.map((u) => {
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
      </CardContent>
    </Card>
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
