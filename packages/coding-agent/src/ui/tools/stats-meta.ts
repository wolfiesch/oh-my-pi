import type { TspText } from "@oh-my-pi/pi-wire";

/** The head `meta` item for a call's changed lines: `+8 −1`, `+8`, `−1`; undefined when nothing changed. */
export function statsMeta(added: number, removed: number): string | undefined {
	const parts = [added > 0 ? `+${added}` : undefined, removed > 0 ? `\u2212${removed}` : undefined].filter(Boolean);
	return parts.length > 0 ? parts.join(" ") : undefined;
}

/** The counts in a head `meta` item {@link statsMeta} wrote, else undefined. */
export function parseStatsMeta(item: TspText): { added: number; removed: number } | undefined {
	if (typeof item !== "string") return undefined;
	const match = /^(?:\+(\d+))?(?: ?\u2212(\d+))?$/.exec(item);
	if (!match || (match[1] === undefined && match[2] === undefined)) return undefined;
	return { added: Number(match[1] ?? 0), removed: Number(match[2] ?? 0) };
}
