// Opens Mail's own reply window for one stored message, for reply.mjs (JavaScript for Automation; run by osascript).
// Argument: JSON {mailbox, messageId}, the "account/folder" label and Message-ID mail-app.js stored. It looks in that one
// folder only (searching them all takes seconds), and sets no text or recipient, saves nothing and sends nothing:
// Mail fills in the subject and addressee, you paste your text and send. Anything else throws.
function run(argv) {
  const { mailbox, messageId } = JSON.parse(argv[0])
  const Mail = Application("Mail")
  const folders = Mail.accounts().filter((a) => a.enabled()).flatMap((account) => account.mailboxes().map((box) => ({ box, label: `${account.name()}/${box.name().trim()}` })))
  const folder = folders.find((f) => f.label === mailbox)
  if (!folder) throw new Error(`no folder ${mailbox}`)
  const found = folder.box.messages.whose({ messageId })()
  if (found.length === 0) throw new Error(`no message ${messageId} in ${mailbox}`)
  Mail.reply(found[0], { openingWindow: true })
  Mail.activate()
}
