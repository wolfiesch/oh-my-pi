/**
 * Keeps automatic side requests (titles, subagent progress probes, idle recaps, composer predictions)
 * off the Antigravity conversation. Both Antigravity providers reach the same Google account and keep
 * one request envelope per conversation (session id, trajectory id, step counter, previous execution
 * id); a side request that reuses it while the main turn streams moves the step counter, and the next
 * real request then points at a reply that is not in its history. Google's own client never does that.
 */
import type { Model } from "@oh-my-pi/pi-ai";
import { concreteThinkingLevel } from "../thinking/levels";
import type { ModelRegistry } from "../config/model-registry";
import { resolveRoleSelection } from "../config/model-resolver";
import { roleCandidatePool } from "../config/model-roles";
import type { Settings } from "../config/settings";
import type { EphemeralTurnOptions } from "./agent-session-types";

/** Whether `provider` is one of the Antigravity routes (`google-antigravity`, `antigravity-cli`). */
export function isAntigravityProvider(provider: string | undefined): boolean {
	return provider === "google-antigravity" || provider === "antigravity-cli";
}

/** The model, with its thinking level, a side request runs on instead of the session's. */
export type SideRequestModelOverride = NonNullable<EphemeralTurnOptions["modelOverride"]>;

/** The session surface {@link resolveSideRequestModel} reads. */
export interface SideRequestSession {
	readonly model: Model | undefined;
	readonly settings: Settings;
	readonly modelRegistry: ModelRegistry;
}

/**
 * Pick the model an automatic side request of `session` runs on.
 *
 * - `undefined`: the session model is not Antigravity; run the request as usual.
 * - `null`: the session is Antigravity and the `smol` role is unset, unavailable, or Antigravity
 *   too; skip the request.
 * - an override: the session is Antigravity; pass it as `runEphemeralTurn`'s `modelOverride` so the
 *   request uses the `smol` model's own credentials and thinking level.
 */
export function resolveSideRequestModel(session: SideRequestSession): SideRequestModelOverride | null | undefined {
	if (!isAntigravityProvider(session.model?.provider)) return undefined;
	const smol = resolveRoleSelection(
		["smol"],
		session.settings,
		roleCandidatePool("smol", session.settings, session.modelRegistry),
	);
	if (!smol || isAntigravityProvider(smol.model.provider)) return null;
	return { model: smol.model, thinkingLevel: concreteThinkingLevel(smol.thinkingLevel) };
}
