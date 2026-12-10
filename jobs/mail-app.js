// Reads job email from the Mac Mail app for mail.mjs (JavaScript for Automation; run by osascript).
// Mail already holds every account you added (Outlook, Gmail, iCloud…), so no sign-in is needed here.
// Argument: JSON {since, sentSince, sender, subject, sentSubject, sentIntro, webmail, skip, known, have, watch}. Prints JSON {mine, messages, sent, repliedIds, errors} on stdout.
// Mail answers one request at a time and freezes while it does, so every read is in bulk (one request per field for a
// whole folder, never one per message) and as small as it can be: other folders from `since` (mail.mjs's last sync),
// headers only for mail it already stored (`have`: Message-IDs and sender|date|subject, as a copy can lack the ID), and a body only for new mail whose sender or subject
// looks like a job, or whose sender is in `known` (addresses and domains of people already in your job mail).
// Sent folders are read first, over `sentSince` (the whole lookback), headers only (To and Cc addresses, subject, date; never bodies): all mail you sent tells mail.mjs
// what you replied to, and the people you sent mail with a clearly job subject (sentSubject), or a call/intro
// subject (sentIntro) to a non-webmail address, count as known for the rest of the run, and the titles of invites you accepted pick out those invites' mail (mail.mjs decides which of them to keep).
// The folders in `watch` (account/folder of stored mail still awaiting your reply) are also searched over `sentSince`
// for mail Mail flags replied, whose Message-IDs come back as repliedIds: a reply Mail sent to a relay address
// (LinkedIn, an ATS) leaves no trace in Sent that names the original sender.
const SENT = /^(sent|sent items|sent mail|sent messages)$/i
const ACCEPTED = /^\s*((re|fwd?|fw):\s*)*accepted( event)?:/i
// An event's title, the same way as eventTitle in keys.mjs: "Accepted: Alex and Sam @ Fri" -> "alex and sam @ fri".
const title = (s) => (s ?? "").toLowerCase().replace(/^\s*((re|fwd?|fw|aw)\s*:\s*)+/, "")
  .replace(/^((updated )?invitation( with note)?|new event|accepted|declined|canceled|cancelled)( event)?( with note)?:\s*/, "").trim()

function run(argv) {
  const { since, sentSince, sender, subject, sentSubject, sentIntro, webmail, skip, known, have, watch } = JSON.parse(argv[0])
  const jobSender = new RegExp(sender, "i"), jobSubject = new RegExp(subject, "i"), sentJob = new RegExp(sentSubject, "i"), intro = new RegExp(sentIntro, "i"), webmailDomain = new RegExp(webmail, "i"), skipped = new Set(skip)
  const knownSet = new Set(known.map((k) => k.toLowerCase())), stored = new Set(have)
  const address = (s) => ((s.match(/<([^>]+)>/) ?? [])[1] ?? s).trim().toLowerCase()
  const isKnown = (s) => { const a = address(s); return knownSet.has(a) || knownSet.has(a.split("@")[1]) }
  const Mail = Application("Mail")
  const mine = [], messages = [], sent = [], repliedIds = [], errors = [], acceptedTitles = new Set()
  const accounts = Mail.accounts().filter((a) => a.enabled())
  const boxes = accounts.flatMap((account) => account.mailboxes().map((box) => ({ account, box, name: box.name().trim() })))
  const sentBoxes = boxes.filter((b) => SENT.test(b.name)), inBoxes = boxes.filter((b) => !SENT.test(b.name) && !skipped.has(b.name))
  const label = (b) => `${b.account.name()}/${b.name}`

  // Dates cross to Mail and back as local clock time, each side reading them in its own time zone. When the two
  // differ (the Mac's zone changed while Mail kept running, or TZ is set) every date is off by the difference, so it
  // is measured from messages' top Received header (a true instant) against Mail's date for them, and taken off
  // every date both ways. Daylight saving moves the difference by date, so it is measured on the newest mail in the
  // inboxes, two from each (each folder lists its newest first; asking every folder takes Mail seconds), the dates a
  // sync reads. Zones are whole quarter hours: two messages must agree
  // on one, or a slow delivery could pass for a shift, and anything else means no shift.
  const measureSkew = () => {
    const inboxes = inBoxes.filter((b) => /^inbox$/i.test(b.name))
    const newest = (inboxes.length ? inboxes : inBoxes).flatMap((b) => [...Array(Math.min(2, b.box.messages.length)).keys()].map((i) => b.box.messages.at(i)))
      .map((m) => ({ m, at: m.dateReceived() })).sort((x, y) => y.at - x.at)
    const zones = []
    for (const { m, at } of newest.slice(0, 4)) {
      const stamp = ((m.allHeaders() ?? "").match(/^Received:[^;]*;\s*([^\r\n]+)/im) ?? [])[1]
      if (!stamp) continue
      const diff = at.getTime() - Date.parse(stamp.replace(/\s*\(.*\)\s*$/, "")), zone = Math.round(diff / 9e5) * 9e5
      zones.push(Math.abs(diff - zone) < 120e3 ? zone : NaN)
      if (zones.length === 2) break
    }
    return zones.length === 2 && zones[0] === zones[1] ? zones[0] : 0
  }
  const skew = measureSkew()
  const toMail = (iso) => new Date(Date.parse(iso) + skew), fromMail = (d) => new Date(d.getTime() - skew).toISOString()

  // Runs read(from, to) over [after, now]. Mail gives up on one request after 2 minutes, and searching a huge
  // folder (Gmail's All Mail) takes longer over a year, so on a timeout it goes a month at a time instead.
  const sweep = (b, after, read) => {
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
  // Each bulk read re-runs the search, so mail arriving or leaving mid-read shifts positions: a folder whose lists
  // differ in length waits for the next sync, and a body is read only from a message whose own id still matches.
  const changed = (b) => (errors.push(`${label(b)}: changed while reading, picked up next sync`), false)
  const steady = (b, ...lists) => lists.every((l) => l.length === lists[0].length) || changed(b)
  const same = (b, ref, id) => ref.messageId() === id || changed(b)

  for (const account of accounts) mine.push(...account.emailAddresses())
  for (const b of sentBoxes) {
    sweep(b, toMail(sentSince), (from, to) => {
      const q = between(b.box, from, to), subjects = q.subject()
      if (!subjects.length) return
      // A Sent copy's received date can be later than when it went out; reply checks need the send time.
      const dates = q.dateReceived(), sentAt = q.dateSent(), toList = q.toRecipients.address(), ccList = q.ccRecipients.address()
      if (!steady(b, subjects, dates, sentAt, toList, ccList)) return
      for (let i = 0; i < subjects.length; i++) {
        const rcpt = [...toList[i], ...ccList[i]].map((a) => a.toLowerCase())
        for (const a of rcpt) if (sentJob.test(subjects[i] ?? "") || (intro.test(subjects[i] ?? "") && !webmailDomain.test(a.split("@")[1] ?? ""))) knownSet.add(a)
        if (ACCEPTED.test(subjects[i] ?? "")) acceptedTitles.add(title(subjects[i]))
        sent.push({ to: rcpt, subject: subjects[i], at: fromMail(sentAt[i] ?? dates[i]) })
      }
    })
  }
  for (const b of inBoxes) {
    sweep(b, toMail(since), (from, to) => {
      const q = between(b.box, from, to), ids = q.messageId(), senders = q.sender(), subjects = q.subject()
      const hits = senders.map((s, i) => i).filter((i) => jobSender.test(senders[i]) || jobSubject.test(subjects[i] ?? "") || isKnown(senders[i]) || acceptedTitles.has(title(subjects[i])))
      if (!hits.length) return
      const dates = q.dateReceived(), replied = q.wasRepliedTo()
      if (!steady(b, ids, senders, subjects, dates, replied)) return
      const isNew = (i) => !stored.has(ids[i] || `${address(senders[i])}|${fromMail(dates[i])}|${subjects[i] ?? ""}`)
      const refs = hits.some(isNew) ? q() : ids
      if (!steady(b, ids, refs)) return
      for (const i of hits) {
        const fresh = isNew(i)
        if (fresh && !same(b, refs[i], ids[i])) continue
        messages.push({
          account: b.account.name(), mailbox: b.name, from: senders[i], subject: subjects[i] ?? "", received: fromMail(dates[i]),
          messageId: ids[i] ?? "", replied: !!replied[i], ...(fresh ? { content: (refs[i].content() ?? "").slice(0, 8000) } : {}),
        })
      }
    })
  }
  for (const b of inBoxes.filter((b) => watch.includes(label(b)))) {
    sweep(b, toMail(sentSince), (from, to) => {
      repliedIds.push(...b.box.messages.whose({ _and: [{ dateReceived: { _greaterThan: from } }, { dateReceived: { _lessThan: to } }, { wasRepliedTo: true }] }).messageId())
    })
  }
  return JSON.stringify({ mine, messages, sent, repliedIds, errors })
}
