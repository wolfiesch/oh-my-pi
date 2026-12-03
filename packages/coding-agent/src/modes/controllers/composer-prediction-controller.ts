import { type AgentMessage, isExcludedFromContext } from "@oh-my-pi/pi-agent-core";
import type { AssistantMessage } from "@oh-my-pi/pi-ai";
import { signal } from "@oh-my-pi/pi-tui";
import type { MeterProvider } from "@opentelemetry/api";
import { logger, prompt, sanitizeText } from "@oh-my-pi/pi-utils";
import { EVAL_STATE_CONTEXT_TYPE, isEvalStateContext } from "../../eval/state";
import composerPredictionPrompt from "../../prompts/system/composer-prediction-user.md" with { type: "text" };
import type { AgentViewSession } from "../../session/agent-session-handle";
import { resolveSideRequestModel, type SideRequestModelOverride } from "../../session/antigravity-side-requests";
import { COMPLETION_TEXT_MAX_CHARS, completionRecord } from "../../session/model-usage-journal";
import { isAdvisorCard } from "../../session/queued-messages";
import { textContent } from "../../session/transcript/transcript-entry";
import { shouldDisableReasoning, takesPerMessageEffort } from "../../thinking/levels";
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
 * Output cap for a side turn that can lower effort without changing the cached prefix, or doesn't
 * reason at all. At session effort, reasoning alone can spend the cap before the first line.
 */
const PREDICTION_MAX_TOKENS = 4096;
/** A prediction that has not arrived by then is no longer worth paying for or showing. */
const PREDICTION_DEADLINE_MS = 15_000;
/** A reasoning pass at session effort on a large context can outlast the ordinary deadline. */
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
 * `excludeFromContext`) land after the turn without changing what the user would reply to. So does
 * the eval runtime snapshot, which a resumed session appends after its transcript at startup.
 */
function predictionAnchor(messages: readonly AgentMessage[], end = messages.length): AgentMessage | undefined {
	for (let i = end - 1; i >= 0; i--) {
		const message = messages[i];
		if (isAdvisorCard(message) || isExcludedFromContext(message) || isEvalStateContext(message)) continue;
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

/** Whether the side turn must keep the session's effort to preserve the cached prefix. */
function reasonsAtSessionEffort({ model, thinkingLevel, messages }: PredictionEffortContext): boolean {
	if (!model?.reasoning || shouldDisableReasoning(thinkingLevel)) return false;
	if (!takesPerMessageEffort(model)) return true;
	// Anthropic needs a prior effort record to hold top-level effort stable. A shifted record
	// still anchors top-level effort even though its per-message tail is not replayed.
	return (
		model.compat !== undefined &&
		"supportsPerMessageEffort" in model.compat &&
		model.compat.supportsPerMessageEffort === true &&
		!messages.some(message => message.role === "assistant" && message.requestControls?.effort)
	);
}

type PredictionEffortContext = Pick<AgentViewSession, "model" | "thinkingLevel" | "messages">;

/** How long a prediction may take before it is no longer worth showing. */
export function composerPredictionDeadlineMs(session: PredictionEffortContext): number {
	return reasonsAtSessionEffort(session) ? PREDICTION_DEADLINE_MS_AT_SESSION_EFFORT : PREDICTION_DEADLINE_MS;
}

/** The reply's alternatives, or its single prediction as the only one when alternatives are off. */
function parseReply(reply: string, alternatives: boolean): string[] | undefined {
	if (alternatives) return parseComposerPredictions(reply, MAX_PREDICTION_CHOICES);
	const text = parseComposerPrediction(reply);
	return text === undefined ? undefined : [text];
}

/**
 * Composer predictions: once a turn completes, run an isolated ephemeral side turn with the
 * session's context, asking for the user's likely next message, or with
 * `composer.predictionAlternatives` up to four of them. Tab or Right inserts one; nothing is sent.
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
	#restoredBranch: { entryId: string; leafId: string | null; current: boolean } | undefined;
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

	/** Restore only an already-journaled reply on the active branch; never start a side turn. */
	restore(): void {
		this.cancel();
		if (!cfgComposerPredictions.get(this.#ctx.settings) || this.#ctx.focusedAgentId !== undefined) return;
		const session = this.#ctx.viewSession;
		if (session.isStreaming || session.isCompacting || this.#ctx.composer.text()) return;
		const branch = session.sessionManager.getBranch();
		for (let index = branch.length - 1; index >= 0; index--) {
			const child = branch[index + 1];
			const entry = branch[index]!;
			// The same rows `predictionAnchor` looks past, in either persisted form.
			if (entry.type === "message") {
				if (
					!isAdvisorCard(entry.message) &&
					!isExcludedFromContext(entry.message) &&
					!isEvalStateContext(entry.message)
				) {
					return;
				}
			} else if (entry.type === "custom_message") {
				if (
					entry.customType !== "advisor" &&
					entry.customType !== EVAL_STATE_CONTEXT_TYPE &&
					!entry.excludeFromContext
				) {
					return;
				}
			} else if (entry.type === "compaction" || entry.type === "branch_summary" || entry.type === "reset_boundary") {
				return;
			} else if (entry.type === "model_usage" && entry.purpose === USAGE_PURPOSE) {
				// A missing, failed, declined or never-offered latest reply must not revive an older prediction.
				// Records written before `offered` existed are taken at their reply.
				if (
					entry.stopReason !== "stop" ||
					entry.activeLeafId !== undefined ||
					entry.completion?.offered === false ||
					!entry.completion?.reply
				) {
					return;
				}
				const alternatives = cfgComposerPredictionAlternatives.get(this.#ctx.settings);
				const journal =
					child?.type === "custom" && child.customType === COMPOSER_PREDICTION_ENTRY_TYPE
						? (child.data as Partial<ComposerPredictionEntryData> | undefined)
						: undefined;
				const savedChoices =
					journal?.request === "offered" &&
					typeof journal.id === "string" &&
					Array.isArray(journal.choices) &&
					journal.choices.length > 0 &&
					journal.choices.length <= MAX_PREDICTION_CHOICES &&
					journal.choices.every(choice => typeof choice === "string")
						? journal.choices
						: undefined;
				if (savedChoices && !alternatives && savedChoices.length > 1) return;
				// Without the original choices, newlines could separate alternatives or wrap a single reply.
				if (!savedChoices && !alternatives && /[\r\n]/.test(entry.completion.reply.trim())) return;
				const choices = savedChoices ?? parseReply(entry.completion.reply, alternatives);
				if (!choices) return;
				// Set before the signal: the composer re-reads `choices`, which checks this branch.
				this.#restoredBranch = {
					entryId: entry.id,
					leafId: session.sessionManager.getLeafId(),
					current: true,
				};
				this.#prediction.set({
					choices,
					source: {
						session,
						lastMessage: predictionAnchor(session.messages),
						sessionId: session.sessionManager.getSessionId(),
						leafId: entry.parentId,
						model: `${entry.provider}/${entry.model}`,
					},
					shownAt: undefined,
					acceptDelayMs: undefined,
					rank: undefined,
					journalId: savedChoices ? journal?.id : undefined,
				});
				return;
			}
		}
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
		// Antigravity ACP's provider-managed conversation is reserved for main turns.
		const modelOverride = resolveSideRequestModel(session);
		if (modelOverride === null) return;
		const requestModel = modelOverride?.model ?? model;
		const abort = new AbortController();
		this.#abort = abort;
		const source: PredictionSource = {
			session,
			lastMessage: predictionAnchor(session.messages),
			// The journal id: after `/fresh` or with an SDK provider id, `session.sessionId` is the
			// provider-facing id, which the usage ledger rejects.
			sessionId: session.sessionManager.getSessionId(),
			leafId: session.sessionManager.getLeafId(),
			model: `${requestModel.provider}/${requestModel.id}`,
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
		this.#restoredBranch = undefined;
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
		if (
			!record ||
			this.#ctx.viewSession !== record.source.session ||
			record.source.session.sessionManager.getSessionId() !== record.source.sessionId
		) {
			return;
		}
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
		const typed = alternatives
			? source.session.messages.filter(isTypedByUser).map(message => textContent(message.content))
			: [];
		const lastReply = alternatives ? latestReply(source.session.messages) : "";
		const effortContext = modelOverride
			? { model: modelOverride.model, thinkingLevel: modelOverride.thinkingLevel, messages: [] }
			: source.session;
		const sessionEffort = reasonsAtSessionEffort(effortContext);
		const deadlineMs = sessionEffort ? PREDICTION_DEADLINE_MS_AT_SESSION_EFFORT : PREDICTION_DEADLINE_MS;
		const deadline = AbortSignal.timeout(this.#deadlineMs ?? deadlineMs);
		let outcome: PredictionOutcome = "error";
		let offered: number | undefined;
		let offeredReply: string | undefined;
		let data: ComposerPredictionEntryData | undefined;
		// A finished reply's usage is journaled once the request settles, so its record can say whether the reply was
		// offered. Attempts that did not finish are journaled as they arrive.
		let pendingUsage: AssistantMessage | undefined;
		try {
			const { replyText, assistantMessage } = await source.session.runEphemeralTurn({
				promptText: prompt.render(composerPredictionPrompt, {
					skip: SKIP_REPLY,
					choices: alternatives ? MAX_PREDICTION_CHOICES : undefined,
				}),
				maxTokens:
					!modelOverride && !sessionEffort && source.session.ephemeralMaxTokensPreservesRequest()
						? PREDICTION_MAX_TOKENS
						: undefined,
				...(modelOverride ? { modelOverride } : {}),
				minimizeEffort: true,
				signal: AbortSignal.any([abort.signal, deadline]),
				onUsage: message => {
					if (pendingUsage) this.#recordUsage(source, pendingUsage);
					pendingUsage = undefined;
					if (message.stopReason === "stop") pendingUsage = message;
					else this.#recordUsage(source, message);
				},
			});
			const parsed = parseReply(replyText, alternatives);
			if (!parsed && assistantMessage.stopReason === "length") {
				logger.debug("Composer prediction ran out of output tokens before a usable reply", {
					model: source.model,
					outputTokens: assistantMessage.usage.output,
				});
			}
			const ranking = parsed && alternatives ? orderComposerPredictions(parsed, typed, lastReply) : undefined;
			const choices = ranking && parsed ? ranking.order.map(i => parsed[i]!) : parsed;
			outcome = deadline.aborted && !abort.signal.aborted ? "timeout" : this.#offer(source, abort, choices);
			data = {
				id: crypto.randomUUID(),
				leafId: source.leafId,
				promptVersion: PROMPT_VERSION,
				request: outcome,
				maxChoices: alternatives ? MAX_PREDICTION_CHOICES : 1,
				...(choices ? { choices } : {}),
				...(ranking?.order.some((from, to) => from !== to) ? { modelOrder: ranking.order } : {}),
				...(ranking && ranking.keptRepeats.length > 0 ? { keptRepeats: ranking.keptRepeats } : {}),
			};
			if (outcome === "offered") {
				offered = choices?.length;
				offeredReply = replyText;
			}
		} catch (error) {
			outcome = abort.signal.aborted ? "cancelled" : deadline.aborted ? "timeout" : "error";
			if (outcome === "error") logger.debug("Composer prediction failed", { error: String(error) });
		} finally {
			if (this.#abort === abort) this.#abort = undefined;
			if (pendingUsage) this.#recordUsage(source, pendingUsage, offeredReply);
		}
		// Usage owns the original leaf. Append the detail after it, so journaling metadata does not
		// make the billed reply look detached on resume.
		if (data && this.#journal(source, COMPOSER_PREDICTION_ENTRY_TYPE, data) && outcome === "offered") {
			const live = this.#prediction.peek();
			if (live?.source === source) live.journalId = data.id;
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

	/**
	 * Journal one billed attempt. A finished reply records whether it was `offered`, the only kind `restore()` revives;
	 * an offered one keeps the text that was offered, which a provider's final message can lack.
	 */
	#recordUsage(source: PredictionSource, message: AssistantMessage, offeredReply?: string): void {
		try {
			// The prompt is a static template, so only the reply is kept.
			const completion = completionRecord(undefined, message);
			if (message.stopReason === "stop") {
				completion.offered = offeredReply !== undefined;
				if (offeredReply !== undefined && offeredReply.length <= COMPLETION_TEXT_MAX_CHARS) {
					completion.reply = offeredReply;
				}
			}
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
					completion,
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
		const session = source.session;
		if (
			this.#ctx.viewSession !== session ||
			session.sessionManager.getSessionId() !== source.sessionId ||
			predictionAnchor(session.messages) !== source.lastMessage
		) {
			return false;
		}
		const branch = this.#restoredBranch;
		if (!branch) return true;
		const leafId = session.sessionManager.getLeafId();
		if (branch.leafId !== leafId) {
			branch.leafId = leafId;
			branch.current = session.sessionManager.getBranch().some(entry => entry.id === branch.entryId);
		}
		return branch.current;
	}
}

/** The settlement record of a journaled prediction; none for one never journaled or already settled. */
function unsettled(prediction: Prediction): UnsettledPrediction | undefined {
	const { choices, source, rank, journalId, shownAt } = prediction;
	return journalId === undefined ? undefined : { choices, source, rank, journalId, shown: shownAt !== undefined };
}
