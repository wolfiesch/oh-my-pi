/**
 * `wakeups` status segment: the pending count and the minutes until the next
 * wakeup, hidden while nothing is pending. The session status line follows the
 * session's wakeups, repaints on each minute boundary while a countdown shows
 * (and not otherwise), and the native composer carries the segment as a fact.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "bun:test";
import { createRoot, isUiNode, signal } from "@oh-my-pi/pi-tui";
import { corpusEnvironment, describeTree } from "@oh-my-pi/pi-tui/testing/corpus";
import { CUSTOM_STATUS_LINE_DEFAULTS, STATUS_LINE_SEGMENT_IDS } from "../src/config/status-line-schema";
import { resetSettingsForTest, Settings } from "../src/config/settings";
import { STATUS_LINE_PRESETS } from "../src/modes/view-model/status-line/presets";
import type { StatusLineWakeups } from "../src/modes/view-model/status-line/host";
import { composerFacts } from "../src/ui/status/composer-facts";
import { effectiveStatusSettings, segmentView } from "../src/ui/status/segments";
import {
	disposeStatusLines,
	lineText,
	segmentText,
	statusFacts,
	statusLine,
	statusSession,
} from "./helpers/session-status-line";

beforeAll(async () => {
	resetSettingsForTest();
	await Settings.init({ inMemory: true });
});

afterAll(() => {
	resetSettingsForTest();
});

afterEach(() => {
	disposeStatusLines();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

const NOW = new Date(2026, 10, 4, 16, 0, 0).getTime();
const MINUTE = 60_000;

function wakeupsAt(...items: { id: string; dueAt: number; conditional?: boolean }[]): StatusLineWakeups {
	const normalized = items.map(item => ({ id: item.id, dueAt: item.dueAt, conditional: item.conditional === true }));
	return {
		pending: normalized.length,
		conditional: normalized.filter(item => item.conditional).length,
		nextDueAt: normalized.length > 0 ? Math.min(...normalized.map(item => item.dueAt)) : null,
		items: normalized,
	};
}

/** The segment's text for `wakeups` pending at `NOW`. */
function shown(wakeups: StatusLineWakeups | null | undefined): string | null {
	return segmentText("wakeups", statusFacts({ now: NOW, ...(wakeups ? { wakeups } : {}) }));
}

describe("wakeups status-line segment", () => {
	it("is hidden when nothing is pending", () => {
		for (const wakeups of [undefined, null, wakeupsAt()]) {
			expect(shown(wakeups)).toBeNull();
			const facts = statusFacts({ now: NOW, ...(wakeups ? { wakeups } : {}) });
			expect(segmentView("wakeups", facts, effectiveStatusSettings({ preset: "custom" }))).toBeNull();
		}
	});

	it("shows the pending count and minutes until the next wakeup", () => {
		const wakeups = wakeupsAt({ id: "wake-1", dueAt: NOW + 4 * MINUTE + 30_000 });
		const text = shown(wakeups);
		expect(text).toContain("1 wakeup");
		expect(text).toContain("5m");

		const view = segmentView(
			"wakeups",
			statusFacts({ now: NOW, wakeups }),
			effectiveStatusSettings({ preset: "custom" }),
		);
		expect(view?.icon).toBe("time");
		expect(view?.spans.map(span => span.t).join("")).toContain("5m");
	});

	it("rounds up to a whole minute through the final minute and reads due once reached", () => {
		expect(shown(wakeupsAt({ id: "a", dueAt: NOW + 30_000 }))).toContain("1m");
		expect(shown(wakeupsAt({ id: "a", dueAt: NOW + MINUTE }))).toContain("1m");
		expect(shown(wakeupsAt({ id: "a", dueAt: NOW + MINUTE + 1 }))).toContain("2m");
		expect(shown(wakeupsAt({ id: "a", dueAt: NOW }))).toContain("due");
		expect(shown(wakeupsAt({ id: "a", dueAt: NOW - MINUTE }))).toContain("due");
	});

	it("formats countdowns past an hour as hours and padded minutes", () => {
		const text = shown(wakeupsAt({ id: "a", dueAt: NOW + 65 * MINUTE }, { id: "b", dueAt: NOW + 3 * 60 * MINUTE }));
		expect(text).toContain("2 wakeups");
		expect(text).toContain("1h05m");
		expect(shown(wakeupsAt({ id: "a", dueAt: NOW + 120 * MINUTE }))).toContain("2h00m");
	});

	it("lists each wakeup's local 12-hour due time and id in the tooltip, marking conditional ones", () => {
		const afternoon = new Date(2026, 10, 4, 17, 5).getTime();
		const morning = new Date(2026, 10, 5, 9, 0).getTime();
		const midnight = new Date(2026, 10, 5, 0, 30).getTime();
		const wakeups = wakeupsAt(
			{ id: "wake-morning", dueAt: morning },
			{ id: "wake-afternoon", dueAt: afternoon, conditional: true },
			{ id: "wake-midnight", dueAt: midnight },
		);
		const title = segmentView(
			"wakeups",
			statusFacts({ now: NOW, wakeups }),
			effectiveStatusSettings({ preset: "custom" }),
		)?.title;
		expect(title).toBeDefined();
		const lines = (title ?? "").split("\n");
		expect(lines[0]).toBe("Wakeups: 3 pending, 1 conditional");
		// Soonest first.
		expect(lines.slice(1)).toEqual([
			"5:05 PM  wake-afternoon  (conditional)",
			"12:30 AM  wake-midnight",
			"9:00 AM  wake-morning",
		]);
	});

	it("is a registered segment id shown by every preset", () => {
		expect(STATUS_LINE_SEGMENT_IDS).toContain("wakeups");
		expect(CUSTOM_STATUS_LINE_DEFAULTS.right).toContain("wakeups");
		for (const preset of Object.values(STATUS_LINE_PRESETS)) {
			expect(preset.rightSegments).toContain("wakeups");
		}
	});
});

/** A session whose wakeups the test sets, and the listeners watching them. */
function wakeupSession() {
	let snapshot: StatusLineWakeups | null = null;
	const listeners = new Set<() => void>();
	const session = statusSession({
		getWakeups: () => snapshot,
		subscribeWakeups: (listener: () => void) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
	});
	const update = (next: StatusLineWakeups | null) => {
		snapshot = next;
		for (const listener of listeners) listener();
	};
	return { session, update, listeners };
}

describe("pending wakeups in the status line", () => {
	it("follows the session's wakeups, repaints each minute while counting down, then stops and unsubscribes", () => {
		vi.useFakeTimers({ now: NOW });
		const { session, update, listeners } = wakeupSession();
		const line = statusLine(session, { preset: "custom", leftSegments: [], rightSegments: ["wakeups"] });
		expect(listeners.size).toBe(1);
		expect(line.facts().wakeups).toBeUndefined();
		expect(lineText(line)).not.toContain("wakeup");

		update(wakeupsAt({ id: "wake_123", dueAt: NOW + 4 * MINUTE }));
		expect(line.facts().wakeups?.pending).toBe(1);
		expect(lineText(line)).toContain("4m");

		vi.advanceTimersByTime(MINUTE);
		expect(line.facts().now).toBe(NOW + MINUTE);
		expect(lineText(line)).toContain("3m");

		update(null);
		expect(line.facts().wakeups).toBeUndefined();
		expect(lineText(line)).not.toContain("wakeup");
		const idle = line.facts().now;
		vi.advanceTimersByTime(5 * MINUTE);
		expect(line.facts().now).toBe(idle);

		line.dispose();
		expect(listeners.size).toBe(0);
	});

	it("keeps the clock still while no wakeups segment is configured", () => {
		vi.useFakeTimers({ now: NOW });
		const { session, update } = wakeupSession();
		const line = statusLine(session, { preset: "custom", leftSegments: [], rightSegments: ["cost"] });
		update(wakeupsAt({ id: "wake_123", dueAt: NOW + 4 * MINUTE }));
		expect(line.facts().wakeups).toBeUndefined();
		const settled = line.facts().now;
		vi.advanceTimersByTime(3 * MINUTE);
		expect(line.facts().now).toBe(settled);
	});

	it("carries the wakeups segment to the native composer as a fact", () => {
		const env = corpusEnvironment("dark");
		createRoot(dispose => {
			try {
				const base = statusFacts({ now: NOW });
				const facts = signal(base);
				const { extras } = composerFacts({
					settings: () => ({ preset: "custom", leftSegments: [], rightSegments: ["wakeups"] }),
					facts,
					click: action => ({ click: action }),
				});
				if (!isUiNode(extras)) throw new Error("Expected the composer extras node");
				expect(describeTree(extras, env)).not.toHaveProperty("c");

				facts.set({ ...base, wakeups: wakeupsAt({ id: "wake_123", dueAt: NOW + 4 * MINUTE }) });
				const tree = describeTree(extras, env) as {
					c?: { k: string; key?: string; p?: { spans?: { t: string }[] } }[];
				};
				expect(tree.c?.map(child => child.key)).toEqual(["wakeups"]);
				expect(tree.c?.[0]?.p?.spans?.map(part => part.t).join("")).toContain("4m");
			} finally {
				dispose();
			}
		});
	});
});
