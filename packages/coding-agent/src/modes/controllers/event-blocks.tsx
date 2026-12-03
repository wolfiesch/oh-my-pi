/** @jsxImportSource @oh-my-pi/pi-tui */
/** Transcript blocks the event controller mounts for session events (recap, usage row). */
import type { JSXNode } from "@oh-my-pi/pi-tui";
import { UsageMetricsRow, UsageRow, type UsageRowProps } from "../../ui/overlays/panels/usage-row";
import type { StepInfo } from "../../ui/shell/steps";
import { Recap } from "../../ui/transcript/messages/notices";

/** The idle recap line. */
export function recapBlock(recap: string): JSXNode {
	return <Recap recap={recap} />;
}

/** A request's usage row (tokens, timing, throughput). */
export function usageRowBlock(props: UsageRowProps): JSXNode {
	return (
		<col>
			<UsageRow {...props} />
		</col>
	);
}

/** The caption, model-call time and metrics line a usage row contributes to a native step. */
export function usageStep(props: UsageRowProps): StepInfo {
	return { summary: props.summary, durationMs: props.durationMs, metrics: () => <UsageMetricsRow {...props} /> };
}
