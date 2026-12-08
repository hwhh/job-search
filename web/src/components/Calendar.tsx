import { useMemo, useState } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { KIND, agendaItems, monthDays, type AgendaItem } from "@/lib/agenda"
import { dayKey, parseDay } from "@/lib/dates"
import type { CalEvent, Email, Role } from "@/lib/store"
import { TONE } from "@/lib/tone"

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
const CELL_ITEMS = 2

// Month grid of interviews, next steps, follow-ups and dated emails; pick a day to see its list.
export function CalendarView({ roles, emails, events, onOpenRole, seek }: { roles: Role[]; emails: Email[]; events: CalEvent[]; onOpenRole: (id: string) => void; seek?: { day: string } }) {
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
  // Overdue items stay on their own day; today's list also carries them so nothing slips.
  const carried = picked === todayKey ? items.filter((it) => it.overdue) : []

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
                <button
                  key={k}
                  onClick={() => setPicked(k)}
                  aria-label={`${d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}, ${its.length} ${its.length === 1 ? "item" : "items"}`}
                  aria-pressed={picked === k}
                  className={`grid min-h-16 content-start gap-1 bg-card p-1.5 text-left hover:bg-muted sm:min-h-24 ${inMonth ? "" : "text-muted-foreground/60"} ${picked === k ? "ring-2 ring-ring ring-inset" : ""}`}
                >
                  <span className={`grid size-6 place-items-center rounded-full tabular-nums ${k === todayKey ? "bg-primary font-semibold text-primary-foreground" : ""}`}>{d.getDate()}</span>
                  <span className="flex flex-wrap gap-1 sm:hidden">{its.map((it) => <span key={it.id} className={`size-1.5 rounded-full ${it.overdue ? "bg-destructive" : TONE[KIND[it.kind].tone].dot}`} />)}</span>
                  {its.slice(0, CELL_ITEMS).map((it) => (
                    <span key={it.id} className={`hidden truncate rounded px-1 py-0.5 sm:block ${it.overdue ? "bg-destructive/10 text-destructive" : TONE[KIND[it.kind].tone].chip}`}>{it.title}</span>
                  ))}
                  {its.length > CELL_ITEMS && <span className="hidden px-1 text-muted-foreground sm:block">+{its.length - CELL_ITEMS} more</span>}
                </button>
              )
            })}
          </div>
        </CardContent>
      </Card>

      <Card className="content-start">
        <CardHeader>
          <CardTitle>{picked === todayKey ? "Today" : parseDay(picked).toLocaleDateString(undefined, { weekday: "long" })}</CardTitle>
          <CardDescription>{parseDay(picked).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {dayItems.length === 0 && <p className="text-sm text-muted-foreground">Nothing on this day.</p>}
          <DayList items={dayItems} onOpenRole={onOpenRole} />
          {carried.length > 0 && (
            <section className="grid gap-1" aria-label="Overdue">
              <h3 className="text-sm font-semibold text-destructive">Overdue</h3>
              <DayList items={carried} onOpenRole={onOpenRole} />
            </section>
          )}
          <p className="text-xs text-muted-foreground">Interviews come from your Calendar (read hourly: only events about your search) and from parsed Mail.</p>
        </CardContent>
      </Card>
    </div>
  )
}

function DayList({ items, onOpenRole }: { items: AgendaItem[]; onOpenRole: (id: string) => void }) {
  return (
    <ol className="grid gap-1">
      {items.map((it) => (
        <li key={it.id}>
          <button disabled={!it.roleId} onClick={() => it.roleId && onOpenRole(it.roleId)} className="flex w-full gap-3 rounded-md px-2 py-2 text-left enabled:hover:bg-muted">
            <span className={`mt-1.5 size-2 shrink-0 rounded-full ${it.overdue ? "bg-destructive" : TONE[KIND[it.kind].tone].dot}`} />
            <span className="grid min-w-0">
              <span className={`text-sm font-medium ${it.overdue ? "text-destructive" : ""}`}>{it.title}</span>
              <span className="text-sm text-muted-foreground">{it.detail}</span>
              <span className="text-xs text-muted-foreground">{KIND[it.kind].label}{it.overdue ? ` · overdue since ${parseDay(it.day).toLocaleDateString(undefined, { month: "short", day: "numeric" })}` : ""}</span>
            </span>
          </button>
        </li>
      ))}
    </ol>
  )
}
