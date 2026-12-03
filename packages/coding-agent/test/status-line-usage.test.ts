import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "bun:test";
import { resetSettingsForTest, Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import type { SessionStatusLine } from "@oh-my-pi/pi-coding-agent/modes/interactive/status-line";
import { quotaFromReports } from "@oh-my-pi/pi-coding-agent/modes/interactive/status-quota";
import { statusLineHost } from "@oh-my-pi/pi-coding-agent/modes/status-line-host";
import type { StatusQuota } from "@oh-my-pi/pi-coding-agent/ui/status/facts";
import { effectiveStatusSettings, segmentView } from "@oh-my-pi/pi-coding-agent/ui/status/segments";
import type {
	StatusLineSettings,
	StatusLineUsageOptions,
} from "@oh-my-pi/pi-coding-agent/modes/view-model/status-line/types";
import { secondaryStatusSegs } from "../src/ui/status/status-line";
import {
	disposeStatusLines,
	flushStatus,
	lineText,
	secondaryRows,
	secondaryText,
	segmentText,
	statusFacts,
	statusLine,
	statusSession,
	statusText,
} from "./helpers/session-status-line";

const HOUR = 3_600_000;

beforeAll(async () => {
	resetSettingsForTest();
	await Settings.init({ inMemory: true });
});

afterAll(() => {
	resetSettingsForTest();
});

afterEach(() => {
	disposeStatusLines();
	vi.useRealTimers();
});

/** The `usage` segment text for quota facts, or null while hidden. */
function quotaText(quota?: StatusQuota): string | null {
	return segmentText("usage", statusFacts(quota ? { quota } : {}));
}

interface ScopeOptions {
	provider?: string;
	modelId?: string;
	activeIdentity?: { accountId?: string };
	/** Durable row id the session router is pinned to (API-key account path). */
	stickyCredentialId?: number;
}

/** The `usage` segment for the session's reports, scoped to the active provider, model and account. */
function usageText(reports: object[], options: ScopeOptions = {}): string {
	const identity =
		options.activeIdentity ??
		(options.stickyCredentialId !== undefined ? { credentialId: options.stickyCredentialId } : undefined);
	// Fixtures that omit the provider stand for the active one's reports.
	const scoped = reports.map(report => ({ provider: options.provider ?? "test-provider", ...report }));
	const quota = quotaFromReports(
		scoped,
		{ provider: options.provider, modelId: options.modelId, identity },
		statusLineHost,
		Date.now(),
	);
	return quotaText(quota) ?? "";
}

function lim(windowId: string, usedFraction: number, scope: object = {}, rest: object = {}) {
	return { ...rest, scope: { windowId, ...scope }, amount: { usedFraction } };
}

const spark = { tier: "spark", modelId: "GPT-5.3-Codex-Spark" };
const codexSparkReports = [
	{
		provider: "openai-codex",
		limits: [lim("5h", 0, spark), lim("7d", 0.08), lim("7d", 0, spark)],
	},
];

const antigravityReports = [
	{
		provider: "antigravity-cli",
		limits: [
			lim("daily", 0.99, {}, { id: "antigravity-cli:default:default:daily" }),
			lim("daily", 0.91, {}, { id: "antigravity-cli:google:default:daily" }),
			lim("daily", 0.24, {}, { id: "antigravity-cli:anthropic:default:daily" }),
			lim("daily", 0.24, {}, { id: "antigravity-cli:openai:default:daily" }),
			lim(
				"weekly",
				0.63,
				{},
				{ id: "antigravity-cli:google-argon:default:weekly", window: { durationMs: 168 * HOUR } },
			),
		],
	},
];

// Regression for #19456: with two stored opencode-go API-key credentials,
// the segment must show the account the session router serves from (the
// sticky credential row), not the first stored row's numbers.
function opencodeGoReport(credentialId: number, weekly: number, monthly: number) {
	const scope = { provider: "opencode-go" };
	return {
		provider: "opencode-go",
		metadata: { credentialId },
		limits: [
			lim("7d", weekly, scope, { credentialId, window: { resetsAt: Date.now() + 150 * HOUR } }),
			lim("monthly", monthly, scope, { credentialId, window: { resetsAt: Date.now() + 500 * HOUR } }),
		],
	};
}

describe("usage status-line segment", () => {
	it("renders untiered five-hour and seven-day limits with their reset times", () => {
		const content = quotaText({
			fiveHour: { percent: 24, resetMinutes: 30 },
			sevenDay: { percent: 8, resetHours: 141 },
		});
		for (const part of ["5h", "24%", "30m", "7d", "8%", "5d 21h"]) expect(content).toContain(part);
		expect(quotaText({ fiveHour: { percent: 80 } })).not.toContain("7d");
	});

	it("hides only the saved-reset badge when showResetCredits is off", () => {
		const resetCredits = { bankedCount: 2, redeemableCount: 2, expiryHours: 293 };
		const quota: StatusQuota = { sevenDay: { percent: 98, resetHours: 80 }, resetCredits };
		const hidden = { preset: "custom" as const, segmentOptions: { usage: { showResetCredits: false } } };
		expect(segmentText("usage", statusFacts({ quota }))).toContain("✦ 2 exp 12d 5h");
		const content = segmentText("usage", statusFacts({ quota }), hidden);
		expect(content).toContain("7d 98% (3d 8h)");
		expect(content).not.toContain("✦");
		expect(content).not.toContain("exp");
		expect(segmentText("usage", statusFacts({ quota: { resetCredits } }), hidden)).toBeNull();
	});

	it("hides null usage and usage without visible windows", () => {
		expect(quotaText()).toBeNull();
		expect(quotaText({})).toBeNull();
	});

	it("renders active-provider usage on the optional second row", () => {
		const facts = statusFacts({ quota: { fiveHour: { percent: 24 }, sevenDay: { percent: 8 } } });
		const settings: StatusLineSettings = {
			preset: "custom",
			leftSegments: [],
			rightSegments: [],
			secondaryLeftSegments: ["usage"],
			secondaryRightSegments: ["context_pct"],
			sessionAccent: false,
		};
		const primary = statusText(settings, facts, 200);
		const secondary = secondaryText(settings, facts, 200);

		expect(primary).not.toContain("5h");
		expect(secondary).toHaveLength(1);
		expect(secondary[0]).toContain("5h");
		expect(secondary[0]).toContain("24%");
		expect(secondary[0]).toContain("7d");
		expect(secondary[0]).toContain("8%");
	});

	it("keeps the primary bar and the second row's segments apart", () => {
		const facts = statusFacts({ quota: { fiveHour: { percent: 24 } } });
		const settings: StatusLineSettings = {
			preset: "custom",
			leftSegments: ["pi"],
			rightSegments: [],
			secondaryLeftSegments: ["usage"],
			secondaryRightSegments: ["context_pct"],
			sessionAccent: false,
		};
		const primary = statusText(settings, facts, 200);
		const secondary = secondaryText(settings, facts, 200);

		expect(primary).toContain("π");
		expect(primary).not.toContain("5h");
		expect(secondary).toHaveLength(1);
		expect(secondary[0]).toContain("5h");
		expect(secondary[0]).not.toContain("π");
	});

	it("draws no second row while its lists are empty", () => {
		const settings: StatusLineSettings = { preset: "custom", leftSegments: ["pi"], rightSegments: [] };

		expect(secondaryText(settings, statusFacts(), 200)).toEqual([]);
	});

	it("sanitizes tier labels before rendering", () => {
		const content = quotaText({ tier: "\u001b[31mbad\t tier\nvalue\u001b[0m", fiveHour: { percent: 50 } });
		expect(content).toContain("bad tier value");
		expect(content).not.toMatch(/[\u001b\t\n]/);
	});

	it("renders monthly Cursor usage floored like the dashboard when 5h/7d windows are absent", () => {
		const content = quotaText({ monthly: { percent: 1.88, resetHours: 743 } });
		// Match Cursor web dashboard flooring (1.88 → 1%), not Math.round → 2%.
		for (const part of ["mo", "1%", "30d 23h"]) expect(content).toContain(part);
		for (const part of ["2%", "5h", "7d"]) expect(content).not.toContain(part);
	});

	it("uses a distinct error color at the eighty-percent threshold", () => {
		const percentStyle = (percent: number) =>
			segmentView(
				"usage",
				statusFacts({ quota: { fiveHour: { percent } } }),
				effectiveStatusSettings({ preset: "custom" }),
			)?.spans.find(span => span.t === `${percent}%`)?.s;
		expect(percentStyle(80)).toBe("error");
		expect(percentStyle(24)).toBeDefined();
		expect(percentStyle(24)).not.toBe("error");
	});

	it.each<{ name: string; reports: object[]; options?: ScopeOptions; has: string[]; lacks?: string[] }>([
		{
			name: "selects the untiered scope for a model without its own windows",
			reports: codexSparkReports,
			options: { provider: "openai-codex", modelId: "gpt-5.6-sol" },
			has: ["7d", "8%"],
			lacks: ["spark", "5h"],
		},
		{
			name: "selects the model's own tier scope coherently",
			reports: codexSparkReports,
			options: { provider: "openai-codex", modelId: "gpt-5.3-codex-spark" },
			has: ["spark", "5h", "7d"],
			lacks: ["8%"],
		},
		...[
			{ modelId: "gpt-5.6-sol", percent: "80%", excluded: "10%" },
			{ modelId: "gpt-5.3-codex-spark", percent: "10%", excluded: "80%" },
		].map(({ modelId, percent, excluded }) => ({
			name: `shows exactly the Codex meter consumed by ${modelId}`,
			reports: [
				{
					provider: "openai-codex",
					limits: [
						lim("5h", 0.8, {}, { id: "openai-codex:primary" }),
						lim("5h", 0.1, { tier: "spark" }, { id: "openai-codex:spark:primary" }),
					],
				},
			],
			options: { provider: "openai-codex", modelId },
			has: ["5h", percent],
			lacks: [excluded],
		})),
		{
			name: "does not substitute the chat meter when Spark's meter is missing",
			reports: [{ limits: [lim("5h", 0.8, {}, { id: "openai-codex:primary" })] }],
			options: { provider: "openai-codex", modelId: "gpt-5.3-codex-spark" },
			has: [],
			lacks: ["5h", "80%"],
		},
		...[
			{ modelId: "claude-opus-4-6", has: ["1d", "24%"], lacks: ["91%", "63%", "99%"] },
			{ modelId: "gpt-5.5", has: ["1d", "24%"], lacks: ["91%", "63%", "99%"] },
			{ modelId: "gemini-3.1-pro-preview", has: ["1d", "91%"], lacks: ["24%", "63%", "99%"] },
			{ modelId: "gemini-4-argon", has: ["7d", "63%"], lacks: ["1d", "91%", "24%", "99%"] },
		].map(({ modelId, has, lacks }) => ({
			name: `shows the Antigravity CLI counter consumed by ${modelId}`,
			reports: antigravityReports,
			options: { provider: "antigravity-cli", modelId },
			has,
			lacks,
		})),
		{
			name: "does not substitute another Antigravity CLI meter when Argon's meter is missing",
			reports: [{ limits: antigravityReports[0].limits.slice(0, -1) }],
			options: { provider: "antigravity-cli", modelId: "gemini-4-argon" },
			has: [],
			lacks: ["1d", "7d", "91%", "99%"],
		},
		{
			name: "shows the Antigravity CLI default counter when a non-Argon counter is missing",
			reports: [{ limits: antigravityReports[0].limits.slice(0, 1) }],
			options: { provider: "antigravity-cli", modelId: "claude-opus-4-6" },
			has: ["1d", "99%"],
		},
		{
			name: "labels untiered windows with the report's plan tier (Z.AI planType)",
			reports: [
				{
					provider: "zai",
					metadata: { planType: "pro" },
					limits: [lim("5h", 0.21, { provider: "zai" }), lim("7d", 0.05, { provider: "zai" })],
				},
			],
			options: { provider: "zai" },
			has: ["pro", "5h", "21%", "7d", "5%"],
		},
		{
			name: "keeps windows within the preferred untiered scope",
			reports: [
				{ limits: [lim("5h", 0.5, { tier: "stale" }), lim("5h", 0.24), lim("7d", 0.08, { tier: "prolite" })] },
			],
			has: ["5h", "24%"],
			lacks: ["prolite", "stale", "7d", "8%"],
		},
		{
			name: "scopes fetched usage reports to the active provider and account",
			reports: [
				{ provider: "anthropic", limits: [lim("5h", 0.99), lim("7d", 0.98)] },
				{
					provider: "openai-codex",
					metadata: { accountId: "other-account" },
					limits: [lim("5h", 0.66, { tier: "other" })],
				},
				{
					provider: "openai-codex",
					metadata: { accountId: "active-account" },
					limits: [lim("5h", 0.24, { tier: "prolite" }), lim("7d", 0.08, { tier: "prolite" })],
				},
			],
			options: { provider: "openai-codex", activeIdentity: { accountId: "active-account" } },
			has: ["prolite", "24%", "8%"],
			lacks: ["99%", "98%", "66%", "other"],
		},
		{
			name: "keeps active-provider rate-limit header reports with account metadata",
			reports: [
				{
					provider: "anthropic",
					metadata: { source: "ratelimit-headers", accountId: "other-account" },
					limits: [lim("5h", 0.66)],
				},
				{
					provider: "anthropic",
					metadata: { source: "ratelimit-headers", accountId: "active-account" },
					limits: [lim("5h", 0.24), lim("7d", 0.08)],
				},
			],
			options: { provider: "anthropic", activeIdentity: { accountId: "active-account" } },
			has: ["5h", "24%", "7d", "8%"],
			lacks: ["66%"],
		},
		{
			name: "prefers Cursor personal dashboard rails over legacy monthly request limits",
			reports: [
				{
					provider: "cursor",
					limits: [
						lim("monthly", 0.9, {}, { id: "cursor:requests:gpt-4" }),
						lim("monthly", 0.0185, {}, { id: "cursor:usd:individual-auto" }),
					],
				},
			],
			options: { provider: "cursor" },
			has: ["mo", "1%"],
			lacks: ["90%"],
		},
		{
			name: "renders all three OpenCode Go windows including monthly",
			reports: [
				{
					provider: "opencode-go",
					limits: [
						lim("5h", 0.12, {}, { id: "rolling-5h" }),
						lim("7d", 0.08, {}, { id: "weekly" }),
						lim("monthly", 0.42),
					],
				},
			],
			options: { provider: "opencode-go" },
			has: ["5h", "12%", "7d", "8%", "mo", "42%"],
		},
		{
			name: "renders an alibaba-token-plan monthly-only quota without a reported span",
			reports: [
				{
					provider: "alibaba-token-plan",
					limits: [lim("monthly", 0.0104, {}, { window: { id: "monthly", resetsAt: Date.now() + 335 * HOUR } })],
				},
			],
			options: { provider: "alibaba-token-plan" },
			has: ["mo", "1%", "13d 23h"],
		},
		{
			name: "does not render monthly usage for providers outside the single-bucket gate",
			reports: [{ provider: "github-copilot", limits: [lim("monthly", 0.42, {}, { id: "copilot:premium" })] }],
			options: { provider: "github-copilot" },
			has: [],
			lacks: ["mo", "42%"],
		},
		{
			// Kimi-shaped rows: the burst window reports duration instead of a canonical id,
			// and rows written before canonicalization keep the old id.
			name: "maps non-canonical window ids onto subscription windows by reported span",
			reports: [
				{
					limits: [
						lim("300time_unit_minute", 0.24, {}, { window: { durationMs: 5 * HOUR } }),
						lim("weekly", 0.08, {}, { window: { durationMs: 168 * HOUR } }),
					],
				},
			],
			has: ["5h", "24%", "7d", "8%"],
		},
		{
			name: "ignores non-canonical windows without a reported span",
			reports: [
				{
					limits: [
						lim("default", 0.24, {}, { window: {} }),
						lim("monthly", 0.5, {}, { window: { durationMs: 720 * HOUR } }),
					],
				},
			],
			has: [],
			lacks: ["24%", "50%"],
		},
		{
			name: "prefers canonical window ids over a conflicting reported span",
			reports: [{ limits: [lim("5h", 0.24, {}, { window: { durationMs: 168 * HOUR } })] }],
			has: ["5h", "24%"],
			lacks: ["7d"],
		},
		{
			name: "shows the sticky API-key credential's windows, not another account's (#19456)",
			reports: [opencodeGoReport(2, 0, 1), opencodeGoReport(4, 0.04, 0.68)],
			options: { provider: "opencode-go", stickyCredentialId: 4 },
			has: ["7d", "4%", "mo", "68%"],
			lacks: ["100%"],
		},
		{
			name: "renders no usage rather than another account's when the sticky row has no report",
			reports: [opencodeGoReport(2, 0, 1)],
			options: { provider: "opencode-go", stickyCredentialId: 4 },
			has: [],
			lacks: ["100%", "7d", "mo"],
		},
	])("$name", ({ reports, options, has, lacks = [] }) => {
		const content = usageText(reports, options);
		for (const part of has) expect(content).toContain(part);
		for (const part of lacks) expect(content).not.toContain(part);
	});

	describe("cached usage invalidation", () => {
		/** A live usage-only line over a session whose model and identity the test mutates. */
		function liveLine(
			model: { id: string; provider: string },
			reports: object[],
			identity: (provider: string) => unknown,
		) {
			vi.useFakeTimers();
			return statusLine(
				statusSession({
					state: { messages: [], model },
					model,
					fetchUsageReports: async () => reports,
					modelRegistry: { isUsingSubscription: () => false, authStorage: { oauth: { identity } } },
				}),
				{ preset: "custom", leftSegments: [], rightSegments: ["usage"], sessionAccent: false },
			);
		}

		async function settle(line: SessionStatusLine): Promise<string> {
			vi.advanceTimersByTime(2_000);
			await flushStatus();
			return lineText(line);
		}

		/** Repaint after a session change: the stale quota is gone before the refetch lands. */
		async function repaint(line: SessionStatusLine): Promise<string> {
			line.refresh();
			lineText(line);
			await flushStatus();
			return lineText(line);
		}

		it("when the active provider changes", async () => {
			const model = { id: "model", contextWindow: 1000, provider: "openai-codex", input: ["text"] };
			const reports = [
				{ provider: "anthropic", limits: [lim("5h", 0.24)] },
				{
					provider: "openai-codex",
					metadata: { accountId: "active-account" },
					limits: [lim("5h", 0.8, { tier: "prolite" })],
				},
			];
			const line = liveLine(model, reports, provider =>
				provider === model.provider && provider === "openai-codex" ? { accountId: "active-account" } : undefined,
			);
			lineText(line);
			expect(await settle(line)).toContain("80%");
			model.provider = "anthropic";
			expect(await repaint(line)).not.toContain("80%");
			expect(await settle(line)).toContain("24%");
		});

		it("when the active model changes within a provider", async () => {
			const model = { id: "gpt-5.6-sol", contextWindow: 1000, provider: "openai-codex", input: ["text"] };
			const reports = [
				{
					provider: "openai-codex",
					metadata: { accountId: "active-account" },
					limits: [lim("7d", 0.08), lim("5h", 0.42, spark), lim("7d", 0.11, spark)],
				},
			];
			const line = liveLine(model, reports, provider =>
				provider === "openai-codex" ? { accountId: "active-account" } : undefined,
			);
			lineText(line);
			const sol = await settle(line);
			expect(sol).not.toContain("spark");
			expect(sol).not.toContain("5h");
			expect(sol).toContain("8%");
			model.id = "gpt-5.3-codex-spark";
			expect(await repaint(line)).not.toContain("8%");
			const sparkContent = await settle(line);
			for (const part of ["spark", "5h", "42%"]) expect(sparkContent).toContain(part);
		});
	});
});

describe("cost segment after a fork", () => {
	const usage = (cost: number) => ({ ...statusFacts().usage, cost });
	const forkBaseline = { own: 4, subagents: 1 };
	it.each([
		["right after the fork", 4, 1, "$0.00 [$5.00]"],
		["after more spend", 4.5, 1.5, "$0.50 (+0.50) [$5.00]"],
	])("counts from zero above what it held %s", (_, cost, subagentTreeCost, text) => {
		expect(segmentText("cost", statusFacts({ usage: usage(cost), subagentTreeCost, forkBaseline }))).toBe(text);
	});
});

describe("usage status-line accounts layout", () => {
	function accountReports(now: number): unknown[] {
		const weekly = (fraction: number, resetHours: number, extra: Record<string, unknown> = {}) => ({
			id: "anthropic:7d",
			scope: { provider: "anthropic", windowId: "7d", shared: true, ...extra },
			window: { durationMs: 7 * 24 * HOUR, resetsAt: now + resetHours * HOUR },
			amount: { usedFraction: fraction },
			status: fraction >= 1 ? "exhausted" : "ok",
		});
		const fable = (fraction: number, resetHours: number) => ({
			...weekly(fraction, resetHours),
			id: "anthropic:7d:fable",
			scope: { provider: "anthropic", windowId: "7d", tier: "fable" },
		});
		return [
			{
				provider: "anthropic",
				metadata: { email: "a@x" },
				limits: [weekly(0, 156), fable(0.1, 156)],
				resetCredits: { availableCount: 4 },
			},
			{ provider: "anthropic", metadata: { email: "b@x" }, limits: [weekly(0.66, 28), fable(0.4, 28)] },
			{ provider: "anthropic", metadata: { email: "c@x" }, limits: [weekly(1, 4), fable(0.74, 4)] },
			{
				provider: "openai-codex",
				metadata: { email: "free@x", planType: "free" },
				limits: [
					{
						scope: { provider: "openai-codex", windowId: "30d" },
						window: { durationMs: 30 * 24 * HOUR, resetsAt: now + 200 * HOUR },
						amount: { usedFraction: 0.2 },
					},
				],
			},
			{
				provider: "openai-codex",
				metadata: { email: "pro@x", planType: "pro" },
				limits: [
					{
						scope: { provider: "openai-codex", windowId: "7d" },
						window: { durationMs: 7 * 24 * HOUR, resetsAt: now + 66 * HOUR },
						amount: { usedFraction: 1 },
						status: "exhausted",
					},
				],
			},
		];
	}

	async function accountsLine(modelId: string, usage: StatusLineUsageOptions = {}) {
		vi.useFakeTimers();
		const model = { provider: "anthropic", id: modelId, contextWindow: 1_000, input: ["text"] };
		const reports = accountReports(Date.now());
		const line = statusLine(
			statusSession({
				state: { messages: [], model },
				model,
				fetchUsageReports: async () => reports,
				modelRegistry: {
					isUsingSubscription: () => false,
					authStorage: { oauth: { identity: () => ({ email: "a@x" }) } },
				},
			}),
			{
				preset: "custom",
				leftSegments: ["pi"],
				rightSegments: [],
				secondaryLeftSegments: ["usage"],
				sessionAccent: false,
				segmentOptions: { usage: { layout: "accounts", providers: ["anthropic", "openai-codex"], ...usage } },
			},
		);
		line.facts();
		vi.advanceTimersByTime(2_000);
		await flushStatus();
		return line;
	}

	async function renderAccounts(modelId: string, usage?: StatusLineUsageOptions): Promise<string> {
		const line = await accountsLine(modelId, usage);
		return secondaryText(line.settings(), line.facts(), 200).join("\n");
	}

	it("meters every subscription account, brackets the current one, and drops free 30-day accounts", async () => {
		const line = await accountsLine("claude-fable-5-2");
		const settings = line.settings();
		const facts = line.facts();
		const secondary = secondaryText(settings, facts, 200);
		expect(secondary).toHaveLength(1);
		expect(lineText(line, 200)).not.toContain("28h");
		const content = secondary.join("\n");

		// The current account on Fable is bound by its 10% Fable meter; full bars mean exhausted.
		// Each meter carries its countdown in its largest unit, hours until a day and a half.
		expect(content).toContain("A [▍░░░] 6d  ██▋░ 28h  ████ 4h");
		expect(content).toContain("O ████ 2d");
		expect(content).not.toContain("✦");
		const [usage] = secondaryStatusSegs(settings, facts);
		expect(usage?.spans.map(span => span.t).join("")).toContain("A [▍░░░] 6d  ██▋░ 28h  ████ 4h");
		expect(usage?.title).toContain("A a@x (current): 10%, resets ");
		expect(usage?.title).toContain("O pro@x: spent, resets ");
		expect(usage?.title).not.toContain("free@x");
		expect(Bun.stripANSI(secondaryRows(settings, facts, 200, true).join("\n"))).toContain("O ████ 2d");
	});

	it("ignores tier meters the active model does not consume", async () => {
		const content = await renderAccounts("claude-opus-5-5");

		expect(content).toContain("A [░░░░] 6d  ██▋░ 28h  ████ 4h");
	});

	it("uses the Fable-labelled scoped counter for Mythos too", async () => {
		expect(await renderAccounts("claude-mythos-5")).toContain("A [▍░░░] 6d");
	});

	it("updates account reset countdowns while idle", async () => {
		const line = await accountsLine("claude-opus-5-5");
		expect(secondaryText(line.settings(), line.facts(), 200).join("\n")).toContain("28h");
		vi.advanceTimersByTime(60_000);
		expect(secondaryText(line.settings(), line.facts(), 200).join("\n")).toContain("27h");
	});

	it("can limit countdowns to spent accounts", async () => {
		const content = await renderAccounts("claude-fable-5-2", { countdown: "spent" });

		expect(content).toContain("A [▍░░░]  ██▋░  ████ 4h · O ████ 2d");
	});

	it("can hide all countdowns while keeping meters", async () => {
		const content = await renderAccounts("claude-fable-5-2", { countdown: "none" });
		expect(content).toContain("A [▍░░░]  ██▋░  ████");
		expect(content).not.toContain("28h");
		expect(content).not.toContain("2d");
	});

	it("shows saved resets when asked to always", async () => {
		const content = await renderAccounts("claude-fable-5-2", { resets: "always" });

		expect(content).toContain("✦ 4");
	});

	it("lets showResetCredits suppress the badge in accounts layout", async () => {
		const content = await renderAccounts("claude-fable-5-2", { resets: "always", showResetCredits: false });
		expect(content).toContain("A [▍░░░]");
		expect(content).not.toContain("✦");
	});
});
