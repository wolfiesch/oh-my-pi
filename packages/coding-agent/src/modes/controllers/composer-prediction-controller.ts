import { type AgentMessage, isExcludedFromContext } from "@oh-my-pi/pi-agent-core";
import type { AssistantMessage } from "@oh-my-pi/pi-ai";
import { signal } from "@oh-my-pi/pi-tui";
import type { MeterProvider } from "@opentelemetry/api";
import { logger, prompt, sanitizeText } from "@oh-my-pi/pi-utils";
import composerPredictionPrompt from "../../prompts/system/composer-prediction-user.md" with { type: "text" };
import type { AgentViewSession } from "../../session/agent-session-handle";
import { completionRecord } from "../../session/model-usage-journal";
import { resolveSideRequestModel, type SideRequestModelOverride } from "../../session/antigravity-side-requests";
import { isAdvisorCard } from "../../session/queued-messages";
import { textContent } from "../../session/transcript/transcript-entry";
import { shouldDisableReasoning } from "../../thinking/levels";
import { cfgComposerPredictionAlternatives, cfgComposerPredictions } from "../settings";
import type { InteractiveModeContext } from "../types";
import {
	type PredictionOutcome,
	recordPredictionRequest,
	recordPredictionResolved,
	recordPredictionShown,
} from "./composer-prediction-telemetry";

/** Reply the prediction prompt asks for when the model has no confident guess. */
const SKIP_REPLY = "NO_PREDICTION";
/** Longer replies are rambling, not a message the user would type; drop them. */
const MAX_PREDICTION_LENGTH = 500;
/** Most alternatives one request asks for and the composer offers. */
export const MAX_PREDICTION_CHOICES = 4;
/**
 * Output cap for the side turn. Providers key prompt caches on reasoning parameters, so the
 * prediction runs at the lowest effort only where that change rides a per-message control (see
 * `minimizeEffort`), keeps the session's reasoning elsewhere, and sends this cap only where it
 * leaves reasoning unchanged. Leaves room for a short reasoning pass on effort models.
 */
const PREDICTION_MAX_TOKENS = 1024;
/**
 * The cap where `minimizeEffort` cannot lower the side turn's effort, so it reasons at the
 * session's: room for that longer pass, which otherwise spends the cap before the first line.
 */
const PREDICTION_MAX_TOKENS_AT_SESSION_EFFORT = 2048;
/** A prediction that has not arrived by then is no longer worth paying for or showing. */
const PREDICTION_DEADLINE_MS = 15_000;
/**
 * The deadline where the side turn reasons at the session's effort. A high-effort pass on a
 * large context runs past 15 s (Gemini 4 at high spends 10 to 40 s per turn), which timed
 * out every such prediction; a late prediction is still worth offering in an empty composer.
 */
const PREDICTION_DEADLINE_MS_AT_SESSION_EFFORT = 45_000;
/** Usage-ledger purpose, so session totals and `/stats` include prediction requests. */
const USAGE_PURPOSE = "composer-prediction";
/** Custom entry for a prediction reply. */
export const COMPOSER_PREDICTION_ENTRY_TYPE = "composer_prediction";
/** Custom entry for what the next sent message did with an offered prediction. */
export const COMPOSER_PREDICTION_OUTCOME_ENTRY_TYPE = "composer_prediction_outcome";
/** Short digest of the prompt template; it changes whenever the template does. */
const PROMPT_VERSION = new Bun.CryptoHasher("sha256").update(composerPredictionPrompt).digest("hex").slice(0, 12);

/** Data of a {@link COMPOSER_PREDICTION_ENTRY_TYPE} entry. */
export interface ComposerPredictionEntryData {
	/** Joins the prediction to its {@link ComposerPredictionOutcomeEntryData outcome}. */
	id: string;
	/** Entry the request branched from: the conversation point predicted for, and its usage entry's parent. */
	leafId: string | null;
	/** Identifies the prompt template, so results can be compared across prompt changes. */
	promptVersion: string;
	/** How the request settled; only an `offered` reply reached the composer. */
	request: PredictionOutcome;
	/** Alternatives the prompt asked for at most. */
	maxChoices: number;
	/**
	 * The parsed alternatives in the order offered: the model's, most likely first, with those repeating a
	 * message the user already typed moved last. Absent when the model skipped or nothing usable remained.
	 */
	choices?: readonly string[];
	/** For each of {@link choices}, its place in the model's reply; present only when repeats were moved. */
	modelOrder?: readonly number[];
	/**
	 * Places in {@link choices} of the repeats left where the model put them, because they name an item of
	 * the latest reply's numbered list; present only when there are any.
	 */
	keptRepeats?: readonly number[];
}

/**
 * What the next sent message did with an offered prediction: `accepted` sent an alternative as
 * inserted by Tab or Right, `edited` changed it after that insertion, `ignored` never inserted a
 * painted one, and `unseen` never painted it.
 */
export type ComposerPredictionSentOutcome = "accepted" | "edited" | "ignored" | "unseen";

/** Data of a {@link COMPOSER_PREDICTION_OUTCOME_ENTRY_TYPE} entry. */
export interface ComposerPredictionOutcomeEntryData {
	/** The {@link ComposerPredictionEntryData.id} it settles. */
	id: string;
	outcome: ComposerPredictionSentOutcome;
	/** Rank (0 is most likely) of the alternative inserted last; absent when none was inserted. */
	rank?: number;
}
/** One pair of double quotes or backticks around the whole reply. */
const WRAPPING_QUOTES = /^(?:"([^"]*)"|“([^“”]*)”|`([^`]*)`)$/;
/** A list marker some models put before each alternative despite the prompt. */
const LIST_MARKER = /^\s*(?:[-*•]|\d{1,2}[.)])\s+/;
/** Everything but letters and digits, so alternatives differing only in case or punctuation fold together. */
const NON_WORD = /[^\p{L}\p{N}]+/gu;
/**
 * Share of their combined distinct words two messages must have in common for one to repeat the other.
 * Short messages have to match nearly word for word: "run the tests now" repeats "run the tests", while
 * "yes do 2 and 3" does not repeat "yes do 1 and 2".
 */
const REPEAT_WORD_OVERLAP = 0.75;

/** A numbered list item opening a line of a reply (`1.`, `2)`, `(3)`), after any bullet, heading, quote, or bold marker. */
const NUMBERED_ITEM = /^[ \t]*(?:[-*+>•][ \t]+)?(?:#{1,6}[ \t]+)?(?:\*\*|__)?\(?(\d{1,2})[.)](?:\*\*|__)?[ \t]+\S/gm;
/**
 * A number standing alone in a message, the way "do 2" or "1, 3 and #4" name list items. A number inside a
 * version, time, date, path, amount, or name ("1.2", "7:41", "$30", "gpt-5") does not count, nor does one
 * counting a unit ("5 minutes", "3 more").
 */
const ITEM_REFERENCE =
	/(?<![\p{L}\p{N}_./:$-])\d{1,2}(?![\p{L}\p{N}_/:%-]|\.\d|,\d{3}|\s+(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?|times|more|percent)\b)/giu;

/**
 * The message a prediction is keyed on: the last one before `end` that reaches the model and is not an advisor
 * card. Silent advisor notes and rows kept out of context (an extension's stats line sent with
 * `excludeFromContext`) land after the turn without changing what the user would reply to.
 */
function predictionAnchor(messages: readonly AgentMessage[], end = messages.length): AgentMessage | undefined {
	for (let i = end - 1; i >= 0; i--) {
		const message = messages[i];
		if (isAdvisorCard(message) || isExcludedFromContext(message)) continue;
		return message;
	}
	return undefined;
}

/** The conversation point a prediction was made for: a new message or session invalidates it. */
interface PredictionSource {
	session: AgentViewSession;
	lastMessage: AgentMessage | undefined;
	/** Session file and entry the request branched from; its usage is recorded there. */
	sessionId: string;
	leafId: string | null;
	/** `provider/model` serving the request, for metrics. */
	model: string;
}

interface Prediction {
	/** Alternatives, most likely first; one unless `composer.predictionAlternatives` is on. */
	choices: readonly string[];
	source: PredictionSource;
	/** `performance.now()` when the composer first displayed the prediction; unset while never displayed. */
	shownAt: number | undefined;
	/** Time from first display to the first insert; unset while not inserted or inserted before any display. */
	acceptDelayMs: number | undefined;
	/** Rank of the alternative the user inserted last; unset while none was inserted. */
	rank: number | undefined;
	/** `id` of the journal entry recording it. Unset once settled, or when it was never journaled. */
	journalId: string | undefined;
}

/** What {@link ComposerPredictionController.settle} needs of a prediction, kept past its retirement. */
type UnsettledPrediction = Pick<Prediction, "choices" | "source" | "rank"> & { journalId: string; shown: boolean };

type PredictionContext = Pick<InteractiveModeContext, "settings" | "viewSession" | "focusedAgentId" | "composer">;

/**
 * Normalize a prediction reply to the single line the composer shows, or
 * `undefined` when the model skipped, rambled, or replied with nothing usable.
 */
export function parseComposerPrediction(reply: string): string | undefined {
	let text = sanitizeText(reply).replace(/\s+/g, " ").trim();
	const quoted = WRAPPING_QUOTES.exec(text);
	if (quoted) text = (quoted[1] ?? quoted[2] ?? quoted[3] ?? "").trim();
	if (!text || text.includes(SKIP_REPLY) || text.length > MAX_PREDICTION_LENGTH) return undefined;
	return text;
}

/**
 * Normalize an alternatives reply (one message per line, most likely first) to at most `max` distinct
 * lines, or `undefined` when the model skipped or nothing usable remains. List markers and wrapping
 * quotes are stripped per line; a leading preamble line ending in a colon, lines that ramble, repeat an
 * earlier one up to case and punctuation, or carry the skip reply are dropped.
 */
export function parseComposerPredictions(reply: string, max: number): string[] | undefined {
	const lines = reply
		.split(/\r?\n/)
		.map(raw => raw.replace(LIST_MARKER, ""))
		.filter(line => line.trim());
	const choices: string[] = [];
	const seen = new Set<string>();
	for (const [i, line] of lines.entries()) {
		if (choices.length === max) break;
		// A skip in place of the most likely message declines the whole prediction.
		if (choices.length === 0 && line.includes(SKIP_REPLY)) return undefined;
		const text = parseComposerPrediction(line);
		if (!text) continue;
		// "Here are some options:" introducing the alternatives below it, despite the prompt.
		if (i === 0 && i < lines.length - 1 && text.endsWith(":")) continue;
		// Lines with no letters or digits (an emoji, "?") fold to nothing; compare those verbatim.
		const key = text.toLowerCase().replace(NON_WORD, " ").trim() || text;
		if (seen.has(key)) continue;
		seen.add(key);
		choices.push(text);
	}
	return choices.length > 0 ? choices : undefined;
}

/** The distinct words of a message, folded for comparison; a message with none is its own single word. */
function foldedWords(text: string): Set<string> {
	const folded = text.toLowerCase().replace(NON_WORD, " ").trim();
	return new Set(folded ? folded.split(" ") : [text]);
}

/** The numbers of the items in the numbered lists of `reply`; none unless it numbers at least two. */
function numberedItems(reply: string): Set<number> {
	const items = new Set<number>();
	for (const item of reply.matchAll(NUMBERED_ITEM)) items.add(Number(item[1]));
	return items.size > 1 ? items : new Set();
}

/** How {@link orderComposerPredictions} arranged a reply's alternatives. */
export interface ComposerPredictionOrder {
	/** Indices into the alternatives, in the order to offer them. */
	order: number[];
	/** Places in {@link order} of the repeats left where the model put them. */
	keptRepeats: number[];
}

/**
 * The order to offer `choices` in: alternatives repeating a message the user already `typed` go behind the
 * rest, and each group keeps the model's order. A message already sent is rarely the next one, and it is
 * what the model over-proposes; it stays reachable when it is.
 *
 * A repeat naming an item of a numbered list in `reply`, the latest assistant reply, stays where the model
 * put it: "do 2" picks from the list in front of the user, whichever list it picked from before.
 */
export function orderComposerPredictions(
	choices: readonly string[],
	typed: readonly string[],
	reply: string,
): ComposerPredictionOrder {
	const sent = typed.map(foldedWords);
	const items = numberedItems(reply);
	const fresh: number[] = [];
	const repeats: number[] = [];
	const keptRepeats: number[] = [];
	for (const [i, choice] of choices.entries()) {
		const words = foldedWords(choice);
		const repeated = sent.some(earlier => {
			let shared = 0;
			for (const word of words) if (earlier.has(word)) shared++;
			return shared / (words.size + earlier.size - shared) >= REPEAT_WORD_OVERLAP;
		});
		const namesItem =
			repeated && items.size > 0 && choice.match(ITEM_REFERENCE)?.some(number => items.has(Number(number)));
		// The others kept ahead of the moved repeats come first, so its place among them is its place offered.
		if (namesItem) keptRepeats.push(fresh.length);
		(repeated && !namesItem ? repeats : fresh).push(i);
	}
	return { order: fresh.concat(repeats), keptRepeats };
}

/** Whether the person at the keyboard sent `message`, rather than the harness or an agent. */
function isTypedByUser(message: AgentMessage): message is Extract<AgentMessage, { role: "user" }> {
	return message.role === "user" && !message.synthetic && message.attribution !== "agent";
}

/** Text of the latest assistant message that has any: the reply the next message answers. */
function latestReply(messages: readonly AgentMessage[]): string {
	for (let i = messages.length - 1; i >= 0; i--) {
		const message = messages[i]!;
		if (message.role !== "assistant") continue;
		const text = textContent(message.content, "\n");
		if (text.trim()) return text;
	}
	return "";
}

/**
 * Whether the side turn reasons at the session's effort: the session thinks and the model's
 * transport has no per-message control to lower it (OpenAI Responses and Codex
 * `configuration_update`, which Responses skips in pro mode; Anthropic per-message effort, which
 * lowers only once an earlier assistant message recorded an effort).
 */
function reasonsAtSessionEffort(session: Pick<AgentViewSession, "model" | "thinkingLevel" | "messages">): boolean {
	const { model } = session;
	if (!model?.reasoning || shouldDisableReasoning(session.thinkingLevel)) return false;
	const { compat } = model;
	const configurationUpdate =
		compat !== undefined && "supportsConfigurationUpdate" in compat && compat.supportsConfigurationUpdate === true;
	const perMessageEffort =
		compat !== undefined &&
		"supportsPerMessageEffort" in compat &&
		compat.supportsPerMessageEffort === true &&
		session.messages.some(message => message.role === "assistant" && message.requestControls?.effort !== undefined);
	return !(
		(model.api === "openai-responses" && configurationUpdate && model.reasoningMode !== "pro") ||
		(model.api === "openai-codex-responses" && configurationUpdate) ||
		perMessageEffort
	);
}

/**
 * Output cap for a prediction on `session`, or `undefined` where a cap would change the request.
 * At the lowest effort the side turn needs less room than at the session's.
 */
export function composerPredictionMaxTokens(
	session: Pick<AgentViewSession, "model" | "thinkingLevel" | "messages" | "ephemeralMaxTokensPreservesRequest">,
): number | undefined {
	if (!session.ephemeralMaxTokensPreservesRequest()) return undefined;
	return reasonsAtSessionEffort(session) ? PREDICTION_MAX_TOKENS_AT_SESSION_EFFORT : PREDICTION_MAX_TOKENS;
}

/** How long a prediction on `session` may take before it is no longer worth showing. */
export function composerPredictionDeadlineMs(
	session: Pick<AgentViewSession, "model" | "thinkingLevel" | "messages">,
): number {
	return reasonsAtSessionEffort(session) ? PREDICTION_DEADLINE_MS_AT_SESSION_EFFORT : PREDICTION_DEADLINE_MS;
}

/** The reply's alternatives, or its single prediction as the only one when alternatives are off. */
function parseReply(reply: string, alternatives: boolean): string[] | undefined {
	if (alternatives) return parseComposerPredictions(reply, MAX_PREDICTION_CHOICES);
	const text = parseComposerPrediction(reply);
	return text === undefined ? undefined : [text];
}

/**
 * Composer predictions: once a turn completes, run an ephemeral side turn on
 * the session's model and context (the same prompt prefix, so it reads the
 * prompt cache) asking for the user's likely next message, or with
 * `composer.predictionAlternatives` up to four of them, then offer them in the
 * empty composer. Tab or Right inserts one; nothing is sent.
 */
export class ComposerPredictionController {
	readonly #ctx: PredictionContext;
	/** Fixed deadline overriding {@link composerPredictionDeadlineMs}; tests set it. */
	readonly #deadlineMs: number | undefined;
	/** Metrics sink; the global provider when unset. */
	readonly #meterProvider: MeterProvider | undefined;
	#abort: AbortController | undefined;
	/** Reactive: the composer's ghost reads {@link choices}, so offering or retiring repaints it. */
	readonly #prediction = signal<Prediction | undefined>(undefined);
	/**
	 * The last retired prediction that was journaled. A run retires its prediction when it starts,
	 * before its input message arrives, so the record outlives retirement until that message settles it.
	 */
	#unsettled: UnsettledPrediction | undefined;

	constructor(ctx: PredictionContext, options: { deadlineMs?: number; meterProvider?: MeterProvider } = {}) {
		this.#ctx = ctx;
		this.#deadlineMs = options.deadlineMs;
		this.#meterProvider = options.meterProvider;
	}

	/** The prediction's alternatives for the conversation as it stands now, most likely first, if one is ready. */
	get choices(): readonly string[] | undefined {
		const prediction = this.#prediction();
		if (!prediction || !this.#isCurrent(prediction.source)) return undefined;
		return prediction.choices;
	}

	/** Predict the next message for the turn that just completed, superseding any earlier prediction. */
	request(): void {
		this.cancel();
		if (!cfgComposerPredictions.get(this.#ctx.settings)) return;
		// A focused subagent's "user" is the parent agent, not the person at the composer.
		if (this.#ctx.focusedAgentId !== undefined) return;
		const session = this.#ctx.viewSession;
		// Any draft, even whitespace, keeps the ghost hidden (it shows only over a prefix of the
		// prediction), and a compaction would rewrite the history the prediction reads: skip the
		// billed request either way.
		const model = session.model;
		if (!model || session.isStreaming || session.isCompacting || this.#ctx.composer.text()) return;
		// An Antigravity session predicts on the smol role's model so the request never moves the Antigravity
		// conversation envelope; with no usable smol model there is no prediction.
		const modelOverride = resolveSideRequestModel(session);
		if (modelOverride === null) return;
		const abort = new AbortController();
		this.#abort = abort;
		const source: PredictionSource = {
			session,
			lastMessage: predictionAnchor(session.messages),
			// The journal id: after `/fresh` or with an SDK provider id, `session.sessionId` is the
			// provider-facing id, which the usage ledger rejects.
			sessionId: session.sessionManager.getSessionId(),
			leafId: session.sessionManager.getLeafId(),
			model: `${model.provider}/${model.id}`,
		};
		void this.#run(source, abort, cfgComposerPredictionAlternatives.get(this.#ctx.settings), modelOverride);
	}

	/** The composer painted the current prediction; its first painted frame counts it as shown. */
	shown(): void {
		const prediction = this.#prediction.peek();
		if (!prediction || prediction.shownAt !== undefined || !this.#isCurrent(prediction.source)) return;
		prediction.shownAt = performance.now();
		recordPredictionShown(prediction.source.model, prediction.choices.length, this.#meterProvider);
	}

	/** The user inserted the alternative at `rank` (Tab or Right); the last insert before retirement counts. */
	accepted(rank: number): void {
		const prediction = this.#prediction.peek();
		if (!prediction || !this.#isCurrent(prediction.source)) return;
		// Inserted before any frame painted it: outside the shown population the rate is taken over.
		if (prediction.rank === undefined && prediction.shownAt !== undefined) {
			prediction.acceptDelayMs = performance.now() - prediction.shownAt;
		}
		prediction.rank = rank;
	}

	/** Abort an in-flight prediction and retire the shown one. */
	cancel(): void {
		this.#abort?.abort();
		this.#abort = undefined;
		const prediction = this.#prediction.peek();
		if (!prediction) return;
		this.#unsettled = unsettled(prediction) ?? this.#unsettled;
		// Resolved on retirement, so an accepted prediction counts the alternative the user kept.
		const { source, choices, shownAt, rank, acceptDelayMs } = prediction;
		if (rank === undefined) {
			// Only a prediction the user saw can have been ignored.
			if (shownAt !== undefined) {
				recordPredictionResolved(
					{ result: "ignored" },
					source.model,
					choices.length,
					performance.now() - shownAt,
					this.#meterProvider,
				);
			}
		} else if (acceptDelayMs !== undefined) {
			recordPredictionResolved(
				{ result: "accepted", rank },
				source.model,
				choices.length,
				acceptDelayMs,
				this.#meterProvider,
			);
		}
		this.#prediction.set(undefined);
	}

	/**
	 * Journal what `message`, a user message just sent, did with the prediction offered for the
	 * conversation point it follows. Messages after any other point leave the prediction alone.
	 */
	settle(message: AgentMessage): void {
		if (!isTypedByUser(message)) return;
		const live = this.#prediction.peek();
		const record = (live && unsettled(live)) ?? this.#unsettled;
		if (!record || this.#ctx.viewSession !== record.source.session) return;
		// The session may or may not hold the message yet when its start event arrives.
		const messages = record.source.session.messages;
		const index = messages.lastIndexOf(message);
		if (predictionAnchor(messages, index >= 0 ? index : messages.length) !== record.source.lastMessage) return;
		// Settled once: a still-live prediction keeps offering and resolving, without its journal id.
		if (live?.journalId === record.journalId) live.journalId = undefined;
		this.#unsettled = undefined;
		const { choices, rank, shown, journalId: id } = record;
		const sent = textContent(message.content).trim();
		const data: ComposerPredictionOutcomeEntryData =
			rank === undefined
				? { id, outcome: shown ? "ignored" : "unseen" }
				: { id, outcome: sent === choices[rank] ? "accepted" : "edited", rank };
		this.#journal(record.source, COMPOSER_PREDICTION_OUTCOME_ENTRY_TYPE, data);
	}

	async #run(
		source: PredictionSource,
		abort: AbortController,
		alternatives: boolean,
		modelOverride: SideRequestModelOverride | undefined,
	): Promise<void> {
		const startedAt = performance.now();
		// Read before the reply: a message sent while it is pending is not one the prediction could repeat.
		const typed = source.session.messages.filter(isTypedByUser).map(message => textContent(message.content));
		const lastReply = latestReply(source.session.messages);
		const deadline = AbortSignal.timeout(this.#deadlineMs ?? composerPredictionDeadlineMs(source.session));
		let outcome: PredictionOutcome;
		let offered: number | undefined;
		try {
			const { replyText } = await source.session.runEphemeralTurn({
				promptText: prompt.render(composerPredictionPrompt, {
					skip: SKIP_REPLY,
					choices: alternatives ? MAX_PREDICTION_CHOICES : undefined,
				}),
				// The output cap only keeps the session model's request unchanged; an override has no cache to keep.
				maxTokens: modelOverride ? undefined : composerPredictionMaxTokens(source.session),
				...(modelOverride ? { modelOverride } : {}),
				minimizeEffort: true,
				signal: AbortSignal.any([abort.signal, deadline]),
				onUsage: message => this.#recordUsage(source, message),
			});
			const parsed = parseReply(replyText, alternatives);
			const { order, keptRepeats } = parsed
				? orderComposerPredictions(parsed, typed, lastReply)
				: { order: [], keptRepeats: [] };
			const choices = parsed && order.map(i => parsed[i]!);
			outcome = this.#offer(source, abort, choices);
			const data: ComposerPredictionEntryData = {
				id: crypto.randomUUID(),
				leafId: source.leafId,
				promptVersion: PROMPT_VERSION,
				request: outcome,
				maxChoices: alternatives ? MAX_PREDICTION_CHOICES : 1,
				...(choices ? { choices } : {}),
				...(order.some((from, to) => from !== to) ? { modelOrder: order } : {}),
				...(keptRepeats.length > 0 ? { keptRepeats } : {}),
			};
			const journaled = this.#journal(source, COMPOSER_PREDICTION_ENTRY_TYPE, data);
			if (outcome === "offered") {
				offered = choices?.length;
				const live = this.#prediction.peek();
				if (journaled && live) live.journalId = data.id;
			}
		} catch (error) {
			outcome = abort.signal.aborted ? "cancelled" : deadline.aborted ? "timeout" : "error";
			if (outcome === "error") logger.debug("Composer prediction failed", { error: String(error) });
		} finally {
			if (this.#abort === abort) this.#abort = undefined;
		}
		recordPredictionRequest(outcome, source.model, performance.now() - startedAt, offered, this.#meterProvider);
	}

	/** Offer settled alternatives as the composer prediction when it is still wanted; returns how it settled. */
	#offer(source: PredictionSource, abort: AbortController, choices: string[] | undefined): PredictionOutcome {
		if (this.#abort !== abort) return "cancelled";
		if (!this.#isCurrent(source)) return "stale";
		if (!choices) return "skipped";
		// Counted as shown by the composer's first frame that paints it (`shown()`), not here.
		this.#prediction.set({
			choices,
			source,
			shownAt: undefined,
			acceptDelayMs: undefined,
			rank: undefined,
			journalId: undefined,
		});
		return "offered";
	}

	#recordUsage(source: PredictionSource, message: AssistantMessage): void {
		try {
			source.session.sessionManager.appendModelUsage(
				{
					purpose: USAGE_PURPOSE,
					api: message.api,
					provider: message.provider,
					model: message.model,
					usage: message.usage,
					stopReason: message.stopReason,
					errorMessage: message.errorMessage,
					duration: message.duration,
					ttft: message.ttft,
					// The prompt is a static template, so only the reply is kept.
					completion: completionRecord(undefined, message),
				},
				{ sessionId: source.sessionId, parentId: source.leafId },
			);
		} catch (error) {
			logger.debug("Failed to persist composer prediction usage", { error: String(error) });
		}
	}

	/** Append a custom entry to the session the prediction was requested in; false when it no longer can. */
	#journal(source: PredictionSource, customType: string, data: unknown): boolean {
		try {
			const manager = source.session.sessionManager;
			// The view moved to another session file since the request: that journal is not this prediction's.
			if (manager.getSessionId() !== source.sessionId) return false;
			manager.appendCustomEntry(customType, data);
			return true;
		} catch (error) {
			logger.debug("Failed to persist composer prediction entry", { customType, error: String(error) });
			return false;
		}
	}

	#isCurrent(source: PredictionSource): boolean {
		return (
			this.#ctx.viewSession === source.session && predictionAnchor(source.session.messages) === source.lastMessage
		);
	}
}

/** The settlement record of a journaled prediction; none for one never journaled or already settled. */
function unsettled(prediction: Prediction): UnsettledPrediction | undefined {
	const { choices, source, rank, journalId, shownAt } = prediction;
	return journalId === undefined ? undefined : { choices, source, rank, journalId, shown: shownAt !== undefined };
}
