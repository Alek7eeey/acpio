import path from "node:path";
import fs from "node:fs";
import { readFile, stat } from "node:fs/promises";
import {
  isGenericToolTitle,
  isModelAccessError,
  isTokenizerEncodingError,
  tokenizerEncodingErrorHint,
  isPlaceholderSubagentTitle,
  extractSubagentLiveContent,
  modelDisplayName,
  modelForProvider,
  modelForSession,
  modelParamFamily,
  modelParamLabel,
  modelParamSectionName,
  modelParamsForProvider,
  modelParamsForSession,
  modelProviderFromValue,
  normalizeToolCallId,
  parseModelWire,
  modelIdFromValue,
  subagentFieldsFromRaw,
  textFromUnknown,
  toolDisplayTitle,
  type AdapterExtensionKind,
  type AcpSpendTotals,
  type AcpUsage,
  type AgentMode,
  type AgentProvider,
  type AppSettings,
  type BackgroundJobDto,
  type HarnessAdapter,
  type HarnessSessionDto,
  type ModelOption,
  type MessagePartDto,
  type ModelParamDto,
  type PromptDelivery,
  type SessionDetailDto,
  type SessionDto,
  type SlashCommandDto,
  type SubagentCardUpdate,
  titleFromSlashCommand,
  titleFromUserText,
  canonicalCwd,
  chatNoticeText,
  chatSettingsNoticeLines,
  resolveMcpServers,
  effectiveMcpServers,
  mcpServerEndpoint,
  mcpServersFingerprint,
  permissionOptionsLookLikeQuestion,
  questionPayloadFromPermission,
  elicitationResponseFromUiOutcome,
  elicitationSchemaToQuestionPayload,
  summarizeQuestionAnswer,
  type ElicitationQuestionPayload,
  type ElicitationRequestedSchema,
  type BoardTaskDto,
  type FlowNode,
  type FlowPatch,
} from "@acpio/shared";
import { defaultSessionTitle, errorMessage, t } from "@acpio/i18n";
import { getSettings, updateSettings } from "../services/settings.js";
import { discoverProjectMcp } from "../services/projectMcp.js";
import { appendDeepLog } from "../services/deepLogging.js";
import {
  appendPart,
  appendTextChunk,
  cancelPartIfOpen,
  createMessage,
  createSession,
  getPartPayload,
  getSessionDetail,
  listSessions,
  listSessionsByIds,
  replaceUserMessageText,
  truncateMessagesAfter,
  updatePart,
  updateSession,
  saveSessionUsage,
  claimBoardTaskTurn,
} from "../services/sessions.js";
import * as boardWs from "../services/boardWorkspaces.js";
import { refineSessionTitle } from "../services/chatTitle.js";
import {
  brokenPictures,
  snapshotMessageImages,
  type BrokenPicture,
} from "../services/messageSnapshots.js";
import { addBrokenPictures, takePictureNote } from "../services/pictureNote.js";
import { answerOutcomeFromText, formatQuestionNote } from "./questionRelay.js";
import { broadcastToSession } from "../services/wsHub.js";
import {
  backgroundJobNoteTail,
  formatBackgroundJobNote,
  resolveBackgroundMcp,
} from "../services/backgroundJobs.js";
import { pluginMcpServers } from "../services/plugins.js";
import {
  adapterCommand,
  adapters,
  getAdapter,
  isBuiltinFamily,
} from "../adapters/registry.js";
import {
  AcpClient,
  AcpClosedError,
  AcpRpcError,
  findModeConfigOption,
  findModelConfigOption,
  isSwitchableModeList,
  listAgentModes,
  listModelParamOptions,
  type AcpRequest,
  type ConfigOption,
  type PromptImageBlock,
} from "./AcpClient.js";
import {
  agentIdFromToolText,
  enrichCursorToolFromStore,
} from "./cursorSubagentLive.js";
import { findRecentCursorAgentId, findRecentCursorAgentIds, listCursorAcpSessions } from "@acpio/adapter-cursor";
import { listOmpSessions, readOmpSessionTranscript } from "@acpio/adapter-omp";
import {
  isAgentSlashPrompt,
  mergeSlashCommandLists,
  parseAvailableCommands,
  parseSlashPrompt,
} from "./slashCommands.js";

/** Map agent-reported mode ids onto our Agent / Plan / Ask switcher. */
export function coerceUiMode(raw: string): AgentMode | null {
  const v = String(raw ?? "").trim().toLowerCase();
  if (!v) return null;
  if (v === "agent" || v === "plan" || v === "ask") return v;
  if (v === "code" || v === "edit" || v === "default" || v === "normal") return "agent";
  if (v === "architect") return "plan";
  if (v === "chat" || v === "readonly" || v === "read-only" || v === "read") return "ask";
  return null;
}

async function applyAgentReportedMode(
  rt: SessionRuntime,
  rawModeId: string,
  opts?: { promptable?: boolean },
) {
  const mode = coerceUiMode(rawModeId);
  if (!mode) return;

  // First report from the agent is the session baseline — apply silently so we
  // don't pop a consent window on every connect/resume or mode echo.
  if (!rt.modeSynced) {
    rt.client?.applyReportedMode(mode);
    rt.modeSynced = true;
    const detail = await getSessionDetail(rt.sessionId);
    if (detail?.mode !== mode) {
      await updateSession(rt.sessionId, { mode });
      await updateSettings({ defaultMode: mode });
    }
    return;
  }

  const detail = await getSessionDetail(rt.sessionId);
  const current = (detail?.mode ?? "agent") as AgentMode;
  // Idempotent echo (e.g. config_options repeating the active mode) — no prompt.
  if (current === mode) {
    rt.client?.applyReportedMode(mode);
    return;
  }

  // Non-promptable genuine change (config sync) — apply silently.
  if (!opts?.promptable) {
    rt.client?.applyReportedMode(mode);
    await updateSession(rt.sessionId, { mode });
    await updateSettings({ defaultMode: mode });
    return;
  }

  // Genuine agent-initiated switch mid-conversation → ask the user first.
  const previousMode = current;
  const rpcId = `switch-mode-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const reqKey = requestIdFor(rt.sessionId, rpcId);

  broadcastToSession(rt.sessionId, {
    type: "question.request",
    sessionId: rt.sessionId,
    requestId: reqKey,
    kind: "switch_mode",
    payload: { mode, previousMode },
  });
  await updateSession(rt.sessionId, { status: "waiting" });

  const answer = await new Promise<{ outcome?: string } | undefined>((resolve) => {
    rt.pending.set(reqKey, {
      kind: "switch_mode",
      rpcId: reqKey,
      client: rt.client ?? null,
      mode,
      previousMode,
      resolve: (v) => resolve(v as { outcome?: string } | undefined),
    });
  });

  if (answer && answer.outcome === "accepted") {
    rt.client?.applyReportedMode(mode);
    await updateSession(rt.sessionId, { mode });
    await updateSettings({ defaultMode: mode });
  } else {
    // Rejected or cancelled: keep the current mode, best-effort revert on agent side.
    try {
      await rt.client?.setMode(previousMode);
    } catch {
      /* agent may not support a live set_mode */
    }
  }
}

/** Whether an ACP tool `kind` denotes a nested agent for this harness. */
function isSubagentToolKind(adapter: HarnessAdapter | null, kind: string): boolean {
  return adapter ? adapter.subagentToolKinds.includes(kind.trim().toLowerCase()) : false;
}

/** Whether an ACP tool update denotes a nested agent for this harness. */
function isSubagentToolUpdate(
  adapter: HarnessAdapter | null,
  kind: string,
  toolName?: string,
  title?: string,
  raw?: Record<string, unknown>,
): boolean {
  // OMP: the parent Task tool_call is only a spawn shell. Real cards (and live
  // tools) come from `_omp/agents/update` + `_omp/agents/progress`. Treating
  // Task as a subagent left a 3rd card once the shell completed before roster.
  if (adapter?.id === "omp") return false;
  if (isSubagentToolKind(adapter, kind)) return true;
  const name = (toolName ?? "").trim().toLowerCase();
  if (name && (isSubagentToolKind(adapter, name) || name === "task")) return true;
  // Cursor sometimes labels the spawn tool "Task: Subagent task" without kind.
  if (/^task\s*:/i.test((title ?? "").trim())) return true;
  // Cursor Task often arrives as kind=other with description+prompt args.
  if (kind.trim().toLowerCase() === "other" && raw) {
    const args = argsFromRaw(raw) as Record<string, unknown> | undefined;
    if (
      typeof args?.description === "string" &&
      args.description.trim() &&
      typeof args?.prompt === "string" &&
      args.prompt.trim()
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Real tool name from an ACP tool update's raw payload (runtime-narrowed).
 * ACP drafts spell it `toolName`; opencode sends `name` — both are the tool's
 * own name, so a harness renaming nothing gets recognized either way.
 */
function toolNameFromRaw(raw: Record<string, unknown> | undefined): string | undefined {
  const name = raw?.toolName ?? raw?.name;
  return typeof name === "string" ? name : undefined;
}

/** Tool call arguments from an ACP update raw (Cursor: `rawInput`). */
function argsFromRaw(raw: Record<string, unknown> | undefined): unknown {
  return raw?.rawInput ?? raw?.input ?? raw?.arguments;
}

function sortModelParams<T extends { id: string }>(params: T[]): T[] {
  const rank = (id: string) => {
    const family = modelParamFamily(id);
    if (family === "fast") return 0;
    if (family === "effort") return 1;
    if (family === "context") return 2;
    return 50;
  };
  return [...params].sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id));
}

export function toModelParams(options: ConfigOption[]): ModelParamDto[] {
  const standalone = listModelParamOptions(options).map((o) => ({
    id: o.id,
    name: modelParamSectionName(o.id, o.name),
    currentValue: o.currentValue,
    options:
      o.options && o.options.length
        ? o.options.map((opt) => ({
            value: opt.value,
            name: modelParamLabel(o.id, opt.value, opt.name),
          }))
        : o.type === "boolean"
          ? [
              { value: "false", name: modelParamLabel(o.id, "false") },
              { value: "true", name: modelParamLabel(o.id, "true") },
            ]
          : [],
  }));
  const fromWire = paramsFromModelWire(options);
  if (!standalone.length) return fromWire;
  if (!fromWire.length) return sortModelParams(standalone);

  const seenIds = new Set(standalone.map((p) => p.id));
  const seenFamilies = new Set(
    standalone.map((p) => modelParamFamily(p.id)).filter((f): f is NonNullable<typeof f> => f != null),
  );
  const extra = fromWire.filter((p) => {
    if (seenIds.has(p.id)) return false;
    const family = modelParamFamily(p.id);
    if (family && seenFamilies.has(family)) return false;
    return true;
  });
  return sortModelParams([...standalone, ...extra]);
}

/**
 * Cursor embeds per-model params directly in the model option values
 * ("composer-2.5[fast=true]", "grok-4.6[effort=high,fast=true]") instead of
 * exposing separate config options. Synthesize the picker entries from those
 * wires when the agent offers no standalone param options (OMP path above).
 *
 * Cursor only accepts EXACT listed wires, so a param's choices are the values
 * present in the wires of the current model's base — never a cross-model union
 * (a choice that is not listed would be silently rejected on apply).
 */
export function paramsFromModelWire(options: ConfigOption[]): ModelParamDto[] {
  const modelOpt = findModelConfigOption(options);
  const values = (modelOpt?.options ?? []).map((o) => o.value);
  const currentWire = String(modelOpt?.currentValue ?? "");
  const currentBase = parseModelWire(currentWire).base;
  if (!values.length || !currentBase) return [];

  const baseWires = values.filter((v) => parseModelWire(v).base === currentBase);
  if (!baseWires.length) return [];

  // param id → values seen in the current base's wires, in order of appearance.
  const byId = new Map<string, { seen: Map<string, number>; order: number }>();
  let order = 0;
  for (const value of baseWires) {
    for (const [id, v] of Object.entries(parseModelWire(value).params)) {
      let row = byId.get(id);
      if (!row) {
        row = { seen: new Map(), order: order++ };
        byId.set(id, row);
      }
      row.seen.set(v, (row.seen.get(v) ?? 0) + 1);
    }
  }
  if (!byId.size) return [];

  const current = parseModelWire(currentWire).params;
  const rank = (id: string) => {
    const family = modelParamFamily(id);
    if (family === "fast") return 0;
    if (family === "effort") return 1;
    if (family === "context") return 2;
    return 50;
  };
  const out: ModelParamDto[] = [];
  for (const [id, row] of [...byId.entries()].sort(
    (a, b) => rank(a[0]) - rank(b[0]) || a[1].order - b[1].order,
  )) {
    const optionValues = [...row.seen.keys()];
    if (!optionValues.length) continue;
    out.push({
      id,
      name: modelParamSectionName(id, undefined),
      currentValue: current[id] ?? optionValues[0],
      options: optionValues.map((value) => ({
        value,
        name: modelParamLabel(id, value, undefined),
      })),
    });
  }
  return out;
}

type ModeOption = { value: string; name: string };

function toModelList(options: ConfigOption[]): ModelOption[] {
  const modelOpt = findModelConfigOption(options);
  return (modelOpt?.options ?? []).map((o) => ({
    value: o.value,
    name: modelDisplayName(o.value, o.name),
    // The builtin agent sends the provider name explicitly (its value is
    // `providerId::modelId`, which carries no `/` prefix to derive from).
    provider: o.provider ?? modelProviderFromValue(o.value),
  }));
}

function toModesList(
  options: ConfigOption[],
  defaultModes: Array<{ value: string; name: string }>,
  sessionModes?: Array<{ value: string; name: string }>,
): ModeOption[] {
  const modes = listAgentModes(options, defaultModes, sessionModes);
  // Hide non-switchable lists (OMP's lone "default") from the client catalog.
  return isSwitchableModeList(modes) ? modes : [];
}

const deniedModelsByProvider = new Map<AgentProvider, Set<string>>();

function filterDeniedModels(provider: AgentProvider, models: ModelOption[]): ModelOption[] {
  const denied = deniedModelsByProvider.get(provider);
  if (!denied?.size) return models;
  return models.filter((m) => !denied.has(m.value));
}

function denyModel(provider: AgentProvider, model: string) {
  let denied = deniedModelsByProvider.get(provider);
  if (!denied) {
    denied = new Set();
    deniedModelsByProvider.set(provider, denied);
  }
  if (denied.has(model)) return;
  denied.add(model);
  if (modelsCacheFor(provider)) {
    const cache = modelsCacheFor(provider)!;
    const models = filterDeniedModels(provider, cache.models);
    const currentModel =
      cache.currentModel && !denied.has(cache.currentModel)
        ? cache.currentModel
        : models[0]?.value;
    rememberModels(provider, currentModel, models, cache.modelParams, cache.modes);
  }
}

function modelsCacheTtlMs(provider: AgentProvider): number {
  // A session may outlive its custom agent; fall back to the quiet TTL.
  const adapter = adapters.get(provider);
  return adapter?.cloudCatalog ? 2 * 60_000 : 24 * 60_000;
}

function finalizeModelList(provider: AgentProvider, acpModels: ModelOption[]): ModelOption[] {
  return filterDeniedModels(provider, acpModels);
}

function pickCurrentModel(
  models: ModelOption[],
  preferred?: string,
): string | undefined {
  if (preferred && models.some((m) => m.value === preferred)) return preferred;
  return models[0]?.value;
}

type PendingRequest = {
  resolve: (value: unknown) => void;
  kind: AcpRequest["kind"] | "switch_mode";
  /** Original JSON-RPC id from the agent (number | string) — do not re-parse from the URL key. */
  rpcId: string | number;
  /**
   * ACP client the request belongs to. A different (or missing) live client
   * means the original RPC is gone — a restarted server or respawned harness —
   * so the reply cannot be delivered and the turn must be re-driven instead.
   */
  client?: AcpClient | null;
  /** Question UI shown, but the ACP reply must use permission outcome shape. */
  respondAsPermission?: boolean;
  /** Form elicitation/create mapped to the inline question UI. */
  respondAsElicitation?: boolean;
  elicitationPayload?: ElicitationQuestionPayload;
  /** Set when this turn showed at least one form elicitation prompt. */
  elicitationTurn?: boolean;
  /** For synthetic switch_mode consents: requested and previous session mode. */
  mode?: AgentMode;
  previousMode?: AgentMode;
};

type TurnOpts = {
  provider: AgentProvider;
  cwd: string;
  mode: AgentMode;
  titleHint?: string;
  /**
   * Source text for a model-written title of THIS session's first message.
   * Absent when the setting is off, the title is not auto-derived (the user
   * renamed the chat), or this is not the first message.
   */
  aiTitle?: string;
  /** Edit existing user message: truncate later turns and regenerate. */
  editMessageId?: string;
  /** Files to attach to a NEW user message; paths on the server machine. */
  attachments?: AttachmentInput[];
  /**
   * Open the chat's stored agent session even when resume-on-restart is off.
   * A continuation after a crash is meaningless without the context the
   * interrupted turn was building, so it asks for the stored session outright.
   */
  forceRestore?: boolean;
  /**
   * How this message reaches a busy agent. Absent = `queue`, the behaviour of
   * every prompt that came through the wire before this existed.
   */
  delivery?: PromptDelivery;
  /**
   * This text is a settled background job's note, not something a reader typed.
   * When it can fold into the running turn, it is written into that turn as a
   * `note` part: the work it caused belongs to the same answer, so the note
   * belongs in that answer's transcript, not in a message of its own. A note
   * nothing can fold into (idle chat, a harness that cannot steer) is a prompt
   * like any other and gets a user message — which is, in that case, also the
   * only place the reader sees the result.
   */
  backgroundJobNote?: boolean;
  /**
   * Instructions the board column a card stands in adds to this turn («проведи
   * ревью…») — the card's first turn in that column, once per text. They ride
   * in the turn's tail, after the reader's own words: the head is the bytes the
   * provider caches (AGENTS.md), and a column's instructions are written in the
   * middle of a board's life — merged into the head they would bill the whole
   * history again. The transcript keeps the reader's text alone: the
   * instructions are the column's, not typed here.
   */
  columnNote?: string;
  /**
   * The harness's own prompt, not the reader's: it drives a turn exactly like
   * any other, but no user message is written for it, so the transcript shows
   * only the answer. The plan's approval is what uses it — the reader clicked
   * a button, they did not type "start implementing".
   */
  internal?: boolean;
  /**
   * Who put this user message in the transcript: `human` (the composer),
   * `orchestrator` (a stage move's brief, a task push) or `chat:<id>` (another
   * chat's tool). Default `human`; the transcript shows the other origins.
   */
  origin?: string;
  /**
   * When the host took this prompt. A Stop that lands later — even before the
   * turn reached `session/prompt`, when there is nothing on the wire to cancel
   * — is compared against it, so a halted prompt never wakes the agent.
   */
  acceptedAt?: number;
};

/** Attachment chosen from the server machine — referenced or staged into the cwd. */
export type AttachmentInput = {
  name: string;
  /** Absolute path of the file on the server machine. */
  path: string;
};

/** Attachments are read in place from their server paths — no staging dir. */
function sanitizeFileName(name: string): string {
  const base = path.basename(name).replace(/[\\/:*?"<>|]/g, "_").trim();
  return (base || "file").slice(0, 120);
}

type SavedAttachment = {
  name: string;
  fileId: string;
  /** Absolute path on the server — the file is read in place, never copied. */
  absPath: string;
  /** Path shown to the agent: relative when inside the cwd, absolute otherwise. */
  relPath: string;
  size: number;
  mime: string;
};

/** IANA types for the image extensions the composer offers. */
const IMAGE_MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  avif: "image/avif",
};

/**
 * Ceiling on one embedded image. The bytes travel as base64 inside a single
 * JSON-RPC frame and stay in the built-in agent's stored conversation, so a
 * huge screenshot is better left as a path hint than copied twice.
 */
const MAX_EMBEDDED_IMAGE_BYTES = 8 * 1024 * 1024;

/** Read one attached image into a `session/prompt` block, or null when it is
 *  not a raster image, is empty, too large, or unreadable. */
async function readPromptImage(f: SavedAttachment): Promise<PromptImageBlock | null> {
  if (!f.mime.startsWith("image/") || f.size <= 0 || f.size > MAX_EMBEDDED_IMAGE_BYTES) {
    return null;
  }
  try {
    return { data: (await readFile(f.absPath)).toString("base64"), mimeType: f.mime };
  } catch {
    return null;
  }
}

/**
 * Resolve user-attached files (server paths). No copies are made: files
 * inside the session cwd are read via their relative path, files anywhere
 * else on the machine are added to the runtime's read-allowlist so the ACP
 * client lets the agent read the exact file (like attaching any file in
 * Cursor). Returns the list and records every path in `allowedFiles`.
 */
/**
 * Write each attached file's address into the text the agent reads, in place of
 * the bare name the reader's message shows.
 *
 * The composer names a file by its name (the field shows text, not markdown),
 * and the message the reader keeps says the same name — but a model can open
 * only what it is given a path to, so its own copy of the prompt carries
 * `[name](path)` beside the `[Прикреплённые файлы: …]` list. The stored message
 * is written before this and is never touched by it.
 */
function withAttachmentLinks(
  text: string,
  files: ReadonlyArray<{ name: string; relPath: string }>,
): string {
  let out = text;
  for (const file of files) {
    if (!file.name || !out.includes(file.name)) continue;
    const target = file.relPath.replace(/\\/g, "/");
    out = out.replace(file.name, `[${file.name}](${target})`);
  }
  return out;
}

async function saveAttachments(
  sessionId: string,
  cwd: string,
  attachments: AttachmentInput[],
  allowedFiles: Set<string>,
): Promise<SavedAttachment[]> {
  const used = new Set<string>();
  const out: SavedAttachment[] = [];
  for (const att of attachments) {
    const source = att.path.trim();
    const abs = path.resolve(source);
    try {
      const size = (await stat(abs)).size;
      const name = sanitizeFileName(path.basename(abs));
      let fileId = name;
      let n = 2;
      while (used.has(fileId)) {
        fileId = `${path.basename(name, path.extname(name))}-${n}${path.extname(name)}`;
        n++;
      }
      used.add(fileId);
      const cwdRoot = path.resolve(cwd);
      const inCwd = abs === cwdRoot || abs.startsWith(cwdRoot + path.sep);
      allowedFiles.add(abs);
      out.push({
        name,
        fileId,
        absPath: abs,
        relPath: inCwd ? path.relative(cwdRoot, abs) : abs,
        size,
        mime:
          IMAGE_MIME_BY_EXT[name.split(".").pop()?.toLowerCase() ?? ""] ??
          "application/octet-stream",
      });
    } catch {
      continue; // unreadable source — skip
    }
  }
  return out;
}

class SessionRuntime {
  client: AcpClient | null = null;
  /** Resolves when client.start() has finished (or failed). */
  clientReady: Promise<AcpClient> | null = null;
  /** Provider the live ACP process was started with. */
  provider: AgentProvider | null = null;
  /** Harness adapter for the live ACP process. */
  adapter: HarnessAdapter | null = null;
  /** Exact absolute paths of user-attached files the agent may read outside the cwd. */
  allowedAttachmentFiles = new Set<string>();
  assistantMessageId: string | null = null;
  openTextPartId: string | null = null;
  /** One thought block for the whole turn */
  turnThoughtPartId: string | null = null;
  /** Assistant message that already carries its "stopped by the user" note. */
  interruptNoteFor: string | null = null;
  openThoughtPartId: string | null = null;
  toolPartByCallId = new Map<string, string>();
  /**
   * Raw payload of the first `tool_call` event per call id. Status updates
   * omit the identifying fields (title/toolName/rawInput) — keep the start's
   * fields so display can fall back to a real name or the call's subject.
   */
  toolStartRawByCallId = new Map<string, Record<string, unknown>>();
  /**
   * toolCallIds that reached a terminal status (completed/failed). Async agent
   * progress (omp task jobs) can stream late `in_progress` updates after the
   * call finished — those must not clobber the terminal status.
   */
  terminalToolCallIds = new Set<string>();
  /** Wall-clock start per tool call id — the source for the `durationMs` stamp. */
  toolStartedAtByCallId = new Map<string, number>();
  /** When the last tool call went terminal; the next token's `ttftMs` anchors here. */
  lastToolFinishedAt: number | null = null;
  /** A tool finished but no assistant token streamed yet — the next new part carries `ttftMs`. */
  ttftPending = false;
  /** When this turn's prompt was taken; the turn's FIRST token anchors here. */
  turnStartedAt: number | null = null;
  /** The turn's first new part already carries `firstTokenMs` — stamp once per turn. */
  firstTokenStamped = false;
  /** omp `_omp/agents/update` subagent cards, keyed by registry agent id. */
  subagentPartByAgentId = new Map<string, string>();
  /**
   * Live thinking stream per subagent id: an incremental transcript drain
   * (`_omp/agents/messages`, byte-offset) that appends new thinking blocks
   * to the card while the agent runs, then stops at its terminal state.
   */
  subagentThinkingPoll = new Map<string, SubagentThinkingPoll>();
  /** Cursor store.db polls keyed by toolCallId (title/agentId before ACP completes). */
  cursorStorePoll = new Map<string, { timer: NodeJS.Timeout | undefined; inFlight: boolean }>();
  /** Subagents whose terminal transcript snapshot was already attached. */
  subagentTranscriptDone = new Set<string>();
  /** True once the agent has reported its initial mode — later changes prompt for consent. */
  modeSynced = false;
  availableCommands: import("@acpio/shared").SlashCommandDto[] = [];
  pending = new Map<string, PendingRequest>();
  running = false;
  /**
   * Resolves when the live turn has released the runtime — its own `finally`
   * resets `running`/`acceptingStream`, which a steer must wait out before it
   * starts the turn that replaces it.
   */
  turnSettled: Promise<void> | null = null;
  /** Set while a steer owns the next turn: `dequeueTurn` must not race it. */
  steerWaiting = false;
  /** True from the moment a prompt is accepted until its turn actually starts.
   *  The ACP cold start (spawn + initialize) can take seconds, and `running` is
   *  only set inside runTurn — without this flag both `GET /sessions/:id/turn`
   *  and the warm-up boot write believe nothing is happening, so a reloaded tab
   *  paints a starting agent as finished until the first WS status arrives. */
  startingTurn = false;
  /** Stop timestamp — OMP flushes stragglers after session/cancel, and those
   *  late tokens must not re-adopt the turn the user just halted. */
  lastStopAt = 0;
  /**
   * Prompts accepted while a turn is already running (multitask burst).
   * User messages are persisted immediately; the turns themselves run
   * strictly one at a time in FIFO order, so streams never interleave.
   */
  turnQueue: Array<{
    /** `null` for a prompt the harness sent itself — it has no user message. */
    userMessageId: string | null;
    text: string;
    images: PromptImageBlock[];
    opts: TurnOpts;
  }> = [];
  /**
   * Active prompt generation. Bumped when a prompt starts.
   * Stream chunks captured under an older gen (or while acceptingStream=false) are dropped.
   */
  streamGen = 0;
  /** False after Stop until the next prompt starts — blocks late tokens. */
  acceptingStream = false;
  /** Last session/update that belongs to the current prompt (tools included). */
  lastStreamAt = 0;
  /** Persist session/load replay into an empty local chat (imported harness session). */
  ingestingReplay = false;
  ingestLastRole: "user" | "assistant" | null = null;
  ingestUserMessageId: string | null = null;
  ingestUserPartId: string | null = null;
  toolsHintSent = false;
  /** True when the current turn registered an ACP form elicitation prompt. */
  elicitationThisTurn = false;
  /** Latest ACP-reported token/context usage (null until/if the harness sends it). */
  usage: AcpUsage | null = null;
  /**
   * A compaction row whose "after" size is still a `*`: the harness names the
   * pass and lets the provider's count of the next request fill it in. Kept in
   * memory on purpose — a map lost to a restart leaves the `*` standing, it
   * never puts a made-up number on the row.
   */
  compactionParts = new Map<number, string>();
  /** True while we intentionally tear down ACP (e.g. edit/regenerate). */
  disposing = false;
  /** This turn received an answer text chunk (vs. only thinking so far). */
  turnHasText = false;
  /** This turn received a thinking chunk. */
  turnHasThought = false;
  /** In-flight tool/subagent calls for this turn (drives stream settle). */
  inFlightToolCalls = 0;
  toolStatusByCallId = new Map<string, string>();
  /** Set when the user answers an elicitation — OMP may spawn /review work seconds later. */
  interactiveAnswerAt: number | null = null;
  /** True once ACP streamed thought/text/tools after the interactive answer. */
  streamedAfterInteractiveAnswer = false;
  /** MCP config changed while a turn was running — restart the agent when it idles. */
  restartOnIdle = false;
  /** Model+params to apply on the idle restart (set alongside restartOnIdle by setSessionModel). */
  restartOnIdleModel: { model: string; modelParams?: Record<string, string> } | undefined =
    undefined;
  private chain: Promise<void> = Promise.resolve();

  constructor(public readonly sessionId: string) {}

  /** Serialize ACP update handlers to avoid racey part creation per token. */
  enqueue(task: () => Promise<void>): Promise<void> {
    this.chain = this.chain.then(task, task);
    return this.chain;
  }
}

const runtimes = new Map<string, SessionRuntime>();

/**
 * MCP list fingerprint currently applied to each live agent session. Needed to
 * restart only the chats whose effective list actually changed — a folder edit
 * must not respawn agents in unrelated folders.
 */
const appliedMcpFingerprints = new Map<string, string>();

function getRuntime(sessionId: string) {
  let rt = runtimes.get(sessionId);
  if (!rt) {
    rt = new SessionRuntime(sessionId);
    runtimes.set(sessionId, rt);
  }
  return rt;
}

/**
 * The live runtime a session's updates are filed into — the object that carries
 * the state the funnel reads (a turn accepting the stream, the rows it wrote).
 * Exported for tests: a runtime of their own would not be the one the transport
 * uses, and the row they check would be a row no chat ever had.
 */
export function sessionRuntime(sessionId: string) {
  return getRuntime(sessionId);
}

export function requestIdFor(sessionId: string, rpcId: string | number) {
  return `${sessionId}:${String(rpcId)}`;
}

export function parseRpcId(requestId: string, sessionId: string): string | number {
  const rpcId = requestId.slice(sessionId.length + 1);
  const numericId = Number(rpcId);
  return Number.isFinite(numericId) && String(numericId) === rpcId ? numericId : rpcId;
}

/** Normalize ACP plan updates / create_plan payloads for the UI side panel. */
export function normalizePlanPartPayload(raw: Record<string, unknown>): Record<string, unknown> {
  const name = String(raw.name ?? raw.title ?? "").trim();
  // The problem the plan solves and the solution answering it: what the reader
  // approves before any step — the panel draws them above the list.
  const problem = String(raw.problem ?? "").trim();
  const overview = String(raw.overview ?? "").trim();
  const plan = String(raw.plan ?? raw.content ?? "").trim();
  const todosFromField = Array.isArray(raw.todos) ? raw.todos : null;
  const entries = Array.isArray(raw.entries) ? raw.entries : null;
  const phases = Array.isArray(raw.phases) ? raw.phases : undefined;

  const todos =
    todosFromField ??
    (entries
      ? entries.map((item, i) => {
          const row = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
          return {
            id: String(row.id ?? `entry-${i}`),
            content: String(row.content ?? row.title ?? "").trim(),
            status: String(row.status ?? "pending"),
          };
        })
      : undefined);

  const cleanedTodos = todos?.filter((t) => String((t as { content?: string }).content ?? "").trim());

  // The built-in agent's plan is a file with a stage and a pace (see
  // `planFile.ts`): the panel draws the switches from these three, so they have
  // to survive the normalisation that shapes the rest of the payload.
  const stage = String(raw.stage ?? "").trim();
  const pacing = String(raw.pacing ?? "").trim();
  const path = String(raw.path ?? "").trim();

  return {
    ...raw,
    ...(name ? { name } : {}),
    ...(problem ? { problem } : {}),
    ...(overview ? { overview } : {}),
    ...(plan ? { plan } : {}),
    ...(cleanedTodos?.length ? { todos: cleanedTodos } : {}),
    ...(phases ? { phases } : {}),
    ...(stage ? { stage } : {}),
    ...(pacing ? { pacing } : {}),
    ...(path ? { path } : {}),
  };
}

export type RestoreMode = "new" | "resume" | "load";

/**
 * Decide how a fresh ACP spawn should attach to the agent:
 * - "new"    — session/new (blank context); used when the toggle is off, the
 *              caller explicitly wants a fresh slate (edit/regenerate), the
 *              provider switched, or no stored agent session exists.
 * - "resume" — OMP: session/resume, silent context restore, no history replay.
 * - "load"   — Cursor: session/load, context restore WITH history replay
 *              (the client swallows the replay; our DB already has it).
 */
export function pickRestoreMode(input: {
  provider: AgentProvider;
  restoreMode: RestoreMode;
  preferResume: boolean;
  toggle: boolean;
  hasStoredSession: boolean;
  cwdMatches: boolean;
  forceRestore?: boolean;
}): RestoreMode {
  if (input.forceRestore && input.hasStoredSession) {
    return input.restoreMode === "new" ? "new" : input.restoreMode;
  }
  if (
    !input.preferResume ||
    !input.toggle ||
    !input.hasStoredSession ||
    !input.cwdMatches
  ) {
    return "new";
  }
  return input.restoreMode;
}

function resolveRestoreMode(
  opts: { provider: AgentProvider; cwd: string },
  settings: AppSettings,
  preferResume: boolean,
  detail: SessionDetailDto | null,
  forceRestore = false,
): { mode: RestoreMode; storedSessionId?: string } {
  if (!forceRestore && (preferResume === false || !settings.resumeAgentContext)) {
    return { mode: "new" };
  }
  const adapter = getAdapter(opts.provider);
  if (adapter.restoreMode === "new") {
    return { mode: "new" };
  }
  const mode = pickRestoreMode({
    provider: opts.provider,
    restoreMode: adapter.restoreMode,
    preferResume: true,
    toggle: true,
    hasStoredSession: Boolean(detail?.acpSessionId),
    cwdMatches: Boolean(detail && detail.cwd === opts.cwd && detail.provider === opts.provider),
    forceRestore,
  });
  return mode === "new"
    ? { mode }
    : { mode, storedSessionId: detail!.acpSessionId! };
}

/**
 * What this chat has already spent, to hand to the agent it boots with.
 * The panel's in/cached/out rows are the chat's bill, not the bill of whichever
 * agent session happens to be alive: an edit or a regenerate boots a fresh one
 * (`preferResume: false`), and a counter starting at zero there made the panel
 * hand the reader back money the chat had already paid — chat 74dadea4 spent
 * 54.7M input tokens across four sessions in one day and the panel showed the
 * 3.8M of the last one. Rows only ever grow, so the agent takes the larger of
 * this and what its own file remembers.
 */
function carriedSpend(usage: AcpUsage | null | undefined): AcpSpendTotals | undefined {
  if (!usage) return undefined;
  const count = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
  const totals = {
    inputTokens: count(usage.inputTokens),
    outputTokens: count(usage.outputTokens),
    cachedInputTokens: count(usage.cachedInputTokens),
    coldMisses: count(usage.coldMisses),
    coldMissTokens: count(usage.coldMissTokens),
  };
  return totals.inputTokens || totals.outputTokens || totals.cachedInputTokens ? totals : undefined;
}

/**
 * How an edit boots the agent, and why the two halves differ.
 *
 * An in-process agent can cut its own transcript at the edited turn, so it
 * resumes on the history the chat still shows (`rewindTo`). No other harness
 * has that verb: its stored session holds the answer being replaced, and a
 * resume would hand the model a message the reader cannot see — so those boot a
 * fresh session and get the transcript as a note instead (see `priorTranscript`).
 */
export function editBoot(
  provider: AgentProvider,
  editMessageId: string | undefined,
): { rewinds: boolean; preferResume: boolean; rewindTo?: string } {
  const rewinds = Boolean(editMessageId) && isBuiltinFamily(provider);
  return {
    rewinds,
    preferResume: rewinds || !editMessageId,
    ...(rewinds && editMessageId ? { rewindTo: editMessageId } : {}),
  };
}

export async function ensureAcp(
  sessionId: string,
  opts: { provider: AgentProvider; cwd: string; mode: AgentMode },
  boot?: {
    preferResume?: boolean;
    /** Re-apply this exact model at boot (defaults to settings.defaultModel). */
    model?: string;
    modelParams?: Record<string, string>;
    /** Open a stored harness session even if resume-on-restart is off. */
    forceRestore?: boolean;
    /**
     * The chat row an edit rewrites: the agent cuts its stored history there
     * instead of starting from nothing. Only an in-process agent understands
     * the point — see the built-in agent's `session/load`.
     */
    rewindTo?: string;
  },
): Promise<AcpClient> {
  const rt = getRuntime(sessionId);
  // Switching Cursor ↔ OMP must replace the live process, not reuse it.
  if (rt.provider && rt.provider !== opts.provider) {
    resetAcpClient(rt);
  }
  if (rt.clientReady) return rt.clientReady;
  if (rt.client) return rt.client;

  // Reserve the boot slot BEFORE bootAcp's async lookups: a chat created and
  // prompted in the same tick used to pass both guards above twice, start two
  // agents and leave `rt.client` pointing at the second one. The first agent
  // then kept running the turn, but its permission answers were routed through
  // `rt.client` to the idle second agent — the prompt hung forever.
  const ready = bootAcp(rt, sessionId, opts, boot);
  rt.clientReady = ready;
  try {
    return await ready;
  } catch (err) {
    // The boot failed before startClient could claim the slot (or it cleared
    // both itself) — only this call may release what it reserved.
    if (rt.clientReady === ready) {
      rt.clientReady = null;
      rt.client = null;
    }
    throw err;
  }
}

/**
 * Boot body for {@link ensureAcp}. Callers reach it only through the guard in
 * ensureAcp, which reserves `rt.clientReady` synchronously first.
 */
async function bootAcp(
  rt: SessionRuntime,
  sessionId: string,
  opts: { provider: AgentProvider; cwd: string; mode: AgentMode },
  boot?: {
    preferResume?: boolean;
    /** Re-apply this exact model at boot (defaults to settings.defaultModel). */
    model?: string;
    modelParams?: Record<string, string>;
    /** Open a stored harness session even if resume-on-restart is off. */
    forceRestore?: boolean;
    /** Cut the agent's stored history at this chat row (an edit; see `ensureAcp`). */
    rewindTo?: string;
  },
): Promise<AcpClient> {
  const settings = await getSettings();
  const detail = await getSessionDetail(sessionId);
  // The handle outlives the runtime that minted it: `att://<name>` stays in the
  // chat's history, while the set that resolves it lives in memory and dies
  // with the runtime. After a restart or a message edit the same `read
  // att://<name>` answered "No attachment … the files it was sent: none" (chats
  // d061b0cc, f26f8501, 74dadea4) and `bash` handed the literal handle to the
  // shell (950ce3d6). The history is the record of what this chat was sent.
  for (const message of detail?.messages ?? [])
    for (const part of message.parts)
      if (part.type === "file" && typeof part.payload.path === "string")
        rt.allowedAttachmentFiles.add(path.resolve(part.payload.path));
  const spend = carriedSpend(detail?.usage);
  // A chat that leads a workspace task is an orchestrator from its first turn
  // (its tool list and prompt lines are head bytes — decided once here, never
  // mid-session).
  const orchestrator = await boardWs.isOrchestratorChat(sessionId);
  // The task's facts (env, port, manifest, context) ride in the chat's head, not
  // its brief: the head is frozen on the first turn and survives compaction —
  // a brief is compressed away. Only a child of the task (spawned by its
  // orchestrator or opened for a flow stage) gets them; the orchestrator reads
  // its own block.
  const taskFacts =
    !orchestrator && detail?.taskId && (detail.parentSessionId || detail.nodeId)
      ? await boardWs.taskFacts(detail.taskId, detail.nodeId ?? undefined, detail.cwd)
      : "";
  const bootModel =
    boot?.model ??
    (detail ? modelForSession(settings, detail) : modelForProvider(settings, opts.provider));
  const bootParams =
    boot?.modelParams ??
    (detail
      ? modelParamsForSession(settings, detail)
      : modelParamsForProvider(settings, opts.provider));
  const bootModelOpts = {
    model: bootModel || undefined,
    modelParams: Object.keys(bootParams).length ? bootParams : undefined,
  };
  const { mode: restoreMode, storedSessionId } = resolveRestoreMode(
    opts,
    settings,
    boot?.preferResume ?? true,
    detail,
    boot?.forceRestore,
  );
  // This chat's MCP list: global (minus folder-disabled ids, plus the
  // folder's own servers and the servers its MCP files declare) minus ids
  // disabled for this chat — acpio's own background runner included, since it
  // is an ordinary entry in that list (Settings → MCP, a folder override or
  // the chat's dialog can switch it off). All that is left is to give it this
  // boot's endpoint.
  const projectMcp = await discoverProjectMcp(opts.cwd, settings.mcpProjectFiles);
  const mcpResolution = resolveMcpServers(
    settings,
    detail?.mcpDisabledIds,
    opts.cwd,
    projectMcp.servers,
    // Plugin servers ride the same switches; their url already carries this
    // boot's port and token, so they need no rewrite per session.
    pluginMcpServers(settings),
  );
  const mcpServers = resolveBackgroundMcp(mcpResolution.servers, sessionId);
  appliedMcpFingerprints.set(sessionId, mcpServersFingerprint(mcpServers));
  // Settings → MCP keeps listing a server that this chat never gets (off in the
  // folder, switched off for the chat, shadowed by a same-named app server), and
  // a boot that dies on a bad MCP entry shows nothing in the UI. Record the
  // whole decision — attached and skipped with a reason — before the boot, so a
  // failed start still leaves the list it tried.
  appendDeepLog({
    kind: "mcp-attach",
    sessionId,
    provider: opts.provider,
    cwd: opts.cwd,
    data: {
      cwd: opts.cwd,
      mode: opts.mode,
      restoreMode,
      chatDisabledIds: detail?.mcpDisabledIds ?? [],
      folderOverrideIds: Object.keys(settings.mcpFolderConfigs?.[canonicalCwd(opts.cwd)]?.overrides ?? {}),
      projectFileWarnings: projectMcp.warnings,
      fingerprint: mcpServersFingerprint(mcpServers),
      attached: mcpResolution.decisions
        .filter((d) => d.attached)
        .map((d) => {
          const server = mcpServers.find((s) => s.id === d.id);
          return {
            id: d.id,
            name: d.name,
            type: d.type,
            source: d.source,
            ...(server ? { endpoint: mcpServerEndpoint(server) } : {}),
          };
        }),
      skipped: mcpResolution.decisions.filter((d) => !d.attached),
    },
  });

  const startClient = async (mode: RestoreMode): Promise<AcpClient> => {
    // Torn down while bootAcp was still reading settings and history: a
    // disposed runtime must not spawn an agent for a chat that is gone (its
    // folder is usually gone with it, and a cwd error would read as a fault).
    if (rt.disposing) throw new AcpClosedError();
    const adapter = getAdapter(opts.provider);
    // The live getter is what lets a settings knob (built-in agent context
    // management) reach a chat that is already running.
    const client = new AcpClient(adapter, settings, opts.cwd, opts.mode, () => getSettings());
    rt.client = client;
    rt.provider = opts.provider;
    rt.adapter = adapter;
    for (const f of rt.allowedAttachmentFiles) client.allowReadFile(f);

    client.on("log", (line: string) => {
      console.log(`[acp:${sessionId}]`, line.trim());
    });

    client.on("exit", async () => {
      const intentional = rt.disposing;
      rt.client = null;
      rt.clientReady = null;
      rt.provider = null;
      rt.running = false;
      rt.toolsHintSent = false;
      // Deliberate restart (MCP/model/provider change): drop the dead prompts so
      // a deferred restart and the turn queue aren't wedged. The question parts
      // stay in the DB and remain answerable — answering one re-drives the turn.
      if (intentional) {
        for (const [reqKey, p] of rt.pending) {
          if (p.client && p.client !== client) continue;
          p.resolve(undefined);
          rt.pending.delete(reqKey);
        }
      }
      // One chat's process dying is not "the harness is gone" — a parallel
      // probe or a Cursor singleton restart used to flip the header LED.
      // A crash with an open question is a different thing: the session stays
      // "waiting" so the question can still be answered (see runTurn's catch).
      if (!intentional && rt.pending.size === 0) {
        await updateSession(sessionId, { status: "closed" });
      }
    });

    client.on("update", (update) => {
      const gen = rt.streamGen;
      if (
        rt.acceptingStream &&
        (update.kind === "agent_message_chunk" ||
          update.kind === "agent_thought_chunk" ||
          update.kind === "mixed_chunks" ||
          update.kind === "tool_call" ||
          update.kind === "tool_call_update" ||
          update.kind === "tool_call_content_chunk")
      ) {
        rt.lastStreamAt = Date.now();
      }
      void rt.enqueue(async () => {
        try {
          const isStream =
            update.kind === "agent_message_chunk" ||
            update.kind === "agent_thought_chunk" ||
            update.kind === "mixed_chunks";
          // OMP runs turns it started itself — a finished background job is
          // injected as a follow-up — with no owning ACP prompt. Dropping those
          // updates left the chat idle-looking while the agent worked, and the
          // next user prompt then died on session_busy. Adopt the turn: claim it
          // as ours so runPrompt queues behind it and settle it like a prompted
          // one. The Stop grace keeps OMP's post-cancel stragglers from
          // resurrecting a turn the user just halted; replay, an open question,
          // a claimed/queued turn or an in-flight prompt all mean the update
          // belongs elsewhere, not to an adoption.
          if (
            (isStream || update.kind === "tool_call") &&
            !rt.ingestingReplay &&
            !rt.acceptingStream &&
            !rt.running &&
            !rt.startingTurn &&
            !rt.client?.isPromptPending() &&
            rt.pending.size === 0 &&
            rt.turnQueue.length === 0 &&
            Date.now() - rt.lastStopAt >= STOP_ADOPT_GRACE_MS
          ) {
            adoptAutonomousTurn(rt);
          }
          // Drop tokens from a cancelled / superseded prompt (including chunks that
          // arrive AFTER Stop — the old epoch check only ignored pre-queued ones).
          if (isStream && !rt.ingestingReplay && (!rt.acceptingStream || rt.streamGen !== gen)) {
            return;
          }
          if (
            rt.interactiveAnswerAt != null &&
            (update.kind === "agent_message_chunk" ||
              update.kind === "agent_thought_chunk" ||
              update.kind === "mixed_chunks" ||
              update.kind === "tool_call" ||
              update.kind === "tool_call_update" ||
              update.kind === "tool_call_content_chunk")
          ) {
            rt.streamedAfterInteractiveAnswer = true;
          }
          await handleUpdate(rt, update);
        } catch (err) {
          // A runtime that is being closed has no rows to write into any more;
          // the update is the shutdown's, not a handler bug. `rt` itself is the
          // reliable witness here — the map has already dropped it.
          if (!rt.disposing && !(err instanceof AcpClosedError)) {
            console.error("update handler error", err);
          }
        }
      });
    });

    // Permissions/questions must NOT hold the update queue while waiting for the user,
    // otherwise streaming/tool updates stall and follow-ups look broken.
    client.on("request", (req: AcpRequest) => {
      void handleIncomingRequest(rt, req).catch((err) => {
        console.error("request handler error", err);
      });
    });

    client.on(
      "extension",
      (ext: { method: string; kind: AdapterExtensionKind; params: Record<string, unknown> }) => {
        void rt.enqueue(async () => {
          await handleExtension(rt, ext);
        });
      },
    );

    rt.clientReady = (async () => {
      try {
        const ingestReplay = mode !== "new" && (detail?.messages.length ?? 0) === 0;
        rt.ingestingReplay = ingestReplay;
        rt.ingestLastRole = null;
        rt.ingestUserMessageId = null;
        rt.ingestUserPartId = null;
        try {
          // Restore boots get a bigger budget: Cursor's session/load replays the
          // whole stored conversation before responding.
          await client.start(
            mode === "new" ? 45_000 : 120_000,
            mode === "new"
              ? { ...bootModelOpts, mcpServers, spend, orchestrator, taskFacts }
              : {
                  resume: { sessionId: storedSessionId!, mode },
                  ...(boot?.rewindTo ? { rewindTo: boot.rewindTo } : {}),
                  ingestReplay,
                  ...bootModelOpts,
                  mcpServers,
                  spend,
                  orchestrator,
                  taskFacts,
                },
          );
        } finally {
          rt.ingestingReplay = false;
        }
        const models = finalizeModelList(opts.provider, toModelList(client.configOptions));
        const modelParams = toModelParams(client.configOptions);
        const modes = toModesList(client.configOptions, getAdapter(opts.provider).defaultModes, client.sessionModes);
        const currentModel = pickCurrentModel(
          models,
          findModelConfigOption(client.configOptions)?.currentValue,
        );
        if (models.length || modelParams.length || modes.length) {
          rememberModels(opts.provider, currentModel, models, modelParams, modes);
        }
        client.logContext = {
          sessionId,
          provider: opts.provider,
          cwd: opts.cwd,
          model: currentModel,
        };
        appendDeepLog({
          kind: "session-boot",
          sessionId,
          provider: opts.provider,
          cwd: opts.cwd,
          model: currentModel,
          data: {
            acpSessionId: client.sessionId,
            mode: opts.mode,
            restoreMode: mode,
            mcpServers: mcpServers.map((s) => ({
              name: s.name,
              type: s.type,
              endpoint: mcpServerEndpoint(s),
            })),
            // What the agent was actually given (resolved commands, dropped
            // entries) — the list above is the chat's, not the wire's.
            mcpHandoff: client.mcpHandoff,
            model: bootModelOpts.model,
            modelParams: bootModelOpts.modelParams,
          },
        });
        setAgentAvailable(opts.provider, true);
        if (paramsProbe?.provider === opts.provider) disposeParamsProbe();
        await updateSession(
          sessionId,
          {
            acpSessionId: client.sessionId,
            // Don't clobber an in-flight prompt if warm-up finishes during runPrompt,
            // and don't unlock a chat that is parked on an unanswered question —
            // merely opening it must not pretend the agent is done asking. `startingTurn`
            // covers the gap before runTurn flips `running`: the POST /prompt's own
            // cold start finishing here would otherwise write "idle" over its
            // "running", and a reloaded tab would restore the chat as finished.
            ...(rt.running || rt.startingTurn || hasPendingQuestion(detail)
              ? {}
              : { status: "idle" as const }),
          },
          // A boot is bookkeeping, not work: it must not restamp the activity
          // stamp the board's Wait column orders by, or opening a task would
          // send its card to the top of the column on its own.
          { touch: false },
        );
        return client;
      } catch (err) {
        rt.client = null;
        rt.clientReady = null;
        // The MCP list is the usual reason `session/new` dies (a command the
        // agent cannot spawn), and the UI keeps showing the server as present —
        // put the failing list and the error next to each other in the log.
        appendDeepLog({
          kind: "mcp-boot-failed",
          sessionId,
          provider: opts.provider,
          cwd: opts.cwd,
          data: {
            mode,
            error: err instanceof Error ? err.message : String(err),
            stderr: (err instanceof Error && "stderr" in err ? String(err.stderr) : "").slice(-2000),
            attached: mcpServers.map((s) => ({
              id: s.id,
              name: s.name,
              type: s.type,
              endpoint: mcpServerEndpoint(s),
            })),
          },
        });
        throw err;
      }
    })();

    try {
      return await rt.clientReady;
    } catch (err) {
      rt.client = null;
      rt.clientReady = null;
      // A runtime torn down on purpose kills its client mid-boot, so the boot
      // fails with our own exit: a shutdown, not an agent that could not start.
      // The dispose may also land before the client exists, and then the boot
      // rejects with whatever it hit next (a cwd that went with the chat);
      // either way the caller must read it as the shutdown it is.
      // Leave it unlogged and let the caller see the rejection — booting a
      // fresh session for a chat that is closing would be worse than useless.
      if (rt.disposing) {
        if (err instanceof AcpClosedError) throw err;
        throw new AcpClosedError(err instanceof Error ? err.message : undefined);
      }
      const locale = (await getSettings()).locale ?? "en";
      // Restore is best-effort: an unknown/removed agent session, a CLI build
      // without the capability, or a broken replay must never brick the chat —
      // dispose the failed process and fall back to a fresh session/new.
      if (mode !== "new") {
        try {
          client.dispose();
        } catch {
          // process already gone
        }
        console.error(
          `[acp:${sessionId}] ${mode} failed (${err instanceof Error ? err.message : String(err)}) — starting fresh`,
        );
        const failLabel =
          locale === "ru"
            ? "⚠ Не удалось возобновить сессию — запускаем новую…"
            : "⚠ Resume failed — starting a new session…";
        console.error(`[acp:${sessionId}] ${failLabel}`);
        // Import/restore must keep the stored harness id. Falling back to
        // session/new would replace it with an empty conversation.
        if (boot?.forceRestore) throw err;
        return startClient("new");
      }
      const errText = err instanceof Error ? err.message : String(err);
      const errLabel =
        locale === "ru" ? `Ошибка запуска агента: ${errText}` : `Agent start failed: ${errText}`;
      console.error(`[acp:${sessionId}] ${errLabel}`);
      throw err;
    }
  };

  return startClient(restoreMode);
}

/**
 * A boot promise handed to a turn that may throw before it ever awaits it:
 * `runTurn` reads it only after its own first DB writes, so a turn that dies in
 * that window used to leave the agent's start failure (`omp` not in PATH, an
 * MCP server refusing the handoff) with no listener — an unhandled rejection
 * over the session instead of the turn's own error. A no-op handler marks the
 * boot observed; what `await` sees is unchanged.
 */
function observedBoot(promise: Promise<AcpClient>): Promise<AcpClient> {
  promise.catch(() => {});
  return promise;
}

/**
 * True while a session's runtime is being torn down on purpose (the chat was
 * closed, its provider switched, the app is exiting). A failure reported from
 * there is our own exit, not the agent's, and logging it as one would report
 * every shutdown as an error.
 */
export function isRuntimeDisposing(sessionId: string): boolean {
  return runtimes.get(sessionId)?.disposing === true;
}

/**
 * Whether a failure is our own shutdown rather than the agent's: the runtime is
 * being closed, or the work died because its client was closed under it. Those
 * rejections still reach the caller — they just do not read as agent faults.
 */
export function isShutdownFailure(sessionId: string, err: unknown): boolean {
  return isRuntimeDisposing(sessionId) || err instanceof AcpClosedError;
}

/** Pre-spawn ACP for a session so the first prompt isn't blocked on cold start. */
export function warmAcp(
  sessionId: string,
  opts: { provider: AgentProvider; cwd: string; mode: AgentMode },
) {
  return ensureAcp(sessionId, opts).catch((err) => {
    if (isShutdownFailure(sessionId, err)) return;
    // A pre-spawn is a hint, not the turn: its failure is reported when the
    // chat is actually prompted (and again by `Agent start failed`), so it
    // belongs in the log as a line rather than as an error of its own.
    console.log(`[acp:${sessionId}] warm failed`, err instanceof Error ? err.message : err);
  });
}

/** Harness sessions that are not already rows in the chat tree. */
export async function listUnlinkedHarnessSessions(
  provider: AgentProvider,
  cwd?: string,
): Promise<HarnessSessionDto[]> {
  const byId = new Map<string, HarnessSessionDto>();

  try {
    const known = await listSessions();
    const exclude = new Set(
      known.map((s) => s.acpSessionId).filter((id): id is string => Boolean(id)),
    );

    // Disk is the source of truth. Live `session/list` only sees the current
    // ACP process (sessions created in this app) and crowds out native CLI/TUI chats.

    if (provider === "omp") {
      try {
        for (const row of await listOmpSessions({ cwd, excludeIds: exclude, limit: 24 })) {
          if (byId.has(row.sessionId)) {
            const prev = byId.get(row.sessionId)!;
            byId.set(row.sessionId, {
              ...prev,
              cwd: prev.cwd || row.cwd,
              title: prev.title || row.title,
              updatedAt: prev.updatedAt || row.updatedAt,
            });
          } else {
            byId.set(row.sessionId, {
              provider,
              acpSessionId: row.sessionId,
              cwd: row.cwd,
              title: row.title,
              updatedAt: row.updatedAt,
            });
          }
        }
      } catch (err) {
        console.log(`[acp] omp session scan failed: ${String(err)}`);
      }
    }

    if (provider === "cursor") {
      try {
        for (const row of await listCursorAcpSessions({ cwd, excludeIds: exclude, limit: 24 })) {
          if (byId.has(row.sessionId)) {
            const prev = byId.get(row.sessionId)!;
            byId.set(row.sessionId, {
              ...prev,
              cwd: prev.cwd || row.cwd,
              title: prev.title || row.title,
              updatedAt: prev.updatedAt || row.updatedAt,
            });
          } else {
            byId.set(row.sessionId, {
              provider,
              acpSessionId: row.sessionId,
              cwd: row.cwd,
              title: row.title,
              updatedAt: row.updatedAt,
            });
          }
        }
      } catch (err) {
        console.log(`[acp] cursor session scan failed: ${String(err)}`);
      }
    }
  } catch (err) {
    console.error("[acp] listUnlinkedHarnessSessions failed", err);
    return [];
  }

  return [...byId.values()]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 24);
}

export async function importHarnessSession(input: {
  provider: AgentProvider;
  acpSessionId: string;
  cwd?: string;
  title?: string;
}): Promise<SessionDetailDto | SessionDto> {
  const acpSessionId = input.acpSessionId.trim();
  if (!acpSessionId) {
    throw Object.assign(new Error("acpSessionId required"), { statusCode: 400 });
  }
  const known = await listSessions();
  const existing = known.find((s) => s.acpSessionId === acpSessionId);
  if (existing) {
    throw Object.assign(new Error("alreadyInTree"), { statusCode: 409, sessionId: existing.id });
  }
  const settings = await getSettings();
  const disk =
    input.provider === "omp" ? await readOmpSessionTranscript(acpSessionId) : null;
  const cwd = (input.cwd || disk?.cwd || settings.defaultCwd || process.cwd()).trim();
  const title = (
    input.title ||
    disk?.title ||
    disk?.turns.find((turn) => turn.role === "user")?.text.split(/\r?\n/)[0] ||
    ""
  )
    .trim()
    .slice(0, 500);
  const session = await createSession({
    title: title || undefined,
    provider: input.provider,
    cwd,
    mode: settings.defaultMode,
    acpSessionId,
  });
  if (disk?.turns.length) {
    try {
      await ingestImportedTranscript(session.id, disk.turns);
    } catch (err) {
      console.error(`[acp:${session.id}] omp transcript import failed`, err);
    }
  }
  void ensureAcp(
    session.id,
    { provider: session.provider, cwd: session.cwd, mode: session.mode },
    { preferResume: true, forceRestore: true },
  ).catch((err) => {
    console.error(`[acp:${session.id}] import warm failed`, err);
  });
  return (await getSessionDetail(session.id)) ?? session;
}

async function ingestImportedTranscript(
  sessionId: string,
  turns: Array<{ role: "user" | "assistant"; text: string; thought?: string }>,
) {
  for (const turn of turns) {
    const msg = await createMessage(sessionId, turn.role);
    if (turn.role === "assistant" && turn.thought?.trim()) {
      await appendPart(sessionId, msg.id, "thought", { text: turn.thought });
    }
    if (turn.text.trim()) {
      await appendPart(sessionId, msg.id, "text", { text: turn.text });
    }
  }
}

async function ensureAssistantMessage(rt: SessionRuntime) {
  if (rt.assistantMessageId) return rt.assistantMessageId;
  const msg = await createMessage(rt.sessionId, "assistant");
  rt.assistantMessageId = msg.id;
  rt.openTextPartId = null;
  rt.openThoughtPartId = null;
  rt.turnThoughtPartId = null;
  return msg.id;
}

/**
 * The funnel every ACP update goes through. Exported for the tests that drive it
 * with a hand-made update: the row a compaction pass writes and the follow-up
 * that prices it are two halves of one contract, and nothing in the transport
 * can produce the gap between them on demand.
 */
export async function handleUpdate(rt: SessionRuntime, update: import("./AcpClient.js").AcpUpdate) {
  if (update.kind === "usage") {
    rt.usage = update.usage;
    await saveSessionUsage(rt.sessionId, update.usage);
    broadcastToSession(rt.sessionId, {
      type: "session.usage",
      sessionId: rt.sessionId,
      usage: update.usage,
    });
    return;
  }

  if (update.kind === "available_commands") {
    const parsed = parseAvailableCommands(update.raw);
    rt.availableCommands = mergeSlashCommandLists(rt.availableCommands, parsed);
    rememberSessionCommands(rt.sessionId, rt.availableCommands);
    appendDeepLog({
      kind: "available-commands",
      sessionId: rt.sessionId,
      provider: rt.provider ?? undefined,
      data: {
        commands: parsed.map((cmd) => ({
          name: cmd.name,
          kind: cmd.kind,
          description: cmd.description,
        })),
        skills: parsed.filter((cmd) => cmd.kind === "skill").map((cmd) => cmd.name),
      },
    });
    broadcastToSession(rt.sessionId, {
      type: "commands.updated",
      sessionId: rt.sessionId,
      commands: getSessionSlashCommands(rt.sessionId),
    });
    return;
  }

  if (update.kind === "current_mode") {
    await applyAgentReportedMode(rt, update.modeId, { promptable: true });
    return;
  }

  if (update.kind === "config_options") {
    rt.client?.applyConfigOptionsUpdate(update.configOptions);
    const modeOpt = findModeConfigOption(rt.client?.configOptions ?? update.configOptions);
    if (modeOpt?.currentValue) {
      await applyAgentReportedMode(rt, String(modeOpt.currentValue), { promptable: false });
    }
    return;
  }

  // Metadata-only updates should not create empty assistant bubbles
  if (update.kind === "session_info" || update.kind === "other") {
    return;
  }

  // A harness folded older turns into a digest. This is a row of its own in the
  // thread — the reader has to see the squeeze, not find the transcript quietly
  // shorter — so it becomes a part like any other, and the viewer keeps it out
  // of the turn's work block.
  if (update.kind === "compaction") {
    if (!rt.acceptingStream) return;
    const raw = update.raw;
    const count = (value: unknown) =>
      typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.round(value)) : null;
    const passId = count(raw.passId);
    // The follow-up: the provider priced the view the pass left behind, so the
    // row's `*` becomes its real size. A row this process never wrote (a chat
    // resumed elsewhere) is left alone rather than duplicated.
    if (raw.sessionUpdate === "compaction_update") {
      const tokensAfter = count(raw.tokensAfter);
      const partId = passId === null ? undefined : rt.compactionParts.get(passId);
      if (partId === undefined || tokensAfter === null) return;
      await updatePart(rt.sessionId, partId, { tokensAfter, tokensAfterPending: false });
      return;
    }
    const summary = typeof raw.summary === "string" ? raw.summary.trim() : "";
    const coveredBefore = count(raw.coveredBefore);
    const coveredAfter = count(raw.coveredAfter);
    const tokensBefore = count(raw.tokensBefore);
    const tokensAfter = count(raw.tokensAfter);
    const summaryOutputTokens = count(raw.summaryOutputTokens);
    const messageId = await ensureAssistantMessage(rt);
    const part = await appendPart(rt.sessionId, messageId, "compaction", {
      manual: raw.manual === true,
      ...(coveredBefore !== null ? { coveredBefore } : {}),
      ...(coveredAfter !== null ? { coveredAfter } : {}),
      ...(tokensBefore !== null ? { tokensBefore } : {}),
      ...(tokensAfter !== null ? { tokensAfter } : {}),
      ...(raw.tokensAfterPending === true ? { tokensAfterPending: true } : {}),
      ...(summaryOutputTokens !== null ? { summaryOutputTokens } : {}),
      ...(summary ? { summary } : {}),
    });
    if (passId !== null && raw.tokensAfterPending === true) rt.compactionParts.set(passId, part.id);
    return;
  }

  // The head of a request moved between two calls of the same turn: a picture
  // attached twice, a view rewritten between steps, the prompt itself rebuilt.
  // The provider matches its cache from the first message, so everything past
  // `prefixSame` was charged in full — the reader learns it here, and in `full`
  // log mode gets the bodies that say exactly what moved.
  if (update.kind === "context_drift") {
    if (!rt.acceptingStream) return;
    const raw = update.raw;
    const count = (value: unknown) =>
      typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.round(value)) : null;
    const messages = count(raw.messages);
    const prevMessages = count(raw.prevMessages);
    const prefixSame = count(raw.prefixSame);
    if (messages === null || prevMessages === null || prefixSame === null) return;
    const messageId = await ensureAssistantMessage(rt);
    await appendPart(rt.sessionId, messageId, "context_drift", {
      messages,
      prevMessages,
      prefixSame,
      ...(raw.systemChanged === true ? { systemChanged: true } : {}),
      ...(raw.toolsChanged === true ? { toolsChanged: true } : {}),
      ...(typeof raw.logMode === "string" ? { logMode: raw.logMode } : {}),
      // The card names the file the miss was written to: the payload is a
      // whitelist, so a field the agent sends but this list forgets is a field
      // the reader never sees (`driftFile`).
      ...(typeof raw.driftFile === "string" && raw.driftFile
        ? { driftFile: raw.driftFile }
        : {}),
    });
    return;
  }

  if (update.kind === "user_message_chunk") {
    if (!rt.ingestingReplay || !update.text) return;
    if (rt.ingestLastRole !== "user" || !rt.ingestUserMessageId) {
      const msg = await createMessage(rt.sessionId, "user");
      rt.ingestUserMessageId = msg.id;
      rt.ingestUserPartId = null;
      rt.assistantMessageId = null;
      rt.openTextPartId = null;
      rt.ingestLastRole = "user";
    }
    rt.ingestUserPartId = await appendTextChunk(
      rt.sessionId,
      rt.ingestUserMessageId,
      "text",
      update.text,
      rt.ingestUserPartId,
    );
    return;
  }

  if (update.kind === "agent_message_chunk") {
    if (!rt.acceptingStream && !rt.ingestingReplay) return;
    if (!update.text) return;
    if (rt.ingestingReplay) {
      rt.ingestLastRole = "assistant";
      rt.ingestUserMessageId = null;
    }
    const messageId = await ensureAssistantMessage(rt);
    // Continue same text part for the turn; tools may split later via clearing openTextPartId
    rt.turnHasText = true;
    rt.openTextPartId = await appendTextChunk(
      rt.sessionId,
      messageId,
      "text",
      update.text,
      rt.openTextPartId,
      rt.openTextPartId ? undefined : takeNewPartMarks(rt),
    );
    return;
  }

  if (update.kind === "mixed_chunks") {
    if (!rt.acceptingStream && !rt.ingestingReplay) return;
    if (rt.ingestingReplay) {
      rt.ingestLastRole = "assistant";
      rt.ingestUserMessageId = null;
    }
    const messageId = await ensureAssistantMessage(rt);
    if (update.thought) {
      rt.turnHasThought = true;
      const partId = await appendTextChunk(
        rt.sessionId,
        messageId,
        "thought",
        update.thought,
        rt.turnThoughtPartId ?? rt.openThoughtPartId,
        (rt.turnThoughtPartId ?? rt.openThoughtPartId) ? undefined : takeNewPartMarks(rt),
      );
      rt.turnThoughtPartId = partId;
      rt.openThoughtPartId = partId;
    }
    if (update.text) {
      rt.turnHasText = true;
      rt.openTextPartId = await appendTextChunk(
        rt.sessionId,
        messageId,
        "text",
        update.text,
        rt.openTextPartId,
        rt.openTextPartId ? undefined : takeNewPartMarks(rt),
      );
    }
    return;
  }

  if (update.kind === "agent_thought_chunk") {
    if (!rt.acceptingStream && !rt.ingestingReplay) return;
    if (!update.text) return;
    if (rt.ingestingReplay) {
      rt.ingestLastRole = "assistant";
      rt.ingestUserMessageId = null;
    }
    const messageId = await ensureAssistantMessage(rt);
    // Always one reasoning block per turn
    rt.turnHasThought = true;
    const partId = await appendTextChunk(
      rt.sessionId,
      messageId,
      "thought",
      update.text,
      rt.turnThoughtPartId ?? rt.openThoughtPartId,
      (rt.turnThoughtPartId ?? rt.openThoughtPartId) ? undefined : takeNewPartMarks(rt),
    );
    rt.turnThoughtPartId = partId;
    rt.openThoughtPartId = partId;
    return;
  }

  if (update.kind === "tool_call") {
    if (!rt.acceptingStream) return;
    const messageId = await ensureAssistantMessage(rt);
    rt.openTextPartId = null; // next text starts a new segment after tool
    // Reasoning phases are separate blocks: close the current thought part so
    // thinking emitted after this tool renders as its own "Мысли" block after
    // the tool row, not appended to the pre-tool blob.
    rt.turnThoughtPartId = null;
    rt.openThoughtPartId = null;
    const toolCallId = normalizeToolCallId(update.toolCallId);
    // OMP labels MCP tools generically ("MCP: tool"); the real name rides in
    // `toolName`. Cursor sends neither — its MCP calls only carry the args, so
    // the display falls back to the call's own subject (query/path/…).
    if (toolCallId) {
      rt.toolStartRawByCallId.set(toolCallId, update.raw);
      if (!rt.toolStartedAtByCallId.has(toolCallId)) {
        rt.toolStartedAtByCallId.set(toolCallId, Date.now());
      }
    }
    const title =
      toolDisplayTitle(update.title ?? "", toolNameFromRaw(update.raw), argsFromRaw(update.raw)) ||
      "Tool";
    const kind = String((update.raw.kind as string) ?? "");
    const toolName = toolNameFromRaw(update.raw);
    // OMP Task spawn is redundant with roster cards — skip the shell row.
    if (
      rt.adapter?.id === "omp" &&
      (toolName?.trim().toLowerCase() === "task" || /^task\s*:/i.test((update.title ?? title).trim()))
    ) {
      trackToolFlight(rt, toolCallId, update.status ?? "pending");
      return;
    }
    const isSubagent = isSubagentToolUpdate(
      rt.adapter,
      kind,
      toolName,
      update.title ?? title,
      update.raw,
    );
    const extra = isSubagent ? subagentFieldsFromRaw(update.raw) : {};
    const kindKey = kind.trim().toLowerCase();
    const displayTitle =
      (extra.title && !isPlaceholderSubagentTitle(extra.title) ? extra.title : "") ||
      (title && !isPlaceholderSubagentTitle(title) && !isGenericToolTitle(title) ? title : "") ||
      (isSubagent ? "Subagent" : title);
    // Terminal on the very first event (instant tool): the start is this event.
    const firstEventTerminal =
      (update.status === "completed" || update.status === "failed") && !rt.ingestingReplay;
    if (firstEventTerminal) {
      rt.lastToolFinishedAt = Date.now();
      rt.ttftPending = true;
    }
    const payload: Record<string, unknown> = {
      toolCallId,
      subagentType:
        (kindKey && kindKey !== "other" ? kind : "") || (isSubagent ? "task" : undefined),
      status:
        isSubagent && (update.status === "pending" || update.status === "in_progress" || !update.status)
          ? "running"
          : (update.status ?? "pending"),
      kind,
      raw: update.raw,
      ...extra,
      ...(firstEventTerminal ? { durationMs: 0 } : {}),
      // Resolved display title wins over ACP placeholders from extra/raw.
      title: displayTitle,
      description: displayTitle,
    };

    const existingId = toolCallId ? rt.toolPartByCallId.get(toolCallId) : undefined;
    if (existingId) {
      // cursor/task may have arrived first — enrich that one card without clobbering its title.
      const { title: _title, description: _description, ...rest } = payload;
      const named =
        displayTitle && !isPlaceholderSubagentTitle(displayTitle)
          ? { title: displayTitle, description: displayTitle }
          : {};
      await updatePart(
        rt.sessionId,
        existingId,
        { ...rest, ...named },
        isSubagent ? "subagent" : undefined,
      );
      if (isSubagent && toolCallId) {
        rt.subagentPartByAgentId.set(toolCallId, existingId);
        startCursorStorePoll(rt, toolCallId, existingId);
      }
      return;
    }

    const part = await appendPart(
      rt.sessionId,
      messageId,
      isSubagent ? "subagent" : "tool_call",
      { ...payload, ...takeNewPartMarks(rt) },
    );
    if (toolCallId) rt.toolPartByCallId.set(toolCallId, part.id);
    if (isSubagent && toolCallId) {
      rt.subagentPartByAgentId.set(toolCallId, part.id);
      startCursorStorePoll(rt, toolCallId, part.id);
    }
    trackToolFlight(rt, toolCallId, String(payload.status ?? "pending"));
    return;
  }

  if (update.kind === "tool_call_update") {
    const status = update.status ?? "in_progress";
    const terminal = status === "completed" || status === "failed";
    // Late completion can arrive after runTurn flipped acceptingStream off (elicitation race).
    if (!rt.acceptingStream && !terminal) return;
    const messageId = await ensureAssistantMessage(rt);
    // Tool boundary — same reasoning-phase split as `tool_call` (idempotent;
    // consecutive thought parts still coalesce on the client).
    rt.turnThoughtPartId = null;
    rt.openThoughtPartId = null;
    const toolCallId = normalizeToolCallId(update.toolCallId);
    const partId = rt.toolPartByCallId.get(toolCallId);
    // Merge with the start event so identifying fields (title/toolName/
    // rawInput/kind) survive the status updates that omit them.
    const startRaw = toolCallId ? rt.toolStartRawByCallId.get(toolCallId) : undefined;
    const mergedRaw = { ...(startRaw ?? {}), ...update.raw };
    if (toolCallId) rt.toolStartRawByCallId.set(toolCallId, mergedRaw);
    const title =
      toolDisplayTitle(
        String(mergedRaw.title ?? ""),
        toolNameFromRaw(mergedRaw),
        argsFromRaw(mergedRaw),
      ) || "Tool";
    const kind = String(mergedRaw.kind ?? "");
    const toolName = toolNameFromRaw(mergedRaw);
    // OMP Task spawn shell — no card/row; roster+progress own the UI.
    if (
      rt.adapter?.id === "omp" &&
      !partId &&
      (toolName?.trim().toLowerCase() === "task" || /^task\s*:/i.test(String(mergedRaw.title ?? title).trim()))
    ) {
      trackToolFlight(rt, toolCallId, status);
      return;
    }
    const isSubagent = isSubagentToolUpdate(
      rt.adapter,
      kind,
      toolName,
      String(mergedRaw.title ?? title),
      mergedRaw,
    );
    const extra = isSubagent ? subagentFieldsFromRaw(mergedRaw) : {};
    const kindKey = kind.trim().toLowerCase();
    const displayTitle =
      (extra.title && !isPlaceholderSubagentTitle(extra.title) ? extra.title : "") ||
      (title && !isPlaceholderSubagentTitle(title) && !isGenericToolTitle(title) ? title : "") ||
      (isSubagent ? "Subagent" : title);
    const normalizedStatus =
      isSubagent && (status === "pending" || status === "in_progress")
        ? "running"
        : status;
    // Prefer this update's content when present (ACP replacement snapshot); otherwise
    // fall back to the merged start+update raw so we still see prior chunks.
    const liveRaw =
      update.raw.content !== undefined || update.raw.result !== undefined || update.raw.output !== undefined
        ? update.raw
        : mergedRaw;
    const live = isSubagent ? extractSubagentLiveContent(liveRaw) : { thinking: [], result: "" };
    // First terminal event stamps the tool duration and opens the "next token
    // after a tool" window; late async progress must not reopen the card.
    const firstTerminal =
      terminal &&
      !rt.ingestingReplay &&
      (!toolCallId || !rt.terminalToolCallIds.has(toolCallId));
    const durationMs = firstTerminal ? toolDurationMs(rt, toolCallId) : undefined;
    if (firstTerminal) {
      rt.lastToolFinishedAt = Date.now();
      rt.ttftPending = true;
    }
    // Terminal status is final: late async progress must not reopen the card.
    if (status === "completed" || status === "failed") {
      if (toolCallId) rt.terminalToolCallIds.add(toolCallId);
    } else if (toolCallId && rt.terminalToolCallIds.has(toolCallId)) {
      return;
    }
    const livePatch: Record<string, unknown> = {};
    if (live.result) livePatch.result = live.result;
    if (live.thinking.length) {
      if (update.raw.content !== undefined) {
        // Full content snapshot replaces prior thinking from this tool call.
        livePatch.thinking = live.thinking;
      } else if (partId) {
        const prevPayload = await getPartPayload(partId);
        const prev = Array.isArray(prevPayload?.thinking)
          ? (prevPayload!.thinking as string[])
          : [];
        const merged = [...prev];
        for (const block of live.thinking) {
          if (!merged.includes(block)) merged.push(block);
        }
        livePatch.thinking = merged;
      } else {
        livePatch.thinking = live.thinking;
      }
    }
    if (!partId) {
      // First event seen for this call id (the `tool_call` stream dropped it) — the clock starts here.
      if (toolCallId && !rt.toolStartedAtByCallId.has(toolCallId)) {
        rt.toolStartedAtByCallId.set(toolCallId, Date.now());
      }
      const part = await appendPart(rt.sessionId, messageId, isSubagent ? "subagent" : "tool_call", {
        toolCallId,
        subagentType:
          (kindKey && kindKey !== "other" ? kind : "") || (isSubagent ? "task" : undefined),
        status: normalizedStatus,
        ...(durationMs !== undefined ? { durationMs } : {}),
        kind,
        raw: mergedRaw,
        ...extra,
        ...livePatch,
        ...takeNewPartMarks(rt),
        title: displayTitle,
        description: displayTitle,
      });
      rt.toolPartByCallId.set(toolCallId, part.id);
      if (isSubagent) startCursorStorePoll(rt, toolCallId, part.id);
      trackToolFlight(rt, toolCallId, String(normalizedStatus));
      return;
    }
    const named =
      displayTitle && !isPlaceholderSubagentTitle(displayTitle)
        ? { title: displayTitle, description: displayTitle }
        : {};
    const agentFromLive =
      isSubagent
        ? agentIdFromToolText(live.result) ||
          agentIdFromToolText(textFromUnknown(mergedRaw.result)) ||
          agentIdFromToolText(textFromUnknown(update.raw.content)) ||
          (typeof mergedRaw.agentId === "string" ? mergedRaw.agentId.trim() : "")
        : undefined;
    if (agentFromLive) {
      rt.subagentPartByAgentId.set(agentFromLive, partId);
      if (rt.adapter?.subagentStreaming && CURSOR_AGENT_UUID_RE.test(agentFromLive)) {
        startSubagentThinkingPoll(rt, agentFromLive);
      }
    }
    await updatePart(
      rt.sessionId,
      partId,
      {
        toolCallId,
        status: normalizedStatus,
        ...(durationMs !== undefined ? { durationMs } : {}),
        kind,
        raw: mergedRaw,
        ...extra,
        ...livePatch,
        ...named,
        ...(agentFromLive ? { agentId: agentFromLive } : {}),
      },
      isSubagent ? "subagent" : undefined,
    );
    if (isSubagent) {
      if (normalizedStatus === "completed" || normalizedStatus === "failed") {
        clearCursorStorePoll(rt, toolCallId);
        const agentId = agentFromLive || String((await getPartPayload(partId))?.agentId ?? "");
        if (agentId) void stopSubagentThinkingPoll(rt, agentId);
      } else {
        startCursorStorePoll(rt, toolCallId, partId);
      }
    }
    trackToolFlight(rt, toolCallId, String(normalizedStatus));
    return;
  }

  if (update.kind === "tool_call_content_chunk") {
    if (!rt.acceptingStream) return;
    const toolCallId = normalizeToolCallId(update.toolCallId);
    const partId = rt.toolPartByCallId.get(toolCallId);
    if (!partId) return;
    if (rt.terminalToolCallIds.has(toolCallId)) return;
    const live = extractSubagentLiveContent({ content: update.content });
    if (!live.result && !live.thinking.length) return;
    const prevPayload = await getPartPayload(partId);
    const prevThinking = Array.isArray(prevPayload?.thinking)
      ? (prevPayload!.thinking as string[])
      : [];
    const thinking = [...prevThinking];
    for (const block of live.thinking) {
      if (!thinking.includes(block)) thinking.push(block);
    }
    const prevResult = String(prevPayload?.result ?? "").trim();
    const result = live.result
      ? prevResult
        ? prevResult.endsWith(live.result)
          ? prevResult
          : `${prevResult}\n\n${live.result}`
        : live.result
      : prevResult;
    await updatePart(
      rt.sessionId,
      partId,
      {
        ...(result ? { result } : {}),
        ...(thinking.length ? { thinking } : {}),
        status: "running",
      },
      "subagent",
    );
    return;
  }

  if (update.kind === "plan") {
    const messageId = await ensureAssistantMessage(rt);
    rt.openTextPartId = null;
    const payload = normalizePlanPartPayload(update.raw);
    await appendPart(rt.sessionId, messageId, "plan", payload);
    return;
  }
}

async function handleIncomingRequest(rt: SessionRuntime, req: AcpRequest) {
  const settings = await getSettings();
  const reqKey = requestIdFor(rt.sessionId, req.id);

  // The orchestrator's `builtin/board` RPC: the server answers it, never a card.
  if (req.kind === "board") {
    void handleBoardRequest(rt, req);
    return;
  }

  if (req.kind === "elicitation") {
    rt.lastStreamAt = Date.now();
    rt.elicitationThisTurn = true;
    const mode = String(req.params.mode ?? "form");
    if (mode !== "form") {
      rt.client?.respond(req.id, { action: "decline" });
      return;
    }
    const boundSessionId = String(req.params.sessionId ?? "");
    if (boundSessionId && rt.client?.sessionId && boundSessionId !== rt.client.sessionId) {
      rt.client?.respond(req.id, { action: "cancel" });
      return;
    }
    const message = String(req.params.message ?? "");
    const requestedSchema = (req.params.requestedSchema ?? {
      type: "object",
      properties: {},
    }) as ElicitationRequestedSchema;
    const elicitationPayload = elicitationSchemaToQuestionPayload(message, requestedSchema);
    const acpio = req.params.acpio;
    const uiPayload = {
      title: elicitationPayload.title,
      questions: elicitationPayload.questions,
      elicitation: true,
      ...(acpio && typeof acpio === "object" && !Array.isArray(acpio) ? { acpio } : {}),
    };
    // Register pending before any await — runTurn can return from session/prompt
    // while elicitation is still in flight; settlePromptStream must see pending>0.
    const answered = registerInteractivePending(rt, reqKey, {
      kind: "elicitation",
      rpcId: req.id,
      respondAsElicitation: true,
      elicitationPayload,
    });
    appendDeepLog({
      kind: "elicitation-create",
      sessionId: rt.sessionId,
      data: { requestId: reqKey, message, requestedSchema },
    });
    const messageId = await ensureAssistantMessage(rt);
    await appendPart(rt.sessionId, messageId, "question", {
      requestId: reqKey,
      pending: true,
      ...uiPayload,
    });
    await updateSession(rt.sessionId, { status: "waiting" });
    broadcastToSession(rt.sessionId, {
      type: "question.request",
      sessionId: rt.sessionId,
      requestId: reqKey,
      kind: "ask_question",
      payload: uiPayload,
    });
    // A child chat's question is relayed to the orchestrator that owns it: the
    // chat is parked until an answer comes, and the reader may not be looking
    // at it — the orchestrator answers with `chat_send` (see answerOpenQuestion)
    // or asks the human itself with `ask_human`.
    void relayQuestionToOwner(rt, { ...uiPayload });
    await answered;
    return;
  }

  if (req.kind === "permission") {
    const options =
      ((req.params as { options?: Array<{ optionId: string; kind?: string; name?: string }> }).options ??
        []) as Array<{ optionId: string; kind?: string; name?: string }>;

    const coercedQuestion =
      rt.adapter?.coercePermissionToQuestion?.(req.params) ??
      (permissionOptionsLookLikeQuestion(options)
        ? questionPayloadFromPermission(req.params, options)
        : null);
    if (coercedQuestion) {
      const answered = registerInteractivePending(rt, reqKey, {
        kind: "ask_question",
        rpcId: req.id,
        respondAsPermission: true,
      });
      await rt.enqueue(async () => {
        const messageId = await ensureAssistantMessage(rt);
        await appendPart(rt.sessionId, messageId, "question", {
          requestId: reqKey,
          pending: true,
          ...coercedQuestion,
        });
      });
      await updateSession(rt.sessionId, { status: "waiting" });
      broadcastToSession(rt.sessionId, {
        type: "question.request",
        sessionId: rt.sessionId,
        requestId: reqKey,
        kind: "ask_question",
        payload: coercedQuestion,
      });
      await answered;
      return;
    }

    const pickAllow = () => {
      const byKind =
        options.find((o) => o.kind === "allow_always") ??
        options.find((o) => o.kind === "allow_once" || o.kind === "allow-once") ??
        options.find((o) => /allow[_-]?always/i.test(o.optionId)) ??
        options.find((o) => /allow/i.test(o.optionId));
      return byKind?.optionId ?? options[0]?.optionId ?? "allow_once";
    };

    // Cursor often exposes Task args on the permission request before tool_call
    // content streams — spawn the subagent card immediately with the real title.
    const toolCall = (req.params as { toolCall?: Record<string, unknown> }).toolCall;
    if (toolCall && rt.adapter?.id === "cursor") {
      const kind = String(toolCall.kind ?? "");
      const title = String(toolCall.title ?? "");
      const toolName = toolNameFromRaw(toolCall);
      if (isSubagentToolUpdate(rt.adapter, kind, toolName, title, toolCall)) {
        const toolCallId = String(
          toolCall.toolCallId ?? toolCall.toolCallID ?? toolCall.id ?? "",
        );
        const extra = subagentFieldsFromRaw(toolCall);
        const cardTitle =
          (extra.title && !isPlaceholderSubagentTitle(extra.title) ? extra.title : "") ||
          (title && !isPlaceholderSubagentTitle(title) ? title : "") ||
          "Subagent";
        await rt.enqueue(async () => {
          const messageId = await ensureAssistantMessage(rt);
          await applySubagentCard(
            rt,
            messageId,
            {
              agentId: toolCallId || cardTitle,
              status: "running",
              title: cardTitle,
              description: cardTitle,
              subagentType: "task",
              raw: toolCall,
            },
            toolCallId || undefined,
          );
        });
      }
    }

    if (settings.permissionPolicy === "always") {
      rt.client?.respond(req.id, { outcome: { outcome: "selected", optionId: pickAllow() } });
      return;
    }

    const toolName = String(
      (req.params as { toolCall?: { title?: string; kind?: string } }).toolCall?.title ??
        (req.params as { toolCall?: { kind?: string } }).toolCall?.kind ??
        "",
    );
    if (
      settings.permissionPolicy === "allowlist" &&
      settings.permissionAllowlist.some((x) => toolName.toLowerCase().includes(x.toLowerCase()))
    ) {
      rt.client?.respond(req.id, { outcome: { outcome: "selected", optionId: pickAllow() } });
      return;
    }

    console.log(`[acp:${rt.sessionId}] permission pending rpcId=${String(req.id)}`);
    const permissionAnswered = registerInteractivePending(rt, reqKey, {
      kind: "permission",
      rpcId: req.id,
    });
    await rt.enqueue(async () => {
      const messageId = await ensureAssistantMessage(rt);
      await appendPart(rt.sessionId, messageId, "permission", {
        requestId: reqKey,
        options,
        ...req.params,
      });
    });
    await updateSession(rt.sessionId, { status: "waiting" });
    broadcastToSession(rt.sessionId, {
      type: "permission.request",
      sessionId: rt.sessionId,
      requestId: reqKey,
      payload: { ...req.params, options },
    });
    await permissionAnswered;
    return;
  }

  // The harness holds its own next request: the head of the prompt moved and
  // the reader says whether it is sent at all. Not a model question — the
  // answers land on the drift row that warned about it, so the thread never
  // grows a question bubble with a model's preamble over a decision the loop
  // took by itself.
  if (req.kind === "context_drift") {
    const answered = registerInteractivePending(rt, reqKey, {
      kind: "context_drift",
      rpcId: req.id,
    });
    const payload = {
      requestId: reqKey,
      pending: true,
      ...(typeof req.params.title === "string" ? { title: req.params.title } : {}),
      ...(Array.isArray(req.params.questions) ? { questions: req.params.questions } : {}),
      ...(typeof req.params.driftFile === "string" && req.params.driftFile
        ? { driftFile: req.params.driftFile }
        : {}),
    };
    const driftPart = findOpenDriftPart(await getSessionDetail(rt.sessionId));
    if (driftPart) {
      await updatePart(rt.sessionId, driftPart.id, payload);
    } else {
      const messageId = await ensureAssistantMessage(rt);
      await appendPart(rt.sessionId, messageId, "context_drift", {
        messages: Number(req.params.messages ?? 0),
        prevMessages: Number(req.params.prevMessages ?? 0),
        prefixSame: Number(req.params.prefixSame ?? 0),
        ...payload,
      });
    }
    await updateSession(rt.sessionId, { status: "waiting" });
    broadcastToSession(rt.sessionId, {
      type: "question.request",
      sessionId: rt.sessionId,
      requestId: reqKey,
      kind: "context_drift",
      payload,
    });
    await answered;
    return;
  }

  const interactiveAnswered = registerInteractivePending(rt, reqKey, {
    kind: req.kind,
    rpcId: req.id,
  });
  await rt.enqueue(async () => {
    const messageId = await ensureAssistantMessage(rt);
    const kind = req.kind === "ask_question" ? "question" : "plan";
    const payload =
      kind === "plan"
        ? normalizePlanPartPayload({ requestId: reqKey, pending: true, ...req.params })
        : { requestId: reqKey, pending: true, ...req.params };
    await appendPart(rt.sessionId, messageId, kind === "question" ? "question" : "plan", payload);
  });
  await updateSession(rt.sessionId, { status: "waiting" });
  broadcastToSession(rt.sessionId, {
    type: "question.request",
    sessionId: rt.sessionId,
    requestId: reqKey,
    kind: req.kind === "ask_question" ? "ask_question" : "create_plan",
    payload:
      req.kind === "create_plan"
        ? normalizePlanPartPayload(req.params as Record<string, unknown>)
        : req.params,
  });
  // A plan approval is the reader's own (the panel shows the file and takes the
  // verdict); a question is the orchestrator's to answer or to hand to a human.
  if (req.kind === "ask_question") void relayQuestionToOwner(rt, req.params);

  await interactiveAnswered;
}

// ── orchestrator: the `builtin/board` RPC ───────────────────────────────────

function boardStr(value: unknown, name: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${name}: строка обязательна`);
  return value;
}

function messagePlainText(message: { parts?: Array<{ type: string; payload?: Record<string, unknown> }> }): string {
  return (message.parts ?? [])
    .filter((p) => p.type === "text")
    .map((p) => String(p.payload?.text ?? ""))
    .join("\n")
    .trim();
}

async function handleBoardRequest(rt: SessionRuntime, req: AcpRequest) {
  const params = (req.params ?? {}) as Record<string, unknown>;
  try {
    const result = await runBoardOp(rt, params);
    rt.client?.respond(req.id, result);
  } catch (err) {
    rt.client?.respondError(req.id, err instanceof Error ? err.message : String(err));
  }
}

/** The chat of a flow node: belongs to the task (never a card), runs in the
 *  task's env (or the workspace folder), briefed from the node's instruction.
 *  A node the task already worked through keeps its chat: a return (rework,
 *  acceptance → development) is a continuation — a fresh chat would rebuild the
 *  context the old one already holds and is charged for again. Whether that
 *  chat is still worth continuing (warm cache, room left) is `reuseStageChat`'s
 *  call; a fresh chat opened on a return gets the same return brief. */
export async function openStageChat(
  taskId: string,
  node: FlowNode,
  by: string,
  note?: string,
  from?: string | null,
): Promise<{ chatId: string; reused: boolean } | null> {
  const task = await boardWs.getTask(taskId);
  if (!task) return null;
  const prev = await boardWs.stageChatOf(taskId, node.id);
  const prevChat = prev ? await getSessionDetail(prev.id) : null;
  const returning = prevChat != null;
  let brief = note?.trim() ?? "";
  if (!brief) {
    if (returning) {
      const flow = from ? await boardWs.flowForTask(taskId) : null;
      const fromTitle = from ? flow?.body.nodes.find((n) => n.id === from)?.title ?? from : null;
      brief = boardWs.reentryBrief(node, fromTitle);
    } else {
      brief = boardWs.nodeBrief(node, note);
    }
  }
  if (prevChat && boardWs.reuseStageChat(prevChat)) {
    await boardWs.appendEvent({ taskId, kind: "node_chat", toNode: node.id, by, note: note ?? "", payload: { chatId: prevChat.id } });
    void runPrompt(prevChat.id, brief, {
      provider: prevChat.provider,
      cwd: prevChat.cwd,
      mode: prevChat.mode,
      ...(prevChat.model ? { model: prevChat.model } : {}),
      ...(prevChat.modelParams && Object.keys(prevChat.modelParams).length ? { modelParams: prevChat.modelParams } : {}),
      delivery: "queue",
      origin: "orchestrator",
    }).catch((err) => console.warn(`[board] stage chat ${prevChat.id} failed:`, err));
    return { chatId: prevChat.id, reused: true };
  }
  const settings = await getSettings();
  const lead = task.leadSessionId ? await getSessionDetail(task.leadSessionId) : null;
  const env = await boardWs.taskEnv(taskId);
  const cwd = env?.path ?? task.cwd;
  // A node may name its own agent and model; an unknown agent id falls back to
  // the lead's provider so a stale template cannot break the stage.
  const nodeAgent = node.agent?.trim();
  const pickedAgent = nodeAgent && adapters.get(nodeAgent) ? nodeAgent : null;
  const provider = (pickedAgent ?? lead?.provider ?? settings.defaultProvider) as AgentProvider;
  const model = node.model?.trim() || (!pickedAgent && lead?.model) || "";
  const chat = await createSession({
    title: `${node.title}${task.title ? ` · ${task.title}` : ""}`.slice(0, 80),
    provider,
    cwd,
    mode: "agent",
    ...(model ? { model } : {}),
  });
  await boardWs.tagSession(chat.id, { taskId, nodeId: node.id, parentSessionId: null });
  try {
    boardWs.linkContextDir(cwd, taskId);
  } catch (err) {
    console.warn(`[board] linkContextDir ${cwd}:`, err);
  }
  await boardWs.appendEvent({ taskId, kind: "node_chat", toNode: node.id, by, note: note ?? "", payload: { chatId: chat.id } });
  void runPrompt(chat.id, brief, {
    provider,
    cwd,
    mode: "agent",
    ...(model ? { model } : {}),
    delivery: "queue",
    origin: "orchestrator",
  }).catch((err) => console.warn(`[board] stage chat ${chat.id} failed:`, err));
  return { chatId: chat.id, reused: false };
}

export async function runBoardOp(rt: Pick<SessionRuntime, "sessionId">, params: Record<string, unknown>): Promise<Record<string, unknown>> {
  const op = String(params.op ?? "");
  const sessionId = rt.sessionId;
  const self = await getSessionDetail(sessionId);
  if (!self) throw new Error("сессия не найдена");
  const task = await boardWs.leadTaskOfSession(sessionId);
  const requireTask = (): BoardTaskDto => {
    if (!task) throw new Error("этот чат не ведёт задачу в воркспейсе — инструменты оркестратора недоступны");
    return task;
  };
  const pickTask = async (arg: unknown): Promise<BoardTaskDto> => {
    if (typeof arg === "string" && arg.trim()) {
      const t = await boardWs.getTask(arg.trim());
      if (!t) throw new Error(`задачи ${arg} нет`);
      if (t.leadSessionId !== sessionId) throw new Error(`задачу ${arg} ведёт не этот чат`);
      return t;
    }
    // Several tasks under one orchestrator: "the first open" is a guess that
    // moves the wrong task — name it, the tool takes `taskId`.
    const open = (await boardWs.listTasksByLead(sessionId)).filter((t) => t.state === "open");
    if (open.length > 1) {
      throw new Error(
        `этот чат ведёт несколько задач — укажи taskId: ${open.map((t) => `${t.id} («${t.title || "без названия"}»)`).join(", ")}`,
      );
    }
    return requireTask();
  };
  // A chat names its own task: an orchestrator that leads several still talks
  // to the workers of each — resolving by "the first open task" refused them.
  const ownChatTask = async (chat: { id: string; taskId?: string | null }): Promise<BoardTaskDto> => {
    const t = chat.taskId
      ? (await boardWs.listTasksByLead(sessionId)).find((row) => row.id === chat.taskId)
      : undefined;
    if (!t) throw new Error(`чат ${chat.id} не принадлежит ни одной задаче этого оркестратора`);
    return t;
  };
  const envCwd = async (t: BoardTaskDto) => (await boardWs.taskEnv(t.id))?.path ?? t.cwd;
  const startChat = (chatId: string, text: string, chat: { provider: AgentProvider; cwd: string; mode: AgentMode; model?: string; modelParams?: Record<string, string> }, origin: string, delivery: PromptDelivery = "queue") => {
    void runPrompt(chatId, text, {
      provider: chat.provider,
      cwd: chat.cwd,
      mode: chat.mode,
      ...(chat.model ? { model: chat.model } : {}),
      ...(chat.modelParams && Object.keys(chat.modelParams).length ? { modelParams: chat.modelParams } : {}),
      delivery,
      origin,
    }).catch((err) => console.warn(`[board] chat ${chatId} prompt failed:`, err));
  };

  switch (op) {
    case "spawn_chat": {
      const t = await pickTask(params.taskId);
      const brief = boardStr(params.brief, "brief");
      const ws = await boardWs.workspaceDto(t.cwd);
      if (ws?.maxChildChats != null) {
        const running = await boardWs.runningChildChats(sessionId);
        if (running >= ws.maxChildChats) {
          throw new Error(`лимит дочерних чатов оркестратора: ${ws.maxChildChats} (сейчас работает ${running})`);
        }
      }
      const cwd =
        typeof params.cwd === "string" && params.cwd.trim()
          ? path.resolve(t.cwd, params.cwd.trim())
          : await envCwd(t);
      // The orchestrator clones the repo itself before the first chat: in an
      // empty env folder a chat has nothing to work in (no repo, no AGENTS.md).
      const envNow = await boardWs.taskEnv(t.id);
      if (envNow && path.resolve(cwd) === path.resolve(envNow.path)) {
        const entries = fs.existsSync(envNow.path)
          ? fs.readdirSync(envNow.path).filter((name) => name !== ".acpio")
          : [];
        if (!entries.length) {
          throw new Error(
            `окружение ${envNow.id} пустое (${envNow.path}) — склонируй репозиторий в его корень сам (git clone … ., без подпапки repo/) и потом запускай чат`,
          );
        }
      }
      const title = (typeof params.title === "string" && params.title.trim()) || brief.split(/\r?\n/)[0]!.slice(0, 60);
      const child = await createSession({
        title,
        provider: self.provider,
        cwd,
        mode: self.mode,
        ...(self.model ? { model: self.model } : {}),
        ...(self.modelParams && Object.keys(self.modelParams).length ? { modelParams: self.modelParams } : {}),
      });
      await boardWs.tagSession(child.id, { taskId: t.id, parentSessionId: sessionId, nodeId: null });
      try {
        boardWs.linkContextDir(cwd, t.id);
      } catch (err) {
        console.warn(`[board] linkContextDir ${cwd}:`, err);
      }
      // The brief stays one sentence: the facts a chat cannot learn by itself
      // (its env, the port, the manifest, the task context) the server writes
      // into the child's head at boot (see `taskFacts`), not into the message.
      startChat(
        child.id,
        brief,
        { provider: self.provider, cwd, mode: self.mode, model: self.model ?? undefined, modelParams: self.modelParams ?? undefined },
        `chat:${sessionId}`,
      );
      return { chatId: child.id, text: `Чат ${child.id} запущен в ${cwd}: «${title}». Окончание хода придёт отдельным сообщением.` };
    }
    case "chat_send": {
      const chatId = boardStr(params.chatId, "chatId");
      const chat = await getSessionDetail(chatId);
      if (!chat) throw new Error(`чата ${chatId} нет`);
      await ownChatTask(chat);
      const text = boardStr(params.text, "text");
      // The chat is parked on a question (its `ask` was relayed here): the
      // message is that question's answer — a turn queued behind the question
      // would wait for an answer nobody is about to give.
      const answered = await answerOpenQuestion(chatId, text);
      if (answered) return { text: answered };
      // The orchestrator chooses between waiting for the chat's running turn
      // (`queue`, the default) and interrupting it to be heard at once.
      const delivery: PromptDelivery = params.delivery === "steer" ? "steer" : "queue";
      startChat(chatId, text, { provider: chat.provider, cwd: chat.cwd, mode: chat.mode, model: chat.model ?? undefined, modelParams: chat.modelParams ?? undefined }, `chat:${sessionId}`, delivery);
      return {
        text:
          delivery === "steer"
            ? `Отправлено чату ${chatId} с прерыванием идущего хода; окончание хода придёт отдельным сообщением.`
            : `Отправлено чату ${chatId}; окончание хода придёт отдельным сообщением.`,
      };
    }
    case "chat_result": {
      const chatId = boardStr(params.chatId, "chatId");
      const d = await getSessionDetail(chatId);
      if (!d) throw new Error(`чата ${chatId} нет`);
      const lastAssistant = [...d.messages].reverse().find((m) => m.role === "assistant");
      const answer = lastAssistant ? messagePlainText(lastAssistant) : "(ответа ещё нет)";
      const reports: string[] = [];
      if (d.taskId) {
        try {
          reports.push(...fs.readdirSync(path.join(boardWs.contextDirFor(d.taskId), "reports")));
        } catch {
          /* no reports yet */
        }
      }
      const ctx = boardWs.contextRelPath(self.cwd, d.taskId ?? "");
      const tail = reports.length ? `\n\nОтчёты (${ctx}/reports): ${reports.join(", ")}` : "\n\nОтчётов в reports/ пока нет.";
      return { text: `Последний ответ чата ${chatId}:\n\n${answer.slice(0, 12000)}${tail}` };
    }
    case "chat_read": {
      const chatId = boardStr(params.chatId, "chatId");
      const limit = Math.max(1, Math.min(40, Number(params.limit) || 10));
      const d = await getSessionDetail(chatId);
      if (!d) throw new Error(`чата ${chatId} нет`);
      const rows = d.messages.slice(-limit).map((m) => {
        const who = m.role === "assistant" ? "агент" : m.origin && m.origin !== "human" ? `${m.origin === "orchestrator" ? "оркестратор" : "чат " + m.origin.replace(/^chat:/, "")}` : "человек";
        return `[${who}] ${messagePlainText(m).slice(0, 400) || "(без текста)"}`;
      });
      return { text: `Последние сообщения чата ${chatId} (${rows.length} из ${d.messages.length}):\n\n${rows.join("\n\n")}` };
    }
    case "chat_stop": {
      const chatId = boardStr(params.chatId, "chatId");
      const chat = await getSessionDetail(chatId);
      if (!chat) throw new Error(`чата ${chatId} нет`);
      await ownChatTask(chat);
      if (chatId === sessionId) throw new Error("этот чат — ты сам: просто закончи ход");
      await cancelPrompt(chatId, { by: "orchestrator" });
      const after = await getSessionDetail(chatId);
      return { text: `Чат ${chatId} остановлен (status ${after?.status ?? "idle"}). Продолжить — chat_send.` };
    }
    case "create_task": {
      const t = requireTask();
      const title = boardStr(params.title, "title");
      const brief = typeof params.brief === "string" ? params.brief : "";
      const limits = await boardWs.orchestratorLimits(t.cwd, sessionId);
      if (!limits.ok) throw new Error(limits.error);
      // The new task is led by its own orchestrator in the workspace root — the
      // same folder this chat works in, not another task's env clone. It gets
      // no board card: it lives in this orchestrator's card and chat.
      const newTask = await boardWs.createTask({
        boardId: t.boardId,
        cwd: t.cwd,
        title,
        description: brief,
        leadSessionId: sessionId,
        createdBySessionId: sessionId,
        sourceTaskId: t.id,
        from: Array.isArray(params.from) ? params.from.map(String) : undefined,
      });
      await boardWs.writeFlowMd(newTask.id);
      await boardWs.linkOrchestratorTask(self.cwd, newTask.id);
      return {
        taskId: newTask.id,
        text: `Задача ${newTask.id} («${title}») заведена в карточке этого оркестратора. Контекст — ${boardWs.contextRelPath(t.cwd, newTask.id)}. Ведёт её этот чат; чаты задачи — spawn_chat, стадии — stage_move.`,
      };
    }
    case "task_list": {
      const tasks = await boardWs.listTasksByLead(sessionId);
      if (!tasks.length) return { text: "У этого чата нет задач." };
      const rows = tasks.map(
        (t) =>
          `- ${t.id} · «${t.title || "без названия"}» · ${t.state === "closed" ? "закрыта" : "открыта"} · стадия ${t.nodeId ?? "—"} · контекст ${boardWs.contextRelPath(self.cwd, t.id)}`,
      );
      return { text: `Задачи этого оркестратора:\n${rows.join("\n")}` };
    }
    case "task_send": {
      const t = await pickTask(params.taskId);
      const text = boardStr(params.text, "text");
      if (!t.leadSessionId || t.leadSessionId === sessionId) {
        throw new Error("эта задача под управлением этого же чата — используй spawn_chat/chat_send");
      }
      const lead = await getSessionDetail(t.leadSessionId);
      if (!lead) throw new Error(`ведущего чата задачи ${t.id} нет`);
      startChat(lead.id, text, { provider: lead.provider, cwd: lead.cwd, mode: lead.mode, model: lead.model ?? undefined, modelParams: lead.modelParams ?? undefined }, `chat:${sessionId}`);
      return { text: `Отправлено ведущему чату ${lead.id} задачи ${t.id}.` };
    }
    case "task_close": {
      const t = await pickTask(params.taskId);
      const note = typeof params.note === "string" ? params.note : "";
      await boardWs.closeTask(t.id, sessionId, note);
      // The closed task's chats are stopped: its workers must not keep editing
      // a checkout the task no longer holds. This chat keeps its turn.
      await stopTaskChats(t.id, { except: sessionId, by: "orchestrator" });
      return { text: `Задача ${t.id} закрыта, её чаты остановлены.` };
    }
    case "lease_env": {
      const t = await pickTask(params.taskId);
      const res = await boardWs.leaseEnv(t.id);
      if (!res.ok) throw new Error(res.error);
      const leases = res.leases.length ? res.leases : await boardWs.listTaskLeases(t.id);
      const leaseText = leases.length ? ` Порты: ${leases.map((l) => l.value).join(", ")}.` : "";
      return {
        envId: res.env.id,
        path: res.env.path,
        text: res.reused
          ? `Взято окружение из пула: ${res.env.path} (envId ${res.env.id}, состояние ${res.env.state}). Чаты задачи будут запускаться в нём.${leaseText}`
          : `Создано окружение ${res.env.path} (envId ${res.env.id}) — пустая папка, корень будущего клона; манифест — .acpio/envs/${res.env.id}.md в корне воркспейса. Склонируй репозиторий сам (git clone в эту папку, без подпапки repo/) и только потом зови первый spawn_chat: в пустой папке чат откажут. cwd чатов — корень репо, его AGENTS.md и правила подхватываются сами; что склонировано и как поднять — в манифест.${leaseText}`,
      };
    }
    case "release_env": {
      const envId = boardStr(params.envId, "envId");
      const state = params.state === "unknown" || params.state === "ready" ? params.state : "used";
      const env = await boardWs.releaseEnv(envId, state);
      if (!env) throw new Error(`окружения ${envId} нет`);
      return { text: `Окружение ${env.path} возвращено в пул (state ${env.state}), его ресурсы освобождены.` };
    }
    case "lease_resource": {
      const t = await pickTask(params.taskId);
      const count = params.count != null ? Number(params.count) : undefined;
      const leases = await boardWs.allocatePorts(t.cwd, t.id, null, count);
      return { text: `Выдано задаче ${t.id} портов: ${leases.map((l) => l.value).join(", ")}.` };
    }
    case "register_env": {
      const t = await pickTask(params.taskId);
      const envPath = boardStr(params.path, "path");
      const env = await boardWs.registerEnv(t.id, envPath);
      return { envId: env.id, text: `Окружение ${env.path} привязано к задаче ${t.id} (envId ${env.id}).` };
    }
    case "offer_workspace": {
      const t = await pickTask(params.taskId);
      const env = await boardWs.taskEnv(t.id);
      if (!env) throw new Error("у задачи нет окружения — сначала lease_env");
      // The path is resolved here, never taken from the model: the button
      // opens the task's own env folder, and the client reads it off this line.
      return {
        taskId: t.id,
        envId: env.id,
        path: env.path,
        text: `Кнопка «Открыть воркспейс» показана в чате.\nОкружение: ${env.path}`,
      };
    }
    case "stage_offer": {
      const t = await pickTask(params.taskId);
      const to = boardStr(params.to, "to");
      const flow = await boardWs.flowForTask(t.id);
      if (!flow) throw new Error("у задачи нет флоу");
      const from = t.nodeId ?? "";
      if (!from) throw new Error("задача ещё не на стадии");
      const target = flow.body.nodes.find((n) => n.id === to);
      if (!target) throw new Error(`во флоу нет узла ${to}`);
      const edge = flow.body.edges.find((e) => e.from === from && e.to === to);
      if (!edge) throw new Error(`перехода ${from} → ${to} нет во флоу`);
      if (edge.gate !== "human") {
        throw new Error(`переход ${from} → ${to} не требует подтверждения человека — двигай через stage_move`);
      }
      const fromTitle = flow.body.nodes.find((n) => n.id === from)?.title ?? from;
      return { taskId: t.id, from, fromTitle, to, toTitle: target.title };
    }
    case "stage_approve": {
      const t = await pickTask(params.taskId);
      const to = boardStr(params.to, "to");
      const outcome = await boardWs.moveTaskStage(t.id, to, { by: "human" });
      if (!outcome.ok) throw new Error(outcome.error);
      const from = outcome.from ?? "старт";
      if (outcome.node.kind === "chat") {
        const chat = await openStageChat(t.id, outcome.node, "human", undefined, outcome.from);
        return {
          chatId: chat?.chatId,
          text: `Человек подтвердил: стадия ${from} → ${outcome.node.id} («${outcome.node.title}»). ${chat?.reused ? "Продолжен" : "Открыт"} чат стадии ${chat?.chatId}; окончание хода придёт отдельным сообщением.`,
        };
      }
      if (outcome.closed) {
        await stopTaskChats(t.id, { except: sessionId, by: "orchestrator" });
        return { text: `Человек подтвердил: стадия ${from} → ${outcome.node.id} («${outcome.node.title}»). Задача закрыта, её чаты остановлены, окружение возвращено в пул.` };
      }
      return { text: `Человек подтвердил: стадия ${from} → ${outcome.node.id} («${outcome.node.title}»). Узел-решение: чат не открывается.` };
    }
    case "stage_move": {
      const t = await pickTask(params.taskId);
      const to = boardStr(params.to, "to");
      const note = typeof params.note === "string" ? params.note : "";
      const outcome = await boardWs.moveTaskStage(t.id, to, { by: sessionId, note });
      if (!outcome.ok) throw new Error(outcome.error);
      const from = outcome.from ?? "старт";
      if (outcome.node.kind === "chat") {
        const chat = await openStageChat(t.id, outcome.node, sessionId, note, outcome.from);
        return {
          chatId: chat?.chatId,
          text: `Стадия ${from} → ${outcome.node.id} («${outcome.node.title}»). ${chat?.reused ? "Продолжен" : "Открыт"} чат стадии ${chat?.chatId}; окончание хода придёт отдельным сообщением.`,
        };
      }
      if (outcome.closed) {
        await stopTaskChats(t.id, { except: sessionId, by: "orchestrator" });
        return { text: `Стадия ${from} → ${outcome.node.id} («${outcome.node.title}»). Задача закрыта, её чаты остановлены, окружение возвращено в пул.` };
      }
      return { text: `Стадия ${from} → ${outcome.node.id} («${outcome.node.title}»). Узел-решение: чат не открывается.` };
    }
    case "flow_edit": {
      const t = requireTask();
      const patch = (params.patch ?? {}) as FlowPatch;
      if (typeof patch !== "object" || patch === null || Array.isArray(patch)) throw new Error("patch: нужен объект {nodes?, edges?}");
      const draft = await boardWs.createDraft(t.cwd, {
        patch,
        author: sessionId,
        reason: typeof params.reason === "string" ? params.reason : "",
      });
      return {
        draftId: draft.id,
        text: `Черновик флоу ${draft.id} сохранён (база v${draft.baseVersion}). Применить его может только человек — вкладка «Флоу» воркспейса.`,
      };
    }
    default:
      throw new Error(`неизвестная операция board: ${op}`);
  }
}

const MAX_SUBAGENT_THINKING_BLOCKS = 30;
const MAX_SUBAGENT_TRANSCRIPT_PAGES = 10;
/** Live thinking poll cadence per running subagent. */
const SUBAGENT_THINKING_POLL_MS = 1500;
/** Cursor store.db poll cadence for Task title/agentId while ACP is silent. */
const CURSOR_STORE_POLL_MS = 400;
const CURSOR_AGENT_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface SubagentThinkingPoll {
  timer: NodeJS.Timeout | undefined;
  /** Byte offset of the next incremental transcript drain. */
  lastByte: number;
  /** Thinking blocks already attached to the card (deduped, capped). */
  blocks: string[];
  /** True while a drain is in flight — skip ticks instead of stacking. */
  inFlight: boolean;
  /** True once the first snapshot (from byte 0) has been applied. */
  seeded: boolean;
}

function clearCursorStorePoll(rt: SessionRuntime, toolCallId: string): void {
  const poll = rt.cursorStorePoll.get(toolCallId);
  if (!poll) return;
  clearInterval(poll.timer);
  rt.cursorStorePoll.delete(toolCallId);
}

/**
 * While Cursor Task runs, ACP often has empty rawInput and no content chunks.
 * Poll `~/.cursor/acp-sessions/<id>/store.db` for description + agentId, then
 * kick off the JSONL transcript drain once the real agent UUID appears.
 */
function startCursorStorePoll(rt: SessionRuntime, toolCallId: string, partId: string): void {
  if (rt.adapter?.id !== "cursor") return;
  if (rt.cursorStorePoll.has(toolCallId)) return;
  const poll = { timer: undefined as NodeJS.Timeout | undefined, inFlight: false };
  rt.cursorStorePoll.set(toolCallId, poll);
  rt.subagentPartByAgentId.set(toolCallId, partId);
  const startedAt = Date.now();

  const tick = async () => {
    if (poll.inFlight) return;
    if (rt.terminalToolCallIds.has(toolCallId)) {
      clearCursorStorePoll(rt, toolCallId);
      return;
    }
    poll.inFlight = true;
    try {
      const detail = await getSessionDetail(rt.sessionId);
      const acpSessionId = rt.client?.sessionId || detail?.acpSessionId || null;
      const prev = (await getPartPayload(partId)) ?? {};
      let enrich = await enrichCursorToolFromStore(acpSessionId, toolCallId);
      if (!enrich?.agentId) {
        const bound = new Set(
          [...rt.subagentPartByAgentId.keys()].filter((k) => CURSOR_AGENT_UUID_RE.test(k)),
        );
        const guessed =
          (await findRecentCursorAgentId({
            cwd: detail?.cwd,
            prompt: String(prev.prompt ?? ""),
            description:
              String(prev.description ?? prev.title ?? "").trim() &&
              !isPlaceholderSubagentTitle(String(prev.description ?? prev.title ?? ""))
                ? String(prev.description ?? prev.title ?? "")
                : "",
            newerThanMs: startedAt - 5_000,
          })) ||
          (
            await findRecentCursorAgentIds({
              cwd: detail?.cwd,
              newerThanMs: startedAt - 5_000,
              limit: 4,
              exclude: bound,
            })
          )[0];
        if (guessed) enrich = { ...(enrich ?? {}), agentId: guessed, status: "running" };
      }
      if (!enrich) return;
      const patch: Record<string, unknown> = {};
      if (enrich.description && !isPlaceholderSubagentTitle(enrich.description)) {
        patch.title = enrich.description;
        patch.description = enrich.description;
      }
      if (enrich.prompt && !prev.prompt) patch.prompt = enrich.prompt;
      if (enrich.thinking?.length) patch.thinking = enrich.thinking.slice(0, MAX_SUBAGENT_THINKING_BLOCKS);
      if (enrich.result && enrich.status !== "running") patch.result = enrich.result;
      if (enrich.status) patch.status = enrich.status;
      if (enrich.agentId) {
        patch.agentId = enrich.agentId;
        rt.subagentPartByAgentId.set(enrich.agentId, partId);
        if (rt.adapter?.subagentStreaming && CURSOR_AGENT_UUID_RE.test(enrich.agentId)) {
          startSubagentThinkingPoll(rt, enrich.agentId);
        }
      }
      if (Object.keys(patch).length) {
        const updated = await updatePart(rt.sessionId, partId, patch, "subagent");
        if (!updated) {
          clearCursorStorePoll(rt, toolCallId);
          return;
        }
      }
      if (enrich.status === "completed" || enrich.status === "failed") {
        clearCursorStorePoll(rt, toolCallId);
        if (enrich.agentId) void stopSubagentThinkingPoll(rt, enrich.agentId);
      }
    } catch (err) {
      console.error(`[subagent] cursor store poll failed for ${toolCallId}`, err);
    } finally {
      poll.inFlight = false;
    }
  };

  void tick();
  poll.timer = setInterval(() => {
    void tick();
  }, CURSOR_STORE_POLL_MS);
  poll.timer.unref?.();
}

function clearSubagentThinkingPoll(rt: SessionRuntime, id: string): void {
  const poll = rt.subagentThinkingPoll.get(id);
  if (!poll) return;
  clearInterval(poll.timer);
  rt.subagentThinkingPoll.delete(id);
}

/**
 * One incremental drain of a subagent's transcript via `_omp/agents/messages`.
 * Appends any new assistant `thinking` blocks to the card payload so the
 * reasoning streams into the card while the agent runs. Runs detached from
 * the update queue; failures are logged, never thrown into the stream.
 */
async function drainSubagentThinking(rt: SessionRuntime, id: string, poll: SubagentThinkingPoll): Promise<void> {
  const client = rt.client;
  const readTranscript = rt.adapter?.readSubagentTranscript;
  if (!client || !readTranscript) {
    clearSubagentThinkingPoll(rt, id);
    return;
  }
  if (poll.inFlight) return;
  poll.inFlight = true;
  try {
    const detail = await getSessionDetail(rt.sessionId);
    const transcriptClient = {
      requestAgent: <T,>(method: string, params: Record<string, unknown>) =>
        client.requestAgent<T>(method, params),
      cwd: detail?.cwd,
      acpSessionId: client.sessionId ?? detail?.acpSessionId ?? undefined,
    };
    let { lastByte, blocks } = poll;
    const tools: Array<{ name: string; args?: string; status?: string }> = [];
    for (let page = 0; page < MAX_SUBAGENT_TRANSCRIPT_PAGES; page++) {
      const res = (await readTranscript(transcriptClient, id, lastByte)) ?? {};
      if (res.reset || !poll.seeded) {
        blocks = [];
        lastByte = 0;
        poll.seeded = true;
      }
      const from = res.fromByte ?? lastByte;
      for (const msg of res.messages ?? []) {
        if (msg.role !== "assistant" || !Array.isArray(msg.content)) continue;
        for (const block of msg.content) {
          const b = block as {
            type?: string;
            thinking?: string;
            name?: string;
            args?: unknown;
            arguments?: unknown;
            input?: unknown;
          };
          const blockType = String(b.type ?? "").toLowerCase().replace(/_/g, "");
          // OMP: `toolCall`; Cursor/Anthropic-style: `tool_use` / `tool-call`.
          if (blockType === "toolcall" || blockType === "tooluse") {
            const name = String(b.name ?? "tool").trim() || "tool";
            const rawArgs = b.args ?? b.arguments ?? b.input;
            const args =
              typeof rawArgs === "string"
                ? rawArgs.trim()
                : rawArgs && typeof rawArgs === "object"
                  ? JSON.stringify(rawArgs).slice(0, 200)
                  : "";
            const prev = tools[tools.length - 1];
            if (!prev || prev.name !== name || prev.args !== args) {
              if (prev?.status === "running") prev.status = "completed";
              tools.push({ name, ...(args ? { args } : {}), status: "running" });
            }
          }
          const thought =
            (b.type === "thinking" || b.type === "reasoning" || b.type === "tool_use") &&
            typeof b.thinking === "string"
              ? b.thinking
              : typeof b.thinking === "string"
                ? b.thinking
                : "";
          const text = thought.trim();
          if (!text) continue;
          if (!blocks.includes(text)) blocks.push(text);
          if (blocks.length >= MAX_SUBAGENT_THINKING_BLOCKS) break;
        }
      }
      blocks = blocks.slice(0, MAX_SUBAGENT_THINKING_BLOCKS);
      const next = res.nextByte ?? 0;
      if (blocks.length >= MAX_SUBAGENT_THINKING_BLOCKS || res.reset || next <= from) break;
      lastByte = next;
    }
    poll.blocks = blocks;
    poll.lastByte = lastByte;
    const partId = rt.subagentPartByAgentId.get(id);
    if (!partId) return;
    const prevPayload = await getPartPayload(partId);
    const prevTools = Array.isArray(prevPayload?.tools)
      ? (prevPayload!.tools as Array<{ name: string; args?: string; status?: string }>)
      : [];
    const mergedTools = prevTools.slice();
    for (const tool of tools) {
      const last = mergedTools[mergedTools.length - 1];
      if (last && last.name === tool.name && last.args === tool.args) {
        last.status = tool.status;
      } else {
        if (last?.status === "running") last.status = "completed";
        mergedTools.push(tool);
      }
    }
    const updated = await updatePart(
      rt.sessionId,
      partId,
      {
        thinking: poll.blocks,
        ...(mergedTools.length ? { tools: mergedTools.slice(-40) } : {}),
      },
      "subagent",
    );
    if (!updated) clearSubagentThinkingPoll(rt, id);
  } catch (err) {
    console.error(`[subagent] thinking drain failed for ${id}`, err);
  } finally {
    poll.inFlight = false;
  }
}

/**
 * Start the live thinking stream for a running subagent: an immediate drain
 * (full snapshot from byte 0), then an incremental drain every poll tick.
 */
function startSubagentThinkingPoll(rt: SessionRuntime, id: string): void {
  if (rt.subagentThinkingPoll.has(id)) return;
  const poll: SubagentThinkingPoll = { timer: undefined, lastByte: 0, blocks: [], inFlight: false, seeded: false };
  rt.subagentThinkingPoll.set(id, poll);
  void drainSubagentThinking(rt, id, poll);
  poll.timer = setInterval(() => {
    void drainSubagentThinking(rt, id, poll);
  }, SUBAGENT_THINKING_POLL_MS);
  poll.timer.unref?.();
}

/**
 * Stop the live stream at a terminal state: one final drain catches any
 * blocks that landed after the last tick. For an agent that was never polled
 * while running (e.g. we joined mid-run) this is a single full snapshot.
 * Cursor may flush `agent-transcripts` a beat after Task completes — retry briefly.
 */
async function stopSubagentThinkingPoll(rt: SessionRuntime, id: string): Promise<void> {
  if (rt.subagentTranscriptDone.has(id)) return;
  const poll = rt.subagentThinkingPoll.get(id);
  clearSubagentThinkingPoll(rt, id);
  const partId = rt.subagentPartByAgentId.get(id);
  if (!partId) {
    rt.subagentTranscriptDone.add(id);
    return;
  }
  const empty = { timer: undefined, lastByte: 0, blocks: [], inFlight: false, seeded: false };
  for (let attempt = 0; attempt < 6; attempt++) {
    await drainSubagentThinking(rt, id, poll ?? empty);
    const payload = await getPartPayload(partId);
    const thinking = Array.isArray(payload?.thinking) ? payload!.thinking.length : 0;
    const tools = Array.isArray(payload?.tools) ? payload!.tools.length : 0;
    if (thinking > 0 || tools > 0) break;
    await new Promise((r) => setTimeout(r, 350));
  }
  const finalPayload = await getPartPayload(partId);
  if (Array.isArray(finalPayload?.tools) && finalPayload!.tools.length) {
    const tools = (finalPayload!.tools as Array<Record<string, unknown>>).map((tool) =>
      String(tool.status ?? "") === "running" ? { ...tool, status: "completed" } : tool,
    );
    await updatePart(rt.sessionId, partId, { tools }, "subagent");
  }
  rt.subagentTranscriptDone.add(id);
}

async function handleExtension(
  rt: SessionRuntime,
  ext: { method: string; kind: AdapterExtensionKind; params: Record<string, unknown> },
) {
  const messageId = await ensureAssistantMessage(rt);
  const adapter = rt.adapter;
  switch (ext.kind) {
    case "todos": {
      await appendPart(rt.sessionId, messageId, "todo", ext.params);
      return;
    }
    case "image": {
      await appendPart(rt.sessionId, messageId, "status", { kind: "image", ...ext.params });
      return;
    }
    case "subagent_task": {
      const mapped = adapter?.subagentTaskCard?.(ext.params);
      if (!mapped) return;
      await applySubagentCard(rt, messageId, mapped.card, mapped.toolCallId);
      return;
    }
    case "subagent_roster": {
      const agents = Array.isArray(ext.params.agents)
        ? (ext.params.agents as Record<string, unknown>[])
        : [];
      for (const entry of agents) {
        const card = adapter?.subagentCardFromRoster?.(entry);
        if (!card) continue;
        await applySubagentCard(rt, messageId, card);
      }
      return;
    }
    case "subagent_progress": {
      // OMP wraps the snapshot in `{agent}`; opencode (and most harnesses) send
      // the flat entry itself — fall back to the params as the entry.
      const entry = (ext.params.agent ?? ext.params) as Record<string, unknown>;
      const card = adapter?.subagentCardFromProgress?.(entry);
      if (!card) return;
      await applySubagentCard(rt, messageId, card);
      return;
    }
  }
}

/** Card payload the core stores on a subagent part. */
function subagentPayload(card: SubagentCardUpdate): Record<string, unknown> {
  return {
    agentId: card.agentId,
    ...(card.parentId ? { parentId: card.parentId } : {}),
    status: card.status,
    title: card.title,
    description: card.description ?? card.title,
    // Completion / live body — UI reads `result` (not the Task launch `prompt`).
    ...(card.body ? { result: card.body } : {}),
    ...(card.tools?.length ? { tools: card.tools } : {}),
    ...(card.subagentType ? { subagentType: card.subagentType } : {}),
    ...(card.metrics ? { metrics: card.metrics } : {}),
    ...(card.resolvedModel ? { resolvedModel: card.resolvedModel } : {}),
    raw: card.raw,
  };
}

/** Soft-merge so progress ticks don't wipe a better title / prior tools. */
async function mergeSubagentPayload(
  partId: string,
  card: SubagentCardUpdate,
): Promise<Record<string, unknown>> {
  const prev = (await getPartPayload(partId)) ?? {};
  const next = subagentPayload(card);
  const prevTitle = String(prev.title ?? prev.description ?? "").trim();
  const nextTitle = String(next.title ?? next.description ?? "").trim();
  const keepTitle =
    prevTitle &&
    !isPlaceholderSubagentTitle(prevTitle) &&
    (isPlaceholderSubagentTitle(nextTitle) || nextTitle === card.agentId);
  if (keepTitle) {
    next.title = prevTitle;
    next.description = prevTitle;
  }
  const prevTools = Array.isArray(prev.tools) ? (prev.tools as unknown[]) : [];
  const nextTools = Array.isArray(next.tools) ? (next.tools as unknown[]) : [];
  if (nextTools.length && prevTools.length) {
    const merged = prevTools.slice() as Array<Record<string, unknown>>;
    for (const tool of nextTools as Array<Record<string, unknown>>) {
      const name = String(tool.name ?? "");
      const args = String(tool.args ?? "");
      const last = merged[merged.length - 1];
      if (last && String(last.name ?? "") === name && String(last.args ?? "") === args) {
        last.status = tool.status ?? last.status;
      } else {
        if (String(last?.status ?? "") === "running") last.status = "completed";
        merged.push(tool);
      }
    }
    next.tools = merged.slice(-40);
  } else if (!nextTools.length && prevTools.length) {
    // Later roster/progress ticks often omit currentTool — keep what we already saw.
    const kept = prevTools.slice(-40) as Array<Record<string, unknown>>;
    if (card.status === "completed" || card.status === "failed") {
      for (const tool of kept) {
        if (String(tool.status ?? "") === "running") tool.status = "completed";
      }
    }
    next.tools = kept;
  }
  return next;
}

/** Running Task card from this turn that is not yet bound to a registry agent id. */
function findOrphanRunningSubagentPart(rt: SessionRuntime): string | undefined {
  for (const [callId, partId] of rt.toolPartByCallId) {
    // Only Task/subagent shells — never adopt a Shell/Read tool_call as a card.
    if (!rt.subagentPartByAgentId.has(callId)) continue;
    if (rt.terminalToolCallIds.has(callId)) continue;
    // Prefer cards still keyed only by toolCallId (OMP progress uses a different id).
    const bound = [...rt.subagentPartByAgentId.entries()].filter(([, id]) => id === partId);
    const onlyToolKey = bound.length === 0 || bound.every(([key]) => key === callId);
    if (onlyToolKey) return partId;
  }
  return undefined;
}

/** Upsert one normalized subagent card, with the harness's card lifecycle. */
async function applySubagentCard(
  rt: SessionRuntime,
  messageId: string,
  card: SubagentCardUpdate,
  toolCallId?: string,
): Promise<void> {
  let partId: string | undefined;
  // cursor/task and the parallel ACP tool_call share the toolCallId — one card.
  if (toolCallId) {
    const existingToolPart = rt.toolPartByCallId.get(toolCallId);
    if (existingToolPart) {
      await updatePart(
        rt.sessionId,
        existingToolPart,
        await mergeSubagentPayload(existingToolPart, card),
        "subagent",
      );
      partId = existingToolPart;
    }
  }
  if (!partId) {
    const existingId = rt.subagentPartByAgentId.get(card.agentId);
    if (existingId) {
      await updatePart(
        rt.sessionId,
        existingId,
        await mergeSubagentPayload(existingId, card),
        "subagent",
      );
      partId = existingId;
    } else if (card.status === "running" || toolCallId) {
      // OMP: progress/roster id ≠ parent Task toolCallId — adopt the orphan Task card.
      if (!toolCallId) {
        const orphan = findOrphanRunningSubagentPart(rt);
        if (orphan) {
          await updatePart(rt.sessionId, orphan, await mergeSubagentPayload(orphan, card), "subagent");
          partId = orphan;
        }
      }
      if (!partId) {
        const part = await appendPart(rt.sessionId, messageId, "subagent", {
          title: card.title,
          description: card.description ?? card.title,
          ...subagentPayload(card),
        });
        partId = part.id;
        if (toolCallId) rt.toolPartByCallId.set(toolCallId, part.id);
      }
      rt.subagentPartByAgentId.set(card.agentId, partId);
    }
  }
  if (partId) {
    rt.subagentPartByAgentId.set(card.agentId, partId);
    if (toolCallId) rt.subagentPartByAgentId.set(toolCallId, partId);
  }
  // Live thinking stream: drain while running, one final snapshot at terminal.
  if (rt.adapter?.subagentStreaming && partId) {
    if (card.status === "running") {
      if (toolCallId && rt.adapter.id === "cursor") {
        startCursorStorePoll(rt, toolCallId, partId);
      }
      // Cursor JSONL is keyed by agent UUID — don't poll with a toolCallId stand-in.
      if (rt.adapter.id !== "cursor" || CURSOR_AGENT_UUID_RE.test(card.agentId)) {
        startSubagentThinkingPoll(rt, card.agentId);
      }
    } else {
      void stopSubagentThinkingPoll(rt, card.agentId);
      if (toolCallId) clearCursorStorePoll(rt, toolCallId);
    }
  }
}

function buildPriorTranscript(
  messages: Array<{ id: string; role: string; parts: Array<{ type: string; payload: Record<string, unknown> }> }>,
  upToExclusiveId: string,
) {
  const lines: string[] = [];
  for (const msg of messages) {
    if (msg.id === upToExclusiveId) break;
    const text = msg.parts
      .filter((p) => p.type === "text")
      .map((p) => String(p.payload.text ?? ""))
      .join("\n")
      .trim();
    if (!text) continue;
    lines.push(`${msg.role === "user" ? "User" : "Assistant"}: ${text}`);
  }
  return lines.join("\n\n");
}

/**
 * How long a steer waits for the turn it interrupted to release the runtime.
 * The wait is normally a few milliseconds; the ceiling is a safety net for a
 * turn that wedged before it could reach its own `finally` (a persist failure
 * on the way in), where waiting forever would strand the message with no turn
 * and no error.
 */
const TURN_SETTLE_WAIT_MS = 3_000;

/**
 * Stops that landed before their prompt reached a turn: the reader pressed
 * Send and Stop inside the same few milliseconds — the prompt route answers at
 * once, so the halt can arrive while `runPrompt` is still on its first DB read
 * and there is no runtime, no client and no `session/prompt` to cancel yet. The
 * mark is the stop's own record, and {@link stopRacedPrompt} is what the turn
 * consults before it starts the agent nobody is waiting for any more.
 */
const stoppedBeforeTurn = new Map<string, number>();

/** Was this prompt accepted before a Stop that no turn has answered yet? */
function stopRacedPrompt(sessionId: string, acceptedAt: number): boolean {
  const stoppedAt = stoppedBeforeTurn.get(sessionId);
  if (!stoppedAt) return false;
  // A prompt accepted after the stop is a fresh ask: the mark is spent.
  if (acceptedAt > stoppedAt) {
    stoppedBeforeTurn.delete(sessionId);
    return false;
  }
  return true;
}

export async function runPrompt(
  sessionId: string,
  text: string,
  opts: TurnOpts,
) {
  // When the host took this prompt — the line a Stop is compared against, and
  // the only thing that can be known before the first await.
  let acceptedAt = Date.now();
  const settings = await getSettings();
  const locale = settings.locale ?? "en";
  let rt = getRuntime(sessionId);
  // Claim the turn BEFORE any await: from here on, both `GET /sessions/:id/turn`
  // and the warm-up boot write must treat this chat as busy. The row itself is
  // flipped to "running" right after — a reload that races the cold start then
  // restores "working" from the list/detail fetch alone, not only from a later
  // WS frame. runTurn's own running=true takes over; every early exit clears it.
  rt.startingTurn = true;
  // Board task: the first claimed turn stamps the Todo ⇄ Wait "work began" mark,
  // and any claimed turn reopens a card the user had closed. Both writes land
  // before the "running" row below, so the broadcast that moves the card already
  // carries the dropped Done mark — a Done task the user wrote into stands in
  // "in progress" while the agent works, and falls back to Wait when it ends.
  await claimBoardTaskTurn(sessionId).catch(() => {});
  // Work began: rent the task's environment off the pool right here, so the
  // card holds one from its first turn — the orchestrator's own `lease_env`
  // becomes a way to name it, not the only door to getting it.
  await boardWs.claimTaskEnv(sessionId).catch(() => {});
  // Persist the busy state too (not just in memory): a reload reads the list and
  // the detail row, and both must already say "running". A chat parked on a
  // question stays "waiting": this prompt only queues behind the open question,
  // and the row is what the board card's column is read from.
  if (rt.pending.size === 0) {
    await updateSession(sessionId, { status: "running" }).catch(() => {});
  }
  // What the previous answer's pictures did to the reader is known only after
  // that answer was finished, so it arrives here, in the tail of this turn,
  // claimed by reading it — never in the head, which is the bytes the provider
  // caches. A prompt that dies before the agent sees it loses the note; the next
  // reader's words still describe the same broken picture (see
  // `takePictureNote`).
  const pictureNote = await takePictureNote(sessionId, opts.cwd, locale).catch(() => null);
  /** The reader's words as the agent reads them: a column's instructions and
   *  the previous answer's broken pictures trail them, so the text is still the
   *  first thing the model sees. */
  const noted = (value: string) => {
    const tail = [opts.columnNote, pictureNote].filter(Boolean).join("\n\n");
    if (!tail) return value;
    return value.trim() ? `${value}\n\n${tail}` : tail;
  };
  let promptUserText = noted(text);
  /** Images that ride with this prompt (built-in agent only). */
  const promptImages: PromptImageBlock[] = [];
  let priorTranscript = "";
  let userMessageId: string | null = null;
  // An edit keeps the chat's context only where the agent can cut its own
  // transcript at that turn — an in-process agent, whose history we wrote and
  // can therefore trim (see `AcpClient.start`'s `rewindTo`).
  const editBootPlan = editBoot(opts.provider, opts.editMessageId);
  const rewinds = editBootPlan.rewinds;

  if (opts.editMessageId) {
    const detailBefore = await getSessionDetail(sessionId);
    if (!detailBefore) {
      rt.startingTurn = false;
      await updateSession(sessionId, { status: "idle" }).catch(() => {});
      throw Object.assign(new Error("Session not found"), { statusCode: 404 });
    }
    const target = detailBefore.messages.find((m) => m.id === opts.editMessageId);
    if (!target || target.role !== "user") {
      rt.startingTurn = false;
      await updateSession(sessionId, { status: "idle" }).catch(() => {});
      throw Object.assign(new Error("User message not found"), { statusCode: 404 });
    }
    // An edit replaces the answer, so the turn writing that answer has to stop
    // and settle BEFORE the transcript it feeds is truncated: a turn still
    // landing parts writes them into rows this is about to delete, and its own
    // finalize then publishes "idle" over the claim of the turn started below.
    // Stop itself keeps the queued prompts only until the runtime is disposed
    // below, which is the same full replacement this path has always made.
    try {
      // The reader is replacing this answer, not abandoning it: no halt note.
      await cancelPrompt(sessionId, { interruptNote: false });
      await waitTurnSettled(rt);
    } catch {
      // ignore
    }
    await truncateMessagesAfter(sessionId, opts.editMessageId);
    await replaceUserMessageText(sessionId, opts.editMessageId, text);
    const detailAfter = await getSessionDetail(sessionId);
    // An agent that can cut its own transcript resumes it here, and a note
    // summarising that transcript would be a second, poorer copy of it.
    priorTranscript = rewinds ? "" : buildPriorTranscript(detailAfter?.messages ?? [], opts.editMessageId);
    promptUserText = noted(text);

    // The halt above is this prompt's own doing — it must not read as a Stop
    // that came before it. The mark is cleared, not merely out-timed: a stop
    // recorded in the same millisecond as this prompt would silence it.
    stoppedBeforeTurn.delete(sessionId);
    disposeRuntime(sessionId);
    rt = getRuntime(sessionId);
    rt.startingTurn = true;
  }

  // Read by `runTurn` at the wire, where a Stop that beat the boot is caught.
  opts.acceptedAt = acceptedAt;

  // A deferred restart (mid-turn MCP/model edit) must land BEFORE the next
  // turn: a direct prompt would otherwise run on the stale agent with the old
  // MCP list/model (the same race dequeueTurn already guards for queued turns).
  // Not while a turn is still generating, though: this prompt is then merely
  // queued behind it, and disposing the live agent threw the running turn away
  // — the fresh agent resumed a stored session that never got its assistant
  // message, so the chat came back as "system + the user prompts — совпало 3 из N"
  // (chat 73192fc8 lost the turn it was waiting on and re-ran its bash call).
  // `dequeueTurn` applies the same restart once the live turn has settled.
  if (rt.restartOnIdle && !rt.running) {
    rt.restartOnIdle = false;
    await applyDeferredRestart(rt);
  }

  // Kick off ACP as early as possible (spawn overlaps with persisting the user message).
  // Edit/regenerate must NOT resume: the agent's on-disk session still holds the
  // OLD transcript (including the reply being replaced) — fresh context is correct.
  // An in-process agent is the exception, because its transcript is our own file:
  // it resumes with the history cut at the edited turn (`rewindTo`), which is the
  // difference between an edit that keeps the chat's context and one that leaves
  // the model with a bare `/name` and nothing to apply it to.
  const acpReady = observedBoot(
    ensureAcp(sessionId, opts, {
      preferResume: editBootPlan.preferResume,
      forceRestore: opts.forceRestore,
      ...(editBootPlan.rewindTo ? { rewindTo: editBootPlan.rewindTo } : {}),
    }),
  );
  // Failures before runTurn never hit its finalize path — without restoring the
  // row here, a rejected cold start (or any persist error) would strand the chat
  // in "running" forever and lock the composer. Once runTurn owns the turn it
  // finalizes status itself, so the claim is only released while `startingTurn`
  // is still set.
  const settlePreTurnClaim = () => {
    if (!rt.startingTurn) return;
    rt.startingTurn = false;
    // A turn already lives on this runtime: the prompt this claim was taken for
    // is queued behind it, and that turn owns the status until it finalizes.
    // Writing "idle" here dropped the chat out of "running" for the whole rest
    // of the live turn — the board card left Progress and read as finished work
    // — and status only broadcasts on change, so nothing took it back before
    // the turn's own final write.
    if (rt.running) return;
    void updateSession(sessionId, { status: rt.pending.size > 0 ? "waiting" : "idle" }).catch(
      () => {},
    );
  };
  /** The user message this prompt is recorded as. Written on demand: a note
   *  that folds into the running turn is not a prompt at all. */
  const writeUserMessage = async () => {
    const userMsg = await createMessage(sessionId, "user", opts.origin ?? "human");
    userMessageId = userMsg.id;
    const trimmed = text.trim();
    const slashMatch = trimmed.match(/^\/([a-z][\w-]*(?::[a-z][\w-]*)?)/i);
    await appendPart(sessionId, userMsg.id, "text", {
      text,
      ...(slashMatch
        ? { isSlashCommand: true, commandName: slashMatch[1] }
        : {}),
    });
    if (opts.attachments?.length) {
      const saved = await saveAttachments(
        sessionId,
        opts.cwd,
        opts.attachments,
        rt.allowedAttachmentFiles,
      );
      // The live ACP client (and any future one) may read the exact file paths.
      for (const f of saved) rt.client?.allowReadFile(f.absPath);
      for (const f of saved) {
        await appendPart(sessionId, userMsg.id, "file", {
          name: f.name,
          fileId: f.fileId,
          relPath: f.relPath,
          size: f.size,
          mime: f.mime,
          path: f.absPath,
        });
      }
      // Pixels only go to the in-process agent: its `read` tool decodes text,
      // so without an image block a screenshot reaches the model as mojibake.
      // Cursor/OMP open the attached path with their own image-aware tools and
      // have never been sent `image` blocks — leaving them on the path hint
      // keeps their prompt shape unchanged.
      const embedded = new Set<string>();
      if (isBuiltinFamily(opts.provider)) {
        for (const f of saved) {
          const block = await readPromptImage(f);
          if (!block) continue;
          promptImages.push(block);
          embedded.add(f.fileId);
        }
      }
      // The agent-facing text gets the file hint; the UI text part stays raw
      // (files render as separate chips). Bare paths only: an annotation saying
      // the picture "is attached" read as a claim the model could doubt — it
      // answered "I likely cannot see pixels" while the pixels sat in the same
      // message (session 3d088bb2).
      //
      // A file outside the chat's folder is named `att://<name>`, never by the
      // absolute path it was staged to: a board task's screenshot lives in this
      // app's own `data/attachments`, and a model that read that path as "the
      // project" went hunting in the harness's sources instead of its working
      // folder (measured on the first turn of chat 12c738c9: with the path 4
      // runs of 4, with the name 0 of 4 — and removing the skills' own absolute
      // paths changed nothing). The scheme keeps the handle for a later turn,
      // where the picture itself is no longer in the prompt: `read` opens it.
      const cwdRoot = path.resolve(opts.cwd);
      const handle = (f: SavedAttachment) => {
        const rel = path.relative(cwdRoot, f.absPath);
        return rel && !rel.startsWith("..") && !path.isAbsolute(rel)
          ? f.relPath
          : `att://${f.name}`;
      };
      promptUserText = withAttachmentLinks(
        promptUserText,
        saved.map((f) => ({ name: f.name, relPath: handle(f) })),
      );
      const listed = saved.map(handle);
      // A scheme handle is not a path a model knows how to open: told only
      // "прочитайте их", the built-in agent read `att://<name>` as "not a file",
      // never called `read`, and spent five minutes hunting the disk with bash
      // (chat «Разбор противоречий в данных»). The skills line spells out
      // `read skill://<name>`; this hint spells out the call for its handle too.
      const att = listed.find((h) => h.startsWith("att://"));
      const hint = `[Прикреплённые файлы: ${listed.join(", ")}${
        embedded.size === saved.length
          ? ""
          : att
            ? ` — откройте через read({ path: "${att}" })`
            : " — прочитайте их при необходимости."
      }]`;
      // A picture sent without words has no text of its own: the hint must not
      // start with the blank lines that separated it from a prompt.
      promptUserText = promptUserText ? `${promptUserText}\n\n${hint}` : hint;
    }
  };

  try {
  if (opts.editMessageId) {
    userMessageId = opts.editMessageId;
  } else if (!opts.backgroundJobNote && !opts.internal) {
    await writeUserMessage();
  }

  if (opts.titleHint) {
    // A bare `/skill` message carries no words of its own — the sanitizer eats
    // the command and leaves nothing to title from — so the skill's own
    // description names the chat. That list arrives with the boot (`session/new`
    // announces it), so only this case waits for the runtime; a message with
    // words of its own keeps titling before the agent is even up.
    let title = titleFromUserText(opts.titleHint);
    if (!title && !rt.availableCommands.length) {
      await acpReady.catch(() => {});
    }
    if (!title) title = titleFromSlashCommand(opts.titleHint, rt.availableCommands);
    if (title) {
      await updateSession(sessionId, { title });
    }
  }
  // The message already named the chat; now let a model make that name a
  // short, clear task title. Fire-and-forget: a slow or failed call must not
  // hold up the turn, and the message-derived title is a fine place to land.
  if (opts.aiTitle) {
    void refineSessionTitle(sessionId, opts.aiTitle, settings, getSessionSlashCommands(sessionId)).catch((err) => {
      console.error("chat title refinement failed", err);
    });
  }
  } catch (err) {
    settlePreTurnClaim();
    throw err;
  }
  // A rejected cold start never reaches runTurn's finalize path — release the
  // claim if boot failed before the turn took it over.
  acpReady.catch(settlePreTurnClaim);

  const delivery = opts.delivery ?? "queue";
  // Steer: the user wants this message to go now, so the live turn has to go
  // first. Stop's own path keeps the prompts already queued — only the runtime
  // is taken for this turn, then everything below runs as a normal prompt.
  if (delivery === "steer" && (rt.running || rt.pending.size > 0) && !rt.disposing) {
    rt.steerWaiting = true;
    try {
      await stopLiveTurn(rt, true);
    } finally {
      rt.steerWaiting = false;
    }
  }

  if (rt.running || rt.pending.size > 0) {
    if (
      delivery === "afterStep" &&
      rt.running &&
      rt.pending.size === 0 &&
      adapters.get(opts.provider)?.midTurnSteering === true
    ) {
      // Fold the text into the turn that is running: the model reads it on its
      // next call, the current step is not interrupted and the answer keeps
      // streaming into the same turn. The user message stays persisted, so the
      // transcript shows what was asked. A turn that ends first (or an agent
      // that cannot fold) falls through to the normal queue — so the wait
      // covers only the window in which the prompt is not open yet (the turn
      // is still booting), not a turn that genuinely has no next step left.
      const folded = await steerUntilFolded(rt, promptUserText);
      if (folded) {
        rt.startingTurn = false;
        // The note never becomes a message of its own: it is written into the
        // turn that took it, where the reader sees it between the work that
        // caused it and the work it set off.
        if (opts.backgroundJobNote) await appendNotePart(rt, text);
        await updateSession(sessionId, { status: "running" }).catch(() => {});
        return { queued: false, steered: true };
      }
    }
    // A turn is already running (multitask burst): the user message above is
    // persisted immediately; the agent turn itself runs FIFO once the current
    // turn finishes, so streams never interleave. The active turn owns the
    // busy flag now — ours arrives later via dequeueTurn. A chat parked on a
    // question keeps its "waiting" row, whether the live turn is still in
    // flight (it is, while the question is open) or already ended.
    // A note that nothing could take is a prompt after all — and has to be in
    // the transcript, since that is where the reader finds the result.
    if (!userMessageId && !opts.internal) await writeUserMessage();
    settlePreTurnClaim();
    rt.turnQueue.push({ userMessageId, text: promptUserText, images: promptImages, opts });
    // The reader sees the line in the composer's queue, not as a transcript row
    // that would strip the running turn of its live mark (chat dcb9db8d).
    broadcastQueue(rt);
    if (rt.pending.size > 0) {
      await updateSession(sessionId, { status: "waiting" }).catch(() => {});
    }
    // The turn that owned the runtime can finish while this message is still
    // being written (the fold above waits, the transcript write awaits): its
    // own `dequeueTurn` then ran before this push, and the message — a settled
    // job's note, most often — sits in the queue with nobody to start it. A
    // note that never becomes a turn is the job's result lost to the reader.
    if (!rt.running && rt.turnQueue.length > 0) void dequeueTurn(rt);
    return { queued: true };
  }

  if (!userMessageId && !opts.internal) await writeUserMessage();
  try {
    return await runTurn(
      rt,
      sessionId,
      promptUserText,
      promptImages,
      priorTranscript,
      userMessageId ?? "",
      opts,
      settings,
      acpReady,
    );
  } finally {
    rt.startingTurn = false;
  }
}

/**
 * Write a settled job's note into the turn that took it.
 *
 * The note is a line of that turn's own transcript: it is handed over as a
 * `note` part, appended at the end of the message's parts — which is exactly
 * where it arrived, since everything the agent writes next comes after it. The
 * chat draws it as a background-job card between the two stretches of work,
 * and it needs no message of its own (the text reached the model through the
 * steer that folded it in).
 */
/**
 * Mark the turn the reader stopped, right where it stopped. The halted call keeps
 * its own status; this note is the sentence that explains the silence after it.
 * Written once per assistant message, and only into a turn that has one.
 */
/** Who stopped the turn: the reader in the UI, or the task's orchestrator
 *  (`chat_stop`, `task_close`). */
export type TurnStopBy = "user" | "orchestrator";

async function appendInterruptNote(rt: SessionRuntime, halted: number, by?: TurnStopBy): Promise<void> {
  const messageId = rt.assistantMessageId;
  if (!messageId || rt.interruptNoteFor === messageId) return;
  rt.interruptNoteFor = messageId;
  const ru = ((await getSettings()).locale ?? "en") === "ru";
  const haltedText = halted
    ? ru
      ? ` — остановлено вызовов: ${halted}`
      : ` — tool calls halted: ${halted}`
    : "";
  // Who stopped the turn, not just "someone": an orchestrator's `chat_stop`
  // is not the reader pressing Stop in the UI.
  const text =
    by === "orchestrator"
      ? ru
        ? `Ход остановлен оркестратором${haltedText}`
        : `Turn stopped by the orchestrator${haltedText}`
      : ru
        ? `Ход прерван пользователем${haltedText}`
        : `Turn stopped by the user${haltedText}`;
  // Pinned to the message the halt was seen on: between the check above and the
  // write below the turn can be replaced (an edit truncates the thread and
  // disposes the runtime), and a note that then manufactured a message of its
  // own put «Ход прерван пользователем» where the new answer belonged — chat
  // 74dadea4 read exactly that, twice, in place of the answer it asked for.
  await appendNotePart(
    rt,
    text,
    messageId,
  );
}

async function appendNotePart(rt: SessionRuntime, text: string, into?: string): Promise<void> {
  try {
    // `into` names the one message this note belongs to; a caller that has no
    // message to name (a settled job's result) gets a bubble for its card.
    const messageId = into ?? rt.assistantMessageId ?? (await ensureAssistantMessage(rt));
    await appendPart(rt.sessionId, messageId, "note", { text });
  } catch (err) {
    // The turn already took the text and is acting on it; the part is the
    // transcript's record of that. Failing to write it must not kill the job.
    console.error(`[bg] could not record a note in chat ${rt.sessionId}`, err);
  }
}

/**
 * Hand a mid-turn message to the agent for the turn it has to ride — waiting
 * out the window in which the runtime is already marked busy but the turn is
 * still booting: `session/steer` before the agent's prompt is open answers
 * "nothing to fold into", and that one answer used to drop the message into the
 * end-of-turn queue — the exact behaviour `afterStep` exists to avoid (the
 * message then arrived no differently from a plain queued prompt). The wait is
 * bounded: a turn that never opens its prompt, or ends before taking the text,
 * falls back to the queue as before.
 */
export async function steerUntilFolded(
  rt: {
    running: boolean;
    pending: { size: number };
    disposing: boolean;
    client: { steer: (text: string) => Promise<boolean> } | null;
  },
  text: string,
  maxWaitMs: number = AFTER_STEP_STEER_MAX_WAIT_MS,
  retryMs: number = AFTER_STEP_STEER_RETRY_MS,
): Promise<boolean> {
  const deadline = Date.now() + maxWaitMs;
  for (;;) {
    // The turn this message was aimed at is gone (or the runtime is being
    // torn down): nothing left to fold into — the caller queues as usual.
    if (rt.disposing || !rt.running) return false;
    // Parked on a question, the model loop would not read the text until the
    // user answers: keep the old queue behaviour instead of holding the wait.
    if (rt.pending.size > 0) return false;
    if (rt.client) {
      // Blocks until the agent folds the text into its next model call (true)
      // or answers that there is nothing to fold into yet (false: the prompt
      // is not open — still booting — or it just closed).
      const folded = await rt.client.steer(text);
      if (folded) return true;
    }
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, retryMs));
  }
}

/**
 * A background job settled: wake the chat with the note that names it.
 *
 * The note rides the delivery every mid-turn message already uses — `afterStep`
 * folds it into the running turn when the harness can fold (the built-in agent
 * does), and otherwise it becomes a queued turn of its own, which is exactly
 * what an idle chat needs: the model wakes up, reads the output tail and
 * carries on. That is the behaviour omp gives its own async jobs; the job here
 * was started through acpio's MCP server, so acpio has to deliver it.
 */
export async function notifyBackgroundJobDone(job: BackgroundJobDto): Promise<void> {
  try {
    const detail = await getSessionDetail(job.sessionId);
    if (!detail) return;
    const settings = await getSettings();
    const note = formatBackgroundJobNote(job, backgroundJobNoteTail(job.id), settings.locale ?? "en");
    await runPrompt(job.sessionId, note, {
      provider: detail.provider,
      cwd: detail.cwd,
      mode: detail.mode,
      delivery: "afterStep",
      backgroundJobNote: true,
    });
  } catch (err) {
    // A chat that cannot take the note (agent offline, session mid-teardown)
    // must not take the server down with it: the job row still holds the
    // result, and the user sees it in the tasks page. A runtime that is being
    // closed on purpose is not a failure to report.
    if (isShutdownFailure(job.sessionId, err)) return;
    console.error(`[bg] could not deliver job ${job.id} to chat ${job.sessionId}`, err);
  }
}

/**
 * Chats whose owner must not be woken by a finished turn — the task is being
 * deleted, and a note would wake an orchestrator nobody can open any more.
 */
const mutedOwnerNotes = new Set<string>();

export function muteOwnerTurnNotes(sessionIds: string[]): void {
  for (const id of sessionIds) mutedOwnerNotes.add(id);
}

/** Stop every chat of a task at once: running turns are cancelled and no
 *  turn-done note reaches an owner. A closed or deleted task has no chats that
 *  keep working. */
export async function stopTaskChats(
  taskId: string,
  opts: { except?: string; by?: TurnStopBy } = {},
): Promise<void> {
  const ids = (await boardWs.taskChatIds(taskId)).filter((id) => id !== opts.except);
  muteOwnerTurnNotes(ids);
  for (const id of ids) {
    try {
      await cancelPrompt(id, opts.by ? { by: opts.by } : undefined);
    } catch (err) {
      console.warn(`[board] stop chat ${id} failed:`, err);
    }
  }
}

/**
 * A chat's turn ended on its own: wake the orchestrator that owns it with the
 * note naming the chat and its status. Same delivery as a settled job note
 * (`afterStep` folds into the running turn, or wakes an idle chat as a turn of
 * its own) — nothing waits in a tool call, so the orchestrator is free while
 * the chat works. Status is read off the row: a chat the user stopped lands on
 * `idle`, a crash on `error`, a question on `waiting`.
 */
async function notifyOwnerTurnDone(sessionId: string): Promise<void> {
  try {
    if (mutedOwnerNotes.has(sessionId)) return;
    const rt = runtimes.get(sessionId);
    // The next queued turn already owns the runtime: this chat is not free yet.
    if (rt && (rt.running || rt.pending.size > 0)) return;
    const ownerId = await boardWs.chatOwner(sessionId);
    if (!ownerId || ownerId === sessionId) return;
    const detail = await getSessionDetail(sessionId);
    if (!detail) return;
    const status = detail.status;
    if (status !== "idle" && status !== "error" && status !== "waiting") return;
    const owner = await getSessionDetail(ownerId);
    if (!owner) return;
    const settings = await getSettings();
    const ru = (settings.locale ?? "en") === "ru";
    const name = detail.title || sessionId.slice(0, 8);
    const head = ru
      ? `[Чат] «${name}» (id ${sessionId})`
      : `[Chat] "${name}" (id ${sessionId})`;
    const note =
      status === "waiting"
        ? ru
          ? `${head} ждёт ответа на вопрос (status waiting) — вопрос в чате: chat_read; ответить — chat_send.`
          : `${head} is waiting for an answer (status waiting) — the question is in the chat: chat_read; answer with chat_send.`
        : status === "error"
          ? ru
            ? `${head} закончил ход с ошибкой (status error). Загляни: chat_read.`
            : `${head} ended its turn with an error (status error). Look: chat_read.`
          : ru
            ? `${head} закончил ход (status idle). Результат — chat_result, отчёты — reports/.`
            : `${head} finished its turn (status idle). Result — chat_result, reports — reports/.`;
    // The task may be deleted while this note was being built: a deleted chat's
    // note must not wake its owner.
    if (mutedOwnerNotes.has(sessionId) || mutedOwnerNotes.has(ownerId)) return;
    await runPrompt(ownerId, note, {
      provider: owner.provider,
      cwd: owner.cwd,
      mode: owner.mode,
      delivery: "afterStep",
      backgroundJobNote: true,
    });
  } catch (err) {
    console.error(`[board] could not deliver ${sessionId} turn-done note`, err);
  }
}

/**
 * A child chat asked a question and its turn is parked until someone answers:
 * the question goes to the chat's owner — the orchestrator that spawned it, or
 * the lead of the task whose stage chat it is — as a note, so work does not
 * stop on a card nobody is looking at. The orchestrator answers with
 * `chat_send` (the message becomes the answer, see {@link answerOpenQuestion})
 * or asks the human itself with `ask_human` and passes their answer on.
 */
async function relayQuestionToOwner(rt: SessionRuntime, payload: Record<string, unknown>): Promise<void> {
  try {
    const sessionId = rt.sessionId;
    if (mutedOwnerNotes.has(sessionId)) return;
    const ownerId = await boardWs.chatOwner(sessionId);
    if (!ownerId || ownerId === sessionId) return;
    if (mutedOwnerNotes.has(ownerId)) return;
    const owner = await getSessionDetail(ownerId);
    if (!owner) return;
    const detail = await getSessionDetail(sessionId);
    const settings = await getSettings();
    const locale = (settings.locale ?? "en") === "ru" ? "ru" : "en";
    const note = formatQuestionNote({
      locale,
      chatName: detail?.title || sessionId.slice(0, 8),
      chatId: sessionId,
      payload,
    });
    // The task may be deleted while the note was being built: a deleted chat's
    // note must not wake its owner (same guard as the turn-done note).
    if (mutedOwnerNotes.has(sessionId) || mutedOwnerNotes.has(ownerId)) return;
    await runPrompt(ownerId, note, {
      provider: owner.provider,
      cwd: owner.cwd,
      mode: owner.mode,
      delivery: "afterStep",
      backgroundJobNote: true,
      origin: `chat:${sessionId}`,
    });
  } catch (err) {
    console.error(`[board] could not relay the question of ${rt.sessionId}`, err);
  }
}

/**
 * The question a chat is parked on, if any: the pending `question` part and the
 * request id its answer is addressed to. Plan approvals and drift rows are not
 * questions — they are the reader's own.
 */
function findOpenQuestionPart(
  detail: SessionDetailDto | null,
): { requestId: string; payload: Record<string, unknown> } | null {
  if (!detail) return null;
  for (let mi = detail.messages.length - 1; mi >= 0; mi -= 1) {
    const msg = detail.messages[mi];
    if (!msg) continue;
    for (let pi = msg.parts.length - 1; pi >= 0; pi -= 1) {
      const part = msg.parts[pi];
      if (part?.type !== "question" || !part.payload.pending) continue;
      const requestId = String(part.payload.requestId ?? "");
      if (!requestId) continue;
      return { requestId, payload: part.payload as Record<string, unknown> };
    }
  }
  return null;
}

/**
 * The orchestrator's message to a chat parked on a question is the answer to
 * that question, not a turn queued behind a question nobody else would answer:
 * the text goes through the same `answerQuestion` path the card's own answer
 * takes (the ACP request is answered, or the turn is re-driven after a
 * restart). Returns the tool text, or null when the chat waits on nothing —
 * then the message is an ordinary `chat_send`.
 */
export async function answerOpenQuestion(sessionId: string, text: string): Promise<string | null> {
  const open = findOpenQuestionPart(await getSessionDetail(sessionId));
  if (!open) return null;
  await answerQuestion(sessionId, open.requestId, answerOutcomeFromText(open.payload, text));
  return `Ответ передан чату ${sessionId}: вопрос закрыт, чат продолжает ход.`;
}

/**
 * Tool-call statuses a Stop must leave alone: the call already ended, and the
 * transcript it left is what the reader watched happen.
 */
const TERMINAL_TOOL_STATUSES = new Set(["completed", "failed", "cancelled"]);

/**
 * Stop the live turn: cancel the agent, close the parts it had open and answer
 * whatever it was waiting on with "cancelled". `keepTurnQueue` separates the
 * two callers — Stop drops the queued prompts (the user asked to halt work) but
 * keeps the settled jobs' notes, which are a result to read, not work to stop,
 * while a steer keeps everything: it only borrows the runtime for its own turn.
 * `interruptNote` is off for the halt an edit or a regenerate makes: that answer
 * is being replaced, not abandoned, so there is no silence for a note to explain.
 */
async function stopLiveTurn(
  rt: SessionRuntime,
  keepTurnQueue: boolean,
  opts?: { interruptNote?: boolean; by?: TurnStopBy },
) {
  const sessionId = rt.sessionId;
  // An idle chat has no turn to announce: `assistantMessageId` outlives the
  // turn it named, so a cancel that reaches an idle chat — a closed task stops
  // every chat it owns — wrote «Turn stopped by the user» into a finished
  // answer, twice on the board's e2e flow.
  const hadTurn = rt.running;
  rt.acceptingStream = false;
  rt.running = false;
  rt.lastStopAt = Date.now();
  // A settled job's note is not a request of the reader's to drop: its card is
  // already in the transcript, and the model is the only reader left to hear
  // the result. Stop halts the queued prompts, the notes still wake the chat.
  if (!keepTurnQueue) {
    rt.turnQueue = rt.turnQueue.filter((queued) => queued.opts.backgroundJobNote);
    broadcastQueue(rt);
  }
  rt.openTextPartId = null;
  rt.openThoughtPartId = null;
  // Mark in-flight tool/subagent calls as cancelled so their spinners stop
  // (the agent won't send final statuses for calls it was interrupted on).
  // The map holds every call the turn opened, terminal ones included — those
  // keep the status they earned, or Stop rewrites finished work as halted.
  let halted = 0;
  for (const [, partId] of rt.toolPartByCallId) {
    try {
      // One statement, guard included: a call whose final status landed while
      // Stop was walking the map stays as the agent left it.
      if (await cancelPartIfOpen(sessionId, partId, [...TERMINAL_TOOL_STATUSES])) halted += 1;
    } catch {
      // ignore secondary failures
    }
  }
  // A stopped turn ends on a tool call and no words. Without this line the
  // transcript cannot tell "the reader pressed Stop" from "the agent died".
  if (hadTurn && !keepTurnQueue && opts?.interruptNote !== false) {
    await appendInterruptNote(rt, halted, opts?.by);
  }
  for (const [reqKey, p] of rt.pending) {
    const id = p.rpcId ?? parseRpcId(reqKey, sessionId);
    try {
      if (p.kind === "permission") {
        rt.client?.respond(id, { outcome: { outcome: "cancelled" } });
      } else if (p.kind === "elicitation") {
        rt.client?.respond(id, { action: "cancel" });
      } else {
        // ask_question / create_plan
        rt.client?.respond(id, { outcome: { outcome: "cancelled" } });
      }
    } catch {
      // ignore respond failures
    }
    p.resolve(undefined);
    // Stop ends the question too: leaving the part "pending" would keep it
    // answerable (and the session parked across restarts) after the user
    // explicitly halted the turn.
    if (p.kind === "elicitation" || p.kind === "ask_question") {
      void markQuestionPartAnswered(sessionId, reqKey, {
        outcome: { outcome: "cancelled" },
      });
    }
  }
  rt.pending.clear();
  try {
    await rt.client?.cancel();
  } catch {
    // ignore
  }
  if (keepTurnQueue) {
    // The interrupted turn's own finalize is still running behind this call and
    // its `finally` resets `running`/`acceptingStream` — landing on the turn we
    // are about to start. Wait it out (`steerWaiting` holds the queue until
    // then) so the new turn owns the runtime uncontested.
    await waitTurnSettled(rt);
    return;
  }
  // The note Stop kept starts its turn here, so it has to wait out the turn
  // being stopped for the same reason the steer path does: that turn's own
  // `finally` resets `running` and bumps the stream generation, and a turn
  // starting in that window comes up empty and idle — the note is lost anyway.
  if (rt.turnQueue.length > 0) await waitTurnSettled(rt);
  // A deferred MCP restart (restartOnIdle) still needs to run even though the
  // queue was cleared — otherwise the old MCP list survives Stop.
  void dequeueTurn(rt);
}

/**
 * Wait out the turn being interrupted: its `finally` resets `running` and
 * `acceptingStream`, so a turn started before it lands is torn down behind it.
 * Bounded — a turn that never settles must not hold the queue forever.
 */
async function waitTurnSettled(rt: SessionRuntime): Promise<void> {
  if (!rt.turnSettled) return;
  const wedged = new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, TURN_SETTLE_WAIT_MS);
    (timer as { unref?: () => void }).unref?.();
  });
  await Promise.race([rt.turnSettled.catch(() => {}), wedged]);
}

const STREAM_SETTLE_QUIET_MS = 450;
/**
 * Cursor batches its final answer after a long pause: the thinking stream
 * stops, then the reply (often with the thinking tail) arrives in one update
 * seconds later. The short quiet window alone would settle the turn early and
 * unlock the composer as if answered. While the turn has thinking but no text
 * yet, tolerate a much longer quiet gap; once the answer text has started
 * (or nothing arrived at all), the short window applies again.
 */
const STREAM_SETTLE_ANSWER_QUIET_MS = 4_000;
/** After answer text is visible, Cursor may still pause before more thoughts/tools. */
const STREAM_SETTLE_CURSOR_TEXT_QUIET_MS = 2_000;
/** Default cap for adapters that stream in one burst (OMP). */
const STREAM_SETTLE_MAX_MS = 12_000;
/** Cursor turns can run for many minutes with multi-second gaps between tool rounds. */
const STREAM_SETTLE_CURSOR_MAX_MS = 1_800_000;
/** OMP /review can keep tool/subagent traffic going for many minutes. */
const STREAM_SETTLE_TOOL_MAX_MS = 600_000;
/** After elicitation answer, OMP may pause before /review (or similar) starts streaming. */
const POST_ELICITATION_SPAWN_WAIT_MS = 8_000;
const POST_ELICITATION_IDLE_BREAK_MS = 4_000;
/** Brief wait for elicitation/create that races past session/prompt resolution. */
const LATE_INTERACTIVE_GRACE_MS = 400;
const LATE_INTERACTIVE_OMP_GRACE_MS = 1_200;
const STUCK_TURN_PART = new Set(["pending", "in_progress", "running"]);
/** Stop → autonomous re-adoption grace: OMP flushes stragglers briefly after session/cancel. */
const STOP_ADOPT_GRACE_MS = 10_000;
/** Backoff between session/prompt retries while the agent finishes its own turn. */
const PROMPT_BUSY_RETRY_MS = 1_000;
/** Give up on session_busy after this long and surface the agent's error (Stop is the escape hatch meanwhile). */
const PROMPT_BUSY_MAX_WAIT_MS = 30 * 60_000;
/** afterStep: pause between rejected `session/steer` attempts while the running turn opens its prompt. */
const AFTER_STEP_STEER_RETRY_MS = 250;
/** afterStep: bound on that wait — past it the message queues for the end of the turn as before. */
const AFTER_STEP_STEER_MAX_WAIT_MS = 30_000;

function isActiveToolStatus(status: string | undefined): boolean {
  const s = String(status ?? "pending").toLowerCase();
  if (!s) return true;
  return STUCK_TURN_PART.has(s);
}

/** How long the stream must be quiet before we treat the turn as finished. */
function streamSettleQuietThresholdMs(rt: SessionRuntime): number {
  const waitingForAnswer =
    rt.turnHasThought && !rt.turnHasText && rt.inFlightToolCalls === 0;
  const waitingForFirstToken =
    !rt.turnHasThought && !rt.turnHasText && rt.inFlightToolCalls === 0;
  if (rt.adapter?.id === "cursor") {
    // Cursor often returns session/prompt before the first thought chunk, and
    // leaves multi-second gaps between narration text and the next reasoning
    // phase. Never settle on the short window until we have seen real activity
    // and then only after a Cursor-sized quiet gap.
    if (waitingForFirstToken || waitingForAnswer || rt.inFlightToolCalls > 0) {
      return STREAM_SETTLE_ANSWER_QUIET_MS;
    }
    // Final answer text is on screen and tools are done — still allow a brief
    // Cursor pause before unlocking (450ms was cutting mid-turn narration).
    return STREAM_SETTLE_CURSOR_TEXT_QUIET_MS;
  }
  if (waitingForAnswer) return STREAM_SETTLE_ANSWER_QUIET_MS;
  return STREAM_SETTLE_QUIET_MS;
}

function streamSettleMaxMs(rt: SessionRuntime): number {
  return rt.adapter?.id === "cursor" ? STREAM_SETTLE_CURSOR_MAX_MS : STREAM_SETTLE_MAX_MS;
}

function stopTurnSideEffects(rt: SessionRuntime) {
  for (const poll of rt.subagentThinkingPoll.values()) {
    clearInterval(poll.timer);
  }
  rt.subagentThinkingPoll.clear();
  for (const toolCallId of [...rt.cursorStorePoll.keys()]) {
    clearCursorStorePoll(rt, toolCallId);
  }
}

async function finalizeTurn(
  sessionId: string,
  rt: SessionRuntime,
  agentStartedAt: number,
  status: "idle" | "error" = "idle",
) {
  stopTurnSideEffects(rt);
  await completeDanglingTurnParts(sessionId);
  await snapshotTurnImages(sessionId);
  await stampThoughtDurations(sessionId, Math.max(0, Date.now() - agentStartedAt));
  await finishTurnSessionStatus(sessionId, rt, status);
}

/**
 * Keep the pictures this turn's answer showed (see `snapshotMessageImages`).
 *
 * Runs when the text is final, because that is the moment the bytes on disk are
 * the ones the answer meant: the agent saves `shot.png` and mentions it in the
 * same turn, and the next turn is free to overwrite or delete it. The rewrite is
 * idempotent, so a turn finalized twice keeps the copies it already made.
 */
async function snapshotTurnImages(sessionId: string) {
  const detail = await getSessionDetail(sessionId);
  const last = detail?.messages.filter((m) => m.role === "assistant").at(-1);
  if (!detail || !last) return;
  const broken: BrokenPicture[] = [];
  for (const part of last.parts) {
    if (part.type !== "text") continue;
    const text = String(part.payload.text ?? "");
    if (!text.includes("![")) continue;
    // Read off the text the answer was written with, before the copies below
    // rewrite it: what no copy could be made of is exactly what the reader sees
    // as a caption.
    broken.push(...(await brokenPictures(text, detail.cwd)));
    const next = await snapshotMessageImages({
      sessionId,
      cwd: detail.cwd,
      messageId: last.id,
      text,
    });
    if (next !== text) await updatePart(sessionId, part.id, { text: next });
  }
  // The words are written when the note is read, so a failure the browser
  // reports later (see `POST /picture-failed`) joins the same list.
  await addBrokenPictures(sessionId, broken);
}

/** `durationMs` for a call whose first event we timed; undefined when unknown. */
function toolDurationMs(rt: SessionRuntime, toolCallId: string | null): number | undefined {
  if (!toolCallId) return undefined;
  const start = rt.toolStartedAtByCallId.get(toolCallId);
  if (start === undefined) return undefined;
  return Math.max(0, Date.now() - start);
}

/**
 * Consume the pending "first token after a tool" mark: the next NEW text/thought
 * part carries `ttftMs` — time from the tool's terminal status to the first
 * streamed token. Continuations of an open part don't consume it.
 */
function takeTtftPayload(rt: SessionRuntime): Record<string, unknown> | undefined {
  if (!rt.ttftPending || rt.lastToolFinishedAt == null) return undefined;
  const ttftMs = Math.max(0, Date.now() - rt.lastToolFinishedAt);
  rt.ttftPending = false;
  return { ttftMs };
}

/**
 * Consume the turn's own start mark: the first NEW part carries `firstTokenMs`
 * — from the prompt being taken to the model's first streamed token, whatever
 * that token was (a thought, a text chunk, or the tool call the model opened
 * with). Only that mark answers "how long did the model make me wait", because
 * every `ttftMs` after it measures a tool instead; the reader sees it as the
 * turn's first-token row, and it is the only timing a first request has at all.
 */
function takeFirstTokenPayload(rt: SessionRuntime): Record<string, unknown> | undefined {
  if (rt.firstTokenStamped || rt.turnStartedAt == null || rt.ingestingReplay) return undefined;
  rt.firstTokenStamped = true;
  return { firstTokenMs: Math.max(0, Date.now() - rt.turnStartedAt) };
}

/** Whatever new-part marks this moment earned — the turn's start and/or a tool's end. */
function takeNewPartMarks(rt: SessionRuntime): Record<string, unknown> | undefined {
  const first = takeFirstTokenPayload(rt);
  const afterTool = takeTtftPayload(rt);
  if (!first && !afterTool) return undefined;
  return { ...first, ...afterTool };
}

function trackToolFlight(rt: SessionRuntime, toolCallId: string, status: string | undefined) {
  if (!toolCallId) return;
  const next = String(status ?? "pending").toLowerCase();
  const prev = rt.toolStatusByCallId.get(toolCallId);
  rt.toolStatusByCallId.set(toolCallId, next);
  const wasActive = prev != null ? isActiveToolStatus(prev) : false;
  const nowActive = isActiveToolStatus(next);
  if (nowActive && !wasActive) rt.inFlightToolCalls++;
  else if (!nowActive && wasActive) rt.inFlightToolCalls = Math.max(0, rt.inFlightToolCalls - 1);
}

function syncInFlightToolCalls(rt: SessionRuntime) {
  let count = 0;
  for (const status of rt.toolStatusByCallId.values()) {
    if (isActiveToolStatus(status)) count += 1;
  }
  rt.inFlightToolCalls = count;
}

function isInteractiveAskToolPayload(payload: Record<string, unknown>): boolean {
  const raw = (payload.raw ?? {}) as Record<string, unknown>;
  const toolName = String(raw.toolName ?? raw.name ?? payload.toolName ?? "").trim().toLowerCase();
  const title = String(payload.title ?? payload.description ?? raw.title ?? "").trim();
  return toolName === "ask" || /^ask\b/i.test(title) || /asking about/i.test(title);
}

/** OMP ask elicitations finish the ask tool without a terminal tool_call_update. */
async function completeInteractiveAskTools(rt: SessionRuntime, sessionId: string) {
  const detail = await getSessionDetail(sessionId);
  const last = detail?.messages.filter((m) => m.role === "assistant").at(-1);
  for (const part of last?.parts ?? []) {
    if (part.type !== "tool_call" && part.type !== "subagent") continue;
    if (!isInteractiveAskToolPayload(part.payload as Record<string, unknown>)) continue;
    if (!isActiveToolStatus(String(part.payload.status ?? "").toLowerCase())) continue;
    await updatePart(sessionId, part.id, { status: "completed" });
    const toolCallId = normalizeToolCallId(
      String(
        part.payload.toolCallId ??
          (part.payload.raw as { toolCallId?: string } | undefined)?.toolCallId ??
          "",
      ),
    );
    if (toolCallId) rt.toolStatusByCallId.set(toolCallId, "completed");
  }
  syncInFlightToolCalls(rt);
  rt.lastStreamAt = Date.now();
}

function markInteractiveAnswer(rt: SessionRuntime) {
  rt.interactiveAnswerAt = Date.now();
  rt.streamedAfterInteractiveAnswer = false;
  rt.lastStreamAt = Date.now();
}

/** Legacy alias — only completes ask tools, never review subagents. */
async function finalizeInteractiveToolWait(rt: SessionRuntime, sessionId: string) {
  if (rt.interactiveAnswerAt == null) markInteractiveAnswer(rt);
  await completeInteractiveAskTools(rt, sessionId);
}

/** Wait until ACP updates stop arriving after session/prompt returns. */
async function settlePromptStream(rt: SessionRuntime) {
  const started = Date.now();
  rt.lastStreamAt = Math.max(rt.lastStreamAt, started);
  while (rt.acceptingStream) {
    if (rt.pending.size > 0 || rt.client?.isPromptPending()) {
      await new Promise((r) => setTimeout(r, 50));
      continue;
    }
    if (rt.inFlightToolCalls > 0) {
      const quietThreshold = streamSettleQuietThresholdMs(rt);
      const quiet = Date.now() - rt.lastStreamAt;
      if (quiet >= quietThreshold) {
        // Cursor sometimes never sends a terminal update for an abandoned tool row.
        break;
      }
      const elapsed = Date.now() - started;
      if (elapsed >= STREAM_SETTLE_TOOL_MAX_MS) {
        const stalled = Date.now() - rt.lastStreamAt;
        if (stalled >= STREAM_SETTLE_QUIET_MS * 8) break;
      }
      await new Promise((r) => setTimeout(r, 50));
      continue;
    }
    const quietThreshold = streamSettleQuietThresholdMs(rt);
    if (
      Date.now() - started >= streamSettleMaxMs(rt) &&
      rt.interactiveAnswerAt == null
    ) {
      // Absolute cap only when the stream is already quiet — long /review runs
      // can stream for minutes after an elicitation answer.
      const stalled = Date.now() - rt.lastStreamAt;
      if (stalled >= quietThreshold) break;
    }
    const quiet = Date.now() - rt.lastStreamAt;
    if (quiet >= quietThreshold) {
      if (rt.interactiveAnswerAt != null && rt.inFlightToolCalls === 0) {
        const sinceAnswer = Date.now() - rt.interactiveAnswerAt;
        if (sinceAnswer < POST_ELICITATION_SPAWN_WAIT_MS) {
          await new Promise((r) => setTimeout(r, 50));
          continue;
        }
        if (quiet < POST_ELICITATION_IDLE_BREAK_MS) {
          await new Promise((r) => setTimeout(r, 50));
          continue;
        }
        rt.interactiveAnswerAt = null;
      }
      break;
    }
    await rt.enqueue(async () => undefined);
    await new Promise((r) => setTimeout(r, 50));
  }
}

async function waitForPendingClientRequests(rt: SessionRuntime) {
  while (rt.pending.size > 0) {
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** session/prompt can resolve before elicitation/create is registered on our side. */
async function waitForLateInteractiveRequests(rt: SessionRuntime) {
  // Only poll briefly. The old 5s grace blocked EVERY normal turn end even when
  // no elicitation was coming — felt like a multi-second freeze after the prompt.
  const graceMs =
    rt.adapter?.id === "omp" || rt.elicitationThisTurn
      ? LATE_INTERACTIVE_OMP_GRACE_MS
      : LATE_INTERACTIVE_GRACE_MS;
  const deadline = Date.now() + graceMs;
  while (rt.pending.size === 0 && Date.now() < deadline && rt.acceptingStream) {
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** OMP often keeps streaming after an elicitation answer while session/prompt already returned. */
async function drainPostInteractiveStream(rt: SessionRuntime) {
  if (!rt.acceptingStream) return;
  // Skip the second settle on ordinary turns — resetting lastStreamAt here used to
  // force another full quiet wait and freeze the UI for seconds after every prompt.
  if (!rt.elicitationThisTurn && rt.interactiveAnswerAt == null) return;
  rt.lastStreamAt = Date.now();
  await settlePromptStream(rt);
  await waitForPendingClientRequests(rt);
}

/** Re-open the stream window when an interactive answer arrives after runTurn already exited. */
async function resumeStreamAfterInteractiveAnswer(rt: SessionRuntime, sessionId: string) {
  await finalizeInteractiveToolWait(rt, sessionId);
  if (rt.acceptingStream) return;
  // Same turn as the elicitation — do not bump streamGen (queued chunks would be dropped).
  rt.acceptingStream = true;
  rt.running = true;
  await updateSession(sessionId, { status: "running" });
  try {
    await drainPostInteractiveStream(rt);
    stopTurnSideEffects(rt);
    await completeDanglingTurnParts(sessionId);
    await finishTurnSessionStatus(sessionId, rt, "idle");
  } finally {
    rt.running = false;
    rt.acceptingStream = false;
    void dequeueTurn(rt);
  }
}

function registerInteractivePending(
  rt: SessionRuntime,
  reqKey: string,
  entry: Omit<PendingRequest, "resolve">,
): Promise<void> {
  let release!: () => void;
  const done = new Promise<void>((resolve) => {
    release = resolve;
  });
  rt.pending.set(reqKey, {
    ...entry,
    client: entry.client ?? rt.client ?? null,
    resolve: () => release(),
  });
  return done;
}

/**
 * Whether a steer already owns the next turn on this runtime. The turn being
 * stopped finalizes inside that wait, and its terminal status — "idle", or the
 * "error" of an adapter that rejects instead of resolving on cancel — must not
 * be published over the steer's claim. A tab reads any settled status as "the
 * slot is free": it then hands the requests still queued behind the promoted
 * one over at once, so a click on one row sent every row. The steer's own turn
 * writes the status when it ends.
 */
function steerOwnsNextTurn(rt: SessionRuntime): boolean {
  return rt.steerWaiting;
}

async function finishTurnSessionStatus(sessionId: string, rt: SessionRuntime, status: "idle" | "error") {
  if (steerOwnsNextTurn(rt)) return;
  if (rt.pending.size > 0) {
    await updateSession(sessionId, { status: "waiting" });
    return;
  }
  await updateSession(sessionId, { status });
}

async function completeDanglingTurnParts(sessionId: string) {
  const detail = await getSessionDetail(sessionId);
  const last = detail?.messages.filter((m) => m.role === "assistant").at(-1);
  if (!last) return;
  for (const part of last.parts) {
    if (part.type !== "tool_call" && part.type !== "subagent") continue;
    if (!STUCK_TURN_PART.has(String(part.payload.status ?? "").toLowerCase())) continue;
    await updatePart(sessionId, part.id, { status: "completed" });
  }
}

/**
 * Stamp the measured turn duration onto every thinking block of the last
 * assistant message. Runs on every end path (success, stop, error) — a turn
 * whose thoughts lack durationMs would otherwise fall back to an elapsed-
 * since-createdAt display on the client that grows with every reload.
 */
async function stampThoughtDurations(sessionId: string, durationMs: number) {
  const detail = await getSessionDetail(sessionId);
  const last = detail?.messages.filter((m) => m.role === "assistant").at(-1);
  if (!last) return;
  for (const part of last.parts) {
    if (part.type !== "thought") continue;
    await updatePart(sessionId, part.id, { durationMs });
  }
}

/**
 * Claim a turn the agent started on its own: flip the same state runTurn opens
 * with (no streamGen bump — the update that triggered adoption was captured
 * under the current gen), then settle and finalize it on the prompted-turn
 * path, handing any message the user queued while we looked idle to
 * dequeueTurn. No user prompt exists, so there is nothing to return/answer.
 */
function adoptAutonomousTurn(rt: SessionRuntime) {
  const sessionId = rt.sessionId;
  const agentStartedAt = Date.now();
  rt.running = true;
  rt.acceptingStream = true;
  rt.lastStreamAt = Date.now();
  rt.assistantMessageId = null;
  rt.openTextPartId = null;
  rt.openThoughtPartId = null;
  rt.turnThoughtPartId = null;
  rt.turnHasText = false;
  rt.turnHasThought = false;
  rt.inFlightToolCalls = 0;
  rt.toolStatusByCallId.clear();
  rt.toolStartedAtByCallId.clear();
  rt.ttftPending = false;
  // A turn the agent started on its own has no prompt to measure from — the
  // first-token row stays silent instead of counting from adoption.
  rt.turnStartedAt = null;
  rt.firstTokenStamped = true;
  rt.interactiveAnswerAt = null;
  rt.streamedAfterInteractiveAnswer = false;
  rt.elicitationThisTurn = false;
  rt.toolPartByCallId.clear();
  rt.toolStartRawByCallId.clear();
  void updateSession(sessionId, { status: "running" }).catch(() => {});
  void settleAdoptedTurn(rt, sessionId, agentStartedAt);
}

async function settleAdoptedTurn(
  rt: SessionRuntime,
  sessionId: string,
  agentStartedAt: number,
) {
  try {
    await settlePromptStream(rt);
    await waitForPendingClientRequests(rt);
    await drainPostInteractiveStream(rt);
    // Stop claimed the turn while we waited — cancelPrompt already finalized it.
    if (!rt.acceptingStream) return;
    await finalizeTurn(sessionId, rt, agentStartedAt);
  } catch (err) {
    console.error(`[acp:${sessionId}] adopted autonomous turn failed`, err);
    await finishTurnSessionStatus(sessionId, rt, "idle").catch(() => {});
  } finally {
    rt.running = false;
    rt.acceptingStream = false;
    void dequeueTurn(rt);
  }
}

/** OMP answers a prompt issued during its own autonomous turn with session_busy. */
function isSessionBusyError(err: unknown): boolean {
  if (err instanceof AcpRpcError) {
    const data = err.data as { reason?: unknown } | null | undefined;
    if (data?.reason === "session_busy") return true;
  }
  return err instanceof Error && /Agent is already processing/i.test(err.message);
}

/**
 * session/prompt rejected as session_busy: the agent is mid-turn on an
 * autonomous run it started itself (a finished background job is injected as a
 * follow-up), and ACP's PromptRequest has no streamingBehavior — queueing over
 * the wire is impossible, so wait the turn out (acceptingStream is already
 * open, so its stream lands in this turn's message) and re-prompt. Stop during
 * the wait yields a cancelled result instead of a busy error.
 */
async function promptAwaitingAgentIdle(
  rt: SessionRuntime,
  client: AcpClient,
  promptText: string,
  images: PromptImageBlock[],
  messageId: string,
): Promise<{ stopReason?: string; raw: unknown }> {
  const deadline = Date.now() + PROMPT_BUSY_MAX_WAIT_MS;
  for (;;) {
    try {
      return await client.prompt(promptText, images, messageId);
    } catch (err) {
      if (!rt.acceptingStream) return { stopReason: "cancelled", raw: null };
      if (!isSessionBusyError(err)) throw err;
      if (Date.now() >= deadline) throw err;
      // Drain the agent's own turn into this turn's message, then try again.
      // Long silent model calls make "quiet" ≠ "idle", so settle exiting alone
      // doesn't mean the retry will land — back off between attempts.
      await settlePromptStream(rt);
      await waitForPendingClientRequests(rt);
      if (!rt.acceptingStream) return { stopReason: "cancelled", raw: null };
      await new Promise((r) => setTimeout(r, PROMPT_BUSY_RETRY_MS));
    }
  }
}

async function runTurn(
  rt: SessionRuntime,
  sessionId: string,
  promptUserText: string,
  images: PromptImageBlock[],
  priorTranscript: string,
  /** The chat row this turn is — its name for the turn in the agent's history. */
  userMessageId: string,
  opts: TurnOpts,
  settings: AppSettings,
  acpReady: Promise<AcpClient>,
) {
  const locale = settings.locale ?? "en";
  // Published before anything can interrupt: whoever stops this turn awaits it
  // instead of racing the `finally` below, which resets the runtime.
  let releaseTurn!: () => void;
  rt.turnSettled = new Promise<void>((resolve) => {
    releaseTurn = resolve;
  });
  rt.running = true;
  rt.streamGen += 1;
  rt.acceptingStream = true;
  rt.lastStreamAt = Date.now();
  rt.assistantMessageId = null;
  rt.openTextPartId = null;
  rt.openThoughtPartId = null;
  rt.turnThoughtPartId = null;
  rt.turnHasText = false;
  rt.turnHasThought = false;
  rt.inFlightToolCalls = 0;
  rt.toolStatusByCallId.clear();
  rt.toolStartedAtByCallId.clear();
  rt.ttftPending = false;
  // The reader's wait starts when their prompt is taken, not when the agent's
  // first token lands: this anchor is what the turn's first-token row reports.
  rt.turnStartedAt = Date.now();
  rt.firstTokenStamped = false;
  rt.interactiveAnswerAt = null;
  rt.streamedAfterInteractiveAnswer = false;
  rt.elicitationThisTurn = false;
  rt.toolPartByCallId.clear();
  rt.toolStartRawByCallId.clear();
  // Measure the actual ACP request, not time spent creating UI/DB messages.
  let agentStartedAt = Date.now();
  await updateSession(sessionId, { status: "running" });
  // Create the assistant bubble immediately so the UI can show "Thinking…" without waiting
  // for the first ACP token (spawn/prompt can take a while).
  await ensureAssistantMessage(rt);

  try {
    const client = await acpReady;
    if (!client.sessionId) {
      const deadline = Date.now() + 8_000;
      while (!client.sessionId && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    if (!client.sessionId) {
      throw new Error("Agent session is not ready");
    }
    let promptText = isAgentSlashPrompt(promptUserText) ? promptUserText.trim() : promptUserText;
    if (priorTranscript && !isAgentSlashPrompt(promptUserText)) {
      promptText =
        `Earlier conversation (for context only):\n${priorTranscript}\n\n` +
        `The user edited their last message. Continue from this message:\n${promptUserText}`;
    }
    // The builtin agent's system prompt already names its tools, and it has no
    // web/fetch — the hint would be both wasted first-call tokens and a lie to
    // the model, so it rides only with external CLIs.
    if (
      !isBuiltinFamily(opts.provider) &&
      !rt.toolsHintSent &&
      !isAgentSlashPrompt(promptUserText)
    ) {
      rt.toolsHintSent = true;
      promptText = `${promptText}\n\n${t(locale, "agent.toolsHint")}`;
    }
    const modelOpt = findModelConfigOption(client.configOptions);
    const model = modelOpt?.currentValue ? String(modelOpt.currentValue) : undefined;
    client.logContext = {
      sessionId,
      provider: opts.provider,
      cwd: opts.cwd,
      model,
    };
    const slash = parseSlashPrompt(promptUserText);
    appendDeepLog({
      kind: "user-prompt",
      sessionId,
      provider: opts.provider,
      cwd: opts.cwd,
      model,
      data: {
        userText: promptUserText,
        promptText,
        slashCommand: slash?.name,
        slashArgs: slash?.args,
        isSkill: slash ? /^skill:/i.test(slash.name) : false,
        edit: Boolean(opts.editMessageId),
        images: images.length,
      },
    });
    // The last line before the agent is asked anything: a Stop that landed
    // while this turn was still booting had no client to cancel — the prompt
    // has to not leave at all (see `stopRacedPrompt`).
    // A muted owner's note is not a note the chat must keep: its task is gone,
    // so a Stop that raced it wins even for note turns.
    if (
      (!opts.backgroundJobNote || mutedOwnerNotes.has(sessionId)) &&
      stopRacedPrompt(sessionId, opts.acceptedAt ?? agentStartedAt)
    ) {
      rt.acceptingStream = false;
      await appendInterruptNote(rt, 0);
      await finalizeTurn(sessionId, rt, agentStartedAt);
      return { stopReason: "cancelled", raw: null };
    }
    // Measure the actual ACP request, not time spent creating UI/DB messages.
    agentStartedAt = Date.now();
    const result = await promptAwaitingAgentIdle(rt, client, promptText, images, userMessageId);
    appendDeepLog({
      kind: "prompt-complete",
      sessionId,
      provider: opts.provider,
      cwd: opts.cwd,
      model,
      data: result,
    });
    setAgentAvailable(opts.provider, true);
    if (!rt.acceptingStream) {
      await finalizeTurn(sessionId, rt, agentStartedAt);
      return result;
    }
    // Agents often resolve session/prompt before the last tool/text updates
    // arrive. Keep the turn live until the stream is quiet, or those chunks
    // are dropped and the UI unlocks with spinning tools and no answer.
    await waitForLateInteractiveRequests(rt);
    await settlePromptStream(rt);
    await waitForPendingClientRequests(rt);
    if (!rt.acceptingStream) {
      await finalizeTurn(sessionId, rt, agentStartedAt);
      return result;
    }
    await drainPostInteractiveStream(rt);
    if (!rt.acceptingStream) {
      await finalizeTurn(sessionId, rt, agentStartedAt);
      return result;
    }

    const detail = await import("../services/sessions.js").then((m) => m.getSessionDetail(sessionId));
    let lastAssistant = detail?.messages.filter((m) => m.role === "assistant").at(-1);
    let hasContent = lastAssistant?.parts.some((p) =>
      ["text", "thought", "tool_call", "subagent", "plan"].includes(p.type),
    );

    if (!hasContent) {
      await new Promise((r) => setTimeout(r, 400));
      const retry = await getSessionDetail(sessionId);
      lastAssistant = retry?.messages.filter((m) => m.role === "assistant").at(-1);
      hasContent = lastAssistant?.parts.some((p) =>
        ["text", "thought", "tool_call", "subagent", "plan"].includes(p.type),
      );
    }

    if (!hasContent && !isAgentSlashPrompt(promptUserText)) {
      const model =
        client.configOptions.find((o) => o.id === "model")?.currentValue ?? "(неизвестно)";
      const stderrTail = client.lastStderr?.trim();
      let hint =
        `Агент завершил ход без текста (stopReason=${result.stopReason ?? "unknown"}). ` +
        `Модель: ${model}.`;
      hint +=
        " В Настройках выбери модель с API (не local-ollama, если Ollama не запущена) и сохрани ключ.";
      if (stderrTail) {
        hint += `\n\nПоследние строки stderr агента:\n${stderrTail.slice(-1200)}`;
      }
      if (isTokenizerEncodingError(stderrTail ?? "")) {
        hint += `\n\n${tokenizerEncodingErrorHint(settings.locale === "ru" ? "ru" : "en")}`;
      }
      // Surface only via the composer banner — do not embed in the message thread.
      broadcastToSession(sessionId, { type: "error", sessionId, message: hint });
    } else if (!hasContent && isAgentSlashPrompt(promptUserText)) {
      appendDeepLog({
        kind: "slash-empty-turn",
        sessionId,
        provider: opts.provider,
        cwd: opts.cwd,
        model,
        data: {
          slashCommand: parseSlashPrompt(promptUserText)?.name,
          stopReason: result.stopReason,
          elicitation: rt.elicitationThisTurn,
          stderrTail: client.lastStderr?.trim()?.slice(-1200),
        },
      });
    }

    await finalizeTurn(sessionId, rt, agentStartedAt);
    return result;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    stopTurnSideEffects(rt);
    await completeDanglingTurnParts(sessionId);
    await snapshotTurnImages(sessionId);
    await stampThoughtDurations(sessionId, Math.max(0, Date.now() - agentStartedAt));
    if (isModelAccessError(message)) {
      const currentModel =
        (rt.client && findModelConfigOption(rt.client.configOptions)?.currentValue) ||
        settings.defaultModel;
      if (currentModel) denyModel(opts.provider, currentModel);
    }
    const userMessage = isTokenizerEncodingError(message)
      ? `${message}\n\n${tokenizerEncodingErrorHint(settings.locale === "ru" ? "ru" : "en")}`
      : message;
    // A turn that died while an agent question was open must not be buried in
    // "error": the question part is the durable, answerable state, and the user
    // may come back days later. Answering it re-drives the turn.
    if (!steerOwnsNextTurn(rt)) {
      await updateSession(sessionId, {
        status: rt.pending.size > 0 ? "waiting" : "error",
      });
    }
    broadcastToSession(sessionId, { type: "error", sessionId, message: userMessage });
    // Broken ACP process → recreate next time
    if (/exited|spawn|ENOENT|таймаут|timeout/i.test(message)) {
      rt.client?.dispose();
      rt.client = null;
      rt.clientReady = null;
    }
    throw err;
  } finally {
    stopTurnSideEffects(rt);
    rt.running = false;
    rt.acceptingStream = false;
    void dequeueTurn(rt);
    void notifyOwnerTurnDone(sessionId);
    releaseTurn();
    rt.turnSettled = null;
  }
}

/**
 * Apply a deferred agent restart (MCP list or model changed while a turn was
 * running). Prefers an explicit pending model (setSessionModel) over the
 * current live snapshot. No-op when the session is gone/closed.
 */
async function applyDeferredRestart(rt: SessionRuntime) {
  const detail = await getSessionDetail(rt.sessionId);
  if (!detail?.provider || detail.status === "closed") return;
  const pendingModel = rt.restartOnIdleModel;
  rt.restartOnIdleModel = undefined;
  const snapshot = pendingModel ?? liveModelSnapshot(rt);
  resetAcpClient(rt);
  try {
    await ensureAcp(
      rt.sessionId,
      { provider: detail.provider, cwd: detail.cwd, mode: detail.mode },
      snapshot,
    );
  } catch (err) {
    console.error(`[acp:${rt.sessionId}] deferred restart failed`, err);
  }
}

type QueuedTurn = SessionRuntime["turnQueue"][number];

/** Start the next FIFO-queued turn, if any (after the current turn finished). */
async function dequeueTurn(rt: SessionRuntime) {
  // A runtime that was torn down has no queue left to drain: its chat is gone
  // (closed, deleted, or a wiped test DB), and starting the next turn there
  // reported FOREIGN KEY failures against rows nobody owns any more.
  if (rt.disposing) return;
  if (rt.running) return;
  // A steer already took the next turn: starting a queued one here would run
  // two turns on one runtime. The steer's own turn re-enters when it finishes.
  if (rt.steerWaiting) return;
  if (rt.pending.size > 0) return;
  // MCP servers / the model were re-configured while the previous turn was
  // running — the OMP/Cursor protocol only accepts those at session/new, so
  // swap in a fresh agent before the next queued turn picks up the old ones.
  if (rt.restartOnIdle) {
    rt.restartOnIdle = false;
    await applyDeferredRestart(rt);
  }
  const next = rt.turnQueue.shift();
  if (!next) return;
  broadcastQueue(rt);
  await startQueuedTurn(rt, next);
}

/** Run one queued turn already taken out of the queue; the caller broadcast the queue. */
async function startQueuedTurn(rt: SessionRuntime, next: QueuedTurn) {
  // Claim synchronously across the awaits below — otherwise an autonomous
  // update arriving in the gap sees an idle runtime and adopts a turn that the
  // queued runTurn is about to start (two turns, one runtime).
  rt.running = true;
  let started = false;
  try {
    const settings = await getSettings();
    const acpReady = observedBoot(ensureAcp(rt.sessionId, next.opts));
    started = true;
    await runTurn(rt, rt.sessionId, next.text, next.images, "", next.userMessageId ?? "", next.opts, settings, acpReady);
  } catch (err) {
    if (!rt.disposing && !(err instanceof AcpClosedError)) {
      console.error(`[acp:${rt.sessionId}] queued turn failed`, err);
    }
  } finally {
    if (!started) {
      // Failed before runTurn claimed the turn — release the claim or the
      // chat stays "running" and the rest of the queue never drains.
      rt.running = false;
      await updateSession(rt.sessionId, { status: "idle" }).catch(() => {});
      void dequeueTurn(rt);
    }
  }
}

/**
 * Deliver one queued message now instead of waiting for the turn it stands
 * behind — the «send now» arrow on the composer's queue bar, for a message
 * another chat left in this chat's server queue (`chat_send` / a chat's
 * turn-done note). The live turn is interrupted the same way a reader's own
 * queued request is: a question the chat is parked on is cancelled with it.
 * Only this message goes first; everything queued behind it keeps its place.
 * Returns false when the message is not waiting in the queue (already started,
 * or a steer is already taking the runtime).
 */
export async function deliverQueuedMessage(sessionId: string, messageId: string): Promise<boolean> {
  const rt = runtimes.get(sessionId);
  if (!rt || rt.disposing) return false;
  // Someone else is already interrupting the turn for their own message: two
  // starters would run two turns on one runtime.
  if (rt.steerWaiting) return false;
  const idx = rt.turnQueue.findIndex((q) => q.userMessageId === messageId);
  if (idx < 0) return false;
  const [item] = rt.turnQueue.splice(idx, 1);
  broadcastQueue(rt);
  if (rt.running || rt.pending.size > 0) {
    rt.steerWaiting = true;
    try {
      await stopLiveTurn(rt, true);
    } finally {
      rt.steerWaiting = false;
    }
  }
  if (rt.restartOnIdle) {
    rt.restartOnIdle = false;
    await applyDeferredRestart(rt);
  }
  // Not awaited: the request answers now and the turn streams into the chat.
  void startQueuedTurn(rt, item);
  return true;
}

export async function cancelPrompt(
  sessionId: string,
  /** `false` when the halt belongs to an edit: the thread keeps no trace of it. */
  opts?: { interruptNote?: boolean; by?: TurnStopBy },
) {
  // Recorded before anything else: a prompt still on its way in has no runtime
  // to cancel and must find this mark instead (see `stopRacedPrompt`).
  stoppedBeforeTurn.set(sessionId, Date.now());
  const rt = runtimes.get(sessionId);
  if (rt) await stopLiveTurn(rt, false, opts);
  await updateSession(sessionId, { status: "idle" });
}

function liveAcpClient(provider: AgentProvider): AcpClient | null {
  for (const rt of runtimes.values()) {
    if (rt.provider === provider && rt.client) return rt.client;
  }
  return null;
}

async function probeResultFromClient(
  selected: AgentProvider,
  client: AcpClient,
  details: string,
  live: boolean,
) {
  const settings = await getSettings();
  const acpModels = toModelList(client.configOptions);
  const models = finalizeModelList(selected, acpModels);
  const modelParams = toModelParams(client.configOptions);
  const modes = toModesList(client.configOptions, getAdapter(selected).defaultModes, client.sessionModes);
  const sessionId = client.sessionId ?? undefined;
  const rawCurrent = findModelConfigOption(client.configOptions)?.currentValue;
  const currentModel = pickCurrentModel(models, rawCurrent);
  if (models.length || modelParams.length || modes.length) {
    rememberModels(selected, currentModel, models, modelParams, modes);
  }
  setAgentAvailable(selected, true);
  const paramSummary = modelParams
    .map((p) => `${p.name}: ${modelParamLabel(p.id, p.currentValue ?? "", undefined)}`)
    .filter((s) => !s.endsWith(": "))
    .join(", ");
  // Report the same label the model picker shows — a raw agent id may be opaque
  // (ZCode's JSON tuple), so re-deriving it from the value alone reads as noise.
  const currentModelLabel = currentModel
    ? models.find((m) => m.value === currentModel)?.name ?? modelDisplayName(currentModel)
    : undefined;
  return {
    ok: true as const,
    provider: selected,
    command: adapterCommand(getAdapter(selected), settings),
    message: currentModelLabel
      ? `ACP OK${live ? " (live)" : ""}. Model: ${currentModelLabel}${paramSummary ? ` · ${paramSummary}` : ""}`
      : `ACP OK${live ? " (live)" : ""} — session ${sessionId}`,
    details: details.slice(-1500),
    sessionId,
    currentModel,
    models,
    modelParams,
    modes,
  };
}

const probeInflight = new Map<AgentProvider, Promise<Awaited<ReturnType<typeof probeAgentOnce>>>>();

async function probeAgentOnce(
  selected: AgentProvider,
  opts?: { catalogOnly?: boolean },
) {
  const settings = await getSettings();
  // A harness that declares it cannot run yet (no endpoint configured) must
  // report offline without booting — "online" should never mean "the process
  // started" while every prompt would fail.
  const adapter = getAdapter(selected);
  const unavailable = adapter.unavailableReason?.(settings) ?? null;
  if (unavailable) {
    setAgentAvailable(selected, false);
    return {
      ok: false as const,
      provider: selected,
      command: adapterCommand(adapter, settings),
      message: unavailable,
      details: "",
      currentModel: undefined,
      models: [] as ModelOption[],
      modelParams: [] as ModelParamDto[],
      modes: [] as ModeOption[],
    };
  }

  const live = liveAcpClient(selected);
  if (live) {
    return probeResultFromClient(selected, live, "", true);
  }

  const client = new AcpClient(
    getAdapter(selected),
    settings,
    settings.defaultCwd || process.cwd(),
    settings.defaultMode,
  );
  const logs: string[] = [];
  client.on("log", (line: string) => logs.push(line));
  try {
    await client.start(opts?.catalogOnly ? 20_000 : 30_000, {
      catalogOnly: opts?.catalogOnly,
    });
    const result = await probeResultFromClient(selected, client, logs.join("\n"), false);
    // A catalog probe is the client the models path would spawn next (see
    // `warmModelParamsProbe` — it runs right after every probe that filled the
    // catalog): disposing this one and booting a second CLI made a page load
    // cost two agent processes per harness for the same answer.
    if (opts?.catalogOnly) keepProbeClient(selected, client);
    else client.dispose();
    return result;
  } catch (err) {
    client.dispose();
    const stillLive = liveAcpClient(selected);
    if (stillLive) {
      return probeResultFromClient(selected, stillLive, logs.join("\n"), true);
    }
    setAgentAvailable(selected, false);
    return {
      ok: false as const,
      provider: selected,
      command: adapterCommand(getAdapter(selected), settings),
      message: err instanceof Error ? err.message : String(err),
      details: `${logs.join("\n")}\n${client.lastStderr}`.slice(-2000),
      currentModel: undefined,
      models: [] as ModelOption[],
      modelParams: [] as ModelParamDto[],
      modes: [] as ModeOption[],
    };
  }
}

export async function probeAgent(
  provider?: AgentProvider,
  opts?: { catalogOnly?: boolean },
) {
  const settings = await getSettings();
  const selected = provider ?? settings.defaultProvider;
  // Disabled harnesses must never spawn a process just to be checked.
  if (settings.disabledProviders.includes(selected)) {
    return {
      ok: false as const,
      provider: selected,
      command: adapterCommand(getAdapter(selected), settings),
      message: `Агент "${getAdapter(selected).label}" отключён в настройках`,
      details: "",
      currentModel: undefined,
      models: [] as ModelOption[],
      modelParams: [] as ModelParamDto[],
      modes: [] as ModeOption[],
    };
  }
  const existing = probeInflight.get(selected);
  if (existing) return existing;
  const work = probeAgentOnce(selected, opts).finally(() => {
    if (probeInflight.get(selected) === work) probeInflight.delete(selected);
  });
  probeInflight.set(selected, work);
  return work;
}

export function resetAllAgentSessions() {
  for (const rt of runtimes.values()) {
    resetAcpClient(rt);
  }
  rememberedSlashCommands.clear();
}

function resetAcpClient(rt: SessionRuntime) {
  rt.clientReady = null;
  try {
    rt.client?.dispose();
  } catch {
    // ignore
  }
  rt.client = null;
  rt.provider = null;
  rt.toolsHintSent = false;
  rt.availableCommands = [];
}

/** Model + params the runtime currently runs with — preserved across restarts. */
function liveModelSnapshot(
  rt: SessionRuntime,
): { model?: string; modelParams?: Record<string, string> } {
  const client = rt.client;
  if (!client) return {};
  const model = findModelConfigOption(client.configOptions)?.currentValue;
  const modelParams: Record<string, string> = {};
  for (const o of listModelParamOptions(client.configOptions)) {
    if (o.currentValue != null && o.currentValue !== "") {
      modelParams[o.id] = o.currentValue;
    }
  }
  return {
    ...(model ? { model } : {}),
    ...(Object.keys(modelParams).length ? { modelParams } : {}),
  };
}

/** Restart one session's agent so it picks up a new MCP list (idle → now, mid-turn → on idle). Returns true when a restart was scheduled. */
export async function restartSessionMcp(sessionId: string): Promise<boolean> {
  const rt = runtimes.get(sessionId);
  if (!rt?.client && !rt?.clientReady) return false; // no live agent
  if (rt.running) {
    rt.restartOnIdle = true;
    return true;
  }
  const detail = await getSessionDetail(sessionId);
  if (!detail?.provider || detail.status === "closed") return false;
  const snapshot = liveModelSnapshot(rt);
  resetAcpClient(rt);
  try {
    await ensureAcp(
      sessionId,
      { provider: detail.provider, cwd: detail.cwd, mode: detail.mode },
      snapshot,
    );
    return true;
  } catch (err) {
    console.error(`[acp:${sessionId}] restart after MCP change failed`, err);
    return false;
  }
}

/**
 * The MCP list is only accepted at session/new|resume|load — a changed config
 * forces a fresh agent process. The resumed session reconnects the new MCP
 * servers, and the current model/params are re-applied verbatim so an MCP
 * edit never silently resets the picker. Sessions mid-turn are restarted when
 * they idle (their current turn finishes against the old agent, which is safer
 * than killing a running prompt). Idempotent: no-op unless the effective
 * list changed.
 */
export async function restartSessionsForMcpChange(): Promise<void> {
  const settings = await getSettings();
  // Live runtimes span both partitions — `listSessions` hides board tasks, and
  // looking them up through it left board-task agents on the stale MCP list.
  const rows = new Map((await listSessionsByIds([...runtimes.keys()])).map((s) => [s.id, s]));
  let restarted = 0;
  for (const sessionId of [...runtimes.keys()]) {
    const rt = runtimes.get(sessionId);
    if (!rt?.client && !rt?.clientReady) continue;
    const row = rows.get(sessionId);
    if (!row) continue;
    // Only sessions whose OWN effective list changed (a folder edit must not
    // respawn agents opened in other folders).
    const desired = mcpServersFingerprint(
      resolveBackgroundMcp(
        effectiveMcpServers(
          settings,
          row.mcpDisabledIds,
          row.cwd,
          [...(await discoverProjectMcp(row.cwd, settings.mcpProjectFiles)).servers],
          pluginMcpServers(settings),
        ),
        sessionId,
      ),
    );
    if (appliedMcpFingerprints.get(sessionId) === desired) continue;
    if (await restartSessionMcp(sessionId)) restarted += 1;
  }
  if (restarted) {
    console.log(`[mcp] config changed — restarted ${restarted} live session(s)`);
  }
}

/**
 * The built-in agent snapshots endpoint/settings when its transport boots, so
 * a Settings edit would otherwise only reach chats created afterwards. Restart
 * every live session of that family — the agent itself and each of its presets
 * — the moment the endpoint, a preset or a model list changes. `restartSessionMcp` is the generic "restart one session's agent,
 * keep its model" helper — the name is historical.
 */
export async function restartSessionsForBuiltinChange(): Promise<void> {
  let restarted = 0;
  for (const sessionId of [...runtimes.keys()]) {
    const rt = runtimes.get(sessionId);
    if (!rt?.provider || !isBuiltinFamily(rt.provider)) continue;
    if (await restartSessionMcp(sessionId)) restarted += 1;
  }
  if (restarted) {
    console.log(`[builtin] endpoint changed — restarted ${restarted} live session(s)`);
  }
}

const rememberedSlashCommands = new Map<
  string,
  import("@acpio/shared").SlashCommandDto[]
>();

function rememberSessionCommands(sessionId: string, commands: SlashCommandDto[]) {
  const merged = mergeSlashCommandLists(rememberedSlashCommands.get(sessionId), commands);
  if (merged.length) rememberedSlashCommands.set(sessionId, merged);
}

export function getSessionSlashCommands(sessionId: string) {
  const rt = runtimes.get(sessionId);
  return mergeSlashCommandLists(rt?.availableCommands, rememberedSlashCommands.get(sessionId));
}

export function forgetSessionSlashCommands(sessionId: string) {
  rememberedSlashCommands.delete(sessionId);
}

/**
 * Last known real availability per provider: true only after a successful ACP
 * probe or a completed prompt turn; false on spawn/exit failures. Drives the
 * header indicator — a connected provider is not the same as a working agent.
 */
const agentAvailability = new Map<AgentProvider, boolean>();

export function setAgentAvailable(provider: AgentProvider | null | undefined, available: boolean) {
  if (!provider) return;
  const prev = agentAvailability.get(provider);
  if (prev === available) return;
  agentAvailability.set(provider, available);
  broadcastToSession(provider, {
    type: "agent.availability",
    provider,
    available,
  });
}

export function getAgentAvailability(provider?: AgentProvider | null): boolean {
  return provider ? Boolean(agentAvailability.get(provider)) : false;
}

/** Align chat row + ACP with the user's connected agent (if any). */
export async function syncSessionAgent(
  sessionId: string,
  preferredProvider?: AgentProvider | null,
) {
  const detail = await getSessionDetail(sessionId);
  if (!detail) return null;
  const settings = await getSettings();
  const provider = preferredProvider ?? settings.defaultProvider;
  if (!preferredProvider) return detail;
  if (detail.provider === provider) return detail;

  const rt = runtimes.get(sessionId);
  if (rt) resetAcpClient(rt);
  // The stored ACP session belongs to the old provider — a resume would load
  // the wrong agent's context. The pinned model belongs to the old harness
  // too: re-pin it to the new provider's default instead of leaving a model
  // id the new agent does not know.
  const updated = await updateSession(sessionId, {
    provider,
    acpSessionId: null,
    model: modelForProvider(settings, provider),
    modelParams: modelParamsForProvider(settings, provider),
  });
  return updated
    ? { ...detail, ...updated, messages: detail.messages }
    : { ...detail, provider };
}

/**
 * Record a model/effort switch in the transcript: `old → new`, one line per
 * thing that moved.
 *
 * A chat with no messages yet gets no notice: there the pick is what the chat
 * starts on rather than a change of anything, and the composer already shows
 * it. Nothing is written when the pick lands on the value already running.
 *
 * Writing the notice must never break the switch itself — the model has been
 * applied (or queued) by now, and the row is only the transcript's memory of it.
 */
async function recordSettingsNotice(
  detail: SessionDetailDto,
  after: { model?: string; params?: Record<string, string>; models?: ModelOption[] },
): Promise<void> {
  if (!detail.messages.length) return;
  const lines = chatSettingsNoticeLines({
    beforeModel: detail.model,
    afterModel: after.model ?? detail.model,
    beforeParams: detail.modelParams,
    afterParams: after.params,
    models: after.models,
  });
  if (!lines.length) return;
  try {
    const settings = await getSettings();
    const message = await createMessage(detail.id, "system");
    await appendPart(detail.id, message.id, "notice", {
      lines,
      text: chatNoticeText(lines, t(settings.locale ?? "en", "chat.modelNoticeModel")),
    });
  } catch (err) {
    console.error(`[acp:${detail.id}] could not record the model switch in chat`, err);
  }
}

export async function setSessionModel(
  sessionId: string,
  model: string,
  params?: Record<string, string>,
) {
  const detail = await getSessionDetail(sessionId);
  await updateSession(sessionId, {
    model,
    ...(params ? { modelParams: params } : {}),
  });

  const rt = runtimes.get(sessionId);
  if (rt?.running) {
    // A turn is generating on the live ACP process. Killing it mid-stream
    // aborts the answer with "ACP process exited (SIGTERM)" — persist the new
    // model now and restart the agent with it when the turn idles, exactly
    // like MCP changes. Queued follow-up prompts pick it up automatically.
    rt.restartOnIdle = true;
    rt.restartOnIdleModel = { model, ...(params ? { modelParams: params } : {}) };
    if (detail) {
      // The turn keeps running on the old model; the row says what the chat is
      // switched to so the reader sees why the next answer differs.
      await recordSettingsNotice(detail, {
        model,
        params,
        models: modelsCacheFor(detail.provider)?.models,
      });
    }
    return { ok: true, model, appliedLive: false, pending: true };
  }
  // Mid-session set_config_option often leaves OMP/Cursor in a broken state
  // ("Model is unavailable"). Restart ACP so the new model applies like a new chat.
  if (rt) resetAcpClient(rt);

  if (!detail) {
    return { ok: true, model, appliedLive: false };
  }

  try {
    const client = await ensureAcp(
      sessionId,
      {
        provider: detail.provider,
        cwd: detail.cwd,
        mode: detail.mode,
      },
      { model, modelParams: params },
    );
    const settings = await getSettings();
    const models = finalizeModelList(detail.provider, toModelList(client.configOptions));
    const modelParams = toModelParams(client.configOptions);
    const modes = toModesList(client.configOptions, getAdapter(detail.provider).defaultModes, client.sessionModes);
    // Trust only what the agent reports as current — never echo the pick back.
    const reported = findModelConfigOption(client.configOptions)?.currentValue;
    const currentModel = pickCurrentModel(models, reported);
    rememberModels(detail.provider, currentModel, models, modelParams, modes);
    if (reported && !modelSelectionApplied(client.configOptions, model)) {
      // The agent rejected the pick and kept its own model. Restore the chat's
      // previous pick so the stored model stays the one that actually runs,
      // and tell the composer so it rolls its optimistic state back too.
      await updateSession(sessionId, {
        ...(detail.model ? { model: detail.model } : {}),
        ...(detail.modelParams ? { modelParams: detail.modelParams } : {}),
      });
      return {
        ok: true,
        model,
        appliedLive: false,
        restarted: true,
        currentModel: reported,
        models,
        modelParams,
        modes,
        message: t(settings.locale ?? "en", "modelPickRejected", {
          model,
          actual: reported,
        }),
      };
    }
    // What the agent reports as running is what the reader gets in the row: an
    // option the new model does not expose is not part of the switch.
    const appliedParams = Object.fromEntries(
      modelParams
        .filter((p) => p.currentValue != null && p.currentValue !== "")
        .map((p) => [p.id, String(p.currentValue)]),
    );
    await recordSettingsNotice(detail, {
      model: currentModel ?? model,
      params: appliedParams,
      models,
    });
    return {
      ok: true,
      model,
      appliedLive: true,
      restarted: true,
      currentModel: currentModel ?? model,
      models,
      modelParams,
      modes,
    };
  } catch (err) {
    console.error(`[acp:${sessionId}] setSessionModel restart failed`, err);
    return {
      ok: true,
      model,
      appliedLive: false,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

type ModelsCacheEntry = {
  provider: AgentProvider;
  currentModel?: string;
  models: ModelOption[];
  modelParams: ModelParamDto[];
  modes: ModeOption[];
  at: number;
};

const modelsCacheByProvider = new Map<AgentProvider, ModelsCacheEntry>();

function modelsCacheFor(provider: AgentProvider): ModelsCacheEntry | undefined {
  return modelsCacheByProvider.get(provider);
}

export function rememberModels(
  provider: AgentProvider,
  currentModel: string | undefined,
  models: ModelOption[],
  modelParams: ModelParamDto[] = [],
  modes: ModeOption[] = [],
) {
  const filtered = filterDeniedModels(provider, models);
  const resolvedCurrent =
    currentModel && filtered.some((m) => m.value === currentModel)
      ? currentModel
      : filtered[0]?.value;
  modelsCacheByProvider.set(provider, {
    provider,
    currentModel: resolvedCurrent,
    models: filtered,
    modelParams,
    modes,
    at: Date.now(),
  });
}

export function clearModelsCache(provider?: AgentProvider) {
  if (!provider) modelsCacheByProvider.clear();
  else modelsCacheByProvider.delete(provider);
  if (!provider || paramsProbe?.provider === provider) {
    disposeParamsProbe();
  }
  if (!provider) {
    modelParamsCache.clear();
    modelParamsInflight.clear();
    return;
  }
  for (const key of modelParamsCache.keys()) {
    if (key.startsWith(`${provider}:`)) modelParamsCache.delete(key);
  }
  for (const key of modelParamsInflight.keys()) {
    if (key.startsWith(`${provider}:`)) modelParamsInflight.delete(key);
  }
}

/**
 * Drop the cached catalogs of the built-in harness. The agent and every preset
 * of it read the same provider list, so one edited endpoint/model list makes
 * all of their cached catalogs stale at once.
 */
export function clearBuiltinModelsCache() {
  for (const id of adapters.ids()) {
    if (isBuiltinFamily(id)) clearModelsCache(id as AgentProvider);
  }
}

const modelParamsCache = new Map<string, { params: ModelParamDto[]; at: number }>();
const modelParamsInflight = new Map<string, Promise<ModelParamDto[]>>();

let paramsProbe: {
  provider: AgentProvider;
  client: AcpClient;
  boot: Promise<AcpClient>;
} | null = null;

function disposeParamsProbe() {
  if (!paramsProbe) return;
  try {
    paramsProbe.client.dispose();
  } catch {
    // ignore
  }
  paramsProbe = null;
}

/**
 * Hand a finished catalog probe's client to the Effort/Fast warm slot instead of
 * disposing it: the same boot, one process. It lives exactly as long as a
 * warmed client does — the chat's own boot on this provider disposes it
 * (`ensureAcp`), and so does every catalog edit that invalidates it.
 */
function keepProbeClient(provider: AgentProvider, client: AcpClient) {
  if (paramsProbe?.client === client) return;
  disposeParamsProbe();
  paramsProbe = { provider, client, boot: Promise.resolve(client) };
}

async function warmParamsProbeClient(provider: AgentProvider): Promise<AcpClient> {
  const live = liveAcpClient(provider);
  if (live) return live;

  if (paramsProbe?.provider === provider) {
    try {
      return await paramsProbe.boot;
    } catch {
      disposeParamsProbe();
    }
  } else if (paramsProbe) {
    disposeParamsProbe();
  }

  const settings = await getSettings();
  const client = new AcpClient(
    getAdapter(provider),
    settings,
    settings.defaultCwd || process.cwd(),
    settings.defaultMode,
  );
  const boot = client
    .start(18_000, { catalogOnly: true })
    .then(() => client)
    .catch((err) => {
      disposeParamsProbe();
      throw err;
    });
  paramsProbe = { provider, client, boot };
  return boot;
}

/** Pre-spawn ACP for Effort/Fast lookups (reused across models). */
export function warmModelParamsProbe(provider?: AgentProvider) {
  void (async () => {
    const settings = await getSettings();
    const selected = provider ?? settings.connectedProvider ?? settings.defaultProvider;
    if (settings.disabledProviders.includes(selected)) return;
    const inflight = probeInflight.get(selected);
    if (inflight) await inflight;
    if (liveAcpClient(selected)) return;
    await warmParamsProbeClient(selected);
  })().catch(() => {
    // best-effort
  });
}

function configOptionsMatchModel(options: ConfigOption[], model: string): boolean {
  const models = toModelList(options);
  const rawCurrent = findModelConfigOption(options)?.currentValue;
  const currentModel = pickCurrentModel(models, rawCurrent);
  const { base } = parseModelWire(model);
  const currentBase = parseModelWire(String(rawCurrent ?? currentModel ?? "")).base;
  return (
    currentModel === model ||
    currentModel === base ||
    rawCurrent === model ||
    rawCurrent === base ||
    (Boolean(base) && currentBase === base)
  );
}

/**
 * True when the agent reports running `model` — exactly or under another
 * provider prefix (applyModelSelection legitimately translates a pick to the
 * agent's own enumerated wire, e.g. "opencode-go/x" → "alibaba-token-plan/x").
 */
function modelSelectionApplied(options: ConfigOption[], model: string): boolean {
  if (configOptionsMatchModel(options, model)) return true;
  const reported = findModelConfigOption(options)?.currentValue;
  if (!reported) return false;
  const wanted = modelIdFromValue(parseModelWire(model).base);
  return Boolean(wanted) && modelIdFromValue(parseModelWire(reported).base) === wanted;
}

async function probeModelParams(provider: AgentProvider, model: string): Promise<ModelParamDto[]> {
  const live = liveAcpClient(provider);
  if (live && configOptionsMatchModel(live.configOptions, model)) {
    // Never set_config_option on the user's live chat process.
    return toModelParams(live.configOptions);
  }
  const client = await warmParamsProbeClient(provider);
  await client.applyModelSelection(model, {});
  return toModelParams(client.configOptions);
}

function modelParamsKey(provider: AgentProvider, model: string) {
  return `${provider}:${model}`;
}

function storeModelParamsCache(provider: AgentProvider, model: string, params: ModelParamDto[]) {
  if (!params.length) return;
  modelParamsCache.set(modelParamsKey(provider, model), { params, at: Date.now() });
  const cache = modelsCacheFor(provider);
  if (cache) {
    modelsCacheByProvider.set(provider, { ...cache, modelParams: params, at: Date.now() });
  }
}

async function readLiveModelParams(sessionId: string, model: string): Promise<ModelParamDto[] | null> {
  const rt = runtimes.get(sessionId);
  if (!rt?.clientReady) return null;
  let client: AcpClient | null = null;
  try {
    client = await rt.clientReady;
  } catch {
    return null;
  }
  if (!client) return null;

  if (!configOptionsMatchModel(client.configOptions, model)) return null;

  const params = toModelParams(client.configOptions);
  return params.length ? params : null;
}

/** Fast Effort/Fast lookup — does not restart the live chat session. */
export async function resolveModelParams(
  provider: AgentProvider,
  model: string,
  opts?: { sessionId?: string; force?: boolean },
): Promise<{ ok: boolean; modelParams: ModelParamDto[]; cached: boolean; live?: boolean; message?: string }> {
  const wire = model.trim();
  if (!wire) return { ok: false, modelParams: [], cached: false, message: "model required" };

  if (!opts?.force && opts?.sessionId) {
    const live = await readLiveModelParams(opts.sessionId, wire);
    if (live?.length) {
      storeModelParamsCache(provider, wire, live);
      return { ok: true, modelParams: live, cached: true, live: true };
    }
  }

  const key = modelParamsKey(provider, wire);
  const ttl = modelsCacheTtlMs(provider);
  if (!opts?.force) {
    const hit = modelParamsCache.get(key);
    if (hit && Date.now() - hit.at < ttl && hit.params.length) {
      return { ok: true, modelParams: hit.params, cached: true };
    }
    const inflight = modelParamsInflight.get(key);
    if (inflight) {
      const params = await inflight;
      return { ok: true, modelParams: params, cached: true };
    }
  } else {
    modelParamsCache.delete(key);
  }

  const probe = (async () => {
    try {
      return await probeModelParams(provider, wire);
    } finally {
      modelParamsInflight.delete(key);
    }
  })();

  modelParamsInflight.set(key, probe);
  try {
    const params = await probe;
    storeModelParamsCache(provider, wire, params);
    return { ok: true, modelParams: params, cached: false };
  } catch (err) {
    return {
      ok: false,
      modelParams: [],
      cached: false,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function listModels(
  provider?: AgentProvider,
  opts?: { force?: boolean },
) {
  const settings = await getSettings();
  const selected = provider ?? settings.defaultProvider;
  const force = opts?.force === true;
  const cacheTtl = modelsCacheTtlMs(selected);
  const modelsCache = modelsCacheFor(selected);
  if (
    !force &&
    modelsCache &&
    Date.now() - modelsCache.at < cacheTtl &&
    // Empty params may be a cold partial — don't stick for the full TTL.
    (modelsCache.modelParams.length > 0 || Date.now() - modelsCache.at < 20_000) &&
    // Cursor always exposes modes; refresh if an older cache omitted them.
    (selected !== "cursor" || modelsCache.modes.length > 0)
  ) {
    const cache = modelsCache;
    const models = filterDeniedModels(selected, cache.models);
    const preferred = settings.defaultModel || cache.currentModel;
    const currentModel =
      preferred && models.some((m) => m.value === preferred)
        ? preferred
        : cache.currentModel && models.some((m) => m.value === cache.currentModel)
          ? cache.currentModel
          : models[0]?.value;
    warmModelParamsProbe(selected);
    return {
      ok: true,
      provider: selected,
      currentModel,
      models,
      modelParams: cache.modelParams,
      modes: cache.modes,
      cached: true,
    };
  }
  warmModelParamsProbe(selected);
  const probed = await probeAgent(selected, { catalogOnly: !force });
  if (probed.ok && (probed.models?.length || probed.modelParams?.length || probed.modes?.length)) {
    rememberModels(
      selected,
      probed.currentModel,
      probed.models ?? [],
      probed.modelParams ?? [],
      probed.modes ?? [],
    );
  }
  const models = filterDeniedModels(selected, probed.models ?? []);
  const preferred =
    settings.defaultModelByProvider?.[selected] || settings.defaultModel || probed.currentModel;
  const currentModel =
    preferred && models.some((m) => m.value === preferred)
      ? preferred
      : probed.currentModel && models.some((m) => m.value === probed.currentModel)
        ? probed.currentModel
        : models[0]?.value;
  return {
    ok: probed.ok,
    provider: selected,
    currentModel,
    models,
    modelParams: probed.modelParams ?? [],
    modes: probed.modes ?? [],
    message: probed.message,
    cached: false,
  };
}

export async function setSessionMode(sessionId: string, mode: AgentMode) {
  await updateSettings({ defaultMode: mode });
  const detail = await getSessionDetail(sessionId);
  if (!detail) {
    return { ok: true, mode, appliedLive: false };
  }

  const updated = await updateSession(sessionId, { mode });
  const rt = runtimes.get(sessionId);

  if (rt?.client?.sessionId) {
    // Wait for ACP to accept the mode. Applying in the background let a stale
    // `agent` mode event race back and overwrite the Plan selection in the UI.
    try {
      await rt.client.setMode(mode);
      return { ok: true, mode, appliedLive: true, session: updated };
    } catch (err) {
      console.error(`[acp:${sessionId}] setMode live failed`, err);
      if (!rt.running) {
        resetAcpClient(rt);
        void ensureAcp(sessionId, {
          provider: detail.provider,
          cwd: detail.cwd,
          mode,
        }).catch((warmErr) => {
          console.error(`[acp:${sessionId}] setSessionMode warm failed`, warmErr);
        });
      }
      return { ok: true, mode, appliedLive: false, session: updated };
    }
  }
  if (rt?.running) {
    return { ok: true, mode, appliedLive: false, session: updated };
  }
  if (rt) {
    resetAcpClient(rt);
  }

  // Don't block the UI on a cold ACP spawn — mode is already persisted.
  void ensureAcp(sessionId, {
    provider: detail.provider,
    cwd: detail.cwd,
    mode,
  }).catch((err) => {
    console.error(`[acp:${sessionId}] setSessionMode warm failed`, err);
  });
  return { ok: true, mode, appliedLive: false, session: updated };
}

export function answerPermission(sessionId: string, requestId: string, optionId: string) {
  const rt = runtimes.get(sessionId);
  const pending = rt?.pending.get(requestId);
  // No live request to answer (server restarted, harness respawned) — the
  // permission card is only meaningful while its ACP prompt exists.
  if (!rt || !pending) throw new Error("Permission request not found");

  const id = pending.rpcId ?? parseRpcId(requestId, sessionId);
  console.log(
    `[acp:${sessionId}] permission answer rpcId=${String(id)} optionId=${optionId}`,
  );

  rt.client?.respond(id, {
    outcome: { outcome: "selected", optionId },
  });
  pending.resolve(optionId);
  rt.pending.delete(requestId);
  void updateSession(sessionId, { status: "running" });
}

async function markQuestionPartAnswered(
  sessionId: string,
  requestId: string,
  result: Record<string, unknown>,
) {
  const detail = await getSessionDetail(sessionId);
  if (!detail) return;
  for (let mi = detail.messages.length - 1; mi >= 0; mi -= 1) {
    const msg = detail.messages[mi];
    if (!msg) continue;
    for (let pi = msg.parts.length - 1; pi >= 0; pi -= 1) {
      const part = msg.parts[pi];
      if (
        part?.type !== "question" &&
        part?.type !== "plan" &&
        part?.type !== "context_drift"
      ) {
        continue;
      }
      if (String(part.payload.requestId ?? "") !== requestId) continue;
      const answerSummary = summarizeQuestionAnswer({
        ...(part.payload as Record<string, unknown>),
        result,
      });
      await updatePart(sessionId, part.id, { pending: false, result, answerSummary });
      return;
    }
  }
}

/** Close a drift row whose request is gone (server restarted, harness
 *  respawned): the loop that held it died with the process, so there is nothing
 *  to answer and nothing to re-drive — the row must only stop claiming it still
 *  waits. */
async function markDriftPartAnswered(
  sessionId: string,
  requestId: string,
  result: Record<string, unknown>,
): Promise<boolean> {
  const detail = await getSessionDetail(sessionId);
  if (!detail) return false;
  const part = findOpenDriftPart(detail, requestId);
  if (!part) return false;
  await updatePart(sessionId, part.id, {
    pending: false,
    result,
    answerSummary: summarizeQuestionAnswer({
      ...(part.payload as Record<string, unknown>),
      result,
    }),
  });
  return true;
}

/** The drift row the harness is parked on: its warning is written first and
 *  this hold turns that same row into the card with the two answers on it. */
function findOpenDriftPart(
  detail: SessionDetailDto | null,
  requestId?: string,
): MessagePartDto | null {
  if (!detail) return null;
  for (let mi = detail.messages.length - 1; mi >= 0; mi -= 1) {
    const msg = detail.messages[mi];
    if (!msg) continue;
    for (let pi = msg.parts.length - 1; pi >= 0; pi -= 1) {
      const part = msg.parts[pi];
      if (part?.type !== "context_drift") continue;
      const bound = String(part.payload.requestId ?? "");
      if (requestId === undefined ? bound.length > 0 : bound !== requestId) continue;
      return part;
    }
  }
  return null;
}

/** Payload of the still-unanswered question part `requestId` belongs to. A
 *  parked `apply_plan` is the same kind of request on a `plan` part — the card
 *  above the input, the re-broadcast after a reconnect and the answer that was
 *  persisted all read it through here. */
function findPendingQuestionPayload(
  detail: SessionDetailDto,
  requestId: string,
): { type: "question" | "plan" | "context_drift"; payload: Record<string, unknown> } | null {
  for (let mi = detail.messages.length - 1; mi >= 0; mi -= 1) {
    const msg = detail.messages[mi];
    if (!msg) continue;
    for (let pi = msg.parts.length - 1; pi >= 0; pi -= 1) {
      const part = msg.parts[pi];
      if (
        part?.type !== "question" &&
        part?.type !== "plan" &&
        part?.type !== "context_drift"
      ) {
        continue;
      }
      if (!part.payload.pending) continue;
      if (String(part.payload.requestId ?? "") !== requestId) continue;
      return {
        type: part.type as "question" | "plan" | "context_drift",
        payload: part.payload as Record<string, unknown>,
      };
    }
  }
  return null;
}

/** True when the chat holds an unanswered question, a plan waiting for its
 *  approval, or a drift row holding the loop — which is its durable parked
 *  state. */
function hasPendingQuestion(detail: SessionDetailDto | null): boolean {
  if (!detail) return false;
  for (const message of detail.messages) {
    for (const part of message.parts) {
      if (
        part.type !== "question" &&
        part.type !== "plan" &&
        part.type !== "context_drift"
      ) {
        continue;
      }
      if (part.payload.pending) return true;
    }
  }
  return false;
}

/** Payload of the still-unanswered permission part `requestId` belongs to,
 *  reshaped back into the `permission.request` broadcast payload. */
function findPendingPermissionPayload(
  detail: SessionDetailDto,
  requestId: string,
): Record<string, unknown> | null {
  for (let mi = detail.messages.length - 1; mi >= 0; mi -= 1) {
    const msg = detail.messages[mi];
    if (!msg) continue;
    for (let pi = msg.parts.length - 1; pi >= 0; pi -= 1) {
      const part = msg.parts[pi];
      if (part?.type !== "permission") continue;
      if (String(part.payload.requestId ?? "") !== requestId) continue;
      const { requestId: _rid, options, ...params } = part.payload as Record<string, unknown>;
      return { ...params, ...(options !== undefined ? { options } : {}) };
    }
  }
  return null;
}

/**
 * Re-broadcast interactive requests that are still waiting on the user. The
 * originals went out live over WS; a client whose socket died and came back
 * (phone slept, network hopped) missed them and would show a stalled turn
 * with no prompt to answer. Client-side handlers dedupe by requestId, so a
 * replay to a client that never lost them is harmless.
 */
export function replayPendingInteractive(sessionId: string) {
  const rt = runtimes.get(sessionId);
  if (!rt || rt.pending.size === 0) return;
  void (async () => {
    const detail = await getSessionDetail(sessionId).catch(() => null);
    if (!detail || rt.pending.size === 0) return;
    for (const [reqKey, p] of [...rt.pending]) {
      if (p.kind === "permission") {
        const payload = findPendingPermissionPayload(detail, reqKey);
        if (!payload) continue;
        broadcastToSession(sessionId, {
          type: "permission.request",
          sessionId,
          requestId: reqKey,
          payload,
        });
        continue;
      }
      if (p.kind === "switch_mode") {
        if (p.mode == null) continue;
        broadcastToSession(sessionId, {
          type: "question.request",
          sessionId,
          requestId: reqKey,
          kind: "switch_mode",
          payload: { mode: p.mode, previousMode: p.previousMode },
        });
        continue;
      }
      const found = findPendingQuestionPayload(detail, reqKey);
      if (!found) continue;
      broadcastToSession(sessionId, {
        type: "question.request",
        sessionId,
        requestId: reqKey,
        kind:
          p.kind === "create_plan"
            ? "create_plan"
            : p.kind === "context_drift"
              ? "context_drift"
              : "ask_question",
        payload: found.payload,
      });
    }
  })();
}

/**
 * Boots that continue several chats at once are staggered: each resumed turn
 * boots its own agent process, and a dozen of them in the same tick would
 * thrash the machine. A turn runs for minutes, so serialising the starts costs
 * nothing.
 */
const INTERRUPTED_RESUME_STAGGER_MS = 1_500;

/**
 * Carry on the chats whose live turn died with the previous process.
 * `reconcileStaleSessions` already unlocked their rows and handed back the ids;
 * the interrupted work itself survives only in the agent's own stored session,
 * so continuing means resuming that context and asking the agent to pick up
 * where it stopped. Returns the ids it took on, immediately — a turn runs for
 * minutes and the boot sequence must not wait for it.
 */
export async function resumeInterruptedTurns(
  sessionIds: readonly string[],
): Promise<string[]> {
  if (!sessionIds.length) return [];
  const settings = await getSettings();
  if (!settings.resumeInterruptedTurns) return [];
  const locale = settings.locale ?? "en";

  const drive = async (sessionId: string) => {
    // Something may already own this chat — a prompt that raced the boot sweep
    // would otherwise be duplicated by the continuation.
    const live = getLiveTurnState(sessionId);
    if (live && (live.running || live.waiting)) return;
    const detail = await getSessionDetail(sessionId);
    if (!detail) return;
    appendDeepLog({
      kind: "interrupted-resume",
      sessionId,
      provider: detail.provider,
      cwd: detail.cwd,
    });
    void runPrompt(sessionId, t(locale, "agent.continueInterrupted"), {
      provider: detail.provider,
      cwd: detail.cwd,
      mode: detail.mode,
      forceRestore: true,
    }).catch((err) => {
      // runTurn already surfaced the failure in the chat's banner.
      console.error(`[acp:${sessionId}] interrupted turn failed to continue`, err);
    });
  };

  void (async () => {
    for (const [index, sessionId] of sessionIds.entries()) {
      if (index > 0) {
        await new Promise((r) => setTimeout(r, INTERRUPTED_RESUME_STAGGER_MS));
      }
      await drive(sessionId).catch((err) => {
        console.error(`[acp:${sessionId}] resume interrupted turn failed`, err);
      });
    }
  })();

  return [...sessionIds];
}

/**
 * What the server actually has in memory for a session, as the client's
 * `isClientTurnLive` needs it. The DB row can lag behind a live runtime (a warm-up
 * `idle` write racing a prompt start), and no further `session.updated` follows —
 * status only changes on change — so a reload would show a streaming agent with no
 * Stop button. A client that just subscribed asks this directly. `startingTurn`
 * covers the accepted-but-not-yet-started gap (ACP cold start).
 */
export function getLiveTurnState(sessionId: string): { running: boolean; waiting: boolean } | null {
  const rt = runtimes.get(sessionId);
  if (!rt) return null;
  return {
    running: rt.running || rt.acceptingStream || rt.startingTurn,
    waiting: rt.pending.size > 0,
  };
}

/**
 * User messages waiting in a chat's server-side turn queue (behind the running
 * turn), in the order their turns will run. The web draws them in the composer's
 * queue, not in the transcript: the queue lives only in memory, so the client
 * cannot see it any other way.
 */
export function queuedMessageIds(sessionId: string): string[] {
  const rt = runtimes.get(sessionId);
  if (!rt) return [];
  return rt.turnQueue.map((q) => q.userMessageId).filter((id): id is string => Boolean(id));
}

/** The queue changed (pushed, started or dropped): tell the open tabs. */
function broadcastQueue(rt: SessionRuntime): void {
  broadcastToSession(rt.sessionId, {
    type: "session.queue",
    sessionId: rt.sessionId,
    messageIds: queuedMessageIds(rt.sessionId),
  });
}

/**
 * Answer to a question whose ACP request is gone — the server was restarted (or
 * the harness process died) while the agent was parked on the user. The pending
 * request is unrecoverable, so persist the answer on the question part and
 * re-drive the turn with the answer as text: on resume the agent gets the
 * answer instead of the chat staying parked on a question forever.
 *
 * Returns false when no unanswered question with that requestId exists.
 */
async function redriveAnsweredQuestion(
  sessionId: string,
  requestId: string,
  result: Record<string, unknown>,
): Promise<boolean> {
  const detail = await getSessionDetail(sessionId);
  if (!detail) return false;
  const pending = findPendingQuestionPayload(detail, requestId);
  if (!pending) return false;

  await markQuestionPartAnswered(sessionId, requestId, result);
  // A plan card has nothing to carry over: what the reader decided is the stage
  // in `.acpio/plan.md`, written by the panel before it answered. Driving a turn
  // from it invented a message in the reader's name — "Ответ на твой вопрос,
  // заданный ранее. Вопрос: \nМой ответ: ✗" — and started work on it (chat
  // 35566751: the plan was dismissed and a whole turn ran on that line).
  if (pending.type === "plan") return true;

  const payload = pending.payload;
  const settings = await getSettings();
  const locale = settings.locale ?? "en";
  const question = String(payload.title ?? "").trim();
  const answer = summarizeQuestionAnswer({ ...payload, result }).trim();
  const text = t(locale, "agent.answerToQuestion", { question, answer: answer || "—" });
  appendDeepLog({
    kind: "question-redrive",
    sessionId,
    provider: detail.provider,
    cwd: detail.cwd,
    data: { requestId, question, answer, text },
  });
  // A turn runs for minutes — answer the click now and let the reply stream in,
  // exactly like POST /prompt. Errors surface through the session banner.
  void runPrompt(sessionId, text, {
    provider: detail.provider,
    cwd: detail.cwd,
    mode: detail.mode,
  }).catch((err) => {
    broadcastToSession(sessionId, {
      type: "error",
      sessionId,
      message: err instanceof Error ? err.message : String(err),
    });
  });
  return true;
}

export async function answerQuestion(
  sessionId: string,
  requestId: string,
  result: Record<string, unknown>,
) {
  const rt = runtimes.get(sessionId);
  const pending = rt?.pending.get(requestId);
  // No live ACP request behind this answer: the server was restarted (or the
  // harness respawned) while the agent waited on the user. The question part is
  // still the fixed, answerable state — persist the answer and resume the turn
  // instead of failing the click.
  if (!rt || !pending) {
    // A drift row is the one parked card that cannot be re-driven: the answer
    // says whether a request the dead process was about to send goes out, and
    // that request no longer exists. The row is simply closed.
    if (await markDriftPartAnswered(sessionId, requestId, result)) return;
    const redriven = await redriveAnsweredQuestion(sessionId, requestId, result);
    if (!redriven) throw new Error("Question request not found");
    return;
  }

  // The drift hold answers the harness' own next request: the reply is the
  // reader's verdict on sending it, nothing is re-driven when the process that
  // asked is gone (the turn died with it) — the row is only marked answered.
  if (pending.kind === "context_drift") {
    const id = pending.rpcId ?? parseRpcId(requestId, sessionId);
    rt.client?.respond(id, result);
    pending.resolve(result);
    rt.pending.delete(requestId);
    void updateSession(sessionId, { status: "running" });
    void markQuestionPartAnswered(sessionId, requestId, result);
    return;
  }

  // switch_mode is a synthetic consent (the agent already switched on its
  // side), so there is no ACP request to answer — just resolve the waiter.
  if (pending.kind === "switch_mode") {
    pending.resolve(result);
    rt.pending.delete(requestId);
    void updateSession(sessionId, { status: "running" });
    void markQuestionPartAnswered(sessionId, requestId, result);
    return;
  }

  // The client that received the request is gone (respawned harness, provider
  // switch): the RPC id is meaningless on the live process. Resume the turn.
  if (pending.client && pending.client !== rt.client) {
    pending.resolve(result);
    rt.pending.delete(requestId);
    const redriven = await redriveAnsweredQuestion(sessionId, requestId, result);
    if (!redriven) throw new Error("Question request not found");
    return;
  }

  const id = pending.rpcId ?? parseRpcId(requestId, sessionId);
  rt.lastStreamAt = Date.now();

  if (pending.respondAsPermission) {
    const outcome = (result as { outcome?: { answers?: Array<{ selectedOptionIds?: string[] }> } })
      .outcome;
    const optionId = outcome?.answers?.[0]?.selectedOptionIds?.[0] ?? "allow_once";
    rt.client?.respond(id, { outcome: { outcome: "selected", optionId } });
    markInteractiveAnswer(rt);
    pending.resolve(result);
    rt.pending.delete(requestId);
    void updateSession(sessionId, { status: "running" });
    void markQuestionPartAnswered(sessionId, requestId, result).then(async () => {
      await finalizeInteractiveToolWait(rt, sessionId);
      void resumeStreamAfterInteractiveAnswer(rt, sessionId);
    });
    return;
  }

  if (pending.respondAsElicitation && pending.elicitationPayload) {
    const response = elicitationResponseFromUiOutcome(
      pending.elicitationPayload,
      result as { outcome?: Record<string, unknown> },
    );
    appendDeepLog({
      kind: "elicitation-answer",
      sessionId,
      data: { requestId, response },
    });
    const content = (response as { content?: Record<string, unknown> }).content;
    console.log(
      `[acp:${sessionId}] elicitation answer rpcId=${String(id)} action=${String((response as { action?: string }).action ?? "")} value=${String(content?.value ?? "")}`,
    );
    rt.client?.respond(id, response);
    if (response.action === "accept") markInteractiveAnswer(rt);
    pending.resolve(result);
    rt.pending.delete(requestId);
    void updateSession(sessionId, { status: "running" });
    void markQuestionPartAnswered(sessionId, requestId, result).then(async () => {
      await finalizeInteractiveToolWait(rt, sessionId);
      void resumeStreamAfterInteractiveAnswer(rt, sessionId);
    });
    return;
  }

  rt.client?.respond(id, result);
  pending.resolve(result);
  rt.pending.delete(requestId);
  void updateSession(sessionId, { status: "running" });
  void markQuestionPartAnswered(sessionId, requestId, result);
}

export function disposeRuntime(sessionId: string) {
  const rt = runtimes.get(sessionId);
  if (rt) {
    rt.disposing = true;
    rt.clientReady = null;
    for (const poll of rt.subagentThinkingPoll.values()) {
      clearInterval(poll.timer);
    }
    rt.subagentThinkingPoll.clear();
    for (const poll of rt.cursorStorePoll.values()) {
      clearInterval(poll.timer);
    }
    rt.cursorStorePoll.clear();
    rt.client?.dispose();
  }
  runtimes.delete(sessionId);
  appliedMcpFingerprints.delete(sessionId);
  // A queue dies with its runtime: the tabs must stop drawing it as waiting.
  broadcastToSession(sessionId, { type: "session.queue", sessionId, messageIds: [] });
}
