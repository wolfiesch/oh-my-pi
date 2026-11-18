/**
 * Antigravity quota read from the `agy` snapshot: omp sends Google no quota requests of its own. The
 * snapshot is written by an external reader (`agy -p "/usage"`), shaped
 * `{fetchedAt, source: "agy", groups: [...]}`; a stale or missing snapshot reports no usage and is
 * never replayed from the usage cache.
 */
import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it, setSystemTime } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { AuthStorage, SqliteAuthCredentialStore } from "@oh-my-pi/pi-ai/auth-storage";
import { setUnpausedProviders } from "@oh-my-pi/pi-ai/registry/oauth";
import type { FetchImpl } from "@oh-my-pi/pi-ai/types";
import type { UsageFetchContext, UsageFetchParams } from "@oh-my-pi/pi-ai/usage";
import { agyQuotaUsageProvider, antigravityUsageProvider } from "@oh-my-pi/pi-ai/usage/google-antigravity";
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
		provider: "google-antigravity",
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

	it("turns a fresh snapshot into a report with the limit ids omp usage has always shown", async () => {
		const fetchedAt = Date.now() - 60_000;
		await Bun.write(snapshotPath, JSON.stringify(snapshot(fetchedAt)));

		const report = await agyQuotaUsageProvider.fetchUsage(makeParams(), makeCtx());

		expect(report?.provider).toBe("google-antigravity");
		expect(report?.fetchedAt).toBe(fetchedAt);
		expect(report?.metadata).toMatchObject({ endpoint: "agy", email: "test@example.com", accountId: "acct-1" });
		expect(report?.limits.map(limit => limit.id).sort()).toEqual([
			"google-antigravity:anthropic:default:3p-5h",
			"google-antigravity:google:default:gemini-5h",
			"google-antigravity:google:default:gemini-weekly",
			"google-antigravity:openai:default:3p-5h",
		]);
		const weekly = report?.limits.find(limit => limit.id.endsWith("gemini-weekly"));
		expect(weekly?.amount.remainingFraction).toBeCloseTo(0.96, 9);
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

	it("does not replay the last good report once the snapshot goes stale", async () => {
		const base = Date.now();
		// google-antigravity is paused by default; the owner opts back in with `auth.unpausedProviders`.
		setUnpausedProviders(["google-antigravity"]);
		await Bun.write(snapshotPath, JSON.stringify(snapshot(base)));
		const storage = new AuthStorage(new SqliteAuthCredentialStore(new Database(":memory:")), {
			usageProviderResolver: provider => (provider === "google-antigravity" ? agyQuotaUsageProvider : undefined),
		});
		try {
			await storage.credentials.set("google-antigravity", [
				{
					type: "oauth",
					access: "access-fixture",
					refresh: "refresh-fixture",
					expires: base + 24 * HOUR_MS,
					projectId: "test-project",
					email: "test@example.com",
				},
			]);

			const fresh = await storage.usage.reports();
			expect(fresh?.filter(report => report.provider === "google-antigravity")).toHaveLength(1);

			// Past the usage cache's TTL and the snapshot's age limit: the read fails, and the cache's
			// last good report must not stand in for it.
			setSystemTime(base + 2 * HOUR_MS);
			const stale = await storage.usage.reports();
			expect(stale?.filter(report => report.provider === "google-antigravity") ?? []).toHaveLength(0);
		} finally {
			setSystemTime();
			setUnpausedProviders([]);
			storage.close();
		}
	});

	it("opts out of last-good replay and retires reports cached by the HTTP provider", () => {
		expect(agyQuotaUsageProvider.retainLastGoodOnFailure).toBe(false);
		expect(agyQuotaUsageProvider.cacheVersion).toBeGreaterThan(antigravityUsageProvider.cacheVersion ?? 0);
		expect(agyQuotaUsageProvider.supports?.(makeParams())).toBe(true);
		expect(agyQuotaUsageProvider.supports?.({ ...makeParams(), provider: "anthropic" })).toBe(false);
	});
});

describe("usage registry", () => {
	it("serves Antigravity usage from the snapshot reader, not the HTTP provider", () => {
		const antigravity = DEFAULT_USAGE_PROVIDERS.filter(provider => provider.id === "google-antigravity");

		expect(antigravity).toEqual([agyQuotaUsageProvider]);
		expect(DEFAULT_USAGE_PROVIDERS).not.toContain(antigravityUsageProvider);
		expect(defaultUsageProvider("google-antigravity")).toBe(agyQuotaUsageProvider);
	});
});
