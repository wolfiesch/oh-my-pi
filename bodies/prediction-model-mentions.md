## What

i notice composer predictions sometimes tag a model but it doesn't actually recognize it as a model tag, it just reads as plain text

Press Tab or Right to accept a prediction, or pick an alternative, and a valid `^provider/model` now becomes a chip immediately. Unknown selectors and the preview stay plain text.

**Before** · after Tab on `main`

<img width="693" alt="The accepted draft still shows ^anthropic/claude-opus-5-6 as text" src="https://github.com/user-attachments/assets/2d4baea2-4108-4e9a-a25a-f752ff11e9bc">

**After** · after Tab on this branch

<img width="693" alt="The accepted draft shows the Claude Opus 5.6 chip and the shortcut for one more choice" src="https://github.com/user-attachments/assets/ca060dca-1091-4168-8624-5c34e4f1e11f">

## Why

Typing recognized model mentions, but accepting a suggestion skipped that step until the next edit or submit. The chip label can differ from the selector, so the composer keeps the original choice with the draft. Tab can still reopen the alternatives after an undo or a change of symbols.

## Testing

I supplied two fixed predictions to the composer in a test terminal and rendered both frames in headless Tern. I accepted with Tab and Right, switched alternatives, and checked that sending preserved the selector. No model request was sent.

`bun test packages/coding-agent/test/ui/composer/composer.test.ts -t 'accepting a prediction completes model chips'` failed on `main` and passed here. It covers a partially typed selector, punctuation, an unknown model, undo and relabeling.

The coding-agent type check, focused tests, and lint and formatting checks on the changed TypeScript passed. I did not run the full workspace check.

---

- [ ] `bun check` passes
- [x] Tested locally
- [ ] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)

