/**
 * OpenTelemetry metrics for durable wakeups.
 *
 * Attributes are low-cardinality and content-free: never prompts, commands,
 * output, wakeup IDs, or session IDs. Every call is a no-op until OTLP metric
 * export registers a global meter provider (`OTEL_EXPORTER_OTLP_METRICS_ENDPOINT`).
 * Instruments bind lazily to the current global provider because the metrics
 * API has no proxy provider: a meter taken before registration stays a no-op.
 */
import { type Attributes, type Counter, type Histogram, type MeterProvider, metrics } from "@opentelemetry/api";
import type { WakeupReason } from "./wakeup-manager";

export type WakeupKind = "fixed" | "conditional";
export type WakeupScheduleFailure = "invalid" | "quota" | "not_owner" | "owner_changed" | "aborted" | "error";
/** `baseline` is a successful baseline capture, `unchanged` a quiet poll; otherwise the follow-up reason. */
export type WakeupCheckOutcome = "baseline" | "unchanged" | Exclude<WakeupReason, "delay">;
export type WakeupCancelCause = "user" | "unaccepted" | "restore_quota" | "schedule_failed";
export type WakeupActivationOutcome = "ok" | "busy" | "error";
export type WakeupDeliveryOutcome = "enqueued" | "stale" | "failed";

/** Error carrying a metric-safe classification; the message is unchanged for callers. */
export class WakeupScheduleError extends Error {
	constructor(
		readonly reason: WakeupScheduleFailure,
		message: string,
	) {
		super(message);
		this.name = "WakeupScheduleError";
	}
}

interface PendingSource {
	readonly pendingCount: number;
}

const METER_NAME = "@oh-my-pi/pi-coding-agent/wakeup";
const pendingSources = new Set<WeakRef<PendingSource>>();

class WakeupInstruments {
	readonly scheduled: Counter<Attributes>;
	readonly scheduleFailures: Counter<Attributes>;
	readonly checks: Counter<Attributes>;
	readonly checkDuration: Histogram<Attributes>;
	readonly fired: Counter<Attributes>;
	readonly fireLateness: Histogram<Attributes>;
	readonly deliveries: Counter<Attributes>;
	readonly cancelled: Counter<Attributes>;
	readonly activations: Counter<Attributes>;
	readonly restored: Counter<Attributes>;

	constructor(provider: MeterProvider) {
		const meter = provider.getMeter(METER_NAME);
		this.scheduled = meter.createCounter("omp.wakeup.scheduled", {
			description: "Wakeups accepted and durably scheduled.",
			unit: "{wakeup}",
		});
		this.scheduleFailures = meter.createCounter("omp.wakeup.schedule.failures", {
			description: "Wakeup scheduling attempts that were rejected or failed.",
			unit: "{wakeup}",
		});
		this.checks = meter.createCounter("omp.wakeup.checks", {
			description: "Conditional wakeup check executions by outcome.",
			unit: "{check}",
		});
		this.checkDuration = meter.createHistogram("omp.wakeup.check.duration", {
			description: "Conditional wakeup check latency, including approval and hooks.",
			unit: "ms",
			advice: { explicitBucketBoundaries: [10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000] },
		});
		this.fired = meter.createCounter("omp.wakeup.fired", {
			description: "Wakeups durably claimed for delivery, by reason.",
			unit: "{wakeup}",
		});
		this.fireLateness = meter.createHistogram("omp.wakeup.fire.lateness", {
			description: "Delay between a wakeup's due time and its delivery claim.",
			unit: "ms",
			advice: {
				explicitBucketBoundaries: [10, 50, 100, 250, 500, 1000, 5000, 30000, 60000, 300000, 3600000, 86400000],
			},
		});
		this.deliveries = meter.createCounter("omp.wakeup.deliveries", {
			description: "Claimed wakeups handed to the session queue, dropped as stale, or failed.",
			unit: "{wakeup}",
		});
		this.cancelled = meter.createCounter("omp.wakeup.cancelled", {
			description: "Wakeups durably cancelled, by cause.",
			unit: "{wakeup}",
		});
		this.activations = meter.createCounter("omp.wakeup.activations", {
			description: "Session wakeup restore attempts, by outcome.",
			unit: "{activation}",
		});
		this.restored = meter.createCounter("omp.wakeup.restored", {
			description: "Pending wakeups re-armed on session restore.",
			unit: "{wakeup}",
		});
		meter
			.createObservableGauge("omp.wakeup.pending", {
				description: "Wakeups currently armed in this process.",
				unit: "{wakeup}",
			})
			.addCallback(result => {
				let pending = 0;
				for (const ref of pendingSources) {
					const source = ref.deref();
					if (source) pending += source.pendingCount;
					else pendingSources.delete(ref);
				}
				result.observe(pending);
			});
	}
}

let bound: { provider: MeterProvider; instruments: WakeupInstruments } | undefined;

function instruments(): WakeupInstruments {
	const provider = metrics.getMeterProvider();
	if (bound?.provider !== provider) bound = { provider, instruments: new WakeupInstruments(provider) };
	return bound.instruments;
}

const KIND = "omp.wakeup.kind";
const REASON = "omp.wakeup.reason";

/** Count a manager's armed timers in the process-wide `omp.wakeup.pending` gauge. */
export function trackWakeupPending(source: PendingSource): void {
	pendingSources.add(new WeakRef(source));
}

export function recordWakeupScheduled(kind: WakeupKind): void {
	instruments().scheduled.add(1, { [KIND]: kind });
}

export function recordWakeupScheduleFailure(kind: WakeupKind, reason: WakeupScheduleFailure): void {
	instruments().scheduleFailures.add(1, { [KIND]: kind, "error.type": reason });
}

export function recordWakeupCheck(outcome: WakeupCheckOutcome, durationMs: number): void {
	const phase = outcome === "baseline" ? "baseline" : "poll";
	const metric = instruments();
	metric.checks.add(1, { "omp.wakeup.check.phase": phase, "omp.wakeup.check.outcome": outcome });
	metric.checkDuration.record(Math.max(0, durationMs), { "omp.wakeup.check.phase": phase });
}

export function recordWakeupFired(kind: WakeupKind, reason: string, latenessMs: number): void {
	const metric = instruments();
	metric.fired.add(1, { [KIND]: kind, [REASON]: reason });
	metric.fireLateness.record(Math.max(0, latenessMs), { [KIND]: kind });
}

export function recordWakeupDelivery(outcome: WakeupDeliveryOutcome, reason?: string): void {
	instruments().deliveries.add(1, {
		"omp.wakeup.delivery.outcome": outcome,
		...(reason ? { [REASON]: reason } : {}),
	});
}

export function recordWakeupCancelled(cause: WakeupCancelCause): void {
	instruments().cancelled.add(1, { "omp.wakeup.cancel.cause": cause });
}

export function recordWakeupActivation(outcome: WakeupActivationOutcome): void {
	instruments().activations.add(1, { "omp.wakeup.activation.outcome": outcome });
}

export function recordWakeupRestored(overdue: boolean): void {
	instruments().restored.add(1, { "omp.wakeup.restore.state": overdue ? "overdue" : "armed" });
}
