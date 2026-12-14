import { useState } from "react"
import { ExternalLink, MessageSquareText } from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { LINKEDIN_MESSAGES, isLinkedIn, mailLink, senderName } from "@/lib/mail"
import { draftReply, openReply, type Email } from "@/lib/store"

// A model-written reply to this email's conversation, to edit here. Nothing is sent: the text goes on your clipboard
// and Mail's own reply window opens for you to paste it into (LinkedIn and mail Mail can't find: just the text).
export function ReplyDraft({ email }: { email: Email }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState("")
  const [hint, setHint] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [note, setNote] = useState("")
  const [mailFailed, setMailFailed] = useState(false)
  const inMail = !isLinkedIn(email) && !!email.messageId

  const draft = () => {
    setBusy(true)
    setError("")
    setNote("")
    setMailFailed(false)
    draftReply(email.id, hint).then((r) => setText(r.text), (e) => setError(e.message)).finally(() => setBusy(false))
  }
  const start = () => { setOpen(true); if (!text && !busy) draft() }
  const send = async () => {
    setError("")
    setMailFailed(false)
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      return setError("Couldn't copy to the clipboard. Select the text and copy it yourself.")
    }
    if (!inMail) return setNote("Copied.")
    setNote("Copied. Opening the reply in Mail: paste it there and send.")
    await openReply(email.id).catch((e) => { setNote(""); setMailFailed(true); setError(`The text is on your clipboard, but ${e.message}`) })
  }

  const copy = () => { setBusy(true); return send().finally(() => setBusy(false)) }

  if (!open) return <Button size="xs" variant="outline" className="shrink-0" onClick={start}><MessageSquareText />Draft reply</Button>
  return (
    <div className="order-last grid w-full gap-2 rounded-md border bg-muted/30 p-2">
      <p className="truncate text-xs text-muted-foreground">Replying to {senderName(email)}: {email.subject || "(no subject)"}</p>
      <Textarea aria-label="Reply draft" className="min-h-32 text-sm" value={text} disabled={busy} placeholder={busy ? "Drafting…" : ""} onChange={(e) => setText(e.target.value)} />
      <div className="flex flex-wrap items-center gap-1.5">
        <Input aria-label="What this reply should do" placeholder="Steer it: say yes to Tuesday, ask about pay…" maxLength={300} className="h-7 min-w-48 flex-1 text-xs" value={hint} disabled={busy} onChange={(e) => setHint(e.target.value)} />
        <Button size="xs" variant="outline" disabled={busy} onClick={draft}>{busy ? "Drafting…" : "Redraft"}</Button>
        <Button size="xs" variant="ghost" onClick={() => setOpen(false)}>Close</Button>
      </div>
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Button size="xs" disabled={busy || !text.trim()} onClick={copy}>{inMail ? "Copy and open reply in Mail" : "Copy"}</Button>
        {note && <span className="text-xs text-muted-foreground">{note}</span>}
        {isLinkedIn(email) && <a href={LINKEDIN_MESSAGES} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs underline underline-offset-2">LinkedIn messages<ExternalLink className="size-3" /></a>}
        {!isLinkedIn(email) && !email.messageId && <span className="text-xs text-muted-foreground">Reply to "{email.subject}" from {senderName(email)} in Mail, and paste.</span>}
        {mailFailed && mailLink(email) && <a href={mailLink(email)} className="inline-flex items-center gap-1 text-xs underline underline-offset-2">Open in Mail<ExternalLink className="size-3" /></a>}
      </div>
    </div>
  )
}
