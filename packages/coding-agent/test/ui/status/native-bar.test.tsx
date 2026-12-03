/** @jsxImportSource @oh-my-pi/pi-tui */
/**
 * What Tern is sent of the status line outside the composer facts: the settings screen's live
 * preview bar, and the glyphs the model chip embeds (the active preset's, so a Nerd Font run can
 * travel as an `icon` span).
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createRoot, isUiNode, resolveChildren, signal, type UiNode } from "@oh-my-pi/pi-tui";
import { loadThemeSync } from "@oh-my-pi/pi-tui/theme/loader";
import { currentTheme, setCurrentTheme } from "@oh-my-pi/pi-tui/theme/runtime";
import { presetSymbols } from "@oh-my-pi/pi-tui/theme/symbols";
import type { StatusLineSettings } from "../../../src/modes/view-model/status-line/types";
import { StatusBarPreview } from "../../../src/ui/status/composer-facts";
import type { StatusFacts } from "../../../src/ui/status/facts";
import { effectiveStatusSettings, segmentView } from "../../../src/ui/status/segments";
import { createStatusLine } from "../../../src/ui/status/status-line";
import { corpusStatusFacts } from "./fixture";

/** The preview's root node for `facts` under the default preset. */
function preview(facts: StatusFacts): { root: UiNode; dispose(): void } {
	return createRoot(dispose => {
		const view = StatusBarPreview({ settings: () => ({ preset: "default" }), facts: signal(facts) });
		const built = typeof view === "function" ? (view as () => unknown)() : view;
		if (!isUiNode(built)) throw new Error("the preview must build one node");
		return { root: built, dispose };
	});
}

describe("status bar preview for Tern", () => {
	test("is the bare bar: pinned segments outlast the rest, the path shrinks first, clicks are advertised", () => {
		const { root, dispose } = preview(corpusStatusFacts());
		try {
			expect(root.kind).toBe("status");
			expect((root.props() as { role?: string }).role).toBe("omp.status");
			const segs = new Map(root.children().map(seg => [seg.key(), seg.props() as Record<string, unknown>]));
			const priority = (key: string): number => {
				const value = segs.get(key)?.priority;
				if (typeof value !== "number") throw new Error(`segment ${key} has no priority`);
				return value;
			};
			expect(segs.get("pi")).toMatchObject({ side: "left" });
			expect(segs.get("pi")?.actions).toBeUndefined();
			expect(segs.get("model")).toMatchObject({ actions: { click: "status.model" } });
			expect(segs.get("path")).toMatchObject({ min: { w: "12ch" }, actions: { click: "status.path" } });
			expect(segs.get("context_pct")).toMatchObject({ actions: { click: "status.context" } });
			// Pinned segments outlast every unpinned one.
			expect(priority("model")).toBeGreaterThan(priority("pi"));
			expect(priority("context_pct")).toBeGreaterThan(priority("pi"));
			expect(priority("pi")).toBeGreaterThan(priority("path"));
		} finally {
			dispose();
		}
	});

	test("puts extension statuses under the bar in the panel column", () => {
		const { root, dispose } = preview({ ...corpusStatusFacts(), hooks: ["lint ok"] });
		try {
			expect(root.kind).toBe("col");
			expect((root.props() as { role?: string }).role).toBe("omp.status.panel");
			const [bar, hook] = root.children();
			expect(bar?.kind).toBe("status");
			expect(hook?.props()).toMatchObject({ role: "omp.status.hook", text: "lint ok" });
		} finally {
			dispose();
		}
	});
});

describe("optional second status row for Tern", () => {
	/** The nodes the second row builds for `facts` under `settings`, while the caller holds them. */
	function secondary(
		settings: StatusLineSettings,
		facts: StatusFacts,
		native: boolean,
	): { nodes: readonly UiNode[]; dispose(): void } {
		return createRoot(dispose => {
			const line = createStatusLine({
				settings: () => settings,
				facts: () => facts,
				placement: signal({ bar: "full", gap: false, autocomplete: false }),
				native: () => native,
			});
			return { nodes: resolveChildren(() => line.secondary)(), dispose };
		});
	}
	const second: StatusLineSettings = {
		preset: "custom",
		leftSegments: ["pi"],
		rightSegments: [],
		secondaryLeftSegments: ["model"],
		secondaryRightSegments: ["context_pct"],
	};

	test("is a transparent `omp.status.secondary` bar carrying only its own segments, sides kept", () => {
		const { nodes, dispose } = secondary(second, corpusStatusFacts(), false);
		try {
			const [row] = nodes;
			expect(nodes).toHaveLength(1);
			expect(row?.kind).toBe("status");
			expect(row?.props()).toMatchObject({ role: "omp.status.secondary", transparent: true });
			const segs = new Map(row?.children().map(seg => [seg.key(), seg.props() as Record<string, unknown>]));
			expect([...segs.keys()].sort()).toEqual(["context_pct", "model"]);
			expect(segs.get("model")).toMatchObject({ side: "left" });
			expect(segs.get("context_pct")).toMatchObject({ side: "right" });
		} finally {
			dispose();
		}
	});

	test("keeps a gap below the row for the composer's context labels only where Tern draws it", () => {
		const ansi = secondary(second, corpusStatusFacts(), false);
		const native = secondary(second, corpusStatusFacts(), true);
		try {
			expect(ansi.nodes.map(node => node.kind)).toEqual(["status"]);
			expect(native.nodes.map(node => node.kind)).toEqual(["status", "spacer"]);
			expect(native.nodes[1]?.props()).toMatchObject({ size: "md" });
		} finally {
			ansi.dispose();
			native.dispose();
		}
	});

	test("draws neither the row nor its gap while both lists are empty", () => {
		const none: StatusLineSettings = { preset: "custom", leftSegments: ["pi"], rightSegments: [] };
		const { nodes, dispose } = secondary(none, corpusStatusFacts(), true);
		try {
			expect(nodes).toEqual([]);
		} finally {
			dispose();
		}
	});
});

describe("model chip glyphs", () => {
	const settings = effectiveStatusSettings({ preset: "default" });
	const facts: StatusFacts = { ...corpusStatusFacts(), advisor: { status: "idle", yielded: true } };
	let restoreTheme: () => void;
	beforeEach(() => {
		const theme = currentTheme();
		restoreTheme = () => setCurrentTheme(theme);
	});
	afterEach(() => restoreTheme());

	test("the advisor badge is the active preset's glyph", () => {
		for (const preset of ["nerd", "unicode"] as const) {
			setCurrentTheme(loadThemeSync("dark", { symbolPreset: preset }));
			const badge = segmentView("model", facts, settings)?.spans.find(span => span.s === "dim");
			expect(badge?.t).toBe(` ${presetSymbols(preset)["icon.advisorClosed"]}`);
		}
	});
});
