// Reads job email from the Mac Mail app for mail.mjs (JavaScript for Automation; run by osascript).
// Mail already holds every account you added (Outlook, Gmail, iCloud…), so no sign-in is needed here.
// Argument: JSON {since, sender, subject, skip}. Prints JSON {mine, messages, errors} on stdout.
// Each folder is scanned once (a month at a time if Mail times out); bodies are read only for mail whose
// sender or subject looks like a job.
function run(argv) {
  const { since, sender, subject, skip } = JSON.parse(argv[0])
  const after = new Date(since), jobSender = new RegExp(sender, "i"), jobSubject = new RegExp(subject, "i"), skipped = new Set(skip)
  const Mail = Application("Mail")
  const mine = [], messages = [], errors = []
  for (const account of Mail.accounts()) {
    if (!account.enabled()) continue
    mine.push(...account.emailAddresses())
    for (const box of account.mailboxes()) {
      const name = box.name()
      if (skipped.has(name.trim())) continue
      const read = (from, to) => {
        for (const m of box.messages.whose({ _and: [{ dateReceived: { _greaterThan: from } }, { dateReceived: { _lessThan: to } }] })()) {
          const sender = m.sender(), subj = m.subject() ?? ""
          if (!jobSender.test(sender) && !jobSubject.test(subj)) continue
          messages.push({ account: account.name(), mailbox: name, from: sender, subject: subj, received: m.dateReceived().toISOString(), content: (m.content() ?? "").slice(0, 8000) })
        }
      }
      const now = new Date(Date.now() + 864e5)
      try {
        read(after, now)
      } catch (e) {
        // Mail gives up on one request after 2 minutes, and searching a huge folder (Gmail's All Mail) takes
        // longer over a year. Search it a month at a time instead; a month that still fails is reported.
        if (!/timed out/i.test(e.message)) { errors.push(`${account.name()}/${name}: ${e.message}`); continue }
        for (let from = after; from < now; from = new Date(from.getTime() + 30 * 864e5)) {
          const to = new Date(Math.min(from.getTime() + 30 * 864e5, now.getTime()))
          try { read(from, to) } catch (e2) { errors.push(`${account.name()}/${name} ${from.toISOString().slice(0, 10)}: ${e2.message}`) }
        }
      }
    }
  }
  return JSON.stringify({ mine, messages, errors })
}
