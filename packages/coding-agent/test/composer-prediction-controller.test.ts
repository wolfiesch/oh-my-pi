import { describe, expect, it } from "bun:test";
import { type AgentMessage, ThinkingLevel } from "@oh-my-pi/pi-agent-core";
import type { Message, Model } from "@oh-my-pi/pi-ai";
import {
	AggregationTemporality,
	type DataPoint,
	type Histogram,
	InMemoryMetricExporter,
	MeterProvider,
	PeriodicExportingMetricReader,
} from "@opentelemetry/sdk-metrics";
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { EVAL_STATE_CONTEXT_TYPE } from "@oh-my-pi/pi-coding-agent/eval/state";
import {
	composerPredictionDeadlineMs,
	ComposerPredictionController,
	orderComposerPredictions,
	parseComposerPrediction,
	parseComposerPredictions,
} from "@oh-my-pi/pi-coding-agent/modes/controllers/composer-prediction-controller";
import type { EphemeralTurnOptions, EphemeralTurnResult } from "@oh-my-pi/pi-coding-agent/session/agent-session-types";
import type { CustomEntry } from "@oh-my-pi/pi-coding-agent/session/session-entries";
import { SessionManager } from "@oh-my-pi/pi-coding-agent/session/session-manager";
import { createRoot, effect } from "@oh-my-pi/pi-tui";
import { TempDir } from "@oh-my-pi/pi-utils";
import { Composer } from "../src/ui/composer/composer";
import { createAssistantMessage } from "./helpers/agent-session-setup";

describe("parseComposerPrediction", () => {
	it("normalizes a reply to the single line the composer shows", () => {
		expect(parseComposerPrediction("  run the\n  tests\t now ")).toBe("run the tests now");
		expect(parseComposerPrediction('"ship it"')).toBe("ship it");
		expect(parseComposerPrediction("“ship it”")).toBe("ship it");
		expect(parseComposerPrediction('use "bun test" here')).toBe('use "bun test" here');
	});

	it("rejects skips, empty replies, and rambling", () => {
		expect(parseComposerPrediction("NO_PREDICTION")).toBeUndefined();
		expect(parseComposerPrediction("NO_PREDICTION.")).toBeUndefined();
		expect(parseComposerPrediction(' "" ')).toBeUndefined();
		expect(parseComposerPrediction("word ".repeat(200))).toBeUndefined();
	});
});

describe("parseComposerPredictions", () => {
	it("reads one alternative per line, most likely first, without list markers, quotes, or repeats", () => {
		const reply = '1. run the tests\n- "ship it"\nRun the tests!\n\n* show the diff\n2) revert it\nopen a PR';

		expect(parseComposerPredictions(reply, 4)).toEqual(["run the tests", "ship it", "show the diff", "revert it"]);
		expect(parseComposerPredictions(reply, 2)).toEqual(["run the tests", "ship it"]);
	});

	it("declines on a leading skip and drops unusable lines after a real one", () => {
		expect(parseComposerPredictions("NO_PREDICTION", 4)).toBeUndefined();
		expect(parseComposerPredictions("\nNO_PREDICTION\nship it", 4)).toBeUndefined();
		expect(parseComposerPredictions(`ship it\nNO_PREDICTION\n${"word ".repeat(200)}\n""`, 4)).toEqual(["ship it"]);
		expect(parseComposerPredictions(" \n", 4)).toBeUndefined();
	});

	it("drops a leading preamble line and keeps distinct lines without letters or digits", () => {
		expect(parseComposerPredictions("Here are some options:\nrun the tests\nship it", 4)).toEqual([
			"run the tests",
			"ship it",
		]);
		expect(parseComposerPredictions("fix this:", 4)).toEqual(["fix this:"]);
		expect(parseComposerPredictions("👍\n?\n👍\nok", 4)).toEqual(["👍", "?", "ok"]);
	});
});

interface PendingTurn {
	options: EphemeralTurnOptions;
	resolve: (result: EphemeralTurnResult) => void;
	reject: (error: unknown) => void;
	/** Settles after the controller's own continuation, which awaited it first. */
	promise: Promise<EphemeralTurnResult>;
}

interface HarnessOptions {
	enabled?: boolean;
	streaming?: boolean;
	alternatives?: boolean;
	draft?: string;
	compacting?: boolean;
	focusedAgentId?: string;
	/** What `ephemeralMaxTokensPreservesRequest()` reports for the session. */
	capPreservesRequest?: boolean;
	/** Model and effort of the session; a non-reasoning Anthropic model by default. */
	model?: Model;
	thinkingLevel?: ThinkingLevel;
	deadlineMs?: number;
	meterProvider?: MeterProvider;
	sessionManager?: SessionManager;
}

const MODEL = { id: "claude-sonnet-4-5", provider: "anthropic", api: "anthropic-messages" } as Model;

function userMessage(content: string, timestamp: number): Message {
	return { role: "user", content, timestamp } as Message;
}

function harness(options: HarnessOptions = {}) {
	const turns: PendingTurn[] = [];
	const sessionManager = options.sessionManager ?? SessionManager.inMemory();
	const firstLeafId = options.sessionManager
		? sessionManager.getLeafId()
		: sessionManager.appendMessage(userMessage("fix the bug", 1));
	const messages: AgentMessage[] = options.sessionManager
		? sessionManager.buildSessionContext().messages
		: [userMessage("fix the bug", 1)];
	const session = {
		model: options.model ?? MODEL,
		thinkingLevel: options.thinkingLevel,
		// Provider-facing id, as after `/fresh` or with an SDK `providerSessionId`: not the journal's.
		sessionId: "provider-session",
		isStreaming: options.streaming ?? false,
		isCompacting: options.compacting ?? false,
		messages,
		sessionManager,
		ephemeralMaxTokensPreservesRequest: () => options.capPreservesRequest ?? true,
		runEphemeralTurn(turnOptions: EphemeralTurnOptions): Promise<EphemeralTurnResult> {
			const { promise, resolve, reject } = Promise.withResolvers<EphemeralTurnResult>();
			turns.push({ options: turnOptions, resolve, reject, promise });
			return promise;
		},
	};
	const editor = new Composer({ text: options.draft ?? "" });
	const ctx = {
		settings: Settings.isolated({
			"composer.predictions": options.enabled ?? true,
			"composer.predictionAlternatives": options.alternatives ?? false,
		}),
		viewSession: session,
		focusedAgentId: options.focusedAgentId,
		composer: editor,
	} as unknown as ConstructorParameters<typeof ComposerPredictionController>[0];
	const controller = new ComposerPredictionController(ctx, {
		deadlineMs: options.deadlineMs,
		meterProvider: options.meterProvider,
	});
	// The composer's ghost reads `choices` reactively: count the changes it would repaint on.
	let renders = -1;
	createRoot(() =>
		effect(() => {
			void controller.choices;
			renders++;
		}),
	);
	const reply = async (index: number, replyText: string) => {
		const turn = turns[index]!;
		const assistantMessage = createAssistantMessage(replyText);
		assistantMessage.api = MODEL.api;
		assistantMessage.provider = MODEL.provider;
		assistantMessage.model = MODEL.id;
		assistantMessage.usage.input = 10;
		assistantMessage.usage.output = 5;
		assistantMessage.usage.totalTokens = 15;
		turn.options.onUsage?.(assistantMessage);
		turn.resolve({ replyText, assistantMessage });
		await turn.promise;
	};
	/** A provider can report billed usage before the side turn rejects. */
	const fail = async (index: number, error: unknown, message?: EphemeralTurnResult["assistantMessage"]) => {
		const turn = turns[index]!;
		if (message) turn.options.onUsage?.(message);
		turn.reject(error);
		await turn.promise.catch(() => {});
	};
	return {
		controller,
		editor,
		turns,
		messages,
		firstLeafId,
		reply,
		fail,
		/** The user replaces the composer draft. */
		type: (text: string) => editor.setText(text),
		/** The composer painted the ghost (its first painted frame counts the prediction as shown). */
		paint: () => controller.shown(),
		/** The user inserted the alternative at `rank` (Tab or Right). */
		accept: (rank: number) => {
			const choice = controller.choices?.[rank];
			if (choice !== undefined) editor.setText(choice);
			controller.accepted(rank);
		},
		renders: () => renders,
		usageEntries: () => sessionManager.getEntries().filter(entry => entry.type === "model_usage"),
		/** Data of the journaled custom entries of one type, oldest first. */
		journaled: (customType: string) =>
			sessionManager
				.getEntries()
				.filter((entry): entry is CustomEntry => entry.type === "custom" && entry.customType === customType)
				.map(entry => entry.data),
		/** The user sends `content`: the run retires the prediction before its input message arrives. */
		send: (content: string) => {
			controller.cancel();
			const message = userMessage(content, 2);
			messages.push(message);
			controller.settle(message);
			return message;
		},
		/** A new message lands on the journal and in the live history. */
		advance: (content: string) => {
			sessionManager.appendMessage(userMessage(content, 2));
			messages.push(userMessage(content, 2));
		},
	};
}

async function offer(options: HarnessOptions = {}, text = "now run the tests", typed?: string) {
	const prediction = harness(options);
	prediction.controller.request();
	if (typed !== undefined) prediction.type(typed);
	await prediction.reply(0, text);
	return prediction;
}

describe("orderComposerPredictions", () => {
	const typed = ["Check on it now, how are things going?", "push it", "yes do 1 and 2", "show the diff"];

	it("moves alternatives repeating a typed message behind the rest, each group in the model's order", () => {
		const choices = ["Push it.", "run the tests", "Show the diff now.", "ship it", "check on it now how are things"];
		expect(orderComposerPredictions(choices, typed, "").order).toEqual([1, 3, 0, 2, 4]);
	});

	it("leaves alternatives that only share words with a typed message, or all repeat one, where they are", () => {
		expect(
			orderComposerPredictions(["yes do 2 and 3", "check on it", "push it to staging"], typed, "").order,
		).toEqual([0, 1, 2]);
		expect(orderComposerPredictions(["push it", "yes, do 1 and 2"], typed, "")).toEqual({
			order: [0, 1],
			keptRepeats: [],
		});
	});

	it("keeps a repeat that names an item of the latest reply's numbered list where the model put it", () => {
		const sent = ["do 2", "do 3", "check again in 2 minutes", "bump it to 1.2"];
		const choices = ["do 2", "do 3", "Check again in 2 minutes.", "bump it to 1.2", "ship it"];
		const list = "Two things are left:\n\n1. **Rename the flag**\n2. Drop the shim\n\nWhich one first?";

		// "do 3" names no item of this list; the 2 of "2 minutes" and of "1.2" names nothing.
		expect(orderComposerPredictions(choices, sent, list)).toEqual({ order: [0, 4, 1, 2, 3], keptRepeats: [0] });
		expect(orderComposerPredictions(choices, sent, "Renamed the flag in 2 files.\n\n1. Only one step left")).toEqual({
			order: [4, 0, 1, 2, 3],
			keptRepeats: [],
		});
		// Reported by its place among the offered alternatives, not in the model's reply.
		expect(
			orderComposerPredictions(["push it", "ship it", "yes, do 1 and 2"], typed, "- **1)** Rename\n- **2)** Drop"),
		).toEqual({ order: [1, 2, 0], keptRepeats: [1] });
	});
});

describe("ComposerPredictionController", () => {
	it("offers the reply for the conversation it was predicted from", async () => {
		const { controller, reply, renders } = harness();
		controller.request();
		expect(controller.choices).toBeUndefined();

		await reply(0, "now run the tests");

		expect(controller.choices).toEqual(["now run the tests"]);
		expect(renders()).toBe(1);
	});

	it("splits the reply into alternatives only with composer.predictionAlternatives on", async () => {
		for (const alternatives of [false, true]) {
			const prediction = await offer({ alternatives }, "run the tests\nship it");
			expect(prediction.controller.choices).toEqual(
				alternatives ? ["run the tests", "ship it"] : ["run the tests ship it"],
			);
		}
		const single = await offer();
		const multiple = await offer({ alternatives: true });
		expect(single.turns[0]!.options.promptText).toContain("Reply with that message only");
		expect(multiple.turns[0]!.options.promptText).toContain("up to 4 in total");
	});

	it("does not request while disabled, drafted, compacting, or viewing a subagent", () => {
		const blocked = [
			harness({ enabled: false }),
			harness({ draft: "my own message" }),
			harness({ draft: "  " }),
			harness({ compacting: true }),
			harness({ focusedAgentId: "0-Explore" }),
		];
		for (const { controller } of blocked) controller.request();

		expect(blocked.map(h => h.turns.length)).toEqual([0, 0, 0, 0, 0]);
	});

	const REASONING_MODEL = { ...MODEL, reasoning: true } as Model;
	it.each([
		["a non-reasoning model", { capPreservesRequest: true }, 4096],
		["a cap that would change the request", { capPreservesRequest: false }, undefined],
		["reasoning at the session's effort", { model: REASONING_MODEL, thinkingLevel: ThinkingLevel.High }, undefined],
		["reasoning turned off", { model: REASONING_MODEL, thinkingLevel: ThinkingLevel.Off }, 4096],
		[
			"Anthropic before a prior effort was recorded",
			{
				model: { ...REASONING_MODEL, compat: { supportsPerMessageEffort: true } } as Model,
				thinkingLevel: ThinkingLevel.High,
			},
			undefined,
		],
		[
			"Codex configuration_update",
			{
				model: {
					...REASONING_MODEL,
					api: "openai-codex-responses",
					compat: { supportsConfigurationUpdate: true },
				} as Model,
				thinkingLevel: ThinkingLevel.High,
			},
			4096,
		],
	] as const)(
		"caps the side turn's output for %s only where reasoning cannot spend the cap",
		(_label, options, cap) => {
			const { controller, turns } = harness(options);
			controller.request();

			expect(turns).toHaveLength(1);
			expect(turns[0]!.options.maxTokens).toBe(cap);
			expect(turns[0]!.options.minimizeEffort).toBe(true);
		},
	);

	it("caps an Anthropic side turn once a prior message recorded its per-message effort", () => {
		const model = { ...REASONING_MODEL, compat: { supportsPerMessageEffort: true } } as Model;
		const { controller, turns, messages } = harness({ model, thinkingLevel: ThinkingLevel.High });
		messages.push({
			...createAssistantMessage("The change is ready."),
			requestControls: { messageIndex: messages.length, effort: { topLevel: "high", tail: "high" } },
		});
		controller.request();

		expect(turns[0]!.options.maxTokens).toBe(4096);
	});

	it("waits longer for a prediction only where the side turn reasons at the session's effort", () => {
		const reasoning = { ...MODEL, reasoning: true };
		const deadline = (model: object, thinkingLevel: ThinkingLevel, messages: AgentMessage[] = []) =>
			composerPredictionDeadlineMs({ model: model as Model, thinkingLevel, messages });

		// Gemini transports cannot lower effort per message: a high-effort pass outlasts 15 s.
		expect(deadline({ ...reasoning, api: "google-generative-ai" }, ThinkingLevel.High)).toBe(45_000);
		expect(deadline({ ...reasoning, api: "google-generative-ai" }, ThinkingLevel.Off)).toBe(15_000);
		// Anthropic per-message effort lowers only once an assistant message recorded an effort.
		const perMessage = { ...reasoning, compat: { supportsPerMessageEffort: true } };
		const recorded: AgentMessage[] = [
			userMessage("fix the bug", 1),
			{
				...createAssistantMessage("The change is ready."),
				requestControls: { messageIndex: 1, effort: { topLevel: "high", tail: "high" } },
			},
		];
		expect(deadline(perMessage, ThinkingLevel.High, recorded)).toBe(15_000);
		// The reply shifted after a history rewrite, but its record still anchors top-level effort.
		expect(deadline(perMessage, ThinkingLevel.High, recorded.slice(1))).toBe(15_000);
		expect(deadline(perMessage, ThinkingLevel.High)).toBe(45_000);
		// OpenAI lowers effort only through `configuration_update`, and Responses not in pro mode.
		const configurationUpdate = { supportsConfigurationUpdate: true };
		expect(
			deadline({ ...reasoning, api: "openai-codex-responses", compat: configurationUpdate }, ThinkingLevel.High),
		).toBe(15_000);
		expect(deadline({ ...reasoning, api: "openai-codex-responses", compat: {} }, ThinkingLevel.High)).toBe(45_000);
		expect(deadline({ ...reasoning, api: "openai-responses", compat: configurationUpdate }, ThinkingLevel.High)).toBe(
			15_000,
		);
		expect(
			deadline(
				{ ...reasoning, api: "openai-responses", compat: configurationUpdate, reasoningMode: "pro" },
				ThinkingLevel.High,
			),
		).toBe(45_000);
		expect(deadline(MODEL, ThinkingLevel.High)).toBe(15_000);
	});

	it("aborts a stalled prediction at the deadline", async () => {
		const { controller, turns } = harness({ deadlineMs: 20 });
		controller.request();
		const signal = turns[0]!.options.signal!;
		expect(signal.aborted).toBe(false);

		const { promise, resolve } = Promise.withResolvers<void>();
		signal.addEventListener("abort", () => resolve(), { once: true });
		await promise;

		expect(signal.reason).toBeInstanceOf(DOMException);
		expect((signal.reason as DOMException).name).toBe("TimeoutError");
	});

	it("journals the request's usage on the branch it was made from, even when the reply is discarded", async () => {
		const { controller, reply, usageEntries, firstLeafId, advance } = harness();
		controller.request();
		advance("something else");

		await reply(0, "too late");

		expect(controller.choices).toBeUndefined();
		expect(usageEntries()).toEqual([
			expect.objectContaining({
				purpose: "composer-prediction",
				parentId: firstLeafId,
				usage: expect.objectContaining({ input: 10, output: 5 }),
				// Kept for `omp stats`, marked so a resume does not revive it.
				completion: { reply: "too late", offered: false },
			}),
		]);
	});

	it("journals provider errors before a prediction rejects", async () => {
		const { controller, fail, usageEntries, firstLeafId } = harness();
		controller.request();
		await fail(0, new Error("529 overloaded_error"), {
			api: MODEL.api,
			provider: MODEL.provider,
			model: MODEL.id,
			usage: { input: 0, output: 0 },
			stopReason: "error",
			errorMessage: "529 overloaded_error",
		} as EphemeralTurnResult["assistantMessage"]);

		expect(usageEntries()).toEqual([
			expect.objectContaining({
				purpose: "composer-prediction",
				parentId: firstLeafId,
				stopReason: "error",
				errorMessage: "529 overloaded_error",
			}),
		]);
	});

	it("hides a prediction once the conversation moves past it", async () => {
		const { controller, messages, reply } = harness();
		controller.request();
		await reply(0, "now run the tests");

		messages.push(userMessage("something else", 2));

		expect(controller.choices).toBeUndefined();
	});

	it("keeps the prediction when a silent advisor card lands during or after the request", async () => {
		const advisorCard = (timestamp: number) =>
			({ role: "custom", customType: "advisor", content: "note", display: true, timestamp }) as AgentMessage;
		const { controller, messages, reply } = harness();
		controller.request();
		messages.push(advisorCard(2));
		await reply(0, "now run the tests");
		expect(controller.choices).toEqual(["now run the tests"]);

		messages.push(advisorCard(3));
		expect(controller.choices).toEqual(["now run the tests"]);
	});

	it("keeps the prediction when a row kept out of context lands, but not when a context message does", async () => {
		const extensionRow = (timestamp: number, excludeFromContext: boolean) =>
			({
				role: "custom",
				customType: "plugin-stats",
				content: "row",
				display: true,
				excludeFromContext,
				timestamp,
			}) as AgentMessage;
		const { controller, messages, reply } = harness();
		controller.request();
		messages.push(extensionRow(2, true));
		await reply(0, "now run the tests");
		expect(controller.choices).toEqual(["now run the tests"]);

		messages.push(extensionRow(3, false));
		expect(controller.choices).toBeUndefined();
	});

	it("drops a reply that lands after cancel or a newer request", async () => {
		const { controller, turns, reply } = harness();
		controller.request();
		controller.cancel();
		expect(turns[0]!.options.signal?.aborted).toBe(true);
		await reply(0, "stale prediction");
		expect(controller.choices).toBeUndefined();

		controller.request();
		controller.request();
		await reply(1, "superseded prediction");
		expect(controller.choices).toBeUndefined();
		await reply(2, "latest prediction");
		expect(controller.choices).toEqual(["latest prediction"]);
	});

	it("journals each reply's alternatives with the conversation point and how the request settled", async () => {
		const offered = harness({ alternatives: true });
		offered.controller.request();
		await offered.reply(0, "run the tests\nship it");
		expect(offered.journaled("composer_prediction")).toEqual([
			{
				id: expect.any(String),
				leafId: offered.firstLeafId,
				promptVersion: expect.stringMatching(/^[0-9a-f]{12}$/),
				request: "offered",
				maxChoices: 4,
				choices: ["run the tests", "ship it"],
			},
		]);

		const skipped = harness();
		skipped.controller.request();
		await skipped.reply(0, "NO_PREDICTION");
		expect(skipped.journaled("composer_prediction")).toEqual([
			expect.objectContaining({ request: "skipped", maxChoices: 1 }),
		]);
		expect(skipped.journaled("composer_prediction")[0]).not.toHaveProperty("choices");

		const stale = harness();
		stale.controller.request();
		stale.advance("something else");
		await stale.reply(0, "too late");
		expect(stale.journaled("composer_prediction")).toEqual([
			expect.objectContaining({ leafId: stale.firstLeafId, request: "stale", choices: ["too late"] }),
		]);
	});

	it("offers a repeat of a message the user typed after the other alternatives and journals the model's order", async () => {
		const { controller, messages, reply, journaled } = harness({ alternatives: true });
		// Relayed by an agent: in the user role, but not something the user typed.
		messages.push({ ...userMessage("ship it", 2), attribution: "agent" } as AgentMessage);
		controller.request();
		await reply(0, "Fix the bug!\nship it\nrun the tests");

		expect(controller.choices).toEqual(["ship it", "run the tests", "Fix the bug!"]);
		expect(journaled("composer_prediction")).toEqual([
			expect.objectContaining({ choices: ["ship it", "run the tests", "Fix the bug!"], modelOrder: [1, 2, 0] }),
		]);
	});

	it("does not move a repeat that picks from the numbered list of the latest reply with text", async () => {
		const { controller, messages, reply, journaled } = harness({ alternatives: true });
		const assistant = (content: object[], timestamp: number) =>
			({ role: "assistant", content, timestamp }) as AgentMessage;
		messages.push(
			userMessage("do 2", 2),
			assistant([{ type: "text", text: "Next:\n1. Rename the flag\n2. Drop the shim" }], 3),
			assistant([{ type: "toolCall", id: "call-1", name: "bash", arguments: {} }], 4),
		);
		controller.request();
		await reply(0, "do 2\nfix the bug\nrun the tests");

		expect(controller.choices).toEqual(["do 2", "run the tests", "fix the bug"]);
		expect(journaled("composer_prediction")).toEqual([
			expect.objectContaining({
				choices: ["do 2", "run the tests", "fix the bug"],
				modelOrder: [0, 2, 1],
				keptRepeats: [0],
			}),
		]);
	});

	it("journals what the next sent message did with the prediction, joined by the prediction's id", async () => {
		const OUTCOME = "composer_prediction_outcome";
		const kept = harness({ alternatives: true });
		kept.controller.request();
		await kept.reply(0, "run the tests\nship it\nshow the diff");
		kept.paint();
		// Tab inserts the first alternative; Tab again lists them, and picking the second swaps the line.
		kept.accept(0);
		kept.accept(1);
		kept.send(kept.editor.text());
		const prediction = kept.journaled("composer_prediction")[0] as { id: string };
		expect(kept.journaled(OUTCOME)).toEqual([{ id: prediction.id, outcome: "accepted", rank: 1 }]);

		const edited = harness();
		edited.controller.request();
		await edited.reply(0, "run the tests");
		edited.paint();
		edited.accept(0);
		edited.send("run the tests in watch mode");
		expect(edited.journaled(OUTCOME)).toEqual([{ id: expect.any(String), outcome: "edited", rank: 0 }]);

		const ignored = harness();
		ignored.controller.request();
		await ignored.reply(0, "run the tests");
		ignored.paint();
		ignored.send("revert that");
		expect(ignored.journaled(OUTCOME)).toEqual([{ id: expect.any(String), outcome: "ignored" }]);

		const unseen = harness();
		unseen.controller.request();
		await unseen.reply(0, "run the tests");
		unseen.send("revert that");
		expect(unseen.journaled(OUTCOME)).toEqual([{ id: expect.any(String), outcome: "unseen" }]);
	});

	it("settles a prediction once, and only for the message that follows its conversation point", async () => {
		const moved = harness();
		moved.controller.request();
		await moved.reply(0, "run the tests");
		moved.advance("something else");
		moved.send("run the tests");
		expect(moved.journaled("composer_prediction_outcome")).toEqual([]);

		const once = harness();
		once.controller.request();
		await once.reply(0, "run the tests");
		const message = once.send("run the tests");
		once.controller.settle(message);
		expect(once.journaled("composer_prediction_outcome")).toHaveLength(1);
	});
});

describe("ComposerPredictionController resume", () => {
	const ALTERNATIVES = ["run the tests", "show the diff"];

	function journal(
		manager: SessionManager,
		reply: string | undefined,
		stopReason: "stop" | "error" = "stop",
		parentId = manager.getLeafId(),
	): void {
		manager.appendModelUsage(
			{
				purpose: "composer-prediction",
				api: MODEL.api,
				provider: MODEL.provider,
				model: MODEL.id,
				usage: createAssistantMessage("").usage,
				stopReason,
				completion: reply === undefined ? undefined : { reply },
			},
			{ sessionId: manager.getSessionId(), parentId },
		);
	}

	function savedPrediction(reply = "run the tests\nshow the diff"): SessionManager {
		const manager = SessionManager.inMemory();
		manager.appendMessage(createAssistantMessage("The change is ready."));
		journal(manager, reply);
		return manager;
	}

	it("restores the offered ranking from the reopened file and can settle it, without a request", async () => {
		using dir = TempDir.createSync("@pi-prediction-resume-");
		const manager = SessionManager.create(dir.path(), dir.path());
		manager.appendMessage(userMessage("show the diff", 1));
		manager.appendMessage(createAssistantMessage("The change is ready."));
		const original = harness({ alternatives: true, sessionManager: manager });
		original.controller.request();
		await original.reply(0, "show the diff\nrun the tests");
		expect(original.controller.choices).toEqual(ALTERNATIVES);
		const prediction = original.journaled("composer_prediction")[0] as { id: string };
		original.controller.cancel();
		const file = manager.getSessionFile()!;
		await manager.close();

		const reopened = await SessionManager.open(file);
		try {
			const before = await Bun.file(file).text();
			const resumed = harness({ alternatives: true, sessionManager: reopened });
			resumed.controller.restore();
			expect(resumed.controller.choices).toEqual(ALTERNATIVES);
			expect(resumed.turns).toEqual([]);
			expect(await Bun.file(file).text()).toBe(before);
			resumed.accept(1);
			resumed.send(resumed.editor.text());
			expect(resumed.journaled("composer_prediction_outcome")).toEqual([
				{ id: prediction.id, outcome: "accepted", rank: 1 },
			]);
		} finally {
			await reopened.close();
		}
	});

	it("journals whether a reply was offered, with the offered text when the final message lacks it", async () => {
		const manager = savedPrediction();
		const original = harness({ sessionManager: manager });
		original.controller.request();
		const offered = original.turns[0]!;
		const empty = createAssistantMessage("");
		offered.options.onUsage?.(empty);
		offered.resolve({ replyText: "run the tests", assistantMessage: empty });
		await offered.promise;
		original.controller.request();
		const cancelled = original.turns[1]!;
		const late = createAssistantMessage("cancelled prediction");
		cancelled.options.onUsage?.(late);
		original.controller.cancel();
		cancelled.resolve({ replyText: "cancelled prediction", assistantMessage: late });
		await cancelled.promise;
		expect(
			original
				.usageEntries()
				.slice(-2)
				.map(entry => entry.completion),
		).toEqual([
			{ reply: "run the tests", offered: true },
			{ reply: "cancelled prediction", offered: false },
		]);
		// The newest record was never offered, so a resume revives nothing.
		const resumed = harness({ sessionManager: manager });
		resumed.controller.restore();
		expect(resumed.controller.choices).toBeUndefined();
	});

	it("keeps a restored prediction past rows that do not change the turn, and hides it off its branch", () => {
		const manager = savedPrediction();
		const predictionLeaf = manager.getLeafId()!;
		const answer = manager.getBranch().find(entry => entry.type === "message")!;
		manager.appendCustomEntry("session_exit", { reason: "SIGHUP" });
		manager.appendMessage({ role: "custom", customType: "advisor", content: "note", display: true, timestamp: 2 });
		manager.appendCustomMessageEntry("plugin-stats", "row", true, undefined, undefined, undefined, true);
		manager.appendCustomMessageEntry(EVAL_STATE_CONTEXT_TYPE, "eval runtime: no kernel retained", false);
		const resumed = harness({ alternatives: true, sessionManager: manager });
		resumed.controller.restore();
		expect(resumed.controller.choices).toEqual(ALTERNATIVES);
		manager.branch(answer.id);
		manager.appendCustomEntry("sibling", {});
		expect(resumed.controller.choices).toBeUndefined();
		manager.branch(predictionLeaf);
		expect(resumed.controller.choices).toEqual(ALTERNATIVES);
	});

	it.each([
		["a missing completion", (m: SessionManager) => journal(m, undefined)],
		["a declined prediction", (m: SessionManager) => journal(m, "NO_PREDICTION")],
		["a failed request", (m: SessionManager) => journal(m, "retry this", "error")],
		["an ambiguous multiline reply without alternatives", () => {}],
		[
			"a late reply journaled off the branch",
			(m: SessionManager) => {
				const answer = m.getBranch().find(entry => entry.type === "message")!;
				m.appendMessage(userMessage("Something else", 2));
				journal(m, "stale sibling prediction", "stop", answer.id);
			},
		],
		["a context row", (m: SessionManager) => m.appendCustomMessageEntry("plugin", "context", false)],
		["a compaction", (m: SessionManager) => m.appendCompaction("summary", undefined, m.getBranch()[0]!.id, 100)],
		["a branch summary", (m: SessionManager) => m.branchWithSummary(m.getLeafId(), "new context")],
		["a clear", (m: SessionManager) => m.appendResetBoundary()],
	] as const)("revives nothing after %s", (_, advance) => {
		const manager = savedPrediction();
		advance(manager);
		const resumed = harness({ sessionManager: manager });
		resumed.controller.restore();
		expect(resumed.controller.choices).toBeUndefined();
		expect(resumed.turns).toEqual([]);
	});

	it.each([{ enabled: false }, { focusedAgentId: "worker" }, { streaming: true }, { draft: "my own unsent text" }])(
		"leaves the composer alone on resume with %j",
		options => {
			const resumed = harness({ ...options, alternatives: true, sessionManager: savedPrediction() });
			resumed.controller.restore();
			expect(resumed.controller.choices).toBeUndefined();
			expect(resumed.editor.text()).toBe(options.draft ?? "");
		},
	);
});

describe("ComposerPredictionController metrics", () => {
	/** A test-local meter provider, so this suite never touches the global one. */
	function sink() {
		const exporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
		const reader = new PeriodicExportingMetricReader({ exporter, exportIntervalMillis: 3_600_000 });
		const meterProvider = new MeterProvider({ readers: [reader] });
		const points = async <T>(name: string): Promise<DataPoint<T>[]> => {
			await reader.forceFlush();
			const metric = exporter
				.getMetrics()
				.at(-1)
				?.scopeMetrics.flatMap(scope => scope.metrics)
				.find(metric => metric.descriptor.name === name);
			return (metric?.dataPoints ?? []) as DataPoint<T>[];
		};
		return {
			meterProvider,
			/** `{attribute value: count}` for one counter, keyed by `attribute`. */
			async counts(name: string, attribute: string): Promise<Record<string, number>> {
				const data = await points<number>(name);
				return Object.fromEntries(data.map(point => [String(point.attributes[attribute]), point.value]));
			},
			/** Each counter series as its attributes plus its value. */
			async series(name: string): Promise<Array<Record<string, unknown>>> {
				const data = await points<number>(name);
				return data.map(point => ({ ...point.attributes, value: point.value }));
			},
			/** Each histogram series as its attributes plus how many values it recorded. */
			async histogram(name: string): Promise<Array<Record<string, unknown>>> {
				const data = await points<Histogram>(name);
				return data.map(point => ({ ...point.attributes, count: point.value.count }));
			},
			shutdown: () => meterProvider.shutdown(),
		};
	}

	it("counts each request by how it settled and times it, by serving model", async () => {
		const metrics = sink();
		const { meterProvider } = metrics;

		await offer({ meterProvider });

		// What the composer can display is not the request's outcome: a diverging draft still gets the offer.
		await offer({ meterProvider }, "now run the tests", "deploy");

		await offer({ meterProvider }, "NO_PREDICTION");

		const stale = harness({ meterProvider });
		stale.controller.request();
		stale.advance("something else");
		await stale.reply(0, "too late");

		const superseded = harness({ meterProvider });
		superseded.controller.request();
		superseded.controller.request();
		await superseded.fail(0, new DOMException("aborted", "AbortError"));

		const timedOut = harness({ deadlineMs: 5, meterProvider });
		timedOut.controller.request();
		const signal = timedOut.turns[0]!.options.signal!;
		const { promise: deadline, resolve: reachDeadline } = Promise.withResolvers<void>();
		signal.addEventListener("abort", () => reachDeadline(), { once: true });
		await deadline;
		await timedOut.fail(0, signal.reason);

		const failed = harness({ meterProvider });
		failed.controller.request();
		await failed.fail(0, new Error("overloaded"));

		expect(await metrics.counts("omp.composer.prediction.requests", "omp.composer.prediction.outcome")).toEqual({
			offered: 2,
			skipped: 1,
			stale: 1,
			cancelled: 1,
			timeout: 1,
			error: 1,
		});
		const model = "anthropic/claude-sonnet-4-5";
		expect(await metrics.histogram("omp.composer.prediction.duration")).toEqual(
			expect.arrayContaining([
				{
					"omp.composer.prediction.outcome": "offered",
					"omp.composer.prediction.model": model,
					"omp.composer.prediction.choices": 1,
					count: 2,
				},
				{ "omp.composer.prediction.outcome": "timeout", "omp.composer.prediction.model": model, count: 1 },
			]),
		);
		// Nothing was painted, so nothing was shown.
		expect(await metrics.counts("omp.composer.prediction.shown", "omp.composer.prediction.model")).toEqual({});
		await metrics.shutdown();
	});

	it("counts a prediction as shown on its first painted frame only", async () => {
		const metrics = sink();
		const { meterProvider } = metrics;

		const painted = await offer({ meterProvider });
		painted.paint();
		painted.paint();

		// A frame painted after the conversation moved on shows nothing current.
		const stale = await offer({ meterProvider });
		stale.advance("something else");
		stale.paint();

		expect(await metrics.counts("omp.composer.prediction.shown", "omp.composer.prediction.model")).toEqual({
			"anthropic/claude-sonnet-4-5": 1,
		});
		await metrics.shutdown();
	});

	it("resolves each shown prediction once, accepted or ignored", async () => {
		const metrics = sink();
		const { meterProvider } = metrics;

		const tab = await offer({ meterProvider });
		tab.paint();
		tab.accept(0);
		expect(tab.editor.text()).toBe("now run the tests");
		// The submitted message ends the turn; the next request retires the accepted prediction.
		tab.controller.request();

		const ignored = await offer({ meterProvider });
		ignored.paint();
		ignored.controller.request();

		// Offered behind a diverging draft: never on screen, so neither accepted nor ignored.
		const neverShown = await offer({ meterProvider }, "now run the tests", "deploy");
		neverShown.controller.cancel();

		// Inserted before any frame painted it: outside the shown population, so not accepted either.
		const unseen = await offer({ meterProvider });
		unseen.accept(0);
		expect(unseen.editor.text()).toBe("now run the tests");
		// The draft is the whole prediction now: no ghost to paint.
		unseen.controller.cancel();

		// Hidden at first, painted once the user clears the draft.
		const shownLater = await offer({ meterProvider }, "now run the tests", "deploy");
		shownLater.type("");
		shownLater.paint();
		shownLater.controller.cancel();

		const outdated = await offer({ meterProvider });
		outdated.paint();
		outdated.advance("something else");
		// No longer offered, so there is nothing to accept.
		outdated.controller.accepted(0);
		outdated.controller.cancel();

		const model = "anthropic/claude-sonnet-4-5";
		// Every shown prediction resolves exactly once.
		expect(await metrics.counts("omp.composer.prediction.shown", "omp.composer.prediction.model")).toEqual({
			[model]: 4,
		});
		expect(await metrics.counts("omp.composer.prediction.resolved", "omp.composer.prediction.result")).toEqual({
			accepted: 1,
			ignored: 3,
		});
		expect(await metrics.histogram("omp.composer.prediction.accept.delay")).toEqual([
			{ "omp.composer.prediction.model": model, "omp.composer.prediction.choices": 1, count: 1 },
		]);
		await metrics.shutdown();
	});

	it("resolves an accepted prediction with the rank of the alternative the user kept", async () => {
		const metrics = sink();
		const { meterProvider } = metrics;

		const swapped = await offer({ alternatives: true, meterProvider }, "run the tests\nship it\nshow the diff");
		swapped.paint();
		swapped.accept(1);
		expect(swapped.editor.text()).toBe("ship it");
		swapped.controller.request();

		// The ghost follows the first alternative the draft is a prefix of.
		const typed = await offer({ alternatives: true, meterProvider }, "run the tests\nship it");
		typed.type("sh");
		typed.paint();
		typed.accept(1);
		expect(typed.editor.text()).toBe("ship it");
		typed.controller.cancel();

		const ignored = await offer(
			{ alternatives: true, meterProvider },
			"run the tests\nship it\nshow the diff\nrevert it",
		);
		ignored.paint();
		ignored.controller.cancel();

		expect(await metrics.counts("omp.composer.prediction.shown", "omp.composer.prediction.choices")).toEqual({
			"2": 1,
			"3": 1,
			"4": 1,
		});
		const model = "anthropic/claude-sonnet-4-5";
		const resolved = await metrics.series("omp.composer.prediction.resolved");
		expect(resolved).toHaveLength(3);
		expect(resolved).toEqual(
			expect.arrayContaining([
				{
					"omp.composer.prediction.result": "accepted",
					"omp.composer.prediction.model": model,
					"omp.composer.prediction.choices": 3,
					"omp.composer.prediction.rank": 1,
					value: 1,
				},
				{
					"omp.composer.prediction.result": "accepted",
					"omp.composer.prediction.model": model,
					"omp.composer.prediction.choices": 2,
					"omp.composer.prediction.rank": 1,
					value: 1,
				},
				{
					"omp.composer.prediction.result": "ignored",
					"omp.composer.prediction.model": model,
					"omp.composer.prediction.choices": 4,
					value: 1,
				},
			]),
		);
		await metrics.shutdown();
	});
});
