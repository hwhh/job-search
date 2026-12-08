// Reads job email from the Mac Mail app for mail.mjs (JavaScript for Automation; run by osascript).
// Mail already holds every account you added (Outlook, Gmail, iCloud…), so no sign-in is needed here.
// Argument: JSON {since, sender, subject, skip, known}. Prints JSON {mine, messages, sent, errors} on stdout.
// Headers are read a folder at a time in bulk (one Mail request per field, not per message: Mail answers each
// request slowly), and bodies only for mail whose sender or subject looks like a job, or whose sender is in
// `known` (addresses and domains of people already in your job mail).
// Sent folders are read first, headers only: job-looking mail you sent tells mail.mjs what you replied to, and the
// people you sent it to count as known for the rest of the run.
const SENT = /^(sent|sent items|sent mail|sent messages)$/i

function run(argv) {
  const { since, sender, subject, skip, known } = JSON.parse(argv[0])
  const after = new Date(since), jobSender = new RegExp(sender, "i"), jobSubject = new RegExp(subject, "i"), skipped = new Set(skip)
  const knownSet = new Set(known.map((k) => k.toLowerCase()))
  const address = (s) => ((s.match(/<([^>]+)>/) ?? [])[1] ?? s).trim().toLowerCase()
  const isKnown = (s) => { const a = address(s); return knownSet.has(a) || knownSet.has(a.split("@")[1]) }
  const Mail = Application("Mail")
  const mine = [], messages = [], sent = [], errors = []
  const accounts = Mail.accounts().filter((a) => a.enabled())
  const boxes = accounts.flatMap((account) => account.mailboxes().map((box) => ({ account, box, name: box.name().trim() })))
  const label = (b) => `${b.account.name()}/${b.name}`

  // Runs read(from, to) over the whole window. Mail gives up on one request after 2 minutes, and searching a huge
  // folder (Gmail's All Mail) takes longer over a year, so on a timeout it goes a month at a time instead.
  const sweep = (b, read) => {
    const now = new Date(Date.now() + 864e5)
    try {
      read(after, now)
    } catch (e) {
      if (!/timed out/i.test(e.message)) { errors.push(`${label(b)}: ${e.message}`); return }
      for (let from = after; from < now; from = new Date(from.getTime() + 30 * 864e5)) {
        const to = new Date(Math.min(from.getTime() + 30 * 864e5, now.getTime()))
        try { read(from, to) } catch (e2) { errors.push(`${label(b)} ${from.toISOString().slice(0, 10)}: ${e2.message}`) }
      }
    }
  }
  const between = (box, from, to) => box.messages.whose({ _and: [{ dateReceived: { _greaterThan: from } }, { dateReceived: { _lessThan: to } }] })
  // Each bulk read re-runs the search, so mail arriving mid-read could shift positions: a message is used only
  // when its own id still matches; a mismatch waits for the next sync.
  const same = (b, ref, id) => ref.messageId() === id || (errors.push(`${label(b)}: changed while reading, picked up next sync`), false)

  for (const account of accounts) mine.push(...account.emailAddresses())
  for (const b of boxes.filter((b) => SENT.test(b.name))) {
    sweep(b, (from, to) => {
      const q = between(b.box, from, to), subjects = q.subject()
      const hits = subjects.map((s, i) => i).filter((i) => jobSubject.test(subjects[i] ?? ""))
      if (!hits.length) return
      const refs = q(), dates = q.dateReceived(), ids = q.messageId()
      for (const i of hits) {
        if (!same(b, refs[i], ids[i])) continue
        const to = refs[i].toRecipients.address().map((a) => a.toLowerCase())
        to.forEach((a) => knownSet.add(a))
        sent.push({ to, subject: subjects[i], at: dates[i].toISOString() })
      }
    })
  }
  for (const b of boxes.filter((b) => !SENT.test(b.name) && !skipped.has(b.name))) {
    sweep(b, (from, to) => {
      const q = between(b.box, from, to), senders = q.sender(), subjects = q.subject()
      const hits = senders.map((s, i) => i).filter((i) => jobSender.test(senders[i]) || jobSubject.test(subjects[i] ?? "") || isKnown(senders[i]))
      if (!hits.length) return
      const refs = q(), dates = q.dateReceived(), ids = q.messageId(), replied = q.wasRepliedTo()
      for (const i of hits) {
        if (!same(b, refs[i], ids[i])) continue
        messages.push({
          account: b.account.name(), mailbox: b.name, from: senders[i], subject: subjects[i] ?? "", received: dates[i].toISOString(),
          messageId: ids[i] ?? "", replied: !!replied[i], content: (refs[i].content() ?? "").slice(0, 8000),
        })
      }
    })
  }
  return JSON.stringify({ mine, messages, sent, errors })
}
