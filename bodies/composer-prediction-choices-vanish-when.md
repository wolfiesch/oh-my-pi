## What

composer suggestions should survive minor follow-up turns like job results or irc messages instead of vanishing

A composer prediction now stays in the composer while a background job result, a launch completion or a peer's IRC message runs a turn. The prediction requested after that turn is handed the alternatives still on screen and replaces them in one repaint.

| Moment | `main` | This PR |
|---|---|---|
| A job result, launch completion or IRC message starts a turn | prediction cleared | prediction stays, Tab still inserts it |
| That turn ends and the next prediction arrives | shown in an empty composer | replaces the held one; alternatives that still fit are repeated word for word, moot ones dropped |
| The next prediction declines | nothing shown | held one cleared |
| The next prediction fails or times out | nothing shown | held one stays |
| You send, queue or speak a message, or stop the run | cleared | cleared |

**Not changed:** which turns get a prediction request, how many requests are billed, and the settings. A prompt the harness sends (a continue, a goal continuation) still clears the prediction, since the user may have asked for it.

## Why

A prediction answers the assistant's last reply to the user. A job finishing or a peer writing in does not answer it for them, yet every run start retired it, so the suggestion was gone when the user came back to reply.

**Decisions**

- Who started the turn is read from the transcript: only assistant output, tool results and agent-attributed custom messages may follow the message the prediction was made for. A flag set at run start was the alternative; it has no answer for a rewritten transcript or a message that lands without a run.
- The follow-up request carries the standing alternatives instead of a second request judging them, so no extra call is billed. The usage journal keeps the carried lines as `completion.prompt`.
- An unattributed custom message retires the prediction, as on `main`. An extension whose message should hold it sends `attribution: "agent"`.

<details>
<summary>Review first</summary>

`isAgentSide` and `standsSince` in `composer-prediction-controller.ts` (the rule), then `request`, `#offer` and `#retire` (carry and swap), then the call sites in `event-controller.ts`: a run start holds; a user message starting to land, a user queue update and a user stop retire. The composer memoizes its ghost, which is why those three write the signal instead of leaving it to the next read.

</details>

## Testing

Ran the branch in a terminal and asked for `(sleep 15; echo build-done) &`. The composer offered "did it finish?" with two more alternatives. "did it finish?" stayed in the composer while the job result's turn ran. When that turn ended the composer showed "Run it again but with sleep 30." alone, and the journal's `composer-prediction` record held the three carried lines as `prompt` and that one line as `reply`. Sending a message of my own cleared the ghost within a second of its run starting.

- `bun test packages/coding-agent/test/composer-prediction-controller.test.ts packages/coding-agent/test/modes/controllers/event-controller-async-wait.test.ts`: 54 pass. Against `main`'s source the same two files give 48 pass, 6 fail.
- `bun run check` in `packages/coding-agent`: oxlint and oxfmt pass. The type check reports one error, in `src/session/session-move-notice.ts`, which this PR does not touch.
- The added prompt lines reach only the prediction request. That is one live sample, not a scored sample set across models.

---

- [ ] `bun check` passes
- [x] Tested locally
- [x] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)
