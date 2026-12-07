// Company and title keys for telling whether two records are the same job, shared by link.mjs and scan.mjs.
const LEGAL = /,?\s+(inc|llc|ltd|limited|corp|corporation|co|plc|gmbh)\.?$/i

// Same shape as research.mjs's slug, after dropping a legal suffix: "Stripe, Inc." and "Stripe" -> "stripe".
export const companyKey = (name) => (name ?? "").trim().replace(LEGAL, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
export const titleKey = (t) => (t ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
// "Palantir" and "Palantir Technologies" are one company: equal keys, or one is the other plus more words.
export const sameCompany = (a, b) => {
  const [x, y] = [companyKey(a), companyKey(b)]
  return !!x && !!y && (x === y || x.startsWith(`${y}-`) || y.startsWith(`${x}-`))
}
