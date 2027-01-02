## What

Refreshed composer prediction UI/UX to make it look/feel less clunky

With `composer.predictionAlternatives` enabled and more than one suggestion available:

| From the empty composer | Result |
| --- | --- |
| Press `Down` or click the count with mouse support | Browse the suggestions without editing the draft |
| Move with `Up` or `Down`, then press `Enter` or `Tab` | Insert the highlighted suggestion for editing, without sending |
| Press `Esc` in the list | Return to the unchanged draft |

<img width="905" alt="Pressing Down twice on main and with the picker" src="https://github.com/user-attachments/assets/fe8cf658-6a85-4372-b478-972fc2fcbf18" />

## Why

On main, comparing follow-ups takes two presses of `Tab`. The first puts a suggestion in the draft, so dismissing the list leaves text you may not want. Long suggestions can also look identical when the list cuts off their endings.

The picker wraps suggestions and uses the existing Down binding only where it would not step through history. Unlike #23342, this adds no cycling shortcut. Choosing a row uses the same insertion path as `Tab` or `Right`, without another prediction request.

## Testing

I pressed Down twice with the same three suggestions in a 54-column composer on main and on this branch. On the branch, the second suggestion wrapped, the draft stayed empty, and Enter inserted it without sending. The comparison shows the terminal renderer with fixed suggestions.

- `bun test packages/coding-agent/test/ui/composer/composer.test.ts -t "browsing predicted follow-ups"` failed with the source changes reverted and passed with them applied. This covers Vim, history, remapping, narrow screens and mouse clicks. A notice hides the count, and a suggestion that expires while the list is open cannot be inserted.
- `bun --cwd=packages/coding-agent run check` passed with Bun 1.5.0. Every package's `check:types` also passed on Linux. Before that, `bun run check:ts` stopped there on TS7016 errors in `packages/ai`, and `main` at `158352f00f` stopped on the same errors. I skipped the Rust checks because this change only touches the composer, tests and documentation.

---

- [ ] `bun check` passes
- [x] Tested locally
- [ ] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)

