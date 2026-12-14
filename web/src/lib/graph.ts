// Who waits on you, where each company stands and what's coming up, as GET /api/graph returns them (jobs/graph.mjs holds the rules). Refetched on the
// store's version poll, which also moves every hour, so time-dependent rows stay current.
import { useRemote } from "./store"

export type CompanyStatus = "lead" | "applied" | "in_process" | "offer" | "rejected"
export type Conversation = {
  key: string; name: string; kind: "personal" | "agency" | "in-house" | null; firm?: string; company?: string; roleId?: string; board?: { roleId?: string; cards: number }; via?: { name: string; people: number }
  turn: "yours" | "cold" | "personal"; engaged: boolean; repliedAt?: string; dismissIds: string[]
  newest: { id: string; subject: string; summary: string; received: string; from: string; messageId?: string; linkedin: boolean; type: string }
}
export type StatusRow = { key: string; name: string; status: CompanyStatus; roleIds: string[]; titles: string[]; agencies: { name: string; firm?: string }[]; card?: string; people?: { key: string; name: string; via?: string }[]; last: string }
export type UpcomingRow = { id: string; start: string; timed: boolean; title: string; company?: string; roleId?: string; source: "calendar" | "email"; proposed?: boolean; time?: string; detail?: string }
export type BookedRow = { key: string; company: string; start: string; timed: boolean; time?: string; title: string; source: "calendar" | "email"; roleId?: string }
export type Graph = { version: 2; now: string; conversations: Conversation[]; status: StatusRow[]; upcoming: UpcomingRow[]; booked: BookedRow[] }

const EMPTY: Graph = { version: 2, now: "", conversations: [], status: [], upcoming: [], booked: [] }
export const useGraph = () => useRemote<Graph>("/api/graph", EMPTY)
