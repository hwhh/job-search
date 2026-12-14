import { useState } from "react"
import { Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { dayKey } from "@/lib/dates"
import type { BookedRow } from "@/lib/graph"
import { companyKey } from "@/lib/mail"
import { Exists, createDoc, type Role, type Stage } from "@/lib/store"

// Adds a company from your mail or calendar to the board, with its booked interview as the next step. The card's id
// is the company (and the interview's day), and the write is create-only, so a double click (or a card added since
// the page loaded) can't make a second card or overwrite one.
export function AddCard({ company, title = "", stage, booking, roles }: { company: string; title?: string; stage: Stage; booking?: BookedRow; roles: Role[] }) {
  const [state, setState] = useState<"idle" | "busy" | "exists" | string>("idle")
  const day = booking && (booking.timed ? dayKey(new Date(booking.start)) : booking.start)
  const id = booking ? `r-booked-${companyKey(company)}-${day}` : `r-mail-${companyKey(company)}`
  const add = () => {
    const onBoard = roles.some((r) => r.id === id || (r.stage !== "closed" && companyKey(r.company) === companyKey(company)))
    if (state === "busy" || onBoard) return setState("exists")
    setState("busy")
    const now = Date.now()
    createDoc("roles", id, { company, title, stage, stageAt: now, updated: now, ...(booking ? { next: booking.title, nextDate: day } : {}) })
      .catch((e) => setState(e instanceof Exists ? "exists" : e.message))
  }
  if (state === "exists") return <span className="shrink-0 text-xs text-muted-foreground">Already on the board</span>
  return (
    <span className="flex shrink-0 items-center gap-2">
      {state !== "idle" && state !== "busy" && <span className="text-xs text-destructive">{state}</span>}
      <Button size="xs" variant="outline" title={`Add ${company} to the board`} disabled={state === "busy"} onClick={add}><Plus />Add card</Button>
    </span>
  )
}
