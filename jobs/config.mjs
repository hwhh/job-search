// Settings: config.example.json (committed defaults) overlaid, key by top-level key (profile and everyMinutes field by field, so a new job gets its default interval), by config.json (yours,
// gitignored, written by the Setup wizard). No config.json means setup hasn't run: the dashboard shows demo
// data and the background jobs stay off.
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

const ROOT = new URL("..", import.meta.url).pathname
// A test data folder (JOB_SEARCH_DATA) carries its own config.json, so tests can use a fake model.
export const localFile = process.env.JOB_SEARCH_DATA ? join(process.env.JOB_SEARCH_DATA, "config.json") : join(ROOT, "config.json")
const read = (file) => JSON.parse(readFileSync(file, "utf8"))

export const configured = () => existsSync(localFile)
export const localConfig = () => (configured() ? read(localFile) : {})
export function loadConfig() {
  const base = read(join(ROOT, "config.example.json")), local = localConfig()
  return { ...base, ...local, profile: { ...base.profile, ...local.profile }, everyMinutes: { ...base.everyMinutes, ...local.everyMinutes } }
}
