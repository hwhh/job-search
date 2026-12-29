// What to do next (Home), from the graph (jobs/graph.mjs) and your cards. Deterministic rules, no model.
import { agendaItems } from "./agenda"
import { dayKey } from "./dates"
import type { Conversation, Graph } from "./graph"
import { sameCompany } from "./mail"
import type { CalEvent, Role } from "./store"

// An offer, then an ask with a clock on it (interview request, assessment), then a company you're in process with, then the rest.
const urgency = (c: Conversation) =>
  c.newest.type === "offer" ? 0 : c.newest.type === "interview_request" || c.newest.type === "assessment" ? 1 : c.engaged ? 2 : 3

export function todo(graph: Graph, roles: Role[], events: CalEvent[]) {
  const day = dayKey(new Date())
  // Most urgent first; within a level, whoever has waited longest.
  const replies = graph.conversations.filter((c) => c.turn === "yours").sort((a, b) => urgency(a) - urgency(b) || a.newest.received.localeCompare(b.newest.received))
  // The card a reply is on, or every card at its company when it fits more than one.
  const owed = (id?: string) => replies.some((c) => c.board && (c.board.roleId ? c.board.roleId === id : sameCompany(c.company, roles.find((r) => r.id === id)?.company)))
  return {
    replies,
    // Card steps and follow-ups due today or already past; a step that is a calendar interview shows as the interview,
    // and a company already waiting on your reply needs that, not a nudge.
    due: agendaItems(roles, [], events, graph).filter((i) => (i.kind === "step" || i.kind === "followup") && i.day <= day && !(i.kind === "followup" && owed(i.roleId))),
  }
}
