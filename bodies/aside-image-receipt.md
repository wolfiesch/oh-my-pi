## What

indicates to users that images were passed thru to main agent via aside

The receipt changes from “Passed to the agent” to “Passed to the agent · 1 image” when a screenshot goes with the request. The transcript shows the count too, once the aside card is gone.

<img width="480" alt="The same aside on main and this PR. The receipt now says Passed to the agent · 1 image." src="https://github.com/user-attachments/assets/b993d4c8-cb88-455b-9993-633ce39401b3" />

## Why

The image marker beside the question tells you what you pasted into the aside. If the aside rewrites your request, that marker alone can't tell you whether the main agent got the screenshot too.

The count uses the images on the forwarded turn, so there's no new session state or change to delivery. The case to watch is folding after a follow-up: the latest question can differ from the request the agent received.

## Testing

Rendered the same example in Tern on main and this branch. The count stayed visible after folding a text-only follow-up. The rebuilt transcript showed “2 images” for a request with two attachments.

The controller test checks that a queued request has no delivery count until the main agent takes it. Reverting the display change made all four regression cases fail; they passed with the change restored.

Ran `bun run check:ts` at the root, plus `bun run check` and `bun test ./test/modes/controllers/btw-controller.test.ts ./test/ui/transcript/btw-to-main.test.tsx ./test/ui/overlays/panels/{btw,btw-secrets}.test.tsx` in `packages/coding-agent`.

---

- [ ] `bun check` passes
- [x] Tested locally
- [ ] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)

