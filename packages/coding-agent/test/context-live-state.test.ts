import { describe, expect, it, setSystemTime, spyOn } from "bun:test";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { UserMessage } from "@oh-my-pi/pi-ai";
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { ChangeJournal } from "@oh-my-pi/pi-coding-agent/commit/selective/journal";
import { AgentRegistry } from "@oh-my-pi/pi-coding-agent/registry/agent-registry";
import {
	CONTEXT_LIVE_STATE_ENTRY_TYPE,
	captureContextLiveState,
	formatContextLiveState,
	getContextLiveState,
	MAX_CONTEXT_LIVE_STATE_BYTES,
	recordContextLiveState,
} from "@oh-my-pi/pi-coding-agent/session/context-live-state";
import { CONTEXT_NOTES_ENTRY_TYPE } from "@oh-my-pi/pi-coding-agent/session/context-notes";
import { buildSessionContext } from "@oh-my-pi/pi-coding-agent/session/session-context";
import { SessionManager } from "@oh-my-pi/pi-coding-agent/session/session-manager";
import { ContextNotesTool } from "@oh-my-pi/pi-coding-agent/tools/context-notes";
import type { ToolSession } from "@oh-my-pi/pi-coding-agent/tools/index";
import { TempDir } from "@oh-my-pi/pi-utils";
import { $ } from "bun";
import { collectContextLiveStateMetrics, expectCounter, histogram } from "./helpers/context-live-state-metrics";

function user(text: string): UserMessage {
	return { role: "user", content: text, timestamp: Date.now() };
}

function messageText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content.map(part => (part && typeof part === "object" && "text" in part ? String(part.text) : "")).join("");
}

async function gitRepo(root: string): Promise<void> {
	await fs.mkdir(root, { recursive: true });
	await fs.writeFile(path.join(root, "a.txt"), "a\n");
	await fs.writeFile(path.join(root, "c.txt"), "c\n");
	await $`git init -q -b main && git config user.email tester@example.com && git config user.name Tester && git config commit.gpgsign false && git add -A && git commit -q -m baseline`
		.cwd(root)
		.quiet();
	await $`git update-ref refs/remotes/origin/main HEAD && git symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/main && git switch -q -c feature`
		.cwd(root)
		.quiet();
}

describe("context notebook live state", () => {
	it("lists only files the agent tree edited that are still uncommitted, commits ahead, and running subagents", async () => {
		using tempDir = TempDir.createSync("@omp-context-live-state-");
		const root = await fs.realpath(tempDir.path());
		const repo = path.join(root, "repo");
		const outside = path.join(root, "loose");
		const artifactsDir = path.join(root, "artifacts");
		await gitRepo(repo);
		await fs.mkdir(outside);
		const journal = ChangeJournal.at(artifactsDir);
		const edit = (agent: string, parent: string | undefined, file: string, after: string) =>
			journal.recordChange({ agent, parent, tool: "edit", path: file, before: null, after });

		// Edited a minute before the context reset: left out even though it is still uncommitted.
		await fs.writeFile(path.join(repo, "c.txt"), "c changed\n");
		setSystemTime(new Date(Date.now() - 60_000));
		try {
			edit("Main", undefined, path.join(repo, "c.txt"), "c changed\n");
		} finally {
			setSystemTime();
		}
		const manager = SessionManager.inMemory();
		manager.appendResetBoundary();

		await fs.writeFile(path.join(repo, "a.txt"), "a changed\n");
		edit("Main", undefined, path.join(repo, "a.txt"), "a changed\n");
		await fs.writeFile(path.join(repo, "committed.txt"), "done\n");
		edit("Main", undefined, path.join(repo, "committed.txt"), "done\n");
		await $`git add committed.txt && git commit -q -m "add committed file"`.cwd(repo).quiet();
		await fs.writeFile(path.join(repo, "b.txt"), "b\n");
		edit("0-Scout", "Main", path.join(repo, "b.txt"), "b\n");
		await fs.writeFile(path.join(repo, "other.txt"), "other\n");
		edit("Elsewhere", undefined, path.join(repo, "other.txt"), "other\n");
		await fs.writeFile(path.join(outside, "notes.txt"), "loose\n");
		edit("Main", undefined, path.join(outside, "notes.txt"), "loose\n");
		await journal.flush();

		const registry = new AgentRegistry();
		registry.register({ id: "0-Scout", displayName: "Scout", kind: "sub", parentId: "Main", session: null });
		registry.register({
			id: "1-Done",
			displayName: "Done",
			kind: "sub",
			parentId: "Main",
			session: null,
			status: "idle",
		});
		registry.register({ id: "2-Other", displayName: "Other", kind: "sub", parentId: "Elsewhere", session: null });

		const head = (await $`git rev-parse HEAD`.cwd(repo).quiet().text()).trim().slice(0, 9);
		const text = await captureContextLiveState({
			agentId: "Main",
			agentRegistry: registry,
			artifactsDir,
			branch: manager.getBranch(),
		});
		expect(text).toBe(
			[
				`Repo ${repo} (feature @ ${head})`,
				"  Uncommitted edits: b.txt, a.txt",
				`  Ahead of origin/main by 1: ${head} add committed file`,
				`Edited outside git: ${path.join(outside, "notes.txt")}`,
				"Running subagents: 0-Scout (Scout)",
			].join("\n"),
		);
	});

	it("caps long lists and the whole section", () => {
		const files = Array.from({ length: 8 }, (_, index) => `f${index}.ts`);
		expect(
			formatContextLiveState({
				repos: [
					{
						root: "/work/repo",
						head: "main @ 123456789",
						uncommitted: files,
						ahead: { base: "origin/main", total: 5, commits: ["a1 one", "a2 two", "a3 three"] },
					},
				],
				outsideGit: [],
				runningSubagents: [],
			}),
		).toBe(
			[
				"Repo /work/repo (main @ 123456789)",
				"  Uncommitted edits: f0.ts, f1.ts, f2.ts, f3.ts, f4.ts, f5.ts (+2 more)",
				"  Ahead of origin/main by 5: a1 one; a2 two; a3 three (+2 more)",
			].join("\n"),
		);
		expect(formatContextLiveState({ repos: [], outsideGit: [], runningSubagents: [] })).toBe("");

		const longName = "x".repeat(300);
		const huge = formatContextLiveState({
			repos: Array.from({ length: 12 }, (_, index) => ({
				root: `/work/repo-${index}`,
				head: "main @ 123456789",
				uncommitted: Array.from({ length: 6 }, () => longName),
			})),
			outsideGit: [],
			runningSubagents: [],
		});
		expect(Buffer.byteLength(huge, "utf8")).toBeLessThanOrEqual(MAX_CONTEXT_LIVE_STATE_BYTES);
		expect(huge).toMatch(/\(\+\d+ more lines\)$/);
	});

	it("journals a snapshot only when it changed and renders it after a rollover without notes", () => {
		const manager = SessionManager.inMemory();
		manager.appendMessage(user("first assignment"));
		const kept = manager.appendMessage(user("second assignment"));
		manager.appendCompaction("Context rollover", undefined, kept, 100, {
			details: { kind: "experimental-context-rollover", version: 1 },
		});
		expect(recordContextLiveState(manager, "")).toBeUndefined();
		const first = recordContextLiveState(manager, "Running subagents: 0-Scout");
		expect(first).toBeDefined();
		expect(recordContextLiveState(manager, "Running subagents: 0-Scout")).toBeUndefined();
		expect(
			manager
				.getBranch()
				.filter(entry => entry.type === "custom" && entry.customType === CONTEXT_LIVE_STATE_ENTRY_TYPE),
		).toHaveLength(1);

		const { messages } = buildSessionContext(manager.getBranch());
		expect(messages[0]?.role).toBe("compactionSummary");
		const notebook = messages[1];
		expect(notebook?.role).toBe("custom");
		if (notebook?.role !== "custom") throw new Error("expected the notebook message");
		expect(notebook.customType).toBe(CONTEXT_NOTES_ENTRY_TYPE);
		const rendered = messageText(notebook.content);
		expect(rendered).toContain("## Live state\nRunning subagents: 0-Scout");
		expect(rendered).not.toContain("Latest notebook revision");

		manager.appendResetBoundary();
		expect(getContextLiveState(manager.getBranch())).toBeUndefined();
	});

	it("measures fresh reads and saves without exporting notebook content or journaling reads", async () => {
		await using telemetry = collectContextLiveStateMetrics();
		const manager = SessionManager.inMemory();
		const registry = new AgentRegistry();
		const session: ToolSession = {
			cwd: "/tmp",
			hasUI: false,
			settings: Settings.isolated({ "compaction.experimentalContextManagement": true }),
			getSessionFile: () => null,
			getSessionId: () => manager.getSessionId(),
			getSessionSpawns: () => null,
			getAgentId: () => "Main",
			agentRegistry: registry,
			sessionManager: manager,
		};
		const tool = ContextNotesTool.createIf(session);
		if (!tool) throw new Error("expected context notes tool");

		await tool.execute("read-before-save", {});

		registry.register({ id: "0-Scout", displayName: "Scout", kind: "sub", parentId: "Main", session: null });
		await tool.execute("save", { text: "my notes" });
		expect(getContextLiveState(manager.getBranch())?.text).toBe("Running subagents: 0-Scout (Scout)");
		await tool.execute("matching-read", {});

		registry.register({ id: "1-Hunt", displayName: "Hünt", kind: "sub", parentId: "Main", session: null });
		const entries = manager.getBranch().length;
		const read = await tool.execute("read", {});
		expect(read.content).toEqual([
			{
				type: "text",
				text: "## Live state\nRunning subagents: 0-Scout (Scout), 1-Hunt (Hünt)\n\n## Agent notes\nmy notes",
			},
		]);
		expect(manager.getBranch()).toHaveLength(entries);
		expect(getContextLiveState(manager.getBranch())?.text).toBe("Running subagents: 0-Scout (Scout)");

		registry.setStatus("0-Scout", "idle");
		registry.setStatus("1-Hunt", "idle");
		expect((await tool.execute("changed-empty-read", {})).details?.liveState).toBeUndefined();
		await tool.execute("empty-save", { text: "my notes" });
		expect(getContextLiveState(manager.getBranch())?.text).toBe("");
		await tool.execute("matching-empty-read", {});

		const unavailable = spyOn(registry, "list").mockImplementationOnce(() => {
			throw new Error("Private registry error: /fixture/secret");
		});
		try {
			expect((await tool.execute("failed-capture", {})).content).toEqual([{ type: "text", text: "my notes" }]);
		} finally {
			unavailable.mockRestore();
		}
		const abort = new AbortController();
		const abortedRead = tool.execute("aborted-capture", {}, abort.signal);
		abort.abort(new Error("Private abort cause"));
		await expect(abortedRead).rejects.toThrow("Operation aborted");

		const observed = await telemetry.collect();
		const metric = (suffix: string) => observed.get(`omp.context.live_state.${suffix}`);
		expectCounter(metric("captures"), "{capture}", [
			{ trigger: "read", outcome: "empty", value: 3 },
			{ trigger: "read", outcome: "nonempty", value: 2 },
			{ trigger: "read", outcome: "error", value: 1 },
			{ trigger: "read", outcome: "aborted", value: 1 },
			{ trigger: "save", outcome: "nonempty", value: 1 },
			{ trigger: "save", outcome: "empty", value: 1 },
		]);
		expectCounter(metric("read_comparisons"), "{read}", [
			{ comparison: "uninitialized", value: 1 },
			{ comparison: "match", value: 2 },
			{ comparison: "changed", value: 2 },
		]);
		const duration = histogram(metric("capture.duration"), "ms");
		expect(duration).toHaveLength(2);
		expect(duration.map(({ attributes, value }) => ({ attributes, count: value.count }))).toEqual(
			expect.arrayContaining([
				{ attributes: { trigger: "read" }, count: 7 },
				{ attributes: { trigger: "save" }, count: 2 },
			]),
		);
		for (const { value } of duration) {
			expect(value.min).toBeGreaterThanOrEqual(0);
			expect(value.buckets.boundaries).toContain(5);
		}
		const size = histogram(metric("header.size"), "By");
		const firstBytes = Buffer.byteLength("Running subagents: 0-Scout (Scout)", "utf8");
		const freshBytes = Buffer.byteLength("Running subagents: 0-Scout (Scout), 1-Hunt (Hünt)", "utf8");
		expect(size.map(({ attributes, value }) => ({ attributes, count: value.count, sum: value.sum }))).toEqual(
			expect.arrayContaining([
				{ attributes: { trigger: "read" }, count: 2, sum: firstBytes + freshBytes },
				{ attributes: { trigger: "save" }, count: 1, sum: firstBytes },
			]),
		);
		expect(size).toHaveLength(2);
		for (const { value } of size) expect(value.buckets.boundaries).toContain(MAX_CONTEXT_LIVE_STATE_BYTES);
	});
});
