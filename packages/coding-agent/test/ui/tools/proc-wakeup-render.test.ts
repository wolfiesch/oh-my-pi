import { describe, expect, it } from "bun:test";
import { createRoot, resolveChildren, type UiNode } from "@oh-my-pi/pi-tui";
import { staticEnvironment } from "@oh-my-pi/pi-tui/term/paint";
import { describeTree } from "@oh-my-pi/pi-tui/testing/corpus";
import { loadThemeSync } from "@oh-my-pi/pi-tui/theme/loader";
import type { WakeupRecord } from "../../../src/async/wakeup-manager";
import { Settings } from "../../../src/config/settings";
import { parseInternalUrl } from "../../../src/internal-urls/parse";
import { ProcProtocolHandler } from "../../../src/internal-urls/proc-protocol";
import { PROC_EMPTY_TEXT } from "../../../src/tools/details/proc-render";
import type { ToolSession } from "../../../src/tools";
import "../../../src/ui/styles/tools/proc-read";
import { type ProcReadDetails, procReadPresenter } from "../../../src/ui/tools/proc-read";
import { ToolCall } from "../../../src/ui/transcript/tool-block";
import { plainToolRows } from "./screens";

const DUE = Date.UTC(2030, 0, 1, 12, 0, 0);
const DEADLINE = Date.UTC(2030, 0, 1, 13, 0, 0);
const PROMPT = "SECRET-PROMPT check the deploy";
const COMMAND = "SECRET-COMMAND curl https://internal.example";

const records: WakeupRecord[] = [
	{
		version: 1,
		id: "wake_1",
		owner: "owner",
		cwd: "/fixture",
		createdAt: DUE - 60_000,
		dueAt: DUE,
		state: "scheduled",
		delaySeconds: 60,
		prompt: PROMPT,
	},
	{
		version: 1,
		id: "wake_2",
		owner: "owner",
		cwd: "/fixture",
		createdAt: DUE - 60_000,
		dueAt: DUE,
		deadline: DEADLINE,
		baseline: "0:abc",
		state: "scheduled",
		delaySeconds: 60,
		prompt: PROMPT,
		check: { command: COMMAND, maxWaitSeconds: 3660 },
	},
];

function session(wakeups: WakeupRecord[]): ToolSession {
	return {
		cwd: process.cwd(),
		hasUI: true,
		getAgentId: () => "Main",
		getSessionId: () => "Main",
		getSessionFile: () => null,
		wakeupManager: {
			list: (state?: WakeupRecord["state"]) =>
				wakeups
					.filter(record => state === undefined || record.state === state)
					.map(record => structuredClone(record)),
		},
		settings: Settings.isolated({ "launch.enabled": false }),
	} as unknown as ToolSession;
}

async function readRoot(wakeups: WakeupRecord[]) {
	const resource = await new ProcProtocolHandler().resolve(parseInternalUrl("proc://"), { session: session(wakeups) });
	return {
		content: resource.content,
		details: resource.details?.proc as ProcReadDetails | undefined,
	};
}

const env = staticEnvironment(loadThemeSync("dark"));

/** The transcript rows of a `proc://` read that returned `text` and `details`. */
function renderTui(text: string, details: ProcReadDetails | undefined): string {
	const call = new ToolCall({
		id: "proc-1",
		name: "read",
		presenter: procReadPresenter,
		args: { path: "proc://" },
	});
	call.setExecutionStarted();
	call.updateResult({ content: [{ type: "text", text }], details: { proc: details } }, false);
	return plainToolRows(call, env, 160).join("\n");
}

/** The native tree (`describeTree`) of the presenter's body for a `proc://` read. */
function describeBody(text: string, details: ProcReadDetails | undefined): { nodes: unknown[]; serialized: string } {
	const view = procReadPresenter.result!(
		{ content: [{ type: "text", text }], details: { proc: details } },
		{ isPartial: false, executionStarted: true, expanded: false } as never,
		{ path: "proc://" },
	);
	const nodes = createRoot(dispose => {
		try {
			return resolveChildren(view.body!)().map(node => describeTree(node as UiNode, env));
		} finally {
			dispose();
		}
	});
	return { nodes, serialized: JSON.stringify(nodes) };
}

interface DescribedNode {
	k: string;
	key?: string;
	p?: Record<string, unknown>;
	c?: DescribedNode[];
}

function flatten(nodes: readonly unknown[] | undefined): DescribedNode[] {
	const out: DescribedNode[] = [];
	for (const node of (nodes ?? []) as DescribedNode[]) out.push(node, ...flatten(node.c));
	return out;
}

describe("proc:// wakeup timers in structured details", () => {
	it("exposes display-safe timer rows, never prompt or command", async () => {
		const { details } = await readRoot(records);
		expect(details?.wakeups).toEqual([
			{ id: "wake_1", state: "scheduled", dueAt: DUE },
			{ id: "wake_2", state: "scheduled", dueAt: DUE, deadline: DEADLINE },
		]);
		const serialized = JSON.stringify(details);
		expect(serialized).not.toContain("SECRET-PROMPT");
		expect(serialized).not.toContain("SECRET-COMMAND");
		expect(serialized).not.toContain("baseline");
	});

	it("lists only pending timers while retaining explicit ID inspection of terminal history", async () => {
		const history: WakeupRecord[] = Array.from({ length: 100 }, (_, index) => ({
			...records[0]!,
			id: `wake_${(index + 100).toString(16)}`,
			state: index % 2 === 0 ? "cancelled" : "claimed",
		}));
		const all = [...history, ...records];
		const { content, details } = await readRoot(all);
		expect(details?.wakeups?.map(record => record.id)).toEqual(records.map(record => record.id));
		for (const terminal of history) expect(content).not.toContain(terminal.id);
		const proc = new ProcProtocolHandler();
		for (const terminal of history.slice(0, 2)) {
			const inspected = await proc.resolve(parseInternalUrl(`proc://${terminal.id}`), { session: session(all) });
			expect(JSON.parse(inspected.content)).toEqual(terminal);
		}
		expect(all).toHaveLength(102);
	});

	it("renders each timer's id, state, and due time in the terminal table", async () => {
		const { content, details } = await readRoot(records);
		const rendered = renderTui(content, details);
		expect(rendered).toContain("2 timers");
		for (const id of ["wake_1", "wake_2"]) expect(rendered).toContain(id);
		expect(rendered).toContain("scheduled");
		expect(rendered).toContain("due 2030-01-01T12:00:00Z");
		expect(rendered).toContain("deadline 2030-01-01T13:00:00Z");
		expect(rendered).not.toContain(PROC_EMPTY_TEXT);
		expect(rendered).not.toContain("SECRET");
	});

	it("renders each timer in the native process table", async () => {
		const { content, details } = await readRoot(records);
		const { nodes, serialized } = describeBody(content, details);
		const items = flatten(nodes).filter(item => item.k === "item");
		expect(items.map(item => item.key)).toEqual(["wakeup:wake_1", "wakeup:wake_2"]);
		expect(serialized).toContain("scheduled");
		expect(serialized).toContain("due 2030-01-01T12:00:00Z");
		expect(serialized).toContain("deadline 2030-01-01T13:00:00Z");
		expect(serialized).not.toContain("SECRET");
	});

	it("shows terminal timer states without a relative due time", () => {
		const details: ProcReadDetails = {
			jobs: [],
			daemons: [],
			agents: [],
			wakeups: [{ id: "wake_3", state: "cancelled", dueAt: DUE }],
		};
		const rendered = renderTui("wake_3 [wakeup] cancelled", details);
		expect(rendered).toContain("wake_3");
		expect(rendered).toContain("cancelled");
		expect(rendered).toContain("due 2030-01-01T12:00:00Z");
		expect(rendered).not.toContain("overdue");
	});

	it("keeps the timer-aware empty state when nothing is listed", async () => {
		const { content, details } = await readRoot([]);
		expect(content).toBe(PROC_EMPTY_TEXT);
		expect(details?.wakeups).toEqual([]);
		expect(renderTui(content, details)).toContain(PROC_EMPTY_TEXT);
		const table = flatten(describeBody(content, details).nodes).find(item => item.k === "list");
		expect(table?.p).toMatchObject({ empty: PROC_EMPTY_TEXT });
	});

	it("preserves job and service rows next to timers", () => {
		const details: ProcReadDetails = {
			jobs: [{ id: "bg_1", type: "bash", status: "running", label: "build", durationMs: 1000 }],
			daemons: [
				{
					name: "web",
					id: "web",
					state: "running",
					pid: 100,
					createdAt: 0,
					startedAt: Date.now(),
					restartCount: 0,
					outputBytes: 0,
					persist: false,
					detached: false,
				},
			],
			wakeups: [{ id: "wake_1", state: "scheduled", dueAt: DUE }],
		};
		const rendered = renderTui("listing", details);
		for (const text of ["1 jobs", "1 services", "1 timers", "bg_1", "build", "web", "wake_1"])
			expect(rendered).toContain(text);
		const items = flatten(describeBody("listing", details).nodes).filter(item => item.k === "item");
		expect(items.map(item => item.key)).toEqual(["bg_1", "service:web", "wakeup:wake_1"]);
	});
});
