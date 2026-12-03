/** Content-free metrics for the machine-owned section of the experimental context notebook. */
import { type Counter, type Histogram, type MeterProvider, metrics } from "@opentelemetry/api";

export type ContextLiveStateCaptureTrigger = "read" | "save" | "rollover";
export type ContextLiveStateCaptureOutcome = "nonempty" | "empty" | "error" | "aborted";
export type ContextLiveStateReadComparison = "match" | "changed" | "uninitialized";

const PREFIX = "omp.context.live_state.";

class ContextLiveStateInstruments {
	readonly captures: Counter;
	readonly captureDuration: Histogram;
	readonly headerSize: Histogram;
	readonly readComparisons: Counter;
	readonly rollovers: Counter;

	constructor(provider: MeterProvider) {
		const meter = provider.getMeter("@oh-my-pi/pi-coding-agent/context-live-state");
		this.captures = meter.createCounter(`${PREFIX}captures`, {
			description: "Fresh notebook live state capture attempts by trigger and outcome.",
			unit: "{capture}",
		});
		this.captureDuration = meter.createHistogram(`${PREFIX}capture.duration`, {
			description: "Time to settle a fresh notebook live state capture attempt.",
			unit: "ms",
			advice: { explicitBucketBoundaries: [1, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000] },
		});
		this.headerSize = meter.createHistogram(`${PREFIX}header.size`, {
			description: "UTF-8 bytes of a successfully captured nonempty notebook live state section body.",
			unit: "By",
			advice: { explicitBucketBoundaries: [64, 128, 256, 512, 768, 1024, 1280, 1536, 1792, 1920, 2048] },
		});
		this.readComparisons = meter.createCounter(`${PREFIX}read_comparisons`, {
			description: "Successful fresh notebook reads compared with the saved live state snapshot, if any.",
			unit: "{read}",
		});
		this.rollovers = meter.createCounter(`${PREFIX}rollovers`, {
			description: "Committed experimental context rollovers by live state header presence in the rebuilt context.",
			unit: "{rollover}",
		});
	}
}

// The global meter is a no-op before OTLP registration. Bind lazily so later
// calls reach the active provider, as with wakeup telemetry.
let bound: { provider: MeterProvider; instruments: ContextLiveStateInstruments } | undefined;

function instruments(): ContextLiveStateInstruments {
	const provider = metrics.getMeterProvider();
	if (bound?.provider !== provider) bound = { provider, instruments: new ContextLiveStateInstruments(provider) };
	return bound.instruments;
}

export function recordContextLiveStateCapture(
	trigger: ContextLiveStateCaptureTrigger,
	outcome: ContextLiveStateCaptureOutcome,
	durationMs: number,
	headerBytes: number | undefined,
): void {
	const metric = instruments();
	metric.captures.add(1, { trigger, outcome });
	const attributes = { trigger };
	metric.captureDuration.record(durationMs, attributes);
	if (headerBytes !== undefined) metric.headerSize.record(headerBytes, attributes);
}

export function recordContextLiveStateReadComparison(comparison: ContextLiveStateReadComparison): void {
	instruments().readComparisons.add(1, { comparison });
}

export function recordContextLiveStateRollover(hasHeader: boolean): void {
	instruments().rollovers.add(1, { header: hasHeader ? "present" : "absent" });
}
