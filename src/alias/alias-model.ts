import type { Api, Model } from "@earendil-works/pi-ai";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { ALIAS_API_ID } from "./api-registration.ts";
import {
	describeFailure,
	resolveFirstTarget,
	resolveTargetReference,
	type AliasMap,
} from "../fallback/index.ts";

const PLACEHOLDER_CONTEXT_WINDOW = 1_000_000;
const PLACEHOLDER_MAX_TOKENS = 262_144;
const PROMPT_CACHE_TIERS = ["short", "long"] as const;

type PromptCache = { short?: number; long?: number };

export const ZERO_COST = Object.freeze({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });

type Registry = ExtensionContext["modelRegistry"];

export function aliasModel(id: string, providerId: string): Model<Api> {
	return {
		id,
		name: id,
		api: ALIAS_API_ID,
		provider: providerId,
		baseUrl: "https://pi-model-alias.invalid",
		reasoning: true,
		input: ["text", "image"],
		cost: ZERO_COST,
		contextWindow: PLACEHOLDER_CONTEXT_WINDOW,
		maxTokens: PLACEHOLDER_MAX_TOKENS,
	};
}

export function initializeAliasMetadata(aliases: AliasMap, aliasModels: Model<Api>[], registry: Registry): void {
	for (const aliasModel of aliasModels) {
		try {
			const targets = targetsFor(aliasModel, aliases);
			const target = resolveFirstTarget(aliasModel.id, targets, registry);
			mirrorTargetMetadata(aliasModel, aliasModels, target.model);
			mirrorPromptCache(aliasModel, aliasModels, targets, registry);
		} catch (error) {
			console.warn(
				`[pi-model-alias] Metadata initialization failed; will retry at stream time: ${describeFailure(error)}`,
			);
		}
	}
}

export function targetsFor(aliasModel: Model<Api>, aliases: AliasMap): readonly string[] {
	const targets = aliases.get(aliasModel.id);
	if (!targets) throw new Error(`Unknown model alias "${aliasModel.id}"`);
	return targets;
}

export function mirrorTargetMetadata(aliasModel: Model<Api>, aliasModels: Model<Api>[], targetModel: Model<Api>): void {
	// Concurrent requests use last-writer-wins display metadata; streamed usage remains target-specific.
	for (const model of aliasCopies(aliasModel, aliasModels)) {
		model.contextWindow = targetModel.contextWindow;
		model.cost = targetModel.cost;
		model.maxTokens = targetModel.maxTokens;
		model.reasoning = targetModel.reasoning;
		model.input = targetModel.input;
		model.thinkingLevelMap = targetModel.thinkingLevelMap;
	}
}

export function mirrorPromptCache(
	aliasModel: Model<Api>,
	aliasModels: Model<Api>[],
	targets: readonly string[],
	registry: Registry,
): void {
	const promptCache = minimumPromptCache(aliasModel.id, targets, registry);
	for (const model of aliasCopies(aliasModel, aliasModels)) Object.assign(model, { promptCache });
}

// Any cached target can serve a warm after a fallback, so use the shortest lifetime among targets that declare one.
// The warming decision stops warming while the active target declares none.
export function minimumPromptCache(aliasId: string, targets: readonly string[], registry: Registry): PromptCache | undefined {
	const caches = targets.map((targetRef) => targetPromptCache(aliasId, targetRef, registry));
	const promptCache: PromptCache = {};
	for (const tier of PROMPT_CACHE_TIERS) {
		const lifetimes = caches.map((cache) => cache?.[tier]).filter((seconds): seconds is number => seconds !== undefined);
		if (lifetimes.length > 0) promptCache[tier] = Math.min(...lifetimes);
	}
	return Object.keys(promptCache).length > 0 ? promptCache : undefined;
}

function targetPromptCache(aliasId: string, targetRef: string, registry: Registry): PromptCache | undefined {
	try {
		const { model } = resolveTargetReference(aliasId, targetRef, registry);
		return (model as { promptCache?: PromptCache }).promptCache;
	} catch {
		return undefined;
	}
}

function aliasCopies(aliasModel: Model<Api>, aliasModels: Model<Api>[]): Set<Model<Api>> {
	const registeredModel = aliasModels.find((model) => model.id === aliasModel.id);
	return new Set([aliasModel, registeredModel].filter((item): item is Model<Api> => item !== undefined));
}
