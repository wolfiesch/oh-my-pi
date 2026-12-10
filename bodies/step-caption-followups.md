## What

the step caption modules imported each other, which made the paint width get recomputed on every paint

`STEP_SUMMARY_MARKER` moves from `ui/overlays/panels/usage-row.tsx` to `utils/caption.ts`, next to `STEP_CAPTION_MAX_WIDTH`. The `omp.usage.step` painter in `ui/styles/panels/usage-row.ts` now imports only the `UsageMetric` type from the row module, so the caption paint width becomes a module constant (`CAPTION_PAINT_WIDTH`) measured once at load.

## Why

Follow-up to #17456. The row module imports the style module to register its painters, and the style module imported the marker back. Because of that cycle the painter measured the width inside every paint; its comment on `main` reads "Measured here, not at load: this module and the row's module import each other." The marker, the width and the painted rows stay the same.

## Testing

- `bun test packages/coding-agent/test/modes/controllers/event-controller-step-summary.test.ts packages/coding-agent/test/ui/overlays/panels/usage-row-caption.test.tsx packages/coding-agent/test/usage-row-placement.test.ts`: 25 pass. The three files change only where they import the marker from.
- `bun run check` in `packages/coding-agent`: oxlint, oxfmt and types clean.
- No CHANGELOG entry: nothing user-visible changes.

---

- [x] `bun check` passes
- [x] Tested locally
- [ ] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)
