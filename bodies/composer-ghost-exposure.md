## What

Only record predictions as shown when they're visible to the user, and use an ellipsis to indicate when terminal previews are cut off.


## Why

A suggestion could count as shown while a notice covered the composer or the terminal was too narrow to display any of its text. A partial suggestion also looked complete.

In the terminal, at least one nonblank suggestion cell must reach the screen. An ellipsis alone doesn't count. In Tern, the signal is an acknowledged frame for the current focused field on a visible, active surface. Tern doesn't report individual cells. You can still accept a suggestion before the first paint.

Review the editor painter and terminal frame presentation first, then the Tern acknowledgement path. The main risk is counting an older draft after the field changes.

## Testing

In a narrow terminal I saw the recording notice first, then a clipped preview ending in an ellipsis. I also checked a preview beside the recording glyph with the hardware cursor hidden.

The notice, terminal clipping and Tern acknowledgement regressions fail without the fix and pass with it. The tests cover a wide character, an overlay, a stale acknowledgement and folded or inactive fields.

`bun test packages/coding-agent/test/ui/composer/composer-assist.test.ts packages/tui/test/editor/field.test.tsx packages/tui/test/native/backend.test.tsx`

---

- [ ] `bun check` passes
- [x] Tested locally
- [ ] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)

