import { useCallback, useMemo, useState } from "react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { RoleDialog } from "@/components/RoleDialog"
import { InboxCard, NextUpCard, SuggestionsView } from "@/components/Views"
import { TodayBell, TodayPanel, useTodayPanel } from "@/components/TodayPanel"
import { CalendarView } from "@/components/Calendar"
import { QuickSearch } from "@/components/QuickSearch"
import { PipelineBoard } from "@/components/Board"
import { CalendarClock, Send, Settings, Sparkles, Workflow } from "lucide-react"
import { Button } from "@/components/ui/button"
import { SetupDialog } from "@/components/Setup"
import { TONE, type Tone } from "@/lib/tone"
import { GOOD_FIT, fit } from "@/lib/fit"
import { daysUntil } from "@/lib/dates"
import { ACTIVE } from "@/lib/model"
import { agendaItems, buildPriorities } from "@/lib/agenda"
import type { Target } from "@/lib/search"
import { useCollection, useDoc, useSetup, type CalEvent, type CompanyTag, type Email, type MailMeta, type Research, type Role, type ScanMeta, type Suggestion } from "@/lib/store"
import { PrepView } from "@/components/Prep"
import type { Progress } from "@/lib/readiness"

export default function App() {
  const { rows: roles, state } = useCollection<Role>("roles")
  const { rows: suggestions } = useCollection<Suggestion>("suggestions")
  const scan = useDoc<ScanMeta>("meta", "scan")
  const mail = useDoc<MailMeta>("meta", "mail")
  const { rows: emails } = useCollection<Email>("emails")
  const { rows: events } = useCollection<CalEvent>("events")
  const { rows: research } = useCollection<Research>("research")
  const { rows: tags } = useCollection<CompanyTag>("companies")
  const { rows: progress } = useCollection<Progress>("readiness")
  const [openId, setOpenId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [tab, setTab] = useState("overview")
  const [todayOpen, setTodayOpen] = useTodayPanel()
  // The search result a view should scroll to and show (an Inbox email, a suggestion, a calendar day).
  // n remounts the view on every pick, so it starts fresh on the result even if the same one is picked again.
  const [seek, setSeek] = useState<(Target & { n: number }) | null>(null)
  const closeToday = useCallback(() => setTodayOpen(false), [setTodayOpen])
  const { value: setup } = useSetup()
  const [setupOpen, setSetupOpen] = useState<boolean | null>(null)
  // First run (no config.json): Setup opens by itself once.
  const showSetup = setupOpen ?? (setup ? !setup.configured : false)
  const profile = setup?.profile
  const subtitle = profile ? [profile.roles, [...profile.places.slice(0, 1), ...(profile.remoteUS ? ["US remote"] : [])].join(" or ")].filter(Boolean).join(" · ") : ""

  const priorities = useMemo(() => buildPriorities(roles, emails, suggestions, events), [roles, emails, suggestions, events])
  const sources = useMemo(() => ({ roles, emails, suggestions, research, tags, priorities, agenda: agendaItems(roles, emails, events) }), [roles, emails, events, suggestions, research, tags, priorities])
  const go = (t: Target) => {
    if (t.kind === "role") return setOpenId(t.id)
    setTab(t.kind === "tab" ? t.tab : { email: "overview", suggestion: "suggestions", day: "calendar" }[t.kind])
    setSeek({ ...t, n: Date.now() })
  }
  const open = roles.filter((r) => r.stage !== "closed")
  const kpis = [
    { label: "In process", icon: Workflow, tone: "violet" as Tone, value: open.filter((r) => ACTIVE.includes(r.stage)).length, hint: "screen to offer" },
    { label: "Applications out", icon: Send, tone: "sky" as Tone, value: open.filter((r) => r.stage !== "shortlist").length, hint: `${open.filter((r) => r.stage === "shortlist").length} on shortlist` },
    { label: "Due this week", icon: CalendarClock, tone: "amber" as Tone, value: open.filter((r) => r.nextDate && daysUntil(r.nextDate) <= 7).length, hint: `${open.filter((r) => r.nextDate && daysUntil(r.nextDate) < 0).length} overdue` },
    { label: "New matches", icon: Sparkles, tone: "emerald" as Tone, value: new Set(suggestions.filter((s) => s.status === "new" && fit(s) >= GOOD_FIT).map((s) => s.company)).size, hint: `companies with a ${GOOD_FIT}+ role` },
  ]
  const role = roles.find((r) => r.id === openId) ?? null

  const notice = { loading: "Loading…", error: "Can't reach the local server. Start it with: npm start", ready: "" }[state]

  return (
    <div className="mx-auto flex max-w-[110rem] items-start gap-6 px-4 sm:px-6">
    <div className="mx-auto grid max-w-7xl min-w-0 flex-1 gap-6 py-6 sm:py-8">
      <header className="flex items-start gap-4">
        <div className="mr-auto">
          <h1 className="text-3xl font-semibold tracking-tight">Job search</h1>
          {subtitle && <p className="text-muted-foreground">{subtitle}</p>}
        </div>
        <div className="flex items-center gap-2">
          <QuickSearch sources={sources} onGo={go} />
          <Button variant="outline" size="icon" aria-label="Setup" onClick={() => setSetupOpen(true)}><Settings /></Button>
          <TodayBell items={priorities} open={todayOpen} onToggle={() => setTodayOpen((o) => !o)} />
        </div>
      </header>

      {notice && <p className="text-sm text-muted-foreground">{notice}</p>}
      {!!setup?.demo && (
        <p className="flex flex-wrap items-center gap-2 rounded-md border border-dashed px-3 py-2 text-sm">
          You're looking at demo data with made-up companies.
          <Button size="sm" variant="link" className="h-auto p-0" onClick={() => setSetupOpen(true)}>Finish Setup to use your own</Button>
        </p>
      )}

      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {kpis.map((k) => (
          <Card key={k.label} className="gap-1 py-4">
            <CardHeader className="px-4">
              <CardDescription className="flex items-center gap-2"><span className={`grid size-7 place-items-center rounded-md ${TONE[k.tone].chip}`}><k.icon className="size-4" /></span>{k.label}</CardDescription>
              <CardTitle className="text-3xl tabular-nums">{k.value}</CardTitle>
            </CardHeader>
            <CardContent className="px-4 text-xs text-muted-foreground">{k.hint}</CardContent>
          </Card>
        ))}
      </section>

      {/* Tabs unmount when hidden, so a picked result is dropped on any tab change or it would re-apply on return. */}
      <Tabs value={tab} onValueChange={(t) => { setTab(t); setSeek(null) }} className="gap-4">
        <TabsList className="w-full justify-start overflow-x-auto sm:w-fit">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="calendar">Calendar</TabsTrigger>
          <TabsTrigger value="pipeline">Pipeline</TabsTrigger>
          <TabsTrigger value="suggestions">Suggestions</TabsTrigger>
          <TabsTrigger value="prep">Prep</TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
          <NextUpCard roles={roles} onOpenRole={setOpenId} />
          <InboxCard key={seek?.kind === "email" ? seek.n : 0} emails={emails} roles={roles} mail={mail} seek={seek?.kind === "email" ? seek : undefined} />
        </TabsContent>
        <TabsContent value="calendar"><CalendarView key={seek?.kind === "day" ? seek.n : 0} roles={roles} emails={emails} events={events} onOpenRole={setOpenId} seek={seek?.kind === "day" ? seek : undefined} /></TabsContent>
        <TabsContent value="pipeline"><PipelineBoard roles={roles} emails={emails} onOpenRole={setOpenId} onAdd={() => setAdding(true)} /></TabsContent>
        <TabsContent value="suggestions">{profile && <SuggestionsView key={seek?.kind === "suggestion" ? seek.n : 0} suggestions={suggestions} tags={tags} scan={scan} profile={profile} seek={seek?.kind === "suggestion" ? seek : undefined} />}</TabsContent>
        <TabsContent value="prep"><PrepView roles={roles} research={research} progress={progress} /></TabsContent>
      </Tabs>

      <p className="text-xs text-muted-foreground">Runs on your Mac. Data lives in data/jobs.db.</p>

      <RoleDialog research={research} suggestions={suggestions} events={events} role={adding ? null : role} open={adding || !!openId} onOpenChange={(o) => { if (!o) { setOpenId(null); setAdding(false) } }} />
    </div>
    {setup && showSetup && <SetupDialog state={setup} open onOpenChange={setSetupOpen} />}
    <TodayPanel items={priorities} open={todayOpen} onClose={closeToday} onOpenRole={setOpenId} onTab={setTab} />
    </div>
  )
}
