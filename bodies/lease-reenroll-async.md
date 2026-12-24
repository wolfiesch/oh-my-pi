## What

omp sessions shouldn't freeze when the daemon restarts, I keep a lot of sessions open and they all lock up at once

When the daemon restarted under 45 open sessions, each one stopped responding for about 245 ms; now it is about 12 ms.

| Longest pause per session (median, 3 alternating runs) | before | after |
|---|---|---|
| 1 open session | 37 to 42 ms | 1 to 3 ms |
| 45 open sessions | 239 to 247 ms | 11 to 20 ms |

Every open session holds a claim in the daemon so that no other process writes to it. After a restart, a timer in each session claims it again. That timer now sends the claim and applies the answer when it arrives, instead of blocking the main thread for it.

A request the user is waiting on (opening, renaming or closing a session) still waits for its answer, and first settles any claim already on its way. A refused claim therefore still stops the session from writing.

## Why

In three days of my own logs, this timer froze a session about 170 times, for a median of 1 second and up to 5.5 seconds, mostly in bursts where many sessions froze together. The log for one burst shows a daemon upgrade seconds before it began.

**Review first:** `LeaseBridge.settle` and `#applyPosted` in `lease-client.ts`. The daemon counts claims, so a claim granted after its session was closed is given back.

**Not changed:** a request the user is waiting on can still wait up to 10 seconds for a silent daemon. #22907 shortens those waits and touches the same functions.

## Testing

- `bun test packages/coding-agent/test/session/session-lease-probe.test.ts`: the new slow-daemon test fails on `main` and passes here. Two more cover a session closed and taken again mid-claim, and a refused claim.
- The daemon restart, claim module and shared session file tests pass.
- The table comes from an isolated daemon given the `upgrade` request while child processes each held one session and recorded their longest event-loop gap (M5 Pro, `main` at b5d5c0788d).
- `bun run check` in `packages/coding-agent` passes on Bun 1.5.0.

---

- [x] `bun check` passes
- [x] Tested locally
- [x] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)
