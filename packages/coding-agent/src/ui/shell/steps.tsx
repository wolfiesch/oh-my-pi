/** @jsxImportSource @oh-my-pi/pi-tui */
/**
 * Steps: natively a tool-calling step whose caption the caption model wrote
 * (`display.stepSummaries`) reads summary-first, the way Tern folds a run of
 * work: a collapsible `omp.step` section whose head is the caption, then the
 * step's activity and time at the right edge (`Found the pinned build  Bash ×2
 * · 1 thought  5.2s`), over the step's tool and thinking blocks and its usage
 * metrics. Consecutive steps are one `omp.steps` list.
 *
 * A step is the tool and thinking blocks right above a captioned usage row
 * (blocks that draw nothing may sit between), when at least one of them is a
 * tool call, shown or hidden; any other block above ends it. The terminal
 * transcript has no steps: it keeps its own rows. Used by {@link Transcript.nativeNodes}.
 */
import { type Accessor, type JSXNode, type Reactive, read, type Signal, signal, type UiNode } from "@oh-my-pi/pi-tui";
import type { TspSpan } from "@oh-my-pi/pi-wire";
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

/** What {@link captionedSteps} needs of a transcript block. */
export interface StepBlock {
	readonly step: Pick<BlockStep, "summary"> | undefined;
	readonly native: Accessor<readonly UiNode[]>;
}

/** One step's worth of work a block contributes to its head: a tool call or a finished thought. */
export interface StepWork {
	readonly kind: "tool" | "thought";
	/** The tool's verb as its head shows it ("Bash", "Edit"); empty for a thought. */
	readonly label: string;
	/** A tool's run time; zero for a thought, whose time is the model call's. */
	readonly tookMs: number;
	readonly live: boolean;
	readonly failed: boolean;
	readonly exit: number | undefined;
}

/** A step among the shown blocks: the block that closes it, and the work its blocks hold. */
export interface StepSpan {
	/** Index of the usage block that closes the step. */
	readonly end: number;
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
	return {
		kind: "tool",
		label: heading.trim() || fallbackLabel,
		tookMs: Math.max(0, ran),
		live: status === "running" || status === "pending" || status === "ask",
		failed: status === "error" || exit !== undefined,
		exit,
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
				tookMs: 0,
				live: childRole === "omp.thinking.live",
				failed: false,
				exit: undefined,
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
 * Steps among `blocks`, each as its first block's index mapped to its span:
 * a block with a caption (`step.summary`) and the blocks above it that
 * {@link blockWork} accepts, when at least one is a tool call. Reactive.
 */
export function captionedSteps(blocks: readonly StepBlock[]): Map<number, StepSpan> | undefined {
	let steps: Map<number, StepSpan> | undefined;
	for (let end = 0; end < blocks.length; end++) {
		const closer = blocks[end]!.step;
		if (!closer || !read(closer.summary)) continue;
		let start = end;
		let tools = false;
		const work: StepWork[] = [];
		for (let at = end - 1; at >= 0; at--) {
			const items = blockWork(blocks[at]!);
			if (!items) break;
			work.unshift(...items);
			tools ||= items.some(item => item.kind === "tool");
			start = at;
		}
		if (tools) (steps ??= new Map()).set(start, { end, work });
	}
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
	readonly summary: string;
	/** The model call's time. */
	readonly durationMs: number;
	/** The usage metrics node at the step's foot. */
	readonly metrics: UiNode;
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
			left.tookMs !== right.tookMs ||
			left.live !== right.live ||
			left.failed !== right.failed ||
			left.exit !== right.exit
		)
			return false;
	}
	return true;
}

/** Whether `next` draws as `previous` does (the step's nodes stay as they are). */
export function sameStep(previous: StepState, next: StepState): boolean {
	if (
		previous.summary !== next.summary ||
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
	const entry = mountNode(
		() => (
			<section
				role="omp.step"
				collapsible
				collapsed={() => !state().tail}
				tone={() => (failed() ? "error" : undefined)}
			>
				<row key="head" role="omp.step.head" gap="md" align="baseline">
					<text role="omp.step.summary" grow={1} wrap="word" spans={() => [{ t: state().summary }]} />
					<row role="omp.step.meta" gap="md" align="baseline" basis="content">
						<text role="omp.step.tools" wrap="none" spans={() => stepActivitySpans(state().work)} />
						{() =>
							live() ? (
								<elapsed role="omp.step.duration" age={tookMs()} />
							) : (
								<text
									role="omp.step.duration"
									wrap="none"
									spans={[{ s: "muted", t: formatStepDuration(tookMs()) }]}
								/>
							)
						}
					</row>
				</row>
				{() => state().members}
				{() => state().metrics}
			</section>
		),
		"A step",
	);
	return { node: entry.node, state, dispose: entry.dispose };
}
