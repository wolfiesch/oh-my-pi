## What

Eliminates redundant capture

A plain JPEG or WebP request through `tab.screenshot()` now takes one screenshot instead of two. A selector can stop matching when the browser scrolls the target into view, and the capture still succeeds.

## Why

The first capture was a PNG that was discarded unless the caller requested a pixel comparison. For a selector such as `#change:not(.seen)`, a scroll handler that adds `.seen` left the element in place but made the second lookup fail.

`ifChanged` and `threshold` still compare lossless PNG pixels even when the caller wants a JPEG. PNG output still needs only one capture. This does not change `page.screenshot()` or add formats to any backend.

## Testing

With the fix reverted, the Chromium scroll case failed on the second lookup and the Tern adapter requested both PNG and JPEG. Both cases passed with the fix. On a static local page I also checked the capture calls and saved files in Chromium (JPEG and selector WebP) and WebKit (JPEG). The files matched the originals byte for byte.

With Chrome for Testing available, run `bun test packages/coding-agent/test/tools/browser-{screenshot-plus,tern-tab}.test.ts -t 'browser screenshot parity|TernTab screenshots'`. The focused cases passed. A separate stale-page test in `browser-nav-frames-dialogs.test.ts` failed with `Expected a PNG image` on both the base and this branch.

---

- [x] `bun check` passes
- [x] Tested locally
- [ ] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)

