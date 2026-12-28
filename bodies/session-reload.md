## What

omp should be able to reload other omp sessions via cli

`omp session reload --all` asks participating local TUI and RPC sessions in the current profile to run `/reload keep`. It sends no terminal input and does not restart the binary.

| Session | Result |
| --- | --- |
| Idle | Reloads in place and reports the outcome. |
| In a turn, compaction, session switch or dialog | Reports `queued`. The host waits until it can reload. |
| Other profile, older build or cross-instance messaging disabled at startup | Not included. |

`--json` reports by PID. A queued request follows the host across `/new`; it is not a promise of success.

## Why

Editing a shared extension still means visiting every terminal to reload it. Related: #6458, closed over concerns about cross-process coordination and replacing live state. Since #15774, OMP can replace extensions in place and retain the previous version on import failure.

**Maintainer decision:** Should hosts with cross-instance messaging enabled also accept a profile-scoped request to run `/reload keep`? `reload-control.ts` adds a listener per participating host using the native peer-checked local transport. It avoids sending agent messages that can wake a model. `AgentSession.reloadAll` rechecks readiness before blocking submissions so the user can still answer a question.

## Testing

On macOS, `omp session reload --all --json` rejected `--all` with the change reverted. With the change, an isolated TUI preserved a draft under a custom overlay, an RPC confirmation accepted its original answer, and another profile stayed untouched. A scripted streaming turn continued until explicitly stopped. An 11-second startup hook completed, and a broken extension reported failure while its previous command remained available.

From `packages/coding-agent`: `bun test test/extension-hot-reload.test.ts test/warm-cache-tool-roster.test.ts test/modes/controllers/extension-ui-controller.test.ts test/modes/rpc-mode-state.test.ts test/reload-plugins-mcp.test.ts test/interactive-mode-plan-review.test.ts` and `bun test test/rpc-extension-ui.test.ts -t 'queues CLI reload'` passed. Ran focused lint, formatting and type checks rather than the full workspace check.

---

- [ ] `bun check` passes
- [x] Tested locally
- [ ] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)

