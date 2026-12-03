import { type } from "@oh-my-pi/omptype";
import type { AgentTool, AgentToolResult, ToolApprovalDecision } from "@oh-my-pi/pi-agent-core";
import { prompt } from "@oh-my-pi/pi-utils";
import contextNotesDescription from "../prompts/tools/context-notes.md" with { type: "text" };
import contextNotesTextDescription from "../prompts/tools/context-notes-text.md" with { type: "text" };
import newContextDescription from "../prompts/tools/new-context.md" with { type: "text" };
import {
	type ContextLiveStateSources,
	captureContextLiveState,
	getContextLiveState,
	recordContextLiveState,
} from "../session/context-live-state";
import { recordContextLiveStateReadComparison } from "../session/context-live-state-telemetry";
import {
	CONTEXT_NOTES_ENTRY_TYPE,
	type ContextNotesEntry,
	getContextNotes,
	MAX_CONTEXT_NOTES_BYTES,
} from "../session/context-notes";
import { cfgCompactionExperimentalContextManagement } from "../session/context-settings";
import type { ToolSession } from ".";
import { ToolError, throwIfAborted } from "./tool-errors";

const contextNotesSchema = type({
	"text?": type("string").describe(prompt.render(contextNotesTextDescription, { maxBytes: MAX_CONTEXT_NOTES_BYTES })),
});

const newContextSchema = type({});

interface ContextNotesToolDetails {
	entryId?: string;
	text: string;
	bytes?: number;
	/** Live state OMP read for this call; omitted when there is none. */
	liveState?: string;
}

type ExperimentalContextSessionManager = NonNullable<ToolSession["sessionManager"]>;

function liveStateSources(session: ToolSession, manager: ExperimentalContextSessionManager): ContextLiveStateSources {
	return {
		agentId: session.getAgentId?.(),
		agentRegistry: session.agentRegistry,
		artifactsDir: manager.getArtifactsDir?.(),
		branch: manager.getBranch(),
	};
}

/** The session journal when experimental context management may use it, else why not. */
function resolveExperimentalContextSession(session: ToolSession): ExperimentalContextSessionManager | string {
	if (cfgCompactionExperimentalContextManagement.get(session.settings) !== true) {
		return "Experimental context management is disabled.";
	}
	if (session.isDisposed?.()) {
		return "Experimental context management is unavailable because this session is disposed.";
	}
	const manager = session.sessionManager;
	const ownerId = session.getSessionId?.();
	if (!manager || !ownerId || manager.getSessionId?.() !== ownerId) {
		return "Experimental context management is unavailable for this session.";
	}
	return manager;
}

/**
 * Resolves the live session journal only when experimental context management is enabled and owned
 * by this ToolSession; the identity check keeps advisor tools out of the parent agent's notebook and history.
 */
export function getExperimentalContextSession(session: ToolSession): ExperimentalContextSessionManager {
	const manager = resolveExperimentalContextSession(session);
	if (typeof manager === "string") throw new ToolError(manager);
	return manager;
}

/** Reads or replaces the current branch's durable experimental notebook. */
export class ContextNotesTool implements AgentTool<typeof contextNotesSchema, ContextNotesToolDetails> {
	readonly name = "context_notes";
	readonly approval = (args: unknown): ToolApprovalDecision =>
		args !== null && typeof args === "object" && Object.hasOwn(args, "text") ? "write" : "read";
	readonly label = "Context Notes";
	readonly description = contextNotesDescription;
	readonly parameters = contextNotesSchema;
	// Strict mode marks every property required, forcing `text: ""` (a clear) just to read.
	readonly strict = false;
	readonly loadMode = "essential" as const;
	readonly summary = "Read or replace persistent experimental context notes";

	constructor(private readonly session: ToolSession) {}

	static createIf(session: ToolSession): ContextNotesTool | null {
		return typeof resolveExperimentalContextSession(session) === "string" ? null : new ContextNotesTool(session);
	}

	async execute(
		_id: string,
		params: typeof contextNotesSchema.infer,
		signal?: AbortSignal,
	): Promise<AgentToolResult<ContextNotesToolDetails>> {
		const manager = getExperimentalContextSession(this.session);
		throwIfAborted(signal);
		if (params.text === undefined) {
			const sources = liveStateSources(this.session, manager);
			const notes = getContextNotes(sources.branch);
			const notesText = notes?.text ?? "No context notes are stored for this session branch.";
			// Read fresh and shown only: journaling it here would move the injected notebook.
			const liveState = await captureContextLiveState(sources, signal, "read");
			throwIfAborted(signal);
			if (liveState !== undefined) {
				const saved = getContextLiveState(sources.branch);
				recordContextLiveStateReadComparison(
					saved === undefined ? "uninitialized" : liveState === saved.text ? "match" : "changed",
				);
			}
			const details: ContextNotesToolDetails = notes
				? { entryId: notes.entryId, text: notes.text }
				: { entryId: undefined, text: "" };
			if (!liveState) return { content: [{ type: "text", text: notesText }], details };
			return {
				content: [{ type: "text", text: `## Live state\n${liveState}\n\n## Agent notes\n${notesText}` }],
				details: { ...details, liveState },
			};
		}

		if (typeof params.text !== "string") throw new ToolError("context_notes text must be a string.");
		const bytes = Buffer.byteLength(params.text, "utf8");
		if (bytes > MAX_CONTEXT_NOTES_BYTES) {
			throw new ToolError(
				`Context notes are ${bytes} bytes; the limit is ${MAX_CONTEXT_NOTES_BYTES} UTF-8 bytes. Shorten the notebook and use history://current/full to recover raw detail.`,
			);
		}

		const ownerId = this.session.getSessionId?.();
		const navigationRevision = manager.branchNavigationRevision;
		if (navigationRevision === undefined) {
			throw new ToolError("Saving experimental context notes requires a journal that tracks branch navigation.");
		}
		const branchLeafId = manager.getBranch().at(-1)?.id;
		const [liveState] = await Promise.all([
			captureContextLiveState(liveStateSources(this.session, manager), signal, "save"),
			manager.ensureOnDisk(),
		]);
		throwIfAborted(signal);
		// Re-resolving also rejects a disposed session or a journal that changed owner while saving.
		if (
			getExperimentalContextSession(this.session) !== manager ||
			this.session.getSessionId?.() !== ownerId ||
			manager.branchNavigationRevision !== navigationRevision ||
			(branchLeafId !== undefined && !manager.getBranch().some(entry => entry.id === branchLeafId))
		) {
			throw new ToolError("Experimental context notes were not saved because the session branch changed.");
		}

		const data: ContextNotesEntry = { version: 1, text: params.text };
		const entryId = manager.appendCustomEntry(CONTEXT_NOTES_ENTRY_TYPE, data);
		// The notebook moves to this save, so its live state refreshes at no extra cache cost.
		if (liveState !== undefined) recordContextLiveState(manager, liveState);
		await manager.flush();
		return {
			content: [{ type: "text", text: "Context notes saved." }],
			details: liveState ? { entryId, text: params.text, bytes, liveState } : { entryId, text: params.text, bytes },
		};
	}
}

/** Requests a fresh context window; the owning lifecycle consumes this turn-local signal. */
export class NewContextTool implements AgentTool<typeof newContextSchema, { requested: true }> {
	readonly name = "new_context";
	readonly approval = "write" as const;
	readonly label = "New Context";
	readonly description = newContextDescription;
	readonly parameters = newContextSchema;
	readonly strict = true;
	readonly loadMode = "essential" as const;
	readonly summary = "Request a fresh context window";

	constructor(private readonly session: ToolSession) {}

	static createIf(session: ToolSession): NewContextTool | null {
		return typeof resolveExperimentalContextSession(session) === "string" ? null : new NewContextTool(session);
	}

	async execute(_id: string, _params: unknown, signal?: AbortSignal): Promise<AgentToolResult<{ requested: true }>> {
		getExperimentalContextSession(this.session);
		throwIfAborted(signal);
		return {
			content: [{ type: "text", text: "New context window requested." }],
			details: { requested: true },
		};
	}
}
