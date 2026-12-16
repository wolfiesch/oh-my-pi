## What

Keep compacted history offloaded when browsing, searching, copying, or rewinding.

You can still find an old tool result above the visible transcript, preview it and rewind to it. Only the data needed for the current view has to be in memory. The session file format and compaction policy stay the same.

## Why

After compaction, OMP can keep old messages on disk. Reading a message through its normal getter puts the full value back into the session. Even a search with no matches could therefore leave old tool output in memory after you closed the picker.

Use temporary reads for previews, searches and bookkeeping on resume. Keep the normal getters for callers that need a resident message. This trades another disk read on a later visit for releasing the old payload. When refining a search, skip turns already known to have no match.

**Review first:** Start with `selectorMessages` in `transcript-entry.ts`, then check how `RewindSelector` handles backspace and word boundaries. Extension renderers must still see provider data on both sides of a tool call.

Related: #23077.

## Testing

With the source changes reverted, the regression cases failed. With the fix, I could search and preview old turns, copy their output and rewind to a tool result while the original fields stayed offloaded. The resume and renderer cases passed as well.

From `packages/coding-agent`:

```sh
bun test --timeout 30000 ./test/{interactive-text-renderer-suspension,agent-session-eval-state-resume,session-exit-diagnostics,rewind-selector,rewind-page-native,modes/components/copy-selector}.test.ts ./test/ui/overlays/pickers/tree-selector-branches-native.test.tsx -t 'stowed|compacted|cold|before the kept point'
```

`bun run check:ts` passed. I also merged the branch into current `main` locally and ran all seven affected test files on macOS. They passed, including the native tree and rewind cases.

---

- [ ] `bun check` passes
- [x] Tested locally
- [ ] CHANGELOG updated with the required attribution (entry added, PR link and contributor credit pending creation)
