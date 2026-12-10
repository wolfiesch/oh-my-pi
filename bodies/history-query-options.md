## What

history reads should honor the same query options everywhere, models keep wasting turns on it

`history://current` now takes the same `?detail=`, `?budget=` and `?turns=` as `history://<id>`, and every `history://` transcript rejects an option it does not know instead of ignoring it.

| Read | `main` | This PR |
|---|---|---|
| `history://current/full?turns=-1&budget=4000` | Error: "Invalid history://current route" | The last turn, compacted to fit |
| `history://current?turns=-1` | The whole branch; the query is ignored | The last turn |
| `history://<id>?detial=brief` (typo) | The full transcript; the typo is ignored | Error naming the three options |
| `history://<id>?detail=tool:none` | Error listing levels only | Error listing levels and kinds |

**Beyond the fix:** on `main`, `history://<id>` ignores unknown or repeated query options. It now rejects them, so a typo fails once instead of returning a transcript nobody asked for. Dropping this is one `if` in `historyViewOptions`.

## Why

After a context rollover the notebook prompt sends models to `history://current/full`, and the `history://` docs show `?turns=-1` and `?budget=4000`. Models combine the two. Across two weeks of my sessions, 90 reads failed with "Invalid history://current route" in 37 sessions (19.2.1 through 19.4.10), each costing a turn to recover.

Decisions:
- A queried read renders the branch with the `history://<id>` transcript view. Its messages come straight from the selected branch entries, not from `buildSessionContext`, which would resolve the leaf again from journal metadata and drop calls whose results have not landed. Compacted turns stay readable, so `?turns=1` reaches back before the first compaction.
- Without a query, `history://current/full` returns the raw entry view with entry IDs and compaction boundaries, unchanged from `main`.
- Reasoning follows the view's `thinking` level and the reader's policy, including `¶think:` sections inside compaction and branch summaries, so a Claude reader never gets archived reasoning back.

Non-goals: `session://` query parsing, which has its own errors, and reasoning in `history://<id>` summaries (Related: #20792).

Review first: `#resolveCurrentFull` and `branchTranscriptMessages` in `internal-urls/history-protocol.ts`, then `historyViewOptions`.

## Testing

- `history-protocol.test.ts` adds: a current-branch read narrowed by `?turns=` on both spellings, reaching a compacted turn; a branch whose last entry names an earlier sibling as leaf and ends in a call with no result yet (the call shows under `?detail=call:full`); a compaction summary with a `¶think:` section read by Claude with `thinking:full` (the reply shows, the reasoning does not); and rejections of unknown, repeated and malformed options on `history://<id>` and both current spellings.
- With `history-protocol.ts` reverted to `main` and the tests kept: 29 pass, 4 fail. At the branch tip: 33 pass.
- `bun test packages/coding-agent/test/internal-urls/history-protocol.test.ts`

---

- [x] `bun check` passes
- [x] Tested locally
- [x] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)
