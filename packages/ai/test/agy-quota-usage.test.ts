/**
 * Antigravity quota read from the `agy` snapshot: omp sends Google no quota requests of its own. The
 * snapshot is written by an external reader (`agy -p "/usage"`), shaped
 * `{fetchedAt, source: "agy", groups: [...]}`; a stale or missing snapshot reports no usage and is
 * never replayed from the usage cache.
 */
import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it, setSystemTime, vi } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { AuthStorage, SqliteAuthCredentialStore } from "@oh-my-pi/pi-ai/auth-storage";
import type { FetchImpl } from "@oh-my-pi/pi-ai/types";
import type { UsageFetchContext, UsageFetchParams } from "@oh-my-pi/pi-ai/usage";
import {
	agyQuotaUsageProvider,
	antigravityRankingStrategy,
	scopeAntigravityLimitsForModel,
} from "@oh-my-pi/pi-ai/usage/antigravity-cli";
import { DEFAULT_USAGE_PROVIDERS, defaultUsageProvider } from "@oh-my-pi/pi-ai/usage/registry";

const HOUR_MS = 60 * 60_000;

/** Fails the test if the provider touches the network. */
const forbiddenFetch: FetchImpl = async () => {
	throw new Error("agy quota usage must not send a request");
};

function makeCtx(): UsageFetchContext {
	return { fetch: forbiddenFetch };
}

function makeParams(): UsageFetchParams {
	return {
		provider: "antigravity-cli",
		credential: {
			type: "oauth",
			accessToken: "access-fixture",
			refreshToken: "refresh-fixture",
			expiresAt: Date.now() + HOUR_MS,
			projectId: "test-project",
			email: "test@example.com",
			accountId: "acct-1",
		},
	};
}

function snapshot(fetchedAt: number) {
	return {
		fetchedAt,
		source: "agy",
		groups: [
			{
				displayName: "Gemini Models",
				description: "",
				buckets: [
					{
						bucketId: "gemini-weekly",
						displayName: "Weekly Limit Remaining",
						description: "",
						window: "weekly",
						remainingFraction: 0.96,
						resetTime: new Date(fetchedAt + 5 * 24 * HOUR_MS).toISOString(),
					},
					{
						bucketId: "gemini-5h",
						displayName: "5 Hour Limit Remaining",
						description: "",
						window: "5h",
						remainingFraction: 1,
						resetTime: new Date(fetchedAt + 4 * HOUR_MS).toISOString(),
					},
				],
			},
			{
				displayName: "Claude and GPT models",
				description: "",
				buckets: [
					{
						bucketId: "3p-5h",
						displayName: "5 Hour Limit Remaining",
						description: "",
						window: "5h",
						remainingFraction: 0.4,
						resetTime: new Date(fetchedAt + 3 * HOUR_MS).toISOString(),
					},
				],
			},
		],
	};
}

describe("agy quota usage provider", () => {
	let dir: string;
	let snapshotPath: string;
	let previousPath: string | undefined;

	beforeEach(async () => {
		dir = await fs.mkdtemp(path.join(os.tmpdir(), "agy-quota-usage-"));
		snapshotPath = path.join(dir, "summary.json");
		previousPath = Bun.env.PI_AGY_QUOTA_SNAPSHOT;
		Bun.env.PI_AGY_QUOTA_SNAPSHOT = snapshotPath;
	});

	afterEach(async () => {
		setSystemTime();
		if (previousPath === undefined) delete Bun.env.PI_AGY_QUOTA_SNAPSHOT;
		else Bun.env.PI_AGY_QUOTA_SNAPSHOT = previousPath;
		await fs.rm(dir, { recursive: true, force: true });
	});

	it("maps a fresh snapshot to ACP quota limits", async () => {
		const fetchedAt = Date.now() - 60_000;
		await Bun.write(snapshotPath, JSON.stringify(snapshot(fetchedAt)));

		const report = await agyQuotaUsageProvider.fetchUsage(makeParams(), makeCtx());

		expect(report?.provider).toBe("antigravity-cli");
		expect(report?.fetchedAt).toBe(fetchedAt);
		expect(report?.metadata).toMatchObject({ endpoint: "agy", email: "test@example.com", accountId: "acct-1" });
		expect(report?.limits.map(limit => limit.id).sort()).toEqual([
			"antigravity-cli:anthropic:default:3p-5h",
			"antigravity-cli:google:default:gemini-5h",
			"antigravity-cli:google:default:gemini-weekly",
			"antigravity-cli:openai:default:3p-5h",
		]);
		const weekly = report?.limits.find(limit => limit.id.endsWith("gemini-weekly"));
		expect(weekly?.amount.remainingFraction).toBeCloseTo(0.96, 9);
	});

	it("scopes Carbon, Argon, and the shared Claude/GPT counter independently", async () => {
		const now = Date.now();
		const summary = snapshot(now);
		await Bun.write(snapshotPath, JSON.stringify(summary));
		const withoutArgon = (await agyQuotaUsageProvider.fetchUsage(makeParams(), makeCtx()))!;
		expect(scopeAntigravityLimitsForModel(withoutArgon, { modelId: "gemini-4-argon" })).toEqual([]);
		summary.groups[0].buckets.push({
			bucketId: "gemini-argon-weekly",
			displayName: "Weekly Limit Remaining",
			description: "",
			window: "weekly",
			remainingFraction: 0,
			resetTime: new Date(now + 7 * 24 * HOUR_MS).toISOString(),
		});
		await Bun.write(snapshotPath, JSON.stringify(summary));
		const report = (await agyQuotaUsageProvider.fetchUsage(makeParams(), makeCtx()))!;
		const argon = { modelId: "gemini-4-argon" };
		const carbon = { modelId: "gemini-4-carbon" };
		expect(antigravityRankingStrategy.findWindowLimits(report, argon).primary?.status).toBe("exhausted");
		expect(antigravityRankingStrategy.findWindowLimits(report, carbon).primary?.amount.remainingFraction).toBeCloseTo(
			0.96,
		);
		expect(antigravityRankingStrategy.blockScope?.(argon)).toBe("counter:google-argon");
		expect(antigravityRankingStrategy.blockScope?.(carbon)).toBe("counter:google");
		const [claude] = scopeAntigravityLimitsForModel(report, { modelId: "claude-sonnet-5-5" });
		const [gpt] = scopeAntigravityLimitsForModel(report, { modelId: "gpt-oss-120b-medium" });
		expect(claude.scope.sharedGroup).toBe("3p-5h:5h");
		expect(gpt.scope.sharedGroup).toBe(claude.scope.sharedGroup);
	});

	it("does not apply an unattributed or mismatched snapshot to one of multiple credentials", async () => {
		const now = Date.now();
		const params = { ...makeParams(), allowUnattributedSnapshot: false };
		await Bun.write(snapshotPath, JSON.stringify(snapshot(now)));
		expect(await agyQuotaUsageProvider.fetchUsage(params, makeCtx())).toBeNull();
		await Bun.write(snapshotPath, JSON.stringify({ ...snapshot(now), accountId: "acct-2" }));
		expect(await agyQuotaUsageProvider.fetchUsage(params, makeCtx())).toBeNull();
		await Bun.write(snapshotPath, JSON.stringify({ ...snapshot(now), email: "TEST@example.com" }));
		expect(await agyQuotaUsageProvider.fetchUsage(params, makeCtx())).not.toBeNull();
	});

	it("reports no usage for a snapshot older than 30 minutes", async () => {
		await Bun.write(snapshotPath, JSON.stringify(snapshot(Date.now() - 31 * 60_000)));

		expect(await agyQuotaUsageProvider.fetchUsage(makeParams(), makeCtx())).toBeNull();
	});

	it.each([
		["a missing file", undefined],
		["invalid JSON", "{not json"],
		["a snapshot without fetchedAt", JSON.stringify({ ...snapshot(Date.now()), fetchedAt: undefined })],
		["a snapshot with a string fetchedAt", JSON.stringify({ ...snapshot(Date.now()), fetchedAt: "now" })],
		["a snapshot without buckets", JSON.stringify({ fetchedAt: Date.now(), source: "agy", groups: [] })],
		["a JSON null", "null"],
	])("reports no usage for %s", async (_case, content) => {
		if (content !== undefined) await Bun.write(snapshotPath, content);

		expect(await agyQuotaUsageProvider.fetchUsage(makeParams(), makeCtx())).toBeNull();
	});

	it("does not refresh OAuth or extend the lifetime of a cached snapshot", async () => {
		const base = Date.now();
		setSystemTime(base);
		await Bun.write(snapshotPath, JSON.stringify(snapshot(base - 30 * 60_000 + 5000)));
		const refresh = vi.fn(async () => {
			throw new Error("local usage must not refresh the OAuth credential");
		});
		const storage = new AuthStorage(new SqliteAuthCredentialStore(new Database(":memory:")), {
			refreshOAuthCredential: refresh,
		});
		try {
			await storage.credentials.set("antigravity-cli", [
				{
					type: "oauth",
					access: "access-fixture",
					refresh: "refresh-fixture",
					expires: base - 1000,
					projectId: "test-project",
					email: "test@example.com",
				},
			]);

			const fresh = await storage.usage.reports({ provider: "antigravity-cli" });
			expect(fresh).toHaveLength(1);
			expect(refresh).not.toHaveBeenCalled();

			// Still inside the cache's regular TTL, but beyond the snapshot deadline.
			setSystemTime(base + 6000);
			expect(await storage.usage.reports({ provider: "antigravity-cli" })).toEqual([]);
			expect(refresh).not.toHaveBeenCalled();
		} finally {
			setSystemTime();
			storage.close();
		}
	});

	it("opts out of last-good replay", () => {
		expect(agyQuotaUsageProvider.retainLastGoodOnFailure).toBe(false);
		expect(agyQuotaUsageProvider.supports?.(makeParams())).toBe(true);
		expect(agyQuotaUsageProvider.supports?.({ ...makeParams(), provider: "anthropic" })).toBe(false);
	});
});

describe("usage registry", () => {
	it("serves Antigravity usage from the snapshot reader, not the HTTP provider", () => {
		const antigravity = DEFAULT_USAGE_PROVIDERS.filter(provider => provider.id === "antigravity-cli");
		expect(antigravity).toEqual([agyQuotaUsageProvider]);
		expect(defaultUsageProvider("antigravity-cli")).toBe(agyQuotaUsageProvider);
		expect(defaultUsageProvider("google-antigravity")).toBeUndefined();
	});
});
