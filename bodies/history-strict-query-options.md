## What

history reads should honor the same query options everywhere, models keep wasting turns on it

`history://` now rejects a query option it does not take, or one given twice, and the error names it. On `main` it drops the option and answers anyway.

| Read | `main` | This PR |
|---|---|---|
| `history://current?query=ssh&budget=3500` | The whole branch compacted to 3,500 characters; nothing searched | Error: `?query= is not an option` |
| `history://current?turns=1&user=full` | Turn 1 at the default detail; `user=full` dropped | Error: `?user= is not an option` |
| `history://<id>?turns=1&turns=-1` | Turn 1; the first value wins | Error: `?turns= is repeated` |
| `history://?detail=brief` | The agent list | Error: the list takes no query options |
| `history://<worker>?detial=brief`, transcript not written yet | "No transcript has been written yet." | The same error it gives once the transcript exists |

## Why

A dropped option fails silently: the model gets a view it believes is filtered and acts on it. In two weeks of my sessions, 21 `read` calls (Oct 22 to Dec 4) passed a key `history://` does not take: 14 asked for a search (`?q=`, `?query=`, `?grep=`), 6 passed a detail kind as its own key (`?user=full` instead of `?detail=user:full`), and 1 sent `?full=true`. 14 of the 21 also carried a valid key, so they got an answer instead of an error.

Decisions:
- Reject rather than add `?query=`: `grep` already searches a `history://` URL.
- Check the query before any route answers, so the agent list and a worker with no transcript yet reject the same options a transcript read does.
- The error names the key and never its value, which may be anything the model put in the URL.

Non-goals: `session://` query parsing, and the `Cannot search <path>:` prefix that `grep` adds to every URL error.

Review first: `checkHistoryQuery` in `internal-urls/history-protocol.ts`, called at the top of `resolve`.

## Testing

- `history-protocol.test.ts`: unknown and repeated keys on `history://<id>`, both `history://current` spellings, the agent list, and a running worker with no transcript yet, each rejected with the key named; the bare routes still answer.
- `grep-internal-urls.test.ts`: `grep` and `read` on `history://<id>?detial=brief` both fail with `?detial= is not an option` instead of returning results.
- With `history-protocol.ts` reverted to its parent and the tests kept: 67 pass, 5 fail. At the branch tip: 72 pass.
- `bun test packages/coding-agent/test/internal-urls/history-protocol.test.ts packages/coding-agent/test/tools/grep-internal-urls.test.ts`

---

- [x] `bun check` passes
- [x] Tested locally
- [x] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)
