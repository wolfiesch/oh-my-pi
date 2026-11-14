/**
 * A step caption (`display.stepSummaries`) returns after its step ended: it is
 * written only while that step is still on the selected branch, and its usage
 * is journaled under the step whatever the leaf did meanwhile.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "bun:test";
import type { AssistantMessage, ToolResultMessage } from "@oh-my-pi/pi-ai";
import { resetSettingsForTest, Settings, settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { EventController } from "@oh-my-pi/pi-coding-agent/modes/controllers/event-controller";
import { cfgDisplayShowTokenUsage, cfgDisplayStepSummaries } from "@oh-my-pi/pi-coding-agent/modes/settings";
import type { AgentSessionEvent } from "@oh-my-pi/pi-coding-agent/session/agent-session";
import { StepSummarizer } from "@oh-my-pi/pi-coding-agent/step-summary/step-summarizer";
import * as runStatus from "@oh-my-pi/pi-coding-agent/utils/run-status";
import { TERMINAL } from "@oh-my-pi/pi-tui";
import { initTheme } from "@oh-my-pi/pi-tui/theme";
import { createInteractiveModeContext } from "../../helpers/interactive-mode-context";

beforeAll(async () => {
	await initTheme(false, undefined, undefined, "dark", "light");
});

beforeEach(async () => {
	resetSettingsForTest();
	await Settings.init({ inMemory: true });
	cfgDisplayShowTokenUsage.set(settings, true);
	cfgDisplayStepSummaries.set(settings, true);
	vi.spyOn(TERMINAL, "sendNotification").mockImplementation(() => {});
	vi.spyOn(runStatus, "setRunStatus").mockImplementation(() => {});
});

afterEach(() => {
	vi.restoreAllMocks();
	resetSettingsForTest();
});

let clock = Date.UTC(2026, 0, 1);

const userEntry = (text: string) => ({ role: "user" as const, content: text, timestamp: ++clock });

/** One billed `bash` step: its usage row, then `turn_end`, which requests the caption. */
async function runStep(controller: EventController): Promise<void> {
	const message: AssistantMessage = {
		role: "assistant",
		content: [{ type: "toolCall", id: "a", name: "bash", arguments: { command: "bun test" } }],
		api: "anthropic-messages",
		provider: "anthropic",
		model: "claude-sonnet-4-5",
		stopReason: "toolUse",
		usage: {
			input: 100,
			output: 10,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 110,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		timestamp: ++clock,
	};
	const toolResults: ToolResultMessage[] = [
		{
			role: "toolResult",
			toolCallId: "a",
			toolName: "bash",
			content: [{ type: "text", text: "ok" }],
			isError: false,
			timestamp: ++clock,
		},
	];
	await controller.handleEvent({ type: "message_start", message } as AgentSessionEvent);
	await controller.handleEvent({ type: "message_update", message } as AgentSessionEvent);
	await controller.handleEvent({ type: "message_end", message } as AgentSessionEvent);
	await controller.handleEvent({ type: "turn_end", message, toolResults } as unknown as AgentSessionEvent);
}

/** A step on a persisted branch whose caption request is still open; `land` delivers the caption. */
async function openStep() {
	const ctx = createInteractiveModeContext();
	const sessionManager = ctx.sessionManager;
	const promptId = sessionManager.appendMessage(userEntry("Fix the flaky parser test"));
	const stepId = sessionManager.appendMessage(userEntry("stands in for the step's last entry"));
	const { promise, resolve } = Promise.withResolvers<string | undefined>();
	let reportUsage: ((reply: AssistantMessage) => void) | undefined;
	vi.spyOn(StepSummarizer.prototype, "summarize").mockImplementation((_input, onUsage) => {
		reportUsage = onUsage;
		return promise;
	});
	const controller = new EventController(ctx);
	await controller.handleEvent({ type: "agent_start" } as AgentSessionEvent);
	await runStep(controller);
	const captions = () =>
		sessionManager.getEntries().filter(entry => entry.type === "custom" && entry.customType === "step-summary");
	const land = async () => {
		resolve("Ran the parser tests");
		await promise;
		await Promise.resolve();
	};
	return { sessionManager, promptId, stepId, captions, land, reportUsage: () => reportUsage };
}

describe("EventController step caption that lands after the step ended", () => {
	it("is written to the session while the step is still on the selected branch", async () => {
		const { sessionManager, captions, land } = await openStep();
		// The next prompt arrived first: the leaf advanced, but the step is still an ancestor.
		sessionManager.appendMessage(userEntry("Now rename the config flag"));

		await land();

		expect(captions()).toHaveLength(1);
	});

	it("is dropped once a rewind left the step off the selected branch", async () => {
		const { sessionManager, promptId, captions, land } = await openStep();
		sessionManager.branch(promptId);

		await land();

		expect(captions()).toHaveLength(0);
		// The rewound leaf is untouched, so the re-submitted prompt parents on it.
		expect(sessionManager.getLeafId()).toBe(promptId);
	});

	it("journals the request's usage under the step without moving a rewound leaf", async () => {
		const { sessionManager, promptId, stepId, reportUsage } = await openStep();
		sessionManager.branch(promptId);

		reportUsage()?.({
			api: "anthropic-messages",
			provider: "anthropic",
			model: "claude-haiku-4-5",
			stopReason: "stop",
			usage: { input: 300, output: 12 },
		} as AssistantMessage);

		const usage = sessionManager.getEntries().filter(entry => entry.type === "model_usage");
		expect(usage.map(entry => entry.parentId)).toEqual([stepId]);
		expect(sessionManager.getLeafId()).toBe(promptId);
	});
});
