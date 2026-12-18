## What

makes prediction matching case insensitive

| Before | Now |
|---|---|
| <img width="340" alt="No suggestion after typing RuN" src="https://github.com/user-attachments/assets/7c9f528a-b8af-4fca-81a5-3cce27618745" /> | <img width="340" alt="After RuN, preview the suffix tests" src="https://github.com/user-attachments/assets/e75336ea-20a6-4e16-b2b6-1ed4efbc12b5" /> |

Press Tab or Right to insert just the remaining text. Keep your capitalization when switching to another suggestion that starts with the same prefix.

## Why

Typing a capital letter could hide a prediction even if you were typing the same words. Compare the lowercase forms while keeping the original text for insertion. The split point matters for letters such as `İ`, which can take up more space after lowercasing.

## Testing

In a terminal I typed `RuN`, accepted `RuN tests`, edited and undid the edit, then picked `RuN lint`. With the change reverted, I couldn't accept the mixed-case match. I also checked switching between Unicode prefixes and rejecting a stale suggestion after a context change.

`bun test packages/coding-agent/test/ui/composer/composer.test.ts packages/coding-agent/test/composer-prediction-controller.test.ts`

---

- [x] `bun check` passes
- [x] Tested locally
- [ ] CHANGELOG updated with the required attribution

