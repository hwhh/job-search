import { useMemo, useState } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { AddCard } from "@/components/AddCard"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { KIND, agendaItems, monthDays, type AgendaItem } from "@/lib/agenda"
import { dayKey, parseDay } from "@/lib/dates"
import { offBoard, type Graph } from "@/lib/graph"
import { companyKey } from "@/lib/mail"
import type { CalEvent, Email, Role } from "@/lib/store"
import { TONE } from "@/lib/tone"

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
const CELL_ITEMS = 4

// Month grid of interviews, next steps, follow-ups and dated emails; pick a day to see its list,
// or an item to open its card.
export function CalendarView({ graph, roles, emails, events, onOpenRole, seek }: { graph: Graph; roles: Role[]; emails: Email[]; events: CalEvent[]; onOpenRole: (id: string) => void; seek?: { day: string } }) {
  const todayKey = dayKey(new Date())
  // Opened from quick search (App remounts this view per pick): start on that item's day.
  const [picked, setPicked] = useState(seek?.day ?? todayKey)
  const [month, setMonth] = useState(() => new Date(parseDay(picked).getFullYear(), parseDay(picked).getMonth(), 1))
  const items = useMemo(() => agendaItems(roles, emails, events), [roles, emails, events])
  const byDay = useMemo(() => {
    const m = new Map<string, AgendaItem[]>()
    for (const it of items) m.set(it.day, [...(m.get(it.day) ?? []), it])
    return m
  }, [items])
  const shift = (n: number) => setMonth((m) => new Date(m.getFullYear(), m.getMonth() + n, 1))
  const dayItems = byDay.get(picked) ?? []

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
      <Card>
        <CardHeader>
          <CardTitle>{month.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</CardTitle>
          <CardDescription className="flex flex-wrap gap-x-3 gap-y-1">
            {Object.values(KIND).map((k) => <span key={k.label} className="flex items-center gap-1.5"><span className={`size-2 rounded-full ${TONE[k.tone].dot}`} />{k.label}</span>)}
          </CardDescription>
          <CardAction className="flex gap-1">
            <Button size="icon" variant="ghost" aria-label="Previous month" onClick={() => shift(-1)}><ChevronLeft /></Button>
            <Button size="sm" variant="ghost" onClick={() => { setMonth(new Date(new Date().getFullYear(), new Date().getMonth(), 1)); setPicked(todayKey) }}>Today</Button>
            <Button size="icon" variant="ghost" aria-label="Next month" onClick={() => shift(1)}><ChevronRight /></Button>
          </CardAction>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-7 gap-px overflow-hidden rounded-lg border bg-border text-xs">
            {WEEKDAYS.map((w) => <div key={w} className="bg-muted/50 px-2 py-1 font-medium text-muted-foreground">{w}</div>)}
            {monthDays(month).map((d) => {
              const k = dayKey(d)
              const its = byDay.get(k) ?? []
              const inMonth = d.getMonth() === month.getMonth()
              return (
                <div key={k} className={`relative grid min-h-16 content-start gap-1 bg-card p-1.5 sm:min-h-24 ${inMonth ? "" : "text-muted-foreground/60"}`}>
                  {/* The day's button fills the cell behind its items: a click on an item with no card falls through and picks the day. */}
                  <button
                    onClick={() => setPicked(k)}
                    aria-label={`${d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}, ${its.length} ${its.length === 1 ? "item" : "items"}`}
                    aria-pressed={picked === k}
                    className={`absolute inset-0 hover:bg-muted ${picked === k ? "ring-2 ring-ring ring-inset" : ""}`}
                  />
                  <span className={`pointer-events-none relative grid size-6 place-items-center rounded-full tabular-nums ${k === todayKey ? "bg-primary font-semibold text-primary-foreground" : ""}`}>{d.getDate()}</span>
                  <span className="pointer-events-none relative flex flex-wrap gap-1 sm:hidden">{its.map((it) => <span key={it.id} className={`size-1.5 rounded-full ${TONE[KIND[it.kind].tone].dot}`} />)}</span>
                  {its.slice(0, CELL_ITEMS).map(({ id, kind, short, title, roleId }) => {
                    const chip = `relative hidden truncate rounded px-1 py-0.5 text-left sm:block ${TONE[KIND[kind].tone].chip}`
                    return roleId
                      ? <button key={id} title={title} onClick={() => { setPicked(k); onOpenRole(roleId) }} className={`${chip} hover:underline`}>{short}</button>
                      : <span key={id} className={`${chip} pointer-events-none`}>{short}</span>
                  })}
                  {its.length > CELL_ITEMS && <span className="pointer-events-none relative hidden px-1 text-muted-foreground sm:block">+{its.length - CELL_ITEMS} more</span>}
                </div>
              )
            })}
          </div>
        </CardContent>
      </Card>

      <Card className="content-start">
        <CardHeader>
          <CardTitle>{parseDay(picked).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</CardTitle>
        </CardHeader>
        <CardContent>
          {dayItems.length === 0 && <p className="text-sm text-muted-foreground">Nothing on this day.</p>}
          <DayList items={dayItems} graph={graph} roles={roles} onOpenRole={onOpenRole} />
        </CardContent>
      </Card>
    </div>
  )
}

// A click opens the item's card; a company you're in process with that has none offers to add it.
function DayList({ items, graph, roles, onOpenRole }: { items: AgendaItem[]; graph: Graph; roles: Role[]; onOpenRole: (id: string) => void }) {
  const off = offBoard(graph)
  return (
    <ol className="grid gap-1">
      {items.map((it) => {
        // The exact company only (Meridian isn't Meridian Bank), added under the item's own spelling so the item opens the new card.
        const add = !it.roleId && it.company && off.find((o) => companyKey(o.s.name) === companyKey(it.company))
        return (
          <li key={it.id} className="flex items-center gap-2">
            <button disabled={!it.roleId} onClick={() => it.roleId && onOpenRole(it.roleId)} className="flex min-w-0 flex-1 gap-3 rounded-md px-2 py-2 text-left enabled:hover:bg-muted">
              <span className={`mt-1.5 size-2 shrink-0 rounded-full ${TONE[KIND[it.kind].tone].dot}`} />
              <span className="grid min-w-0">
                <span className="text-sm font-medium">{it.title}</span>
                <span className="text-sm text-muted-foreground">{it.detail}</span>
              </span>
            </button>
            {add && <AddCard company={it.company!} title={add.s.titles[0]} stage={add.stage} booking={add.booking} roles={roles} />}
          </li>
        )
      })}
    </ol>
  )
}
