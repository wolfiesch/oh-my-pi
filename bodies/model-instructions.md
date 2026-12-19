## What

I noticed we can significantly increase dsv4.1 flash's propensity to batch tool calls by injecting some instructions appended to the system prompt. Adding the ability to adapt system prompt to the specific model

`modelInstructions` in `config.yml` appends a short instruction to the system prompt only while a matching model is active. The existing per-model hook, `systemPromptTemplates` (#17835), replaces the whole bundled prompt, so two extra sentences for one model mean carrying a full copy of the prompt and regenerating it after every release.

| Capability | Behavior |
|---|---|
| Target one model family | Keys match like `systemPromptTemplates` keys: case-insensitive substrings of `provider/model-id`, longest key wins |
| Exempt part of a family | An empty instruction under a longer key adds nothing for its models |
| Follow the active model | Added or removed on `/model`, role switches and retry-fallback hops; a task subagent on a matching model gets it too |
| Stay out of security scans | A scan session blanks every configured key, so a scanned repository's config adds nothing after the scan policy |

Non-goals: no change to templates or rules. Without a matching key the rendered prompt is identical to one built with no `modelInstructions` at all.

## Why

An instruction that helps one model can hurt another, so it cannot go into text that every model reads. One batching instruction ("issue every independent tool call in one message") on omp 19.8.1:

| Model and task | Bundled prompt | With the instruction |
|---|---|---|
| DeepSeek V4.1 Flash, 25-file read-only review, 9 runs each | 4 of 9 runs read one file per turn; median 16 turns | 1 of 9; median 8 turns |
| Kimi K3.1, 8-file rename, 5 runs each | median 10 turns | median 13 turns, about 20% higher cost |

The samples are small and the two rows were not run under identical conditions, so read them as direction.

This uses the settings shape next to `systemPromptTemplates` and reuses its matching. A `models:` scope in rule frontmatter was declined in #15215, so the change stays out of rules. The one decision for a maintainer: whether a per-model instruction setting belongs in `config.yml`.

Related: #6739, which proposed this append shape and was closed as not planned.

## Testing

- `bun test test/sdk-system-prompt-template.test.ts test/system-prompt-template.test.ts test/security/coordinator.test.ts` in `packages/coding-agent` passes. With the source change reverted, the four new tests fail; with only the scan change reverted, the scan test fails because the instruction reaches the scan prompt.
- Covered: the instruction lands after the every-model append text on the matching model only and follows model switches; a task subagent on the matching model receives it; a security scan prompt does not; a `config.yml` with a blank key or a non-text instruction is rejected at load.
- Live, `omp render-system --model <model> --no-project` against a temporary agent directory: the instruction follows the `APPEND_SYSTEM.md` text for `openai/gpt-4o`, an empty `gpt-4o-mini` key exempts `openai/gpt-4o-mini`, a key that matches nothing leaves the output byte-identical, and a blank key fails with an error naming it.

Review first: `createDefaultSecuritySession` in `src/security/coordinator.ts` (the scan exclusion), then the instruction component of the model prompt key in `src/session/session-tools.ts`, which decides when the prompt re-renders after a model change.

---

- [x] `bun check` passes
- [x] Tested locally
- [x] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)
