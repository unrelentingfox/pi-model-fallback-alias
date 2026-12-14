import assert from "node:assert/strict";
import test from "node:test";
import {
	ALIAS_TARGETS_ENTRY,
	appendAliasTargetsEntry,
	appendPolicyWarningEntry,
	appendSettingWarningEntry,
	registerTranscriptRenderers,
	createAliasTargetsEntry,
	formatAliasTargetsEntry,
	formatRetryEntry,
	formatPolicyWarning,
	formatSettingWarning,
	POLICY_WARNING_ENTRY,
	SETTING_WARNING_ENTRY,
} from "../src/status/transcript.ts";

const warning = { role: "gpt", reason: "Unexpected end of JSON input" };

test("formats all flattened alias chains", () => {
	const data = createAliasTargetsEntry(new Map([
		["coder", ["provider/one", "provider/two"]],
		["empty", []],
	]));

	assert.equal(
		formatAliasTargetsEntry(data),
		"coder:\n  - provider/one\n  - provider/two\n\nempty:\n  (empty)",
	);
});

test("formats a selected flattened alias chain", () => {
	const aliases = new Map([["coder", ["provider/one"]]]);
	assert.deepEqual(createAliasTargetsEntry(aliases, "coder"), {
		role: "coder",
		chains: [{ role: "coder", targets: ["provider/one"] }],
	});
	assert.equal(formatAliasTargetsEntry(createAliasTargetsEntry(aliases, "missing")), 'Unknown alias "missing"');
});

test("appends flattened chains as a durable custom entry", () => {
	const entries: Array<{ type: string; data: unknown }> = [];
	const data = createAliasTargetsEntry(new Map([["coder", ["provider/one"]]]));
	appendAliasTargetsEntry(
		{ appendEntry: (type: string, entryData: unknown) => entries.push({ type, data: entryData }) } as never,
		data,
	);

	assert.deepEqual(entries, [{ type: ALIAS_TARGETS_ENTRY, data }]);
});

test("formats a durable policy warning without config values", () => {
	assert.equal(
		formatPolicyWarning(warning),
		'Alias "gpt" is using its last valid policy because the current config could not load: Unexpected end of JSON input',
	);
});

test("appends the policy warning as a durable custom entry", () => {
	const entries: Array<{ type: string; data: unknown }> = [];
	const events: string[] = [];
	appendPolicyWarningEntry(
		{ appendEntry: (type: string, data: unknown) => entries.push({ type, data }) } as never,
		warning,
		{ log: (event) => events.push(event) },
	);

	assert.deepEqual(entries, [{ type: POLICY_WARNING_ENTRY, data: warning }]);
	assert.deepEqual(events, []);
});

test("formats and appends a durable setting warning", () => {
	const settingWarning = {
		setting: "$settings.statusRefreshMs",
		reason: "expected an integer from 1 to 60000; using 2000ms",
	};
	const entries: Array<{ type: string; data: unknown }> = [];
	assert.equal(
		formatSettingWarning(settingWarning),
		"Invalid $settings.statusRefreshMs: expected an integer from 1 to 60000; using 2000ms",
	);
	appendSettingWarningEntry(
		{ appendEntry: (type: string, data: unknown) => entries.push({ type, data }) } as never,
		settingWarning,
		{ log: () => undefined },
	);
	assert.deepEqual(entries, [{ type: SETTING_WARNING_ENTRY, data: settingWarning }]);
});

test("renders expanded latency and failover entries", () => {
	const renderers = new Map<string, any>();
	registerTranscriptRenderers({ registerEntryRenderer(type: string, renderer: any) { renderers.set(type, renderer); } } as never);
	const theme = { fg: (_c: string, text: string) => text, bg: (_c: string, text: string) => text };
	const report = { samples: [], legacyTimeouts: [], targetSummaries: [], roleSummaries: [], suggestedRoles: {} };
	renderers.get("model-alias-latency-report")({ data: { report }, }, { expanded: true }, theme);
	renderers.get("model-alias-failover")({ data: { role: "r", failedTarget: "p/m", reason: undefined, cooldownMs: 1, failCount: 1, timestamp: 1 } }, { expanded: true }, theme);
	for (const type of ["model-alias-config-warning", "model-alias-setting-warning", "model-alias-policy-warning"]) {
		renderers.get(type)({ data: {} }, { expanded: false }, theme);
	}
	renderers.get("model-alias-setting-warning")({ data: { setting: "s" } }, { expanded: false }, theme);
	renderers.get("model-alias-policy-warning")({ data: { role: "r" } }, { expanded: false }, theme);
});

test("logs append failures without interrupting policy fallback", () => {
	const events: string[] = [];
	appendPolicyWarningEntry(
		{ appendEntry: () => { throw new Error("entry store unavailable"); } } as never,
		warning,
		{ log: (event) => events.push(event) },
	);

	assert.deepEqual(events, ["append-entry-error"]);
});

test("renders the retry indicator with its role and target", () => {
	const theme = { fg: (_c: string, text: string) => text, bg: (_c: string, text: string) => text };
	assert.equal(formatRetryEntry({ role: "coder", target: "provider/fallback" }), 'alias "coder": retrying the request on provider/fallback');
	assert.equal(formatRetryEntry({}), 'alias "unknown": retrying the request on the next target');
	const renderers = new Map<string, any>();
	registerTranscriptRenderers({ registerEntryRenderer(type: string, renderer: any) { renderers.set(type, renderer); } } as never);
	const line = renderers.get("model-alias-retry")({ data: { role: "coder", target: "provider/fallback" } }, { expanded: false }, theme);
	assert.match(line.render(120).join(""), /retrying the request on provider\/fallback/);
	renderers.get("model-alias-retry")({ data: undefined }, { expanded: false }, theme);
});
