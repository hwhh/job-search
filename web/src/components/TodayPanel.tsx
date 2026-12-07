import { useEffect, useState } from "react"
import { AlertTriangle, Bell, CalendarClock, CheckCircle2, Clock, Flag, Mail, Sparkles, Video, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { Priority } from "@/lib/agenda"
import { daysUntil, shortDate } from "@/lib/dates"
import { TONE, type Tone } from "@/lib/tone"

const LOOK: Record<Priority["kind"], { icon: typeof Bell; tone: Tone }> = {
  interview: { icon: Video, tone: "violet" },
  overdue: { icon: AlertTriangle, tone: "rose" },
  reply: { icon: Mail, tone: "sky" },
  step: { icon: CalendarClock, tone: "blue" },
  nostep: { icon: Flag, tone: "amber" },
  followup: { icon: Clock, tone: "amber" },
  email: { icon: Mail, tone: "sky" },
  matches: { icon: Sparkles, tone: "emerald" },
}

// Wide screens have room to keep the panel docked beside the page; narrower ones show it over the page.
const WIDE = "(min-width: 1280px)"
const wide = () => window.matchMedia(WIDE).matches

// Wide screens remember open/closed (open by default). Narrow screens always start closed: there it covers the page.
export function useTodayPanel() {
  const [open, setOpen] = useState(() => wide() && localStorage.getItem("todayPanel") !== "closed")
  useEffect(() => { if (wide()) localStorage.setItem("todayPanel", open ? "open" : "closed") }, [open])
  return [open, setOpen] as const
}

export function TodayBell({ items, open, onToggle }: { items: Priority[]; open: boolean; onToggle: () => void }) {
  const urgent = items.some((p) => p.urgent)
  return (
    <Button variant="outline" size="icon" className="relative rounded-full" aria-label={`Today: ${items.length} priorities`} aria-expanded={open} onClick={onToggle}>
      <Bell />
      {items.length > 0 && <span className={`absolute -top-1 -right-1 grid h-5 min-w-5 place-items-center rounded-full px-1 text-[11px] font-semibold tabular-nums text-white ${urgent ? "bg-rose-500" : "bg-primary"}`}>{items.length}</span>}
    </Button>
  )
}

// Sections in the order their most pressing item ranks; within each, items keep the ranking from lib/agenda.ts.
const SECTION: Record<Priority["kind"], string> = {
  interview: "Up next", overdue: "Up next", step: "Up next",
  reply: "Replies waiting", email: "Replies waiting",
  followup: "Follow up", nostep: "Follow up",
  matches: "New matches",
}
const FOLD = 3

function sections(items: Priority[]) {
  const map = new Map<string, Priority[]>()
  for (const p of items) map.set(SECTION[p.kind], [...(map.get(SECTION[p.kind]) ?? []), p])
  return [...map]
}

const when = (day: string) => {
  const d = daysUntil(day)
  return d === 0 ? "Today" : d === 1 ? "Tomorrow" : d === -1 ? "Yesterday" : shortDate(day)
}

// Notification-centre style list of what to do first, ranked by the rules in lib/agenda.ts.
export function TodayPanel({ items, open, onClose, onOpenRole, onTab }: { items: Priority[]; open: boolean; onClose: () => void; onOpenRole: (id: string) => void; onTab: (tab: string) => void }) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  useEffect(() => {
    if (!open) return
    const esc = (e: KeyboardEvent) => e.key === "Escape" && !wide() && onClose()
    window.addEventListener("keydown", esc)
    return () => window.removeEventListener("keydown", esc)
  }, [open, onClose])
  if (!open) return null

  const date = new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })
  const go = (p: Priority) => {
    if (p.roleId) onOpenRole(p.roleId)
    else if (p.tab) onTab(p.tab)
    if (!wide()) onClose()
  }
  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/30 xl:hidden" onClick={onClose} />
      <aside aria-label="Today" className="fixed inset-x-2 top-2 bottom-2 z-40 flex flex-col overflow-hidden rounded-2xl border bg-popover/95 text-popover-foreground shadow-2xl ring-1 ring-black/5 backdrop-blur-xl sm:inset-x-auto sm:right-4 sm:top-4 sm:bottom-4 sm:w-96 xl:sticky xl:inset-auto xl:top-4 xl:my-4 xl:h-[calc(100vh-2rem)] xl:w-88 xl:shrink-0 xl:shadow-sm">
        <header className="flex items-center gap-3 border-b px-4 py-3">
          <div className="grid min-w-0">
            <h2 className="text-sm font-semibold">Today</h2>
            <p className="truncate text-xs text-muted-foreground">{date}</p>
          </div>
          {items.length > 0 && <span className="ml-auto rounded-full bg-muted px-2 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">{items.length} open</span>}
          <Button variant="ghost" size="icon" className={`size-7 rounded-full ${items.length ? "" : "ml-auto"}`} aria-label="Close Today" onClick={onClose}><X /></Button>
        </header>
        <div className="flex-1 overflow-y-auto pb-2">
          {items.length === 0 && (
            <div className="grid place-items-center gap-2 px-6 py-16 text-center">
              <CheckCircle2 className={`size-8 ${TONE.emerald.text}`} />
              <p className="text-sm font-medium">You're all caught up</p>
              <p className="text-xs text-muted-foreground">No interviews today or tomorrow, nothing overdue and no replies waiting.</p>
            </div>
          )}
          {sections(items).map(([name, list]) => {
            const all = expanded[name] || list.length <= FOLD + 1
            return (
              <section key={name} aria-label={name} className="px-2 pt-3">
                <h3 className="flex items-center gap-2 px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {name}<span className="tabular-nums font-medium">{list.length}</span>
                </h3>
                <ol className="grid">
                  {(all ? list : list.slice(0, FOLD)).map((p) => <Row key={p.id} p={p} onGo={p.roleId || p.tab ? () => go(p) : undefined} />)}
                </ol>
                {!all && <button onClick={() => setExpanded((m) => ({ ...m, [name]: true }))} className="mx-2 mt-0.5 rounded-md px-1 py-1 text-xs font-medium text-muted-foreground hover:text-foreground">Show {list.length - FOLD} more</button>}
              </section>
            )
          })}
        </div>
      </aside>
    </>
  )
}

function Row({ p, onGo }: { p: Priority; onGo?: () => void }) {
  const look = LOOK[p.kind]
  return (
    <li>
      <button disabled={!onGo} onClick={onGo} title={p.why} className="flex w-full gap-3 rounded-lg px-2 py-2 text-left transition-colors enabled:hover:bg-accent">
        <span className={`mt-0.5 grid size-7 shrink-0 place-items-center rounded-full ${TONE[look.tone].chip}`}><look.icon className="size-3.5" /></span>
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="flex items-baseline gap-2">
            <span className={`truncate text-sm font-medium ${p.urgent ? "text-destructive" : ""}`}>{p.title}</span>
            {p.day && <span className={`ml-auto shrink-0 text-[11px] tabular-nums ${p.urgent ? "font-medium text-destructive" : "text-muted-foreground"}`}>{when(p.day)}</span>}
          </span>
          <span className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">{p.detail}</span>
        </span>
      </button>
    </li>
  )
}
