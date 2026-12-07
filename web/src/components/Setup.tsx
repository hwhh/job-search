// First-run Setup, also opened from the header: profile and CV, Mail, model CLI, job boards and LinkedIn
// email. Each step's check runs on the local server (server/setup.mjs); Save writes config.json.
import { useState } from "react"
import { Check, Loader2, Plus, X } from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { runJob, saveSetup, setupCheck, type Company, type Provider, type SetupCheck, type SetupState } from "@/lib/store"

const STEPS = ["Profile", "Email", "AI model", "Companies", "LinkedIn"] as const
const PROVIDERS: Record<Provider, { name: string; install: string; model: string }> = {
  claude: { name: "Claude Code", install: "npm install -g @anthropic-ai/claude-code, then run claude once to sign in", model: "haiku" },
  codex: { name: "Codex CLI", install: "npm install -g @openai/codex, then run codex once to sign in", model: "" },
}

function Toggle({ id, checked, onChange, children }: { id: string; checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label htmlFor={id} className="flex items-center gap-2 text-sm">
      <input id={id} type="checkbox" className="size-4 accent-primary" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {children}
    </label>
  )
}

function Result({ r }: { r: SetupCheck | null }) {
  if (!r) return null
  if (r.error) return <Alert variant="destructive"><AlertDescription>{r.error}</AlertDescription></Alert>
  return null
}

function useCheck() {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<SetupCheck | null>(null)
  const run = async (body: Parameters<typeof setupCheck>[0]) => {
    setBusy(true)
    try {
      const r = await setupCheck(body)
      setResult(r)
      return r
    } catch (e) {
      const r = { error: (e as Error).message }
      setResult(r)
      return r
    } finally {
      setBusy(false)
    }
  }
  return { busy, result, run }
}

export function SetupDialog({ state, open, onOpenChange }: { state: SetupState; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [step, setStep] = useState(0)
  const [profile, setProfile] = useState(state.profile)
  const [places, setPlaces] = useState(state.profile.places.join(", "))
  const [ai, setAi] = useState(state.ai.provider in PROVIDERS ? state.ai : { provider: "claude" as Provider, model: "haiku" })
  const [skip, setSkip] = useState(new Set(state.skipMailboxes))
  const [companies, setCompanies] = useState<Company[]>(state.companies)
  const [add, setAdd] = useState<Company>({ name: "", board: "greenhouse", token: "" })
  const [clearDemo, setClearDemo] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const cv = useCheck(), mail = useCheck(), board = useCheck()
  const set = <K extends keyof typeof profile>(k: K) => (v: (typeof profile)[K]) => setProfile((p) => ({ ...p, [k]: v }))
  const folders = [...new Set(mail.result?.accounts?.flatMap((a) => a.mailboxes) ?? [])].sort()
  const missing = !state.found[ai.provider]

  async function addCompany() {
    const r = await board.run({ kind: "board", board: add.board, token: add.token })
    if (r.error) return
    setCompanies((cs) => [...cs.filter((c) => c.token !== add.token), { ...add, name: add.name.trim() || add.token }])
    setAdd({ name: "", board: add.board, token: "" })
  }

  async function save() {
    setSaving(true)
    setError("")
    try {
      await saveSetup({ profile: { ...profile, places: places.split(",").map((p) => p.trim()).filter(Boolean) }, ai, skipMailboxes: [...skip], companies, clearDemo: clearDemo && state.demo > 0 })
      onOpenChange(false)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Setup</DialogTitle>
          <DialogDescription>Everything stays on this Mac. Nothing runs in the background until you save.</DialogDescription>
        </DialogHeader>
        <nav className="flex flex-wrap gap-1" aria-label="Setup steps">
          {STEPS.map((s, i) => <Button key={s} size="sm" variant={i === step ? "default" : "ghost"} onClick={() => setStep(i)}>{i + 1}. {s}</Button>)}
        </nav>

        {step === 0 && (
          <section className="grid gap-3">
            <div className="grid gap-1.5"><Label htmlFor="su-roles">Target roles</Label><Input id="su-roles" placeholder="Senior SWE · backend, platform" value={profile.roles} onChange={(e) => set("roles")(e.target.value)} /></div>
            <div className="grid gap-1.5">
              <Label htmlFor="su-prefs">What you want (sent to the model with your CV to score roles)</Label>
              <Textarea id="su-prefs" rows={3} placeholder="Senior backend or infrastructure roles at product companies. No on-call heavy SRE." value={profile.preferences} onChange={(e) => set("preferences")(e.target.value)} />
            </div>
            <div className="grid gap-1.5"><Label htmlFor="su-places">Places, comma separated (matched in job locations)</Label><Input id="su-places" placeholder="New York, NYC, Brooklyn" value={places} onChange={(e) => setPlaces(e.target.value)} /></div>
            <Toggle id="su-remote" checked={profile.remoteUS} onChange={set("remoteUS")}>Include US-remote roles</Toggle>
            <Toggle id="su-visa" checked={profile.sponsorship} onChange={set("sponsorship")}>I need H-1B visa sponsorship (shows sponsor labels and tells the model)</Toggle>
            <div className="grid gap-1.5">
              <Label htmlFor="su-cv">CV path (.pdf or .txt; email and phone are stripped before it reaches the model)</Label>
              <div className="flex gap-2">
                <Input id="su-cv" placeholder="~/Documents/CV.pdf" value={profile.cv} onChange={(e) => set("cv")(e.target.value)} />
                <Button variant="outline" disabled={cv.busy} onClick={() => cv.run({ kind: "cv", path: profile.cv })}>{cv.busy ? <Loader2 className="animate-spin" /> : "Check"}</Button>
              </div>
              {cv.result?.chars && <p className="flex items-center gap-1 text-sm text-emerald-600 dark:text-emerald-400"><Check className="size-4" />Read {cv.result.chars.toLocaleString()} characters.</p>}
              <Result r={cv.result} />
            </div>
          </section>
        )}

        {step === 1 && (
          <section className="grid gap-3 text-sm">
            <p>Job mail is read, read-only, from the Mac Mail app, so every account you have there (Gmail, Outlook, iCloud) works with no extra sign-in. macOS only for now.</p>
            <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
              <li>Add your accounts in System Settings &gt; Internet Accounts and let Mail sync.</li>
              <li>Press Check Mail. macOS asks once to let your terminal control Mail: allow it.</li>
              <li>Untick folders you never want read.</li>
            </ol>
            <div><Button variant="outline" disabled={mail.busy} onClick={() => mail.run({ kind: "mail" })}>{mail.busy ? <><Loader2 className="animate-spin" />Asking Mail…</> : "Check Mail"}</Button></div>
            <Result r={mail.result} />
            {mail.result?.accounts && (
              <>
                <p>Accounts: {mail.result.accounts.map((a) => <Badge key={a.name} variant="outline" className="mr-1">{a.name}</Badge>)}</p>
                <div className="grid max-h-56 grid-cols-2 gap-1 overflow-y-auto rounded-md border p-2 sm:grid-cols-3">
                  {folders.map((f) => (
                    <Toggle key={f} id={`su-f-${f}`} checked={!skip.has(f)} onChange={(read) => setSkip((s) => { const n = new Set(s); if (read) n.delete(f); else n.add(f); return n })}>{f}</Toggle>
                  ))}
                </div>
              </>
            )}
          </section>
        )}

        {step === 2 && (
          <section className="grid gap-3 text-sm">
            <p>Emails are classified and roles scored by a model CLI already signed in on this Mac. No API key is stored here.</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {(Object.keys(PROVIDERS) as Provider[]).map((p) => (
                <button key={p} type="button" onClick={() => setAi({ provider: p, model: PROVIDERS[p].model })}
                  className={`rounded-md border p-3 text-left ${ai.provider === p ? "border-primary ring-1 ring-primary" : ""}`}>
                  <div className="font-medium">{PROVIDERS[p].name}</div>
                  <div className={`text-xs ${state.found[p] ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"}`}>{state.found[p] ? `Found: ${state.found[p]}` : "Not found on PATH"}</div>
                </button>
              ))}
            </div>
            {missing && <Alert variant="destructive"><AlertDescription>{PROVIDERS[ai.provider].name} isn't on your PATH, so mail parsing and role scoring won't run. Install it ({PROVIDERS[ai.provider].install}) and restart npm start, or pick the other.</AlertDescription></Alert>}
            <div className="grid gap-1.5"><Label htmlFor="su-model">Model (blank for the CLI's default)</Label><Input id="su-model" value={ai.model} onChange={(e) => setAi({ ...ai, model: e.target.value })} /></div>
          </section>
        )}

        {step === 3 && (
          <section className="grid gap-3 text-sm">
            <p>Companies whose public Greenhouse, Ashby or Lever board is polled daily. The token is the id in the board's URL, e.g. <code>stripe</code> in boards.greenhouse.io/stripe.</p>
            <div className="flex flex-wrap gap-2">
              <Input className="w-40" placeholder="Name" aria-label="Company name" value={add.name} onChange={(e) => setAdd({ ...add, name: e.target.value })} />
              <Select value={add.board} onValueChange={(b) => setAdd({ ...add, board: b as Company["board"] })}>
                <SelectTrigger className="w-32" aria-label="Board"><SelectValue /></SelectTrigger>
                <SelectContent>{["greenhouse", "ashby", "lever"].map((b) => <SelectItem key={b} value={b}>{b}</SelectItem>)}</SelectContent>
              </Select>
              <Input className="w-36" placeholder="token" aria-label="Board token" value={add.token} onChange={(e) => setAdd({ ...add, token: e.target.value })} />
              <Button variant="outline" disabled={board.busy || !add.token} onClick={addCompany}>{board.busy ? <Loader2 className="animate-spin" /> : <Plus />}Add</Button>
            </div>
            <Result r={board.result} />
            <ul className="max-h-64 divide-y overflow-y-auto rounded-md border">
              {companies.length === 0 && <li className="p-2 text-muted-foreground">No companies yet.</li>}
              {companies.map((c) => (
                <li key={`${c.board}-${c.token}`} className="flex items-center gap-2 px-2 py-1">
                  <span className="mr-auto">{c.name} <span className="text-xs text-muted-foreground">{c.board}/{c.token}</span></span>
                  <Button variant="ghost" size="icon" aria-label={`Remove ${c.name}`} onClick={() => setCompanies((cs) => cs.filter((x) => x !== c))}><X /></Button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {step === 4 && (
          <section className="grid gap-3 text-sm">
            <p>LinkedIn has no API that gives individuals their jobs or messages, "Sign in with LinkedIn" only shares your basic profile, and scraping breaks its terms. So the dashboard reads LinkedIn's own notification emails instead.</p>
            <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
              <li>On LinkedIn, open Settings &gt; Communications &gt; Email.</li>
              <li>Turn on emails for Messages and InMail, Job alerts and Job application updates.</li>
              <li>Send them to an address you have in the Mail app (Settings &gt; Sign in &amp; security &gt; Email addresses).</li>
            </ol>
            <p>
              LinkedIn emails found so far: <strong>{state.linkedinEmails}</strong>.{" "}
              {state.configured ? <Button variant="link" className="h-auto p-0" onClick={() => runJob("sync")}>Sync mail now</Button> : "They show up after you save and the first mail sync runs."}
            </p>
            {state.demo > 0 && <Toggle id="su-demo" checked={clearDemo} onChange={setClearDemo}>Clear the demo data when I save</Toggle>}
          </section>
        )}

        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        <DialogFooter>
          {step > 0 && <Button variant="ghost" onClick={() => setStep(step - 1)}>Back</Button>}
          {step < STEPS.length - 1 && <Button variant="outline" onClick={() => setStep(step + 1)}>Next</Button>}
          <Button disabled={saving} onClick={save}>{saving && <Loader2 className="animate-spin" />}Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
