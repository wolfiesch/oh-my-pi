## What

Support inline mp4 rendering in Tern so users can view mp4 files created by omp directly within their sessions

Supersedes #25294. This version only changes rendering. It leaves the default system prompt unchanged.

A standalone `<video src="clip.mp4" title="Demo"></video>` in a reply or `/btw` answer uses Tern's player when available. Other terminals show a link or a readable path. Remote URLs and unsupported containers stay out of the player.

| Before | After |
| --- | --- |
| ![The reply shows literal video tags](https://github.com/user-attachments/assets/f6c2687b-c206-4556-987c-f5f7c129415d) | ![A local MP4 paused at five seconds, with links for the MKV and remote video](https://github.com/user-attachments/assets/b0d8c856-378a-4d14-9601-8122d5611c93) |

## Why

Tern already plays videos from tool results, but the same clip in a reply showed up as raw markup. Reusing that player keeps the same controls under the existing `tui.renderEmbeds` setting.

The two places to check are file selection and streaming. A title containing `src=` cannot select the file, and a partial tag inside a fenced example stays visible.

## Testing

An AV1 MP4 played inline in a desktop Tern session on macOS. The H.264 sample hit a separate decoder error in a debug build ([stencil-hq/tern#2172](https://github.com/stencil-hq/tern/pull/2172)). In offscreen Tern, which uses a different reader, the H.264 sample played, paused and sought to 5 seconds. The same reply on main displayed literal tags.

The regression tests for quoted attributes, plain terminals and streaming fences failed on the original reviewed commit and passed with the fixes:

```sh
bun test packages/coding-agent/test/ui/transcript/messages/assistant-message.test.tsx packages/coding-agent/test/ui/overlays/panels/btw.test.tsx -t 'video|Tern without media'
```

The coding-agent type check passed on Bun 1.5.0. The workspace TypeScript check and focused renderer tests also passed with the other compatible open changes merged in.

---

- [ ] `bun check` passes
- [x] Tested locally
- [x] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)

