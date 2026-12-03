import type { TspSpan, TspText } from "@oh-my-pi/pi-wire";

/** The head `meta` item for a call's changed lines: `+8 −1`, `+8`, `−1`; undefined when nothing changed. */
export function statsMeta(added: number, removed: number): string | undefined {
	const parts = [added > 0 ? `+${added}` : undefined, removed > 0 ? `\u2212${removed}` : undefined].filter(Boolean);
	return parts.length > 0 ? parts.join(" ") : undefined;
}

/** Signed line counts in the native edit colors; no span for an unchanged side. */
export function statsSpans(added: number, removed: number): TspSpan[] {
	const spans: TspSpan[] = [];
	if (added > 0) spans.push({ s: "ins", t: `+${added}` });
	if (removed > 0) spans.push({ s: "del", t: `${added > 0 ? "\u00a0" : ""}−${removed}` });
	return spans;
}

/** The counts in a plain or color-styled head meta item, else undefined. */
export function parseStatsMeta(item: TspText): { added: number; removed: number } | undefined {
	const text = typeof item === "string" ? item : item.map(span => span.t).join("");
	const match = /^(?:\+(\d+))?(?:[ \u00a0]?\u2212(\d+))?$/.exec(text);
	if (!match || (match[1] === undefined && match[2] === undefined)) return undefined;
	return { added: Number(match[1] ?? 0), removed: Number(match[2] ?? 0) };
}
