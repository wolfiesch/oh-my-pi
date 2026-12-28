## What

Could we put the logos instead of that little like diamond thing and make it look less generic?

In Tern, a `^` mention can show the model maker's logo as you type and after you send it. Gemini through Stencil gets the Gemini logo. A model without a known logo keeps the theme symbol.

| Before | With [Tern #1630](https://github.com/stencil-hq/tern/pull/1630) |
| --- | --- |
| <img width="390" alt="Diamond on every mention in the editor and sent message" src="https://github.com/user-attachments/assets/4e829d66-6714-4163-ac93-c68c31ae8e26"> | <img width="390" alt="Logos for Astra, Neon and Opus, with the diamond on Local" src="https://github.com/user-attachments/assets/d38ee3b4-2e74-4a7b-b488-21dcdeebef57"> |

## Why

When a prompt mentions several models, the same diamond marks every one. Using the host's logo would still give them all the same mark if you use one gateway.

The icon is a drawing hint. The original symbol stays in the text, so a terminal can ignore the hint and the chip keeps its copy text and offsets. Review `modelMentionLogo` first: it translates catalog classes to the names Tern uses for its artwork.

## Testing

Typed and submitted a prompt with Astra, Neon, Opus and a local model through the interactive input controller. Checked the selectors on submit, then rendered the editor and sent message with Tern's `surface-render`. On Tern `main`, both OMP versions produced byte-identical images at three widths in light and dark themes. No model request was sent.

Run `bun test packages/coding-agent/test/{atoms-editor,atoms-rich-text}.test.ts packages/coding-agent/test/ui/transcript/messages/user-message.test.tsx`. The new draft and sent-message cases failed with the change reverted and passed with it applied.

Checked types for coding-agent and wire, plus formatting and lint for the changed TypeScript. The combined tree with overlapping PRs passed `bun run check:ts` and the focused tests. The full workspace check was not run.

---

- [ ] `bun check` passes
- [x] Tested locally
- [ ] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)

