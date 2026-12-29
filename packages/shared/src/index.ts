import type {
  AgentMode,
  AgentModeOption,
  AgentProvider,
  BuiltinPresetSpec,
  CustomAgentSpec,
  ModelOption,
  PromptDelivery,
} from "./adapters.js";
import type { PluginEntryConfig, PluginSkillFolder } from "./pluginSource.js";
import type { HotkeyAction } from "./hotkeys.js";
import {
  DEFAULT_EDITOR_KEYS,
  DEFAULT_EDITOR_NAV_PLACEMENT,
  DEFAULT_EDITOR_THEME,
  DEFAULT_EDITOR_TOOL_SOURCE,
  DEFAULT_FILE_OPEN_TARGET,
  type EditorNavPlacement,
  type EditorSplit,
  type EditorThemeChoice,
  type EditorToolSource,
  type FileOpenTarget,
} from "./editorKeys.js";

export {
  DEFAULT_EDITOR_KEYS,
  DEFAULT_EDITOR_NAV_PLACEMENT,
  DEFAULT_EDITOR_THEME,
  DEFAULT_EDITOR_TOOL_SOURCE,
  DEFAULT_FILE_OPEN_TARGET,
  EDITOR_KEY_ACTIONS,
  EDITOR_NAV_PLACEMENTS,
  EDITOR_SPLITS,
  EDITOR_THEMES,
  EDITOR_TOOL_SOURCES,
  EDITOR_TOOLS,
  FILE_OPEN_TARGETS,
  isEditorKeyCombo,
  normalizeEditorKeyCombo,
  normalizeEditorNavPlacement,
  normalizeEditorSplit,
  normalizeEditorTheme,
  normalizeEditorToolSource,
  normalizeFileOpenTarget,
} from "./editorKeys.js";
export type {
  EditorKeyAction,
  EditorNavPlacement,
  EditorSplit,
  EditorThemeChoice,
  EditorTool,
  EditorToolSource,
  FileOpenTarget,
} from "./editorKeys.js";
export {
  DEFAULT_HOTKEYS,
  HOTKEY_ACTIONS,
  effectiveHotkeys,
  hotkeyFromEvent,
  hotkeyLabel,
  isHotkeyCode,
  matchesHotkey,
  normalizeHotkeys,
  parseHotkey,
} from "./hotkeys.js";
export type { HotkeyAction, ParsedHotkey } from "./hotkeys.js";

export type {
  AdapterExtensionKind,
  AdapterMetaDto,
  AdapterRegistry,
  AdapterRestoreMode,
  AdapterTranscriptClient,
  AgentModeOption,
  AgentProvider,
  AgentMode,
  BuiltinPresetSpec,
  CustomAgentSpec,
  HarnessAdapter,
  InProcessAgentOptions,
  InProcessAgentTransport,
  ModelOption,
  PromptDelivery,
  SubagentCardUpdate,
  SubagentProgressUpdate,
  SubagentToolEvent,
  SubagentTranscriptPage,
} from "./adapters.js";
export {
  BUILTIN_PRESET_MAX,
  BUILTIN_PRESET_PROVIDER_PREFIX,
  builtinPresetProviderId,
  CUSTOM_AGENT_ID_RE,
  CUSTOM_AGENT_MAX,
  customAgentAdapter,
  isShellSession,
  normalizeAdapterEnv,
  normalizeCustomAgentId,
  normalizeCustomAgents,
  normalizeEnvRecord,
  SHELL_SESSION_PROVIDER,
} from "./adapters.js";
export { childProcessEnv } from "./childEnv.js";
export { ProcessTextDecoder } from "./processText.js";
export { CONSOLE_TERMINAL_LIMITS, clampConsoleTerminalSize } from "./consoleTerminal.js";
export { isProtocolPlaceholder } from "./protocolPlaceholder.js";
export { DEFAULT_DEV_UI_PORT, DEFAULT_SERVER_PORT, resolveServerPort } from "./ports.js";
export {
  pluginSourceKind,
  resolvePluginSource,
  type LoadedPluginDto,
  type PluginCheckEntryDto,
  type PluginEntryConfig,
  type PluginMcpServerDto,
  type PluginSkillFolder,
  type PluginsCheckDto,
  type PluginsStateDto,
  type ResolvedPluginSource,
} from "./pluginSource.js";

export { BUILD_INFO } from "./buildInfo.js";
export {
  compareVersions,
  isNewerVersion,
  parseVersion,
  type AppUpdateStateDto,
  type AppUpdateStatus,
  type ParsedVersion,
} from "./appUpdate.js";
export { normalizeToolCallId, toolCallIdVariants } from "./toolCallId.js";
export {
  BUILTIN_MAX_OUTPUT_TOKENS_MAX,
  BUILTIN_BASH_TIMEOUT_SEC_MIN,
  BUILTIN_BASH_TIMEOUT_SEC_MAX,
  TERMINAL_WAIT_MAX_MS,
  BG_JOB_MAX_WAIT_MS,
  normalizeBuiltinBashTimeoutSec,
  BUILTIN_TURN_RETRY_ATTEMPTS_MIN,
  BUILTIN_TURN_RETRY_ATTEMPTS_MAX,
  BUILTIN_COMPACTION_THRESHOLD_PERCENT_MIN,
  BUILTIN_COMPACTION_THRESHOLD_PERCENT_MAX,
  BUILTIN_KEEP_RECENT_PERCENT_MIN,
  BUILTIN_KEEP_RECENT_PERCENT_MAX,
  BUILTIN_MAX_SUMMARY_TOKENS_MAX,
  BUILTIN_PRUNE_TOOL_RESULTS_KEEP_LAST_MAX,
  BUILTIN_EXTRA_INSTRUCTIONS_MAX,
  CHAT_TITLE_MAX_LEN_MIN,
  CHAT_TITLE_MAX_LEN_MAX,
  CHAT_TREE_RECENT_LIMIT_MAX,
  SETTINGS_SCHEMA_VERSION,
  mergeChatChipOptions,
  mergeClientAppSettings,
  normalizeBuiltinContextSettings,
  normalizeBuiltinContextMode,
  normalizeBuiltinReplyLanguage,
  normalizeBuiltinOffloadToolResultTokens,
  normalizeBuiltinPruneReasoning,
  normalizeBuiltinCompactionThresholdPercent,
  normalizeBuiltinKeepRecentPercent,
  normalizeBuiltinMaxSummaryTokens,
  normalizeBuiltinPruneToolResultsKeepLast,
  normalizeBuiltinExtraInstructions,
  normalizeBuiltinMaxOutputTokens,
  normalizeBuiltinTurnRetryAttempts,
  normalizeBuiltinThinkingLimit,
  normalizeBuiltinPresets,
  BUILTIN_THINKING_LIMIT_MAX,
  normalizeChatChipOptions,
  normalizeChatMetaChips,
  normalizeChatTitleMaxLen,
  normalizeChatTreeRecentLimit,
  normalizeChatTreeMenu,
  normalizeChatSearchPlacement,
  readSettingsSchema,
} from "./appSettingsMerge.js";
export {
  isToolPermissionOption,
  permissionOptionsLookLikeQuestion,
  questionPayloadFromPermission,
  type InteractiveOption,
} from "./interactive.js";
export {
  elicitationContentFromUiAnswers,
  elicitationResponseFromUiOutcome,
  elicitationSchemaToQuestionPayload,
  type ElicitationFormQuestion,
  type ElicitationQuestionPayload,
  type ElicitationRequestedSchema,
  type ElicitationUiAnswer,
} from "./elicitationForm.js";
export { summarizeQuestionAnswer, type QuestionAnswerPayload } from "./questionAnswer.js";
export {
  isBackgroundJobNote,
  parseBackgroundJobNote,
  type BackgroundJobNote,
  type BackgroundJobNoteStatus,
} from "./backgroundNote.js";
export {
  SESSION_TITLE_MAX_LEN,
  sanitizeTitleSource,
  titleFromSlashCommand,
  titleFromTaskDescription,
  titleFromUserText,
  truncateSessionTitle,
} from "./sessionTitle.js";

/** Extract the first readable text from an unknown tool/subagent payload. */
export function textFromUnknown(value: unknown): string {
  if (!value) return "";
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (
      (trimmed.startsWith("[") && trimmed.endsWith("]")) ||
      (trimmed.startsWith("{") && trimmed.endsWith("}"))
    ) {
      try {
        return textFromUnknown(JSON.parse(trimmed));
      } catch {
        return value;
      }
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value
      .map((item) => textFromUnknown(item))
      .filter(Boolean)
      .join("\n\n");
  }
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    if (typeof obj.text === "string") return obj.text;
    if (typeof obj.prompt === "string") return obj.prompt;
    if (typeof obj.output === "string") return obj.output;
    if (typeof obj.thinking === "string") return obj.thinking;
    if (typeof obj.reasoning === "string") return obj.reasoning;
    if (typeof obj.delta === "string") return obj.delta;
    if (obj.content !== undefined) return textFromUnknown(obj.content);
    if (obj.result !== undefined) return textFromUnknown(obj.result);
  }
  return "";
}

/**
 * Split a tool-call `content` payload into live reasoning vs visible result text.
 * Cursor streams subagent progress as content blocks (`thinking` / `text`) on
 * `tool_call_update` while status is still in_progress — those must reach the card
 * before the terminal update.
 */
export function extractSubagentLiveContent(raw: Record<string, unknown>): {
  thinking: string[];
  result: string;
} {
  const thinking: string[] = [];
  const texts: string[] = [];

  const pushThought = (value: unknown) => {
    const text = textFromUnknown(value).trim();
    if (text && !thinking.includes(text)) thinking.push(text);
  };
  const pushText = (value: unknown) => {
    const text = textFromUnknown(value).trim();
    if (text) texts.push(text);
  };

  const walk = (node: unknown, depth = 0) => {
    if (node == null || depth > 10) return;
    if (typeof node === "string") {
      pushText(node);
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }
    if (typeof node !== "object") return;
    const obj = node as Record<string, unknown>;
    const type = String(obj.type ?? "").toLowerCase();
    if (/^(thinking|reasoning|thought|agent_thought)$/.test(type)) {
      pushThought(obj.thinking ?? obj.reasoning ?? obj.text ?? obj.delta ?? obj.content);
      return;
    }
    if (/^(diff|terminal|image|resource|blob)$/.test(type)) return;
    if (type === "content" || type === "text" || type === "output_text" || type === "input_text") {
      pushText(obj.content ?? obj.text ?? obj.delta);
      return;
    }
    if (typeof obj.thinking === "string" || typeof obj.reasoning === "string") {
      pushThought(obj.thinking ?? obj.reasoning);
    }
    if (typeof obj.delta === "string") {
      pushText(obj.delta);
      return;
    }
    if (typeof obj.text === "string") {
      pushText(obj.text);
      return;
    }
    if (obj.content !== undefined) walk(obj.content, depth + 1);
  };

  if (raw.content !== undefined) walk(raw.content);
  const top =
    textFromUnknown(raw.result).trim() ||
    textFromUnknown(raw.output).trim() ||
    (typeof raw.text === "string" ? raw.text.trim() : "");
  if (top && !texts.includes(top)) texts.push(top);

  return { thinking, result: texts.join("\n\n") };
}
/**
 * Rough estimate of how many LLM context tokens a conversation occupies.
 * Sums the characters of every message part's meaningful content and divides
 * by ~4 (a common heuristic for mixed EN/RU/code text). The number is an
 * estimate, not an exact harness-reported token count.
 */
export interface ContextUsage {
  /** Total characters of conversation content. */
  chars: number;
  /** Estimated token count (ceil(chars / CHARS_PER_TOKEN)). */
  tokens: number;
}

const CHARS_PER_TOKEN = 4;

/** Meaningful text a part contributes to the model context. */
function partContextText(part: MessagePartDto): string {
  const payload = (part.payload ?? {}) as Record<string, unknown>;
  switch (part.type) {
    case "text":
    case "thought":
    case "status":
      return String(payload.text ?? payload.message ?? payload.summary ?? "");
    case "tool_call": {
      const raw = (payload.raw ?? {}) as Record<string, unknown>;
      const input = raw.rawInput ?? raw.input ?? raw.arguments ?? payload.input;
      const args =
        input != null
          ? typeof input === "string"
            ? input
            : JSON.stringify(input)
          : "";
      const title = String(payload.title ?? payload.description ?? "").trim();
      return [title, args].filter(Boolean).join(" ");
    }
    case "plan":
      return [payload.name, payload.plan].map((v) => String(v ?? "")).join(" ").trim();
    case "todo": {
      const items = Array.isArray(payload.items) ? payload.items : [];
      return items
        .map((it) => String((it ?? ({} as Record<string, unknown>)).text ?? (it ?? ({} as Record<string, unknown>)).name ?? ""))
        .filter(Boolean)
        .join("\n");
    }
    case "question":
    case "permission":
      return String(
        payload.text ?? payload.message ?? payload.question ?? payload.prompt ?? "",
      );
    case "subagent": {
      const raw = (payload.raw ?? {}) as Record<string, unknown>;
      const body =
        textFromUnknown(payload.result) ||
        textFromUnknown(raw.result) ||
        textFromUnknown(payload.prompt) ||
        textFromUnknown(raw.prompt);
      const title = String(payload.title ?? payload.description ?? raw.title ?? "").trim();
      return [title, body].filter(Boolean).join(" ");
    }
    case "error":
      return String(payload.message ?? payload.text ?? "");
    case "file":
      return [payload.name, payload.path].map((v) => String(v ?? "")).join(" ").trim();
    default:
      return "";
  }
}

export function estimateContextUsage(messages: MessageDto[]): ContextUsage {
  let chars = 0;
  for (const message of messages) {
    for (const part of message.parts) {
      chars += partContextText(part).length;
    }
  }
  return { chars, tokens: Math.max(0, Math.ceil(chars / CHARS_PER_TOKEN)) };
}

/**
 * Normalized fields of a subagent request/roster entry: prompt, result and a
 * meaningful title (explicit field or `### Heading` / `Label:` / task-result
 * id from the body).
 */
export function subagentFieldsFromRaw(raw: Record<string, unknown>): {
  prompt?: string;
  result?: string;
  title?: string;
  description?: string;
} {
  const args = (raw.rawInput ?? raw.input ?? raw.arguments) as Record<string, unknown> | undefined;
  const prompt =
    textFromUnknown(raw.prompt) ||
    textFromUnknown(args?.prompt) ||
    textFromUnknown((raw.arguments as Record<string, unknown> | undefined)?.prompt) ||
    textFromUnknown((raw.input as Record<string, unknown> | undefined)?.prompt);
  const result = textFromUnknown(raw.result) || textFromUnknown(raw.content);
  const fromArgs = String(args?.description ?? args?.title ?? args?.name ?? "").trim();
  const titled = String(raw.title ?? raw.description ?? raw.name ?? raw.label ?? "").trim();
  const fromBody =
    result.match(/^###\s+([^\n\[]+?)(?:\s*\[|$)/m)?.[1]?.trim() ||
    result.match(/^\s*Label:\s*(.+)$/m)?.[1]?.trim() ||
    result.match(/<task-result\b[^>]*\bid="([^"]+)"/i)?.[1]?.trim() ||
    "";
  // Prefer Task `description` over ACP placeholders like "Task: Subagent task" / "other".
  const niceTitle = [fromArgs, titled, fromBody].find(
    (v) => v && !isPlaceholderSubagentTitle(v),
  );
  return {
    ...(prompt ? { prompt } : {}),
    ...(result ? { result } : {}),
    ...(niceTitle ? { title: niceTitle, description: niceTitle } : {}),
  };
}

/** ACP/Cursor placeholders that must never be shown as a subagent card title. */
export function isPlaceholderSubagentTitle(title: string): boolean {
  const value = title.trim();
  if (!value) return true;
  return /^(tool|task|subagent|other|агент|субагент|task\s*:\s*subagent(\s+task)?)$/i.test(value);
}

/** MCP server connection defined in Settings → MCP. */
export type McpServerConfig = {
  /** Stable unique id. */
  id: string;
  name: string;
  enabled: boolean;
  /**
   * "local" — same-network HTTP endpoint (URL only);
   * "remote" — external HTTP endpoint with token/JSON;
   * "stdio" — agent-spawned process (command + args).
   */
  type: "local" | "remote" | "stdio";
  /** Endpoint URL (HTTP types). */
  url?: string;
  /** Bearer token for remote servers (legacy — prefer remoteConfig JSON). */
  token?: string;
  /** Skip TLS certificate verification (self-signed / internal CA endpoints). */
  insecureTls?: boolean;
  /** @deprecated Legacy HTTP headers — prefer remoteConfig JSON. */
  headers?: Array<{ name: string; value: string }>;
  /** Remote MCP: free-form JSON (headers, token, transport options). */
  remoteConfig?: string;
  /** Stdio MCP: executable the agent should spawn. */
  command?: string;
  /** Stdio MCP: argv after the command. */
  args?: string[];
  /** Stdio MCP: env vars passed through to ACP (`{ name, value }[]`). */
  env?: Array<{ name: string; value: string }>;
  /** Stdio MCP: env as a JSON object `{"KEY":"value"}` (UI draft; merged into `env`). */
  envConfig?: string;
};

/**
 * Per-folder MCP overrides, keyed by the folder's canonical cwd (see
 * `canonicalCwd`). A folder can switch individual servers on or off — a
 * server that is off globally included, so the global list stays the single
 * place a server is defined — and add servers that only exist for chats
 * opened in it.
 */
export type McpFolderConfig = {
  /**
   * Explicit per-server switch for this folder, keyed by server id (`true`
   * attaches it here even when it is off globally, `false` switches it off
   * here). An id that is absent inherits the server's own `enabled` flag, so
   * a later global change still reaches every folder that has no opinion.
   */
  overrides: Record<string, boolean>;
  /** Servers that exist only in this folder (merged after the global list). */
  servers: McpServerConfig[];
};

function legacyMcpHttpHeaders(server: McpServerConfig): Array<{ name: string; value: string }> {
  const out: Array<{ name: string; value: string }> = [];
  if (server.type === "remote" && server.token?.trim()) {
    out.push({ name: "Authorization", value: `Bearer ${server.token.trim()}` });
  }
  for (const row of server.headers ?? []) {
    const name = row.name?.trim();
    if (!name) continue;
    const value = row.value ?? "";
    const idx = out.findIndex((h) => h.name.toLowerCase() === name.toLowerCase());
    if (idx >= 0) out[idx] = { name, value };
    else out.push({ name, value });
  }
  return out;
}

/** Parsed remote MCP JSON merged with legacy token/headers fields. */
export function parseMcpRemoteConfig(server: McpServerConfig): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const raw = server.remoteConfig?.trim();
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        Object.assign(out, parsed as Record<string, unknown>);
      }
    } catch {
      /* invalid JSON — legacy fields still apply */
    }
  }
  const legacy = legacyMcpHttpHeaders(server);
  if (legacy.length) {
    const headers =
      out.headers && typeof out.headers === "object" && !Array.isArray(out.headers)
        ? { ...(out.headers as Record<string, string>) }
        : {};
    for (const row of legacy) headers[row.name] = row.value;
    out.headers = headers;
  }
  return out;
}

export function mcpHttpHeaders(server: McpServerConfig): Array<{ name: string; value: string }> {
  const config = parseMcpRemoteConfig(server);
  const headers = config.headers;
  if (headers && typeof headers === "object" && !Array.isArray(headers)) {
    return Object.entries(headers as Record<string, unknown>)
      .map(([name, value]) => ({ name, value: String(value ?? "") }))
      .filter((row) => row.name.trim());
  }
  return legacyMcpHttpHeaders(server);
}

/** Extra MCP fields (except url/name/type) passed through to the ACP agent. */
export function mcpRemoteExtras(server: McpServerConfig): Record<string, unknown> {
  const config = parseMcpRemoteConfig(server);
  const { headers: _headers, ...rest } = config;
  return rest;
}

/** Env vars for a stdio MCP server (`env` array wins over `envConfig` JSON). */
export function mcpStdioEnv(server: McpServerConfig): Array<{ name: string; value: string }> {
  if (server.env?.length) {
    return server.env
      .map((row) => ({ name: row.name?.trim() ?? "", value: String(row.value ?? "") }))
      .filter((row) => row.name);
  }
  const raw = server.envConfig?.trim();
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return parsed
        .map((row) => {
          if (!row || typeof row !== "object") return null;
          const name = String((row as { name?: unknown }).name ?? "").trim();
          if (!name) return null;
          return { name, value: String((row as { value?: unknown }).value ?? "") };
        })
        .filter((row): row is { name: string; value: string } => Boolean(row));
    }
    if (parsed && typeof parsed === "object") {
      return Object.entries(parsed as Record<string, unknown>)
        .map(([name, value]) => ({ name: name.trim(), value: String(value ?? "") }))
        .filter((row) => row.name);
    }
  } catch {
    /* invalid JSON — no extra env */
  }
  return [];
}

/**
 * True when a stdio MCP command cannot be resolved by the agent's own PATH
 * lookup. The ACP spec requires an absolute path, and OMP in particular spawns
 * client-supplied servers with `Bun.spawn` (no shell), so a bare `npx` /
 * `mcp-gitea` never launches. Slash/backslash paths are already resolvable.
 */
export function mcpCommandNeedsAbsolute(server: McpServerConfig): boolean {
  if (server.type !== "stdio") return false;
  const command = server.command?.trim() ?? "";
  if (!command) return false;
  return !/[\\/]/.test(command);
}

/**
 * How to launch a stdio MCP command. Windows needs a shell for the `.cmd`/`.bat`
 * shims npm installs (`spawn` answers EINVAL on them) and for a bare name it
 * must resolve through PATH; with `shell: true` the command line is handed to
 * `cmd.exe` verbatim, so every word needs its own quotes — an unquoted
 * `C:\Program Files\nodejs\mcp-gitea.cmd` becomes the command `C:\Program`
 * and the server never starts, even though the path is right.
 */
export function mcpStdioSpawn(
  command: string,
  args: string[] = [],
  platform: NodeJS.Platform = process.platform,
): { command: string; args: string[]; shell: boolean } {
  const trimmed = command.trim();
  const needsShell =
    platform === "win32" && (/[\\/]/.test(trimmed) ? /\.(cmd|bat)$/i.test(trimmed) : true);
  if (!needsShell) return { command: trimmed, args, shell: false };
  // Only what cmd.exe would otherwise split on needs quotes: `npx` stays as it
  // is, while a shim under "Program Files" keeps its path whole.
  const quote = (value: string) => (/[\s"&|<>^]/.test(value) ? `"${value}"` : value);
  return { command: quote(trimmed), args: args.map(quote), shell: true };
}

/** True when the server has the fields its transport needs (ignores `enabled`). */
export function isMcpServerConfigured(server: McpServerConfig): boolean {
  if (server.type === "stdio") return Boolean(server.command?.trim());
  return Boolean(server.url?.trim());
}

/** Globally enabled MCP server that can be attached to an agent session. */
export function isMcpServerAttached(server: McpServerConfig): boolean {
  return Boolean(server.enabled) && isMcpServerConfigured(server);
}

/** Human-readable endpoint for lists/tooltips: URL or `command args…`. */
export function mcpServerEndpoint(server: McpServerConfig): string {
  if (server.type === "stdio") {
    return [server.command?.trim(), ...(server.args ?? [])].filter(Boolean).join(" ");
  }
  return server.url?.trim() ?? "";
}

/** ACP `session/new|resume|load` mcpServers entry (stdio has no `type` field). */
export function toAcpMcpServer(server: McpServerConfig): Record<string, unknown> {
  if (server.type === "stdio") {
    return {
      name: server.name,
      command: server.command!.trim(),
      args: server.args ?? [],
      env: mcpStdioEnv(server),
    };
  }
  return {
    name: server.name,
    type: "http",
    url: server.url!.trim(),
    headers: mcpHttpHeaders(server),
    ...(server.insecureTls ? { insecureTls: true } : {}),
    ...mcpRemoteExtras(server),
  };
}

/** Stable fingerprint of the attached MCP list (restarts when this changes). */
export function mcpServersFingerprint(servers: McpServerConfig[] | undefined): string {
  return (servers ?? [])
    .filter(isMcpServerAttached)
    .map((s) => {
      if (s.type === "stdio") {
        return `${s.name}|stdio|${s.command!.trim()}|${(s.args ?? []).join("\t")}|${JSON.stringify(mcpStdioEnv(s))}`;
      }
      return `${s.name}|${s.type}|${s.url!.trim()}|${s.insecureTls ? "1" : "0"}|${JSON.stringify(parseMcpRemoteConfig(s))}`;
    })
    .sort()
    .join("\u0000");
}

/**
 * Canonical working-directory form: forward slashes, no trailing separator —
 * except a filesystem root, where the separator is the whole path. `E:\proj`
 * and `E:/proj/` are one folder, while `C:\` and `C:/` must stay roots: a
 * stripped drive root becomes the drive-relative `C:`, which harnesses reject
 * outright (OMP answers `session/new` with `-32603 Internal error`).
 */
export function canonicalCwd(cwd: string | null | undefined): string {
  const slashed = (cwd ?? "").trim().replace(/\\/g, "/");
  if (/^\/+$/.test(slashed)) return "/";
  const trimmed = slashed.replace(/\/+$/, "");
  return /^[a-zA-Z]:$/.test(trimmed) ? `${trimmed}/` : trimmed;
}

/** MCP override saved for a folder, or undefined when the folder has none. */
export function mcpFolderConfig(
  settings: { mcpFolderConfigs?: Record<string, McpFolderConfig> } | null | undefined,
  cwd: string | null | undefined,
): McpFolderConfig | undefined {
  const key = canonicalCwd(cwd);
  if (!key) return undefined;
  return settings?.mcpFolderConfigs?.[key];
}

/**
 * Attachment state of one MCP server inside a folder: the folder's explicit
 * switch wins, otherwise the server's own `enabled` flag (for a server found
 * in a folder MCP file: the file's own `enabled`).
 */
export function mcpServerInFolder(
  config: McpFolderConfig | undefined,
  server: McpServerConfig,
): boolean {
  return config?.overrides?.[server.id] ?? Boolean(server.enabled);
}

/**
 * Folder MCP files read for every chat by default, relative to the chat's own
 * cwd — the per-project conventions tools already write there. Configurable in
 * Settings → MCP; an empty list turns folder files off entirely.
 */
export const DEFAULT_MCP_PROJECT_FILES: readonly string[] = [
  ".omp/mcp.json",
  ".cursor/mcp.json",
  ".agents/mcp.json",
];

/**
 * Configured folder MCP files: trimmed, forward-slashed, de-duplicated.
 * Absolute paths and paths escaping the folder are dropped — the list may only
 * point inside the chat's own cwd. A non-array (absent setting) means defaults.
 */
export function normalizeMcpProjectFiles(files: unknown): string[] {
  if (!Array.isArray(files)) return [...DEFAULT_MCP_PROJECT_FILES];
  const out: string[] = [];
  for (const raw of files) {
    if (typeof raw !== "string") continue;
    const path = raw
      .trim()
      .replace(/\\/g, "/")
      .replace(/^\.\//, "")
      .replace(/\/{2,}/g, "/");
    if (!path || path.startsWith("/") || /^[a-z]:/i.test(path)) continue;
    if (path.split("/").some((seg) => seg === "..")) continue;
    if (!out.includes(path)) out.push(path);
  }
  return out;
}

/**
 * Folders the built-in agent scans for skills (a skill is a subfolder with a
 * `SKILL.md`), relative to the chat's own cwd; `~` names the server user's
 * home and absolute paths name other global collections. Configurable in
 * Settings → Built-in agent; an empty list turns skill discovery off.
 */
export const DEFAULT_BUILTIN_SKILL_PATHS: readonly string[] = [
  ".agents/skills",
  "~/.agents/skills",
];

/**
 * Configured skill folders: trimmed, forward-slashed, de-duplicated. `~`- and
 * absolute paths are kept — the list exists precisely to point at a global
 * collection such as `~/.agents/skills`. Relative paths may not escape the
 * chat's cwd; a non-array (absent setting) means the default.
 */
export function normalizeSkillPaths(paths: unknown): string[] {
  if (!Array.isArray(paths)) return [...DEFAULT_BUILTIN_SKILL_PATHS];
  const out: string[] = [];
  for (const raw of paths) {
    if (typeof raw !== "string") continue;
    const trimmed = raw
      .trim()
      .replace(/\\/g, "/")
      .replace(/^\.\//, "")
      .replace(/\/{2,}/g, "/")
      .replace(/\/+$/, "");
    if (!trimmed) continue;
    const global = trimmed === "~" || trimmed.startsWith("~/") || trimmed.startsWith("/") || /^[a-z]:/i.test(trimmed);
    if (!global && trimmed.split("/").some((seg) => seg === "..")) continue;
    if (!out.includes(trimmed)) out.push(trimmed);
  }
  return out;
}

/**
 * Files the built-in agent reads as the repository's own rules, by default —
 * relative to the chat's own cwd. `AGENTS.md` and the Cursor-compatible
 * `.cursor/rules` are what other tools already write there. Configurable in
 * Settings → Built-in agent; glob patterns (`*`, `**`) are allowed, and an
 * empty list turns project rules off.
 */
export const DEFAULT_BUILTIN_PROJECT_RULES: readonly string[] = [
  "AGENTS.md",
  ".cursorrules",
  ".cursor/rules/**/*.mdc",
];

/**
 * Ignore files the built-in agent's `glob` and `grep` honour, by default —
 * relative to the chat's own cwd. Both are written in the same gitignore
 * syntax, and a project that has both usually says different things in them:
 * `.gitignore` keeps build output out of the repository, `.cursorignore` keeps
 * it out of the agent's search. A later file decides over an earlier one.
 */
export const DEFAULT_IGNORE_FILES: readonly string[] = [".gitignore", ".cursorignore"];

/**
 * Configured ignore files: trimmed, forward-slashed, de-duplicated, relative to
 * the chat's cwd only (an ignore file describes its own tree). A non-array
 * (absent setting) means the defaults; an empty list turns them off.
 */
export function normalizeIgnoreFiles(files: unknown): string[] {
  if (!Array.isArray(files)) return [...DEFAULT_IGNORE_FILES];
  const out: string[] = [];
  for (const raw of files) {
    if (typeof raw !== "string") continue;
    const trimmed = raw
      .trim()
      .replace(/\\/g, "/")
      .replace(/^\.\//, "")
      .replace(/\/{2,}/g, "/");
    if (!trimmed || trimmed.startsWith("/") || /^[a-z]:/i.test(trimmed)) continue;
    if (trimmed.split("/").some((seg) => seg === "..")) continue;
    if (!out.includes(trimmed)) out.push(trimmed);
  }
  return out;
}

/**
 * Configured project-rule patterns: trimmed, forward-slashed, de-duplicated,
 * glob metacharacters kept. A `~`-rooted pattern names the user's own rules for
 * every project (home of the server user) — like the skill folders' paths;
 * absolute paths and paths escaping their root are dropped. A non-array (absent
 * setting) means the defaults.
 */
export function normalizeBuiltinProjectRules(patterns: unknown): string[] {
  if (!Array.isArray(patterns)) return [...DEFAULT_BUILTIN_PROJECT_RULES];
  const out: string[] = [];
  for (const raw of patterns) {
    if (typeof raw !== "string") continue;
    const trimmed = raw
      .trim()
      .replace(/\\/g, "/")
      .replace(/^\.\//, "")
      .replace(/\/{2,}/g, "/");
    if (!trimmed || trimmed.startsWith("/") || /^[a-z]:/i.test(trimmed)) continue;
    if (trimmed.split("/").some((seg) => seg === "..")) continue;
    if (!out.includes(trimmed)) out.push(trimmed);
  }
  return out;
}

/**
 * How a skill is offered to the built-in agent (Settings → Built-in agent):
 * `off` — the skill does not exist for the chat at all, `/name` included;
 * `hidden` — the system prompt never mentions it, while the `/` menu and a
 * typed `/name` still reach it; `listed` — the model is told the skill exists
 * and reads its SKILL.md when a task matches; `active` — the SKILL.md body
 * rides along in every turn, so the skill is in effect from the start. See
 * `builtinSkillModes`.
 */
export type SkillMode = "off" | "hidden" | "listed" | "active";

export const SKILL_MODES: readonly SkillMode[] = ["off", "hidden", "listed", "active"];

/** Mode of a skill nobody configured — what every skill did before the setting. */
export const DEFAULT_SKILL_MODE: SkillMode = "listed";

/**
 * Configured per-skill modes: names lower-cased (a skill name matches
 * case-insensitively) and only known modes kept, so a hand-edited settings file
 * cannot put a skill into a state the agent has no behavior for.
 */
export function normalizeSkillModes(modes: unknown): Record<string, SkillMode> {
  const out: Record<string, SkillMode> = {};
  if (!modes || typeof modes !== "object" || Array.isArray(modes)) return out;
  for (const [raw, mode] of Object.entries(modes as Record<string, unknown>)) {
    const name = raw.trim().toLowerCase();
    if (!name || !SKILL_MODES.includes(mode as SkillMode)) continue;
    out[name] = mode as SkillMode;
    if (Object.keys(out).length >= 100) break;
  }
  return out;
}

const MCP_VAR_RE = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g;

/**
 * `${VAR}` / `${VAR:-default}` expansion for values coming out of a folder MCP
 * file. Unresolved placeholders stay literal, and a variable set to an empty
 * string counts as unset (matching OMP's own non-empty rule).
 */
export function expandMcpVars(value: string, env: Record<string, string | undefined>): string {
  return value.replace(MCP_VAR_RE, (whole, name: string, fallback?: string) => {
    const found = env[name];
    if (found) return found;
    return fallback ?? whole;
  });
}

/** Folder MCP file parse result: ACP-ready servers plus human-readable problems. */
export type McpProjectFileResult = { servers: McpServerConfig[]; warnings: string[] };

/** One folder's discovered MCP servers, plus problems worth showing (API wire). */
export type ProjectMcpInfo = { servers: McpServerConfig[]; warnings: string[] };

/** String array from a JSON value, or undefined when the shape is wrong. */
function mcpStringArray(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw.filter((v): v is string => typeof v === "string");
}

/** `{ name: value }` map from a JSON value as string rows (env / headers). */
function mcpNameValueRows(raw: unknown): Array<{ name: string; value: string }> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const rows: Array<{ name: string; value: string }> = [];
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!name.trim()) continue;
    if (typeof value === "object" && value !== null) continue;
    rows.push({ name, value: String(value ?? "") });
  }
  return rows.length ? rows : undefined;
}

/**
 * Parse one folder MCP file — the `{ "mcpServers": { name: … } }` convention
 * shared by OMP, Cursor and Claude Code. `${VAR}` placeholders are expanded
 * here (the ACP agent receives literal values), and ids are
 * `file:<path>:<name>` so a chat or its folder can switch a discovered server
 * off exactly like an app-configured one.
 */
export function parseMcpProjectFile(
  text: string,
  relPath: string,
  env: Record<string, string | undefined> = {},
): McpProjectFileResult {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    return { servers: [], warnings: [`${relPath}: invalid JSON`] };
  }
  if (!root || typeof root !== "object" || Array.isArray(root)) {
    return { servers: [], warnings: [`${relPath}: not a JSON object`] };
  }
  if (!("mcpServers" in root) || !root.mcpServers) {
    return { servers: [], warnings: [`${relPath}: missing "mcpServers" object`] };
  }
  const map = root.mcpServers;
  if (typeof map !== "object" || Array.isArray(map)) {
    return { servers: [], warnings: [`${relPath}: missing "mcpServers" object`] };
  }
  const ex = (value: string) => expandMcpVars(value, env);
  const servers: McpServerConfig[] = [];
  const warnings: string[] = [];
  for (const [name, raw] of Object.entries(map)) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      warnings.push(`${relPath}: server "${name}" is not an object`);
      continue;
    }
    const id = `file:${relPath}:${name}`;
    const enabled = !("enabled" in raw) || raw.enabled !== false;
    const command =
      "command" in raw && typeof raw.command === "string" ? ex(raw.command.trim()) : "";
    const url = "url" in raw && typeof raw.url === "string" ? ex(raw.url.trim()) : "";
    if (command && url) {
      warnings.push(`${relPath}: server "${name}" sets both "command" and "url"`);
      continue;
    }
    if (command) {
      servers.push({
        id,
        name,
        enabled,
        type: "stdio",
        command,
        args: "args" in raw ? mcpStringArray(raw.args)?.map(ex) : undefined,
        env:
          "env" in raw
            ? mcpNameValueRows(raw.env)?.map((row) => ({ name: row.name, value: ex(row.value) }))
            : undefined,
      });
      continue;
    }
    if (url) {
      const headers =
        "headers" in raw
          ? mcpNameValueRows(raw.headers)?.map((row) => ({
              name: row.name,
              value: ex(row.value),
            }))
          : undefined;
      if ("type" in raw && raw.type === "sse") {
        warnings.push(`${relPath}: server "${name}": sse is sent as http`);
      }
      servers.push({
        id,
        name,
        enabled,
        type: "remote",
        url,
        remoteConfig: headers?.length
          ? JSON.stringify({
              headers: Object.fromEntries(headers.map((row) => [row.name, row.value])),
            })
          : undefined,
      });
      continue;
    }
    warnings.push(`${relPath}: server "${name}" has neither "command" nor "url"`);
  }
  return { servers, warnings };
}

/**
 * MCP servers a chat actually gets: servers the app configures (minus the ones
 * its folder switched off, plus the ones its folder switched on — a folder may
 * attach a server that is off globally), then the folder's own servers, then
 * servers found in the folder's own MCP files, minus the ids the chat itself
 * disabled. Folder-specific servers are ordinary ids, so a chat can disable one
 * exactly like a global server. The servers acpio provides itself
 * ({@link builtinMcpServers}) ride the same switches and come last.
 */
export function effectiveMcpServers(
  settings: AppSettings,
  disabledIds: string[] | null | undefined,
  cwd?: string | null,
  projectServers: McpServerConfig[] = [],
  /** Servers plugins contribute; they ride the same switches as the built-in ones. */
  pluginServers: McpServerConfig[] = [],
): McpServerConfig[] {
  return resolveMcpServers(settings, disabledIds, cwd, projectServers, pluginServers).servers;
}

/** Where an MCP server in a chat's effective list came from. */
export type McpServerSource = "app" | "folder" | "folder-file" | "builtin" | "plugin";

/** Why a configured MCP server was left out of a chat's effective list. */
export type McpServerSkipReason =
  | "not-configured"
  | "disabled-globally"
  | "off-in-folder"
  | "disabled-in-chat"
  | "name-shadowed";

/** One server's fate for one chat, for the deep-log diagnostics. */
export type McpServerDecision = {
  id: string;
  name: string;
  type: McpServerConfig["type"];
  source: McpServerSource;
  /** True when the server is part of the chat's list handed to the agent. */
  attached: boolean;
  /** Set only when `attached` is false. */
  reason?: McpServerSkipReason;
};

export type McpServersResolution = {
  servers: McpServerConfig[];
  decisions: McpServerDecision[];
};

/**
 * {@link effectiveMcpServers} plus the reason every other configured server
 * was dropped (off globally, off in the folder, switched off for this chat, or
 * shadowed by an app-configured server of the same name). The UI keeps listing
 * a server that never reaches the session, so the deep log needs to say why.
 */
export function resolveMcpServers(
  settings: AppSettings,
  disabledIds: string[] | null | undefined,
  cwd?: string | null,
  projectServers: McpServerConfig[] = [],
  /** Servers plugins contribute; they ride the same switches as the built-in ones. */
  pluginServers: McpServerConfig[] = [],
): McpServersResolution {
  const folder = mcpFolderConfig(settings, cwd);
  const disabledInChat = new Set(disabledIds ?? []);
  const out: McpServerConfig[] = [];
  const decisions: McpServerDecision[] = [];

  const take = (s: McpServerConfig, source: McpServerSource) => {
    out.push(s);
    decisions.push({ id: s.id, name: s.name, type: s.type, source, attached: true });
  };
  const drop = (s: McpServerConfig, source: McpServerSource, reason: McpServerSkipReason) => {
    decisions.push({ id: s.id, name: s.name, type: s.type, source, attached: false, reason });
  };
  /** Why the switches leave this server off — mirrors the checks below. */
  const offReason = (
    s: McpServerConfig,
    source: McpServerSource,
  ): McpServerSkipReason => {
    if (!isMcpServerConfigured(s)) return "not-configured";
    if (disabledInChat.has(s.id)) return "disabled-in-chat";
    if (source !== "folder" && source !== "folder-file") {
      return folder?.overrides?.[s.id] === false ? "off-in-folder" : "disabled-globally";
    }
    return "off-in-folder";
  };

  for (const s of settings.mcpServers ?? []) {
    if (isMcpServerConfigured(s) && mcpServerInFolder(folder, s) && !disabledInChat.has(s.id)) {
      take(s, "app");
    } else {
      drop(s, "app", offReason(s, "app"));
    }
  }
  for (const s of folder?.servers ?? []) {
    if (isMcpServerAttached(s) && !disabledInChat.has(s.id)) take(s, "folder");
    else drop(s, "folder", offReason(s, "folder"));
  }
  // Folder files come last and never shadow a server configured in the app
  // (whether that one is attached or not): the attached list must not carry
  // two entries with the same ACP server name.
  const names = new Set(
    [...(settings.mcpServers ?? []), ...(folder?.servers ?? [])]
      .filter(isMcpServerConfigured)
      .map((s) => s.name),
  );
  for (const s of projectServers) {
    if (!isMcpServerConfigured(s)) drop(s, "folder-file", "not-configured");
    else if (disabledInChat.has(s.id)) drop(s, "folder-file", "disabled-in-chat");
    else if (!mcpServerInFolder(folder, s)) drop(s, "folder-file", "off-in-folder");
    else if (names.has(s.name)) drop(s, "folder-file", "name-shadowed");
    else {
      names.add(s.name);
      take(s, "folder-file");
    }
  }
  for (const s of builtinMcpServers(settings)) {
    if (mcpServerInFolder(folder, s) && !disabledInChat.has(s.id)) take(s, "builtin");
    else drop(s, "builtin", offReason(s, "builtin"));
  }
  for (const s of pluginServers) {
    if (mcpServerInFolder(folder, s) && !disabledInChat.has(s.id)) take(s, "plugin");
    else drop(s, "plugin", offReason(s, "plugin"));
  }
  return { servers: out, decisions };
}

export type Theme = "light" | "dark";
export type AppLocale = "ru" | "en";
export type PermissionPolicy = "prompt" | "allowlist" | "always";

/** Message action buttons under each message; fixed display order. */
export type ChatActionId =
  | "copy"
  | "edit"
  | "like"
  | "dislike"
  | "share"
  | "regenerate"
  | "readAloud";

/** Chips shown in the composer bar above the input. */
export type ChatMetaChipId =
  | "promptMode"
  | "folder"
  | "board"
  | "gitBranch"
  | "gitChanges"
  | "mcp"
  | "context"
  | "console"
  | "bgJobs";

/** Optional controls in the chat tree. Core actions (new chat, folder add)
 *  are always visible and cannot be hidden. */
export type ChatToolbarStyle = "classic" | "minimal";

/** Where the chat & message search opener lives: the chat tree (default) or the app header. */
export type ChatSearchPlacement = "tree" | "header";

/** How an empty board group invites a new task: a card-shaped placeholder,
 *  a quiet slim row, or nothing (the group's "+" still adds). */
export type BoardAddCardStyle = "card" | "compact" | "hidden";

/** Folder chip: how an over-long path shortens once the chip is compressed. */
export type ChatCwdTruncate = "middle" | "end";

/** Changes chip: what the chip shows next to its icon. */
export type ChatChangesMetrics = "none" | "lines" | "files" | "linesAndFiles";

/** Context chip: absolute token usage or the share of the context window. */
export type ChatContextFormat = "usage" | "percent";

/**
 * Per-chip options for the composer meta row. Each chip is configured on its
 * own: whether it may shrink when the row runs out of room, and what it shows.
 * A chip that cannot shrink (compress off, or already at its smallest) is the
 * one that moves into the "…" menu.
 */
export interface ChatChipOptions {
  folder: {
    /** Shrink the path instead of dropping the chip into the "…" menu. */
    compress: boolean;
    /** "middle" keeps the head and tail of the path, "end" only the tail. */
    truncate: ChatCwdTruncate;
  };
  gitBranch: { compress: boolean };
  gitChanges: {
    compress: boolean;
    /** "-" … "+" line counts, the changed-file count, both, or nothing. */
    metrics: ChatChangesMetrics;
  };
  context: { format: ChatContextFormat };
}

export const DEFAULT_CHAT_CHIP_OPTIONS: ChatChipOptions = {
  folder: { compress: true, truncate: "middle" },
  gitBranch: { compress: true },
  gitChanges: { compress: true, metrics: "linesAndFiles" },
  context: { format: "usage" },
};

export type ChatTreeElementId = "pin" | "archive" | "more";

/** Commands shown inside the session "⋯" context menu in the tree.
 *  Pin/archive live on the row buttons and are configured separately. */
export type ChatTreeMenuId = "rename" | "move" | "export" | "share" | "delete";

/** Icons in the app header bar (language, install, theme). */
export type ChatHeaderIconId = "lang" | "install" | "theme";

/** Optional buttons in the composer bar. The input and send button are
 *  always visible. */
export type ChatComposerButtonId = "attach" | "mic" | "model" | "mode";

/** Where the composer's attach button looks for a file by default.
 *  "device" — the browser's device (uploaded into the session folder);
 *  "server" — the filesystem of the machine running the server. */
export type AttachSource = "device" | "server";

export type MessagePartType =
  | "text"
  | "thought"
  | "tool_call"
  | "plan"
  | "todo"
  | "subagent"
  | "permission"
  | "question"
  | "error"
  | "status"
  | "file"
  | "compaction"
  /**
   * A request whose head moved between two calls: the provider's prompt cache
   * stops at the first differing message, so the tail was paid in full.
   * Payload: `{ messages, prevMessages, prefixSame, systemChanged?, toolsChanged?, logMode? }`.
   */
  | "context_drift"
  /** A settled background job, written into the turn that took its note. */
  | "note"
  /**
   * The chat's model or one of its config options was switched. Own message,
   * role `system`: the row stands between the turns it separates and belongs
   * to neither of them.
   */
  | "notice";

export type SessionStatus = "idle" | "running" | "waiting" | "error" | "closed";

/** Kanban board workspace: own folders, own tasks, isolated from the chat tree. */
export interface BoardDto {
  id: string;
  name: string;
  /** Folder paths (projects) in display order — doubles as the Todo group order. */
  folders: string[];
  /** Tags (short notes) of the board's folders, keyed by canonical cwd. */
  folderTags: Record<string, string>;
  /**
   * Folders whose tasks are started one after another, keyed by canonical cwd.
   * A folder waits for its running task to stop before starting the next Todo
   * card, so its tasks run top to bottom on their own. Only switched-on folders
   * appear, so the map stays sparse.
   */
  folderAutoRun: Record<string, boolean>;
  /**
   * Folders whose Wait prompts join the folder's queue, keyed by canonical
   * cwd: a prompt typed into a Wait card waits until the folder's running task
   * finishes instead of starting beside it. Only switched-on folders appear.
   */
  folderWaitQueue: Record<string, boolean>;
  /**
   * The board's columns in display order. The four stage homes are always
   * there — a board carrying none (a row from before columns existed, or one
   * read before its seeding) falls back to `defaultBoardColumns()`.
   */
  columns: BoardColumnDto[];
  sortOrder: number;
  createdAt: string;
}

/** The lifecycle stage a board task is in. A fact of the session row, never stored. */
export type BoardColumn = "todo" | "progress" | "wait" | "done";

/**
 * Map a board task to its lifecycle stage. Derivation, in order:
 *  - doneAt set               → done   (user closed the task)
 *  - running                  → progress (agent turn is live)
 *  - waiting | error | closed → wait   (needs the user's attention)
 *  - idle, no startedAt       → todo   (created, work never started)
 *  - idle, startedAt          → wait   (turn finished, awaiting the user)
 */
export function boardColumn(s: {
  status: SessionStatus;
  startedAt: string | null;
  doneAt: string | null;
}): BoardColumn {
  if (s.doneAt) return "done";
  if (s.status === "running") return "progress";
  if (s.status !== "idle") return "wait";
  return s.startedAt ? "wait" : "todo";
}

/**
 * What a column is:
 *  - `stage` — the home of one lifecycle stage: the stage puts cards here;
 *  - `manual` — a lane outside the lifecycle: only the reader puts cards here.
 *
 * There is no third kind. A column never claims cards by a condition of its
 * own: two sources of placement (a rule and a stage) left the Wait home
 * half-empty with no way to say which one decided, so a lane is a place a hand
 * makes and the lifecycle owns everything else.
 */
export type BoardColumnKind = "stage" | "manual";

/** How a column orders its cards. `manual` is the persisted `sortOrder`. */
export type BoardColumnSortMode = "manual" | "created" | "updated" | "done";

/** One column of a board: a stage home, or a lane of the reader's own. */
export interface BoardColumnDto {
  /** Stable token, unique per board: the four homes are `todo|progress|wait|done`,
   *  a column the reader added is `col-…`. A task's placement stores this id. */
  id: string;
  /** Shown title; empty for a home (its name comes from i18n, `chat.colTodo`…). */
  title: string;
  /** The column's own colour as `#rrggbb`; empty = the theme's look. */
  color: string;
  kind: BoardColumnKind;
  /** The lifecycle stage this home stands for (`null` for a lane of the reader's). */
  anchor: BoardColumn | null;
  /** `true` for the one column per stage the lifecycle puts cards in — undeletable. */
  home: boolean;
  sortOrder: number;
  sortMode: BoardColumnSortMode;
  /** Whether a card here offers the inline "next prompt" entry. */
  acceptsPrompt: boolean;
  /**
   * The column's own instructions («проведи ревью, найди замечания, отчёт в
   * чат»): added to the **first** turn of a card standing in the column, as a
   * note the agent reads after the reader's own words — once, not on every
   * follow-up. Empty = the column adds nothing.
   */
  instructions: string;
  /**
   * Whether the column holds the cards the reader put in it: a begun turn does
   * not take them back to the lifecycle. `true` for a lane the reader adds — a
   * hand placement is a decision, not a step of the lifecycle («Блок»,
   * «Отложенные», «На ревью») — and switchable per column, so a lane that is
   * only a step back into the workflow can hand its cards over on a turn.
   */
  keepOnRun: boolean;
  /**
   * Whether new tasks are written in this lane, the way Todo writes them in
   * its project groups: the lane offers the "+" and the add-task placeholder,
   * and the task it creates stands in the lane. Off by default — a lane holds
   * what the reader parked in it until the reader says work starts here. A
   * stage home never carries it: Todo's form belongs to its project groups.
   */
  acceptsNewTasks: boolean;
}

/** The one column per stage, in the order the spec's four lanes read in. */
export const BOARD_STAGE_COLUMNS: readonly BoardColumn[] = [
  "todo",
  "progress",
  "wait",
  "done",
];

/** Ceiling on a column's own instructions — a lane's note, not an essay. */
export const BOARD_COLUMN_INSTRUCTIONS_MAX = 2000;

/**
 * The four stage homes every board starts with — exactly the columns a board
 * had before they could be edited: Todo groups by project and is arranged by
 * hand, Wait is a log ordered by the moment a turn ended, Done by the moment
 * the task was closed, and both logs take the next prompt on the card.
 */
export function defaultBoardColumns(): BoardColumnDto[] {
  return [
    {
      id: "todo",
      title: "",
      color: "",
      kind: "stage",
      anchor: "todo",
      home: true,
      sortOrder: 0,
      sortMode: "manual",
      acceptsPrompt: false,
      instructions: "",
      keepOnRun: false,
      acceptsNewTasks: false,
    },
    {
      id: "progress",
      title: "",
      color: "",
      kind: "stage",
      anchor: "progress",
      home: true,
      sortOrder: 1,
      sortMode: "manual",
      acceptsPrompt: false,
      instructions: "",
      keepOnRun: false,
      acceptsNewTasks: false,
    },
    {
      id: "wait",
      title: "",
      color: "",
      kind: "stage",
      anchor: "wait",
      home: true,
      sortOrder: 2,
      sortMode: "updated",
      acceptsPrompt: true,
      instructions: "",
      keepOnRun: false,
      acceptsNewTasks: false,
    },
    {
      id: "done",
      title: "",
      color: "",
      kind: "stage",
      anchor: "done",
      home: true,
      sortOrder: 3,
      sortMode: "done",
      acceptsPrompt: true,
      instructions: "",
      keepOnRun: false,
      acceptsNewTasks: false,
    },
  ];
}

/** The facts a card's column is resolved from: its lifecycle row plus a placement. */
export type BoardTaskPlacement = {
  status: SessionStatus;
  startedAt: string | null;
  doneAt: string | null;
  cwd?: string | null;
  /** The column the reader put the card in; `null`/absent = follow the rules. */
  boardColumnId?: string | null;
};

/** Columns in display order, defaulting to the four homes for a board without any. */
export function boardColumnsInOrder(
  columns: readonly BoardColumnDto[] | null | undefined,
): BoardColumnDto[] {
  const list = columns && columns.length ? [...columns] : defaultBoardColumns();
  return list.sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
}

/** Whether a column is the home of this stage (only homes carry one). */
export function boardColumnHome(
  columns: readonly BoardColumnDto[],
  stage: BoardColumn,
): BoardColumnDto | undefined {
  return columns.find((c) => c.home && c.anchor === stage);
}

/**
 * The column a board card stands in. Resolution, in order:
 *  1. a placement the reader made, while that column still exists;
 *  2. the home of the card's lifecycle stage — so a card is never left without
 *     a column, however the board is configured.
 */
export function boardColumnOf(
  task: BoardTaskPlacement,
  columns: readonly BoardColumnDto[] | null | undefined,
): string {
  const order = boardColumnsInOrder(columns);
  const held = task.boardColumnId ? order.find((c) => c.id === task.boardColumnId) : undefined;
  if (held) return held.id;
  return boardColumnHome(order, boardColumn(task))?.id ?? order[0]!.id;
}

/**
 * The order a column shows its cards in. `manual` is the persisted `sortOrder`
 * (what the arrows and the drag write); the rest are logs — newest first by
 * the stamp the column is about — so a card does not need arranging by hand.
 */
export function compareBoardTasks(
  mode: BoardColumnSortMode,
): (
  a: { sortOrder: number; createdAt: string; updatedAt: string; doneAt: string | null },
  b: { sortOrder: number; createdAt: string; updatedAt: string; doneAt: string | null },
) => number {
  if (mode === "done") return (a, b) => (b.doneAt ?? "").localeCompare(a.doneAt ?? "");
  if (mode === "updated") return (a, b) => b.updatedAt.localeCompare(a.updatedAt);
  if (mode === "created") return (a, b) => b.createdAt.localeCompare(a.createdAt);
  return (a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt);
}

/** Windows shell for the in-app session terminal. */
export type TerminalShell = "cmd" | "powershell";

/**
 * One model the built-in agent can talk to (Settings → Built-in agent).
 * The agent needs no catalog service, so the list is plain settings data.
 */
export interface BuiltinModelConfig {
  /** Provider wire id sent to the endpoint (e.g. `gpt-5.2`, `qwen3-coder`). */
  id: string;
  /** Label shown in the model picker. */
  label: string;
  /** Context window in tokens — drives the context chip and history pruning. */
  contextWindow: number;
  /**
   * Whether the model is offered in pickers. Absent = enabled (rows written
   * before this flag existed). Disabled rows are kept so their label/window
   * edits and hand-added models survive a re-fetch of the catalog.
   */
  enabled?: boolean;
  /**
   * Whether the user typed the window themselves. A window the sources
   * reported (endpoint, model registry) is refreshed on re-fetch; a typed one
   * is an override and survives.
   */
  contextWindowEdited?: boolean;
  /**
   * Reasoning-effort values the model registry knows for this model
   * (`reasoning_options` of type `effort`). Nobody types these: the catalog
   * fetch writes them, so the row is a snapshot of the registry rather than
   * an override — and an unknown list (registry unreachable) leaves it as is.
   */
  efforts?: string[];
}

/**
 * A model the built-in agent's endpoint advertises over `GET /models`.
 * `label`/`contextWindow` stay undefined when the API does not report them.
 */
export interface DiscoveredBuiltinModel {
  id: string;
  label?: string;
  contextWindow?: number;
  /** Effort values the model registry states for this model (see {@link BuiltinModelConfig.efforts}). */
  efforts?: string[];
}

/** Cap on effort values kept per model row (protects settings size). */
const BUILTIN_MAX_EFFORTS = 12;
const BUILTIN_MAX_EFFORT_LENGTH = 32;

/** Heal a list of effort values: non-strings dropped, duplicates and blanks gone. */
export function normalizeEffortValues(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const value of raw.slice(0, BUILTIN_MAX_EFFORTS)) {
    const text = typeof value === "string" ? value.trim().slice(0, BUILTIN_MAX_EFFORT_LENGTH) : "";
    if (text && !out.includes(text)) out.push(text);
  }
  return out;
}

/** Context window assumed for a model row that does not state one. */
export const BUILTIN_FALLBACK_CONTEXT_WINDOW = 128_000;
const BUILTIN_MAX_CONTEXT_WINDOW = 10_000_000;

/**
 * Heal one provider's model rows: blank/duplicate ids dropped, labels and
 * context windows sane. Switched-off rows are kept — their edits, their
 * hand-added ids and a chat pinned to them must still resolve a window.
 */
export function normalizeBuiltinModelRows(rows: unknown): BuiltinModelConfig[] {
  const out: BuiltinModelConfig[] = [];
  if (!Array.isArray(rows)) return out;
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    const id = String(r.id ?? "").trim().slice(0, 200);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const raw = Math.round(Number(r.contextWindow) || 0);
    const window =
      raw > 0 ? Math.min(raw, BUILTIN_MAX_CONTEXT_WINDOW) : BUILTIN_FALLBACK_CONTEXT_WINDOW;
    const efforts = normalizeEffortValues(r.efforts);
    out.push({
      id,
      label: String(r.label ?? "").trim().slice(0, 120) || id,
      contextWindow: window,
      ...(r.enabled === false ? { enabled: false as const } : {}),
      ...(r.contextWindowEdited === true ? { contextWindowEdited: true as const } : {}),
      ...(efforts.length ? { efforts } : {}),
    });
  }
  return out;
}

/**
 * One extra HTTP header the built-in agent sends with every request to a
 * provider (Settings → Built-in agent). A value may carry the `{{sessionId}}`
 * placeholder — replaced with the ACP session id at request time.
 */
export interface BuiltinHeaderConfig {
  name: string;
  value: string;
}

/** Cap on header rows kept per provider (protects settings size). */
const BUILTIN_MAX_HEADERS = 50;

/**
 * Heal one provider's header rows: nameless rows dropped, lengths capped. A
 * row with a name but an empty value is kept — some endpoints key on presence.
 */
export function normalizeBuiltinHeaderRows(rows: unknown): BuiltinHeaderConfig[] {
  const out: BuiltinHeaderConfig[] = [];
  if (!Array.isArray(rows)) return out;
  for (const row of rows.slice(0, BUILTIN_MAX_HEADERS)) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    const name = String(r.name ?? "").trim().slice(0, 200);
    if (!name) continue;
    out.push({ name, value: String(r.value ?? "").slice(0, 2000) });
  }
  return out;
}

/**
 * A provider's extra headers as a flat map ready for `fetch` and the OpenAI
 * SDK. `{{sessionId}}` in a value becomes the given session id; called without
 * one (the /models probe, where no session exists), rows carrying the
 * placeholder are dropped — half a session id helps no endpoint.
 */
export function builtinProviderHeaders(
  headers: readonly BuiltinHeaderConfig[] | undefined,
  sessionId?: string,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const row of headers ?? []) {
    if (sessionId === undefined && row.value.includes("{{sessionId}}")) continue;
    out[row.name] = row.value.replaceAll("{{sessionId}}", sessionId ?? "");
  }
  return out;
}

/**
 * One OpenAI-compatible endpoint the built-in agent may talk to (Settings →
 * Built-in agent): its own URL, key and model list. Several providers may
 * coexist — a model is addressed as `<provider id>::<model id>` so the same
 * wire id offered by two endpoints stays selectable on both.
 */
export interface BuiltinProviderConfig {
  /** Stable machine id (never shown) — the prefix of composite model values. */
  id: string;
  /** Display name shown next to model labels in pickers. */
  name: string;
  /** Base URL of an OpenAI-compatible API; empty = provider switched off. */
  url: string;
  /**
   * The keys this provider may be called with, in the order they are used
   * (Settings → Built-in agent → Providers). Sent as a Bearer token; empty = no
   * key, which is what a local endpoint needs.
   */
  apiKeys: string[];
  /**
   * How the list above is spent: every mode picks one key per chat and keeps it,
   * because the provider caches a prompt per key. `"rotate"` (the default)
   * spreads chats over the list, `"smart"` starts each chat on the key with the
   * least spent quota, `"exhausted"` keeps one until the endpoint says it is
   * spent. A key that cannot pay hands that chat to the next one.
   */
  apiKeyMode?: BuiltinKeyMode;
  /**
   * The single key rows were written with before the list existed — read-only.
   * Healing folds it into {@link apiKeys}, and a provider a plugin ships carries
   * its one key here; nothing writes it back (see `builtinProviderKeys`).
   */
  apiKey?: string;
  /**
   * Whether this provider's models are offered in pickers. Absent = enabled
   * (rows written before this flag existed). A switched-off provider keeps its
   * endpoint, key and model list, so turning it back on restores everything.
   */
  enabled?: boolean;
  /** Models this provider exposes in the agent's picker. */
  models: BuiltinModelConfig[];
  /** Extra HTTP headers sent with every request to this provider. */
  headers?: BuiltinHeaderConfig[];
  /**
   * Extra JSON merged into every request body this provider's models send
   * (Settings → Built-in agent). The OpenAI-compatible schema has no field for
   * provider-specific knobs, so this is the door for them: MiMo takes
   * `{"thinking":{"type":"disabled"}}` to stop reasoning, OpenAI takes
   * `{"reasoning_effort":"low"}`, and so on. Empty or unparsable = no change.
   */
  body?: string;
  /**
   * Set on a row a plugin ships (Settings → Built-in agent): the endpoint and
   * the model list come from the plugin, only the key is the user's half
   * ({@link AppSettings.pluginProviders}). Such a row is never stored — it is
   * merged in on read and stripped on write.
   */
  pluginId?: string;
  /** Where the user gets a key for a plugin's provider. */
  apiKeyHint?: string;
  /**
   * The vendor this endpoint is (Settings → Built-in agent → Providers).
   * A known kind is what makes the spend row possible: each one reports its
   * current balance or quota through its own API, while `"other"` — and an
   * absent field — is an endpoint we know nothing about, so no row is offered.
   */
  kind?: BuiltinProviderKind;
}

/**
 * What a provider does with several keys (Settings → Built-in agent →
 * Providers). All three choose per **chat**, not per request: a provider caches
 * a prompt under the key it was sent with, so a key that moves between two
 * steps of a turn pays for the whole prefix again. `"rotate"` spreads chats
 * over the list, so a set of keys behaves as one bigger quota; `"smart"`
 * starts each chat on the key whose quota is least spent, as the vendor reports
 * it; `"exhausted"` keeps one key — the cached prefix, the bill, the raise all
 * stay in one place — and moves on only when the endpoint answers that the key
 * is out. In every mode a key whose quota is at 100 % gets no requests at all,
 * and a chat holding such a key picks another one.
 */
export type BuiltinKeyMode = "rotate" | "exhausted" | "smart";

export const BUILTIN_KEY_MODES: readonly BuiltinKeyMode[] = ["rotate", "exhausted", "smart"];

/** Absent `apiKeyMode` means rotate: a list of keys is there to be spread. */
export const BUILTIN_KEY_MODE_DEFAULT: BuiltinKeyMode = "rotate";

/**
 * The vendors a provider row can name (Settings → Built-in agent →
 * Providers). Only a known kind can show the spend row — it is the one that
 * says which API to ask for the current balance or quota. `"other"` is every
 * OpenAI-compatible endpoint we know nothing about; it is the default.
 */
export type BuiltinProviderKind = "opencode" | "deepseek" | "openrouter" | "moonshot" | "other";

export const BUILTIN_PROVIDER_KINDS: readonly BuiltinProviderKind[] = [
  "opencode",
  "deepseek",
  "openrouter",
  "moonshot",
  "other",
];

/** Absent `kind` means other: a plain OpenAI-compatible endpoint. */
export const BUILTIN_PROVIDER_KIND_DEFAULT: BuiltinProviderKind = "other";

/**
 * The header OpenCode's endpoints ask for: the session the request belongs to.
 * Sent as is elsewhere, so the chat id goes in at request time.
 */
const OPENCODE_SESSION_HEADERS: readonly BuiltinHeaderConfig[] = [
  { name: "x-opencode-session", value: "{{sessionId}}" },
];

/**
 * What the add-provider picker offers and what a new row starts as: the vendor
 * name it is stored under, the endpoint its models and limits live behind, and
 * the extra headers and body the endpoint asks for. Keys and models stay the
 * user's to fill.
 */
export interface BuiltinProviderPreset {
  /**
   * Stable choice id — the kind, plus the plan for a vendor that bills in two
   * (OpenCode's Go subscription and its plain pay-as-you-go base are the same
   * vendor: one kind, two endpoints).
   */
  id: string;
  kind: BuiltinProviderKind;
  /** Name a provider of this choice starts with (`""` for other: the user names it). */
  name: string;
  /** Endpoint a provider of this choice starts with (`""` for other). */
  url: string;
  /** Extra headers the endpoint asks for; absent = none. */
  headers?: readonly BuiltinHeaderConfig[];
  /** Extra request-body JSON the endpoint understands; absent = none. */
  body?: string;
}

export const BUILTIN_PROVIDER_PRESETS: readonly BuiltinProviderPreset[] = [
  // OpenCode bills in two. The Go subscription metres rolling/weekly/monthly
  // windows and serves them off the go/ base; the plain Zen base is
  // pay-as-you-go, and the limits API is the same one.
  {
    id: "opencode-go",
    kind: "opencode",
    name: "OpenCode Go",
    url: "https://opencode.ai/zen/go/v1",
    headers: OPENCODE_SESSION_HEADERS,
  },
  {
    id: "opencode-zen",
    kind: "opencode",
    name: "OpenCode Zen",
    url: "https://opencode.ai/zen/v1",
    headers: OPENCODE_SESSION_HEADERS,
  },
  { id: "deepseek", kind: "deepseek", name: "DeepSeek", url: "https://api.deepseek.com/v1" },
  {
    id: "openrouter",
    kind: "openrouter",
    name: "OpenRouter",
    url: "https://openrouter.ai/api/v1",
  },
  { id: "moonshot", kind: "moonshot", name: "Moonshot", url: "https://api.moonshot.ai/v1" },
  { id: "other", kind: "other", name: "", url: "" },
];

/**
 * The template a kind stands for (Settings → Built-in agent → Providers): what
 * choosing that vendor fills in — the endpoint, the headers it asks for and the
 * body it understands. `null` for `"other"`, which is an endpoint we know
 * nothing about, so every field stays the user's to type.
 *
 * The first choice of the vendor is the one applied (OpenCode's Go plan for
 * OpenCode): a plan is a row's own business, the vendor is what the kind names.
 */
export function builtinProviderTemplate(kind: unknown): BuiltinProviderPreset | null {
  const vendor = normalizeBuiltinProviderKind(kind);
  if (vendor === BUILTIN_PROVIDER_KIND_DEFAULT) return null;
  return BUILTIN_PROVIDER_PRESETS.find((preset) => preset.kind === vendor) ?? null;
}

/**
 * What the kind picker of an existing row names each vendor. Brand names, so
 * they read the same in both locales; `"other"` is the one the UI translates.
 */
export const BUILTIN_PROVIDER_KIND_NAMES: Record<BuiltinProviderKind, string> = {
  opencode: "OpenCode",
  deepseek: "DeepSeek",
  openrouter: "OpenRouter",
  moonshot: "Moonshot",
  other: "",
};

/** `kind` as stored/sent — anything unknown is an endpoint we know nothing about. */
export function normalizeBuiltinProviderKind(kind: unknown): BuiltinProviderKind {
  const word = typeof kind === "string" ? kind.trim().toLowerCase() : "";
  return (BUILTIN_PROVIDER_KINDS as readonly string[]).includes(word)
    ? (word as BuiltinProviderKind)
    : BUILTIN_PROVIDER_KIND_DEFAULT;
}

/**
 * Whether this provider can report its own limits — the gate of the spend row:
 * an endpoint of an unknown kind has nothing to ask, so it gets no row at all.
 */
export function hasBuiltinProviderLimits(kind: unknown): boolean {
  return normalizeBuiltinProviderKind(kind) !== BUILTIN_PROVIDER_KIND_DEFAULT;
}

/**
 * One bucket of a provider's own limits, as its API reported it (Settings →
 * Built-in agent → Providers → the spend row). Whichever shape the vendor has:
 * a quota already spent (`percent`, or the `used`/`total` pair a bar can be
 * drawn from), or a single `amount` — a wallet with nothing to compare it to.
 * The `key` is the vendor's own bucket name, so the UI can label the ones it
 * knows and show the rest as they came.
 */
export interface BuiltinLimitMeter {
  key: string;
  /** Percent of the quota spent, 0–100 — the providers that report one. */
  percent?: number;
  /** Amount already spent — only together with `total`. */
  used?: number;
  /** The whole amount the quota is. */
  total?: number;
  /** A single amount with nothing to compare it to (a balance). */
  amount?: number;
  /** Currency of the amounts (`CNY`, `USD`), where the provider names one. */
  unit?: string;
  /** When the bucket starts over, ISO — the provider's own words. */
  resetsAt?: string;
  /** The provider's own status word (`ok`, `exhausted` …). */
  status?: string;
}

/** A provider's key list ceiling — enough to pool a team's quota, not a vault. */
export const BUILTIN_MAX_PROVIDER_KEYS = 20;

/** Same cap a single key has been stored with; longer is a paste, not a key. */
export const BUILTIN_MAX_KEY_LENGTH = 500;

/** `apiKeyMode` as stored/sent — anything unknown falls back to the default. */
export function normalizeBuiltinKeyMode(mode: unknown): BuiltinKeyMode {
  const word = typeof mode === "string" ? mode.trim().toLowerCase() : "";
  return (BUILTIN_KEY_MODES as readonly string[]).includes(word)
    ? (word as BuiltinKeyMode)
    : BUILTIN_KEY_MODE_DEFAULT;
}

/**
 * A key list as stored: trimmed, empties and duplicates dropped, capped. A bare
 * string is the legacy single key (and how a plugin's provider comes in).
 */
export function normalizeBuiltinKeyList(raw: unknown): string[] {
  const rows = typeof raw === "string" ? [raw] : Array.isArray(raw) ? raw : [];
  const out: string[] = [];
  for (const row of rows) {
    if (typeof row !== "string") continue;
    const key = row.trim().slice(0, BUILTIN_MAX_KEY_LENGTH);
    if (!key || out.includes(key)) continue;
    out.push(key);
    if (out.length >= BUILTIN_MAX_PROVIDER_KEYS) break;
  }
  return out;
}

/**
 * The keys a provider is called with, whichever shape the row is in: the list,
 * else the legacy single key. Every reader goes through this so a row written
 * before the list existed — or a provider a plugin ships — keeps working.
 */
export function builtinProviderKeys(provider: {
  apiKeys?: unknown;
  apiKey?: string;
}): string[] {
  const keys = normalizeBuiltinKeyList(provider.apiKeys);
  if (keys.length) return keys;
  return normalizeBuiltinKeyList(provider.apiKey);
}

/** What the user changed in a provider a plugin ships, keyed `<pluginId>:<providerId>`. */
export type PluginProviderOverride = {
  /** The point of the row: the key for the plugin's endpoint. */
  apiKey?: string;
  /** The user's own switch; absent = on as soon as a key is there. */
  enabled?: boolean;
  /** Replaces the plugin's base URL. */
  urlOverride?: string;
  /** Edits of the recommended models plus the user's own additions, by model id. */
  models?: BuiltinModelConfig[];
};

/**
 * Context-window policy of the built-in agent — what it does when the stored
 * history no longer fits the active window (Settings → Built-in agent).
 * `"summary"` digests the oldest turns with a model call, `"prune"` drops
 * them without one, `"off"` sends the whole history.
 */
export type BuiltinContextMode = "off" | "prune" | "summary";

export const BUILTIN_CONTEXT_MODES: readonly BuiltinContextMode[] = ["off", "prune", "summary"];

/**
 * Which language the built-in agent answers in (Settings → Built-in agent):
 * `"auto"` follows the interface language, `"ru"`/`"en"` pin one whatever the
 * interface speaks. A prompt in another language does not change it — the
 * setting is the only dial.
 */
export type BuiltinReplyLanguage = "auto" | "en" | "ru";

/**
 * What the built-in agent does with assistant reasoning parts when it shapes a
 * prompt. `"keep"` (default) sends them as they are, `"drop"` removes them from
 * every older turn, `"before-last-message"` keeps them only in the newest one.
 */
export type BuiltinReasoningPolicy = "keep" | "before-last-message" | "drop";

export const BUILTIN_REASONING_POLICIES: readonly BuiltinReasoningPolicy[] = [
  "keep",
  "before-last-message",
  "drop",
];


/**
 * Parse a provider's extra request body (Settings → Built-in agent). Returns
 * null for empty, unparsable or non-object JSON so a typo never fails a turn —
 * the request then goes out unchanged. Keys merge over the built request body.
 */
export function parseBuiltinBody(body: string | undefined): Record<string, unknown> | null {
  const raw = body?.trim();
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Separator inside a composite built-in model value: `<provider>::<model>`. */
export const BUILTIN_MODEL_SEPARATOR = "::";

/** Composite picker value for one provider's model. */
export function builtinModelValue(providerId: string, modelId: string): string {
  return `${providerId}${BUILTIN_MODEL_SEPARATOR}${modelId}`;
}

/**
 * Split a picked/stored value. Only a prefix that names a known provider
 * counts: a bare id (written before providers existed, or by a pinned chat)
 * comes back with `providerId: ""` and must be resolved against the models.
 */
export function parseBuiltinModelValue(
  value: string,
  providers: readonly { id: string }[],
): { providerId: string; modelId: string } {
  const raw = value.trim();
  const cut = raw.indexOf(BUILTIN_MODEL_SEPARATOR);
  if (cut > 0 && providers.some((p) => p.id === raw.slice(0, cut))) {
    return {
      providerId: raw.slice(0, cut),
      modelId: raw.slice(cut + BUILTIN_MODEL_SEPARATOR.length),
    };
  }
  return { providerId: "", modelId: raw };
}

/**
 * Read-time upgrade of the built-in agent settings, applied by both the
 * server merge and the client merge:
 *
 * - folds the pre-provider fields (`builtinAgentUrl`/`builtinAgentApiKey`/
 *   `builtinModels`) into one provider row and drops them from the object;
 * - heals provider rows (id-less/duplicate rows dropped, models normalized);
 * - rewrites stored builtin model values (default, recents, favorites, params)
 *   from bare ids to composite `<provider>::<model>` where they resolve.
 *
 * Accepts the whole settings object because legacy keys and the model maps
 * live next to the provider list; `settings` may be null/non-object.
 */
export function normalizeBuiltinProviders(settings: unknown): BuiltinProviderConfig[] {
  const raw = (settings && typeof settings === "object" ? settings : {}) as Record<string, unknown>;

  const hasLegacy =
    "builtinAgentUrl" in raw || "builtinAgentApiKey" in raw || "builtinModels" in raw;
  if (
    hasLegacy &&
    (!Array.isArray(raw.builtinProviders) || raw.builtinProviders.length === 0)
  ) {
    const url = typeof raw.builtinAgentUrl === "string" ? raw.builtinAgentUrl.trim() : "";
    const apiKey = typeof raw.builtinAgentApiKey === "string" ? raw.builtinAgentApiKey.trim() : "";
    const models = normalizeBuiltinModelRows(raw.builtinModels);
    if (url || apiKey || models.length) {
      raw.builtinProviders = [
        {
          id: "legacy",
          name: raw.locale === "ru" ? "Основной" : "Default",
          url: url.slice(0, 500),
          apiKeys: apiKey ? [apiKey.slice(0, BUILTIN_MAX_KEY_LENGTH)] : [],
          models,
        },
      ];
    }
  }
  delete raw.builtinAgentUrl;
  delete raw.builtinAgentApiKey;
  delete raw.builtinModels;

  const providers = healBuiltinProviders(raw.builtinProviders);
  rewriteBuiltinModelValues(raw, providers);
  raw.builtinProviders = providers;
  return providers;
}

/** Heal stored provider rows: id-less/duplicate rows drop, models normalized. */
export function healBuiltinProviders(raw: unknown): BuiltinProviderConfig[] {
  const out: BuiltinProviderConfig[] = [];
  if (!Array.isArray(raw)) return out;
  const seen = new Set<string>();
  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    const id = typeof r.id === "string" ? r.id.trim().slice(0, 64) : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const name = typeof r.name === "string" ? r.name.trim().slice(0, 120) : "";
    const url = typeof r.url === "string" ? r.url.trim().slice(0, 500) : "";
    const headers = normalizeBuiltinHeaderRows(r.headers);
    const body = typeof r.body === "string" ? r.body.trim().slice(0, 4000) : "";
    out.push({
      id,
      name: name || url || id,
      url,
      // A row written before the list existed carries one `apiKey` — same key,
      // same behaviour, one shape from here on.
      apiKeys: normalizeBuiltinKeyList(
        Array.isArray(r.apiKeys) && r.apiKeys.length ? r.apiKeys : r.apiKey,
      ),
      models: normalizeBuiltinModelRows(r.models),
      // Conditional: the default (rotate) is what an absent field means.
      ...(normalizeBuiltinKeyMode(r.apiKeyMode) === BUILTIN_KEY_MODE_DEFAULT
        ? {}
        : { apiKeyMode: normalizeBuiltinKeyMode(r.apiKeyMode) }),
      // Conditional: a row written before the switch existed stays enabled.
      ...(r.enabled === false ? { enabled: false as const } : {}),
      // Conditional: settings written before headers existed keep their shape.
      ...(headers.length ? { headers } : {}),
      ...(body ? { body } : {}),
      // Conditional: an endpoint of an unknown kind stores nothing — that is
      // what an absent field means, and it keeps old rows byte-identical.
      ...(normalizeBuiltinProviderKind(r.kind) === BUILTIN_PROVIDER_KIND_DEFAULT
        ? {}
        : { kind: normalizeBuiltinProviderKind(r.kind) }),
      // Conditional: only a provider a plugin contributed carries these.
      ...(typeof r.pluginId === "string" && r.pluginId.trim()
        ? { pluginId: r.pluginId.trim().slice(0, 128) }
        : {}),
      ...(typeof r.apiKeyHint === "string" && r.apiKeyHint.trim()
        ? { apiKeyHint: r.apiKeyHint.trim().slice(0, 300) }
        : {}),
    });
  }
  return out;
}

/**
 * Resolve a bare legacy value to its composite form (first provider offering
 * that model id wins). Already-composite or unresolvable values pass through.
 */
function toCompositeBuiltinValue(
  value: string,
  providers: readonly BuiltinProviderConfig[],
): string {
  const parsed = parseBuiltinModelValue(value, providers);
  if (parsed.providerId) return value;
  const host = providers.find((p) => p.models.some((m) => m.id === parsed.modelId));
  return host ? builtinModelValue(host.id, parsed.modelId) : value;
}

/** Map + dedupe a per-builtin model list (recents, favorites). */
function rewriteBuiltinModelList(
  values: unknown,
  providers: readonly BuiltinProviderConfig[],
): string[] | undefined {
  if (!Array.isArray(values)) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    if (typeof raw !== "string") continue;
    const next = toCompositeBuiltinValue(raw, providers);
    if (seen.has(next)) continue;
    seen.add(next);
    out.push(next);
  }
  return out;
}

/** Rewrite the builtin buckets of the stored model maps in place. */
function rewriteBuiltinModelValues(
  raw: Record<string, unknown>,
  providers: readonly BuiltinProviderConfig[],
): void {
  const byProvider = (key: string): Record<string, unknown> => {
    const current = raw[key];
    return current && typeof current === "object" && !Array.isArray(current)
      ? { ...(current as Record<string, unknown>) }
      : {};
  };

  const defaultMap = byProvider("defaultModelByProvider");
  if (typeof defaultMap.builtin === "string" && defaultMap.builtin) {
    defaultMap.builtin = toCompositeBuiltinValue(defaultMap.builtin, providers);
  }
  raw.defaultModelByProvider = defaultMap;

  for (const key of ["recentModelsByProvider", "favoriteModelsByProvider"] as const) {
    const map = byProvider(key);
    const rewritten = rewriteBuiltinModelList(map.builtin, providers);
    if (rewritten) map.builtin = rewritten;
    raw[key] = map;
  }

  const paramsMap = byProvider("modelParamsByProviderModel");
  if (paramsMap.builtin && typeof paramsMap.builtin === "object" && !Array.isArray(paramsMap.builtin)) {
    const bucket: Record<string, unknown> = {};
    for (const [model, params] of Object.entries(paramsMap.builtin as Record<string, unknown>)) {
      bucket[toCompositeBuiltinValue(model, providers)] = params;
    }
    paramsMap.builtin = bucket;
  }
  raw.modelParamsByProviderModel = paramsMap;
}

/** Tool names the built-in agent can grant to a subagent. */
export const BUILTIN_TOOL_NAMES = ["read", "glob", "grep", "write", "edit", "bash"] as const;
export type BuiltinToolName = (typeof BUILTIN_TOOL_NAMES)[number];

/** Default and hard cap for one subagent run's step budget. */
export const BUILTIN_SUBAGENT_MAX_TURNS_DEFAULT = 30;
export const BUILTIN_SUBAGENT_MAX_TURNS_CAP = 60;
/** Hard cap on user-defined subagent rows. */
export const BUILTIN_SUBAGENT_AGENTS_MAX = 20;

/**
 * One named subagent the built-in `task` tool can spawn. The built-in
 * `explore` agent is code, not settings — only user-defined rows are stored.
 */
export interface BuiltinSubagentDef {
  /** Stable machine id (never shown). */
  id: string;
  /** Name the model addresses the agent by (`task { agent: "<name>" }`). */
  name: string;
  /** When to use this agent — surfaced to the model in the roster. */
  description: string;
  /** Child run's system prompt; the report contract is appended to it. */
  systemPrompt: string;
  /** Tools the child may use — intersected with the parent's own toolset. */
  tools: BuiltinToolName[];
  /** Step ceiling for one child run (hard cap: BUILTIN_SUBAGENT_MAX_TURNS_CAP). */
  maxTurns: number;
}

export interface BuiltinSubagentsSetting {
  /** Master switch: exposes the `task` tool and the prompt section when on. */
  enabled: boolean;
  /** Let the model compose ad-hoc children (its own systemPrompt + tools). */
  allowAdhoc: boolean;
  /**
   * Model the children run on, a composite `<provider>::<model>` value like
   * every other picker. Absent (or empty) means the children inherit the
   * session's current model — the default.
   */
  model?: string;
  /** User-defined agents; ids/names are deduped, `task`/`explore` reserved. */
  agents: BuiltinSubagentDef[];
}

export const DEFAULT_BUILTIN_SUBAGENTS: BuiltinSubagentsSetting = {
  enabled: false,
  allowAdhoc: true,
  agents: [],
};

const BUILTIN_SUBAGENT_NAME_RE = /^[a-z][a-z0-9_-]{0,31}$/;
/** Names the model cannot claim for a user-defined agent. */
const BUILTIN_SUBAGENT_RESERVED_NAMES = ["task", "explore"];

function healBuiltinSubagentRow(raw: unknown): BuiltinSubagentDef | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" ? r.id.trim().slice(0, 64) : "";
  // Slugify what the user typed ("Test Runner" -> "test_runner"); a name that
  // still fails the model-facing shape drops the row.
  const name =
    typeof r.name === "string"
      ? r.name
          .trim()
          .toLowerCase()
          .replace(/\s+/g, "_")
          .replace(/[^a-z0-9_-]/g, "")
          .replace(/^_+|_+$/g, "")
          .slice(0, 32)
      : "";
  if (!id || !BUILTIN_SUBAGENT_NAME_RE.test(name)) return null;
  const tools = [
    ...new Set(
      Array.isArray(r.tools)
        ? r.tools.filter(
            (t): t is BuiltinToolName =>
              typeof t === "string" && (BUILTIN_TOOL_NAMES as readonly string[]).includes(t),
          )
        : [],
    ),
  ];
  const maxTurns =
    typeof r.maxTurns === "number" && Number.isFinite(r.maxTurns)
      ? Math.min(BUILTIN_SUBAGENT_MAX_TURNS_CAP, Math.max(1, Math.round(r.maxTurns)))
      : BUILTIN_SUBAGENT_MAX_TURNS_DEFAULT;
  return {
    id,
    name,
    description: typeof r.description === "string" ? r.description.trim().slice(0, 500) : "",
    systemPrompt: typeof r.systemPrompt === "string" ? r.systemPrompt.slice(0, 8000) : "",
    tools,
    maxTurns,
  };
}

/**
 * Heal the stored builtin-subagents setting, applied by both the server merge
 * and the client merge: malformed rows drop, ids/names dedupe (the model-facing
 * `task` and the built-in `explore` names are reserved), caps clamp.
 */
export function normalizeBuiltinSubagents(value: unknown): BuiltinSubagentsSetting {
  const raw = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  // Children's model: a composite `<provider>::<model>` value. Empty or
  // non-string drops the key — absent IS the default (inherit the session's).
  const model = typeof raw.model === "string" ? raw.model.trim().slice(0, 200) : "";
  const agents: BuiltinSubagentDef[] = [];
  const seenIds = new Set<string>();
  const seenNames = new Set<string>(BUILTIN_SUBAGENT_RESERVED_NAMES);
  if (Array.isArray(raw.agents)) {
    for (const row of raw.agents) {
      if (agents.length >= BUILTIN_SUBAGENT_AGENTS_MAX) break;
      const healed = healBuiltinSubagentRow(row);
      if (!healed || seenIds.has(healed.id) || seenNames.has(healed.name)) continue;
      seenIds.add(healed.id);
      seenNames.add(healed.name);
      agents.push(healed);
    }
  }
  return {
    enabled: raw.enabled === true,
    allowAdhoc: raw.allowAdhoc !== false,
    ...(model ? { model } : {}),
    agents,
  };
}

/**
 * A file a composer draft names by its own name: where it landed on the server.
 *
 * The field shows a staged file as `[name]()` — the path a staged upload has is
 * a session UUID's worth of noise in the place the reader types (see
 * `composerAttachmentLink` in the chat page). That path is written back when the
 * message goes out, so a draft that outlives a reload has to carry it.
 */
export type ComposerDraftFile = { name: string; path: string };

/** One chat's persisted composer draft: the text as the field shows it, and the
 *  files its links name (empty for a draft that attached nothing). */
export type ComposerDraft = { text: string; files: ComposerDraftFile[] };

export interface AppSettings {
  theme: Theme;
  locale: AppLocale;
  /** Local display name shown in the header. */
  displayName: string;
  /** Agent explicitly connected in Settings → Connect. */
  connectedProvider: AgentProvider | null;
  defaultProvider: AgentProvider;
  /**
   * Harnesses switched off in Settings → Connect: never probed, never offered
   * in agent pickers/forms. Sessions that already use them stay readable.
   */
  disabledProviders: AgentProvider[];
  defaultMode: AgentMode;
  defaultCwd: string;
  defaultModel: string;
  /** Cursor ACP parameterized picker values (fast, effort, context, …). */
  defaultModelParams: Record<string, string>;
  /** Default model id per harness (Models settings + new chats). */
  defaultModelByProvider: Partial<Record<AgentProvider, string>>;
  /** Parameter picker values per harness. */
  defaultModelParamsByProvider: Partial<Record<AgentProvider, Record<string, string>>>;
  /** Explicitly picked params per model (provider → model → params); overrides the provider default. */
  modelParamsByProviderModel: Partial<Record<AgentProvider, Record<string, Record<string, string>>>>;
  /** Last used models per harness, newest first. */
  recentModelsByProvider: Partial<Record<AgentProvider, string[]>>;
  /** Starred models per harness (right-click in the picker). */
  favoriteModelsByProvider: Partial<Record<AgentProvider, string[]>>;
  /** User-defined ACP agents (Settings → Connect) — registered at runtime. */
  customAgents: CustomAgentSpec[];
  /**
   * Presets of the built-in agent (Settings → Built-in agent), each registered
   * as an agent of its own: a named patch over the built-in knobs, so one chat
   * runs the thinking profile and the next the fast one.
   */
  builtinPresets: BuiltinPresetSpec[];
  cursorCommand: string;
  cursorArgs: string[];
  ompCommand: string;
  ompArgs: string[];
  opencodeCommand: string;
  opencodeArgs: string[];
  /**
   * Environment each harness is spawned with (Settings → Connect → the agent's
   * own row): adapter id → KEY=VALUE. The most specific layer after the
   * adapter's own `env` and before its declared API key, so what a reader types
   * on the agent's row wins over what the app ships for it.
   */
  adapterEnv: Record<string, Record<string, string>>;
  cursorApiKey: string;
  /**
   * Endpoints the built-in agent may talk to — each with its own URL, key and
   * model list (Settings → Built-in agent). Empty = the agent stays offline.
   */
  builtinProviders: BuiltinProviderConfig[];
  /**
   * Whether the effort levels were already fetched on their own (the first
   * boot after they existed). One automatic attempt per install: a picker with
   * nothing but "Default" and "Off" looks broken, and nothing tells the reader
   * that the Settings button is what fills it. After that only "Refresh list"
   * goes to the network.
   */
  builtinEffortsSeeded: boolean;
  /**
   * Plugins added by hand in Settings → Plugins: one bundle each, no config
   * file. The config source stays the way to point at several at once; an id
   * listed in both resolves to the entry here (the most explicit wins).
   */
  pluginEntries: PluginEntryConfig[];
  /**
   * The user's half of the providers plugins ship (Settings → Built-in agent),
   * keyed `<pluginId>:<providerId>`: the key, an optional switch, a URL of their
   * own and their edits of the model list. The plugin's half stays in the
   * plugin, so updating it never fights these rows.
   */
  pluginProviders: Record<string, PluginProviderOverride>;
  /**
   * Output ceiling for one built-in model call, in tokens (Settings →
   * Built-in agent). Default 16 384 — the number pi and omp send. 0 = no
   * ceiling: nothing goes out as `max_tokens`, so the provider default (the
   * whole window for most endpoints) applies.
   */
  builtinMaxOutputTokens: number;
  /**
   * Attempts one built-in turn may run (Settings → Built-in agent): the first
   * run plus the retries after a model call died — a gateway answering 400, a
   * stream the endpoint dropped. The messages an attempt already produced stay
   * in the history, so the retry continues from them instead of repeating that
   * work. 1 = never retry.
   */
  builtinTurnRetryAttempts: number;
  /**
   * Mid-think fuse cap, chars of one step's private reasoning (Settings →
   * Built-in agent). 0 = off — the default: a model call is only cut when
   * `/thinking-limit` arms it in a chat, or when this global line is raised
   * above zero. A chat's own `/thinking-limit` value overrides this per
   * session.
   */
  builtinThinkingLimit: number;
  /**
   * How long a `bash` call may run before the harness kills it (Settings →
   * Built-in agent). The agent can ask for longer per call with `timeout_ms`;
   * this is only what it gets when it asks for nothing.
   */
  builtinBashTimeoutSec: number;
  /**
   * What the built-in agent does when the stored history outgrows the active
   * window (Settings → Built-in agent). `"summary"` — the default — replaces
   * the oldest turns with a model-written digest and falls back to plain
   * pruning when the digest does not fit; `"prune"` only drops the oldest
   * turns, spending nothing; `"off"` sends everything and lets the endpoint
   * reject the request. Storage is never rewritten: this shapes one turn's
   * prompt only.
   */
  builtinContextMode: BuiltinContextMode;
  /** Percent of the context window that may fill before that pass runs. */
  builtinCompactionThresholdPercent: number;
  /** Percent of the window kept verbatim; everything older is digested or dropped. */
  builtinKeepRecentPercent: number;
  /** Ceiling for one digest, in tokens (0 = no ceiling: the provider default applies). */
  builtinMaxSummaryTokens: number;
  /** Mask `read`/`grep` results older than the last N messages before sending (0 = off). */
  builtinPruneToolResultsKeepLast: number;
  /** Reasoning parts in older turns: kept, dropped, or kept only in the newest. */
  builtinPruneReasoning: BuiltinReasoningPolicy;
  /**
   * Skip masking when the history carries reasoning parts. A thinking model
   * reads its observation history, and hard masking costs it ~10% of its solve
   * rate (arXiv 2508.21433), so the cheap tier is not applied blind.
   */
  builtinRespectReasoningHistory: boolean;
  /**
   * Extra instructions appended to the built-in agent's system prompt. The
   * user's own dial for what the built-in rules do not cover — a house style,
   * a project convention, or a nudge to reason less before answering. Sent
   * verbatim; the rest of the prompt is unchanged.
   */
  builtinExtraInstructions: string;
  /**
   * Tool results above this many tokens move to the session's archive as files of
   * their own and reach the model as an `[offloaded file=…]` citation it reads
   * back with the ordinary `read` tool (0 = off). A `read` window is never
   * archived — that is what the model asked to see. Reversible, unlike masking —
   * and deterministic per message, so the cached prefix survives.
   */
  builtinOffloadToolResultTokens: number;
  permissionPolicy: PermissionPolicy;
  permissionAllowlist: string[];
  /** Folder on the server where diagnostic dumps are written. Empty → default under repo. */
  diagnosticsDir: string;
  /** Append verbose agent traffic logs (JSONL) into the diagnostics folder. */
  diagnosticsDeepLogging: boolean;
  /**
   * Warn in the chat when a request's head no longer matches the request before
   * it (Settings → Diagnostics). The provider matches its prompt cache from the
   * first message, so everything past the shared prefix is billed in full; the
   * warning says where the head moved, and — with the wire log in `full` mode —
   * offers that chat's bodies as an archive. Off by default: the comparison
   * hashes every message of every prompt.
   */
  diagnosticsContextDrift: boolean;
  /** Folder on the server where chat exports are written. Empty → default under repo. */
  exportDir: string;
  /**
   * Where a chat's own uploads (pasted pictures, attached logs) are staged, on
   * top of the session folder inside it. Empty → `.acpio-attachments` in the
   * chat's working folder, which is what every chat had before the knob; a
   * relative value is read from that folder too (`docs/attachments`), an
   * absolute one is used as it is. See `attachmentsRoot` in the server.
   */
  attachmentsDir: string;
  /**
   * Reuse the agent's ACP session on restarts (model/MCP change, server
   * restart): OMP via session/resume, Cursor via session/load. Keeps the
   * agent's context instead of starting each spawn with a blank slate.
   */
  resumeAgentContext: boolean;
  /**
   * A chat that was mid-turn when the previous acpio process died (crash,
   * kill, power loss) continues on its own at the next start: its stored agent
   * session is resumed and the agent is asked to carry on.
   */
  resumeInterruptedTurns: boolean;
  /**
   * Queue requests back-to-back (agent keeps working on the next one as soon
   * as the previous reply is done). Only meaningful for agents that support
   * multitasking (Cursor, OMP).
   */
  multitask: boolean;
  /**
   * How the sidebar tree behaves when collapsed:
   * "full" — hides completely (previous behavior);
   * "rail" — leaves a narrow icon rail (new chat, recents, find, expand).
   */
  sidebarCollapse: "full" | "rail";
  /** Show the animated boot splash on app start. */
  showBootSplash: boolean;
  /** Font family id ("" = default). */
  fontFamily: string;
  /** Root font-size id ("" = default). */
  fontSize: string;
  /** Light theme palette id ("" = default system palette). */
  lightScheme: string;
  /** Dark theme palette id ("" = default system palette). */
  darkScheme: string;
  /** Custom palette colors (accent/bg/surface) — used when the scheme is "custom". */
  lightAccent: string;
  lightBg: string;
  lightSurface: string;
  darkAccent: string;
  darkBg: string;
  darkSurface: string;
  /** Preferred read-aloud voice gender ("" = browser default). */
  ttsVoiceGender: "" | "female" | "male";
  /**
   * Message action buttons under each message, in display order. The first 5
   * enabled actions render as icons, the rest hide behind the "⋯" menu.
   */
  chatActions: ChatActionId[];
  /** Chips shown in the composer bar above the input. */
  chatMetaChips: ChatMetaChipId[];
  /** Console chip style in the composer bar. */
  consoleChipStyle: "full" | "icon";
  /** Default shell for the session terminal (Windows server only). */
  terminalShell: TerminalShell;
  /** Optional composer buttons (attach, mic, model, mode picker). */
  chatComposerButtons: ChatComposerButtonId[];
  /**
   * Which source the attach button opens on a plain click. Right-click opens
   * the other source. "device" (default) = the browser's device, "server" =
   * the machine running the server.
   */
  attachDefaultSource: AttachSource;
  /** Tree sidebar controls shown (per-row actions). */
  chatTreeElements: ChatTreeElementId[];
  /** Commands in the session "⋯" context menu. */
  chatTreeMenu: ChatTreeMenuId[];
  /** Show the "Archive" section in the chat tree. */
  chatTreeShowArchive: boolean;
  /**
   * How many of the newest chats stay visible per folder in the chat tree.
   * The rest hide behind a "Show more" button; 0 shows every chat.
   */
  chatTreeRecentLimit: number;
  /** App header height in px (drag the header in the preview). */
  chatHeaderHeight: number;
  /** Icons shown in the app header bar. */
  chatHeaderIcons: ChatHeaderIconId[];
  /** Enter sends the message; off → Enter inserts a newline, Ctrl+Enter sends. */
  chatEnterToSend: boolean;
  /**
   * ↑ on the composer's first line recalls a sent prompt — pressed twice, so a
   * caret walked to the top while editing never swaps the draft for an old
   * message by accident. Off: the arrows only move the caret.
   */
  chatArrowHistory: boolean;
  /** Show the send time next to each message. */
  chatShowMessageTime: boolean;
  /** Desktop: allow two chats side by side. */
  chatSplit: boolean;
  /**
   * After the first message names the chat as usual, a builtin-provider model
   * rewrites it into a short, clear task title. Default on — it only ever runs
   * while a builtin endpoint is configured, and the switch reads off until one
   * is. Off = the message-derived title stays (the behavior every chat had
   * before this setting).
   */
  chatAutoTitle: boolean;
  /**
   * Model that writes those titles, `<provider>::<model>` from the builtin
   * providers. "auto" = fall back to the default builtin model, then the
   * first configured one.
   */
  chatTitleModel: string;
  /**
   * How long that generated title may be, in characters. The model is told the
   * cap and anything longer is cut at it; the message-derived title of the
   * first message keeps its own fixed length.
   */
  chatTitleMaxLen: number;
  /** New chat + search controls in the tree sidebar. */
  chatToolbarStyle: ChatToolbarStyle;
  /** Search opener in the tree toolbar or in the app header. */
  chatSearchPlacement: ChatSearchPlacement;
  /** Look of the "Add task" placeholder in empty board groups. */
  boardAddCardStyle: BoardAddCardStyle;
  /**
   * Agent picker in the board's new-task form. Off hides the control: the task
   * is created for the default agent, and the run menu can still pick another.
   */
  boardTaskAgentPicker: boolean;
  /**
   * Model picker in the board's new-task form — the model the task's first
   * turn boots on. Off hides the control: the task follows the agent's default.
   */
  boardTaskModelPicker: boolean;
  /** Effort picker next to it, offering the chosen model's own reasoning-effort
   *  values. Off hides the control: the model keeps its default effort. */
  boardTaskEffortPicker: boolean;
  /**
   * Board card under a model-written (or renamed) title: show the first
   * message as the card's preview text. On = today's look; off keeps only the
   * title. Untitled cards (the title *is* the first message) always show it.
   */
  boardShowFirstMessage: boolean;
  /**
   * Selection checkboxes on board cards — the group pick they open. Off hides
   * the boxes; Ctrl/Cmd-click on a card still starts a selection.
   */
  boardCardCheckboxes: boolean;
  /** Position of the Git branch bar: "below" the input or "above" as a chip. */
  chatGitBranchPosition?: "below" | "above";
  /** Per-chip composer options: shrink behaviour and what each chip shows. */
  chatChipOptions: ChatChipOptions;
  /** Internal persisted settings schema version (not shown in UI). */
  settingsSchema?: number;
  /**
   * Optional shared key for opening the UI from a phone or another PC.
   * Empty = anyone on the VPN/LAN can connect. Localhost never asks.
   */
  remoteAccessKey: string;
  /** MCP servers attached to the agent (HTTP local/remote + stdio). */
  mcpServers: McpServerConfig[];
  /**
   * Built-in MCP servers (Settings → MCP) acpio provides itself, switched off
   * by id — the one in `BUILTIN_MCP_SERVERS` here means no chat's agent gets
   * those tools. An absent id inherits the server's own `enabled` (on), so the
   * list stays sparse and a folder or a chat can still turn one on for itself.
   */
  mcpBuiltinDisabledIds: string[];
  /**
   * Per-folder MCP overrides, keyed by canonical cwd: which servers a folder
   * switches on or off (a globally disabled one included), plus servers that
   * exist only in that folder. Chats opened in the folder additionally apply
   * their own `mcpDisabledIds`.
   */
  mcpFolderConfigs: Record<string, McpFolderConfig>;
  /**
   * Folder MCP files read for every chat, relative to the chat's own cwd
   * (`DEFAULT_MCP_PROJECT_FILES` unless changed). Servers found there attach
   * like app-configured ones; an empty list ignores folder files entirely.
   */
  mcpProjectFiles: string[];
  /**
   * Where plugins come from (Settings → Plugins): a URL or a local path to the
   * config file that lists them. Empty = the app's own
   * `<data dir>/plugins/config.json`, which is the folder to drop one into.
   * Read once at server start — a new version, or a new source, applies after a
   * restart.
   */
  pluginsConfig: string;
  /**
   * Folders the built-in agent scans for skills (`DEFAULT_BUILTIN_SKILL_PATHS`
   * unless changed): each subfolder carrying a `SKILL.md` becomes a skill the
   * agent announces and follows. Relative paths resolve per chat cwd, absolute
   * ones are global; an empty list disables skills.
   */
  builtinSkillPaths: string[];
  /**
   * Mode of each skill of the built-in agent (`hidden`/`listed`/`active`, see
   * {@link SkillMode}), keyed by skill name in lower case. Applies to the
   * skills shipped with the app and to the ones found in
   * {@link builtinSkillPaths} alike; a name that is not here runs `listed`.
   */
  builtinSkillModes: Record<string, SkillMode>;
  /**
   * Files the built-in agent reads as the repository's own rules, relative to
   * the chat's cwd and matched as glob patterns ({@link
   * DEFAULT_BUILTIN_PROJECT_RULES} for the default). A `~`-rooted pattern names
   * the user's own rules for every project instead of this repository's. A rule
   * that always applies is inlined into the system prompt; one gated on `globs`
   * is listed by path for the model to read, and a `~`-rooted one — which lies
   * outside the chat and cannot be opened that way — arrives once a matching
   * file is touched. An empty list turns the feature off.
   */
  builtinProjectRules: string[];
  /**
   * Ignore files the built-in agent's workspace walk honours, relative to the
   * chat's cwd ({@link DEFAULT_IGNORE_FILES} for the default). Written in
   * gitignore syntax; an empty list leaves only the built-in skip list.
   */
  builtinIgnoreFiles: string[];
  /**
   * Skill folders plugins ship, filled by the plugin host at boot and never
   * stored — like the providers a plugin contributes, they ride in on read so
   * every reader of the settings sees them without a restart-order dance. An
   * absolute folder per loaded `skillPath` contribution, plus the base rules
   * its skills word themselves.
   */
  pluginSkills: PluginSkillFolder[];
  /**
   * Built-in agent subagents: the master switch plus user-defined named agents
   * for the `task` tool (the built-in `explore` agent is not stored here).
   */
  builtinSubagents: BuiltinSubagentsSetting;
  /**
   * Let the built-in agent's tools reach paths outside the chat's working
   * directory (Settings → Built-in agent): `read`, `write` and `edit` take
   * paths elsewhere, `grep` may scope to such a folder, and a command may run
   * with a foreign cwd. Off by default — the workspace stays the boundary; a
   * skill collection outside it (see {@link builtinSkillPaths}) is the reason
   * to turn it on.
   */
  builtinAllowOutsideCwd: boolean;
  /**
   * The language the built-in agent answers in (Settings → Built-in agent).
   * `"auto"` — the interface language decides, which is what the prompt's
   * other lines speak; `"ru"`/`"en"` pin the answer regardless of it.
   */
  builtinReplyLanguage: BuiltinReplyLanguage;
  /**
   * Tell the built-in agent that this chat draws a picture out of markdown
   * (`![shot](shot.png)`), so it shows a screenshot it saved instead of
   * answering that it cannot display images. On by default — the hint is one
   * line, and without it the feature is invisible to the model.
   */
  builtinMarkdownImages: boolean;
  /**
   * Offer the built-in agent its `plan` tool (Settings → Built-in agent). With
   * it the agent publishes the steps of a task — and, when the user asks for
   * one, the plan itself — into the right-hand panel; the system prompt's plan
   * rule leaves with the tool, so nothing asks for a tool that is not there.
   * On by default: the panel is where the work is legible.
   */
  builtinPlanTool: boolean;
  /**
   * Composer drafts persisted so typed text survives a reload, keyed by chat id.
   * Empty values are pruned server-side; a chat's draft is dropped when it is
   * deleted or its message is sent. A draft carries the files its text links by
   * name, so a link the field shows short still points at the file once the
   * draft is restored.
   */
  composerDrafts: Record<string, ComposerDraft>;
  /**
   * Code pane's own look: `auto` follows the app theme, the other two keep the
   * editor readable next to a differently-themed app. And it sits on the screen
   * beside the chat, on the left or on the right, or not at all.
   */
  editorTheme: EditorThemeChoice;
  editorSplit: EditorSplit;
  /**
   * What a click on a file opens: the file itself (downloaded, opened by the OS,
   * or shown in Explorer) or the same file in the code pane beside the chat.
   * A binary file or one outside the chat's folder goes to the file either way.
   */
  fileOpenTarget: FileOpenTarget;
  /** Which end of the pane holds «назад/вперёд»: the tab strip or the status bar. */
  editorNavPlacement: EditorNavPlacement;
  /**
   * Keys the reader rebound or turned off, by action — see `hotkeys.ts`. An
   * action absent from it keeps its default; `""` is a key turned off.
   */
  hotkeys: Partial<Record<HotkeyAction, string>>;
  /** Shift over an empty composer steps the prompt mode; off leaves Shift alone. */
  chatShiftModeCycle: boolean;
  /** CodeMirror notation, healed on read — see `editorKeys.ts`. */
  editorKeyDefinition: string;
  editorKeyUsages: string;
  editorKeySave: string;
  editorKeyAsk: string;
  editorKeyFormat: string;
  /** Where each tool comes from: the project's own copy or ours. */
  editorToolTypescript: EditorToolSource;
  editorToolOxlint: EditorToolSource;
  editorToolOxfmt: EditorToolSource;
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: "light",
  locale: "en",
  displayName: "",
  connectedProvider: null,
  defaultProvider: "cursor",
  disabledProviders: [],
  defaultMode: "agent",
  defaultCwd: "",
  defaultModel: "",
  defaultModelParams: {},
  defaultModelByProvider: {},
  defaultModelParamsByProvider: {},
  modelParamsByProviderModel: {},
  recentModelsByProvider: {},
  favoriteModelsByProvider: {},
  customAgents: [],
  builtinPresets: [],
  cursorCommand: "agent",
  cursorArgs: ["acp"],
  ompCommand: "omp",
  ompArgs: ["acp"],
  opencodeCommand: "opencode",
  opencodeArgs: ["acp"],
  adapterEnv: {},
  cursorApiKey: "",
  builtinProviders: [],
  builtinEffortsSeeded: false,
  pluginEntries: [],
  pluginProviders: {},
  builtinMaxOutputTokens: 16_384,
  // Five attempts: one bad answer from a flaky gateway (a 400 from its own
  // upstream, a dropped stream) is worth re-issuing, and the messages the dead
  // attempt produced are kept, so the retry resumes rather than repeats. A dead
  // upstream comes back on its own over half an hour, so the extra attempts are
  // worth having — the backoff between them keeps growing.
  builtinTurnRetryAttempts: 5,
  // The mid-think fuse stays off until asked for: cutting a model call is a
  // deliberate choice per install (and per chat via `/thinking-limit`).
  builtinThinkingLimit: 0,
  // 15s, not the old two minutes: the median bash call finishes in 143ms and
  // only 5% pass 10s — a default that big was a two-minute wait for a command
  // that was already wrong. Builds and test runs pass `timeout_ms` themselves.
  builtinBashTimeoutSec: 15,
  builtinContextMode: "summary",
  builtinCompactionThresholdPercent: 80,
  // 20% verbatim, not 60%: with a carried-over digest the tail only has to hold
  // what the model needs word for word, and every point of tail is paid on each
  // turn until the next pass. omp keeps ~20k tokens verbatim; 20% of a 200k
  // window is 40k, and our own replay of 38 stored sessions shows the wire total
  // is lowest there while the summariser work drops by the same 93%.
  builtinKeepRecentPercent: 20,
  // 16 384 is omp's ceiling for a digest: past that a model copies instead of
  // compressing, and the pass gets thrown away for exceeding the line.
  builtinMaxSummaryTokens: 16_384,
  // Masking is free and measured at half the cost of a digest for an equal
  // solve rate, so the last three messages stay verbatim and the rest is stubbed.
  builtinPruneToolResultsKeepLast: 3,
  builtinPruneReasoning: "keep",
  builtinRespectReasoningHistory: true,
  builtinExtraInstructions: "",
  // 4 000 tokens is above what a normal read or test run returns, so ordinary
  // results stay verbatim and only the bulky ones need a recall.
  builtinOffloadToolResultTokens: 4_000,
  permissionPolicy: "always",
  permissionAllowlist: [],
  diagnosticsDir: "",
  diagnosticsDeepLogging: false,
  diagnosticsContextDrift: false,
  exportDir: "",
  attachmentsDir: "",
  resumeAgentContext: true,
  resumeInterruptedTurns: true,
  multitask: false,
  sidebarCollapse: "full",
  showBootSplash: true,
  fontFamily: "",
  fontSize: "",
  lightScheme: "",
  darkScheme: "",
  lightAccent: "",
  lightBg: "",
  lightSurface: "",
  darkAccent: "",
  darkBg: "",
  darkSurface: "",
  ttsVoiceGender: "",
  chatActions: ["copy", "edit", "like", "dislike", "share", "regenerate", "readAloud"],
  chatMetaChips: [
    "promptMode",
    "folder",
    "board",
    "gitBranch",
    "gitChanges",
    "mcp",
    "context",
    "console",
    "bgJobs",
  ],
  consoleChipStyle: "full",
  terminalShell: "cmd",
  chatComposerButtons: ["attach", "mic", "model", "mode"],
  attachDefaultSource: "device",
  chatTreeElements: ["pin", "archive", "more"],
  chatTreeMenu: ["rename", "move", "export", "share", "delete"],
  chatTreeShowArchive: true,
  chatTreeRecentLimit: 0,
  chatHeaderHeight: 52,
  chatHeaderIcons: ["lang", "install", "theme"],
  chatEnterToSend: true,
  chatArrowHistory: true,
  // Every key keeps its default until the reader rebinds or turns it off.
  hotkeys: {},
  chatShiftModeCycle: true,
  chatShowMessageTime: false,
  chatSplit: true,
  chatAutoTitle: true,
  chatTitleModel: "auto",
  chatTitleMaxLen: 80,
  chatToolbarStyle: "classic",
  chatSearchPlacement: "tree",
  boardAddCardStyle: "card",
  boardTaskAgentPicker: true,
  boardTaskModelPicker: true,
  boardTaskEffortPicker: true,
  boardShowFirstMessage: true,
  boardCardCheckboxes: true,
  chatGitBranchPosition: "below",
  chatChipOptions: DEFAULT_CHAT_CHIP_OPTIONS,
  remoteAccessKey: "",
  mcpServers: [],
  mcpBuiltinDisabledIds: [],
  mcpFolderConfigs: {},
  mcpProjectFiles: [...DEFAULT_MCP_PROJECT_FILES],
  pluginsConfig: "",
  builtinSkillPaths: [...DEFAULT_BUILTIN_SKILL_PATHS],
  builtinSkillModes: {},
  builtinProjectRules: [...DEFAULT_BUILTIN_PROJECT_RULES],
  builtinIgnoreFiles: [...DEFAULT_IGNORE_FILES],
  pluginSkills: [],
  builtinSubagents: DEFAULT_BUILTIN_SUBAGENTS,
  builtinAllowOutsideCwd: false,
  builtinReplyLanguage: "auto",
  builtinMarkdownImages: true,
  builtinPlanTool: true,
  composerDrafts: {},
  editorTheme: DEFAULT_EDITOR_THEME,
  editorSplit: "off",
  fileOpenTarget: DEFAULT_FILE_OPEN_TARGET,
  editorNavPlacement: DEFAULT_EDITOR_NAV_PLACEMENT,
  editorKeyDefinition: DEFAULT_EDITOR_KEYS.definition,
  editorKeyUsages: DEFAULT_EDITOR_KEYS.usages,
  editorKeySave: DEFAULT_EDITOR_KEYS.save,
  editorKeyAsk: DEFAULT_EDITOR_KEYS.ask,
  editorKeyFormat: DEFAULT_EDITOR_KEYS.format,
  editorToolTypescript: DEFAULT_EDITOR_TOOL_SOURCE,
  editorToolOxlint: DEFAULT_EDITOR_TOOL_SOURCE,
  editorToolOxfmt: DEFAULT_EDITOR_TOOL_SOURCE,
};

export function modelForProvider(
  settings: AppSettings,
  provider: AgentProvider | null | undefined,
): string {
  if (!provider) return settings.defaultModel ?? "";
  const mapped = settings.defaultModelByProvider?.[provider];
  if (mapped) return mapped;
  if (settings.defaultProvider === provider) return settings.defaultModel ?? "";
  return "";
}

export function modelForSession(
  settings: AppSettings,
  session: { provider: AgentProvider; model?: string | null } | null | undefined,
): string {
  const pinned = session?.model?.trim();
  if (pinned) return pinned;
  return modelForProvider(settings, session?.provider);
}

export function modelParamsForProvider(
  settings: AppSettings,
  provider: AgentProvider | null | undefined,
): Record<string, string> {
  if (!provider) return settings.defaultModelParams ?? {};
  const mapped = settings.defaultModelParamsByProvider?.[provider];
  if (mapped) return mapped;
  if (settings.defaultProvider === provider) return settings.defaultModelParams ?? {};
  return {};
}

export function modelParamsForSession(
  settings: AppSettings,
  session: { provider: AgentProvider; modelParams?: Record<string, string> | null } | null | undefined,
): Record<string, string> {
  const pinned = session?.modelParams;
  if (pinned && Object.keys(pinned).length) return pinned;
  return modelParamsForProvider(settings, session?.provider);
}

/** Cap for the recent-models history kept per harness. */
export const RECENT_MODELS_LIMIT = 8;

/** Explicitly picked params for one model, if the user ever set them. */
export function savedModelParamsForModel(
  settings: AppSettings,
  provider: AgentProvider | null | undefined,
  model: string,
): Record<string, string> | undefined {
  if (!provider || !model) return undefined;
  return settings.modelParamsByProviderModel?.[provider]?.[model];
}

/**
 * Params a model should run with when it gets selected: provider default first,
 * explicitly picked per-model values on top, both alias-migrated onto the
 * schema the agent currently exposes for that model.
 */
export function resolveParamsForModel(
  settings: AppSettings,
  provider: AgentProvider | null | undefined,
  model: string,
  exposed: Array<{ id: string; options?: Array<{ value: string }>; currentValue?: string }>,
): Record<string, string> {
  const base = migrateModelParamValues(modelParamsForProvider(settings, provider), exposed);
  const explicit = savedModelParamsForModel(settings, provider, model);
  if (!explicit || Object.keys(explicit).length === 0) return base;
  const merged = { ...base, ...migrateModelParamValues(explicit, exposed) };
  return merged;
}

/** Push `model` to the head of a per-provider model list, deduped and capped. */
export function pushRecentModel(list: string[] | undefined, model: string): string[] {
  const trimmed = model.trim();
  if (!trimmed) return list ?? [];
  const rest = (list ?? []).filter((m) => m !== trimmed);
  return [trimmed, ...rest].slice(0, RECENT_MODELS_LIMIT);
}

/** Billing / credits failure from OMP when a model cannot be used. */
export function isModelAccessError(message: string): boolean {
  return /Insufficient balance|CreditsError|insufficient.?credits|payment required|billing/i.test(
    message,
  );
}

/** OMP pi-natives JS/Rust mismatch — common with DeepSeek/Qwen tokenizer models on stale `.node` builds. */
export function isTokenizerEncodingError(message: string): boolean {
  return /does not match any variant of enum [`']Encoding[`']|Unknown encoding|unknown tokenizer/i.test(
    message,
  );
}

export function tokenizerEncodingErrorHint(locale: "en" | "ru" = "en"): string {
  if (locale === "ru") {
    return (
      "Устаревший native-модуль pi-natives: JS ожидает токенизатор (DeepSeekV3 и др.), а загруженный `.node` его не поддерживает. " +
      "Обнови OMP (`bun install -g @oh-my-pi/pi-coding-agent@latest`) и в Настройках укажи `omp` + `acp`, " +
      "либо пересобери natives в dev-клоне OMP (`bun --cwd=packages/natives run build`). " +
      "Временный обходной путь — модель без deepseek-v3/qwen3 токенизатора."
    );
  }
  return (
    "Stale pi-natives binary: JS expects a tokenizer (DeepSeekV3, etc.) that the loaded `.node` does not support. " +
    "Update OMP (`bun install -g @oh-my-pi/pi-coding-agent@latest`) and set Settings to `omp` + `acp`, " +
    "or rebuild natives in a dev OMP clone (`bun --cwd=packages/natives run build`). " +
    "Workaround: pick a model that does not use the deepseek-v3/qwen3 tokenizer."
  );
}

/** Human-readable model label; keeps wire id unchanged. */
export function modelDisplayName(value: string, name?: string, defaultLabel = "Default"): string {
  const raw = (value || "").trim();
  const lower = raw.toLowerCase();
  if (
    lower === "default" ||
    lower === "default[]" ||
    lower.startsWith("default[") ||
    lower === "auto"
  ) {
    return defaultLabel;
  }

  const provided = (name || "").trim();
  // An opaque id carries no display information: ZCode spells its model as the
  // JSON tuple `["builtin:zai-coding-plan","GLM-5.3-Flash",null]`, which
  // humanizes into noise. There the agent's own title is authoritative.
  if (raw && !/^[\w./@-]+(?:\[[^\]]*\])?$/.test(raw)) {
    if (provided) {
      return isRawWireSlug(provided) ? prettifyModelWireId(provided, defaultLabel) : provided;
    }
    // A JSON tuple id (ZCode: `["builtin:zai-coding-plan","GLM-5.3-Flash",null]`)
    // still names its model: take the part that is not a provider marker.
    const parts = [...raw.matchAll(/"([^"]*)"/g)].map((m) => m[1] ?? "");
    const model = parts.find((p) => p !== "" && !p.includes(":"));
    if (model) return prettifyModelWireId(model, defaultLabel);
    // A built-in composite `<provider id>::<model id>` (no catalog row to supply
    // the label yet): the provider id is internal, so show the model part.
    const cut = raw.lastIndexOf(BUILTIN_MODEL_SEPARATOR);
    const tail = cut > 0 ? raw.slice(cut + BUILTIN_MODEL_SEPARATOR.length).trim() : "";
    return tail ? prettifyModelWireId(tail, defaultLabel) : raw;
  }
  // Prefer a clean agent-provided title (e.g. "Cursor Grok 4.5 Fast").
  if (provided && !hasModelParams(provided) && !isRawWireSlug(provided)) {
    if (/^default(\[.*\])?$/i.test(provided) || /^auto$/i.test(provided)) return defaultLabel;
    return provided;
  }

  return prettifyModelWireId(raw || provided, defaultLabel);
}

/** Provider key embedded in an agent model value: `zai/glm-5.2` -> `zai`. Undefined for bare ids. */
export function modelProviderFromValue(value: string): string | undefined {
  const raw = (value || "").trim();
  const slash = raw.indexOf("/");
  if (slash <= 0 || slash === raw.length - 1) return undefined;
  const prefix = raw.slice(0, slash).trim();
  const rest = raw.slice(slash + 1).trim();
  if (!prefix || !rest || /\s/.test(prefix)) return undefined;
  return prefix;
}

/**
 * Model id without its provider prefix: `zai/glm-5.2` -> `glm-5.2`. Bare ids
 * and prefixless values pass through whole, so `gpt-5.2` matches `openai/gpt-5.2`
 * but two prefixed values only match when the trailing id matches. Undefined
 * only for empty input.
 */
export function modelIdFromValue(value: string): string | undefined {
  const { base } = parseModelWire(value);
  if (!base) return undefined;
  const slash = base.indexOf("/");
  if (slash <= 0 || slash === base.length - 1) return base;
  return base.slice(slash + 1).trim() || base;
}

function hasModelParams(label: string): boolean {
  return /\[[^\]]*[=:][^\]]*\]/.test(label);
}

function isRawWireSlug(label: string): boolean {
  // slug-like: no spaces, mostly lowercase/digits/dashes, optional params
  return /^[a-z0-9][a-z0-9._/-]*(?:\[[^\]]*\])?$/i.test(label) && !/\s/.test(label);
}

function prettifyModelWireId(wire: string, defaultLabel = "Default"): string {
  if (!wire) return defaultLabel;
  if (/^default(\[.*\])?$/i.test(wire) || /^auto$/i.test(wire)) return defaultLabel;

  const match = wire.match(/^([^[\]]+?)\s*\[([^\]]*)\]\s*$/);
  const base = (match?.[1] ?? wire).trim();
  const params = match?.[2] ?? "";
  const extras = formatModelParams(params);
  const baseLabel = humanizeModelBase(base);

  if (!extras.length) return baseLabel;
  const filtered = extras.filter((part) => {
    const p = part.toLowerCase();
    const b = baseLabel.toLowerCase();
    return !b.includes(p) && !(p === "fast" && /-?fast$/i.test(base));
  });
  return filtered.length ? `${baseLabel} · ${filtered.join(" · ")}` : baseLabel;
}

/** Cursor (and others) rename the same knob per model: effort ↔ reasoning ↔ thinking. */
const EFFORT_PARAM_IDS = new Set([
  "effort",
  "reasoning",
  "thinking",
  "thought_level",
  "reasoning_effort",
]);
const FAST_PARAM_IDS = new Set(["fast", "fast_mode"]);
const CONTEXT_PARAM_IDS = new Set(["context", "context_size"]);

export type ModelParamFamily = "fast" | "effort" | "context";

export function modelParamFamily(id: string): ModelParamFamily | null {
  const key = id.trim().toLowerCase();
  if (FAST_PARAM_IDS.has(key)) return "fast";
  if (EFFORT_PARAM_IDS.has(key)) return "effort";
  if (CONTEXT_PARAM_IDS.has(key)) return "context";
  return null;
}

const EFFORT_VALUE_ALIASES: Record<string, string[]> = {
  none: ["none", "off", "0", "false"],
  low: ["low"],
  medium: ["medium", "med"],
  high: ["high"],
  "extra-high": ["extra-high", "xhigh", "extra_high", "extrahigh"],
  xhigh: ["xhigh", "extra-high", "extra_high", "extrahigh"],
  max: ["max"],
};

/** Map a stored effort value onto an option list the agent currently exposes. */
export function mapEffortParamValue(value: string, allowed?: string[]): string {
  const raw = value.trim();
  if (!raw) return raw;
  if (!allowed?.length) return raw;
  if (allowed.includes(raw)) return raw;
  const lower = raw.toLowerCase();
  const allowedLower = new Map(allowed.map((v) => [v.toLowerCase(), v]));
  if (allowedLower.has(lower)) return allowedLower.get(lower)!;
  for (const [canonical, aliases] of Object.entries(EFFORT_VALUE_ALIASES)) {
    if (aliases.includes(lower) || canonical === lower) {
      for (const alias of [canonical, ...aliases]) {
        const hit = allowedLower.get(alias);
        if (hit) return hit;
      }
    }
  }
  // Don't send a value the agent doesn't expose (breaks mid-session model switches).
  return "";
}

/** Resolve a value for an exposed config option id from a loose params map (alias-aware). */
export function resolveModelParamValue(
  optId: string,
  params: Record<string, string>,
  allowedValues?: string[],
): string | undefined {
  const direct = params[optId];
  if (direct != null && direct !== "") {
    return modelParamFamily(optId) === "effort"
      ? mapEffortParamValue(direct, allowedValues)
      : direct;
  }
  const family = modelParamFamily(optId);
  if (!family) return undefined;
  for (const [key, value] of Object.entries(params)) {
    if (value === "" || modelParamFamily(key) !== family) continue;
    return family === "effort" ? mapEffortParamValue(value, allowedValues) : value;
  }
  return undefined;
}

/**
 * Re-key stored params onto currently exposed option ids (effort→reasoning, etc.).
 * Drops families the agent no longer exposes (e.g. Composer without Effort).
 */
export function migrateModelParamValues(
  params: Record<string, string>,
  exposed: Array<{ id: string; options?: Array<{ value: string }>; currentValue?: string }>,
): Record<string, string> {
  const next: Record<string, string> = {};
  for (const opt of exposed) {
    const allowed = opt.options?.map((o) => o.value);
    const value = resolveModelParamValue(opt.id, params, allowed);
    if (value != null && value !== "") next[opt.id] = value;
    else if (opt.currentValue != null && opt.currentValue !== "") next[opt.id] = String(opt.currentValue);
  }
  return next;
}

function formatModelParams(params: string): string[] {
  if (!params.trim()) return [];
  const out: string[] = [];
  for (const piece of params.split(",")) {
    const [rawKey, ...rest] = piece.split("=");
    const key = (rawKey ?? "").trim().toLowerCase();
    const val = rest.join("=").trim().toLowerCase();
    if (!key) continue;
    if (modelParamFamily(key) === "fast") {
      if (val === "true" || val === "1" || val === "yes") out.push("Fast");
      continue;
    }
    if (modelParamFamily(key) === "context" && val) {
      out.push(val.toUpperCase());
      continue;
    }
    if (modelParamFamily(key) === "effort" && val) {
      const effortMap: Record<string, string> = {
        none: "None",
        low: "Low",

        medium: "Medium",
        high: "High",
        "extra-high": "Extra High",
        xhigh: "Extra High",
        max: "Max",
      };
      out.push(effortMap[val] ?? capitalizeToken(val));
      continue;
    }
    if (val === "true" || val === "1") {
      out.push(capitalizeToken(key));
      continue;
    }
    if (!val || val === "false" || val === "0") continue;
    out.push(`${capitalizeToken(key)} ${val}`);
  }
  return out;
}

function humanizeModelBase(base: string): string {
  const tail = base.includes("/") ? base.split("/").pop()! : base;
  // Keep version-like tokens with dots intact: grok-4.5 → Grok 4.5
  return tail
    .split(/[-_]+/)
    .filter(Boolean)
    .map((token) => {
      if (/^\d+(\.\d+)*$/.test(token)) return token;
      if (/^\d+m$/i.test(token)) return token.toUpperCase();
      const known: Record<string, string> = {
        gpt: "GPT",
        claude: "Claude",
        opus: "Opus",
        sonnet: "Sonnet",
        haiku: "Haiku",
        codex: "Codex",
        composer: "Composer",
        cursor: "Cursor",
        grok: "Grok",
        sol: "Sol",
        terra: "Terra",
        kimi: "Kimi",
        xhigh: "Extra High",
        fast: "Fast",
        high: "High",
        medium: "Medium",
        none: "None",
      };
      return known[token.toLowerCase()] ?? capitalizeToken(token);
    })
    .join(" ");
}

function capitalizeToken(token: string): string {
  if (!token) return token;
  return token.charAt(0).toUpperCase() + token.slice(1);
}

export interface ChatThemeDto {
  id: string;
  name: string;
  /** Legacy unused column; folder cwd lives on sessions. */
  path: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface SlashCommandDto {
  name: string;
  description: string;
  /** Agent command expects text after the command name. */
  requiresInput?: boolean;
  inputHint?: string;
  /** ACP/harness tag when present (`skill`, …). */
  kind?: string;
  /** From the user's `.cursor/commands` or `.cursor/skills` on disk. */
  local?: boolean;
}

/**
 * A skill the built-in agent found for a folder: one shipped with the app
 * (`builtin`) or one sitting in a configured skill folder. The board's
 * new-task form lists these while nothing is attached yet: the task's first
 * message is what later invokes one, so the form needs the name, what the skill
 * is for, and the mode it runs in — a `hidden` one is no slash command.
 */
export interface BuiltinSkillDto {
  name: string;
  description: string;
  /** Effective mode (`listSkills` reports the configured one, default `listed`). */
  mode: SkillMode;
  /** Shipped with the app instead of found on disk. */
  builtin?: boolean;
}

/** Later lists win on the same name; empty lists are ignored so a stale GET cannot shrink the menu. */
export function mergeSlashCommandLists(
  ...lists: Array<SlashCommandDto[] | undefined>
): SlashCommandDto[] {
  const byName = new Map<string, SlashCommandDto>();
  for (const list of lists) {
    if (!list?.length) continue;
    for (const cmd of list) {
      const name = cmd.name.trim().replace(/^\//, "");
      if (!name) continue;
      const key = name.toLowerCase();
      const prev = byName.get(key);
      const next: SlashCommandDto = { ...cmd, name };
      if (prev?.local || cmd.local) next.local = true;
      if (prev?.kind === "skill" || cmd.kind === "skill") next.kind = "skill";
      byName.set(key, next);
    }
  }
  return [...byName.values()];
}

/** Token/context usage reported by the harness via ACP `usage_update`. */
export interface AcpUsage {
  /** Model context window size in tokens (if the harness reports it). */
  contextWindow?: number;
  /** Tokens currently/estimated used in the context window. */
  usedTokens?: number;
  inputTokens?: number;
  outputTokens?: number;
  /**
   * Input tokens served from the provider's prompt cache. They are still part
   * of `inputTokens`; this is the cheap subset, reported separately because it
   * is what actually costs time (and often money).
   */
  cachedInputTokens?: number;
  /**
   * Requests whose head went out byte-for-byte unchanged and whose prefix the
   * provider still billed in full. Kept apart from the rest of the uncached
   * input because nothing on our side can make them cheaper: the prompt cache
   * belongs to the upstream node the request happened to reach. Chat b4e9586d
   * paid 72 260 tokens at 0 % ninety-seven seconds after the same bytes were
   * served from cache.
   */
  coldMisses?: number;
  /** Input tokens those requests were billed for. */
  coldMissTokens?: number;
  /** Cumulative cost (currency units) if the harness reports it. */
  cost?: number;
  /** Original harness payload, kept for fields we don't normalize. */
  raw?: unknown;
}

/**
 * A chat's model spend to date — what the token panel's in/cached/out rows count.
 * It belongs to the chat, not to the agent session that happened to bill it: an
 * edit or a regenerate opens a fresh session (`preferResume: false`), and a
 * counter starting at zero there made the panel hand back money the chat had
 * already spent (chat 74dadea4: 54.7M input tokens across four sessions on one
 * day, 3.8M of them on the panel). So the harness hands these totals to the
 * agent at boot, and a session only ever adds to them.
 */
export type AcpSpendTotals = {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  coldMisses?: number;
  coldMissTokens?: number;
};

/** File attached to a board task when it was created (absolute server path). */
export interface TaskAttachmentDto {
  name: string;
  path: string;
}

export interface SessionDto {
  id: string;
  title: string;
  provider: AgentProvider;
  cwd: string;
  mode: AgentMode;
  status: SessionStatus;
  acpSessionId: string | null;
  themeId: string | null;
  sortOrder: number;
  /** Pinned sessions float to the top of the sidebar. */
  pinned: boolean;
  /** Archived sessions are hidden from the main tree (Архив section). */
  archived: boolean;
  /** Starred on its board: the card wears a small heart and the board's
   *  Favorites section lists it. Favouriting is not activity — the row's
   *  `updatedAt` (the Wait lane's order) does not move for it. */
  favorite: boolean;
  /** Board partition: null = regular chat; a value = task on that board.
   *  Board tasks never show in the chat tree or global search. */
  boardId: string | null;
  /** Task description written at creation: card text and the prefill for the
   *  first message. Null for regular chats. */
  taskDescription: string | null;
  /** Files attached to the task at creation. Stored under acpio's own data
   *  folder (not the task's cwd) and attached to its first turn. */
  taskAttachments?: TaskAttachmentDto[];
  /** Server-set when the board task's first turn starts (Todo ⇄ Wait split). */
  startedAt: string | null;
  /** Set while the user considers the task finished (Wait ⇄ Done). Board Done
   *  lanes read newest-first off this, so `sortOrder` is a Todo-lane thing. */
  doneAt: string | null;
  /** The board column the reader put this card in by hand; null = the column
   *  follows the lifecycle (`boardColumnOf`). Cleared by a claimed turn unless
   *  the column keeps its cards while the agent runs. */
  boardColumnId: string | null;
  /** MCP server ids disabled for THIS chat only (global list still applies to others). */
  mcpDisabledIds: string[];
  /** Token/context usage reported by the harness via ACP (null until/if reported). */
  usage?: AcpUsage | null;
  /** Board task this chat belongs to (null = a regular chat). Children of a
   *  task carry their task id even though they are not cards themselves. */
  taskId?: string | null;
  /** Flow node this chat was opened for (a stage chat). Null = outside the flow. */
  nodeId?: string | null;
  /** Chat that spawned this one (orchestrator → child). */
  parentSessionId?: string | null;
  /** For a board card: the chat that leads its task — what a click on the card
   *  opens. Equals the card's own id when the card row IS the chat (a plain
   *  task or a task created with its own orchestrator chat); another chat's id
   *  when one orchestrator leads several tasks; null when the task has no chat. */
  leadSessionId?: string | null;
  /** Flow stage of the task (id + rendered title) — the badge on the card. */
  stage?: { id: string; title: string } | null;
  /** Board frame of a task chat, filled by the chat list (`enrichTaskChats`):
   *  the task this chat works for, or the tasks an orchestrator leads. The
   *  chat header and the tree build the way back to the board from it. */
  tasks?: { id: string; title: string; boardId: string }[];
  /** Whether this chat is an orchestrator (leads a task in a workspace): the
   *  builtin agent freezes that into its head at the first turn. */
  orchestrator?: boolean;
  /** Whether this chat's task lives in a workspace folder (false for a task of
   *  a plain board folder; absent on a regular chat). */
  workspace?: boolean;
  /** Model pinned to this chat: resolved from settings when the chat is
   *  created, then changed only by an explicit pick inside the chat.
   *  Empty/null → settings default for the harness (legacy rows). */
  model?: string | null;
  /** Parameter picker values for this chat's model (pinned with the model). */
  modelParams?: Record<string, string> | null;
  createdAt: string;
  updatedAt: string;
  /** Timestamp of the latest message in the session (falls back to createdAt). */
  lastMessageAt: string;
}

export interface GitChangedFileDto {
  path: string;
  index: string;
  worktree: string;
  staged: boolean;
  unstaged: boolean;
  /** Both halves together: what a folder row and the header count. */
  additions: number;
  deletions: number;
  /** The index against HEAD — the change the staged list shows for this file. */
  stagedAdditions: number;
  stagedDeletions: number;
  /** The disk against the index — the unstaged half of the same file. */
  unstagedAdditions: number;
  unstagedDeletions: number;
}

export interface GitStatusDto {
  repo: boolean;
  root: string;
  branch: string;
  dirty: boolean;
  conflict: boolean;
  branches: string[];
  files: GitChangedFileDto[];
  stagedCount: number;
  unstagedCount: number;
  additions: number;
  deletions: number;
  stashCount: number;
  /** Commits on HEAD not in the upstream (unpushed). */
  aheadCount: number;
  /** Commits on the upstream not in HEAD (unpulled). */
  behindCount: number;
  /**
   * Local branches the app will not delete: the checked-out one and the
   * repository's main one. The delete button is hidden for these, and the
   * delete route refuses them independently.
   */
  protectedBranches: string[];
}

export interface GitCommitDto {
  hash: string;
  shortHash: string;
  parents: string[];
  subject: string;
  author: string;
  date: string;
  /**
   * Graph line the row is drawn on: 0 = a tip, deeper = a side line of a merge.
   * Assigned where the list is drawn — the history list walks the commits it has
   * loaded, so the graph stays continuous as older pages arrive.
   */
  depth?: number;
  merge: boolean;
  /** Branch and remote ref tips pointing at this commit. */
  refs: string[];
}

/**
 * One page of git history: the commits themselves, the local commits of the
 * checked-out branch, and the branches the history filter can pick from.
 */
export interface GitLogPageDto {
  commits: GitCommitDto[];
  /** Upstream..HEAD commits; only the first page carries them. */
  outgoing?: GitCommitDto[];
  /** Another page follows — the list asks for it when the reader scrolls. */
  hasMore: boolean;
  /** Local branch names first, then remote ones, each group alphabetical. */
  branches: string[];
}

export type GitCommitFileStatus =
  | "added"
  | "modified"
  | "deleted"
  | "renamed"
  | "copied"
  | "typeChanged"
  | "other";

export interface GitCommitFileDto {
  path: string;
  oldPath?: string;
  status: GitCommitFileStatus;
  additions: number;
  deletions: number;
}

export interface GitCommitDetailDto {
  hash: string;
  shortHash: string;
  subject: string;
  body: string;
  author: string;
  authorEmail: string;
  date: string;
  parents: string[];
  parentShortHashes: string[];
  files: GitCommitFileDto[];
  additions: number;
  deletions: number;
  modifiedCount: number;
  addedCount: number;
  deletedCount: number;
}

/**
 * A command the agent started in the background through acpio's own MCP server
 * (`apps/server/src/services/backgroundJobs.ts`). Jobs live in the server's
 * memory: a restart drops the rows, the output they captured included.
 */
export type BackgroundJobStatus = "running" | "exited" | "killed" | "failed";

export interface BackgroundJobDto {
  id: string;
  /** Chat that started the job — the composer chip filters on it. */
  sessionId: string;
  /** Title of that chat at the time it is listed, so a row needs no join. */
  sessionTitle: string;
  cwd: string;
  label: string;
  script: string;
  /**
   * File the job's stdout+stderr is appended to. The agent reads it with the
   * ordinary `read` (windows) and `grep`, so the job output is not trapped in
   * an MCP call — the folder is per chat and readable outside the cwd.
   */
  logPath: string;
  /** Shell process id while it runs; null once it is reaped. */
  pid: number | null;
  status: BackgroundJobStatus;
  exitCode: number | null;
  startedAt: number;
  endedAt: number | null;
  /** Bytes captured so far; the reader asks for the text itself. */
  outputBytes: number;
}

/** MCP server acpio hands every chat: the agent's own background runner. */
export const BG_MCP_SERVER_NAME = "acpio_bg";
/**
 * Path of the in-process MCP endpoint that serves it. It sits under `/api` so
 * the server's remote-access gate covers it like every other API route.
 */
export const BG_MCP_PATH = "/api/mcp/bg";
/**
 * Id of the background runner in the app's own MCP lists. Built-in servers have
 * no user-editable endpoint: the registry below carries the path, and the
 * server rewrites the url with the live port and this boot's token right before
 * `session/new` (`resolveBackgroundMcp` in `services/backgroundJobs.ts`).
 */
export const BG_MCP_SERVER_ID = "builtin:acpio_bg";

/** Every MCP server acpio provides itself, in the order the lists show them. */
const BUILTIN_MCP_SERVERS: McpServerConfig[] = [
  {
    id: BG_MCP_SERVER_ID,
    name: BG_MCP_SERVER_NAME,
    enabled: true,
    type: "remote",
    url: `http://127.0.0.1${BG_MCP_PATH}`,
  },
];

/**
 * The built-in servers with the global switch applied: an id listed in
 * `mcpBuiltinDisabledIds` is off, an absent one inherits `enabled` (on). They
 * are ordinary `McpServerConfig`s, so a folder override or a chat's own
 * `mcpDisabledIds` reaches them exactly like a user-configured server.
 */
export function builtinMcpServers(
  settings: { mcpBuiltinDisabledIds?: string[] } | null | undefined,
): McpServerConfig[] {
  const off = new Set(settings?.mcpBuiltinDisabledIds ?? []);
  return BUILTIN_MCP_SERVERS.map((s) => ({ ...s, enabled: !off.has(s.id) }));
}

/**
 * The server Settings → MCP suggests until the reader adds it: Playwright's
 * browser automation server. A suggestion, not a built-in — nothing attaches it
 * until the "add" button writes it into `mcpServers` like a server typed by
 * hand, which is also why `isPlaywrightMcpServer` exists: someone who already
 * configured it (under any name) never sees the suggestion again.
 */
export const PLAYWRIGHT_MCP_ID = "mcp-playwright";

/** The suggestion's own config: `npx @playwright/mcp@latest` over stdio. */
export function playwrightMcpServer(): McpServerConfig {
  return {
    id: PLAYWRIGHT_MCP_ID,
    name: "playwright",
    enabled: true,
    type: "stdio",
    command: "npx",
    args: ["@playwright/mcp@latest"],
  };
}

/** True when a server is Playwright's — by id, name, command, args or url. */
export function isPlaywrightMcpServer(server: McpServerConfig): boolean {
  if (server.id === PLAYWRIGHT_MCP_ID) return true;
  return [server.name, server.command, ...(server.args ?? []), server.url]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
    .includes("playwright");
}

/** Whether the list already carries the server the suggestion offers. */
export function hasPlaywrightMcp(servers: McpServerConfig[] | undefined): boolean {
  return (servers ?? []).some(isPlaywrightMcpServer);
}

/** Tool names as the endpoint publishes them. */
export const BG_MCP_TOOLS = ["run", "job"] as const;
export type BgMcpTool = (typeof BG_MCP_TOOLS)[number];

/**
 * Name of an `acpio_bg` tool as the model reads it. Both MCP clients acpio
 * talks to spell it `mcp__<server>_<tool>`, and the completion note names the
 * tools the agent should call, so the spelling is built in one place.
 */
export function bgMcpToolName(tool: BgMcpTool): string {
  return `mcp__${BG_MCP_SERVER_NAME}_${tool}`;
}

export function isBackgroundJobRunning(job: BackgroundJobDto): boolean {
  return job.status === "running";
}

/** One chat's jobs, newest first — what the composer chip lists. */
export function backgroundJobsForSession(
  jobs: BackgroundJobDto[],
  sessionId: string | null | undefined,
): BackgroundJobDto[] {
  if (!sessionId) return [];
  return jobs
    .filter((job) => job.sessionId === sessionId)
    .sort((a, b) => b.startedAt - a.startedAt);
}

/** Running jobs first, newest first inside each group — the tasks page order. */
export function sortBackgroundJobs(jobs: BackgroundJobDto[]): BackgroundJobDto[] {
  return jobs.slice().sort((a, b) => {
    const running = Number(isBackgroundJobRunning(b)) - Number(isBackgroundJobRunning(a));
    return running !== 0 ? running : b.startedAt - a.startedAt;
  });
}

export interface MessagePartDto {
  id: string;
  messageId: string;
  type: MessagePartType;
  order: number;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface MessageDto {
  id: string;
  sessionId: string;
  role: "user" | "assistant" | "system";
  createdAt: string;
  /** Who put this message in the transcript: `human` (typed in the composer),
   *  `orchestrator` (the stage move's auto-chat brief or a task push) or
   *  `chat:<id>` (another chat's tool). Null/absent on legacy rows = `human`. */
  origin?: string | null;
  /**
   * When the reader rewrote this message. An edit replaces the message and every
   * reply after it, so the thread carries one bubble that says it is no longer
   * what was first sent.
   */
  editedAt?: string | null;
  parts: MessagePartDto[];
}

export interface SessionDetailDto extends SessionDto {
  messages: MessageDto[];
  slashCommands?: SlashCommandDto[];
  /**
   * User messages waiting in the server's turn queue behind the running turn
   * (`chat_send` into a busy chat), in the order they will run. They are
   * already rows of the transcript, but the reader sees them in the composer's
   * queue until their own turn takes the runtime.
   */
  queuedMessageIds?: string[];
}

// ── Board workspaces: tasks, flow, resources ────────────────────────────────

/** A flow node: a stage chat (the server opens a chat for it on the move) or
 *  a decision the orchestrator takes on its own (no chat is opened). */
export interface FlowNode {
  id: string;
  title: string;
  kind: "chat" | "decision";
  instructions: string;
  agent?: string;
  model?: string;
  /** Position on the flow canvas; absent = the canvas lays the node out by layers. */
  x?: number;
  y?: number;
}

/** A transition between nodes; `human` needs a recorded approval before an
 *  agent may take it (a person in the UI is the approval). */
export interface FlowEdge {
  from: string;
  to: string;
  gate: "auto" | "human";
  /** When to take this edge, in words: a note for the person on the graph and
   *  for the orchestrator reading `flow.md`. Not an executable rule. */
  when?: string;
}

export interface FlowBody {
  nodes: FlowNode[];
  edges: FlowEdge[];
}

/** A partial flow for `flow_edit` drafts: top-level arrays replace wholesale. */
export interface FlowPatch {
  nodes?: FlowNode[];
  edges?: FlowEdge[];
}

/** Apply a draft's patch to a flow body. Shared so the preview the person
 *  sees before accepting draws the very body an accept would save. */
export function applyFlowPatch(base: FlowBody, patch: FlowPatch): FlowBody {
  return {
    // An agent's patch names nodes without canvas coordinates: keeping the old
    // position of a node with the same id stops the graph from jumping.
    nodes: patch.nodes
      ? patch.nodes.map((n) => {
          if (n.x != null && n.y != null) return n;
          const prev = base.nodes.find((b) => b.id === n.id);
          return prev && prev.x != null && prev.y != null ? { ...n, x: prev.x, y: prev.y } : n;
        })
      : base.nodes,
    // The same for an edge's condition: a draft that replaces the edges
    // wholesale keeps the wording the person wrote on a surviving edge.
    edges: patch.edges
      ? patch.edges.map((e) => {
          if (e.when != null) return e;
          const prev = base.edges.find((b) => b.from === e.from && b.to === e.to);
          return prev?.when != null ? { ...e, when: prev.when } : e;
        })
      : base.edges,
  };
}

export interface FlowVersionDto {
  cwd: string;
  version: number;
  body: FlowBody;
  author: string;
  reason: string;
  createdAt: string;
}

export type FlowDraftStatus = "draft" | "accepted" | "rejected" | "stale";

export interface FlowDraftDto {
  id: string;
  cwd: string;
  baseVersion: number;
  patch: FlowPatch;
  author: string;
  reason: string;
  status: FlowDraftStatus;
  createdAt: string;
  updatedAt: string;
}

/** A reusable flow: one of the standard templates shipped with acpio or one
 *  the person saved from a workspace's flow. */
export interface FlowTemplateDto {
  id: string;
  name: string;
  description: string;
  body: FlowBody;
  /** Shipped with acpio — always listed, cannot be deleted. */
  builtin: boolean;
  createdAt: string | null;
}

export type WorkspaceEnvState = "new" | "ready" | "used" | "unknown";

export interface WorkspaceEnvDto {
  id: string;
  cwd: string;
  path: string;
  state: WorkspaceEnvState;
  taskId: string | null;
  createdAt: string;
  updatedAt: string;
}

/** An env as the workspace dialog lists it: the row, who holds it, its ports. */
export interface WorkspaceEnvItemDto extends WorkspaceEnvDto {
  /** Title of the task holding the env, when it is taken. */
  taskTitle: string | null;
  /** Ports leased for the env. */
  ports: string[];
  /** Whether the env folder is still on disk. */
  exists: boolean;
}

export interface WorkspaceDto {
  cwd: string;
  /** Off pauses the workspace: it stays a workspace with its flow and settings,
   *  but the board treats its folders as plain ones until it is turned on again. */
  enabled: boolean;
  /** Latest flow version of the workspace (0 = no flow saved yet). */
  flowVersion: number;
  /** Free-form description — the text of `.acpio/workspace.md` (repo links,
   *  how to bring the env up, agreements). Read by the orchestrator, written
   *  by the person in the workspace settings. */
  description: string;
  canCreateTasks: boolean;
  maxActiveTasks: number | null;
  maxChildChats: number | null;
  /** The only scarce thing the server itself hands out: ports for a task. */
  portFrom: number;
  portTo: number;
  portsPerTask: number;
  drafts: FlowDraftDto[];
  createdAt: string;
  updatedAt: string;
}

export type BoardTaskState = "open" | "closed";

export interface BoardTaskDto {
  id: string;
  boardId: string;
  /** Workspace folder this task belongs to (the board folder's cwd). */
  cwd: string;
  title: string;
  description: string;
  flowVersion: number | null;
  nodeId: string | null;
  /** Chat that leads the task (null = no orchestrator). */
  leadSessionId: string | null;
  createdBySessionId: string | null;
  sourceTaskId: string | null;
  /** `data/task-context/<id>` — the folder `.acpio/context` points at. */
  contextDir: string;
  externalRef: string | null;
  state: BoardTaskState;
  createdAt: string;
  updatedAt: string;
}

export interface TaskEventDto {
  id: string;
  taskId: string;
  /** created|move|approve|ask|answer|closed|reopened|orch|note */
  kind: string;
  fromNode: string | null;
  toNode: string | null;
  /** `human` or a session id. */
  by: string;
  note: string;
  payload: unknown;
  at: string;
}

/** One task in the orchestrator's task list inside the card pane. */
export interface TaskSummaryDto {
  id: string;
  title: string;
  state: BoardTaskState;
  stage: { id: string; title: string } | null;
}

/** Everything the task peek inspector draws. */
export interface TaskDetailDto {
  task: BoardTaskDto;
  chats: SessionDto[];
  events: TaskEventDto[];
  env: WorkspaceEnvDto | null;
  flow: FlowVersionDto | null;
  stage: { id: string; title: string } | null;
  /** Tasks led by this task's orchestrator (the current one included). */
  orchestratorTasks?: TaskSummaryDto[];
  /** Tasks this one reads from (`from/<id>` junctions). */
  fromTasks: string[];
  /** Files of the task's context folder (`data/task-context/<id>`). */
  context: TaskContextFileDto[];
  /** Ports the task's environment holds (from `resource_leases`). */
  ports: string[];
  /** Children spawned by the task's orchestrator (`parentSessionId` chats). */
  workspace: WorkspaceDto | null;
}

/** One entry of a task's context folder: a file, or a `from/<id>` junction. */
export interface TaskContextFileDto {
  /** Path relative to the context folder, `/`-separated; a junction ends with `/`. */
  path: string;
  size: number;
  link: boolean;
  /** For a `from/<id>` junction — the title of the task it points at. */
  title?: string;
}

/** A remark or question's anchor to the Markdown it was selected in. Offsets and
 *  context refer to the normalized plain text of `rev`; `detached` says the text
 *  could no longer be found unambiguously after an edit. */
export interface FeedbackAnchorDto {
  quote: string;
  prefix: string;
  suffix: string;
  section: string;
  rev: string;
  start: number;
  end: number;
  detached: boolean;
}

export interface FeedbackMessageDto {
  role: "human" | "agent";
  round: number;
  text: string;
}

/** One discussion branch on a Markdown file: a human remark/question and the
 *  agent's answers. The checkbox is the person's: only they resolve it. */
export interface FeedbackThreadDto {
  id: string;
  resolved: boolean;
  quote: string | null;
  anchor: FeedbackAnchorDto | null;
  messages: FeedbackMessageDto[];
}

/** A Markdown file's feedback journal across all review rounds. */
export interface FeedbackJournalDto {
  /** The commented Markdown file, as the caller names it. */
  file: string;
  /** The journal itself: beside a context report or under `.acpio/feedback`. */
  journalPath: string;
  round: number;
  threads: FeedbackThreadDto[];
}

export type FeedbackActionDto =
  | { action: "add"; text: string; quote?: string; prefix?: string; suffix?: string; section?: string }
  | { action: "edit"; threadId: string; text: string }
  | { action: "delete"; threadId: string }
  | { action: "reply"; threadId: string; text: string }
  | { action: "resolve"; threadId: string }
  | { action: "reopen"; threadId: string; text?: string }
  | { action: "next_round" };

export type FeedbackThreadState = "waiting_agent" | "waiting_human" | "resolved";

/** Derived from the checkbox and the last message: the agent answers, the
 *  person checks the box; no separate state field can drift from those two. */
export function feedbackThreadState(thread: FeedbackThreadDto): FeedbackThreadState {
  if (thread.resolved) return "resolved";
  const last = thread.messages[thread.messages.length - 1];
  return last?.role === "agent" ? "waiting_human" : "waiting_agent";
}

export type WsServerEvent =
  | { type: "session.updated"; sessionId: string; session: SessionDto }
  | { type: "session.usage"; sessionId: string; usage: AcpUsage }
  | { type: "message.created"; sessionId: string; message: MessageDto }
  /** The server-side turn queue of a chat changed: prompts waiting behind the
   *  running turn, in the order they will run. */
  | { type: "session.queue"; sessionId: string; messageIds: string[] }
  | {
      type: "part.appended";
      sessionId: string;
      messageId: string;
      part: MessagePartDto;
    }
  | {
      type: "part.updated";
      sessionId: string;
      messageId: string;
      part: MessagePartDto;
    }
  | {
      type: "permission.request";
      sessionId: string;
      requestId: string;
      payload: Record<string, unknown>;
    }
  | {
      type: "question.request";
      sessionId: string;
      requestId: string;
      kind: "ask_question" | "create_plan" | "switch_mode" | "context_drift";
      payload: Record<string, unknown>;
    }
  | {
      type: "commands.updated";
      sessionId: string;
      commands: SlashCommandDto[];
    }
  | {
      type: "agent.availability";
      provider: AgentProvider;
      available: boolean;
    }
  | {
      type: "messages.truncated";
      sessionId: string;
      messages: MessageDto[];
    }
  | {
      type: "messages.replaced";
      sessionId: string;
      messages: MessageDto[];
    }
  | { type: "error"; sessionId?: string; message: string }
  | { type: "process.output"; sessionId: string; text: string; source?: "agent" | "shell" }
  | { type: "process.cleared"; sessionId: string }
  /** A board's columns changed — every open board replaces the config it shows. */
  | { type: "board.updated"; board: BoardDto }
  /** A background job appeared, changed status or was forgotten. */
  | { type: "bg.updated"; job: BackgroundJobDto }
  | { type: "bg.removed"; jobIds: string[] }
  | { type: "pong" };

export type WsClientEvent =
  | { type: "ping" }
  | { type: "subscribe"; sessionId: string }
  | { type: "unsubscribe"; sessionId: string }
  | { type: "process.input"; sessionId: string; data: string }
  | { type: "process.resize"; sessionId: string; cols: number; rows: number }
  | { type: "process.clear"; sessionId: string };

export interface ModelParamDto {
  id: string;
  name: string;
  currentValue?: string;
  options: Array<{ value: string; name: string }>;
}

/** Agent-side session that is not (yet) a row in the Acpio tree. */
export interface HarnessSessionDto {
  provider: AgentProvider;
  acpSessionId: string;
  cwd: string;
  title: string;
  updatedAt: string;
}

export interface AgentProbeResult {
  ok: boolean;
  provider: AgentProvider;
  command: string;
  message: string;
  details?: string;
  sessionId?: string;
  currentModel?: string;
  models?: ModelOption[];
  modelParams?: ModelParamDto[];
  modes?: Array<{ value: string; name: string }>;
}

export interface DiagnosticsDumpMeta {
  id: string;
  fileName: string;
  reason: string;
  createdAt: string;
  size: number;
  path: string;
}

export interface DiagnosticsDumpDto extends DiagnosticsDumpMeta {
  payload: Record<string, unknown>;
}

/**
 * What the built-in agent's wire log is doing right now. `summary` records one
 * line per request (hashes, key fingerprint, usage); `full` also writes every
 * request body to its own file. See `packages/adapter-builtin/src/wireLog.ts`.
 */
export type WireLogMode = "off" | "summary" | "full";

export interface WireLogStatusDto {
  mode: WireLogMode;
  /** `ACPIO_WIRE_LOG` pins the mode; the switch in Settings cannot move it. */
  forcedByEnv: boolean;
  /** Folder the dumps land in — the one Support asks for. */
  dir: string;
  /** Chats with a log file. */
  sessions: number;
  /** Every file in the folder, bodies included. */
  files: number;
  bytes: number;
}

/** Parse `base[k=v,k2=v2]` into base + params. */
export function parseModelWire(wire: string): { base: string; params: Record<string, string> } {
  const raw = (wire || "").trim();
  const match = raw.match(/^([^[\]]+?)\s*\[([^\]]*)\]\s*$/);
  if (!match) return { base: raw, params: {} };
  const params: Record<string, string> = {};
  for (const piece of (match[2] ?? "").split(",")) {
    const [k, ...rest] = piece.split("=");
    const key = (k ?? "").trim();
    if (!key) continue;
    params[key] = rest.join("=").trim();
  }
  return { base: (match[1] ?? "").trim(), params };
}

export function modelParamLabel(
  paramId: string,
  value: string,
  name?: string,
  labels?: { yes?: string; no?: string },
): string {
  const family = modelParamFamily(paramId) ?? inferParamFamily(paramId, name);
  const v = value.toLowerCase();
  if (family === "fast") {
    if (v === "true" || v === "1" || v === "yes") return "Fast";
    if (v === "false" || v === "0" || v === "no") return "Not Fast";
  }
  if (family === "effort") {
    const map: Record<string, string> = {
      none: "None",
      off: "Off",
      low: "Low",
      medium: "Medium",
      med: "Medium",
      high: "High",
      "extra-high": "Extra High",
      xhigh: "Extra High",
      extra_high: "Extra High",
      extrahigh: "Extra High",
      max: "Max",
      minimal: "Minimal",
      default: "Default",
    };
    if (map[v]) return map[v];
    const fromName = (name ?? "").trim().toLowerCase();
    if (fromName && map[fromName]) return map[fromName];
    return capitalizeToken(value);
  }
  if (name && name.trim() && name.trim() !== value) return name.trim();
  if (v === "true") return labels?.yes ?? "Yes";
  if (v === "false") return labels?.no ?? "No";
  // The prompt knob's own levels, for callers that have no display name to
  // show (a transcript notice) — a picker always keeps the agent's wording.
  if (paramId === "prompt_style") {
    const style: Record<string, string> = {
      high: "High",
      default: "Default",
      low: "Low",
      "extra-low": "Extra low",
      extra_low: "Extra low",
      extralow: "Extra low",
    };
    if (style[v]) return style[v];
  }
  return value;
}

function inferParamFamily(paramId: string, name?: string): ModelParamFamily | null {
  const blob = `${paramId} ${name ?? ""}`.toLowerCase();
  if (/\bfast\b/.test(blob)) return "fast";
  if (/effort|reason|thought|thinking/.test(blob)) return "effort";
  if (/\bcontext\b/.test(blob)) return "context";
  return null;
}

/**
 * One line of a chat's settings notice: what a switch in the composer changed.
 * `model` is the model pick itself; `param` is one agent config option that
 * moved with it (effort, context window, fast…).
 */
export interface ChatNoticeLine {
  kind: "model" | "param";
  /** Section name of a `param` line — the option's own title ("Effort"). */
  label?: string;
  from: string;
  to: string;
}

/**
 * Lines for the transcript's "settings changed" row: `old → new` for the model
 * and for every config option the switch moved.
 *
 * Options are compared by family, never by id: a model switch re-keys the same
 * knob (Cursor's `reasoning` ↔ `effort`), so a byte-level diff of the two maps
 * would print one setting twice — a line for the id that vanished and a line
 * for the one that appeared.
 *
 * No lines means "nothing happened": a pick that lands on the value the chat
 * already runs is not news, and neither is a value whose old one is unknown
 * (`? → high` says nothing a reader can use).
 */
export function chatSettingsNoticeLines(input: {
  beforeModel?: string | null;
  afterModel?: string | null;
  beforeParams?: Record<string, string> | null;
  afterParams?: Record<string, string> | null;
  models?: ModelOption[];
}): ChatNoticeLine[] {
  const lines: ChatNoticeLine[] = [];
  const beforeModel = (input.beforeModel ?? "").trim();
  const afterModel = (input.afterModel ?? "").trim();
  if (beforeModel && afterModel && beforeModel !== afterModel) {
    const label = (value: string) =>
      input.models?.find((m) => m.value === value)?.name?.trim() || value;
    lines.push({ kind: "model", from: label(beforeModel), to: label(afterModel) });
  }

  const keyOf = (id: string) => modelParamFamily(id) ?? id.trim().toLowerCase();
  const beforeValues = new Map<string, { id: string; value: string }>();
  for (const [id, raw] of Object.entries(input.beforeParams ?? {})) {
    const value = String(raw ?? "").trim();
    if (!value || beforeValues.has(keyOf(id))) continue;
    beforeValues.set(keyOf(id), { id, value });
  }
  for (const [id, raw] of Object.entries(input.afterParams ?? {})) {
    const value = String(raw ?? "").trim();
    if (!value) continue;
    const before = beforeValues.get(keyOf(id));
    if (!before || before.value === value) continue;
    // Two spellings of one value (`med` / `medium`) are not a change either.
    const from = modelParamLabel(before.id, before.value);
    const to = modelParamLabel(id, value);
    if (from === to) continue;
    lines.push({ kind: "param", label: modelParamSectionName(id), from, to });
  }
  return lines;
}

/** Flat `label: from → to · …` text of a notice — exports and previews. */
export function chatNoticeText(lines: ChatNoticeLine[], modelLabel: string): string {
  return lines
    .map((line) => {
      const label = line.kind === "model" ? modelLabel : (line.label ?? "");
      return label ? `${label}: ${line.from} → ${line.to}` : `${line.from} → ${line.to}`;
    })
    .join(" · ");
}

/** Prefer stable section titles for Cursor aliases (reasoning → Effort). */
export function modelParamSectionName(paramId: string, name?: string): string {
  // The built-in agent's prompt-side knob: its own title, never the raw id.
  if (paramId === "prompt_style") return "Prompt";
  const family = modelParamFamily(paramId) ?? inferParamFamily(paramId, name);
  if (family === "fast") return "Fast";
  if (family === "effort") return "Effort";
  if (family === "context") return name?.trim() || "Context";
  if (name && name.trim()) {
    const n = name.trim();
    if (/^fast$/i.test(n)) return "Fast";
    return n;
  }
  return paramId;
}

/** ACP tool `kind` values that denote a nested agent (subagent) invocation. */
const SUBAGENT_TOOL_KINDS = new Set([
  "task",
  "subagent",
  "explore",
  "browser",
  "generalPurpose",
  "ci-investigator",
  "bugbot",
  "security-review",
  "best-of-n",
]);

/**
 * Decide whether an ACP tool call runs a nested agent. Only the structured
 * `kind` field is consulted — never the free-text title. Kinds are per-agent:
 * Cursor reports its documented subagent tool kinds; agents that omit `kind`
 * (e.g. OMP) render as plain tool calls.
 */
export function isSubagentToolCall(kind: string): boolean {
  return SUBAGENT_TOOL_KINDS.has(kind.trim().toLowerCase());
}

/**
 * Titles that carry no tool identity: placeholders the agent emits when the
 * real name is unavailable ("Tool", "task") or a generic MCP label ("MCP: tool").
 * When the title is one of these the real tool name (`toolName`) must be shown
 * instead — see `toolDisplayTitle`.
 */
export function isGenericToolTitle(title: string): boolean {
  const value = title.trim();
  if (!value) return true;
  return /^(tool|task|subagent|агент|субагент|mcp\s*[:：]?\s*tool)$/i.test(value);
}

/** First meaningful subject from a tool call's args (Cursor sends no tool name). */
function subjectFromToolArgs(args: unknown): string {
  if (typeof args !== "object" || args === null) return "";
  const row = args as Record<string, unknown>;
  for (const key of ["query", "path", "command", "pattern", "text", "url", "searchText", "q"]) {
    const v = row[key];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return "";
}

/**
 * Best display name for a tool call: a meaningful agent-provided title wins;
 * otherwise fall back to the real tool name (which for MCP tools comes as
 * `mcp__<server>_<tool>` and loses its transport prefix), then to the call's
 * own subject (query/path/… — Cursor never sends the tool name for MCP tools).
 * Empty string when nothing carries a name — callers use their own "Tool" label.
 */
export function toolDisplayTitle(title: string, toolName?: string, args?: unknown): string {
  if (!isGenericToolTitle(title)) return title.trim();
  const name = (toolName ?? "").trim();
  if (name && !isGenericToolTitle(name)) {
    return name.startsWith("mcp__") ? name.slice("mcp__".length) : name;
  }
  const subject = subjectFromToolArgs(args);
  if (subject) return subject;
  return "";
}

