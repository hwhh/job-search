// Who waits on you, where each company stands and what's coming up, as GET /api/graph returns them (jobs/graph.mjs holds the rules). Refetched on the
// store's version poll, which also moves every hour, so time-dependent rows stay current.
import { companyKey, sameCompany } from "./mail"
import { useRemote, type CalEvent, type Role, type Stage } from "./store"

export type CompanyStatus = "lead" | "applied" | "in_process" | "offer" | "rejected"
export type Conversation = {
  key: string; name: string; kind: "personal" | "agency" | "in-house" | null; firm?: string; company?: string; roleId?: string; board?: { roleId?: string; cards: number }; via?: { name: string; people: number }
  turn: "yours" | "cold" | "personal"; engaged: boolean; repliedAt?: string; dismissIds: string[]
  newest: { id: string; subject: string; summary: string; received: string; from: string; messageId?: string; linkedin: boolean; type: string }
}
export type StatusRow = { key: string; name: string; status: CompanyStatus; roleIds: string[]; titles: string[]; agencies: { name: string; firm?: string }[]; card?: string; people?: { key: string; name: string; via?: string }[]; last: string }
export type UpcomingRow = { id: string; start: string; timed: boolean; title: string; company?: string; roleId?: string; source: "calendar" | "email"; proposed?: boolean; time?: string; detail?: string; at?: string }
export type BookedRow = { key: string; company: string; start: string; timed: boolean; time?: string; title: string; source: "calendar" | "email"; roleId?: string }
export type Graph = { version: 2; now: string; conversations: Conversation[]; status: StatusRow[]; upcoming: UpcomingRow[]; booked: BookedRow[]; roles?: Role[]; events?: CalEvent[]; meetings?: UpcomingRow[]; hiddenEmailIds?: string[] }

const EMPTY: Graph = { version: 2, now: "", conversations: [], status: [], upcoming: [], booked: [] }
const OFF_BOARD: Partial<Record<CompanyStatus, { label: string; stage: Stage }>> = {
  offer: { label: "Offer", stage: "offer" },
  in_process: { label: "In process", stage: "screen" },
  applied: { label: "Applied", stage: "applied" },
}

// Companies you're in process with, by your mail and calendar, that have no card, or a booked interview and only closed
// ones. Leads aren't listed: the ones to answer are on Home.
export const offBoard = (graph: Graph) => {
  const listed = new Set(graph.status.map((s) => companyKey(s.name)))
  return graph.status.flatMap((s) => {
    if (graph.roles?.some((r) => r.stage !== "closed" && s.roleIds.includes(r.id))) return []
    // A booking is its exact company's; a near name ("Tidewater Labs" for Tidewater) counts only when it has no row of its own.
    const booking = graph.booked.find((b) => (listed.has(companyKey(b.company)) ? companyKey(b.company) === companyKey(s.name) : sameCompany(b.company, s.name)))
    const as = booking || !s.roleIds.length ? OFF_BOARD[s.status] ?? (booking && OFF_BOARD.in_process) : undefined
    return as ? [{ s, booking, ...as }] : []
  })
}

export const useGraph = () => useRemote<Graph>("/api/graph", EMPTY)
