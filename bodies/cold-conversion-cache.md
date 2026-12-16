## What

I want omp to release memory after compaction so long running sessions don't keep eating up RAM.

Across four recorded sessions, I measured 193–247 MiB of retained process memory before the fix and 141–150 MiB afterward in offline replays.

| Messages | Compactions | Before (MiB) | After (MiB) | Reduction |
| ---: | ---: | ---: | ---: | ---: |
| 7,215 | 20 | 192.7 | 141.3 | 26.7% |
| 7,280 | 25 | 221.5 | 146.9 | 33.7% |
| 13,784 | 51 | 247.1 | 150.2 | 39.2% |
| 13,070 | 32 | 229.3 | 149.0 | 35.0% |

## Why

After compaction, we move large fields out of memory but keep the messages in the journal. Those messages remain live keys in `convertCache`, so we also keep the copies prepared for the model, including the original tool output and details.

In `ColdStore.stow`, we now invalidate a message's cached conversion only after replacing a field with a disk-backed accessor. We keep the conversions for messages still in context. On the next model call we may walk the active message list again to rebuild the array.

## Testing

I converted a tool result before compaction and checked whether its content and details were collectible while the session stayed open. With the fix reverted, both were still reachable. With the fix applied, both were collected. I also verified that edits to older results survived a rewrite and reopen.

```sh
bun test packages/coding-agent/test/session-manager/cold-history.test.ts
```

<details>
<summary>Offline replay method</summary>

I replayed the messages and original compaction boundaries in fresh file-backed sessions, converting the active context before each compaction and at the end. Before rebasing, I compared `0ba1ad185a` with the fix at `04f43784a9` in local TypeScript runs on macOS arm64, with Bun 1.4.4 and the same 19.4.11 native addon on both sides. I excluded the UI and model calls.

For each session I ran before, after, after, before in separate processes with no discarded warmups. After five forced collections, I took the median of three physical footprint samples 100 ms apart using `proc_pid_rusage`. I averaged the two runs per version and calculated reductions before rounding. All eight pairs used less memory with the fix.

I set timeouts of 35 seconds per run and 240 seconds overall. All runs completed. I verified identical hashes for converted roles and content across versions and for the original and reloaded messages in each run.
</details>

---

- [ ] `bun check` passes
- [x] Tested locally
- [ ] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)
