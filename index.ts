import { createProvider } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { MAP_PATH, createPolicyLoader, loadAliasConfig } from "./src/alias-config.ts";
import { aliasModel, initializeAliasMetadata } from "./src/alias/alias-model.ts";
import { createAliasStreams } from "./src/stream/alias-stream.ts";
import { registerAliasApiProvider } from "./src/alias/api-registration.ts";
import { createAliasAuth } from "./src/alias/auth-gate.ts";
import { cacheWarmingDecision } from "./src/alias/cache-warming.ts";
import { createSharedCooldownRegistry } from "./src/cooldown-store.ts";
import { createDebugLog, type DebugLog } from "./src/debug-log.ts";
import { createCooldownRegistry, describeFailure, type AliasConfig, type CooldownRegistry } from "./src/fallback/index.ts";
import { EXTENSION_LATENCY_LOG_PATH, expandLogPaths, readLatencyLog } from "./src/latency/log.ts";
import { createLatencyReport, createLatencyReportEntry } from "./src/latency/report.ts";
import { aliasSessionSlot, routeAliasStreams, type AliasSessionSlot } from "./src/session-slot.ts";
import { renderStatusTick, startSession, type AliasSession as StatusSession } from "./src/status/session-status.ts";
import {
	appendAliasTargetsEntry,
	appendConfigWarningEntry,
	appendFailoverEntry,
	appendLatencyReportEntry,
	appendPolicyWarningEntry,
	appendResetEntry,
	appendRetryEntry,
	appendSettingWarningEntry,
	createAliasTargetsEntry,
	formatConfigWarning,
	formatPolicyWarning,
	formatSettingWarning,
	registerTranscriptRenderers,
	reportFailover,
} from "./src/status/transcript.ts";

export { renderStatusTick, startSession } from "./src/status/session-status.ts";
export type { AliasSessionContext, RenderStatusTickOptions } from "./src/status/session-status.ts";

const PROVIDER_ID = "alias";
/** Hidden prompt that retries the request after a committed failure. */
export const RETRY_PROMPT = "try again";
export const RETRY_MESSAGE_TYPE = "model-alias-retry-prompt";
const DEBUG_LOG = createDebugLog();
const TARGET_COOLDOWNS = createSharedCooldownRegistry({ debugLog: DEBUG_LOG });

type Registry = ExtensionContext["modelRegistry"];
export type AliasSession = StatusSession<Registry, ExtensionContext["ui"]>;

export interface PiModelAliasDependencies {
	aliasConfig?: AliasConfig;
	debugLog?: DebugLog;
	cooldowns?: CooldownRegistry;
	timers?: import("./src/fallback/types.ts").TimerApi;
	/** Defaults to the slot shared by every copy of the extension in this process. */
	sessionSlot?: AliasSessionSlot;
}

export default function piModelAlias(pi: ExtensionAPI): void {
	installPiModelAlias(pi);
}

export function installPiModelAlias(pi: ExtensionAPI, dependencies: PiModelAliasDependencies = {}): void {
	const debugLog = dependencies.debugLog ?? DEBUG_LOG;
	const aliasConfig = dependencies.aliasConfig ?? loadAliasConfig(debugLog);
	const sessionLocal = aliasConfig.cooldownScope === "session";
	let targetCooldowns = dependencies.cooldowns ?? (sessionLocal ? createCooldownRegistry() : TARGET_COOLDOWNS);
	const { aliases } = aliasConfig;
	let pendingConfigWarnings = [...aliasConfig.warnings];
	let pendingSettingWarnings = [...aliasConfig.settingWarnings];
	let retryPending: { role: string; nextTarget: string; maxRetries: number } | undefined;
	let retriesSinceInput = 0;
	debugLog.log("extension-load", { mapPath: MAP_PATH, aliases: [...aliases.keys()] });
	if (aliases.size === 0) return;

	const sessionSlot = dependencies.sessionSlot ?? aliasSessionSlot();
	// A bound copy keeps its own registry; only a copy that never receives
	// session_start falls back to the process-wide slot (see AliasSessionSlot).
	let bound = false;
	let ownRegistry: Registry | undefined;
	let ownHasUI = false;
	const session: AliasSession = {
		get registry() {
			return bound ? ownRegistry : sessionSlot.registry;
		},
		set registry(value) {
			bound = true;
			ownRegistry = value;
		},
		ui: undefined,
		// stderr is shared by the whole process, so any bound UI keeps warnings off it.
		get hasUI() {
			return ownHasUI || sessionSlot.hasUI;
		},
		set hasUI(value) {
			ownHasUI = value;
		},
		model: undefined,
		activeTargets: new Map(),
		lastRequestOptions: new Map(),
	};
	let lastPushedText: string | undefined;
	const publishStatus = () => {
		try {
			lastPushedText = renderStatusTick({
				aliases,
				session,
				lastPushedText,
				cooldowns: targetCooldowns,
				debugLog,
			});
		} catch (error) {
			debugLog.log("ui-error", { operation: "status-tick", message: describeFailure(error) });
		}
	};
	let statusRefreshInterval: ReturnType<typeof setInterval> | undefined;
	const startStatusRefresh = () => {
		if (statusRefreshInterval) return;
		statusRefreshInterval = setInterval(publishStatus, aliasConfig.statusRefreshMs);
		statusRefreshInterval.unref?.();
	};
	const stopStatusRefresh = () => {
		if (!statusRefreshInterval) return;
		clearInterval(statusRefreshInterval);
		statusRefreshInterval = undefined;
	};

	const aliasModels = [...aliases.keys()].map((id) => aliasModel(id, PROVIDER_ID));
	const policyFor = createPolicyLoader({
		debugLog,
		initial: aliasConfig,
		onWarning(warning) {
			appendPolicyWarningEntry(pi, warning, debugLog);
			if (!session.hasUI) console.warn(`[pi-model-alias] ${formatPolicyWarning(warning)}`);
		},
	});
	const streamDefaults = { aliases, policyFor, aliasModels, debugLog, timers: dependencies.timers };
	const streams = createAliasStreams({
		...streamDefaults,
		session,
		get cooldowns() { return targetCooldowns; },
		onTargetSelected() {
			publishStatus();
		},
		onFailover(data) {
			if (data.nextTarget) session.activeTargets.set(data.role, data.nextTarget);
			if (data.maxRetriesAfterCommit && data.nextTarget) {
				retryPending = { role: data.role, nextTarget: data.nextTarget, maxRetries: data.maxRetriesAfterCommit };
			}
			reportFailover(data, session, debugLog);
			appendFailoverEntry(pi, data, debugLog);
			publishStatus();
		},
	});
	let sessionId: string | undefined;
	function forgetSessionStreams(): void {
		const routes = sessionSlot.streamsBySessionId;
		if (sessionId !== undefined && routes?.get(sessionId) === streams) routes.delete(sessionId);
		sessionId = undefined;
	}
	const detachedPolicyFor = createPolicyLoader({ debugLog, initial: aliasConfig, onWarning() {} });
	const routedStreams = routeAliasStreams((requestId) => {
		const routed = requestId === undefined ? undefined : sessionSlot.streamsBySessionId?.get(requestId);
		if (routed) return routed;
		if (!sessionLocal) return streams;
		// No known owner: keep failover available without touching any live session's state.
		return createAliasStreams({
			...streamDefaults,
			policyFor: detachedPolicyFor,
			session: { registry: session.registry, activeTargets: new Map() },
			cooldowns: createCooldownRegistry(),
			onTargetSelected() {},
			onFailover(data) { debugLog.log("failover-warn", { ...data }); },
		});
	});
	void registerAliasApiProvider(routedStreams);
	registerTranscriptRenderers(pi);

	pi.registerProvider(createProvider({
		id: PROVIDER_ID,
		name: "Model Aliases",
		// Registry consumers receive a non-secret availability gate. Streaming
		// drops it and resolves the selected target's real auth.
		auth: createAliasAuth(MAP_PATH),
		models: aliasModels,
		api: routedStreams,
	}));

	pi.on("session_start", (_event, ctx) => {
		forgetSessionStreams();
		if (sessionLocal) {
			targetCooldowns = dependencies.cooldowns ?? createCooldownRegistry();
			session.activeTargets.clear();
		}
		sessionId = ctx.sessionManager?.getSessionId();
		if (sessionId !== undefined) (sessionSlot.streamsBySessionId ??= new Map()).set(sessionId, streams);
		session.model = ctx.model;
		// Publish for unbound copies. A headless session must not replace the
		// registry of an interactive session that is already bound.
		if (ctx.hasUI || !sessionSlot.hasUI) sessionSlot.registry = ctx.modelRegistry;
		if (ctx.hasUI) sessionSlot.hasUI = true;
		if (startSession(session, ctx, debugLog)) {
			lastPushedText = undefined;
			startStatusRefresh();
			publishStatus();
		}
		initializeAliasMetadata(aliases, aliasModels, ctx.modelRegistry);
		if (pendingSettingWarnings.length > 0) {
			const warnings = pendingSettingWarnings;
			pendingSettingWarnings = [];
			for (const warning of warnings) {
				debugLog.log("setting-warning", { ...warning });
				if (!session.hasUI) console.warn(`[pi-model-alias] ${formatSettingWarning(warning)}`);
				appendSettingWarningEntry(pi, warning, debugLog);
			}
		}
		// Config warnings render once, for the user only: custom transcript
		// entries never enter the model context.
		if (pendingConfigWarnings.length > 0) {
			const warnings = pendingConfigWarnings;
			pendingConfigWarnings = [];
			for (const warning of warnings) {
				debugLog.log("expand-warning", { ...warning });
				if (!session.hasUI) console.warn(`[pi-model-alias] ${formatConfigWarning(warning)}`);
				appendConfigWarningEntry(pi, warning, debugLog);
			}
		}
	});

	pi.on("cache_warming_decision", (_event, ctx) =>
		ctx.model?.provider === PROVIDER_ID ? cacheWarmingDecision(ctx.model.id, session) : undefined,
	);
	pi.on("session_shutdown", () => {
		forgetSessionStreams();
		retryPending = undefined;
		retriesSinceInput = 0;
		stopStatusRefresh();
	});

	// Pi drops errored responses from model context, so the retry resends the
	// same request; the failed target's cooldown routes it to the next target.
	// Our hidden retry skips input handlers, so only new input resets the count.
	pi.on("input", () => {
		retryPending = undefined;
		retriesSinceInput = 0;
	});
	pi.on("message_end", (event) => {
		const message = event.message as { role?: string; stopReason?: string };
		if (message.role === "assistant" && message.stopReason !== "error") retryPending = undefined;
	});
	pi.on("agent_settled", (event, ctx) => {
		const retry = retryPending;
		retryPending = undefined;
		if (!retry || !ctx.hasUI || (event as { aborted?: boolean }).aborted) return;
		if (retriesSinceInput >= retry.maxRetries) {
			debugLog.log("retry-after-commit-exhausted", { role: retry.role, maxRetries: retry.maxRetries });
			return;
		}
		retriesSinceInput++;
		debugLog.log("retry-after-commit", { prompt: RETRY_PROMPT, attempt: retriesSinceInput, maxRetries: retry.maxRetries });
		// display:false keeps the nudge out of the transcript; the retry entry reports it.
		pi.sendMessage({ customType: RETRY_MESSAGE_TYPE, content: RETRY_PROMPT, display: false }, { triggerTurn: true });
		appendRetryEntry(pi, { role: retry.role, target: retry.nextTarget }, debugLog);
	});

	pi.on("model_select", (event, ctx) => {
		session.model = event.model;
		if (!ctx.hasUI) return;
		publishStatus();
	});

	pi.registerCommand("model-alias-reset-cooldown", {
		description: "Clear all model-alias target cooldowns",
		handler: async () => {
			const clearedCount = targetCooldowns.clearAll();
			publishStatus();
			appendResetEntry(pi, clearedCount);
		},
	});

	pi.registerCommand("model-alias-targets", {
		description: "Show fully flattened model-alias chains",
		getArgumentCompletions: (prefix) => [...aliases.keys()]
			.filter((role) => role.startsWith(prefix))
			.map((role) => ({ value: role, label: role })),
		handler: async (args) => {
			const role = args.trim() || undefined;
			appendAliasTargetsEntry(pi, createAliasTargetsEntry(aliases, role));
		},
	});

	pi.registerCommand("model-alias-latency-report", {
		description: "Show model-alias attempt latency statistics",
		getArgumentCompletions: (prefix) => [...aliases.keys()]
			.filter((role) => role.startsWith(prefix))
			.map((role) => ({ value: role, label: role })),
		handler: async (args) => {
			const role = args.trim() || undefined;
			const report = createLatencyReport(readLatencyLog(expandLogPaths([EXTENSION_LATENCY_LOG_PATH])));
			appendLatencyReportEntry(pi, createLatencyReportEntry(report, [...aliases.keys()], role));
		},
	});
}
