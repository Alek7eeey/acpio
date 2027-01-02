import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import {
  BG_MCP_SERVER_ID,
  BUILD_INFO,
  builtinMcpServers,
  isMcpServerAttached,
  mcpServerEndpoint,
  modelDisplayName,
  modelForProvider,
  type MessageDto,
  type SessionDto,
} from "@acpio/shared";
import { cachedModelsFor, editorRootChoiceFor, useAppStore } from "../lib/store";
import { useT } from "../lib/i18n";
import { api } from "../lib/api";
import { mcpTypeMessageKey } from "../lib/mcpUi";
import { useBrowserLocation } from "../lib/usePathname";
import {
  getSettingsTree,
  parseSettingsSearch,
  settingsPath,
  settingsSectionTerms,
  defaultLeafFor,
  type SettingsSection,
  type SettingsLeaf,
} from "../lib/settingsNav";
import { highlightText, matchAny, settingsSearchIndex } from "../lib/settingsSearch";
import { ChatSidebar } from "./ChatSidebar";
import { collectRecentCwds, CreateSessionFolderPicker } from "./CreateSessionFolderPicker";
import { harnessLabel, isAgentUsable } from "../lib/harness";
import { canonicalCwd } from "@acpio/shared";
import { firstUserTitleLine, localizePlaceholderSessionTitle, sessionTreeDisplayTitle, truncateSessionTitle } from "../lib/sessionTitle";
import { showToast } from "../lib/toast";
import { HoverTip } from "./HoverTip";
import { AppUpdateNotice } from "./AppUpdateNotice";
import { InstallAppButton } from "./InstallAppButton";
import { LocaleToggle } from "./LocaleToggle";
import { SearchDialog, type SearchDialogTab } from "./SearchDialog";
import { ThemeToggle } from "./ThemeToggle";
import { ChatPage } from "../pages/ChatPage";
import {
  LazyBoardPage,
  LazyEditorPage,
  LazySettingsPage,
  LazyTasksPage,
} from "../pages/lazyPages";
import styles from "./AppShell.module.css";

const SIDEBAR_WIDTH_KEY = "acpio.sidebarWidth.v2";
/** Width of the code pane beside the chat, dragged by the divider in between. */
const EDITOR_WIDTH_KEY = "acpio.editorWidth.v1";
const CHAT_HIDDEN_KEY = "acpio.chatHidden.v1";

function readFlag(key: string): boolean {
  if (typeof window === "undefined") return false;
  return localStorage.getItem(key) === "1";
}
const EDITOR_MIN = 320;
const EDITOR_DEFAULT = 560;
/** The chat needs this much of the window to stay usable. */
const EDITOR_CHAT_MIN = 420;
/** The divider between the chat and the code pane. */
const EDITOR_SPLITTER = 5;
const SIDEBAR_MIN = 300;
const SIDEBAR_MAX = 1200;
const SIDEBAR_DEFAULT = 360;
const SIDEBAR_COLLAPSE_AT = 240;
/** Keep at least this much room for the chat column. */
const SIDEBAR_VIEWPORT_MARGIN = 320;
/** Mobile bottom-sheet snap heights (viewport fractions). */
const SHEET_SNAPS_CHAT = [0.48, 0.56, 0.64, 0.72, 0.8, 0.88, 0.94] as const;
const SHEET_SNAPS_SETTINGS = [0.42, 0.5, 0.58, 0.66, 0.74, 0.82, 0.9] as const;

function headerFolderLabel(cwd: string | null | undefined) {
  const normalized = canonicalCwd(cwd);
  if (!normalized) return "";
  if (normalized.length <= 28) return normalized;
  const parts = normalized.split("/").filter(Boolean);
  const leaf = parts[parts.length - 1] || normalized;
  return leaf.length <= 28 ? leaf : `…${leaf.slice(-26)}`;
}

function headerChatTitle(
  session: SessionDto,
  messages: MessageDto[] | undefined,
): string {
  const stored = session.title.trim();
  const fromMsg = firstUserTitleLine(messages);
  if (fromMsg && stored && fromMsg.startsWith(stored) && fromMsg.length > stored.length) {
    return truncateSessionTitle(fromMsg);
  }
  return stored || (fromMsg ? truncateSessionTitle(fromMsg) : "");
}

function readStoredWidth() {
  if (typeof window === "undefined") return SIDEBAR_DEFAULT;
  const raw = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
  if (!Number.isFinite(raw)) return SIDEBAR_DEFAULT;
  return Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, raw));
}

function readEditorWidth() {
  if (typeof window === "undefined") return EDITOR_DEFAULT;
  const raw = Number(localStorage.getItem(EDITOR_WIDTH_KEY));
  return Number.isFinite(raw) && raw >= EDITOR_MIN ? raw : EDITOR_DEFAULT;
}

/** `/board/<id>` → that id, decoded; null on every other route. */
function boardIdFromPath(pathname: string): string | null {
  if (!pathname.startsWith("/board/")) return null;
  return decodeURIComponent(pathname.slice("/board/".length).split("/")[0] ?? "");
}

/**
 * Chat panes may look at different folders, so the code pane keeps one editor
 * per folder it has shown: its own tabs, buffers and language server. Only the
 * focused pane's folder is visible; the others stay mounted, warm and untouched.
 */
function EditorSlot({
  enabled,
  chatHidden,
  onToggleChat,
}: {
  enabled: boolean;
  chatHidden?: boolean;
  onToggleChat?: () => void;
}) {
  const activeSession = useAppStore((s) => s.activeSession);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const editorRootChoice = useAppStore((s) => s.editorRootChoice);
  const sessions = useAppStore((s) => s.sessions);
  const chatPaneIds = useAppStore((s) => s.chatPaneIds);
  const focusedPaneIndex = useAppStore((s) => s.focusedPaneIndex ?? 0);
  const knownFolders = useAppStore((s) => s.knownFolders);
  const multiPane = (chatPaneIds?.length ?? 0) > 1;
  const focused = multiPane
    ? (sessions.find((s) => s.id === chatPaneIds?.[focusedPaneIndex]) ?? null)
    : null;
  const chatId = focused?.id ?? activeSession?.id ?? activeSessionId ?? null;
  const sessionRoot = focused?.cwd ?? activeSession?.cwd ?? knownFolders[0] ?? "";
  const root = editorRootChoiceFor(editorRootChoice, chatId) ?? sessionRoot;
  const rootKey = canonicalCwd(root);
  const currentChatCwd = focused?.cwd ?? activeSession?.cwd ?? "";
  // A pane's git calls go through a chat's cwd: the env folder is its own git
  // root, so use a chat that already works there (or no chat until one exists).
  const sessionId = !root
    ? null
    : canonicalCwd(currentChatCwd) === rootKey
      ? (focused?.id ?? activeSession?.id ?? null)
      : (sessions.find((s) => canonicalCwd(s.cwd) === rootKey)?.id ?? null);
  // The open panes live in the store: the tasks page lists them and frees them.
  const openEditors = useAppStore((s) => s.openEditors);
  const openEditor = useAppStore((s) => s.openEditor);
  // Only a shown pane pulls its folder in: a hidden one keeps what it has.
  useEffect(() => {
    if (enabled && root) openEditor(root, sessionId);
  }, [enabled, openEditor, root, sessionId]);
  return (
    <>
      {openEditors.map((pane) => (
        <div key={pane.root} className={styles.editorSlot} hidden={pane.root !== root}>
          <Suspense fallback={null}>
            <LazyEditorPage
              root={pane.root}
              sessionId={pane.sessionId}
              chatHidden={chatHidden}
              onToggleChat={onToggleChat}
              active={pane.root === root}
            />
          </Suspense>
        </div>
      ))}
    </>
  );
}

/** AppShell renders pages from the pathname (it has no <Outlet/>), so a route's
 * params never reach the page; the board id is sliced out of the path here. */
function ShellPage({
  pathname,
  onBackFromTasks,
}: {
  pathname: string;
  onBackFromTasks: () => void;
}) {
  // The code pane is not a page: the shell keeps it beside whichever page is up.
  const chatPath = pathname === "/" || pathname === "" || pathname.startsWith("/chat");
  if (chatPath) return <ChatPage />;
  if (pathname.startsWith("/settings")) {
    return (
      <Suspense fallback={null}>
        <LazySettingsPage />
      </Suspense>
    );
  }
  if (pathname.startsWith("/tasks")) {
    return (
      <Suspense fallback={null}>
        <LazyTasksPage onBack={onBackFromTasks} />
      </Suspense>
    );
  }
  if (pathname.startsWith("/editor")) return null;
  if (pathname.startsWith("/board/")) {
    return (
      <Suspense fallback={null}>
        <LazyBoardPage boardId={boardIdFromPath(pathname) ?? ""} />
      </Suspense>
    );
  }
  return <ChatPage />;
}

export function AppShell() {
  const t = useT();
  const { pathname, search } = useBrowserLocation();
  const navigate = useNavigate();
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const setSidebarOpen = useAppStore((s) => s.setSidebarOpen);
  const setSidebarPanel = useAppStore((s) => s.setSidebarPanel);
  const sessions = useAppStore((s) => s.sessions);
  const selectSession = useAppStore((s) => s.selectSession);
  const openTaskPane = useAppStore((s) => s.openTaskPane);
  const createSession = useAppStore((s) => s.createSession);
  const createBoard = useAppStore((s) => s.createBoard);
  const renameBoard = useAppStore((s) => s.renameBoard);
  const setBoardFoldersOpen = useAppStore((s) => s.setBoardFoldersOpen);
  const importHarnessSession = useAppStore((s) => s.importHarnessSession);
  const adapters = useAppStore((s) => s.adapters);
  const agentAvailability = useAppStore((s) => s.agentAvailability);
  const modelsCatalog = useAppStore((s) => s.modelsCatalog);
  const theme = useAppStore((s) => s.settings.theme);
  const setTheme = useAppStore((s) => s.setTheme);
  const settings = useAppStore((s) => s.settings);
  const headerHeightPx = settings.chatHeaderHeight ?? 52;
  useEffect(() => {
    document.documentElement.style.setProperty("--header-height", `${headerHeightPx}px`);
  }, [headerHeightPx]);
  const activeSession = useAppStore((s) => s.activeSession);
  // The chat the user just opened, set before its detail lands — the header
  // names it while the thread is still a skeleton, not the chat they left.
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const sessionDetails = useAppStore((s) => s.sessionDetails);
  const chatPaneIds = useAppStore((s) => s.chatPaneIds);
  const focusedPaneIndex = useAppStore((s) => s.focusedPaneIndex ?? 0);
  const connection = useAppStore((s) => s.connection);
  const boards = useAppStore((s) => s.boards);
  /** Starred cards of the open board — the toolbar's heart says how many. */
  const favoriteCount = useAppStore((s) =>
    s.boardSessions.reduce((count, task) => count + (task.favorite ? 1 : 0), 0),
  );
  const boardFavoritesOnly = useAppStore((s) => s.boardFavoritesOnly);
  const setBoardFavoritesOnly = useAppStore((s) => s.setBoardFavoritesOnly);
  const headerSession = useMemo(() => {
    const focusedId =
      (chatPaneIds?.length ?? 0) > 1
        ? (chatPaneIds?.[focusedPaneIndex] ?? null)
        : (activeSessionId ?? activeSession?.id ?? null);
    if (!focusedId) return activeSession;
    if (activeSession?.id === focusedId) return activeSession;
    return sessions.find((s) => s.id === focusedId) ?? activeSession;
  }, [activeSession, activeSessionId, chatPaneIds, focusedPaneIndex, sessions]);
  /**
   * The list row of the chat in the header. `headerSession` may be the detail
   * (GET /api/sessions/:id), and the task frame — which task, which board, which
   * stage — comes from the list, the only place that enriches task chats.
   */
  const headerListRow = useMemo(
    () => (headerSession ? (sessions.find((s) => s.id === headerSession.id) ?? headerSession) : null),
    [headerSession, sessions],
  );
  /**
   * The board a board-task chat belongs to — the header's one-click way back.
   * Null for regular chats (and for a board deleted in the meantime).
   */
  const headerBoard = useMemo(() => {
    // A task chat (a stage chat, a child, an orchestrator) has no board id of
    // its own: the task it works for names the board it stands on.
    const id = headerListRow?.boardId ?? headerListRow?.tasks?.[0]?.boardId ?? null;
    return id ? (boards.find((b) => b.id === id) ?? null) : null;
  }, [headerListRow, boards]);
  const headerTitle = useMemo(() => {
    if (!headerSession) return "";
    const detail =
      activeSession?.id === headerSession.id
        ? activeSession
        : sessionDetails[headerSession.id];
    return localizePlaceholderSessionTitle(
      headerChatTitle(headerSession, detail?.messages),
      t("common.newChat"),
    );
  }, [activeSession, headerSession, sessionDetails, t]);
  /**
   * The task a task chat works for — the board frame of the header: the task's
   * title (a click returns to the board) and its stage. A card's own chat is
   * the task already (its title is the pill) and a regular chat has none.
   */
  const headerTaskFrame = useMemo(() => {
    const tasks = headerListRow?.tasks ?? [];
    if (!headerListRow || headerListRow.boardId || !tasks.length) return null;
    if (tasks.length === 1) {
      return {
        label: tasks[0]!.title,
        title: tasks[0]!.title,
        boardId: tasks[0]!.boardId,
        taskId: tasks[0]!.id,
      };
    }
    return {
      label: t("boardWs.leadsTasks", { count: tasks.length }),
      title: tasks.map((task) => task.title).join(", "),
      boardId: tasks[0]!.boardId,
      taskId: tasks[0]!.id,
    };
  }, [headerListRow, t]);
  /**
   * The parent chat of a task chat: the orchestrator that spawned it, or the
   * card chat a stage chat works for. The header shows it as a crumb — one
   * press goes back, so a child chat is never a dead end.
   */
  const headerParent = useMemo(() => {
    const row = headerListRow;
    if (!row) return null;
    const parentId =
      (row.leadSessionId && row.leadSessionId !== row.id ? row.leadSessionId : null) ??
      (row.parentSessionId && row.parentSessionId !== row.id ? row.parentSessionId : null);
    if (!parentId) return null;
    const parent = sessions.find((s) => s.id === parentId) ?? null;
    // The card chat is named after the task — the task crumb already says that
    // title, so the parent crumb reads "◆ Оркестратор" instead of saying it twice.
    const label =
      parentId === headerTaskFrame?.taskId
        ? t("boardWs.leadChip")
        : `◆ ${parent?.title ?? t("boardWs.leadChip")}`;
    return { id: parentId, label, title: parent?.title ?? t("boardWs.leadChip") };
  }, [headerListRow, sessions, headerTaskFrame, t]);

  const settingsTree = useMemo(() => getSettingsTree(t), [t]);
  /** Terms of a whole section, so its branch is findable by what it is about. */
  const settingsSectionWords = useMemo(() => settingsSectionTerms(t), [t]);
  const settingsQuery = useAppStore((s) => s.settingsQuery);
  const setSettingsQuery = useAppStore((s) => s.setSettingsQuery);
  const searchIndex = useMemo(
    () => settingsSearchIndex(t, adapters),
    [t, adapters],
  );

  /**
   * Tree view with the active search applied: branches/leaves whose label or
   * search-index terms match; branches auto-expand while searching.
   */
  const settingsTreeView = useMemo(() => {
    const q = settingsQuery.trim();
    if (!q) return { branches: settingsTree, matches: 0 };
    let matches = 0;
    const branches = settingsTree
      .map((branch) => {
        const children = branch.children.filter((leaf) =>
          matchAny([leaf.label, ...(searchIndex[leaf.id] ?? [])], q),
        );
        const branchHits = matchAny(
          [branch.label, ...(settingsSectionWords[branch.id] ?? [])],
          q,
        );
        if (children.length === 0 && !branchHits) return null;
        matches += children.length;
        return children.length > 0 ? { ...branch, children } : branch;
      })
      .filter((b): b is NonNullable<typeof b> => b !== null);
    return { branches, matches };
  }, [settingsTree, settingsQuery, searchIndex, settingsSectionWords]);

  const harnessIds = adapters.map((a) => a.id);
  /** Harnesses a chat can start on: the probed ones plus the in-process family. */
  const onlineHarnessCount = harnessIds.filter((id) =>
    isAgentUsable(agentAvailability, adapters, id),
  ).length;
  const harnessTotal = harnessIds.length;

  const agentStatusTitle = useMemo(
    () =>
      t("common.harnessesStatus", {
        online: onlineHarnessCount,
        total: harnessTotal,
      }),
    [onlineHarnessCount, harnessTotal, t],
  );

  // Popover on the header agent chip: hover (desktop) / tap (touch) shows
  // agent name, default model and connection status.
  const [agentTipOpen, setAgentTipOpen] = useState(false);
  const [agentTipPos, setAgentTipPos] = useState<{ top: number; right: number } | null>(null);
  const agentChipRef = useRef<HTMLDivElement>(null);
  const agentTipTimer = useRef<number | null>(null);

  const openAgentTip = () => {
    if (agentTipTimer.current) window.clearTimeout(agentTipTimer.current);
    agentTipTimer.current = null;
    setAgentTipOpen(true);
  };
  const closeAgentTip = () => {
    if (agentTipTimer.current) window.clearTimeout(agentTipTimer.current);
    agentTipTimer.current = window.setTimeout(() => setAgentTipOpen(false), 200);
  };

  // The bubble hangs under its chip but is portaled to the body: inside the
  // header it shares the header's stacking context (200), which a page's own
  // sticky head ties and wins by document order — the Settings head painted its
  // Save button and page rows straight across the bubble.
  useEffect(() => {
    if (!agentTipOpen) return;
    const place = () => {
      const rect = agentChipRef.current?.getBoundingClientRect();
      if (!rect) return;
      setAgentTipPos({ top: rect.bottom + 8, right: Math.max(12, window.innerWidth - rect.right) });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [agentTipOpen]);

  useEffect(() => {
    if (!agentTipOpen) return;
    const onDocPointerDown = (e: globalThis.PointerEvent) => {
      if (agentChipRef.current && !agentChipRef.current.contains(e.target as Node)) {
        if (agentTipTimer.current) window.clearTimeout(agentTipTimer.current);
        agentTipTimer.current = null;
        setAgentTipOpen(false);
      }
    };
    document.addEventListener("pointerdown", onDocPointerDown);
    return () => document.removeEventListener("pointerdown", onDocPointerDown);
  }, [agentTipOpen]);

  const isChat = pathname === "/" || pathname.startsWith("/chat");
  // The code pane shows beside the chat (per the setting) and alone on its own
  // route; once the user has opened panes they stay mounted on every page.
  const editorOnlyRoute = pathname.startsWith("/editor");
  const editorShown = isChat && settings.editorSplit !== "off";
  const editorPlacement = settings.editorSplit === "left" ? "left" : "right";
  const openEditorCount = useAppStore((s) => s.openEditors.length);
  const saveSettings = useAppStore((s) => s.saveSettings);
  const editorPanesMounted = editorShown || editorOnlyRoute || openEditorCount > 0;
  // The divider sets how much of the window the code pane takes.
  const [chatHidden, setChatHidden] = useState(() => readFlag(CHAT_HIDDEN_KEY));
  useEffect(() => {
    localStorage.setItem(CHAT_HIDDEN_KEY, chatHidden ? "1" : "0");
  }, [chatHidden]);
  const [editorWidth, setEditorWidth] = useState(readEditorWidth);
  const [editorDragging, setEditorDragging] = useState(false);
  const editorDragRef = useRef<{ startX: number; startWidth: number } | null>(null);

  // The chat and the code pane share the column the tree leaves them, so that
  // column — not the window — is what the pane's limit is measured against: the
  // tree's width and the window's edges are already out of it.
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [splitRoom, setSplitRoom] = useState(0);
  useLayoutEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    const sync = () => setSplitRoom(el.clientWidth);
    sync();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  /**
   * Too narrow for both: the pane takes the whole window instead of leaving the
   * chat under its minimum, where it is no longer a chat.
   */
  const editorRoomTooNarrow =
    splitRoom > 0 && splitRoom < EDITOR_MIN + EDITOR_CHAT_MIN + EDITOR_SPLITTER;
  /** The widest the pane may get while the chat still keeps `EDITOR_CHAT_MIN`. */
  const editorMax = Math.max(
    EDITOR_MIN,
    (splitRoom || (typeof window === "undefined" ? 0 : window.innerWidth)) -
      EDITOR_CHAT_MIN -
      EDITOR_SPLITTER,
  );
  /** The width the pane actually gets: a shrunken window never squeezes the chat. */
  const editorPaneWidth = Math.min(editorMax, Math.max(EDITOR_MIN, editorWidth));
  // The chat can be put away while the code pane stays, on any width.
  const chatCollapsed =
    editorShown && !editorOnlyRoute && (chatHidden || editorRoomTooNarrow);

  useEffect(() => {
    localStorage.setItem(EDITOR_WIDTH_KEY, String(editorWidth));
  }, [editorWidth]);

  const onEditorSplitterDown = useCallback(
    (e: ReactPointerEvent) => {
      e.preventDefault();
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      editorDragRef.current = { startX: e.clientX, startWidth: editorPaneWidth };
      setEditorDragging(true);
    },
    [editorPaneWidth],
  );

  useEffect(() => {
    if (!editorDragging) return;
    const onMove = (e: PointerEvent) => {
      const drag = editorDragRef.current;
      if (!drag) return;
      // A pane on the left grows the other way as the pointer moves right.
      const delta = (e.clientX - drag.startX) * (editorPlacement === "left" ? 1 : -1);
      setEditorWidth(Math.max(EDITOR_MIN, Math.min(editorMax, drag.startWidth + delta)));
    };
    const onUp = () => {
      editorDragRef.current = null;
      setEditorDragging(false);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [editorDragging, editorPlacement, editorMax]);
  const isSettings = pathname.startsWith("/settings");
  const isBoard = pathname.startsWith("/board/");
  const isTasks = pathname.startsWith("/tasks");
  /**
   * The board open in the view. Its name takes the header's context slot while
   * its page is on screen — that slot would otherwise keep showing the chat
   * context of a chat the user is not looking at.
   */
  const openBoard = isBoard
    ? (boards.find((b) => b.id === boardIdFromPath(pathname)) ?? null)
    : null;
  /** Board the rail's boards button marks: the open board, or the one owning the open task. */
  const activeRailBoardId = openBoard?.id ?? headerBoard?.id ?? null;
  /** The owning board is a way back, so it only exists while off the board. */
  const backToBoard = isChat && headerBoard ? headerBoard : null;
  /**
   * The board the tree keeps lit. A board page lights its own row and a task's
   * chat lights the board the task belongs to (`ChatSidebar`'s
   * `activeBoardId`); pressing the app's name is a way home, so while a board
   * holds that light the brand leads there instead of into a chat nobody
   * opened.
   */
  const litBoard = openBoard ?? (isChat ? headerBoard : null);
  /**
   * The agent a board task's chat runs on. The card wears that badge on the
   * board, so the chat it opens into has to say it too — otherwise the agent
   * a task was handed to disappears the moment the task is opened.
   */
  const headerChatProvider = backToBoard ? (headerSession?.provider ?? null) : null;
  const headerChatAgent = headerChatProvider ? harnessLabel(headerChatProvider, adapters) : "";
  /** The task's agent is out of reach right now — the badge says so, quietly. */
  const headerChatAgentOff = Boolean(
    headerChatProvider && agentAvailability[headerChatProvider] === false,
  );
  // The board is a workspace of its own: its sidebar carries the board rows and
  // the chat tree, so it stays visible there too.
  const treeRoute = isChat || isBoard;
  const showSidebar = treeRoute || isSettings;

  // Below 900px the tree is a drawer, not a column.
  const [narrow, setNarrow] = useState(
    () => typeof window !== "undefined" && window.innerWidth < 900,
  );
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 899px)");
    const sync = () => setNarrow(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  // Exactly one name-and-version pill is on screen: the tree's while it has a
  // column, the header's on a phone's drawer and behind a collapsed tree. The
  // update notice rides inside that pill's version, so it follows the pill.
  const brandInTree = !narrow && sidebarOpen && !isSettings;

  const sheetRef = useRef<HTMLElement | null>(null);
  const sheetSnapRef = useRef(2);
  const sheetDragRaf = useRef(0);
  const sheetDragRef = useRef<{
    startY: number;
    lastY: number;
    startH: number;
  } | null>(null);
  const pullerDragRef = useRef<{
    pointerId: number;
    startY: number;
    lastY: number;
    opened: boolean;
  } | null>(null);

  const sheetSnaps = isSettings ? SHEET_SNAPS_SETTINGS : SHEET_SNAPS_CHAT;
  const sheetMinPx = isSettings ? 280 : 360;

  const applySheetSnapCss = useCallback(
    (index: number, snaps: readonly number[] = sheetSnaps) => {
      const el = sheetRef.current;
      if (!el) return;
      const i = Math.max(0, Math.min(snaps.length - 1, index));
      el.style.setProperty("--sheet-h", `${Math.round(snaps[i] * 100)}dvh`);
    },
    [sheetSnaps],
  );

  const bgJobs = useAppStore((s) => s.bgJobs);
  const bgRunningCount = bgJobs.reduce((sum, job) => sum + (job.status === "running" ? 1 : 0), 0);

  const settingsNav = useMemo(() => parseSettingsSearch(search), [search]);
  const [openBranches, setOpenBranches] = useState<Record<string, boolean>>({
    agent: true,
  });
  const [sidebarWidth, setSidebarWidth] = useState(readStoredWidth);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const [railRecentsPos, setRailRecentsPos] = useState<{ x: number; y: number } | null>(null);
  const [railBoardsPos, setRailBoardsPos] = useState<{ x: number; y: number } | null>(null);
  const [railFolderPicker, setRailFolderPicker] = useState<{
    x: number;
    y: number;
    initialKind?: "agent" | "terminal" | "board";
  } | null>(null);
  const [railSettingsMenu, setRailSettingsMenu] = useState<{
    section: SettingsSection;
    x: number;
    y: number;
  } | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchTab, setSearchTab] = useState<SearchDialogTab>("chats");
  const openSearch = useCallback((tab: SearchDialogTab = "chats") => {
    setSearchTab(tab);
    setSearchOpen(true);
  }, []);
  const setLocale = useAppStore((s) => s.setLocale);
  /**
   * Phone toolbar drawer: below 900px the header's icon cluster folds into one
   * ⋯ button — the pills beside a long board name or on a 320px screen used to
   * overlap the title and the agent chip.
   */
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const closeMobileMenu = useCallback(() => setMobileMenuOpen(false), []);
  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileMenuOpen]);

  useEffect(() => {
    if (searchOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = document.activeElement;
      if (
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLSelectElement ||
        (el instanceof HTMLElement && el.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      openSearch("chats");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [searchOpen, openSearch]);
  const railRecentsRef = useRef<HTMLDivElement>(null);
  const railBoardsRef = useRef<HTMLDivElement>(null);
  const railSettingsRef = useRef<HTMLDivElement>(null);

  /**
   * Board whose name is being edited in the header pill (null = none). The
   * board page draws no title row of its own, so the pill carrying the open
   * board's name is the only place the name can be changed while inside it.
   */
  const [renamingBoardId, setRenamingBoardId] = useState<string | null>(null);
  const [boardNameDraft, setBoardNameDraft] = useState("");
  const boardNameRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!renamingBoardId) return;
    boardNameRef.current?.focus();
    boardNameRef.current?.select();
  }, [renamingBoardId]);
  const commitBoardRename = () => {
    const id = renamingBoardId;
    setRenamingBoardId(null);
    const name = boardNameDraft.trim();
    if (id && name) void renameBoard(id, name);
  };

  const railMode = showSidebar && !sidebarOpen && settings.sidebarCollapse === "rail";
  // Bounce the app title whenever the tree (sidebar) collapses or expands.
  const [brandBump, setBrandBump] = useState(false);
  const prevSidebarOpen = useRef(sidebarOpen);
  // The settings nav and the chat/board tree remember their collapse state
  // separately: crossing between them restores the panel's own state. The ref is
  // updated first so a route swap is not mistaken for a user toggle.
  useLayoutEffect(() => {
    prevSidebarOpen.current = setSidebarPanel(isSettings ? "settings" : "tree");
  }, [isSettings, setSidebarPanel]);
  useEffect(() => {
    if (prevSidebarOpen.current === sidebarOpen) return;
    const wasOpen = prevSidebarOpen.current;
    prevSidebarOpen.current = sidebarOpen;
    if (sidebarOpen && !wasOpen) {
      setBrandBump(true);
      const id = window.setTimeout(() => setBrandBump(false), 460);
      requestAnimationFrame(() => applySheetSnapCss(sheetSnapRef.current));
      return () => window.clearTimeout(id);
    }
    if (!sidebarOpen) setBrandBump(false);
    if (sidebarOpen) {
      requestAnimationFrame(() => applySheetSnapCss(sheetSnapRef.current));
    }
  }, [sidebarOpen, applySheetSnapCss]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("sidebar-tree-open", sidebarOpen);
    root.classList.toggle("sidebar-tree-collapsed", !sidebarOpen);
  }, [sidebarOpen]);

  const recentSessions = useMemo(() => {
    const sorted = [...sessions].sort((a, b) =>
      (b.lastMessageAt || b.createdAt).localeCompare(a.lastMessageAt || a.createdAt),
    );
    return sorted.slice(0, 8);
  }, [sessions]);

  const recentCwds = useMemo(
    () => collectRecentCwds(sessions, settings.defaultCwd),
    [sessions, settings.defaultCwd],
  );

  useEffect(() => {
    if (!railRecentsPos) return;
    const onDown = (e: MouseEvent) => {
      if (railRecentsRef.current?.contains(e.target as Node)) return;
      setRailRecentsPos(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setRailRecentsPos(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [railRecentsPos]);

  useEffect(() => {
    if (!railBoardsPos) return;
    const onDown = (e: MouseEvent) => {
      if (railBoardsRef.current?.contains(e.target as Node)) return;
      setRailBoardsPos(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setRailBoardsPos(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [railBoardsPos]);

  useEffect(() => {
    if (!railSettingsMenu) return;
    const onDown = (e: MouseEvent) => {
      if (railSettingsRef.current?.contains(e.target as Node)) return;
      setRailSettingsMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setRailSettingsMenu(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [railSettingsMenu]);

  const openRailRecents = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setRailFolderPicker(null);
    setRailBoardsPos(null);
    setRailRecentsPos({
      x: Math.min(rect.right + 8, window.innerWidth - 300),
      y: Math.min(rect.top, window.innerHeight - 360),
    });
  };

  /** Board picker in the rail: choose an open board, or create a new one. */
  const openRailBoards = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setRailRecentsPos(null);
    setRailFolderPicker(null);
    setRailBoardsPos({
      x: Math.min(rect.right + 8, window.innerWidth - 300),
      y: Math.min(rect.top, window.innerHeight - 360),
    });
  };

  /** "New board" from the rail's board menu: reuse the session picker on its board tab. */
  const openRailNewBoard = (e: ReactMouseEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setRailBoardsPos(null);
    setRailRecentsPos(null);
    setRailFolderPicker({ x: rect.right + 8, y: rect.top, initialKind: "board" });
  };

  const openRailSettings = (
    e: ReactMouseEvent<HTMLButtonElement>,
    section: SettingsSection,
  ) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setRailRecentsPos(null);
    setRailBoardsPos(null);
    setRailFolderPicker(null);
    setRailSettingsMenu({
      section,
      x: Math.min(rect.right + 8, window.innerWidth - 300),
      y: Math.min(rect.top, window.innerHeight - 420),
    });
  };

  const openRailNewChat = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setRailRecentsPos(null);
    setRailBoardsPos(null);
    setRailFolderPicker({ x: rect.right + 8, y: rect.top });
  };

  useEffect(() => {
    localStorage.setItem(SIDEBAR_WIDTH_KEY, String(sidebarWidth));
  }, [sidebarWidth]);

  const onSplitterDown = useCallback(
    (e: ReactPointerEvent) => {
      if (window.innerWidth < 900) return;
      e.preventDefault();
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      dragRef.current = { startX: e.clientX, startWidth: sidebarWidth };
      setDragging(true);
    },
    [sidebarWidth],
  );

  const onSplitterDoubleClick = useCallback(() => {
    if (window.innerWidth < 900) return;
    setSidebarOpen(!sidebarOpen);
  }, [sidebarOpen, setSidebarOpen]);

  const sheetDismissingRef = useRef(false);
  const ignoreSheetDismissUntilRef = useRef(0);

  const openSheetAt = useCallback(
    (snapIndex: number) => {
      ignoreSheetDismissUntilRef.current = Date.now() + 500;
      sheetSnapRef.current = snapIndex;
      sheetDismissingRef.current = false;
      setSidebarOpen(true);
      requestAnimationFrame(() => applySheetSnapCss(snapIndex));
    },
    [setSidebarOpen, applySheetSnapCss],
  );

  /** Mobile: slide the sheet off-screen, then unmount. Desktop: instant close. */
  const dismissSheet = useCallback(() => {
    // A sheet that is already down has nothing to slide away. Dismissing it
    // anyway arms the whole ritual — the closing flag, the transition and its
    // 480 ms timer — on a closed element, and that leftover fires on whatever
    // the NEXT tap opens: the sheet came up and went back down ~100 ms later,
    // so the first tap on the puller read as dead and only a second one worked.
    if (!sidebarOpen) return;
    if (window.innerWidth >= 900) {
      setSidebarOpen(false);
      return;
    }
    const el = sheetRef.current;
    if (!el) {
      setSidebarOpen(false);
      return;
    }
    if (sheetDismissingRef.current) return;
    sheetDismissingRef.current = true;
    delete el.dataset.dragging;
    delete el.dataset.undersize;
    el.dataset.closing = "true";
    const h = el.getBoundingClientRect().height;
    el.style.height = `${h}px`;
    el.style.maxHeight = "none";
    el.style.transform = "translateY(0)";
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        el.style.transform = "translateY(110%)";
      });
    });
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      el.removeEventListener("transitionend", onEnd);
      sheetDismissingRef.current = false;
      delete el.dataset.closing;
      el.style.height = "";
      el.style.maxHeight = "";
      el.style.transform = "";
      setSidebarOpen(false);
    };
    const onEnd = (ev: TransitionEvent) => {
      if (ev.target !== el || ev.propertyName !== "transform") return;
      finish();
    };
    el.addEventListener("transitionend", onEnd);
    window.setTimeout(finish, 480);
  }, [setSidebarOpen, sidebarOpen]);

  const snapSheetHeight = useCallback(
    (heightPx: number) => {
      const vh = window.innerHeight || 1;
      const minH = Math.max(sheetMinPx, vh * sheetSnaps[0] * 0.9);
      if (heightPx < minH) {
        dismissSheet();
        return;
      }
      const frac = heightPx / vh;
      let best = 0;
      let bestDist = Infinity;
      for (let i = 0; i < sheetSnaps.length; i++) {
        const d = Math.abs(sheetSnaps[i] - frac);
        if (d < bestDist) {
          bestDist = d;
          best = i;
        }
      }
      sheetSnapRef.current = best;
      applySheetSnapCss(best);
    },
    [dismissSheet, applySheetSnapCss, sheetSnaps, sheetMinPx],
  );

  const applyLiveSheetHeight = useCallback(
    (heightPx: number) => {
      const el = sheetRef.current;
      if (!el) return false;
      const maxH = window.innerHeight * sheetSnaps[sheetSnaps.length - 1];
      const next = Math.min(maxH, Math.max(48, heightPx));
      el.style.height = `${next}px`;
      el.style.maxHeight = "none";
      el.style.transform = "translateY(0)";
      if (next < sheetMinPx) el.dataset.undersize = "true";
      else delete el.dataset.undersize;
      return true;
    },
    [sheetSnaps, sheetMinPx],
  );

  const onSheetPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      if (window.innerWidth >= 900 || !sidebarOpen) return;
      const target = e.target as HTMLElement;
      if (!target.closest(`.${styles.sheetGrabber}`)) return;
      const el = sheetRef.current;
      if (!el) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      sheetDragRef.current = {
        startY: e.clientY,
        lastY: e.clientY,
        startH: el.getBoundingClientRect().height,
      };
      el.dataset.dragging = "true";
    },
    [sidebarOpen],
  );

  const onSheetPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      const drag = sheetDragRef.current;
      if (!drag) return;
      drag.lastY = e.clientY;
      if (sheetDragRaf.current) return;
      sheetDragRaf.current = requestAnimationFrame(() => {
        sheetDragRaf.current = 0;
        const d = sheetDragRef.current;
        if (!d) return;
        applyLiveSheetHeight(d.startH + (d.startY - d.lastY));
      });
    },
    [applyLiveSheetHeight],
  );

  const onSheetPointerUp = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      const drag = sheetDragRef.current;
      const el = sheetRef.current;
      sheetDragRef.current = null;
      if (sheetDragRaf.current) {
        cancelAnimationFrame(sheetDragRaf.current);
        sheetDragRaf.current = 0;
      }
      if (el) {
        delete el.dataset.dragging;
        delete el.dataset.undersize;
      }
      if (!drag || !el) return;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // already released
      }
      const height = el.getBoundingClientRect().height;
      const minH = Math.max(sheetMinPx, (window.innerHeight || 1) * sheetSnaps[0] * 0.9);
      if (height < minH) {
        snapSheetHeight(height);
        return;
      }
      el.style.height = "";
      el.style.maxHeight = "";
      el.style.transform = "";
      snapSheetHeight(height);
    },
    [snapSheetHeight, sheetMinPx, sheetSnaps],
  );

  const onPullerPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>) => {
      if (window.innerWidth >= 900) return;
      // Keep this button in the DOM for the whole gesture. Unmounting it
      // (or setting pointer-events: none) fires pointercancel and the user
      // has to press again to keep dragging.
      setPullerHeld(true);
      const pointerId = e.pointerId;
      const startY = e.clientY;
      const drag = {
        pointerId,
        startY,
        lastY: startY,
        opened: false,
      };
      pullerDragRef.current = drag;

      const paintFromFinger = (clientY: number) => {
        const pulled = window.innerHeight - clientY;
        const painted = applyLiveSheetHeight(pulled);
        if (painted) {
          const el = sheetRef.current;
          if (el) el.dataset.dragging = "true";
        }
        return painted;
      };

      const onMove = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        drag.lastY = ev.clientY;
        const up = drag.startY - ev.clientY;
        if (!drag.opened && up > 8) {
          drag.opened = true;
          ignoreSheetDismissUntilRef.current = Date.now() + 500;
          sheetSnapRef.current = 0;
          setSidebarOpen(true);
        }
        if (!drag.opened) return;
        if (sheetDragRaf.current) return;
        sheetDragRaf.current = requestAnimationFrame(() => {
          sheetDragRaf.current = 0;
          if (!pullerDragRef.current) return;
          if (!paintFromFinger(ev.clientY)) {
            requestAnimationFrame(() => paintFromFinger(ev.clientY));
          }
        });
      };

      const stopListen = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onEnd);
        window.removeEventListener("pointercancel", onEnd);
      };

      let ended = false;
      const onEnd = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId || ended) return;
        if (ev.type === "pointercancel" && drag.opened) {
          // Keep waiting for pointerup; cancel here used to abort the drag.
          return;
        }
        ended = true;
        stopListen();
        setPullerHeld(false);
        const d = pullerDragRef.current;
        pullerDragRef.current = null;
        if (sheetDragRaf.current) {
          cancelAnimationFrame(sheetDragRaf.current);
          sheetDragRaf.current = 0;
        }
        if (!d) return;
        if (!d.opened) {
          if (ev.type === "pointercancel") return;
          openSheetAt(isSettings ? 1 : 2);
          return;
        }
        const finish = () => {
          const el = sheetRef.current;
          if (!el) return;
          delete el.dataset.dragging;
          delete el.dataset.undersize;
          const height = el.getBoundingClientRect().height;
          const minH = Math.max(sheetMinPx, (window.innerHeight || 1) * sheetSnaps[0] * 0.9);
          if (height < minH) {
            snapSheetHeight(height);
            return;
          }
          el.style.height = "";
          el.style.maxHeight = "";
          el.style.transform = "";
          snapSheetHeight(height);
        };
        if (sheetRef.current) finish();
        else requestAnimationFrame(finish);
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onEnd);
      window.addEventListener("pointercancel", onEnd);
    },
    [setSidebarOpen, applyLiveSheetHeight, openSheetAt, snapSheetHeight, isSettings, sheetMinPx, sheetSnaps],
  );

  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const next = drag.startWidth + (e.clientX - drag.startX);
      if (next < SIDEBAR_COLLAPSE_AT) {
        setSidebarOpen(false);
        return;
      }
      if (!sidebarOpen) setSidebarOpen(true);
      const viewportMax = Math.max(SIDEBAR_MIN, window.innerWidth - SIDEBAR_VIEWPORT_MARGIN);
      setSidebarWidth(Math.min(SIDEBAR_MAX, viewportMax, Math.max(SIDEBAR_MIN, next)));
    };
    const onUp = () => {
      dragRef.current = null;
      setDragging(false);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [dragging, sidebarOpen, setSidebarOpen]);

  // MCP servers actually handed to the agent (enabled + HTTP URL or stdio command).
  // acpio's own servers ride the same switches and come first, like in Settings.
  const enabledMcpServers = useMemo(
    () => [...builtinMcpServers(settings), ...(settings.mcpServers ?? [])].filter(isMcpServerAttached),
    [settings],
  );

  // Live MCP server status (probed by the server), shown as dots in the tooltip.
  const [mcpStatus, setMcpStatus] = useState<Record<string, boolean>>({});
  const mcpStatusSeq = useRef(0);
  const [pullerHeld, setPullerHeld] = useState(false);
  useEffect(() => {
    if (!agentTipOpen) return;
    const seq = ++mcpStatusSeq.current;
    api
      .mcpStatus()
      .then((s) => {
        if (seq === mcpStatusSeq.current) setMcpStatus(s);
      })
      .catch(() => {
        // offline server or transient failure — keep previous dots
      });
  }, [agentTipOpen, enabledMcpServers]);

  /**
   * The last page that was not settings. Leaving settings ("back") returns
   * there — a board opened before settings must not collapse into one of its
   * chats just because /chat resolves to the active session.
   */
  const lastNonSettingsRouteRef = useRef<string | null>(null);
  useEffect(() => {
    if (pathname.startsWith("/settings")) return;
    lastNonSettingsRouteRef.current = pathname + search;
  }, [pathname, search]);

  const goChat = useCallback(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    if (window.innerWidth < 900) dismissSheet();
    const fromSettings = pathname.startsWith("/settings");
    if (fromSettings && lastNonSettingsRouteRef.current) {
      navigate(lastNonSettingsRouteRef.current);
      return;
    }
    if (litBoard) {
      // Already the board's own page: it stays, and no history entry is pushed
      // for a trip that ends where it began.
      if (openBoard?.id !== litBoard.id) navigate(`/board/${litBoard.id}`);
      return;
    }
    navigate("/chat");
  }, [navigate, dismissSheet, pathname, litBoard, openBoard?.id]);

  const goSettings = (section: SettingsSection, leaf?: SettingsLeaf) => {
    navigate(settingsPath(section, leaf ?? defaultLeafFor(section)));
    setOpenBranches((prev) => ({ ...prev, [section]: true }));
    if (window.innerWidth < 900) dismissSheet();
  };

  /**
   * The page the tasks view was opened from. Its back control — the page's own
   * button and the toolbar toggle that closes it — returns there, so the tasks
   * are a place one can step into and out of from wherever one was.
   */
  const lastNonTasksRouteRef = useRef<string | null>(null);
  useEffect(() => {
    if (pathname.startsWith("/tasks")) return;
    lastNonTasksRouteRef.current = pathname + search;
  }, [pathname, search]);

  const leaveTasks = useCallback(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    if (window.innerWidth < 900) dismissSheet();
    // The tracked route is the entry right before /tasks: step back through the
    // history instead of pushing the same page twice. Opened straight from a
    // link (nothing tracked yet), the chat is the honest destination.
    if (lastNonTasksRouteRef.current) navigate(-1);
    else navigate("/chat");
  }, [navigate, dismissSheet]);

  /** The toolbar's tasks button: it opens the page, and closes it on a repeat click. */
  const goTasks = () => {
    if (pathname.startsWith("/tasks")) leaveTasks();
    else navigate("/tasks");
  };

  const shellStyle = (
    showSidebar
      ? {
          ["--sidebar-width"]: sidebarOpen ? `${sidebarWidth}px` : "0px",
        }
      : undefined
  ) as CSSProperties | undefined;

  /**
   * The pill that names the app: the name is one press onto the chat, and the
   * version beside it is the update notice's own — `version` says which of the
   * two pills on screen carries it (only one of them is ever in view).
   */
  const renderBrandButton = (opts?: { bump?: boolean; version?: boolean }) => {
    /** The trip the press makes, named: on the board page the press stays put,
     *  so the hint names the page instead of promising a move. */
    const hint = openBoard
      ? openBoard.name
      : litBoard
        ? t("common.backToBoard", { name: litBoard.name })
        : t("common.goToChat");
    return (
      <span
        className={`${styles.headerBrand}${opts?.bump && brandBump ? ` ${styles.brandBump}` : ""}`}
      >
        <button
          type="button"
          className={styles.brandGo}
          onClick={goChat}
          title={hint}
          aria-label={`Acpio ${BUILD_INFO.released}`}
        >
          <span className={styles.brandLetters} aria-hidden>
            {"Acpio".split("").map((ch, i) => (
              <span
                key={`${ch}-${i}`}
                className={`${styles.brandFlip}${i < 3 ? ` ${styles.brandMark}` : ""}`}
              >
                {ch}
              </span>
            ))}
          </span>
        </button>
        {opts?.version === false ? (
          <span className={styles.brandVersion} aria-hidden>
            {BUILD_INFO.released}
          </span>
        ) : (
          <AppUpdateNotice />
        )}
      </span>
    );
  };

  /** Settings search field: lives inside the tree top row, between the
   *  back-to-chat button and the collapse button. */
  const settingsSearchField = (
    <div className={styles.settingsSearch}>
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
        <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="1.8" />
        <path
          d="M16 16l4.5 4.5"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>
      <input
        type="search"
        value={settingsQuery}
        onChange={(e) => setSettingsQuery(e.target.value)}
        placeholder={t("settings.searchPlaceholder")}
        aria-label={t("settings.searchPlaceholder")}
      />
      {settingsQuery ? (
        <button
          type="button"
          className={styles.settingsSearchClear}
          aria-label={t("settings.searchClear")}
          title={t("settings.searchClear")}
          onClick={() => setSettingsQuery("")}
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden>
            <path
              d="M6 6l12 12M18 6L6 18"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
        </button>
      ) : null}
    </div>
  );

  return (
    <div
      className={`${styles.shell} ${showSidebar ? styles.withSidebar : styles.fullBleed} ${
        showSidebar && !sidebarOpen ? styles.sidebarCollapsed : ""
      } ${
        showSidebar && !sidebarOpen ? styles.shellDock : ""
      } ${railMode ? styles.railCollapsed : ""} ${dragging ? styles.resizing : ""}`}
      style={shellStyle}
    >
      {showSidebar && (
        <aside
          ref={sheetRef}
          className={`${styles.sidebar} ${sidebarOpen ? styles.open : ""} ${
            treeRoute ? styles.treeBrand : ""
          }`}
          role={sidebarOpen ? "dialog" : undefined}
          aria-modal={sidebarOpen ? true : undefined}
          aria-label={isSettings ? t("common.settingsSections") : t("common.openTree")}
          onPointerDown={onSheetPointerDown}
          onPointerMove={onSheetPointerMove}
          onPointerUp={onSheetPointerUp}
          onPointerCancel={onSheetPointerUp}
        >
          <div className={styles.sheetGrabber} aria-hidden />
          <div className={styles.brandRow}>
            {isSettings ? (
              <button type="button" className={styles.backBtn} onClick={goChat}>
                {t("common.backToChat")}
              </button>
            ) : (
              <span className={styles.sidebarBrand}>
                {renderBrandButton({ version: brandInTree })}
              </span>
            )}
            <span className={styles.sheetTitle}>
              {isSettings ? t("common.openSettingsSheet") : t("common.openChatsSheet")}
            </span>
            <button
              type="button"
              className={styles.collapseBtn}
              aria-label={t("common.collapseTree")}
              title={t("common.collapseTree")}
              onClick={dismissSheet}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
                <rect
                  x="3.5"
                  y="4.5"
                  width="17"
                  height="15"
                  rx="3"
                  stroke="currentColor"
                  strokeWidth="1.7"
                />
                <path d="M9.5 4.5v15" stroke="currentColor" strokeWidth="1.7" />
                <path
                  d="M14.2 9.2 11.5 12l2.7 2.8"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
            <button
              type="button"
              className={styles.sheetDone}
              aria-label={t("common.collapseTree")}
              title={t("common.collapseTree")}
              onClick={dismissSheet}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path
                  d="M6 6l12 12M18 6L6 18"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          </div>

          {treeRoute && (
            <ChatSidebar onOpenSearch={() => openSearch("chats")} />
          )}

          {isSettings && (
            <div className={styles.settingsSearchWrap}>
              {settingsSearchField}
              {settingsQuery.trim() ? (
                <p
                  className={`${styles.settingsSearchStatus}${
                    settingsTreeView.matches === 0 ? ` ${styles.settingsSearchStatusEmpty}` : ""
                  }`}
                >
                  {settingsTreeView.matches > 0
                    ? t("settings.searchResults", { count: settingsTreeView.matches })
                    : t("settings.searchNoResults")}
                </p>
              ) : null}
            </div>
          )}

          {isSettings && (
            <nav className={styles.settingsTree} aria-label={t("common.settingsSections")}>
              {settingsTreeView.branches.map((branch) => {
                const open =
                  settingsQuery.trim() || (openBranches[branch.id] ?? true);
                const activeBranch = settingsNav.section === branch.id;
                const hasChildren = branch.children.length > 0;

                return (
                  <div key={branch.id} className={styles.settingsBranch}>
                    <button
                      type="button"
                      className={`${styles.settingsItem} ${
                        activeBranch && !hasChildren ? styles.settingsItemActive : ""
                      } ${activeBranch && hasChildren ? styles.settingsItemParent : ""}`}
                      onClick={() => {
                        if (hasChildren) {
                          const switching = settingsNav.section !== branch.id;
                          setOpenBranches((prev) => ({
                            ...prev,
                            [branch.id]: switching ? true : !(prev[branch.id] ?? true),
                          }));
                          if (switching) goSettings(branch.id, defaultLeafFor(branch.id));
                        } else {
                          goSettings(branch.id);
                        }
                      }}
                    >
                      {!hasChildren && (
                        // No pages to fold out, but the label still lines up
                        // with the sections around it: an empty chevron slot.
                        <span className={styles.settingsChevron} aria-hidden />
                      )}
                      {hasChildren && (
                        <span className={styles.settingsChevron} aria-hidden>
                          {open ? (
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none">
                              <path
                                d="M6 9l6 6 6-6"
                                stroke="currentColor"
                                strokeWidth="2.2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </svg>
                          ) : (
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none">
                              <path
                                d="M9 6l6 6-6 6"
                                stroke="currentColor"
                                strokeWidth="2.2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </svg>
                          )}
                        </span>
                      )}
                      <span className={styles.settingsItemLabel}>
                        {settingsQuery.trim()
                          ? highlightText(branch.label, settingsQuery)
                          : branch.label}
                      </span>
                    </button>
                    {hasChildren && open && (
                      <div className={styles.settingsLeaves}>
                        {branch.children.map((leaf) => {
                          const active =
                            settingsNav.section === branch.id && settingsNav.leaf === leaf.id;
                          return (
                            <button
                              key={leaf.id}
                              type="button"
                              className={`${styles.settingsLeaf} ${
                                active ? styles.settingsItemActive : ""
                              }`}
                              onClick={() => goSettings(branch.id, leaf.id)}
                            >
                              {settingsQuery.trim()
                                ? highlightText(leaf.label, settingsQuery)
                                : leaf.label}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </nav>
          )}
        </aside>
      )}

      {railMode && (
        <div className={styles.rail} role="toolbar" aria-label={t("common.sidebarRail")}>
          <button
            type="button"
            className={styles.railBtn}
            title={t(isSettings ? "common.openTree" : "common.railChats")}
            aria-label={t(isSettings ? "common.openTree" : "common.railChats")}
            onClick={() => {
              setRailRecentsPos(null);
              setRailBoardsPos(null);
              setRailFolderPicker(null);
              setSidebarOpen(true);
            }}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
              <rect
                x="3.5"
                y="4.5"
                width="17"
                height="15"
                rx="3"
                stroke="currentColor"
                strokeWidth="1.7"
              />
              <path d="M14.5 4.5v15" stroke="currentColor" strokeWidth="1.7" />
              <path
                d="M9.8 9.2 12.5 12l-2.7 2.8"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
          {isSettings ? (
            settingsTree.map((branch) => {
              const active = settingsNav.section === branch.id;
              return (
                <button
                  key={branch.id}
                  type="button"
                  className={`${styles.railBtn}${active ? ` ${styles.railBtnActive}` : ""}`}
                  title={branch.label}
                  aria-label={branch.label}
                  aria-expanded={railSettingsMenu?.section === branch.id}
                  onClick={(e) =>
                    // A section without pages has nothing to list: its rail
                    // button opens the page itself.
                    branch.children.length > 0
                      ? openRailSettings(e, branch.id)
                      : goSettings(branch.id)
                  }
                >
                  {branch.id === "agent" ? (
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
                      <path
                        d="M12 3.2v2.8"
                        stroke="currentColor"
                        strokeWidth="1.7"
                        strokeLinecap="round"
                      />
                      <rect
                        x="4.5"
                        y="6.5"
                        width="15"
                        height="11.5"
                        rx="3"
                        stroke="currentColor"
                        strokeWidth="1.7"
                      />
                      <circle cx="9.5" cy="12" r="1.3" fill="currentColor" />
                      <circle cx="14.5" cy="12" r="1.3" fill="currentColor" />
                      <path
                        d="M9.5 15.5h5"
                        stroke="currentColor"
                        strokeWidth="1.7"
                        strokeLinecap="round"
                      />
                    </svg>
                  ) : branch.id === "builtin" ? (
                    // The in-process agent: a chip, against the robot that spawns
                    // a harness.
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
                      <rect
                        x="7"
                        y="7"
                        width="10"
                        height="10"
                        rx="2.5"
                        stroke="currentColor"
                        strokeWidth="1.7"
                      />
                      <path
                        d="M10 3.5v3.5M14 3.5v3.5M10 17v3.5M14 17v3.5M3.5 10H7M3.5 14H7M17 10h3.5M17 14h3.5"
                        stroke="currentColor"
                        strokeWidth="1.7"
                        strokeLinecap="round"
                      />
                    </svg>
                  ) : branch.id === "about" ? (
                    // The app itself: an "i" in a circle.
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
                      <circle
                        cx="12"
                        cy="12"
                        r="8.5"
                        stroke="currentColor"
                        strokeWidth="1.7"
                      />
                      <path
                        d="M12 10.6v6"
                        stroke="currentColor"
                        strokeWidth="1.7"
                        strokeLinecap="round"
                      />
                      <circle cx="12" cy="7.6" r="1.1" fill="currentColor" />
                    </svg>
                  ) : (
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
                      <rect
                        x="2.8"
                        y="4.5"
                        width="18.4"
                        height="12.5"
                        rx="2.5"
                        stroke="currentColor"
                        strokeWidth="1.7"
                      />
                      <path
                        d="M9.5 21h5M12 17v4"
                        stroke="currentColor"
                        strokeWidth="1.7"
                        strokeLinecap="round"
                      />
                    </svg>
                  )}
                </button>
              );
            })
          ) : (
            <>
              <button
                type="button"
                className={`${styles.railBtn}${
                  activeRailBoardId ? ` ${styles.railBtnActive}` : ""
                }`}
                title={t("common.railBoards")}
                aria-label={t("common.railBoards")}
                aria-expanded={railBoardsPos != null}
                onClick={openRailBoards}
              >
                <svg width="20" height="20" viewBox="0 0 24 20" fill="none" aria-hidden>
                  <rect
                    x="3"
                    y="3"
                    width="4.4"
                    height="14"
                    rx="1.2"
                    stroke="currentColor"
                    strokeWidth="1.6"
                  />
                  <rect
                    x="9.8"
                    y="3"
                    width="4.4"
                    height="9.5"
                    rx="1.2"
                    stroke="currentColor"
                    strokeWidth="1.6"
                  />
                  <rect
                    x="16.6"
                    y="3"
                    width="4.4"
                    height="12"
                    rx="1.2"
                    stroke="currentColor"
                    strokeWidth="1.6"
                  />
                </svg>
              </button>
              <button
                type="button"
                className={styles.railBtn}
                title={t("common.newChat")}
                aria-label={t("common.newChat")}
                onClick={openRailNewChat}
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
                  <path
                    d="M5.5 4.8h9.2A3.3 3.3 0 0 1 18 8.1v5.2a3.3 3.3 0 0 1-3.3 3.3H10l-3.4 2.6v-2.6H5.5A3.3 3.3 0 0 1 2.2 13.3V8.1A3.3 3.3 0 0 1 5.5 4.8Z"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M16.8 3.2 17.5 5.2 19.5 5.9 17.5 6.6 16.8 8.6 16.1 6.6 14.1 5.9 16.1 5.2 16.8 3.2Z"
                    fill="currentColor"
                  />
                </svg>
              </button>
              <button
                type="button"
                className={styles.railBtn}
                title={t("common.railRecents")}
                aria-label={t("common.railRecents")}
                onClick={openRailRecents}
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
                  <circle cx="12" cy="12" r="8.2" stroke="currentColor" strokeWidth="1.7" />
                  <path
                    d="M12 7.4V12l3 2"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
              {settings.chatSearchPlacement !== "header" ? (
                <button
                  type="button"
                  className={styles.railBtn}
                  title={t("chat.searchDialogTitle")}
                  aria-label={t("chat.searchDialogTitle")}
                  onClick={() => openSearch("chats")}
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
                    <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="1.7" />
                    <path
                      d="M16 16l4.5 4.5"
                      stroke="currentColor"
                      strokeWidth="1.7"
                      strokeLinecap="round"
                    />
                  </svg>
                </button>
              ) : null}
            </>
          )}
          <div className={styles.railSpacer} />

          {railRecentsPos &&
            createPortal(
              <div
                ref={railRecentsRef}
                className={styles.railMenu}
                style={{ left: railRecentsPos.x, top: railRecentsPos.y }}
                role="menu"
                aria-label={t("common.railRecents")}
              >
                <div className={styles.railMenuHead}>{t("common.railRecents")}</div>
                {recentSessions.length === 0 ? (
                  <p className={styles.railMenuEmpty}>{t("common.railNoRecents")}</p>
                ) : (
                  recentSessions.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      role="menuitem"
                      className={styles.railMenuItem}
                      onClick={() => {
                        setRailRecentsPos(null);
                        void selectSession(s.id);
                        navigate("/chat");
                      }}
                    >
                      <span className={styles.railMenuItemText}>
                        {sessionTreeDisplayTitle(s.title, s.provider, t("common.newChat"))}
                      </span>
                    </button>
                  ))
                )}
              </div>,
              document.body,
            )}

          {railBoardsPos &&
            createPortal(
              <div
                ref={railBoardsRef}
                className={styles.railMenu}
                style={{ left: railBoardsPos.x, top: railBoardsPos.y }}
                role="menu"
                aria-label={t("common.railBoards")}
              >
                <div className={styles.railMenuHead}>{t("common.railBoards")}</div>
                <div className={styles.railMenuList}>
                  {boards.length === 0 ? (
                    <p className={styles.railMenuEmpty}>{t("common.railNoBoards")}</p>
                  ) : (
                    [...boards]
                      .sort((a, b) => a.sortOrder - b.sortOrder)
                      .map((b) => {
                        const active = activeRailBoardId === b.id;
                        return (
                          <button
                            key={b.id}
                            type="button"
                            role="menuitem"
                            className={`${styles.railMenuItem}${
                              active ? ` ${styles.railMenuItemActive}` : ""
                            }`}
                            onClick={() => {
                              setRailBoardsPos(null);
                              navigate(`/board/${b.id}`);
                            }}
                          >
                            <span className={styles.railMenuItemText}>{b.name}</span>
                            {active ? (
                              <svg
                                width="14"
                                height="14"
                                viewBox="0 0 24 24"
                                fill="none"
                                aria-hidden
                                className={styles.railMenuItemCheck}
                              >
                                <path
                                  d="M5 12.5l4.5 4.5L19 7.5"
                                  stroke="currentColor"
                                  strokeWidth="2.2"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                />
                              </svg>
                            ) : null}
                          </button>
                        );
                      })
                  )}
                </div>
                <button
                  type="button"
                  role="menuitem"
                  className={`${styles.railMenuItem} ${styles.railMenuAction}`}
                  onClick={openRailNewBoard}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
                    <path
                      d="M12 5v14M5 12h14"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                    />
                  </svg>
                  <span className={styles.railMenuItemText}>{t("chat.newBoard")}</span>
                </button>
              </div>,
              document.body,
            )}

          {railSettingsMenu && (
            (() => {
              const branch = settingsTree.find((b) => b.id === railSettingsMenu.section);
              if (!branch) return null;
              return createPortal(
                <div
                  ref={railSettingsRef}
                  className={styles.railMenu}
                  style={{ left: railSettingsMenu.x, top: railSettingsMenu.y }}
                  role="menu"
                  aria-label={branch.label}
                >
                  <div className={styles.railMenuHead}>{branch.label}</div>
                  {branch.children.map((leaf) => {
                    const active =
                      settingsNav.section === branch.id && settingsNav.leaf === leaf.id;
                    return (
                      <button
                        key={leaf.id}
                        type="button"
                        role="menuitem"
                        className={`${styles.railMenuItem}${
                          active ? ` ${styles.railMenuItemActive}` : ""
                        }`}
                        onClick={() => {
                          setRailSettingsMenu(null);
                          goSettings(branch.id, leaf.id);
                        }}
                      >
                        <span className={styles.railMenuItemText}>{leaf.label}</span>
                        {active ? (
                          <svg
                            width="14"
                            height="14"
                            viewBox="0 0 24 24"
                            fill="none"
                            aria-hidden
                            className={styles.railMenuItemCheck}
                          >
                            <path
                              d="M5 12.5l4.5 4.5L19 7.5"
                              stroke="currentColor"
                              strokeWidth="2.2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        ) : null}
                      </button>
                    );
                  })}
                </div>,
                document.body,
              );
            })()
          )}
        </div>
      )}

      {railFolderPicker && (
        <CreateSessionFolderPicker
          x={railFolderPicker.x}
          y={railFolderPicker.y}
          defaultCwd={settings.defaultCwd ?? ""}
          dialogStartPath={settings.defaultCwd ?? ""}
          recentCwds={recentCwds}
          agents={harnessIds.map((id) => ({
            id,
            label: harnessLabel(id, adapters),
            online: isAgentUsable(agentAvailability, adapters, id),
          }))}
          preferredProvider={settings.defaultProvider}
          initialKind={railFolderPicker.initialKind}
          onClose={() => setRailFolderPicker(null)}
          onCreateBoard={async (name) => {
            const board = await createBoard(name);
            setRailFolderPicker(null);
            if (board) navigate(`/board/${board.id}`);
          }}
          onConfirm={async (cwd, provider) => {
            setRailFolderPicker(null);
            try {
              await createSession(cwd, provider);
              navigate("/chat");
            } catch (err) {
              showToast(
                err instanceof Error && err.message === "noAgentsOnline"
                  ? t("common.noAgentsOnline")
                  : err instanceof Error
                    ? err.message
                    : String(err),
                { tone: "danger" },
              );
            }
          }}
          onOpenExisting={async (row) => {
            setRailFolderPicker(null);
            try {
              await importHarnessSession({
                provider: row.provider,
                acpSessionId: row.acpSessionId,
                cwd: row.cwd,
                title: row.title,
              });
              navigate("/chat");
            } catch (err) {
              showToast(
                err instanceof Error && err.message === "alreadyInTree"
                  ? t("chat.alreadyInTree")
                  : err instanceof Error
                    ? err.message
                    : String(err),
                { tone: "danger" },
              );
            }
          }}
        />
      )}

      {showSidebar && sidebarOpen && (
        <div
          className={styles.splitter}
          onPointerDown={onSplitterDown}
          onDoubleClick={onSplitterDoubleClick}
          role="separator"
          aria-orientation="vertical"
          aria-label={t("common.resizeTree")}
          aria-valuenow={sidebarWidth}
          aria-valuemin={0}
          aria-valuemax={SIDEBAR_MAX}
          title={t("common.resizeTreeHint")}
        />
      )}

      {showSidebar && sidebarOpen && (
        <button
          type="button"
          className={styles.backdrop}
          aria-label={t("common.closeMenu")}
          onClick={() => {
            if (Date.now() < ignoreSheetDismissUntilRef.current) return;
            dismissSheet();
          }}
        />
      )}

      <div className={styles.main}>
        <header className={styles.header}>
          {/* Desktop: header burger. Mobile: bottom sheet puller. */}
          {showSidebar ? (
            <button
              type="button"
              className={`${styles.iconBtn} ${styles.headerTreeBtn}${sidebarOpen ? ` ${styles.iconBtnGhost} ${styles.iconBtnOpen}` : ""}${isSettings ? ` ${styles.iconBtnSettings}` : ""}`}
              aria-label={t("common.openTree")}
              title={t("common.openTree")}
              aria-expanded={sidebarOpen}
              onClick={() => setSidebarOpen(!sidebarOpen)}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path
                  d="M4 7h16M4 12h16M4 17h16"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          ) : null}
          <span className={styles.headerBrandSlot}>
            {isSettings ? (
              <button
                type="button"
                className={styles.headerBackToChat}
                onClick={goChat}
                title={t("common.goToChat")}
                aria-label={t("common.backToChat")}
              >
                <span className={styles.headerBackToChatIcon} aria-hidden>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
                    <path
                      d="M14.2 5.8 8.5 12l5.7 6.2"
                      stroke="currentColor"
                      strokeWidth="2.15"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </span>
                <span className={styles.headerBackToChatLabel}>{t("common.navChat")}</span>
              </button>
            ) : null}
            <span
              className={
                isSettings
                  ? styles.headerBrandHideOnMobile
                  : backToBoard || openBoard
                    // The chip replaces the brand on phones — there the open
                    // board's name is the page identity. On desktop the wrap
                    // still hands the header brand over to the open tree.
                    ? `${styles.headerBrandWrap} ${styles.headerBrandHideOnMobile}`
                    : styles.headerBrandWrap
              }
            >
              {renderBrandButton({ bump: true, version: !brandInTree })}
            </span>
            {backToBoard ? (
              <button
                type="button"
                className={styles.headerBackToBoard}
                onClick={() => navigate(`/board/${backToBoard.id}`)}
                title={t("common.backToBoard", { name: backToBoard.name })}
                aria-label={t("common.backToBoard", { name: backToBoard.name })}
              >
                <span className={styles.headerBackToChatIcon} aria-hidden>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
                    <path
                      d="M14.2 5.8 8.5 12l5.7 6.2"
                      stroke="currentColor"
                      strokeWidth="2.15"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </span>
                <span className={styles.headerBackToChatLabel}>{backToBoard.name}</span>
              </button>
            ) : null}
          </span>
          {openBoard ? (
            // The board's title row: one top bar for the whole view, so the
            // board's name sits where a chat's context would. The name is also
            // the board's rename control — the page itself draws no title row
            // to hang one on.
            <div
              className={`${styles.headerChatCtx} ${styles.headerCtxBoard}`}
              title={openBoard.name}
            >
              {renamingBoardId === openBoard.id ? (
                <input
                  ref={boardNameRef}
                  className={styles.renameInputInline}
                  value={boardNameDraft}
                  aria-label={t("chat.boardRename")}
                  onChange={(e) => setBoardNameDraft(e.target.value)}
                  onBlur={commitBoardRename}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") commitBoardRename();
                    if (e.key === "Escape") setRenamingBoardId(null);
                  }}
                />
              ) : (
                <button
                  type="button"
                  className={styles.headerBoardTitle}
                  title={t("chat.boardRename")}
                  aria-label={t("chat.boardRename")}
                  onClick={() => {
                    setBoardNameDraft(openBoard.name);
                    setRenamingBoardId(openBoard.id);
                  }}
                >
                  <span className={styles.headerChatTitle}>{openBoard.name}</span>
                </button>
              )}
              {/* Narrow the board to its starred cards: a filter, not a list —
                  every card stays in the lane it stands in. */}
              <button
                type="button"
                className={`${styles.headerBoardFav}${
                  boardFavoritesOnly[openBoard.id] ? ` ${styles.headerBoardFavOn}` : ""
                }`}
                aria-pressed={boardFavoritesOnly[openBoard.id] === true}
                title={t("chat.boardFavoritesHint")}
                aria-label={t("chat.boardFavoritesHint")}
                onClick={() =>
                  setBoardFavoritesOnly(openBoard.id, !boardFavoritesOnly[openBoard.id])
                }
              >
                <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden>
                  <path
                    d="M12 20.4 4.9 13.4A4.9 4.9 0 0 1 11.8 6.5l.2.2.2-.2a4.9 4.9 0 0 1 6.9 6.9L12 20.4Z"
                    fill={boardFavoritesOnly[openBoard.id] ? "currentColor" : "none"}
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                {favoriteCount ? (
                  <span className={styles.headerBoardFavCount}>{favoriteCount}</span>
                ) : null}
              </button>
            </div>
          ) : !isSettings && !isBoard && headerSession ? (
            // A board page never borrows the chat's context: while the board's
            // own row is still on the wire the slot stays empty, instead of
            // naming a chat the reader is not looking at.
            <>
              <HoverTip
                as="div"
                wrap
                className={`${styles.headerChatCtx}${
                  headerTaskFrame || headerParent ? ` ${styles.headerChatCtxCrumbs}` : ""
                }`}
                text={headerTitle}
              >
                {headerTaskFrame ? (
                  <>
                    <button
                      type="button"
                      className={styles.headerChatTask}
                      title={headerTaskFrame.title}
                      onClick={() => openTaskPane(headerTaskFrame.taskId)}
                    >
                      {headerTaskFrame.label}
                    </button>
                    <span className={styles.headerChatSep} aria-hidden>
                      /
                    </span>
                  </>
                ) : headerFolderLabel(headerSession.cwd) ? (
                  <>
                    <span className={styles.headerChatFolder}>
                      {headerFolderLabel(headerSession.cwd)}
                    </span>
                    <span className={styles.headerChatSep} aria-hidden>
                      /
                    </span>
                  </>
                ) : null}
                {headerParent ? (
                  <>
                    <button
                      type="button"
                      className={styles.headerChatTask}
                      title={headerParent.title}
                      onClick={() => void selectSession(headerParent.id)}
                    >
                      {headerParent.label}
                    </button>
                    <span className={styles.headerChatSep} aria-hidden>
                      /
                    </span>
                  </>
                ) : null}
                <span className={styles.headerChatTitle}>{headerTitle}</span>
                {headerTaskFrame && headerListRow?.stage ? (
                  <span className={styles.headerChatStage} title={t("boardWs.taskStage")}>
                    {headerListRow.stage.title}
                  </span>
                ) : null}
                {headerChatAgent ? (
                  <span
                    className={`${styles.headerChatAgent}${
                      headerChatAgentOff ? ` ${styles.headerChatAgentOff}` : ""
                    }`}
                    title={headerChatAgent}
                  >
                    {headerChatAgent}
                  </span>
                ) : null}
              </HoverTip>
              <div className={styles.headerSpacerMobile} aria-hidden />
            </>
          ) : (
            <div className={styles.headerSpacer} />
          )}
          {connection === "reconnecting" || connection === "offline" ? (
            <div
              className={`${styles.connBadge} ${connection === "offline" ? styles.connBadgeOffline : ""}`}
              role="status"
              aria-live="polite"
              aria-label={
                connection === "offline"
                  ? t("common.connOffline")
                  : t("common.connReconnecting")
              }
              title={
                connection === "offline"
                  ? t("common.connOffline")
                  : t("common.connReconnecting")
              }
            >
              <span className={styles.connBadgeDot} aria-hidden />
              <span className={styles.connBadgeLabel}>
                {connection === "offline"
                  ? t("common.connOffline")
                  : t("common.connReconnecting")}
              </span>
            </div>
          ) : null}
          <div className={styles.headerActions}>
            {openBoard ? (
              <button
                type="button"
                className={styles.headerBoardFolders}
                title={t("chat.boardFoldersTitle")}
                onClick={() => setBoardFoldersOpen(true)}
              >
                {t("chat.boardFoldersTitle")}
              </button>
            ) : null}
            <div ref={agentChipRef} className={styles.agentChipWrap}>
              <button
                type="button"
                className={`${styles.agentChip} ${
                  onlineHarnessCount > 0 ? styles.agentChipOn : styles.agentChipOff
                }`}
                aria-haspopup="true"
                aria-expanded={agentTipOpen}
                aria-label={agentStatusTitle}
                onPointerEnter={(e) => {
                  if (e.pointerType === "mouse") openAgentTip();
                }}
                onPointerLeave={(e) => {
                  if (e.pointerType === "mouse") closeAgentTip();
                }}
                onPointerDown={(e) => {
                  if (e.pointerType !== "mouse") setAgentTipOpen((v) => !v);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setAgentTipOpen((v) => !v);
                  }
                }}
              >
                <span className={styles.agentCount} aria-hidden>
                  {onlineHarnessCount}
                </span>
                <span className={styles.agentPip} aria-hidden />
              </button>
              {agentTipOpen && agentTipPos
                ? createPortal(
                    <div
                      className={styles.agentTip}
                      style={{ top: agentTipPos.top, right: agentTipPos.right }}
                      role="tooltip"
                    >
                      <div className={styles.agentTipHarnessList}>
                        {harnessIds.map((id) => {
                          const online = isAgentUsable(agentAvailability, adapters, id);
                          const label = harnessLabel(id, adapters);
                          const modelId = modelForProvider(settings, id);
                          // An agent id can be opaque (ZCode's JSON tuple), so only the
                          // catalog knows the readable title for it.
                          const catalog =
                            modelsCatalog?.provider === id ? modelsCatalog : cachedModelsFor(id);
                          const modelName = modelId
                            ? catalog?.models.find((m) => m.value === modelId)?.name
                            : undefined;
                          const model = modelId
                            ? modelDisplayName(modelId, modelName, t("models.default"))
                            : t("models.auto");
                          return (
                            <div key={id} className={styles.agentTipHarness}>
                              <div className={styles.agentTipRow}>
                                <span
                                  className={`${styles.agentTipDot} ${online ? styles.agentTipDotOn : styles.agentTipDotOff}`}
                                  aria-hidden
                                />
                                <span className={styles.agentTipName}>{label}</span>
                                <span className={online ? styles.agentTipOk : styles.agentTipBad}>
                                  {online ? t("common.online") : t("common.offline")}
                                </span>
                              </div>
                              {online ? (
                                <div className={styles.agentTipLine}>
                                  <span className={styles.agentTipLabel}>
                                    {t("settings.modelSection")}
                                  </span>
                                  <span className={styles.agentTipValue} title={model}>
                                    {model}
                                  </span>
                                </div>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                      <div className={styles.agentTipMcp}>
                        <div className={styles.agentTipMcpHead}>
                          <span className={styles.agentTipLabel}>{t("settings.mcpTitle")}</span>
                          {enabledMcpServers.length > 0 ? (
                            <span className={styles.agentTipMcpCount}>
                              {enabledMcpServers.length}
                            </span>
                          ) : null}
                        </div>
                        {enabledMcpServers.length === 0 ? (
                          <span className={styles.agentTipMuted}>{t("settings.mcpNone")}</span>
                        ) : (
                          <div className={styles.agentTipMcpList}>
                            {enabledMcpServers.map((s) => {
                              // The built-in server is this very process: if the UI answers, so does it.
                              const st = s.id === BG_MCP_SERVER_ID ? true : mcpStatus[s.id];
                              const dotCls =
                                st === true
                                  ? styles.agentTipMcpDotOk
                                  : st === false
                                    ? styles.agentTipMcpDotBad
                                    : styles.agentTipMcpDotPending;
                              const dotTitle =
                                st === true
                                  ? t("common.connected")
                                  : st === false
                                    ? t("common.notConnected")
                                    : t("common.checking");
                              return (
                                <div key={s.id} className={styles.agentTipMcpRow}>
                                  <span
                                    className={`${styles.agentTipMcpDot} ${dotCls}`}
                                    title={dotTitle}
                                    aria-hidden
                                  />
                                  <span
                                    className={styles.agentTipMcpName}
                                    title={mcpServerEndpoint(s)}
                                  >
                                    {s.name}
                                  </span>
                                  <span className={styles.agentTipMcpType}>
                                    {s.id === BG_MCP_SERVER_ID
                                      ? t("settings.mcpBuiltin")
                                      : t(mcpTypeMessageKey(s.type))}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>,
                    document.body,
                  )
                : null}
            </div>
            <div className={styles.toolCluster} role="group" aria-label={t("common.toolbar")}>
              {settings.chatSearchPlacement === "header" && (
                <button
                  type="button"
                  className={styles.toolClusterBtn}
                  aria-label={t("chat.searchDialogTitle")}
                  title={t("chat.searchDialogTitle")}
                  onClick={() => openSearch("chats")}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
                    <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="1.8" />
                    <path
                      d="M16 16l4.5 4.5"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                    />
                  </svg>
                </button>
              )}
              {(settings.chatHeaderIcons ?? []).includes("lang") && (
                <LocaleToggle triggerClassName={styles.toolClusterLocale} compact />
              )}
              {(settings.chatHeaderIcons ?? []).includes("install") && (
                <InstallAppButton className={styles.toolClusterBtn} />
              )}
              {(settings.chatHeaderIcons ?? []).includes("theme") && (
                <ThemeToggle
                  theme={theme}
                  className={styles.toolClusterBtn}
                  onToggle={() => void setTheme(theme === "light" ? "dark" : "light")}
                />
              )}
              <button
                type="button"
                className={`${styles.toolClusterBtn} ${styles.toolClusterTasks}${isTasks ? ` ${styles.toolClusterBtnActive}` : ""}`}
                aria-label={t("bg.title")}
                title={t("bg.title")}
                aria-pressed={isTasks}
                onClick={goTasks}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
                  <path
                    d="M12 7.5V12l3.2 2"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M12 3.2a8.8 8.8 0 1 1-8.6 10.7"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                  />
                  <path
                    d="M3 9.6 3.4 14l4.3-1.1"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                {bgRunningCount > 0 ? (
                  <span className={styles.toolClusterBadge} aria-hidden>
                    {bgRunningCount}
                  </span>
                ) : null}
              </button>
              <button
                type="button"
                className={`${styles.toolClusterBtn} ${styles.toolClusterSettings}${isSettings ? ` ${styles.toolClusterBtnActive}` : ""}`}
                aria-label={t("common.settings")}
                title={t("common.settings")}
                onClick={() => goSettings("agent", "connect")}
              >
                <svg
                  className={styles.toolClusterSettingsIcon}
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  aria-hidden
                >
                  <path
                    d="M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z"
                    stroke="currentColor"
                    strokeWidth="1.8"
                  />
                  <path
                    d="M19.4 13a7.9 7.9 0 0 0 .1-2l2-1.5-2-3.5-2.3.7a8 8 0 0 0-1.7-1L15 3h-6l-.5 2.7a8 8 0 0 0-1.7 1L4.5 6 2.5 9.5l2 1.5a7.9 7.9 0 0 0 0 2l-2 1.5 2 3.5 2.3-.7a8 8 0 0 0 1.7 1L9 21h6l.5-2.7a8 8 0 0 0 1.7-1l2.3.7 2-3.5-2-1.5Z"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            </div>
            <button
              type="button"
              className={styles.mobileMenuBtn}
              aria-label={t("common.more")}
              title={t("common.more")}
              aria-haspopup="dialog"
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen(true)}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                <circle cx="12" cy="5.4" r="1.7" />
                <circle cx="12" cy="12" r="1.7" />
                <circle cx="12" cy="18.6" r="1.7" />
              </svg>
            </button>
          </div>
        </header>
        {/* Phone toolbar drawer: the icon cluster's actions as labeled rows. */}
        {mobileMenuOpen
          ? createPortal(
              <div className={styles.mobileMenuLayer}>
                <button
                  type="button"
                  className={styles.mobileMenuBackdrop}
                  aria-label={t("common.closeMenu")}
                  onClick={closeMobileMenu}
                />
                <div
                  className={styles.mobileMenu}
                  role="dialog"
                  aria-modal="true"
                  aria-label={t("common.toolbar")}
                >
                  <div className={styles.mobileMenuHead}>
                    <span className={styles.mobileMenuTitle}>{t("common.toolbar")}</span>
                    <button
                      type="button"
                      className={styles.mobileMenuClose}
                      aria-label={t("common.closeMenu")}
                      autoFocus
                      onClick={closeMobileMenu}
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
                        <path
                          d="M6 6l12 12M18 6 6 18"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                        />
                      </svg>
                    </button>
                  </div>
                  <div className={styles.mobileMenuList}>
                    {settings.chatSearchPlacement === "header" ? (
                      <button
                        type="button"
                        className={styles.mobileMenuRow}
                        onClick={() => {
                          closeMobileMenu();
                          openSearch("chats");
                        }}
                      >
                        <span className={styles.mobileMenuIcon} aria-hidden>
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                            <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="1.8" />
                            <path
                              d="M16 16l4.5 4.5"
                              stroke="currentColor"
                              strokeWidth="1.8"
                              strokeLinecap="round"
                            />
                          </svg>
                        </span>
                        <span className={styles.mobileMenuLabel}>
                          {t("chat.searchDialogTitle")}
                        </span>
                      </button>
                    ) : null}
                    {(settings.chatHeaderIcons ?? []).includes("lang") ? (
                      <div className={styles.mobileMenuRow}>
                        <span className={styles.mobileMenuIcon} aria-hidden>
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                            <circle cx="12" cy="12" r="8.4" stroke="currentColor" strokeWidth="1.7" />
                            <path
                              d="M3.6 12h16.8M12 3.6c2.2 2.3 3.3 5.1 3.3 8.4s-1.1 6.1-3.3 8.4c-2.2-2.3-3.3-5.1-3.3-8.4s1.1-6.1 3.3-8.4Z"
                              stroke="currentColor"
                              strokeWidth="1.7"
                              strokeLinecap="round"
                            />
                          </svg>
                        </span>
                        <span className={styles.mobileMenuLabel}>{t("common.language")}</span>
                        <span className={styles.mobileMenuSeg}>
                          {(["ru", "en"] as const).map((id) => (
                            <button
                              key={id}
                              type="button"
                              className={`${styles.mobileMenuSegBtn}${
                                settings.locale === id ? ` ${styles.mobileMenuSegBtnOn}` : ""
                              }`}
                              aria-label={
                                id === "ru" ? t("common.languageRu") : t("common.languageEn")
                              }
                              aria-pressed={settings.locale === id}
                              onClick={() => void setLocale(id)}
                            >
                              {id}
                            </button>
                          ))}
                        </span>
                      </div>
                    ) : null}
                    {(settings.chatHeaderIcons ?? []).includes("install") ? (
                      <InstallAppButton row />
                    ) : null}
                    {(settings.chatHeaderIcons ?? []).includes("theme") ? (
                      <button
                        type="button"
                        className={styles.mobileMenuRow}
                        onClick={() => void setTheme(theme === "light" ? "dark" : "light")}
                      >
                        <span className={styles.mobileMenuIcon} aria-hidden>
                          {theme === "light" ? (
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                              <path
                                d="M20.2 13.2A7.8 7.8 0 1 1 10.8 3.8 6.4 6.4 0 0 0 20.2 13.2Z"
                                fill="currentColor"
                              />
                            </svg>
                          ) : (
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                              <circle cx="12" cy="12" r="3.6" fill="currentColor" />
                              <g stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
                                <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4" />
                              </g>
                            </svg>
                          )}
                        </span>
                        <span className={styles.mobileMenuLabel}>
                          {theme === "light" ? t("common.themeDark") : t("common.themeLight")}
                        </span>
                      </button>
                    ) : null}
                    {isChat && activeSession ? (
                      <button
                        type="button"
                        className={`${styles.mobileMenuRow}${
                          settings.editorSplit !== "off" ? ` ${styles.mobileMenuRowActive}` : ""
                        }`}
                        aria-pressed={settings.editorSplit !== "off"}
                        onClick={() => {
                          closeMobileMenu();
                          void saveSettings({
                            editorSplit: settings.editorSplit === "off" ? "left" : "off",
                          });
                        }}
                      >
                        <span className={styles.mobileMenuIcon} aria-hidden>
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                            <path
                              d="M9 8 5 12l4 4M15 8l4 4-4 4"
                              stroke="currentColor"
                              strokeWidth="1.7"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        </span>
                        <span className={styles.mobileMenuLabel}>{t("common.editor")}</span>
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className={`${styles.mobileMenuRow}${isTasks ? ` ${styles.mobileMenuRowActive}` : ""}`}
                      onClick={() => {
                        closeMobileMenu();
                        goTasks();
                      }}
                    >
                      <span className={styles.mobileMenuIcon} aria-hidden>
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                          <path
                            d="M12 7.5V12l3.2 2"
                            stroke="currentColor"
                            strokeWidth="1.8"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                          <path
                            d="M12 3.2a8.8 8.8 0 1 1-8.6 10.7"
                            stroke="currentColor"
                            strokeWidth="1.8"
                            strokeLinecap="round"
                          />
                          <path
                            d="M3 9.6 3.4 14l4.3-1.1"
                            stroke="currentColor"
                            strokeWidth="1.6"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      </span>
                      <span className={styles.mobileMenuLabel}>{t("bg.title")}</span>
                      {bgRunningCount > 0 ? (
                        <span className={styles.mobileMenuBadge}>{bgRunningCount}</span>
                      ) : null}
                    </button>
                    <button
                      type="button"
                      className={`${styles.mobileMenuRow}${isSettings ? ` ${styles.mobileMenuRowActive}` : ""}`}
                      onClick={() => {
                        closeMobileMenu();
                        goSettings("agent", "connect");
                      }}
                    >
                      <span className={styles.mobileMenuIcon} aria-hidden>
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                          <path
                            d="M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z"
                            stroke="currentColor"
                            strokeWidth="1.8"
                          />
                          <path
                            d="M19.4 13a7.9 7.9 0 0 0 .1-2l2-1.5-2-3.5-2.3.7a8 8 0 0 0-1.7-1L15 3h-6l-.5 2.7a8 8 0 0 0-1.7 1L4.5 6 2.5 9.5l2 1.5a7.9 7.9 0 0 0 0 2l-2 1.5 2 3.5 2.3-.7a8 8 0 0 0 1.7 1L9 21h6l.5-2.7a8 8 0 0 0 1.7-1l2.3.7 2-3.5-2-1.5Z"
                            stroke="currentColor"
                            strokeWidth="1.5"
                            strokeLinejoin="round"
                          />
                        </svg>
                      </span>
                      <span className={styles.mobileMenuLabel}>{t("common.settings")}</span>
                    </button>
                  </div>
                </div>
              </div>,
              document.body,
            )
          : null}
        {/* The code pane outlives every page: leaving the chat to read a task or a
            setting must not throw away its tabs and its warm language server. */}
        <div
          ref={contentRef}
          className={styles.content}
          data-editor={editorPlacement}
          data-editor-dragging={editorDragging ? "true" : undefined}
        >
          <div
            className={styles.splitPane}
            hidden={editorOnlyRoute || chatCollapsed}
            style={{ order: editorPlacement === "left" ? 2 : 0 }}
          >
            <ShellPage pathname={pathname} onBackFromTasks={leaveTasks} />
          </div>
          {editorPanesMounted ? (
            <>
              {editorShown && !editorOnlyRoute && !chatCollapsed ? (
                <div
                  className={styles.editorSplitter}
                  data-dragging={editorDragging ? "true" : undefined}
                  role="separator"
                  aria-orientation="vertical"
                  aria-label={t("common.resizeEditorHint")}
                  aria-valuenow={editorPaneWidth}
                  aria-valuemin={EDITOR_MIN}
                  aria-valuemax={editorMax}
                  title={t("common.resizeEditorHint")}
                  onPointerDown={onEditorSplitterDown}
                  onDoubleClick={() => setEditorWidth(EDITOR_DEFAULT)}
                  style={{ order: 1 }}
                />
              ) : null}
              <div
                className={styles.splitPane}
                hidden={!editorShown && !editorOnlyRoute}
                style={{
                  order: editorPlacement === "left" ? 0 : 2,
                  flex:
                    editorOnlyRoute || chatCollapsed ? undefined : `0 0 ${editorPaneWidth}px`,
                }}
              >
                <EditorSlot
                  enabled={editorShown || editorOnlyRoute}
                  chatHidden={chatCollapsed}
                  /* With no room for the chat beside the pane, the button brings
                     the chat back the only way there is: closing the pane. */
                  onToggleChat={
                    editorOnlyRoute
                      ? undefined
                      : editorRoomTooNarrow
                        ? () => void saveSettings({ editorSplit: "off" })
                        : () => setChatHidden((prev) => !prev)
                  }
                />
              </div>
            </>
          ) : null}
        </div>
      </div>

      {/* Mobile: bottom splitter — tap or drag up to open the tree sheet. */}
      {showSidebar ? (
        <button
          type="button"
          className={`${styles.sheetPuller}${sidebarOpen && !pullerHeld ? ` ${styles.sheetPullerHidden}` : ""}`}
          tabIndex={sidebarOpen ? -1 : 0}
          aria-hidden={sidebarOpen && !pullerHeld}
          aria-label={isSettings ? t("common.openSettingsSheet") : t("common.openChatsSheet")}
          onPointerDown={onPullerPointerDown}
        >
          <span className={styles.sheetPullerBar} aria-hidden />
        </button>
      ) : null}

      <SearchDialog
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        initialTab={searchTab}
      />
    </div>
  );
}
