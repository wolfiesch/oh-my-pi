import * as os from "node:os";
import * as path from "node:path";
import { quotaTierFor } from "@oh-my-pi/pi-catalog/compat/behavior";
import { isRecord } from "@oh-my-pi/pi-utils";
import type {
	CredentialRankingContext,
	CredentialRankingStrategy,
	UsageAmount,
	UsageFetchParams,
	UsageLimit,
	UsageProvider,
	UsageReport,
	UsageWindow,
} from "../usage";
import { DAY_MS, HOUR_MS, parseIsoTimestamp, percentUsageAmount, usageStatus, WEEK_MS } from "./shared";

const PROVIDER = "antigravity-cli";
const MAX_AGE_MS = 30 * 60_000;
const THIRD_PARTY_COUNTERS = ["anthropic", "openai"] as const;

function text(value: unknown): string | undefined {
	return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function quotaWindow(id: string | undefined, label: string | undefined, resetsAt: number | undefined): UsageWindow {
	const source = `${id ?? ""} ${label ?? ""}`.toLowerCase();
	if (source.includes("week") || source.includes("7d") || /7[\s_-]*day/.test(source)) {
		return { id: "weekly", label: "Weekly", durationMs: WEEK_MS, resetsAt };
	}
	if (source.includes("5h") || source.includes("five hour") || /5[\s_-]*hour/.test(source)) {
		return { id: "5h", label: "5 Hour", durationMs: 5 * HOUR_MS, resetsAt };
	}
	if (source.includes("day") || source.includes("daily") || source.includes("24h")) {
		return { id: "daily", label: "Daily", durationMs: DAY_MS, resetsAt };
	}
	return { id: id ?? label ?? "default", label: label ?? id ?? "Default", resetsAt };
}

function quotaAmount(bucket: Record<string, unknown>): UsageAmount | undefined {
	if (typeof bucket.remainingFraction === "number" && Number.isFinite(bucket.remainingFraction)) {
		return percentUsageAmount((1 - bucket.remainingFraction) * 100);
	}
	const raw = bucket.remainingAmount;
	const remaining = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() ? Number(raw) : NaN;
	return Number.isFinite(remaining) && remaining >= 0 ? { unit: "unknown", remaining } : undefined;
}

function counterKeys(bucketId: string | undefined, groupName: string | undefined): readonly string[] {
	const id = bucketId?.toLowerCase() ?? "";
	const group = groupName?.toLowerCase() ?? "";
	if (id.startsWith("gemini-argon-")) return ["google-argon"];
	if (id.startsWith("gemini-") || group.includes("gemini")) return ["google"];
	if (id.startsWith("3p-") || /claude|gpt|third.party/.test(group)) return THIRD_PARTY_COUNTERS;
	return ["default"];
}

function appendLimits(
	limits: UsageLimit[],
	buckets: readonly unknown[],
	groupName: string | undefined,
	credential: UsageFetchParams["credential"],
): void {
	for (const bucket of buckets) {
		if (!isRecord(bucket) || bucket.disabled === true) continue;
		const amount = quotaAmount(bucket);
		if (!amount) continue;
		const bucketId = text(bucket.bucketId);
		const label = text(bucket.displayName);
		const window = quotaWindow(text(bucket.window), label, parseIsoTimestamp(bucket.resetTime));
		const keys = counterKeys(bucketId, groupName);
		const sharedGroup =
			keys === THIRD_PARTY_COUNTERS ? `${bucketId ?? groupName ?? "third-party"}:${window.id}` : undefined;
		for (const counter of keys) {
			limits.push({
				id: `${PROVIDER}:${counter}:default:${bucketId ?? window.id}`,
				label: sharedGroup
					? "Claude & GPT (shared)"
					: counter === "google-argon"
						? "Gemini (Argon)"
						: counter === "google"
							? "Gemini"
							: (groupName ?? label ?? "Usage"),
				scope: {
					provider: PROVIDER,
					accountId: credential.accountId,
					projectId: credential.projectId,
					windowId: window.id,
					...(sharedGroup ? { shared: true, sharedGroup } : {}),
				},
				window,
				amount,
				status: amount.remaining === 0 ? "exhausted" : usageStatus(amount.usedFraction),
			});
		}
	}
}

async function readSnapshot(params: UsageFetchParams): Promise<UsageReport | null> {
	const snapshotPath =
		Bun.env.PI_AGY_QUOTA_SNAPSHOT || path.join(os.homedir(), ".local", "state", "agy-quota", "summary.json");
	let data: unknown;
	try {
		data = await Bun.file(snapshotPath).json();
	} catch {
		return null;
	}
	if (!isRecord(data)) return null;
	const fetchedAt = data.fetchedAt;
	const now = Date.now();
	if (
		typeof fetchedAt !== "number" ||
		!Number.isFinite(fetchedAt) ||
		fetchedAt > now ||
		now - fetchedAt >= MAX_AGE_MS
	) {
		return null;
	}
	const { credential } = params;
	const accountId = text(data.accountId);
	const email = text(data.email)?.toLowerCase();
	if (accountId !== undefined && accountId !== credential.accountId) return null;
	if (email !== undefined && email !== credential.email?.trim().toLowerCase()) return null;
	const unattributed = accountId === undefined && email === undefined;
	if (unattributed && params.allowUnattributedSnapshot === false) return null;

	const limits: UsageLimit[] = [];
	if (Array.isArray(data.groups)) {
		for (const group of data.groups) {
			if (isRecord(group) && Array.isArray(group.buckets)) {
				appendLimits(limits, group.buckets, text(group.displayName), credential);
			}
		}
	}
	if (limits.length === 0 && Array.isArray(data.buckets)) appendLimits(limits, data.buckets, undefined, credential);
	if (limits.length === 0) return null;

	limits.sort((a, b) => (a.amount.remainingFraction ?? 1) - (b.amount.remainingFraction ?? 1));
	return {
		provider: PROVIDER,
		fetchedAt,
		limits,
		metadata: {
			endpoint: "agy",
			quotaSource: "quota-summary",
			unattributedSnapshot: unattributed,
			projectId: credential.projectId,
			email: credential.email,
			accountId: credential.accountId,
		},
	};
}

/** Reads an externally produced `agy` quota snapshot without polling Google. */
export const agyQuotaUsageProvider: UsageProvider = {
	id: PROVIDER,
	fetchUsage: readSnapshot,
	supports: params => params.provider === PROVIDER,
	localSnapshotMaxAgeMs: MAX_AGE_MS,
	retainLastGoodOnFailure: false,
};

/** Maps an ACP model to its Antigravity quota counter. */
export function getAntigravityCounterKeyForModel(modelId: string | undefined): string | undefined {
	return modelId ? quotaTierFor(PROVIDER, modelId) : undefined;
}

function counterLimits(report: UsageReport, key: string): UsageLimit[] {
	const prefix = `${PROVIDER}:${key}:`;
	return report.limits.filter(limit => limit.id.startsWith(prefix));
}

/** Limits for the requested counter. Argon does not spend the shared Gemini quota. */
export function scopeAntigravityLimitsForModel(
	report: UsageReport,
	context: CredentialRankingContext | undefined,
): UsageLimit[] {
	const key = getAntigravityCounterKeyForModel(context?.modelId);
	if (!key) return [];
	const limits = counterLimits(report, key);
	return key === "google-argon" || limits.length > 0 ? limits : counterLimits(report, "default");
}

/** Ranks accounts by the most depleted window gating the requested model. */
export const antigravityRankingStrategy: CredentialRankingStrategy = {
	findWindowLimits(report, context) {
		const limits = getAntigravityCounterKeyForModel(context?.modelId)
			? scopeAntigravityLimitsForModel(report, context)
			: report.limits;
		return { primary: limits[0] };
	},
	scopeLimits: scopeAntigravityLimitsForModel,
	blockScope(context) {
		return `counter:${getAntigravityCounterKeyForModel(context?.modelId) ?? "unknown"}`;
	},
	// A snapshot captured after a 429 may show that its bucket has already recovered.
	healableBlockScopes(report) {
		const counters = new Set(["google-argon"]);
		for (const limit of report.limits) {
			const counter = limit.id.split(":")[1];
			if (counter) counters.add(counter);
		}
		const scopes: Array<{ blockScope: string; limits: UsageLimit[] }> = [];
		for (const counter of counters) {
			let limits = counterLimits(report, counter);
			if (counter === "google-argon" && limits.length === 0) limits = counterLimits(report, "google");
			if (limits.length > 0) scopes.push({ blockScope: `counter:${counter}`, limits });
		}
		return scopes;
	},
	windowDefaults: { primaryMs: DAY_MS, secondaryMs: DAY_MS },
};
