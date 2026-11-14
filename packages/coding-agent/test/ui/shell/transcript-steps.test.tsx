/** @jsxImportSource @oh-my-pi/pi-tui */
import { describe, expect, it } from "bun:test";
import { createRoot, type Signal, signal, type UiNode } from "@oh-my-pi/pi-tui";
import { usageStep } from "../../../src/modes/controllers/event-blocks";
import { UsageMetricsRow, UsageRow, type UsageRowProps } from "../../../src/ui/overlays/panels/usage-row";
import { Transcript, type TranscriptBlock } from "../../../src/ui/shell/index";
const USAGE = { input: 1200, output: 40, cacheRead: 0, cacheWrite: 0 };

/** A transcript on a terminal that takes omp's stylesheet (or one that does not). */
function transcriptOn(styles = true): Transcript {
	const transcript = new Transcript();
	transcript.attach({
		retired: () => false,
		replayHistory: () => {},
		redescribe: () => {},
		feature: name => styles && name === "styles",
	});
	return transcript;
}

function toolBlock(
	transcript: Transcript,
	title: string,
	took: number,
	options?: { exit?: number; hidden?: boolean },
): TranscriptBlock {
	return transcript.append(() => (
		<tool
			role={`omp.tool.${title.toLowerCase()}`}
			name={title.toLowerCase()}
			title={title}
			status={options?.exit ? "error" : "done"}
			took={took}
			exit={options?.exit}
			hidden={options?.hidden}
			collapsible
			collapsed
		/>
	));
}

function thoughtBlock(transcript: Transcript): TranscriptBlock {
	return transcript.append(() => (
		<col role="omp.assistant">
			<section role="omp.thinking" collapsible collapsed took={500} />
		</col>
	));
}

function answerBlock(transcript: Transcript, text: string): TranscriptBlock {
	return transcript.append(() => (
		<col role="omp.assistant">
			<md text={text} />
		</col>
	));
}

function usageBlock(
	transcript: Transcript,
	durationMs: number,
	summary?: string,
): { block: TranscriptBlock; summary: Signal<string | undefined> } {
	const caption = signal<string | undefined>(summary);
	const row: UsageRowProps = { usage: USAGE, durationMs, summary: caption };
	const block = transcript.append(() => <UsageRow {...row} />, { step: usageStep(row) });
	return { block, summary: caption };
}

const roleOf = (node: UiNode): unknown => node.props().role;

function find(node: UiNode, role: string): UiNode | undefined {
	if (roleOf(node) === role) return node;
	for (const child of node.children()) {
		const found = find(child, role);
		if (found) return found;
	}
	return undefined;
}

function findAll(nodes: readonly UiNode[], role: string, out: UiNode[] = []): UiNode[] {
	for (const node of nodes) {
		if (roleOf(node) === role) out.push(node);
		else findAll(node.children(), role, out);
	}
	return out;
}

function plain(node: UiNode | undefined): string {
	const props = (node?.props() ?? {}) as { text?: string; spans?: readonly { t: string }[] };
	return props.text ?? (props.spans ?? []).map(piece => piece.t).join("");
}

/** Top-level entries: a block's own node, or a run of steps as each step's member nodes. */
function entries(nodes: readonly UiNode[]): (UiNode | UiNode[][])[] {
	return nodes.map(node =>
		roleOf(node) === "omp.steps"
			? node
					.children()
					.map(step =>
						step
							.children()
							.filter(
								member =>
									!String(roleOf(member)).startsWith("omp.step.") && roleOf(member) !== "omp.usage.turn",
							),
					)
			: node,
	);
}

const nodeOf = (block: TranscriptBlock): UiNode => block.native()[0]!;

describe("native captioned steps", () => {
	it("draws a captioned step summary-first, its activity and time beside the caption, its blocks and metrics below", () => {
		const transcript = transcriptOn();
		const commentary = answerBlock(transcript, "Checking the build.");
		const think = thoughtBlock(transcript);
		const first = toolBlock(transcript, "Bash", 1200);
		const failed = toolBlock(transcript, "Bash", 800, { exit: 1 });
		const { block: usage } = usageBlock(transcript, 2000, "Found the pinned build; no matching ARM image");
		const next = answerBlock(transcript, "Done.");
		createRoot(() => {
			const nodes = transcript.nativeNodes();
			// Commentary stays above the step; the step's own blocks fold under its head.
			expect(entries(nodes)).toEqual([
				nodeOf(commentary),
				[[nodeOf(think), nodeOf(first), nodeOf(failed)]],
				nodeOf(next),
			]);
			const step = find(nodes[1]!, "omp.step")!;
			expect(step.kind).toBe("section");
			expect(step.props()).toMatchObject({ collapsible: true, collapsed: true, tone: "error" });
			expect(plain(find(step, "omp.step.summary"))).toBe("Found the pinned build; no matching ARM image");
			// Words inside a chunk stay together; the line breaks only at a separator.
			expect(plain(find(step, "omp.step.tools"))).toBe("exit\u00a01 · Bash\u00a0×2 · 1\u00a0thought");
			// The model call plus the tools' run time.
			expect(plain(find(step, "omp.step.duration"))).toBe("4.0s");
			// The metrics move into the step's body, after its blocks.
			expect(roleOf(step.children().at(-1)!)).toBe("omp.usage.turn");
			// The usage block itself is not drawn on its own.
			expect(nodes.flatMap(node => findAll([node], "omp.usage.turn"))).toHaveLength(1);
			void usage;
		});
	});

	it("regroups the step when its caption lands, without remounting its blocks", () => {
		const transcript = transcriptOn();
		const think = thoughtBlock(transcript);
		const call = toolBlock(transcript, "Read", 100);
		const { block: usage, summary } = usageBlock(transcript, 2000);
		createRoot(() => {
			// No caption yet: the blocks stay where Tern's own fold can gather them.
			expect(entries(transcript.nativeNodes())).toEqual([nodeOf(think), nodeOf(call), nodeOf(usage)]);

			summary.set("Read the config");
			const grouped = transcript.nativeNodes();
			expect(entries(grouped)).toEqual([[[nodeOf(think), nodeOf(call)]]]);
			// The tail step stays open while it ends the transcript.
			expect(find(grouped[0]!, "omp.step")!.props()).toMatchObject({ collapsed: false });
			expect(nodeOf(think).disposed).toBe(false);
			expect(nodeOf(call).disposed).toBe(false);

			// A block after it folds the step.
			answerBlock(transcript, "Next.");
			expect(find(transcript.nativeNodes()[0]!, "omp.step")!.props()).toMatchObject({ collapsed: true });
		});
	});

	it("forms steps around tool cards hidden with the tool activity, timed by the model call", () => {
		const transcript = transcriptOn();
		answerBlock(transcript, "Looking.");
		const hiddenCard = toolBlock(transcript, "Bash", 0, { hidden: true });
		usageBlock(transcript, 3400, "Listed the open PRs");
		const nextCard = toolBlock(transcript, "Read", 0);
		usageBlock(transcript, 1000, "Read the triage report");
		createRoot(() => {
			const nodes = transcript.nativeNodes();
			// Consecutive steps share one list.
			expect(entries(nodes).at(-1)).toEqual([[nodeOf(hiddenCard)], [nodeOf(nextCard)]]);
			const steps = findAll(nodes, "omp.step");
			expect(steps.map(step => plain(find(step, "omp.step.tools")))).toEqual(["Bash", "Read"]);
			expect(steps.map(step => plain(find(step, "omp.step.duration")))).toEqual(["3.4s", "1.0s"]);
		});
	});

	it("leaves a step without a tool call, or a terminal without styles, as separate blocks", () => {
		const transcript = transcriptOn();
		const think = thoughtBlock(transcript);
		const { block: usage } = usageBlock(transcript, 2000, "Thought it over");
		createRoot(() => {
			expect(entries(transcript.nativeNodes())).toEqual([nodeOf(think), nodeOf(usage)]);
		});

		const unstyled = transcriptOn(false);
		const call = toolBlock(unstyled, "Bash", 100);
		const { block: captioned } = usageBlock(unstyled, 2000, "Ran the tests");
		createRoot(() => {
			expect(entries(unstyled.nativeNodes())).toEqual([nodeOf(call), nodeOf(captioned)]);
		});
	});

	it("exposes the usage metrics line alone for a step's foot", () => {
		createRoot(() => {
			const node = (<UsageMetricsRow usage={USAGE} durationMs={2000} />) as UiNode;
			expect(roleOf(node)).toBe("omp.usage.turn");
		});
	});
});
