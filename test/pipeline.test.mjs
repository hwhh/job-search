import assert from "node:assert/strict"
import { test } from "node:test"
import { pipeline as project } from "../jobs/pipeline.mjs"

const pipeline = (...args) => project(...args).cards

const now = Date.parse("2026-12-09T17:00:00Z")
const ago = (days) => new Date(now - days * 864e5).toISOString()
const email = (type, days, more = {}) => ({
  id: type + days, type, received: ago(days), company: "Orbit", role: "Engineer", ...more,
})
const role = (id, title, stage) => ({ id, title, stage, company: "Orbit", stageAt: Date.parse(ago(10)) })
const event = (id, days, title = "Orbit interview") => ({
  id, title, company: "Orbit", start: ago(days), seenAt: ago(3),
})
const meeting = (ev) => ({ ...ev, source: "calendar", id: "event-" + ev.id, timed: true })

test("one automatically tracked application with a stable ID, newest activity first", () => {
  const app = email("application", 5, { company: "Orbit, Inc." })
  const [first] = pipeline([], [app], [], now, [])
  const reply = email("interview_request", 1, { role: null })
  const other = email("assessment", 2, { company: "Finch" })
  const cards = pipeline([], [reply, other, app], [], now, [])
  assert.deepEqual(cards.map((r) => [r.company, r.stage]), [["Orbit, Inc.", "screen"], ["Finch", "screen"]])
  assert.equal(cards[0].id, first.id)
  assert.equal(cards[0].lastActivity, Date.parse(reply.received))
  assert.equal(cards[0].automatic, true)
  assert.deepEqual(cards[0].activity.map((a) => a.emailId), [app.id, reply.id])
})

test("a title added later to a single company-only process keeps its ID", () => {
  const app = email("application", 4, { role: null })
  const [first] = pipeline([], [app], [], now, [])
  const [later] = pipeline([], [app, email("interview_request", 1)], [], now, [])
  assert.equal(later.id, first.id)
  assert.equal(later.title, "Engineer")
})

test("cold pitches, stale mail, cancelled bookings and unlabelled or practice meetings cannot create cards", () => {
  const mail = [
    email("lead", 1), email("recruiter_message", 2), email("application", 31),
    email("offer", 3, { received: "bad" }), email("interview_booked", 2, { cancelled: true }),
    email("application", 1, { company: null }), email("application", -1),
    email("interview_booked", 5, { at: ago(-2) }),
    email("interview_request", 2, { sender_type: "agency", from: "sam@orbit.example" }),
    email("interview_request", 2, { replied: true }),
    email("assessment", 1, { status: "done" }), email("assessment", 1, { replied: true }),
    email("assessment", 1, { dismissed: true }), email("application", 2, { backfill: true }),
  ]
  const events = [{ ...event("a", -1), company: null }, event("b", -1, "Orbit mock interview")]
  assert.deepEqual(pipeline([], mail, events, now, events.map(meeting)), [])
})

test("linked agency mail and recruiter replies belong to the existing card", () => {
  const roles = [role("a", "Engineer", "applied")]
  const mail = [
    email("interview_request", 2, { roleId: "a", company: "Brightpath", from: "sam@brightpath.example" }),
    email("recruiter_message", 1, { roleId: "a", role: "Developer Productivity" }),
  ]
  const cards = pipeline(roles, mail, [], now, [])
  assert.equal(cards.length, 1)
  assert.equal(cards[0].stage, "screen")
  assert.equal(cards[0].lastActivity, Date.parse(mail[1].received))
})

test("calendar-only meetings and mail bookings use the earliest future date, never as the activity date", () => {
  const events = [event("late", -6), event("early", -2, "Orbit final round")]
  const book = email("interview_booked", 1, { company: "Finch", date: "2026-12-11" })
  const row = { id: "email-" + book.id, source: "email", company: "Finch", start: book.date, time: "10:00", title: "Finch screen" }
  const [finch, orbit] = pipeline([], [book], events, now, [...events.map(meeting), row])
  assert.equal(finch.meetingAt, new Date("2026-12-11T10:00").toISOString())
  assert.equal(finch.lastActivity, Date.parse(book.received))
  assert.equal(orbit.meetingAt, events[1].start)
  assert.equal(orbit.meetingTitle, events[1].title)
  assert.equal(orbit.stage, "final")
  assert.equal(orbit.lastActivity, Date.parse(events[1].seenAt))
})

test("named interviews without saved links keep their own positions", () => {
  const events = ["Engineer", "Designer"].map((name) => event(name, -2, `Orbit ${name} interview`))
  for (const mail of [[], [email("application", 3)]]) {
    const { cards, meetingRoles } = project([], mail, events, now, events.map(meeting))
    assert.equal(cards.length, 2)
    for (const ev of events) assert.equal(meetingRoles.get("event-" + ev.id).title, ev.id)
  }
})

test("correcting a saved automatic title retains the original application and separates another job", () => {
  const app = email("application", 5)
  const [auto] = pipeline([], [app], [], now, [])
  const saved = { ...role(auto.id, "Software Developer", "applied"), originalTitle: auto.title, stageAt: now }
  const cards = pipeline([saved], [app, email("application", 1, { role: "Designer" })], [], now, [])
  assert.deepEqual(cards.map((r) => r.title), ["Software Developer", "Designer"])
  assert.equal(cards[0].activity[0].emailId, app.id)
})

test("multiple positions use exact titles before stale links, never an ambiguous rejection", () => {
  const roles = [role("a", "Engineer", "applied"), role("b", "Designer", "shortlist")]
  const mail = [
    email("interview_request", 2, { roleId: "b" }), email("rejection", 1, { role: null }),
    email("application", 3, { role: "Designer" }), email("application", 4, { role: "Writer" }),
  ]
  const cards = pipeline(roles, mail, [], now, [])
  assert.deepEqual(cards.map((r) => [r.title, r.stage]), [["Engineer", "screen"], ["Designer", "applied"], ["Writer", "applied"]])
  assert.equal(new Set(cards.map((r) => r.id)).size, 3)
  assert.equal(roles[0].stage, "applied")
})

test("a company-only meeting belongs to the sole interviewing card, and a past interview updates its activity", () => {
  const roles = [role("a", "Engineer", "loop"), role("b", "Designer", "shortlist")]
  const events = [event("past", 1), event("next", -2)]
  const [a, b] = pipeline(roles, [], events, now, [meeting(events[1])])
  assert.equal(a.lastActivity, Date.parse(events[0].start))
  assert.equal(a.meetingAt, events[1].start)
  assert.equal(a.stage, "loop")
  assert.equal(b.meetingAt, undefined)
  assert.equal(b.stage, "shortlist")
})

test("only a newer rejection closes a manual card, and a reapplication starts a new inferred process", () => {
  const manual = { ...role("r", "Engineer", "offer"), notes: "Keep me" }
  const rejected = email("rejection", 2)
  const [closed] = pipeline([manual], [rejected], [], now, [])
  assert.equal(closed.stage, "closed")
  assert.equal(closed.notes, manual.notes)
  assert.equal(manual.stage, "offer")
  const old = email("offer", 6)
  assert.deepEqual(pipeline([], [old, rejected], [], now, []), [])
  const [reapplied] = pipeline([], [old, rejected, email("application", 1)], [], now, [])
  assert.equal(reapplied.stage, "applied")
  assert.equal(reapplied.activity.length, 1)
  const [retained] = pipeline([{ ...manual, stageAt: now }], [rejected], [], now, [])
  assert.equal(retained.stage, "offer")
})

test("manual closure blocks an older confirmation and a future meeting booked before closure", () => {
  const closed = role("a", "Engineer", "closed")
  const ev = { ...event("later", -3), seenAt: ago(11) }
  const cards = pipeline([closed], [email("application", 12)], [ev], now, [meeting(ev)])
  assert.equal(cards.length, 1)
  assert.equal(cards[0].stage, "closed")
  assert.equal(cards[0].meetingAt, undefined)
})

test("a rejection linked to an older closed card ends the new application for that job", () => {
  const closed = role("old", "Engineer", "closed")
  const app = email("application", 5)
  const rejected = email("rejection", 2, { roleId: closed.id })
  assert.deepEqual(pipeline([closed], [app, rejected], [], now, []).map((r) => r.id), [closed.id])
  const cards = pipeline([closed], [app, rejected, email("application", 1)], [], now, [])
  assert.equal(cards.find((r) => r.automatic).activity[0].emailId, "application1")
})

test("a rejection without a parsed title follows the closed card's title to a reapplication", () => {
  const closed = role("old", "Engineer", "closed")
  const app = email("application", 5)
  const rejected = email("rejection", 2, { roleId: closed.id, role: null })
  const other = email("application", 3, { role: "Designer" })
  const cards = pipeline([closed], [app, rejected, other], [], now, [])
  assert.deepEqual(cards.filter((r) => r.automatic).map((r) => r.title), ["Designer"])
})

test("saving a projected card keeps its activity even when mail still links to another role", () => {
  const app = email("application", 5, { roleId: "other" })
  const offer = email("offer", 1)
  const [auto] = pipeline([], [app, offer], [], now, [])
  const saved = { ...role(auto.id, "Engineer", "offer"), activity: [auto.activity[1]] }
  const other = { ...role("other", "Designer", "applied"), activity: [auto.activity[0]] }
  const cards = pipeline([saved, other], [app, offer], [], now, [])
  assert.deepEqual(cards.find((r) => r.id === saved.id).activity, auto.activity)
  assert.deepEqual(cards.find((r) => r.id === other.id).activity, [])
  assert.equal(other.activity.length, 1)
})

test("a later manual stage edit wins over past mail and existing bookings, without hiding the meeting", () => {
  const saved = { ...role("a", "Engineer", "applied"), stageAt: Date.parse(ago(1)) }
  const ev = event("next", -2, "Orbit final round")
  const [card] = pipeline([saved], [email("offer", 1)], [ev], now, [meeting(ev)])
  assert.equal(card.stage, "applied")
  assert.equal(card.stageAt, saved.stageAt)
  assert.equal(card.meetingAt, ev.start)
})

test("a matching invitation confirms a calendar call with no interview keyword", () => {
  const ev = event("call", -2, "Alex and Sam Reyes")
  assert.deepEqual(pipeline([], [], [ev], now, [meeting(ev)]), [])
  const booked = email("interview_booked", 1, { at: ev.start })
  const [card] = pipeline([], [booked], [ev], now, [meeting(ev)])
  assert.equal(card.title, "Engineer")
  assert.equal(card.meetingAt, ev.start)
  assert.equal(card.lastActivity, Date.parse(booked.received))
})

test("a titleless request after rejection needs stronger evidence, and automatic IDs avoid saved IDs", () => {
  const mail = [email("rejection", 2), email("interview_request", 1, { role: null })]
  assert.deepEqual(pipeline([], mail, [], now, []), [])
  const [auto] = pipeline([], [email("application", 1)], [], now, [])
  const saved = { ...role(auto.id, "Writer", "applied"), company: "Finch" }
  const cards = pipeline([saved], [email("application", 1)], [], now, [])
  assert.equal(new Set(cards.map((card) => card.id)).size, 2)
})
