// Official public job-board feeds (Greenhouse, Ashby, Lever): token -> open roles with plain posting text.
// Board HTML to plain text for the model. Greenhouse escapes its HTML once more, hence the first decode.
const decode = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
const plain = (html) => decode(decode(html ?? "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim()

export const BOARDS = {
  greenhouse: async (token) => {
    const j = await get(`https://boards-api.greenhouse.io/v1/boards/${token}/jobs?content=true`)
    return j.jobs.map((x) => ({ id: x.id, title: x.title, location: x.location?.name ?? "", url: x.absolute_url, text: plain(x.content) }))
  },
  ashby: async (token) => {
    const j = await get(`https://api.ashbyhq.com/posting-api/job-board/${token}`)
    return j.jobs.map((x) => ({
      id: x.id, title: x.title, url: x.jobUrl, text: x.descriptionPlain ?? "",
      location: [x.location, ...(x.secondaryLocations ?? []).map((s) => s.location), x.isRemote ? "Remote" : ""].filter(Boolean).join("; "),
    }))
  },
  lever: async (token) => {
    const j = await get(`https://api.lever.co/v0/postings/${token}?mode=json`)
    return j.map((x) => ({
      id: x.id, title: x.text, location: x.categories?.allLocations?.join("; ") || x.categories?.location || "", url: x.hostedUrl,
      text: [x.descriptionPlain, ...(x.lists ?? []).map((l) => `${l.text}: ${plain(l.content)}`)].join(" "),
    }))
  },
}

async function get(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(60_000) })
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  return r.json()
}
