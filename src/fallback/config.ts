import { BUILT_IN_COOLDOWN_POLICY, DEFAULT_STATUS_REFRESH_MS, MAX_STATUS_REFRESH_MS } from "./cooldown.ts";
import { isModelRef, isRecord, splitModelRef } from "./refs.ts";
import type {
	AliasConfig,
	AliasExpansionWarning,
	AliasPolicy,
	AliasPolicyInput,
	AliasSettingWarning,
	AttemptTimeouts,
	CooldownPolicy,
} from "./types.ts";

export const BUILT_IN_POLICY: AliasPolicy = { cooldown: BUILT_IN_COOLDOWN_POLICY };

const POLICY_KEYS = ["timeouts", "cooldown", "streamThinkingBeforeCommit", "maxRetriesAfterCommit"] as const;

export function parseAliasConfig(value: unknown): AliasConfig {
	if (!isRecord(value)) throw new Error("expected a JSON object");

	const settings = parseSettings(value.$settings);
	const defaults = resolvePolicy("$defaults", BUILT_IN_POLICY, parseDefaultsPolicy(value.$defaults));
	const aliases = new Map<string, readonly string[]>();
	const rolePolicies = new Map<string, AliasPolicy>();
	for (const [role, configuredTargets] of Object.entries(value)) {
		if (role.startsWith("$")) continue;
		const config = parseRoleConfig(role, configuredTargets);
		aliases.set(role, config.targets);
		rolePolicies.set(role, resolvePolicy(role, defaults, config.policy));
	}
	const expanded = expandNestedAliases(aliases);
	return {
		aliases: expanded.aliases,
		statusRefreshMs: settings.statusRefreshMs,
		cooldownScope: settings.cooldownScope,
		policyFor(role) {
			return rolePolicies.get(role) ?? defaults;
		},
		warnings: expanded.warnings,
		settingWarnings: settings.warnings,
	};
}

function resolvePolicy(role: string, base: AliasPolicy, overrides: AliasPolicyInput): AliasPolicy {
	const timeouts = mergeTimeouts(base.timeouts, overrides.timeouts);
	const cooldown = { ...base.cooldown, ...overrides.cooldown };
	if (cooldown.baseMs > cooldown.capMs) {
		// A lone lower cap deliberately shortens its inherited base.
		if (overrides.cooldown?.baseMs !== undefined) {
			throw new Error(`invalid mapping for "${role}": cooldown baseMs exceeds capMs`);
		}
		cooldown.baseMs = cooldown.capMs;
	}
	const streamThinkingBeforeCommit = overrides.streamThinkingBeforeCommit ?? base.streamThinkingBeforeCommit;
	const maxRetriesAfterCommit = overrides.maxRetriesAfterCommit ?? base.maxRetriesAfterCommit;
	return {
		...(streamThinkingBeforeCommit === undefined ? {} : { streamThinkingBeforeCommit }),
		...(maxRetriesAfterCommit === undefined ? {} : { maxRetriesAfterCommit }),
		...(timeouts ? { timeouts } : {}),
		cooldown,
	};
}

function parseDefaultsPolicy(value: unknown): AliasPolicyInput {
	if (value === undefined) return {};
	const validKeys = new Set([...POLICY_KEYS, "cooldownResetSuccesses"]);
	if (!isRecord(value) || Object.keys(value).some((key) => !validKeys.has(key))) {
		throw new Error('invalid mapping for "$defaults"');
	}
	const policy = parsePolicyFields("$defaults", value);
	if (value.cooldownResetSuccesses === undefined) return policy;
	if (policy.cooldown?.resetSuccesses !== undefined) {
		throw new Error('invalid mapping for "$defaults": set cooldown.resetSuccesses or cooldownResetSuccesses, not both');
	}
	return {
		...policy,
		cooldown: { ...policy.cooldown, resetSuccesses: parseResetSuccesses("$defaults", value.cooldownResetSuccesses) },
	};
}

function parseSettings(value: unknown): Pick<AliasConfig, "statusRefreshMs" | "cooldownScope"> & {
	warnings: AliasSettingWarning[];
} {
	const warnings: AliasSettingWarning[] = [];
	const settings = isRecord(value) ? value : {};
	const unknownKeys = Object.keys(settings).filter((key) => key !== "statusRefreshMs" && key !== "cooldownScope");
	if (value !== undefined && !isRecord(value)) warnRefresh("$settings", "expected an object");
	if (unknownKeys.length > 0) warnings.push({ setting: "$settings", reason: `unknown setting(s): ${unknownKeys.join(", ")}` });

	let statusRefreshMs = DEFAULT_STATUS_REFRESH_MS;
	const refresh = settings.statusRefreshMs;
	if (refresh !== undefined) {
		if (typeof refresh === "number" && Number.isSafeInteger(refresh) && refresh > 0 && refresh <= MAX_STATUS_REFRESH_MS) {
			statusRefreshMs = refresh;
		} else {
			warnRefresh("$settings.statusRefreshMs", `expected an integer from 1 to ${MAX_STATUS_REFRESH_MS}`);
		}
	}

	const scope = settings.cooldownScope;
	if (scope !== undefined && scope !== "shared" && scope !== "session") {
		warnings.push({ setting: "$settings.cooldownScope", reason: 'expected "shared" or "session"; using "shared"' });
	}
	return { statusRefreshMs, cooldownScope: scope === "session" ? "session" : "shared", warnings };

	function warnRefresh(setting: string, reason: string): void {
		warnings.push({ setting, reason: `${reason}; using ${DEFAULT_STATUS_REFRESH_MS}ms` });
	}
}

function parseRoleConfig(role: string, value: unknown): { targets: readonly string[]; policy: AliasPolicyInput } {
	if (!role) throw new Error('invalid mapping for ""');
	if (!isRecord(value)) return { targets: normalizeTargets(role, value), policy: {} };
	const validKeys = new Set([...POLICY_KEYS, "targets"]);
	if (Object.keys(value).some((key) => !validKeys.has(key)) || !("targets" in value)) {
		throw new Error(`invalid mapping for "${role}"`);
	}
	return { targets: normalizeTargets(role, value.targets), policy: parsePolicyFields(role, value) };
}

function parsePolicyFields(role: string, value: Record<string, unknown>): AliasPolicyInput {
	return {
		...parseStreamThinking(role, value.streamThinkingBeforeCommit),
		...parseMaxRetries(role, value.maxRetriesAfterCommit),
		timeouts: parseTimeouts(role, value.timeouts),
		cooldown: parseCooldown(role, value.cooldown),
	};
}

function parseStreamThinking(role: string, value: unknown): Pick<AliasPolicyInput, "streamThinkingBeforeCommit"> {
	if (value === undefined) return {};
	if (typeof value !== "boolean") {
		throw new Error(`invalid mapping for "${role}": streamThinkingBeforeCommit must be a boolean`);
	}
	return { streamThinkingBeforeCommit: value };
}

function parseMaxRetries(role: string, value: unknown): Pick<AliasPolicyInput, "maxRetriesAfterCommit"> {
	if (value === undefined) return {};
	if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
		throw new Error(`invalid mapping for "${role}": maxRetriesAfterCommit must be a non-negative integer`);
	}
	return { maxRetriesAfterCommit: value };
}

function parseCooldown(role: string, value: unknown): Partial<CooldownPolicy> | undefined {
	if (value === undefined) return undefined;
	const validKeys = new Set(["baseMs", "capMs", "resetSuccesses"]);
	if (!isRecord(value) || Object.keys(value).some((key) => !validKeys.has(key))) {
		throw new Error(`invalid mapping for "${role}"`);
	}
	const cooldown: Partial<CooldownPolicy> = {};
	for (const key of ["baseMs", "capMs"] as const) {
		const delayMs = value[key];
		if (delayMs === undefined) continue;
		if (typeof delayMs !== "number" || !Number.isFinite(delayMs) || delayMs <= 0) {
			throw new Error(`invalid mapping for "${role}"`);
		}
		cooldown[key] = delayMs;
	}
	if (value.resetSuccesses !== undefined) {
		cooldown.resetSuccesses = parseResetSuccesses(role, value.resetSuccesses);
	}
	return cooldown;
}

function parseResetSuccesses(role: string, value: unknown): number {
	if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
		throw new Error(`invalid mapping for "${role}"`);
	}
	return value;
}

function parseTimeouts(role: string, value: unknown): AttemptTimeouts | undefined {
	if (value === undefined) return undefined;
	if (!isRecord(value)) throw new Error(`invalid mapping for "${role}"`);
	const validKeys = new Set(["firstEventMs", "stallMs", "commitMs"]);
	if (Object.keys(value).some((key) => !validKeys.has(key))) throw new Error(`invalid mapping for "${role}"`);
	const timeouts: AttemptTimeouts = {};
	for (const key of validKeys) {
		const delayMs = value[key];
		if (delayMs === undefined) continue;
		if (typeof delayMs !== "number" || !Number.isFinite(delayMs) || delayMs <= 0) {
			throw new Error(`invalid mapping for "${role}"`);
		}
		Object.assign(timeouts, { [key]: delayMs });
	}
	return timeouts;
}

function mergeTimeouts(defaults: AttemptTimeouts | undefined, overrides: AttemptTimeouts | undefined): AttemptTimeouts | undefined {
	if (!defaults && !overrides) return undefined;
	return { ...defaults, ...overrides };
}

function normalizeTargets(role: string, value: unknown): readonly string[] {
	const targets = typeof value === "string" ? [value] : value;
	if (!Array.isArray(targets) || targets.length === 0 || targets.some((target) => !isModelRef(target))) {
		throw new Error(`invalid mapping for "${role}"`);
	}
	return targets;
}

interface ExpandedAliases {
	aliases: Map<string, readonly string[]>;
	warnings: readonly AliasExpansionWarning[];
}

function expandNestedAliases(aliases: Map<string, readonly string[]>): ExpandedAliases {
	const expandedAliases = new Map<string, readonly string[]>();
	// Keyed dedupe: expansions recompute per entry point and would repeat warnings.
	const warnings = new Map<string, AliasExpansionWarning>();
	for (const role of aliases.keys()) {
		expandedAliases.set(role, expandAlias(role, aliases, [], warnings));
	}
	return { aliases: expandedAliases, warnings: [...warnings.values()] };
}

// Deliberately unmemoized so each top-level role preserves its own traversal order.
function expandAlias(
	role: string,
	aliases: Map<string, readonly string[]>,
	path: readonly string[],
	warnings: Map<string, AliasExpansionWarning>,
): readonly string[] {
	const expandedTargets: string[] = [];
	const seenTargets = new Set<string>();
	for (const target of aliases.get(role)!) {
		const [providerId, nestedRole] = splitModelRef(target);
		if (providerId !== "alias") {
			appendUnique(expandedTargets, seenTargets, target);
			continue;
		}
		if (nestedRole === role || path.includes(nestedRole)) continue;
		if (!aliases.has(nestedRole)) {
			recordWarning(warnings, { role, target, reason: `unknown alias target "alias/${nestedRole}"` });
			continue;
		}
		for (const nestedTarget of expandAlias(nestedRole, aliases, [...path, role], warnings)) {
			appendUnique(expandedTargets, seenTargets, nestedTarget);
		}
	}
	return expandedTargets;
}

function recordWarning(warnings: Map<string, AliasExpansionWarning>, warning: AliasExpansionWarning): void {
	warnings.set(`${warning.role}\u0000${warning.target}\u0000${warning.reason}`, warning);
}

function appendUnique(targets: string[], seenTargets: Set<string>, target: string): void {
	if (seenTargets.has(target)) return;
	seenTargets.add(target);
	targets.push(target);
}
