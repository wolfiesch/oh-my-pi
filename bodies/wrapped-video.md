## What

save mp4 of omp wrapped w/soundtrack

Press `v` in omp Wrapped to save the same cards as the GIF, with the keygen tune. Star cards with `s` to pick a set, or save just the card on screen with nothing starred.

| Key | File in Downloads | Requirements |
|---|---|---|
| `g` | `omp-wrapped-<year>.gif`, silent loop | No extra software |
| `v` | `omp-wrapped-<year>.mp4`, H.264 video and AAC audio | FFmpeg with libx264 |

Both formats omit prompts, session titles, project names and non-omp tool names. With no Downloads folder, look in your home directory. Nothing is uploaded.

[Watch the sample MP4 with sound](https://raw.githubusercontent.com/wolfiesch/oh-my-pi/omp-contrib-assets/wrapped-video/c77b5f1e32-omp-wrapped-2026.mp4)

<img width="330" alt="Sample MP4 frame with Project A and Project B in place of project names" src="https://raw.githubusercontent.com/wolfiesch/oh-my-pi/omp-contrib-assets/wrapped-video/74b531904d-f9.png" />

Sample data, before the category counters were removed.

## Why

A GIF has no sound. Recording the live deck to keep the music would capture private text too.

In `wrapped/share.ts`, `saveWrappedShare` builds both exports from the same redacted report. Review `renderWrappedVideo` first: it renders the tune offline, fades it out and runs FFmpeg in a temporary folder so special characters in the parent path cannot break frame lookup. A frame error fails the save before the existing file is replaced.

FFmpeg is already optional for reading video. Keeping it optional here means users without it can still export a GIF. No bundled encoder, new settings or upload service.

## Testing

In an 80-column terminal I paused Wrapped, starred a sample card and saved it with `g` and `v`. I verified a 3.5-second GIF and matching 3.5-second H.264 and AAC streams with `ffprobe`. I checked the shortcuts at 60 and 80 columns with the deck paused, muted and starred. The tests also cover refusing a private card and preserving a previous file on failed publication. Not run on Windows or a machine without FFmpeg.

```sh
bun test --timeout 30000 packages/coding-agent/test/{wrapped-card-svg.test.ts,wrapped-deck.test.ts,wrapped-share.test.ts,ui/wrapped-hints.test.tsx,audio-video-understanding.test.ts,tools/read-video.test.ts}
```

---

- [x] `bun check` passes
- [x] Tested locally
- [x] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)
