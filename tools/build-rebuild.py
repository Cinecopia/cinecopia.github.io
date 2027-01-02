"""Builds REBUILD.md: the guide (tools/rebuild-guide.md) followed by the full source of every file in the repo.
Run from the repo root before every deploy:  python3 tools/build-rebuild.py
With --check it writes nothing and fails if REBUILD.md is out of date (the "Built …" date line is ignored).
Text files are included whole; icons as base64; the paper textures are recreated by tools/make-paper.py."""
import base64, os, re, subprocess, sys, datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.chdir(ROOT)

TEXT = [  # (path, fence language)
    ("index.html", "html"),
    ("sw.js", "js"),
    ("manifest.webmanifest", "json"),
    ("firestore.rules.txt", ""),
    ("worker/cinecopia-news-worker.js", "js"),
    ("tools/make-paper.py", "python"),
    ("tools/build-rebuild.py", "python"),
    ("tools/rebuild-guide.md", "markdown"),
    ("tests/app.spec.js", "js"),
    ("tests/offline.spec.js", "js"),
    ("tests/helpers.js", "js"),
    ("tests/syntax.js", "js"),
    ("tests/playwright.config.js", "js"),
    ("tests/package.json", "json"),
    ("tests/package-lock.json", "json"),
    (".github/workflows/checks.yml", "yaml"),
    (".gitignore", ""),
]
B64 = ["favicon-32.png", "icon-180.png", "icon-192.png", "icon-512.png"]
GENERATED = {"paper-light.png": "tools/make-paper.py", "paper-dark.png": "tools/make-paper.py"}

def fence_for(text):
    n = 3
    while "`" * n in text: n += 1
    return "`" * n

def commit():
    try: return subprocess.check_output(["git", "rev-parse", "--short", "HEAD"], text=True).strip()
    except Exception: return "unknown"

known = set(p for p, _ in TEXT) | set(B64) | set(GENERATED) | {"REBUILD.md", "CLAUDE.md"}
tracked = subprocess.check_output(["git", "ls-files"], text=True).split()
missing = [p for p in tracked if p not in known]
if missing:
    raise SystemExit("build-rebuild: add these files to TEXT, B64 or GENERATED first: " + ", ".join(missing))

out = [open("tools/rebuild-guide.md", encoding="utf-8").read().rstrip(), "",
       "# Part 2 — Every file, in full", "",
       f"Built {datetime.date.today().isoformat()} from commit {commit()}. Recreate each file at the path in its heading, byte for byte.", ""]
out.append("Files made by a script, not stored here: " + ", ".join(f"`{p}` (run `{g}`)" for p, g in GENERATED.items()) + ".")
out.append("")
for p, lang in TEXT:
    t = open(p, encoding="utf-8").read()
    f = fence_for(t)
    out += [f"## `{p}`", "", f + lang, t.rstrip("\n"), f, ""]
for p in B64:
    b = base64.b64encode(open(p, "rb").read()).decode()
    lines = [b[i:i + 100] for i in range(0, len(b), 100)]
    out += [f"## `{p}` (base64 — decode to the .png)", "", "```", *lines, "```", ""]
text = "\n".join(out)
if "--check" in sys.argv[1:]:
    undated = lambda t: re.sub(r"(?m)^Built \d{4}-\d\d-\d\d from commit \w+\.", "Built.", t, count=1)
    if undated(open("REBUILD.md", encoding="utf-8").read()) != undated(text):
        raise SystemExit("REBUILD.md is out of date: run  python3 tools/build-rebuild.py  and commit the result")
    print("REBUILD.md is up to date")
    raise SystemExit(0)
open("REBUILD.md", "w", encoding="utf-8").write(text)
print(f"REBUILD.md written: {os.path.getsize('REBUILD.md'):,} bytes")
