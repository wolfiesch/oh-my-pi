/**
 * Composer predictions on the native bar: Accept for the ghost text Tab would insert, `N more` for the
 * alternatives list Tab opens over a draft that equals one of several predictions, and what a tap does.
 */
import { describe, expect, test } from "bun:test";
import { createRoot, type UiNode } from "@oh-my-pi/pi-tui";
import { bubbleEvent, keypathOf, pathTo } from "@oh-my-pi/pi-tui/dispatch";
import { corpusEnvironment } from "@oh-my-pi/pi-tui/testing/corpus";
import { paintNode } from "@oh-my-pi/pi-tui/term/paint";
import { Composer, type ComposerOptions, type ComposerWordCompletion } from "../../../src/ui/composer";
import { key, KEYS, sendKey } from "./harness";

function make(options: ComposerOptions = {}) {
	return createRoot(() => {
		const composer = new Composer(options);
		const type = (...keys: string[]) => {
			for (const k of keys) {
				if (k.length > 1 && !k.startsWith("\x1b") && k !== "\r")
					for (const ch of k) sendKey(composer.node, composer.field, key(ch));
				else sendKey(composer.node, composer.field, key(k));
			}
		};
		const accepted: number[] = [];
		const setChoices = (choices: readonly string[] | undefined) =>
			composer.setPredictions({ choices: () => choices, shown() {}, accepted: rank => void accepted.push(rank) });
		// Paint once so rows-based keys see a layout.
		paintNode(corpusEnvironment("dark"), composer.node, 80);
		return { composer, type, setChoices, accepted };
	});
}

/** The first node under `node` whose role is `role`. */
function byRole(node: UiNode, role: string): UiNode | undefined {
	if (node.props().role === role) return node;
	for (const child of node.children()) {
		const found = byRole(child, role);
		if (found) return found;
	}
	return undefined;
}

/** Dispatch the action a click on `target` carries, as the terminal and Tern backends do. */
function tap(composer: Composer, role: string): void {
	const target = byRole(composer.node, role);
	if (!target) throw new Error(`no ${role} node`);
	const path = pathTo([composer.node], target);
	const act = (target.props().actions as { click?: string } | undefined)?.click;
	if (!act) throw new Error(`${role} has no click action`);
	bubbleEvent(path, { type: "action", key: keypathOf(path), act, mods: [] });
}

const settle = async () => {
	for (let i = 0; i < 16; i++) await Promise.resolve();
};

describe("Accept on the composer bar", () => {
	test("appears for a shown prediction and inserts it as Tab would, without sending", () => {
		const sent: string[] = [];
		const { composer, type, setChoices, accepted } = make({ onSubmit: text => sent.push(text) });
		expect(byRole(composer.node, "omp.composer.accept")).toBeUndefined();

		setChoices(["run the tests"]);
		type("run");
		const accept = byRole(composer.node, "omp.composer.accept");
		expect(accept?.props()).toMatchObject({ text: "Accept", actions: { click: "accept" } });

		tap(composer, "omp.composer.accept");
		expect(composer.text()).toBe("run the tests");
		expect(sent).toEqual([]);
		expect(accepted).toEqual([0]);
		expect(byRole(composer.node, "omp.composer.accept")).toBeUndefined();
	});

	test("is never offered for a word completion, and a tap leaves the draft alone", () => {
		const { composer, type } = make();
		const words: ComposerWordCompletion = {
			revision: () => 0,
			getWordCompletion: (lines, line, col) => ((lines[line] ?? "").slice(0, col).endsWith("weath") ? "er" : null),
			wordCompletionFeedback() {},
		};
		composer.setWordCompletion(words);
		type("The weath");
		expect(byRole(composer.node, "omp.composer.accept")).toBeUndefined();
		// A stale tap (the control was there a moment ago) inserts nothing.
		bubbleEvent([composer.node], { type: "action", key: "", act: "accept", mods: [] });
		expect(composer.text()).toBe("The weath");
	});
});

describe("`N more` on the composer bar", () => {
	test("opens the alternatives list over an accepted prediction, and a tap on a row swaps the draft", async () => {
		const { composer, setChoices, accepted } = make();
		setChoices(["run the tests", "run the linter", "commit it"]);
		expect(byRole(composer.node, "omp.composer.alternatives")).toBeUndefined();

		tap(composer, "omp.composer.accept");
		expect(composer.text()).toBe("run the tests");
		expect(byRole(composer.node, "omp.composer.accept")).toBeUndefined();
		const more = byRole(composer.node, "omp.composer.alternatives");
		expect(more?.props()).toMatchObject({ text: "2 more", actions: { click: "alternatives" } });

		tap(composer, "omp.composer.alternatives");
		await settle();
		expect(byRole(composer.node, "omp.composer.alternatives")).toBeUndefined();
		const popup = byRole(composer.node, "omp.autocomplete");
		expect(popup).toBeDefined();
		const list = popup && byRole(popup, "omp.select")?.children()[0];
		expect(list?.kind).toBe("list");
		const path = pathTo([composer.node], list!);
		bubbleEvent(path, { type: "activate", key: keypathOf(path), item: "commit it" });
		expect(composer.text()).toBe("commit it");
		expect(byRole(composer.node, "omp.autocomplete")).toBeUndefined();
		expect(accepted).toEqual([0, 2]);
	});

	test("needs a draft that equals one of two or more predictions", () => {
		const { composer, type, setChoices } = make();
		setChoices(["run the tests", "run the linter"]);
		type("run the ");
		expect(byRole(composer.node, "omp.composer.alternatives")).toBeUndefined();
		type("tests");
		expect(composer.text()).toBe("run the tests");
		expect(byRole(composer.node, "omp.composer.alternatives")?.props()).toMatchObject({ text: "1 more" });
		setChoices(["run the tests"]);
		expect(byRole(composer.node, "omp.composer.alternatives")).toBeUndefined();
	});

	test("Tab lists the alternatives from a typed draft that equals a prediction", () => {
		const { composer, type, setChoices } = make();
		setChoices(["run the tests", "run the linter"]);
		type("run the linter", KEYS.tab!);
		expect(composer.completing()).toBe(true);
	});

	test("Right alone inserts, opens, and picks a prediction", () => {
		const { composer, type, setChoices, accepted } = make();
		setChoices(["run the tests", "ship it", "show the diff"]);

		type(KEYS.right!);
		expect(composer.text()).toBe("run the tests");
		type(KEYS.right!);
		expect(composer.completing()).toBe(true);
		type(KEYS.down!, KEYS.right!);

		expect(composer.completing()).toBe(false);
		expect(composer.text()).toBe("ship it");
		expect(accepted).toEqual([0, 1]);

		// Mid-line, Right stays cursor movement.
		type(KEYS.left!, KEYS.left!, KEYS.right!);
		expect(composer.completing()).toBe(false);
		expect(composer.cursor()).toBe(6);
	});

	test("a held Right settles on the open list, and Enter sends the inserted line", () => {
		const sent: string[] = [];
		const { composer, type, setChoices, accepted } = make({ onSubmit: text => sent.push(text) });
		setChoices(["run the tests", "ship it"]);

		type(...Array.from({ length: 6 }, () => KEYS.right!));
		expect(composer.completing()).toBe(true);
		expect(composer.text()).toBe("run the tests");
		type(KEYS.right!);
		expect(composer.completing()).toBe(true);
		type(KEYS.enter!);

		expect(composer.completing()).toBe(false);
		expect(sent).toEqual(["run the tests"]);
		expect(accepted).toEqual([0]);
	});

	test("cannot insert a stale prediction after the choices change with the list still open", () => {
		const { composer, type, setChoices, accepted } = make();
		setChoices(["run the tests", "ship it"]);
		type("run the tests", KEYS.tab!, KEYS.down!);
		expect(composer.completing()).toBe(true);

		setChoices(undefined);
		type(KEYS.tab!);
		expect(composer.text()).toBe("run the tests");
		expect(accepted).toEqual([]);
	});

	test("keeping the line already in the draft reports no accept, and Enter sends it", () => {
		const sent: string[] = [];
		const { composer, type, setChoices, accepted } = make({ onSubmit: text => sent.push(text) });
		setChoices(["run the tests", "ship it"]);
		type("ship it", KEYS.tab!);
		expect(composer.completing()).toBe(true);
		type(KEYS.tab!);
		expect(composer.completing()).toBe(false);
		expect(composer.text()).toBe("ship it");

		type(KEYS.tab!, KEYS.enter!);
		expect(composer.completing()).toBe(false);
		expect(sent).toEqual(["ship it"]);
		expect(accepted).toEqual([]);
	});
});
