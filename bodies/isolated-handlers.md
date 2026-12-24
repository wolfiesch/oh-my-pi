## What

a blocking hook can't freeze a session

An extension can now register a `tool_call` handler with `pi.onIsolated("tool_call", "./gate.ts")`. The handler runs in its own process, so when it blocks, omp refuses that tool call at the usual timeout and the session keeps working. This is opt-in: a handler registered with `pi.on` behaves as before and can still freeze the session.

| The same handler, blocked on an empty pipe, 4 s timeout | `pi.on` | `pi.onIsolated` |
|---|---|---|
| Tool call | never finishes | refused: `timed out after 4000ms` |
| Typing in the composer | nothing appears | works |
| Next tool call | never reached | runs in a new process |

## Why

A `tool_call` handler that read standard input synchronously froze one of my sessions overnight. `extensionHandlers.toolCallTimeoutMs` did not help: its timer runs on the same thread the handler had blocked.

**Decisions**

- **A process, not a worker thread.** A worker thread blocked reading the terminal kept taking keystrokes after it was terminated. Killing a process ends the read.
- **A new method, not a change to `pi.on`.** Existing handlers use `ctx.ui`, `pi` and shared module state, which cannot cross a process boundary. An isolated handler gets a copy of the event and `cwd`.
- **Refuse on every failure.** A timeout, an error or an exit blocks the call, as a failing `pi.on("tool_call")` handler does today. Calls waiting on the same process are refused too, because their handlers may already have run.

Not covered: events other than `tool_call`, and `ctx.ui` in isolated handlers. On Windows, a command the handler started can outlive it.

**Review first:** `IsolatedHandlerProcess` in `isolated-handler.ts` (when the process is killed, and who else that affects), then `#callIsolated` in `runner.ts`.

**Your call:** whether the extension API should have this method at all.

Related: #9125

## Testing

- `bun test packages/coding-agent/test/extensions-runner.test.ts -t onIsolated`: fails without the source change, passes with it. It covers a handler blocked on a child command, a throw, an exit, a cancelled call that shares a process, a suspended extension and a session that ends mid-call.
- The table comes from the real TUI on macOS arm64, run from source. The `pi.onIsolated` column was repeated with a compiled binary.
- `omp --smoke-test` has a new probe for the handler process.
- Not run on Linux or Windows.
- `check:types` reports 10 errors on my machine, all in files this PR does not touch, so the first box is unchecked.

---

- [ ] `bun check` passes
- [x] Tested locally
- [x] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)
