// Settings: config.example.json (committed defaults) overlaid, key by top-level key (profile, research and everyMinutes field by field), by config.json (yours,
// gitignored, written by the Setup wizard). No config.json means setup hasn't run: the dashboard shows demo
// data and the background jobs stay off.
import { existsSync, readFileSync } from "node:fs"
import { basename, join } from "node:path"

const ROOT = new URL("..", import.meta.url).pathname
// A test data folder (JOB_SEARCH_DATA) carries its own config.json, so tests can use a fake model.
export const localFile = process.env.JOB_SEARCH_DATA ? join(process.env.JOB_SEARCH_DATA, "config.json") : join(ROOT, "config.json")
const read = (file) => JSON.parse(readFileSync(file, "utf8"))

// The command lines each model CLI runs headless with the prompt on stdin. Both read untrusted text ("parse" emails,
// "research" web pages), so neither can touch this machine or your accounts: "parse" gets no tools, "research" web
// search and nothing else.
// Claude: `--tools` names every built-in tool the call has ("" is none) and `--allowedTools` lets the web ones run
// unasked; `--strict-mcp-config` removes every MCP server and `--no-chrome` the browser tools, which that flag leaves
// in; `--setting-sources project` keeps your own Claude hooks out of these calls.
// Codex has no switch for "no tools", so both turn off what can read or act here: the shell, the image viewer, your
// connected apps, plugins, and (with your own Codex config) your MCP servers. "parse" turns off web search too.
const CLAUDE_WEB = "WebSearch,WebFetch"
const CLAUDE_NOTHING_LOCAL = ["--strict-mcp-config", "--no-chrome"]
const CODEX_NOTHING_LOCAL = ["--ignore-user-config", ...["shell_tool", "apps", "plugins", "view_image"].flatMap((f) => ["--disable", f])]
export const PROVIDERS = {
  claude: (model) => {
    const base = ["claude", "-p", "--model", model || "haiku", "--output-format", "text"]
    const tail = [...CLAUDE_NOTHING_LOCAL, "--permission-mode", "dontAsk", "--setting-sources", "project"]
    return { parse: [...base, "--tools", "", ...tail], research: [...base, "--tools", CLAUDE_WEB, "--allowedTools", CLAUDE_WEB, ...tail] }
  },
  codex: (model) => {
    const exec = (flags) => ["exec", "--skip-git-repo-check", "--ephemeral", "-s", "read-only", ...CODEX_NOTHING_LOCAL, ...flags, ...(model ? ["-m", model] : []), "-"]
    return { parse: ["codex", ...exec(["-c", 'web_search="disabled"'])], research: ["codex", "--search", ...exec([])] }
  },
}

// Which CLI (by file name in any case, so a full path to it counts) and model a stored command names.
export const aiOf = ([cmd, ...args]) => {
  const flag = args.findIndex((a) => a === "--model" || a === "-m")
  return { provider: basename(cmd ?? "").toLowerCase(), model: flag >= 0 ? args[flag + 1] : "" }
}

// config.json keeps the commands Setup wrote, but only the CLI and model are read from them: their flags always come
// from PROVIDERS, so taking tools away reaches a config.json saved earlier. Any other command runs as written, and
// one that is not a list starting with a program name is left for the job that runs it to report.
const fromCode = (task, command = []) => {
  if (!Array.isArray(command) || typeof command[0] !== "string") return command
  const { provider, model } = aiOf(command)
  return Object.hasOwn(PROVIDERS, provider) ? [command[0], ...PROVIDERS[provider](model)[task].slice(1)] : command
}

export const configured = () => existsSync(localFile)
export const localConfig = () => (configured() ? read(localFile) : {})
export function loadConfig() {
  const base = read(join(ROOT, "config.example.json")), local = localConfig()
  const c = {
    ...base, ...local,
    profile: { ...base.profile, ...local.profile },
    everyMinutes: { ...base.everyMinutes, ...local.everyMinutes },
    research: { ...base.research, ...local.research },
  }
  return { ...c, llm: { ...c.llm, parse: fromCode("parse", c.llm.parse), research: fromCode("research", c.llm.research) } }
}
