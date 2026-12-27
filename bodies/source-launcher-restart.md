## What

When I repoint the omp launcher symlink at a new build, a source run's restart and resume should come back on the build the launcher now points to, not the one it started on.

On macOS and Linux, a source run can now reuse its executable launcher path. Direct Bun runs, Windows, workers and Chrome's native host keep their existing commands.

## Why

A source run saved the path to the old checkout's `cli.ts`. Related: #7748 also uses the dev launcher but records its path after following symlinks, which pins the old checkout when the link moves.

**Review first:** `scripts/omp` records the invoked path before resolving links. A terminal can restore with a minimal PATH, so the launcher qualifies only when its fallback search finds the same Bun. Otherwise `resolveRestartCmd` in `worker-client.ts` keeps the direct command. Chrome still identifies each checkout by that command.

## Testing

- In a macOS terminal with only system directories on PATH, restored a saved session, repointed the symlink to a test script and ran `/restart`. The script received `--restore`, the saved session and a test resume token in the original process. The terminal's resume report named the symlink. Without the fix, restart stayed on the old checkout.
- `bun test packages/coding-agent/test/executable-fallback.test.ts` covers switching builds, missing launchers, different Bun installs and keeping the token out of shell helpers. The new case failed on revert and passed with the fix.
- Restart, resume and native host tests and `bun --cwd=packages/coding-agent run check` passed on Bun 1.5.0. Linux and Windows were not exercised.

---

- [ ] `bun check` passes
- [x] Tested locally
- [ ] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)

