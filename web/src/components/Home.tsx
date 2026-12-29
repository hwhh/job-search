import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ComingUp } from "@/components/ComingUp"
import { ConversationRow } from "@/components/ConversationRow"
import { Count } from "@/components/Count"
import { Notices, Pitches } from "@/components/Pitches"
import { KIND, type AgendaItem, type ItemDetails } from "@/lib/agenda"
import { daysUntil, relDays } from "@/lib/dates"
import type { Conversation, Graph } from "@/lib/graph"
import { STAGES } from "@/lib/model"
import { runJob, type CalEvent, type Email, type LoadState, type MailMeta, type Role } from "@/lib/store"
import { STAGE_TONE, TONE } from "@/lib/tone"
import { todo } from "@/lib/todo"

const TOP_REPLIES = 5

// The Home tab, the one place for what needs you (left) and what's going on (right, and the stage counts on top).
export function Home({ graph, state, roles, emails, events, mail, onOpenRole, onOpenItem, onPipeline }: { graph: Graph; state: LoadState; roles: Role[]; emails: Email[]; events: CalEvent[]; mail: MailMeta | null; onOpenItem: (item: ItemDetails) => void; onOpenRole: (id: string) => void; onPipeline: () => void }) {
  const [error, setError] = useState("")
  // An empty graph after a failed load is no news: say so instead of "No one is waiting on you".
  if (state === "error") return (
    <Card>
      <CardHeader><CardTitle>Couldn't load your job search</CardTitle><CardDescription>The server didn't answer. Check that it's running (npm start), then reload the page.</CardDescription></CardHeader>
    </Card>
  )
  if (state === "loading") return null
  const { replies, due } = todo(graph, roles, events)
  const of = (turn: Conversation["turn"]) => graph.conversations.filter((c) => c.turn === turn)
  return (
    <div className="grid gap-4">
      <Stages roles={roles} onPipeline={onPipeline} />
      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <div className="grid gap-4">
          <Replies replies={replies} roles={roles} emails={emails} mail={mail} onOpenRole={onOpenRole} onError={setError} />
          {due.length > 0 && <Due due={due} onOpenRole={onOpenRole} />}
          <Pitches pitches={of("cold")} roles={roles} onOpenRole={onOpenRole} onError={setError} />
          <Notices notices={of("personal")} onError={setError} />
        </div>
        <ComingUp graph={graph} roles={roles} onOpenItem={onOpenItem} />
      </div>
    </div>
  )
}

// How many cards are at each stage; a click opens the board.
function Stages({ roles, onPipeline }: { roles: Role[]; onPipeline: () => void }) {
  return (
    <button onClick={onPipeline} title="Open the Pipeline" className="flex w-full flex-wrap gap-x-6 gap-y-1 rounded-xl border px-4 py-3 text-left text-sm hover:bg-muted/60">
      {STAGES.filter((s) => s.key !== "closed").map((s) => {
        const n = roles.filter((r) => r.stage === s.key).length
        return (
          <span key={s.key} className={`flex items-center gap-1.5 ${n ? "" : "text-muted-foreground"}`}>
            <span className={`size-2 rounded-full ${TONE[STAGE_TONE[s.key]].dot} ${n ? "" : "opacity-40"}`} />{s.label}<span className="font-semibold tabular-nums">{n}</span>
          </span>
        )
      })}
    </button>
  )
}

function Replies({ replies, roles, emails, mail, onOpenRole, onError }: { replies: Conversation[]; roles: Role[]; emails: Email[]; mail: MailMeta | null; onOpenRole: (id: string) => void; onError: (m: string) => void }) {
  const [all, setAll] = useState(false)
  const synced = mail?.syncedAt ? `Mail synced ${new Date(mail.syncedAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : "Mail not synced yet"
  return (
    <Card>
      <CardHeader>
        <CardTitle>Reply <Count n={replies.length} /></CardTitle>
        <CardDescription>Most urgent first</CardDescription>
        <CardAction><Button size="sm" variant="ghost" className="text-muted-foreground" title={synced} onClick={() => runJob("sync").catch((e) => onError(e.message))}>Sync mail</Button></CardAction>
      </CardHeader>
      <CardContent className="grid gap-1">
        {replies.length === 0 && <p className="text-sm text-muted-foreground">No one is waiting on you.</p>}
        {(all ? replies : replies.slice(0, TOP_REPLIES)).map((c) => <ConversationRow key={c.key} c={c} role={roles.find((r) => r.id === c.board?.roleId)} email={emails.find((e) => e.id === c.newest.id)} onOpenRole={onOpenRole} onError={onError} />)}
        {replies.length > TOP_REPLIES && <Button size="sm" variant="ghost" className="w-fit text-muted-foreground" aria-expanded={all} onClick={() => setAll((v) => !v)}>{all ? "Show fewer" : `Show ${replies.length - TOP_REPLIES} more`}</Button>}
      </CardContent>
    </Card>
  )
}

function Due({ due, onOpenRole }: { due: AgendaItem[]; onOpenRole: (id: string) => void }) {
  return (
    <Card>
      <CardHeader><CardTitle>Next steps due <Count n={due.length} /></CardTitle></CardHeader>
      <CardContent className="grid gap-1">
        {due.map((it) => {
          const late = daysUntil(it.day) < 0
          return (
            <button key={it.id} disabled={!it.roleId} onClick={() => it.roleId && onOpenRole(it.roleId)} className="flex gap-3 rounded-md px-2 py-1.5 text-left enabled:hover:bg-muted">
              <span className={`mt-1.5 size-2 shrink-0 rounded-full ${late ? "bg-destructive" : TONE[KIND[it.kind].tone].dot}`} />
              <span className="grid min-w-0">
                <span className="text-sm font-medium">{it.title}</span>
                <span className="text-xs text-muted-foreground">{late ? `Due ${relDays(daysUntil(it.day))} · ` : ""}{it.detail}</span>
              </span>
            </button>
          )
        })}
      </CardContent>
    </Card>
  )
}
