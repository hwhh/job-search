// The Today tab: what to do first, from the graph (jobs/graph.mjs) and your cards. Deterministic rules, no model.
import { agendaItems } from "./agenda"
import { dayKey } from "./dates"
import type { Conversation, Graph, UpcomingRow } from "./graph"
import type { CalEvent, Role } from "./store"

// An offer, then an ask with a clock on it (interview request, assessment), then a company you're in process with, then the rest.
const urgency = (c: Conversation) =>
  c.newest.type === "offer" ? 0 : c.newest.type === "interview_request" || c.newest.type === "assessment" ? 1 : c.engaged ? 2 : 3

export function todayList(graph: Graph, roles: Role[], events: CalEvent[], now = new Date()) {
  const day = dayKey(now)
  const tomorrow = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1))
  const on = (d: string) => (u: UpcomingRow) => (u.timed ? dayKey(new Date(u.start)) : u.start) === d
  return {
    interviews: graph.upcoming.filter(on(day)),
    // Most urgent first; within a level, whoever has waited longest.
    replies: graph.conversations.filter((c) => c.turn === "yours").sort((a, b) => urgency(a) - urgency(b) || a.newest.received.localeCompare(b.newest.received)),
    // Card steps and follow-ups due today or already past; a step that is a calendar interview shows as the interview.
    due: agendaItems(roles, [], events).filter((i) => (i.kind === "step" || i.kind === "followup") && i.day <= day),
    tomorrow: graph.upcoming.filter(on(tomorrow)),
  }
}
