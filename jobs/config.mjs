// Settings: config.example.json (committed defaults) overlaid, key by top-level key (profile and everyMinutes field by field, so a new job gets its default interval), by config.json (yours,
// gitignored, written by the Setup wizard). No config.json means setup hasn't run: the dashboard shows demo
// data and the background jobs stay off.
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

const ROOT = new URL("..", import.meta.url).pathname
// A test data folder (JOB_SEARCH_DATA) carries its own config.json, so tests can use a fake model.
export const localFile = process.env.JOB_SEARCH_DATA ? join(process.env.JOB_SEARCH_DATA, "config.json") : join(ROOT, "config.json")
const read = (file) => JSON.parse(readFileSync(file, "utf8"))

// The command lines each model CLI runs headless with the prompt on stdin. "parse" turns text into JSON and its
// prompts carry untrusted email text, so it gets no tools; "research" keeps web search.
// Claude: `--tools ""` removes every built-in tool and `--strict-mcp-config` every MCP server; `--setting-sources project`
// keeps your own Claude hooks out of these calls.
// Codex has no switch for "no tools", so "parse" turns off what can read or send: the shell, the image viewer, web
// search, your connected apps, and (with your own Codex config) your MCP servers and plugins.
const CODEX_TEXT_ONLY = ["--ignore-user-config", "--disable", "shell_tool", "--disable", "apps", "--disable", "view_image", "-c", 'web_search="disabled"']
export const PROVIDERS = {
  claude: (model) => {
    const base = ["claude", "-p", "--model", model || "haiku", "--output-format", "text"]
    const tail = ["--permission-mode", "dontAsk", "--setting-sources", "project"]
    return { parse: [...base, "--tools", "", "--strict-mcp-config", ...tail], research: [...base, "--allowedTools", "WebSearch,WebFetch", ...tail] }
  },
  codex: (model) => {
    const exec = (flags) => ["exec", "--skip-git-repo-check", "--ephemeral", "-s", "read-only", ...flags, ...(model ? ["-m", model] : []), "-"]
    return { parse: ["codex", ...exec(CODEX_TEXT_ONLY)], research: ["codex", "--search", ...exec([])] }
  },
}

// Which CLI and model a stored command names.
export const aiOf = ([provider, ...args]) => {
  const flag = args.findIndex((a) => a === "--model" || a === "-m")
  return { provider, model: flag >= 0 ? args[flag + 1] : "" }
}

// config.json keeps the commands Setup wrote, but only the CLI and model are read from them: the flags always come
// from PROVIDERS, so a change to them reaches a config.json saved earlier. Any other command runs as written.
const currentCommand = (task, command) => {
  const { provider, model } = aiOf(command)
  return Object.hasOwn(PROVIDERS, provider) ? PROVIDERS[provider](model)[task] : command
}

export const configured = () => existsSync(localFile)
export const localConfig = () => (configured() ? read(localFile) : {})
export function loadConfig() {
  const base = read(join(ROOT, "config.example.json")), local = localConfig()
  const c = { ...base, ...local, profile: { ...base.profile, ...local.profile }, everyMinutes: { ...base.everyMinutes, ...local.everyMinutes } }
  return { ...c, llm: Object.fromEntries(Object.entries(c.llm).map(([task, command]) => [task, currentCommand(task, command)])) }
}
