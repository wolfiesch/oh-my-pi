## What

Some folks on twitter were complaining aboutUpdated system prompt so omp behaves more autonomously out of the box


When you ask omp to keep improving something and give it a starting point, the default prompt treats that as the first step. It asks omp to look for more work toward the same objective and explain why it stopped.

## Why

“Verify, then stop” conflicts with “a finished phase or todo is not a stop” when the first fix passes but the broader request is still open. This replaces the former with “verify against the full request”. Per-step verification applies only when the user asks for continued work, and later edits that could affect earlier steps call for rechecking them.

The decision is whether that guidance belongs in the default prompt. It adds no automatic retries or new mode. The risk is extra work on a narrow request.

## Testing

I compared `a5437f9f44` and this branch in fresh directories with `-p --no-session --no-context-files --no-tools --tools read,edit,bash`, checking tool transcripts and final files. One run per case and model showed **no clear improvement in persistence**:

- Both versions finished a two-job queue when asked to keep going and stopped after one job when explicitly limited.
- For “Keep improving the accuracy of this small length converter. Start with inchToCm”, one model fixed both wrong factors on both versions. The other stopped after the named one on both.
- Both respected “only inchToCm”. For “Fix inchToCm” without “only”, one branch run also changed the other incorrect factor. Neither baseline run did.

I also compared rendered prompts. Interactive and print subagent prompts were unchanged. Custom prompts get the conditional verification reminder but not the default continuation rule.

`bun check` and `bun test packages/coding-agent/test/{system-prompt-template,sdk-system-prompt-template,system-prompt-model,system-prompt-personality,system-prompt-inventory}.test.ts` passed with Bun 1.5.0.

---

- [x] `bun check` passes
- [x] Tested locally
- [ ] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)

