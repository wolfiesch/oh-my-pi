/**
 * Step summaries (`display.stepSummaries`): after each agent step that called
 * tools, a small model captions it in one plain-English line that leads the
 * step's usage row.
 *
 * The model sees a bounded digest of the step (thinking, calls with their
 * intents, the head of each result, the request it serves, and the last few
 * captions) rather than the conversation, so a caption costs a few hundred
 * input tokens whatever the session's context size. The model comes from the
 * `tiny` role. Any failure, timeout, or missing model yields no caption: the
 * row stays as it was.
 *
 * A step made only of `wait` calls never reaches the model: its job snapshots
 * caption it locally, and it gets no caption while every job is still running.
 */
import { type AgentTelemetryConfig, instrumentedCompleteSimple, resolveTelemetry } from "@oh-my-pi/pi-agent-core";
import type { AssistantMessage, TextContent, ToolResultMessage } from "@oh-my-pi/pi-ai";
import * as AIError from "@oh-my-pi/pi-ai/error";
import { parseTextSignature } from "@oh-my-pi/pi-ai/providers/openai-shared";
import { withCredentialRedaction } from "@oh-my-pi/pi-ai/providers/transform-messages";
import { isRecord, logger, prompt, sanitizeText } from "@oh-my-pi/pi-utils";
import type { ModelRegistry } from "../config/model-registry";
import { roleCandidatePool } from "../config/model-roles";
import { getModelMatchPreferences, resolveModelRoleValue } from "../config/model-resolver";
import type { Settings } from "../config/settings";
import stepSummaryPrompt from "../prompts/system/step-summary.md" with { type: "text" };
import stepSummaryUserPrompt from "../prompts/system/step-summary-user.md" with { type: "text" };
import type { SecretObfuscator } from "../secrets/obfuscator";
import { cfgSecretsEnabled } from "../secrets/settings";
import { isAntigravityProvider } from "../session/antigravity-side-requests";
import type { CostGateApi } from "../session/cost-gate";

const SYSTEM_PROMPT = prompt.render(stepSummaryPrompt);

/** Session custom-entry type that persists a caption for replay: data is {@link StepSummaryEntryData}. */
export const STEP_SUMMARY_CUSTOM_TYPE = "step-summary";

export interface StepSummaryEntryData {
	/** `timestamp` of the assistant message the caption describes. */
	messageTimestamp: number;
	summary: string;
}

/** Hard cap; a caption is ~20 tokens, the headroom covers backends that ignore `disableReasoning`. */
const MAX_TOKENS = 512;
/** A caption that lands later than this is not worth the wait. */
const TIMEOUT_MS = 15_000;
/** Longest caption shown; the prompt asks for 12 words. */
const MAX_SUMMARY_CHARS = 120;
/** Captions of earlier steps given as context, newest last. */
const RECENT_SUMMARIES = 2;

const REQUEST_CHARS = 400;
const THINKING_CHARS = 2000;
const TEXT_CHARS = 600;
const ARGS_CHARS = 300;
const RESULT_CHARS = 600;
const DIGEST_CHARS = 6000;

export interface StepSummaryInput {
	message: AssistantMessage;
	toolResults: readonly ToolResultMessage[];
	/** The user request this step serves. */
	request?: string;
}

export interface StepSummarizerDeps {
	settings: Settings;
	registry: ModelRegistry;
	sessionId: string;
	metadataResolver?: (provider: string) => Record<string, unknown> | undefined;
	/** The session's secret obfuscator, read per request so toggles apply. */
	obfuscator?: () => SecretObfuscator | undefined;
	/** The session's cost gate: a capped session sends no captions, and each reply's cost is charged to it. */
	costGate?: () => CostGateApi | undefined;
	telemetry?: () => AgentTelemetryConfig | undefined;
	/**
	 * Told once per summarizer when the caption model's provider rejects the
	 * account (bad key, no credit, usage limit), since every later step would
	 * fail the same way and leave its row uncaptioned.
	 */
	onUnavailable?: (message: string) => void;
}

function clip(text: string, max: number): string {
	const flat = text.replace(/\s+/g, " ").trim();
	return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
}

function resultText(result: ToolResultMessage): string {
	let out = "";
	for (const block of result.content) {
		if (block.type === "text") out += `${block.text}\n`;
		else out += "[image]\n";
	}
	return out;
}

/**
 * The model's answer text. Codex-style backends can stream a `commentary`
 * preamble before the `final_answer` item; only the answer is the caption.
 */
function replyText(content: AssistantMessage["content"]): string {
	const texts = content.filter((block): block is TextContent => block.type === "text" && block.text.trim() !== "");
	const answers = texts.filter(block => parseTextSignature(block.textSignature)?.phase === "final_answer");
	if (answers.length > 0) return answers.map(block => block.text).join("\n");
	return texts.at(-1)?.text ?? "";
}

/**
 * The bounded text a caption is written from, or `undefined` when the step
 * called no tools (its reply text already says what it did). The fields are
 * clipped here; `step-summary-user.md` lays them out.
 */
export function buildStepDigest(input: StepSummaryInput, recent: readonly string[] = []): string | undefined {
	const toolCalls = input.message.content.filter(block => block.type === "toolCall");
	if (toolCalls.length === 0) return undefined;
	let thinking = "";
	let said = "";
	for (const block of input.message.content) {
		if (block.type === "thinking") thinking += `${block.thinking} `;
		else if (block.type === "text") said += `${block.text} `;
	}
	const results = new Map(input.toolResults.map(result => [result.toolCallId, result]));
	const calls = toolCalls.map((call, index) => {
		const result = results.get(call.id);
		return {
			n: index + 1,
			name: call.name,
			intent: clip(call.intent ?? "", 120),
			args: clip(JSON.stringify(call.arguments ?? {}), ARGS_CHARS),
			// Empty when the result had no text; the template then says so.
			result: result ? clip(resultText(result), RESULT_CHARS) : "",
			isError: result?.isError === true,
			missing: !result,
		};
	});
	const digest = prompt
		.render(stepSummaryUserPrompt, {
			request: clip(input.request ?? "", REQUEST_CHARS),
			earlier: recent,
			thinking: clip(thinking, THINKING_CHARS),
			said: clip(said, TEXT_CHARS),
			calls,
		})
		.trimEnd();
	return digest.length <= DIGEST_CHARS ? digest : `${digest.slice(0, DIGEST_CHARS - 1)}…`;
}

/** First line of a reply with markdown, quotes, and the trailing period stripped; `undefined` when nothing is left. */
export function normalizeStepSummary(reply: string): string | undefined {
	const line = reply
		.split("\n")
		.map(part => part.trim())
		.find(part => part.length > 0);
	if (!line) return undefined;
	// Emphasis and code marks go first so the label, quote, and period checks see bare text;
	// `_` stays because captions name snake_case identifiers.
	const cleaned = line
		.replace(/[*`]/g, "")
		.replace(/^[->#\s]+/, "")
		.replace(/^(?:summary|caption)\s*:\s*/i, "")
		.replace(/[.\s]+$/, "")
		.replace(/^["'“‘]+|["'”’]+$/g, "")
		.replace(/[.\s]+$/, "")
		.trim();
	if (!cleaned) return undefined;
	return cleaned.length <= MAX_SUMMARY_CHARS ? cleaned : `${cleaned.slice(0, MAX_SUMMARY_CHARS - 1)}…`;
}

/** Longest job name a local caption quotes. */
const LOCAL_NAME_CHARS = 80;

/** A step settled without a model request: its caption, or none when the step brought no news. */
export interface LocalStepSummary {
	readonly summary: string | undefined;
}

/**
 * Settles a step made only of successful `wait` calls without a model
 * request: the job snapshots in its results already state the outcome. No
 * caption while every job is still running, since the wait brought no news;
 * otherwise what finished, failed, or was cancelled. `undefined` for any
 * other step, including a wait that failed or reports no jobs.
 */
export function localStepSummary(input: StepSummaryInput): LocalStepSummary | undefined {
	const calls = input.message.content.filter(block => block.type === "toolCall");
	if (calls.length === 0 || calls.some(call => call.name !== "wait")) return undefined;
	const results = new Map(input.toolResults.map(result => [result.toolCallId, result]));
	// Waits in one step can report the same job: its last snapshot wins.
	const jobs = new Map<string, { status: string; name: string; exitCode: number | undefined }>();
	for (const call of calls) {
		const result = results.get(call.id);
		if (!result || result.isError || !isRecord(result.details)) return undefined;
		const listed = result.details.jobs;
		if (!Array.isArray(listed) || listed.length === 0) return undefined;
		for (const job of listed) {
			if (!isRecord(job) || typeof job.id !== "string" || typeof job.status !== "string") return undefined;
			// The model's words for the job, else its command line.
			const named = [job.intent, job.label].find(value => typeof value === "string" && value.trim() !== "");
			const name = sanitizeText(typeof named === "string" ? named : job.id)
				.replace(/\s+/g, " ")
				.trim();
			jobs.set(job.id, {
				status: job.status,
				name: clip(name, LOCAL_NAME_CHARS),
				exitCode: typeof job.exitCode === "number" ? job.exitCode : undefined,
			});
		}
	}
	const settled = [...jobs.values()].filter(job => job.status !== "running");
	if (settled.length === 0) return { summary: undefined };
	const count = (status: string): number => settled.filter(job => job.status === status).length;
	const failed = count("failed");
	const cancelled = count("cancelled");
	const finished = settled.length - failed - cancelled;
	let caption: string;
	if (settled.length === 1) {
		const only = settled[0]!;
		const exit = only.exitCode ? ` (exit ${only.exitCode})` : "";
		const outcome = failed ? `Failed${exit}` : cancelled ? "Cancelled" : "Finished";
		caption = `${outcome}: ${only.name}`;
	} else {
		const tally = (
			[
				[failed, "failed"],
				[cancelled, "cancelled"],
				[finished, "finished"],
			] as const
		).filter(([n]) => n > 0);
		caption =
			tally.length === 1
				? `${settled.length} jobs ${tally[0]![1]}`
				: `${settled.length} jobs settled: ${tally.map(([n, word]) => `${n} ${word}`).join(", ")}`;
	}
	const running = jobs.size - settled.length;
	if (running > 0) caption += `; ${running} still running`;
	return { summary: normalizeStepSummary(caption) };
}

/** Per-session caption service. One instance per event controller; {@link dispose} cancels requests in flight. */
export class StepSummarizer {
	readonly #deps: StepSummarizerDeps;
	readonly #abort = new AbortController();
	readonly #recent: string[] = [];
	#reportedUnavailable = false;

	constructor(deps: StepSummarizerDeps) {
		this.#deps = deps;
	}

	/**
	 * Caption one step; `undefined` when the step needs none or no caption could be produced.
	 * `onUsage` receives the model's reply, a failed one included, so the caller can journal its usage
	 * against this step for `/usage` and `omp stats`.
	 */
	async summarize(input: StepSummaryInput, onUsage?: (reply: AssistantMessage) => void): Promise<string | undefined> {
		if (this.#abort.signal.aborted) return undefined;
		const local = localStepSummary(input);
		if (local) return local.summary === undefined ? undefined : this.#remember(local.summary);
		const digest = buildStepDigest(input, this.#recent);
		if (!digest) return undefined;
		const { settings, registry } = this.#deps;
		// A dedicated id keeps caption traffic out of the foreground session's provider state and prompt cache.
		const sessionId = `${this.#deps.sessionId}-step-summary`;
		let modelLabel: string | undefined;
		try {
			// Captions never run on an Antigravity route, whether `tiny` names one or it is the only match: a
			// side request there shares the Google account's conversation envelope with the streaming main turn.
			const pool = roleCandidatePool("tiny", settings, registry).filter(
				candidate => !isAntigravityProvider(candidate.provider),
			);
			const model = resolveModelRoleValue("@tiny", pool, {
				settings,
				matchPreferences: getModelMatchPreferences(settings),
			}).model;
			if (!model || isAntigravityProvider(model.provider)) return undefined;
			modelLabel = `${model.provider}/${model.id}`;
			const signal = AbortSignal.any([this.#abort.signal, AbortSignal.timeout(TIMEOUT_MS)]);
			const apiKey = await registry.getApiKey(model, sessionId, { signal });
			if (!apiKey || signal.aborted) return undefined;
			// Captions run outside the session's metered stream, so they pass its cost gate here.
			const costGate = this.#deps.costGate?.();
			if (costGate?.check()) return undefined;
			const obfuscator = this.#deps.obfuscator?.();
			// The digest carries the user's request and tool output, so it follows the session's
			// credential redaction policy like its conversation requests.
			const response = await withCredentialRedaction(cfgSecretsEnabled.get(settings), () =>
				instrumentedCompleteSimple(
					model,
					{
						systemPrompt: [SYSTEM_PROMPT],
						messages: [{ role: "user", content: obfuscator?.obfuscate(digest) ?? digest, timestamp: Date.now() }],
					},
					{
						apiKey: registry.resolver(model, sessionId),
						sessionId,
						maxTokens: MAX_TOKENS,
						disableReasoning: true,
						temperature: 0,
						metadata: this.#deps.metadataResolver?.(model.provider),
						signal,
					},
					{ telemetry: resolveTelemetry(this.#deps.telemetry?.(), sessionId), oneshotKind: "step_summary" },
				),
			);
			costGate?.record(response.usage.cost.total);
			onUsage?.(response);
			if (response.stopReason === "error" || response.stopReason === "aborted") {
				logger.debug("step-summary: request failed", { model: model.id, error: response.errorMessage });
				if (response.stopReason === "error") this.#reportIfUnavailable(response, modelLabel, response.errorMessage);
				return undefined;
			}
			const reply = replyText(response.content);
			const summary = normalizeStepSummary(obfuscator ? obfuscator.deobfuscate(reply) : reply);
			if (!summary) return undefined;
			return this.#remember(summary);
		} catch (error) {
			if (!this.#abort.signal.aborted) {
				const message = error instanceof Error ? error.message : String(error);
				logger.debug("step-summary: request threw", { error: message });
				this.#reportIfUnavailable(error, modelLabel, message);
			}
			return undefined;
		}
	}

	/** Keeps `summary` among the captions later digests quote. */
	#remember(summary: string): string {
		this.#recent.push(summary);
		if (this.#recent.length > RECENT_SUMMARIES) this.#recent.shift();
		return summary;
	}

	/** Surface an account-level rejection once; transient failures stay in the debug log. */
	#reportIfUnavailable(error: unknown, modelLabel: string | undefined, detail: string | undefined): void {
		if (this.#reportedUnavailable || !this.#deps.onUnavailable || !AIError.isAuthRetryableError(error)) return;
		this.#reportedUnavailable = true;
		const source = modelLabel ?? "The step summary model";
		const reason = detail ? `: ${detail}` : "";
		this.#deps.onUnavailable(
			`Step summaries paused: ${source} rejected the request${reason}. Fix that account or assign another model to the tiny role.`,
		);
	}

	dispose(): void {
		this.#abort.abort();
	}
}

/** Persisted captions by assistant-message timestamp, for transcript replay. */
export function stepSummariesFromEntries(
	entries: readonly { type: string; customType?: string; data?: unknown }[],
): Map<number, string> {
	const summaries = new Map<number, string>();
	for (const entry of entries) {
		if (entry.type !== "custom" || entry.customType !== STEP_SUMMARY_CUSTOM_TYPE) continue;
		const data = entry.data;
		if (!isRecord(data)) continue;
		const { messageTimestamp, summary } = data;
		if (typeof messageTimestamp === "number" && typeof summary === "string" && summary) {
			summaries.set(messageTimestamp, summary);
		}
	}
	return summaries;
}
