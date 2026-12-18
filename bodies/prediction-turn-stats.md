## What

fix prediction acceptance stats

Run `omp stats --predictions` to see how often you inserted at least one suggestion on a turn with logged offers. You can still see how many individual alternatives you inserted.

| Same sample history | Before | Now |
|---|---|---|
| Turns with an insertion | Missing | 2 of 3 (66.7%) |
| Alternatives inserted | 3 of 5 (60.0%) | 3 of 5 (60.0%) |

With `--json`, use `acceptedTurns`, `offeredTurns` and `turnAcceptanceRate` for the new measure. The existing per-alternative fields keep their meanings.

## Why

If you insert one of four alternatives, you used a prediction on that turn even though you only used a quarter of the alternatives. Switching choices still counts as one turn. Both measures cover insertions, regardless of what you eventually sent.

## Testing

I checked the text and JSON output on local history. In the sample above I used the same turn ID in two sessions and inserted two different suggestions on one turn. With the change reverted I got only the alternative rate. With it applied I got both rates.

`bun test packages/coding-agent/test/prediction-stats-cli.test.ts`

---

- [x] `bun check` passes
- [x] Tested locally
- [ ] CHANGELOG updated with the required attribution

