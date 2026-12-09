import { useEffect, useMemo, useRef, useState } from "react"
import { Award, CalendarPlus, CheckCheck, ClipboardList, ExternalLink, Mail, Plus, Search, Send, Sparkles, UserRound, Video, X, XCircle } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { ReplyDraft } from "@/components/ReplyDraft"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { GOOD_FIT, STRONG_MATCH, fit } from "@/lib/fit"
import { daysUntil, relDays, shortDate } from "@/lib/dates"
import { EMAIL_TONE, STAGE_TONE, TONE, chip } from "@/lib/tone"
import { COMPANY_SECTORS, COMPANY_STAGES, SPONSOR, safeUrl, stageLabel } from "@/lib/model"
import { EMAIL_LABEL, addFromMail, companyKey, emailText, fromPerson, inboxGroups, sameCompany, type MailGroup } from "@/lib/mail"
import { matches, suggestionText, tagMatches } from "@/lib/search"
import { patchDoc, runJob, saveDoc, type Email, type CompanyTag, type EmailType, type MailMeta, type Profile, type Role, type ScanMeta, type Suggestion } from "@/lib/store"

// Roles with a next-step date, soonest first.
export function NextUpCard({ roles, onOpenRole }: { roles: Role[]; onOpenRole: (id: string) => void }) {
  const items = roles.filter((r) => r.stage !== "closed" && r.nextDate).map((r) => ({ key: r.id, dot: TONE[STAGE_TONE[r.stage]].dot, day: r.nextDate!, title: `${r.company} · ${r.next || "Next step"}`, sub: stageLabel(r.stage), open: () => onOpenRole(r.id) }))
    .sort((a, b) => a.day.localeCompare(b.day)).slice(0, 10)
  return (
    <Card>
      <CardHeader>
        <CardTitle>Next up</CardTitle>
        <CardDescription>Interviews and follow-ups by date</CardDescription>
      </CardHeader>
      <CardContent>
        {items.length === 0 && <p className="text-sm text-muted-foreground">Nothing scheduled. Open a role and set a next-step date.</p>}
        <ol className="grid">
          {items.map((it) => {
            const d = daysUntil(it.day)
            return (
              <li key={it.key}>
                <button onClick={it.open} className="grid w-full grid-cols-[4.5rem_1fr] gap-3 rounded-md px-2 py-2 text-left hover:bg-muted">
                  <span className={`text-sm font-semibold tabular-nums ${d < 0 ? "text-destructive" : ""}`}>{shortDate(it.day)}</span>
                  <span className="grid">
                    <span className="flex items-center gap-2 text-sm font-medium"><span className={`size-2 shrink-0 rounded-full ${it.dot}`} />{it.title}</span>
                    <span className="text-xs text-muted-foreground">{relDays(d)} · {it.sub}</span>
                  </span>
                </button>
              </li>
            )
          })}
        </ol>
      </CardContent>
    </Card>
  )
}

// Inbox sections, in this order: booked interviews (few, and time-critical), what waits on your answer, then
// updates you only need to see. Within a section the most pressing type comes first (list order), then the newest.
const INBOX_SECTIONS: { name: string; types: EmailType[] }[] = [
  { name: "Scheduled", types: ["interview_scheduled"] },
  { name: "Needs reply", types: ["offer", "interview_request", "assessment", "recruiter_outreach"] },
  { name: "Updates", types: ["rejection", "application_received", "job_alert", "other"] },
]
const typeRank = (t?: EmailType) => INBOX_SECTIONS.flatMap((x) => x.types).indexOf(t!)
const INBOX_FOLD = 4
const EMAIL_ICON: Record<EmailType, typeof Mail> = {
  offer: Award, interview_request: CalendarPlus, assessment: ClipboardList, recruiter_outreach: UserRound,
  interview_scheduled: Video, rejection: XCircle, application_received: Send, job_alert: Mail, other: Mail,
}
const fmtDay = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" })

// Parsed job emails waiting for you, one row per company and email type (older repeats fold under the newest).
// Filter by type, search, and clear what's shown in one go. Actions change this dashboard only; a reply is drafted
// here but opened in Mail for you to send.
export function InboxCard({ emails, roles, mail, seek }: { emails: Email[]; roles: Role[]; mail: MailMeta | null; seek?: { id: string } }) {
  const [error, setError] = useState("")
  const [type, setType] = useState<EmailType | "all">("all")
  // Opened from quick search (App remounts this card per pick): start on that email's company, or its subject.
  const [q, setQ] = useState(() => {
    const e = seek && emails.find((x) => x.id === seek.id)
    return e ? e.company || e.subject : ""
  })
  const [unfolded, setUnfolded] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { if (seek) ref.current?.scrollIntoView({ behavior: "smooth", block: "start" }) }, [seek])
  const groups = useMemo(() => {
    const rank = (g: MailGroup) => typeRank(g.emails[0].type)
    return inboxGroups(emails.filter((e) => e.status === "new")).sort((a, b) => rank(a) - rank(b) || b.emails[0].received.localeCompare(a.emails[0].received))
  }, [emails])
  const counts = new Map<EmailType, number>()
  for (const g of groups) counts.set(g.emails[0].type!, (counts.get(g.emails[0].type!) ?? 0) + 1)
  // A filter whose last row was just cleared falls back to All.
  const active = type !== "all" && counts.has(type) ? type : "all"
  const shown = groups
    .filter((g) => active === "all" || g.emails[0].type === active)
    .filter((g) => !q.trim() || g.emails.some((e) => matches(emailText(e), q)))
  const unparsed = emails.filter((e) => e.status === "unparsed").length
  const act = (p: Promise<unknown>) => p.catch((e) => setError(e.message))
  const doneAll = (list: Email[]) => Promise.all(list.map((e) => patchDoc("emails", e.id, { status: "done" })))
  // The linked role (set by link.mjs) wins; otherwise match an open role by company.
  const roleOf = (e: Email) => (e.roleId && roles.find((r) => r.id === e.roleId)) || roles.find((r) => r.stage !== "closed" && sameCompany(e.company, r.company))
  // Bulk "done" leaves a rejection whose card is still open, so it can't vanish without its Close button being used.
  const needsClose = (e: Email) => {
    const r = roleOf(e)
    return e.type === "rejection" && !!r && r.stage !== "closed"
  }
  const bulk = (list: MailGroup[]) => list.filter((g) => !needsClose(g.emails[0])).flatMap((g) => g.emails)

  return (
    <Card ref={ref} className="scroll-mt-4">
      <CardHeader>
        <CardTitle>Inbox</CardTitle>
        <CardDescription>{mail?.syncedAt ? `Mail synced ${new Date(mail.syncedAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}${unparsed ? ` · ${unparsed} waiting to be read` : ""}` : "Recruiter replies, application updates and LinkedIn job alerts"}</CardDescription>
        <CardAction><Button size="sm" variant="ghost" onClick={() => act(runJob("sync"))}>Sync now</Button></CardAction>
      </CardHeader>
      <CardContent className="grid gap-1">
        {error && <p className="text-sm text-destructive">{error}</p>}
        {mail?.errors?.length ? <p className="px-2 text-xs text-muted-foreground" title={mail.errors.join("\n")}>Skipped: {mail.errors.map((m) => m.replace(/^(.*?): (.*)$/, "$1 ($2)")).join(", ")}</p> : null}
        {!mail?.syncedAt && (
          <p className="flex gap-2 text-sm text-muted-foreground"><Mail className="mt-0.5 size-4 shrink-0" />Add your email accounts to the Mac Mail app, then press Sync now. Job emails are read from Mail and nothing in it is changed.</p>
        )}
        {mail?.syncedAt && groups.length === 0 && <p className="text-sm text-muted-foreground">Nothing waiting. LinkedIn alerts go straight to Suggestions.</p>}
        {groups.length > 0 && (
          <div className="grid gap-2 pb-2">
            <div className="flex flex-wrap gap-1" role="group" aria-label="Filter by type">
              {([["all", groups.length], ...counts] as [EmailType | "all", number][]).map(([t, n]) => (
                <Button key={t} size="xs" variant={active === t ? "secondary" : "ghost"} aria-pressed={active === t} onClick={() => setType(t)}>
                  {t === "all" ? "All" : EMAIL_LABEL[t]} <span className="tabular-nums text-muted-foreground">{n}</span>
                </Button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-40 flex-1">
                <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input placeholder="Search company, subject or summary" aria-label="Search the inbox" className="h-8 pl-8" value={q} onChange={(e) => setQ(e.target.value)} />
              </div>
              {shown.length > 0 && <Button size="sm" variant="outline" onClick={() => act(doneAll(bulk(shown)))}><CheckCheck />Mark {shown.length === groups.length ? "all" : shown.length} done</Button>}
            </div>
          </div>
        )}
        {groups.length > 0 && shown.length === 0 && <p className="px-2 text-sm text-muted-foreground">Nothing matches.</p>}
        {INBOX_SECTIONS.map((sec) => {
          const list = shown.filter((g) => sec.types.includes(g.emails[0].type!))
          if (!list.length) return null
          const all = expanded[sec.name] || list.length <= INBOX_FOLD + 1
          return (
            <section key={sec.name} aria-label={sec.name} className="grid pt-2">
              <h3 className="flex items-center gap-2 px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                {sec.name}<span className="font-medium tabular-nums">{list.length}</span>
                {sec.name === "Updates" && <Button size="xs" variant="ghost" className="ml-auto h-6 normal-case tracking-normal" onClick={() => act(doneAll(bulk(list)))}><CheckCheck />Mark these done</Button>}
              </h3>
              <ol className="grid">
                {(all ? list : list.slice(0, INBOX_FOLD)).map((g) => {
                  const [e, ...older] = g.emails
                  const target = g.emails.find(fromPerson)
                  const role = roleOf(e)
                  const live = role && role.stage !== "closed"
                  const done = () => act(doneAll(g.emails))
                  const tone = EMAIL_TONE[e.type!] ?? "slate"
                  const Icon = EMAIL_ICON[e.type!] ?? Mail
                  return (
                    <li key={g.key} className="group flex gap-3 rounded-lg px-2 py-2 hover:bg-muted/60">
                      <span className={`mt-0.5 grid size-7 shrink-0 place-items-center rounded-full ${TONE[tone].chip}`}><Icon className="size-3.5" /></span>
                      <div className="grid min-w-0 flex-1 gap-0.5">
                        <div className="flex items-baseline gap-2">
                          <span className="truncate text-sm font-medium">{e.company ?? e.fromName}</span>
                          <span className={`shrink-0 text-xs ${TONE[tone].text}`}>{EMAIL_LABEL[e.type!] ?? "Email"}</span>
                          {older.length > 0 && <button className="shrink-0 rounded-full bg-muted px-1.5 text-[11px] tabular-nums text-muted-foreground hover:text-foreground" aria-expanded={unfolded === g.key} title="Earlier emails in this thread" onClick={() => setUnfolded((k) => (k === g.key ? null : g.key))}>+{older.length}</button>}
                          <span className="ml-auto shrink-0 text-[11px] tabular-nums text-muted-foreground">{fmtDay(e.received)}</span>
                        </div>
                        <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">{e.summary || e.subject}</p>
                        {unfolded === g.key && (
                          <ol className="mt-1 grid gap-1 border-l pl-3">
                            {older.map((o) => <li key={o.id} className="text-xs text-muted-foreground"><span className="tabular-nums">{fmtDay(o.received)}</span> · {o.summary || o.subject}</li>)}
                          </ol>
                        )}
                        <div className="mt-1 flex flex-wrap gap-1">
                          {live && e.type === "rejection" && <Button size="xs" variant="outline" onClick={() => act(patchDoc("roles", role.id, { stage: "closed", stageAt: Date.now() }).then(done))}>Close {role.company}</Button>}
                          {live && e.type !== "rejection" && <Button size="xs" variant="outline" onClick={() => act(patchDoc("roles", role.id, { next: (e.summary ?? e.subject).slice(0, 80), ...(e.date ? { nextDate: e.date } : {}) }).then(done))}>Set as next step</Button>}
                          {!role && e.company && e.type !== "rejection" && <Button size="xs" variant="outline" onClick={() => act(addFromMail(g.emails).then(done))}>Add to pipeline</Button>}
                          <Button size="xs" variant="ghost" className="text-muted-foreground" onClick={done}>Done</Button>
                        </div>
                        {target && <ReplyDraft key={target.id} email={target} />}
                      </div>
                    </li>
                  )
                })}
              </ol>
              {!all && <button onClick={() => setExpanded((m) => ({ ...m, [sec.name]: true }))} className="mx-2 rounded-md px-1 py-1 text-left text-xs font-medium text-muted-foreground hover:text-foreground">Show {list.length - INBOX_FOLD} more</button>}
            </section>
          )
        })}
      </CardContent>
    </Card>
  )
}

// Your places as one case-insensitive pattern, plus "remote" when US-remote roles are wanted.
const placePattern = (p: Profile) => new RegExp([...p.places.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), ...(p.remoteUS ? ["remote"] : [])].join("|") || "(?!)", "i")
const placeText = (p: Profile) => [...p.places.slice(0, 1), ...(p.remoteUS ? ["US-remote"] : [])].join(" and ") || "Matching"

type Chip = { group: string; label: string; test: (s: Suggestion, tag?: CompanyTag) => boolean }
const FITS = [{ label: `${GOOD_FIT}+`, min: GOOD_FIT }, { label: "8+", min: 8 }, { label: "All", min: -1 }]

export function SuggestionsView({ suggestions, tags, scan, profile, seek }: { suggestions: Suggestion[]; tags: CompanyTag[]; scan: ScanMeta | null; profile: Profile; seek?: { id: string } }) {
  const where = placePattern(profile)
  const tagOf = useMemo(() => new Map(tags.map((t) => [t.id, t])), [tags])
  const tag = (s: Suggestion) => tagOf.get(companyKey(s.company))
  // Opened from quick search (App remounts this view per pick): narrow the table to that role, low-fit and dismissed included.
  const [picked] = useState(() => seek && suggestions.find((x) => x.id === seek.id))
  const [q, setQ] = useState(picked?.title ?? "")
  const [company, setCompany] = useState(picked?.company ?? "all")
  const [minFit, setMinFit] = useState(picked ? "All" : FITS[0].label)
  const [on, setOn] = useState<Set<string>>(new Set())
  const [plainFor, setPlainFor] = useState("")
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { if (seek) ref.current?.scrollIntoView({ behavior: "smooth", block: "start" }) }, [seek])
  const companies = useMemo(() => [...new Set(suggestions.map((s) => s.company))].sort(), [suggestions])
  const unscored = suggestions.filter((s) => s.why === undefined && s.status === "new").length
  const [open, setOpen] = useState<Set<string>>(new Set())
  const showAll = minFit === "All"
  const present = useMemo(() => [...new Set(suggestions.map((s) => tagOf.get(companyKey(s.company))).filter((t): t is CompanyTag => !!t))], [suggestions, tagOf])
  // A query made of tag words ("ai startup") lists those companies; "Search role text instead" switches that off for this query.
  const byTag = !!q.trim() && plainFor !== q && present.some((t) => tagMatches(t, q))
  const chips: Chip[] = [
    ...COMPANY_SECTORS.filter((x) => present.some((t) => t.sector === x)).map((x) => ({ group: "Sector", label: x, test: (_s: Suggestion, t?: CompanyTag) => t?.sector === x })),
    ...COMPANY_STAGES.filter((x) => present.some((t) => t.stage === x)).map((x) => ({ group: "Stage", label: x, test: (_s: Suggestion, t?: CompanyTag) => t?.stage === x })),
    ...(profile.places.length ? [{ group: "Place", label: profile.places[0], test: (s: Suggestion) => placePattern({ ...profile, remoteUS: false }).test(s.location) }] : []),
    ...(profile.remoteUS ? [{ group: "Place", label: "Remote", test: (s: Suggestion) => /remote/i.test(s.location) }] : []),
    ...(profile.sponsorship ? [{ group: "Sponsor", label: "Sponsors H-1B", test: (s: Suggestion) => s.sponsor === "often" }] : []),
  ]
  const chipGroups = [...new Set(chips.map((c) => c.group))]
  const base = (s: Suggestion) => (showAll || (s.status !== "dismissed" && fit(s) >= FITS.find((f) => f.label === minFit)!.min))
    && (company === "all" || s.company === company)
    && (!q.trim() || (byTag ? !!tag(s) && tagMatches(tag(s)!, q) : matches(suggestionText(s, tag(s)), q)))
  // AND across chip groups, OR within one; `skip` leaves out a group so its own chips can count what they would add.
  const passes = (s: Suggestion, skip?: string) => chipGroups.every((g) => {
    const active = chips.filter((c) => c.group === g && on.has(`${g}:${c.label}`))
    return g === skip || active.length === 0 || active.some((c) => c.test(s, tag(s)))
  })
  const filtered = suggestions
    .filter((s) => base(s) && passes(s))
    .sort((a, b) => fit(b) - fit(a) || b.firstSeen - a.firstSeen)
  const count = (c: Chip) => new Set(suggestions.filter((s) => base(s) && passes(s, c.group) && c.test(s, tag(s))).map((s) => s.company)).size
  const flip = (c: Chip) => setOn((o) => { const k = `${c.group}:${c.label}`; const n = new Set(o); if (!n.delete(k)) n.add(k); return n })
  // You apply to a company once or twice, not to every posting: each company shows its best role and folds the
  // rest, companies ordered by that role. Picking a company or searching lists every match.
  const grouped = company === "all" && (!q.trim() || byTag)
  const groups = new Map<string, Suggestion[]>()
  for (const s of filtered) groups.set(s.company, [...(groups.get(s.company) ?? []), s])
  const shown = grouped ? [...groups.values()].flatMap((g) => (open.has(g[0].company) ? g : g.slice(0, 1))) : filtered
  const toggle = (c: string) => setOpen((o) => new Set(o.has(c) ? [...o].filter((x) => x !== c) : [...o, c]))

  async function track(s: Suggestion) {
    await saveDoc("roles", `s-${s.id}`, { company: s.company, title: s.title, link: safeUrl(s.url) ?? "", stage: "shortlist", source: "Career site", suggestionId: s.id, updated: Date.now(), stageAt: Date.now() })
    await patchDoc("suggestions", s.id, { status: "tracked" })
  }

  return (
    <Card ref={ref} className="scroll-mt-4">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Sparkles className="size-4" />Suggested roles</CardTitle>
        <CardDescription>
          {placeText(profile)} roles from {companies.length} companies' official career boards, scored 1 to 10 against your CV by the model you picked in Setup. {showAll ? "Showing all." : `Showing fit ${minFit}.`}
          {scan?.scannedAt && ` Last scan ${new Date(scan.scannedAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}.`}
          {unscored > 0 && ` ${unscored} not scored yet; the next scan retries them.`}
          {grouped && ` Best role at each of ${groups.size} companies; the rest fold under it.`}
        </CardDescription>
        {!!scan?.errors?.length && <p className="text-sm text-amber-600 dark:text-amber-400">Skipped in the last scan: {scan.errors.join("; ")}</p>}
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="flex flex-wrap gap-2">
          <div className="relative min-w-48 flex-1">
            <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input id="s-search" placeholder="Search roles" className="pl-8" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <Select value={company} onValueChange={setCompany}>
            <SelectTrigger className="w-44" aria-label="Company"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All companies</SelectItem>
              {companies.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        {byTag && (
          <p className="text-sm text-muted-foreground">
            Companies tagged "{q.trim().split(/\s+/).join(" … ")}": {groups.size}.{" "}
            <Button variant="link" size="sm" className="h-auto p-0 text-sm" onClick={() => setPlainFor(q)}>Search role text instead</Button>
          </p>
        )}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="flex items-center gap-1" role="group" aria-label="Fit">
            <span className="mr-1 text-xs text-muted-foreground">Fit</span>
            {FITS.map((f) => <Button key={f.label} size="xs" variant={minFit === f.label ? "default" : "outline"} aria-pressed={minFit === f.label} onClick={() => setMinFit(f.label)}>{f.label}</Button>)}
          </div>
          {chipGroups.map((g) => (
            <div key={g} className="flex flex-wrap items-center gap-1" role="group" aria-label={g}>
              {g !== "Sponsor" && <span className="mr-1 text-xs text-muted-foreground">{g}</span>}
              {chips.filter((c) => c.group === g).map((c) => (
                <Button key={c.label} size="xs" variant={on.has(`${g}:${c.label}`) ? "default" : "outline"} aria-pressed={on.has(`${g}:${c.label}`)} onClick={() => flip(c)}>
                  {c.label}<span className="tabular-nums opacity-70">{count(c)}</span>
                </Button>
              ))}
            </div>
          ))}
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-14">Fit</TableHead>
              <TableHead>Role</TableHead>
              <TableHead className="hidden lg:table-cell">Why</TableHead>
              <TableHead className="text-right">Action</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.length === 0 && <TableRow><TableCell colSpan={4} className="text-muted-foreground">No suggestions match.</TableCell></TableRow>}
            {shown.map((s) => {
              const sp = profile.sponsorship ? SPONSOR[s.sponsor] : undefined
              const url = safeUrl(s.url)
              return (
                <TableRow key={s.id} className={s.status === "dismissed" ? "opacity-50" : ""}>
                  <TableCell><Badge variant="outline" className={`${chip(fit(s) >= STRONG_MATCH ? "emerald" : fit(s) >= GOOD_FIT ? "sky" : "slate")} tabular-nums`}>{s.why === undefined ? "–" : s.score}</Badge></TableCell>
                  <TableCell className="max-w-96 whitespace-normal">
                    <div className="font-medium">{s.company}</div>
                    {tag(s) && <div className="text-xs text-muted-foreground">{tag(s)!.sector} · {tag(s)!.stage}</div>}
                    <div className="text-sm">{s.title}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      <span className="truncate">{s.location.split(/[;|]/).filter((l) => where.test(l)).join(", ") || s.location}</span>
                      {sp && <Badge variant="outline" className={chip(sp.tone === "good" ? "emerald" : "amber")}>{sp.label}</Badge>}
                    </div>
                    {grouped && groups.get(s.company)![0] === s && groups.get(s.company)!.length > 1 && (
                      <Button variant="link" size="sm" className="mt-1 h-auto p-0 text-xs" onClick={() => toggle(s.company)}>
                        {open.has(s.company) ? `Hide other ${s.company} roles` : `+${groups.get(s.company)!.length - 1} more at ${s.company}`}
                      </Button>
                    )}
                  </TableCell>
                  <TableCell className="hidden max-w-80 whitespace-normal text-sm text-muted-foreground lg:table-cell">{s.why ?? "Not scored yet"}</TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      {url && <Button variant="ghost" size="icon" asChild><a href={url} target="_blank" rel="noreferrer" aria-label={`Open ${s.title}`}><ExternalLink /></a></Button>}
                      {s.status === "tracked" ? <Badge variant="outline">Tracked</Badge> : <Button size="sm" onClick={() => track(s)}><Plus />Track</Button>}
                      {s.status === "new" && <Button variant="ghost" size="icon" aria-label="Dismiss" onClick={() => patchDoc("suggestions", s.id, { status: "dismissed" })}><X /></Button>}
                    </div>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
        {profile.sponsorship && <p className="text-xs text-muted-foreground">
          H-1B labels are Claude's general knowledge of each company's sponsorship record, not checked against government data. Confirm with the recruiter, or look the employer up in the{" "}
          <a className="underline" href="https://www.uscis.gov/tools/reports-and-studies/h-1b-employer-data-hub" target="_blank" rel="noreferrer">USCIS H-1B Employer Data Hub</a>.
        </p>}
      </CardContent>
    </Card>
  )
}
