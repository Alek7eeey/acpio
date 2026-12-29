import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import fsp from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";
import { z, ZodError } from "zod";
import { and, eq } from "drizzle-orm";
import { db } from "./db/client.js";
import { messages, messageParts, sessions, userActivity } from "./db/schema.js";
import { defaultSessionTitle, errorMessage } from "@acpio/i18n";
import type { BuiltinKeyMode, BuiltinProviderKind } from "@acpio/shared";
import { BOARD_COLUMN_INSTRUCTIONS_MAX, BUILD_INFO, EDITOR_NAV_PLACEMENTS, EDITOR_SPLITS, EDITOR_THEMES, EDITOR_TOOL_SOURCES, FILE_OPEN_TARGETS, CONSOLE_TERMINAL_LIMITS, CUSTOM_AGENT_MAX, BUILTIN_EXTRA_INSTRUCTIONS_MAX, BUILTIN_MAX_OUTPUT_TOKENS_MAX, BUILTIN_TURN_RETRY_ATTEMPTS_MIN, BUILTIN_TURN_RETRY_ATTEMPTS_MAX, BUILTIN_THINKING_LIMIT_MAX, BUILTIN_BASH_TIMEOUT_SEC_MIN, BUILTIN_BASH_TIMEOUT_SEC_MAX, BUILTIN_COMPACTION_THRESHOLD_PERCENT_MIN, BUILTIN_COMPACTION_THRESHOLD_PERCENT_MAX, BUILTIN_KEEP_RECENT_PERCENT_MIN, BUILTIN_KEEP_RECENT_PERCENT_MAX, BUILTIN_MAX_SUMMARY_TOKENS_MAX, BUILTIN_PRUNE_TOOL_RESULTS_KEEP_LAST_MAX, CHAT_TITLE_MAX_LEN_MIN, CHAT_TITLE_MAX_LEN_MAX, isShellSession, canonicalCwd, normalizeBuiltinSubagents, normalizeSkillModes, BUILTIN_PRESET_MAX, normalizeBuiltinPresets, SHELL_SESSION_PROVIDER, titleFromTaskDescription, titleFromUserText, titleFromSlashCommand, BUILTIN_MAX_PROVIDER_KEYS, BUILTIN_MAX_KEY_LENGTH, BUILTIN_PROVIDER_KINDS, BUILTIN_KEY_MODES } from "@acpio/shared";
import { nextProviderKey } from "@acpio/adapter-builtin";
import {
  buildSettingsFile,
  forgetMcpFolderConfig,
  getSettings,
  importSettingsFile,
  readSettingsFileAt,
  updateSettings,
} from "./services/settings.js";
import { localPathOf, pictureFailure } from "./services/messageSnapshots.js";
import { addBrokenPictures } from "./services/pictureNote.js";
import {
  projectFeedbackLoad,
  projectFeedbackMutate,
  taskFeedbackLoad,
  taskFeedbackMutate,
} from "./services/feedbackStore.js";
import {
  addTaskAttachments,
  createSession,
  deleteSession,
  getPlanSession,
  getSessionCwd,
  getSessionDetail,
  listBoardSessions,
  listSessions,
  listSessionsByIds,
  mostRecentChatCwd,
  reorderSessions,
  updateSession,
} from "./services/sessions.js";
import {
  clearFinishedBackgroundJobs,
  forgetBackgroundJob,
  listBackgroundJobs,
  readBackgroundJobOutput,
  stopBackgroundJob,
  backgroundMcpTokenMatches,
} from "./services/backgroundJobs.js";
import { handleBackgroundMcpRequest } from "./services/bgMcp.js";
import { previewMime } from "./services/mediaTypes.js";
import {
  checkPluginSource,
  findPluginMcpServer,
  handlePluginMcpRequest,
  pluginsState,
} from "./services/plugins.js";
import { mcpTokenMatches } from "./services/mcpToken.js";
import {
  createTheme,
  deleteTheme,
  listThemes,
  reorderThemes,
  updateTheme,
} from "./services/themes.js";
import {
  answerPermission,
  answerQuestion,
  cancelPrompt,
  deliverQueuedMessage,
  disposeRuntime,
  forgetSessionSlashCommands,
  getSessionSlashCommands,
  listModels,
  clearModelsCache,
  clearBuiltinModelsCache,
  probeAgent,
  resolveModelParams,
  warmModelParamsProbe,
  runPrompt,
  setSessionModel,
  setSessionMode,
  getAgentAvailability,
  warmAcp,
  listUnlinkedHarnessSessions,
  importHarnessSession,
  restartSessionsForMcpChange,
  restartSessionsForBuiltinChange,
  restartSessionMcp,
  resetAllAgentSessions,
  replayPendingInteractive,
  getLiveTurnState,
  queuedMessageIds,
  isShutdownFailure,
  openStageChat,
  stopTaskChats,
} from "./acp/sessionManager.js";
import * as boardWs from "./services/boardWorkspaces.js";
import { enrichBoardCards, enrichTaskChats } from "./services/boardCards.js";
import { pickDirectory } from "./services/pickDirectory.js";
import { createAppUpdater, restartServer } from "./services/appUpdate.js";
import { fetchBuiltinModelCatalog } from "./services/builtinModelCatalog.js";
import { fetchBuiltinProviderLimits } from "./services/builtinProviderLimits.js";
import { browseDirectory } from "./services/browseDirectory.js";
import {
  MAX_ATTACH_UPLOAD_BYTES,
  discardStagedUpload,
  stageAcpioUpload,
  stageSessionUpload,
} from "./services/attachmentUpload.js";
import { clipboardAttachments } from "./services/clipboardFiles.js";
import {
  listFolders,
  listFolderTags,
  rememberFolders,
  setFolderTag,
  deleteFolder,
  reorderFolders,
} from "./services/folders.js";
import {
  addBoardColumn,
  boardAcceptsCwd,
  boardColumnNoteOnce,
  boardHasColumn,
  createBoard,
  deleteBoard,
  deleteBoardColumn,
  deleteBoardSessions,
  listBoards,
  reorderBoardColumns,
  setBoardFolderAutoRun,
  setBoardFolderTag,
  setBoardFolderWaitQueue,
  setBoardFolders,
  updateBoard,
  updateBoardColumn,
} from "./services/boards.js";
import { getMcpStatus, refreshMcpStatus } from "./services/mcpStatus.js";
import { listProviderCommands } from "./acp/providerCommands.js";
import { discoverProjectMcp } from "./services/projectMcp.js";
import {
  discoverSettingsSkills,
  planFilePath,
  readPlan,
  setPlanOptions,
  skillMode,
  skillText,
} from "@acpio/adapter-builtin";
import { searchChats, searchMessages } from "./services/search.js";
import { openPath } from "./services/openPath.js";
import {
  defaultDiagnosticsDir,
  deleteDiagnosticsDump,
  listDiagnosticsDumps,
  readDiagnosticsDump,
  readDiagnosticsDumpFile,
  writeDiagnosticsDump,
} from "./services/diagnostics.js";
import { buildWireLogArchive, wireLogStatus, writeWireLogMode } from "./services/wireLogControl.js";
import { addWsClient, broadcast, subscribeClient, unsubscribeClient } from "./services/wsHub.js";
import {
  attachUserConsole,
  reconcileUserConsolesShell,
  releaseUserConsole,
  resetUserConsole,
  resizeUserConsole,
  reviveUserConsole,
  writeUserConsole,
} from "./services/userConsole.js";
import {
  MAX_GIT_PATHS,
  addGitIgnoreEntries,
  applyGitCommitAction,
  checkoutGitBranch,
  checkoutGitRevision,
  commitGit,
  createGitBranchAt,
  createGitTagAt,
  deleteGitBranch,
  deleteGitFiles,
  discardGitChanges,
  getGitBlame,
  getGitCommitDetail,
  getGitDiff,
  getGitFileText,
  getGitFileBytes,
  getGitFileLines,
  getGitLog,
  getGitShow,
  getGitStatus,
  mergeGitBranch,
  renameGitBranch,
  setGitStage,
  stashGit,
  syncGit,
} from "./services/git.js";
import { buildChatsExport, buildExport, defaultExportDir, referenceExportDir, saveChatsExportToDisk, saveExportToDisk } from "./services/chatExport.js";
import { isErrorCode, localeFromRequest, resolveLocale, localizeError, serverT } from "./lib/locale.js";
import { adapters, isBuiltinFamily, RESERVED_AGENT_IDS } from "./adapters/registry.js";
import type { AgentProvider, AppSettings, SessionDto } from "@acpio/shared";
import {
  isLoopbackClient,
  isRemoteAccessPublicPath,
  REMOTE_ACCESS_COOKIE,
  remoteAccessProtected,
  remoteKeysMatch,
} from "./lib/remoteAccess.js";

/**
 * A board's cards with the runtime's own answer in `status`. The row is written
 * a beat behind the agent, and a card still saying "running" after its harness
 * died is exactly what the client used to settle with one request per task —
 * on a full board, a fan-out that cost more than the list it corrected. Only an
 * upgrade is applied: settling a turn back to idle is the agent's own report.
 */
function withLiveStatus(tasks: SessionDto[]): SessionDto[] {
  return tasks.map((task) => {
    const live = getLiveTurnState(task.id);
    if (!live || (!live.running && !live.waiting)) return task;
    const status: SessionDto["status"] = live.waiting ? "waiting" : "running";
    return status === task.status ? task : { ...task, status };
  });
}

const mcpServerSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(80),
  enabled: z.boolean(),
  type: z.enum(["local", "remote", "stdio"]),
  command: z.string().max(300).optional(),
  args: z.array(z.string().max(300)).optional(),
  env: z
    .array(
      z.object({
        name: z.string().max(80),
        value: z.string().max(2000),
      }),
    )
    .optional(),
  envConfig: z.string().max(20_000).optional(),
  url: z.string().max(500).optional(),
  token: z.string().max(500).optional(),
  insecureTls: z.boolean().optional(),
  remoteConfig: z.string().max(20_000).optional(),
  headers: z
    .array(
      z.object({
        name: z.string().max(80),
        value: z.string().max(500),
      }),
    )
    .optional(),
});

const settingsSchema = z.object({
  theme: z.enum(["light", "dark"]).optional(),
  locale: z.enum(["ru", "en"]).optional(),
  displayName: z.string().max(80).optional(),
  // Provider ids are validated by the registry merge (unknown → healed), so a
  // patch may add an agent and point at it in the same request.
  connectedProvider: z.string().max(64).nullable().optional(),
  defaultProvider: z.string().max(64).optional(),
  disabledProviders: z.array(z.string().max(64)).optional(),
  customAgents: z.array(z.unknown()).max(CUSTOM_AGENT_MAX * 2).optional(),
  // Presets of the built-in agent — healed by the settings merge like custom
  // agents, so the registry rebuild in the same request sees them.
  builtinPresets: z.array(z.unknown()).max(BUILTIN_PRESET_MAX * 2).optional(),
  defaultMode: z.enum(["agent", "plan", "ask"]).optional(),
  defaultCwd: z.string().optional(),
  defaultModel: z.string().optional(),
  defaultModelParams: z.record(z.string()).optional(),
  defaultModelByProvider: z.record(z.string()).optional(),
  defaultModelParamsByProvider: z.record(z.record(z.string())).optional(),
  modelParamsByProviderModel: z.record(z.record(z.record(z.string()))).optional(),
  recentModelsByProvider: z.record(z.array(z.string())).optional(),
  favoriteModelsByProvider: z.record(z.array(z.string())).optional(),
  cursorCommand: z.string().optional(),
  cursorArgs: z.array(z.string()).optional(),
  ompCommand: z.string().optional(),
  ompArgs: z.array(z.string()).optional(),
  opencodeCommand: z.string().optional(),
  opencodeArgs: z.array(z.string()).optional(),
  // Per-harness environment (Settings → Connect → the agent's own row). Zod
  // strips what it does not know, so a field missing here is dropped on save.
  adapterEnv: z.record(z.string(), z.record(z.string(), z.string())).optional(),
  cursorApiKey: z.string().optional(),
  builtinProviders: z
    .array(
      z.object({
        id: z.string().min(1).max(64),
        name: z.string().max(120).optional(),
        url: z.string().max(500).optional(),
        // The pool a provider is called with, in rotation order (Settings →
        // Built-in agent → Providers). `apiKey` is the single-key row every
        // install had before the list existed: still accepted, so a client that
        // has not been updated cannot silently drop a configured key — healing
        // folds both into `apiKeys`.
        apiKeys: z.array(z.string().max(BUILTIN_MAX_KEY_LENGTH)).max(BUILTIN_MAX_PROVIDER_KEYS).optional(),
        // The modes are the shared list, so a third one cannot be added to the
        // UI and dropped by this schema on save.
        apiKeyMode: z
          .enum(BUILTIN_KEY_MODES as unknown as [BuiltinKeyMode, ...BuiltinKeyMode[]])
          .optional(),
        // Which vendor the endpoint is (Settings → Built-in agent → Providers).
        // Zod strips what it does not know, so a kind missing here is dropped on
        // save and the spend row disappears again — the list is the shared one.
        kind: z
          .enum(BUILTIN_PROVIDER_KINDS as unknown as [BuiltinProviderKind, ...BuiltinProviderKind[]])
          .optional(),
        apiKey: z.string().max(BUILTIN_MAX_KEY_LENGTH).optional(),
        enabled: z.boolean().optional(),
        models: z
          .array(
            z.object({
              id: z.string().min(1).max(200),
              label: z.string().max(120).optional(),
              contextWindow: z.number().int().min(1).max(10_000_000).optional(),
              enabled: z.boolean().optional(),
              contextWindowEdited: z.boolean().optional(),
              efforts: z.array(z.string().min(1).max(32)).max(12).optional(),
            }),
          )
          .max(1000)
          .optional(),
        headers: z
          .array(
            z.object({
              name: z.string().max(200),
              value: z.string().max(2000),
            }),
          )
          .max(50)
          .optional(),
        // The extra JSON merged into every request body this provider sends —
        // the door for a knob the OpenAI-compatible schema has no field for
        // (`reasoning_effort` and friends). Same ceiling the settings heal
        // applies, so a body the API accepted can never be stored truncated.
        body: z.string().max(4000).optional(),
      }),
    )
    .max(50)
    .optional(),
  builtinMaxOutputTokens: z.number().int().min(0).max(BUILTIN_MAX_OUTPUT_TOKENS_MAX).optional(),
  builtinTurnRetryAttempts: z
    .number()
    .int()
    .min(BUILTIN_TURN_RETRY_ATTEMPTS_MIN)
    .max(BUILTIN_TURN_RETRY_ATTEMPTS_MAX)
    .optional(),
  builtinThinkingLimit: z
    .number()
    .int()
    .min(0)
    .max(BUILTIN_THINKING_LIMIT_MAX)
    .optional(),
  builtinBashTimeoutSec: z
    .number()
    .int()
    .min(BUILTIN_BASH_TIMEOUT_SEC_MIN)
    .max(BUILTIN_BASH_TIMEOUT_SEC_MAX)
    .optional(),
  builtinContextMode: z.enum(["off", "prune", "summary"]).optional(),
  builtinCompactionThresholdPercent: z
    .number()
    .int()
    .min(BUILTIN_COMPACTION_THRESHOLD_PERCENT_MIN)
    .max(BUILTIN_COMPACTION_THRESHOLD_PERCENT_MAX)
    .optional(),
  builtinKeepRecentPercent: z
    .number()
    .int()
    .min(BUILTIN_KEEP_RECENT_PERCENT_MIN)
    .max(BUILTIN_KEEP_RECENT_PERCENT_MAX)
    .optional(),
  builtinMaxSummaryTokens: z.number().int().min(0).max(BUILTIN_MAX_SUMMARY_TOKENS_MAX).optional(),
  builtinPruneToolResultsKeepLast: z
    .number()
    .int()
    .min(0)
    .max(BUILTIN_PRUNE_TOOL_RESULTS_KEEP_LAST_MAX)
    .optional(),
  builtinPruneReasoning: z.enum(["keep", "before-last-message", "drop"]).optional(),
  builtinRespectReasoningHistory: z.boolean().optional(),
  builtinOffloadToolResultTokens: z
    .number()
    .int()
    .min(0)
    .max(BUILTIN_MAX_SUMMARY_TOKENS_MAX)
    .optional(),
  permissionPolicy: z.enum(["prompt", "allowlist", "always"]).optional(),
  permissionAllowlist: z.array(z.string()).optional(),
  diagnosticsDir: z.string().optional(),
  diagnosticsDeepLogging: z.boolean().optional(),
  diagnosticsContextDrift: z.boolean().optional(),
  /** Folder on the server where chat exports are written. Empty → default under repo. */
  exportDir: z.string().max(4096).optional(),
  /**
   * Where a chat's uploads are staged: empty keeps `.acpio-attachments` in the
   * chat's folder, a relative value is read from it, an absolute one stands on
   * its own.
   */
  attachmentsDir: z.string().max(4096).optional(),
  resumeAgentContext: z.boolean().optional(),
  resumeInterruptedTurns: z.boolean().optional(),
  multitask: z.boolean().optional(),
  sidebarCollapse: z.enum(["full", "rail"]).optional(),
  boardAddCardStyle: z.enum(["card", "compact", "hidden"]).optional(),
  boardTaskAgentPicker: z.boolean().optional(),
  boardTaskModelPicker: z.boolean().optional(),
  boardTaskEffortPicker: z.boolean().optional(),
  boardShowFirstMessage: z.boolean().optional(),
  boardCardCheckboxes: z.boolean().optional(),
  showBootSplash: z.boolean().optional(),
  fontFamily: z.string().optional(),
  fontSize: z.string().optional(),
  lightScheme: z.string().optional(),
  darkScheme: z.string().optional(),
  lightAccent: z.string().optional(),
  lightBg: z.string().optional(),
  lightSurface: z.string().optional(),
  darkAccent: z.string().optional(),
  darkBg: z.string().optional(),
  darkSurface: z.string().optional(),
  ttsVoiceGender: z.enum(["", "female", "male"]).optional(),
  chatActions: z.array(z.string()).optional(),
  chatMetaChips: z.array(z.string()).optional(),
  consoleChipStyle: z.enum(["full", "icon"]).optional(),
  terminalShell: z.enum(["cmd", "powershell"]).optional(),
  chatComposerButtons: z.array(z.string()).optional(),
  attachDefaultSource: z.enum(["device", "server"]).optional(),
  chatTreeElements: z.array(z.string()).optional(),
  chatTreeMenu: z.array(z.string()).optional(),
  chatTreeShowArchive: z.boolean().optional(),
  chatTreeRecentLimit: z.number().int().min(0).max(200).optional(),
  chatHeaderHeight: z.number().min(40).max(72).optional(),
  chatHeaderIcons: z.array(z.string()).optional(),
  chatEnterToSend: z.boolean().optional(),
  chatArrowHistory: z.boolean().optional(),
  chatShiftModeCycle: z.boolean().optional(),
  // Rebound and turned-off keys (`""` is off); the merge heals the combos and
  // drops unknown actions, so a stale client cannot bind something unreadable.
  hotkeys: z.record(z.string(), z.string()).optional(),
  chatShowMessageTime: z.boolean().optional(),
  chatGitBranchPosition: z.enum(["below", "above"]).optional(),
  chatChipOptions: z
    .object({
      folder: z
        .object({ compress: z.boolean(), truncate: z.enum(["middle", "end"]) })
        .partial()
        .optional(),
      gitBranch: z.object({ compress: z.boolean() }).partial().optional(),
      gitChanges: z
        .object({
          compress: z.boolean(),
          metrics: z.enum(["none", "lines", "files", "linesAndFiles"]),
        })
        .partial()
        .optional(),
      context: z.object({ format: z.enum(["usage", "percent"]) }).partial().optional(),
    })
    .optional(),
  chatSplit: z.boolean().optional(),
  chatAutoTitle: z.boolean().optional(),
  chatTitleModel: z.string().max(200).optional(),
  chatTitleMaxLen: z
    .number()
    .int()
    .min(CHAT_TITLE_MAX_LEN_MIN)
    .max(CHAT_TITLE_MAX_LEN_MAX)
    .optional(),
  chatToolbarStyle: z.enum(["classic", "minimal"]).optional(),
  chatSearchPlacement: z.enum(["tree", "header"]).optional(),
  remoteAccessKey: z.string().max(80).optional(),
  composerDrafts: z
    .record(
      z.object({
        text: z.string().max(20_000),
        files: z
          .array(z.object({ name: z.string().max(400), path: z.string().max(4096) }))
          .max(50)
          .optional(),
      }),
    )
    .optional(),
  editorTheme: z.enum(EDITOR_THEMES).optional(),
  editorSplit: z.enum(EDITOR_SPLITS).optional(),
  fileOpenTarget: z.enum(FILE_OPEN_TARGETS).optional(),
  editorNavPlacement: z.enum(EDITOR_NAV_PLACEMENTS).optional(),
  // A combo the pane cannot bind is healed to the default on read, not refused
  // here: the settings form must never fail a save over a hand-typed shortcut.
  editorKeyDefinition: z.string().max(40).optional(),
  editorKeyUsages: z.string().max(40).optional(),
  editorKeySave: z.string().max(40).optional(),
  editorKeyAsk: z.string().max(40).optional(),
  editorKeyFormat: z.string().max(40).optional(),
  editorToolTypescript: z.enum(EDITOR_TOOL_SOURCES).optional(),
  editorToolOxlint: z.enum(EDITOR_TOOL_SOURCES).optional(),
  editorToolOxfmt: z.enum(EDITOR_TOOL_SOURCES).optional(),
  mcpServers: z.array(mcpServerSchema).max(100).optional(),
  mcpBuiltinDisabledIds: z.array(z.string().min(1).max(200)).max(50).optional(),
  mcpFolderConfigs: z
    .record(
      z.string().max(4096),
      z.object({
        /**
         * Explicit per-server switch for this folder: `true` attaches a server
         * here even when it is off globally, `false` switches it off here.
         * Absent ids inherit the server's own `enabled` flag.
         */
        overrides: z.record(z.string().min(1), z.boolean()),
        servers: z.array(mcpServerSchema).max(100),
      }),
    )
    .optional(),
  mcpProjectFiles: z.array(z.string().min(1).max(512)).max(50).optional(),
  builtinProjectRules: z.array(z.string().min(1).max(512)).max(50).optional(),
  builtinIgnoreFiles: z.array(z.string().min(1).max(512)).max(50).optional(),
  pluginsConfig: z.string().max(2_000).optional(),
  /** Plugins added by hand — the config source stays the way to point at several. */
  pluginEntries: z
    .array(
      z.object({
        // A half-typed row is kept: the loader reports it, the form must not lose it.
        id: z.string().max(64),
        server: z.string().max(2_000),
        version: z.string().max(64).optional(),
        enabled: z.boolean().optional(),
        config: z.record(z.unknown()).optional(),
      }),
    )
    .max(200)
    .optional(),
  /** The user's half of the providers plugins ship (a key, mostly). */
  pluginProviders: z
    .record(
      z.object({
        apiKey: z.string().max(500).optional(),
        enabled: z.boolean().optional(),
        urlOverride: z.string().max(500).optional(),
        models: z
          .array(
            z.object({
              id: z.string().min(1).max(200),
              label: z.string().max(120).optional(),
              contextWindow: z.number().int().min(1).max(10_000_000).optional(),
              enabled: z.boolean().optional(),
              contextWindowEdited: z.boolean().optional(),
              efforts: z.array(z.string().min(1).max(32)).max(12).optional(),
            }),
          )
          .max(1000)
          .optional(),
      }),
    )
    .optional(),
  builtinSkillPaths: z.array(z.string().min(1).max(512)).max(50).optional(),
  builtinSkillModes: z.record(z.enum(["off", "hidden", "listed", "active"])).optional(),
  builtinSubagents: z
    .object({
      enabled: z.boolean().optional(),
      allowAdhoc: z.boolean().optional(),
      model: z.string().max(200).optional(),
      agents: z
        .array(
          z.object({
            id: z.string().min(1).max(64),
            name: z.string().min(1).max(80),
            description: z.string().max(500).optional(),
            systemPrompt: z.string().max(8000).optional(),
            tools: z.array(z.enum(["read", "glob", "grep", "write", "edit", "bash"])).max(6).optional(),
            maxTurns: z.number().int().optional(),
          }),
        )
        .max(20)
        .optional(),
    })
    .optional(),
  // The reader's own instructions ride in the system prompt. Zod strips what it
  // does not know, so a field missing here is dropped on save: the form read
  // back empty on the next load and the prompt never carried the text.
  builtinExtraInstructions: z.string().max(BUILTIN_EXTRA_INSTRUCTIONS_MAX).optional(),
  builtinAllowOutsideCwd: z.boolean().optional(),
  builtinReplyLanguage: z.enum(["auto", "ru", "en"]).optional(),
  builtinMarkdownImages: z.boolean().optional(),
  builtinPlanTool: z.boolean().optional(),
});

/** Registered provider id (built-ins + custom agents). Sessions may only
 *  reference an agent that exists in the registry right now. */
const registeredProviderSchema = z
  .string()
  .min(1)
  .max(64)
  .refine((id) => adapters.ids().includes(id), { message: "unknownAgent" });

async function sendAgentOffline(req: FastifyRequest, reply: FastifyReply) {
  return reply
    .code(400)
    .send({ error: errorMessage(await resolveLocale(req), "agentOffline") });
}

/**
 * Whether this chat's harness must be refused before any work reaches it: a
 * switched-off harness never takes work, and neither does one the last probe
 * failed. The built-in agent — and every preset of it — is the exception: it
 * runs inside the server, so a failed probe there means only "no endpoint or
 * model yet", which the composer names before a prompt and the turn itself
 * says otherwise. Refusing it would swallow the message with nothing to act on
 * (the web keeps a rejected prompt in its queue), while the same agent's board
 * task is created without a word.
 */
function harnessRefusesWork(provider: AgentProvider, settings: AppSettings): boolean {
  if (settings.disabledProviders.includes(provider)) return true;
  return !isBuiltinFamily(provider) && !getAgentAvailability(provider);
}

/** A repeated header arrives as an array — take the first value. */
function headerValue(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

/** File names ride percent-encoded (they may be Cyrillic: «Снимок экрана.png»). */
function decodeHeaderFileName(value: string | string[] | undefined): string {
  const raw = headerValue(value);
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * The id the wire log files a chat under.
 *
 * A chat has two ids — the one this app made (`sessions.id`) and the one its
 * agent runs under (`sessions.acp_session_id`) — and only the second names the
 * log file. The drift card in the transcript links with the chat's own id, so
 * the archive came back as 290 bytes of `meta.json` and nothing else while the
 * real file sat beside it under the other id (chat 5be3beb4 was filed as
 * `70eb2dfe.jsonl`).
 */
async function wireLogChatId(sessionId: string): Promise<string | null> {
  const rows = await db
    .select({ acpSessionId: sessions.acpSessionId })
    .from(sessions)
    .where(eq(sessions.id, sessionId))
    .limit(1);
  return rows[0]?.acpSessionId ?? null;
}

const feedbackActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("add"),
    text: z.string().max(20000),
    quote: z.string().max(8000).optional(),
    prefix: z.string().max(2000).optional(),
    suffix: z.string().max(2000).optional(),
    section: z.string().max(1000).optional(),
  }),
  z.object({ action: z.literal("edit"), threadId: z.string().max(40), text: z.string().max(20000) }),
  z.object({ action: z.literal("delete"), threadId: z.string().max(40) }),
  z.object({ action: z.literal("reply"), threadId: z.string().max(40), text: z.string().max(20000) }),
  z.object({ action: z.literal("resolve"), threadId: z.string().max(40) }),
  z.object({
    action: z.literal("reopen"),
    threadId: z.string().max(40),
    text: z.string().max(20000).optional(),
  }),
  z.object({ action: z.literal("next_round") }),
]);

export async function registerRoutes(app: FastifyInstance) {
  // Attachment uploads post raw bytes (see /attachments/upload). The body goes
  // to the route as the request stream it is: the route pipes it to disk, so a
  // big attachment costs a chunk of memory instead of its whole size (a
  // buffered parser with a 15 MB body limit is what refused bigger files).
  app.addContentTypeParser("application/octet-stream", (_req, body, done) =>
    done(null, body),
  );

  // Validation failures are client errors, not server faults: turn zod
  // .parse() throws into a 400 with the first issue(s) instead of a 500.
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) {
      const message = err.issues
        .map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message))
        .join("; ");
      return reply.code(400).send({ error: message || "Invalid request" });
    }
    const statusCode =
      err instanceof Error && "statusCode" in err && typeof err.statusCode === "number"
        ? err.statusCode
        : 500;
    return reply
      .code(statusCode)
      .send({ error: err instanceof Error ? err.message : String(err) });
  });

  app.addHook("onRequest", async (req, reply) => {
    if (isRemoteAccessPublicPath(req.url) || !remoteAccessProtected(req.url)) return;
    const expected = (await getSettings()).remoteAccessKey?.trim() ?? "";
    if (!expected) return;
    if (isLoopbackClient(req)) {
      return;
    }
    const cookie = req.cookies?.[REMOTE_ACCESS_COOKIE];
    const headerRaw = req.headers["x-acp-remote-key"];
    const header = typeof headerRaw === "string" ? headerRaw : "";
    if (remoteKeysMatch(cookie, expected) || remoteKeysMatch(header, expected)) return;
    return reply.code(401).send({ error: "remote_key_required", code: "remote_key_required" });
  });

  app.get("/api/health", async () => ({
    ok: true,
    platform: process.platform,
    // Which build answers: a page waiting for its new version to come up has
    // nothing else to tell the successor from the process it left behind.
    version: BUILD_INFO.released,
  }));

  // Presence beacons from the page: the tab stayed focused or the reader
  // touched keyboard/pointer/wheel. The body carries no content, and the row
  // is stamped with the server's own clock.
  app.post("/api/activity", async (req) => {
    const body = z
      .object({
        kind: z.enum(["focus", "input"]),
        sessionId: z.string().max(64).optional(),
        cwd: z.string().max(4096).optional(),
      })
      .parse(req.body ?? {});
    await db.insert(userActivity).values({
      kind: body.kind,
      sessionId: body.sessionId ?? null,
      cwd: body.cwd ?? "",
    });
    return { ok: true };
  });

  // One updater per process: the registry answer is cached for a quarter of an
  // hour, and the install it starts is the one the popup polls.
  const appUpdater = createAppUpdater();

  /**
   * Is there a newer Acpio on npm? The check is the server's job — the browser
   * has no CORS-friendly registry, and the answer is one cached question — so
   * the header asks it once and gets both numbers and the install's progress.
   */
  app.get("/api/app/update", async () => appUpdater.state());

  /**
   * Download the new version: `npm i -g acpio@latest`, in the background. The
   * popup polls the GET above until it says done and then asks for a restart.
   * A copy npm did not install has nothing to download here — 409, and the
   * popup never offered the button in the first place.
   */
  app.post("/api/app/update", async (_req, reply) => {
    const state = await appUpdater.install();
    if (!state.selfUpdate) {
      return reply.code(409).send({ error: "notSelfUpdatable", ...state });
    }
    if (!state.available) {
      return reply.code(409).send({ error: "noUpdateAvailable", ...state });
    }
    return state;
  });

  /**
   * Start the freshly installed build: the process hands over to a detached
   * successor and leaves. A downloaded portable bundle is put in place by that
   * successor, since its files are still open here. A 409 means there is no
   * command line to repeat — the caller then asks the user to restart Acpio
   * themselves.
   */
  app.post("/api/app/restart", async (_req, reply) => {
    if (!restartServer({ applyFrom: appUpdater.pendingFiles() })) {
      return reply.code(409).send({ error: "restartUnavailable" });
    }
    return { ok: true };
  });

  app.get("/api/remote-access", async (req) => {
    const expected = (await getSettings()).remoteAccessKey?.trim() ?? "";
    const loopback = isLoopbackClient(req);
    const cookie = req.cookies?.[REMOTE_ACCESS_COOKIE];
    const unlocked = !expected || loopback || remoteKeysMatch(cookie, expected);
    return { required: Boolean(expected) && !loopback, unlocked };
  });

  app.post("/api/remote-access", async (req, reply) => {
    const body = z.object({ key: z.string().max(80) }).parse(req.body ?? {});
    const expected = (await getSettings()).remoteAccessKey?.trim() ?? "";
    if (!expected) {
      return { ok: true, required: false };
    }
    if (!remoteKeysMatch(body.key.trim(), expected)) {
      return reply.code(401).send({ error: "remote_key_required", code: "remote_key_invalid" });
    }
    reply.setCookie(REMOTE_ACCESS_COOKIE, expected, {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      maxAge: 60 * 60 * 24 * 30,
    });
    return { ok: true, required: true };
  });

  app.get("/api/export/default-dir", async () => ({ path: defaultExportDir() }));

  app.post("/api/fs/pick-directory", async (req, reply) => {
    const body = z
      .object({ initialPath: z.string().max(500).optional() })
      .parse(req.body ?? {});
    try {
      const path = await pickDirectory(body.initialPath);
      return { path };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return reply.code(500).send({ error: message });
    }
  });

  app.get("/api/fs/browse", async (req, reply) => {
    const q = req.query as { path?: string; files?: string };
    const rawPath = typeof q.path === "string" ? q.path : undefined;
    try {
      return await browseDirectory(rawPath, { includeFiles: q.files === "1" });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return reply.code(400).send({ error: message });
    }
  });

  app.post("/api/fs/browse", async (req, reply) => {
    const body = z
      .object({ path: z.string().optional(), files: z.boolean().optional() })
      .parse(req.body ?? {});
    try {
      return await browseDirectory(body.path, { includeFiles: body.files === true });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return reply.code(400).send({ error: message });
    }
  });

  app.post("/api/fs/open", async (req, reply) => {
    const body = z.object({ path: z.string().min(1).max(4096) }).parse(req.body ?? {});
    const result = await openPath(body.path);
    if (!result.ok) {
      return reply.code(400).send({ error: result.error });
    }
    return result;
  });

  /** A file picked for a board task before the task (and its chat) exists:
   *  the board's field previews it through here. */
  app.get("/api/fs/file", async (req, reply) => {
    const q = z.object({ path: z.string().min(1).max(4096) }).parse(req.query);
    const filePath = path.resolve(q.path);
    try {
      if (!(await fsp.stat(filePath)).isFile()) throw new Error("not a file");
    } catch {
      return reply.code(404).send({ error: "Not found" });
    }
    reply.header("Cache-Control", "no-store");
    return reply
      .type(previewMime(filePath) ?? "application/octet-stream")
      .send(await fsp.readFile(filePath));
  });

  app.post("/api/fs/mkdir", async (req, reply) => {
    const body = z.object({ path: z.string().min(1).max(4096) }).parse(req.body ?? {});
    try {
      await fsp.mkdir(body.path, { recursive: true });
      return { ok: true, path: body.path };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return reply.code(400).send({ error: message });
    }
  });

  // Registered harness adapters — drives the web's provider list and forms.
  // Disabled harnesses are still listed (Settings → Connect manages them) but
  // flagged so the web hides them everywhere else.
  app.get("/api/adapters", async () => {
    const settings = await getSettings();
    const disabled = new Set(settings.disabledProviders ?? []);
    return adapters.list().map((a) => ({
      id: a.id,
      label: a.label,
      enabled: !disabled.has(a.id),
      descriptionKey: a.descriptionKey,
      description: a.description,
      custom: a.custom === true,
      family: a.family,
      preset: a.preset === true,
      inProcess: a.createTransport !== undefined,
      commandField: a.commandField,
      argsField: a.argsField,
      apiKeyField: a.apiKeyField,
      envApiKeyName: a.envApiKeyName,
      defaultCommand: a.defaultCommand,
      defaultArgs: a.defaultArgs,
      installHint: a.installHint,
      restoreMode: a.restoreMode,
      parameterizedModelPicker: a.parameterizedModelPicker,
      subagentStreaming: a.subagentStreaming,
      cloudCatalog: a.cloudCatalog,
      midTurnSteering: a.midTurnSteering === true,
      defaultModes: a.defaultModes,
      subagentToolKinds: [...a.subagentToolKinds],
    }));
  });

  app.post("/api/agent/probe", async (req) => {
    const body = z
      .object({ provider: z.enum(adapters.ids() as [string, ...string[]]).optional() })
      .parse(req.body ?? {});
    return probeAgent(body.provider, { catalogOnly: true });
  });

  app.get("/api/agent/models", async (req) => {
    const q = req.query as { provider?: string; force?: string };
    const provider = adapters.ids().includes(q.provider ?? "") ? q.provider : undefined;
    const force = q.force === "1" || q.force === "true";
    return listModels(provider, { force });
  });

  /**
   * Models one provider's endpoint advertises (`GET /models`). The body
   * carries the form's URL/key so the list can be fetched before Save; with
   * nothing in the body the first configured provider is the fallback.
   * `refresh` comes from the Settings button: it also re-downloads the model
   * registry, so the effort levels that button promises are today's.
   */
  app.post("/api/agent/builtin/models", async (req) => {
    const body = z
      .object({
        url: z.string().max(500).optional(),
        apiKey: z.string().max(500).optional(),
        refresh: z.boolean().optional(),
        headers: z
          .array(
            z.object({
              name: z.string().max(200),
              value: z.string().max(2000),
            }),
          )
          .max(50)
          .optional(),
      })
      .parse(req.body ?? {});
    const settings = await getSettings();
    const fallback = settings.builtinProviders[0];
    const url = body.url !== undefined ? body.url : (fallback?.url ?? "");
    const apiKey =
      body.apiKey !== undefined
        ? body.apiKey
        : // A probe is one call: it takes the key the pool would use next, so a
          // key at 100 % is stepped over instead of answering an error.
          (fallback ? nextProviderKey(fallback) : "");
    const headers = body.headers !== undefined ? body.headers : fallback?.headers;
    const result = await fetchBuiltinModelCatalog(url, apiKey, {
      headers,
      forceRegistry: body.refresh === true,
    });
    if (result.ok) return result;
    const t = serverT(await resolveLocale(req));
    return {
      ok: false,
      models: [],
      error: t(`builtinCatalog.${result.code}`, {
        detail: result.detail ?? "",
        status: result.detail ?? "",
      }),
    };
  });

  /**
   * What a provider's key has left (Settings → Built-in agent → Providers →
   * its spend row). The body carries the form's kind/URL/key, so the row shows
   * a fresh number before Save; a provider of an unknown kind is answered as
   * such — its endpoint has no limits API to ask.
   */
  app.post("/api/agent/builtin/limits", async (req) => {
    const body = z
      .object({
        kind: z.string().max(40).optional(),
        url: z.string().max(500).optional(),
        apiKey: z.string().max(500).optional(),
        headers: z
          .array(
            z.object({
              name: z.string().max(200),
              value: z.string().max(2000),
            }),
          )
          .max(50)
          .optional(),
      })
      .parse(req.body ?? {});
    const settings = await getSettings();
    const fallback = settings.builtinProviders[0];
    const kind = body.kind !== undefined ? body.kind : fallback?.kind;
    const url = body.url !== undefined ? body.url : (fallback?.url ?? "");
    // Reading limits spends no tokens, so any key that is not spent will do.
    const apiKey =
      body.apiKey !== undefined ? body.apiKey : fallback ? nextProviderKey(fallback) : "";
    const headers = body.headers !== undefined ? body.headers : fallback?.headers;
    const result = await fetchBuiltinProviderLimits(url, apiKey, kind, { headers });
    if (result.ok) return result;
    const t = serverT(await resolveLocale(req));
    return {
      ok: false,
      meters: [],
      error: t(`builtinLimits.${result.code}`, {
        detail: result.detail ?? "",
        status: result.detail ?? "",
      }),
    };
  });

  app.get("/api/agent/status", async () => {
    const settings = await getSettings();
    const disabled = new Set(settings.disabledProviders);
    const ids = adapters.ids().filter((id) => !disabled.has(id));
    const availability: Record<string, boolean> = {};
    for (const id of ids) {
      availability[id] = getAgentAvailability(id);
    }
    const online = ids.find((id) => availability[id]);
    const provider =
      online ??
      (settings.connectedProvider && ids.includes(settings.connectedProvider)
        ? settings.connectedProvider
        : null);
    return {
      provider,
      available: provider ? Boolean(availability[provider]) : false,
      availability,
    };
  });

  app.get("/api/agent/model-params", async (req, reply) => {
    const q = req.query as { provider?: string; model?: string; sessionId?: string; force?: string };
    const provider = adapters.ids().includes(q.provider ?? "") ? q.provider : undefined;
    const model = typeof q.model === "string" ? q.model.trim() : "";
    if (!provider || !model) {
      return reply.code(400).send({ error: "provider and model required" });
    }
    const force = q.force === "1" || q.force === "true";
    const sessionId = typeof q.sessionId === "string" && q.sessionId ? q.sessionId : undefined;
    return resolveModelParams(provider, model, { sessionId, force });
  });

  app.post("/api/agent/warm-params", async (req) => {
    const body = z
      .object({ provider: z.enum(adapters.ids() as [string, ...string[]]).optional() })
      .parse(req.body ?? {});
    warmModelParamsProbe(body.provider);
    return { ok: true };
  });

  app.post("/api/agent/reset", async () => {
    resetAllAgentSessions();
    return { ok: true };
  });

  app.get("/api/mcp/status", async () => getMcpStatus());

  // Plugin host state: what the config source holds, what loaded at boot, and
  // whether the setting changed since — that one applies on the next restart.
  app.get("/api/plugins", async () => pluginsState());

  // "Проверить": the source is read again from where it points right now, so an
  // edited file — or a source typed into the field and not saved yet — answers
  // with what is there. Nothing is loaded; a running registry stays as it is.
  app.post("/api/plugins/check", async (req) => {
    const body = z
      .object({ source: z.string().max(2_000).optional() })
      .parse(req.body ?? {});
    return checkPluginSource(body.source);
  });

  // MCP endpoint of one plugin server: the same JSON-RPC a harness speaks to
  // `acpio_bg`, with the tools the plugin returned from `create()`. The token
  // is this boot's, and the url carrying it is built in `pluginMcpServers` —
  // only the agent acpio hands that url to can reach it.
  app.post("/api/mcp/plugin/:pluginId/:serverId", async (req, reply) => {
    const params = z
      .object({ pluginId: z.string().min(1).max(64), serverId: z.string().min(1).max(64) })
      .parse(req.params);
    const query = z.object({ token: z.string().max(200).optional() }).parse(req.query ?? {});
    if (!mcpTokenMatches(query.token)) {
      return reply.code(403).send({ error: "invalid_token" });
    }
    const server = findPluginMcpServer(params.pluginId, params.serverId);
    if (!server || !server.configured || server.error) {
      return reply.code(404).send({ error: "unknown_server" });
    }
    const answer = await handlePluginMcpRequest(req.body, server);
    if (answer.body === null) return reply.code(answer.status).send();
    return reply.code(answer.status).send(answer.body);
  });

  // acpio's own MCP server: the background runner every chat is handed at
  // `session/new` (see services/bgMcp.ts). It lives under /api so the
  // remote-access gate already covers it — a phone on the LAN needs the key,
  // loopback (where the agent runs) does not. The per-boot token stays as the
  // second lock: CORS is open, so without it any web page could POST here and
  // start a shell on this machine.
  app.post("/api/mcp/bg", async (req, reply) => {
    const query = z
      .object({
        session: z.string().min(1).max(200),
        token: z.string().max(200).optional(),
      })
      .parse(req.query ?? {});
    if (!backgroundMcpTokenMatches(query.token)) {
      return reply.code(403).send({ error: "invalid_token" });
    }
    if (!(await listSessionsByIds([query.session])).length) {
      return reply.code(404).send({ error: "unknown_session" });
    }
    const answer = await handleBackgroundMcpRequest(req.body, query.session);
    // A notification (no id) is answered with an empty 202 — the MCP client
    // only reads the reply of a request it sent.
    if (answer.body === null) return reply.code(answer.status).send();
    return reply.code(answer.status).send(answer.body);
  });

  // Background jobs for the tasks page and the composer chip. The runner is
  // in-memory, so this list is what the server currently has — a restart
  // empties it, exactly as it empties the agent runtimes behind it.
  app.get("/api/bg", async () => ({ jobs: listBackgroundJobs() }));

  app.get("/api/bg/:id/output", async (req, reply) => {
    const params = z.object({ id: z.string().min(1).max(200) }).parse(req.params);
    const query = z.object({ tailLines: z.coerce.number().int().min(1).max(5_000).optional() }).parse(req.query ?? {});
    const read = readBackgroundJobOutput(params.id, { tailLines: query.tailLines });
    if (!read) return reply.code(404).send({ error: "Unknown job" });
    return { job: read.job, text: read.text, from: read.from, to: read.to, dropped: read.dropped };
  });

  // Stopped from the UI, so the agent is told: the note it gets names the job
  // and says it was cancelled — a model waiting on that job must not wait on.
  app.post("/api/bg/:id/stop", async (req, reply) => {
    const params = z.object({ id: z.string().min(1).max(200) }).parse(req.params);
    const job = stopBackgroundJob(params.id, "user");
    if (!job) return reply.code(404).send({ error: "Unknown job" });
    return { job };
  });

  app.post("/api/bg/:id/forget", async (req, reply) => {
    const params = z.object({ id: z.string().min(1).max(200) }).parse(req.params);
    if (!forgetBackgroundJob(params.id)) {
      return reply.code(409).send({ error: "Job is unknown or still running" });
    }
    return { ok: true };
  });

  app.post("/api/bg/clear", async () => ({ removed: clearFinishedBackgroundJobs() }));

  // Servers found in each folder's own MCP files, keyed by canonical cwd. The
  // web reads this to show what a folder brings in and to size the MCP chip.
  app.get("/api/mcp/project", async (req) => {
    const query = z.object({ cwd: z.string().max(4096).optional() }).parse(req.query ?? {});
    const settings = await getSettings();
    const folders = new Set(await listFolders());
    if (query.cwd?.trim()) folders.add(query.cwd);
    const entries = await Promise.all(
      [...folders].map(
        async (folder) =>
          [
            canonicalCwd(folder),
            await discoverProjectMcp(folder, settings.mcpProjectFiles),
          ] as const,
      ),
    );
    return { folders: Object.fromEntries(entries.filter(([key]) => key)) };
  });

  // Skills the built-in agent would find for a folder, keyed by the same paths
  // its attach-time announce uses. The settings page needs the whole list —
  // what it switched off included — so the scan runs right here instead of
  // waiting for a harness to announce it. A missing cwd falls back to the
  // settings' default folder, which is what a chat without one would run in.
  app.get("/api/skills", async (req) => {
    const query = z.object({ cwd: z.string().max(4096).optional() }).parse(req.query ?? {});
    const settings = await getSettings();
    const cwd = query.cwd?.trim() || settings.defaultCwd;
    const skills = await discoverSettingsSkills(settings, cwd);
    return skills.map((skill) => ({
      name: skill.name,
      // The UI language, not the file's own: this list is what Settings →
      // Skills and the board's task form read.
      description: skillText(skill, settings.locale).description,
      mode: skillMode(settings.builtinSkillModes, skill.name),
      ...(skill.builtin ? { builtin: true } : {}),
    }));
  });

  // The slash menu a provider offers for a folder, asked for before any session
  // exists: the board's new-task form writes a task's first message, so the
  // skill it names has to be offered while the task is still a draft. The
  // built-in agent's list is read from files; every other harness is asked
  // through a throwaway ACP session, cached per provider and folder.
  app.get("/api/agent/commands", async (req) => {
    const query = z
      .object({
        provider: z.string().max(200).optional(),
        cwd: z.string().max(4096).optional(),
      })
      .parse(req.query ?? {});
    return listProviderCommands(query.provider, query.cwd);
  });

  /** `q` + a clamped `limit` — both search routes read them the same way. */
  const readSearchQuery = (query: unknown, fallbackLimit: number) => {
    const { q, limit: raw } = (query ?? {}) as { q?: unknown; limit?: unknown };
    const rawLimit = Number(raw ?? fallbackLimit);
    return {
      needle: typeof q === "string" ? q : "",
      limit: Number.isFinite(rawLimit)
        ? Math.min(Math.max(Math.trunc(rawLimit), 1), 100)
        : fallbackLimit,
    };
  };

  app.get("/api/search", async (req) => {
    const { needle, limit } = readSearchQuery(req.query, 50);
    return searchMessages(needle, limit);
  });

  // Names, not text: the tree's chats tab, which has no row for a board task
  // and so cannot find one on its own.
  app.get("/api/search/chats", async (req) => {
    const { needle, limit } = readSearchQuery(req.query, 40);
    return searchChats(needle, limit);
  });

  /**
   * What a settings write owes beyond the row itself: caches to drop and live
   * sessions to restart. Both write paths go through it — an edited page and an
   * imported file — so an import reaches as far as a Save.
   */
  const afterSettingsWrite = (patch: Partial<AppSettings>, current: AppSettings) => {
    if (patch.defaultProvider && patch.defaultProvider !== current.defaultProvider) {
      clearModelsCache();
    }
    if (
      patch.mcpServers ||
      patch.mcpFolderConfigs ||
      patch.mcpProjectFiles ||
      patch.mcpBuiltinDisabledIds
    ) {
      // The agent protocol snapshots MCP servers at session/new — restart live
      // sessions so a disabled/edited server stops being visible in the chat.
      // Fires only AFTER the write: the sweep re-reads settings, and the driver
      // runs that read synchronously, so firing before the write made the sweep
      // always see the pre-edit list and skip every restart.
      void restartSessionsForMcpChange();
      // Warm the status cache so the indicator reflects the new list quickly.
      void refreshMcpStatus();
    }
    if (
      patch.builtinProviders !== undefined &&
      JSON.stringify(patch.builtinProviders) !== JSON.stringify(current.builtinProviders)
    ) {
      // The transport reads providers per turn, but a live chat may be pinned
      // to a model the edit removed — restart live built-in chats so the new
      // endpoints/model list apply immediately. The catalog itself is cached
      // per provider for the pickers, so it has to go as well: a model added,
      // renamed or unticked here would otherwise stay invisible (or offered)
      // until that cache expired.
      clearBuiltinModelsCache();
      void restartSessionsForBuiltinChange();
    }
    if (
      patch.builtinPresets !== undefined &&
      JSON.stringify(normalizeBuiltinPresets(patch.builtinPresets, RESERVED_AGENT_IDS)) !==
        JSON.stringify(current.builtinPresets)
    ) {
      // A preset is a registered agent, and its model is read when the
      // transport boots — restart live built-in chats so an edited preset (or
      // a new one) applies instead of waiting for the next boot. Both sides
      // are compared normalized so client key order cannot force a restart.
      void restartSessionsForBuiltinChange();
    }
    if (
      patch.builtinSkillPaths !== undefined &&
      JSON.stringify(patch.builtinSkillPaths) !== JSON.stringify(current.builtinSkillPaths)
    ) {
      // Skills are discovered from the settings snapshot the transport holds,
      // so a path edit needs the same restart as an endpoint edit.
      void restartSessionsForBuiltinChange();
    }
    if (
      patch.builtinSkillModes !== undefined &&
      JSON.stringify(normalizeSkillModes(patch.builtinSkillModes)) !==
        JSON.stringify(current.builtinSkillModes)
    ) {
      // The slash menu is announced once, at session/new: a skill switched to
      // `hidden` would otherwise stay offered in a live chat until the next
      // boot. The prompt itself is rebuilt per turn and needs no restart.
      void restartSessionsForBuiltinChange();
    }
    if (
      patch.builtinSubagents !== undefined &&
      JSON.stringify(normalizeBuiltinSubagents(patch.builtinSubagents)) !==
        JSON.stringify(current.builtinSubagents)
    ) {
      // The subagent roster and the feature flag are read from the settings
      // snapshot the transport holds — restart live built-in chats so an
      // edited roster (or a toggled feature) applies on the next turn.
      // Both sides are compared normalized so client key order cannot force
      // a spurious restart.
      void restartSessionsForBuiltinChange();
    }
    if (patch.terminalShell && patch.terminalShell !== current.terminalShell) {
      void reconcileUserConsolesShell();
    }
  };

  app.get("/api/settings", async () => getSettings());
  app.put("/api/settings", async (req) => {
    const patch = settingsSchema.parse(req.body) as Partial<AppSettings>;
    const current = await getSettings();
    const next = await updateSettings(patch);
    afterSettingsWrite(patch, current);
    return next;
  });

  /**
   * A settings file for another machine: everything this install was tuned to,
   * credentials and providers left behind. Downloaded as JSON, applied there by
   * an import.
   */
  app.get("/api/settings/export", async (_req, reply) => {
    const file = await buildSettingsFile();
    const stamp = file.exportedAt.slice(0, 10);
    reply.header(
      "Content-Disposition",
      `attachment; filename*=UTF-8''${encodeURIComponent(`acpio-settings-${stamp}.json`)}`,
    );
    return reply
      .type("application/json; charset=utf-8")
      .header("Cache-Control", "no-store")
      .send(JSON.stringify(file, null, 2));
  });

  /**
   * Apply another user's settings file locally. Its credentials and providers
   * are ignored and the local ones survive: the file carries the settings, not
   * the wallet or the endpoints.
   */
  app.post("/api/settings/import", async (req) => {
    const body = z
      .object({
        settings: z.record(z.unknown()).optional(),
        // A file picked in the app's own browser instead of the page's file
        // dialog: the reader named a path on the server's disk (a phone cannot
        // reach it), so the server reads the same JSON the export writes.
        path: z.string().min(1).max(4096).optional(),
      })
      .passthrough()
      .parse(req.body);
    const doc = body.path ? await readSettingsFileAt(body.path) : body;
    const current = await getSettings();
    const { settings: next, applied } = await importSettingsFile(doc);
    // Only what the file carried is compared, so an unchanged section (the MCP
    // list, an endpoint) does not restart live chats for nothing.
    const patch = Object.fromEntries(
      applied.map((key) => [key, (next as unknown as Record<string, unknown>)[key]]),
    ) as Partial<AppSettings>;
    afterSettingsWrite(patch, current);
    return { settings: await getSettings(), applied };
  });

  app.get("/api/sessions", async (req) => {
    const query = z.object({ boardId: z.string().max(64).optional() }).parse(req.query ?? {});
    if (query.boardId) return withLiveStatus(await enrichBoardCards(await listBoardSessions(query.boardId)));
    // Task chats (a stage chat, a child, an orchestrator) carry the board frame
    // they work in, so the chat header and the tree can lead back to the task.
    return withLiveStatus(await enrichTaskChats(await listSessions()));
  });

  // Folders that have ever held chats (empty ones included) — survives
  // deleting the last chat so folders persist across devices. `tags` holds
  // each folder's optional one-line note, keyed by canonical cwd.
  app.get("/api/folders", async () => ({
    folders: await listFolders(),
    tags: await listFolderTags(),
  }));

  app.put("/api/folders", async (req) => {
    const body = z.object({ cwds: z.array(z.string().min(1)).max(200) }).parse(req.body);
    await rememberFolders(body.cwds);
    return { ok: true };
  });

  // Set (or clear with an empty string) a folder's one-line tag.
  app.put("/api/folders/tag", async (req) => {
    const body = z
      .object({ cwd: z.string().min(1).max(4096), tag: z.string().max(80) })
      .parse(req.body);
    const tags = await setFolderTag(body.cwd, body.tag);
    return { ok: true, tags };
  });

  app.put("/api/folders/reorder", async (req) => {
    const body = z
      .object({
        items: z.array(
          z.object({
            cwd: z.string(),
            sortOrder: z.number().int(),
          }),
        ),
      })
      .parse(req.body);
    const folders = await reorderFolders(body.items);
    return { ok: true, folders };
  });

  app.delete("/api/folders", async (req) => {
    const query = z.object({ cwd: z.string().min(1) }).parse(req.query);
    const normalized = canonicalCwd(query.cwd);
    // Tear down live agents of the chats inside before deleting their rows.
    for (const s of await listSessions()) {
      if (s.cwd === normalized) {
        disposeRuntime(s.id);
        forgetSessionSlashCommands(s.id);
      }
    }
    await deleteFolder(query.cwd);
    await forgetMcpFolderConfig(normalized);
    return { ok: true, folders: await listFolders() };
  });

  // Kanban boards — isolated workspaces: own folders, own tasks.
  app.get("/api/boards", async () => listBoards());
  app.post("/api/boards", async (req) => {
    const body = z.object({ name: z.string().min(1).max(80) }).parse(req.body ?? {});
    return createBoard(body.name);
  });
  app.patch("/api/boards/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z
      .object({
        name: z.string().min(1).max(80).optional(),
        sortOrder: z.number().int().optional(),
      })
      .parse(req.body ?? {});
    const updated = await updateBoard(id, body);
    if (!updated) return reply.code(404).send({ error: "Not found" });
    return updated;
  });
  app.put("/api/boards/:id/folders", async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z
      .object({ cwds: z.array(z.string().min(1).max(4096)).max(200) })
      .parse(req.body ?? {});
    const folders = await setBoardFolders(id, body.cwds);
    if (folders === null) return reply.code(404).send({ error: "Not found" });
    return { ok: true, folders };
  });
  // Set (or clear with an empty string) a board folder's one-line tag.
  app.put("/api/boards/:id/folders/tag", async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z
      .object({ cwd: z.string().min(1).max(4096), tag: z.string().max(80) })
      .parse(req.body ?? {});
    const folderTags = await setBoardFolderTag(id, body.cwd, body.tag);
    if (folderTags === null) return reply.code(404).send({ error: "Not found" });
    return { ok: true, folderTags };
  });
  // Switch a board folder's task queue on or off (tasks run one after another).
  app.put("/api/boards/:id/folders/auto-run", async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z
      .object({ cwd: z.string().min(1).max(4096), autoRun: z.boolean() })
      .parse(req.body ?? {});
    const folderAutoRun = await setBoardFolderAutoRun(id, body.cwd, body.autoRun);
    if (folderAutoRun === null) return reply.code(404).send({ error: "Not found" });
    return { ok: true, folderAutoRun };
  });
  // Whether a prompt typed in a Wait card joins the folder's queue.
  app.put("/api/boards/:id/folders/wait-queue", async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z
      .object({ cwd: z.string().min(1).max(4096), waitQueue: z.boolean() })
      .parse(req.body ?? {});
    const folderWaitQueue = await setBoardFolderWaitQueue(id, body.cwd, body.waitQueue);
    if (folderWaitQueue === null) return reply.code(404).send({ error: "Not found" });
    return { ok: true, folderWaitQueue };
  });
  // A board's columns: the four stage homes (seeded with the board) plus the
  // lanes the reader adds. Every write answers with the board as it stands.
  // A column is what it is: what a column *is* is not writable — a home stays
  // the stage's home, a lane stays a lane — so the body carries no kind, stage
  // or rule, and a lane claims no cards by a condition.
  const boardColumnPatchSchema = z
    .object({
      title: z.string().max(60).optional(),
      // `""` clears the colour back to the theme's look.
      color: z
        .union([z.literal(""), z.string().regex(/^#[0-9a-fA-F]{6}$/)])
        .optional(),
      sortMode: z.enum(["manual", "created", "updated", "done"]).optional(),
      acceptsPrompt: z.boolean().optional(),
      // The column's own instructions; `""` is a column that adds nothing.
      instructions: z.string().max(BOARD_COLUMN_INSTRUCTIONS_MAX).optional(),
      keepOnRun: z.boolean().optional(),
      // Whether the lane writes new tasks, the way Todo's groups do.
      acceptsNewTasks: z.boolean().optional(),
    })
    .strict();
  app.post("/api/boards/:id/columns", async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z
      .object({
        title: z.string().min(1).max(60),
        afterId: z.string().min(1).max(64).nullable().optional(),
      })
      .strict()
      .parse(req.body ?? {});
    const result = await addBoardColumn(id, body);
    if (!result.ok) {
      return result.reason === "notFound"
        ? reply.code(404).send({ error: "Not found" })
        : reply.code(400).send({ error: "Invalid column" });
    }
    broadcast({ type: "board.updated", board: result.board });
    return result.board;
  });
  app.patch("/api/boards/:id/columns/:columnId", async (req, reply) => {
    const { id, columnId } = req.params as { id: string; columnId: string };
    const body = boardColumnPatchSchema.parse(req.body ?? {});
    const result = await updateBoardColumn(id, columnId, body);
    if (!result.ok) {
      return result.reason === "notFound"
        ? reply.code(404).send({ error: "Not found" })
        : reply.code(400).send({ error: "Invalid column" });
    }
    broadcast({ type: "board.updated", board: result.board });
    return result.board;
  });
  app.delete("/api/boards/:id/columns/:columnId", async (req, reply) => {
    const { id, columnId } = req.params as { id: string; columnId: string };
    const result = await deleteBoardColumn(id, columnId);
    if (!result.ok) {
      if (result.reason === "home") {
        return reply.code(400).send({ error: "A stage column cannot be deleted" });
      }
      return reply.code(404).send({ error: "Not found" });
    }
    broadcast({ type: "board.updated", board: result.board });
    return result.board;
  });
  app.put("/api/boards/:id/columns/order", async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z
      .object({ ids: z.array(z.string().min(1).max(64)).max(64) })
      .parse(req.body ?? {});
    const result = await reorderBoardColumns(id, body.ids);
    if (!result.ok) return reply.code(404).send({ error: "Not found" });
    broadcast({ type: "board.updated", board: result.board });
    return result.board;
  });

  app.delete("/api/boards/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    // Tear down live agents of the board's tasks before deleting their rows.
    const tasks = await listBoardSessions(id);
    for (const s of tasks) {
      disposeRuntime(s.id);
      forgetSessionSlashCommands(s.id);
    }
    if (tasks.length > 0) await deleteBoardSessions(id);
    const ok = await deleteBoard(id);
    if (!ok) return reply.code(404).send({ error: "Not found" });
    return { ok: true, boards: await listBoards() };
  });

  // ── board workspaces: folders made workspaces, their flow, env pool ────────
  app.get("/api/workspaces", async () => {
    const cwds = await boardWs.listWorkspaceCwds();
    const workspaces = (await Promise.all(cwds.map((cwd) => boardWs.workspaceDto(cwd)))).filter(Boolean);
    return { workspaces };
  });

  app.get("/api/workspaces/one", async (req, reply) => {
    const query = z.object({ cwd: z.string().min(1).max(4096) }).parse(req.query ?? {});
    const ws = await boardWs.workspaceDto(query.cwd);
    if (!ws) return reply.code(404).send({ error: "Not a workspace" });
    return ws;
  });

  app.post("/api/workspaces", async (req) => {
    const body = z.object({ cwd: z.string().min(1).max(4096) }).parse(req.body ?? {});
    return boardWs.createWorkspace(body.cwd);
  });

  app.patch("/api/workspaces", async (req, reply) => {
    const body = z
      .object({
        cwd: z.string().min(1).max(4096),
        // Free-form workspace text: `.acpio/workspace.md`.
        description: z.string().max(20000).optional(),
        enabled: z.boolean().optional(),
        canCreateTasks: z.boolean().optional(),
        maxActiveTasks: z.number().int().positive().nullable().optional(),
        maxChildChats: z.number().int().positive().nullable().optional(),
        portFrom: z.number().int().min(1).max(65535).optional(),
        portTo: z.number().int().min(1).max(65535).optional(),
        portsPerTask: z.number().int().min(1).max(50).optional(),
      })
      .parse(req.body ?? {});
    const { cwd, ...patch } = body;
    try {
      const ws = await boardWs.updateWorkspace(cwd, patch);
      if (!ws) return reply.code(404).send({ error: "Not a workspace" });
      return ws;
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.delete("/api/workspaces", async (req) => {
    const query = z.object({ cwd: z.string().min(1).max(4096) }).parse(req.query ?? {});
    await boardWs.deleteWorkspace(query.cwd);
    return { ok: true };
  });

  app.post("/api/workspaces/envs/release", async (req, reply) => {
    const body = z
      .object({
        envId: z.string().min(1),
        state: z.enum(["used", "ready", "unknown"]).optional(),
      })
      .parse(req.body ?? {});
    const env = await boardWs.releaseEnv(body.envId, body.state);
    if (!env) return reply.code(404).send({ error: "Not found" });
    return env;
  });

  // The workspace dialog's env list: every sub-workspace of the folder — free
  // or held by a task — with its ports. Deleting is only for a free one.
  app.get("/api/workspaces/envs", async (req, reply) => {
    const query = z.object({ cwd: z.string().min(1).max(4096) }).parse(req.query ?? {});
    if (!(await boardWs.isWorkspace(query.cwd))) return reply.code(404).send({ error: "Not a workspace" });
    return { envs: await boardWs.listEnvs(query.cwd) };
  });

  app.delete("/api/workspaces/envs/:id", async (req, reply) => {
    const outcome = await boardWs.deleteEnv((req.params as { id: string }).id);
    if (!outcome.ok) return reply.code(outcome.error === "окружения нет" ? 404 : 409).send({ error: outcome.error });
    return { ok: true };
  });

  app.get("/api/flows", async (req) => {
    const query = z.object({ cwd: z.string().min(1).max(4096) }).parse(req.query ?? {});
    const [versions, drafts] = await Promise.all([
      boardWs.listFlowVersions(query.cwd),
      boardWs.listDrafts(query.cwd),
    ]);
    return { versions, drafts, latest: versions[versions.length - 1] ?? null, default: boardWs.defaultFlowBody() };
  });

  app.post("/api/flows", async (req) => {
    const body = z
      .object({ cwd: z.string().min(1).max(4096), body: z.unknown(), reason: z.string().max(2000).optional() })
      .parse(req.body ?? {});
    const flow = await boardWs.saveFlowVersion(body.cwd, body.body as Parameters<typeof boardWs.saveFlowVersion>[1], {
      author: "human",
      reason: body.reason,
    });
    return flow;
  });

  app.get("/api/flows/templates", async () => ({ templates: await boardWs.listFlowTemplates() }));

  app.post("/api/flows/templates", async (req, reply) => {
    const body = z
      .object({
        name: z.string().min(1).max(120),
        description: z.string().max(500).optional(),
        body: z.unknown(),
      })
      .parse(req.body ?? {});
    const flowBody = body.body as Parameters<typeof boardWs.saveFlowVersion>[1];
    const invalid = boardWs.validateFlowBody(flowBody);
    if (invalid) return reply.code(400).send({ error: `шаблон не сохранён: ${invalid}` });
    return boardWs.saveFlowTemplate({
      name: body.name,
      description: body.description,
      body: flowBody,
    });
  });

  app.delete("/api/flows/templates/:id", async (req, reply) => {
    const gone = await boardWs.deleteFlowTemplate((req.params as { id: string }).id);
    if (!gone) return reply.code(404).send({ error: "Not found" });
    return { ok: true };
  });

  app.post("/api/flows/drafts/:id/accept", async (req, reply) => {
    const outcome = await boardWs.acceptDraft((req.params as { id: string }).id);
    if (!outcome.ok) return reply.code(409).send({ error: outcome.error, draft: outcome.draft });
    return { ok: true, flow: outcome.flow };
  });

  app.post("/api/flows/drafts/:id/reject", async (req, reply) => {
    const draft = await boardWs.rejectDraft((req.params as { id: string }).id);
    if (!draft) return reply.code(404).send({ error: "Not found" });
    return draft;
  });

  app.get("/api/tasks/:id", async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const task = await boardWs.getTask(id);
    if (!task) return reply.code(404).send({ error: "Not found" });
    const chatIds = await boardWs.taskChatIds(id);
    // The lead chat is the orchestrator the card pane names above its chat
    // list: it belongs to a task of its own (or to no task), so it is not
    // among this task's chats unless the card's own chat leads the task.
    const leadIds =
      task.leadSessionId && !chatIds.includes(task.leadSessionId) ? [task.leadSessionId] : [];
    const chats = chatIds.length || leadIds.length ? await listSessionsByIds([...chatIds, ...leadIds]) : [];
    const [events, env, flow, workspace, context, ports] = await Promise.all([
      boardWs.listEvents(id),
      boardWs.taskEnv(id),
      boardWs.flowForTask(id),
      boardWs.workspaceDto(task.cwd),
      boardWs.listContextFiles(id),
      boardWs.taskPorts(id),
    ]);
    const orchestratorTasks = await boardWs.orchestratorTaskList(task, flow);
    const node = task.nodeId ? flow?.body.nodes.find((n) => n.id === task.nodeId) : undefined;
    return {
      task,
      chats,
      events,
      env,
      flow,
      stage: task.nodeId ? { id: task.nodeId, title: node?.title ?? task.nodeId } : null,
      orchestratorTasks,
      fromTasks: boardWs.listTaskFrom(id),
      context,
      ports,
      workspace,
    };
  });

  // A context file of a task, opened from its card. The task's context folder
  // is the only tree it reads — a path cannot walk out of it (a junction
  // inside, `from/<id>/`, is still inside). A text file goes as text/plain so
  // the viewer reads it; media keep their own type.
  app.get("/api/tasks/:id/context-file", async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const raw = ((req.query as { path?: string }).path ?? "").trim();
    if (!raw || raw.length > 4096) return reply.code(400).send({ error: "Invalid path" });
    if (!(await boardWs.getTask(id))) return reply.code(404).send({ error: "Not found" });
    const root = boardWs.contextDirFor(id);
    const filePath = path.resolve(root, raw);
    const rel = path.relative(root, filePath);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
      return reply.code(400).send({ error: "Invalid path" });
    }
    try {
      if (!(await fsp.stat(filePath)).isFile()) throw new Error("not a file");
    } catch {
      return reply.code(404).send({ error: "Not found" });
    }
    reply.header("Cache-Control", "no-store");
    return reply.type(previewMime(filePath) ?? "text/plain; charset=utf-8").send(await fsp.readFile(filePath));
  });

  // A Markdown file's feedback journal in a task context. The default file is
  // the current stage's report; any other `.md` in the context goes by `path`.
  app.get("/api/tasks/:id/feedback", async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const rawPath = (req.query as { path?: unknown }).path;
    const outcome = await taskFeedbackLoad(
      id,
      typeof rawPath === "string" ? rawPath : undefined,
    );
    if (!outcome.ok) return reply.code(400).send({ error: outcome.error });
    return outcome.journal;
  });

  app.post("/api/tasks/:id/feedback", async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const raw = (req.body ?? {}) as Record<string, unknown>;
    const relPath = z.object({ path: z.string().max(4096).optional() }).parse(raw).path;
    const action = feedbackActionSchema.parse(raw);
    const outcome = await taskFeedbackMutate(id, relPath, action);
    if (!outcome.ok) return reply.code(400).send({ error: outcome.error });
    return outcome.journal;
  });

  // Feedback on any Markdown file of a project: the journal lives in the
  // project's ignored `.acpio/feedback/` tree, not next to the file in git.
  app.get("/api/feedback", async (req, reply) => {
    const q = z.object({ root: z.string().min(1).max(4096), path: z.string().min(1).max(4096) }).parse(req.query);
    const outcome = projectFeedbackLoad(q.root, q.path);
    if (!outcome.ok) return reply.code(400).send({ error: outcome.error });
    return outcome.journal;
  });

  app.post("/api/feedback", async (req, reply) => {
    const raw = (req.body ?? {}) as Record<string, unknown>;
    const where = z.object({ root: z.string().min(1).max(4096), path: z.string().min(1).max(4096) }).parse(raw);
    const action = feedbackActionSchema.parse(raw);
    const outcome = projectFeedbackMutate(where.root, where.path, action);
    if (!outcome.ok) return reply.code(400).send({ error: outcome.error });
    return outcome.journal;
  });

  // A person taking a stage: the move is theirs (a `human` gate lets a person
  // through), and a `chat` node opens its chat right away.
  app.post("/api/tasks/:id/stage", async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const body = z.object({ to: z.string().min(1), note: z.string().max(4000).optional() }).parse(req.body ?? {});
    const outcome = await boardWs.moveTaskStage(id, body.to, { by: "human", note: body.note });
    if (!outcome.ok) return reply.code(409).send({ error: outcome.error });
    let chatId: string | undefined;
    if (outcome.node.kind === "chat") {
      const chat = await openStageChat(id, outcome.node, "human", body.note, outcome.from);
      chatId = chat?.chatId;
    }
    if (outcome.closed) await stopTaskChats(id);
    return { ok: true, task: await boardWs.getTask(id), chatId, node: outcome.node, gate: outcome.edgeGate };
  });

  app.post("/api/tasks/:id/close", async (req, reply) => {
    const body = z.object({ note: z.string().max(2000).optional() }).parse(req.body ?? {});
    const id = (req.params as { id: string }).id;
    const ok = await boardWs.closeTask(id, "human", body.note ?? "");
    if (!ok) return reply.code(404).send({ error: "Not found" });
    await stopTaskChats(id);
    return { ok: true, task: await boardWs.getTask(id) };
  });

  // A fresh chat becomes the task's orchestrator: the reader starts the task
  // over in a clean context — the task's context folder, its flow and its
  // workspace stay. The old lead keeps its history and loses stage_move from
  // now on (the board tools check the lead), so no frozen head is rewritten.
  app.post("/api/tasks/:id/orchestrator", async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const task = await boardWs.getTask(id);
    if (!task) return reply.code(404).send({ error: "Not found" });
    if (task.state === "closed") return reply.code(409).send({ error: "taskClosed" });
    // Orchestrator tools are handed to a chat that leads a task in a
    // workspace only (see `isOrchestratorChat`).
    if (!(await boardWs.workspaceDto(task.cwd))) {
      return reply.code(400).send({ error: "notWorkspace" });
    }
    const prev = task.leadSessionId ? await getSessionDetail(task.leadSessionId) : null;
    const settings = await getSettings();
    const provider = (
      prev && !isShellSession(prev.provider) && adapters.get(prev.provider)
        ? prev.provider
        : (settings.connectedProvider ?? settings.defaultProvider)
    ) as AgentProvider;
    if (isShellSession(provider) || !adapters.get(provider)) {
      return reply.code(400).send({ error: "unknownAgent" });
    }
    const session = await createSession({
      title: (task.title || "Оркестратор").slice(0, 80),
      provider,
      cwd: task.cwd,
      mode: "agent",
      ...(prev?.model ? { model: prev.model } : {}),
      ...(prev?.modelParams && Object.keys(prev.modelParams).length
        ? { modelParams: prev.modelParams }
        : {}),
    });
    await boardWs.tagSession(session.id, { taskId: id });
    await boardWs.setTaskLead(id, session.id, "human");
    return { session, task: await boardWs.getTask(id) };
  });

  app.delete("/api/tasks/:id", async (req) => {
    const id = (req.params as { id: string }).id;
    // A deleted task takes its chats' turns with it: an archived chat left
    // running hangs as a live spinner over a task nobody can open any more.
    await stopTaskChats(id);
    const ok = await boardWs.deleteTask(id);
    return { ok };
  });

  app.get("/api/sessions/harness", async (req, reply) => {
    const query = z
      .object({
        provider: registeredProviderSchema,
        cwd: z.string().max(4096).optional(),
      })
      .parse(req.query ?? {});
    return listUnlinkedHarnessSessions(query.provider, query.cwd);
  });

  app.post("/api/sessions/import", async (req, reply) => {
    const body = z
      .object({
        provider: registeredProviderSchema,
        acpSessionId: z.string().min(1).max(200),
        cwd: z.string().max(4096).optional(),
        title: z.string().max(500).optional(),
      })
      .parse(req.body ?? {});
    try {
      return await importHarnessSession(body);
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      if (status === 409) {
        return reply.code(409).send({ error: "alreadyInTree" });
      }
      throw err;
    }
  });

  app.put("/api/sessions/reorder", async (req) => {
    const body = z
      .object({
        items: z.array(
          z.object({
            id: z.string().uuid(),
            themeId: z.string().uuid().nullable(),
            sortOrder: z.number().int(),
          }),
        ),
      })
      .parse(req.body);
    const before = await listSessions();
    const beforeById = new Map(before.map((s) => [s.id, s]));
    const sessions = await reorderSessions(body.items);
    for (const s of sessions) {
      const prev = beforeById.get(s.id);
      if (prev && prev.cwd !== s.cwd) disposeRuntime(s.id);
    }
    return sessions;
  });

  app.patch("/api/sessions/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z
      .object({
        title: z.string().min(1).max(120).optional(),
        themeId: z.string().uuid().nullable().optional(),
        sortOrder: z.number().int().optional(),
        pinned: z.boolean().optional(),
        archived: z.boolean().optional(),
        /** Starred on the board — its card wears a heart, the Favorites
         *  section lists it. */
        favorite: z.boolean().optional(),
        mcpDisabledIds: z.array(z.string().min(1).max(64)).optional(),
        taskDescription: z.string().max(20000).nullable().optional(),
        doneAt: z.string().datetime().nullable().optional(),
        /** The column the reader put the card in; null = follow the lifecycle. */
        boardColumnId: z.string().min(1).max(64).nullable().optional(),
        /** Pre-start only: a task picks its agent before the first turn. */
        provider: registeredProviderSchema.optional(),
        /** Pre-start only, like the agent: the model the task boots on and its
         *  params — the edit of a Todo card names them before the first turn. */
        model: z.string().max(200).optional(),
        modelParams: z.record(z.string()).optional(),
        /** Files already on the server's disk, picked while the card was being
         *  rewritten: only paths to carry into the first turn. */
        attachments: z
          .array(
            z.object({
              name: z.string().min(1).max(255),
              path: z.string().min(1).max(4096),
            }),
          )
          .max(8)
          .optional(),
      })
      .parse(req.body ?? {});
    if (body.provider || body.model !== undefined || body.attachments?.length) {
      const rows = await db
        .select({ acpSessionId: sessions.acpSessionId })
        .from(sessions)
        .where(eq(sessions.id, id))
        .limit(1);
      if (!rows[0]) return reply.code(404).send({ error: "Not found" });
      if (rows[0].acpSessionId) return reply.code(400).send({ error: "alreadyStarted" });
      // Bound before the write below, so its row already carries them: the
      // card shows a task that holds the files it was just given.
      if (body.attachments?.length) await addTaskAttachments(id, body.attachments);
    }
    if (body.boardColumnId) {
      // A card may only be placed in a column of its own board.
      const rows = await db
        .select({ boardId: sessions.boardId })
        .from(sessions)
        .where(eq(sessions.id, id))
        .limit(1);
      if (!rows[0]) return reply.code(404).send({ error: "Not found" });
      if (!rows[0].boardId) return reply.code(400).send({ error: "Not a board task" });
      if (!(await boardHasColumn(rows[0].boardId, body.boardColumnId))) {
        return reply.code(400).send({ error: "Unknown board column" });
      }
    }
    // The files are the task's own column (bound above), not a field of the
    // session patch; the rest — the text, the model — is the row itself.
    const { doneAt, provider, attachments: _files, ...rest } = body;
    // Done on the board finishes the task (closes it and returns its env);
    // Reopen or a prompt brings it back open.
    let keptDone = false;
    if (doneAt !== undefined) {
      if (doneAt === null) {
        // Reopen wakes the lead and the chats working for the task. A chat a
        // handover finished stays done, and this row-level null must not
        // revive it — the card row doubles as the first orchestrator's chat.
        if (await boardWs.reopenTask(id, "human")) {
          const row = await db
            .select({ doneAt: sessions.doneAt })
            .from(sessions)
            .where(eq(sessions.id, id))
            .limit(1);
          keptDone = row[0]?.doneAt != null;
        }
      } else if (await boardWs.closeTask(id, "human", "")) {
        await stopTaskChats(id);
      }
    }
    // Neither a star nor a card moving between columns is activity: the board's
    // log lanes order by their own stamps, so a write that only places the card
    // must leave `updatedAt` alone and keep it where it stands.
    const onlyBoardMarks =
      Object.keys(body).length > 0 &&
      Object.keys(body).every((key) => key === "favorite" || key === "boardColumnId");
    const updated = await updateSession(
      id,
      {
        ...rest,
        ...(provider ? { provider } : {}),
        ...(doneAt !== undefined && !keptDone
          ? { doneAt: doneAt === null ? null : new Date(doneAt) }
          : {}),
      },
      onlyBoardMarks ? { touch: false } : undefined,
    );
    if (!updated) return reply.code(404).send({ error: "Not found" });
    // A chat-level MCP change needs a fresh agent attach, same as a global one.
    if (body.mcpDisabledIds) void restartSessionMcp(id);
    return updated;
  });

  app.post("/api/sessions", async (req, reply) => {
    const body = z
      .object({
        /** Optimistic UI creates the row client-side first, then posts it here. */
        id: z.string().uuid().optional(),
        title: z.string().optional(),
        provider: z.string().min(1).max(64).optional(),
        cwd: z.string().optional(),
        mode: z.enum(["agent", "plan", "ask"]).optional(),
        themeId: z.string().uuid().nullable().optional(),
        model: z.string().max(200).optional(),
        /** Params the model boots with (the new-task form's effort pick). */
        modelParams: z.record(z.string()).optional(),
        /** Board task: partition id + description; created without a live turn. */
        boardId: z.string().uuid().optional(),
        taskDescription: z.string().max(20000).optional(),
        /** Files picked on the server's own filesystem: they are already on
         *  its disk, so a board task only has to carry their paths. */
        attachments: z
          .array(
            z.object({
              name: z.string().min(1).max(255),
              path: z.string().min(1).max(4096),
            }),
          )
          .max(8)
          .optional(),
        /** The lane a new task is written in (a board task only): the card
         *  stands there from its first paint instead of jumping out of Todo. */
        boardColumnId: z.string().min(1).max(64).optional(),
      })
      .parse(req.body ?? {});
    const settings = await getSettings();
    // A chat asked for without a folder must never land in acpio's own install
    // directory: the agent would then edit the harness's sources instead of the
    // project the reader was working in. Inherit the folder of the last chat.
    const cwd =
      body.cwd?.trim() ||
      settings.defaultCwd?.trim() ||
      (await mostRecentChatCwd()) ||
      process.cwd();
    const provider = body.provider ?? settings.connectedProvider ?? settings.defaultProvider;
    if (!isShellSession(provider) && !adapters.get(provider)) {
      return reply.code(400).send({ error: "unknownAgent" });
    }
    if (body.boardId) {
      if (isShellSession(provider)) {
        return reply.code(400).send({ error: "boardTaskNeedsAgent" });
      }
      if (!(await boardAcceptsCwd(body.boardId, cwd))) {
        return reply.code(400).send({ error: "unknownBoardFolder" });
      }
      if (body.boardColumnId && !(await boardHasColumn(body.boardId, body.boardColumnId))) {
        return reply.code(400).send({ error: "unknownBoardColumn" });
      }
    } else if (!isShellSession(provider) && harnessRefusesWork(provider, settings)) {
      return sendAgentOffline(req, reply);
    }
    const session = await createSession({
      id: body.id,
      title: body.title,
      provider,
      cwd,
      mode: body.mode ?? settings.defaultMode,
      themeId: body.themeId,
      model: body.model,
      modelParams: body.modelParams,
      boardId: body.boardId ?? null,
      boardColumnId: body.boardColumnId ?? null,
      taskDescription: body.taskDescription ?? null,
      // Files picked from the server's own filesystem ride the same way
      // uploaded ones do: on the task, carried by its first turn whenever it
      // runs. A plain chat has no first turn to carry them into.
      ...(body.boardId && body.attachments?.length
        ? { taskAttachments: body.attachments }
        : {}),
    });
    // Every board card is a task (its chat leads it). In a workspace the task
    // pins the flow version current at its birth and gets `.acpio/context`.
    if (body.boardId) {
      try {
        const ws = await boardWs.workspaceDto(session.cwd);
        const flow = ws ? await boardWs.latestFlow(session.cwd) : null;
        // The task shares the card's id: `/api/tasks/<cardId>` is the card's
        // door in the board UI (a task led by another chat is looked up by
        // `leadSessionId`).
        const task = await boardWs.createTask({
          id: session.id,
          boardId: body.boardId,
          cwd: session.cwd,
          title: session.title,
          description: body.taskDescription ?? "",
          leadSessionId: session.id,
          flowVersion: flow?.version ?? null,
          nodeId: null,
        });
        await boardWs.tagSession(session.id, { taskId: task.id });
        if (ws) {
          boardWs.linkContextDir(session.cwd, task.id);
          await boardWs.writeFlowMd(task.id);
        }
      } catch (err) {
        console.warn("[board] task for card failed:", err);
      }
    }
    // Board tasks must not boot an agent: the start action may pick another one.
    if (!body.boardId && !isShellSession(session.provider)) {
      void warmAcp(session.id, {
        provider: session.provider,
        cwd: session.cwd,
        mode: session.mode,
      });
    }
    // The board adds this row to its cards as it stands: it is the card the
    // list would hand out — with the task's id, its lead and whether this chat
    // is the orchestrator — not the bare chat the task was born on. A plain
    // chat passes through untouched.
    const [card] = await enrichBoardCards([session]);
    return card;
  });

  app.get("/api/themes", async () => listThemes());
  app.post("/api/themes", async (req) => {
    const body = z
      .object({
        name: z.string().max(80).optional(),
      })
      .parse(req.body ?? {});
    return createTheme(body);
  });
  app.patch("/api/themes/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z
      .object({
        name: z.string().min(1).max(80).optional(),
        sortOrder: z.number().int().optional(),
      })
      .parse(req.body ?? {});
    const updated = await updateTheme(id, body);
    if (!updated) return reply.code(404).send({ error: "Not found" });
    return updated;
  });
  app.delete("/api/themes/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    const ok = await deleteTheme(id);
    if (!ok) return reply.code(404).send({ error: "Not found" });
    return { ok: true };
  });
  app.put("/api/themes/reorder", async (req) => {
    const body = z.object({ ids: z.array(z.string().uuid()) }).parse(req.body);
    return reorderThemes(body.ids);
  });

  app.get("/api/sessions/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    const detail = await getSessionDetail(id);
    if (!detail) return reply.code(404).send({ error: "Not found" });
    if (!isShellSession(detail.provider) && getAgentAvailability(detail.provider)) {
      void warmAcp(id, {
        provider: detail.provider,
        cwd: detail.cwd,
        mode: detail.mode,
      });
    }
    // The chat's task, its stage and the chat that owns it: what the header
    // needs to lead a child chat back to its parent (mock 7.3).
    const [enriched] = await enrichTaskChats([detail]);
    return {
      ...(enriched ?? detail),
      slashCommands: getSessionSlashCommands(id),
      queuedMessageIds: queuedMessageIds(id),
    };
  });

  /** Download the conversation as Markdown or JSON (?format=md|json). */
  app.get("/api/sessions/:id/export", async (req, reply) => {
    const { id } = req.params as { id: string };
    const q = req.query as { format?: string };
    const format = q.format === "json" ? "json" : "md";
    const built = await buildExport(id, format);
    if (!built) return reply.code(404).send({ error: "Not found" });
    reply.header(
      "Content-Disposition",
      `attachment; filename*=UTF-8''${encodeURIComponent(built.fileName)}`,
    );
    return reply
      .type(format === "json" ? "application/json; charset=utf-8" : "text/markdown; charset=utf-8")
      .header("Cache-Control", "no-store")
      .send(built.content);
  });

  /** Save the export as a file on the server machine (default: <repo>/exports). */
  app.post("/api/sessions/:id/export", async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z
      .object({
        format: z.enum(["md", "json"]).default("md"),
        dir: z.string().max(4096).optional(),
      })
      .parse(req.body ?? {});
    try {
      const saved = await saveExportToDisk(id, body.format, body.dir);
      return { ok: true, ...saved };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return reply.code(err instanceof Error && err.message === "Session not found" ? 404 : 500).send({ error: message });
    }
  });

  /**
   * Export a chat into acpio's own reference folder: the file a "chat based on
   * this chat" links to as its attachment, kept out of the project folders the
   * chat may discuss. The size rides along so the composer chip can show it.
   */
  app.post("/api/sessions/:id/export/reference", async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      const saved = await saveExportToDisk(id, "md", referenceExportDir());
      const stat = await fsp.stat(saved.path);
      return { ok: true, ...saved, size: stat.size };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return reply.code(err instanceof Error && err.message === "Session not found" ? 404 : 500).send({ error: message });
    }
  });

  /**
   * Download every chat of one provider (?provider=builtin, the default) as a
   * single JSON bundle — the artifact users attach when reporting on an agent.
   */
  app.get("/api/export/chats", async (req, reply) => {
    const q = req.query as { provider?: string };
    const provider = (q.provider ?? "builtin").trim() || "builtin";
    const built = await buildChatsExport(provider);
    reply.header(
      "Content-Disposition",
      `attachment; filename*=UTF-8''${encodeURIComponent(built.fileName)}`,
    );
    return reply
      .type("application/json; charset=utf-8")
      .header("Cache-Control", "no-store")
      .send(built.content);
  });

  /** Save the bundle on the server machine (same dir as single-chat exports). */
  app.post("/api/export/chats", async (req, reply) => {
    const body = z
      .object({
        provider: z.string().max(64).default("builtin"),
        dir: z.string().max(4096).optional(),
      })
      .parse(req.body ?? {});
    try {
      const saved = await saveChatsExportToDisk(body.provider, body.dir);
      return { ok: true, ...saved };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return reply.code(500).send({ error: message });
    }
  });

  app.delete("/api/sessions/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    disposeRuntime(id);
    forgetSessionSlashCommands(id);
    releaseUserConsole(id);
    // A card deleted from the board takes its task with it (context, `from`
    // links, env leases), not only the chat row.
    const task = await boardWs.leadTaskOfSession(id);
    const ok = await deleteSession(id);
    if (!ok) return reply.code(404).send({ error: "Not found" });
    if (task) await boardWs.deleteTask(task.id);
    return { ok: true };
  });

  app.post("/api/sessions/:id/console/attach", async (req, reply) => {
    const { id } = req.params as { id: string };
    const detail = await getSessionDetail(id);
    if (!detail) return reply.code(404).send({ error: "Not found" });
    const body = z
      .object({
        cols: z
          .number()
          .int()
          .min(CONSOLE_TERMINAL_LIMITS.cols.min)
          .max(CONSOLE_TERMINAL_LIMITS.cols.max)
          .optional(),
        rows: z
          .number()
          .int()
          .min(CONSOLE_TERMINAL_LIMITS.rows.min)
          .max(CONSOLE_TERMINAL_LIMITS.rows.max)
          .optional(),
      })
      .parse(req.body ?? {});
    await attachUserConsole(id, detail.cwd, undefined, body);
    return { ok: true };
  });

  app.post("/api/sessions/:id/console/detach", async (req, reply) => {
    const { id } = req.params as { id: string };
    const detail = await getSessionDetail(id);
    if (!detail) return reply.code(404).send({ error: "Not found" });
    releaseUserConsole(id);
    return { ok: true };
  });

  app.get("/api/sessions/:id/git/status", async (req, reply) => {
    const { id } = req.params as { id: string };
    const q = z.object({ summary: z.enum(["0", "1"]).optional() }).parse(req.query ?? {});
    const cwd = await getSessionCwd(id);
    if (cwd === null) return reply.code(404).send({ error: "Not found" });
    return getGitStatus(cwd, { summary: q.summary === "1" });
  });

  // The working-tree side of a diff is the editor buffer; this is the other side.
  app.get("/api/sessions/:id/git/file", async (req, reply) => {
    const { id } = req.params as { id: string };
    const q = z
      .object({ path: z.string().min(1).max(4096), rev: z.string().max(200).optional() })
      .parse(req.query ?? {});
    const cwd = await getSessionCwd(id);
    if (cwd === null) return reply.code(404).send({ error: "Not found" });
    return getGitFileText(cwd, q.path, q.rev);
  });

  /**
   * One side of a change as bytes: the panel reads a picture in place of the
   * "binary file" note it used to answer. `rev` names the revision and its
   * absence the working copy; `info=1` answers what is there — a new file has no
   * copy in the revision, a deleted one none on disk — without moving bytes.
   */
  app.get("/api/sessions/:id/git/blob", async (req, reply) => {
    const { id } = req.params as { id: string };
    const q = z
      .object({
        path: z.string().min(1).max(4096),
        rev: z.string().max(200).optional(),
        info: z.enum(["0", "1"]).optional(),
      })
      .parse(req.query ?? {});
    const cwd = await getSessionCwd(id);
    if (cwd === null) return reply.code(404).send({ error: "Not found" });
    const bytes = await getGitFileBytes(cwd, q.path, q.rev);
    const mime = previewMime(q.path);
    if (q.info === "1") {
      return { exists: bytes !== null, size: bytes?.length ?? 0, mime };
    }
    if (!bytes) return reply.code(404).send({ error: "Not found" });
    // A revision never changes; the working copy changes on every save.
    reply.header("Cache-Control", q.rev ? "private, max-age=600" : "no-store");
    if (mime) return reply.type(mime).send(bytes);
    return reply
      .header(
        "Content-Disposition",
        `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(q.path))}`,
      )
      .type("application/octet-stream")
      .send(bytes);
  });

  app.get("/api/sessions/:id/git/diff", async (req, reply) => {
    const { id } = req.params as { id: string };
    const q = z.object({ path: z.string().max(4096).optional() }).parse(req.query ?? {});
    const cwd = await getSessionCwd(id);
    if (cwd === null) return reply.code(404).send({ error: "Not found" });
    return { diff: await getGitDiff(cwd, q.path) };
  });

  app.get("/api/sessions/:id/git/log", async (req, reply) => {
    const { id } = req.params as { id: string };
    const q = z
      .object({
        limit: z.coerce.number().int().min(1).max(200).optional(),
        skip: z.coerce.number().int().min(0).max(100000).optional(),
        /** Repeated: the history filter may keep several branches at once. */
        branch: z.union([z.string().max(200), z.array(z.string().max(200))]).optional(),
      })
      .parse(req.query ?? {});
    const cwd = await getSessionCwd(id);
    if (cwd === null) return reply.code(404).send({ error: "Not found" });
    const branches = q.branch === undefined ? [] : Array.isArray(q.branch) ? q.branch : [q.branch];
    return getGitLog(cwd, { limit: q.limit, skip: q.skip, branches });
  });

  app.get("/api/sessions/:id/git/show", async (req, reply) => {
    const { id } = req.params as { id: string };
    const q = z
      .object({
        rev: z.string().min(4).max(64),
        path: z.string().min(1).max(4096).optional(),
      })
      .parse(req.query ?? {});
    const cwd = await getSessionCwd(id);
    if (cwd === null) return reply.code(404).send({ error: "Not found" });
    return { diff: await getGitShow(cwd, q.rev, q.path) };
  });

  app.get("/api/sessions/:id/git/commit", async (req, reply) => {
    const { id } = req.params as { id: string };
    const q = z.object({ rev: z.string().min(4).max(64) }).parse(req.query ?? {});
    const cwd = await getSessionCwd(id);
    if (cwd === null) return reply.code(404).send({ error: "Not found" });
    const commit = await getGitCommitDetail(cwd, q.rev);
    if (!commit) return reply.code(404).send({ error: "Commit not found" });
    return { detail: commit };
  });

  app.post("/api/sessions/:id/git/checkout", async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z
      .union([
        z.object({
          branch: z.string().min(1).max(255),
          create: z.boolean().optional(),
          /** Where a new branch starts; the current HEAD when it is absent. */
          start: z.string().min(1).max(64).optional(),
        }),
        z.object({ rev: z.string().min(7).max(64) }),
      ])
      .parse(req.body);
    const cwd = await getSessionCwd(id);
    if (cwd === null) return reply.code(404).send({ error: "Not found" });
    const result =
      "rev" in body
        ? await checkoutGitRevision(cwd, body.rev)
        : await checkoutGitBranch(cwd, body.branch, { create: body.create, startPoint: body.start });
    if (!result.ok) return reply.code(400).send({ error: result.error ?? "Checkout failed" });
    return { ok: true, status: await getGitStatus(cwd) };
  });

  app.post("/api/sessions/:id/git/stage", async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z
      .object({
        paths: z.array(z.string().min(1).max(4096)).min(1).max(MAX_GIT_PATHS),
        staged: z.boolean(),
      })
      .parse(req.body);
    const cwd = await getSessionCwd(id);
    if (cwd === null) return reply.code(404).send({ error: "Not found" });
    const result = await setGitStage(cwd, body.paths, body.staged);
    if (!result.ok) return reply.code(400).send({ error: result.error ?? "Stage failed" });
    return { ok: true, status: await getGitStatus(cwd) };
  });

  app.post("/api/sessions/:id/git/commit", async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z.object({ message: z.string().min(1).max(5000) }).parse(req.body);
    const cwd = await getSessionCwd(id);
    if (cwd === null) return reply.code(404).send({ error: "Not found" });
    const result = await commitGit(cwd, body.message);
    if (!result.ok) {
      req.log.warn({ sessionId: id, cwd: cwd, error: result.error }, "git commit failed");
      return reply.code(400).send({ error: result.error ?? "Commit failed" });
    }
    return { ok: true, status: await getGitStatus(cwd) };
  });

  app.post("/api/sessions/:id/git/sync", async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z.object({ action: z.enum(["fetch", "pull", "push"]) }).parse(req.body);
    const cwd = await getSessionCwd(id);
    if (cwd === null) return reply.code(404).send({ error: "Not found" });
    const result = await syncGit(cwd, body.action);
    if (!result.ok && !result.conflict) {
      req.log.warn(
        { sessionId: id, cwd: cwd, action: body.action, error: result.error },
        "git sync failed",
      );
      return reply.code(400).send({ error: result.error ?? "Sync failed" });
    }
    return {
      ok: result.ok,
      conflict: result.conflict ?? false,
      output: result.output ?? "",
      status: await getGitStatus(cwd),
    };
  });

  app.post("/api/sessions/:id/git/merge", async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z
      .object({
        from: z.string().min(1).max(255),
        /** Branch that receives the merge; the checked-out one when absent. */
        into: z.string().min(1).max(255).optional(),
      })
      .parse(req.body);
    const cwd = await getSessionCwd(id);
    if (cwd === null) return reply.code(404).send({ error: "Not found" });
    const result = await mergeGitBranch(cwd, body.from, { into: body.into });
    // A merge stopped by conflicts is the question the reader answers next, not
    // a failed request — same shape as a pull that stops on a conflict.
    if (!result.ok && !result.conflict) {
      req.log.warn(
        { sessionId: id, cwd: cwd, from: body.from, into: body.into, error: result.error },
        "git merge failed",
      );
      return reply.code(400).send({ error: result.error ?? "Merge failed" });
    }
    return {
      ok: result.ok,
      conflict: result.conflict ?? false,
      output: result.output ?? "",
      status: await getGitStatus(cwd),
    };
  });

  app.post("/api/sessions/:id/git/stash", async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z
      .object({
        action: z.enum(["push", "pop"]),
        message: z.string().max(500).optional(),
      })
      .parse(req.body);
    const cwd = await getSessionCwd(id);
    if (cwd === null) return reply.code(404).send({ error: "Not found" });
    const result = await stashGit(cwd, body.action, body.message);
    if (!result.ok) return reply.code(400).send({ error: result.error ?? "Stash failed" });
    return { ok: true, output: result.output ?? "", status: await getGitStatus(cwd) };
  });

  app.post("/api/sessions/:id/git/commit-action", async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z
      .object({
        action: z.enum(["revert", "cherry-pick"]),
        rev: z.string().min(7).max(64),
      })
      .parse(req.body);
    const cwd = await getSessionCwd(id);
    if (cwd === null) return reply.code(404).send({ error: "Not found" });
    const result = await applyGitCommitAction(cwd, body.action, body.rev);
    if (!result.ok) return reply.code(400).send({ error: result.error ?? "Git action failed" });
    return { ok: true, output: result.output ?? "", status: await getGitStatus(cwd) };
  });

  app.post("/api/sessions/:id/git/create-branch", async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z
      .object({
        rev: z.string().min(7).max(64),
        branch: z.string().min(1).max(255),
      })
      .parse(req.body);
    const cwd = await getSessionCwd(id);
    if (cwd === null) return reply.code(404).send({ error: "Not found" });
    const result = await createGitBranchAt(cwd, body.branch, body.rev);
    if (!result.ok) return reply.code(400).send({ error: result.error ?? "Create branch failed" });
    return { ok: true, status: await getGitStatus(cwd) };
  });

  app.post("/api/sessions/:id/git/create-tag", async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z
      .object({
        rev: z.string().min(7).max(64),
        tag: z.string().min(1).max(255),
      })
      .parse(req.body);
    const cwd = await getSessionCwd(id);
    if (cwd === null) return reply.code(404).send({ error: "Not found" });
    const result = await createGitTagAt(cwd, body.tag, body.rev);
    if (!result.ok) return reply.code(400).send({ error: result.error ?? "Create tag failed" });
    return { ok: true, status: await getGitStatus(cwd) };
  });

  app.post("/api/sessions/:id/git/delete-branch", async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z
      .object({
        branch: z.string().min(1).max(255),
        /** Repeat call after the reader confirms losing an unmerged branch. */
        force: z.boolean().optional(),
      })
      .parse(req.body);
    const cwd = await getSessionCwd(id);
    if (cwd === null) return reply.code(404).send({ error: "Not found" });
    const result = await deleteGitBranch(cwd, body.branch, { force: body.force });
    // A branch git refuses to drop because nothing else has its commits is the
    // question the reader answers next, not a failed request — same shape as a
    // pull that stops on a conflict: 200 with the outcome and the fresh status.
    if (!result.ok && !result.unmerged) {
      req.log.warn(
        { sessionId: id, cwd: cwd, branch: body.branch, error: result.error },
        "git branch delete failed",
      );
      return reply.code(400).send({ error: result.error ?? "Delete branch failed" });
    }
    return {
      ok: result.ok,
      unmerged: result.unmerged ?? false,
      status: await getGitStatus(cwd),
    };
  });

  app.post("/api/sessions/:id/git/rename-branch", async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z
      .object({
        branch: z.string().min(1).max(255),
        next: z.string().min(1).max(255),
      })
      .parse(req.body);
    const cwd = await getSessionCwd(id);
    if (cwd === null) return reply.code(404).send({ error: "Not found" });
    const result = await renameGitBranch(cwd, body.branch, body.next);
    if (!result.ok) {
      req.log.warn(
        { sessionId: id, cwd: cwd, branch: body.branch, next: body.next, error: result.error },
        "git branch rename failed",
      );
      return reply.code(400).send({ error: result.error ?? "Rename branch failed" });
    }
    return { ok: true, status: await getGitStatus(cwd) };
  });

  app.post("/api/sessions/:id/git/discard", async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z
      .object({
        paths: z.array(z.string().min(1).max(4096)).min(1).max(MAX_GIT_PATHS),
      })
      .parse(req.body);
    const cwd = await getSessionCwd(id);
    if (cwd === null) return reply.code(404).send({ error: "Not found" });
    const result = await discardGitChanges(cwd, body.paths);
    if (!result.ok) return reply.code(400).send({ error: result.error ?? "Discard failed" });
    return { ok: true, status: await getGitStatus(cwd) };
  });

  app.post("/api/sessions/:id/git/delete", async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z
      .object({
        paths: z.array(z.string().min(1).max(4096)).min(1).max(MAX_GIT_PATHS),
      })
      .parse(req.body);
    const cwd = await getSessionCwd(id);
    if (cwd === null) return reply.code(404).send({ error: "Not found" });
    const result = await deleteGitFiles(cwd, body.paths);
    if (!result.ok) return reply.code(400).send({ error: result.error ?? "Delete failed" });
    return { ok: true, status: await getGitStatus(cwd) };
  });

  app.post("/api/sessions/:id/git/ignore", async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z
      .object({
        paths: z.array(z.string().min(1).max(4096)).min(1).max(MAX_GIT_PATHS),
      })
      .parse(req.body);
    const cwd = await getSessionCwd(id);
    if (cwd === null) return reply.code(404).send({ error: "Not found" });
    const result = await addGitIgnoreEntries(cwd, body.paths);
    if (!result.ok) return reply.code(400).send({ error: result.error ?? "Add to .gitignore failed" });
    return { ok: true, added: result.added, status: await getGitStatus(cwd) };
  });

  app.get("/api/sessions/:id/git/lines", async (req, reply) => {
    const { id } = req.params as { id: string };
    const q = z
      .object({
        path: z.string().min(1).max(4096),
        start: z.coerce.number().int().min(1),
        end: z.coerce.number().int().min(1),
        side: z.enum(["old", "new"]),
        mode: z.enum(["working", "commit"]),
        rev: z.string().min(4).max(64).optional(),
      })
      .parse(req.query ?? {});
    const cwd = await getSessionCwd(id);
    if (cwd === null) return reply.code(404).send({ error: "Not found" });
    if (q.mode === "commit" && !q.rev) return reply.code(400).send({ error: "rev required" });
    const result = await getGitFileLines(
      cwd,
      q.path,
      q.start,
      q.end,
      q.side,
      q.mode === "commit" ? { mode: "commit", rev: q.rev! } : { mode: "working" },
    );
    if (!result) return reply.code(404).send({ error: "Lines not available" });
    return result;
  });

  app.get("/api/sessions/:id/git/blame", async (req, reply) => {
    const { id } = req.params as { id: string };
    const q = z.object({ path: z.string().min(1).max(4096) }).parse(req.query ?? {});
    const cwd = await getSessionCwd(id);
    if (cwd === null) return reply.code(404).send({ error: "Not found" });
    const blame = await getGitBlame(cwd, q.path);
    if (!blame) return reply.code(404).send({ error: "Blame not available" });
    return { blame };
  });

  /** Stage a pasted/uploaded file; returns a path attachment. A board task's
   *  files land in acpio's own data folder — the task is worked in the user's
   *  project, and their repository must not collect the task's attachments. */
  app.post("/api/sessions/:id/attachments/upload", async (req, reply) => {
    const { id } = req.params as { id: string };
    // The client posts the blob itself; name/mime ride in headers so no base64
    // (and no giant JSON body) is involved. The body arrives as the request
    // stream and is piped to disk by the service — so an answer sent before a
    // byte of it is read still reaches the client (an unread body would keep
    // the socket busy and turn the refusal into a network error).
    const stream = req.body as Readable | undefined;
    const drain = () => {
      if (stream && typeof stream.resume === "function") stream.resume();
    };
    const detail = await getSessionDetail(id);
    if (!detail) {
      drain();
      return reply.code(404).send({ error: "Not found" });
    }
    if (!stream || typeof stream.pipe !== "function") {
      return reply.code(400).send({ error: "Empty upload" });
    }
    // A body that announces more than the ceiling is refused before a byte of
    // it is written; one that does not is caught while it streams.
    const declared = Number(headerValue(req.headers["content-length"]));
    if (Number.isFinite(declared) && declared > MAX_ATTACH_UPLOAD_BYTES) {
      drain();
      return reply.code(413).send({ error: "File too large" });
    }
    const name = decodeHeaderFileName(req.headers["x-file-name"]).trim();
    if (!name) {
      drain();
      return reply.code(400).send({ error: "Missing file name" });
    }
    const mime = headerValue(req.headers["x-file-mime"]).trim();
    try {
      const saved = detail.boardId
        ? await stageAcpioUpload(id, { name, mime, stream })
        : await stageSessionUpload(
            id,
            detail.cwd,
            { name, mime, stream },
            (await getSettings()).attachmentsDir,
          );
      // A board task keeps the file on itself: its first turn carries what
      // the task was created with, however long the card waits in Todo.
      if (detail.boardId && !detail.startedAt) {
        await addTaskAttachments(id, [{ name: saved.name, path: saved.path }]);
      }
      return { name: saved.name, path: saved.path, size: saved.size };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (message === "File too large") {
        return reply.code(413).send({ error: message });
      }
      return reply.code(400).send({ error: message || "Upload failed" });
    }
  });

  /** Files a reader copied in the file manager, by their real paths.
   *
   * A right-click paste row cannot get them out of the browser: Chromium hands
   * `navigator.clipboard.read()` an item with no types at all for a copied file
   * list, and the files only ever arrive in a `paste` event — which a click
   * cannot raise. The server runs on the same machine, so it asks the OS, and
   * the file rides into the prompt as a path: no upload, no size limit. Answers
   * an empty list when the client is on another machine (its clipboard is not
   * this one's) and wherever the clipboard cannot be read at all. */
  app.get("/api/clipboard/files", async (req, reply) => {
    if (!isLoopbackClient(req)) return reply.code(403).send({ error: "Local only" });
    return { files: await clipboardAttachments() };
  });

  /** Drop a file the composer staged and the reader then removed before
   *  sending: with the chip gone nothing would read those bytes, so a paste
   *  per attempt would leave them in the folder for good. Only this session's
   *  own staging folders are reachable — a file the user attached from the
   *  server keeps living where it lives. */
  app.delete("/api/sessions/:id/attachments", async (req, reply) => {
    const { id } = req.params as { id: string };
    const q = req.query as { path?: string };
    const stagedPath = (q.path ?? "").trim();
    if (!stagedPath || stagedPath.length > 4096) {
      return reply.code(400).send({ error: "Invalid path" });
    }
    const detail = await getSessionDetail(id);
    if (!detail) return reply.code(404).send({ error: "Not found" });
    const removed = await discardStagedUpload(
      id,
      detail.cwd,
      stagedPath,
      (await getSettings()).attachmentsDir,
    );
    if (!removed) return reply.code(404).send({ error: "Not found" });
    return { ok: true };
  });

  app.post("/api/sessions/:id/prompt", async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z
      .object({
        // Empty text is allowed when files ride along: pictures without a
        // caption are a prompt of their own.
        text: z.string(),
        editMessageId: z.string().uuid().optional(),
        // How to reach an agent that is already working. `queue` (the default,
        // and what an older client always meant) waits for the whole turn;
        // `steer` stops it now; `afterStep` folds the text into it.
        delivery: z.enum(["queue", "steer", "afterStep"]).optional(),
        // The harness's own prompt: it drives a turn but leaves no user message
        // in the transcript — the reader clicked a button, they typed nothing.
        internal: z.boolean().optional(),
        attachments: z
          .array(
            z.object({
              name: z.string().min(1).max(255),
              path: z.string().min(1).max(4096),
            }),
          )
          .max(8)
          .optional(),
      })
      .refine((v) => v.text.trim().length > 0 || (v.attachments?.length ?? 0) > 0, {
        message: "text or attachments required",
        path: ["text"],
      })
      .parse(req.body);
    const detail = await getSessionDetail(id);
    if (!detail) return reply.code(404).send({ error: "Not found" });
    const settings = await getSettings();
    // A harness the user switched off must not be driven through an old chat
    // either - regardless of what the stale client believes about availability.
    if (harnessRefusesWork(detail.provider, settings)) {
      return sendAgentOffline(req, reply);
    }

    const defaultTitle = defaultSessionTitle(settings.locale);
    // A title the system derived itself — the placeholder, the board
    // description's first line, or this very message — may be rewritten by a
    // model. A name the user chose may not.
    const titleIsDefault =
      detail.title === defaultTitle || detail.title === "Новый чат" || detail.title === "New chat";
    const descTitle = detail.taskDescription
      ? titleFromTaskDescription(detail.taskDescription)
      : "";
    const titleIsAuto =
      titleIsDefault || (descTitle !== "" && detail.title === descTitle);
    // `/commit-en` alone is a command, not words: the sanitizer eats the
    // command and leaves nothing to title from. The command's own description —
    // a skill's — says what the chat is about, so it titles it instead; the
    // list is whatever this chat's composer already offered.
    const messageTitle =
      titleFromUserText(body.text) ||
      titleFromSlashCommand(body.text, getSessionSlashCommands(id));
    // `detail` predates this prompt's own message: an empty list means this is
    // the first message of the chat, the only place a title may be refined.
    const firstMessage = detail.messages.length === 0;
    const aiTitle =
      settings.chatAutoTitle && titleIsAuto && firstMessage
        ? titleIsDefault
          ? messageTitle || undefined
          : body.text
        : undefined;
    // Pictures the task was created with ride along with its first turn: the
    // form that uploaded them is long gone by the time the card starts. Once
    // the task has started, they belong to that first message and are never
    // attached again — the chat's own attachment flow takes over from there.
    const taskAttachments = detail.startedAt ? [] : (detail.taskAttachments ?? []);
    const alreadySent = new Set((body.attachments ?? []).map((a) => a.path));
    const attachments = [
      ...(body.attachments ?? []),
      ...taskAttachments.filter((a) => !alreadySent.has(a.path)),
    ];
    // The column the card stands in may carry instructions of its own («проведи
    // ревью»): they ride in this turn's tail, after the reader's words — once
    // per column, on the card's first turn there, because the instructions are
    // a phase the chat has already been told about (`boardColumnNoteOnce`).
    // The harness's own prompts (the plan's approval) take none — those are the
    // app talking, not a step of the workflow the reader arranged.
    const columnNote =
      detail.boardId && !body.internal
        ? await boardColumnNoteOnce(detail.boardId, id, detail, settings.locale)
        : null;
    void runPrompt(id, body.text, {
      provider: detail.provider,
      cwd: detail.cwd,
      mode: detail.mode,
      editMessageId: body.editMessageId,
      delivery: body.delivery,
      internal: body.internal,
      ...(columnNote ? { columnNote } : {}),
      attachments: attachments.length ? attachments : undefined,
      // A note the reader never typed must not name the chat either.
      titleHint: titleIsDefault && !body.internal ? body.text : undefined,
      aiTitle: body.internal ? undefined : aiTitle,
    }).catch((err) => {
      // A chat closed or restarted under a running prompt dies mid-turn by our
      // own hand; the turn's own error part already says so in the chat.
      if (isShutdownFailure(id, err)) return;
      console.error("prompt failed", err);
    });

    return { ok: true, status: "running" };
  });

  /** Whether the server process still has a live turn for this chat. The DB row can
   *  lag behind it, so a client that reloaded asks here instead of trusting status. */
  app.get("/api/sessions/:id/turn", async (req) => {
    const { id } = req.params as { id: string };
    return getLiveTurnState(id) ?? { running: false, waiting: false };
  });

  app.get("/api/sessions/:id/attachments/:fileId", async (req, reply) => {
    const { id, fileId } = req.params as { id: string; fileId: string };
    // \w is ASCII-only — fileIds from real filenames may contain Cyrillic etc.
    if (!/^[\p{L}\p{N}_.\- ]{1,120}$/u.test(fileId)) {
      return reply.code(400).send({ error: "Invalid file id" });
    }
    const detail = await getSessionDetail(id);
    if (!detail) return reply.code(404).send({ error: "Not found" });
    const cwdRoot = path.resolve(detail.cwd);

    // Attachments are read in place: the file part stores the absolute path.
    let filePath: string | null = null;
    try {
      const rows = await db
        .select({ payload: messageParts.payload })
        .from(messageParts)
        .innerJoin(messages, eq(messageParts.messageId, messages.id))
        .where(and(eq(messages.sessionId, id), eq(messageParts.type, "file")));
      const part = rows.find(
        (r) => (r.payload as { fileId?: string } | null)?.fileId === fileId,
      );
      const p = part?.payload as { path?: unknown } | null;
      if (typeof p?.path === "string" && p.path.trim()) {
        filePath = path.resolve(p.path);
      }
    } catch {
      // DB read failure — fall through to a 404
    }
    // Files were attached by the user; serve only absolute paths on this machine.
    if (!filePath || !path.isAbsolute(filePath)) {
      return reply.code(404).send({ error: "Not found" });
    }
    try {
      await fsp.access(filePath);
    } catch {
      return reply.code(404).send({ error: "Not found" });
    }
    // ?inline=1 lets the viewers render the file themselves: serve the types a
    // browser draws — pictures, video, audio, PDF — with their real content-type
    // and no attachment disposition, the same set the git pane inlines (see
    // mediaTypes). Anything else would be our origin running foreign markup, so
    // it stays a download.
    const q = req.query as { inline?: string };
    const inline = q.inline === "1";
    const mime = inline ? previewMime(filePath) : null;
    if (mime) {
      return reply.type(mime).send(await fsp.readFile(filePath));
    }
    reply.header(
      "Content-Disposition",
      `attachment; filename*=UTF-8''${encodeURIComponent(fileId)}`,
    );
    return reply.type("application/octet-stream").send(await fsp.readFile(filePath));
  });

  /** A file the agent's own text points at — `![shot](path)` in an answer, or
   *  the picture behind a generated-image event. The route above can only serve
   *  a blob the composer uploaded (it looks the id up among the `file` parts),
   *  so a picture the agent saved itself had no way to reach the reader: a local
   *  path in markdown is dropped by the browser's URL rules and no route served
   *  those bytes. Relative paths resolve against the chat folder, which is the
   *  agent's own cwd; absolute ones are read in place, exactly like an
   *  attachment's stored path (and the agent can already print any local file
   *  into the chat, so this reaches no further than the chat itself). */
  app.get("/api/sessions/:id/file", async (req, reply) => {
    const { id } = req.params as { id: string };
    const q = req.query as { path?: string; inline?: string };
    const raw = (q.path ?? "").trim();
    if (!raw || raw.length > 4096) {
      return reply.code(400).send({ error: "Invalid path" });
    }
    const detail = await getSessionDetail(id);
    if (!detail) return reply.code(404).send({ error: "Not found" });
    const filePath = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(detail.cwd, raw);
    try {
      if (!(await fsp.stat(filePath)).isFile()) throw new Error("not a file");
    } catch {
      return reply.code(404).send({ error: "Not found" });
    }
    // Same split the attachment route makes: ?inline=1 renders the types a
    // browser draws itself, everything else downloads. A path is not a version,
    // though: the agent that re-saves `shot.png` and answers again writes the
    // same URL, so the answer must never be reused — otherwise the next message
    // shows the bytes of the previous one until the reader reloads.
    reply.header("Cache-Control", "no-store");
    const mime = q.inline === "1" ? previewMime(filePath) : null;
    if (mime) {
      return reply.type(mime).send(await fsp.readFile(filePath));
    }
    reply.header(
      "Content-Disposition",
      `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(filePath))}`,
    );
    return reply.type("application/octet-stream").send(await fsp.readFile(filePath));
  });

  /** A picture the chat could not draw.
   *
   * The reader's browser is the only witness of the failure no disk check can
   * prove: a file with a picture's name whose bytes are not a picture (a saved
   * error page, a half-written screenshot) serves fine and still draws nothing,
   * and the element says so — `MarkdownImage` reports it here. The other two
   * failures are read off the same file (see `pictureFailure`), so which one it
   * was is decided here; what cannot be decided is left as "a file that looks
   * like a picture, and the reader's browser still could not open it".
   *
   * Only the chat's newest answer counts: a picture of a message the reader
   * scrolled back to belongs to history, not to the model's last link, and a
   * note about it would interrupt the next turn with a year-old path. */
  app.post("/api/sessions/:id/picture-failed", async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z
      .object({
        /** The markdown destination as the answer wrote it — a path, or a URL. */
        src: z.string().min(1).max(4096),
        messageId: z.string().uuid().optional(),
      })
      .parse(req.body);
    const detail = await getSessionDetail(id);
    if (!detail) return reply.code(404).send({ error: "Not found" });
    if (body.messageId) {
      const last = detail.messages.filter((m) => m.role === "assistant").at(-1);
      if (last?.id !== body.messageId) return { ok: true, noted: false };
    }
    // A destination that is not a path is a URL the browser fetched itself, so
    // the file is not what failed — and there is nothing here to look at.
    const local = localPathOf(body.src);
    const reason = local ? ((await pictureFailure(local, detail.cwd)) ?? "unreadable") : "unreadable";
    await addBrokenPictures(id, [{ path: local ?? body.src.trim(), reason }]);
    return { ok: true, noted: true };
  });

  app.post("/api/sessions/:id/cancel", async (req) => {
    const { id } = req.params as { id: string };
    await cancelPrompt(id);
    return { ok: true };
  });

  /** «Send now» on a message another chat left in this chat's queue: it goes
   *  before the turn that holds the chat today instead of waiting for it. */
  app.post("/api/sessions/:id/queue/:messageId/deliver", async (req, reply) => {
    const { id, messageId } = req.params as { id: string; messageId: string };
    const detail = await getSessionDetail(id);
    if (!detail) return reply.code(404).send({ error: "Not found" });
    const delivered = await deliverQueuedMessage(id, messageId);
    if (!delivered) return reply.code(409).send({ error: "Message is not queued" });
    return { ok: true };
  });

  app.post("/api/sessions/:id/model", async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z
      .object({
        model: z.string().min(1),
        params: z.record(z.string()).optional(),
      })
      .parse(req.body);
    const detail = await getSessionDetail(id);
    if (!detail) return reply.code(404).send({ error: "Not found" });
    if (harnessRefusesWork(detail.provider, await getSettings())) {
      return sendAgentOffline(req, reply);
    }
    return setSessionModel(id, body.model, body.params);
  });

  app.post("/api/sessions/:id/mode", async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z.object({ mode: z.enum(["agent", "plan", "ask"]) }).parse(req.body);
    const detail = await getSessionDetail(id);
    if (!detail) return reply.code(404).send({ error: "Not found" });
    if (harnessRefusesWork(detail.provider, await getSettings())) {
      return sendAgentOffline(req, reply);
    }
    return setSessionMode(id, body.mode);
  });

  /**
   * The plan file's own switches — the stage and the pace the panel draws — and
   * the file itself, for the panel's editor. The panel speaks to the agent
   * through `.acpio/plan.md` rather than through a second channel: the agent's
   * watcher sees the change exactly like a hand edit and republishes the plan.
   */
  app.post("/api/sessions/:id/plan", async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z
      .object({
        stage: z.enum(["draft", "applying"]).optional(),
        pacing: z.enum(["whole", "step"]).optional(),
        // The reader's own edit of the document: written verbatim, frontmatter
        // and all, because that is what editing the file means.
        text: z.string().optional(),
      })
      .parse(req.body);
    const target = await getPlanSession(id);
    if (!target) return reply.code(404).send({ error: "Not found" });
    const { chatId: owner } = target;
    const file = planFilePath(target.cwd);
    // Read first: `setPlanOptions` says `false` both for a missing file and for
    // bytes that did not change, and a switch already in that position is not
    // an error. Only a file that is really absent is one.
    const before = readPlan(file);
    // A file another chat owns is this chat's answer too: it has no plan file.
    if (!before || (before.chat && owner && before.chat !== owner)) {
      return reply.code(404).send({ error: "No plan file" });
    }
    // One file per folder, many chats in it: a file whose owner was never
    // recorded is claimed by the chat whose panel just spoke about it — that
    // panel is showing this plan, so the plan is this chat's.
    const claim = before.chat || !owner ? {} : { chat: owner };
    const switches = {
      ...(body.stage ? { stage: body.stage } : {}),
      ...(body.pacing ? { pacing: body.pacing } : {}),
      ...claim,
    };
    if (typeof body.text === "string") {
      await fsp.writeFile(file, body.text, "utf8");
      // The reader's own text is written verbatim; the owner is the one thing
      // the file needs from this chat to be followed again.
      if (!readPlan(file)?.chat) {
        setPlanOptions(file, claim, (await getSettings()).locale === "ru" ? "ru" : "en");
      }
    } else {
      setPlanOptions(file, switches, (await getSettings()).locale === "ru" ? "ru" : "en");
    }
    return { ok: true, plan: readPlan(file) ?? before };
  });

  /** The plan file as it is on disk — what the panel's editor opens. */
  app.get("/api/sessions/:id/plan", async (req, reply) => {
    const { id } = req.params as { id: string };
    const target = await getPlanSession(id);
    if (!target) return reply.code(404).send({ error: "Not found" });
    try {
      const file = planFilePath(target.cwd);
      // Another chat's plan is not this chat's file to open (see the POST above).
      const owner = readPlan(file)?.chat;
      if (owner && target.chatId && owner !== target.chatId) {
        return reply.code(404).send({ error: "No plan file" });
      }
      const text = await fsp.readFile(file, "utf8");
      return { ok: true, text };
    } catch {
      return reply.code(404).send({ error: "No plan file" });
    }
  });

  app.post("/api/sessions/:id/permissions/:requestId", async (req) => {
    const { id, requestId: rawRequestId } = req.params as { id: string; requestId: string };
    const body = z
      .object({
        optionId: z.string().min(1),
        requestId: z.string().min(1).optional(),
      })
      .parse(req.body);
    const requestId = body.requestId ?? decodeURIComponent(rawRequestId);
    answerPermission(id, requestId, body.optionId);
    return { ok: true };
  });

  app.post("/api/sessions/:id/answers/:requestId", async (req) => {
    const { id, requestId: rawRequestId } = req.params as { id: string; requestId: string };
    const body = z
      .object({
        result: z.record(z.unknown()),
        requestId: z.string().min(1).optional(),
      })
      .parse(req.body);
    const requestId = body.requestId ?? decodeURIComponent(rawRequestId);
    await answerQuestion(id, requestId, body.result);
    return { ok: true };
  });

  app.get("/api/diagnostics", async () => listDiagnosticsDumps());
  app.get("/api/diagnostics/default-dir", async () => ({
    path: defaultDiagnosticsDir(),
  }));
  app.post("/api/diagnostics/dump", async (req) => {
    const body = z
      .object({
        reason: z.string().max(80).optional(),
        note: z.string().max(2000).optional(),
        client: z.record(z.unknown()).optional(),
      })
      .parse(req.body ?? {});
    const meta = await writeDiagnosticsDump({
      reason: body.reason,
      note: body.note,
      client: body.client as Record<string, unknown> | undefined,
    });
    return { ok: true, dump: meta };
  });
  app.get("/api/diagnostics/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    const dump = await readDiagnosticsDump(id);
    if (!dump) return reply.code(404).send({ error: "Not found" });
    return dump;
  });
  // One dump as a file: the bytes the folder holds under the name the row
  // shows, so a report can be attached instead of pasted.
  app.get("/api/diagnostics/:id/download", async (req, reply) => {
    const { id } = req.params as { id: string };
    const file = await readDiagnosticsDumpFile(id);
    if (!file) return reply.code(404).send({ error: "Not found" });
    reply.header(
      "Content-Disposition",
      `attachment; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    );
    return reply
      .type("application/json; charset=utf-8")
      .header("Cache-Control", "no-store")
      .send(file.body);
  });
  app.delete("/api/diagnostics/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    const ok = await deleteDiagnosticsDump(id);
    if (!ok) return reply.code(404).send({ error: "Not found" });
    return { ok: true };
  });

  // The wire log: a switch a human flips and the archive Support asks for. The
  // agent re-reads its switch file every few seconds, so a toggle here takes
  // effect mid-chat — no restart, which is what makes "turn it on and send me
  // the zip" a sentence one can say to someone else.
  app.get("/api/wire-log", async () => wireLogStatus());
  app.post("/api/wire-log", async (req) => {
    const body = z
      .object({ mode: z.enum(["off", "summary", "full"]) })
      .parse(req.body ?? {});
    writeWireLogMode(body.mode);
    return wireLogStatus();
  });
  // `?session=<first 8 of the id>` narrows the archive to one chat: the warning
  // a chat shows about its own moving head hands over exactly those files.
  app.get("/api/wire-log/archive", async (req, reply) => {
    try {
      const query = z.object({ session: z.string().trim().max(64).optional() }).parse(req.query ?? {});
      // `?session=` is a chat as the app knows it; the log knows it by the id its
      // agent ran under. A chat that never started one (a harness logging its own
      // way) falls back to the query as given.
      const logId = query.session ? await wireLogChatId(query.session) : null;
      const archive = buildWireLogArchive(logId ?? query.session);
      reply.header(
        "Content-Disposition",
        `attachment; filename*=UTF-8''${encodeURIComponent(archive.fileName)}`,
      );
      return reply.type("application/zip").header("Cache-Control", "no-store").send(archive.buffer);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return reply.code(413).send({ error: message });
    }
  });

  app.get("/ws", { websocket: true }, async (socket) => {
    const client = addWsClient(socket);
    socket.send(JSON.stringify({ type: "pong" }));

    socket.on("message", (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as {
          type?: string;
          sessionId?: string;
          data?: string;
          cols?: number;
          rows?: number;
        };
        if (msg.type === "ping") {
          socket.send(JSON.stringify({ type: "pong" }));
          return;
        }
        if (msg.type === "subscribe" && msg.sessionId) {
          subscribeClient(client, msg.sessionId);
          // The subscriber may have missed live prompts while its socket was
          // down — re-emit whatever is still waiting on the user. Turn status is
          // reconciled over REST (`GET /api/sessions/:id/turn`), not by broadcasting.
          replayPendingInteractive(msg.sessionId);
          return;
        }
        if (msg.type === "unsubscribe" && msg.sessionId) {
          unsubscribeClient(client, msg.sessionId);
          return;
        }
        if (msg.type === "process.input" && msg.sessionId && typeof msg.data === "string") {
          const sessionId = msg.sessionId;
          if (!writeUserConsole(sessionId, msg.data)) {
            // The panel is attached to a shell that is no longer here (the server
            // restarted, the shell exited, the profile changed). Keystrokes must
            // not vanish into a terminal that looks alive: start one and let the
            // client reset its screen.
            void getSessionDetail(sessionId).then((detail) => {
              if (!detail) return;
              void reviveUserConsole(sessionId, detail.cwd);
            });
          }
          return;
        }
        if (
          msg.type === "process.resize" &&
          msg.sessionId &&
          typeof msg.cols === "number" &&
          typeof msg.rows === "number"
        ) {
          resizeUserConsole(msg.sessionId, msg.cols, msg.rows);
          return;
        }
        if (msg.type === "process.clear" && msg.sessionId) {
          const sessionId = msg.sessionId;
          void getSessionDetail(sessionId).then((detail) => {
            if (!detail) return;
            void resetUserConsole(sessionId, detail.cwd);
          });
          return;
        }
      } catch {
        // ignore
      }
    });
  });
}
