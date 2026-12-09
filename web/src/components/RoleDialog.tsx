import { useEffect, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { CompanyBrief, findBrief } from "@/components/Brief"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { SOURCES, SPONSOR, STAGES, safeUrl } from "@/lib/model"
import { eventTime } from "@/lib/agenda"
import { deleteDoc, patchDoc, saveDoc, type CalEvent, type Research, type Role, type Suggestion } from "@/lib/store"
import { EMAIL_TONE, chip } from "@/lib/tone"

const blank: Role = { id: "", company: "", title: "", stage: "shortlist", source: "Career site" }

export function RoleDialog({ role, open, onOpenChange, research, suggestions, events }: { role: Role | null; open: boolean; onOpenChange: (o: boolean) => void; research: Research[]; suggestions: Suggestion[]; events: CalEvent[] }) {
  const [r, setR] = useState<Role>(blank)
  const [error, setError] = useState("")
  const [confirmDelete, setConfirmDelete] = useState(false)
  useEffect(() => {
    if (open) {
      setR(role ?? blank)
      setError("")
      setConfirmDelete(false)
    }
  }, [open, role])

  const set = (k: keyof Role) => (v: string) => setR((x) => ({ ...x, [k]: v }))

  async function save(e: React.FormEvent) {
    e.preventDefault()
    const id = r.id || `r${Date.now().toString(36)}`
    // activity is owned by the LinkedIn job; leave it out so an entry added while this window is open survives.
    const { id: _drop, activity: _activity, ...rest } = r
    void _drop
    void _activity
    const stageChanged = !role || role.stage !== r.stage
    const data = { ...rest, link: safeUrl(r.link) ?? "", updated: Date.now(), stageAt: stageChanged ? Date.now() : (r.stageAt ?? Date.now()) }
    try {
      await (role ? patchDoc("roles", id, data) : saveDoc("roles", id, data))
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save. Try again.")
    }
  }

  async function remove() {
    if (!confirmDelete) return setConfirmDelete(true)
    try {
      await deleteDoc("roles", r.id)
      onOpenChange(false)
    } catch {
      setError("Could not delete. Try again.")
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={`max-h-[92vh] overflow-y-auto ${role ? "sm:max-w-5xl" : "sm:max-w-xl"}`}>
        <DialogHeader>
          <DialogTitle>{role ? `${role.company}` : "Add a role"}</DialogTitle>
        </DialogHeader>
        <div className={role ? "grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]" : ""}>
        <form id="role-form" onSubmit={save} className="grid content-start gap-4 sm:grid-cols-2">
          <Field label="Company" id="f-company"><Input id="f-company" required value={r.company} onChange={(e) => set("company")(e.target.value)} /></Field>
          <Field label="Role" id="f-title"><Input id="f-title" value={r.title ?? ""} onChange={(e) => set("title")(e.target.value)} /></Field>
          <Field label="Stage" id="f-stage">
            <Select value={r.stage} onValueChange={set("stage")}>
              <SelectTrigger id="f-stage" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{STAGES.map((s) => <SelectItem key={s.key} value={s.key}>{s.label}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Source" id="f-source">
            <Select value={r.source ?? "Career site"} onValueChange={set("source")}>
              <SelectTrigger id="f-source" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{SOURCES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Next step" id="f-next" wide><Input id="f-next" placeholder="Recruiter call, send thank-you…" value={r.next ?? ""} onChange={(e) => set("next")(e.target.value)} /></Field>
          <Field label="Next step date" id="f-date"><Input id="f-date" type="date" value={r.nextDate ?? ""} onChange={(e) => set("nextDate")(e.target.value)} /></Field>
          <Field label="Job link" id="f-link"><Input id="f-link" type="url" placeholder="https://" value={r.link ?? ""} onChange={(e) => set("link")(e.target.value)} /></Field>
          <Field label="Notes" id="f-notes" wide><Textarea id="f-notes" rows={4} value={r.notes ?? ""} onChange={(e) => set("notes")(e.target.value)} /></Field>
        </form>
        {role && (
          <div className="grid content-start gap-4">
            <CompanyPanel company={role.company} research={research} suggestions={suggestions} />
            <Meetings events={events.filter((e) => e.roleId === role.id)} />
            {!!role.activity?.length && <Activity items={role.activity} />}
          </div>
        )}
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter className="gap-2 sm:justify-between">
          {role ? <Button type="button" variant="destructive" onClick={remove}>{confirmDelete ? "Click again to delete" : "Delete"}</Button> : <span />}
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" form="role-form">Save</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function Field({ label, id, wide, children }: { label: string; id: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <div className={`grid gap-2 ${wide ? "sm:col-span-2" : ""}`}>
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  )
}

// Right-hand side of the role window: what the company is and how it interviews.
function CompanyPanel({ company, research, suggestions }: { company: string; research: Research[]; suggestions: Suggestion[] }) {
  const sponsor = SPONSOR[suggestions.find((s) => s.company.toLowerCase() === company.toLowerCase() && s.sponsor)?.sponsor ?? ""]
  return (
    <aside aria-label={`About ${company}`} className="grid content-start gap-3 rounded-xl border bg-muted/30 p-4 lg:max-h-[70vh] lg:overflow-y-auto">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">About {company}</h3>
        {sponsor && <Badge variant="outline" className={chip(sponsor.tone === "good" ? "emerald" : "amber")}>{sponsor.label}</Badge>}
      </div>
      <CompanyBrief company={company} brief={findBrief(research, company)} />
    </aside>
  )
}

// This role's Calendar events: upcoming soonest first, then past ones, newest first.
function Meetings({ events }: { events: CalEvent[] }) {
  if (!events.length) return null
  const now = new Date().toISOString()
  const upcoming = events.filter((e) => e.start >= now).sort((a, b) => a.start.localeCompare(b.start))
  const past = events.filter((e) => e.start < now).sort((a, b) => b.start.localeCompare(a.start))
  return (
    <section aria-label="Calendar" className="grid gap-2 rounded-xl border p-4">
      <h3 className="font-semibold">Calendar</h3>
      <ol className="grid gap-2">
        {[...upcoming, ...past].map((e) => (
          <li key={e.id} className={`flex flex-wrap items-baseline gap-x-2 text-sm ${e.start < now ? "text-muted-foreground" : ""}`}>
            <span className="tabular-nums text-xs text-muted-foreground">{new Date(e.start).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })} · {eventTime(e.start)}</span>
            <span>{e.title}</span>
          </li>
        ))}
      </ol>
    </section>
  )
}

// Emails linked to this role by the LinkedIn job, newest first.
function Activity({ items }: { items: NonNullable<Role["activity"]> }) {
  return (
    <section aria-label="Activity" className="grid gap-2 rounded-xl border p-4">
      <h3 className="font-semibold">Activity</h3>
      <ol className="grid gap-2">
        {[...items].reverse().map((a) => (
          <li key={a.emailId} className="grid gap-0.5 text-sm">
            <span className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className={chip(EMAIL_TONE[a.type] ?? "slate")}>{a.type.replace(/_/g, " ")}</Badge>
              <span className="text-xs text-muted-foreground">{new Date(a.at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}{a.from ? ` · ${a.from}` : ""}</span>
            </span>
            <span className="text-muted-foreground">{a.summary}</span>
          </li>
        ))}
      </ol>
    </section>
  )
}
