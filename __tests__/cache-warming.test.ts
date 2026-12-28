import assert from "node:assert/strict";
import test from "node:test";
import type { Api, Model, SimpleStreamOptions } from "@earendil-works/pi-ai";
import { aliasModel } from "../src/alias/alias-model.ts";
import { cacheWarmingDecision, type CacheWarmingChecks, type CacheWarmingSession } from "../src/alias/cache-warming.ts";

const warmable: CacheWarmingChecks = { isCacheWarmingReplayable: () => true, getPromptCacheTtlMs: () => 300_000 };

test("stops warming when Pi's check rejects the active target", () => {
	const options = { reasoning: "high" } as SimpleStreamOptions;
	const checked: Array<[string, SimpleStreamOptions | undefined]> = [];
	const decision = cacheWarmingDecision("coder", sessionWith({ coder: "p/a" }, options), {
		...warmable,
		isCacheWarmingReplayable: (model, requestOptions) => {
			checked.push([model.id, requestOptions]);
			return false;
		},
	});
	assert.deepEqual(decision, { action: "stop" });
	assert.deepEqual(checked, [["a", options]]);
});

test("stops warming when the active target has no cache lifetime", () => {
	const checks = { ...warmable, getPromptCacheTtlMs: () => undefined };
	assert.deepEqual(cacheWarmingDecision("coder", sessionWith({ coder: "p/a" }), checks), { action: "stop" });
});

test("keeps Pi's decision when the active target can be warmed", () => {
	assert.equal(cacheWarmingDecision("coder", sessionWith({ coder: "p/a" }), warmable), undefined);
});

test("keeps Pi's decision when Pi no longer exports a check", () => {
	const session = sessionWith({ coder: "p/a" });
	assert.equal(cacheWarmingDecision("coder", session, {}), undefined);
	assert.equal(cacheWarmingDecision("coder", session, { isCacheWarmingReplayable: () => false }), undefined);
});

test("keeps Pi's decision without a resolvable active target", () => {
	const reject = { ...warmable, isCacheWarmingReplayable: () => false };
	assert.equal(cacheWarmingDecision("other", sessionWith({ coder: "p/a" }), reject), undefined);
	assert.equal(cacheWarmingDecision("coder", sessionWith({ coder: "missing/model" }), reject), undefined);
	assert.equal(cacheWarmingDecision("coder", { ...sessionWith({ coder: "p/a" }), registry: undefined }, reject), undefined);
	assert.equal(cacheWarmingDecision("coder", sessionWith({ coder: "alias/coder" }), reject), undefined);
});

test("uses Pi's own checks by default", () => {
	const cached = { api: "anthropic-messages", promptCache: { short: 300 } } as Partial<Model<Api>>;
	const session = sessionWith({ coder: "p/a" }, { reasoning: "high" } as SimpleStreamOptions, cached);
	assert.deepEqual(cacheWarmingDecision("coder", session), { action: "stop" });
	session.lastRequestOptions?.set("coder", undefined);
	assert.equal(cacheWarmingDecision("coder", session), undefined);
});

function sessionWith(
	activeTargets: Record<string, string>,
	options?: SimpleStreamOptions,
	overrides: Partial<Model<Api>> = {},
): CacheWarmingSession {
	const registry = {
		find: (providerId: string, modelId: string) => {
			return `${providerId}/${modelId}` === "p/a" ? { ...aliasModel(modelId, providerId), ...overrides } : undefined;
		},
		getProvider: (providerId: string) => ({ id: providerId }),
	};
	return {
		registry: registry as never,
		activeTargets: new Map(Object.entries(activeTargets)),
		lastRequestOptions: new Map([[Object.keys(activeTargets)[0], options]]),
	};
}
