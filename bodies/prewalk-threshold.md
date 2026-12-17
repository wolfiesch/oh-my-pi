## What

I switched the judge to Gemini Decision 2, and auto-prewalk almost never kicked in because it scores lower than the model the 0.70 cutoff was tuned for, so I'd like to set the threshold myself

`prewalk.autoThreshold` sets the `P(prewalk)` a judged task needs before auto-prewalk hands off. It defaults to 0.70, so nothing changes unless a user sets it. Session auto-prewalk (`prewalk.auto`) and subagent auto-prewalk (`task.agentPrewalkAuto`) both read it, since they share one classifier. It sits in `/settings` under Model › Prewalk, next to `prewalk.escalateTimeoutMs`.

| | `main` | This PR |
|---|---|---|
| Bar a `prewalk` win must reach | 0.70, fixed in code | `prewalk.autoThreshold`, default 0.70, above 0 and at most 1 |
| A judge that scores the user's prewalk tasks just below 0.70 | `suggest` shows `prewalk 0.6x (below threshold)` and nothing arms | The user lowers the bar to where `suggest` shows those tasks landing |

**Maintainer decision:** the docs from #16026 call the 0.70 bar fixed. This makes it a user setting while keeping the cautious default.

## Why

The `judge` role can point at different native backends, and their probabilities are not calibrated against one another. A bar fixed for one judge leaves users of another with auto-prewalk that seldom arms, or arms too often. `suggest` already shows each task's probability, but nothing let the user act on it. `prewalk.escalateTimeoutMs` (#21432) made the same adjustment for judges slower than the default expected.

- One global number rather than a per-judge table: whoever changes the `judge` role is the one reading its `suggest` lines, and a per-backend default would need calibration data nobody has.
- `AUTO_PREWALK_MIN_PROBABILITY` stays exported as the default, so existing imports keep working.

Non-goals: changing the judge's question or the default, and per-agent thresholds.

## Testing

- Live, with `modelRoles.judge: google/gemini-decision-2`, `prewalk.auto: suggest`, a `--config` overlay and `-p`: the same request was judged `prewalk 0.79`. With the setting unset, `suggest` reported `Auto-prewalk: prewalk 0.79`, a confident decision that `on` would hand off. With `autoThreshold: 0.8`, it reported `Auto-prewalk: prewalk 0.79 (below threshold)`.
- `bun test packages/coding-agent/test/auto-prewalk-classifier.test.ts -t autoThreshold`: a 0.5 bar arms a `prewalk 0.55` answer, and a 0.9 bar holds back `prewalk 0.84`. Both fail on `main` and pass here. The existing 0.70 and 0.69 boundary cases pass unchanged under the default.
- `test/task/executor-prewalk.test.ts` and `test/agent-session-prewalk-auto.test.ts` pass, covering the subagent and session callers.
- `bun run check:ts` passes at the root, on this branch and on its merge with the other open `coding-agent` PRs. No Rust changed, so `check:rs` was not run.
- Not run: other judge backends live. Only Gemini Decision 2 was exercised end to end; the unit tests stub the TypeSafe wire format.

---

- [ ] `bun check` passes
- [x] Tested locally
- [x] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)
