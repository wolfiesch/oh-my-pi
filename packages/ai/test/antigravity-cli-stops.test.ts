import { expect, it } from "bun:test";
import * as AIError from "@oh-my-pi/pi-ai/error";
import { AgyHost } from "@oh-my-pi/pi-ai/providers/antigravity-cli/host";
import { StepWriter } from "@oh-my-pi/pi-ai/providers/antigravity-cli/step-writer";
import { AssistantMessageEventStream } from "@oh-my-pi/pi-ai/utils/event-stream";
import { getBundledModel } from "@oh-my-pi/pi-catalog/models";
import { TempDir } from "@oh-my-pi/pi-utils";
import type { PromptResponse } from "@oh-my-pi/pi-utils/acp";

it.each([
	["refusal", "⚠ Request blocked", undefined, true],
	["end_turn", "⚠ RESOURCE_EXHAUSTED: code 429", 429, false],
] as const)(
	"classifies ACP %s without streaming its terminal notice as a successful reply",
	async (stopReason, text, status, blocked) => {
		await using temp = await TempDir.create("@agy-stop-");
		const exited = Promise.withResolvers<number>();
		const model = getBundledModel("antigravity-cli", "gemini-4-carbon");
		const writer = new StepWriter(model, new AssistantMessageEventStream());
		const sessionId = crypto.randomUUID();
		const host = new AgyHost(temp.path(), {
			startTransport: async ({ onUpdate }) => ({
				exited: exited.promise,
				close: () => exited.resolve(0),
				connection: {
					signal: new AbortController().signal,
					initialize: async () => ({ protocolVersion: 1 }),
					newSession: async () => ({ sessionId }),
					loadSession: async () => ({}),
					closeSession: async () => ({}),
					setSessionConfigOption: async () => ({ configOptions: [] }),
					cancel: async () => {},
					prompt: async (): Promise<PromptResponse> => {
						onUpdate({
							sessionId,
							update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
						});
						return { stopReason };
					},
				},
			}),
		});
		try {
			const error: unknown = await host
				.step(model, { messages: [{ role: "user", content: "Hello", timestamp: 0 }] }, {}, writer)
				.catch((error: unknown) => error);
			expect(error).toBeInstanceOf(Error);
			expect(AIError.status(error)).toBe(status);
			expect(AIError.is(AIError.classify(error), AIError.Flag.ContentBlocked)).toBe(blocked);
			expect(writer.output.content).toEqual([]);
		} finally {
			await host.dispose();
		}
	},
);
