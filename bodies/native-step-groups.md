## What

makes transcripts more terse and sexy

In Tern, turn on **Group Steps** (`display.groupSteps`, off by default) to keep the current step open and fold earlier tool calls and thinking. Click a heading to inspect the output. Errors, edit totals and time stay visible even when folded.

| Before | After |
| --- | --- |
| ![Two reads and command output](https://raw.githubusercontent.com/wolfiesch/oh-my-pi/omp-contrib-assets/native-step-groups/765c24432f-before.png) | ![Two expandable steps with the replies visible](https://raw.githubusercontent.com/wolfiesch/oh-my-pi/omp-contrib-assets/native-step-groups/e92726227a-after.png) |

## Why

On long runs, you can lose the answers between tool results. Should Tern users be able to fold by model step independently of `display.toolActivity`? In #21438 the unit is a run of adjacent calls. Here you can keep your preferred card detail when you expand a step, with or without generated captions.

Related: #22782. No change to the terminal view or extra model calls.

## Testing

Replayed the same scripted conversation in Tern both ways, opened and closed a finished step and checked that the replies stayed visible. Also ran `bun test` on the transcript, assistant message, shell, caption and usage cases. The full check is unchecked: on main `3165828793` I reproduced the same HTML form formatting and type errors and the `session-move-notice.ts` type error.

**Memory:** In three paired synthetic replays of 100 requests, Tern used 4.41–4.58 MiB less after replay. Combined Bun + Tern memory varied in both directions.

<details>
<summary>Physical footprint in MiB, grouping on minus off</summary>

| Measurement | 1: off/on | 2: on/off | 3: off/on | Median paired change |
|---|---:|---:|---:|---:|
| Tern | −4.58 | −4.42 | −4.41 | −4.42 |
| Bun | −0.16 | +12.58 | −0.03 | −0.03 |
| Combined | −4.73 | +8.16 | −4.44 | −4.44 |
| Combined, empty | −6.27 | +1.30 | +1.64 | +1.30 |
| Combined, above empty | +1.53 | +6.86 | −6.08 | +1.53 |

At `9c469169c2`, replayed 100 sets of an eight-row report, Bash result and usage row in one batch. With grouping on, 99 steps folded and one stayed open. Tern node count rose from 1,216 to 1,670.

macOS arm64, local checkout under Bun 1.4.4, Tern 0.9.56 (`81db04d`) at 1000×700, native addon 19.6.1. Reused binaries, fresh processes, shared OS caches, no warmups, 30 s limit per run. Took the median of three physical footprint samples 100 ms apart after two forced Bun GCs in each window. No peak or live-session measurement.

</details>

---

- [ ] `bun check` passes
- [x] Tested locally
- [ ] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)
