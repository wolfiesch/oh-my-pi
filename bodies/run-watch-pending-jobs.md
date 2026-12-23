## What

run_watch shouldn't say passed while a job is still running

`github` `run_watch` no longer says everything passed while GitHub still lists an unfinished job. GitHub serves a run and its jobs separately, so a run can already read as passed while one of its jobs is still in progress.

| The unfinished job then | `main` | This PR |
|---|---|---|
| fails | "passed" | reports the failure with its log |
| passes | "passed", job still shown as in progress | "passed", job shown as passed |
| never finishes | "passed" | after 90 seconds: "GitHub reports success, but still lists 1 unfinished job. Results may be incomplete." |

- **Both modes:** this applies to watching one run and to watching a commit. A commit watch also stops reusing a job list that still has unfinished jobs.
- **Visible in the card:** the 90 second message also appears in the watch card, not only in the text the model reads.

**Cost:** a watch in this state can run up to 90 seconds longer than on `main`. Runs whose jobs are all finished end as before.

## Why

Fixes #23565

## Testing

New tests cover each row of the table in both modes. Others cover a re-run that interrupts the wait, a second run that fails without job logs, and the message in the card.

```sh
cd packages/coding-agent && bun test test/tools/gh.test.ts test/tools/gh-output.test.ts
```

---

- [x] `bun check` passes
- [x] Tested locally
- [x] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)
