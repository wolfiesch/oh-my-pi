/** @jsxImportSource @oh-my-pi/pi-tui */
/**
 * Steps: natively each tool-calling step reads summary-first, the way Tern
 * folds a run of work: a collapsible `omp.step` section whose head is what the
 * step did, then the step's activity and time at the right edge (`Found the
 * pinned build  Bash ×2 · 1 thought  5.2s`), over the step's tool and thinking
 * blocks and its usage metrics. The head line is the caption the caption model
 * wrote (`display.stepSummaries`) once one lands, until then (or without
 * captions) the first tool call's stated intent, else the first call's verb and
 * target. Consecutive steps are one `omp.steps` list.
 *
 * A step is a run of tool and thinking blocks (blocks that draw nothing may sit
 * between) holding at least one tool call, shown or hidden. It ends at its usage
 * row, at thinking that follows its tool calls (the next model call), at any
 * other block, or with the transcript. The terminal transcript has no steps: it
 * keeps its own rows. Used by {@link Transcript.nativeNodes}.
 */
import { type Accessor, type JSXNode, type Reactive, type Signal, signal, type UiNode } from "@oh-my-pi/pi-tui";
import { flattenLine, stripControl } from "@oh-my-pi/pi-tui/text/sanitize";
import type { TspSpan } from "@oh-my-pi/pi-wire";
import { parseStatsMeta } from "../tools/stats-meta";
import { mountNode } from "./views";

/** A usage row that closes a step: the caption it may carry and the metrics it draws at the step's foot. */
export interface StepInfo {
	/** The step's caption, once the caption model answered (reactive). */
	readonly summary: Reactive<string | undefined>;
	/** The model call's time, which the step's own time includes. */
	readonly durationMs: number | undefined;
	/** The metrics line (`omp.usage.turn`) drawn at the foot of the step. */
	readonly metrics: () => JSXNode;
}

/** A block's step facts once mounted: {@link StepInfo}, its metrics node built on first use. */
export interface BlockStep {
	readonly summary: Reactive<string | undefined>;
	readonly durationMs: number | undefined;
	readonly metrics: () => UiNode;
}

/** What {@link toolSteps} needs of a transcript block. */
export interface StepBlock {
	/** Set on a usage row: it ends the step above it. */
	readonly step: Pick<BlockStep, "summary"> | undefined;
	readonly native: Accessor<readonly UiNode[]>;
}

/** One step's worth of work a block contributes to its head: a tool call or a finished thought. */
export interface StepWork {
	readonly kind: "tool" | "thought";
	/** The tool's verb as its head shows it ("Bash", "Edit"); empty for a thought. */
	readonly label: string;
	/** The model's stated intent for a tool call, as one line; empty without one and for a thought. */
	readonly intent: string;
	/** A tool call by its verb and target ("Read src/a.ts"), for a step no call of which states an intent; empty for a thought. */
	readonly headline: string;
	/** A tool's run time; zero for a thought, whose time is the model call's. */
	readonly tookMs: number;
	readonly live: boolean;
	readonly failed: boolean;
	readonly exit: number | undefined;
	/** Lines the call added and removed, from its head's `+8 −1` meta; zero without one. */
	readonly added: number;
	readonly removed: number;
}

/** A step among the shown blocks: where its blocks end, whether its usage row sits there, and the work its blocks hold. */
export interface StepSpan {
	/** Index of the block that ends the step: its usage row (`usage`), else the first block after it (or the block count). */
	readonly end: number;
	/** The block at `end` is the step's usage row, which the step draws as its metrics. */
	readonly usage: boolean;
	readonly work: readonly StepWork[];
}

function capitalized(name: string): string {
	return name ? name[0]!.toUpperCase() + name.slice(1) : "Tool";
}

/** A prop of `node` by name, whatever its kind (the facts a step reads off tool cards and replies). */
function propOf(node: UiNode, name: string): unknown {
	const props: object = node.props();
	return name in props ? Reflect.get(props, name) : undefined;
}

function roleOf(node: UiNode): string {
	const role = node.props().role;
	return typeof role === "string" ? role : "";
}

/** Model- and call-supplied text as one sanitized line. */
function oneLine(value: unknown): string {
	return typeof value === "string" ? flattenLine(stripControl(value)) : "";
}

function toolWork(node: UiNode, fallbackLabel: string): StepWork {
	const status = propOf(node, "status");
	const code = propOf(node, "exit");
	const exit = typeof code === "number" && code !== 0 ? code : undefined;
	const took = propOf(node, "took");
	const age = propOf(node, "age");
	const ran = typeof took === "number" ? took : typeof age === "number" ? age : 0;
	const title = propOf(node, "title");
	const heading =
		typeof title === "string" ? title : Array.isArray(title) ? title.map((piece: TspSpan) => piece.t).join("") : "";
	const label = heading.trim() || fallbackLabel;
	const target = oneLine(propOf(node, "target")) || oneLine(propOf(node, "command"));
	let added = 0;
	let removed = 0;
	const meta = propOf(node, "meta");
	for (const item of Array.isArray(meta) ? meta : []) {
		const stats = parseStatsMeta(item);
		if (stats) {
			added += stats.added;
			removed += stats.removed;
		}
	}
	return {
		kind: "tool",
		label,
		intent: oneLine(propOf(node, "intent")),
		headline: target ? `${label} ${target}` : label,
		tookMs: Math.max(0, ran),
		live: status === "running" || status === "pending" || status === "ask",
		failed: status === "error" || exit !== undefined,
		exit,
		added,
		removed,
	};
}

/** Nodes an assistant reply may carry besides its thinking without being prose: the turn's markers and usage line. */
function isReplyTrim(role: string): boolean {
	return role === "omp.turn.usage" || role === "omp.assistant.rewound-tag" || role.startsWith("omp.marker.");
}

/**
 * What one native node contributes to a step: a `tool` node, an omp tool card
 * (`omp.tool.<name>`), or an assistant reply holding nothing but thinking (a
 * reply of tool calls only draws an empty column: no work, no end). A card
 * hidden with the tool activity still counts. Undefined for any other node,
 * which ends the step.
 */
function nodeWork(node: UiNode): StepWork[] | undefined {
	const role = roleOf(node);
	if (node.kind === "tool") {
		const name = propOf(node, "name");
		return [toolWork(node, capitalized(typeof name === "string" ? name : ""))];
	}
	if (role.startsWith("omp.tool.")) return [toolWork(node, capitalized(role.slice("omp.tool.".length)))];
	if (role !== "omp.assistant" && role !== "omp.assistant.rewound") return undefined;
	const thoughts: StepWork[] = [];
	for (const child of node.children()) {
		if (propOf(child, "hidden") === true) continue;
		const childRole = roleOf(child);
		if (child.kind === "section" && childRole.startsWith("omp.thinking")) {
			thoughts.push({
				kind: "thought",
				label: "",
				intent: "",
				headline: "",
				tookMs: 0,
				live: childRole === "omp.thinking.live",
				failed: false,
				exit: undefined,
				added: 0,
				removed: 0,
			});
		} else if (!isReplyTrim(childRole)) return undefined;
	}
	return thoughts.length > 0 || node.children().length === 0 ? thoughts : undefined;
}

/**
 * What a block contributes to a step: its work, nothing for a block that
 * draws nothing, or undefined when the block ends the step. Reactive (reads
 * the block's nodes).
 */
function blockWork(block: StepBlock): StepWork[] | undefined {
	const nodes = block.native();
	const work: StepWork[] = [];
	for (const node of nodes) {
		const item = nodeWork(node);
		if (!item) return undefined;
		work.push(...item);
	}
	return work;
}

/**
 * Tool-calling steps among `blocks`, each as its first block's index mapped to
 * its span: a run of blocks {@link blockWork} accepts holding at least one tool
 * call. A step ends at a usage row (`step`), at thinking that follows its tool
 * calls (the next model call), at any block {@link blockWork} refuses, or with
 * the blocks. Reactive.
 */
export function toolSteps(blocks: readonly StepBlock[]): Map<number, StepSpan> | undefined {
	let steps: Map<number, StepSpan> | undefined;
	// The open run's first block, the first block drawing nothing right before it, its work, and whether it called a tool.
	let start = -1;
	let lead = -1;
	let tools = false;
	let work: StepWork[] = [];
	const close = (end: number, usage: boolean): void => {
		if (tools) (steps ??= new Map()).set(start, { end, usage, work });
		start = -1;
		lead = -1;
		tools = false;
		work = [];
	};
	for (let at = 0; at < blocks.length; at++) {
		const block = blocks[at]!;
		if (block.step) {
			close(at, true);
			continue;
		}
		const items = blockWork(block);
		if (!items) {
			close(at, false);
			continue;
		}
		if (items.length === 0) {
			if (start < 0 && lead < 0) lead = at;
			continue;
		}
		const tool = items.some(item => item.kind === "tool");
		if (!tool && tools) close(at, false);
		if (start < 0) start = lead < 0 ? at : lead;
		tools ||= tool;
		work.push(...items);
	}
	close(blocks.length, false);
	return steps;
}

/** A step's time as its head shows it: `0.4s`, `12.3s`, `2m 02s`, `1h 05m`. */
export function formatStepDuration(ms: number): string {
	const tenths = Math.round(Math.max(0, ms) / 100);
	if (tenths < 600) return `${(tenths / 10).toFixed(1)}s`;
	const seconds = Math.round(ms / 1000);
	if (seconds < 3600) return `${Math.floor(seconds / 60)}m\u00a0${String(seconds % 60).padStart(2, "0")}s`;
	const minutes = Math.floor(seconds / 60);
	return `${Math.floor(minutes / 60)}h\u00a0${String(minutes % 60).padStart(2, "0")}m`;
}

/**
 * The head's activity spans: a failure first (`exit 1`, `failed`, `2 failed`),
 * then each tool's verb with its count in first-use order, then the thoughts.
 * Each chunk keeps its words together; the line breaks only between chunks.
 */
export function stepActivitySpans(work: readonly StepWork[]): TspSpan[] {
	const counts = new Map<string, number>();
	let thoughts = 0;
	let failed = 0;
	let exit: number | undefined;
	for (const item of work) {
		if (item.kind === "thought") {
			thoughts++;
			continue;
		}
		counts.set(item.label, (counts.get(item.label) ?? 0) + 1);
		if (item.failed) {
			failed++;
			exit ??= item.exit;
		}
	}
	const spans: TspSpan[] = [];
	const push = (chunk: string, style: string): void => {
		if (spans.length > 0) spans.push({ s: "dim", t: " · " });
		spans.push({ s: style, t: chunk.replaceAll(" ", "\u00a0") });
	};
	if (failed === 1) push(exit !== undefined ? `exit ${exit}` : "failed", "error");
	else if (failed > 1) push(`${failed} failed`, "error");
	for (const [label, count] of counts) push(count > 1 ? `${label} ×${count}` : label, "muted");
	if (thoughts > 0) push(thoughts === 1 ? "1 thought" : `${thoughts} thoughts`, "muted");
	return spans;
}

/** What a step draws. */
export interface StepState {
	/** The step's blocks' native nodes, in order. */
	readonly members: readonly UiNode[];
	readonly work: readonly StepWork[];
	/** The head line: the caption once the caption model wrote one, else the step's first intent or tool call. */
	readonly summary: string;
	/** `summary` is the caption (it wraps freely) rather than an intent or tool call (two lines at most). */
	readonly captioned: boolean;
	/** The model call's time once it reported; zero before. */
	readonly durationMs: number;
	/** The usage metrics node at the step's foot; none until the model call reports. */
	readonly metrics: UiNode | undefined;
	/** The step ends the transcript: it stays open. */
	readonly tail: boolean;
}

/** A step's native node and the state it draws. */
export interface StepRun {
	readonly node: UiNode;
	readonly state: Signal<StepState>;
	dispose(): void;
}

function sameWork(a: readonly StepWork[], b: readonly StepWork[]): boolean {
	if (a.length !== b.length) return false;
	for (let index = 0; index < a.length; index++) {
		const left = a[index]!;
		const right = b[index]!;
		if (
			left.kind !== right.kind ||
			left.label !== right.label ||
			left.intent !== right.intent ||
			left.headline !== right.headline ||
			left.tookMs !== right.tookMs ||
			left.live !== right.live ||
			left.failed !== right.failed ||
			left.exit !== right.exit ||
			left.added !== right.added ||
			left.removed !== right.removed
		)
			return false;
	}
	return true;
}

/** Whether `next` draws as `previous` does (the step's nodes stay as they are). */
export function sameStep(previous: StepState, next: StepState): boolean {
	if (
		previous.summary !== next.summary ||
		previous.captioned !== next.captioned ||
		previous.durationMs !== next.durationMs ||
		previous.metrics !== next.metrics ||
		previous.tail !== next.tail ||
		previous.members.length !== next.members.length
	)
		return false;
	for (let index = 0; index < previous.members.length; index++)
		if (previous.members[index] !== next.members[index]) return false;
	return sameWork(previous.work, next.work);
}

/**
 * The native node of one step: a collapsible `omp.step` section, folded unless
 * the step ends the transcript (the way Tern folds a run of work another block
 * follows). Its members belong to their blocks; the step only lists them, so
 * it is built outside the region's reactive scope (a recompute must not
 * dispose them).
 */
export function stepRun(initial: StepState): StepRun {
	const state = signal(initial);
	const tookMs = (): number => {
		const { work, durationMs } = state();
		let total = durationMs;
		for (const item of work) total += item.tookMs;
		return total;
	};
	const live = (): boolean => state().work.some(item => item.live);
	const failed = (): boolean => state().work.some(item => item.failed);
	const diffSpans = (): TspSpan[] => {
		let added = 0;
		let removed = 0;
		for (const item of state().work) {
			added += item.added;
			removed += item.removed;
		}
		const spans: TspSpan[] = [];
		if (added > 0) spans.push({ s: "ins", t: `+${added}` });
		if (removed > 0) spans.push({ s: "del", t: `${spans.length > 0 ? "\u00a0" : ""}\u2212${removed}` });
		return spans;
	};
	const entry = mountNode(
		() => (
			<section
				role="omp.step"
				collapsible
				collapsed={() => !state().tail}
				tone={() => (failed() ? "error" : undefined)}
			>
				<row key="head" role="omp.step.head" gap="md" align="baseline">
					<text
						role="omp.step.summary"
						grow={1}
						wrap="word"
						lines={() => (state().captioned ? undefined : 2)}
						truncate={() => (state().captioned ? undefined : "end")}
						spans={() => [{ t: state().summary }]}
					/>
					<row role="omp.step.meta" gap="md" align="baseline" basis="content">
						<text role="omp.step.tools" wrap="none" spans={() => stepActivitySpans(state().work)} />
						{() => {
							const spans = diffSpans();
							return spans.length > 0 ? [<text role="omp.step.diff" wrap="none" spans={spans} />] : [];
						}}
						{() =>
							live() ? (
								<elapsed role="omp.step.duration" age={tookMs()} />
							) : (
								<text
									role="omp.step.duration"
									wrap="none"
									spans={[{ s: "muted", t: tookMs() > 0 ? formatStepDuration(tookMs()) : "" }]}
								/>
							)
						}
					</row>
				</row>
				{() => state().members}
				{() => {
					const { metrics } = state();
					return metrics ? [metrics] : [];
				}}
			</section>
		),
		"A step",
	);
	return { node: entry.node, state, dispose: entry.dispose };
}
