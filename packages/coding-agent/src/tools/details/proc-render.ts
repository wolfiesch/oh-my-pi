import type { AgentActivitySnapshot, CoordinationDetails, JobSnapshot } from "./wait";
import { type PersistedSnapshot } from "../../daemon/daemon-types";

/**
 * Display-safe wakeup timer row for the `proc://` table. Carries no prompt or
 * check command: only what the table shows.
 */
export interface WakeupTimerSnapshot {
	id: string;
	state: "scheduled" | "cancelled" | "claimed";
	/** Epoch ms of the next delivery or conditional check. */
	dueAt: number;
	/** Epoch ms after which a conditional wakeup delivers regardless of output. */
	deadline?: number;
}

export interface ProcReadDetails {
	jobs?: JobSnapshot[];
	agents?: AgentActivitySnapshot[];
	daemons?: PersistedSnapshot[];
	wakeups?: WakeupTimerSnapshot[];
	job?: JobSnapshot;
	daemon?: PersistedSnapshot;
	log?: string;
	terminalRows?: string[];
}

/** Shown when the `proc://` table has no jobs, services, agents, or timers. */
export const PROC_EMPTY_TEXT = "No background jobs, services, or wakeup timers.";

export type ProcWriteDetails =
	| CoordinationDetails
	| { action: "stop" | "stdin" | "mode"; daemon: PersistedSnapshot; input?: string; mode?: string };
