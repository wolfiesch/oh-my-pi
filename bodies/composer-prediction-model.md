## What

Gives users the ability to select which model/role is used for composer predictions

Set `composer.predictionModel` in your config to change who suggests the next message without switching the conversation, recaps or other side turns.

| Setting | Prediction behavior |
| --- | --- |
| Unset | Keep using the conversation model and its cached context when supported. |
| `provider/model` | Select an exact model. |
| `@smol` | Use the configured role and its permitted fallbacks. |

## Why

Fixes #16287. Choosing a model for the conversation used to choose it for suggestions too. An explicit override lets users reserve that model for the conversation, even when it cannot reuse a cached turn for predictions.

**Review first:** `composerPredictionModels` in `session/composer-prediction-model.ts` limits routing to operator choices. A project cannot redirect predictions. If no permitted target remains, the suggestion is skipped rather than silently billed to the conversation model.

A different provider still sees conversation text. `compactPredictionContext` in `session/compact-prediction-context.ts` bounds and redacts the excerpt before sending it, excluding the system prompt, tool output and attachments. Redaction cannot guarantee that free text contains no sensitive information.

## Testing

With two local OpenAI-compatible endpoints in the TUI, the second endpoint got the prediction and the first got the edited message only after Enter. Tab inserted the suggestion without sending it. With the setting unset, both requests went to the first endpoint. A missing role produced no prediction request.

The configured-model regression failed on main and passed here. From `packages/coding-agent` with Bun 1.5.0:

```sh
bun test test/composer-prediction-{controller,model}.test.ts test/agent-session-side-state.test.ts test/settings-manager.test.ts test/side-turn-cache-gating.test.ts
bun run check:types
```

---

- [ ] `bun check` passes
- [x] Tested locally
- [ ] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)

