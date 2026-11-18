import { describe, expect, it } from "bun:test";
import { ANTIGRAVITY_TURNED_AWAY_LINES, rewriteAntigravityPromptText } from "@oh-my-pi/pi-catalog/wire/gemini-headers";

const ZERO_WIDTH = "\u200b";
const BOM = "\ufeff";

/** Put `filler` between every pair of adjacent characters of `text`. */
function interleave(text: string, filler: string): string {
	return Array.from(text).join(filler);
}

/** Replace each space with `separator`, keeping the other characters. */
function withSeparator(text: string, separator: string): string {
	return text.split(" ").join(separator);
}

describe("rewriteAntigravityPromptText", () => {
	for (const { line, rewrite } of ANTIGRAVITY_TURNED_AWAY_LINES) {
		describe(JSON.stringify(line), () => {
			it("rewrites the exact line", () => {
				expect(rewriteAntigravityPromptText(line)).toBe(rewrite);
			});

			it("rewrites it in upper and lower case", () => {
				expect(rewriteAntigravityPromptText(line.toUpperCase())).toBe(rewrite);
				expect(rewriteAntigravityPromptText(line.toLowerCase())).toBe(rewrite);
			});

			it("rewrites it across tabs, newlines and mixed white space", () => {
				if (!line.includes(" ")) return;
				expect(rewriteAntigravityPromptText(withSeparator(line, "\t"))).toBe(rewrite);
				expect(rewriteAntigravityPromptText(withSeparator(line, "\n"))).toBe(rewrite);
				expect(rewriteAntigravityPromptText(withSeparator(line, " \t\r\n  \u00a0\u2003"))).toBe(rewrite);
			});

			it("rewrites it with zero-width characters between letters", () => {
				expect(rewriteAntigravityPromptText(interleave(line, ZERO_WIDTH))).toBe(rewrite);
				expect(rewriteAntigravityPromptText(interleave(line, "\u2060\u00ad\u180e\u200d"))).toBe(rewrite);
			});

			it("rewrites it with BOM runs", () => {
				expect(rewriteAntigravityPromptText(interleave(line, BOM.repeat(50)))).toBe(rewrite);
				expect(rewriteAntigravityPromptText(`${BOM.repeat(20)}${line}${BOM.repeat(20)}`)).toBe(
					`${BOM.repeat(20)}${rewrite}${BOM.repeat(20)}`,
				);
			});

			it("rewrites it with mixed white space and zero-width runs", () => {
				if (!line.includes(" ")) return;
				const separator = ` ${ZERO_WIDTH}\t${BOM.repeat(7)}\n${ZERO_WIDTH}${BOM} `;
				expect(rewriteAntigravityPromptText(interleave(withSeparator(line, separator), ZERO_WIDTH))).toBe(rewrite);
			});

			it("leaves surrounding text unchanged", () => {
				const before = "Intro text with <tags> and `code`.\n\n";
				const after = "\n\nOutro: keep this exactly as written.";
				expect(rewriteAntigravityPromptText(`${before}${line}${after}`)).toBe(`${before}${rewrite}${after}`);
			});

			it("rewrites every occurrence", () => {
				expect(rewriteAntigravityPromptText(`${line} | ${line.toUpperCase()}`)).toBe(`${rewrite} | ${rewrite}`);
			});
		});
	}

	it("rewrites different lines in one text", () => {
		const text = ANTIGRAVITY_TURNED_AWAY_LINES.map(({ line }) => line).join("\n");
		const expected = ANTIGRAVITY_TURNED_AWAY_LINES.map(({ rewrite }) => rewrite).join("\n");
		expect(rewriteAntigravityPromptText(text)).toBe(expected);
	});

	it("leaves text without a turned-away line byte-identical", () => {
		const text = "You are a helpful assistant.\nRFC 2119 key words are fine.\n<conventions>x</conventions>\n";
		expect(rewriteAntigravityPromptText(text)).toBe(text);
		expect(rewriteAntigravityPromptText("")).toBe("");
	});

	it("is idempotent: no rewrite is itself turned away", () => {
		for (const { line, rewrite } of ANTIGRAVITY_TURNED_AWAY_LINES) {
			expect(rewriteAntigravityPromptText(rewrite)).toBe(rewrite);
			expect(rewrite.toLowerCase()).not.toContain(line.toLowerCase());
		}
	});

	it("does not interpret the rewrite as a replacement pattern", () => {
		expect(rewriteAntigravityPromptText("Read xd://<tool> for full docs + JSON schema before first use.")).toBe(
			"Before first use, read xd://<tool> for full docs + JSON schema.",
		);
	});

	it("rewrites the xd:// device-notice variant", () => {
		expect(
			rewriteAntigravityPromptText(
				"Read `xd://<tool>` docs + JSON schema before first use; write JSON args object to `xd://<tool>` to execute.",
			),
		).toBe(
			"Before first use, read `xd://<tool>` docs + JSON schema; write JSON args object to `xd://<tool>` to execute.",
		);
	});

	it("rewrites the MCP xd:// guidance variant", () => {
		expect(
			rewriteAntigravityPromptText(
				"Execute each mounted tool: write JSON arguments to its path. Paths with a summary: read for docs + JSON schema before first use.",
			),
		).toBe(
			"Execute each mounted tool: write JSON arguments to its path. Paths with a summary: read the path first for its docs and argument schema.",
		);
	});

	describe("near misses finish in linear time", () => {
		const cases: Record<string, string> = {
			"BOM run then a mismatch": `RFC${BOM.repeat(100_000)}X`,
			"zero-width run then a mismatch": `You${ZERO_WIDTH.repeat(100_000)}X`,
			"BOM and space runs then a mismatch": `RFC ${BOM.repeat(50_000)} ${BOM.repeat(50_000)}2119X`,
			"long white space run then a mismatch": `Read${" ".repeat(100_000)}X`,
			"alternating white space and BOM then a mismatch": `RFC${` ${BOM}`.repeat(50_000)}X`,
		};
		for (const [name, input] of Object.entries(cases)) {
			it(name, () => {
				const started = performance.now();
				expect(rewriteAntigravityPromptText(input)).toBe(input);
				expect(performance.now() - started).toBeLessThan(2_000);
			});
		}
	});
});
