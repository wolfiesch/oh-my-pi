import { expect, spyOn } from "bun:test";
import { metrics } from "@opentelemetry/api";
import {
	AggregationTemporality,
	DataPointType,
	InMemoryMetricExporter,
	type MetricData,
	MeterProvider,
	PeriodicExportingMetricReader,
} from "@opentelemetry/sdk-metrics";

export function collectContextLiveStateMetrics() {
	const exporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
	const reader = new PeriodicExportingMetricReader({ exporter, exportIntervalMillis: 3_600_000 });
	const provider = new MeterProvider({ readers: [reader] });
	const meter = spyOn(metrics, "getMeterProvider").mockReturnValue(provider);
	return {
		async collect() {
			await reader.forceFlush();
			const points =
				exporter
					.getMetrics()
					.at(-1)
					?.scopeMetrics.flatMap(scope => scope.metrics) ?? [];
			return new Map(points.map(metric => [metric.descriptor.name, metric]));
		},
		async [Symbol.asyncDispose]() {
			meter.mockRestore();
			await provider.shutdown();
		},
	};
}

export function expectCounter(
	metric: MetricData | undefined,
	unit: string,
	expected: Array<{ value: number; [label: string]: string | number }>,
): void {
	if (metric?.dataPointType !== DataPointType.SUM || !metric.isMonotonic) throw new Error(`Expected ${unit} counter`);
	expect(metric.descriptor.unit).toBe(unit);
	const points = metric.dataPoints.map(({ attributes, value }) => ({ attributes, value }));
	expect(points).toHaveLength(expected.length);
	expect(points).toEqual(expect.arrayContaining(expected.map(({ value, ...attributes }) => ({ attributes, value }))));
}

export function histogram(metric: MetricData | undefined, unit: string) {
	if (metric?.dataPointType !== DataPointType.HISTOGRAM) throw new Error(`Expected ${unit} histogram`);
	expect(metric.descriptor.unit).toBe(unit);
	return metric.dataPoints;
}
