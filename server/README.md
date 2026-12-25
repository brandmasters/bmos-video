# Server

Node + TypeScript. Keeps the files, runs ffmpeg and speech-to-text, runs jobs one at a time, and exports the finished video.
The rules it follows are in [`docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md).

## Run it

Needs Node 22 or newer (built on Node 26). Nothing else: no Homebrew, no system ffmpeg, no keys.

```bash
npm install              # at the repo root; installs shared, server and web together
npm run dev -w server    # http://127.0.0.1:4890, restarts when a file changes
npm run start -w server  # the same, without restarting
npm run test -w server   # unit tests + the end-to-end test (about 90 seconds)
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
| `STT_ENGINE` | `local` | `local`, `sarvam` or `elevenlabs` |
| `STT_LOCAL_MODEL` | `onnx-community/whisper-small.en_timestamped` | Any Whisper model on Hugging Face with `_timestamped` in its name |
| `STT_LANGUAGE` | `en` | Only for models that know many languages |
| `MODELS_DIR` | `MEDIA_DIR/models` | Where the speech model is kept |
| `SARVAM_API_KEY`, `ELEVENLABS_API_KEY` | none | For the engines below |
| `GRAPHICS_BROWSER` | found by itself | Full path of a Chrome or Chromium program, for drawing the graphics at export (see below) |
| `EXPORT_ENCODER` | `libx264` | `videotoolbox` uses the Mac's hardware encoder: quicker, but a file more than twice the size |
| `EXPORT_PRESET` | `medium` | libx264's speed setting (`fast`, `veryfast`): quicker, slightly less detail for the same file size |

## Speech engines (`src/engines/stt/`)

One small interface: a 16 kHz mono WAV file in, words with start and end times out.

- **local**: Whisper through ONNX (`@huggingface/transformers`). No key. On this Mac (M2), speech takes about a quarter of its own length (a 19-minute talk: 4 to 5 minutes).
  Whisper normally leaves out "um" and "uh". The engine shows the model a line of earlier speech full of fillers before each stretch of sound, which makes it keep them (see `local.ts`).
  On real talks that line, and the model itself, sometimes skip half a window, stop early or go round in circles. So the engine reads the sound in its own 30-second windows (`windows.ts`),
  checks every window against the sound (voice with no words for 3.5 seconds or more means something was missed), hears a failed window again without the line, hears a skipped stretch on its own,
  and gives the line up for the rest of a file after two failures in a row. Silence is never given to the model. Run it alone with `npx tsx scripts/stt-debug.ts file.wav` (`STT_DEBUG=1` shows each window).
- **sarvam**, **elevenlabs**: placeholders. Without their key they answer "needs a key" in plain words; with a key they say they are not connected yet.

## ffmpeg

`@ffmpeg-installer/ffmpeg` gives ffmpeg 4.4 for Apple silicon with everything the editor needs: libx264, `h264_videotoolbox`, AAC, libass (`subtitles`, `ass`), `lut3d`, `overlay`, `loudnorm`, `sidechaincompress`.

## What is where

```
src/main.ts, app.ts, config.ts   start, routes wiring, settings
src/routes/                      the API from the architecture table
src/store/                       project.json (written safely) and library.json
src/jobs/                        the queue, import, listen (speech), export
src/media/                       ffmpeg runner, probe, light copy, waveform, pictures, HDR to ordinary colour (colour.ts), the sample clip
scripts/                         real-footage.ts (one real video end to end), stt-debug.ts, snap-check.ts
src/engines/stt/                 speech-to-text engines
src/analysis/                    paragraphs, fillers (list in fillers.data.ts), pauses, retakes, word edges moved to quiet moments (snap.ts): pure functions
src/export/                      kept frames, picture size, look (look.ts), graphics (graphics.ts, browser.ts), captions (ass.ts), the filter graph (graph.ts)
test/                            end-to-end: sample clip in, edited video out; awkward formats; the finished file against the preview (finish.test.ts)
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
Then size, look, graphics, captions, loudness, H.264 + AAC with `+faststart`. Voice clean-up and music have marked places in `graph.ts` ("MUSIC SLOT") and are not built yet.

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

**Music files**: `POST /api/projects/:id/audio` keeps an uploaded mp3, wav, m4a, aac or ogg in the project folder as `music-<id>.<ext>` with its waveform beside it; `DELETE /api/projects/:id/audio/:name` removes both. The export does not mix them in yet.

Captions are drawn by libass from a file the server writes (`ass.ts`), in the design's sizes and colours.
The design's Inter file is one variable font, which libass can only draw at regular weight, so the two caption weights (600, 800) come from the same Inter release in `@fontsource/inter`, unpacked once into `MEDIA_DIR/fonts`. Latin letters only for now.

Beyond the architecture table, each project folder also gets `poster.jpg`, the picture for its card on the home screen.
