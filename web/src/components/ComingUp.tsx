import { AddCard } from "@/components/AddCard"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { eventTime } from "@/lib/agenda"
import { dayKey, daysUntil, parseDay } from "@/lib/dates"
import type { Graph, UpcomingRow } from "@/lib/graph"
import { companyKey, sameCompany } from "@/lib/mail"
import type { Role } from "@/lib/store"

const dayOf = (u: UpcomingRow) => (u.timed ? dayKey(new Date(u.start)) : u.start)
const heading = (day: string) => {
  const date = parseDay(day).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })
  const d = daysUntil(day)
  return d === 0 ? `Today · ${date}` : d === 1 ? `Tomorrow · ${date}` : date
}

// Interviews in the next 14 days, by day. A click opens the card and its brief; a booking at a company that isn't on
// your board (graph.booked) offers to add it.
export function ComingUp({ graph, roles, onOpenRole }: { graph: Graph; roles: Role[]; onOpenRole: (id: string) => void }) {
  const days = [...new Set(graph.upcoming.map(dayOf))]
  const offered = new Set<string>()
  const bookingOf = (u: UpcomingRow) => {
    const b = !u.roleId && u.company ? graph.booked.find((x) => companyKey(x.company) === companyKey(u.company)) : undefined
    if (!b || offered.has(b.key)) return undefined
    offered.add(b.key)
    return b
  }
  // An interview read before its card was added is that card's, when it's the one open card at the company.
  const cardOf = (u: UpcomingRow) => {
    const open = roles.filter((r) => r.stage !== "closed" && sameCompany(r.company, u.company))
    return u.roleId ?? (open.length === 1 ? open[0].id : undefined)
  }
  return (
    <Card>
      <CardHeader><CardTitle>Coming up</CardTitle></CardHeader>
      <CardContent className="grid gap-4">
        {days.length === 0 && <p className="text-sm text-muted-foreground">Nothing booked in the next two weeks.</p>}
        {days.map((day) => (
          <section key={day} aria-label={heading(day)}>
            <h3 className={`px-2 pb-1 text-xs font-semibold ${daysUntil(day) === 0 ? "text-primary" : "text-muted-foreground"}`}>{heading(day)}</h3>
            <ol className="grid">
              {graph.upcoming.filter((u) => dayOf(u) === day).map((u) => {
                const [booking, roleId] = [bookingOf(u), cardOf(u)]
                return (
                  <li key={u.id} className="flex items-center gap-2">
                    <button disabled={!roleId} onClick={() => roleId && onOpenRole(roleId)} className="grid min-w-0 flex-1 grid-cols-[4.25rem_1fr] gap-2 rounded-md px-2 py-1.5 text-left enabled:hover:bg-muted">
                      <span className="text-sm tabular-nums text-muted-foreground">{u.timed ? eventTime(u.start) : u.time ?? "No time"}</span>
                      <span className="grid min-w-0">
                        <span className="line-clamp-2 text-sm font-medium">{u.company ?? u.title}{u.proposed && <span className="font-normal text-muted-foreground"> · requested</span>}</span>
                        {u.company && <span className="truncate text-xs text-muted-foreground" title={u.title}>{u.title}</span>}
                      </span>
                    </button>
                    {booking && <AddCard company={booking.company} stage="screen" booking={booking} roles={roles} />}
                  </li>
                )
              })}
            </ol>
          </section>
        ))}
      </CardContent>
    </Card>
  )
}
