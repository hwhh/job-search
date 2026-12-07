// Local-date helpers. Date-only strings ("2030-01-15") are parsed as local days, never UTC.
export const parseDay = (s: string) => {
  const [y, m, d] = s.split("-").map(Number)
  return new Date(y, m - 1, d)
}

// Local YYYY-MM-DD, the same shape as nextDate and parsed email dates.
export const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`

export const today = () => {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d
}

export const daysUntil = (s: string) => Math.round((parseDay(s).getTime() - today().getTime()) / 864e5)
export const daysSince = (ms: number) => Math.floor((today().getTime() - new Date(ms).setHours(0, 0, 0, 0)) / 864e5)

export const shortDate = (s: string) => parseDay(s).toLocaleDateString(undefined, { month: "short", day: "numeric" })

export const relDays = (d: number) =>
  d === 0 ? "today" : d === 1 ? "tomorrow" : d === -1 ? "yesterday" : d > 0 ? `in ${d} days` : `${-d} days ago`
