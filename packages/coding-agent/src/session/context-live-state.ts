/**
 * The machine-owned `Live state` section of the experimental context notebook.
 *
 * OMP writes it and the agent never does: edited paths come from the session tree's change
 * journal, branch and commit state from git, running subagents from the agent registry. A
 * snapshot is journaled only when the agent saves its notes and when a context window rolls
 * over, where the injected notebook changes anyway, so it never costs the provider a cached
 * prefix. An unchanged snapshot appends nothing.
 */
import * as path from "node:path";
import type { VcsGitRepo } from "@oh-my-pi/pi-natives";
import * as vcs from "@oh-my-pi/pi-natives/vcs";
import { logger } from "@oh-my-pi/pi-utils";
import { parseDirtyPaths } from "../autoresearch/git";
import { ChangeJournal } from "../commit/selective/journal";
import type { AgentRegistryApi } from "../registry/agent-registry";
import { shortenPath } from "../utils/render-utils";
import {
	type ContextLiveStateCaptureOutcome,
	type ContextLiveStateCaptureTrigger,
	recordContextLiveStateCapture,
} from "./context-live-state-telemetry";
import type { CustomEntry, SessionEntry } from "./session-entries";
import type { SessionManager } from "./session-manager";

export const CONTEXT_LIVE_STATE_ENTRY_TYPE = "experimental_context_live_state";
/** Rendered live state stays well below the agent's own 16 KiB notebook. */
export const MAX_CONTEXT_LIVE_STATE_BYTES = 2048;

/** Repositories described, most recently edited first; older ones are left out. */
const MAX_REPOS = 3;
const MAX_LISTED_PATHS = 6;
const MAX_LISTED_COMMITS = 3;
const MAX_LISTED_SUBAGENTS = 6;
const MAX_SUBJECT_CHARS = 72;
const MAX_LINE_CHARS = 480;
const SHA_CHARS = 9;

export interface ContextLiveStateEntry {
	version: 1;
	text: string;
}

export interface ContextLiveStateRevision {
	text: string;
	entryId: string;
}

/** One repository the agent tree edited. */
export interface LiveStateRepo {
	/** Absolute worktree root. */
	root: string;
	/** `branch @ sha`, or `detached @ sha`. */
	head: string;
	/** Repo-relative paths the agent tree edited that still differ from HEAD, most recent first. */
	uncommitted: string[];
	/** Commits on HEAD missing from the remote default branch, newest first. */
	ahead?: { base: string; total: number; commits: string[] };
}

export interface LiveStateSnapshot {
	repos: LiveStateRepo[];
	/** Absolute paths the agent tree edited outside any git checkout, most recent first. */
	outsideGit: string[];
	/** Direct subagents still running. */
	runningSubagents: string[];
}

/** Where a live-state capture reads from. */
export interface ContextLiveStateSources {
	/** Registry id of the agent whose tree is described (`Main`, `AuthLoader`); none reads nothing. */
	agentId: string | null | undefined;
	agentRegistry: AgentRegistryApi | undefined;
	/** Directory holding the session tree's change journal. */
	artifactsDir: string | null | undefined;
	/** The session branch: journal records older than its latest context reset are skipped. */
	branch: readonly SessionEntry[];
}

function isLiveStateData(data: unknown): data is ContextLiveStateEntry {
	if (data === null || typeof data !== "object") return false;
	const candidate = data as Record<string, unknown>;
	return (
		Object.keys(candidate).length === 2 &&
		candidate.version === 1 &&
		typeof candidate.text === "string" &&
		Buffer.byteLength(candidate.text, "utf8") <= MAX_CONTEXT_LIVE_STATE_BYTES
	);
}

/** The latest valid live-state snapshot after the active context-reset boundary. */
export function getContextLiveState(entries: readonly SessionEntry[]): ContextLiveStateRevision | undefined {
	for (let index = entries.length - 1; index >= 0; index--) {
		const entry = entries[index];
		if (entry.type === "reset_boundary") return undefined;
		if (entry.type !== "custom" || entry.customType !== CONTEXT_LIVE_STATE_ENTRY_TYPE) continue;
		const data = (entry as CustomEntry<unknown>).data;
		if (!isLiveStateData(data)) continue;
		return { text: data.text, entryId: entry.id };
	}
	return undefined;
}

/** Journal `text` as the current live state unless it already is; returns the new entry id. */
export function recordContextLiveState(
	manager: Pick<SessionManager, "getBranch" | "appendCustomEntry">,
	text: string,
): string | undefined {
	if ((getContextLiveState(manager.getBranch())?.text ?? "") === text) return undefined;
	const data: ContextLiveStateEntry = { version: 1, text };
	return manager.appendCustomEntry(CONTEXT_LIVE_STATE_ENTRY_TYPE, data);
}

function listed(items: readonly string[], max: number, separator: string, total = items.length): string {
	const shown = items.slice(0, max).join(separator);
	return total > max ? `${shown} (+${total - max} more)` : shown;
}

function clampLine(line: string): string {
	return line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS - 1)}…` : line;
}

/** Render a snapshot as the section body: empty facts are left out, the whole stays under the byte cap. */
export function formatContextLiveState(snapshot: LiveStateSnapshot): string {
	const lines: string[] = [];
	for (const repo of snapshot.repos) {
		lines.push(`Repo ${shortenPath(repo.root)} (${repo.head})`);
		if (repo.uncommitted.length > 0) {
			lines.push(`  Uncommitted edits: ${listed(repo.uncommitted, MAX_LISTED_PATHS, ", ")}`);
		}
		if (repo.ahead) {
			const { base, total, commits } = repo.ahead;
			lines.push(`  Ahead of ${base} by ${total}: ${listed(commits, MAX_LISTED_COMMITS, "; ", total)}`);
		}
	}
	if (snapshot.outsideGit.length > 0) {
		lines.push(
			`Edited outside git: ${listed(
				snapshot.outsideGit.map(file => shortenPath(file)),
				MAX_LISTED_PATHS,
				", ",
			)}`,
		);
	}
	if (snapshot.runningSubagents.length > 0) {
		lines.push(`Running subagents: ${listed(snapshot.runningSubagents, MAX_LISTED_SUBAGENTS, ", ")}`);
	}
	const kept: string[] = [];
	let bytes = 0;
	for (const [index, raw] of lines.entries()) {
		const line = clampLine(raw);
		const lineBytes = Buffer.byteLength(line, "utf8") + 1;
		// Room for the omission marker stays reserved while later lines remain.
		const reserve = index < lines.length - 1 ? 32 : 0;
		if (bytes + lineBytes + reserve > MAX_CONTEXT_LIVE_STATE_BYTES) {
			kept.push(`(+${lines.length - index} more lines)`);
			break;
		}
		kept.push(line);
		bytes += lineBytes;
	}
	return kept.join("\n");
}

/** Paths the agent and its descendants edited since the branch's latest context reset, most recent first. */
async function editedPaths(sources: ContextLiveStateSources): Promise<string[]> {
	const { agentId, agentRegistry, artifactsDir, branch } = sources;
	if (!agentId || !artifactsDir) return [];
	const reset = branch.findLast(entry => entry.type === "reset_boundary");
	const since = reset ? Date.parse(reset.timestamp) || 0 : 0;
	const records = await ChangeJournal.at(artifactsDir).read();
	const parents = new Map<string, string | undefined>();
	for (const record of records) parents.set(record.agent, record.parent);
	const owned = new Map<string, boolean>([[agentId, true]]);
	const isOwned = (id: string): boolean => {
		const chain: string[] = [];
		let current: string | undefined = id;
		let result = false;
		while (current !== undefined && chain.length < 64) {
			const known = owned.get(current);
			if (known !== undefined) {
				result = known;
				break;
			}
			chain.push(current);
			current = parents.has(current) ? parents.get(current) : agentRegistry?.get(current)?.parentId;
		}
		for (const link of chain) owned.set(link, result);
		return result;
	};
	const seen = new Set<string>();
	const paths: string[] = [];
	for (let index = records.length - 1; index >= 0; index--) {
		const record = records[index];
		if (record.type !== "change" || record.at < since || seen.has(record.path)) continue;
		if (!isOwned(record.agent)) continue;
		seen.add(record.path);
		paths.push(record.path);
	}
	return paths;
}

/** Commits on HEAD missing from the remote default branch; `main`, then `master`, when no remote names one. */
async function aheadOfDefaultBranch(repo: VcsGitRepo, signal?: AbortSignal): Promise<LiveStateRepo["ahead"]> {
	const named = await repo.defaultBranch(signal);
	const candidates = named ? [named] : ["main", "master"];
	for (const base of candidates.flatMap(branch => [`origin/${branch}`, `upstream/${branch}`])) {
		const baseSha = await repo.resolveRef(`refs/remotes/${base}`, signal);
		if (!baseSha) continue;
		const shas = await repo.revListRange(baseSha, "HEAD", signal);
		if (shas.length === 0) return undefined;
		const commits = await Promise.all(
			shas
				.slice(-MAX_LISTED_COMMITS)
				.reverse()
				.map(async sha => {
					const subject = (await repo.commitDetails(sha, signal)).message.split("\n", 1)[0].trim();
					const clipped =
						subject.length > MAX_SUBJECT_CHARS ? `${subject.slice(0, MAX_SUBJECT_CHARS - 1)}…` : subject;
					return `${sha.slice(0, SHA_CHARS)} ${clipped}`;
				}),
		);
		return { base, total: shas.length, commits };
	}
	return undefined;
}

async function describeRepo(root: string, files: string[], signal?: AbortSignal): Promise<LiveStateRepo | undefined> {
	const repo = vcs.git(root);
	if (!repo) return undefined;
	const head = await repo.head(signal);
	const relative = files.map(file => path.relative(root, file).split(path.sep).join("/"));
	const status = await repo.statusPorcelain({ pathspecs: relative, nulTerminated: true, untracked: "all" }, signal);
	const dirty = new Set(parseDirtyPaths(status));
	return {
		root,
		head: `${head.branch ?? "detached"} @ ${head.commit?.slice(0, SHA_CHARS) ?? "no commits"}`,
		uncommitted: relative.filter(file => dirty.has(file)),
		ahead: await aheadOfDefaultBranch(repo, signal),
	};
}

function runningSubagents({ agentId, agentRegistry }: ContextLiveStateSources): string[] {
	if (!agentId || !agentRegistry) return [];
	return agentRegistry
		.list()
		.filter(ref => ref.parentId === agentId && ref.kind === "sub" && ref.status === "running")
		.map(ref => (ref.displayName && ref.displayName !== ref.id ? `${ref.id} (${ref.displayName})` : ref.id));
}

/** Read the current snapshot; one unreadable repository is left out rather than failing the rest. */
export async function collectContextLiveState(
	sources: ContextLiveStateSources,
	signal?: AbortSignal,
): Promise<LiveStateSnapshot> {
	const byRepo = new Map<string, string[]>();
	const outsideGit: string[] = [];
	for (const file of await editedPaths(sources)) {
		const root = vcs.gitInfo(path.dirname(file))?.repoRoot;
		if (!root) {
			outsideGit.push(file);
			continue;
		}
		const files = byRepo.get(root);
		if (files) files.push(file);
		else byRepo.set(root, [file]);
	}
	const repos: LiveStateRepo[] = [];
	for (const [root, files] of [...byRepo].slice(0, MAX_REPOS)) {
		try {
			const repo = await describeRepo(root, files, signal);
			if (repo) repos.push(repo);
		} catch (error) {
			if (signal?.aborted) throw error;
			logger.debug("Context live state skipped an unreadable repository");
		}
	}
	return { repos, outsideGit, runningSubagents: runningSubagents(sources) };
}

/**
 * Capture the rendered live state, or `undefined` when it cannot be read: the notebook and the
 * rollover it backs never fail because of it.
 */
export async function captureContextLiveState(
	sources: ContextLiveStateSources,
	signal?: AbortSignal,
	trigger?: ContextLiveStateCaptureTrigger,
): Promise<string | undefined> {
	const startedAt = trigger === undefined ? 0 : performance.now();
	let outcome: ContextLiveStateCaptureOutcome = "error";
	let headerBytes: number | undefined;
	try {
		signal?.throwIfAborted();
		const snapshot = await collectContextLiveState(sources, signal);
		signal?.throwIfAborted();
		const text = formatContextLiveState(snapshot);
		outcome = text ? "nonempty" : "empty";
		if (trigger !== undefined && text) headerBytes = Buffer.byteLength(text, "utf8");
		return text;
	} catch {
		if (signal?.aborted) outcome = "aborted";
		else logger.warn("Context live state capture failed");
		return undefined;
	} finally {
		if (trigger !== undefined) {
			recordContextLiveStateCapture(trigger, outcome, performance.now() - startedAt, headerBytes);
		}
	}
}
