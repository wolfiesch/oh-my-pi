## What

Ensure pressing Tab doesn't overwrite highlighted draft text with predictive text or autocomplete suggestions.


## Why

With `test` selected and `testing now` suggested, pressing Tab used to leave just `ing now` in the draft. The caret was at the end, so the composer treated the selection as a place to insert the remaining letters.

With a selection, Tab now leaves the draft intact, even with a slash-command menu open. Press Right to collapse the selection, then Tab to complete as usual. Argument hints stay visible.

## Testing

In a terminal I selected `test`, pressed Tab and still had `test`. After Right and Tab I had `testing now`. I also selected `/sett` with the settings completion open and verified that Tab left `/sett` intact.

Both selection regressions fail without the fix and pass with it. To reproduce, run `bun test packages/coding-agent/test/ui/composer/composer.test.ts -t 'Tab preserves selected text|Tab leaves a selected command'`.

---

- [ ] `bun check` passes
- [x] Tested locally
- [ ] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)

