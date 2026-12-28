import * as piAi from "@earendil-works/pi-ai";
import type { Api, Model, SimpleStreamOptions } from "@earendil-works/pi-ai";
import type { CacheWarmingDecisionEventResult, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { resolveTargetReference } from "../fallback/index.ts";

export type CacheWarmingChecks = Partial<Pick<typeof piAi, "isCacheWarmingReplayable" | "getPromptCacheTtlMs">>;

export interface CacheWarmingSession {
	registry: ExtensionContext["modelRegistry"] | undefined;
	activeTargets: Map<string, string>;
	lastRequestOptions?: Map<string, SimpleStreamOptions | undefined>;
}

// Pi checks the alias, whose api and lifetime hide the target's, so ask Pi again about the target.
// These checks are not documented API: without them, keep Pi's decision.
export function cacheWarmingDecision(
	aliasId: string,
	session: CacheWarmingSession,
	checks: CacheWarmingChecks = piAi as CacheWarmingChecks,
): CacheWarmingDecisionEventResult | undefined {
	const { isCacheWarmingReplayable, getPromptCacheTtlMs } = checks;
	const target = activeTargetModel(aliasId, session);
	if (!target || typeof isCacheWarmingReplayable !== "function" || typeof getPromptCacheTtlMs !== "function") return undefined;
	const options = session.lastRequestOptions?.get(aliasId);
	const warmable = isCacheWarmingReplayable(target, options) && getPromptCacheTtlMs(target, options) !== undefined;
	return warmable ? undefined : { action: "stop" };
}

function activeTargetModel(aliasId: string, session: CacheWarmingSession): Model<Api> | undefined {
	const targetRef = session.activeTargets.get(aliasId);
	if (!targetRef || !session.registry) return undefined;
	try {
		return resolveTargetReference(aliasId, targetRef, session.registry).model;
	} catch {
		return undefined;
	}
}
