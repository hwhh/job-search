// Data access for the local server's JSON API (server/server.mjs). Collections refetch whenever the
// server's data version changes, so writes from background jobs show up within a few seconds.
import { useEffect, useState } from "react"

export type Stage = "shortlist" | "applied" | "screen" | "loop" | "final" | "offer" | "closed"

export type Role = {
  id: string
  company: string
  title?: string
  originalTitle?: string
  stage: Stage
  source?: string
  link?: string
  next?: string
  nextDate?: string
  notes?: string
  stageAt?: number
  updated?: number
  suggestionId?: string
  // Computed by /api/graph, never written back to the role collection.
  automatic?: boolean
  lastActivity?: number
  meetingAt?: string
  meetingTitle?: string
  // Written by jobs/linkedin.mjs: emails linked to this role, oldest first, unique by emailId.
  activity?: { emailId: string; at: string; type: EmailType; from: string; summary: string }[]
}

export type Suggestion = {
  id: string
  company: string
  title: string
  location: string
  url: string
  // Written by jobs/match.mjs: fit 1 to 10 and the model's one-line reason; no `why` means not scored yet.
  score: number
  why?: string
  sponsor: string
  source?: string
  firstSeen: number
  status: "new" | "tracked" | "dismissed"
}

// Written by jobs/tags.mjs; id = companyKey(name).
export type CompanyTag = { id: string; name: string; sector: string; stage: string }
export type ScanMeta = { scannedAt?: string; count?: number; errors?: string[]; match?: { scored: number; calls: number; failed: number }; tags?: { tagged: number; calls: number; failed: number } }

export type LoadState = "loading" | "ready" | "error"

export type EmailType = "job_alert" | "lead" | "application" | "interview_request" | "interview_booked" | "interview_cancelled" | "assessment" | "rejection" | "offer" | "recruiter_message" | "not_job"
export type Opportunity = { company: string | null; client_hint: string; role: string }
export type Email = { id: string; subject: string; from: string; fromName: string; received: string; status: "unparsed" | "new" | "done"; type?: EmailType; company?: string | null; role?: string | null; date?: string | null; at?: string | null; v?: number; sender_type?: "in-house" | "agency" | null; opportunities?: Opportunity[]; summary?: string; roleId?: string; thread?: string; foldedInto?: string; dismissed?: boolean
  // Written by jobs/mail.mjs and jobs/link.mjs: the text, Mail's message id (for Open in Mail), whether you replied,
  // and whether a later "Canceled:" email cancelled this booking.
  body?: string; messageId?: string; replied?: boolean; cancelled?: boolean }
// A Calendar event about the search (jobs/calendar.mjs): on a card when roleId is set; company is the card's, or
// the one an attendee's job mail is about.
export type CalEvent = { id: string; title: string; start: string; calendar: string; roleId?: string; company?: string }
export type MailMeta = { syncedAt?: string; scanned?: number; added?: number; errors?: string[] }
export type Research = { id: string; company: string; about?: string; summary: string; stages: { name: string; format: string; focus: string }[]; focusAreas: string[]; tips: string[]; sources: { title: string; url: string }[]; confidence: "high" | "medium" | "low"; researchedAt: number; model: string }

export type Profile = { roles: string; preferences: string; cv: string; places: string[]; remoteUS: boolean; sponsorship: boolean }
export type Company = { name: string; board: "greenhouse" | "ashby" | "lever"; token: string; sponsor?: string }
export type Provider = "claude" | "codex"
// GET /api/setup (server/setup.mjs): what config.json holds plus the checks that need no permission.
export type SetupState = {
  configured: boolean
  profile: Profile
  ai: { provider: Provider; model: string }
  found: Record<Provider, string | null>
  skipMailboxes: string[]
  companies: Company[]
  linkedinEmails: number
  demo: number
}
export type SetupCheck = { error?: string; chars?: number; roles?: number; accounts?: { name: string; mailboxes: string[] }[] }
export type SetupSave = Pick<SetupState, "profile" | "ai" | "skipMailboxes" | "companies"> & { clearDemo: boolean }

// One poller for the whole page: every hook re-reads when the version moves.
const listeners = new Set<() => void>()
let lastVersion = ""
async function poll() {
  try {
    const { version } = await (await fetch("/api/version")).json()
    if (version !== lastVersion) {
      lastVersion = version
      listeners.forEach((f) => f())
    }
  } catch {
    // Server briefly unavailable (restarting); the next tick retries.
  }
}
setInterval(poll, 4000)

async function getJson<T>(path: string): Promise<T> {
  const r = await fetch(path)
  if (!r.ok) throw new Error(`${r.status}`)
  return r.json()
}

export function useRemote<T>(path: string, initial: T) {
  const [value, setValue] = useState<T>(initial)
  const [state, setState] = useState<LoadState>("loading")
  useEffect(() => {
    let alive = true
    const load = () =>
      getJson<T>(path).then(
        (v) => {
          if (alive) {
            setValue(v)
            setState("ready")
          }
        },
        () => alive && setState("error"),
      )
    load()
    listeners.add(load)
    return () => {
      alive = false
      listeners.delete(load)
    }
  }, [path])
  return { value, state }
}

export function useCollection<T>(collection: string) {
  const { value, state } = useRemote<T[]>(`/api/${collection}`, [])
  return { rows: value, state }
}

export function useDoc<T>(collection: string, id: string) {
  return useRemote<T | null>(`/api/${collection}/${encodeURIComponent(id)}`, null).value
}

export class Exists extends Error {}

async function write(method: string, collection: string, id: string, data?: object, createOnly = false) {
  const r = await fetch(`/api/${collection}/${encodeURIComponent(id)}`, {
    method,
    headers: { "content-type": "application/json", ...(createOnly ? { "if-none-match": "*" } : {}) },
    body: data ? JSON.stringify(data) : undefined,
  })
  if (r.status === 412) throw new Exists("exists")
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `Save failed (${r.status})`)
  await poll()
}

export const saveDoc = (collection: string, id: string, data: object) => write("PUT", collection, id, data)
// Fails with Exists (the server's 412) when the doc is already there.
export const createDoc = (collection: string, id: string, data: object) => write("PUT", collection, id, data, true)
export const patchDoc = (collection: string, id: string, data: object) => write("PATCH", collection, id, data)
// A graph-only card becomes a stored card on its first edit. Only persist editable fields.
export function saveRole(role: Role | null, draft: Role) {
  const id = draft.id || `r${Date.now().toString(36)}`
  const now = Date.now()
  const create = !role || role.automatic
  const data: Partial<Role> = { updated: now }
  if (role && (role.automatic || role.id.startsWith("auto-")) && !role.originalTitle && role.title !== draft.title) {
    data.originalTitle = role.title
  }
  for (const field of ["company", "title", "source", "link", "next", "nextDate", "notes"] as const) {
    if (create || draft[field] !== role[field]) data[field] = draft[field]
  }
  if (create || draft.stage !== role.stage) {
    data.stage = draft.stage
    data.stageAt = now
  }
  return create ? createDoc("roles", id, data) : patchDoc("roles", id, data)
}

export const deleteDoc = (collection: string, id: string) => write("DELETE", collection, id)

export const useSetup = () => useRemote<SetupState | null>("/api/setup", null)

async function post<T>(path: string, body: object): Promise<T> {
  const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(data.error ?? `Request failed (${r.status})`)
  return data
}

export const setupCheck = (body: { kind: "mail" } | { kind: "cv"; path: string } | { kind: "board"; board: string; token: string }) => post<SetupCheck>("/api/setup/check", body)
// Mail replies (jobs/reply.mjs): the model's draft for an email's conversation, and Mail's own reply window for it.
export const draftReply = (emailId: string, hint: string) => post<{ text: string }>("/api/reply/draft", { emailId, hint })
export const openReply = (emailId: string) => post<{ opened: true }>("/api/reply/open", { emailId })
// Saving config.json doesn't move the data version, so force every view (Setup included) to re-read.
export async function saveSetup(body: SetupSave) {
  await post("/api/setup", body)
  lastVersion = ""
  await poll()
}

// Starts a background job on the server (scan, research, sync). Results arrive through the poller.
export async function runJob(job: "scan" | "research" | "sync", args: string[] = []) {
  const r = await fetch(`/api/run/${job}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ args }) })
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `Could not start ${job} (${r.status})`)
}
