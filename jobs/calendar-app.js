// Reads events from the Mac Calendar app for calendar.mjs (JavaScript for Automation; run by osascript).
// Calendar already holds every account you added (iCloud, Google, Exchange…), so no sign-in is needed here.
// Argument: JSON {from, to}. Prints JSON {events, failed, errors} on stdout: each event starting in the window,
// with its attendees' addresses, and the names of calendars that could not be read. Fields are read a calendar at a time in bulk, one request per field, and Calendar re-runs
// the date search for every request (about 45 seconds a field over a dozen calendars), so only title, start and
// attendees are read. Repeating events show once, at their first date.
function run(argv) {
  const { from, to } = JSON.parse(argv[0])
  const after = new Date(from), before = new Date(to)
  const events = [], failed = [], errors = []
  for (const c of Application("Calendar").calendars()) {
    const calendar = c.name()
    try {
      const q = c.events.whose({ _and: [{ startDate: { _greaterThan: after } }, { startDate: { _lessThan: before } }] })
      const titles = q.summary(), starts = q.startDate(), attendees = q.attendees.email()
      // An event added mid-read would shift positions between requests: skip the calendar till the next run.
      if (starts.length !== titles.length || attendees.length !== titles.length) { failed.push(calendar); errors.push(`${calendar}: changed while reading, picked up next run`); continue }
      titles.forEach((title, i) => events.push({ calendar, title: title ?? "", start: starts[i].toISOString(), attendees: (attendees[i] ?? []).filter(Boolean) }))
    } catch (e) {
      failed.push(calendar)
      errors.push(`${calendar}: ${e.message}`)
    }
  }
  return JSON.stringify({ events, failed, errors })
}
