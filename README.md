# Brandmasters Video Editor

A video editor that runs on this Mac and opens in the browser. You drop in a recording of someone talking, pick a
workflow, and the editor does the first edit by itself. You then review it, change what you like, and send it for a yes.

This page is for the owner. The notes for engineers are in `server/README.md`, `web/README.md` and `docs/`.

## What it does today

1. **Drop a video on Home and pick a workflow** (for example "LinkedIn talking head"). The card shows each step as it
   happens and ends on "Needs you".
2. **The workflow edits it**: it listens to the speech, removes filler words, long silences and repeated takes, cleans
   the voice, corrects the colour and applies a look, adds the brand intro, a name title and the logo, writes captions,
   adds sound effects, and makes the finished file.
3. **You review and change anything**, step by step:
   - Cut: click words in the script to cut them, or cut by hand on the timeline. Undo and redo always work.
   - Voice, Colour, Graphics, Captions (three styles).
   - Music: add your own music file. It is kept with the video, and "Lower under speech" turns it down while someone talks.
   - Export: one finished file for each shape, wide (16:9), tall (9:16) and square (1:1). For tall and square you drag
     the picture to choose what stays in frame. What you see in the editor is what the file shows.
4. **Approval**: send the video to one person for a yes. They open a link (it works on a phone), watch the finished
   video, and either approve or ask for changes with notes pinned to moments in the video. Their notes appear in the
   editor, and clicking a note jumps to that moment.
5. **Schedule**: after the yes, the video is scheduled for the day and time you chose, or straight away.
6. **Repurpose**: make a version for another channel (for example Reels 9:16) from the same recording. Its own
   workflow edits it. The recording is not copied, so a version costs very little disk space.

Home shows every video with its state: Editing itself, Needs you, Scheduled or Posted.

## What does not work yet

Said plainly, so nothing surprises you:

- **Posting is not connected.** The editor cannot post to LinkedIn, Instagram or YouTube. A scheduled post waits and
  the screen says the channel is not connected. You download the file, post it yourself, and press "I posted it myself".
- **Captions are English only.** Hindi and Hinglish need the Sarvam connection, which is not built yet.
- **Music by style is not built.** You can add your own music file. The editor cannot pick or make music for you.
- **"Keep the face centred" only holds the middle of the picture.** It does not follow a face that moves.
- **Approval by email is not sent.** Approval through Slack is built but has never been tried against a real Slack
  workspace. Without Slack, the editor tells you the request was not sent and gives you the link to pass on.
- **The approval link only opens on this Mac** until the editor has an address other people can reach (see `PUBLIC_URL`
  in `.env.example`).
- **Google Drive is not connected.** Videos are kept on this Mac only.
- **One person at a time.** There is no sign-in. If the same video is open in two windows, the second window is told
  when the first one changes it, and nothing is overwritten silently.

## How to start it on this Mac

In Terminal, in this folder:

```
npm run app
```

Wait for the line "Brandmasters Video Editor is at http://127.0.0.1:4890", then open **http://127.0.0.1:4890** in
Safari or Chrome. To stop it, press Control and C in that Terminal window. Your videos stay where they are.

The first time on a new Mac, run `npm install` once before that. The very first video also downloads the speech
engine's files (about 260 MB, once); after that the editor works without the internet.

How long things take on this Mac (M2), measured on 2026-12-26 while other work was running:

| Video | Edits itself, drop to "Needs you" | Making the file again |
|---|---|---|
| 24-second sample | about 20 seconds | about 15 seconds |
| 45-second real talk | about 1 minute | about 1 minute |
| 19-minute real talk | about 30 minutes (8 to bring it in and hear it, 22 to make the 1080p file) | about 7 minutes at 720p |

Opening the 19-minute talk in the editor takes under a second, and a cut by hand shows at once. A long recording
makes a large file: that talk came to about 400 MB at 1080p and 230 MB at 720p.

## Where your videos are kept, and how to free disk space

Everything is in the `media` folder inside this folder. Nothing in it is ever sent to GitHub.

| Folder | What is in it | Safe to delete |
|---|---|---|
| `media/projects/` | One folder for each video: the recording, a light copy for editing, its music and its finished files | Not by hand. Remove a video on Home with the small x on its card. That deletes its whole folder. |
| `media/library/` | Music that belongs to a workflow | No |
| `media/models/` | The speech engine's files (about 260 MB) | Yes, but they download again with the next video |
| `media/hardening/` | Real clips used only for testing (about 230 MB) | Yes |
| `media/test-…`, `media/live-full/` | Left behind only if a test run was interrupted | Yes |

A video on Home takes roughly its own size, plus a light copy, plus each finished file. Removing videos you have
already posted is the quickest way to get space back. A version made with Repurpose shares the recording with the
original, and the recording is only deleted when the last of them is removed.

To keep videos on another disk, set `MEDIA_DIR` in a file called `.env` (copy `.env.example`) to a folder on that disk.
This has not been tried with a Google Drive folder.

## What each key or connection adds

None of these is needed to use the editor. They go in the `.env` file; `.env.example` explains each line.

| Connection | What it adds | Without it | State today |
|---|---|---|---|
| Sarvam key | Speech to text for Hindi and Hinglish, so captions and text editing work for those videos | English only | Not built yet. Adding the key does nothing today. |
| ElevenLabs key | A second speech-to-text service | The Mac's own speech engine is used | Not built yet. Adding the key does nothing today. |
| Slack | The approval request arrives in a Slack channel with buttons | The editor says "Not sent to Slack" and gives you the link to send yourself | Built, tested only against a stand-in for Slack. Needs a first real try. |
| Posting (LinkedIn, Instagram, YouTube) | The video posts itself at the scheduled time | The post waits. You post by hand and press "I posted it myself". | Not built yet |
| Google Drive | Videos kept off this Mac | Videos stay in the `media` folder | Not built yet |

## How to run the tests

All from this folder. None of them touches your own videos.

| Command | What it checks | Time |
|---|---|---|
| `npm test` | The editing rules, and the server with real video files | about 6 minutes |
| `npm test -w web` | Every screen, in two browsers, without the server | about 10 minutes |
| `npm run test:full` | The whole product for real: drop, automatic edit, hand edits, export, approval, schedule, repurpose, two windows, a real talk, a 19-minute talk. It starts its own copy of the editor on another port and removes its videos afterwards. | about 8 minutes without the 19-minute talk (`SECTIONS=abcdegfr npm run test:full -w web`), about 50 minutes with it |
| `npm run typecheck` | That the code agrees with itself | under a minute |

`npm run test:full` saves pictures of every step in `web/tests/shots/` (names starting with `full-`), including the
editor's picture next to the finished file at the same moment.
