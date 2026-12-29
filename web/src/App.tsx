import { useMemo, useState } from "react"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { RoleDialog } from "@/components/RoleDialog"
import { SuggestionsView } from "@/components/Views"
import { Home } from "@/components/Home"
import { CalendarView } from "@/components/Calendar"
import { QuickSearch } from "@/components/QuickSearch"
import { PipelineBoard } from "@/components/Board"
import { Settings } from "lucide-react"
import { Button } from "@/components/ui/button"
import { SetupDialog } from "@/components/Setup"
import { agendaItems, type ItemDetails } from "@/lib/agenda"
import { useGraph } from "@/lib/graph"
import type { Target } from "@/lib/search"
import { useCollection, useDoc, useSetup, type CalEvent, type CompanyTag, type Email, type MailMeta, type Research, type Role, type ScanMeta, type Suggestion } from "@/lib/store"
import { PrepView } from "@/components/Prep"
import type { Progress } from "@/lib/readiness"

export default function App() {
  const { rows: savedRoles, state } = useCollection<Role>("roles")
  const { rows: suggestions } = useCollection<Suggestion>("suggestions")
  const scan = useDoc<ScanMeta>("meta", "scan")
  const mail = useDoc<MailMeta>("meta", "mail")
  const { rows: emails } = useCollection<Email>("emails")
  const { rows: savedEvents } = useCollection<CalEvent>("events")
  const { rows: research } = useCollection<Research>("research")
  const { rows: tags } = useCollection<CompanyTag>("companies")
  const { rows: progress } = useCollection<Progress>("readiness")
  const [selection, setSelection] = useState<string | ItemDetails | null>(null)
  const [adding, setAdding] = useState(false)
  const [tab, setTab] = useState("home")
  const { value: graph, state: graphState } = useGraph()
  // The search result a view should scroll to and show (a suggestion, a calendar day).
  // n remounts the view on every pick, so it starts fresh on the result even if the same one is picked again.
  const [seek, setSeek] = useState<(Target & { n: number }) | null>(null)
  const { value: setup } = useSetup()
  const [setupOpen, setSetupOpen] = useState<boolean | null>(null)
  // First run (no config.json): Setup opens by itself once.
  const showSetup = setupOpen ?? (setup ? !setup.configured : false)
  const profile = setup?.profile

  const roles = graph.roles ?? savedRoles
  const events = graph.events ?? savedEvents
  const agenda = useMemo(() => agendaItems(roles, emails, events, graph), [roles, emails, events, graph])
  const sources = useMemo(() => ({ roles, emails, suggestions, research, tags, agenda, status: graph.status }), [roles, emails, suggestions, research, tags, agenda, graph.status])
  const switchTab = (t: string) => { setTab(t); setSeek(null) }
  const go = (t: Target) => {
    if (t.kind === "role") return setSelection(t.id)
    setTab(t.kind === "tab" ? t.tab : { suggestion: "suggestions", day: "calendar" }[t.kind])
    setSeek({ ...t, n: Date.now() })
  }
  const item = typeof selection === "string" ? null : selection
  const role = roles.find((r) => r.id === (typeof selection === "string" ? selection : item?.roleId)) ?? null

  const notice = { loading: "Loading…", error: "Can't reach the local server. Start it with: npm start", ready: "" }[state]

  return (
    <div className="mx-auto grid max-w-7xl gap-4 px-4 py-4 sm:px-6">
      {/* Tabs unmount when hidden, so a picked result is dropped on any tab change or it would re-apply on return. */}
      <Tabs value={tab} onValueChange={switchTab} className="gap-4">
        <header className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <h1 className="text-lg font-semibold tracking-tight">Job search</h1>
          <TabsList className="order-last w-full justify-start overflow-x-auto sm:order-none sm:w-fit">
            <TabsTrigger value="home">Home</TabsTrigger>
            <TabsTrigger value="pipeline">Pipeline</TabsTrigger>
            <TabsTrigger value="calendar">Calendar</TabsTrigger>
            <TabsTrigger value="suggestions">Suggestions</TabsTrigger>
            <TabsTrigger value="prep">Prep</TabsTrigger>
          </TabsList>
          <div className="ml-auto flex items-center gap-2">
            <QuickSearch sources={sources} onGo={go} />
            <Button variant="outline" size="icon" aria-label="Setup" onClick={() => setSetupOpen(true)}><Settings /></Button>
          </div>
        </header>

        {notice && <p className="text-sm text-muted-foreground">{notice}</p>}
        {!!setup?.demo && (
          <p className="flex flex-wrap items-center gap-2 rounded-md border border-dashed px-3 py-2 text-sm">
            You're looking at demo data with made-up companies.
            <Button size="sm" variant="link" className="h-auto p-0" onClick={() => setSetupOpen(true)}>Finish Setup to use your own</Button>
          </p>
        )}

        <TabsContent value="home"><Home graph={graph} state={graphState} roles={roles} emails={emails} events={events} mail={mail} onOpenRole={setSelection} onOpenItem={setSelection} onPipeline={() => switchTab("pipeline")} /></TabsContent>
        <TabsContent value="pipeline"><PipelineBoard roles={roles} graph={graph} onOpenRole={setSelection} onAdd={() => setAdding(true)} /></TabsContent>
        <TabsContent value="calendar"><CalendarView key={seek?.kind === "day" ? seek.n : 0} graph={graph} roles={roles} items={agenda} onOpenItem={setSelection} seek={seek?.kind === "day" ? seek : undefined} /></TabsContent>
        <TabsContent value="suggestions">{profile && <SuggestionsView key={seek?.kind === "suggestion" ? seek.n : 0} suggestions={suggestions} tags={tags} scan={scan} profile={profile} seek={seek?.kind === "suggestion" ? seek : undefined} />}</TabsContent>
        <TabsContent value="prep"><PrepView roles={roles} research={research} progress={progress} /></TabsContent>
      </Tabs>

      {(adding || role || item) && (
        <RoleDialog research={research} suggestions={suggestions} events={events} meetings={graph.meetings} role={role} item={item} onClose={() => { setSelection(null); setAdding(false) }} />
      )}
      {setup && showSetup && <SetupDialog state={setup} open onOpenChange={setSetupOpen} />}
    </div>
  )
}
