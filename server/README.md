# Server

Node + TypeScript. Keeps the files, runs ffmpeg and speech-to-text, runs jobs one at a time, and exports the finished video.
The rules it follows are in [`docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md).

## Run it

Needs Node 22 or newer (built on Node 26). Nothing else: no Homebrew, no system ffmpeg, no keys.

```bash
npm install              # at the repo root; installs shared, server and web together
npm run dev -w server    # http://127.0.0.1:4890, restarts when a file changes
npm run start -w server  # the same, without restarting
npm run test -w server   # unit tests + the end-to-end tests (four to seven minutes, with the speech model already fetched)
npx tsc -p server --noEmit
```

`npm install` prints "allow-scripts: packages have install scripts not yet covered". **Nothing needs approving.**
Every binary the server uses comes inside an npm package as a ready-made file for this computer
(`@ffmpeg-installer/darwin-arm64`, `@ffprobe-installer/darwin-arm64`, `onnxruntime-node`, `@esbuild/darwin-arm64`).
The skipped scripts only mark ffmpeg as runnable (the server does that itself on start) or fetch things this project does not use.

The first video you import fetches the speech model (about 260 MB) into `MEDIA_DIR/models`. After that the server works offline.

## Settings

Copy `.env.example` at the repo root to `.env`. All optional.

| Name | Default | What it does |
|---|---|---|
| `MEDIA_DIR` | `./media` | Videos, light copies, exports, the speech model, caption fonts |
| `PORT` | `4890` | The server listens on `127.0.0.1` only |
| `WEB_DIST` | `web/dist` | The folder the built web app is served from (tests use their own) |
| `STT_ENGINE` | `local` | `local`, `sarvam` or `elevenlabs` |
| `STT_LOCAL_MODEL` | `onnx-community/whisper-small.en_timestamped` | Any Whisper model on Hugging Face with `_timestamped` in its name |
| `STT_LANGUAGE` | `en` | Only for models that know many languages |
| `MODELS_DIR` | `MEDIA_DIR/models` | Where the speech model is kept |
| `SARVAM_API_KEY`, `ELEVENLABS_API_KEY` | none | For the engines below |
| `GRAPHICS_BROWSER` | found by itself | Full path of a Chrome or Chromium program, for drawing the graphics at export (see below) |
| `EXPORT_ENCODER` | `libx264` | `videotoolbox` uses the Mac's hardware encoder: quicker, but a file more than twice the size |
| `EXPORT_PRESET` | `medium` | libx264's speed setting (`fast`, `veryfast`): quicker, slightly less detail for the same file size |
| `PUBLIC_URL` | `http://127.0.0.1:PORT` | The address people outside this computer open the editor at, for the link in an approval request |
| `SLACK_BOT_TOKEN` + `SLACK_CHANNEL` | none | A Slack app's bot token and the channel approval requests go to |
| `SLACK_WEBHOOK_URL` | none | Or an incoming webhook instead of the two above |
| `SLACK_SIGNING_SECRET` | none | Set only when Slack can reach `PUBLIC_URL/api/slack/actions`: Approve then works inside Slack |
| `SCHEDULER_SECONDS` | `20` | How often the server looks for posts whose time has come |
| `POST_UNCONNECTED` | not set | `fail` marks a due post as failed ("This channel is not connected yet.") when its channel is not connected. Not set, it waits |

## Speech engines (`src/engines/stt/`)

One small interface: a 16 kHz mono WAV file in, words with start and end times out.

- **local**: Whisper through ONNX (`@huggingface/transformers`). No key. On this Mac (M2), speech takes about a quarter of its own length (a 19-minute talk: 4 to 5 minutes).
  Whisper normally leaves out "um" and "uh". The engine shows the model a line of earlier speech full of fillers before each stretch of sound, which makes it keep them (see `local.ts`).
  On real talks that line, and the model itself, sometimes skip half a window, stop early or go round in circles. So the engine reads the sound in its own 30-second windows (`windows.ts`),
  checks every window against the sound (voice with no words for 3.5 seconds or more means something was missed), hears a failed window again without the line, hears a skipped stretch on its own,
  and gives the line up for the rest of a file after two failures in a row. Silence is never given to the model. Run it alone with `npx tsx scripts/stt-debug.ts file.wav` (`STT_DEBUG=1` shows each window).
- **sarvam**, **elevenlabs**: placeholders. Without their key they answer "needs a key" in plain words; with a key they say they are not connected yet.

## ffmpeg

`@ffmpeg-installer/ffmpeg` gives ffmpeg 4.4 for Apple silicon with everything the editor needs: libx264, `h264_videotoolbox`, AAC, libass (`subtitles`, `ass`), `lut3d`, `overlay`, and for sound `afftdn`, `acompressor`, `equalizer`, `amultiply`, `amix`, `alimiter`, `ebur128`.

## What is where

```
src/main.ts, app.ts, config.ts   start, routes wiring, settings
src/web.ts                       the built web app, read from disk on every request
src/routes/                      the API from the architecture table (projects.ts, publish.ts, system.ts)
src/store/                       project.json (written safely, one change at a time for each video) and library.json
src/jobs/                        the queue, import, listen (speech), export
src/workflow/                    a video that edits itself: the workflow's steps, run in order (run.ts)
src/publish/                     the request for a yes (approval.ts), the posts and the scheduler (posts.ts)
src/media/                       ffmpeg runner, probe, light copy, waveform, pictures, HDR to ordinary colour (colour.ts), the sample clip
src/engines/stt/                 speech-to-text engines
src/engines/post/                posting connectors: the interface and `none` (nothing is connected yet)
src/engines/notify/              telling the approver: `slack`, and `none` when nothing is set up
src/analysis/                    paragraphs, fillers (list in fillers.data.ts), pauses, retakes, word edges moved to quiet moments (snap.ts): pure functions
src/export/                      kept frames, picture size, look (look.ts), graphics (graphics.ts, browser.ts), captions (ass.ts), sound (sound.ts), the filter graph (graph.ts)
scripts/                         real-footage.ts and workflow-run.ts (one real video end to end), stt-debug.ts, snap-check.ts
test/                            end-to-end: sample clip in, edited video out (pipeline); awkward formats; the finished file against the preview (finish);
                                 sound measured in the finished file (sound); a video that edits itself, approval, posts, versions (workflow);
                                 timeline pictures, the drawn sound, the built web app (media); the Slack message (notify)
```

## Real footage (checked 2026-12-25, `test/formats.test.ts`)

- **Phone video stored sideways** is turned upright in the light copy and the export; the document holds the size as seen.
- **HDR (HLG from iPhones, PQ/HDR10) and 10-bit** become ordinary 8-bit BT.709. This ffmpeg has no `zscale`, so `media/colour.ts` writes its own colour table once into `MEDIA_DIR/luts` and `lut3d` applies it. Checked on a made HLG clip, not yet on a file straight from an iPhone.
- **Uneven frame rates** work at the rate the file was aiming for (`workingRate` in `probe.ts`), not at an odd average like 20.43.
- **Sound** always comes out stereo (mono and 5.1 in), and starts at the same instant as the picture even when the track starts late.
- **A file that says it is longer than it is** (seen: 1 second): the length is taken from the light copy.
- **Word edges** from the engine sit inside speech a third of the time. `analysis/snap.ts` moves each by up to about 80 ms to a quiet moment, so a cut does not clip the next word.
- **Git**: the root `.gitignore` line `media/` also matched `server/src/media/`. `server/.gitignore` brings that folder back.

## Export, in short

One ffmpeg run. Kept stretches are moved onto whole frames, picture is cut by frame number and sound at the same instants, then joined, so picture and sound cannot drift (the test checks this frame by frame after forty cuts).
Then size, look, graphics, captions, sound, H.264 + AAC with `+faststart`.

**Shapes** (`docs/API-NEXT.md` section 3). `POST /api/projects/:id/export` takes `{ aspect?, height? }`. For wide, tall and square the picture is the part of the recording the shared `exportCrop` keeps (with the person's `cropX`/`cropY`), made exactly the size `exportSize` gives: tall 1080p is 1080x1920, also from a smaller recording. A size `exportSizeAllowed` refuses is answered with 400.
One file is kept for each shape (`export.files`); making a shape again replaces its file and leaves the others. A project set to "as recorded" keeps the recording's own frame, uncropped and never enlarged, and its file is kept under the nearest shape.
Captions and graphics are laid out for the shape as the preview lays them out (text 3.1%, 4.2% and 5.6% of the width; 7%, 9% and 15% above the bottom; graphics 1, 1.35 and 1.85 times).

**Sound** (`src/export/sound.ts`), in order:

1. *The voice.* With "Clean voice" on: mild noise reduction (`afftdn`, 10 dB, the noise tracked as it changes), then the preview's own chain: high-pass at 80 Hz, 2:1 compression above -20 dB, +3 dB of presence at 3.5 kHz. A test reads the preview's numbers from `web/src/audio/voice.ts` and fails if the two drift apart.
   Measured: steady noise between words 3 to 5 dB lower (a noisy copy of a real talk: -45.9 to -50.6 dB), the words themselves within 0.1 dB. `arnndn` is in this ffmpeg too but needs a model file; none is shipped, so it is not used.
2. *Music.* Every music clip in `project.audio` whose file is on the server: the clip's own stretch of its file (`offset`; `loop` starts it again), moved to `startOut`, multiplied by its level line. The line is `musicGainAt` from shared (volume x fade x lowering under speech), written out 2,000 times a second for the whole video, and ffmpeg draws it smoothly between. The line is a small file (29 MB for an hour of video, deleted after the export; a ready-mixed copy of the music would be 1.4 GB), so a long video costs no disk space to speak of.
   Measured in the finished file against `musicGainAt`: within 0.33% at worst over 184 windows; lowered under speech by 12.04 dB (shared: 12.04); half way down and half way up at the shared moments.
   A clip whose file is only in the browser (`local:…`) cannot be mixed: the video is still made, and the export step says "music left out" and asks for a look.
3. *Sound effects.* The shared `renderSfx` samples, written as WAV, at `startOut` x volume. Measured: placed at 8.500 s, found at 8.5001 s.
4. *Loudness.* The whole mix is heard once and brought to -16 LUFS with one steady gain, so it keeps its own dynamics and the music its exact level line. Only when the loudest moments would pass -2.2 dBTP does a limiter hold them (it works at four times the sample rate, so peaks between samples are caught), and the gain is trimmed once for what the limiter took.
   Measured with ffmpeg's `ebur128`: the spoken sample -16.0 LUFS and -2.2 dBTP; a real talk -16.1 LUFS and -2.1 dBTP; a tone under loud clicks -16.0 LUFS and -2.8 dBTP.

Picture and sound stay together as before: the forty-cuts test passes unchanged with all of this in the run.

**The look** is the preview's own formula. `shared/src/look.ts` writes it out as a colour table (`lookCube`, 65 points a side), and ffmpeg's `lut3d` applies it to full-range red, green and blue, after sizing and before graphics and captions.
Strength, the fine-tune sliders and the "correct the footage" numbers are all inside the table. If the document asks for a correction that was never measured, the export measures it (five small frames of the light copy, the shared `measureCorrection`) and stores it on the project.
`test/finish.test.ts` exports a clip of colour blocks with each built-in look and checks the file against `gradePixel`: within 3.4 levels of 255 at worst, 0.6 to 0.9 on average. What is left is the video format itself (colour kept at half sharpness and rounded, in the light copy and again in the finished file).
A file that does not say which colour matrix it uses is read the way browsers read it (BT.709 from 720 lines up, BT.601 below); the light copy now says so in its own header.

**Graphics** (intro card, name title, logo) are drawn by a headless browser from the very files the preview uses: `web/src/graphics/templates.tsx` and `.css`, and `web/public/kit/kit.css`.
`graphics.ts` bundles the template module with esbuild, puts its HTML on a page the size of the finished video, and takes transparent pictures: one per frame of the 300 ms ease in and out (the CSS transition itself, held at each frame's moment), and one for the time in between. ffmpeg lays them over by frame number.
A graphic on the very first frame is simply there; one whose end reaches the end of the video stays on the last frame; the intro covers the start without adding length. Drawing all three takes about a second.
The browser comes from `playwright-core`. It is looked for in this order: `GRAPHICS_BROWSER`, Playwright's own Chromium (`npx playwright install chromium`), Google Chrome, Microsoft Edge. With none, the export stops and says so in plain words; exports without graphics need no browser.

**Speed**, measured on this Mac (M2) with one minute of 1080p, while other work was running on it: no look 39 seconds; look, three graphics and word-by-word captions 46 seconds (1.3 times faster than the video plays).
The first version of the exact look took 112 seconds for the look alone. The time went on turning the picture into red, green and blue and back: ffmpeg's "accurate" route does it on one processor core. Holding the picture as `bgr0` instead is 2.5 times quicker and as close to the preview (see `lookFilters` in `look.ts`).
`EXPORT_ENCODER=videotoolbox` brought the same export to 33 seconds, with an 81 MB file in place of 35 MB at the same look to the eye; `EXPORT_PRESET=veryfast` to 37 seconds and 30 MB with a little less fine detail. Neither is the default.

**Music files**: `POST /api/projects/:id/audio` keeps an uploaded mp3, wav, m4a, aac or ogg in the project folder as `music-<id>.<ext>` with its waveform beside it; `DELETE /api/projects/:id/audio/:name` removes both. The export mixes in every clip whose `file` is such a path.

Captions are drawn by libass from a file the server writes (`ass.ts`), in the design's sizes and colours.
The design's Inter file is one variable font, which libass can only draw at regular weight, so the two caption weights (600, 800) come from the same Inter release in `@fontsource/inter`, unpacked once into `MEDIA_DIR/fonts`. Latin letters only for now.

Beyond the architecture table, each project folder also gets `poster.jpg`, the picture for its card on the home screen.

## A video that edits itself (`src/workflow/run.ts`)

A video added with a `workflowId` the library knows goes from import straight to `editing-itself`. The workflow then takes its turn in the line of jobs and runs its steps in order.
Every edit is a shared pure function applied to the document (the table is in `docs/ARCHITECTURE.md`); nothing about editing is written here.
Each step is told to the screens as it starts and ends (`event: step`) and the same words are stored in `project.steps`. A step that is switched off is `off`. The run stops at Approval with the project `needs-you`.

- **Worth a look** (`review`), by rules simple enough to say: Cut took out over 40% of the video, two takes scored within 0.08 of each other, the speech engine's own confidence averaged under 0.6, or fewer than 5 words (or 20 a minute) were found; the colour correction sits on one of its safety limits; captions were asked for in Hindi without a speech key, or the speech mixes two languages; the workflow's own track is not on the server; the size had to come down from 4K.
- **A step that fails** says why in plain words, the run stops there, later steps stay `waiting`, earlier ones stay done, and the video opens as usual.
- **Not done yet, and said so**: music by style (no music service; the step is `waiting`, "No music yet"), posting and versions for other channels (`waiting` until a person approves or asks).
- After a restart, a video that was editing itself is left `needs-you` with the step it was on marked as failed.

Measured on this Mac (M2) with other work running: the 24-second spoken sample with "LinkedIn talking head": import 6 s, the workflow 14 s (nearly all of it the 1080p export). A real 45-second talk (`obama-vfr-mono.mp4`): import 30 s, the workflow 24 s; the finished file 43.24 s against 43.25 s from the cut. Try one with `scripts/workflow-run.ts`.

## Approval, posts, versions (`src/publish/`, `docs/API-NEXT.md` sections 4 to 6)

- **The request for a yes.** `approval/send` makes a new token (24 random bytes; the earlier link stops working) and marks the request `sent`. The approver's three routes take the token as their only key and give back the `ApprovalView` and nothing else. Approve, or ask for changes with notes pinned to moments; only an open request can be answered.
- **Slack** (`src/engines/notify/`). With `SLACK_BOT_TOKEN` + `SLACK_CHANNEL`, or `SLACK_WEBHOOK_URL`, a request sent with `via: "slack"` is delivered as blocks: who it is for, the title, length and where and when it posts, what was done, and three buttons (Watch the video, Approve, Ask for changes), all links to the approval page. With `SLACK_SIGNING_SECRET` too, Approve acts inside Slack through `POST /api/slack/actions`.
  With nothing set up, or when Slack refuses or cannot be reached, nothing is claimed: the document's `approval.delivery` is `{ sent: false, via, link, note }` (the plain reason and the link to copy), the editor shows "Not sent to Slack" with that link, and `GET /api/connections` says `slack: false`. Email is not built.
- **Posts** (`posts.ts`). On a yes, one post per chosen channel is planned (`scheduleChannels`, `plannedTime` from shared). A small scheduler looks for due posts every `SCHEDULER_SECONDS`. A connected channel posts and is marked `posted` with the real time; a channel that is not connected waits as it is (or, with `POST_UNCONNECTED=fail`, is marked failed with "This channel is not connected yet."). A real failed attempt is `failed` with one plain sentence and the button that fixes it. Nothing is ever marked posted that did not go out.
- **Connectors** (`src/engines/post/`). One small interface (`PostConnector`: `connected`, `account`, `post`). None exists yet, so every channel answers through `none`. A real one is added with `registerConnector` when the server starts; it throws `PostError(sentence, fix)` when a post does not go out.
- **Versions** (`POST …/repurpose`). The new project plays the same recording: nothing is copied. Its folder holds only its own document, exports and music. Deleting a video keeps a recording that another version still uses, and removes it with the last one.
