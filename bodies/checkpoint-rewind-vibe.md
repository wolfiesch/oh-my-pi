## What

vibe mode shouldn't keep asking my agent for a rewind it can't run, it just loops until I abort

Entering `/vibe` with a checkpoint still open no longer traps the agent in endless replies. Vibe mode removes `rewind`, but omp kept demanding a `rewind` each time the agent finished, and started another turn.

| Checkpoint open, agent finishes its turn | `main` | This PR |
|---|---|---|
| In vibe mode | asked to `rewind`, which it cannot run, until you abort | the turn ends |
| After leaving vibe mode | asked to `rewind` | unchanged |

omp now asks for a `rewind` only while the agent can run it, as a tool or as a `bash` command. The checkpoint itself stays open during vibe mode.

## Why

Fixes #23720

## Testing

A new test opens a checkpoint, enters and leaves vibe mode through the `/vibe` handler, and counts the model requests per prompt. It runs with `rewind` as a tool and as a `bash` command; both cases fail on `main`.

```sh
cd packages/coding-agent && bun test test/interactive-mode-vibe-toggle.test.ts
```

---

- [x] `bun run check:ts` passes (`check:rs` not run, no Rust changed)
- [x] Tested locally
- [x] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)
