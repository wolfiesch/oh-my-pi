/**
 * A request's usage in the terminal: a blank row, then the metrics (`⤵ 18K
 * ⤴ 640  💾 12K`) two spaces apart, dim, with the standard horizontal padding.
 * A step caption (`› Ran the tests`, accent marker and muted italics) takes its
 * own line between the blank row and the metrics.
 */
import { type Block, defineRolePainter, type PaintContext } from "@oh-my-pi/pi-tui/term/paint";
import { wrap } from "@oh-my-pi/pi-tui/text/width";
import type { UiNode } from "@oh-my-pi/pi-tui";
import { terminalPaddingX } from "../terminal-padding";
import type { UsageMetric } from "../../overlays/panels/usage-row";
import { termOf } from "./common";

/** The metric strip's padded lines, without the blank row above them. */
function metricLines(node: UiNode, cx: PaintContext): string[] {
	const metrics = termOf<{ metrics: readonly UsageMetric[] }>(node).metrics ?? [];
	const theme = cx.theme;
	const strip = metrics
		.map(metric => (metric.icon ? `${theme.symbols.symbol(metric.icon)} ${metric.value}` : metric.value))
		.join("  ");
	const paddingX = terminalPaddingX();
	const pad = " ".repeat(paddingX);
	return wrap(theme.fg("dim", strip), Math.max(1, cx.width - 2 * paddingX)).map(line => pad + line);
}

defineRolePainter("row", "omp.usage.turn", (node, cx): Block => ({ rows: ["", ...metricLines(node, cx)] }));

defineRolePainter("col", "omp.usage.step", (node, cx): Block => {
	const [caption, metrics] = node.children();
	if (!caption || !metrics) return { rows: [] };
	const paddingX = terminalPaddingX();
	const pad = " ".repeat(paddingX);
	const captionRows = cx.paint(caption, Math.max(1, cx.width - 2 * paddingX)).rows.map(line => pad + line);
	return { rows: ["", ...captionRows, ...metricLines(metrics, cx)] };
});
