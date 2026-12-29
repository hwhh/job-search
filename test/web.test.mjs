// The dashboard's own modules, loaded through Vite as the build loads them (JSX, the "@" alias) and rendered on the
// server: what a view shows for a given graph, and the Calendar tab's agenda. Needs web/node_modules (npm ci --prefix web).
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { after, before, test } from "node:test"

process.env.TZ = "America/New_York"
const root = new URL("../web/", import.meta.url).pathname
// React is the one copy Vite's server-side modules import, so hooks work across the two.
const require = createRequire(`${root}package.json`)
const { Children, createElement } = require("react")
const { renderToStaticMarkup } = require("react-dom/server")
let vite
before(async () => {
  const { createServer } = await import(`${root}node_modules/vite/dist/node/index.js`)
  vite = await createServer({ root, configFile: `${root}vite.config.ts`, server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "error" })
})
after(() => vite.close())
const load = (path) => vite.ssrLoadModule(path)

const EMPTY = { version: 2, now: "", conversations: [], status: [], upcoming: [], booked: [] }

const home = async (graph, more = {}) => {
  const { Home } = await load("/src/components/Home.tsx")
  return renderToStaticMarkup(createElement(Home, { graph, state: "ready", roles: [], emails: [], events: [], mail: null, onOpenRole() {}, onOpenItem() {}, onPipeline() {}, ...more }))
}

test("home: a graph that failed to load, or hasn't loaded yet, never says nothing is waiting", async () => {
  const text = async (state) => plain(await home(EMPTY, { state }))
  assert.match(await text("error"), /Couldn't load your job search/)
  for (const state of ["error", "loading"]) assert.doesNotMatch(await text(state), /No one is waiting on you|Nothing booked/)
  for (const says of [/No one is waiting on you/, /Nothing booked/]) assert.match(await text("ready"), says)
})

test("home: an interview at a company with no card offers one card, and one already on the board doesn't", async () => {
  const up = (id, company, more = {}) => ({ id, start: "2030-01-15T15:00:00.000Z", timed: true, title: `Interview with ${company}`, company, source: "calendar", ...more })
  const booked = [{ key: "orbit", company: "Orbit", start: "2030-01-15T15:00:00.000Z", timed: true, title: "Interview with Orbit", source: "calendar" }]
  const html = await home({ ...EMPTY, upcoming: [up("a", "Orbit"), up("b", "Orbit"), up("c", "Halberd", { roleId: "r-hb" }), { ...up("d"), company: undefined, title: "Call" }], booked }, { roles: [card("r-hb", "Halberd", "screen")] })
  assert.equal(html.match(/Add card/g).length, 1)
  assert.doesNotMatch(html, /undefined/)
  const roles = [{ ...card("auto-orbit:", "Orbit", "screen"), automatic: true }]
  const projected = await home({ ...EMPTY, upcoming: [up("a", "Orbit")], booked, roles }, { roles })
  assert.doesNotMatch(projected, /Add card|disabled=""/)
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
  const at = { received: "2026-12-10T10:00:00.000Z", type: "interview_booked", fromName: "Dana Fox", from: "dana@x.example", subject: "Booked", at: "2026-12-18T17:30:00.000Z" }
  const mailed = agendaItems([], [{ ...at, id: "same" }, { ...at, id: "named", company: "Alder" }, { ...at, id: "later", at: "2026-12-18T18:30:00.000Z", fromName: "Riley Chen" }], [{ id: "ev", title: "Alex and Dana Fox", start: at.at, calendar: "Work" }])
  // Kept apart: another card's event, mail that isn't a booking, and an event or mail with no readable time.
  const dated = (id, more) => ({ ...at, id, from: `${id}@x.example`, fromName: id, date: "2026-12-18", ...more })
  const apart = (mails, ev) => agendaItems([], mails, [{ id: "ev", title: "Call", calendar: "Work", ...ev }]).filter((i) => i.id.startsWith("email-")).length
  assert.equal(apart([dated("carded", { roleId: "r-a" })], { start: at.at }), 1)
  assert.equal(apart([dated("plain")], { start: at.at, roleId: "r-b", company: "Beta" }), 1)
  assert.equal(apart([dated("test", { type: "assessment" }), dated("pay", { type: "offer" })], { start: at.at }), 2)
  assert.equal(apart([dated("null", { at: null }), dated("junk", { at: "garbage" })], { start: "not a date" }), 2)
  assert.deepEqual(mailed.map((i) => i.id).sort(), ["email-later", "email-named", "event-ev"], "a booking with no company at an unnamed event's minute is that event")
  assert.deepEqual(on("2026-12-17").sort(), [["event-ev-pike", undefined], ["step-r-pike-a", "r-pike-a"], ["step-r-pike-b", "r-pike-b"]])
})

test("todo: replies by urgency then longest waiting; due steps include past ones; a nudge only where someone can answer it", async () => {
  const { todo } = await load("/src/lib/todo.ts")
  const { dayKey } = await load("/src/lib/dates.ts")
  const day = (n) => dayKey(new Date(new Date().setDate(new Date().getDate() + n)))
  const convo = (key, type, received, engaged = false) => ({ key, name: key, kind: null, turn: "yours", engaged, dismissIds: [], newest: { id: key, subject: "", summary: "", received, from: "", linkedin: false, type } })
  const graph = {
    ...EMPTY,
    conversations: [
      convo("pitch-old", "recruiter_message", "2026-12-01T10:00:00Z"),
      { ...convo("engaged", "recruiter_message", "2026-12-09T10:00:00Z", true), board: { roleId: "r-owed", cards: 1 } },
      { ...convo("two-cards", "recruiter_message", "2026-12-09T11:00:00Z", true), company: "Dune Inc", board: { cards: 2 } },
      convo("request-new", "interview_request", "2026-12-10T10:00:00Z"),
      convo("request-old", "interview_request", "2026-12-05T10:00:00Z"),
      convo("offer", "offer", "2026-12-10T12:00:00Z"),
      { ...convo("cold", "lead", "2026-12-01T10:00:00Z"), turn: "cold" },
    ],
  }
  const roles = [
    { id: "r-past", company: "Past", stage: "screen", next: "Send take-home", nextDate: day(-3) },
    { id: "r-today", company: "Now", stage: "screen", next: "Call back", nextDate: day(0) },
    { id: "r-later", company: "Later", stage: "screen", next: "Onsite", nextDate: day(3) },
    // All quiet for 9 days: a career-site application has no one to nudge, and Owed is waiting on you, not you on them.
    ...[["r-site", "applied", "Career site"], ["r-referred", "applied", "Referral"], ["r-screen", "screen", "Career site"], ["r-owed", "screen", "Career site"], ["r-nosource", "applied"]]
      .map(([id, stage, source]) => ({ id, company: id, stage, source, stageAt: Date.now() - 9 * 864e5 })),
    ...["r-dune-a", "r-dune-b"].map((id) => ({ id, company: "Dune", stage: "screen", stageAt: Date.now() - 9 * 864e5 })),
    { id: "r-cold", company: "Cold", stage: "screen", stageAt: Date.now() - 40 * 864e5 },
  ]
  const t = todo(graph, roles, [])
  assert.deepEqual(t.replies.map((c) => c.key), ["offer", "request-old", "request-new", "engaged", "two-cards", "pitch-old"])
  assert.deepEqual(t.due.map((i) => i.id).sort(), ["follow-r-referred", "follow-r-screen", "step-r-past", "step-r-today"])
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

test("board: a company in process with no open card is listed off the board; leads, rejections and carded ones aren't", async () => {
  const { PipelineBoard } = await load("/src/components/Board.tsx")
  const row = (name, status, roleIds = []) => ({ key: name, name, status, roleIds, titles: [], agencies: [], last: "" })
  const graph = { ...EMPTY, status: [row("Orbit", "in_process"), row("Halberd", "applied", ["r-hb"]), row("Larkspur", "lead"), row("Tidewater", "rejected", ["r-closed"]), row("Wren", "rejected"), row("Fir", "offer")], booked: [{ key: "fir", company: "Fir", start: "2030-01-16T15:00:00.000Z", timed: true, title: "Offer call", source: "calendar" }, { key: "tidewater", company: "Tidewater Labs", start: "2030-01-15T15:00:00.000Z", timed: true, title: "Round two", source: "calendar" }] }
  const text = (g) => plain(renderToStaticMarkup(createElement(PipelineBoard, { roles: [card("r-hb", "Halberd", "applied")], graph: g, onOpenRole() {}, onAdd() {} })))
  const off = text(graph).split("Not on your board")[1]
  assert.match(off, /^ 3 .*Orbit In process.*Tidewater In process.*Fir Offer/)
  assert.doesNotMatch(off, /Halberd|Larkspur|Wren|undefined/)
  assert.doesNotMatch(text(EMPTY), /Not on your board/)
})

test("home: a row's stage chip follows board.roleId only", async () => {
  const roles = [card("r-hb", "Halberd", "applied"), card("r-closed", "Tidewater", "closed")]
  const chips = async (conversations) => [...(await home({ ...EMPTY, conversations }, { roles })).matchAll(/title="Open the ([^"]+) card"/g)].map((m) => m[1])
  assert.deepEqual(await chips([convo("Pat Kim", "yours", { roleId: "r-closed", board: { roleId: "r-hb", cards: 1 } })]), ["Halberd"], "a closed stored roleId yields to the open card")
  assert.deepEqual(await chips([convo("Cass Ford", "yours", { roleId: "r-hb" })]), [], "a stored roleId with no board shows no chip")
  assert.deepEqual(await chips([convo("Cleo Marsh", "yours", { roleId: "r-closed" })]), [], "a closed-only roleId shows no chip")
})

test("rows and pitches: via text, and a pitch on your board", async () => {
  const [{ ConversationRow, viaText }, { PitchRow }] = await Promise.all([load("/src/components/ConversationRow.tsx"), load("/src/components/Pitches.tsx")])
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
  assert.match(on, /title="Open the Larkspur card"/)
  const two = pitch(convo("Pia Pike", "cold", { board: { cards: 2 } }))
  assert.match(plain(two), /on your board/)
  assert.doesNotMatch(two, /Open the/)
  // Bad input: no board (or a closed-only company) is a plain cold pitch; no via and no company print nothing extra.
  const cold = plain(pitch(convo("Cleo Marsh", "cold")))
  assert.match(cold, /Cleo Marsh/)
  assert.doesNotMatch(cold, /via|undefined|on your board/)
})

test("search: People lists a company's named people, opening its single card or else Home", async () => {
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
  assert.deepEqual(people("pia").map((h) => h.target), [{ kind: "tab", tab: "home" }], "two open cards: no single card to open")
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
  assert.deepEqual(target([], "r-a"), { kind: "tab", tab: "home" }, "a card id not in the loaded roles")
  assert.deepEqual(target([card("r-a", "Kestrel Labs", "closed")], "r-a"), { kind: "tab", tab: "home" }, "a closed card")
})

test("calendar: an item with a card opens it from the month and the day list; one in process with no card offers to add it", async () => {
  const [{ CalendarView }, { agendaItems }] = await Promise.all([load("/src/components/Calendar.tsx"), load("/src/lib/agenda.ts")])
  const event = (id, company, roleId) => ({ id, title: `Call with ${company ?? "someone"}`, start: `2030-01-15T1${id}:00:00`, calendar: "Work", company, roleId })
  const status = ["Orbit", "Larkspur"].map((name) => ({ key: name, name, status: name === "Orbit" ? "in_process" : "lead", roleIds: [], titles: [], agencies: [], last: "" }))
  const roles = [card("r-hb", "Halberd", "screen")]
  const items = agendaItems(roles, [], [event(1, "Halberd", "r-hb"), event(2, "Orbit"), event(3, "Larkspur"), event(4)])
  const html = renderToStaticMarkup(createElement(CalendarView, {
    graph: { ...EMPTY, status }, roles, items, seek: { day: "2030-01-15" }, onOpenItem() {},
  }))
  // Every item opens from the month and the day list, including one with no company.
  const buttons = [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map(([, attrs, inner]) => ({ off: /disabled=""/.test(attrs), inner, text: plain(inner).trim() }))
  assert.ok(buttons.every((b) => !b.inner.includes("<button")))
  assert.deepEqual(buttons.filter((b) => /Halberd|Orbit|Larkspur|someone|Add card/.test(b.text)).map((b) => [b.text.split(/ \d/)[0], b.off]), [
    ["Halberd", false], ["Orbit", false], ["Larkspur", false], ["Call with someone", false],
    ["Call with Halberd", false], ["Call with Orbit", false], ["Add card", false], ["Call with Larkspur", false], ["Call with someone", false]])
})

test("calendar: Add card is for the item's own company and booking, not one whose name starts the same", async () => {
  const [{ CalendarView }, { offBoard }, { agendaItems }] = await Promise.all([load("/src/components/Calendar.tsx"), load("/src/lib/graph.ts"), load("/src/lib/agenda.ts")])
  const row = (name, status = "in_process") => ({ key: name, name, status, roleIds: [], titles: [], agencies: [], last: "" })
  const graph = { ...EMPTY, status: [row("Meridian Bank"), row("Meridian"), row("Scale AI"), row("Scale", "lead"), row("Stripe")],
    booked: ["Meridian", "Meridian Bank", "Scale AI"].map((company) => ({ key: company, company, start: "2030-01-15T15:00:00.000Z", timed: true, title: company, source: "calendar" })) }
  const events = ["Meridian", "Meridian Bank", "Scale", "Stripe, Inc."].map((company, i) => ({ id: company, title: "Call", start: `2030-01-15T1${i}:00:00`, calendar: "Work", company }))
  const html = renderToStaticMarkup(createElement(CalendarView, { graph, roles: [], items: agendaItems([], [], events), seek: { day: "2030-01-15" }, onOpenItem() {} }))
  assert.deepEqual([...html.matchAll(/title="Add (.*?) to the board"/g)].map((m) => m[1]), ["Meridian", "Meridian Bank", "Stripe, Inc."], "no card for the Scale lead")
  assert.deepEqual(offBoard(graph).map((o) => [o.s.name, o.booking?.company]), [["Meridian Bank", "Meridian Bank"], ["Meridian", "Meridian"], ["Scale AI", "Scale AI"], ["Stripe", undefined]])
})

test("board: confirmed meetings by instant then latest activity, even with overdue steps", async () => {
  const { PipelineBoard } = await load("/src/components/Board.tsx")
  const role = (company, lastActivity, more = {}) => ({ ...card(company, company, "screen"), lastActivity, ...more })
  const roles = [
    role("Old", 1, { nextDate: "2019-03-04" }),
    role("Later", 4, { meetingAt: "2030-01-15T16:00:00Z" }),
    role("Recent", 5),
    role("Soon", 2, { meetingAt: "2030-01-15T09:00:00Z", meetingTitle: "Panel call", automatic: true }),
  ]
  const html = renderToStaticMarkup(createElement(PipelineBoard, { roles, graph: EMPTY, onOpenRole() {}, onAdd() {} }))
  const order = [...html.matchAll(/<button draggable="true"[^>]*><span[^>]*>([^<]+)/g)].map((m) => m[1])
  assert.deepEqual(order, ["Soon", "Later", "Recent", "Old"])
  assert.match(plain(html), /Panel call/)
})

test("agenda: distinct confirmed email bookings on one day keep their times and card, superseded mail disappears", async () => {
  const { agendaItems } = await load("/src/lib/agenda.ts")
  const roles = [card("r-a", "Orbit", "screen"), { ...card("r-b", "Orbit", "screen"), nextDate: "2030-01-15" }]
  const email = (id, hour) => ({ id, company: "Orbit", type: "interview_booked", received: "2030-01-01", at: `2030-01-15T${hour}:00:00`, subject: "Call" })
  const emails = [email("late", 16), email("old", 11), email("early", "09")]
  const meetings = ["late", "early"].map((id) => ({ id: `email-${id}`, start: "2030-01-15", source: "email", roleId: "r-b" }))
  const items = agendaItems(roles, emails, [], { meetings, hiddenEmailIds: ["old"] })
  assert.deepEqual(items.map((it) => [it.id, it.roleId]), [["email-early", "r-b"], ["email-late", "r-b"]])
  const ambiguous = agendaItems(roles, [{ ...email("other", 12), at: "2030-01-16T12:00:00" }])
  assert.equal(ambiguous.find((item) => item.id === "email-other").roleId, undefined)
})

test("bookings: the graph's assignment wins even when the company has just one open card", async () => {
  const { agendaItems } = await load("/src/lib/agenda.ts")
  const { ComingUp } = await load("/src/components/ComingUp.tsx")
  const roles = [card("r-a", "Orbit", "screen"), card("r-b", "Orbit", "closed")]
  const event = { id: "call", company: "Orbit", title: "Call", start: "2030-01-15T09:00:00", roleId: "r-a" }
  const email = { id: "mail", company: "Orbit", type: "interview_booked", received: "2030-01-01", at: "2030-01-15T12:00:00", subject: "Call", roleId: "r-a" }
  const meetings = [
    { id: "event-call", company: "Orbit", source: "calendar", start: event.start, timed: true },
    { id: "email-mail", company: "Orbit", source: "email", start: "2030-01-15", timed: false },
  ]
  for (const roleId of [undefined, "r-a", "r-b"]) {
    const rows = roleId ? meetings.map((m) => ({ ...m, roleId })) : meetings
    const graph = { ...EMPTY, upcoming: rows, meetings: rows }
    const expected = roleId === "r-a" ? ["r-a", "r-a"] : [undefined, undefined]
    assert.deepEqual(agendaItems(roles, [email], [event], graph).map((it) => it.roleId), expected)
    const clicked = []
    const list = ComingUp({ graph, roles, onOpenItem: (it) => clicked.push(it.roleId) })
    const click = (element) => {
      if (element?.type === "button") element.props.onClick()
      else if (element?.props) Children.forEach(element.props.children, click)
    }
    click(list)
    assert.deepEqual(clicked, expected)
  }
  const past = { ...event, id: "past", start: "2020-01-15T09:00:00", roleId: undefined }
  const request = { ...email, id: "request", type: "interview_request", roleId: undefined }
  assert.deepEqual(agendaItems(roles, [request], [past], { meetings }).map((it) => it.roleId), ["r-a", "r-a"])
})

test("meeting details: research is available without a card, a person's name alone needs a company", async () => {
  const { ItemBrief } = await load("/src/components/RoleDialog.tsx")
  const brief = (company) => plain(renderToStaticMarkup(createElement(ItemBrief, { item: { title: "Call with Pat", company }, research: [], suggestions: [] })))
  assert.match(brief("Orbit"), /About Orbit .*Research now/)
  assert.match(brief(undefined), /Show brief/)
  assert.doesNotMatch(brief("  "), /Research now|About Pat/)
})

test("pipeline writes: create-only for a projected card and only edited fields for a saved one", async (t) => {
  const { saveRole, Exists } = await load("/src/lib/store.ts")
  const writes = []
  t.mock.method(globalThis, "fetch", async (path, options) => {
    if (path === "/api/version") return Response.json({ version: "test" })
    writes.push({ path, ...options })
    return new Response(null, { status: writes.length === 2 ? 412 : 200 })
  })
  const role = { ...card("auto-orbit:", "Orbit", "screen"), automatic: true, meetingAt: "2030-01-15", meetingTitle: "Call", lastActivity: 50, activity: [] }
  await saveRole(role, { ...role, stage: "loop" })
  await assert.rejects(saveRole(role, { ...role, notes: "New" }), Exists)
  for (const write of writes) {
    assert.equal(write.path, "/api/roles/auto-orbit%3A")
    assert.equal(write.method, "PUT")
    assert.equal(write.headers["if-none-match"], "*")
  }
  const { updated, stageAt, ...saved } = JSON.parse(writes[0].body)
  assert.equal(updated, stageAt)
  assert.deepEqual(saved, { company: "Orbit", title: "Eng at Orbit", stage: "loop" })
  const existing = { ...role, automatic: undefined }
  await saveRole(existing, { ...existing, notes: "Saved" })
  assert.equal(writes[2].method, "PATCH")
  const { updated: changedAt, ...patch } = JSON.parse(writes[2].body)
  assert.ok(Number.isFinite(changedAt))
  assert.deepEqual(patch, { notes: "Saved" })

  for (const original of [role, existing, { ...existing, originalTitle: "Earlier" }, card("r-manual", "Orbit", "screen")]) {
    await saveRole(original, { ...original, title: "Staff Engineer" })
    const write = writes.at(-1)
    assert.equal(write.method, original.automatic ? "PUT" : "PATCH")
    const data = JSON.parse(write.body)
    assert.equal(data.title, "Staff Engineer")
    assert.equal(data.originalTitle, original === role || original === existing ? original.title : undefined)
  }
})
