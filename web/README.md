# Web app

The editor in the browser: Vite, React 18, TypeScript. It follows the approved design in `design/4-assembly-line.html` and the rules in `docs/ARCHITECTURE.md`.

## Run it

From the repository root:

```bash
npm install          # once
npm run dev          # the server on 127.0.0.1:4890 and this app on 127.0.0.1:4891
```

Or this app alone, with no server, on a sample video made in the browser:

```bash
npm run dev -w web   # then open http://127.0.0.1:4891/?mock=1
```

`VITE_MOCK=1 npm run dev -w web` does the same without the `?mock=1`.

### A note on `npm install`

Newer npm does not run packages' install scripts until they are approved, and prints an "allow-scripts" warning that lists `esbuild` and `fsevents` among others. **Nothing needs approving for the web app.** esbuild's script only double-checks its own program, which arrives as a normal package (`@esbuild/<your-computer>`), and `fsevents` is an optional file watcher. A fresh `npm install` at the root followed by `npm run dev -w web`, `npm run build -w web` and `npm test -w web` works as is. To silence the warning, run `npm approve-scripts esbuild fsevents` once.

The checks use Playwright. On a new computer, fetch its browsers once: `npx playwright install chromium webkit`.

## Scripts

| Script | Does |
|---|---|
| `npm run dev -w web` | Dev server on `127.0.0.1:4891`. `/api` and `/media` are passed on to the server on 4890. |
| `npm run build -w web` | Type check, then build to `web/dist` (the server serves it). |
| `npm run preview -w web` | Serves the built app on 4891. |
| `npm test -w web` | The Playwright checks, in mock mode, in Chromium and WebKit at 1440×900 (and a pass at 1280×800). Starts its own dev server on 4899. `node tests/run.mjs webkit` runs one engine. |
| `npm run test:live -w web` | A shorter pass against the real server (both dev servers must be running). It makes its own sample video, edits it, exports it, and removes it. |
| `npx tsc -p web --noEmit` | Type check only (from the root). |

Screenshots from the checks land in `web/tests/shots/` (not in git). Look at them next to the approved design.

## How it is put together

```
src/api/         The server, as one interface (types.ts). http.ts follows the API table in docs/ARCHITECTURE.md.
src/api/mock/    Mock mode: a sample project, and a short video made in the browser (WebCodecs + a WebM writer), kept in the browser's cache. No video file is in git.
src/state/       Small stores: the open project and its undo history (editor.ts), autosave, jobs and live events, Home's list, the toast, the address.
src/player/      Plays the light copy and skips what was cut (a requestAnimationFrame loop over shared's removedRanges and skipTarget).
src/home/        Home: the drop zone, the workflow choice, your videos.
src/editor/      The editor: step rail, stage, benches (one per step), timeline.
src/workflows/   The workflows, to read.
src/styles/      Plain CSS per module, every class prefixed `ve-`. Each file starts with the approved design's own rules; what the real app added is under "added for the real app".
public/kit/      A copy of design/kit (tokens, fonts, logo).
```

Rules that matter here:

- **Every edit is a function from `@bmv/shared`.** The app calls `cutWords`, `removeFillers`, `keepTake`, `cutRange`, `makeCaptionLines` and friends; it never re-implements one. All edits go through `apply()` in `src/state/editor.ts`: one new document, one step of undo history, one Undo toast.
- **Times are source seconds** unless a name says `Out`.
- **Saving:** the document is kept in the browser at once and sent to the server about a second after the last change. It leaves the browser only when the server has it. If the server's copy is newer (409), the app takes the server's parts (files, finished export) and saves again; no edit is dropped.
- **Steps that are not built yet** (Voice, Colour, Graphics, Music, Schedule, Repurpose) open a bench that shows what is coming. Their list is `BUILT` in `src/lib/steps.ts`.
