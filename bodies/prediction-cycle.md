## What

displayer counter for multiple choice composer prediction and adds keybind to cycle choices

With Prediction Alternatives enabled, press Alt+. or click the counter in Tern to preview the next match. Press Tab or Right to insert it.

| Before | Now |
|---|---|
| <img width="340" alt="Only the first suggestion is visible" src="https://github.com/user-attachments/assets/5bc68ac2-e7c5-4584-a3e3-801f7c1e0564" /> | <img width="340" alt="First of two matches for run" src="https://github.com/user-attachments/assets/7812c025-30d6-4db8-93db-465ba27f1904" /> |
| After Alt+. | <img width="340" alt="Second match: lint, with the draft still run" src="https://github.com/user-attachments/assets/faf2f7c4-27d5-4fef-a93b-63d0f114ad57" /> |

## Why

Previously you had to insert a suggestion before you could browse the others. Previewing keeps the draft intact and counts as no acceptance. You can still press Tab again after insertion to open the list.

**Key choice:** Use Alt+. by default when several predictions match. Rebind `tui.input.cyclePrediction` to use another shortcut. Existing user bindings take priority.

## Testing

With the change reverted, I couldn't preview the second match. In a terminal with the change applied, I cycled from `tests` to `lint`, then inserted `run lint` with Tab. I also checked the Tern click action, remapping, narrow fields, and disabling alternatives while waiting for a reply.

`bun test packages/coding-agent/test/ui/composer/composer.test.ts packages/coding-agent/test/composer-prediction-controller.test.ts packages/tui/test/editor/field.test.tsx`

---

- [x] `bun check` passes
- [x] Tested locally
- [ ] CHANGELOG updated with the required attribution

