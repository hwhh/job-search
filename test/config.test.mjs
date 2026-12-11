// A config.json saved by an earlier Setup, through a real job (`npm run tags`), faking only the `claude` CLI.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, test } from "node:test"

const dir = mkdtempSync(join(tmpdir(), "job-search-config-"))
after(() => rmSync(dir, { recursive: true, force: true }))

// Proves the text-only command a job runs has no tools even when config.json still holds the command Setup wrote
// before that change, here with a full path to the CLI in capitals (the same file on a Mac), and that the CLI and model picked there are kept.
test("a config.json saved before the text-only command lost its tools runs without tools", () => {
  const saved = [join(dir, "CLAUDE"), "-p", "--model", "sonnet", "--output-format", "text", "--permission-mode", "dontAsk", "--setting-sources", "project"]
  writeFileSync(join(dir, "config.json"), JSON.stringify({ llm: { parse: saved }, companies: [{ name: "Acme", board: "greenhouse", token: "acme" }] }))
  const fake = new URL("./fixtures/fake-tags-model.mjs", import.meta.url).pathname
  writeFileSync(join(dir, "CLAUDE"), `#!/bin/sh\nprintf '%s\\n' "$@" > "$JOB_SEARCH_DATA/argv.log"\nexec "${process.execPath}" "${fake}"\n`, { mode: 0o755 })

  const out = execFileSync(process.execPath, [new URL("../jobs/tags.mjs", import.meta.url).pathname], { env: { ...process.env, JOB_SEARCH_DATA: dir }, encoding: "utf8" })
  assert.match(out, /1 companies tagged/)
  const argv = readFileSync(join(dir, "argv.log"), "utf8").split("\n")
  assert.equal(argv[argv.indexOf("--tools") + 1], "", "no built-in tools")
  assert.ok(argv.includes("--strict-mcp-config") && argv.includes("--no-chrome"), "no MCP servers or browser tools")
  assert.equal(argv[argv.indexOf("--model") + 1], "sonnet", "the saved model is kept")
})
