import { create } from "zustand";
import type {
  AgentProvider,
  AppLocale,
  AppSettings,
  BackgroundJobDto,
  BoardColumnDto,
  BoardDto,
  ChatThemeDto,
  MessageDto,
  MessagePartDto,
  ModelOption,
  ModelParamDto,
  ProjectMcpInfo,
  PromptDelivery,
  SessionDetailDto,
  SessionDto,
  SessionStatus,
  SlashCommandDto,
  TaskAttachmentDto,
  Theme,
  WorkspaceDto,
  WsServerEvent,
} from "@acpio/shared";
import {
  DEFAULT_SETTINGS,
  isModelAccessError,
  isShellSession,
  mergeClientAppSettings,
  modelProviderFromValue,
  SHELL_SESSION_PROVIDER,
  summarizeQuestionAnswer,
  titleFromTaskDescription,
  type AdapterMetaDto,
} from "@acpio/shared";
import { api } from "./api";
import { turnStillHasLiveTools } from "./assistantTurnTimeline.js";
import { groupByFolder } from "./sessionTitle";
import { createTranslator } from "./translator";
import { canonicalCwd } from "@acpio/shared";
import { migrateExpandedStepsMessageId } from "./expandedSteps";
import { applyAppearance } from "./appearance";
import {
  CHAT_PANE_MAX,
  chatSplitAllowed,
  readStoredChatPanes,
  sanitizeChatPanes,
  writeStoredChatPanes,
  type ChatPaneSlot,
} from "./chatPanes";
import { pickCreateProvider, isBuiltinFamilyAdapter, isBuiltinFamilyProvider, harnessNotConfiguredReason, type AgentAvailabilityMap, hasStoredAgentAvailability, markGateTransferSeen, readStoredAgentAvailability, writeStoredAgentAvailability } from "./harness";
import { rememberDiagnosticsError, submitAutoErrorDump } from "./diagnostics";
import {
  hydrateSessionSlashCommands,
  mergeIncomingSlashCommands,
  preferSessionSlashCommands,
  rememberSessionSlashCommands,
  slashCommandsKey,
  slashListStillLoading,
} from "./sessionSlashCommands";
import { readConsoleOpenSessions, removeConsoleOpenSession, persistConsoleOpen } from "./sessionConsole";
import { destroyConsoleTerminal } from "./consoleTerminalCache";
import {
  readGitPanelOpenSessions,
  removeGitPanelOpenSession,
  persistGitPanelOpen,
} from "./sessionGitPanel";
import {
  composerDraftSnapshot,
  forgetComposerDraft,
  seedComposerDrafts,
  setComposerDraftPersistSink,
} from "./composerDrafts";
import { readStoredPromptQueue, writeStoredPromptQueue } from "./promptQueueStorage";
import { boardFolderHoldsWaitPrompt } from "./boardFolderQueue";
import {
  readComposerModes,
  storeComposerMode,
  withComposerMode,
  type ComposerMode,
} from "./composerMode";

// Shell output is never persisted — drop legacy log key if present.
if (typeof window !== "undefined") {
  try {
    localStorage.removeItem("acpio.consoleLog.v1");
    // The git panel is docked only now; drop the removed side/full-screen choice.
    localStorage.removeItem("acpio.gitPanelPresentation.v1");
    // Catalogs cached before model options carried a `provider` field.
    localStorage.removeItem("acpio.modelsCatalog.v7");
    sessionStorage.removeItem("acpio.modelsCatalog.session.v1");
  } catch {
    /* ignore */
  }
}

const MODELS_CACHE_KEY = "acpio.modelsCatalog.v8";
const MODELS_CACHE_KEY_LEGACY = "acpio.modelsCatalog.v6";
const MODELS_SESSION_KEY = "acpio.modelsCatalog.session.v2";
const ACTIVE_SESSION_KEY = "acpio.activeSessionId";
/** Desktop tree collapse preference ("1" open, "0" collapsed). */
const SIDEBAR_OPEN_KEY = "acpio.sidebarOpen.v1";
/** The settings nav collapses independently of the chat tree, so it keeps its own. */
const SETTINGS_SIDEBAR_OPEN_KEY = "acpio.sidebarOpen.settings.v1";
/** The board's project rail folds on its own, and stays folded across a reload. */
const BOARD_RAIL_OPEN_KEY = "acpio.boardRailOpen.v1";
/** The folder each board's rail was narrowed to — remembered by the browser. */
const BOARD_FILTER_CWD_KEY = "acpio.boardFilterCwd.v1";

/** Which sidebar the live `sidebarOpen` flag describes. */
export type SidebarPanel = "tree" | "settings";
let activeSidebarPanel: SidebarPanel = "tree";
const SIDEBAR_OPEN_KEYS: Record<SidebarPanel, string> = {
  tree: SIDEBAR_OPEN_KEY,
  settings: SETTINGS_SIDEBAR_OPEN_KEY,
};
/** Soft TTL: serve instantly, refresh quietly in background after this. */
const MODELS_SOFT_TTL_MS = 30 * 60_000;
const MODELS_CLOUD_SOFT_TTL_MS = 30_000;
/** Hard TTL: force a blocking reload only after this. */
const MODELS_HARD_TTL_MS = 7 * 24 * 60_000;
const MODELS_CLOUD_HARD_TTL_MS = 2 * 60_000;

/** Meta of a registered adapter (falls back to cursor-like when not loaded). */
export function adapterMeta(provider: AgentProvider): AdapterMetaDto | undefined {
  return useAppStore.getState().adapters.find((a) => a.id === provider);
}

function modelsHardTtl(provider: AgentProvider): number {
  return adapterMeta(provider)?.cloudCatalog ? MODELS_CLOUD_HARD_TTL_MS : MODELS_HARD_TTL_MS;
}

function modelsSoftTtl(provider: AgentProvider): number {
  return adapterMeta(provider)?.cloudCatalog ? MODELS_CLOUD_SOFT_TTL_MS : MODELS_SOFT_TTL_MS;
}

export type ModelsCatalog = {
  provider: AgentProvider;
  models: ModelOption[];
  modelParams: ModelParamDto[];
  /** Session modes (Agent / Plan / Ask) when the agent supports them. */
  modes: Array<{ value: string; name: string }>;
  currentModel?: string;
  at: number;
};

/** Cursor trio must not stick to OMP catalogs after an agent switch. */
export function sanitizeCatalogModes(
  provider: AgentProvider,
  modes: Array<{ value: string; name: string }> | undefined | null,
): Array<{ value: string; name: string }> {
  const list = Array.isArray(modes) ? modes : [];
  if (provider === "cursor") {
    return list.filter(
      (m) => m.value === "agent" || m.value === "plan" || m.value === "ask",
    );
  }
  // OMP only advertises a lone "default" — never a switcher.
  return [];
}

export function cachedModelsFor(provider: AgentProvider): ModelsCatalog | null {
  const sessionHit = readSessionModelsMap()[provider];
  if (sessionHit?.models.length) return sessionHit;
  const active = useAppStore.getState().modelsCatalog;
  if (active?.provider === provider && active.models.length) return active;
  return readStoredModelsCatalog(provider);
}

type ModelsCatalogMap = Partial<Record<AgentProvider, ModelsCatalog>>;

type PendingPermission = {
  sessionId: string;
  requestId: string;
  payload: Record<string, unknown>;
};

/** Live socket status — drives the header chip. */
export type ConnectionState = "connecting" | "open" | "reconnecting" | "offline";

type PendingQuestion = {
  sessionId: string;
  requestId: string;
  kind: "ask_question" | "create_plan" | "switch_mode" | "context_drift";
  payload: Record<string, unknown>;
};

function pendingQuestionFromDetail(detail: SessionDetailDto): PendingQuestion | null {
  if (detail.status !== "waiting") return null;
  for (let mi = detail.messages.length - 1; mi >= 0; mi -= 1) {
    const msg = detail.messages[mi];
    if (!msg) continue;
    for (let pi = msg.parts.length - 1; pi >= 0; pi -= 1) {
      const part = msg.parts[pi];
      // A parked `apply_plan` sits on a `plan` part and asks the same question
      // the `question.request` frame does: re-opening a chat whose plan waits
      // for an approval has to find the card here too, or the chat reads as a
      // finished turn with nothing to answer.
      if (
        part?.type !== "question" &&
        part?.type !== "plan" &&
        part?.type !== "context_drift"
      ) {
        continue;
      }
      if (!part.payload.pending) continue;
      const requestId = String(part.payload.requestId ?? "");
      if (!requestId) continue;
      return {
        sessionId: detail.id,
        requestId,
        kind:
          part.type === "plan"
            ? "create_plan"
            : part.type === "context_drift"
              ? "context_drift"
              : "ask_question",
        payload: part.payload as Record<string, unknown>,
      };
    }
  }
  return null;
}

/** File pending in the composer — always a path on the server machine. */
export type PendingAttachment = {
  name: string;
  path: string;
};

/** An open code pane: its folder, the chat it belongs to and its tab count. */
export type OpenEditor = { root: string; sessionId: string | null; tabs: number };

/**
 * A folder the reader opened in the code pane explicitly (a task's env or a
 * button in chat) instead of letting the active chat choose the pane. Tied to
 * the chat it was opened from: switching to another chat returns to that chat's
 * folder, while a reload keeps the chosen workspace in front.
 */
export type EditorRootChoice = { root: string; chatId: string | null };
const EDITOR_ROOT_CHOICE_KEY = "acpio.editor.activeRoot.v1";

function readEditorRootChoice(): EditorRootChoice | null {
  if (typeof window === "undefined") return null;
  try {
    const parsed = JSON.parse(localStorage.getItem(EDITOR_ROOT_CHOICE_KEY) ?? "null") as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const row = parsed as { root?: unknown; chatId?: unknown };
    const root = typeof row.root === "string" ? canonicalCwd(row.root) : "";
    if (!root) return null;
    const chatId = typeof row.chatId === "string" && row.chatId ? row.chatId : null;
    return { root, chatId };
  } catch {
    return null;
  }
}

function writeEditorRootChoice(choice: EditorRootChoice | null): void {
  if (typeof window === "undefined") return;
  try {
    if (choice) localStorage.setItem(EDITOR_ROOT_CHOICE_KEY, JSON.stringify(choice));
    else localStorage.removeItem(EDITOR_ROOT_CHOICE_KEY);
  } catch {
    /* storage unavailable — the choice still lives in memory */
  }
}

/** The explicit root in force for `chatId`, or null when the chat's own folder wins. */
export function editorRootChoiceFor(
  choice: EditorRootChoice | null,
  chatId: string | null,
): string | null {
  if (!choice || choice.chatId !== chatId) return null;
  return choice.root;
}

/** A file waiting to be shown in the code pane: its folder and its path inside it. */
/**
 * The pending question a report was opened from. The viewer's own buttons
 * send exactly the answer the chat card's Send sends, so a reader who came to
 * look at the file does not go back to the card to say yes.
 */
export type ReportAnswer = {
  sessionId: string;
  requestId: string;
  questionId: string;
  options: Array<{ id: string; label: string }>;
};

export type EditorReveal = {
  root: string;
  rel: string;
  line?: number;
  col?: number;
  seq: number;
};

type AppState = {
  settings: AppSettings;
  /** Server OS from /api/health (null until loaded). */
  serverPlatform: string | null;
  sessions: SessionDto[];
  themes: ChatThemeDto[];
  activeSessionId: string | null;
  activeSession: SessionDetailDto | null;
  /**
   * Desktop split: 1–4 slots. Null = empty column. Mobile always uses a
   * single slot equal to activeSessionId.
   */
  chatPaneIds: ChatPaneSlot[];
  focusedPaneIndex: number;
  /** Folders that have ever held chats (server-backed, empty ones kept). */
  knownFolders: string[];
  /** Folder one-line tags (notes), keyed by canonical cwd. */
  folderTags: Record<string, string>;
  /** Set (or clear with an empty string) a folder's tag; returns fresh tags. */
  setFolderTag: (cwd: string, tag: string) => Promise<void>;
  refreshFolders: () => Promise<void>;
  deleteFolder: (cwd: string) => Promise<void>;
  /**
   * MCP servers discovered in each folder's own files, keyed by canonical cwd
   * (`canonicalCwd`). Refreshed from the server; an unfetched folder simply
   * contributes nothing to the chat until it is scanned.
   */
  projectMcp: Record<string, ProjectMcpInfo>;
  /** Rescan folder MCP files — one folder, or every known one. */
  refreshProjectMcp: (cwd?: string | null) => Promise<void>;
  reorderFolders: (items: Array<{ cwd: string; sortOrder: number }>) => Promise<void>;
  /** Kanban boards — sidebar entries and board pages (isolated workspaces). */
  boards: BoardDto[];
  refreshBoards: () => Promise<void>;
  /** Folders made workspaces, active and paused alike — the tree and the board
   *  rail read the icon and the folder menu checkbox from here. */
  workspaces: WorkspaceDto[];
  refreshWorkspaces: () => Promise<void>;
  /** Turn a workspace off (it keeps its flow and settings) or back on. */
  setWorkspaceEnabled: (cwd: string, enabled: boolean) => Promise<void>;
  createBoard: (name: string) => Promise<BoardDto | null>;
  renameBoard: (id: string, name: string) => Promise<void>;
  deleteBoard: (id: string) => Promise<void>;
  /**
   * Set board sort orders explicitly — a board's order is its slot in the
   * sidebar tree, where folders and boards share one sequence.
   */
  reorderBoards: (items: Array<{ id: string; sortOrder: number }>) => Promise<void>;
  setBoardFolders: (id: string, cwds: string[]) => Promise<void>;
  /** Board folder tag (its one-line note), set or cleared with an empty value. */
  setBoardFolderTag: (id: string, cwd: string, tag: string) => Promise<void>;
  /** Board folder task queue: start its tasks one after another, top to bottom. */
  setBoardFolderAutoRun: (id: string, cwd: string, autoRun: boolean) => Promise<void>;
  /** Board folder queue for Wait prompts: they wait behind the running task. */
  setBoardFolderWaitQueue: (id: string, cwd: string, waitQueue: boolean) => Promise<void>;
  /** The board's own columns: the four stage homes plus the reader's lanes. */
  addBoardColumn: (
    id: string,
    body: {
      title: string;
      afterId?: string | null;
    },
  ) => Promise<void>;
  updateBoardColumn: (
    id: string,
    columnId: string,
    patch: {
      title?: string;
      color?: string;
      sortMode?: BoardColumnDto["sortMode"];
      acceptsPrompt?: boolean;
      instructions?: string;
      keepOnRun?: boolean;
      acceptsNewTasks?: boolean;
    },
  ) => Promise<void>;
  deleteBoardColumn: (id: string, columnId: string) => Promise<void>;
  reorderBoardColumns: (id: string, ids: string[]) => Promise<void>;
  /** Board task: put the card in a column by hand (null = back to the flow). */
  setTaskColumn: (id: string, columnId: string | null) => Promise<void>;
  /** Tasks of the open board — the partitioned session list for /board/:id. */
  boardSessions: SessionDto[];
  refreshBoardSessions: (boardId: string) => Promise<void>;
  createBoardTask: (input: {
    boardId: string;
    cwd: string;
    description: string;
    /** The lane the form opened in: the card is born standing there. */
    columnId?: string | null;
    /** Pre-start agent pick — a board task may be created for a chosen agent. */
    provider?: AgentProvider;
    /** Model the task's first turn boots on (the form's model pick). */
    model?: string;
    /** Params that model runs with — the form's effort pick. */
    modelParams?: Record<string, string>;
    /** Files attached while writing the task — staged in acpio's own folder
     *  by the server and carried by the task's first turn. */
    files?: File[];
    /** Files picked from the server's own filesystem: already on its disk, so
     *  they are only bound to the task and ride the same first turn. */
    attachments?: PendingAttachment[];
  }) => Promise<SessionDto | null>;
  setTaskDone: (id: string, done: boolean) => Promise<void>;
  /** Board task: star it for the board's Favorites section (or unstar it). */
  setTaskFavorite: (id: string, favorite: boolean) => Promise<void>;
  /** Board task: pick the agent before the first turn (the server accepts it only then). */
  setTaskProvider: (id: string, provider: AgentProvider) => Promise<void>;
  /** Board task: rewrite a card still in Todo with everything the creation
   *  form sets — its text, the agent and the model it starts on, its files. */
  updateBoardTask: (
    id: string,
    patch: {
      /** The card's text; its first line names the chat, as on creation. */
      description: string;
      provider?: AgentProvider;
      /** The model the task boots on (empty = the agent's own default). */
      model?: string;
      modelParams?: Record<string, string>;
      /** Device files: uploaded for the task and bound to its first turn. */
      files?: File[];
      /** Files the server already holds: only their paths ride along. */
      attachments?: PendingAttachment[];
    },
  ) => Promise<void>;
  /** Board task: order within its project group (persisted as `sortOrder`). */
  reorderBoardTasks: (
    items: Array<{ id: string; themeId: string | null; sortOrder: number }>,
  ) => Promise<void>;
  /** Board task: delete the task and its messages. */
  deleteBoardTask: (id: string) => Promise<void>;
  /** Live details for open split panes (and the focused chat). */
  sessionDetails: Record<string, SessionDetailDto>;
  setChatPaneCount: (count: number) => void;
  focusChatPane: (index: number) => void;
  closeChatPane: (index: number) => void;
  /** Drop back to the focused chat only (settings off, mobile, unsplit). */
  collapseToSinglePane: () => void;
  openSessionInNewPane: (id: string) => Promise<void>;
  /** Transient: message to scroll to/highlight once its session renders. */
  focusMessageId: string | null;
  /** True while a session detail is being fetched (skeleton shown). */
  sessionLoading: boolean;
  /** Imported harness chat waiting for transcript (ACP replay / disk ingest). */
  restoringSessionIds: Record<string, true>;
  /** Just-created chats whose agent runtime has not answered yet. */
  initializingSessionIds: Record<string, true>;
  /** Message currently being read aloud ("" = silent). Drives the stop button. */
  speakingMessageId: string | null;
  /** True while the TTS engine is generating audio (stop button shows a spinner). */
  ttsLoading: boolean;
  modelsCatalog: ModelsCatalog | null;
  /** Every registered harness, including disabled ones (Settings → Connect). */
  allAdapters: AdapterMetaDto[];
  /** Enabled harnesses only (from /api/adapters) — drives pickers and forms. */
  adapters: AdapterMetaDto[];
  /** True once /api/adapters answered; empty `adapters` then means "all off". */
  adaptersLoaded: boolean;
  loadAdapters: () => Promise<void>;
  modelsLoading: boolean;
  sidebarOpen: boolean;
  /**
   * The board folders dialog is open. Its button sits in the shell header (the
   * open board's title row) while the dialog itself belongs to the board page,
   * so the flag lives here rather than in either component's local state.
   */
  boardFoldersOpen: boolean;
  setBoardFoldersOpen: (open: boolean) => void;
  /**
   * The board's project rail is on screen; the strip on its edge is the handle.
   * It lives here rather than in the page for one reason: the page unmounts when
   * a card's chat opens, and the reader comes back to the board they left — rail
   * still folded. Starts expanded: the board opens with its projects in sight.
   */
  boardRailOpen: boolean;
  setBoardRailOpen: (open: boolean) => void;
  /**
   * The board page on screen (`null` on any other route). Board tasks live in
   * their own partition — they are not in the chat tree — so the reconnect
   * resync needs the id to re-read the list the reader is looking at.
   */
  openBoardId: string | null;
  setOpenBoardId: (id: string | null) => void;
  /**
   * The folder each board's rail was narrowed to. The board page unmounts on
   * the way to a task's chat, and the browser keeps the map across a reload,
   * so a board opens on the folder it was left on.
   */
  boardFilterCwd: Record<string, string | null>;
  setBoardFilterCwd: (boardId: string, cwd: string | null) => void;
  /**
   * Boards narrowed to their starred cards — the toolbar's heart button. A
   * filter, not a list: the cards stay in the lanes they stand in. Kept per
   * board for the same reason as the folder filter above.
   */
  boardFavoritesOnly: Record<string, boolean>;
  setBoardFavoritesOnly: (boardId: string, only: boolean) => void;
  /**
   * The task card pane opened over a chat: a task id, or null. The chat keeps
   * its place — the pane slides in at the right instead of the reader being
   * thrown to the board and back.
   */
  taskPaneId: string | null;
  openTaskPane: (taskId: string) => void;
  /**
   * A report the chat opened — the link the agent put in its reply, or the
   * question card's file button. It opens over the chat itself: the reader
   * came for the file, not for the card pane behind it. `answer` is the
   * question the file was opened from, when the card offered it.
   */
  reportView: { taskId: string; path: string; answer: ReportAnswer | null } | null;
  openTaskReport: (taskId: string, report: string, answer?: ReportAnswer | null) => void;
  closeReportView: () => void;
  closeTaskPane: () => void;
  connected: boolean;
  /** Fine-grained socket state for the toolbar chip; `connected` mirrors it. */
  connection: ConnectionState;
  /** True when the focused chat's harness (or any harness) last probed OK. */
  agentAvailable: boolean;
  /** Per-harness: true / false / null while probing. */
  agentAvailability: AgentAvailabilityMap;
  agentProbing: Partial<Record<AgentProvider, boolean>>;
  agentGateDismissed: boolean;
  probeAllAgents: (opts?: { quiet?: boolean; reportOffline?: boolean; force?: boolean }) => Promise<void>;
  dismissAgentGate: () => void;
  /** Harnesses that were online last time and went offline on this reload. */
  agentOfflineWarning: AgentProvider[];
  dismissAgentOfflineWarning: () => void;
  /**
   * A prompt the harness behind the chat cannot take yet (the built-in agent
   * without an endpoint or a model). Held here rather than in the composer so
   * the same warning answers every door: the composer, a board card and a
   * queued message.
   */
  harnessNotConfigured: { provider: AgentProvider; reason: "endpoint" | "model" } | null;
  dismissHarnessNotConfigured: () => void;
  /**
   * True when the chat's harness declares itself unconfigured — the warning is
   * raised as a side effect, so a caller gets both with one call.
   */
  warnIfHarnessNotConfigured: (sessionId?: string | null) => boolean;
  pendingPermission: PendingPermission | null;
  /** Extra permission prompts waiting behind the one shown in the UI. */
  permissionQueue: PendingPermission[];
  pendingQuestion: PendingQuestion | null;
  /** Settings search box text, shared by the sidebar tree and the page rows. */
  settingsQuery: string;
  setSettingsQuery: (query: string) => void;
  /** Bumped on each send; cancel stamps cancelledPromptEpoch to ignore late WS parts. */
  promptEpoch: number;
  cancelledPromptEpoch: number;
  /**
   * Requests the user sent while the agent was busy. Items leave the queue the
   * moment they are handed to the server (the server FIFO-runs them), so
   * everything still listed here can still be edited or deleted.
   */
  promptQueue: Array<{
    id: string;
    text: string;
    sessionId: string;
    /**
     * The mode the request was written in, read back when it leaves the queue:
     * switching the field afterwards is a statement about the *next* prompt, not
     * about the ones already waiting behind the turn.
     */
    mode?: ComposerMode;
    editMessageId?: string | null;
    attachments?: PendingAttachment[];
  }>;
  /** Prompts handed to the server whose turns have not completed yet (legacy sum). */
  inflight: number;
  inflightBySession: Record<string, number>;
  promptEpochBySession: Record<string, number>;
  cancelledPromptEpochBySession: Record<string, number>;
  /** Background chats whose turn finished while the user was elsewhere. */
  unseenFinishedTurns: Record<string, true>;
  loading: boolean;
  /**
   * True once the first bootstrap payload has been applied. `settings` is
   * DEFAULT_SETTINGS before that, so a page mounting early must mirror the
   * payload when this flips — and never again afterwards (the store re-sets
   * `settings` around every save).
   */
  bootstrapped: boolean;
  error: string | null;
  setTheme: (theme: Theme) => Promise<void>;
  applyTheme: (theme: Theme) => void;
  setLocale: (locale: AppLocale) => Promise<void>;
  applyLocale: (locale: AppLocale) => void;
  loadBootstrap: () => Promise<void>;
  refreshSessions: () => Promise<void>;
  refreshThemes: () => Promise<void>;
  selectSession: (id: string | null) => Promise<void>;
  setFocusMessageId: (id: string | null) => void;
  setSpeakingMessageId: (id: string | null) => void;
  setTtsLoading: (loading: boolean) => void;
  createSession: (cwd?: string, provider?: AgentProvider, model?: string) => Promise<SessionDto>;
  importHarnessSession: (input: {
    provider: AgentProvider;
    acpSessionId: string;
    cwd?: string;
    title?: string;
  }) => Promise<SessionDto>;
  deleteSession: (id: string) => Promise<void>;
  renameSession: (id: string, title: string) => Promise<void>;
  /** Toggle pin/archive flags (optimistic PATCH). */
  setSessionFlags: (
    id: string,
    patch: { pinned?: boolean; archived?: boolean; mcpDisabledIds?: string[] },
  ) => Promise<void>;
  /** Archive several chats at once (folder menu). The focused chat goes last. */
  archiveSessions: (ids: string[]) => Promise<void>;
  reorderSessions: (
    items: Array<{ id: string; themeId: string | null; sortOrder: number }>,
  ) => Promise<void>;
  sendPrompt: (
    text: string,
    opts?: {
      editMessageId?: string;
      attachments?: PendingAttachment[];
      sessionId?: string;
      /** The harness's own prompt: never queued, never shown in the chat. */
      internal?: boolean;
    },
  ) => Promise<void>;
  /** Internal: actually hand one prompt to the server (optimistic pair optional). */
  runSendPrompt: (
    text: string,
    opts?: {
      editMessageId?: string;
      attachments?: PendingAttachment[];
      sessionId?: string;
      /** The harness's own prompt: never queued, never shown in the chat. */
      internal?: boolean;
      /** The mode a queued request was written in; absent = the field's now. */
      mode?: ComposerMode;
    },
    flags?: { optimistic?: boolean },
  ) => Promise<void>;
  removeQueuedPrompt: (id: string) => void;
  /** Write a rewrite back into a queued request. `attachments` replaces the
   *  list it carries when given — a file pasted into its field while it was
   *  being rewritten rides the request from there. */
  updateQueuedPrompt: (id: string, text: string, attachments?: PendingAttachment[]) => void;
  /**
   * Rewrite the mode a queued request goes out in — the composer's chip while
   * its text sits in the field. The chat's own mode stays where it is: the
   * request is what the pick is about.
   */
  setQueuedPromptMode: (id: string, mode: ComposerMode) => void;
  /**
   * Move a queued request to another slot. The queue is the delivery order —
   * the drain hands over whatever stands first — so this is what a drag in the
   * queue bar writes.
   */
  reorderQueuedPrompt: (
    sourceId: string,
    targetId: string,
    position: "before" | "after",
  ) => void;
  /**
   * Send one queued request right away, interrupting the turn the agent is
   * running; the requests queued behind it keep waiting.
   */
  sendQueuedPromptNow: (id: string) => Promise<void>;
  /**
   * Hand a queued message over right now instead of waiting for the turn to
   * end: `steer` stops the live turn, `afterStep` folds the text into it.
   */
  deliverQueuedPrompt: (id: string, delivery: PromptDelivery) => Promise<void>;
  /**
   * «Send now» for a message another chat left in this chat's server queue
   * (`chat_send` / a turn-done note): it goes before the turn that holds the
   * chat now — the live turn is interrupted, a parked question cancelled with
   * it, as the arrow on the reader's own queued rows does.
   */
  deliverServerQueuedPrompt: (sessionId: string, messageId: string) => Promise<void>;
  drainPromptQueue: () => Promise<void>;
  /**
   * The skill a chat's prompts run as — `agent` sends the reader's words alone.
   * Kept per session and remembered in the browser, so the chat stays in the
   * mode it was left in until the reader switches back.
   */
  composerModes: Record<string, ComposerMode>;
  setComposerMode: (sessionId: string, mode: ComposerMode) => void;
  /** Optimistic local toggle; the save happens in the background. */
  setMultitask: (value: boolean) => Promise<void>;
  /**
   * Halt the live turn. The queue is not part of the halt: those rows are text
   * the reader typed, and dropping them here lost it for good — the only copy.
   */
  cancelPrompt: (sessionId?: string) => Promise<void>;
  setSidebarOpen: (open: boolean) => void;
  /**
   * Point the collapse flag at another sidebar scope and restore the state it
   * remembered. Returns the restored value so a route-driven swap can tell the
   * brand-bounce animation apart from a user toggle.
   */
  setSidebarPanel: (panel: SidebarPanel) => boolean;
  setConnection: (connection: ConnectionState) => void;
  /** Re-read server-owned state after the socket returns (missed events are never replayed). */
  resyncAfterReconnect: () => Promise<void>;
  setAgentAvailable: (provider: AgentProvider, available: boolean) => void;
  handleWsEvent: (event: WsServerEvent) => void;
  answerPermission: (optionId: string) => Promise<void>;
  answerQuestion: (result: Record<string, unknown>) => Promise<void>;
  answerQuestionFor: (
    sessionId: string,
    requestId: string,
    result: Record<string, unknown>,
  ) => Promise<void>;
  saveSettings: (patch: Partial<AppSettings>) => Promise<void>;
  /** Add/remove a model from the per-harness favorites list (right-click in the picker). */
  toggleFavoriteModel: (provider: AgentProvider, model: string) => void;
  rememberModelsCatalog: (catalog: ModelsCatalog) => void;
  ensureModels: (
    provider: AgentProvider,
    opts?: { force?: boolean },
  ) => Promise<ModelsCatalog | null>;
  /** Load a harness catalog without blocking the UI when a cache already exists. */
  fetchProviderModels: (provider: AgentProvider) => Promise<ModelsCatalog | null>;
  /**
   * Background jobs started through acpio's own MCP server, every chat's
   * together — the composer chip filters by chat, the tasks page shows all.
   */
  bgJobs: BackgroundJobDto[];
  /**
   * Open code panes, one per folder. Each holds a document set and a language
   * server, so the tasks page can show them and free them on demand.
   */
  openEditors: OpenEditor[];
  /** Explicitly chosen code pane folder; null = follow the active chat. */
  editorRootChoice: EditorRootChoice | null;
  /** Open a folder itself in the code pane (task env, chat button), independent of the chat's cwd. */
  openWorkspaceEditor: (
    root: string,
    opts?: { chatId?: string | null; sessionId?: string | null },
  ) => void;
  openEditor: (root: string, sessionId: string | null) => void;
  closeEditor: (root: string) => void;
  closeAllEditors: () => void;
  /** The open tab count an editor reports, so the pane list is not a mystery. */
  setEditorTabs: (root: string, tabs: number) => void;
  /**
   * A file the reader clicked and wants to see in the code pane. It waits here
   * until the pane whose folder holds it mounts or becomes active: the click
   * may be what turns the pane on in the first place.
   */
  editorReveal: EditorReveal | null;
  revealInEditor: (request: Omit<EditorReveal, "seq">) => void;
  /** The pane that opened the file clears the request so no other pane repeats it. */
  consumeEditorReveal: (seq: number) => void;
  refreshBackgroundJobs: () => Promise<void>;
  stopBackgroundJob: (id: string) => Promise<void>;
  forgetBackgroundJob: (id: string) => Promise<void>;
  clearFinishedBackgroundJobs: () => Promise<void>;
  /** Session shell console panel open state. */
  consoleOpen: boolean;
  setConsoleOpen: (open: boolean) => void;
  toggleConsoleOpen: () => void;
  /** Git changes side panel open state. */
  gitPanelOpen: boolean;
  setGitPanelOpen: (open: boolean) => void;
  toggleGitPanelOpen: () => void;
};

/** Replace one job in the list, or append it — the only mutation the WS frames need. */
function upsertBackgroundJob(jobs: BackgroundJobDto[], job: BackgroundJobDto): BackgroundJobDto[] {
  const at = jobs.findIndex((existing) => existing.id === job.id);
  if (at < 0) return [...jobs, job];
  const next = jobs.slice();
  next[at] = job;
  return next;
}

function normalizeCatalog(parsed: Partial<ModelsCatalog> | null | undefined): ModelsCatalog | null {
  if (!parsed?.provider || !Array.isArray(parsed.models)) return null;
  return {
    provider: parsed.provider,
    models: parsed.models.map((m) => ({
      ...m,
      provider: m.provider || modelProviderFromValue(m.value),
    })),
    modelParams: Array.isArray(parsed.modelParams) ? parsed.modelParams : [],
    modes: sanitizeCatalogModes(parsed.provider, parsed.modes),
    currentModel: parsed.currentModel,
    at: typeof parsed.at === "number" ? parsed.at : 0,
  };
}

function readStoredModelsMap(): ModelsCatalogMap {
  try {
    const raw = localStorage.getItem(MODELS_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { byProvider?: ModelsCatalogMap } | ModelsCatalog;
      if (parsed && "byProvider" in parsed && parsed.byProvider) {
        const map: ModelsCatalogMap = {};
        for (const [, value] of Object.entries(parsed.byProvider)) {
          const cat = normalizeCatalog(value as Partial<ModelsCatalog>);
          if (cat) map[cat.provider] = cat;
        }
        return map;
      }
      const legacySingle = normalizeCatalog(parsed as ModelsCatalog);
      if (legacySingle) return { [legacySingle.provider]: legacySingle };
    }
    const legacy = localStorage.getItem(MODELS_CACHE_KEY_LEGACY);
    if (legacy) {
      const cat = normalizeCatalog(JSON.parse(legacy) as ModelsCatalog);
      if (cat) return { [cat.provider]: cat };
    }
  } catch {
    /* ignore */
  }
  return {};
}

function readSessionModelsMap(): ModelsCatalogMap {
  try {
    if (typeof sessionStorage === "undefined") return {};
    const raw = sessionStorage.getItem(MODELS_SESSION_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as { byProvider?: ModelsCatalogMap };
    if (!parsed?.byProvider) return {};
    const map: ModelsCatalogMap = {};
    for (const value of Object.values(parsed.byProvider)) {
      const cat = normalizeCatalog(value as Partial<ModelsCatalog>);
      if (cat) map[cat.provider] = cat;
    }
    return map;
  } catch {
    return {};
  }
}

function writeSessionModelsMap(map: ModelsCatalogMap) {
  try {
    if (typeof sessionStorage === "undefined") return;
    sessionStorage.setItem(MODELS_SESSION_KEY, JSON.stringify({ byProvider: map }));
  } catch {
    /* ignore */
  }
}

function readStoredModelsCatalog(provider?: AgentProvider): ModelsCatalog | null {
  const sessionMap = readSessionModelsMap();
  const disk = readStoredModelsMap();
  if (!Object.keys(sessionMap).length && Object.keys(disk).length) {
    writeSessionModelsMap(disk);
  }
  const map = { ...disk, ...sessionMap };
  if (provider) return map[provider] ?? null;
  const values = Object.values(map).filter(Boolean) as ModelsCatalog[];
  if (!values.length) return null;
  return values.sort((a, b) => b.at - a.at)[0] ?? null;
}

function writeStoredModelsCatalog(catalog: ModelsCatalog | null, clearProvider?: AgentProvider) {
  try {
    const map = readStoredModelsMap();
    if (clearProvider) delete map[clearProvider];
    if (catalog) map[catalog.provider] = catalog;
    localStorage.setItem(MODELS_CACHE_KEY, JSON.stringify({ byProvider: map }));
    localStorage.removeItem(MODELS_CACHE_KEY_LEGACY);
    writeSessionModelsMap(map);
  } catch {
    // ignore quota / private mode
  }
}

function upsertPart(parts: MessagePartDto[], part: MessagePartDto) {
  const idx = parts.findIndex((p) => p.id === part.id);
  if (idx === -1) return [...parts, part].sort((a, b) => a.order - b.order);
  const next = [...parts];
  next[idx] = mergeMessagePart(parts[idx]!, part);
  return next;
}

function mergeMessagePart(existing: MessagePartDto, incoming: MessagePartDto): MessagePartDto {
  const prev = existing.payload ?? {};
  const patch = incoming.payload ?? {};
  const mergedPayload = { ...prev, ...patch };
  if (existing.type === "question" && incoming.type === "question") {
    if (prev.result && patch.result == null) mergedPayload.result = prev.result;
    if (prev.answerSummary && patch.answerSummary == null) {
      mergedPayload.answerSummary = prev.answerSummary;
    }
    if (prev.questions && patch.questions == null) mergedPayload.questions = prev.questions;
    if (prev.title && patch.title == null) mergedPayload.title = prev.title;
    if (prev.pending === false && patch.pending === true) {
      mergedPayload.pending = false;
      mergedPayload.result = prev.result ?? mergedPayload.result;
      mergedPayload.answerSummary = prev.answerSummary ?? mergedPayload.answerSummary;
    }
  }
  return { ...incoming, payload: mergedPayload };
}

function applyQuestionAnswerLocally(
  get: () => AppState,
  set: (partial: Partial<AppState>) => void,
  sessionId: string,
  requestId: string,
  result: Record<string, unknown>,
) {
  const state = get();
  const current = liveDetail(state, sessionId);
  if (!current) return;
  let touched = false;
  const messages = current.messages.map((message) => {
    if (message.role !== "assistant") return message;
    const parts = message.parts.map((part) => {
      // The drift row answers in place: it is the harness's hold, drawn on its
      // own row, not a question part.
      if (part.type !== "question" && part.type !== "context_drift") return part;
      if (String(part.payload.requestId ?? "") !== requestId) return part;
      touched = true;
      const payload = {
        ...part.payload,
        pending: false,
        result,
        answerSummary: summarizeQuestionAnswer({ ...part.payload, result }),
      };
      return { ...part, payload };
    });
    return touched ? { ...message, parts } : message;
  });
  if (!touched) return;
  commitDetail(get, set, { ...current, messages });
}

function mergeSessionQuestionAnswers(
  local: SessionDetailDto,
  remote: SessionDetailDto,
): SessionDetailDto {
  const messages = remote.messages.map((remoteMsg) => {
    const localMsg = local.messages.find((m) => m.id === remoteMsg.id);
    if (!localMsg) return remoteMsg;
    const parts = remoteMsg.parts.map((remotePart) => {
      const localPart = localMsg.parts.find((p) => p.id === remotePart.id);
      if (!localPart) return remotePart;
      return mergeMessagePart(localPart, remotePart);
    });
    return { ...remoteMsg, parts };
  });
  return { ...remote, messages };
}

function upsertMessagePart(message: MessageDto, part: MessagePartDto): MessagePartDto[] {
  // An optimistic user message already has its one text part. The persisted
  // `part.appended` event has a new server id, so replacing by part id alone
  // would render the same prompt twice in the one bubble.
  const localSpecial =
    isLocalUserId(message.id) && (part.type === "text" || part.type === "file");
  if (localSpecial) {
    // A file part keeps its name across optimistic and persisted copies, so
    // match on it — matching on part id cannot work (see above).
    const localIdx = message.parts.findIndex(
      (item) => item.type === part.type && (part.type !== "file" || String(item.payload.name ?? "") === String(part.payload.name ?? "")),
    );
    if (localIdx >= 0) {
      const next = [...message.parts];
      next[localIdx] = {
        ...part,
        // Keep the local key stable; the server part is only confirmation.
        id: next[localIdx]!.id,
        messageId: message.id,
      };
      return next;
    }
  }
  return upsertPart(message.parts, part);
}

function isLocalUserId(id: string) {
  return id.startsWith("local-user-");
}

function isLocalAssistantId(id: string) {
  return id.startsWith("local-assistant-");
}

/** Last error part in the thread — used only for the composer banner. */
function lastAssistantErrorMessage(session: SessionDetailDto): string | null {
  for (let i = session.messages.length - 1; i >= 0; i -= 1) {
    const msg = session.messages[i];
    if (msg?.role !== "assistant") continue;
    for (let j = msg.parts.length - 1; j >= 0; j -= 1) {
      const part = msg.parts[j];
      if (part?.type !== "error") continue;
      const text = String(part.payload?.message ?? "").trim();
      if (text) return text;
    }
  }
  return null;
}

/**
 * Server message ids → stable client ids so optimistic bubbles never remount.
 * Entries are session-scoped: an in-flight turn's bridge must survive the user
 * switching chats (otherwise returning re-creates a duplicate assistant
 * message from late WS parts next to the optimistic one).
 */
const serverToClientMessageId = new Map<string, { clientId: string; sessionId: string }>();
/** One prompt may be active at a time. Map its server messages only to its pair. */
let pendingOptimisticPair: { userId: string; assistantId: string; sessionId: string } | null = null;
/** Sessions for which the server has confirmed running/waiting this turn.
 *  Stale `session.updated` idle from createMessage must not clobber optimistic running. */
const serverConfirmedBusy = new Set<string>();
const delayedIdleTimers = new Map<string, number>();
/** A prompt POST still on the wire, per session — Stop waits it out (see `cancelPrompt`). */
const sendingPrompt = new Map<string, Promise<unknown>>();

function sessionHasActiveTurnParts(messages: MessageDto[]) {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg?.role !== "assistant") continue;
    return turnStillHasLiveTools(msg.parts);
  }
  return false;
}

/** True while the Stop this tab pressed still stands over `sessionId`: the halted
 *  turn's late frames and parts are its own. A chat this tab never prompted in
 *  carries the mark `0` (`cancelPrompt`), so no global epoch enters here: an
 *  epoch from another chat said "cancelled" about the wrong turn. */
function turnCancelledForSession(state: AppState, sessionId: string) {
  const cancelled = state.cancelledPromptEpochBySession?.[sessionId];
  return cancelled !== undefined && cancelled === (state.promptEpochBySession?.[sessionId] ?? 0);
}

/**
 * Messages the server created *after* the user's Stop, per session.
 *
 * The cancelled epoch silences the interrupted turn's late parts, but the
 * transcript keeps growing after a Stop: a system notice (the model switch,
 * say) is a fresh message written once the turn is over, and swallowing it
 * left the chat without the line until a reload. Only a part whose message
 * this tab never saw start is a late chunk of the turn that was stopped.
 */
const messagesAfterCancel = new Map<string, Set<string>>();

/** The halt belonged to the turn it stopped: a new turn's user message makes
 *  the chat ordinary again — whoever started it. */
function clearCancelledEpoch(
  sessionId: string,
  get: () => AppState,
  set: (partial: Partial<AppState>) => void,
) {
  const current = get().cancelledPromptEpochBySession;
  if (!(sessionId in current)) return;
  const next = { ...current };
  delete next[sessionId];
  set({ cancelledPromptEpochBySession: next });
  messagesAfterCancel.delete(sessionId);
}

/**
 * Messages an edit cut away, per session.
 *
 * The edit drops everything after the rewritten message, but the turn it
 * interrupted keeps streaming for a moment — its parts are addressed to the
 * assistant message that no longer exists, and the batch flush would take each
 * unknown id as a new assistant bubble (the replaced answer, back on screen next
 * to the fresh one). The server stops that turn before it truncates, so these
 * ids are the only place such a part can still point: drop them until the
 * authoritative `messages.replaced` arrives.
 */
const droppedByEdit = new Map<string, Set<string>>();

function noteMessageAfterCancel(state: AppState, sessionId: string, messageId: string) {
  if (!turnCancelledForSession(state, sessionId)) return;
  const seen = messagesAfterCancel.get(sessionId) ?? new Set<string>();
  seen.add(messageId);
  messagesAfterCancel.set(sessionId, seen);
}

/** True when the cancelled epoch must drop this part as the interrupted turn's own. */
function partSilencedByCancel(state: AppState, sessionId: string, messageId: string) {
  if (!turnCancelledForSession(state, sessionId)) return false;
  return !messagesAfterCancel.get(sessionId)?.has(messageId);
}

/** True only while this tab has an in-flight user prompt for the session. */
function isClientTurnLive(state: AppState, sessionId: string) {
  if (turnCancelledForSession(state, sessionId)) return false;
  if ((state.inflightBySession?.[sessionId] ?? 0) > 0) return true;
  if (serverConfirmedBusy.has(sessionId)) return true;
  const pane = liveDetail(state, sessionId);
  return pane?.status === "running" || pane?.status === "waiting";
}

function reviveRunningIfTurnActive(
  sessionId: string,
  messages: MessageDto[],
  get: () => AppState,
  set: (partial: Partial<AppState>) => void,
) {
  const state = get();
  if (!isClientTurnLive(state, sessionId)) return;
  if (!sessionHasActiveTurnParts(messages)) return;
  const pane = liveDetail(state, sessionId);
  if (!pane || pane.status === "running" || pane.status === "waiting") return;
  clearDelayedIdle(sessionId);
  const nextSessions = state.sessions.map((s) =>
    s.id === sessionId ? { ...s, status: "running" as const } : s,
  );
  set({ sessions: nextSessions });
  if (state.activeSession?.id === sessionId) {
    commitDetail(get, set, { ...state.activeSession, status: "running", messages });
  } else {
    commitDetail(get, set, { ...pane, status: "running", messages });
  }
}

/**
 * True only while this tab itself owns a live turn for the chat: a prompt it put on
 * the wire (`inflightBySession`) or a busy status the server confirmed over WS. A
 * pane or row that merely *says* running is not a witness — it can be a snapshot
 * from before the turn ended, and letting it outrank the server kept Stop and
 * "Работаю…" over an answer the agent had already finished, until a reload.
 */
function localTurnLive(sessionId: string): boolean {
  const state = useAppStore.getState();
  return (state.inflightBySession?.[sessionId] ?? 0) > 0 || serverConfirmedBusy.has(sessionId);
}

/**
 * Settle the status an entry GET just brought in against the live runtime, which
 * is the only witness of a turn that is still running. The row is a snapshot: read
 * before the turn's terminal write it still claims `running`, and painting that
 * back put Stop and "Работаю…" over a finished chat until a reload. A `waiting`
 * row is the agent parked on the user — it is kept exactly as the server reported
 * it. Returns the status the pane should carry after the probe.
 */
async function adoptEntryStatus(sessionId: string, fetched: SessionStatus): Promise<SessionStatus> {
  if (fetched === "waiting") {
    confirmServerBusy(sessionId, "waiting");
    return fetched;
  }
  const settled = await adoptLiveTurnStatus(sessionId, fetched === "running" ? "idle" : fetched);
  return settled ?? fetched;
}

/**
 * Adopt a status the server itself reported. `inflightBySession` only counts prompts
 * this tab sent, so after a reload it is 0 and Stop would vanish for a turn still
 * running in the server process; this set is what keeps the button alive across it.
 */
function confirmServerBusy(sessionId: string, status: "running" | "waiting") {
  clearDelayedIdle(sessionId);
  serverConfirmedBusy.add(sessionId);
  useAppStore.setState((state) => ({
    sessions: state.sessions.map((s) => (s.id === sessionId ? { ...s, status } : s)),
  }));
}

/**
 * The server has no turn left for this chat — drop every local claim of busy
 * work: `inflight` (a prompt this tab sent), the adopted server-busy marker and
 * the delayed-idle timer, and stamp the terminal status on the tree row and the
 * pane alike. Anything left behind keeps Stop on screen and funnels every new
 * prompt into the queue instead of sending it, and only a reload clears it —
 * the counters live in memory. The freed slot also hands over what the reader
 * queued behind the turn (`handOver` off for a prompt that never left: its text
 * is back in the queue precisely because the server was unreachable).
 */
function releaseClientBusy(sessionId: string, status: SessionStatus, handOver = true) {
  clearDelayedIdle(sessionId);
  serverConfirmedBusy.delete(sessionId);
  const state = useAppStore.getState();
  const row = state.sessions.find((s) => s.id === sessionId);
  const pane = liveDetail(state, sessionId);
  const stale =
    (state.inflightBySession?.[sessionId] ?? 0) > 0 ||
    pane?.status !== status ||
    (row !== undefined && row.status !== status);
  // A warm `session.updated` echo already carries the terminal status; writing
  // the same values back would rebuild the tree array on every one of them.
  if (stale) {
    useAppStore.setState((current) => {
      const inflightBySession = { ...current.inflightBySession, [sessionId]: 0 };
      const patch: Partial<AppState> = {
        inflightBySession,
        inflight: Object.values(inflightBySession).reduce((a, b) => a + b, 0),
        sessions: current.sessions.map((s) => (s.id === sessionId ? { ...s, status } : s)),
      };
      if (current.activeSession?.id === sessionId && current.activeSession.status !== status) {
        patch.activeSession = { ...current.activeSession, status };
      }
      const live = (current.sessionDetails ?? {})[sessionId];
      if (live && live.status !== status) {
        patch.sessionDetails = { ...current.sessionDetails, [sessionId]: { ...live, status } };
      }
      return patch;
    });
  }
  // The slot is free, whichever path settled the chat (a WS frame, a delayed
  // idle, a status probe): the request the reader left behind this turn goes
  // over. Hanging that on one caller kept it queued until a reload.
  if (handOver) void useAppStore.getState().drainPromptQueue();
}

/** Ask the server process whether a turn is still live for this chat and adopt that
 *  status. The DB row can lag behind it (a warm-up `idle` write racing a prompt
 *  start), so trusting the row alone left a reloaded tab streaming with no Stop.
 *  The opposite answer is just as authoritative: when the runtime has no turn,
 *  whatever busy this tab still shows is stale — a `session.updated` frame lost
 *  on a dropped socket, or a prompt that failed before it ever started.
 *  Returns the status the chat carries afterwards, or undefined when the answer
 *  never arrived. */
async function adoptLiveTurnStatus(
  sessionId: string,
  settledStatus?: SessionStatus,
): Promise<SessionStatus | undefined> {
  try {
    const live = await api.getLiveTurn(sessionId);
    if (!live.running) {
      if (settledStatus) releaseClientBusy(sessionId, settledStatus);
      return settledStatus;
    }
    const busyStatus = live.waiting ? ("waiting" as const) : ("running" as const);
    confirmServerBusy(sessionId, busyStatus);
    const state = useAppStore.getState();
    const pane = liveDetail(state, sessionId);
    if (pane && pane.status !== "running" && pane.status !== "waiting") {
      commitDetail(useAppStore.getState, useAppStore.setState, {
        ...pane,
        status: busyStatus,
      });
    }
    return busyStatus;
  } catch {
    // Server unreachable — nothing to reconcile; the next WS event decides.
    return undefined;
  }
}

/** After a fresh list, ask the server which chats actually have a live turn and
 *  adopt that status. Only upgrades idle→running/waiting — a downgrade would
 *  fight the WS `session.updated` flow, which owns the terminal transitions. */
async function reconcileLiveTurnStatuses(sessions: SessionDto[]): Promise<void> {
  const candidates = sessions.filter(
    (s) => s.status !== "running" && s.status !== "waiting" && !isShellSession(s.provider),
  );
  if (!candidates.length) return;
  await Promise.all(
    candidates.map(async (s) => {
      try {
        const live = await api.getLiveTurn(s.id);
        if (!live.running) return;
        // A newer WS frame may have settled this chat while we were asking.
        const cur = useAppStore.getState().sessions.find((x) => x.id === s.id);
        if (!cur || cur.status === "running" || cur.status === "waiting") return;
        confirmServerBusy(s.id, live.waiting ? "waiting" : "running");
      } catch {
        // Server unreachable — the next list/WS event decides.
      }
    }),
  );
}

/** Every chat the screen is showing: the focused one plus each open pane. */
function openSessionIds(state: AppState): string[] {
  const ids = new Set<string>();
  if (state.activeSessionId) ids.add(state.activeSessionId);
  for (const slot of paneSlots(state)) if (slot) ids.add(slot);
  return [...ids];
}

/**
 * Re-read one open chat from the server after the socket came back. Applied to
 * the focused chat and to every other pane alike: the focused chat also owns
 * the single-thread fields (skeleton, error banner), while a pane is only the
 * snapshot in `sessionDetails` it renders from.
 */
async function resyncOpenSession(
  id: string,
  get: () => AppState,
  set: (partial: Partial<AppState>) => void,
): Promise<void> {
  let detail: SessionDetailDto;
  try {
    detail = preferSlashCommands(await api.getSession(id), liveDetail(get(), id));
  } catch {
    // Socket is back; the next selection retries the fetch.
    return;
  }
  const focused = get().activeSessionId === id;
  // Closed while the fetch was in flight (a pane can be dropped by a click) —
  // there is nothing to paint it on.
  if (!focused && !paneSlots(get()).includes(id)) return;
  // The local thread is not merged in: it is missing everything the agent
  // produced while the device slept, which is the window this resync exists to
  // repair. The optimistic placeholders and their id aliases are obsolete
  // against a full snapshot — keeping them would map replayed parts onto
  // dropped ids.
  clearMessageIdAliases(id);
  const live = liveDetail(get(), id);
  if (detail.messages.length === 0 && live && live.messages.length > 0) {
    // The snapshot raced the persist of the turn we are watching — keep the
    // live thread instead of blanking it out; the stream fills the rest.
    rememberSessionDetail(live);
    if (focused) set({ sessionLoading: false });
    return;
  }
  rememberSessionDetail(detail);
  if (slashListStillLoading(detail.slashCommands)) pollSlashCommands(id, get, set);
  const question = pendingQuestionFromDetail(detail);
  set({
    sessionDetails: { ...(get().sessionDetails ?? {}), [id]: detail },
    ...(focused
      ? {
          sessionLoading: false,
          activeSession: detail,
          error: detail.status === "error" ? lastAssistantErrorMessage(detail) : null,
        }
      : {}),
    ...(question ? { pendingQuestion: question } : {}),
  });
  // Same as the warm path: the DB row can lag a turn still live in the server
  // process, so let the runtime settle the status. It works the other way too
  // — a frame the socket never delivered leaves this tab busy forever, and the
  // runtime's "nothing running" is what clears it.
  if (detail.status === "running" || detail.status === "waiting") {
    confirmServerBusy(id, detail.status);
  } else {
    await adoptLiveTurnStatus(id, detail.status);
  }
}

function clearDelayedIdle(sessionId: string) {
  const timer = delayedIdleTimers.get(sessionId);
  if (timer) window.clearTimeout(timer);
  delayedIdleTimers.delete(sessionId);
}
let probeAllAgentsInflight: Promise<void> | null = null;
let lastProbeAllAgentsAt = 0;
const PROBE_ALL_COOLDOWN_MS = 45_000;
const OFFLINE_HOLD_MS = 2500;
const offlineHoldTimers: Partial<Record<AgentProvider, number>> = {};

function resolveClientMessageId(messageId: string, sessionId?: string) {
  const entry = serverToClientMessageId.get(messageId);
  if (!entry) return messageId;
  if (sessionId && entry.sessionId !== sessionId) return messageId;
  return entry.clientId;
}

/** The id the server knows a bubble by — the reverse of resolveClientMessageId.
 *  A message this tab sent keeps its `local-user-N` client id so the optimistic
 *  bubble never remounts, and that client id is what the pane hands back when
 *  the reader edits the message. Every route validates a real UUID, so the
 *  prompt body has to carry the server's own id instead. */
function resolveServerMessageId(messageId: string, sessionId?: string) {
  for (const [serverId, entry] of serverToClientMessageId) {
    if (entry.clientId !== messageId) continue;
    if (sessionId && entry.sessionId !== sessionId) continue;
    return serverId;
  }
  return messageId;
}

function clearMessageIdAliases(sessionId?: string) {
  if (sessionId) {
    for (const [key, entry] of serverToClientMessageId) {
      if (entry.sessionId === sessionId) serverToClientMessageId.delete(key);
    }
    if (pendingOptimisticPair?.sessionId === sessionId) pendingOptimisticPair = null;
    serverConfirmedBusy.delete(sessionId);
    clearDelayedIdle(sessionId);
    return;
  }
  serverToClientMessageId.clear();
  pendingOptimisticPair = null;
  serverConfirmedBusy.clear();
  for (const timer of delayedIdleTimers.values()) window.clearTimeout(timer);
  delayedIdleTimers.clear();
}

/**
 * Take back the optimistic user/assistant pair of a prompt the server never
 * took. The two bubbles exist to be adopted by the server's own frames — with
 * the POST failed there are none coming, so the user bubble would sit in the
 * thread as a question nobody answers, and the retry of the same text (it waits
 * in the queue) would paint a second pair on top of it.
 */
function rollbackOptimisticPair(
  get: () => AppState,
  set: (partial: Partial<AppState>) => void,
  pair: { userId: string; assistantId: string; sessionId: string },
): void {
  if (pendingOptimisticPair === pair) pendingOptimisticPair = null;
  const current = liveDetail(get(), pair.sessionId);
  if (!current) return;
  const messages = current.messages.filter(
    (message) => message.id !== pair.userId && message.id !== pair.assistantId,
  );
  if (messages.length === current.messages.length) return;
  commitDetail(get, set, { ...current, messages });
}

/**
 * Take the thread back to what it was before a rejected edit: the prompt never
 * became a turn, so the server never truncated the reply that edit was going to
 * regenerate — keeping the cut thread on screen lost that answer until a reload.
 */
function rollbackEditedThread(
  get: () => AppState,
  set: (partial: Partial<AppState>) => void,
  pair: { userId: string; assistantId: string; sessionId: string },
  before: SessionDetailDto,
): void {
  if (pendingOptimisticPair === pair) pendingOptimisticPair = null;
  const current = liveDetail(get(), before.id);
  if (!current) return;
  commitDetail(get, set, { ...current, messages: before.messages });
}

function upsertMessage(messages: MessageDto[], message: MessageDto) {
  const clientMessageId = resolveClientMessageId(message.id, message.sessionId);
  const idx = messages.findIndex((m) => m.id === clientMessageId);
  if (idx >= 0) {
    const next = messages.slice();
    const previous = next[idx]!;
    next[idx] = {
      ...message,
      id: previous.id,
      // `message.created` is empty; a detail refresh has the canonical parts.
      parts: message.parts.length ? message.parts : previous.parts,
    };
    return next;
  }

  const pair = pendingOptimisticPair?.sessionId === message.sessionId ? pendingOptimisticPair : null;
  const pendingId =
    message.role === "user"
      ? pair?.userId
      : message.role === "assistant"
        ? pair?.assistantId
        : null;
  if (pendingId && messages.some((item) => item.id === pendingId)) {
    serverToClientMessageId.set(message.id, { clientId: pendingId, sessionId: message.sessionId });
    const next = messages.slice();
    const index = next.findIndex((item) => item.id === pendingId);
    const previous = next[index]!;
    next[index] = {
      ...message,
      id: pendingId,
      // `message.created` is intentionally empty; never wipe locally received parts.
      parts: message.parts.length ? message.parts : previous.parts,
    };
    if (message.role === "assistant") {
      migrateExpandedStepsMessageId(message.id, pendingId);
      pendingOptimisticPair = null;
    }
    return next;
  }

  return [...messages, message];
}

/** Keep recently opened chats warm so tree → chat feels instant. */
const sessionDetailCache = new Map<string, SessionDetailDto>();
/** Agent slash commands often arrive over WS before GET / selectSession. */
const slashCommandsCache = new Map<string, SlashCommandDto[]>();
const slashPollSeq = new Map<string, number>();
let selectSessionSeq = 0;

function readCachedSessionDetail(id: string): SessionDetailDto | undefined {
  const cached = sessionDetailCache.get(id);
  if (!cached) return undefined;
  return hydrateSessionSlashCommands(cached, slashCommandsCache) ?? undefined;
}

function rememberSessionDetail(detail: SessionDetailDto | null | undefined) {
  if (!detail?.id) return;
  const next = rememberSessionSlashCommands(detail, slashCommandsCache);
  sessionDetailCache.set(next.id, next);
  if (sessionDetailCache.size <= 24) return;
  const oldest = sessionDetailCache.keys().next().value;
  if (oldest) sessionDetailCache.delete(oldest);
}

function markRestoringDone(
  get: () => AppState,
  set: (partial: Partial<AppState>) => void,
  sessionId: string,
) {
  if (!get().restoringSessionIds[sessionId]) return;
  const next = { ...get().restoringSessionIds };
  delete next[sessionId];
  set({ restoringSessionIds: next });
}

/** In-flight POST /api/sessions per optimistic row, so a prompt sent before the
 *  server confirms the row waits for it instead of racing a 404. */
const pendingCreateById = new Map<string, Promise<unknown>>();
/** Safety net when nothing else reports a freshly created chat as ready. */
const INITIALIZING_TIMEOUT_MS = 15_000;

/** RFC 4122 v4 id; the server accepts it as the row's primary key. */
function newSessionId(): string {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  const bytes = c.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Same string the server stores for a titleless chat (i18n defaultSessionTitle). */
function sessionPlaceholderTitle(locale: AppLocale | undefined): string {
  return createTranslator(locale ?? "en")("common.newChat");
}

function nextSessionSortOrder(sessions: SessionDto[]): number {
  return sessions.reduce((max, s) => Math.max(max, s.sortOrder ?? 0), -1) + 1;
}

function markSessionInitialized(
  get: () => AppState,
  set: (partial: Partial<AppState>) => void,
  sessionId: string,
) {
  if (!get().initializingSessionIds[sessionId]) return;
  const next = { ...get().initializingSessionIds };
  delete next[sessionId];
  set({ initializingSessionIds: next });
}

/** Fresh chat rows stay marked until the agent runtime answers (or the safety
 *  timeout fires) so the pane can say "Инициализация…" instead of looking idle. */
function scheduleInitializingTimeout(
  get: () => AppState,
  set: (partial: Partial<AppState>) => void,
  sessionId: string,
) {
  if (typeof window === "undefined") return;
  window.setTimeout(() => markSessionInitialized(get, set, sessionId), INITIALIZING_TIMEOUT_MS);
}

/** Undo an optimistic create whose POST failed: drop the row and give the
 *  selection back to whatever chat was open before (if any). */
function rollbackOptimisticSession(
  get: () => AppState,
  set: (partial: Partial<AppState>) => void,
  id: string,
  previousActiveId: string | null,
) {
  const state = get();
  const details = { ...(state.sessionDetails ?? {}) };
  delete details[id];
  sessionDetailCache.delete(id);
  slashCommandsCache.delete(id);
  const wasActive = state.activeSessionId === id;
  const previousDetail =
    wasActive && previousActiveId
      ? (details[previousActiveId] ?? sessionDetailCache.get(previousActiveId) ?? null)
      : null;
  set({
    sessions: state.sessions.filter((s) => s.id !== id),
    sessionDetails: details,
    ...(wasActive
      ? { activeSessionId: previousActiveId, activeSession: previousDetail, sessionLoading: false }
      : {}),
  });
  if (!wasActive) return;
  if (previousActiveId) {
    syncPanesOnSelect(get, set, previousActiveId);
    return;
  }
  persistPanes([null], 0);
  set({ chatPaneIds: [null], focusedPaneIndex: 0 });
}

async function pollImportedTranscript(
  sessionId: string,
  get: () => AppState,
  set: (partial: Partial<AppState>) => void,
) {
  for (let i = 0; i < 50; i++) {
    await new Promise((r) => setTimeout(r, 400));
    if (!get().restoringSessionIds[sessionId]) return;
    try {
      const detail = await api.getSession(sessionId);
      if (!detail.messages.length) continue;
      const live = liveDetail(get(), sessionId);
      const merged: SessionDetailDto = {
        ...detail,
        messages:
          live && live.messages.length > detail.messages.length ? live.messages : detail.messages,
      };
      commitDetail(get, set, merged);
      markRestoringDone(get, set, sessionId);
      return;
    } catch {
      /* keep waiting */
    }
  }
  markRestoringDone(get, set, sessionId);
}

/** Session detail with warm slash-command cache applied (for UI selectors). */
export function selectLiveSessionDetail(
  state: Pick<AppState, "activeSession" | "sessionDetails">,
  sessionId: string | null | undefined,
): SessionDetailDto | null {
  if (!sessionId) return state.activeSession;
  const detail =
    state.activeSession?.id === sessionId
      ? state.activeSession
      : (state.sessionDetails ?? {})[sessionId] ?? sessionDetailCache.get(sessionId) ?? null;
  return hydrateSessionSlashCommands(detail, slashCommandsCache);
}

function liveDetail(state: AppState, sessionId: string): SessionDetailDto | null {
  return selectLiveSessionDetail(state, sessionId);
}

function paneSlots(state: Pick<AppState, "chatPaneIds"> | AppState): ChatPaneSlot[] {
  return Array.isArray(state.chatPaneIds) ? state.chatPaneIds : [null];
}

function commitDetail(
  get: () => AppState,
  set: (partial: Partial<AppState>) => void,
  next: SessionDetailDto,
) {
  rememberSessionDetail(next);
  const state = get();
  const keep =
    paneSlots(state).includes(next.id) ||
    state.activeSessionId === next.id ||
    Boolean((state.sessionDetails ?? {})[next.id]);
  set({
    sessionDetails: keep
      ? { ...(state.sessionDetails ?? {}), [next.id]: next }
      : (state.sessionDetails ?? {}),
    ...(state.activeSession?.id === next.id ? { activeSession: next } : {}),
  });
  if (next.messages.length) markRestoringDone(get, set, next.id);
  // A live detail that already carries agent commands means the runtime is up.
  if (!slashListStillLoading(next.slashCommands)) markSessionInitialized(get, set, next.id);
}

function preferSlashCommands(
  fetched: SessionDetailDto,
  live?: SessionDetailDto | null,
): SessionDetailDto {
  return preferSessionSlashCommands(fetched, live, slashCommandsCache);
}

function pollSlashCommands(
  sessionId: string,
  get: () => AppState,
  set: (partial: Partial<AppState>) => void,
) {
  const seq = (slashPollSeq.get(sessionId) ?? 0) + 1;
  slashPollSeq.set(sessionId, seq);
  const settled = () => markSessionInitialized(get, set, sessionId);
  void (async () => {
    for (let i = 0; i < 16; i++) {
      await new Promise((r) => setTimeout(r, 400));
      if (slashPollSeq.get(sessionId) !== seq) return;
      const live = liveDetail(get(), sessionId);
      const hydrated = hydrateSessionSlashCommands(live, slashCommandsCache);
      if (!slashListStillLoading(hydrated?.slashCommands)) {
        settled();
        return;
      }
      try {
        const fetched = preferSlashCommands(
          await api.getSession(sessionId),
          hydrated ?? live,
        );
        if (slashPollSeq.get(sessionId) !== seq) return;
        if (slashListStillLoading(fetched.slashCommands)) continue;
        const cur = hydrateSessionSlashCommands(liveDetail(get(), sessionId), slashCommandsCache);
        const next = { ...(cur ?? fetched), slashCommands: fetched.slashCommands };
        rememberSessionDetail(next);
        commitDetail(get, set, next);
        settled();
        return;
      } catch {
        settled();
        return;
      }
    }
    // Gave up polling — stop claiming the chat is still starting up.
    settled();
  })();
}

function persistPanes(ids: ChatPaneSlot[], focus: number) {
  writeStoredChatPanes(ids, focus);
}

function syncPanesOnSelect(get: () => AppState, set: (partial: Partial<AppState>) => void, id: string) {
  if (!chatSplitAllowed(get().settings.chatSplit)) {
    persistPanes([id], 0);
    set({ chatPaneIds: [id], focusedPaneIndex: 0 });
    return;
  }
  const panes = [...paneSlots(get())];
  const existing = panes.findIndex((slot) => slot === id);
  if (existing >= 0) {
    persistPanes(panes, existing);
    set({ focusedPaneIndex: existing });
    return;
  }
  if (panes.length === 0) {
    persistPanes([id], 0);
    set({ chatPaneIds: [id], focusedPaneIndex: 0 });
    return;
  }
  const idx = Math.max(0, Math.min(panes.length - 1, get().focusedPaneIndex));
  panes[idx] = id;
  persistPanes(panes, idx);
  set({ chatPaneIds: panes, focusedPaneIndex: idx });
}

/** Cheap equality so a quiet background refresh can skip a React paint. */
function sessionDetailQuickEqual(
  a: SessionDetailDto | null | undefined,
  b: SessionDetailDto | null | undefined,
) {
  if (!a || !b) return a === b;
  return (
    a.id === b.id &&
    a.updatedAt === b.updatedAt &&
    a.status === b.status &&
    a.title === b.title &&
    a.mode === b.mode &&
    a.messages.length === b.messages.length &&
    a.messages.at(-1)?.id === b.messages.at(-1)?.id &&
    (a.slashCommands?.length ?? 0) === (b.slashCommands?.length ?? 0) &&
    slashCommandsKey(a.slashCommands) === slashCommandsKey(b.slashCommands)
  );
}

/** Coalesce rapid token WS events into one React paint per frame. */
type PendingPartEvent = Extract<WsServerEvent, { type: "part.appended" | "part.updated" }>;
let pendingPartEvents: PendingPartEvent[] = [];
let pendingPartRaf = 0;

function flushPendingPartEvents(get: () => AppState, set: (partial: Partial<AppState>) => void) {
  pendingPartRaf = 0;
  const batch = pendingPartEvents;
  pendingPartEvents = [];
  if (!batch.length) return;

  const grouped = new Map<string, PendingPartEvent[]>();
  for (const event of batch) {
    const list = grouped.get(event.sessionId);
    if (list) list.push(event);
    else grouped.set(event.sessionId, [event]);
  }

  for (const [sessionId, events] of grouped) {
    const state = get();
    const current = liveDetail(state, sessionId);
    if (!current) continue;
    let messages = current.messages;
    let touched = false;
    const dropped = droppedByEdit.get(sessionId);
    for (const event of events) {
      if (partSilencedByCancel(state, sessionId, event.messageId)) continue;
      if (dropped?.has(event.messageId)) continue;
      let messageId = resolveClientMessageId(event.messageId, current.id);
      if (messageId === event.messageId) {
        const optimisticId =
          pendingOptimisticPair?.sessionId === current.id ? pendingOptimisticPair.assistantId : null;
        if (optimisticId && messages.some((message) => message.id === optimisticId)) {
          serverToClientMessageId.set(event.messageId, {
            clientId: optimisticId,
            sessionId: current.id,
          });
          messageId = optimisticId;
        }
      }
      let found = false;
      messages = messages.map((m) => {
        if (m.id !== messageId) return m;
        found = true;
        touched = true;
        return { ...m, parts: upsertMessagePart(m, { ...event.part, messageId }) };
      });
      if (!found) {
        touched = true;
        messages = [
          ...messages,
          {
            id: messageId,
            sessionId: event.sessionId,
            role: "assistant",
            createdAt: new Date().toISOString(),
            parts: [{ ...event.part, messageId }],
          },
        ];
      }
    }
    if (!touched) continue;
    commitDetail(get, set, { ...current, messages });
    reviveRunningIfTurnActive(sessionId, messages, get, set);
  }
}

function queuePartEvent(
  event: PendingPartEvent,
  get: () => AppState,
  set: (partial: Partial<AppState>) => void,
) {
  pendingPartEvents.push(event);
  if (pendingPartRaf) return;
  pendingPartRaf = requestAnimationFrame(() => flushPendingPartEvents(get, set));
}

function reconcileFinishedTurn(
  sessionId: string,
  get: () => AppState,
  set: (partial: Partial<AppState>) => void,
  turnEpoch?: number,
) {
  const epoch = turnEpoch ?? get().promptEpochBySession?.[sessionId];
  window.setTimeout(() => {
    void api
      .getSession(sessionId)
      .then((detail) => {
        // Hold off once a newer prompt owns the chat — that turn is busy for
        // real, and this answer describes the one before it: writing its thread
        // and dropping its aliases would take the live turn's busy marker with
        // it, leaving the chat frozen on `running` with no frame left to end it.
        if (get().promptEpochBySession?.[sessionId] !== epoch) return;
        const state = get();
        const current = liveDetail(state, sessionId);
        if (current) {
          commitDetail(get, set, mergeSessionQuestionAnswers(current, detail));
          clearMessageIdAliases(sessionId);
        }
        // The row gets the last word: a thread whose parts still look live after
        // the turn ended never leaves the idle timer's bail-out, so this fetch is
        // the only thing left that can unlock the composer.
        if (
          detail.status === "idle" ||
          detail.status === "error" ||
          detail.status === "closed"
        ) {
          releaseClientBusy(sessionId, detail.status);
        }
      })
      .catch(() => {
        // The live WS already rendered what it could; a later selection retries.
      });
  }, 120);
}

function markUnseenFinishedIfAway(
  sessionId: string,
  get: () => AppState,
  set: (partial: Partial<AppState>) => void,
) {
  const state = get();
  if (state.activeSessionId === sessionId) return;
  if (state.unseenFinishedTurns[sessionId]) return;
  set({ unseenFinishedTurns: { ...state.unseenFinishedTurns, [sessionId]: true } });
}

function clearUnseenFinished(
  sessionId: string,
  get: () => AppState,
  set: (partial: Partial<AppState>) => void,
) {
  const state = get();
  if (!state.unseenFinishedTurns[sessionId]) return;
  const next = { ...state.unseenFinishedTurns };
  delete next[sessionId];
  set({ unseenFinishedTurns: next });
}

/** Debounce typing into a composer from hitting the settings row on each key. */
const DRAFT_PERSIST_DELAY_MS = 600;
let draftPersistTimer: number | null = null;

/**
 * The one way a settings bag from the server reaches the store.
 *
 * A reply is written by whatever build the server is running, which is not
 * always the build the browser was loaded from: a server started before a
 * setting came back answers without it. Storing such a reply raw blanked the
 * whole app — the composer's chip row read `chatChipOptions.folder.truncate`,
 * the render threw, React unmounted the tree, and because a draft is persisted
 * as a settings write, the crash fed on the reader's first typed word (chat
 * 1014a346). The merge is the same one the boot payload gets, so every field the
 * UI reads is present no matter what the reply carried.
 */
function savedSettings(reply: unknown): AppSettings {
  return mergeClientAppSettings(reply);
}

function scheduleComposerDraftPersist(get: () => AppState) {
  if (typeof window === "undefined") return;
  if (draftPersistTimer !== null) window.clearTimeout(draftPersistTimer);
  draftPersistTimer = window.setTimeout(() => {
    draftPersistTimer = null;
    const current = get().settings.composerDrafts ?? {};
    const next = composerDraftSnapshot();
    let changed = Object.keys(current).length !== Object.keys(next).length;
    if (!changed) {
      for (const [k, v] of Object.entries(next)) {
        const was = current[k];
        if (
          !was ||
          was.text !== v.text ||
          was.files.length !== v.files.length ||
          v.files.some((f, i) => was.files[i]?.name !== f.name || was.files[i]?.path !== f.path)
        ) {
          changed = true;
          break;
        }
      }
    }
    if (!changed) return;
    void get().saveSettings({ composerDrafts: next });
  }, DRAFT_PERSIST_DELAY_MS);
}

setComposerDraftPersistSink(() => scheduleComposerDraftPersist(useAppStore.getState));

/**
 * Upload the files a card was given and answer with everything the task now
 * carries. The server binds each upload to the task itself, and the board paints
 * a card's files from that list — a row left without them lost the attachment
 * and its link colour as soon as the card was opened again.
 */
async function uploadTaskFiles(
  id: string,
  files: File[] | undefined,
  bound: TaskAttachmentDto[] | undefined,
): Promise<TaskAttachmentDto[]> {
  const next = [...(bound ?? [])];
  for (const file of files ?? []) {
    try {
      const saved = await api.uploadAttachment(id, file, file.name || "file");
      next.push({ name: saved.name, path: saved.path });
    } catch {
      // The task exists; one lost file must not undo the write.
    }
  }
  return next;
}

async function loadAppData(
  set: (partial: Partial<AppState>) => void,
  get: () => AppState,
) {
  const storedTheme = localStorage.getItem("acpio.theme") as Theme | null;
  const storedLocale = localStorage.getItem("acpio.locale") as AppLocale | null;
  const settings = savedSettings(await api.getSettings());
  const theme = storedTheme ?? settings.theme ?? "light";
  const locale =
    storedLocale === "en" || storedLocale === "ru" ? storedLocale : settings.locale ?? "en";
  get().applyTheme(theme);
  get().applyLocale(locale);
  applyAppearance(settings);
  const sessions = await api.listSessions();
  let serverPlatform: string | null = null;
  try {
    const health = await api.health();
    serverPlatform = health.platform;
  } catch {
    /* ignore */
  }
  // Restore persisted composer text before any pane mounts, so the first paint
  // already shows the draft (the pane reads the registry on session bind).
  seedComposerDrafts(settings.composerDrafts);
  set({ settings: { ...settings, theme, locale }, sessions, themes: [], serverPlatform });
  void get().probeAllAgents({
    quiet: hasStoredAgentAvailability(get().agentAvailability),
    reportOffline: hasStoredAgentAvailability(get().agentAvailability),
  });
  const storedId =
    typeof window !== "undefined" ? localStorage.getItem(ACTIVE_SESSION_KEY) : null;
  const stored = readStoredChatPanes();
  const known = new Set(sessions.map((s) => s.id));
  const splitOn = chatSplitAllowed(get().settings.chatSplit);
  // The tree list carries regular chats only, yet a board task can be the
  // session in focus (or sit in a pane) — it lives in another partition.
  // Validate the ids the list cannot vouch for against the server instead of
  // treating them as gone, or a reload would jump to the newest chat.
  const unlisted: string[] = [];
  if (storedId && !known.has(storedId)) unlisted.push(storedId);
  if (splitOn) {
    for (const id of stored?.ids ?? []) {
      if (id && !known.has(id)) unlisted.push(id);
    }
  }
  const probed = new Map<string, SessionDetailDto>();
  await Promise.all(
    [...new Set(unlisted)].map(async (id) => {
      try {
        const detail = await api.getSession(id);
        known.add(id);
        probed.set(id, detail);
        rememberSessionDetail(detail);
      } catch {
        // Deleted row or a stale id: drop it the way any unknown slot is dropped.
      }
    }),
  );
  const pick = storedId && known.has(storedId) ? storedId : sessions[0]?.id ?? null;
  if (pick) {
    const ids = splitOn
      ? sanitizeChatPanes(stored?.ids ?? [pick], known, pick)
      : [pick];
    const focus = splitOn
      ? Math.max(0, Math.min(ids.length - 1, stored?.focus ?? 0))
      : 0;
    const focusId = ids[focus] ?? pick;
    writeStoredChatPanes(ids, focus);
    set({
      activeSessionId: focusId,
      sessionLoading: true,
      chatPaneIds: ids,
      focusedPaneIndex: focus,
    });
    void get().selectSession(focusId);
    for (const id of ids) {
      if (!id || id === focusId) continue;
      const warm = probed.get(id);
      if (warm) {
        commitDetail(get, set, warm);
        continue;
      }
      void api
        .getSession(id)
        .then((detail) => commitDetail(get, set, detail))
        .catch(() => {
          /* pane will retry when focused */
        });
    }
  } else {
    set({ activeSessionId: null, activeSession: null, chatPaneIds: [null], focusedPaneIndex: 0 });
  }
  // A queue restored from a reload waits for a free slot; the list just told us
  // which chats are idle, so this is the boot's one chance to hand it over.
  void get().drainPromptQueue();
}

// Theme-scoped CSS lives under [data-theme=...] — set it synchronously at
// module load so the first paint (and any failed settings fetch) still shows
// the persisted theme instead of falling back to base variables.
if (typeof document !== "undefined") {
  try {
    const storedTheme = localStorage.getItem("acpio.theme") as Theme | null;
    document.documentElement.setAttribute("data-theme", storedTheme === "dark" ? "dark" : "light");
  } catch {
    /* ignore */
  }
}

/**
 * Desktop panel collapse preference for `panel`, read synchronously so a reload
 * restores the panel without flashing it open. The mobile sheet is transient (it
 * starts closed and is dismissed on navigation), so below 900px the stored value
 * is ignored.
 */
function readStoredSidebarOpen(panel: SidebarPanel): boolean {
  if (typeof window === "undefined") return true;
  if (window.innerWidth < 900) return false;
  try {
    const raw = localStorage.getItem(SIDEBAR_OPEN_KEYS[panel]);
    if (raw !== null) return raw !== "0";
    // The settings nav has no preference of its own yet — start from the tree's,
    // so opening settings never springs a collapsed panel back open.
    return panel === "settings" ? readStoredSidebarOpen("tree") : true;
  } catch {
    return true;
  }
}

/**
 * The board rail is folded once and stays folded: a reload used to bring it back
 * open, undoing a choice the reader made for their screen. Read synchronously so
 * the first paint is already folded.
 */
function readStoredBoardRailOpen(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return localStorage.getItem(BOARD_RAIL_OPEN_KEY) !== "0";
  } catch {
    return true;
  }
}

function writeStoredBoardRailOpen(open: boolean) {
  try {
    localStorage.setItem(BOARD_RAIL_OPEN_KEY, open ? "1" : "0");
  } catch {
    // ignore
  }
}

/**
 * The folder each board's rail was narrowed to, per board: a switched-to board
 * opens on its own last pick — or all projects — instead of the filter the
 * board left on screen.
 */
function readStoredBoardFilterCwd(): Record<string, string | null> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(BOARD_FILTER_CWD_KEY) ?? "{}");
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, string | null> = {};
    for (const [boardId, cwd] of Object.entries(parsed as Record<string, unknown>)) {
      // All projects is the absence of a folder, so only a name is kept.
      if (boardId && typeof cwd === "string" && cwd) out[boardId] = cwd;
    }
    return out;
  } catch {
    return {};
  }
}

function writeStoredBoardFilterCwd(map: Record<string, string | null>) {
  try {
    const kept = Object.entries(map).filter(([, cwd]) => typeof cwd === "string" && cwd);
    localStorage.setItem(BOARD_FILTER_CWD_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // A browser that refuses storage only loses the pick on reload.
  }
}

/** Mirror of {@link readStoredSidebarOpen} — mobile sheet toggles are not kept. */
function writeStoredSidebarOpen(panel: SidebarPanel, open: boolean) {
  if (typeof window === "undefined" || window.innerWidth < 900) return;
  try {
    localStorage.setItem(SIDEBAR_OPEN_KEYS[panel], open ? "1" : "0");
  } catch {
    // ignore
  }
}

const initialActiveSessionId =
  typeof window !== "undefined" ? localStorage.getItem(ACTIVE_SESSION_KEY) : null;
const initialConsoleOpenSessions = readConsoleOpenSessions();
const initialGitPanelOpenSessions = readGitPanelOpenSessions();

function resolveExclusiveSidePanels(
  consoleOpen: boolean,
  gitPanelOpen: boolean,
): { consoleOpen: boolean; gitPanelOpen: boolean } {
  if (consoleOpen && gitPanelOpen) return { consoleOpen: true, gitPanelOpen: false };
  return { consoleOpen, gitPanelOpen };
}

const initialSidePanels = resolveExclusiveSidePanels(
  Boolean(initialActiveSessionId && initialConsoleOpenSessions.has(initialActiveSessionId)),
  Boolean(initialActiveSessionId && initialGitPanelOpenSessions.has(initialActiveSessionId)),
);

/**
 * Every column write answers with the whole board, and the server broadcasts it
 * too. A reader who presses an arrow twice runs two round trips at once, and the
 * first one — the older order — may land last: the strip would then snap back,
 * the column they just moved jumping to its old line. So each write takes a
 * ticket and only the newest may land; dropping an older answer costs nothing,
 * the newest one carries the board. The broadcast of a write that started before
 * our own may also arrive late (it is answered before our room trip is over), so
 * no board frame lands while a write of ours is still out.
 */
const boardWriteTicket = new Map<string, number>();
const boardWritesOut = new Map<string, number>();

function beginBoardWrite(boardId: string): { newest: () => boolean; end: () => void } {
  const ticket = (boardWriteTicket.get(boardId) ?? 0) + 1;
  boardWriteTicket.set(boardId, ticket);
  boardWritesOut.set(boardId, (boardWritesOut.get(boardId) ?? 0) + 1);
  return {
    newest: () => boardWriteTicket.get(boardId) === ticket,
    end: () =>
      boardWritesOut.set(boardId, Math.max(0, (boardWritesOut.get(boardId) ?? 1) - 1)),
  };
}

/** Whether a column write of ours is still on the wire for this board. */
function boardWriteOut(boardId: string): boolean {
  return (boardWritesOut.get(boardId) ?? 0) > 0;
}

export const useAppStore = create<AppState>((set, get) => ({
  settings: DEFAULT_SETTINGS,
  serverPlatform: null,
  sessions: [],
  themes: [],
  activeSessionId: null,
  activeSession: null,
  chatPaneIds: [null],
  focusedPaneIndex: 0,
  sessionDetails: {},
  consoleOpen: initialSidePanels.consoleOpen,
  gitPanelOpen: initialSidePanels.gitPanelOpen,
  knownFolders: [],
  folderTags: {},
  setFolderTag: async (cwd, tag) => {
    try {
      const tags = await api.setFolderTag(cwd, tag);
      set({ folderTags: tags });
      // A tag on a folder without a remembered row creates that row.
      if (!get().knownFolders.includes(cwd)) void get().refreshFolders();
    } catch {
      // server offline — keep the current tags
    }
  },
  refreshFolders: async () => {
    try {
      const folders = await api.listFolders();
      // One-time migration: folders remembered in localStorage (the previous
      // client-only list) are pushed to the server so they survive across
      // devices, then the local copy is dropped.
      try {
        const raw = localStorage.getItem("acpio.knownFolders.v1");
        if (raw) {
          const parsed = JSON.parse(raw) as unknown;
          const legacy = Array.isArray(parsed)
            ? parsed.filter((v): v is string => typeof v === "string")
            : [];
          const legacyOnly = legacy.filter((f) => !folders.includes(f));
          if (legacyOnly.length > 0) {
            void api.rememberFolders(legacyOnly).then(() => {
              try {
                localStorage.removeItem("acpio.knownFolders.v1");
              } catch {
                // ignore
              }
            });
          } else {
            localStorage.removeItem("acpio.knownFolders.v1");
          }
        }
      } catch {
        // ignore malformed local data
      }
      set({ knownFolders: folders });
      try {
        set({ folderTags: await api.listFolderTags() });
      } catch {
        // tags are cosmetic — an old server without them is fine
      }
      void get().refreshProjectMcp();
    } catch {
      // server offline — keep the current list
    }
  },
  projectMcp: {},
  refreshProjectMcp: async (cwd) => {
    try {
      const folders = await api.projectMcp(cwd);
      set((s) => ({ projectMcp: { ...s.projectMcp, ...folders } }));
    } catch {
      // server offline — keep the last known discovery
    }
  },
  deleteFolder: async (cwd) => {
    try {
      await api.deleteFolder(cwd);
      set((s) => ({
        knownFolders: s.knownFolders.filter((f) => f !== cwd),
        folderTags: Object.fromEntries(
          Object.entries(s.folderTags).filter(([key]) => key !== cwd),
        ),
      }));
      void get().refreshSessions();
    } catch {
      // server offline — keep the folder
    }
  },
  reorderFolders: async (items) => {
    try {
      const folders = await api.reorderFolders(items);
      set({ knownFolders: folders });
    } catch {
      // server offline — keep the current list
    }
  },
  bgJobs: [],
  openEditors: [],
  editorRootChoice: readEditorRootChoice(),
  editorReveal: null,
  revealInEditor: (request) =>
    set((s) => ({ editorReveal: { ...request, seq: (s.editorReveal?.seq ?? 0) + 1 } })),
  consumeEditorReveal: (seq) =>
    set((s) => (s.editorReveal?.seq === seq ? { editorReveal: null } : {})),
  openWorkspaceEditor: (root, opts) => {
    const canonical = canonicalCwd(root);
    if (!canonical) return;
    const state = get();
    const focusedId =
      state.chatPaneIds.length > 1
        ? (state.chatPaneIds[state.focusedPaneIndex] ?? null)
        : null;
    const chatId =
      opts?.chatId !== undefined
        ? opts.chatId
        : (focusedId ?? state.activeSession?.id ?? state.activeSessionId ?? null);
    const chatCwd =
      state.activeSession?.cwd ??
      state.sessions.find((session) => session.id === chatId)?.cwd ??
      "";
    const paneSessionId =
      opts?.sessionId !== undefined
        ? opts.sessionId
        : chatId && canonicalCwd(chatCwd) === canonical
          ? chatId
          : (state.sessions.find((session) => canonicalCwd(session.cwd) === canonical)?.id ?? null);
    const choice = { root: canonical, chatId };
    set({ editorRootChoice: choice });
    writeEditorRootChoice(choice);
    get().openEditor(canonical, paneSessionId);
    // The pane is the point of the action: a folder opened into a hidden pane
    // would be a click that did nothing.
    if (state.settings.editorSplit === "off") void get().saveSettings({ editorSplit: "left" });
  },
  openEditor: (root, sessionId) => {
    if (!root) return;
    set((s) => {
      const open = s.openEditors.some((pane) => pane.root === root);
      return {
        openEditors: open
          ? s.openEditors.map((pane) => (pane.root === root ? { ...pane, sessionId } : pane))
          : [...s.openEditors, { root, sessionId, tabs: 0 }],
      };
    });
  },
  closeEditor: (root) => set((s) => ({ openEditors: s.openEditors.filter((pane) => pane.root !== root) })),
  closeAllEditors: () => set({ openEditors: [] }),
  setEditorTabs: (root, tabs) =>
    set((s) => ({
      openEditors: s.openEditors.map((pane) => (pane.root === root ? { ...pane, tabs } : pane)),
    })),
  refreshBackgroundJobs: async () => {
    try {
      set({ bgJobs: await api.backgroundJobs() });
    } catch {
      // server offline — keep the current list
    }
  },
  stopBackgroundJob: async (id) => {
    try {
      const { job } = await api.stopBackgroundJob(id);
      set((s) => ({ bgJobs: upsertBackgroundJob(s.bgJobs, job) }));
    } catch (err) {
      // The caller owns the message (a toast), so the failure is re-thrown
      // after the list is put back in step with the server — the only thing
      // that knows whether the kill landed.
      console.error("stop background job failed", err);
      void get().refreshBackgroundJobs();
      throw err;
    }
  },
  forgetBackgroundJob: async (id) => {
    try {
      await api.forgetBackgroundJob(id);
      set((s) => ({ bgJobs: s.bgJobs.filter((job) => job.id !== id) }));
    } catch (err) {
      console.error("forget background job failed", err);
      void get().refreshBackgroundJobs();
    }
  },
  clearFinishedBackgroundJobs: async () => {
    try {
      const { removed } = await api.clearFinishedBackgroundJobs();
      const gone = new Set(removed);
      set((s) => ({ bgJobs: s.bgJobs.filter((job) => !gone.has(job.id)) }));
    } catch (err) {
      console.error("clear background jobs failed", err);
    }
  },
  boards: [],
  refreshBoards: async () => {
    try {
      set({ boards: await api.listBoards() });
    } catch {
      // server offline — keep the current list
    }
  },
  workspaces: [],
  refreshWorkspaces: async () => {
    try {
      const list = await api.listWorkspaces();
      set({ workspaces: Array.isArray(list) ? list : [] });
    } catch {
      // server offline — no workspace marks in the tree
    }
  },
  setWorkspaceEnabled: async (cwd, enabled) => {
    const key = canonicalCwd(cwd);
    const existing = get().workspaces.find((w) => canonicalCwd(w.cwd) === key);
    if (enabled) {
      // A folder that was never a workspace is made one; a paused one resumes
      // with its flow and settings intact.
      if (existing) await api.updateWorkspace(cwd, { enabled: true });
      else await api.createWorkspace(cwd);
    } else {
      await api.updateWorkspace(cwd, { enabled: false });
    }
    await get().refreshWorkspaces();
  },
  createBoard: async (name) => {
    try {
      const board = await api.createBoard(name);
      set((s) => ({ boards: [...s.boards, board] }));
      return board;
    } catch {
      return null;
    }
  },
  renameBoard: async (id, name) => {
    try {
      const board = await api.updateBoard(id, { name });
      set((s) => ({ boards: s.boards.map((b) => (b.id === id ? board : b)) }));
    } catch {
      // server offline — keep the current name
    }
  },
  deleteBoard: async (id) => {
    try {
      const res = await api.deleteBoard(id);
      set((s) => ({
        boards: res.boards ?? s.boards.filter((b) => b.id !== id),
        boardSessions: [],
      }));
    } catch {
      // server offline — keep the board
    }
  },
  reorderBoards: async (items) => {
    const orderById = new Map(items.map((item) => [item.id, item.sortOrder]));
    // Optimistic — the sidebar already re-flowed the rows.
    set((s) => ({
      boards: s.boards
        .map((board) =>
          orderById.has(board.id) ? { ...board, sortOrder: orderById.get(board.id)! } : board,
        )
        .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt)),
    }));
    try {
      await Promise.all(items.map((item) => api.updateBoard(item.id, { sortOrder: item.sortOrder })));
    } catch {
      void get().refreshBoards();
    }
  },
  setBoardFolders: async (id, cwds) => {
    try {
      const res = await api.setBoardFolders(id, cwds);
      set((s) => ({
        boards: s.boards.map((b) =>
          b.id === id
            ? {
                ...b,
                folders: res.folders,
                // A folder the board no longer carries loses its tag with it.
                folderTags: Object.fromEntries(
                  Object.entries(b.folderTags ?? {}).filter(([cwd]) => res.folders.includes(cwd)),
                ),
                // ...and so do its task queue switches.
                folderAutoRun: Object.fromEntries(
                  Object.entries(b.folderAutoRun ?? {}).filter(([cwd]) =>
                    res.folders.includes(cwd),
                  ),
                ),
                folderWaitQueue: Object.fromEntries(
                  Object.entries(b.folderWaitQueue ?? {}).filter(([cwd]) =>
                    res.folders.includes(cwd),
                  ),
                ),
              }
            : b,
        ),
      }));
    } catch {
      // server offline — keep the current folders
    }
  },
  setBoardFolderTag: async (id, cwd, tag) => {
    try {
      const folderTags = await api.setBoardFolderTag(id, cwd, tag);
      set((s) => ({
        boards: s.boards.map((b) => (b.id === id ? { ...b, folderTags } : b)),
      }));
    } catch {
      // server offline — keep the current tags
    }
  },
  setBoardFolderAutoRun: async (id, cwd, autoRun) => {
    // Optimistic: the folder menu flips at once, the row follows on reconcile.
    set((s) => ({
      boards: s.boards.map((b) => {
        if (b.id !== id) return b;
        const folderAutoRun = { ...b.folderAutoRun };
        if (autoRun) folderAutoRun[cwd] = true;
        else delete folderAutoRun[cwd];
        return { ...b, folderAutoRun };
      }),
    }));
    try {
      const folderAutoRun = await api.setBoardFolderAutoRun(id, cwd, autoRun);
      set((s) => ({
        boards: s.boards.map((b) => (b.id === id ? { ...b, folderAutoRun } : b)),
      }));
    } catch {
      // server offline — the switch keeps the value the user picked
    }
  },
  setBoardFolderWaitQueue: async (id, cwd, waitQueue) => {
    set((s) => ({
      boards: s.boards.map((b) => {
        if (b.id !== id) return b;
        const folderWaitQueue = { ...b.folderWaitQueue };
        if (waitQueue) folderWaitQueue[cwd] = true;
        else delete folderWaitQueue[cwd];
        return { ...b, folderWaitQueue };
      }),
    }));
    try {
      const folderWaitQueue = await api.setBoardFolderWaitQueue(id, cwd, waitQueue);
      set((s) => ({
        boards: s.boards.map((b) => (b.id === id ? { ...b, folderWaitQueue } : b)),
      }));
    } catch {
      // server offline — the switch keeps the value the user picked
    }
  },
  addBoardColumn: async (id, body) => {
    const write = beginBoardWrite(id);
    try {
      const board = await api.addBoardColumn(id, body);
      if (write.newest()) set((s) => ({ boards: s.boards.map((b) => (b.id === id ? board : b)) }));
    } catch {
      // server offline — the strip keeps the columns it has
    } finally {
      write.end();
    }
  },
  updateBoardColumn: async (id, columnId, patch) => {
    const write = beginBoardWrite(id);
    try {
      const board = await api.updateBoardColumn(id, columnId, patch);
      if (write.newest()) set((s) => ({ boards: s.boards.map((b) => (b.id === id ? board : b)) }));
    } catch {
      // server offline — keep what the board shows
    } finally {
      write.end();
    }
  },
  deleteBoardColumn: async (id, columnId) => {
    const write = beginBoardWrite(id);
    try {
      const board = await api.deleteBoardColumn(id, columnId);
      if (write.newest()) set((s) => ({ boards: s.boards.map((b) => (b.id === id ? board : b)) }));
    } catch {
      // server offline — the column stays
    } finally {
      write.end();
    }
  },
  reorderBoardColumns: async (id, ids) => {
    const write = beginBoardWrite(id);
    // Optimistic: the strip already moved the column, the server catches up.
    set((s) => ({
      boards: s.boards.map((b) => {
        if (b.id !== id) return b;
        const order = new Map(ids.map((columnId, index) => [columnId, index]));
        return {
          ...b,
          columns: [...b.columns]
            .map((column) =>
              order.has(column.id) ? { ...column, sortOrder: order.get(column.id)! } : column,
            )
            .sort((a, c) => a.sortOrder - c.sortOrder),
        };
      }),
    }));
    try {
      const board = await api.reorderBoardColumns(id, ids);
      if (write.newest()) set((s) => ({ boards: s.boards.map((b) => (b.id === id ? board : b)) }));
    } catch {
      // A stale failure has nothing to put back — a newer write owns the board.
      if (write.newest()) void get().refreshBoards();
    } finally {
      write.end();
    }
  },
  setTaskColumn: async (id, columnId) => {
    const previous = get().boardSessions.find((b) => b.id === id)?.boardColumnId ?? null;
    const apply = (value: string | null) => (s: AppState) => ({
      boardSessions: s.boardSessions.map((b) =>
        b.id === id ? { ...b, boardColumnId: value } : b,
      ),
    });
    // The card answers the drop at once; a failed write puts it back.
    set(apply(columnId));
    try {
      const updated = await api.updateSession(id, { boardColumnId: columnId });
      set((s) => ({ boardSessions: s.boardSessions.map((b) => (b.id === id ? updated : b)) }));
    } catch {
      set(apply(previous));
    }
  },
  boardSessions: [],
  refreshBoardSessions: async (boardId) => {
    try {
      const tasks = await api.listBoardSessions(boardId);
      // The cards come back carrying the runtime's own answer (the server puts
      // the live turn in `status`), so there is nothing left to reconcile here:
      // the sweep this used to await cost one round-trip per task, and the
      // board waited on all of them before it could show its own list.
      set({ boardSessions: tasks });
    } catch {
      // server offline — keep the current list
    }
  },
  createBoardTask: async ({ boardId, cwd, columnId, description, provider, model, modelParams, files, attachments }) => {
    try {
      const title = titleFromTaskDescription(description);
      const task = await api.createSession({
        boardId,
        cwd,
        ...(columnId ? { boardColumnId: columnId } : {}),
        taskDescription: description,
        ...(provider ? { provider } : {}),
        ...(model ? { model } : {}),
        ...(modelParams && Object.keys(modelParams).length ? { modelParams } : {}),
        ...(title ? { title } : {}),
        // Files the server already holds are bound to the task as it is made:
        // there is nothing to upload, and nothing may start before they land.
        ...(attachments?.length ? { attachments } : {}),
      });
      // The files ride behind the row (the upload is per session) and are
      // bound to the task server-side, so they reach the agent with the first
      // turn — including one that runs days later, from another device.
      const row = {
        ...task,
        taskAttachments: await uploadTaskFiles(task.id, files, task.taskAttachments),
      };
      set((s) => ({ boardSessions: [row, ...s.boardSessions] }));
      return row;
    } catch {
      return null;
    }
  },
  setTaskDone: async (id, done) => {
    try {
      const updated = await api.updateSession(id, {
        doneAt: done ? new Date().toISOString() : null,
        // Closing a card is the lifecycle's answer, and Done is where it
        // shows: the lane the reader had parked the card on goes with the
        // mark, in the same write. Otherwise the card is closed and stays on
        // its lane, reading as an open task with only «вернуть в работу» on it.
        ...(done ? { boardColumnId: null } : {}),
      });
      set((s) => ({
        boardSessions: s.boardSessions.map((b) => (b.id === id ? updated : b)),
      }));
    } catch {
      // server offline — the WS mirror reconciles on the next event
    }
  },
  setTaskFavorite: async (id, favorite) => {
    // The heart answers the press, not the round-trip; a failed write puts the
    // card back the way it was instead of leaving a lie on the board.
    const apply = (value: boolean) => (s: AppState) => ({
      boardSessions: s.boardSessions.map((b) => (b.id === id ? { ...b, favorite: value } : b)),
    });
    set(apply(favorite));
    try {
      const updated = await api.updateSession(id, { favorite });
      set((s) => ({ boardSessions: s.boardSessions.map((b) => (b.id === id ? updated : b)) }));
    } catch {
      set(apply(!favorite));
    }
  },
  setTaskProvider: async (id, provider) => {
    try {
      const updated = await api.updateSession(id, { provider });
      set((s) => ({
        boardSessions: s.boardSessions.map((b) => (b.id === id ? updated : b)),
      }));
    } catch {
      // server offline — the WS mirror reconciles on the next event
    }
  },
  updateBoardTask: async (id, { description, provider, model, modelParams, files, attachments }) => {
    // The card's text and the chat's own name are the same line: the title is
    // the description's first line, derived exactly as createBoardTask does.
    const title = titleFromTaskDescription(description);
    let updated: SessionDto;
    try {
      updated = await api.updateSession(id, {
        taskDescription: description,
        ...(title ? { title } : {}),
        ...(provider ? { provider } : {}),
        ...(model ? { model } : {}),
        ...(modelParams && Object.keys(modelParams).length ? { modelParams } : {}),
        // Files the server already holds are bound by this write: there is
        // nothing to upload, and nothing leaves the task to carry them.
        ...(attachments?.length ? { attachments } : {}),
      });
    } catch {
      // server offline — the card keeps the text it had
      return;
    }
    // The files ride behind the row (the upload is per session) and are bound
    // to the task server-side, so they reach the agent with the first turn.
    const row = {
      ...updated,
      taskAttachments: await uploadTaskFiles(id, files, updated.taskAttachments),
    };
    set((s) => ({ boardSessions: s.boardSessions.map((b) => (b.id === id ? row : b)) }));
  },
  reorderBoardTasks: async (items) => {
    // Optimistic: the board already shows the new order. This shortcut avoids
    // reorderSessions, whose response carries the chat tree, not board tasks.
    const orderById = new Map(items.map((item) => [item.id, item.sortOrder]));
    set((s) => ({
      boardSessions: s.boardSessions.map((b) =>
        orderById.has(b.id) ? { ...b, sortOrder: orderById.get(b.id) ?? b.sortOrder } : b,
      ),
    }));
    try {
      await api.reorderSessions(items);
    } catch {
      // server offline — the next refresh reconciles the stored order
    }
  },
  deleteBoardTask: async (id) => {
    try {
      await api.deleteSession(id);
    } catch {
      // server offline — keep the card so nothing is silently lost
      return;
    }
    set((s) => ({
      boardSessions: s.boardSessions.filter((b) => b.id !== id),
      ...(s.activeSessionId === id ? { activeSessionId: null, activeSession: null } : {}),
    }));
  },
  focusMessageId: null,
  sessionLoading: false,
  restoringSessionIds: {},
  initializingSessionIds: {},
  speakingMessageId: null,
  ttsLoading: false,
  modelsCatalog: typeof window !== "undefined" ? readStoredModelsCatalog() : null,
  modelsLoading:
    typeof window !== "undefined"
      ? !(readStoredModelsCatalog()?.models?.length)
      : true,
  allAdapters: [],
  adapters: [],
  adaptersLoaded: false,
  sidebarOpen: readStoredSidebarOpen("tree"),
  boardFoldersOpen: false,
  boardRailOpen: readStoredBoardRailOpen(),
  openBoardId: null,
  boardFilterCwd: readStoredBoardFilterCwd(),
  boardFavoritesOnly: {},
  taskPaneId: null,
  reportView: null,
  connected: false,
  connection: "connecting",
  agentAvailable: false,
  agentAvailability: typeof window !== "undefined" ? readStoredAgentAvailability() : {},
  agentProbing: {},
  agentGateDismissed:
    typeof window !== "undefined" && hasStoredAgentAvailability(),
  agentOfflineWarning: [],
  harnessNotConfigured: null,
  pendingPermission: null,
  permissionQueue: [],
  pendingQuestion: null,
  settingsQuery: "",
  setSettingsQuery: (query) => set({ settingsQuery: query }),
  promptEpoch: 0,
  cancelledPromptEpoch: -1,
  // A reload finds the requests the agent was never handed; the boot drain sends them.
  promptQueue: readStoredPromptQueue(),
  composerModes: readComposerModes(),
  inflight: 0,
  inflightBySession: {},
  promptEpochBySession: {},
  cancelledPromptEpochBySession: {},
  unseenFinishedTurns: {},
  loading: false,
  bootstrapped: false,
  error: null,

  // Apply the persisted theme before the first paint: theme-scoped rules
  // (e.g. the sidebar "New chat" button) must be correct even when the
  // settings fetch fails or races, which would otherwise leave the app on
  // default (light) variables with no data-theme attribute.
  applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("acpio.theme", theme);
  },

  applyLocale(locale) {
    document.documentElement.lang = locale;
    localStorage.setItem("acpio.locale", locale);
  },

  async loadAdapters() {
    try {
      const all = await api.fetchAdapters();
      set({
        allAdapters: all,
        adapters: all.filter((a) => a.enabled !== false),
        adaptersLoaded: true,
      });
    } catch {
      // The static registry is served at boot; a failure leaves the UI with
      // the default (cursor/omp) provider forms.
    }
  },

  dismissAgentGate() {
    markGateTransferSeen();
    set({ agentGateDismissed: true });
  },

  dismissAgentOfflineWarning() {
    set({ agentOfflineWarning: [] });
  },

  dismissHarnessNotConfigured() {
    set({ harnessNotConfigured: null });
  },

  warnIfHarnessNotConfigured(sessionId) {
    const id = sessionId ?? get().activeSessionId;
    // A board task lives in `boardSessions`, not in the sidebar's tree: the
    // board's own send door would otherwise find no provider for it, skip this
    // check and hand the message to a server that only refuses it — where it
    // waits in the queue forever with no reason shown on the card.
    const provider =
      (id ? get().sessions.find((s) => s.id === id)?.provider : null) ??
      (id ? get().boardSessions.find((s) => s.id === id)?.provider : null) ??
      (get().activeSession?.id === id ? get().activeSession?.provider : null) ??
      null;
    const reason = harnessNotConfiguredReason(provider, get().adapters, get().settings);
    if (!provider || !reason) return false;
    set({ harnessNotConfigured: { provider, reason } });
    return true;
  },

  async probeAllAgents(opts) {
    const force = opts?.force === true;
    if (probeAllAgentsInflight) return probeAllAgentsInflight;
    if (
      !force &&
      lastProbeAllAgentsAt > 0 &&
      Date.now() - lastProbeAllAgentsAt < PROBE_ALL_COOLDOWN_MS
    ) {
      return;
    }
    probeAllAgentsInflight = (async () => {
    if (!get().adaptersLoaded) {
      await get().loadAdapters();
    }
    const ids = get().adapters.map((a) => a.id) as AgentProvider[];
    const quiet = opts?.quiet === true;
    const reportOffline = opts?.reportOffline === true;
    const snapshot: AgentAvailabilityMap = { ...get().agentAvailability };
    const probing: Partial<Record<AgentProvider, boolean>> = { ...get().agentProbing };
    for (const id of ids) probing[id] = true;
    if (quiet) {
      set({ agentProbing: probing });
    } else {
      const availability: AgentAvailabilityMap = { ...get().agentAvailability };
      for (const id of ids) {
        if (availability[id] !== true && availability[id] !== false) availability[id] = null;
      }
      set({ agentProbing: probing, agentAvailability: availability });
    }
    const results: Partial<Record<AgentProvider, boolean>> = {};
    await Promise.all(
      ids.map(async (id) => {
        let next: boolean;
        try {
          next = (await api.probeAgent(id)).ok;
        } catch {
          next = false;
        }
        results[id] = next;
        const prev = get().agentAvailability[id];
        if (prev !== next) get().setAgentAvailable(id, next);
        set({
          agentProbing: { ...get().agentProbing, [id]: false },
        });
      }),
    );
    writeStoredAgentAvailability(get().agentAvailability);
    if (reportOffline) {
      const wentOffline = ids.filter(
        (id) => snapshot[id] === true && results[id] === false,
      );
      if (wentOffline.length) set({ agentOfflineWarning: wentOffline });
    }
    const online = ids.filter(
      (id) => results[id] === true || get().agentAvailability[id] === true,
    );
    const settings = get().settings;
    const nextDefault =
      settings.defaultProvider && online.includes(settings.defaultProvider)
        ? settings.defaultProvider
        : (online[0] ?? null);
    if (nextDefault) {
      const patch: Partial<typeof settings> = {};
      if (settings.connectedProvider !== nextDefault) patch.connectedProvider = nextDefault;
      if (Object.keys(patch).length) {
        try {
          const saved = savedSettings(await api.updateSettings(patch));
          set({ settings: saved });
        } catch {
          /* keep local */
        }
      }
      const focus = get().activeSession?.provider ?? nextDefault;
      void get().ensureModels(focus);
    } else if (settings.connectedProvider) {
      try {
        const saved = savedSettings(await api.updateSettings({ connectedProvider: null }));
        set({ settings: saved });
      } catch {
        /* keep local */
      }
    }
    })().finally(() => {
      lastProbeAllAgentsAt = Date.now();
      probeAllAgentsInflight = null;
    });
    return probeAllAgentsInflight;
  },

  rememberModelsCatalog(catalog) {
    const cleaned: ModelsCatalog = {
      ...catalog,
      modes: sanitizeCatalogModes(catalog.provider, catalog.modes),
    };
    writeStoredModelsCatalog(cleaned);
    set({ modelsCatalog: cleaned, modelsLoading: false });
  },

  async ensureModels(provider, opts) {
    const force = opts?.force === true;
    const active = get().modelsCatalog;
    const cachedForProvider =
      active?.provider === provider ? active : readStoredModelsCatalog(provider);
    const existing = cachedForProvider;
    const providerMismatch = active != null && active.provider !== provider;
    const freshEnough =
      existing &&
      existing.provider === provider &&
      existing.models.length > 0 &&
      Date.now() - existing.at < modelsHardTtl(provider);
    const missingParams = (existing?.modelParams?.length ?? 0) === 0;
    const missingModes = provider === "cursor" && (existing?.modes?.length ?? 0) === 0;

    // Instantly show the last catalog for this agent (Fast/Effort) when switching.
    if (providerMismatch) {
      set({
        modelsCatalog:
          existing?.provider === provider
            ? {
                ...existing,
                modes: sanitizeCatalogModes(provider, existing.modes),
              }
            : null,
        modelsLoading: !(existing?.models?.length),
      });
    }

    // Don't keep Cursor Agent/Plan/Ask chips on OMP after a switch.
    const staleCursorModes =
      provider !== "cursor" &&
      (existing?.modes?.some(
        (m) =>
          m.value === "agent" ||
          m.value === "plan" ||
          m.value === "ask" ||
          /^default$/i.test(m.value),
      ) ??
        false);

    if (freshEnough && !force && !missingParams && !missingModes && !staleCursorModes) {
      const cleanedModes = sanitizeCatalogModes(provider, existing.modes);
      const cleaned =
        cleanedModes.length === existing.modes.length
          ? existing
          : { ...existing, modes: cleanedModes };
      if (cleaned !== existing || active?.provider !== provider) {
        get().rememberModelsCatalog(cleaned);
      } else {
        set({ modelsLoading: false });
      }
      const softStale = Date.now() - existing.at >= modelsSoftTtl(provider);
      if (softStale) {
        void api
          .listModels(provider)
          .then((res) => {
            if (!res.ok && !(res.models?.length)) return;
            get().rememberModelsCatalog({
              provider,
              models: res.models ?? [],
              modelParams: res.modelParams ?? [],
              modes: sanitizeCatalogModes(provider, res.modes),
              currentModel: res.currentModel,
              at: Date.now(),
            });
          })
          .catch(() => {
            /* keep cache */
          });
      }
      set({ modelsLoading: false });
      return cleaned;
    }

    const hasModels = Boolean(existing?.models?.length);
    const agentBusy =
      get().activeSession?.status === "running" || get().activeSession?.status === "waiting";
    // Keep prior catalog for this provider while reloading so Effort doesn't blink away.
    // If the agent is already answering (or we already have models), don't block the UI.
    // Drop stale Cursor mode chips immediately when switching to OMP/etc.
    set({
      modelsCatalog:
        existing?.provider === provider
          ? staleCursorModes
            ? { ...existing, modes: [] }
            : existing
          : null,
      modelsLoading: hasModels || agentBusy ? false : true,
    });

    try {
      const res = await api.listModels(provider, { force });
      const catalog: ModelsCatalog = {
        provider,
        models: res.models ?? [],
        modelParams: res.modelParams ?? [],
        modes: sanitizeCatalogModes(provider, res.modes),
        currentModel: res.currentModel,
        at: Date.now(),
      };
      if (catalog.models.length || catalog.modelParams.length || catalog.modes.length) {
        get().rememberModelsCatalog(catalog);
      } else {
        set({ modelsLoading: false });
      }
      return catalog;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      rememberDiagnosticsError(message, "models");
      set({
        modelsLoading: false,
        error: message,
      });
      return get().modelsCatalog;
    }
  },

  async fetchProviderModels(provider) {
    const activeCatalog = get().modelsCatalog;
    const existing =
      activeCatalog?.provider === provider && activeCatalog.models.length
        ? activeCatalog
        : readStoredModelsCatalog(provider);

    const apply = (catalog: ModelsCatalog) => {
      const cleaned = {
        ...catalog,
        modes: sanitizeCatalogModes(catalog.provider, catalog.modes),
      };
      writeStoredModelsCatalog(cleaned);
      if (get().modelsCatalog?.provider === cleaned.provider) {
        set({ modelsCatalog: cleaned, modelsLoading: false });
      }
      return cleaned;
    };

    const refresh = async () => {
      const res = await api.listModels(provider);
      const catalog: ModelsCatalog = {
        provider,
        models: res.models ?? [],
        modelParams: res.modelParams ?? [],
        modes: sanitizeCatalogModes(provider, res.modes),
        currentModel: res.currentModel,
        at: Date.now(),
      };
      if (catalog.models.length || catalog.modelParams.length || catalog.modes.length) {
        return apply(catalog);
      }
      return existing;
    };

    if (existing?.models.length) {
      if (Date.now() - existing.at >= modelsHardTtl(provider)) {
        void refresh().catch(() => {
          /* keep cache */
        });
      }
      return existing;
    }

    try {
      return await refresh();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      rememberDiagnosticsError(message, "models");
      return null;
    }
  },

  async setTheme(theme) {
    get().applyTheme(theme);
    const settings = savedSettings(await api.updateSettings({ theme }));
    set({ settings });
    applyAppearance(settings);
  },

  async setLocale(locale) {
    get().applyLocale(locale);
    const settings = savedSettings(await api.updateSettings({ locale }));
    set({ settings });
  },

  async loadBootstrap() {
    set({ loading: true, error: null });
    try {
      void get().loadAdapters();
      void get().refreshFolders();
      void get().refreshBoards();
      void get().refreshBackgroundJobs();
      await loadAppData(set, get);
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      set({ loading: false, bootstrapped: true });
    }
  },

  async refreshSessions() {
    const sessions = await api.listSessions();
    set({ sessions });
    // The list is raw DB rows. A turn the server accepted but has not started
    // yet (ACP cold start) still reads "idle" there for a moment, and any row
    // whose status write raced is stale too — ask the live runtime about every
    // non-terminal row so the tree's running icon survives a reload even for
    // chats that are not open in a pane (nothing else polls their /turn).
    void reconcileLiveTurnStatuses(sessions);
  },

  async refreshThemes() {
    const themes = await api.listThemes();
    set({ themes });
  },

  setFocusMessageId(id) {
    set({ focusMessageId: id });
  },

  setSpeakingMessageId(id) {
    set({ speakingMessageId: id });
  },

  setTtsLoading(loading) {
    set({ ttsLoading: loading });
  },

  setConsoleOpen(open) {
    const sessionId = get().activeSessionId;
    const active = get().activeSession;
    const listRow = sessionId ? get().sessions.find((s) => s.id === sessionId) : undefined;
    if (isShellSession(active?.provider ?? listRow?.provider)) return;
    set({ consoleOpen: open, ...(open ? { gitPanelOpen: false } : {}) });
    if (sessionId) persistConsoleOpen(sessionId, open);
    if (open && sessionId) persistGitPanelOpen(sessionId, false);
  },

  toggleConsoleOpen() {
    const open = !get().consoleOpen;
    get().setConsoleOpen(open);
  },

  setGitPanelOpen(open) {
    const sessionId = get().activeSessionId;
    set({ gitPanelOpen: open, ...(open ? { consoleOpen: false } : {}) });
    if (sessionId) persistGitPanelOpen(sessionId, open);
    if (open && sessionId) persistConsoleOpen(sessionId, false);
  },

  toggleGitPanelOpen() {
    const open = !get().gitPanelOpen;
    get().setGitPanelOpen(open);
  },

  async selectSession(id) {
    if (!id) {
      localStorage.removeItem(ACTIVE_SESSION_KEY);
      set({
        activeSessionId: null,
        activeSession: null,
        sessionLoading: false,
        pendingPermission: null,
        permissionQueue: [],
        pendingQuestion: null,
      });
      return;
    }

    localStorage.setItem(ACTIVE_SESSION_KEY, id);
    clearUnseenFinished(id, get, set);
    const seq = ++selectSessionSeq;
    const listRow = get().sessions.find((s) => s.id === id);
    const cachedForPanels = readCachedSessionDetail(id);
    const shellSession = isShellSession(listRow?.provider ?? cachedForPanels?.provider);
    if (shellSession) removeConsoleOpenSession(id);
    set({
      ...resolveExclusiveSidePanels(
        !shellSession && readConsoleOpenSessions().has(id),
        readGitPanelOpenSessions().has(id),
      ),
    });
    const cached = cachedForPanels;
    const current = get().activeSession;
    const alreadyWarm =
      get().activeSessionId === id &&
      current?.id === id &&
      (Boolean(cached) || !get().sessionLoading);

    // Re-clicking the open chat (or StrictMode re-select): refresh quietly —
    // no empty stub, no skeleton flash, no keyed thread remount.
    if (alreadyWarm) {
      try {
        const detail = preferSlashCommands(await api.getSession(id), liveDetail(get(), id));
        rememberSessionDetail(detail);
        if (slashListStillLoading(detail.slashCommands)) pollSlashCommands(id, get, set);
        if (seq !== selectSessionSeq || get().activeSessionId !== id) return;
        // A parked question — a plan waiting for its approval included — is part
        // of the snapshot, and this warm path is the one a chat already open in
        // the tab takes: without it the card never comes back.
        const parked = pendingQuestionFromDetail(detail);
        if (parked) set({ pendingQuestion: parked });
        const live = get().activeSession;
        // Don't clobber an in-flight optimistic turn with a lagging GET snapshot —
        // but only this tab's own live turn earns that, never a pane that merely
        // says running.
        if (live?.id === id && live.status === "running" && localTurnLive(id)) {
          set({
            sessionLoading: false,
            activeSession: {
              ...live,
              ...detail,
              status: "running",
              messages: live.messages.length ? live.messages : detail.messages,
            },
          });
          return;
        }
        // The server is authoritative about a turn this tab did not start: after a
        // reload `inflight` is 0, and without this the fetched running status would
        // be dropped and Stop never reappear.
        const next = { ...detail, status: await adoptEntryStatus(id, detail.status) };
        rememberSessionDetail(next);
        if (sessionDetailQuickEqual(live, next)) {
          if (get().sessionLoading) set({ sessionLoading: false });
          return;
        }
        set({
          activeSession: next,
          sessionLoading: false,
          error: next.status === "error" ? lastAssistantErrorMessage(next) : null,
        });
        // Wiping aliases also drops the adopted server-busy marker — skip it when a
        // live turn was just confirmed for this chat.
        if (!serverConfirmedBusy.has(id)) clearMessageIdAliases(id);
      } catch (err) {
        if (seq !== selectSessionSeq || get().activeSessionId !== id) return;
        set({
          error: err instanceof Error ? err.message : String(err),
          sessionLoading: false,
        });
      }
      return;
    }

    // Prefer a warm cache / same-session detail. Never invent `{ messages: [] }`
    // from a list row — that remounts an empty keyed thread, then refills it
    // when GET lands (double paint before the first send).
    const optimistic: SessionDetailDto | null =
      cached ?? (current?.id === id ? current : null);

    // Note: message-id aliases are deliberately NOT cleared here — an
    // in-flight optimistic turn in another chat must keep its bridge so
    // returning mid-stream never spawns a duplicate assistant message.

    set({
      activeSessionId: id,
      // When switching without a cache hit, keep the previous thread under the
      // skeleton instead of mounting an empty placeholder for `id`.
      ...(optimistic ? { activeSession: optimistic } : {}),
      sessionLoading: !cached,
      pendingPermission: null,
      permissionQueue: [],
      pendingQuestion: null,
      // Composer banner is per active chat — don't carry another session's error.
      error: null,
      ...(optimistic
        ? { sessionDetails: { ...(get().sessionDetails ?? {}), [id]: optimistic } }
        : {}),
    });
    syncPanesOnSelect(get, set, id);

    try {
      const detail = preferSlashCommands(await api.getSession(id), liveDetail(get(), id));
      rememberSessionDetail(detail);
      if (slashListStillLoading(detail.slashCommands)) pollSlashCommands(id, get, set);
      if (seq !== selectSessionSeq || get().activeSessionId !== id) return;
      const live = get().activeSession;
      if (detail.messages.length === 0 && live?.id === id && live.messages.length > 0) {
        set({
          sessionLoading: false,
          activeSession: { ...detail, messages: live.messages },
        });
        return;
      }
      // Don't clobber an in-flight optimistic turn with a stale GET snapshot —
      // but still deliver the fetched messages so a fresh load of a running
      // session isn't left with an empty thread (skeleton would vanish first).
      // Only this tab's own live turn counts: a pane that merely says running can
      // be a snapshot from before the turn ended.
      if (live?.id === id && live.status === "running" && localTurnLive(id)) {
        set({
          sessionLoading: false,
          activeSession: {
            ...live,
            ...detail,
            status: "running",
            messages: live.messages.length ? live.messages : detail.messages,
          },
        });
        return;
      }
      // Same as the warm path: a reload must not lose a turn the server is still
      // running just because this tab never sent its prompt — and a row left
      // claiming running by a finished turn must not keep Stop on screen either.
      const next = { ...detail, status: await adoptEntryStatus(id, detail.status) };
      rememberSessionDetail(next);
      if (sessionDetailQuickEqual(get().activeSession, next) && !get().sessionLoading) {
        return;
      }
      set({
        activeSession: next,
        sessionLoading: false,
        error: next.status === "error" ? lastAssistantErrorMessage(next) : null,
        sessionDetails: { ...(get().sessionDetails ?? {}), [id]: next },
        pendingQuestion: pendingQuestionFromDetail(detail) ?? get().pendingQuestion,
      });
      if (detail.messages.length) markRestoringDone(get, set, id);
      // The fetched detail is server-authoritative: the optimistic aliases for
      // this session are obsolete (their local messages are gone).
      if (!serverConfirmedBusy.has(id)) clearMessageIdAliases(id);
    } catch (err) {
      if (seq !== selectSessionSeq || get().activeSessionId !== id) return;
      set({
        error: err instanceof Error ? err.message : String(err),
        sessionLoading: false,
      });
    }
  },

  collapseToSinglePane() {
    const id = get().activeSessionId;
    const ids = paneSlots(get());
    if (ids.length === 1 && ids[0] === id && get().focusedPaneIndex === 0) return;
    persistPanes([id], 0);
    set({ chatPaneIds: [id], focusedPaneIndex: 0 });
  },

  setChatPaneCount(count) {
    const n = Math.max(1, Math.min(CHAT_PANE_MAX, Math.round(count)));
    const state = get();
    if (n === 1) {
      get().collapseToSinglePane();
      return;
    }
    if (!chatSplitAllowed(state.settings.chatSplit)) return;
    const wasSingle = paneSlots(state).length <= 1;
    let ids = [...paneSlots(state)];
    if (ids.length === 0) ids = [state.activeSessionId];
    const known = state.sessions.filter((s) => !s.archived);
    while (ids.length < n) {
      const take = known.find((s) => !ids.includes(s.id));
      ids.push(take?.id ?? null);
    }
    ids = ids.slice(0, n);
    const focus = Math.min(state.focusedPaneIndex, n - 1);
    persistPanes(ids, focus);
    if (wasSingle) set({ chatPaneIds: ids, focusedPaneIndex: focus, consoleOpen: false, gitPanelOpen: false });
    else set({ chatPaneIds: ids, focusedPaneIndex: focus });
    const focusId = ids[focus];
    if (focusId && focusId !== state.activeSessionId) void get().selectSession(focusId);
    for (const paneId of ids) {
      if (!paneId || paneId === get().activeSessionId || get().sessionDetails?.[paneId]) continue;
      void api
        .getSession(paneId)
        .then((detail) => commitDetail(get, set, detail))
        .catch(() => {});
    }
  },

  focusChatPane(index) {
    const ids = paneSlots(get());
    if (index < 0 || index >= ids.length) return;
    persistPanes(ids, index);
    set({ focusedPaneIndex: index });
    const paneId = ids[index];
    if (paneId && paneId !== get().activeSessionId) void get().selectSession(paneId);
  },

  closeChatPane(index) {
    const ids = [...paneSlots(get())];
    if (ids.length <= 1) return;
    ids.splice(index, 1);
    const focus = Math.min(get().focusedPaneIndex, ids.length - 1);
    persistPanes(ids, focus);
    set({ chatPaneIds: ids, focusedPaneIndex: focus });
    const paneId = ids[focus];
    if (paneId) void get().selectSession(paneId);
  },

  async openSessionInNewPane(id) {
    if (!chatSplitAllowed(get().settings.chatSplit)) {
      await get().selectSession(id);
      return;
    }
    const ids = [...paneSlots(get())];
    const wasSingle = ids.length <= 1;
    const existing = ids.findIndex((slot) => slot === id);
    if (existing >= 0) {
      persistPanes(ids, existing);
      set({ focusedPaneIndex: existing });
      await get().selectSession(id);
      return;
    }
    const empty = ids.findIndex((slot) => !slot);
    if (empty >= 0) {
      ids[empty] = id;
      persistPanes(ids, empty);
      set({
        chatPaneIds: ids,
        focusedPaneIndex: empty,
        ...(wasSingle && ids.length > 1 ? { consoleOpen: false, gitPanelOpen: false } : {}),
      });
      await get().selectSession(id);
      return;
    }
    if (ids.length < CHAT_PANE_MAX) {
      ids.push(id);
      persistPanes(ids, ids.length - 1);
      set({
        chatPaneIds: ids,
        focusedPaneIndex: ids.length - 1,
        ...(wasSingle ? { consoleOpen: false, gitPanelOpen: false } : {}),
      });
      await get().selectSession(id);
      return;
    }
    await get().selectSession(id);
  },

  async createSession(cwd, provider, model) {
    const trimmedCwd = cwd?.trim();
    const shell = isShellSession(provider);
    const chosen = shell
      ? SHELL_SESSION_PROVIDER
      : provider ??
        pickCreateProvider(get().agentAvailability, get().adapters, get().settings.defaultProvider);
    if (!chosen) {
      throw new Error("noAgentsOnline");
    }

    // Save the chosen provider as the last selected provider in localStorage
    if (!shell && typeof localStorage !== "undefined") {
      try {
        localStorage.setItem("acpio.lastSelectedProvider.v1", chosen);
      } catch {
        // ignore
      }
    }

    // Render the chat NOW and let the POST land in the background: creating the
    // agent runtime takes seconds on a cold provider, and the user must not
    // stare at a dead sidebar/tree until then. The row keeps the client id so
    // the server can adopt it verbatim.
    const previousActiveId = get().activeSessionId;
    const id = newSessionId();
    const now = new Date().toISOString();
    const cwdValue = canonicalCwd(trimmedCwd ?? get().settings.defaultCwd ?? "");
    const pinnedModel = model?.trim();
    const optimistic: SessionDto = {
      id,
      title: shell
        ? cwdValue.split("/").filter(Boolean).pop() || sessionPlaceholderTitle(get().settings.locale)
        : sessionPlaceholderTitle(get().settings.locale),
      provider: chosen,
      cwd: cwdValue,
      mode: get().settings.defaultMode,
      status: "idle",
      acpSessionId: null,
      themeId: null,
      sortOrder: nextSessionSortOrder(get().sessions),
      pinned: false,
      archived: false,
      favorite: false,
      boardId: null,
      taskDescription: null,
      startedAt: null,
      doneAt: null,
      boardColumnId: null,
      mcpDisabledIds: [],
      usage: null,
      model: pinnedModel ?? "",
      modelParams: {},
      createdAt: now,
      updatedAt: now,
      lastMessageAt: "",
    };
    const detail: SessionDetailDto = { ...optimistic, messages: [], slashCommands: [] };
    rememberSessionDetail(detail);
    if (shell) removeConsoleOpenSession(id);
    set({
      sessions: [optimistic, ...get().sessions.filter((s) => s.id !== id)],
      activeSessionId: id,
      activeSession: detail,
      sessionLoading: false,
      sessionDetails: { ...(get().sessionDetails ?? {}), [id]: detail },
      initializingSessionIds: { ...get().initializingSessionIds, [id]: true },
      error: null,
      ...(shell ? { consoleOpen: false, gitPanelOpen: false } : {}),
    });
    syncPanesOnSelect(get, set, id);
    scheduleInitializingTimeout(get, set, id);

    const createPromise = (async (): Promise<SessionDto> => {
      try {
        const session = await api.createSession({
          id,
          themeId: null,
          provider: chosen,
          ...(cwdValue ? { cwd: cwdValue } : {}),
          ...(pinnedModel ? { model: pinnedModel } : {}),
        } as Partial<SessionDto>);
        if (session.id !== id) {
          // A server that ignores the optimistic id (older build) mints its own;
          // drop the local placeholder and open the row it actually created.
          rollbackOptimisticSession(get, set, id, previousActiveId);
          markSessionInitialized(get, set, id);
          await get().refreshSessions();
          await get().selectSession(session.id);
          return session;
        }
        // Server row is canonical (title, sortOrder, timestamps) — keep whatever
        // the stream already pushed (commands) on top of it.
        const live = liveDetail(get(), id);
        const reconciled: SessionDetailDto = {
          ...session,
          messages: live?.messages ?? [],
          slashCommands: live?.slashCommands ?? [],
        };
        rememberSessionDetail(reconciled);
        set({
          sessions: get().sessions.map((s) => (s.id === id ? session : s)),
          ...(get().activeSessionId === id ? { activeSession: reconciled } : {}),
          sessionDetails: { ...(get().sessionDetails ?? {}), [id]: reconciled },
        });
        void get().refreshSessions();
        void get().refreshFolders();
        if (shell || !slashListStillLoading(reconciled.slashCommands)) {
          markSessionInitialized(get, set, id);
        } else {
          // Readiness signal: the runtime answers with its slash commands.
          pollSlashCommands(id, get, set);
        }
        return session;
      } catch (err) {
        rollbackOptimisticSession(get, set, id, previousActiveId);
        markSessionInitialized(get, set, id);
        throw err;
      }
    })();
    pendingCreateById.set(id, createPromise);
    void createPromise
      .catch(() => undefined)
      .finally(() => pendingCreateById.delete(id));
    return createPromise;
  },

  async importHarnessSession(input) {
    const session = await api.importHarnessSession(input);
    await get().refreshSessions();
    const detail: SessionDetailDto = {
      ...session,
      messages: session.messages ?? [],
      slashCommands: session.slashCommands ?? [],
    };
    rememberSessionDetail(detail);
    if (!detail.messages.length) {
      set({ restoringSessionIds: { ...get().restoringSessionIds, [detail.id]: true } });
    }
    await get().selectSession(session.id);
    if (!detail.messages.length) {
      void pollImportedTranscript(detail.id, get, set);
    }
    return session;
  },

  async deleteSession(id) {
    await destroyConsoleTerminal(id);
    await api.deleteSession(id);
    const { activeSessionId } = get();
    await get().refreshSessions();
    const panes = paneSlots(get()).map((slot) => (slot === id ? null : slot));
    const remaining = panes.filter(Boolean);
    if (remaining.length === 0) {
      persistPanes(panes.length ? panes : [null], 0);
      set({ chatPaneIds: panes.length ? panes : [null], focusedPaneIndex: 0 });
    } else if (panes !== get().chatPaneIds) {
      const focus = Math.min(get().focusedPaneIndex, panes.length - 1);
      persistPanes(panes, focus);
    }
    const details = { ...get().sessionDetails };
    delete details[id];
    slashCommandsCache.delete(id);
    forgetComposerDraft(id);
    sessionDetailCache.delete(id);
    const unseen = { ...get().unseenFinishedTurns };
    delete unseen[id];
    removeConsoleOpenSession(id);
    removeGitPanelOpenSession(id);
    set({ sessionDetails: details, unseenFinishedTurns: unseen });
    markSessionInitialized(get, set, id);
    markRestoringDone(get, set, id);
    if (activeSessionId === id) {
      const next =
        panes.find((slot) => slot && slot !== id) ?? get().sessions[0]?.id ?? null;
      await get().selectSession(next);
    }
  },

  async renameSession(id, title) {
    const trimmed = title.trim();
    if (!trimmed) return;
    const prev = get().sessions.find((s) => s.id === id);
    const updated = await api.updateSession(id, { title: trimmed });
    if (!updated) return;
    // Metadata PATCH must not rewrite tree activity (lastMessageAt).
    const merged = {
      ...updated,
      lastMessageAt: prev?.lastMessageAt ?? updated.lastMessageAt,
      updatedAt: prev?.updatedAt ?? updated.updatedAt,
    };
    set({
      sessions: get().sessions.map((s) => (s.id === id ? { ...s, ...merged, title: updated.title } : s)),
      activeSession:
        get().activeSession?.id === id
          ? { ...get().activeSession!, title: updated.title }
          : get().activeSession,
    });
  },

  async setSessionFlags(id, patch) {
    const isArchivingActive = patch.archived === true && get().activeSessionId === id;
    let nextSessionId: string | null = null;

    if (isArchivingActive) {
      const oldFoldersList = groupByFolder(
        get().sessions.filter((s) => !s.archived),
        get().knownFolders
      );
      const oldVisibleSessions = oldFoldersList.flatMap((f) => f.sessions);
      const oldIndex = oldVisibleSessions.findIndex((s) => s.id === id);

      const remainingSessions = oldVisibleSessions.filter((s) => s.id !== id);
      if (remainingSessions.length > 0) {
        const nextSession =
          remainingSessions[oldIndex] ??
          remainingSessions[oldIndex - 1] ??
          remainingSessions[0];
        nextSessionId = nextSession.id;
      }
    }

    // Optimistic flip, then reconcile flags — never activity stamps.
    const apply = (s: SessionDto) => (s.id === id ? { ...s, ...patch } : s);
    set({
      sessions: get().sessions.map(apply),
      activeSession:
        get().activeSession?.id === id
          ? { ...get().activeSession!, ...patch }
          : get().activeSession,
    });

    if (isArchivingActive) {
      await get().selectSession(nextSessionId);
    }

    try {
      const updated = await api.updateSession(id, patch);
      if (!updated) return;
      set({
        sessions: get().sessions.map((s) =>
          s.id === id
            ? {
                ...s,
                pinned: updated.pinned,
                archived: updated.archived,
                mcpDisabledIds: updated.mcpDisabledIds ?? s.mcpDisabledIds,
                // Keep the client activity stamp (last user message).
                lastMessageAt: s.lastMessageAt,
                updatedAt: s.updatedAt,
              }
            : s,
        ),
        activeSession:
          get().activeSession?.id === id
            ? {
                ...get().activeSession!,
                pinned: updated.pinned,
                archived: updated.archived,
                mcpDisabledIds: updated.mcpDisabledIds ?? get().activeSession!.mcpDisabledIds,
                lastMessageAt: get().activeSession!.lastMessageAt,
                updatedAt: get().activeSession!.updatedAt,
              }
            : get().activeSession,
      });
    } catch {
      // keep the optimistic value
    }
  },

  async archiveSessions(ids) {
    const active = get().activeSessionId;
    const targets = ids.filter((id) => {
      const row = get().sessions.find((s) => s.id === id);
      return row != null && !row.archived;
    });
    if (!targets.length) return;
    // The focused chat goes last: setSessionFlags hands focus to a survivor of
    // the tree, and that pick must already see the rest of the batch archived
    // so it can never land on a chat this same call is about to archive.
    await Promise.all(
      targets
        .filter((id) => id !== active)
        .map((id) => get().setSessionFlags(id, { archived: true })),
    );
    if (active && targets.includes(active)) {
      await get().setSessionFlags(active, { archived: true });
    }
  },

  async reorderSessions(items) {
    const sessions = await api.reorderSessions(items);
    const active = get().activeSession;
    const nextActive = active ? sessions.find((s) => s.id === active.id) : null;
    set({
      sessions,
      activeSession: active && nextActive ? { ...active, ...nextActive } : active,
    });
  },

  /**
   * Send a prompt, or queue it when the agent is busy. Queued items stay in
   * `promptQueue` (editable/deletable) until a slot frees up; the drain then
   * hands them to the server one at a time (serial) or up to two at once when
   * multitask is enabled.
   * `internal` is the harness speaking on the reader's behalf (the plan's
   * approval): it never stands in the queue — nobody typed it — and it writes
   * no message into the chat, so it bypasses the busy check and goes as is.
   */
  async sendPrompt(text, opts) {
    const sid = opts?.sessionId ?? get().activeSessionId;
    const internal = opts?.internal === true;
    // A harness the user has not configured yet cannot turn this text into a
    // turn: say so now instead of queueing a message that would only come back
    // as a failure.
    if (get().warnIfHarnessNotConfigured(sid)) return;
    // An edit is not one more request waiting behind the turn — it replaces the
    // answer that turn is writing. The interrupted answer stops here, and the
    // new text goes to the agent at once instead of standing in the queue as a
    // second copy of a message the reader already has on screen.
    const editing = Boolean(opts?.editMessageId) && Boolean(sid);
    if (editing) await get().cancelPrompt(sid ?? undefined);
    const limit = get().settings.multitask ? 2 : 1;
    const detail = sid ? liveDetail(get(), sid) : get().activeSession;
    const listed = sid ? get().sessions.find((s) => s.id === sid) : null;
    const status = detail?.status ?? listed?.status;
    const inf = sid ? (get().inflightBySession?.[sid] ?? 0) : get().inflight;
    const queued = sid
      ? get().promptQueue.filter((q) => q.sessionId === sid)
      : get().promptQueue;
    const busy =
      !editing &&
      !internal &&
      (inf >= limit ||
        queued.length > 0 ||
        status === "running" ||
        status === "waiting" ||
        // A Wait prompt in a folder whose queue is switched on waits behind the
        // folder's running task — it is sent by the drain once that task stops.
        boardFolderHoldsWaitPrompt(get(), sid));
    if (busy) {
      if (!sid) return;
      set({
        promptQueue: [
          ...get().promptQueue,
          {
            id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            text,
            sessionId: sid,
            mode: get().composerModes[sid],
            editMessageId: opts?.editMessageId ?? null,
            attachments: opts?.attachments,
          },
        ],
      });
      await new Promise((r) => setTimeout(r, 80));
      void get().drainPromptQueue();
      return;
    }
    if (sid) {
      // A new prompt starts a fresh turn: drop the busy marker adopted from an
      // earlier reload probe. Its delayed-idle path still clears inflight, but
      // the set would keep `isClientTurnLive` true after this turn finishes.
      serverConfirmedBusy.delete(sid);
      const inflightBySession = { ...get().inflightBySession, [sid]: inf + 1 };
      set({
        inflightBySession,
        inflight: Object.values(inflightBySession).reduce((a, b) => a + b, 0),
      });
    } else {
      set({ inflight: get().inflight + 1 });
    }
    // Remembered while it is on the wire: Stop has to reach the server *after*
    // the prompt it halts, or the halt lands first and the message — which the
    // server has not seen yet — arrives as a fresh ask and runs in full.
    const posted = get().runSendPrompt(text, opts, { optimistic: !internal });
    if (sid) sendingPrompt.set(sid, posted);
    try {
      await posted;
    } catch (err) {
      // Nothing reached the server. The text goes to the head of the queue — it
      // was meant for now — so the reconnect hands it over instead of the user
      // retyping what the broken connection swallowed.
      const target = sid ?? get().activeSessionId;
      set({ error: err instanceof Error ? err.message : String(err) });
      // Nobody typed a hidden prompt, so it must not stand in the queue as one:
      // the reader would see a request they cannot remember writing.
      if (target && !internal) {
        set({
          promptQueue: [
            {
              id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              text,
              sessionId: target,
              mode: get().composerModes[target],
              editMessageId: opts?.editMessageId ?? null,
              attachments: opts?.attachments,
            },
            ...get().promptQueue,
          ],
        });
      }
      // No terminal frame follows a prompt that never became a turn, so nothing
      // else would ever take `inflight` back down: Stop stayed on screen and
      // every later prompt piled into the queue instead of reaching the wire.
      if (sid) {
        const inflightBySession = { ...get().inflightBySession, [sid]: 0 };
        set({
          inflightBySession,
          inflight: Object.values(inflightBySession).reduce((a, b) => a + b, 0),
        });
        // The server confirmed a turn of its own — leave it on screen, its own
        // frames settle it. Otherwise the "running" was ours alone. Nothing was
        // handed over: the text is back in the queue precisely because the
        // server was unreachable, and retrying it here would only spin.
        if (!serverConfirmedBusy.has(sid)) releaseClientBusy(sid, "idle", false);
      } else {
        set({ inflight: Math.max(0, get().inflight - 1) });
      }
      throw err;
    }
  },

  removeQueuedPrompt(id) {
    set({ promptQueue: get().promptQueue.filter((item) => item.id !== id) });
  },

  updateQueuedPrompt(id, text, attachments) {
    set({
      promptQueue: get().promptQueue.map((item) =>
        item.id === id ? { ...item, text, ...(attachments ? { attachments } : {}) } : item,
      ),
    });
  },

  setQueuedPromptMode(id, mode) {
    set({
      promptQueue: get().promptQueue.map((item) => (item.id === id ? { ...item, mode } : item)),
    });
  },

  reorderQueuedPrompt(sourceId, targetId, position) {
    if (sourceId === targetId) return;
    const queue = [...get().promptQueue];
    const from = queue.findIndex((item) => item.id === sourceId);
    if (from < 0) return;
    const [moved] = queue.splice(from, 1);
    const landing = queue.findIndex((item) => item.id === targetId);
    if (!moved || landing < 0) return;
    queue.splice(position === "before" ? landing : landing + 1, 0, moved);
    set({ promptQueue: queue });
  },

  /**
   * "Send now": the request leaves the queue and goes to the server at once.
   * The turn in flight is interrupted first — otherwise the server FIFO-runs
   * the prompt behind it and the wait would not shorten by a second. Only this
   * item leaves the queue; everything queued behind it keeps its place.
   */
  async sendQueuedPromptNow(id) {
    const item = get().promptQueue.find((q) => q.id === id);
    if (!item) return;
    const sid = item.sessionId;
    set({ promptQueue: get().promptQueue.filter((q) => q.id !== id) });
    await get().cancelPrompt(sid);
    const inf = (get().inflightBySession?.[sid] ?? 0) + 1;
    const inflightBySession = { ...get().inflightBySession, [sid]: inf };
    set({
      inflightBySession,
      inflight: Object.values(inflightBySession).reduce((a, b) => a + b, 0),
    });
    try {
      await get().runSendPrompt(
        item.text,
        {
          sessionId: sid,
          ...(item.mode ? { mode: item.mode } : {}),
          ...(item.editMessageId ? { editMessageId: item.editMessageId } : {}),
          ...(item.attachments?.length ? { attachments: item.attachments } : {}),
        },
        { optimistic: inf <= 1 },
      );
    } catch {
      const cur = Math.max(0, (get().inflightBySession?.[sid] ?? 1) - 1);
      const next = { ...get().inflightBySession, [sid]: cur };
      set({
        inflightBySession: next,
        inflight: Object.values(next).reduce((a, b) => a + b, 0),
      });
    }
  },

  /**
   * Send a queued message now rather than at the end of the turn. The server
   * owns both deliveries — this tab only hands the text over and stops tracking
   * it, so the item leaves the queue exactly like a drained one. A `steer`
   * starts a fresh turn and is counted as one here (Stop must stay on screen
   * without waiting for the first server frame); `afterStep` rides inside the
   * turn that is already running.
   */
  async deliverQueuedPrompt(id, delivery) {
    const item = get().promptQueue.find((q) => q.id === id);
    // `queue` is the state the item is already in — nothing to hand over.
    if (!item || delivery === "queue") return;
    set({ promptQueue: get().promptQueue.filter((q) => q.id !== id), error: null });
    if (delivery === "steer" && item.sessionId) {
      const inflightBySession = {
        ...get().inflightBySession,
        [item.sessionId]: (get().inflightBySession?.[item.sessionId] ?? 0) + 1,
      };
      set({
        inflightBySession,
        inflight: Object.values(inflightBySession).reduce((a, b) => a + b, 0),
      });
    }
    try {
      await api.prompt(
        item.sessionId,
        item.sessionId
          ? withComposerMode(item.text, item.mode ?? get().composerModes[item.sessionId])
          : item.text,
        {
          delivery,
          // An edited message keeps its edit: the server truncates and
          // regenerates it, which is itself an interrupt for the live turn.
          ...(item.editMessageId
            ? { editMessageId: resolveServerMessageId(item.editMessageId, item.sessionId) }
            : {}),
          ...(item.attachments?.length ? { attachments: item.attachments } : {}),
        },
      );
    } catch (err) {
      // Nothing reached the server: put the message back (at the head — it was
      // meant for now) and say why, rather than losing it silently. Undo the
      // optimistic count of a turn that never started.
      if (delivery === "steer" && item.sessionId) {
        const inflightBySession = {
          ...get().inflightBySession,
          [item.sessionId]: Math.max(0, (get().inflightBySession?.[item.sessionId] ?? 1) - 1),
        };
        set({
          inflightBySession,
          inflight: Object.values(inflightBySession).reduce((a, b) => a + b, 0),
        });
      }
      set({
        promptQueue: [item, ...get().promptQueue.filter((q) => q.id !== id)],
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  async deliverServerQueuedPrompt(sessionId, messageId) {
    set({ error: null });
    try {
      await api.deliverQueuedMessage(sessionId, messageId);
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  setComposerMode(sessionId, mode) {
    set((s) => ({ composerModes: { ...s.composerModes, [sessionId]: mode } }));
    storeComposerMode(sessionId, mode);
  },

  async setMultitask(value) {
    set({ settings: { ...get().settings, multitask: value } });
    try {
      await api.updateSettings({ multitask: value });
    } catch {
      // keep the local toggle; a later form save persists it
    }
  },

  async drainPromptQueue() {
    const limit = get().settings.multitask ? 2 : 1;
    const q = get().promptQueue;
    if (!q.length) return;
    const idx = q.findIndex((item) => {
      const state = get();
      // Held by a board folder's queue: the folder's running task goes first.
      if (boardFolderHoldsWaitPrompt(state, item.sessionId)) return false;
      const inf = state.inflightBySession?.[item.sessionId] ?? 0;
      if (inf >= limit) return false;
      const detail = liveDetail(state, item.sessionId);
      const listed = state.sessions.find((s) => s.id === item.sessionId);
      const status = detail?.status ?? listed?.status;
      if (limit === 1 && (status === "running" || status === "waiting")) return false;
      return true;
    });
    if (idx < 0) return;
    const item = q[idx];
    const rest = q.filter((_, i) => i !== idx);
    const inf = (get().inflightBySession?.[item.sessionId] ?? 0) + 1;
    const inflightBySession = { ...get().inflightBySession, [item.sessionId]: inf };
    set({
      promptQueue: rest,
      inflightBySession,
      inflight: Object.values(inflightBySession).reduce((a, b) => a + b, 0),
    });
    try {
      await get().runSendPrompt(
        item.text,
        {
          sessionId: item.sessionId,
          ...(item.mode ? { mode: item.mode } : {}),
          ...(item.editMessageId ? { editMessageId: item.editMessageId } : {}),
          ...(item.attachments?.length ? { attachments: item.attachments } : {}),
        },
        { optimistic: inf <= 1 },
      );
    } catch (err) {
      // The attempt is over; the message is not. Back to the head of the queue,
      // where the user still sees it — dropping it here is the same silent loss
      // the direct send used to make. This pass ends: retrying inside it would
      // spin on a server that is still down, and the next trigger (a turn
      // ending, another send, the reconnect) picks the queue up again.
      const cur = Math.max(0, (get().inflightBySession?.[item.sessionId] ?? 1) - 1);
      const next = { ...get().inflightBySession, [item.sessionId]: cur };
      set({
        inflightBySession: next,
        inflight: Object.values(next).reduce((a, b) => a + b, 0),
        promptQueue: [item, ...get().promptQueue],
        error: err instanceof Error ? err.message : String(err),
      });
      return;
    }
    void get().drainPromptQueue();
  },

  async runSendPrompt(rawText, opts, { optimistic = true } = {}) {
    const id = opts?.sessionId ?? get().activeSessionId;
    // The harness's own prompt is not the reader's text: their draft stays.
    const internal = opts?.internal === true;
    // The chat's mode is the skill in front of the reader's words, and this is
    // the one place it lands — every path (queue drain, steer, edit) comes
    // through here. The harness's own prompt carries no mode, and a message
    // edited back out of the field already has its prefix.
    // A queued request carries the mode it was written in; everything else is
    // the field's mode as it stands now.
    const text =
      internal || !id
        ? rawText
        : withComposerMode(rawText, opts?.mode ?? get().composerModes[id]);
    set({ error: null });
    // The text is now a real message; its composer draft must not linger in the
    // persisted map (or resurrect after a reload). Drop it from the live
    // registry too, so a later keystroke cannot re-persist the sent text.
    if (id && !internal) forgetComposerDraft(id);
    // A chat created moments ago may still be in flight to the server; sending
    // now would 404 on the missing row. Wait for the POST, then proceed.
    const pendingCreate = id ? pendingCreateById.get(id) : undefined;
    if (pendingCreate) {
      try {
        await pendingCreate;
      } catch {
        // The row was rolled back, so nothing is in flight for this chat.
        if (id) {
          const inflightBySession = { ...get().inflightBySession, [id]: 0 };
          set({
            inflightBySession,
            inflight: Object.values(inflightBySession).reduce((a, b) => a + b, 0),
          });
        }
        return;
      }
    }
    // The user is talking to the chat now — stop claiming it is still starting.
    if (id) markSessionInitialized(get, set, id);

    const buildOptimisticPair = (sessionId: string, baseMessages: MessageDto[]) => {
      const epoch = (get().promptEpochBySession?.[sessionId] ?? get().promptEpoch) + 1;
      const now = new Date().toISOString();
      const userId = `local-user-${epoch}`;
      const assistantId = `local-assistant-${epoch}`;
      const trimmed = text.trim();
      const slashMatch = trimmed.match(/^\/([\w-]+)/);
      const userMsg: MessageDto = {
        id: userId,
        sessionId,
        role: "user",
        createdAt: now,
        parts: [
          {
            id: `${userId}-text`,
            messageId: userId,
            type: "text",
            order: 0,
            payload: {
              text,
              ...(slashMatch
                ? { isSlashCommand: true, commandName: slashMatch[1] }
                : {}),
            },
            createdAt: now,
          },
          ...(opts?.attachments ?? []).map((a, i) => ({
            id: `${userId}-file-${i}`,
            messageId: userId,
            type: "file" as const,
            order: i + 1,
            payload: {
              name: a.name,
              size: 0,
            },
            createdAt: now,
          })),
        ],
      };
      const assistantMsg: MessageDto = {
        id: assistantId,
        sessionId,
        role: "assistant",
        createdAt: now,
        parts: [],
      };
      return {
        epoch,
        userId,
        assistantId,
        messages: [...baseMessages, userMsg, assistantMsg] as MessageDto[],
      };
    };

    const commitRunning = (sessionId: string, messages: MessageDto[] | null, epoch: number) => {
      const current = liveDetail(get(), sessionId);
      serverConfirmedBusy.delete(sessionId);
      set({
        modelsLoading: false,
        promptEpoch: epoch,
        promptEpochBySession: { ...get().promptEpochBySession, [sessionId]: epoch },
        sessions: get().sessions.map((s) =>
          s.id === sessionId ? { ...s, status: "running" as const } : s,
        ),
      });
      if (current) {
        commitDetail(get, set, {
          ...current,
          status: "running",
          ...(messages ? { messages } : {}),
        });
      }
    };

    if (!id) {
      const session = await get().createSession();
      const active = get().activeSession;
      const pair = buildOptimisticPair(session.id, active?.id === session.id ? active.messages : []);
      pendingOptimisticPair = { userId: pair.userId, assistantId: pair.assistantId, sessionId: session.id };
      commitRunning(session.id, pair.messages, pair.epoch);
      await api.prompt(session.id, text);
      return;
    }

    if (opts?.editMessageId && id) {
      const current = liveDetail(get(), id);
      if (current) {
      const msgs = current.messages;
      const idx = msgs.findIndex((m) => m.id === opts.editMessageId);
      if (idx >= 0) {
        const trimmed = text.trim();
        const slashMatch = trimmed.match(/^\/([\w-]+)/);
        const now = new Date().toISOString();
        const cut = new Set([...droppedByEdit.get(id) ?? []]);
        for (const gone of msgs.slice(idx + 1)) cut.add(gone.id);
        droppedByEdit.set(id, cut);
        const truncated = msgs.slice(0, idx + 1).map((m, i) => {
          if (i !== idx) return m;
          return {
            ...m,
            // The reader's own text now: the marker says so until the server's
            // own `messages.replaced` carries the stored timestamp.
            editedAt: now,
            parts: [
              {
                id: m.parts[0]?.id ?? `local-${m.id}`,
                messageId: m.id,
                type: "text" as const,
                order: 0,
                payload: {
                  text,
                  ...(slashMatch
                    ? { isSlashCommand: true, commandName: slashMatch[1] }
                    : {}),
                },
                createdAt: m.parts[0]?.createdAt ?? m.createdAt,
              },
            ],
          };
        });
        const epoch = get().promptEpoch + 1;
        const assistantId = `local-assistant-${epoch}`;
        const userId = msgs[idx]!.id;
        const pair = { userId, assistantId, sessionId: id };
        pendingOptimisticPair = pair;
        commitRunning(
          id,
          [
            ...truncated,
            {
              id: assistantId,
              sessionId: id,
              role: "assistant",
              createdAt: now,
              parts: [],
            },
          ],
          epoch,
        );
        try {
          await api.prompt(id, text, {
            editMessageId: resolveServerMessageId(opts.editMessageId, id),
          });
        } catch (err) {
          rollbackEditedThread(get, set, pair, current);
          throw err;
        }
        return;
      }
      }
    }

    const current = id ? liveDetail(get(), id) : null;
    let optimisticPair: { userId: string; assistantId: string; sessionId: string } | null = null;
    if (current && optimistic) {
      const pair = buildOptimisticPair(id, current.messages);
      optimisticPair = { userId: pair.userId, assistantId: pair.assistantId, sessionId: id };
      pendingOptimisticPair = optimisticPair;
      commitRunning(id, pair.messages, pair.epoch);
    } else {
      commitRunning(id, null, (get().promptEpochBySession?.[id ?? ""] ?? get().promptEpoch) + 1);
    }
    try {
      await api.prompt(
        id,
        text,
        opts?.editMessageId
          ? { editMessageId: resolveServerMessageId(opts.editMessageId, id) }
          : {
              ...(opts?.attachments?.length ? { attachments: opts.attachments } : {}),
              ...(internal ? { internal: true } : {}),
            },
      );
    } catch (err) {
      if (optimisticPair) rollbackOptimisticPair(get, set, optimisticPair);
      throw err;
    }
  },

  async cancelPrompt(sessionId) {
    const id = sessionId ?? get().activeSessionId;
    if (!id) return;
    const state = get();
    const current = liveDetail(state, id);
    const STUCK = new Set(["pending", "in_progress", "running"]);
    const messages = (current?.messages ?? []).map((m) => ({
      ...m,
      parts: m.parts.map((p) =>
        (p.type === "tool_call" || p.type === "subagent") &&
        STUCK.has(String(p.payload.status ?? ""))
          ? { ...p, payload: { ...p.payload, status: "cancelled", interrupted: true } }
          : p,
      ),
    }));
    const epoch = state.promptEpochBySession?.[id] ?? 0;
    const inflightBySession = { ...state.inflightBySession, [id]: 0 };
    clearDelayedIdle(id);
    messagesAfterCancel.delete(id);
    set({
      cancelledPromptEpoch: epoch,
      cancelledPromptEpochBySession: { ...state.cancelledPromptEpochBySession, [id]: epoch },
      inflightBySession,
      inflight: Object.values(inflightBySession).reduce((a, b) => a + b, 0),
      pendingPermission:
        state.pendingPermission?.sessionId === id ? null : state.pendingPermission,
      permissionQueue: state.permissionQueue.filter((p) => p.sessionId !== id),
      pendingQuestion: state.pendingQuestion?.sessionId === id ? null : state.pendingQuestion,
      sessions: state.sessions.map((s) => (s.id === id ? { ...s, status: "idle" as const } : s)),
    });
    if (current) {
      commitDetail(get, set, { ...current, status: "idle", messages });
    }
    serverConfirmedBusy.delete(id);
    // The prompt this Stop is about may still be in flight (the tab keeps the
    // Stop button on screen from the moment Send is clicked). Let it land, so
    // the server can tell this halt from one that came before the message.
    const posted = sendingPrompt.get(id);
    if (posted) {
      await Promise.race([posted.catch(() => undefined), new Promise((r) => setTimeout(r, 2_000))]);
    }
    try {
      await api.cancel(id);
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  setSidebarOpen(open) {
    set({ sidebarOpen: open });
    writeStoredSidebarOpen(activeSidebarPanel, open);
  },

  setSidebarPanel(panel) {
    if (panel === activeSidebarPanel) return get().sidebarOpen;
    activeSidebarPanel = panel;
    const open = readStoredSidebarOpen(panel);
    set({ sidebarOpen: open });
    return open;
  },

  setBoardFoldersOpen(open) {
    set({ boardFoldersOpen: open });
  },

  setBoardRailOpen(open) {
    writeStoredBoardRailOpen(open);
    set({ boardRailOpen: open });
  },

  setOpenBoardId(id) {
    set({ openBoardId: id });
  },

  setBoardFilterCwd(boardId, cwd) {
    const next = { ...get().boardFilterCwd, [boardId]: cwd };
    writeStoredBoardFilterCwd(next);
    set({ boardFilterCwd: next });
  },

  setBoardFavoritesOnly(boardId, only) {
    set((state) => ({
      boardFavoritesOnly: { ...state.boardFavoritesOnly, [boardId]: only },
    }));
  },

  openTaskPane(taskId) {
    set({ taskPaneId: taskId });
  },

  openTaskReport(taskId, report, answer = null) {
    set({ reportView: { taskId, path: report, answer } });
  },

  closeReportView() {
    set({ reportView: null });
  },

  closeTaskPane() {
    set({ taskPaneId: null });
  },

  setConnection(connection) {
    set({ connection, connected: connection === "open" });
  },

  async resyncAfterReconnect() {
    // The socket only carries live traffic: whatever was broadcast while it was
    // down is lost. Re-read what the server owns — the tree, every chat on
    // screen (a pane the outage outran is as stale as the focused one) and the
    // board, whose tasks are a partition of their own and reach no tree.
    // A tab that was frozen rather than disconnected loses the same frames and
    // keeps its socket, so the return-to-visibility path calls this too.
    void get().refreshSessions().catch(() => {});
    void get().refreshBoards().catch(() => {});
    const boardId = get().openBoardId;
    if (boardId) void get().refreshBoardSessions(boardId);
    await Promise.all(openSessionIds(get()).map((id) => resyncOpenSession(id, get, set)));
    // Whatever the outage left in the queue — a prompt the server never took —
    // goes over now that the pipe is back, against the statuses just settled.
    void get().drainPromptQueue();
  },

  setAgentAvailable(provider, available) {
    const pending = offlineHoldTimers[provider];
    if (pending) {
      window.clearTimeout(pending);
      delete offlineHoldTimers[provider];
    }
    const apply = (next: boolean) => {
      const agentAvailability: AgentAvailabilityMap = {
        ...get().agentAvailability,
        [provider]: next,
      };
      const focus = get().activeSession?.provider;
      const focusOnline = focus ? agentAvailability[focus] === true : false;
      set({
        agentAvailability,
        agentAvailable: focus ? focusOnline : Object.values(agentAvailability).some((v) => v === true),
      });
      writeStoredAgentAvailability(agentAvailability);
    };
    if (available) {
      apply(true);
      return;
    }
    // Transient spawn/probe failures flip the LED for a second; wait them out.
    offlineHoldTimers[provider] = window.setTimeout(() => {
      delete offlineHoldTimers[provider];
      apply(false);
    }, OFFLINE_HOLD_MS);
  },

  handleWsEvent(event) {
    if (event.type !== "part.appended" && event.type !== "part.updated") {
      if (pendingPartRaf) {
        cancelAnimationFrame(pendingPartRaf);
        pendingPartRaf = 0;
      }
      if (pendingPartEvents.length) {
        flushPendingPartEvents(get, set);
      }
    }

    const state = get();

    if (event.type === "bg.updated") {
      set({ bgJobs: upsertBackgroundJob(state.bgJobs, event.job) });
      return;
    }
    if (event.type === "bg.removed") {
      const gone = new Set(event.jobIds);
      set({ bgJobs: state.bgJobs.filter((job) => !gone.has(job.id)) });
      return;
    }

    if (event.type === "board.updated") {
      // Columns are the board's config: a second tab, or the phone, sees a new
      // lane — and its cards — without reloading the page. A frame of our own is
      // answered before the write's round trip ends, so it may carry the order
      // the reader has already moved past: while a write of ours is out, the
      // board waits for its answer rather than for a frame.
      if (boardWriteOut(event.board.id)) return;
      set({ boards: state.boards.map((b) => (b.id === event.board.id ? event.board : b)) });
      return;
    }

    if (event.type === "session.updated") {
      // A board task's own end of turn is not in `wasBusy` (that reads the chat
      // tree, which holds no board tasks): remember what the row read before
      // this frame, so a settled task hands the queue over from any tab.
      const boardTaskBefore = state.boardSessions.find((b) => b.id === event.sessionId);
      const boardTaskWasBusy =
        boardTaskBefore?.status === "running" || boardTaskBefore?.status === "waiting";
      // Board tasks live in their own list — mirror the authoritative row there.
      if (state.boardSessions.some((b) => b.id === event.sessionId)) {
        set((st) => ({
          boardSessions: st.boardSessions.map((b) =>
            b.id === event.sessionId ? { ...b, ...event.session } : b,
          ),
        }));
      }
      // Ignore transient "closed" from intentional ACP dispose during edit/regenerate.
      if (
        event.session.status === "closed" &&
        state.activeSession?.id === event.sessionId &&
        state.activeSession.status === "running"
      ) {
        set({
          sessions: state.sessions.map((s) =>
            s.id === event.sessionId
              ? { ...event.session, status: "running", lastMessageAt: s.lastMessageAt }
              : s,
          ),
          activeSession: {
            ...state.activeSession,
            ...event.session,
            status: "running",
            lastMessageAt: state.activeSession.lastMessageAt,
            messages: state.activeSession.messages,
          },
        });
        return;
      }
      // After Stop, don't let a late "running"/"waiting" event revive the stream UI.
      const cancelled = turnCancelledForSession(state, event.sessionId);
      let session =
        cancelled && (event.session.status === "running" || event.session.status === "waiting")
          ? { ...event.session, status: "idle" as const }
          : event.session;
      if (session.status === "running" || session.status === "waiting") {
        confirmServerBusy(event.sessionId, session.status);
      }
      // createMessage (and similar) used to broadcast idle while the client had
      // already painted optimistic running — that hid/reshowed the Steps header.
      const listedBefore = state.sessions.find((s) => s.id === event.sessionId);
      // Only a row this tab marked running (or a server-confirmed turn) is a
      // witness that the turn outlived the frame: the pane status is our own
      // optimistic guess. For a board task there is no row at all, so the pane
      // stood in for one and its stale `running` made every terminal frame look
      // like the createMessage echo — the status stayed running and the next
      // Start queued behind a turn that had already ended. When the frame itself
      // looks terminal, that guess is what has to yield.
      const clientBusy =
        listedBefore?.status === "running" ||
        listedBefore?.status === "waiting" ||
        (listedBefore === undefined && serverConfirmedBusy.has(event.sessionId));
      const turnStillOpen = state.activeSession?.id === event.sessionId && !cancelled;
      if (
        session.status === "idle" &&
        clientBusy &&
        turnStillOpen &&
        !cancelled &&
        !serverConfirmedBusy.has(event.sessionId)
      ) {
        session = {
          ...session,
          status: (listedBefore?.status === "waiting" ? "waiting" : "running") as typeof session.status,
        };
      }
      const liveMessages =
        (state.activeSession?.id === event.sessionId ? state.activeSession.messages : null) ??
        liveDetail(state, event.sessionId)?.messages ??
        [];
      if (
        session.status === "idle" &&
        !cancelled &&
        isClientTurnLive(state, event.sessionId) &&
        sessionHasActiveTurnParts(liveMessages)
      ) {
        session = { ...session, status: "running" as typeof session.status };
        clearDelayedIdle(event.sessionId);
        delayedIdleTimers.set(
          event.sessionId,
          window.setTimeout(() => {
            delayedIdleTimers.delete(event.sessionId);
            const latest = get();
            if (!isClientTurnLive(latest, event.sessionId)) return;
            const pane = liveDetail(latest, event.sessionId);
            if (!pane) return;
            if (sessionHasActiveTurnParts(pane.messages)) {
              reconcileFinishedTurn(event.sessionId, get, set);
            }
            if (!isClientTurnLive(get(), event.sessionId)) return;
            if (sessionHasActiveTurnParts(liveDetail(get(), event.sessionId)?.messages ?? [])) {
              return;
            }
            const nextSessions = latest.sessions.map((s) =>
              s.id === event.sessionId ? { ...s, status: "idle" as const } : s,
            );
            const inflightBySession = { ...latest.inflightBySession, [event.sessionId]: 0 };
            markUnseenFinishedIfAway(event.sessionId, get, set);
            set({
              sessions: nextSessions,
              inflight: Object.values(inflightBySession).reduce((a, b) => a + b, 0),
              inflightBySession,
            });
            if (latest.activeSession?.id === event.sessionId) {
              commitDetail(get, set, { ...latest.activeSession, status: "idle" });
            } else if (pane) {
              commitDetail(get, set, { ...pane, status: "idle" });
            }
            serverConfirmedBusy.delete(event.sessionId);
            void get().drainPromptQueue();
          }, 800),
        );
      }
      if (session.status === "idle" || session.status === "error" || session.status === "closed") {
        serverConfirmedBusy.delete(event.sessionId);
      }
      const busy = session.status === "running" || session.status === "waiting";
      const prevActive = state.activeSession;
      const wasBusy =
        listedBefore?.status === "running" || listedBefore?.status === "waiting";
      if (busy) clearUnseenFinished(event.sessionId, get, set);
      if (
        !busy &&
        wasBusy &&
        !cancelled &&
        (session.status === "idle" || session.status === "error")
      ) {
        markUnseenFinishedIfAway(event.sessionId, get, set);
      }
      const nextSessions = state.sessions.map((s) => {
        if (s.id !== event.sessionId) return s;
        // Tree activity (lastMessageAt) is owned by message.created — never by
        // session.updated. Open/warm/status echoes used to look like "turn
        // finished" when the list still said running, and promoted the row.
        if (
          s.status === session.status &&
          s.title === session.title &&
          s.mode === session.mode &&
          s.cwd === session.cwd &&
          s.provider === session.provider &&
          s.pinned === session.pinned &&
          s.archived === session.archived &&
          s.acpSessionId === session.acpSessionId
        ) {
          return s;
        }
        return {
          ...s,
          status: session.status,
          title: session.title,
          mode: session.mode,
          cwd: session.cwd,
          provider: session.provider,
          pinned: session.pinned,
          archived: session.archived,
          acpSessionId: session.acpSessionId,
          themeId: session.themeId,
          mcpDisabledIds: session.mcpDisabledIds,
          usage: session.usage ?? s.usage,
          model: session.model ?? s.model,
          modelParams: session.modelParams ?? s.modelParams,
          // Keep prior activity stamp — do not take session.lastMessageAt.
          lastMessageAt: s.lastMessageAt,
          updatedAt: s.updatedAt,
        };
      });
      // A chat the server opened on its own — the orchestrator's `spawn_chat` or
      // a stage chat — is in no list this tab ever loaded: its first frame is
      // the one that claims its turn. Dropping it left the orchestrator's
      // history without the chat it had just opened (the chip draws that chat's
      // card from this list, and an unknown id has no title to draw).
      if (listedBefore === undefined && !session.boardId) nextSessions.push(session);
      const sessionsChanged = nextSessions.some((s, i) => s !== state.sessions[i]);

      // Keep the same activeSession reference when only the tree sort key
      // moved — otherwise the chat pane re-renders (fake "double paint")
      // every time a finished turn promotes the row.
      let nextActive = prevActive;
      if (prevActive?.id === event.sessionId) {
        const chatUiChanged =
          prevActive.status !== session.status ||
          prevActive.title !== session.title ||
          prevActive.mode !== session.mode ||
          prevActive.cwd !== session.cwd ||
          prevActive.provider !== session.provider ||
          prevActive.pinned !== session.pinned ||
          prevActive.archived !== session.archived ||
          prevActive.model !== session.model;
        if (chatUiChanged) {
          nextActive = {
            ...prevActive,
            status: session.status,
            title: session.title,
            mode: session.mode,
            cwd: session.cwd,
            provider: session.provider,
            pinned: session.pinned,
            archived: session.archived,
            acpSessionId: session.acpSessionId,
            themeId: session.themeId,
            mcpDisabledIds: session.mcpDisabledIds,
            usage: session.usage ?? prevActive.usage,
            model: session.model ?? prevActive.model,
            modelParams: session.modelParams ?? prevActive.modelParams,
            lastMessageAt: prevActive.lastMessageAt,
            messages: prevActive.messages,
          };
        }
      }

      const patch: Partial<AppState> = {};
      if (busy) patch.modelsLoading = false;
      if (session.mode && session.mode !== state.settings.defaultMode) {
        patch.settings = { ...state.settings, defaultMode: session.mode };
      }
      if (nextActive !== prevActive) patch.activeSession = nextActive;
      const paneLive = liveDetail(state, event.sessionId);
      if (paneLive && paneLive !== nextActive && nextActive?.id !== event.sessionId) {
        // keep pane thread in sync when it is not the focused chat
      }
      if (paneLive && event.sessionId !== prevActive?.id) {
        const chatUiChanged =
          paneLive.status !== session.status ||
          paneLive.title !== session.title ||
          paneLive.mode !== session.mode;
        if (chatUiChanged) {
          patch.sessionDetails = {
            ...state.sessionDetails,
            [event.sessionId]: {
              ...paneLive,
              status: session.status,
              title: session.title,
              mode: session.mode,
              cwd: session.cwd,
              provider: session.provider,
              pinned: session.pinned,
              archived: session.archived,
              acpSessionId: session.acpSessionId,
              themeId: session.themeId,
              mcpDisabledIds: session.mcpDisabledIds,
              usage: session.usage ?? paneLive.usage,
              model: session.model ?? paneLive.model,
              modelParams: session.modelParams ?? paneLive.modelParams,
              lastMessageAt: paneLive.lastMessageAt,
              messages: paneLive.messages,
            },
          };
        }
      }
      // Apply chat-pane updates first. Tree reorder goes on a microtask so the
      // right pane never re-renders from a sessions-list identity change.
      if (Object.keys(patch).length) set(patch);
      if (sessionsChanged) {
        queueMicrotask(() => {
          // The release below hands the queued request over on this very frame
          // and that prompt stamps the row `running` again: a snapshot taken
          // before it must not put the finished turn's status back.
          set((current) => ({
            sessions: nextSessions.map((snapshot) => {
              const live = current.sessions.find((s) => s.id === snapshot.id);
              return live && live.status !== snapshot.status
                ? { ...snapshot, status: live.status }
                : snapshot;
            }),
          }));
        });
      }

      const settled =
        (session.status === "idle" ||
          session.status === "error" ||
          session.status === "closed") &&
        !cancelled;
      if (settled) {
        // Stamped before the release: the release hands the queue over, and that
        // prompt is a new turn whose epoch must not pass for this frame's.
        const turnEpoch = get().promptEpochBySession?.[event.sessionId];
        const hadInflight = (get().inflightBySession?.[event.sessionId] ?? 0) > 0;
        // The tree row is no witness for this: board tasks have no row at all
        // (`listSessions` skips them) and a list refresh can land between the DB
        // write and this frame. Tying the release to `wasBusy` left `inflight`
        // above zero — Stop on screen, every new prompt queued instead of sent —
        // until a reload wiped the counter.
        // The release also hands the queued request over — for every chat, not
        // only the ones with a pane: a board task's turn has none either.
        releaseClientBusy(event.sessionId, session.status);
        // A few ACP adapters finish their RPC before the final WS part has
        // crossed the proxy. Reconcile only after a real in-flight turn goes
        // idle — not on every warm/open session.updated.
        if ((wasBusy || hadInflight || boardTaskWasBusy) && liveDetail(get(), event.sessionId)) {
          reconcileFinishedTurn(event.sessionId, get, set, turnEpoch);
        }
      }
      return;
    }

    if (event.type === "session.usage") {
      const sessions = state.sessions.map((s) =>
        s.id === event.sessionId ? { ...s, usage: event.usage } : s,
      );
      const activeSession =
        state.activeSession?.id === event.sessionId
          ? { ...state.activeSession, usage: event.usage }
          : state.activeSession;
      if (activeSession && state.activeSession?.id === event.sessionId) {
        rememberSessionDetail(activeSession);
      }
      set({ sessions, activeSession });
      return;
    }
    if (event.type === "session.queue") {
      // The server's queue is memory-only: the transcript rows are already here,
      // this frame only says which of them wait behind the running turn.
      const live = liveDetail(state, event.sessionId);
      if (live) commitDetail(get, set, { ...live, queuedMessageIds: event.messageIds });
      return;
    }
    if (event.type === "message.created") {
      noteMessageAfterCancel(state, event.sessionId, event.message.id);
      // A user message is a new turn — started in another tab, by the board or by
      // the orchestrator. The halt belonged to the turn it stopped: kept, it
      // made this chat deaf to the new one (its frames dropped, its parts cut)
      // and the queue behind it waited for a reload. The terminal frames of the
      // Stop itself cannot end it — the server sends two of them for one cancel.
      if (event.message.role === "user" && turnCancelledForSession(state, event.sessionId)) {
        clearCancelledEpoch(event.sessionId, get, set);
      }
      // Only user messages stamp tree activity / order. Assistant bubbles during
      // a turn must not reshuffle the sidebar; open/warm never creates users.
      const stampActivity = event.message.role === "user";
      const nextSessions = state.sessions.map((s) =>
        s.id === event.sessionId && stampActivity
          ? {
              ...s,
              lastMessageAt: event.message.createdAt,
              updatedAt: event.message.createdAt,
            }
          : s,
      );
      if (state.activeSession?.id !== event.sessionId) {
        const current = liveDetail(state, event.sessionId);
        if (current) {
          commitDetail(get, set, {
            ...current,
            ...(stampActivity
              ? {
                  lastMessageAt: event.message.createdAt,
                  updatedAt: event.message.createdAt,
                }
              : {}),
            messages: upsertMessage(current.messages, event.message),
          });
        }
        if (stampActivity) set({ sessions: nextSessions });
        markRestoringDone(get, set, event.sessionId);
        return;
      }
      const nextActive = {
        ...state.activeSession!,
        ...(stampActivity
          ? {
              lastMessageAt: event.message.createdAt,
              updatedAt: event.message.createdAt,
            }
          : {}),
        messages: upsertMessage(state.activeSession!.messages, event.message),
      };
      rememberSessionDetail(nextActive);
      set({
        ...(stampActivity ? { sessions: nextSessions } : {}),
        activeSession: nextActive,
      });
      markRestoringDone(get, set, event.sessionId);
      return;
    }

    if (event.type === "messages.truncated" || event.type === "messages.replaced") {
      // The list is authoritative again: whatever an edit cut away is either in
      // it or gone for good, so late parts of the replaced turn had their moment.
      droppedByEdit.delete(event.sessionId);
      const current = liveDetail(state, event.sessionId);
      if (!current) return;
      commitDetail(get, set, { ...current, messages: event.messages });
      return;
    }

    if (event.type === "part.appended" || event.type === "part.updated") {
      if (!liveDetail(state, event.sessionId)) return;
      if (partSilencedByCancel(state, event.sessionId, event.messageId)) return;
      // Error parts are not rendered in the thread; lift them to the banner.
      if (event.part.type === "error") {
        const message = String(event.part.payload?.message ?? "").trim();
        if (message) {
          set({ error: message });
          rememberDiagnosticsError(message, "part");
          void submitAutoErrorDump(message);
        }
      }
      if (
        event.type === "part.updated" &&
        (event.part.type === "question" || event.part.type === "plan") &&
        !event.part.payload.pending
      ) {
        const pending = get().pendingQuestion;
        const requestId = String(event.part.payload.requestId ?? "");
        const kind = event.part.type === "plan" ? "create_plan" : "ask_question";
        if (
          pending?.sessionId === event.sessionId &&
          pending.requestId === requestId &&
          pending.kind === kind
        ) {
          set({ pendingQuestion: null });
        }
      }
      queuePartEvent(event, get, set);
      return;
    }

    if (event.type === "permission.request") {
      const next: PendingPermission = {
        sessionId: event.sessionId,
        requestId: event.requestId,
        payload: event.payload,
      };
      const cur = state.pendingPermission;
      // Don't drop a still-open prompt when the agent asks for another tool at once.
      if (
        cur &&
        cur.requestId !== next.requestId &&
        !state.permissionQueue.some((p) => p.requestId === next.requestId)
      ) {
        set({ permissionQueue: [...state.permissionQueue, next] });
        return;
      }
      if (cur?.requestId === next.requestId) return;
      set({ pendingPermission: next });
      return;
    }

    if (event.type === "question.request") {
      set({
        pendingQuestion: {
          sessionId: event.sessionId,
          requestId: event.requestId,
          kind: event.kind,
          payload: event.payload,
        },
      });
      return;
    }

    if (event.type === "commands.updated") {
      const live = liveDetail(get(), event.sessionId);
      const merged = mergeIncomingSlashCommands(
        event.sessionId,
        event.commands ?? [],
        live,
        slashCommandsCache,
      );
      if (!merged.length) return;
      slashCommandsCache.set(event.sessionId, merged);
      const base =
        live ??
        readCachedSessionDetail(event.sessionId) ??
        (get().activeSession?.id === event.sessionId ? get().activeSession : null);
      if (base) commitDetail(get, set, { ...base, slashCommands: merged });
      return;
    }

    if (event.type === "agent.availability") {
      get().setAgentAvailable(event.provider, event.available);
      return;
    }

    if (event.type === "error") {
      // A failure of another chat (a board card, a pane the reader left) lands in
      // whatever chat is open — name it, or a card's timeout reads as this chat's
      // own (the review that never timed out, chat 88b2e7ba).
      const owner =
        event.sessionId && event.sessionId !== get().activeSessionId
          ? get().sessions.find((s) => s.id === event.sessionId)?.title?.trim()
          : undefined;
      set({ error: owner ? `${owner}: ${event.message}` : event.message });
      rememberDiagnosticsError(event.message, "ws");
      void submitAutoErrorDump(event.message);
      const provider = get().activeSession?.provider ?? get().settings.defaultProvider;
      if (provider && isModelAccessError(event.message)) {
        void get().ensureModels(provider, { force: true });
      }
      return;
    }
  },

  async answerPermission(optionId) {
    const pending = get().pendingPermission;
    if (!pending) return;
    const queue = get().permissionQueue;
    const allowAlways = /allow[_-]?always/i.test(optionId);

    // "Always" — clear the whole queue with the same choice so parallel tool
    // prompts (common for Cursor web/fetch) don't leave the agent hung.
    if (allowAlways && queue.length) {
      const active = get().activeSession;
      set({
        pendingPermission: null,
        permissionQueue: [],
        activeSession:
          active?.id === pending.sessionId ? { ...active, status: "running" } : active,
        sessions: get().sessions.map((s) =>
          s.id === pending.sessionId ? { ...s, status: "running" } : s,
        ),
      });
      try {
        await api.answerPermission(pending.sessionId, pending.requestId, optionId);
        for (const item of queue) {
          try {
            await api.answerPermission(item.sessionId, item.requestId, optionId);
          } catch {
            // ignore individual queue failures
          }
        }
      } catch (err) {
        set({
          pendingPermission: pending,
          permissionQueue: queue,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }

    const [next, ...rest] = queue;
    const active = get().activeSession;
    const nextStatus = next ? ("waiting" as const) : ("running" as const);
    set({
      pendingPermission: next ?? null,
      permissionQueue: rest,
      activeSession:
        active?.id === pending.sessionId ? { ...active, status: nextStatus } : active,
      sessions: get().sessions.map((s) =>
        s.id === pending.sessionId ? { ...s, status: nextStatus } : s,
      ),
    });
    try {
      await api.answerPermission(pending.sessionId, pending.requestId, optionId);
    } catch (err) {
      set({
        pendingPermission: pending,
        permissionQueue: next ? [next, ...rest] : rest,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  async answerQuestionFor(sessionId, requestId, result) {
    applyQuestionAnswerLocally(get, set, sessionId, requestId, result);
    try {
      await api.answerQuestion(sessionId, requestId, result);
      const pending = get().pendingQuestion;
      if (pending?.sessionId === sessionId && pending.requestId === requestId) {
        set({ pendingQuestion: null });
      }
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  async answerQuestion(result) {
    const pending = get().pendingQuestion;
    if (!pending) return;
    await get().answerQuestionFor(pending.sessionId, pending.requestId, result);
  },

  toggleFavoriteModel(provider, model) {
    const trimmed = model.trim();
    if (!trimmed) return;
    const current = get().settings;
    const list = current.favoriteModelsByProvider?.[provider] ?? [];
    const next = list.includes(trimmed) ? list.filter((m) => m !== trimmed) : [trimmed, ...list];
    // Optimistic: the picker re-renders instantly; a failed save is rolled back.
    set({
      settings: {
        ...current,
        favoriteModelsByProvider: { ...current.favoriteModelsByProvider, [provider]: next },
      },
    });
    void api
      .updateSettings({
        favoriteModelsByProvider: { ...current.favoriteModelsByProvider, [provider]: next },
      })
      .catch(() => {
        set({ settings: current });
      });
  },

  async saveSettings(patch) {
    const current = get().settings;
    if (typeof patch.chatSplit === "boolean") {
      set({ settings: { ...current, chatSplit: patch.chatSplit } });
      if (patch.chatSplit === false) get().collapseToSinglePane();
    }
    const providerChanged =
      patch.defaultProvider !== undefined && patch.defaultProvider !== current.defaultProvider;
    const nextPatch =
      providerChanged && patch.defaultModel === undefined
        ? { ...patch, defaultModel: "", defaultModelParams: {} }
        : patch;
    const settings = savedSettings(await api.updateSettings(nextPatch));
    let nextSettings =
      typeof nextPatch.chatSplit === "boolean"
        ? { ...settings, chatSplit: nextPatch.chatSplit }
        : settings;
    // Theme/locale/editorSplit are toggled live from the shell; partial saves
    // (a draft save on every pause in typing) must not clobber them with stale
    // form values or another client's snapshot — a reply carrying
    // editorSplit:"left" opened the editor mid-typing.
    if (nextPatch.theme === undefined) {
      nextSettings = { ...nextSettings, theme: current.theme };
    }
    if (nextPatch.locale === undefined) {
      nextSettings = { ...nextSettings, locale: current.locale };
    }
    if (nextPatch.editorSplit === undefined) {
      nextSettings = { ...nextSettings, editorSplit: current.editorSplit };
    }
    if (nextPatch.theme) get().applyTheme(nextPatch.theme);
    if (nextPatch.locale) get().applyLocale(nextPatch.locale);
    set({ settings: nextSettings });
    applyAppearance(nextSettings);
    if (
      nextPatch.mcpServers !== undefined ||
      nextPatch.mcpFolderConfigs !== undefined ||
      nextPatch.mcpProjectFiles !== undefined
    ) {
      void get().refreshProjectMcp();
    }
    if (
      nextPatch.disabledProviders !== undefined ||
      nextPatch.customAgents !== undefined ||
      nextPatch.builtinPresets !== undefined
    ) {
      // A switched-off harness keeps no probe state and leaves the registry
      // list, so nothing (pickers, gate, header) can mention it any more.
      // Custom agents and the built-in agent's presets enter/leave the same
      // registry list.
      const disabled = new Set(nextPatch.disabledProviders ?? current.disabledProviders);
      const agentAvailability = { ...get().agentAvailability };
      const agentProbing = { ...get().agentProbing };
      for (const id of disabled) {
        delete agentAvailability[id];
        delete agentProbing[id];
      }
      writeStoredAgentAvailability(agentAvailability);
      set({
        agentAvailability,
        agentProbing,
        agentOfflineWarning: get().agentOfflineWarning.filter((id) => !disabled.has(id)),
      });
      void get().loadAdapters();
      // A harness just switched on has no probe state (that is what switched it
      // off dropped), so its connect row and the chat gate would read
      // "checking" until the next page load. Ask now.
      for (const id of (current.disabledProviders ?? []).filter((p) => !disabled.has(p))) {
        void api
          .probeAgent(id)
          .then((res) => get().setAgentAvailable(id, res.ok))
          .catch(() => get().setAgentAvailable(id, false));
      }
    }
    if (nextPatch.builtinProviders !== undefined) {
      // The built-in agent's catalog *is* its provider list, and the pickers
      // read it from a browser-side cache that outlives an edit by days. Drop
      // the stored lists of that harness — otherwise a model just ticked or
      // added stays missing from every picker, because nobody asks again.
      const adapters = get().adapters;
      for (const adapter of adapters) {
        if (isBuiltinFamilyAdapter(adapter)) writeStoredModelsCatalog(null, adapter.id);
      }
      // The picker on screen reads the live catalog — reload it in place so
      // the fresh list is there before the user looks at it.
      const active = get().modelsCatalog;
      if (active && isBuiltinFamilyProvider(active.provider, adapters)) {
        void get().ensureModels(active.provider, { force: true });
      }
    }
    if (nextPatch.chatSplit === false || nextSettings.chatSplit === false) {
      get().collapseToSinglePane();
    }
    const providerToLoad =
      nextPatch.connectedProvider ?? (providerChanged ? settings.defaultProvider : null);
    if (providerToLoad) {
      void get().ensureModels(providerToLoad, {
        force: nextPatch.connectedProvider != null || providerChanged,
      });
      const activeId = get().activeSessionId;
      if (activeId) void get().selectSession(activeId);
    } else if (providerChanged) {
      void get().ensureModels(settings.defaultProvider, { force: true });
      const activeId = get().activeSessionId;
      if (activeId) void get().selectSession(activeId);
    }
  },
}));

// The queue is the only copy of a request the server was not handed yet, so every
// change is mirrored out of React state — see promptQueueStorage.
useAppStore.subscribe((state, prev) => {
  if (state.promptQueue !== prev.promptQueue) writeStoredPromptQueue(state.promptQueue);
});
