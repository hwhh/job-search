// Mail bridge, parser, then pipeline linking, as one scheduled step: fetch new job emails from the Mail app,
// classify them, then tie them to pipeline cards.
import { execFileSync } from "node:child_process"

const run = (file) => execFileSync(process.execPath, [new URL(file, import.meta.url).pathname], { stdio: "inherit" })
run("./mail.mjs")
run("./parse.mjs")
run("./link.mjs")
