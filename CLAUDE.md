# Cinecopia — notes for Claude

Cinecopia is the owner's film diary and rating app, live at https://cinecopia.github.io from this repo (branch `main`, GitHub Pages). Read `tools/rebuild-guide.md` first: it explains the services, data model, features and every decision.

## Rules
- The whole app is `index.html` (plain HTML/CSS/JS, no build). Search with grep and read around the match; never read it whole.
- Edit with exact-match replacements. Syntax-check every `<script>` block with `node --check` before committing.
- Test in headless Chrome (Playwright) against `python3 -m http.server`, with TMDB and the worker mocked: run `npm test` in `tests/`, and add a check there for new behaviour. Push to `main` when the tests pass; no need to ask.
- Ask first before changing `firestore.rules.txt` or the shape of saved films.
- Bump the cache version in `sw.js` when cached files change; bump `WORKER_VERSION` in the worker and `NEWS_WANT` in `index.html` together when the worker changes.
- **Keep the rebuild guide current:** in the same commit as any change, update `tools/rebuild-guide.md` if behaviour, files, storage, rules or decisions changed (including the "Tried and dropped" line), then run `python3 tools/build-rebuild.py` and commit the new `REBUILD.md`. A new file in the repo must be added to the lists in `tools/build-rebuild.py`, or it refuses to run.
- Replies to the owner: short and plain, what changed as a few bullets, then "Live on cinecopia.github.io". Design choices as numbered options shown visually. Ask when a request is unclear.
