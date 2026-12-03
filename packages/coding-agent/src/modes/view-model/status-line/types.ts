import type { Model } from "@oh-my-pi/pi-ai";
import type { SessionState } from "@oh-my-pi/pi-wire";
import type {
	ContextLineMode,
	StatusLinePreset,
	StatusLineSegmentId,
	StatusLineSeparatorStyle,
} from "../../../config/status-line-schema";

/** Context-window occupancy shown by the status line and exposed to extensions. */
export interface ContextUsage {
	/** Estimated context tokens. */
	tokens: number;
	contextWindow: number;
	/** Context usage as percentage of context window. */
	percent: number;
}

/** Debounced footer snapshot a collab host broadcasts to guests. */
export type CollabSessionState = SessionState & {
	/**
	 * Host model (full catalog object). Guests apply it to their replica
	 * agent state so model display and context-window math are native.
	 */
	model?: Model;
	/** Host status-line context numbers (guest system prompt/tools differ, so local estimates drift). */
	contextUsage?: ContextUsage;
};

/** Collab session indicator + (guest-only) host-state override for segments. */
export interface CollabStatus {
	role: "host" | "guest";
	participantCount: number;
	/** Guest only: host footer snapshot that overrides locally computed values. */
	stateOverride?: CollabSessionState | null;
}

export interface StatusLineSegmentOptions {
	pi?: { showProfile?: boolean };
	model?: {
		showThinkingLevel?: boolean;
		showProvider?: boolean;
		display?: "name" | "id" | "full";
		maxLength?: number;
	};
	path?: { abbreviate?: boolean; maxLength?: number; stripWorkPrefix?: boolean };
	git?: { showBranch?: boolean; showStaged?: boolean; showUnstaged?: boolean; showUntracked?: boolean };
	time?: { format?: "12h" | "24h"; showSeconds?: boolean };
	usage?: StatusLineUsageOptions;
}

/** `statusLine.segmentOptions.usage`. */
export interface StatusLineUsageOptions {
	/** `false` drops the saved-reset badge (`✦ 2 exp 12d 5h`), keeping the quota windows or meters. */
	showResetCredits?: boolean;
	/** `active` (default): the current account's windows; `accounts`: a meter per logged-in account. */
	layout?: "active" | "accounts";
	/** Providers the `accounts` layout shows, in order. Default: the active model's provider. */
	providers?: string[];
	/** Per-account meter in the `accounts` layout. Default `blocks`. */
	bar?: "blocks" | "spark" | "none";
	/** Reset countdown after each meter: `all` (default), `spent` (exhausted accounts only), or `none`. */
	countdown?: "all" | "spent" | "none";
	/** Saved-reset credits in the `accounts` layout: `expiring` (default) shows them only when some expire within 7 days. */
	resets?: "always" | "expiring" | "never";
	/** Display names keyed by provider id, account email, or account id. */
	labels?: Record<string, string>;
}

export interface StatusLineSettings {
	preset?: StatusLinePreset;
	leftSegments?: StatusLineSegmentId[];
	rightSegments?: StatusLineSegmentId[];
	/** Optional second status row rendered directly above the editor. */
	secondaryLeftSegments?: StatusLineSegmentId[];
	secondaryRightSegments?: StatusLineSegmentId[];
	separator?: StatusLineSeparatorStyle;
	segmentOptions?: StatusLineSegmentOptions;
	showHookStatus?: boolean;
	sessionAccent?: boolean;
	/** Drop the theme's `statusLineBg` fill and powerline caps so the bar
	 *  inherits the terminal's default background. */
	transparent?: boolean;
	/** Replace the model-segment icon with the thinking-level glyph and drop the
	 *  " · <level>" suffix, so the thinking level reads as a single compact icon. */
	compactThinkingLevel?: boolean;
	/** How the gap line between the left and right groups reacts to context
	 *  usage. `embedded` moves configured context segments into the annotated
	 *  gauge as percentage and window labels. Box composer only. */
	contextLine?: ContextLineMode;
}

/** How close an account's saved resets are to expiring, when it is worth a warning. */
export interface StatusResetExpiry {
	/** `soon`: within 7 days; `imminent`: within 24 hours. */
	tier: "soon" | "imminent";
	count: number;
	/** Expiry of the reset the warning is about (epoch ms); it can be later than the soonest banked one. */
	expiresAtMs: number;
}

// ═══════════════════════════════════════════════════════════════════════════
// Preset Definition
// ═══════════════════════════════════════════════════════════════════════════

export interface PresetDef {
	leftSegments: StatusLineSegmentId[];
	rightSegments: StatusLineSegmentId[];
	separator: StatusLineSeparatorStyle;
	segmentOptions?: StatusLineSegmentOptions;
}
