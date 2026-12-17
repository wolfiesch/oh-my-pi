## What

i want to share my favorite wrapped cards as a gif without leaking my prompts or project names.

In omp Wrapped you can now star the cards you like and save them as a looping animated GIF, drawn from a copy of your year with your prompts, session titles and project names taken out (6 cards: 2.6 MB, saved in 2.7 s).

| Capability | Behavior |
|---|---|
| Star a card | `s` on a card in the Wrapped deck, in Tern, the terminal and the plain fallback. A card that quotes your own words (the session titles card) refuses with a notice. |
| Save | `g` saves the starred cards in deck order, or the card shown when none is starred, to `omp-wrapped-<year>.gif` in the current directory. Each card plays its entrance and holds for 3.5 s, with the deck's card change between them. |
| What the GIF leaves out | Prompt text, session titles, project names (shown as Project A, B, C by rank) and the folders of models loaded from a path. |
| Keys line | The new keys stay whole at 60 and 80 columns: hints fall back to short labels, then drop step, pause and mute first. |

<img width="440" alt="An omp Wrapped share GIF made from sample data: hours, streak, ride-or-die project shown as Project A, a comeback to Project C, and the closing card" src="https://raw.githubusercontent.com/wolfiesch/oh-my-pi/omp-contrib-assets/wrapped-gif/607b8ee119-wrapped-demo.gif" />

<img width="880" alt="The same ride-or-die card from the full report (acme-billing, side-quest) and from the shared copy (Project A, Project B)" src="https://raw.githubusercontent.com/wolfiesch/oh-my-pi/omp-contrib-assets/wrapped-gif/86046f8416-pair.png" />

Sample data. Left: a card drawn from the full report, for comparison. Right: the same card in the GIF.

Non-goals: video, a soundtrack, uploading, choosing the file name, a CLI flag or setting.

## Why

Wrapped is made to be shared, but a screenshot of the deck shows real project names, and some cards quote your first prompt or session titles.

- **Redact the report, not the picture.** `shareableReport` returns a copy of the `WrappedReport` with those fields removed, and the share cards come from the deck's own `buildWrappedCards` on that copy. A card that only shows private words (session titles) drops out. Masking rendered text was rejected: any new card text would leak until someone masked it too.
- **Own GIF writer, no new dependency.** `wrapped/gif.ts`: fixed 216-colour palette, ordered dithering, changed-rectangle frames. Frames rasterize through the existing `rasterizeSvg` native.
- **One save per file at a time.** The file is replaced atomically, and a burst of `g` presses renders the running save plus only the newest request.

**Maintenance cost:** a new free-text field in `WrappedReport` needs a line in `shareableReport`. The privacy test plants a marker in every text field the report has today and fails if one reaches a shared card.

Reading order: `shareableReport` and `saveWrappedGif` in `wrapped/share.ts`, then the scene drawing in `wrapped/card-svg.ts` (`wrappedSceneSvg`), then `GifWriter` in `wrapped/gif.ts`, then `WrappedDeck.toggleStar` and `WrappedDeck.share` in the deck model, then the three deck surfaces.

## Testing

- Ran Wrapped on my own year in a terminal: `s` starred cards, the session titles card refused, `g` saved a GIF whose project card read Project A. Saving my whole deck (26 cards) took 9 s for 10.5 MB on an Apple silicon Mac.
- The tests decode every frame with a separate decoder, and cover private markers in every text field, model ids given as paths (absolute, relative, Windows, `file://`), two projects with one folder name, overlapping and burst saves, a failed publish, and the keys line at 60 and 80 columns.
- Negative control: with `wrapped/share.ts` and the keys line reverted to this branch's first commit, 5 of the 9 tests that cover them fail.
- Not run: Windows (the atomic replace goes through the existing `replaceFileAtomically`).

```sh
bun test packages/coding-agent/test/wrapped-share.test.ts packages/coding-agent/test/wrapped-card-svg.test.ts packages/coding-agent/test/wrapped-deck.test.ts packages/coding-agent/test/ui/wrapped-hints.test.tsx
```

Review first: the field list in `shareableReport`, since a field it misses reaches the GIF.

---

- [x] `bun check` passes (apart from a type error in `session/session-move-notice.ts` that this branch does not touch)
- [x] Tested locally
- [x] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)
