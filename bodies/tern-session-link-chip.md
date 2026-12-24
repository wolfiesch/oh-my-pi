## What

when i paste a link to an omp session in tern, Like it paste is just a raw like URL link, but I'm wondering, would it be possible like through upstream pull request, to maybe make it like a rendered link, like kind of like how when you paste an image in the composer

A chat link copied from Tern (`tern://omp?…`) now becomes the session chip that `session://<id>` already gets, showing the session's title. Before, it filled the composer with a raw URL.

<img width="750" alt="Before: the raw tern:// link in the composer. After: a chip with the session's title." src="https://github.com/user-attachments/assets/27307b0b-293d-417b-b46e-19cecb0951c5" />

| Pasted link | Chip shows | Agent receives |
|---|---|---|
| Session on this machine | its current title | `session://<id>`, which the agent can read |
| Session this machine has no title for | the pasted title, else the start of its id | the original `tern://` link, so the host and path survive |
| File name with no session id | no chip | the text as pasted, same as `main` |

A pasted link turns into a chip at once. One typed by hand stays text until it ends. A chip copied from another machine is looked up again where it is pasted.

**Beyond the chip:** two small fixes the change ran into. `session://<id>?turns=…` lost its title because the lookup included the query. Word completion also treated a chip's label as a word being typed, so the pasted chip above got a ghost "s".

Not included: jumping to a turn. Tern's link names a chat, so that needs a Tern change first.

## Why

omp can read `session://` references but has no handler for `tern://`, so a pasted chat link was long to look at and gave the agent nothing it could open directly.

- **The original link stays on the chip** in a new optional `link` field on the wire `mention` atom, because a click should open the chat in Tern. The clipboard decoder rejects a `link` that names a different session than its mention.
- **`parseSessionFileName` moved to `session-header-id.ts`**, and the package root still exports it. Importing it from `session-listing.ts` made the startup composer load 1,698 modules instead of 1,114.

If Tern changes its link format, links go back to pasting as text. `TERN_CHAT_LINK_RE` and `ternChatSessionUrl` in `atoms/parse.ts` are the places to update.

**Review first:** `mentionAtomRanges` in `atoms/parse.ts`, then `#collapseTyped` in `composer.tsx`, which decides when a link at the end of the draft becomes a chip.

## Testing

- Pasted a titled link into the composer in Tern on `main` and on this branch (screenshots above).
- `bun test packages/coding-agent/test/atoms-rich-text.test.ts packages/coding-agent/test/ui/composer/composer.test.ts packages/coding-agent/test/input-controller-keybindings.test.ts`: 168 pass. With the source changes reverted, 8 fail.
- Right-clicked both kinds of chip in a sent message, in headless Tern 1.0.3. Tern offers "Open link" and "Copy link" for them. Giving Tern the same link through its `open-url` command brought the linked chat's tab forward.
- Not run: a click in a sent message that opens the chat. Headless Tern doesn't follow clicked links, including a plain terminal hyperlink, so this needs a Tern window.

---

- [ ] `bun check` passes
- [x] Tested locally
- [x] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)
