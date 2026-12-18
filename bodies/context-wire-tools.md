## What

fixes calculation of context estimates so estimates are more accurate

In `/context`, you could see a new tool description while the model still received the old one. Both the breakdown and the running estimate now use the definitions prepared for the current request.

## Why

OMP can hold a tool change to preserve a warm prompt cache. Even without a pending change, the model may receive an extra intent field or shorter descriptions. Counting the live tools missed those differences.

Reuse the active definitions rather than duplicate the rules for each model. Keep counting tools supplied in the prompt even when the provider's separate tool list is empty. The scope is local accounting. The model receives the same tools as before.

Review `context-usage.ts` first, then the request snapshot in `session-stats.ts`. The timing matters: if a pending change takes effect just before dispatch, counting it again on top of the provider's reported usage would overstate the next estimate.

## Testing

In local request captures with full descriptions, pruned descriptions and tools supplied in the prompt, the estimates matched the corresponding definitions in all three cases. No external provider was involved.

With the source changes reverted, the focused regressions failed for the inspected definitions, the usage adjustment after a model switch and the first reply after a held tool change. All passed with the fix, including the check that the last case counts the new tool only once.

```sh
bun test packages/coding-agent/test/{modes/context-view,modes/context-usage,agent-session-stats,advisor-context-maintenance,warm-cache-tool-roster}.test.ts
```

`bun run check:ts` and the focused tests passed both on the branch and in a local integration build with the other changes to this package.

---

- [ ] `bun check` passes
- [x] Tested locally
- [ ] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)

