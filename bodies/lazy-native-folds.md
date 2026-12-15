## What

When a tool call is folded away or its shell output has not been opened, omp should build only what the user can see instead of the full body and terminal view.

In a native Tern transcript, folded cards now leave hidden bodies unmounted and build Bash visualizations only on expansion. In a 120-step synthetic replay, memory added by the transcript fell from 41.9 to 33.8 MiB for mixed tool/shell cards (−20.2%, 8.5 MiB paired saving) and from 28.4 to 21.0 MiB for Bash-only cards (−26.7%, 7.5 MiB).

| Surface | Before | After |
|---|---|---|
| Folded tool card | Full body built and mounted while collapsed | Hidden body deferred until expansion; visible previews and disclosure stay |
| Bash visualization | Trace parsed and presentation built while collapsed | Built on expansion or inspector open; an open inspector survives refolding |
| Terminal fallback | Scrollback could settle before the final shell rows | Settlement waits while optimistic native startup is unconfirmed, then renders rows |

**Non-goals:** no change to the terminal renderer, expanded layout, or session format.

## Why

Long sessions keep many folded cards whose bodies and shell traces the user cannot see. Building them eagerly retains duplicate UI trees and presentation state for the whole session; deferring construction keeps folded cards to their header and visible preview.

The body gate lives in `ToolBlock` (`packages/coding-agent/src/ui/transcript/tool-block.tsx`), keyed on the `native` accessor supplied through `TranscriptPresenter`. Shell state keeps its inspector handle in `ShellVizState` so folding a card cannot drop an open inspector. `Host.nativePending` (`packages/tui/src/host.ts`) holds row settlement only while an optimistic native start is unconfirmed, so a folded Bash card does not settle before fallback renders its final rows. Review `tool-block.tsx` first, then the fallback path in `ui/shell/transcript.tsx` and `host.ts`.

## Testing

Offscreen Tern interaction: expanding a folded card built its body, refolding kept its preview, expanding Bash opened the interactive shell view, and refolding returned to its plain preview. Focused tests: `cd packages/coding-agent && bun test test/ui/transcript/tool-*.test.ts test/tools/tool-block-allocation.test.ts test/ui/overlays/panels/agent-transcript-viewer.test.tsx test/agent-transcript-viewer-elapsed.test.ts test/ui/apps/shell-visualizer/shell-inspector.test.tsx test/ui/tools/bash.test.ts` passed 36 tests across 11 files. Reverting the source changes fails 3 of the 4 changed test files' 16 tests.

Memory replay (MiB, physical footprint of the Tern and OMP processes):

| Scenario | Transcript-added before → after | Median paired saving | Combined total before → after |
|---|---:|---:|---:|
| Mixed report + Bash cards | 41.9 → 33.8 | 8.5 (20.2%) | 365.5 → 355.2 |
| Bash-only cards | 28.4 → 21.0 | 7.5 (26.7%) | 353.4 → 345.1 |
| Report-only cards | 25.7 → 16.9 | 5.0 (25.4%) | 344.2 → 338.0 |

<details>
<summary>Replay setup and limits</summary>

Each run rendered 120 groups through the real `Shell`, `ToolCall` and `ToolBlock` paths with no model or command execution: 240 cards for mixed, or 120 cards plus separators for each single-kind mode. Both commits ran with the same published 19.6.1 native addon, Tern 0.9.56, Bun 1.4.4, dark 1000x700 native TSP, and fresh processes per observation. Each scenario used three alternating before/after pairs; before and after columns are medians of the three windows, not the paired saving. `Bun.gc(true)` ran twice after replay before sampling; footprint is macOS `proc_pid_rusage` physical footprint, not peak RSS. This measures retained transcript memory only, not end-to-end latency or real sessions.

Not run: full workspace `bun check`, because `packages/coding-agent/src/modes/interactive/frame.tsx` already has a syntax error on `origin/main` at this snapshot (unchanged by this branch). Touched-file `oxfmt --check`, `oxlint`, `packages/tui` typecheck, and the focused suite pass.

</details>

---

- [ ] `bun check` passes
- [x] Tested locally
- [ ] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)
