// Quick search (Cmd+K) across everything the dashboard holds. The page already has every collection in memory
// (about 1,200 docs), so a plain substring scan per keystroke is well under a millisecond: no index, no server call.
import type { AgendaItem } from "./agenda"
import { EMAIL_LABEL, companyKey, emailText, sameCompany } from "./mail"
import { fit } from "./fit"
import type { StatusRow } from "./graph"
import { stageLabel } from "./model"
import type { CompanyTag, Email, Research, Role, Suggestion } from "./store"

// Every word of the query appears somewhere in the text, in any order, ignoring case.
export const matches = (text: string, q: string) => {
  const hay = text.toLowerCase()
  return q.toLowerCase().split(/\s+/).every((w) => hay.includes(w))
}

// A query of tag words ("ai startup", "fintech"): every word starts a word in the company's "sector stage" text.
// Substring matching can't do this, "ai" is inside half the words in every role's text. A one-letter word is still being typed, so it isn't a tag query.
export const tagMatches = (t: CompanyTag, q: string) => {
  const words = q.trim().split(/\s+/).filter(Boolean)
  return words.length > 0 && words.every((w) => w.length >= 2 && new RegExp(`(^|[^a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i").test(`${t.sector} ${t.stage}`))
}

// Where a result opens: a card's window, or a tab with that view pointed at the item.
export type Target = { kind: "role"; id: string } | { kind: "tab"; tab: string } | { kind: "suggestion"; id: string } | { kind: "day"; day: string }
export type Hit = { key: string; title: string; detail: string; target: Target }
export type HitGroup = { name: string; total: number; hits: Hit[] }

export type Sources = { roles: Role[]; emails: Email[]; suggestions: Suggestion[]; research: Research[]; tags: CompanyTag[]; agenda: AgendaItem[]; status?: StatusRow[] }
type Entry = Hit & { text: string }

const PER_GROUP = 8
// What the Suggestions tab and quick search match a role by; the company's sector and stage make "ai startup" find AI startups.
export const suggestionText = (s: Suggestion, tag?: CompanyTag) => [s.company, s.title, s.location, s.why, tag?.sector, tag?.stage].filter(Boolean).join(" ")
const roleText = (r: Role) => [r.company, r.title, r.notes, r.next, r.source, ...(r.activity ?? []).flatMap((a) => [a.from, a.summary])].join(" ")
const openRoleFor = (roles: Role[], company?: string | null) => roles.find((r) => r.stage !== "closed" && sameCompany(r.company, company)) ?? roles.find((r) => sameCompany(r.company, company))

// One list per type, in the order each view sorts it, with the text each item is searched by.
export function searchIndex({ roles, emails, suggestions, research, tags, agenda, status = [] }: Sources): { name: string; entries: Entry[] }[] {
  const tagOf = new Map(tags.map((t) => [t.id, t]))
  const role = (id: string): Target => ({ kind: "role", id })
  return [
    { name: "Pipeline", entries: [...roles].sort((a, b) => Number(a.stage === "closed") - Number(b.stage === "closed") || (b.updated ?? 0) - (a.updated ?? 0))
      .map((r) => ({ key: `role-${r.id}`, title: r.title ? `${r.company} · ${r.title}` : r.company, detail: [stageLabel(r.stage), r.next].filter(Boolean).join(" · "), target: role(r.id), text: roleText(r) })) },
    // Mail on a card opens that card; the rest opens the Inbox.
    { name: "Email", entries: [...emails].filter((e) => !e.foldedInto).sort((a, b) => b.received.localeCompare(a.received)).map((e) => {
      const r = e.roleId && roles.find((x) => x.id === e.roleId)
      return { key: `email-${e.id}`, title: `${e.company || e.fromName || e.from} · ${e.type ? EMAIL_LABEL[e.type] : "Email"}`, detail: e.summary || e.subject, target: r ? role(r.id) : { kind: "tab", tab: "inbox" }, text: `${emailText(e)} ${e.from} ${e.role ?? ""}` }
    }) },
    { name: "Suggestions", entries: [...suggestions].sort((a, b) => Number(a.status === "dismissed") - Number(b.status === "dismissed") || fit(b) - fit(a))
      .map((s) => ({ key: `sugg-${s.id}`, title: `${s.company} · ${s.title}`, detail: [s.why === undefined ? "Not scored" : `Fit ${s.score}`, s.status !== "new" ? s.status : "", s.location].filter(Boolean).join(" · "), target: { kind: "suggestion", id: s.id }, text: suggestionText(s, tagOf.get(companyKey(s.company))) })) },
    // A brief is shown in its company's card window; with no card, on the Prep tab.
    { name: "Company briefs", entries: research.map((b) => {
      const r = openRoleFor(roles, b.company)
      return { key: `brief-${b.id}`, title: b.company, detail: b.about || b.summary, target: r ? role(r.id) : { kind: "tab", tab: "prep" }, text: [b.company, b.about, b.summary, ...b.focusAreas, ...b.tips, ...b.stages.flatMap((s) => [s.name, s.focus])].join(" ") }
    }) },
    // Named people at a company (jobs/graph.mjs): open its one card, else the Inbox where their mail is.
    { name: "People", entries: status.flatMap((row) => (row.people ?? []).map((p) => ({
      key: `person-${row.key}-${p.key}`, title: p.name, detail: [row.name, p.via && `via ${p.via}`].filter(Boolean).join(" · "), target: roles.some((r) => r.id === row.card && r.stage !== "closed") ? role(row.card!) : { kind: "tab", tab: "inbox" }, text: [p.name, row.name, p.via, ...row.titles].filter(Boolean).join(" "),
    }))) },
    { name: "Calendar", entries: agenda.map((a) => ({ key: `cal-${a.id}`, title: a.title, detail: `${new Date(`${a.day}T12:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })} · ${a.detail}`, target: { kind: "day", day: a.day }, text: `${a.title} ${a.detail} ${a.day}` })) },
  ]
}

// Matching items per type, at most PER_GROUP each; total is the full count so the heading can say how many more.
export function search(index: ReturnType<typeof searchIndex>, query: string): HitGroup[] {
  const q = query.trim()
  if (!q) return []
  return index.flatMap(({ name, entries }) => {
    // Items named by the query (the company or role in the title) before ones that only mention it; otherwise the view's order.
    const found = entries.filter((e) => matches(e.text, q)).sort((a, b) => Number(!matches(a.title, q)) - Number(!matches(b.title, q)))
    return found.length ? [{ name, total: found.length, hits: found.slice(0, PER_GROUP).map(({ text: _text, ...h }) => (void _text, h)) }] : []
  })
}
