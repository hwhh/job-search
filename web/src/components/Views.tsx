import { useEffect, useMemo, useRef, useState } from "react"
import { ExternalLink, Plus, Search, Sparkles, X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { GOOD_FIT, STRONG_MATCH, fit } from "@/lib/fit"
import { chip } from "@/lib/tone"
import { COMPANY_SECTORS, COMPANY_STAGES, SPONSOR, safeUrl } from "@/lib/model"
import { companyKey } from "@/lib/mail"
import { matches, suggestionText, tagMatches } from "@/lib/search"
import { patchDoc, saveDoc, type CompanyTag, type Profile, type ScanMeta, type Suggestion } from "@/lib/store"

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
