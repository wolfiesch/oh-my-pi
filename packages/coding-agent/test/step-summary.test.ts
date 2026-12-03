import { afterEach, describe, expect, it, vi } from "bun:test";
import * as ai from "@oh-my-pi/pi-ai";
import type { AssistantMessage, Model, ToolResultMessage } from "@oh-my-pi/pi-ai";
import type { ModelRegistry } from "@oh-my-pi/pi-coding-agent/config/model-registry";
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import type { CostGateApi } from "@oh-my-pi/pi-coding-agent/session/cost-gate";
import {
	buildStepDigest,
	normalizeStepSummary,
	STEP_SUMMARY_CUSTOM_TYPE,
	stepSummariesFromEntries,
	StepSummarizer,
} from "@oh-my-pi/pi-coding-agent/step-summary/step-summarizer";

function assistant(content: AssistantMessage["content"]): AssistantMessage {
	return {
		role: "assistant",
		content,
		api: "anthropic-messages",
		provider: "anthropic",
		model: "claude-sonnet-4-5",
		stopReason: "toolUse",
		usage: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 0,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		timestamp: 1,
	};
}

function result(toolCallId: string, text: string, isError = false): ToolResultMessage {
	return {
		role: "toolResult",
		toolCallId,
		toolName: "bash",
		content: [{ type: "text", text }],
		isError,
		timestamp: 2,
	};
}

describe("buildStepDigest", () => {
	it("skips steps without tool calls: their reply already says what happened", () => {
		expect(buildStepDigest({ message: assistant([{ type: "text", text: "All done." }]), toolResults: [] })).toBe(
			undefined,
		);
	});

	it("pairs each call with its result, flags failures, and stays bounded for huge output", () => {
		const digest = buildStepDigest({
			request: "fix the build",
			message: assistant([
				{ type: "toolCall", id: "a", name: "bash", arguments: { command: "bun check" } },
				{ type: "toolCall", id: "b", name: "read", arguments: { path: "big.log" } },
				{ type: "toolCall", id: "c", name: "bash", arguments: { command: "sleep 1" } },
			]),
			toolResults: [result("b", "x".repeat(100_000)), result("a", "error TS2339", true)],
		});
		expect(digest).toContain("Request: fix the build");
		expect(digest).toContain("Result 1 (error): error TS2339");
		expect(digest).toContain("Result 3: (none)");
		expect(digest?.length).toBeLessThanOrEqual(6000);
	});

	it("includes context and intent while distinguishing an empty result from a missing result", () => {
		const digest = buildStepDigest(
			{
				message: assistant([
					{ type: "thinking", thinking: "Inspect the query plan." },
					{ type: "text", text: "Checking indexes." },
					{ type: "toolCall", id: "a", name: "bash", intent: "List indexes", arguments: {} },
				]),
				toolResults: [result("a", "")],
			},
			["Opened the schema", "Found the query"],
		);
		expect(digest).not.toContain("Request:");
		expect(digest).toContain("Earlier steps: Opened the schema; Found the query");
		expect(digest).toContain("Thinking: Inspect the query plan.");
		expect(digest).toContain("Said: Checking indexes.");
		expect(digest).toContain("Call 1: bash (List indexes) {}");
		expect(digest).toContain("Result 1: (empty)");
	});
});

describe("normalizeStepSummary", () => {
	it("reduces a chatty reply to one plain caption line", () => {
		expect(normalizeStepSummary('\n- **Summary:** "Fixed the `add` operator in calc.py."\nMore detail')).toBe(
			"Fixed the add operator in calc.py",
		);
		expect(normalizeStepSummary("Raised max_tokens in the `_retry` helper.")).toBe(
			"Raised max_tokens in the _retry helper",
		);
		expect(normalizeStepSummary("  \n ** \n")).toBe(undefined);
		expect(normalizeStepSummary("word ".repeat(60))?.length).toBe(120);
	});
});

describe("stepSummariesFromEntries", () => {
	it("restores captions by message timestamp and ignores malformed or foreign entries", () => {
		const summaries = stepSummariesFromEntries([
			{
				type: "custom",
				customType: STEP_SUMMARY_CUSTOM_TYPE,
				data: { messageTimestamp: 10, summary: "Ran the tests" },
			},
			{
				type: "custom",
				customType: STEP_SUMMARY_CUSTOM_TYPE,
				data: { messageTimestamp: "11", summary: "bad stamp" },
			},
			{ type: "custom", customType: STEP_SUMMARY_CUSTOM_TYPE, data: { messageTimestamp: 12, summary: "" } },
			{ type: "custom", customType: STEP_SUMMARY_CUSTOM_TYPE, data: null },
			{ type: "custom", customType: "other", data: { messageTimestamp: 13, summary: "not ours" } },
			{ type: "message", data: { messageTimestamp: 14, summary: "not custom" } },
		]);
		expect([...summaries]).toEqual([[10, "Ran the tests"]]);
	});
});

describe("StepSummarizer requests", () => {
	afterEach(() => vi.restoreAllMocks());

	const model = { provider: "deepseek", id: "deepseek-flash", api: "openai-completions" } as Model;
	const registry = {
		getAvailable: () => [model],
		getApiKey: async () => "key",
		resolver: () => "key",
	} as unknown as ModelRegistry;
	const step = {
		message: assistant([{ type: "toolCall", id: "a", name: "bash", arguments: { command: "bun check" } }]),
		toolResults: [result("a", "ok")],
	};
	const failure = (errorStatus: number, errorMessage: string) =>
		({ role: "assistant", content: [], stopReason: "error", errorStatus, errorMessage }) as never;

	function summarizer(onUnavailable: (message: string) => void): StepSummarizer {
		return new StepSummarizer({
			settings: Settings.isolated({ modelRoles: { tiny: "deepseek/deepseek-flash" } }),
			registry,
			sessionId: "s",
			onUnavailable,
		});
	}

	it("reports a billing rejection once, naming the model and the provider's reason", async () => {
		const complete = vi
			.spyOn(ai, "completeSimple")
			.mockResolvedValue(failure(402, "402 Insufficient Balance (type=insufficient_balance_error)"));
		const onUnavailable = vi.fn();
		const service = summarizer(onUnavailable);

		expect(await service.summarize(step)).toBeUndefined();
		expect(await service.summarize(step)).toBeUndefined();

		expect(complete).toHaveBeenCalledTimes(2);
		expect(onUnavailable).toHaveBeenCalledTimes(1);
		expect(onUnavailable.mock.calls[0]?.[0]).toContain("deepseek/deepseek-flash");
		expect(onUnavailable.mock.calls[0]?.[0]).toContain("402 Insufficient Balance");
	});

	it("stays quiet for transient failures", async () => {
		vi.spyOn(ai, "completeSimple").mockResolvedValue(failure(500, "500 Internal Server Error"));
		const onUnavailable = vi.fn();

		expect(await summarizer(onUnavailable).summarize(step)).toBeUndefined();

		expect(onUnavailable).not.toHaveBeenCalled();
	});

	it("sends nothing once the session's cost cap is reached", async () => {
		const complete = vi.spyOn(ai, "completeSimple");
		const costGate = { check: () => ({ reason: "cap" }), record: vi.fn() } as unknown as CostGateApi;
		const service = new StepSummarizer({
			settings: Settings.isolated({ modelRoles: { tiny: "deepseek/deepseek-flash" } }),
			registry,
			sessionId: "s",
			costGate: () => costGate,
		});

		expect(await service.summarize(step)).toBeUndefined();

		expect(complete).not.toHaveBeenCalled();
	});

	it("never captions on antigravity-cli, even when the tiny role names it", async () => {
		const agy = { provider: "antigravity-cli", id: "gemini-4-carbon", api: "antigravity-acp" } as Model;
		const complete = vi.spyOn(ai, "completeSimple");
		const onUnavailable = vi.fn();
		const service = new StepSummarizer({
			settings: Settings.isolated({ modelRoles: { tiny: "antigravity-cli/gemini-4-carbon" } }),
			registry: { ...registry, getAvailable: () => [agy] } as unknown as ModelRegistry,
			sessionId: "s",
			onUnavailable,
		});

		expect(await service.summarize(step)).toBeUndefined();

		expect(complete).not.toHaveBeenCalled();
		expect(onUnavailable).not.toHaveBeenCalled();
	});

	it("captions on a non-Antigravity model when an Antigravity one is also available", async () => {
		const agy = { provider: "antigravity-cli", id: "gemini-4-carbon", api: "antigravity-acp" } as Model;
		const reply = {
			role: "assistant",
			content: [{ type: "text", text: "Ran the build checks; all passed" }],
			stopReason: "stop",
		} as never;
		const complete = vi.spyOn(ai, "completeSimple").mockResolvedValue(reply);
		const service = new StepSummarizer({
			settings: Settings.isolated({ modelRoles: { tiny: "deepseek/deepseek-flash" } }),
			registry: { ...registry, getAvailable: () => [agy, model] } as unknown as ModelRegistry,
			sessionId: "s",
		});

		expect(await service.summarize(step)).toBe("Ran the build checks; all passed");
		expect(complete.mock.calls[0]?.[0]).toBe(model);
	});

	it("charges each reply to the cost gate and hands it over for the usage journal", async () => {
		const reply = {
			role: "assistant",
			content: [{ type: "text", text: "Ran the build checks; all passed" }],
			stopReason: "stop",
			usage: { cost: { total: 0.002 } },
		} as never;
		vi.spyOn(ai, "completeSimple").mockResolvedValue(reply);
		const record = vi.fn();
		const onUsage = vi.fn();
		const service = new StepSummarizer({
			settings: Settings.isolated({ modelRoles: { tiny: "deepseek/deepseek-flash" } }),
			registry,
			sessionId: "s",
			costGate: () => ({ check: () => undefined, record }) as unknown as CostGateApi,
		});

		expect(await service.summarize(step, onUsage)).toBe("Ran the build checks; all passed");

		expect(record).toHaveBeenCalledWith(0.002);
		expect(onUsage).toHaveBeenCalledWith(reply);
	});

	const waited = (jobs: readonly Record<string, unknown>[]) => ({
		message: assistant([{ type: "toolCall", id: "w", name: "wait", arguments: {} }]),
		toolResults: [{ ...result("w", "…"), toolName: "wait", details: { op: "wait", jobs } }],
	});
	const job = (id: string, status: string, extra: Record<string, unknown> = {}) => ({
		id,
		type: "bash",
		status,
		label: `cmd ${id}`,
		durationMs: 1000,
		...extra,
	});

	it("captions a wait-only step from its job snapshots without a model request, and not at all while nothing settled", async () => {
		const complete = vi.spyOn(ai, "completeSimple");
		const service = summarizer(() => {});

		// Every job still running: the wait brought no news.
		expect(await service.summarize(waited([job("bg_1", "running"), job("bg_2", "running")]))).toBe(undefined);
		expect(
			await service.summarize(
				waited([job("bg_1", "failed", { intent: "Run the\ttui tests", exitCode: 1 }), job("bg_2", "running")]),
			),
		).toBe("Failed (exit 1): Run the tui tests; 1 still running");
		expect(await service.summarize(waited([job("bg_2", "completed")]))).toBe("Finished: cmd bg_2");
		expect(await service.summarize(waited([job("a", "completed"), job("b", "completed")]))).toBe("2 jobs finished");
		expect(
			await service.summarize(
				waited([job("a", "completed"), job("b", "completed"), job("c", "cancelled"), job("d", "running")]),
			),
		).toBe("3 jobs settled: 1 cancelled, 2 finished; 1 still running");
		expect(complete).not.toHaveBeenCalled();
	});

	it("still asks the model about a wait that failed or shares its step with other tools", async () => {
		const reply = {
			role: "assistant",
			content: [{ type: "text", text: "Checked the job" }],
			stopReason: "stop",
		} as never;
		const complete = vi.spyOn(ai, "completeSimple").mockResolvedValue(reply);
		const service = summarizer(() => {});
		const errored = waited([job("bg_1", "running")]);
		errored.toolResults[0]!.isError = true;
		expect(await service.summarize(errored)).toBe("Checked the job");
		const mixed = waited([job("bg_1", "running")]);
		mixed.message.content.push({ type: "toolCall", id: "a", name: "bash", arguments: { command: "ls" } });
		expect(await service.summarize(mixed)).toBe("Checked the job");
		expect(complete).toHaveBeenCalledTimes(2);
	});
});
