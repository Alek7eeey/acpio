import type { HarnessAdapter } from "@acpio/shared";
import { createBuiltinTransport } from "./agent.js";
import { hasBuiltinEndpoint } from "./config.js";

/**
 * Where a session's offloaded results are archived. The host has to allow reads
 * from that folder — the archived bytes are fetched back with `read` — so the
 * layout is exported rather than written down twice.
 */
export { offloadDir } from "./offload.js";

/**
 * The shell the agent's `bash` tool talks to. The server's own background
 * runner spawns through the same helper, so a command behaves the same whether
 * the model runs it in the foreground or in the background.
 */
export { shellCommand } from "./tools.js";

/**
 * Where the wire log writes and whether it is on. The server owns the switch a
 * human flips (Settings → Diagnostics) and the archive Support asks for, so it
 * resolves the folder through the same function the agent does — one answer,
 * not two.
 */
export { wireLogDir, wireLogState } from "./wireLog.js";

/**
 * Skill discovery outside a chat. The board's new-task form needs the menu a
 * folder's chat would open while no session exists yet — its own commands and
 * the skills on disk — so the scan and the builder that turns it into that menu
 * are exported here instead of being invented a second time.
 */
export {
  PLAN_DIR,
  PLAN_FILE,
  archivePlan,
  parsePlan,
  planFilePath,
  readPlan,
  renderPlan,
  setPlanOptions,
  writePlan,
  type PlanEntry,
  type PlanPacing,
  type PlanStage,
  type PlanState,
} from "./planFile.js";

export {
  BUILTIN_SKILLS_DIR,
  builtinSlashCommands,
  discoverAgentSkills,
  discoverSettingsSkills,
  discoverSkills,
  enabledSkills,
  renderSkillsSection,
  skillMode,
  skillText,
  type BuiltinSkill,
} from "./skills.js";

/**
 * Model resolution over the Settings → Built-in agent rows. The server needs it
 * outside the agent too: a title generated for a chat picks its model the same
 * way the agent picks its own — a stored value, then the default, then the
 * first configured row.
 */
export {
  builtinModelOptions,
  hasBuiltinEndpoint,
  initialModelId,
  resolveBuiltinModel,
  type BuiltinModelSelection,
} from "./config.js";

/**
 * The key pool of a provider (Settings → Built-in agent → Providers). The server
 * needs the same pick outside the agent: a chat title and the model-catalog
 * probe are calls to the same endpoint, and neither may keep hammering a key the
 * endpoint has already refused.
 */
export { nextProviderKey, providerFetch, resetProviderKeyCursors } from "./keys.js";

/**
 * What a key has left, read from its own vendor (Settings → Built-in agent →
 * Providers → the spend row). The pool reads the same answer to skip a key at
 * 100 % and to balance a smart pool, so the reader is exported with it.
 */
export {
  builtinKeySpentPercent,
  fetchBuiltinProviderLimits,
  type BuiltinLimitMeter,
  type BuiltinLimitsErrorCode,
  type BuiltinLimitsOptions,
  type BuiltinLimitsResult,
} from "./limits.js";

/**
 * Built-in harness: the agent runs inside the server instead of being spawned,
 * so there is no CLI to install and no `command`/`args` to configure. Everything
 * user-facing lives in Settings → Built-in agent: one or more OpenAI-compatible
 * providers, each with its own endpoint, key and model list.
 */
export const builtinAdapter: HarnessAdapter = {
  id: "builtin",
  label: "Built-in",
  descriptionKey: "settings.builtinDesc",

  // No binary: `createTransport` replaces the spawn path entirely.
  commandField: "",
  argsField: "",
  // API keys belong to each provider row, not to one settings field.
  apiKeyField: "",
  defaultCommand: "",
  defaultArgs: [],
  binaryNames: [],
  binaryDirs: [],
  installHint: "",
  createTransport: createBuiltinTransport,

  // Without an endpoint the agent boots but has nothing to talk to — every
  // prompt would die on model selection, so the probe must say offline.
  unavailableReason: (settings) =>
    hasBuiltinEndpoint(settings)
      ? null
      : settings.locale === "ru"
        ? "Укажите endpoint в Settings → Built-in agent → Провайдеры и модели — агенту не к чему подключиться."
        : "Set an endpoint under Settings → Built-in agent → Providers and models — there is nothing to connect to.",

  restoreMode: "load",
  suppressReplayOnLoad: true,

  // Exposes `thinking` (Default/Low/Off) as a separate config option per model,
  // so the composer renders it as a chip and the ⋯ flyout — same shape omp's
  // CLI advertises.
  parameterizedModelPicker: true,
  subagentStreaming: false,
  cloudCatalog: false,
  // The loop is ours: `prepareStep` folds a mid-turn message into the next
  // model call, so this harness is the one that honours `afterStep`.
  midTurnSteering: true,
  // One mode: the agent always may edit and run commands. A list of one is what
  // the composer needs to hide its mode chip (see `isSwitchableModeList`).
  defaultModes: [{ value: "agent", name: "Agent" }],
  subagentToolKinds: [],
  extensionKinds: {},

  requestKinds: {
    "session/request_permission": "permission",
    // `apply_plan`'s gate: the approval card the panel draws around the plan
    // the reader is being asked about (see `PlanBridge`).
    "builtin/plan_approval": "create_plan",
    // The orchestrator's own RPC: the server answers it (board tasks, flow,
    // tickets, env leases) and it never becomes a card of its own.
    "builtin/board": "board",
    // The drift card (Settings → Diagnostics → context drift): the reader says
    // whether a request whose head moved is sent at all. Its own kind, because
    // the question is the harness's hold, not something the model asked — the
    // card is the drift row with the two answers on it.
    "builtin/context_drift": "context_drift",
  },
};

/**
 * Presets of the built-in agent: the same agent, registered once per named
 * patch over its knobs (Settings → Built-in agent). Exported after the base
 * adapter so the preset module can read it without a pending definition.
 */
export {
  applyBuiltinPreset,
  builtinPresetAdapter,
  presetTransportOptions,
} from "./preset.js";
