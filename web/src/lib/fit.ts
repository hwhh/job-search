import type { Suggestion } from "./store"

// Suggestion fit written by jobs/match.mjs, 1 to 10. A suggestion the model has not scored yet counts as 0.
export { STRONG_MATCH } from "./model"
export const GOOD_FIT = 6
export const fit = (s: Suggestion) => (s.why === undefined ? 0 : s.score)
