import assert from "node:assert/strict";
import test from "node:test";
import type { Api, Model, SimpleStreamOptions } from "@earendil-works/pi-ai";
import { aliasModel } from "../src/alias/alias-model.ts";
import { cacheWarmingDecision, type CacheWarmingSession } from "../src/alias/cache-warming.ts";

test("stops warming when Pi's check rejects the active target", () => {
	const options = { reasoning: "high" } as SimpleStreamOptions;
	const checked: Array<[string, SimpleStreamOptions | undefined]> = [];
	const decision = cacheWarmingDecision("coder", sessionWith("p/a", options), (model, requestOptions) => {
		checked.push([model.id, requestOptions]);
		return false;
	});
	assert.deepEqual(decision, { action: "stop" });
	assert.deepEqual(checked, [["a", options]]);
});

test("keeps Pi's decision when the active target can be replayed", () => {
	assert.equal(cacheWarmingDecision("coder", sessionWith("p/a"), () => true), undefined);
});

test("keeps Pi's decision when Pi no longer exports the check", () => {
	assert.equal(cacheWarmingDecision("coder", sessionWith("p/a"), undefined), undefined);
});

test("keeps Pi's decision without a resolvable active target", () => {
	const reject = () => false;
	assert.equal(cacheWarmingDecision("other", sessionWith("p/a"), reject), undefined);
	assert.equal(cacheWarmingDecision("coder", sessionWith("missing/model"), reject), undefined);
	assert.equal(cacheWarmingDecision("coder", { ...sessionWith("p/a"), registry: undefined }, reject), undefined);
});

test("uses Pi's own replay check by default", () => {
	const budgetThinking = { api: "anthropic-messages" } as Partial<Model<Api>>;
	const session = sessionWith("p/a", { reasoning: "high" } as SimpleStreamOptions, budgetThinking);
	assert.deepEqual(cacheWarmingDecision("coder", session), { action: "stop" });
	session.lastRequestOptions?.set("coder", undefined);
	assert.equal(cacheWarmingDecision("coder", session), undefined);
});

function sessionWith(targetRef: string, options?: SimpleStreamOptions, overrides: Partial<Model<Api>> = {}): CacheWarmingSession {
	const registry = {
		find: (providerId: string, modelId: string) =>
			`${providerId}/${modelId}` === "p/a" ? { ...aliasModel(modelId, providerId), ...overrides } : undefined,
		getProvider: (providerId: string) => ({ id: providerId }),
	};
	return {
		registry: registry as never,
		activeTargets: new Map([["coder", targetRef]]),
		lastRequestOptions: new Map([["coder", options]]),
	};
}
