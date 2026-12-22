import * as piAi from "@earendil-works/pi-ai";
import type { Api, Model, SimpleStreamOptions } from "@earendil-works/pi-ai";
import type { CacheWarmingDecisionEventResult, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { resolveTargetReference } from "../fallback/index.ts";

type ReplayCheck = (model: Model<Api>, options: SimpleStreamOptions | undefined) => boolean;

export interface CacheWarmingSession {
	registry: ExtensionContext["modelRegistry"] | undefined;
	activeTargets: Map<string, string>;
	lastRequestOptions?: Map<string, SimpleStreamOptions | undefined>;
}

// Pi checks replay safety on the alias, whose api hides the target's, so ask Pi again about the target.
// The check is not documented API: without it, keep Pi's decision.
export function cacheWarmingDecision(
	aliasId: string,
	session: CacheWarmingSession,
	isReplayable: ReplayCheck | undefined = (piAi as Partial<typeof piAi>).isCacheWarmingReplayable,
): CacheWarmingDecisionEventResult | undefined {
	const target = activeTargetModel(aliasId, session);
	if (!target || typeof isReplayable !== "function") return undefined;
	return isReplayable(target, session.lastRequestOptions?.get(aliasId)) ? undefined : { action: "stop" };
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
