## What

save mp4 of omp wrapped w/soundtrack

In omp Wrapped, `v` now saves your starred cards as an MP4 with the deck's keygen tune playing under them, from the same redacted copy of your year as the GIF (5 cards: 17.5 s, 0.96 MB, saved in 3.9 s).

| Capability | Behavior |
|---|---|
| Save | `v` saves the starred cards in deck order, or the card shown when none is starred, to `omp-wrapped-<year>.mp4` in `~/Downloads`, next to the GIF. Same 3.5 s per card and card changes as the GIF. |
| Sound | The keygen tune from the deck, rendered offline for the video's length, fading out over the last second. |
| Format | H.264 (`libx264`) at 440x760 and 20 fps with AAC audio, `+faststart`, so it plays in browsers, phones and chat apps. |
| What it leaves out | The same fields as the GIF: prompts, session titles, project names, non-omp tool names, model paths. |
| Without ffmpeg | The notice reads "ffmpeg is not installed; g saves a GIF". |

<img width="440" alt="Frame from the sample MP4: the ride-or-die project card showing Project A and Project B" src="https://raw.githubusercontent.com/wolfiesch/oh-my-pi/omp-contrib-assets/wrapped-video/74b531904d-f9.png" />

Sample data, a frame at 9 s. The video: https://raw.githubusercontent.com/wolfiesch/oh-my-pi/omp-contrib-assets/wrapped-video/c77b5f1e32-omp-wrapped-2026.mp4

Non-goals: bundling ffmpeg, other codecs or sizes, choosing the tune, uploading.

## Why

A GIF has no sound, and the tune is half of what makes the deck feel like Wrapped.

- **Reuse the GIF pipeline.** `eachShareFrame` now yields the frames both writers use, so the video shows exactly what the GIF shows, from `shareableReport`'s copy.
- **ffmpeg, already a soft dependency.** `utils/video.ts` already shells out to it for video reads; `runFfmpeg` gains an optional `cwd`. The frames go in as PNGs through the concat demuxer with per-frame durations, the tune as raw `f32le`, both spooled in a `TempDir`.
- **Fail whole, not half.** `-xerror` makes a bad frame fail the save; the file is staged and swapped in with `replaceFileAtomically`, so a failed save leaves the previous video alone. ffmpeg runs inside the spool with relative inputs, because concat entries are parsed as URLs and a `#` or `?` in the temp path would cut them.

Related: #23257 (stars, redaction and the frame renderer this reuses).

**Maintenance cost:** none beyond the GIF's: a new redacted field lands in both files through `shareableReport`.

Reading order: `renderWrappedVideo` and `saveWrappedShare` in `wrapped/share.ts`, then `runFfmpeg` in `utils/video.ts`, then `WrappedDeck.share` and the keys line.

## Testing

- Saved sample decks through `saveWrappedShare`: 3 cards gave 10.5 s, 508 KB; 5 cards gave 17.5 s, 956 KB. `ffprobe` reads h264 440x760 20 fps and AAC; the audio peaks at -1.2 dB, mean -15.2 dB.
- Tests probe the saved MP4 with ffprobe for codec, size, frame rate, duration and the audio stream, skipping when ffmpeg lacks libx264. Others cover `v` saving the starred cards, `v` refusing a private card, and "save video" on the keys line.
- Not run: Windows, or a machine without ffmpeg (the notice path has no test).

```sh
bun test packages/coding-agent/test/wrapped-share.test.ts packages/coding-agent/test/wrapped-deck.test.ts packages/coding-agent/test/ui/wrapped-hints.test.tsx packages/coding-agent/test/audio-video-understanding.test.ts
```

Review first: the ffmpeg arguments in `renderWrappedVideo`.

---

- [x] `bun check` passes
- [x] Tested locally
- [x] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)
