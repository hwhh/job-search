// End to end through the real jobs/reply.mjs, as the server runs it for "Draft reply", on a throwaway data folder
// with only the process boundaries faked: the model CLI and osascript (Mail).
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { after, test } from "node:test"

const fixture = (f) => new URL(`./fixtures/${f}`, import.meta.url).pathname
const dirs = []
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })))

function workspace({ config = true, model = [], cv = fixture("cv.txt") } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "job-search-test-"))
  dirs.push(dir)
  if (config) writeFileSync(join(dir, "config.json"), JSON.stringify({ profile: { cv }, llm: { parse: [process.execPath, fixture("fake-reply-model.mjs"), ...model] } }))
  const db = new DatabaseSync(join(dir, "jobs.db"))
  db.exec("CREATE TABLE docs (collection TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY (collection, id))")
  const log = (f) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [])
  return {
    put: (collection, id, data) => db.prepare("INSERT OR REPLACE INTO docs VALUES (?, ?, ?, 0)").run(collection, id, JSON.stringify(data)),
    docs: () => JSON.stringify(db.prepare("SELECT * FROM docs ORDER BY collection, id").all()),
    prompts: () => log("calls.log"),
    osascript: () => log("osascript.log"),
    run: (...args) => {
      const r = spawnSync(process.execPath, [new URL("../jobs/reply.mjs", import.meta.url).pathname, ...args], { env: { ...process.env, JOB_SEARCH_DATA: dir, PATH: `${fixture("bin")}:${process.env.PATH}` }, encoding: "utf8" })
      return { code: r.status, out: r.stdout, err: r.stderr }
    },
  }
}

// An email from a person (thread "person:…") on day `day` of December.
const mail = (day, subject, body, extra = {}) => ({ subject, from: "sam@northvale.example", fromName: "Sam Reyes", received: `2026-12-${String(day).padStart(2, "0")}T10:00:00.000Z`, status: "new", thread: "person:sam-reyes", body, ...extra })
// A failed run: exit 1, nothing on stdout, exactly one stderr line.
function failed(r, pattern) {
  assert.equal(r.code, 1, r.err)
  assert.equal(r.out, "")
  assert.equal(r.err.trim().split("\n").length, 1, r.err)
  assert.match(r.err, pattern)
}

function threads() {
  const w = workspace()
  w.put("roles", "r-kestrel", { company: "Kestrel Labs", title: "Staff Platform Engineer", stage: "screen", next: "Send availability for the panel", notes: "PRIVATE-NOTE" })
  w.put("roles", "r-other", { company: "Orchid", title: "Engineer", stage: "applied" })
  const onCard = { roleId: "r-kestrel" }
  for (const [id, day] of [["old1", 20], ["old2", 21], ["old3", 22], ["old4", 23]]) w.put("emails", id, mail(day, `Staff role ${id}`, `OLD-BODY-${id}`, onCard))
  w.put("emails", "agency", mail(24, "Staff role for you", "AGENCY-BODY", { ...onCard, company: "Northvale" }))
  w.put("emails", "client", mail(25, "Re: Staff role for you", "CLIENT-BODY", { ...onCard, company: "Kestrel Labs" }))
  w.put("emails", "target", mail(26, "Call this week?", "TARGET-BODY", { ...onCard, company: "Kestrel Labs", messageId: "<held@mail.example>", mailbox: "Work/Inbox" }))
  w.put("emails", "later", mail(28, "Later mail", "LATER-BODY", onCard))
  w.put("emails", "other-thread", mail(25, "Other person", "OTHER-THREAD-BODY", { ...onCard, thread: "person:lee-park" }))
  w.put("emails", "other-card", mail(25, "Other card", "OTHER-CARD-BODY", { roleId: "r-other" }))
  w.put("emails", "no-card", mail(25, "On no card", "NO-CARD-BODY"))
  // A conversation on no card whose newest mail names no company.
  const pat = { thread: "person:pat-lee", from: "pat@mail.example", fromName: "Pat Lee" }
  w.put("emails", "pat-bramble", mail(10, "About Bramble", "BRAMBLE-BODY", { ...pat, company: "Bramble" }))
  w.put("emails", "pat-orchid", mail(15, "About Orchid", "ORCHID-BODY", { ...pat, company: "Orchid Inc." }))
  w.put("emails", "pat-none", mail(18, "Follow up", "NOCOMPANY-BODY", pat))
  w.put("emails", "pat-target", mail(20, "Quick question", "PAT-TARGET-BODY", pat))
  return w
}

test("a draft is written from that conversation, the CV, the card and the hint, and nothing else", () => {
  const w = threads()
  const hint = `be brief & say "Tuesday" works, please`
  const r = w.run("draft", "target", hint)
  assert.equal(r.code, 0, r.err)
  assert.deepEqual(JSON.parse(r.out), { text: "Thanks, [your name]" })
  const [prompt] = w.prompts()
  assert.equal(w.prompts().length, 1)
  assert.equal(prompt.match(/^=== /gm).length, 5, "the newest five emails")
  assert.ok(prompt.indexOf("TARGET-BODY") > prompt.indexOf("CLIENT-BODY"), "the one to answer comes last")
  assert.match(prompt, /=== EMAIL TO ANSWER\n[\s\S]*TARGET-BODY/)
  for (const kept of ["OLD-BODY-old3", "OLD-BODY-old4", "AGENCY-BODY", "CLIENT-BODY"]) assert.ok(prompt.includes(kept), kept)
  for (const left of ["OLD-BODY-old1", "OLD-BODY-old2", "LATER-BODY", "OTHER-THREAD-BODY", "OTHER-CARD-BODY", "NO-CARD-BODY", "PRIVATE-NOTE"]) assert.ok(!prompt.includes(left), left)
  assert.ok(prompt.includes(hint), "the whole hint")
  assert.ok(prompt.includes("Senior Software Engineer, developer infrastructure"), "the CV")
  assert.ok(!/jane@example\.com|555 0100/.test(prompt), "no address or phone number from the CV")
  for (const card of ["Kestrel Labs", "Staff Platform Engineer", "screen", "Send availability for the panel"]) assert.ok(prompt.includes(card), card)
})

test("off a card, an older mail naming another company is left out", () => {
  const w = threads()
  assert.equal(w.run("draft", "pat-target").code, 0)
  const [prompt] = w.prompts()
  for (const kept of ["PAT-TARGET-BODY", "NOCOMPANY-BODY", "ORCHID-BODY"]) assert.ok(prompt.includes(kept), kept)
  assert.ok(!prompt.includes("BRAMBLE-BODY"), "another company's pitch")
  assert.ok(!prompt.includes("The candidate's card"), "no card")
})

test("off a card, another company's pitch and its company-less follow-up are left out", () => {
  const w = workspace()
  const kim = { thread: "person:kim-ho", from: "kim@mail.example", fromName: "Kim Ho" }
  w.put("emails", "k-ancient", mail(8, "Hello", "ANCIENT-BODY", kim))
  w.put("emails", "k-orchid", mail(10, "About Orchid", "ORCHID-PITCH-BODY", { ...kim, company: "Orchid" }))
  w.put("emails", "k-orchid-more", mail(12, "Re: About Orchid", "ORCHID-FOLLOWUP-BODY", kim))
  w.put("emails", "k-pitch", mail(14, "About Kestrel", "KESTREL-PITCH-BODY", { ...kim, company: "Kestrel Labs" }))
  assert.equal(w.run("draft", "k-pitch").code, 0)
  const [first] = w.prompts()
  assert.ok(first.includes("ANCIENT-BODY"), "a mail before any named company")
  for (const left of ["ORCHID-PITCH-BODY", "ORCHID-FOLLOWUP-BODY"]) assert.ok(!first.includes(left), left)
  w.put("emails", "k-more", mail(15, "Re: About Kestrel", "KESTREL-FOLLOWUP-BODY", kim))
  w.put("emails", "k-target", mail(16, "Call?", "KIM-TARGET-BODY", { ...kim, company: "Kestrel Labs" }))
  assert.equal(w.run("draft", "k-target").code, 0)
  const second = w.prompts()[1]
  for (const kept of ["KIM-TARGET-BODY", "KESTREL-FOLLOWUP-BODY", "KESTREL-PITCH-BODY", "ANCIENT-BODY"]) assert.ok(second.includes(kept), kept)
  for (const left of ["ORCHID-PITCH-BODY", "ORCHID-FOLLOWUP-BODY"]) assert.ok(!second.includes(left), left)
})

test("bad requests fail with one line and never reach the model", () => {
  const w = threads()
  w.put("emails", "service", mail(26, "Your application", "SERVICE-BODY", { thread: "email:service" }))
  failed(w.run("draft", "nobody"), /no such email/)
  failed(w.run("draft", "service"), /service/)
  failed(w.run("draft", "target", "x".repeat(301)), /300/)
  assert.equal(w.run("draft", "target", "x".repeat(300)).code, 0, "300 characters is fine")
  assert.equal(w.prompts().length, 1, "only the last call reached the model")
})

test("a failing model gives one line that says what failed, and changes nothing", () => {
  const w = threads()
  for (const subject of ["FAIL", "PROSE", "EMPTY"]) w.put("emails", subject, mail(27, subject, "BAD-BODY", { roleId: "r-kestrel" }))
  const before = w.docs()
  failed(w.run("draft", "FAIL"), /exited 2.*model blew up second line/)
  failed(w.run("draft", "PROSE"), /no JSON in model output/)
  failed(w.run("draft", "EMPTY"), /the model gave no reply text/)
  assert.equal(w.docs(), before)
})

test("a model that exits before reading a large prompt is one error line, not a crash", () => {
  const cv = join(mkdtempSync(join(tmpdir(), "job-search-test-")), "cv.txt")
  dirs.push(join(cv, ".."))
  writeFileSync(cv, "Senior engineer. ".repeat(100_000))
  const w = workspace({ model: ["early"], cv })
  w.put("emails", "target", mail(26, "Call?", "BODY"))
  failed(w.run("draft", "target"), /exited 3/)
})

test("with Setup unfinished both actions stop at once", () => {
  const w = workspace({ config: false })
  w.put("emails", "target", mail(26, "Call?", "BODY", { messageId: "<held@mail.example>", mailbox: "Work/Inbox" }))
  failed(w.run("draft", "target"), /finish Setup first/)
  failed(w.run("open", "target"), /finish Setup first/)
  assert.deepEqual([w.prompts(), w.osascript()], [[], []])
})

test("open asks Mail for a reply to exactly that message, and says when Mail can't find it", () => {
  const w = threads()
  w.put("emails", "stale", mail(26, "Moved", "B", { messageId: "<held@mail.example>", mailbox: "Work/Deleted Items" }))
  w.put("emails", "no-id", mail(26, "No id", "B", { mailbox: "Work/Inbox" }))
  w.put("emails", "linkedin", mail(26, "InMail", "B", { from: "inmail-hit-reply@linkedin.com", messageId: "<held@mail.example>", mailbox: "Work/Inbox" }))
  failed(w.run("open", "nobody"), /no such email/)
  failed(w.run("open", "no-id"), /Message-ID/)
  failed(w.run("open", "linkedin"), /LinkedIn/)
  assert.deepEqual(w.osascript(), [], "none of those reached Mail")
  failed(w.run("open", "stale"), /Work\/Deleted Items/)
  assert.equal(w.osascript().length, 1)

  const r = w.run("open", "target")
  assert.equal(r.code, 0, r.err)
  assert.deepEqual(JSON.parse(r.out), { opened: true })
  const [, [l, js, script, arg]] = w.osascript()
  assert.deepEqual([l, js, script], ["-l", "JavaScript", "jobs/mail-reply.js"])
  assert.deepEqual(JSON.parse(arg), { mailbox: "Work/Inbox", messageId: "<held@mail.example>" })
  w.put("emails", "silent", mail(26, "Silent", "B", { messageId: "<silent@mail.example>", mailbox: "Work/Inbox" }))
  failed(w.run("open", "silent"), /\(it may have moved\): \S/)
})
