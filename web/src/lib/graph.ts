// The Overview's three answers as GET /api/graph returns them (jobs/graph.mjs holds the rules). Refetched on the
// store's version poll, which also moves every hour, so time-dependent rows stay current.
import { useRemote } from "./store"

export type CompanyStatus = "lead" | "applied" | "in_process" | "offer" | "rejected"
export type ReplyRow = {
  key: string; name: string; firm?: string; company?: string; roleId?: string; emailIds: string[]
  newest: { id: string; subject: string; summary: string; received: string; from: string; messageId?: string; linkedin: boolean }
}
export type StatusRow = { key: string; name: string; status: CompanyStatus; roleIds: string[]; titles: string[]; agencies: { name: string; firm?: string }[]; last: string }
export type UpcomingRow = { id: string; start: string; timed: boolean; title: string; company?: string; roleId?: string; source: "calendar" | "email"; proposed?: boolean; time?: string; detail?: string }
export type Graph = { version: 1; now: string; reply: ReplyRow[]; checkLinkedin: ReplyRow[]; status: StatusRow[]; upcoming: UpcomingRow[] }

const EMPTY: Graph = { version: 1, now: "", reply: [], checkLinkedin: [], status: [], upcoming: [] }
export const useGraph = () => useRemote<Graph>("/api/graph", EMPTY).value
