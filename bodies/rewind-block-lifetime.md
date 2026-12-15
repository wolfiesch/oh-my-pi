## What

huge performance win by releasing disposed transcript mappings on rewind

The win here is memory retention. In a local Tern session I rewound 50 turns to five and sent another prompt. None of the 135 message mappings from the discarded turns remained, and the saved branch was intact. I didn't measure latency or process memory savings.

## Why

You can revisit the old branch, so its messages stay alive. Even with weak keys, the transcript lookup kept their discarded rows reachable. After a successful in-place cut, I rebuild the lookup once from the surviving messages, using the fork's message identities for subsequent rewinds.

Related: #14988 covers redraw limits. This change leaves full replay alone.

## Testing

With the source fix reverted, both the rewind and fork tests found discarded messages still mapped. With the fix, both passed, including a second rewind after a fork copied an answer.

`bun test packages/coding-agent/test/modes/utils/transcript-rewind-truncation.test.ts packages/coding-agent/test/modes/controllers/selector-controller-turn-actions.test.ts packages/coding-agent/test/session-focus-transcript-rebuild.test.ts`

For the native check I used scripted replies and real file reads, called tree navigation and fast rewind directly, then typed and cleared text in the editor. I saw five prompts after rewind and six after the next turn.

Changed-file lint and formatting passed. `bun check` stopped on formatting in `html-form.ts`; the separate coding-agent type check reported errors in `html-form.test.tsx`. Both files match main.

---

- [ ] `bun check` passes
- [x] Tested locally
- [ ] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)
