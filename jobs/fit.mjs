// Which roles to keep: engineering titles, in one of your places (config.json profile.places) or US-remote
// when profile.remoteUS is on. The model then scores what is kept (match.mjs).
import { loadConfig } from "./config.mjs"

const { places, remoteUS } = loadConfig().profile
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
export const PLACE = places.length ? new RegExp(`\\b(${places.map(escape).join("|")})\\b`, "i") : /(?!)/
export const REMOTE_US = /remote.*\b(us|usa|united states|north america|americas)\b|\b(us|usa|united states)\b.*remote/i;
export const ENG = /software|backend|back end|full.?stack|infrastructure|platform|developer (productivity|experience|tools)|swe\b|applied ai|ai engineer|product engineer|distributed|reliability|\bsre\b|mobile|ios|android|tools|build|systems engineer|member of technical staff|forward deployed|performance engineer/i;
export const SKIP = /intern|new grad|graduate|university|manager|director|head of|vp\b|recruit|sales|account|solutions engineer|support engineer|customer|security engineer|hardware|mechanical|electrical|data scientist|designer|research scientist|apprentice|junior|associate\b|data center|\bit\b|it systems|it operations|\bav\b|field engineer|quality|manufacturing|developer relations|education|power|network engineer|firmware|silicon|gpu kernel|lead,|marketing|specialist|adoption|researcher|\btpm\b|program manager|modeling|- research/i;

// A bare "Remote" only counts when the posting names a US place and no country outside the US.
export const US = /united states|\busa?\b|, ?(ca|wa|ny|ma|tx|co|il|dc|mo)\b|san francisco|seattle|new york|austin|boston|chicago|denver/i;
export const NON_US = /germany|netherlands|united kingdom|\buk\b|london|europe|emea|india|japan|singapore|australia|ireland|france|spain|poland|brazil|israel|toronto|canada|ottawa|vancouver|montreal/i;
export const placeOk = (loc) => {
  const parts = loc.split(/[;|•]/).map((l) => l.trim())
  if (parts.some((l) => PLACE.test(l) || (remoteUS && REMOTE_US.test(l)))) return true
  return remoteUS && parts.some((l) => /^remote$/i.test(l)) && US.test(loc) && !NON_US.test(loc)
}
export const keep = (j) => ENG.test(j.title) && !SKIP.test(j.title) && placeOk(j.location);
