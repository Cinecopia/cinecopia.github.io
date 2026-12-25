// Runs `node --check` on every <script> block in index.html, and on the service worker and the news worker.
const fs = require("fs"), os = require("os"), path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.dirname(__dirname);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cinecopia-syntax-"));
let failed = 0, checked = 0;

function check(label, code, ext) {
  const file = path.join(tmp, `check-${checked++}.${ext}`);
  fs.writeFileSync(file, code);
  const r = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  if (r.status === 0) return console.log(`ok    ${label}`);
  failed++;
  console.error(`FAIL  ${label}\n${r.stderr.split(file).join(label)}`);
}

const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
let blocks = 0;
for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
  if (/\bsrc=/.test(m[1])) continue;
  blocks++;
  const before = html.slice(0, m.index + m[0].indexOf(">") + 1).split("\n").length - 1;
  // blank lines in front, so an error shows the real line number in index.html
  check(`index.html script ${blocks} (from line ${before + 1})`, "\n".repeat(before) + m[2], /type="module"/.test(m[1]) ? "mjs" : "js");
}
if (!blocks) { failed++; console.error("FAIL  no <script> blocks found in index.html"); }
check("sw.js", fs.readFileSync(path.join(ROOT, "sw.js"), "utf8"), "js");
check("worker/cinecopia-news-worker.js", fs.readFileSync(path.join(ROOT, "worker/cinecopia-news-worker.js"), "utf8"), "mjs");

fs.rmSync(tmp, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
