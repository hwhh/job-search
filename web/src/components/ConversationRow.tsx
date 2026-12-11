import { Check, ExternalLink } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ReplyDraft } from "@/components/ReplyDraft"
import { daysSince, relDays } from "@/lib/dates"
import type { Conversation } from "@/lib/graph"
import { LINKEDIN_MESSAGES, fromPerson, mailLink } from "@/lib/mail"
import { stageLabel } from "@/lib/model"
import { patchDoc, type Email, type Role } from "@/lib/store"
import { STAGE_TONE, TONE } from "@/lib/tone"

export const ago = (iso: string) => relDays(-daysSince(Date.parse(iso)))

// The Pipeline card a conversation is about, as the board has it: its stage, and a click opens it.
export function CardStage({ role, onOpen }: { role?: Role; onOpen: (id: string) => void }) {
  if (!role) return null
  return <button onClick={() => onOpen(role.id)} title={`Open the ${role.company} card`} className={`shrink-0 rounded-full px-1.5 text-[11px] font-medium hover:underline ${TONE[STAGE_TONE[role.stage]].chip}`}>{stageLabel(role.stage)}</button>
}

// Which recruiting firm a row comes through, and how many of its people write to you.
export const viaText = (c: Conversation) => (c.via ? `via ${c.via.name}${c.via.people > 1 ? ` · ${c.via.people} people` : ""}` : "")

// A conversation waiting on you: who, which card, the newest ask, and what to do about it (Overview and Inbox).
export function ConversationRow({ c, role, email, onOpenRole, onError }: { c: Conversation; role?: Role; email?: Email; onOpenRole: (id: string) => void; onError: (m: string) => void }) {
  const href = mailLink(c.newest)
  const handled = () => Promise.all(c.dismissIds.map((id) => patchDoc("emails", id, { dismissed: true }))).catch((e) => onError(e.message))
  return (
    <div className="grid min-w-0 gap-0.5 rounded-lg px-2 py-2 hover:bg-muted/60">
      <div className="flex min-w-0 items-baseline gap-2">
        <span className="truncate text-sm font-medium">{c.name}</span>
        {(c.company || c.via) && <span className="truncate text-xs text-muted-foreground">{[c.company, viaText(c)].filter(Boolean).join(" · ")}</span>}
        <CardStage role={role} onOpen={onOpenRole} />
        <span className="ml-auto shrink-0 text-[11px] tabular-nums text-muted-foreground">{ago(c.newest.received)}</span>
      </div>
      <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">{c.newest.summary || c.newest.subject}</p>
      <div className="mt-1 flex gap-1">
        {c.newest.linkedin
          ? <Button size="xs" variant="outline" asChild><a href={LINKEDIN_MESSAGES} target="_blank" rel="noreferrer"><ExternalLink />LinkedIn messages</a></Button>
          : href && <Button size="xs" variant="outline" asChild><a href={href}><ExternalLink />Open in Mail</a></Button>}
        <Button size="xs" variant="ghost" className="text-muted-foreground" onClick={handled}><Check />Handled</Button>
      </div>
      {email && fromPerson(email) && <ReplyDraft key={email.id} email={email} />}
    </div>
  )
}
