## What

When the fixed prompt and tool schemas alone are over the context window, mid-turn compaction should stop retrying cuts that can't help

The cutoff is the space needed to recover, so it can apply even before the window is full. If the prompt shrinks during the same tool loop, omp can compact again. Switching to a larger model still takes priority when available.

## Why

Follow-up to #18590. That change stops compaction at dispatch, but a tool loop could still search the conversation for a place to cut after every tool call. No cut can shrink the system prompt or tool definitions.

**Review first:** In `session-maintenance.ts`, only failures that depend on history should wait for a different cut point. A change in the fixed prompt alone can make the same cut viable.

## Testing

- Ran `bun test packages/coding-agent/test/agent-session-mid-turn-compaction-dead-end.test.ts`. With the fix reverted, both the unconfigured and unavailable promotion cases failed. With it applied, all six passed, including promotion to a larger window.
- Exercised a local session with a scripted model and five tool calls. One warning appeared on the first call. Shortening the prompt on the fifth let omp save a summary and finish the turn.
- `bun --cwd=packages/coding-agent run check` passed with the pinned Bun 1.5.0.

---

- [ ] `bun check` passes
- [x] Tested locally
- [ ] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)

