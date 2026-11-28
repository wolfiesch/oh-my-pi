/**
 * omp's own stylesheet for its native surfaces (TSP `s`, feature `styles`),
 * for layout Tern's built-in sheets don't give omp's roles. Selectors are
 * confined to the surface by the terminal.
 */

/** Name the sheet is installed under on each surface. */
export const OMP_STYLESHEET = "omp";

/**
 * The step heads (`omp.steps`, `omp.step`, `TranscriptContainer.nativeBlocks`):
 * consecutive steps hang off one rule as a list, each head in the reading
 * face, filling its row so the activity and time sit at the right edge; the
 * caption wraps, the activity truncates within its share of the row, and the
 * time keeps a fixed column.
 */
export const OMP_STYLES = `
[data-role="omp.steps"] { padding-left: 10px; border-left: 1px solid var(--l1); }
[data-role="omp.steps"] > [data-role="omp.step"] + [data-role="omp.step"] { margin-top: 10px; }
[data-role="omp.step"] > .sf-section-head { padding: 3px 8px 3px 0; align-items: baseline; font-family: var(--sans); }
[data-role="omp.step"] > .sf-section-head > .sf-head { flex: 1 1 auto; min-width: 0; white-space: normal; overflow: visible; text-overflow: clip; }
[data-role="omp.step.summary"] { color: var(--t2); font-weight: 400; line-height: 1.5; }
[data-role="omp.step.meta"] { flex-shrink: 0; max-width: 50%; min-width: 0; }
[data-role="omp.step.tools"] { min-width: 0; flex-shrink: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: var(--t3); text-align: left; }
[data-role="omp.step.tools"] .sf-t-muted { color: var(--t3); }
[data-role="omp.step.tools"] .sf-t-dim { color: var(--t4); }
[data-role="omp.step.tools"] .sf-t-error { color: var(--bad); font-weight: 500; }
[data-role="omp.step.diff"] { flex-shrink: 0; font-size: 12px; font-variant-numeric: tabular-nums; }
[data-role="omp.step.duration"] { min-width: 52px; font-size: 12px; color: var(--t2); text-align: right; font-variant-numeric: tabular-nums; }
[data-role="omp.step"] > .sf-section-body { padding-top: 4px; padding-bottom: 2px; }
`;
