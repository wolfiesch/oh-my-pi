## What

can we make the daemon hand over without interrupting running tools?

On Unix, a new build can serve other tools while a call finishes on the previous build.

| During an upgrade | Before | Now |
| --- | --- | --- |
| Bash or Eval tracks a write | An open route delays replacement | The same tracker sees writes on both sides of the upgrade |
| An MCP call is running | Its tunnel can close before the result arrives | The original build delivers the result |
| A call arrives on a moving unit | It can race disconnection | Updated clients wait with their original deadlines and cancellation signals |
| A server holds session state | Reconnecting can start a new session | Stdio, HTTP and SSE keep their connections |

## Why

Retrying a declined upgrade (related: #21943) still requires a quiet moment. Retrying a lost tool call can repeat a side effect.

**Decision:** Keep a supervisor running across upgrades rather than replacing the entire daemon. It owns the socket, leases and transports. This costs one extra application process on Unix. Old builds can overlap until their remaining units move or close. The supervisor itself updates at the next restart. The first upgrade from an older daemon still follows its rules. Windows still restarts the daemon.

**Review first:** `daemon/generation.ts` admits a build only after a compatible handshake. `GenerationUnit` moves one MCP endpoint after its clients acknowledge delivery. `PeerAnchor` holds requests from the new owner until commit. A failed move resumes the old endpoint. `rawproc.rs` prevents later children inheriting pipes from the first upgrade.

## Testing

On macOS, I started a persistent shell on upstream v19.8.5, upgraded to the rolling build, then activated another generation. The same shell wrote counters 1, 2, 3 to the same log without restarting. Both source trees used the new native addon. An older client reconnected without downgrading.

In the stdio integration test, a tool stayed open through two upgrades. The middle generation served another tool and exited before the first call returned. A cancelled HTTP request reached the original server. Incompatible and missing candidates left the active build serving. The writer regression failed without the fix.

```sh
bun run check:ts
bun packages/coding-agent/src/cli.ts --smoke-test
cd packages/coding-agent
bun test --timeout 30000 test/daemon/{reexec,touch}.test.ts test/eval/write-journal.test.ts test/mcp-host/{endpoint-lifecycle,link-deadline,integration-reexec,integration-remote-reexec}.test.ts
```

Linux Clippy and rustfmt passed on the changed Rust lines. I ran the TypeScript and Rust checks separately, not the aggregate `bun check`. Windows runtime and packaged binaries were not tested.

---

- [ ] `bun check` passes
- [x] Tested locally
- [ ] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)
