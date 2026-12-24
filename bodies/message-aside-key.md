## What

we should add a hotkey to send to aside for non-steering prompts as well.

Bind `app.message.aside` and that key sends the current draft as an aside while omp works, whatever `steeringTarget` is set to. It has no default key; for example, `app.message.aside: Alt+Enter` in `keybindings.yml`.

| When you press it | Before | Now |
|---|---|---|
| omp is working, `steeringTarget: steer` | Enter steers; an aside needs the setting changed | The message goes to an aside, and Enter still steers |
| omp is idle, waiting on an approval or a question | Type `/btw` first | Asks it as a `/btw` question; the approval or question keeps waiting |
| Viewing a subagent | Type `/btw` first | Asks it as a `/btw` question; the subagent is not messaged |
| The draft is empty | n/a | Nothing: it does not interrupt the run as an empty Enter can |

Slash commands, `!` and Python drafts, and audio do what Enter does with them. Enter and `steeringTarget` behave as before.

## Why

`steeringTarget` picks one destination for every message sent mid-run. With `steer`, one quick question about the work either redirects the run or means changing the setting and changing it back.

- **Same path as Enter.** The composer submits the draft with an aside target, so extension input hooks, pasted images still loading, dictation and history apply without a second copy of that logic.
- **Unbound.** The obvious chord, Alt+Enter, inserts a newline today, so taking it is left to the user.
- **`/btw` as the fallback.** Steering when no aside can be taken would do the one thing the key is meant to avoid.

Review first: the `target` branch in `setupEditorSubmitHandler`, then the key match in `Composer.handleDraftKey`. The match is there because an approval dialog forwards draft keys only to that method.

Related: #24131, which adds the opposite key, one that steers at once.

## Testing

Ran omp in a terminal against a local mock model with `steeringTarget: steer` and the key on Alt+Enter: idle opened a `/btw` answer, mid-run showed an aside while the run kept going, an empty draft did nothing, and Enter then queued a steer. The mid-run case also reached the side conversation from Tern's native composer.

```sh
cd packages/coding-agent && bun test test/modes/controllers/input-controller-btw-routing.test.ts test/modes/controllers/extension-ui-controller.test.ts test/ui/composer/composer.test.ts
```

137 pass. With the source change reverted, 5 of them fail.

Not run: a live collab guest session.

---

- [ ] `bun check` passes
- [x] Tested locally
- [x] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)
