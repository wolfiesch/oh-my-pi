## What

Fixes turn range bug I was repeatedly hitting

Reading part of a past session with `history://<id>?turns=22-25` or `session://<id>?turns=22-25` failed with an error. It now returns the same turns as `?turns=22,25`.

| `?turns=` | before | now |
|---|---|---|
| `3-5`, `-3--1` | error | turns 3 to 5, last three turns |
| `3,5`, `-3,-1` | works | unchanged |
| `3`, `-1` | works | unchanged |
| `1,2,3`, `3-` | error | still an error |

## Why

Agents often write a range with a dash. In one set of local session logs, 172 of 280 rejected ranges used it, and each one was a failed read. The `history://` prompt line also showed `3,5` as something that "selects turns", which reads like a list of two turns, so it now shows `3-5` as a range.

Lists stay rejected: 79 of the 280 were comma lists, and supporting them would change what a turn selection returns. That is a separate feature.

## Testing

- `bun test packages/coding-agent/test/internal-urls/history-protocol.test.ts packages/coding-agent/test/archive-prelude.test.ts`: 64 pass. The new cases compare `1-2` and `-2--1` with `1,2` for a live, a parked and a saved session, and check that malformed ranges still fail.
- With the two parser changes reverted, both new cases fail with the old error.
- On a real 100-turn session, `omp read "session://<id>?turns=2-3"` exits 1 on the installed build. From this branch it prints turns 2 to 3, byte for byte what `2,3` prints.
- `oxlint` and `oxfmt --check` are clean on the changed files.
- `bun check` was not green here: `check:types` reports the same 10 TS7016 errors for `.py` imports on `origin/main` and on this branch, none in a changed file.

Review first: `parseTurns` in `history-protocol.ts` and `session-protocol.ts`. `-5` still means one turn, because the separator only counts after a complete number.

---

- [ ] `bun check` passes
- [x] Tested locally
- [x] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)
