import { expect, test } from "bun:test";
import { staticEnvironment } from "@oh-my-pi/pi-tui/term/paint";
import { loadThemeSync } from "@oh-my-pi/pi-tui/theme/loader";
import "../../../src/ui/styles/tools/edit";
import type { EditToolDetails } from "../../../src/tools/details/edit";
import type { ToolPresenter } from "../../../src/ui/tools/contract";
import { type EditArgs, editToolPresenter } from "../../../src/ui/tools/edit";
import { ToolCall } from "../../../src/ui/transcript/tool-block";
import { nativeToolTree, plainToolRows, toolScreenSuite } from "./screens";

// The screen capture fed the renderer a spinner frame until "spinner stopped", even after
// the args completed or while a result streamed; the transcript spins only while args stream.
const capturePresenter: ToolPresenter<EditArgs, EditToolDetails> = {
	...editToolPresenter,
	call(args, state) {
		const view = editToolPresenter.call!(args, state);
		return view && { ...view, term: { ...view.term, spinning: true } };
	},
	result(result, state, args) {
		const view = editToolPresenter.result!(result, state, args);
		return view && state.isPartial ? { ...view, term: { ...view.term, spinning: true } } : view;
	},
};

toolScreenSuite({ dir: "tools/edit", name: "edit", presenter: capturePresenter });

test("edit file badges show a standalone hashline delete without a diff body", () => {
	const env = staticEnvironment(loadThemeSync("dark"));
	const call = new ToolCall({
		id: "remove",
		name: "edit",
		args: { input: "[obsolete.txt#1A2B]\nREM" },
	});
	call.setRenderContext({ editMode: "hashline" });
	call.setExecutionStarted();
	call.updateResult(
		{ content: [], details: { op: "delete", path: "obsolete.txt", diff: "", deletedLines: 3 } },
		false,
	);
	expect(plainToolRows(call, env).filter(Boolean)).toEqual([expect.stringMatching(/Delete:.*obsolete\.txt.*-3/)]);
	expect(nativeToolTree(call, env)).toMatchObject({
		p: { title: "Delete", target: "obsolete.txt", meta: [[{ s: "del", t: "−3" }]], collapsible: false },
	});
});

test("edit file badges distinguish deletions, creations and failures in a mixed batch", () => {
	const env = staticEnvironment(loadThemeSync("dark"));
	const call = new ToolCall({ id: "batch", name: "apply_patch" });
	call.setExecutionStarted();
	call.updateResult(
		{
			content: [],
			isError: true,
			details: {
				diff: "+1|hello",
				perFileResults: [
					{ path: "obsolete.txt", diff: "", op: "delete", deletedLines: 4 },
					{ path: "empty.txt", diff: "", op: "delete", deletedLines: 0 },
					{ path: "created.txt", diff: "+1|hello", op: "create" },
					{ path: "failed.txt", diff: "-1|not deleted", op: "delete", deletedLines: 99, isError: true },
				],
			} satisfies EditToolDetails,
		},
		false,
	);
	const rows = plainToolRows(call, env);
	expect(rows).toContainEqual(expect.stringMatching(/Delete:.*obsolete\.txt.*-4/));
	expect(rows).toContainEqual(expect.stringMatching(/Delete:.*empty\.txt/));
	expect(rows).toContainEqual(expect.stringMatching(/Create:.*created\.txt.*\+1/));
	expect(rows.join("\n")).not.toMatch(/-99|[+-]0/);
	expect(nativeToolTree(call, env)).toMatchObject({
		p: {
			title: "Edit",
			meta: [
				[
					{ s: "ins", t: "+1" },
					{ s: "del", t: "\u00a0−4" },
				],
			],
		},
		c: [
			{
				p: {
					head: [
						{ s: "toolTitle", t: "Delete " },
						{ s: "path", t: "obsolete.txt" },
						{ s: "del", t: " −4" },
					],
				},
			},
			{
				p: {
					head: [
						{ s: "toolTitle", t: "Delete " },
						{ s: "path", t: "empty.txt" },
					],
				},
			},
			{
				p: {
					head: [
						{ s: "toolTitle", t: "Create " },
						{ s: "path", t: "created.txt" },
						{ s: "ins", t: " +1" },
					],
				},
			},
			{ p: { head: [{ s: "path", t: "failed.txt" }], tone: "error" } },
		],
	});
});
