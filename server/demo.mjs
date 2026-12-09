// Demo data for a fresh install, so the board has something to show before setup. Fictional companies and
// people; every doc carries demo: true so Setup can clear them. Dates are relative to today.
import * as db from "./db.mjs"

const COLLECTIONS = ["roles", "suggestions", "emails", "research", "readiness", "companies", "meta", "events"]
const DAY = 864e5
const day = (n) => {
  const d = new Date(Date.now() + n * DAY)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}
const at = (n) => Date.now() + n * DAY
const iso = (n) => new Date(at(n)).toISOString()

const roles = {
  "demo-1": { company: "Northwind Labs", title: "Senior Software Engineer, Platform", stage: "loop", source: "Career site", next: "Onsite: system design + coding", nextDate: day(2), stageAt: at(-6) },
  "demo-2": { company: "Bluefin Payments", title: "Senior Backend Engineer", stage: "screen", source: "Referral", next: "Recruiter call", nextDate: day(0), stageAt: at(-3) },
  "demo-3": { company: "Helio AI", title: "Software Engineer, Applied AI", stage: "final", source: "LinkedIn", next: "Hiring manager chat", nextDate: day(5), stageAt: at(-2) },
  "demo-4": { company: "Quarry Data", title: "Staff Engineer, Developer Productivity", stage: "applied", source: "Career site", stageAt: at(-9) },
  "demo-5": { company: "Ledgerline", title: "Senior Software Engineer", stage: "applied", source: "Career site", stageAt: at(-2) },
  "demo-6": { company: "Orbit Mobility", title: "Backend Engineer, Infrastructure", stage: "shortlist", source: "Career site", stageAt: at(-1) },
  "demo-7": { company: "Cobalt Health", title: "Senior Platform Engineer", stage: "offer", source: "Recruiter", next: "Decide on offer", nextDate: day(4), stageAt: at(-1) },
  "demo-8": { company: "Tidewater", title: "Software Engineer II", stage: "closed", source: "Career site", stageAt: at(-12) },
}

const suggestions = {
  "demo-s1": { company: "Lumen Robotics", title: "Senior Software Engineer, Build Systems", location: "New York, NY", score: 9, why: "Build infrastructure at senior level, in your city." },
  "demo-s2": { company: "Fernway", title: "Backend Engineer, Payments", location: "Remote - US", score: 8, why: "Payments backend matches your recent work; remote in the US." },
  "demo-s3": { company: "Kestrel Analytics", title: "Senior Engineer, Data Platform", location: "New York, NY; Remote - US", score: 7, why: "Strong platform fit; heavier on data pipelines than you want." },
  "demo-s4": { company: "Pine & Co", title: "Full Stack Engineer", location: "Remote - US", score: 6, why: "Plausible, but mostly frontend work." },
  "demo-s5": { company: "Aster Cloud", title: "Software Engineer, Reliability", location: "New York, NY", score: 5, why: "Reliability on-call focus, off your target." },
}

const companies = {
  "lumen-robotics": { name: "Lumen Robotics", sector: "AI product", stage: "early-stage startup" },
  fernway: { name: "Fernway", sector: "fintech", stage: "late-stage startup" },
  "kestrel-analytics": { name: "Kestrel Analytics", sector: "data/infra", stage: "late-stage startup" },
  pine: { name: "Pine & Co", sector: "other", stage: "early-stage startup" },
  "aster-cloud": { name: "Aster Cloud", sector: "data/infra", stage: "established" },
}

// Calendar events, n days from today at hour h.
const when = (n, h) => {
  const d = new Date(Date.now() + n * DAY)
  d.setHours(h, 0, 0, 0)
  return d.toISOString()
}
const events = {
  "demo-c1": { title: "Recruiter screen with Northwind Labs", start: when(-8, 11), calendar: "Demo", roleId: "demo-1", company: "Northwind Labs" },
  "demo-c2": { title: "Northwind Labs onsite: system design + coding", start: when(2, 13), calendar: "Demo", roleId: "demo-1", company: "Northwind Labs" },
  "demo-c3": { title: "Bluefin Payments recruiter call", start: when(0, 16), calendar: "Demo", roleId: "demo-2", company: "Bluefin Payments" },
}

const emails = {
  "demo-e1": { subject: "Interview confirmed: Northwind Labs onsite", from: "no-reply@example-ats.com", fromName: "Northwind Labs Recruiting", received: iso(-1), type: "interview_scheduled", company: "Northwind Labs", date: day(2), summary: "Onsite confirmed: system design then coding. Review the prep notes.", status: "new", roleId: "demo-1" },
  "demo-e2": { subject: "Quick chat about a Senior Engineer role?", from: "jordan@marlowsystems.example", fromName: "Jordan Lee", received: iso(-0.2), type: "recruiter_outreach", company: "Marlow Systems", summary: "Recruiter at Marlow Systems asks for a call about a senior backend role.", status: "new" },
  "demo-e3": { subject: "Your take-home for Helio AI", from: "talent@example.com", fromName: "Helio AI Talent", received: iso(-2), type: "assessment", company: "Helio AI", date: day(3), summary: "Take-home due in 3 days; 90 minutes, Python or TypeScript.", status: "new", roleId: "demo-3" },
  "demo-e4": { subject: "Thanks for applying to Ledgerline", from: "no-reply@example-ats.com", fromName: "Ledgerline", received: iso(-2), type: "application_received", company: "Ledgerline", summary: "Application received for Senior Software Engineer.", status: "done", roleId: "demo-5" },
  // An agency recruiter writing about a company on the board, and a LinkedIn message: both wait on you.
  "demo-e6": { subject: "Staff role at Quarry Data", from: "casey@talentbridge.example", fromName: "Casey Morgan", received: iso(-0.5), type: "recruiter_outreach", company: "Quarry Data", summary: "Agency recruiter at Talentbridge has a Staff role at Quarry Data and asks for a call this week.", status: "new" },
  "demo-e7": { subject: "Sam Reyes messaged you", from: "messages-noreply@linkedin.com", fromName: "Sam Reyes via LinkedIn", received: iso(-0.3), type: "other", summary: "Sam Reyes sent you a message on LinkedIn.", status: "done" },
  "demo-e5": { subject: "Update on your application", from: "no-reply@example-ats.com", fromName: "Tidewater", received: iso(-4), type: "rejection", company: "Tidewater", summary: "Tidewater is moving forward with other candidates.", status: "new", roleId: "demo-8" },
}

const research = {
  "northwind-labs": {
    company: "Northwind Labs", about: "Northwind Labs builds developer tooling for large monorepos. Late-stage private, about 600 people.",
    summary: "Four-stage loop that weighs system design and pragmatic coding over puzzles.",
    stages: [
      { name: "Recruiter call", format: "30 min, video", focus: "Background and motivation" },
      { name: "Technical screen", format: "60 min, shared editor", focus: "Practical coding" },
      { name: "Onsite", format: "4 x 45 min", focus: "System design, coding, behavioral" },
    ],
    focusAreas: ["system-design", "practical-coding", "behavioral"], tips: ["Talk through trade-offs out loud.", "Bring a story about a migration you led."],
    sources: [{ title: "Example source", url: "https://example.com/northwind-interviews" }], confidence: "low", researchedAt: at(-1), model: "demo",
  },
}

const meta = {
  scan: { scannedAt: iso(-0.1), count: 5, errors: [] },
  mail: { syncedAt: iso(-0.05), scanned: 5, added: 5, errors: [] },
}

// Seeds the demo set into an empty database; does nothing once any data exists.
export function seedDemo() {
  if (COLLECTIONS.some((c) => db.all(c).length)) return false
  const now = Date.now()
  db.transaction(() => {
    for (const [id, r] of Object.entries(roles)) db.set("roles", id, { ...r, updated: now, demo: true })
    for (const [id, s] of Object.entries(suggestions)) db.set("suggestions", id, { ...s, url: "https://example.com/jobs", sponsor: "", source: "career board", firstSeen: now, status: "new", demo: true })
    for (const [id, c] of Object.entries(companies)) db.set("companies", id, { ...c, model: "demo", demo: true })
    for (const [id, e] of Object.entries(emails)) db.set("emails", id, { ...e, body: "", mailbox: "Demo/INBOX", demo: true })
    for (const [id, e] of Object.entries(events)) db.set("events", id, { ...e, demo: true })
    for (const [id, r] of Object.entries(research)) db.set("research", id, { ...r, demo: true })
    for (const [id, m] of Object.entries(meta)) db.set("meta", id, { ...m, demo: true })
  })
  return true
}

export const demoCount = () => COLLECTIONS.reduce((n, c) => n + db.all(c).filter((d) => d.demo).length, 0)

export function clearDemo() {
  db.transaction(() => {
    for (const c of COLLECTIONS) for (const d of db.all(c)) if (d.demo) db.del(c, d.id)
  })
}
