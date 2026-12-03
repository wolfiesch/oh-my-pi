/**
 * Per-account quota summary for the `usage` segment's `accounts` layout: one
 * entry per logged-in account of each shown provider, reduced to the single
 * window most likely to stop the next request.
 */
import type { UsageLimit, UsageReport } from "@oh-my-pi/pi-ai";
import {
	getAntigravityCounterKeyForModel,
	scopeAntigravityLimitsForModel,
} from "@oh-my-pi/pi-ai/usage/antigravity-cli";
import { claudeRankingStrategy } from "@oh-my-pi/pi-ai/usage/claude";
import { isCodexSparkRequest, scopeCodexLimitsForRequest } from "@oh-my-pi/pi-ai/usage/openai-codex";
import { quotaTierFor } from "@oh-my-pi/pi-catalog/compat/behavior";

/**
 * Providers whose subscription quota is a single monthly bucket, so their
 * `monthly`/`30d` window is the one the usage segment must show. Providers that
 * merely report a monthly side-counter (GitHub Copilot's premium requests) stay
 * out: their monthly row is not the session quota.
 */
export const MONTHLY_SUBSCRIPTION_PROVIDERS: Record<string, true> = {
	"alibaba-token-plan": true,
	cursor: true,
	"opencode-go": true,
};

export type UsageWindowClass = "5h" | "daily" | "7d" | "monthly";

/**
 * The subscription window a limit counts, by window id first and duration
 * second, or `undefined` for windows the status line does not show (a free
 * plan's 30-day allowance, a non-subscription monthly counter).
 */
export function classifyUsageWindow(
	windowId: unknown,
	durationMs: number | undefined,
	monthlySubscriptionProvider: boolean,
): UsageWindowClass | undefined {
	if (windowId === "5h" || windowId === "7d") return windowId;
	if (windowId === "daily" || windowId === "24h" || windowId === "1d") return "daily";
	if (durationMs !== undefined && Math.abs(durationMs - 5 * 3_600_000) <= 60_000) return "5h";
	if (durationMs !== undefined && Math.abs(durationMs - 86_400_000) <= 60_000) return "daily";
	if (durationMs !== undefined && Math.abs(durationMs - 7 * 86_400_000) <= 60_000) return "7d";
	if (monthlySubscriptionProvider && (windowId === "monthly" || windowId === "30d")) return "monthly";
	return undefined;
}

/** Provider-owned counters the session model actually consumes, shared between both usage layouts. */
export function scopeStatusUsageLimits(
	report: UsageReport,
	context: { provider?: string; modelId?: string },
): readonly UsageLimit[] {
	const modelId = report.provider === context.provider ? context.modelId : undefined;
	if (
		report.provider === "antigravity-cli" &&
		getAntigravityCounterKeyForModel(modelId) &&
		report.limits.every(limit => typeof limit?.id === "string")
	) {
		return scopeAntigravityLimitsForModel(report, { modelId });
	}
	// Header-derived windows do not have the Codex meter IDs; keep their scopes intact.
	if (
		report.provider === "openai-codex" &&
		report.limits.length > 0 &&
		report.limits.every(limit => typeof limit?.id === "string" && limit.id.startsWith("openai-codex:"))
	) {
		return scopeCodexLimitsForRequest(report, isCodexSparkRequest({ modelId }));
	}
	return report.limits;
}

/** One account's binding quota window. */
export interface StatusAccountUsage {
	/** Stable identity (account, org, project, email or credential) within a provider. */
	key: string;
	/** Identifiers matched against `segmentOptions.usage.labels`, preferred display label first. */
	identifiers: string[];
	/** The session's current account for the active provider. */
	active: boolean;
	/** Used fraction of the binding window, 0..1; exactly 1 only when exhausted. */
	fraction: number;
	exhausted: boolean;
	/** When the binding window resets (epoch ms). */
	resetsAt?: number;
}

/** Accounts of one provider, in a stable order. */
export interface StatusProviderUsage {
	provider: string;
	accounts: StatusAccountUsage[];
}

export interface AccountUsageContext {
	/** Providers to summarize, in display order. */
	providers: readonly string[];
	activeProvider?: string;
	activeModelId?: string;
	/** Whether `report` belongs to the session's account for `activeProvider`. */
	isActiveReport: (report: UsageReport) => boolean;
}

function normalized(value: unknown): string | undefined {
	return typeof value === "string" && value.trim() ? value.trim().toLowerCase() : undefined;
}

/** The next time the meter's compact minute, hour or day countdown changes. */
export function nextAccountCountdown(resetsAt: number, now: number): number | undefined {
	const minutes = Math.ceil((resetsAt - now) / 60_000);
	if (minutes <= 0) return undefined;
	const hours = Math.floor(minutes / 60);
	const boundary =
		hours >= 36 ? Math.max(36 * 60, Math.floor(hours / 24) * 24 * 60) : hours >= 1 ? hours * 60 : minutes;
	return resetsAt - (boundary - 1) * 60_000;
}

interface Binding {
	fraction: number;
	exhausted: boolean;
	resetsAt?: number;
}

/** Most-used window; among exhausted windows, the one that frees up last. */
function moreBinding(current: Binding | undefined, next: Binding): Binding {
	if (!current) return next;
	if (next.exhausted !== current.exhausted) return next.exhausted ? next : current;
	if (next.exhausted) return (next.resetsAt ?? 0) > (current.resetsAt ?? 0) ? next : current;
	return next.fraction > current.fraction ? next : current;
}

function bindingWindow(report: UsageReport, activeModelId: string | undefined): Binding | undefined {
	const provider = report.provider;
	const context = { provider, modelId: activeModelId };
	const scoped = scopeStatusUsageLimits(report, context);
	const claudeLimits =
		provider === "anthropic" &&
		scoped.length > 0 &&
		scoped.every(limit => limit?.scope && typeof limit.id === "string" && limit.id.startsWith("anthropic:"))
			? claudeRankingStrategy.scopeLimitsForReserve?.(report, context)
			: undefined;
	const limits = claudeLimits ?? scoped;
	const tier = activeModelId ? quotaTierFor(provider, activeModelId) : undefined;
	const monthly = MONTHLY_SUBSCRIPTION_PROVIDERS[provider] === true;
	let binding: Binding | undefined;
	for (const limit of limits) {
		if (!limit || typeof limit !== "object" || !limit.scope || !limit.amount) continue;
		const fraction = limit.amount.usedFraction;
		if (typeof fraction !== "number" || !Number.isFinite(fraction)) continue;
		const durationMs = typeof limit.window?.durationMs === "number" ? limit.window.durationMs : undefined;
		if (!classifyUsageWindow(limit.scope.windowId, durationMs, monthly)) continue;
		const modelId = normalized(limit.scope.modelId);
		if (modelId && modelId !== activeModelId) continue;
		const limitTier = normalized(limit.scope.tier);
		if (!claudeLimits && limitTier && limit.scope.shared !== true && !modelId && limitTier !== tier) continue;
		const exhausted = limit.status === "exhausted" || fraction >= 1;
		const resetsAt = limit.window?.resetsAt;
		binding = moreBinding(binding, {
			// A full bar means "spent": round a nearly full live window below it.
			fraction: exhausted ? 1 : Math.min(Math.max(fraction, 0), 0.999),
			exhausted,
			resetsAt: typeof resetsAt === "number" && Number.isFinite(resetsAt) ? resetsAt : undefined,
		});
	}
	return binding;
}

/**
 * Summarize each provider's accounts. Accounts without a 5-hour, daily,
 * weekly, or subscription-monthly window (a free plan's 30-day allowance) are
 * left out, and so are providers left with no account.
 */
export function summarizeAccountUsage(
	reports: readonly unknown[],
	context: AccountUsageContext,
): StatusProviderUsage[] {
	const activeModelId = normalized(context.activeModelId);
	const byProvider = new Map<string, Map<string, StatusAccountUsage>>();
	for (const provider of context.providers) byProvider.set(provider, new Map());
	for (const raw of reports) {
		if (!raw || typeof raw !== "object" || !("provider" in raw) || !("limits" in raw)) continue;
		const report = raw as UsageReport;
		if (!Array.isArray(report.limits)) continue;
		const accounts = byProvider.get(report.provider);
		if (!accounts) continue;
		const binding = bindingWindow(report, report.provider === context.activeProvider ? activeModelId : undefined);
		if (!binding) continue;
		const metadata = report.metadata ?? {};
		const accountId = normalized(metadata.accountId) ?? normalized(metadata.account_id);
		const email = normalized(metadata.email);
		const orgId = normalized(metadata.orgId);
		const projectId = normalized(metadata.projectId) ?? normalized(metadata.project_id);
		const credential =
			!email && !accountId && !orgId && !projectId && typeof metadata.credentialId === "number"
				? String(metadata.credentialId)
				: undefined;
		const key = [email ?? "", accountId ?? "", orgId ?? "", projectId ?? "", credential ?? ""].join("\0");
		const active = report.provider === context.activeProvider && context.isActiveReport(report);
		const previous = accounts.get(key);
		// Routing copies of one account report the same quota; keep the tighter.
		const { fraction, exhausted, resetsAt } = moreBinding(previous, binding);
		accounts.set(key, {
			key,
			identifiers: [email, accountId, orgId, projectId, credential].filter((id): id is string => id !== undefined),
			active: active || previous?.active === true,
			fraction,
			exhausted,
			resetsAt,
		});
	}
	const summary: StatusProviderUsage[] = [];
	for (const [provider, accounts] of byProvider) {
		if (accounts.size === 0) continue;
		summary.push({
			provider,
			accounts: [...accounts.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)),
		});
	}
	return summary;
}
