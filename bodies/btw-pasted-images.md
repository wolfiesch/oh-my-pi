## What

When I paste an image into slash by the way, like in the little inline by the way, BTW like rendered pane, it shows like the full, you know underlying like code. Like it doesn't show like the rendered image like how it does in other areas where you paste an image.

In `/btw` questions and follow-ups, you now see the picture with a numbered label in place of the raw `<IMG>` tag and local path. With inline images off or no terminal graphics support, you see just the label.

| Before | After |
| --- | --- |
| ![Tern showing the raw image tag and path](https://github.com/user-attachments/assets/7c1496cd-a388-4545-a206-4567b5d99556) | ![Tern showing the numbered image and its preview above the answer](https://github.com/user-attachments/assets/c97f266a-331d-4eb1-9e1b-fd0db1d017fc) |

## Why

The picture is already attached to the question. For display, reuse the transcript's attachment labels and image renderer without changing what goes to the model or what gets saved. Related: #16805 covered sending the attachment.

In Tern, the picture sits above the answer. In a graphics terminal, it needs full rows below the box so the borders don't clip it. Folded topics and the terminal's two-column history keep the compact label.

## Testing

I rendered the same question with a PNG in an offscreen Tern session on `main` and this branch. I also checked two separate iTerm2 image rows. The regression cases for Tern, hidden previews and kitty graphics failed with the fix reverted and passed with it applied.

From `packages/coding-agent`, `bun test test/modes/controllers/btw-controller.test.ts test/ui/overlays/panels/{btw,btw-history-panel}.test.tsx test/btw-follow-up.test.ts test/slash-commands/btw.test.ts test/ui/transcript/user-message-images.test.ts` passed.

`bun run check` passed lint and formatting. Type checking reported TS2345 in `src/session/session-move-notice.ts` with and without this fix. I did not run the full workspace check.

---

- [ ] `bun check` passes
- [x] Tested locally
- [ ] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)
