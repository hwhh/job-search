// Stands in for the Calendar app reader (jobs/calendar-app.js, run by osascript): takes the same JSON argument
// (last) and prints the same {events, failed, errors}, from the fixture file named first, each event dated inDays from
// today, inside the asked window. Calendars named in the fixture's "failing" list fail, as a slow one can time out.
import { readFileSync } from "node:fs"

const { from, to } = JSON.parse(process.argv.at(-1))
const today = Math.floor(Date.now() / 864e5) * 864e5 + 15 * 3600_000
const { events, failing = [] } = JSON.parse(readFileSync(new URL(`./${process.argv[2]}`, import.meta.url)))
const dated = events.map(({ inDays, ...e }) => ({ ...e, start: new Date(today + inDays * 864e5).toISOString() }))
console.log(JSON.stringify({
  events: dated.filter((e) => e.start >= from && e.start < to && !failing.includes(e.calendar)),
  failed: failing,
  errors: failing.map((c) => `${c}: AppleEvent timed out`),
}))
