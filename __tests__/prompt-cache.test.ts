import assert from "node:assert/strict";
import test from "node:test";
import { aliasModel, initializeAliasMetadata, minimumPromptCache, mirrorPromptCache } from "../src/alias/alias-model.ts";

type PromptCache = { short?: number; long?: number };

test("uses the shortest lifetime of each tier across all targets", () => {
	const registry = registryOf({ "p/a": { short: 300, long: 3600 }, "p/b": { short: 600, long: 1800 } });
	assert.deepEqual(minimumPromptCache("coder", ["p/a", "p/b"], registry), { short: 300, long: 1800 });
});

test("ignores targets without a lifetime for a tier", () => {
	const registry = registryOf({ "p/a": { short: 300, long: 3600 }, "p/b": { short: 600 }, "p/c": undefined });
	assert.deepEqual(minimumPromptCache("coder", ["p/a", "p/b", "p/c", "missing/model"], registry), { short: 300, long: 3600 });
});

test("has no lifetime when no target declares one", () => {
	const registry = registryOf({ "p/b": undefined });
	assert.equal(minimumPromptCache("coder", ["p/b", "missing/model"], registry), undefined);
});

test("initializes the registered alias with the derived lifetime", () => {
	const registry = registryOf({ "p/a": { short: 300, long: 3600 }, "p/b": { short: 600, long: 1800 } });
	const model = aliasModel("coder", "alias");
	initializeAliasMetadata(new Map([["coder", ["p/a", "p/b"]]]), [model], registry);
	assert.deepEqual((model as { promptCache?: PromptCache }).promptCache, { short: 300, long: 1800 });
});

test("updates the stream copy and the registered alias from the current registry", () => {
	const registered = aliasModel("coder", "alias");
	const streamCopy = { ...registered };
	mirrorPromptCache(streamCopy, [registered], ["p/a"], registryOf({ "p/a": { short: 300 } }));
	assert.deepEqual((streamCopy as { promptCache?: PromptCache }).promptCache, { short: 300 });
	assert.deepEqual((registered as { promptCache?: PromptCache }).promptCache, { short: 300 });
});

function registryOf(caches: Record<string, PromptCache | undefined>): never {
	return {
		find: (providerId: string, modelId: string) => {
			const ref = `${providerId}/${modelId}`;
			if (!(ref in caches)) return undefined;
			return { ...aliasModel(modelId, providerId), api: "test", promptCache: caches[ref] };
		},
		getProvider: (providerId: string) => ({ id: providerId }),
	} as never;
}
