## What

An explicit headless request should stay headless instead of opening a visible Chrome window that crashes and grabs focus

When `app` is a Chromium executable path, `browser.open` now honors `headed: false` without requiring a separate Chrome flag. It rejects `headed: true` with an explicit `--headless` switch and tells you which process is running if the profile is already in the opposite mode.

## Why

The executable-path launcher ignored `headed`. Adding a flag to the arguments used to identify a tab would also break reopening that tab without `headed`. Instead, the mode is checked when reusing a process and the flag is added only at launch. Omitting `headed` leaves the running mode or the caller's launch arguments in control.

This addresses the unexpected window, not the cause of Chrome crashes. Electron and managed browser defaults are unchanged. Related: #20458.

## Testing

On macOS arm64, the two launch and profile-reuse regressions failed on `main` and passed with the fix. With an isolated Google Chrome profile, the process started with `--headless=new`. Reopening without `headed` kept the same process. A visible reopen was refused both before and after closing the last tab, and session cleanup terminated the process.

From the repo root, with Chrome available:

```sh
bun test packages/coding-agent/test/tools/browser-attach.test.ts -t 'spawned app arguments|keeps a spawned app owned'
bun test packages/coding-agent/test/tools/{browser-webkit-kind,browser-open-lease}.test.ts
bun run check:ts
```

The TypeScript checks passed with Bun 1.5.0. The full `bun check` was not run; no Rust or settings defaults changed. Changelog attribution awaits the PR number.

---

- [ ] `bun check` passes
- [x] Tested locally
- [ ] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)

