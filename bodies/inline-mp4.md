## What

Support inline mp4 rendering in Tern so users can view mp4 files created by omp directly within their sessions

A standalone `<video src="clip.mp4" title="Demo"></video>` in an assistant reply or `/btw` answer now uses Tern's player when available. Other terminals get a file link. Remote URLs and unsupported containers stay out of the player.

| Before | After |
| --- | --- |
| ![The reply shows literal video tags](https://github.com/user-attachments/assets/f6c2687b-c206-4556-987c-f5f7c129415d) | ![A local MP4 paused at five seconds, with links for the MKV and remote video](https://github.com/user-attachments/assets/b0d8c856-378a-4d14-9601-8122d5611c93) |

## Why

Tern already plays video from tool results, but the same clip in a reply showed up as raw markup. Reusing the player gives replies the same controls without adding another decoder. The existing `tui.renderEmbeds` setting controls this syntax, and the prompt now tells the model how to use it.

Review `figure-markdown.tsx` first for streaming and code examples, then `embed.tsx` for the local path and media capability checks. A new container needs support in both the video path check and Tern's media list.

## Testing

An AV1 MP4 played inline in a desktop Tern session on macOS. The H.264 sample hit a separate decoder error in a debug build ([stencil-hq/tern#2172](https://github.com/stencil-hq/tern/pull/2172)). In offscreen Tern, which uses a different reader, the H.264 sample played, paused and sought to 5 seconds. The same reply on main displayed literal tags.

All five new cases failed with the source changes reverted and passed with them applied. Reproduce with:

```sh
bun test packages/coding-agent/test/ui/transcript/messages/assistant-message.test.tsx packages/coding-agent/test/ui/overlays/panels/btw.test.tsx -t 'video|Tern without media'
```

The coding-agent package check stopped on formatting in `src/eval/types.ts`. A separate type check reported the same errors on the base and branch.

---

- [ ] `bun check` passes
- [x] Tested locally
- [ ] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)

