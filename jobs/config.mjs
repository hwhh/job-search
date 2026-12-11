// Settings: config.example.json (committed defaults) overlaid, key by top-level key (profile and everyMinutes field by field, so a new job gets its default interval), by config.json (yours,
// gitignored, written by the Setup wizard). No config.json means setup hasn't run: the dashboard shows demo
// data and the background jobs stay off.
import { existsSync, readFileSync } from "node:fs"
import { basename, join } from "node:path"

const ROOT = new URL("..", import.meta.url).pathname
// A test data folder (JOB_SEARCH_DATA) carries its own config.json, so tests can use a fake model.
export const localFile = process.env.JOB_SEARCH_DATA ? join(process.env.JOB_SEARCH_DATA, "config.json") : join(ROOT, "config.json")
const read = (file) => JSON.parse(readFileSync(file, "utf8"))

// The command lines each model CLI runs headless with the prompt on stdin. "parse" turns text into JSON and its
// prompts carry untrusted email text, so it gets no tools; "research" keeps web search.
// Claude: `--tools ""` removes every built-in tool, `--strict-mcp-config` every MCP server and `--no-chrome` the
// browser tools, which that flag leaves in; `--setting-sources project` keeps your own Claude hooks out of these calls.
// Codex has no switch for "no tools", so "parse" turns off what can read or send: the shell, the image viewer, web
// search, your connected apps, plugins, and (with your own Codex config) your MCP servers.
const CLAUDE_TEXT_ONLY = ["--tools", "", "--strict-mcp-config", "--no-chrome"]
const CODEX_TEXT_ONLY = ["--ignore-user-config", ...["shell_tool", "apps", "plugins", "view_image"].flatMap((f) => ["--disable", f]), "-c", 'web_search="disabled"']
export const PROVIDERS = {
  claude: (model) => {
    const base = ["claude", "-p", "--model", model || "haiku", "--output-format", "text"]
    const tail = ["--permission-mode", "dontAsk", "--setting-sources", "project"]
    return { parse: [...base, ...CLAUDE_TEXT_ONLY, ...tail], research: [...base, "--allowedTools", "WebSearch,WebFetch", ...tail] }
  },
  codex: (model) => {
    const exec = (flags) => ["exec", "--skip-git-repo-check", "--ephemeral", "-s", "read-only", ...flags, ...(model ? ["-m", model] : []), "-"]
    return { parse: ["codex", ...exec(CODEX_TEXT_ONLY)], research: ["codex", "--search", ...exec([])] }
  },
}

// Which CLI (by file name in any case, so a full path to it counts) and model a stored command names.
export const aiOf = ([cmd, ...args]) => {
  const flag = args.findIndex((a) => a === "--model" || a === "-m")
  return { provider: basename(cmd ?? "").toLowerCase(), model: flag >= 0 ? args[flag + 1] : "" }
}

// config.json keeps the "parse" command Setup wrote, but only the CLI and model are read from it: its flags always
// come from PROVIDERS, so taking its tools away reaches a config.json saved earlier. Any other command runs as written.
const textOnly = (command = []) => {
  const { provider, model } = aiOf(command)
  return Object.hasOwn(PROVIDERS, provider) ? [command[0], ...PROVIDERS[provider](model).parse.slice(1)] : command
}

export const configured = () => existsSync(localFile)
export const localConfig = () => (configured() ? read(localFile) : {})
export function loadConfig() {
  const base = read(join(ROOT, "config.example.json")), local = localConfig()
  const c = { ...base, ...local, profile: { ...base.profile, ...local.profile }, everyMinutes: { ...base.everyMinutes, ...local.everyMinutes } }
  return { ...c, llm: { ...c.llm, parse: textOnly(c.llm.parse) } }
}
