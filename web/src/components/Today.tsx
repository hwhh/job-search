import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ConversationRow } from "@/components/ConversationRow"
import { UpcomingList } from "@/components/Overview"
import { KIND } from "@/lib/agenda"
import { daysUntil, relDays } from "@/lib/dates"
import type { Graph } from "@/lib/graph"
import type { CalEvent, Email, LoadState, Role } from "@/lib/store"
import { todayList } from "@/lib/today"
import { TONE } from "@/lib/tone"

const TOP_REPLIES = 5

// The Today tab: interviews today, the replies that matter most, card steps due, and tomorrow's interviews to prep for.
export function Today({ graph, state, roles, emails, events, onOpenRole, onTab }: { graph: Graph; state: LoadState; roles: Role[]; emails: Email[]; events: CalEvent[]; onOpenRole: (id: string) => void; onTab: (tab: string) => void }) {
  const [error, setError] = useState("")
  if (state === "error") return (
    <Card className="mx-auto w-full max-w-3xl">
      <CardHeader><CardTitle>Couldn't load today</CardTitle><CardDescription>The server didn't answer. Check that it's running (npm start), then reload the page.</CardDescription></CardHeader>
    </Card>
  )
  const { interviews, replies, due, tomorrow } = todayList(graph, roles, events)
  const clear = !interviews.length && !replies.length && !due.length && !tomorrow.length
  return (
    <div className="mx-auto grid w-full max-w-3xl gap-4">
      {error && <p className="text-sm text-destructive">{error}</p>}
      {clear && state === "ready" && <Card><CardHeader><CardTitle>Nothing needs you today</CardTitle><CardDescription>No interviews, replies or card steps due.</CardDescription></CardHeader></Card>}

      {interviews.length > 0 && (
        <Card>
          <CardHeader><CardTitle>Interviews today <Count n={interviews.length} /></CardTitle><CardDescription>Still to come today</CardDescription></CardHeader>
          <CardContent><UpcomingList rows={interviews} onOpenRole={onOpenRole} /></CardContent>
        </Card>
      )}

      {replies.length > 0 && (
        <Card>
          <CardHeader><CardTitle>Reply first <Count n={replies.length} /></CardTitle><CardDescription>Offers, then interview requests and assessments, then companies you're in process with; longest waiting first</CardDescription></CardHeader>
          <CardContent className="grid gap-1">
            {replies.slice(0, TOP_REPLIES).map((c) => <ConversationRow key={c.key} c={c} role={roles.find((r) => r.id === c.board?.roleId)} email={emails.find((e) => e.id === c.newest.id)} onOpenRole={onOpenRole} onError={setError} />)}
            {replies.length > TOP_REPLIES && <Button size="sm" variant="ghost" className="w-fit text-muted-foreground" onClick={() => onTab("inbox")}>{replies.length - TOP_REPLIES} more in Inbox</Button>}
          </CardContent>
        </Card>
      )}

      {due.length > 0 && (
        <Card>
          <CardHeader><CardTitle>Due on your cards <Count n={due.length} /></CardTitle><CardDescription>Next steps and follow-ups due today or already past</CardDescription></CardHeader>
          <CardContent className="grid gap-1">
            {due.map((it) => {
              const late = daysUntil(it.day) < 0
              return (
                <button key={it.id} disabled={!it.roleId} onClick={() => it.roleId && onOpenRole(it.roleId)} className="flex gap-3 rounded-md px-2 py-1.5 text-left enabled:hover:bg-muted">
                  <span className={`mt-1.5 size-2 shrink-0 rounded-full ${late ? "bg-destructive" : TONE[KIND[it.kind].tone].dot}`} />
                  <span className="grid min-w-0">
                    <span className="text-sm font-medium">{it.title}</span>
                    <span className="text-xs text-muted-foreground">{KIND[it.kind].label}{late ? ` · due ${relDays(daysUntil(it.day))}` : ""} · {it.detail}</span>
                  </span>
                </button>
              )
            })}
          </CardContent>
        </Card>
      )}

      {tomorrow.length > 0 && (
        <Card>
          <CardHeader><CardTitle>Prep for tomorrow <Count n={tomorrow.length} /></CardTitle><CardDescription>Open a card for its company brief</CardDescription></CardHeader>
          <CardContent><UpcomingList rows={tomorrow} onOpenRole={onOpenRole} /></CardContent>
        </Card>
      )}
    </div>
  )
}

const Count = ({ n }: { n: number }) => <span className="tabular-nums text-muted-foreground">{n}</span>
