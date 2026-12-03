import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { AgentMessage } from "@oh-my-pi/pi-agent-core";
import type { AssistantMessage } from "@oh-my-pi/pi-ai";
import { resetSettingsForTest, Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { UiHelpers } from "@oh-my-pi/pi-coding-agent/modes/utils/ui-helpers";
import type { SessionContext } from "@oh-my-pi/pi-coding-agent/session/session-context";
import { type UiNode, untrack } from "@oh-my-pi/pi-tui";
import { createAssistantMessage } from "./helpers/agent-session-setup";
import { createInteractiveModeContext } from "./helpers/interactive-mode-context";

const AT = new Date(2026, 0, 2, 3, 4, 5).getTime();

const user = (content: string, timestamp: number): AgentMessage => ({ role: "user", content, timestamp });

function assistant(
	content: string | AssistantMessage["content"],
	input: number,
	output: number,
	timestamp: number,
): AssistantMessage {
	const message = createAssistantMessage(typeof content === "string" ? content : "");
	return {
		...message,
		...(typeof content === "string" ? {} : { content, stopReason: "toolUse" }),
		usage: { ...message.usage, input, output, totalTokens: input + output },
		timestamp,
		completedAt: timestamp + 1_000,
	};
}

/** Every node under `node` (itself included) with native role `role`. */
function withRole(node: UiNode, role: string): UiNode[] {
	return untrack(() => {
		const own = (node.props() as { role?: unknown }).role === role ? [node] : [];
		return [...own, ...node.children().flatMap(child => withRole(child, role))];
	});
}

/** Every `text` prop under `node` (text and prose nodes), joined. */
function texts(node: UiNode): string {
	return untrack(() => {
		const text = (node.props() as { text?: unknown }).text;
		return [typeof text === "string" ? text : "", ...node.children().map(texts)].join(" ");
	});
}

beforeAll(async () => {
	resetSettingsForTest();
	await Settings.init({ inMemory: true });
});

afterAll(() => resetSettingsForTest());

describe("rebuilt transcript turn footers", () => {
	it("gives every turn's answer its footer, with that turn's totals", () => {
		const ctx = createInteractiveModeContext();
		const helpers = new UiHelpers(ctx);
		ctx.addMessageToChat = (message, options) => helpers.addMessageToChat(message, options);
		helpers.renderSessionContext({
			messages: [
				user("create a.txt and remove old.txt", AT),
				assistant(
					[
						{
							type: "toolCall",
							id: "call-1",
							name: "write",
							arguments: { path: "a.txt", content: "first\nsecond\n" },
						},
						{
							type: "toolCall",
							id: "call-2",
							name: "edit",
							arguments: { path: "old.txt", op: "delete" },
						},
					],
					1_000,
					10,
					AT + 1_000,
				),
				{
					role: "toolResult",
					toolCallId: "call-1",
					toolName: "write",
					content: [{ type: "text", text: "Wrote a.txt" }],
					details: { fileChange: { operation: "create", added: 2, removed: 0 } },
					isError: false,
					timestamp: AT + 2_000,
				} as unknown as AgentMessage,
				{
					role: "toolResult",
					toolCallId: "call-2",
					toolName: "edit",
					content: [{ type: "text", text: "Deleted old.txt" }],
					details: { path: "old.txt", op: "delete", diff: "", deletedLines: 3 },
					isError: false,
					timestamp: AT + 2_001,
				} as unknown as AgentMessage,
				assistant("One file: a.txt.", 2_000, 20, AT + 3_000),
				user("thanks", AT + 10_000),
				assistant("Anytime.", 500, 5, AT + 11_000),
			],
		} as unknown as SessionContext);

		// Each footer sits in the block of the answer that ended its turn, carrying the whole turn's totals.
		const footers = ctx.shell.transcript.blocks().flatMap(block =>
			withRole(block.node, "omp.turn.usage").map(footer => ({
				title: (footer.props() as { title?: unknown }).title,
				answer: texts(block.node),
				spans: withRole(footer, "omp.turn.diff").map(node => Reflect.get(node.props(), "spans")),
			})),
		);
		expect(footers).toEqual([
			{
				title: expect.stringContaining("3,030 tokens"),
				answer: expect.stringContaining("One file: a.txt."),
				spans: [
					[
						{ s: "ins", t: "+2" },
						{ s: "del", t: "\u00a0\u22123" },
					],
				],
			},
			{
				title: expect.stringContaining("505 tokens"),
				answer: expect.stringContaining("Anytime."),
				spans: [],
			},
		]);
	});
});
