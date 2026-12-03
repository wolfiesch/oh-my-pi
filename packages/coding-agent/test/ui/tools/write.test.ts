import { expect, test } from "bun:test";
import { staticEnvironment } from "@oh-my-pi/pi-tui/term/paint";
import { loadThemeSync } from "@oh-my-pi/pi-tui/theme/loader";
import "../../../src/ui/styles/tools/write";
import type { ToolPresenter } from "../../../src/ui/tools/contract";
import { type WriteArgs, type WriteDetails, writePresenter } from "../../../src/ui/tools/write";
import { ToolCall } from "../../../src/ui/transcript/tool-block";
import { nativeToolTree, plainToolRows, toolScreenSuite } from "./screens";

// The screen capture fed the call a spinner frame until "spinner stopped", even after
// the args completed; the transcript spins the head only while args stream.
const capturePresenter: ToolPresenter<WriteArgs, WriteDetails> = {
	...writePresenter,
	call(args, state) {
		const view = writePresenter.call!(args, state);
		return view?.term?.call ? { ...view, term: { ...view.term, spinning: true } } : view;
	},
};

toolScreenSuite({ dir: "tools/write", name: "write", presenter: capturePresenter });

test("IRC writes paint the preset's direction arrow, receipt badge and error separator", () => {
	const env = staticEnvironment(loadThemeSync("dark", { symbolPreset: "nerd" }));
	const call = new ToolCall({
		id: "irc-1",
		name: "write",
		presenter: writePresenter,
		args: { path: "agent://Reviewer", content: "Take a look" },
	});
	call.setExecutionStarted();
	call.updateResult(
		{
			content: [],
			details: {
				message: { to: "Reviewer", receipts: [{ to: "Reviewer", outcome: "failed", error: "not running" }] },
			},
		},
		false,
	);
	const rows = plainToolRows(call, env);
	expect(rows).toContain(" IRC  Reviewer failed");
	expect(rows).toContain("  └─ Reviewer ⟨failed⟩ – not running");
});

test("default-preset broadcasts run the quote rail into the receipt branches", () => {
	const env = staticEnvironment(loadThemeSync("dark"));
	const call = new ToolCall({
		id: "irc-all",
		name: "write",
		presenter: writePresenter,
		args: { path: "agent://all", content: "Toolchain bug\nKeep proofs admitted" },
	});
	call.setExecutionStarted();
	const receipts = Array.from({ length: 9 }, (_, index) => ({ to: `Fixer${index}`, outcome: "injected" }));
	call.updateResult({ content: [], details: { message: { to: "all", receipts } } }, false);
	const rows = plainToolRows(call, env);
	const row = (text: string): string => rows.find(line => line.includes(text)) ?? "";

	const spine = row("Fixer0").indexOf("├─");
	expect(spine).not.toBe(-1);
	expect(row("Toolchain bug")[spine]).toBe("│");
	expect(row("Keep proofs admitted")[spine]).toBe("│");
	expect(row("1 more recipients").indexOf("└─")).toBe(spine);
});

test("default-preset messages without receipt branches keep the quote border", () => {
	const env = staticEnvironment(loadThemeSync("dark"));
	const call = new ToolCall({
		id: "irc-one",
		name: "write",
		presenter: writePresenter,
		args: { path: "agent://Reviewer", content: "Take a look" },
	});
	call.setExecutionStarted();
	call.updateResult(
		{ content: [], details: { message: { to: "Reviewer", receipts: [{ to: "Reviewer", outcome: "injected" }] } } },
		false,
	);
	expect(plainToolRows(call, env)).toContain("  ▏ Take a look");
});

test("write file badges label creations and show the signed result delta in both renderers", () => {
	const theme = loadThemeSync("dark", { symbolPreset: "ascii" });
	const env = staticEnvironment(theme);
	const left = theme.symbols.symbol("format.bracketLeft");
	const right = theme.symbols.symbol("format.bracketRight");
	const call = new ToolCall({
		id: "write-file",
		name: "write",
		presenter: writePresenter,
		args: { path: "an/otherwise/long/path/to/example.txt", content: "hello\nworld\n" },
	});
	call.setExecutionStarted();
	call.updateResult({ content: [], details: { fileChange: { operation: "create", added: 2, removed: 0 } } }, false);
	const created = plainToolRows(call, env, 32).find(Boolean);
	expect(created).toContain("Create:");
	expect(created).toContain(`${left}+2${right}`);
	expect(nativeToolTree(call, env)).toMatchObject({
		p: { title: "Create", meta: [[{ s: "ins", t: "+2" }]] },
	});

	call.updateResult({ content: [], details: { fileChange: { operation: "update", added: 1, removed: 2 } } }, false);
	const updated = plainToolRows(call, env).find(Boolean);
	expect(updated).toContain("Write:");
	expect(updated).toContain(`${left}+1/-2${right}`);
	expect(updated).not.toContain("3 lines");
	expect(nativeToolTree(call, env)).toMatchObject({
		p: {
			title: "Write",
			meta: [
				[
					{ s: "ins", t: "+1" },
					{ s: "del", t: "\u00a0−2" },
				],
			],
		},
	});

	call.updateResult({ content: [], details: { fileChange: { operation: "update", added: 0, removed: 0 } } }, false);
	expect(plainToolRows(call, env).find(Boolean)).not.toMatch(/3 lines|[+-]0/);
	expect(nativeToolTree(call, env)).not.toHaveProperty("p.meta");
});

test("write file badges label an empty creation without a zero count", () => {
	const env = staticEnvironment(loadThemeSync("dark"));
	const call = new ToolCall({ id: "empty", name: "write", args: { path: "empty.txt", content: "" } });
	call.setExecutionStarted();
	call.updateResult({ content: [], details: { fileChange: { operation: "create", added: 0, removed: 0 } } }, false);
	const header = plainToolRows(call, env).find(Boolean);
	expect(header).toContain("Create:");
	expect(header).not.toMatch(/[+-]0/);
	const native = nativeToolTree(call, env);
	expect(native).toMatchObject({ p: { title: "Create" } });
	expect(native).not.toHaveProperty("p.meta");
});

test("write file badges do not change old, pending, cancelled, failed, or non-file results", () => {
	const env = staticEnvironment(loadThemeSync("dark"));
	const fileChange = { operation: "create", added: 17, removed: 0 } as const;
	const call = new ToolCall({ id: "not-created", name: "write", args: { path: "old.txt", content: "x\ny" } });
	const legacyHead = { p: { title: "Write", meta: ["2 lines"] } };
	expect(nativeToolTree(call, env)).toMatchObject(legacyHead);
	call.setExecutionStarted();
	call.updateResult({ content: [], details: { fileChange } }, true);
	expect(nativeToolTree(call, env)).toMatchObject(legacyHead);
	call.seal();
	expect(nativeToolTree(call, env)).toMatchObject(legacyHead);
	expect(plainToolRows(call, env).join("\n")).not.toContain("+17");

	const finished = new ToolCall({ id: "finished", name: "write", args: { path: "old.txt", content: "x\ny" } });
	finished.setExecutionStarted();
	finished.updateResult({ content: [], details: {} }, false);
	expect(nativeToolTree(finished, env)).toMatchObject(legacyHead);
	expect(plainToolRows(finished, env).find(Boolean)).toContain("2 lines");
	finished.updateResult({ content: [], details: { fileChange, touchesNoFiles: true } }, false);
	expect(nativeToolTree(finished, env)).toMatchObject(legacyHead);
	finished.updateResult({ content: [], details: { fileChange }, isError: true }, false);
	expect(nativeToolTree(finished, env)).toMatchObject(legacyHead);
	expect(plainToolRows(finished, env).join("\n")).not.toContain("+17");
});
