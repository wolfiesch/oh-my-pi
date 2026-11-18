/**
 * Automatic side requests (titles, subagent progress probes, idle recaps, composer predictions) stay off
 * the Antigravity conversation: both Antigravity providers reach the same Google account and keep one
 * request envelope per conversation, which a side request reusing it would desynchronize.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { Agent, type AgentMessage } from "@oh-my-pi/pi-agent-core";
import type { Api, AssistantMessage, Context, Model, SimpleStreamOptions } from "@oh-my-pi/pi-ai";
import * as ai from "@oh-my-pi/pi-ai";
import { createMockModel } from "@oh-my-pi/pi-ai/providers/mock";
import { setUnpausedProviders } from "@oh-my-pi/pi-ai/oauth";
import { AssistantMessageEventStream } from "@oh-my-pi/pi-ai/utils/event-stream";
import { Effort } from "@oh-my-pi/pi-catalog/effort";
import { getBundledModel } from "@oh-my-pi/pi-catalog/models";
import { Composer } from "../src/ui/composer/composer";
import { ModelRegistry } from "@oh-my-pi/pi-coding-agent/config/model-registry";
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { ComposerPredictionController } from "@oh-my-pi/pi-coding-agent/modes/controllers/composer-prediction-controller";
import { AgentSession } from "@oh-my-pi/pi-coding-agent/session/agent-session";
import type { EphemeralTurnOptions, EphemeralTurnResult } from "@oh-my-pi/pi-coding-agent/session/agent-session-types";
import {
	isAntigravityProvider,
	resolveSideRequestModel,
	type SideRequestSession,
} from "@oh-my-pi/pi-coding-agent/session/antigravity-side-requests";
import { AuthStorage } from "@oh-my-pi/pi-coding-agent/session/auth-storage";
import { IdleMaintenance, type IdleMaintenanceSession } from "@oh-my-pi/pi-coding-agent/session/idle-maintenance";
import { SessionManager } from "@oh-my-pi/pi-coding-agent/session/session-manager";
import { startCompletionProbe } from "@oh-my-pi/pi-coding-agent/task/completion-probe";
import { generateSessionTitle, getTitleModels } from "@oh-my-pi/pi-coding-agent/utils/title-generator";
import { createAssistantMessage } from "./helpers/agent-session-setup";

function bundled(provider: "anthropic" | "google-antigravity", id: string): Model<Api> {
	const model = getBundledModel(provider, id);
	if (!model) throw new Error(`Expected bundled model ${provider}/${id}`);
	return model;
}

const AGY = bundled("google-antigravity", "claude-opus-4-5");
// The `antigravity-cli` route is not bundled in this tree; its side-request contract is the provider id alone.
const AGY_CLI: Model<Api> = { ...AGY, provider: "antigravity-cli", id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" };
const SONNET = bundled("anthropic", "claude-sonnet-4-5");

/** A registry that offers exactly `models`. */
function registryOf(...models: Model<Api>[]): ModelRegistry {
	return {
		getAvailable: () => models,
		getApiKey: async () => "test-key",
		getApiKeyForProvider: async () => "test-key",
		authStorage: { rotateSessionCredential: async () => false },
		resolver: () => async () => "test-key",
	} as unknown as ModelRegistry;
}

function sideSession(model: Model<Api>, roles: Record<string, string>, ...available: Model<Api>[]): SideRequestSession {
	return { model, settings: Settings.isolated({ modelRoles: roles }), modelRegistry: registryOf(...available) };
}

describe("resolveSideRequestModel", () => {
	it("recognizes both Antigravity providers and no other", () => {
		expect(isAntigravityProvider("google-antigravity")).toBe(true);
		expect(isAntigravityProvider("antigravity-cli")).toBe(true);
		expect(isAntigravityProvider("google-gemini-cli")).toBe(false);
		expect(isAntigravityProvider("anthropic")).toBe(false);
		expect(isAntigravityProvider(undefined)).toBe(false);
	});

	it("keeps the session model for a session that is not Antigravity", () => {
		expect(
			resolveSideRequestModel(sideSession(SONNET, { smol: "anthropic/claude-sonnet-4-5" }, SONNET)),
		).toBeUndefined();
	});

	it.each([
		["google-antigravity", AGY],
		["antigravity-cli", AGY_CLI],
	])("runs a %s session's side request on the smol model with its own thinking level", (_provider, model) => {
		const session = sideSession(model, { smol: "anthropic/claude-sonnet-4-5:low" }, model, SONNET);

		const resolved = resolveSideRequestModel(session);

		expect(resolved?.model.provider).toBe("anthropic");
		expect(resolved?.model.id).toBe("claude-sonnet-4-5");
		expect(resolved?.thinkingLevel).toBe(Effort.Low);
	});

	it("skips when smol is unset, unavailable, or Antigravity too", () => {
		expect(resolveSideRequestModel(sideSession(AGY, {}, AGY, SONNET))).toBeNull();
		// Configured but not offered by the registry (no credentials).
		expect(resolveSideRequestModel(sideSession(AGY, { smol: "anthropic/claude-sonnet-4-5" }, AGY))).toBeNull();
		expect(
			resolveSideRequestModel(sideSession(AGY, { smol: "google-antigravity/claude-opus-4-5" }, AGY, SONNET)),
		).toBeNull();
		expect(
			resolveSideRequestModel(sideSession(AGY, { smol: "antigravity-cli/claude-sonnet-5-5" }, AGY, AGY_CLI)),
		).toBeNull();
	});
});

describe("title model pool", () => {
	it("never offers an Antigravity model, even one configured as the tiny role or the session model", () => {
		const settings = Settings.isolated({
			modelRoles: { tiny: "google-antigravity/claude-opus-4-5", smol: "anthropic/claude-sonnet-4-5" },
		});

		const models = getTitleModels(registryOf(AGY, AGY_CLI, SONNET), settings, AGY);

		expect(models.length).toBeGreaterThan(0);
		expect(models.some(model => isAntigravityProvider(model.provider))).toBe(false);
		expect(getTitleModels(registryOf(AGY, AGY_CLI), settings, AGY)).toEqual([]);
	});

	it("names an Antigravity session's title on a non-Antigravity model", async () => {
		const settings = Settings.isolated({
			modelRoles: { tiny: "google-antigravity/claude-opus-4-5", smol: "anthropic/claude-sonnet-4-5" },
		});
		const complete = vi.spyOn(ai, "completeSimple").mockResolvedValue({
			stopReason: "stop",
			content: [{ type: "text", text: "<title>Fix the flaky tests</title>" }],
		} as never);

		const title = await generateSessionTitle(
			"fix the flaky tests",
			registryOf(AGY, SONNET),
			settings,
			undefined,
			AGY,
		);

		expect(title).toBe("Fix the flaky tests");
		const used = complete.mock.calls.map(call => (call[0] as Model<Api>).provider);
		expect(used).not.toHaveLength(0);
		expect(used.every(provider => !isAntigravityProvider(provider))).toBe(true);
	});

	afterEach(() => vi.restoreAllMocks());
});

describe("title fork", () => {
	let session: AgentSession | undefined;
	let authStorage: AuthStorage | undefined;
	let previousNoTitle: string | undefined;

	beforeEach(() => {
		previousNoTitle = Bun.env.PI_NO_TITLE;
		// Both Antigravity providers are paused by default; the owner opts back in with `auth.unpausedProviders`.
		setUnpausedProviders(["google-antigravity", "antigravity-cli"]);
		delete Bun.env.PI_NO_TITLE;
	});

	afterEach(async () => {
		if (previousNoTitle === undefined) delete Bun.env.PI_NO_TITLE;
		else Bun.env.PI_NO_TITLE = previousNoTitle;
		setUnpausedProviders([]);
		vi.restoreAllMocks();
		await session?.dispose();
		authStorage?.close();
		session = undefined;
		authStorage = undefined;
	});

	async function titledSession(model: Model<Api>) {
		authStorage = await AuthStorage.create(":memory:");
		authStorage.keys.setRuntime("anthropic", "test-key");
		authStorage.keys.setRuntime("google-antigravity", "test-key");
		authStorage.keys.setRuntime("antigravity-cli", "test-key");
		const main = createMockModel({ responses: [{ content: ["Reading the park tests first."] }] });
		const side = createMockModel({
			handler: { content: ['<title nf="nf-md-flask" emoji="🧪" code="FLAKY">Fix flaky park tests</title>'] },
		});
		session = new AgentSession({
			agent: new Agent({
				getApiKey: () => "test-key",
				initialState: { model, systemPrompt: ["Test"], tools: [], messages: [] },
				streamFn: main.stream,
			}),
			sessionManager: SessionManager.inMemory(),
			settings: Settings.isolated({
				"compaction.enabled": false,
				"retry.enabled": false,
				modelRoles: { tiny: "anthropic/claude-sonnet-4-5" },
				"title.icons": "emoji",
			}),
			modelRegistry: new ModelRegistry(authStorage),
			sideStreamFn: side.stream,
			autoTitle: true,
		});
		return { session, side };
	}

	function nextTitle(target: AgentSession): Promise<void> {
		const { promise, resolve } = Promise.withResolvers<void>();
		const unsubscribe = target.sessionManager.onSessionNameChanged(() => {
			unsubscribe();
			resolve();
		});
		return promise;
	}

	it.each([
		["google-antigravity", AGY],
		["antigravity-cli", AGY_CLI],
	])("never forks the title from a %s session; the title model names it", async (_provider, model) => {
		const { session: target, side } = await titledSession(model);
		const replies = ["<title>Fix flaky park tests</title>", "<title>🧪 FLAKY</title>"];
		const titleModels: string[] = [];
		vi.spyOn(ai, "completeSimple").mockImplementation(async model => {
			titleModels.push(`${model.provider}/${model.id}`);
			return createAssistantMessage(replies[titleModels.length - 1] ?? "<title/>");
		});
		const titled = nextTitle(target);

		await target.prompt("fix the flaky park tests");
		await titled;

		expect(side.calls).toHaveLength(0);
		expect(target.sessionName).toBe("🧪 FLAKY: Fix flaky park tests");
		expect(titleModels).not.toHaveLength(0);
		expect(titleModels.every(name => !name.includes("antigravity"))).toBe(true);
	});

	it("still forks the title from a session on another provider", async () => {
		const { session: target, side } = await titledSession(SONNET);
		const titled = nextTitle(target);

		await target.prompt("fix the flaky park tests");
		await titled;

		expect(side.calls).toHaveLength(1);
		expect(target.sessionName).toBe("🧪 FLAKY: Fix flaky park tests");
	});
});

describe("completion probe", () => {
	interface ProbeHarness {
		runEphemeralTurn: ReturnType<typeof vi.fn>;
		estimates: number[];
		stop: () => void;
	}

	function startProbe(model: Model<Api>, roles: Record<string, string>, ...available: Model<Api>[]): ProbeHarness {
		const runEphemeralTurn = vi.fn(async () => ({
			replyText: '{"pct": 40, "stage": "reading"}',
			assistantMessage: { usage: undefined },
		}));
		const session = {
			isStreaming: true,
			model,
			settings: Settings.isolated({ modelRoles: roles }),
			modelRegistry: registryOf(...available),
			sessionManager: {
				getSessionId: () => "session-1",
				getLeafId: () => "leaf-1",
				appendModelUsage: vi.fn(),
			},
			agent: { state: { streamMessage: undefined } },
			runEphemeralTurn,
		} as unknown as AgentSession;
		const abort = new AbortController();
		const estimates: number[] = [];
		startCompletionProbe({
			session: () => session,
			signal: abort.signal,
			onEstimate: estimate => estimates.push(estimate.percent),
		});
		return { runEphemeralTurn, estimates, stop: () => abort.abort() };
	}

	async function firstProbe(harness: ProbeHarness): Promise<void> {
		vi.advanceTimersByTime(2 * 60_000);
		for (let index = 0; index < 20; index++) await Promise.resolve();
		harness.stop();
	}

	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("runs an Antigravity subagent's check on the smol model", async () => {
		const harness = startProbe(AGY, { smol: "anthropic/claude-sonnet-4-5:low" }, AGY, SONNET);

		await firstProbe(harness);

		expect(harness.runEphemeralTurn).toHaveBeenCalledTimes(1);
		const options = harness.runEphemeralTurn.mock.calls[0]?.[0] as EphemeralTurnOptions;
		expect(options.modelOverride?.model.provider).toBe("anthropic");
		expect(options.modelOverride?.model.id).toBe("claude-sonnet-4-5");
		expect(options.modelOverride?.thinkingLevel).toBe(Effort.Low);
		expect(harness.estimates).toEqual([40]);
	});

	it.each([
		["unset", {}, [AGY, SONNET]],
		["unavailable", { smol: "anthropic/claude-sonnet-4-5" }, [AGY]],
		["Antigravity", { smol: "antigravity-cli/claude-sonnet-5-5" }, [AGY, AGY_CLI]],
	])("skips an Antigravity subagent's check when smol is %s", async (_case, roles, available) => {
		const harness = startProbe(AGY, roles, ...(available as Model<Api>[]));

		await firstProbe(harness);

		expect(harness.runEphemeralTurn).not.toHaveBeenCalled();
		expect(harness.estimates).toEqual([]);
	});

	it("keeps a non-Antigravity subagent's check on its own model", async () => {
		const harness = startProbe(SONNET, { smol: "anthropic/claude-sonnet-4-5" }, SONNET);

		await firstProbe(harness);

		expect(harness.runEphemeralTurn).toHaveBeenCalledTimes(1);
		const options = harness.runEphemeralTurn.mock.calls[0]?.[0] as EphemeralTurnOptions;
		expect(options.modelOverride).toBeUndefined();
	});
});

describe("idle recap", () => {
	function lastAssistantMessages(model: Model<Api>): AgentMessage[] {
		return [
			{ role: "user", content: "hello", timestamp: 1 },
			{
				...createAssistantMessage("All done."),
				api: model.api,
				provider: model.provider,
				model: model.id,
			},
		] as AgentMessage[];
	}

	/** An idle session that ends a run, then lets the 1 s recap delay pass. */
	async function recapTurns(model: Model<Api>, roles: Record<string, string>, ...available: Model<Api>[]) {
		const listeners = new Set<(event: unknown) => void>();
		const messages = lastAssistantMessages(model);
		const runEphemeralTurn = vi.fn(async (_options: EphemeralTurnOptions) => ({
			replyText: "Recap: all done.",
			assistantMessage: {} as AssistantMessage,
		}));
		const recordRecap = vi.fn();
		const session = {
			settings: Settings.isolated({ modelRoles: roles, "recap.enabled": true, "recap.idleSeconds": 1 }),
			modelRegistry: registryOf(...available),
			model,
			messages,
			isRunActive: false,
			isStreaming: false,
			hasAdmittedSubmission: false,
			queuedMessageCount: 0,
			isCompacting: false,
			isSessionTransitioning: false,
			promptCacheEntry: undefined,
			sessionManager: { recordRecap, getSessionName: () => undefined },
			subscribe: (listener: (event: unknown) => void) => {
				listeners.add(listener);
				return () => listeners.delete(listener);
			},
			waitForRunEnd: async () => {},
			waitForAdmittedSubmissions: async () => {},
			getContextUsage: () => undefined,
			getGoalModeState: () => undefined,
			getTodoPhases: () => [],
			runIdleCompaction: async () => {},
			runEphemeralTurn,
		} as unknown as IdleMaintenanceSession;
		const recaps: string[] = [];
		const maintenance = new IdleMaintenance(session, { onRecap: recap => recaps.push(recap) });
		try {
			for (const listener of listeners) listener({ type: "agent_end", messages });
			for (let index = 0; index < 20; index++) await Promise.resolve();
			vi.advanceTimersByTime(1_000);
			for (let index = 0; index < 20; index++) await Promise.resolve();
		} finally {
			maintenance.dispose();
		}
		return { runEphemeralTurn, recordRecap, recaps };
	}

	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("recaps an Antigravity session on the smol model", async () => {
		const { runEphemeralTurn, recaps } = await recapTurns(
			AGY,
			{ smol: "anthropic/claude-sonnet-4-5:low" },
			AGY,
			SONNET,
		);

		expect(runEphemeralTurn).toHaveBeenCalledTimes(1);
		const options = runEphemeralTurn.mock.calls[0]![0];
		expect(options.modelOverride?.model.provider).toBe("anthropic");
		expect(options.modelOverride?.thinkingLevel).toBe(Effort.Low);
		expect(recaps).toEqual(["Recap: all done."]);
	});

	it.each([
		["unset", {}, [AGY, SONNET]],
		["unavailable", { smol: "anthropic/claude-sonnet-4-5" }, [AGY]],
		["Antigravity", { smol: "google-antigravity/claude-opus-4-5" }, [AGY, SONNET]],
	])("skips an Antigravity session's recap when smol is %s", async (_case, roles, available) => {
		const { runEphemeralTurn, recaps } = await recapTurns(AGY_CLI, roles, ...(available as Model<Api>[]));

		expect(runEphemeralTurn).not.toHaveBeenCalled();
		expect(recaps).toEqual([]);
	});

	it("recaps a non-Antigravity session on its own model", async () => {
		const { runEphemeralTurn, recaps } = await recapTurns(SONNET, {}, SONNET);

		expect(runEphemeralTurn).toHaveBeenCalledTimes(1);
		expect(runEphemeralTurn.mock.calls[0]![0].modelOverride).toBeUndefined();
		expect(recaps).toEqual(["Recap: all done."]);
	});
});

describe("composer prediction", () => {
	function predict(model: Model<Api>, roles: Record<string, string>, ...available: Model<Api>[]) {
		const turns: EphemeralTurnOptions[] = [];
		const sessionManager = SessionManager.inMemory();
		sessionManager.appendMessage({ role: "user", content: "fix the bug", timestamp: 1 } as never);
		const session = {
			model,
			settings: Settings.isolated({ modelRoles: roles }),
			modelRegistry: registryOf(...available),
			sessionId: "provider-session",
			isStreaming: false,
			isCompacting: false,
			messages: [{ role: "user", content: "fix the bug", timestamp: 1 }] as AgentMessage[],
			sessionManager,
			ephemeralMaxTokensPreservesRequest: () => true,
			async runEphemeralTurn(options: EphemeralTurnOptions): Promise<EphemeralTurnResult> {
				turns.push(options);
				return {
					replyText: "run the tests",
					assistantMessage: { usage: { input: 1, output: 1 } } as unknown as AssistantMessage,
				};
			},
		};
		const composer = new Composer({ text: "" });
		const controller = new ComposerPredictionController({
			settings: Settings.isolated({ "composer.predictions": true }),
			viewSession: session,
			focusedAgentId: undefined,
			composer,
		} as unknown as ConstructorParameters<typeof ComposerPredictionController>[0]);
		controller.request();
		return { controller, turns };
	}

	async function settle(): Promise<void> {
		for (let index = 0; index < 20; index++) await Promise.resolve();
	}

	it("predicts for an Antigravity session on the smol model", async () => {
		const { controller, turns } = predict(AGY, { smol: "anthropic/claude-sonnet-4-5:low" }, AGY, SONNET);
		await settle();

		expect(turns).toHaveLength(1);
		expect(turns[0]?.modelOverride?.model.provider).toBe("anthropic");
		expect(turns[0]?.modelOverride?.thinkingLevel).toBe(Effort.Low);
		// The session model's cache-preserving output cap does not apply to another model.
		expect(turns[0]?.maxTokens).toBeUndefined();
		expect(controller.choices).toEqual(["run the tests"]);
	});

	it.each([
		["unset", {}, [AGY, SONNET]],
		["unavailable", { smol: "anthropic/claude-sonnet-4-5" }, [AGY]],
		["Antigravity", { smol: "antigravity-cli/claude-sonnet-5-5" }, [AGY, AGY_CLI]],
	])("makes no prediction for an Antigravity session when smol is %s", async (_case, roles, available) => {
		const { controller, turns } = predict(AGY, roles, ...(available as Model<Api>[]));
		await settle();

		expect(turns).toHaveLength(0);
		expect(controller.choices).toBeUndefined();
	});

	it("predicts for a non-Antigravity session on its own model, with the cache-preserving cap", async () => {
		const { controller, turns } = predict(SONNET, {}, SONNET);
		await settle();

		expect(turns).toHaveLength(1);
		expect(turns[0]?.modelOverride).toBeUndefined();
		// The session model reasons at the session effort, so dogfood's cap is the larger one.
		expect(turns[0]?.maxTokens).toBe(2048);
		expect(controller.choices).toEqual(["run the tests"]);
	});
});

describe("runEphemeralTurn modelOverride", () => {
	let session: AgentSession | undefined;
	let authStorage: AuthStorage | undefined;

	afterEach(async () => {
		await session?.dispose();
		authStorage?.close();
		session = undefined;
		authStorage = undefined;
	});

	function replyingStream(model: Model<Api>): AssistantMessageEventStream {
		const stream = new AssistantMessageEventStream();
		queueMicrotask(() => {
			const message: AssistantMessage = {
				...createAssistantMessage("side reply"),
				api: model.api,
				provider: model.provider,
				model: model.id,
			};
			stream.push({ type: "start", partial: message });
			stream.push({ type: "text_delta", contentIndex: 0, delta: "side reply", partial: message });
			stream.push({ type: "done", reason: "stop", message });
		});
		return stream;
	}

	async function createSession(model: Model<Api>) {
		const calls: Array<{ model: Model<Api>; context: Context; options?: SimpleStreamOptions }> = [];
		authStorage = await AuthStorage.create(":memory:");
		authStorage.keys.setRuntime("anthropic", "anthropic-key");
		session = new AgentSession({
			agent: new Agent({
				getApiKey: () => "agy-key",
				initialState: { model, systemPrompt: ["Test"], tools: [], messages: [] },
				streamFn: () => replyingStream(model),
			}),
			sessionManager: SessionManager.inMemory(),
			settings: Settings.isolated({ "compaction.enabled": false, "retry.enabled": false }),
			modelRegistry: new ModelRegistry(authStorage),
			sideStreamFn: (sideModel, context, options) => {
				calls.push({ model: sideModel, context, options });
				return replyingStream(sideModel);
			},
		});
		session.agent.appendMessage({ role: "user", content: [{ type: "text", text: "Hi" }], timestamp: 1 });
		session.agent.appendMessage({
			...createAssistantMessage("Hello"),
			api: model.api,
			provider: model.provider,
			model: model.id,
		});
		return { session, calls };
	}

	it("sends the side turn to the override model with its own reasoning, not the session model's lineage", async () => {
		const { session: target, calls } = await createSession(AGY);

		const result = await target.runEphemeralTurn({
			promptText: "Estimate completion.",
			modelOverride: { model: SONNET, thinkingLevel: Effort.Low },
		});

		expect(result.replyText).toBe("side reply");
		expect(calls).toHaveLength(1);
		expect(calls[0]?.model.provider).toBe("anthropic");
		expect(calls[0]?.model.id).toBe("claude-sonnet-4-5");
		expect(calls[0]?.options?.reasoning).toBe(Effort.Low);
		expect(calls[0]?.options?.parentSessionId).toBeUndefined();
		// The side turn never reuses the session's own conversation id for its provider session.
		expect(calls[0]?.options?.sessionId).toContain(":side:");
	});

	it("runs on the session model when no override is given", async () => {
		const { session: target, calls } = await createSession(SONNET);

		await target.runEphemeralTurn({ promptText: "Estimate completion." });

		expect(calls).toHaveLength(1);
		expect(calls[0]?.model).toBe(SONNET);
		expect(calls[0]?.options?.parentSessionId).toBe(target.sessionId);
	});
});
