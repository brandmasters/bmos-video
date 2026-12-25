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
| `npm test -w web` | The Playwright checks, in mock mode, in Chromium and WebKit at 1440×900 (and a pass at 1280×800). Starts its own dev server on 4899. `node tests/run.mjs webkit` runs one engine; `PART=first|sound|workflows|publish` runs one part (`publish` = export shapes, approval and the approver's page at 375×800, schedule, repurpose, Home's live cards, the shortcuts sheet; it lives in `tests/publish.mjs`); `ONLY_DRIFT=1 PART=sound` runs only the music drift measurement. |
| `npm run test:live -w web` | A shorter pass against the real server (both dev servers must be running). It makes its own sample video, edits it, exports it, and removes it. |
| `npx tsc -p web --noEmit` | Type check only (from the root). |

`node tests/fps.mjs <folder>` measures how fast the look is drawn on a 1080p clip (it needs `test1080.mp4` and `test1080.webm` in that folder; it is not part of `npm test`).

Screenshots from the checks land in `web/tests/shots/` (not in git). Look at them next to the approved design.

## How it is put together

```
src/api/         The server, as one interface (types.ts). http.ts follows the API table in docs/ARCHITECTURE.md.
src/api/mock/    Mock mode: a sample project, and a short video made in the browser (WebCodecs + a WebM writer), kept in the browser's cache. No video file is in git.
src/state/       Small stores: the open project and its undo history (editor.ts), autosave, jobs and live events, Home's list, the toast, the address.
src/player/      Plays the light copy and skips what was cut (a requestAnimationFrame loop over shared's removedRanges and skipTarget).
src/home/        Home: the drop zone, the workflow choice, your videos.
src/editor/      The editor: step rail, stage, benches (one per step), timeline.
src/look/        The look on the video: one WebGL canvas over the video element (renderer.ts), the before-and-after line, the one-click correction.
src/graphics/    The brand graphics as plain HTML and CSS (templates.tsx, templates.css), written so the export can render the same markup.
src/audio/       Sound: where picked tracks are kept (audioStore.ts), decoding and waveforms (buffers.ts), the voice clean-up chain (voice.ts), and the mixer that plays music, effects and the cleaned voice in step with the video (mixer.ts).
src/workflows/   The workflow builder (Workflows.tsx) and its drafts (state.ts).
src/approve/     The approver's page: the finished video, what was done, Approve or Ask for changes.
src/styles/      Plain CSS per module, every class prefixed `ve-`. Each file starts with the approved design's own rules; what the real app added is under "added for the real app".
public/kit/      A copy of design/kit (tokens, fonts, logo).
```

Rules that matter here:

- **Every edit is a function from `@bmv/shared`.** The app calls `cutWords`, `removeFillers`, `keepTake`, `cutRange`, `makeCaptionLines` and friends; it never re-implements one. All edits go through `apply()` in `src/state/editor.ts`: one new document, one step of undo history, one Undo toast.
- **Times are source seconds** unless a name says `Out`.
- **Saving:** the document is kept in the browser at once and sent to the server about a second after the last change. It leaves the browser only when the server has it. If the server's copy is newer (409), the app takes the server's parts (files, finished export) and saves again; no edit is dropped.
- **Export, Approval, Schedule, Repurpose and the live Home cards run on a contract the server does not answer yet:** `docs/API-NEXT.md`. The mock (`src/api/mock/mockApi.ts`) follows it and `src/api/http.ts` calls it. Their pure rules are in `shared/src/publish.ts`.
- **Some parts of the document are the server's** (finished files, approval state and notes, planned posts, status). The editor never writes them through `apply()`; it takes them with `adoptServer()` when a `project` event arrives. The list is `withServerParts` in shared.
- **The approver's page** is `#/approve/<projectId>/<token>` (`src/approve/`). It loads none of the editor's state and is laid out for a phone first.
- **Nothing connects yet.** `src/components/Connect.tsx` says what connecting will need and connects nothing; a post to a place that is not connected waits as "Scheduled". In the checks, `window.__bmvMock` (mock mode only) pretends a connection, a due time, a failed post or a server that does not answer.
- **Keyboard shortcuts** are listed in `src/components/Shortcuts.tsx` (press `?`). Add a row there when you add a key.
- **The look has one definition:** `shared/src/look.ts`. The shader in `src/look/renderer.ts` is that formula line for line and takes its numbers from `lookNumbers`; the look cards use `gradeRGBA`; the checks compare the canvas with `gradePixel`. Change them together. Without WebGL the look falls back to CSS filters (`localStorage['bmv:nogl'] = '1'` tries it).
- **Correct the footage** measures a few frames once per video (`measureCorrection`) and keeps the numbers on `project.look.correction`, so the export can use the same ones.
- **Graphics are in output time** (the finished cut); the timeline is drawn in source time. Editing rules for them are in `shared/src/graphics.ts`.
- **Saved looks and the brand logo** live in the library (`src/state/library.ts`). The logo is also kept in this browser until the server keeps `brand` itself.
- **Sound follows the video.** The video element is the clock. Each frame `src/audio/mixer.ts` works out where the music should be from the output time, restarts its one source when it is more than 60 ms off (after a seek or a skipped cut) and nudges it gently when it is 12 to 60 ms off. Fades, "Lower under speech" and levels are numbers from `shared/src/audio.ts` (`musicGainAt`, `duckEnvelope`, `speechRegionsOut`), so the export can use the same ones. Sound effects are made from the recipes in `shared/src/sfx.ts` (`renderSfx`); no audio file is in git.
- **A picked track stays in this browser** (IndexedDB, as `local:<id>` on the clip) until the server has `POST /api/projects/:id/audio`. Only `src/audio/audioStore.ts` changes then. Until that day another computer says the track is not in this browser and asks for the file again.
- **Clean voice** plays through the gentle chain in `src/audio/voice.ts` (numbers in `VOICE_CHAIN`). It does not remove noise; that is the export's job.
- **Workflows** are edited as drafts (kept in this browser until saved) and saved to the library with "Save workflow". Their sentences, checks and choices are `shared/src/workflow.ts`; the choice names are listed at the top of that file.
- `window.__bmvAudio` (mock mode, or `localStorage['bmv:audio-debug'] = '1'`) shows what the mixer is doing; the checks use it to measure drift.
