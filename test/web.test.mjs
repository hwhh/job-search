// The dashboard's own modules, loaded through Vite as the build loads them (JSX, the "@" alias) and rendered on the
// server: what a view shows for a given graph, and the Calendar tab's agenda. Needs web/node_modules (npm ci --prefix web).
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { after, before, test } from "node:test"

process.env.TZ = "America/New_York"
const root = new URL("../web/", import.meta.url).pathname
// React is the one copy Vite's server-side modules import, so hooks work across the two.
const require = createRequire(`${root}package.json`)
const { createElement } = require("react")
const { renderToStaticMarkup } = require("react-dom/server")
let vite
before(async () => {
  const { createServer } = await import(`${root}node_modules/vite/dist/node/index.js`)
  vite = await createServer({ root, configFile: `${root}vite.config.ts`, server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "error" })
})
after(() => vite.close())
const load = (path) => vite.ssrLoadModule(path)

const EMPTY = { version: 2, now: "", conversations: [], status: [], upcoming: [], booked: [] }

test("inbox: a graph that failed to load says so, not that nothing is waiting", async () => {
  const { Inbox } = await load("/src/components/Inbox.tsx")
  const text = (state) => renderToStaticMarkup(createElement(Inbox, { graph: EMPTY, state, roles: [], emails: [], onOpenRole() {} })).replace(/<[^>]+>/g, " ").replaceAll("&#x27;", "'")
  assert.match(text("error"), /Couldn't load your inbox/)
  assert.doesNotMatch(text("error"), /No one is waiting on you|Every booked interview has a card|No cold pitches/)
  assert.match(text("ready"), /No one is waiting on you/)
})

test("agenda: a card's next step and its calendar event on the same day are one item", async () => {
  const { agendaItems } = await load("/src/lib/agenda.ts")
  const step = (id, company, day) => ({ id, company, stage: "screen", next: `Interview with ${company}`, nextDate: day })
  const event = (id, company, start, roleId) => ({ id, title: `Interview with ${company}`, start, calendar: "Work", company, ...(roleId ? { roleId } : {}) })
  const items = agendaItems(
    [step("r-mercor", "Mercor", "2026-12-14"), step("r-kite", "Kite", "2026-12-15"), step("r-lark", "Lark", "2026-12-16"), step("r-pike-a", "Pike", "2026-12-17"), step("r-pike-b", "Pike", "2026-12-17")],
    [],
    [
      event("ev-mercor", "Mercor", "2026-12-14T15:00:00.000Z"), // just after "Add card": not linked yet, same company
      event("ev-kite", "Kite", "2026-12-15T15:00:00.000Z", "r-kite"), // linked by the calendar job
      event("ev-other", "Orbit", "2026-12-16T15:00:00.000Z"), // another company's interview that day
      event("ev-pike", "Pike", "2026-12-17T15:00:00.000Z"), // two open cards at its company: neither is picked
    ],
  )
  const on = (day) => items.filter((i) => i.day === day).map((i) => [i.id, i.roleId])
  assert.deepEqual(on("2026-12-14"), [["event-ev-mercor", "r-mercor"]])
  assert.deepEqual(on("2026-12-15"), [["event-ev-kite", "r-kite"]])
  assert.deepEqual(on("2026-12-16").map(([id]) => id).sort(), ["event-ev-other", "step-r-lark"])
  assert.deepEqual(on("2026-12-17").sort(), [["event-ev-pike", undefined], ["step-r-pike-a", "r-pike-a"], ["step-r-pike-b", "r-pike-b"]])
})

test("today: replies by urgency then longest waiting; interviews split today and tomorrow; due steps include past ones", async () => {
  const { todayList } = await load("/src/lib/today.ts")
  const convo = (key, type, received, engaged = false) => ({ key, name: key, kind: null, turn: "yours", engaged, dismissIds: [], newest: { id: key, subject: "", summary: "", received, from: "", linkedin: false, type } })
  const up = (id, start, timed = true) => ({ id, start, timed, title: id, source: "calendar" })
  const graph = {
    ...EMPTY,
    conversations: [
      convo("pitch-old", "recruiter_message", "2026-12-01T10:00:00Z"),
      convo("engaged", "recruiter_message", "2026-12-09T10:00:00Z", true),
      convo("request-new", "interview_request", "2026-12-10T10:00:00Z"),
      convo("request-old", "interview_request", "2026-12-05T10:00:00Z"),
      convo("offer", "offer", "2026-12-10T12:00:00Z"),
      { ...convo("cold", "lead", "2026-12-01T10:00:00Z"), turn: "cold" },
    ],
    upcoming: [up("today-call", "2026-12-11T19:00:00"), up("tomorrow-call", "2026-12-12T09:00:00"), up("tomorrow-allday", "2026-12-12", false), up("later", "2026-12-15T09:00:00")],
  }
  const roles = [
    { id: "r-past", company: "Past", stage: "screen", next: "Send take-home", nextDate: "2026-12-08" },
    { id: "r-today", company: "Now", stage: "screen", next: "Call back", nextDate: "2026-12-11" },
    { id: "r-later", company: "Later", stage: "screen", next: "Onsite", nextDate: "2026-12-14" },
  ]
  const t = todayList(graph, roles, [], new Date("2026-12-11T08:00:00"))
  assert.deepEqual(t.replies.map((c) => c.key), ["offer", "request-old", "request-new", "engaged", "pitch-old"])
  assert.deepEqual(t.interviews.map((u) => u.id), ["today-call"])
  assert.deepEqual(t.tomorrow.map((u) => u.id), ["tomorrow-call", "tomorrow-allday"])
  assert.deepEqual(t.due.map((i) => i.id).sort(), ["step-r-past", "step-r-today"])
})

test("agenda: a day runs by time, untimed items after", async () => {
  const { agendaItems } = await load("/src/lib/agenda.ts")
  const event = (id, start) => ({ id, title: `Interview ${id}`, start, calendar: "Work", company: id })
  const items = agendaItems(
    [{ id: "r-step", company: "Step Co", stage: "screen", next: "Call", nextDate: "2026-12-14" }],
    [],
    [event("late", "2026-12-14T18:30:00"), event("early", "2026-12-14T09:00:00"), event("noon", "2026-12-14T12:00:00")],
  )
  assert.deepEqual(items.map((i) => i.id), ["event-early", "event-noon", "event-late", "step-r-step"])
  assert.ok(items.every((i) => !("overdue" in i)))
})

const convo = (name, turn, more = {}) => ({ key: `person:${name}`, name, kind: "in-house", turn, engaged: true, dismissIds: [], newest: { id: name, subject: "Hi", summary: "Hi", received: "2026-12-09T00:00:00.000Z", from: "x@y.example", linkedin: false, type: "interview_request" }, ...more })
const card = (id, company, stage) => ({ id, company, stage, title: `Eng at ${company}` })
const plain = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replaceAll("&#x27;", "'")

test("board: a card shows who is waiting on it, by the graph's board, and nothing without one", async () => {
  const { PipelineBoard } = await load("/src/components/Board.tsx")
  const roles = [card("r-hb", "Halberd", "applied"), card("r-pk1", "Pike", "applied"), card("r-pk2", "Pike", "applied"), card("r-lead", "Larkspur", "shortlist")]
  const graph = { ...EMPTY, conversations: [
    convo("Pat Kim", "yours", { board: { roleId: "r-hb", cards: 1 } }),
    convo("Pia Pike", "yours", { board: { cards: 2 } }),
    convo("Lou Kane", "cold", { board: { roleId: "r-lead", cards: 1 } }),
  ] }
  const html = (g) => renderToStaticMarkup(createElement(PipelineBoard, { roles, graph: g, onOpenRole() {}, onAdd() {} }))
  const text = plain(html(graph))
  assert.match(text, /1 waiting · Pat Kim/)
  assert.doesNotMatch(text, /Pia Pike|Lou Kane/, "a firm's two-card ask and a cold pitch name no card's asker")
  assert.equal(text.match(/waiting/g).length, 1)
  assert.match(html(graph), /bg-rose-500[^>]*><\/span><span[^>]*>1 waiting/)
  // An empty graph, or rows from an older server with no board key, render the board with no cue.
  for (const g of [EMPTY, { ...EMPTY, conversations: [convo("Pat Kim", "yours", { roleId: "r-hb" })] }]) assert.doesNotMatch(plain(html(g)), /waiting/)
})

test("overview and inbox: a row's stage chip follows board.roleId only", async () => {
  const [{ Overview }, { Inbox }] = await Promise.all([load("/src/components/Overview.tsx"), load("/src/components/Inbox.tsx")])
  const roles = [card("r-hb", "Halberd", "applied"), card("r-closed", "Tidewater", "closed")]
  const views = [
    (graph) => createElement(Overview, { graph, roles, emails: [], mail: null, onOpenRole() {} }),
    (graph) => createElement(Inbox, { graph, state: "ready", roles, emails: [], onOpenRole() {} }),
  ]
  for (const view of views) {
    const chips = (conversations) => [...renderToStaticMarkup(view({ ...EMPTY, conversations })).matchAll(/title="Open the ([^"]+) card"/g)].map((m) => m[1])
    assert.deepEqual(chips([convo("Pat Kim", "yours", { roleId: "r-closed", board: { roleId: "r-hb", cards: 1 } })]), ["Halberd"], "a closed stored roleId yields to the open card")
    assert.deepEqual(chips([convo("Cass Ford", "yours", { roleId: "r-hb" })]), [], "a stored roleId with no board shows no chip")
    assert.deepEqual(chips([convo("Cleo Marsh", "yours", { roleId: "r-closed" })]), [], "a closed-only roleId shows no chip")
  }
})

test("rows and pitches: via text, and a pitch on your board", async () => {
  const [{ ConversationRow, viaText }, { PitchRow }] = await Promise.all([load("/src/components/ConversationRow.tsx"), load("/src/components/Inbox.tsx")])
  const roles = [card("r-lead", "Larkspur", "shortlist")]
  const pitch = (c) => renderToStaticMarkup(createElement(PitchRow, { c, role: roles.find((r) => r.id === c.board?.roleId), onOpenRole() {}, onDismiss() {} }))
  const firm = { firm: "candidatelabs.example", via: { name: "candidatelabs", people: 2 } }
  const row = plain(renderToStaticMarkup(createElement(ConversationRow, { c: convo("Ann One", "yours", firm), onOpenRole() {}, onError() {} })))
  assert.match(row, /via candidatelabs · 2 people/)
  assert.doesNotMatch(row, /candidatelabs\.example/)
  assert.equal(viaText(convo("Sam", "yours", { via: { name: "agency", people: 1 } })), "via agency")
  assert.equal(viaText(convo("Pat", "yours")), "")
  const on = pitch(convo("Lou Kane", "cold", { company: "Larkspur", board: { roleId: "r-lead", cards: 1 } }))
  assert.match(plain(on), /on your board/)
  assert.doesNotMatch(plain(on), /No reply seen/)
  assert.match(on, /title="Open the Larkspur card"/)
  const two = pitch(convo("Pia Pike", "cold", { board: { cards: 2 } }))
  assert.match(plain(two), /on your board/)
  assert.doesNotMatch(two, /Open the/)
  // Bad input: no board (or a closed-only company) is a plain cold pitch; no via and no company print nothing extra.
  const cold = plain(pitch(convo("Cleo Marsh", "cold")))
  assert.match(cold, /No reply seen/)
  assert.doesNotMatch(cold, /via|undefined|on your board/)
})

test("search: People lists a company's named people, opening its single card or else the Inbox", async () => {
  const { search, searchIndex } = await load("/src/lib/search.ts")
  const status = [
    { key: "kestrel-labs", name: "Kestrel Labs", status: "in_process", roleIds: ["r-proc"], card: "r-proc", titles: ["Staff Engineer"], agencies: [], last: "2026-12-09T00:00:00.000Z",
      people: [{ key: "person:sam-reyes", name: "Sam Reyes", via: "agency" }, { key: "person:pat-kim", name: "Pat Kim" }] },
    { key: "pike", name: "Pike", status: "applied", roleIds: ["r-pk1", "r-pk2"], titles: [], agencies: [], last: "2026-12-09T00:00:00.000Z", people: [{ key: "person:pia-pike", name: "Pia Pike", via: "agency" }] },
  ]
  const sources = { roles: [card("r-proc", "Kestrel Labs", "screen")], emails: [], suggestions: [], research: [], tags: [], agenda: [] }
  const people = (query, ...s) => search(searchIndex({ ...sources, status: s.length ? s[0] : status }), query).find((g) => g.name === "People")?.hits
  assert.deepEqual(people("Kestrel").map((h) => [h.title, h.detail, h.target]), [
    ["Sam Reyes", "Kestrel Labs · via agency", { kind: "role", id: "r-proc" }], ["Pat Kim", "Kestrel Labs", { kind: "role", id: "r-proc" }]])
  assert.deepEqual(people("pia").map((h) => h.target), [{ kind: "tab", tab: "inbox" }], "two open cards: no single card to open")
  assert.deepEqual(people("staff engineer sam").map((h) => h.title), ["Sam Reyes"], "name, company, via and titles are all searched")
  assert.equal(people("agency")?.length, 2)
  // Bad input: no status, or an empty one, is no group and no throw; an empty query is nothing.
  assert.deepEqual([people("Kestrel", undefined), people("Kestrel", []), people("zzz")], [undefined, undefined, undefined])
  assert.deepEqual(search(searchIndex({ ...sources, status }), "  "), [])
})

test("search: a person's card opens only when it is loaded and open", async () => {
  const { search, searchIndex } = await load("/src/lib/search.ts")
  const row = (card) => ({ key: "k", name: "Kestrel Labs", status: "applied", roleIds: [card], card, titles: [], agencies: [], last: "2026-12-09T00:00:00.000Z", people: [{ key: "person:sam-reyes", name: "Sam Reyes" }] })
  const target = (roles, card) => search(searchIndex({ roles, emails: [], suggestions: [], research: [], tags: [], agenda: [], status: [row(card)] }), "sam")[0].hits[0].target
  assert.deepEqual(target([card("r-a", "Kestrel Labs", "applied")], "r-a"), { kind: "role", id: "r-a" })
  assert.deepEqual(target([], "r-a"), { kind: "tab", tab: "inbox" }, "a card id not in the loaded roles")
  assert.deepEqual(target([card("r-a", "Kestrel Labs", "closed")], "r-a"), { kind: "tab", tab: "inbox" }, "a closed card")
})
