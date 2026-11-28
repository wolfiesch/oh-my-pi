/**
 * Segments only the optional second row lists still drive the status line's own clocks: its `time`
 * segment ticks every second, and a bar with no `time` anywhere stops the timer.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "bun:test";
import { resetSettingsForTest, Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { disposeStatusLines, statusLine, statusSession } from "./helpers/session-status-line";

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

describe("second status row clock", () => {
	const start = new Date(2026, 10, 3, 9, 41, 0).getTime();

	it("ticks the facts' clock for a time segment only the second row lists", () => {
		vi.useFakeTimers({ now: start });
		const line = statusLine(statusSession(), {
			preset: "custom",
			leftSegments: [],
			rightSegments: [],
			secondaryLeftSegments: ["session"],
			secondaryRightSegments: ["time"],
			segmentOptions: { time: { format: "12h", showSeconds: true } },
		});
		expect(line.facts().now).toBe(start);

		vi.advanceTimersByTime(1_000);
		expect(line.facts().now).toBe(start + 1_000);
		vi.advanceTimersByTime(2_000);
		expect(line.facts().now).toBe(start + 3_000);
	});

	it("stays still when neither row lists a clock segment", () => {
		vi.useFakeTimers({ now: start });
		const line = statusLine(statusSession(), {
			preset: "custom",
			leftSegments: ["pi"],
			rightSegments: [],
			secondaryLeftSegments: ["session"],
		});

		vi.advanceTimersByTime(5_000);
		expect(line.facts().now).toBe(start);
	});
});
