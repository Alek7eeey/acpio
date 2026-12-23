import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import type {
  AgentMode,
  AppSettings,
  ChatChipOptions,
  ChatMetaChipId,
  SessionDetailDto,
  GitStatusDto,
} from "@acpio/shared";
import { backgroundJobsForSession, isShellSession } from "@acpio/shared";
import { useAppStore } from "../lib/store";
import { useT } from "../lib/i18n";
import { formatDuration } from "../lib/partTiming";
import { showToast } from "../lib/toast";
import { OptionPicker } from "./OptionPicker";
import { ModeMenu } from "./ModeMenu";
import { COMPOSER_MODE_LABEL_KEY, type ComposerMode } from "../lib/composerMode";
import {
  ComposerGitChangesButton,
  GitChangesChipLoader,
  GitBranchSwitcher,
  type GitBranchDeleteOutcome,
  type GitChangesAgentCommand,
} from "./ComposerGitBar";
import gitBarStyles from "./ComposerGitBar.module.css";
import { MiddleTruncate } from "./MiddleTruncate";
import styles from "../pages/ChatPage.module.css";

const DESKTOP_MQ = "(min-width: 701px)";
const META_CHIP_GAP = 10;
const MORE_BTN_WIDTH = 96;
const MENU_VIEWPORT_PAD = 12;

/**
 * Narrowest each chip may become when the row is overfull: enough for the icon
 * plus a few characters of its label. A chip whose "compress" switch is off
 * gets no floor — it never shrinks, so it is the one that moves into the "…"
 * menu instead.
 */
const CHIP_MIN_WIDTH: Partial<Record<MetaChipId, number>> = {
  folder: 104,
  gitBranch: 76,
  gitChanges: 34,
};

/** Minimum width of a chip that may compress; 0 = never compress it. */
function chipMinWidth(id: MetaChipId, options: ChatChipOptions): number {
  const wraps = (() => {
    switch (id) {
      case "folder":
        return options.folder.compress;
      case "gitBranch":
        return options.gitBranch.compress;
      case "gitChanges":
        return options.gitChanges.compress;
      default:
        return false;
    }
  })();
  return wraps ? (CHIP_MIN_WIDTH[id] ?? 0) : 0;
}

/**
 * The token panel is anchored to the context chip itself: above it while there
 * is room, below it on a phone where the composer row sits low.
 */
function placeContextPanel(panel: HTMLElement, anchor: DOMRect) {
  const pad = MENU_VIEWPORT_PAD;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const left = Math.min(Math.max(pad, anchor.left), Math.max(pad, vw - pad - panel.offsetWidth));
  let top = anchor.top - 8 - panel.offsetHeight;
  if (top < pad) top = Math.min(anchor.bottom + 8, vh - pad - panel.offsetHeight);
  panel.style.left = `${left}px`;
  panel.style.top = `${Math.max(pad, top)}px`;
}

function placeOverflowMenu(menu: HTMLElement, anchor: DOMRect) {
  const pad = MENU_VIEWPORT_PAD;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const mw = menu.offsetWidth;
  const mh = menu.offsetHeight;

  let left = anchor.left;
  if (left + mw > vw - pad) {
    left = anchor.right - mw;
  }
  left = Math.min(Math.max(pad, left), Math.max(pad, vw - pad - mw));

  let top = anchor.top - 8 - mh;
  if (top < pad) {
    top = anchor.bottom + 8;
  }
  top = Math.min(Math.max(pad, top), Math.max(pad, vh - pad - mh));

  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  menu.style.transform = "none";
}

function useDesktopMetaLayout() {
  const [desktop, setDesktop] = useState(
    () => typeof window !== "undefined" && window.matchMedia(DESKTOP_MQ).matches,
  );
  useEffect(() => {
    const mq = window.matchMedia(DESKTOP_MQ);
    const sync = () => setDesktop(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  return desktop;
}

/** Last segment of a cwd — the only part that still reads on a phone-width chip. */
function folderName(cwd: string): string {
  const parts = cwd.replace(/[\\/]+$/, "").split(/[\\/]/);
  return parts[parts.length - 1] || cwd;
}

/**
 * The chip above the field is one icon in every mode — the mode itself is told
 * by its colour, the way the dot told it before: the button carries
 * `data-composer-mode`, and `--mode-tint` paints this glyph.
 */
function ModeIcon() {
  return (
    <span className={styles.modeIcon} aria-hidden>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
        <path
          d="m12 4.4 7.6 3.7-7.6 3.7-7.6-3.7 7.6-3.7Z"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
        <path
          d="m4.6 12.2 7.4 3.6 7.4-3.6M4.6 15.8l7.4 3.6 7.4-3.6"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

type MetaChipId = ChatMetaChipId | "plan" | "taskCard" | "orchestrator";

type MetaChipItem = {
  id: MetaChipId;
  node: ReactNode;
};

export function ComposerMetaChips({
  renderSkeleton,
  settings,
  activeSession,
  chatMcp,
  availableMcpCount,
  contextDisplay,
  consoleOpen,
  onToggleConsole,
  modeSwitcher,
  sessionMode,
  composerLocked,
  onModeChange,
  promptMode,
  onPickPromptMode,
  onOpenMcpDialog,
  modeLabel,
  planChip,
  gitChip,
  orchestratorChip,
  taskCardChip,
  trailing,
}: {
  renderSkeleton: boolean;
  settings: AppSettings;
  activeSession: SessionDetailDto | null;
  chatMcp: Array<{ id: string; name: string }>;
  /** Servers this chat can attach (folder list), even if all are disabled here. */
  availableMcpCount: number;
  /**
   * A field the harness never sent reads "—": a confident 0 would be a lie.
   */
  contextDisplay: {
    label: string;
    title: string;
    /** Token rows the click opens: cache %, totals, cached/uncached/output… */
    rows: Array<{ id: string; label: string; value: string; hint?: string }>;
    /**
     * Rows behind the panel's "Advanced" switch: the split the plain rows cannot
     * carry, and the ones that only mean something to somebody chasing a bill.
     */
    advancedRows: Array<{ id: string; label: string; value: string; hint?: string }>;
  } | null;
  consoleOpen: boolean;
  onToggleConsole: () => void;
  modeSwitcher: Array<{ value: string; name?: string }>;
  sessionMode: AgentMode;
  composerLocked: boolean;
  onModeChange: (value: string) => void;
  /** The mode a prompt goes out in; its chip opens the four rows. */
  promptMode: ComposerMode;
  onPickPromptMode: (mode: ComposerMode) => void;
  onOpenMcpDialog: () => void;
  modeLabel: (value: string, fallback?: string) => string;
  planChip?: {
    visible: boolean;
    open: boolean;
    pending?: boolean;
    onClick: () => void;
  };
  gitChip?: {
    status: GitStatusDto | null;
    loading?: boolean;
    awaiting?: boolean;
    branchBusy: boolean;
    branchesLoading?: boolean;
    onCheckout: (branch: string, create?: boolean) => Promise<void>;
    onDeleteBranch: (branch: string, opts?: { force?: boolean }) => Promise<GitBranchDeleteOutcome>;
    onLoadBranches?: () => void;
    changesOpen: boolean;
    onOpenChanges: () => void;
    /** Right click on the changes chip sends this straight to the agent. */
    onAgentCommand?: (command: GitChangesAgentCommand) => void;
  };
  /**
   * A chat a task's orchestrator spawned: the chip jumps to that chat — the
   * way back without a trip to the board.
   */
  orchestratorChip?: { onClick: () => void; title?: string };
  /**
   * A task chat: the chip above the field opens the task card pane right over
   * the chat (mock 7.2) instead of sending the reader to the board and back.
   */
  taskCardChip?: { onClick: () => void };
  trailing?: ReactNode;
}) {
  const t = useT();
  const isDesktop = useDesktopMetaLayout();
  const navigate = useNavigate();
  const boards = useAppStore((s) => s.boards);

  const shellRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const startRef = useRef<HTMLDivElement>(null);
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  const modeRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuAnchorRef = useRef<DOMRect | null>(null);
  const chipRefs = useRef(new Map<MetaChipId, HTMLElement>());
  const chipWidthsRef = useRef(new Map<MetaChipId, number>());

  const [composerMetaEdge, setComposerMetaEdge] = useState({ left: false, right: false });
  const [visibleCount, setVisibleCount] = useState<number | null>(null);
  const [compressing, setCompressing] = useState(false);
  /** Bumped when the row had no size to measure (chat hidden behind a panel). */
  const [measureRetry, setMeasureRetry] = useState(0);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [overflowMenuReady, setOverflowMenuReady] = useState(false);
  /**
   * The mode chip the reader pressed, or null: the popup hangs from that very
   * element, because the same chip is mounted twice while it sits in the "…"
   * row, and only the pressed copy knows where it stands.
   */
  const [modeMenuAnchor, setModeMenuAnchor] = useState<HTMLElement | null>(null);
  const closeModeMenu = useCallback(() => setModeMenuAnchor(null), []);
  const contextChipRef = useRef<HTMLButtonElement | null>(null);
  const contextPanelRef = useRef<HTMLDivElement | null>(null);
  const [contextOpen, setContextOpen] = useState(false);
  const [contextPanelReady, setContextPanelReady] = useState(false);
  // The panel opens on the rows a chat is read by; the extra ones stay behind a
  // switch, so a bill that reads "Без кэша 576 307" can be taken apart without
  // putting six numbers nobody asked for in front of every reader.
  const [contextAdvanced, setContextAdvanced] = useState(false);
  const bgChipRef = useRef<HTMLButtonElement | null>(null);
  const bgPanelRef = useRef<HTMLDivElement | null>(null);
  const [bgOpen, setBgOpen] = useState(false);
  const [bgPanelReady, setBgPanelReady] = useState(false);

  // The chip lists this chat's jobs only: the tasks page is where the others
  // live, and a popover that mixed chats would be a second, worse page.
  const bgJobs = useAppStore((s) => s.bgJobs);
  const stopBackgroundJob = useAppStore((s) => s.stopBackgroundJob);
  const chatBgJobs = useMemo(
    () => backgroundJobsForSession(bgJobs, activeSession?.id),
    [bgJobs, activeSession?.id],
  );
  const chatBgRunning = chatBgJobs.reduce((sum, job) => sum + (job.status === "running" ? 1 : 0), 0);

  const chipOptions = settings.chatChipOptions;

  const showMode =
    modeSwitcher.length > 0 && (settings.chatComposerButtons ?? []).includes("mode");

  const chipItems = useMemo((): MetaChipItem[] => {
    const items: MetaChipItem[] = [];

    if (planChip?.visible && !isDesktop) {
      items.push({
        id: "plan",
        node: (
          <button
            type="button"
            className={`${styles.metaChip} ${styles.metaChipIconOnly}${
              planChip.open ? ` ${styles.metaChipActive}` : ""
            }${planChip.pending ? ` ${styles.metaChipPending}` : ""}`}
            aria-pressed={planChip.open}
            aria-label={t("planPanel.title")}
            title={t("planPanel.title")}
            onClick={planChip.onClick}
          >
            <span className={styles.metaChipIcon} aria-hidden>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none">
                <path
                  d="M8 6h13M8 12h13M8 18h9"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
                <path
                  d="M4 6h.01M4 12h.01M4 18h.01"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                />
              </svg>
            </span>
            {planChip.pending ? <span className={styles.metaChipLiveDot} aria-hidden /> : null}
          </button>
        ),
      });
    }

    for (const id of settings.chatMetaChips) {
      let node: ReactNode | null = null;

      if (id === "folder" && activeSession?.cwd?.trim()) {
        const cwd = activeSession.cwd.trim();
        node = (
          <button
            type="button"
            className={styles.sessionCwd}
            title={cwd}
            aria-label={`${t("common.folder")}: ${cwd}`}
            onClick={() => showToast(cwd)}
          >
            <span className={styles.sessionCwdIcon} aria-hidden>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
                <path
                  d="M3.5 8.5V7a2 2 0 0 1 2-2h4.2l1.6 1.7H18.5a2 2 0 0 1 2 2v1"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M3.5 10.2h17v6.3a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-6.3Z"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            {isDesktop ? (
              <MiddleTruncate
                text={cwd}
                className={styles.sessionCwdText}
                mode={chipOptions.folder.truncate}
              />
            ) : (
              <span className={styles.sessionCwdText}>{folderName(cwd)}</span>
            )}
          </button>
        );
      } else if (id === "promptMode") {
        const label = t(COMPOSER_MODE_LABEL_KEY[promptMode]);
        const title = t("chat.modeChipTitle", { name: label });
        // The tooltip names the gesture too: a reader who never opens the popup
        // still finds the key that steps the ring.
        const hint = `${title} · ${t("chat.modeShiftHint")}`;
        // An icon, not a pill: the row above the field is a line of chips, and a
        // fifth one carrying a word read as a status shouting over the field it
        // belongs to. The glyph changes with the mode; the word lives in the
        // tooltip and in the popup the press opens.
        node = (
          <button
            type="button"
            className={`${styles.metaChip} ${styles.metaChipMode}`}
            data-composer-mode={promptMode}
            aria-haspopup="menu"
            aria-expanded={modeMenuAnchor != null}
            aria-label={title}
            title={hint}
            disabled={composerLocked}
            onClick={(event) => {
              const el = event.currentTarget;
              setModeMenuAnchor((current) => (current ? null : el));
            }}
          >
            <ModeIcon />
          </button>
        );
      } else if (id === "board") {
        const boardId = activeSession?.boardId ?? null;
        const board = boardId ? (boards.find((b) => b.id === boardId) ?? null) : null;
        if (board) {
          node = (
            <button
              type="button"
              className={styles.metaChip}
              aria-label={t("common.backToBoard", { name: board.name })}
              title={t("common.backToBoard", { name: board.name })}
              onClick={() => navigate(`/board/${board.id}`)}
            >
              <span className={styles.metaChipIcon} aria-hidden>
                <svg width="14" height="13" viewBox="0 0 24 20" fill="none">
                  <rect x="3" y="3" width="4.4" height="14" rx="1.2" stroke="currentColor" strokeWidth="1.6" />
                  <rect x="9.8" y="3" width="4.4" height="9" rx="1.2" stroke="currentColor" strokeWidth="1.6" />
                  <rect x="16.6" y="3" width="4.4" height="12" rx="1.2" stroke="currentColor" strokeWidth="1.6" />
                </svg>
              </span>
              <span className={styles.metaChipLabel}>{board.name}</span>
            </button>
          );
        }
      } else if (id === "gitBranch" && (gitChip?.awaiting || gitChip?.loading)) {
        if (settings.chatGitBranchPosition === "above") {
          node = (
            <div className={gitBarStyles.barComposerFooter}>
              <GitChangesChipLoader />
            </div>
          );
        }
      } else if (id === "gitChanges" && (gitChip?.awaiting || gitChip?.loading)) {
        node = (
          <div className={gitBarStyles.barComposerFooter}>
            <GitChangesChipLoader premium />
          </div>
        );
      } else if (id === "gitBranch" && gitChip?.status?.repo) {
        if (settings.chatGitBranchPosition === "above") {
          node = (
            <div className={`${gitBarStyles.bar} ${gitBarStyles.barComposerFooter}`}>
              <GitBranchSwitcher
                status={gitChip.status}
                branchBusy={gitChip.branchBusy}
                onCheckout={gitChip.onCheckout}
                onDeleteBranch={gitChip.onDeleteBranch}
                onRequestFullStatus={gitChip.onLoadBranches}
                branchesLoading={gitChip.branchesLoading}
                fixedMenu
              />
              {gitChip.status.conflict ? (
                <span className={gitBarStyles.conflictBadge} title={t("common.conflicts")}>
                  {t("common.conflicts")}
                </span>
              ) : null}
            </div>
          );
        }
      } else if (id === "gitChanges" && gitChip?.status?.repo) {
        node = (
          <div className={gitBarStyles.barComposerFooter}>
            <ComposerGitChangesButton
              status={gitChip.status}
              changesOpen={gitChip.changesOpen}
              onOpenChanges={gitChip.onOpenChanges}
              onAgentCommand={gitChip.onAgentCommand}
              premium={settings.chatGitBranchPosition !== "above"}
              metrics={chipOptions.gitChanges.metrics}
              iconOnly={compressing && chipOptions.gitChanges.compress}
            />
          </div>
        );
      } else if (id === "mcp" && activeSession && availableMcpCount > 0) {
        node = (
          <button
            type="button"
            className={styles.metaChip}
            aria-label={t("chat.mcpChipTitle", {
              names:
                chatMcp.length > 0 ? chatMcp.map((s) => s.name).join(", ") : t("chat.mcpChipNone"),
            })}
            title={t("chat.mcpChipTitle", {
              names:
                chatMcp.length > 0 ? chatMcp.map((s) => s.name).join(", ") : t("chat.mcpChipNone"),
            })}
            onClick={onOpenMcpDialog}
          >
            <span className={styles.metaChipIcon} aria-hidden>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
                <path
                  d="M9 2v5M15 2v5M7 7h10v3a5 5 0 0 1-5 5 5 5 0 0 1-5-5V7ZM12 15v6"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <span className={styles.metaChipLabel}>
              {t("chat.mcpChipCount", { count: chatMcp.length })}
            </span>
          </button>
        );
      } else if (id === "context" && activeSession && contextDisplay) {
        node = (
          <button
            ref={contextChipRef}
            type="button"
            className={`${styles.metaChip} ${styles.metaChipForceLabel}`}
            title={contextDisplay.title}
            aria-label={contextDisplay.title}
            aria-haspopup="dialog"
            aria-expanded={contextOpen}
            onClick={() => {
              setContextPanelReady(false);
              setContextOpen((open) => !open);
            }}
          >
            <span className={styles.metaChipIcon} aria-hidden>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
                <path
                  d="M12 3 3 8l9 5 9-5-9-5ZM3 16l9 5 9-5M3 12l9 5 9-5"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <span className={styles.metaChipLabel}>{contextDisplay.label}</span>
          </button>
        );
      } else if (id === "console" && activeSession && !isShellSession(activeSession.provider)) {
        node = (
          <button
            type="button"
            className={`${styles.metaChip} ${consoleOpen ? styles.metaChipActive : ""}${
              settings.consoleChipStyle === "icon" ? ` ${styles.metaChipIconOnly}` : ""
            }`}
            aria-pressed={consoleOpen}
            aria-label={t("console.title")}
            title={t("console.chipHint")}
            onClick={onToggleConsole}
          >
            <span className={styles.metaChipIcon} aria-hidden>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
                <path
                  d="M4 6h16M4 10h10M4 14h14M4 18h8"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                />
              </svg>
            </span>
            {settings.consoleChipStyle !== "icon" ? (
              <span className={styles.metaChipLabel}>{t("console.title")}</span>
            ) : null}
          </button>
        );
      }

      if (id === "bgJobs" && chatBgJobs.length > 0) {
        node = (
          <button
            ref={bgChipRef}
            type="button"
            className={`${styles.metaChip}${bgOpen ? ` ${styles.metaChipActive}` : ""}`}
            aria-pressed={bgOpen}
            aria-haspopup="dialog"
            aria-expanded={bgOpen}
            aria-label={t("bg.chipHint")}
            title={t("bg.chipHint")}
            onClick={() => {
              setBgPanelReady(false);
              setBgOpen((open) => !open);
            }}
          >
            <span className={styles.metaChipIcon} aria-hidden>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
                <path
                  d="M12 7.6V12l3 2"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M12 3.6a8.4 8.4 0 1 1-8.2 10.2"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                />
              </svg>
            </span>
            <span className={styles.metaChipLabel}>
              {chatBgRunning > 0 ? chatBgRunning : chatBgJobs.length}
            </span>
            {chatBgRunning > 0 ? <span className={styles.metaChipLiveDot} aria-hidden /> : null}
          </button>
        );
      }

      if (node) items.push({ id, node });
    }

    // The orchestrator chat of this task: one press jumps there.
    if (orchestratorChip) {
      items.push({
        id: "orchestrator",
        node: (
          <button
            type="button"
            className={styles.metaChip}
            title={orchestratorChip.title || t("boardWs.leadChip")}
            onClick={orchestratorChip.onClick}
          >
            <span className={styles.metaChipLabel}>{t("boardWs.leadChip")}</span>
          </button>
        ),
      });
    }

    // The task card of this chat: one press opens the pane over the chat.
    if (taskCardChip) {
      items.push({
        id: "taskCard",
        node: (
          <button
            type="button"
            className={styles.metaChip}
            title={t("boardWs.taskCardHint")}
            aria-label={t("boardWs.taskCardHint")}
            onClick={taskCardChip.onClick}
          >
            <span className={styles.metaChipIcon} aria-hidden>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
                <rect x="3.5" y="4.5" width="17" height="15" rx="2.4" stroke="currentColor" strokeWidth="1.7" />
                <path d="M3.5 9.5h17M9.5 9.5v10" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
              </svg>
            </span>
            <span className={styles.metaChipLabel}>{t("boardWs.taskCardChip")}</span>
          </button>
        ),
      });
    }

    return items;
  }, [
    activeSession,
    boards,
    chatMcp,
    composerLocked,
    modeMenuAnchor,
    promptMode,
    chipOptions.folder.truncate,
    chipOptions.gitChanges.compress,
    chipOptions.gitChanges.metrics,
    compressing,
    consoleOpen,
    bgOpen,
    chatBgJobs,
    chatBgRunning,
    contextDisplay?.label,
    contextDisplay?.title,
    contextDisplay?.rows,
    contextOpen,
    availableMcpCount,
    gitChip,
    isDesktop,
    onOpenMcpDialog,
    onToggleConsole,
    planChip,
    settings.chatMetaChips,
    settings.consoleChipStyle,
    settings.chatGitBranchPosition,
    orchestratorChip,
    taskCardChip,
    t,
  ]);

  const chipKey = chipItems.map((item) => item.id).join(",");
  const gitLayoutSig = gitChip
    ? `${gitChip.awaiting ? "a" : ""}${gitChip.loading ? "l" : ""}:${gitChip.status?.branch ?? ""}:${gitChip.status?.files.length ?? 0}:${gitChip.status?.additions ?? 0}:${gitChip.status?.deletions ?? 0}:${gitChip.status?.dirty ? 1 : 0}`
    : "";
  const chipOptionsSig = `${chipOptions.folder.compress ? 1 : 0}${chipOptions.folder.truncate === "end" ? "e" : "m"}|${chipOptions.gitBranch.compress ? 1 : 0}|${chipOptions.gitChanges.compress ? 1 : 0}:${chipOptions.gitChanges.metrics}`;
  // What a chip's width is made of: a switch re-measures the row. The mode chip
  // is a bare dot, so its mode is not one of them.
  const chipLayoutKey = `${chipKey}|${gitLayoutSig}|${contextDisplay?.label ?? ""}|${settings.consoleChipStyle}|${chipOptionsSig}`;
  const measuring = isDesktop && visibleCount === null && !renderSkeleton;
  const overflowCount =
    isDesktop && visibleCount !== null ? Math.max(0, chipItems.length - visibleCount) : 0;
  const overflowItems =
    isDesktop && visibleCount !== null ? chipItems.slice(visibleCount) : [];

  /**
   * Widths the row can fit, or `null` when it cannot be measured at all: a row
   * with no width (its column is hidden behind a panel that took the whole
   * page, or the composer is not on screen yet) reports 0 for every chip, and
   * caching those zeros would leave a compressible chip forever "0 wide" — the
   * row would then count as fitting everything and the "…" button would never
   * come back. No decision is taken until the row has a real size again.
   */
  const computeChipLayout = useCallback(
    (captureWidths: boolean): { visible: number; compress: boolean } | null => {
      const start = startRef.current;
      const row = scrollRef.current;
      if (!start || !row) return null;
      if (row.clientWidth <= 0) return null;

      const gapPx = Number.parseFloat(getComputedStyle(start).columnGap || getComputedStyle(start).gap);
      const gap = Number.isFinite(gapPx) && gapPx > 0 ? gapPx : META_CHIP_GAP;

      for (const item of chipItems) {
        const el = chipRefs.current.get(item.id);
        if (captureWidths) {
          const w = el?.offsetWidth ?? 0;
          if (w > 0) chipWidthsRef.current.set(item.id, w);
          continue;
        }
        // A compressible chip is rendered shrunk while the row is overfull, so
        // its live width is not the natural one the fit is computed from.
        if (chipMinWidth(item.id, chipOptions) > 0) continue;
        const w = el?.offsetWidth ?? 0;
        if (w > 0) chipWidthsRef.current.set(item.id, w);
      }

      const rowRect = row.getBoundingClientRect();
      const modeEl = showMode ? modeRef.current : null;
      const modeW = modeEl ? modeEl.offsetWidth + gap : 0;
      const visibleRight = Math.min(rowRect.left + row.clientWidth, window.innerWidth);
      const available = visibleRight - rowRect.left - modeW;

      // A chip that is not laid out yet is no reason to show everything: leave
      // the row as it is and measure again on the next resize.
      const widths = chipItems.map((item) => chipWidthsRef.current.get(item.id) ?? 0);
      if (available <= 0) return null;
      if (widths.some((w) => w <= 0)) return null;

      const sumWidths = (list: number[], upTo = list.length) => {
        let total = 0;
        for (let i = 0; i < upTo; i += 1) {
          total += list[i];
          if (i > 0) total += gap;
        }
        return total;
      };

      // Compression keeps the row on one line: a chip with its own "compress"
      // switch on gives up width (down to its floor) instead of being pushed
      // into the "…" menu. Chips that do not fit even at their floor still go.
      const overfull = sumWidths(widths) > available;
      const floors = chipItems.map((item) => chipMinWidth(item.id, chipOptions));
      const fitWidths =
        overfull && floors.some((min) => min > 0)
          ? widths.map((w, i) => (floors[i] > 0 && w > floors[i] ? floors[i] : w))
          : widths;
      const result = { visible: 0, compress: overfull && floors.some((min) => min > 0) };

      const moreBtnW = moreBtnRef.current?.offsetWidth || MORE_BTN_WIDTH;

      for (let visible = chipItems.length; visible >= 0; visible -= 1) {
        const moreW = visible < chipItems.length ? moreBtnW + gap : 0;
        if (sumWidths(fitWidths, visible) + moreW <= available) {
          result.visible = visible;
          return result;
        }
      }
      return result;
    },
    [chipItems, chipOptions, showMode],
  );

  useEffect(() => {
    chipWidthsRef.current.clear();
    setVisibleCount(null);
    setCompressing(false);
    setOverflowOpen(false);
  }, [chipLayoutKey]);

  useEffect(() => {
    if (!isDesktop) {
      setVisibleCount(null);
      setCompressing(false);
    }
  }, [isDesktop]);

  useLayoutEffect(() => {
    if (!isDesktop || renderSkeleton) return;
    if (visibleCount !== null) return;
    if (chipItems.length === 0) {
      setVisibleCount(0);
      return;
    }
    const next = computeChipLayout(true);
    if (!next) return;
    setVisibleCount(next.visible);
    setCompressing(next.compress);
  }, [chipLayoutKey, computeChipLayout, isDesktop, renderSkeleton, visibleCount, measureRetry]);

  useEffect(() => {
    if (!isDesktop || renderSkeleton) return;
    const shell = shellRef.current;
    if (!shell) return;
    const onResize = () => {
      // Hidden behind a panel: nothing to measure, and the decision already on
      // screen must not be replaced by "everything fits".
      if ((scrollRef.current?.clientWidth ?? 0) <= 0) return;
      if (visibleCount === null) {
        setMeasureRetry((n) => n + 1);
        return;
      }
      const next = computeChipLayout(false);
      if (!next) return;
      setVisibleCount((prev) => (prev === next.visible ? prev : next.visible));
      setCompressing((prev) => (prev === next.compress ? prev : next.compress));
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(shell);
    const start = startRef.current;
    if (start) ro.observe(start);
    const mode = modeRef.current;
    if (mode) ro.observe(mode);
    window.addEventListener("resize", onResize);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", onResize);
    };
  }, [chipLayoutKey, computeChipLayout, isDesktop, renderSkeleton, showMode, visibleCount]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || isDesktop) return;
    const sync = () => {
      const max = el.scrollWidth - el.clientWidth;
      const left = el.scrollLeft > 2;
      const right = max > 2 && el.scrollLeft < max - 2;
      setComposerMetaEdge((prev) =>
        prev.left === left && prev.right === right ? prev : { left, right },
      );
    };
    sync();
    el.addEventListener("scroll", sync, { passive: true });
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", sync);
      ro.disconnect();
    };
  }, [chipLayoutKey, isDesktop, renderSkeleton, trailing]);

  useLayoutEffect(() => {
    if (!overflowOpen || !menuAnchorRef.current) return;

    const place = () => {
      const menu = menuRef.current;
      const anchor = menuAnchorRef.current;
      if (!menu || !anchor) return;
      placeOverflowMenu(menu, anchor);
      setOverflowMenuReady(true);
    };

    place();
    window.addEventListener("resize", place);
    window.visualViewport?.addEventListener("resize", place);
    window.visualViewport?.addEventListener("scroll", place);
    return () => {
      window.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("scroll", place);
    };
  }, [overflowOpen, overflowItems.length]);

  useEffect(() => {
    if (!overflowOpen) {
      setOverflowMenuReady(false);
      menuAnchorRef.current = null;
    }
  }, [overflowOpen]);

  useEffect(() => {
    if (!overflowOpen) return;
    const close = (e: Event) => {
      if (menuRef.current?.contains(e.target as Node)) return;
      setOverflowOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOverflowOpen(false);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [overflowOpen]);

  // The job list rides above its chip the same way the token panel does:
  // placed on open, re-placed when a job lands while it is being read.
  useLayoutEffect(() => {
    if (!bgOpen) return;
    const place = () => {
      const panel = bgPanelRef.current;
      const chip = bgChipRef.current;
      if (!panel || !chip) return;
      placeContextPanel(panel, chip.getBoundingClientRect());
      setBgPanelReady(true);
    };
    place();
    window.addEventListener("resize", place);
    window.visualViewport?.addEventListener("resize", place);
    return () => {
      window.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("resize", place);
    };
  }, [bgOpen, chatBgJobs]);

  useEffect(() => {
    if (!bgOpen) {
      setBgPanelReady(false);
      return;
    }
    const close = (e: Event) => {
      const target = e.target as Node | null;
      if (target && bgPanelRef.current?.contains(target)) return;
      if (target && bgChipRef.current?.contains(target)) return;
      setBgOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setBgOpen(false);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [bgOpen]);

  // A chat with no jobs left (stopped and forgotten elsewhere) has nothing to
  // show — and its chip is gone too, so the panel must not linger.
  useEffect(() => {
    if (!chatBgJobs.length) setBgOpen(false);
  }, [chatBgJobs.length]);

  // The mode menu belongs to a chat's row: another chat, another chip, and a
  // locked composer has nothing to offer.
  useEffect(() => {
    if (composerLocked) setModeMenuAnchor(null);
  }, [composerLocked]);
  useEffect(() => setModeMenuAnchor(null), [activeSession?.id]);

  const openOverflowMenu = (anchor: HTMLElement) => {
    menuAnchorRef.current = anchor.getBoundingClientRect();
    setOverflowMenuReady(false);
    setOverflowOpen(true);
  };

  // The token panel rides above the chip: placed once open, re-placed whenever
  // the numbers underneath it change (a turn landing mid-read).
  useLayoutEffect(() => {
    if (!contextOpen) return;
    const place = () => {
      const panel = contextPanelRef.current;
      const chip = contextChipRef.current;
      if (!panel || !chip) return;
      placeContextPanel(panel, chip.getBoundingClientRect());
      setContextPanelReady(true);
    };
    place();
    window.addEventListener("resize", place);
    window.visualViewport?.addEventListener("resize", place);
    window.visualViewport?.addEventListener("scroll", place);
    return () => {
      window.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("scroll", place);
    };
  }, [contextOpen, contextDisplay?.rows]);

  useEffect(() => {
    if (!contextOpen) {
      setContextPanelReady(false);
      return;
    }
    // Clicks on the chip itself are the toggle, not a dismissal — without that
    // carve-out the panel would close on mousedown and reopen on click, forever.
    const close = (e: Event) => {
      const target = e.target as Node | null;
      if (target && contextPanelRef.current?.contains(target)) return;
      if (target && contextChipRef.current?.contains(target)) return;
      setContextOpen(false);
    };
    // A scroll is not a dismissal: the timeline follows a streaming turn, so
    // closing here would tear the panel away while the model is still writing.
    // Keep it glued to its chip instead, and close only once the chip itself is
    // hidden or has scrolled out of the viewport.
    const onScroll = (e: Event) => {
      const panel = contextPanelRef.current;
      const chip = contextChipRef.current;
      if (!panel || !chip) return;
      if (e.target instanceof Node && panel.contains(e.target)) return;
      const rect = chip.getBoundingClientRect();
      const offscreen =
        (rect.width === 0 && rect.height === 0) ||
        rect.bottom <= 0 ||
        rect.top >= window.innerHeight;
      if (offscreen) {
        setContextOpen(false);
        return;
      }
      placeContextPanel(panel, rect);
      setContextPanelReady(true);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setContextOpen(false);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [contextOpen]);

  // Another chat has no rows of its own to show: the panel follows its chat.
  useEffect(() => setContextOpen(false), [activeSession?.id]);
  useEffect(() => {
    if (!contextDisplay) setContextOpen(false);
  }, [contextDisplay]);

  const modePicker =
    showMode && !renderSkeleton ? (
      <div ref={modeRef} className={styles.composerMode}>
        <OptionPicker
          variant="quiet"
          placement="up"
          menuTitle={t("modes.label")}
          value={
            modeSwitcher.some((m) => m.value === sessionMode)
              ? sessionMode
              : (modeSwitcher[0]?.value ?? "agent")
          }
          disabled={composerLocked}
          onChange={(v) => void onModeChange(v)}
          options={modeSwitcher.map((m) => ({
            value: m.value,
            label: modeLabel(m.value, m.name),
          }))}
        />
      </div>
    ) : null;

  return (
    <div
      ref={shellRef}
      className={`${styles.composerMetaShell} ${isDesktop ? styles.composerMetaShellDesktop : ""} ${
        !renderSkeleton && !isDesktop && composerMetaEdge.left ? styles.composerMetaFadeLeft : ""
      } ${!renderSkeleton && !isDesktop && composerMetaEdge.right ? styles.composerMetaFadeRight : ""}`}
    >
      <div
        ref={scrollRef}
        className={`${styles.composerMeta} ${isDesktop ? styles.composerMetaDesktop : ""}`}
        aria-busy={renderSkeleton || undefined}
      >
        <div ref={startRef} className={styles.composerMetaStart}>
          {renderSkeleton ? (
            <>
              <span
                className={styles.metaChipSkeleton}
                style={{ "--w": "7.2rem" } as CSSProperties}
                aria-hidden
              />
              <span
                className={styles.metaChipSkeleton}
                style={{ "--w": "6.4rem" } as CSSProperties}
                aria-hidden
              />
              <span
                className={styles.metaChipSkeleton}
                style={{ "--w": "4.2rem" } as CSSProperties}
                aria-hidden
              />
              <span
                className={styles.metaChipSkeleton}
                style={{ "--w": "5.6rem" } as CSSProperties}
                aria-hidden
              />
            </>
          ) : (
            chipItems.map((item, index) => {
              const hidden =
                isDesktop && !measuring && visibleCount !== null && index >= visibleCount;
              const min = chipMinWidth(item.id, chipOptions);
              const shrinkable =
                isDesktop &&
                !measuring &&
                compressing &&
                min > 0 &&
                (chipWidthsRef.current.get(item.id) ?? 0) > min;
              return (
                <div
                  key={item.id}
                  ref={(el) => {
                    if (el) chipRefs.current.set(item.id, el);
                    else chipRefs.current.delete(item.id);
                  }}
                  className={
                    hidden
                      ? styles.composerMetaChipHidden
                      : `${styles.composerMetaChipWrap}${
                          shrinkable ? ` ${styles.composerMetaChipShrinkable}` : ""
                        }`
                  }
                  style={
                    shrinkable
                      ? ({ "--chip-min-width": `${min}px` } as CSSProperties)
                      : undefined
                  }
                >
                  {item.node}
                </div>
              );
            })
          )}
          {!renderSkeleton && trailing && !isDesktop ? (
            <div className={`${styles.composerMetaChipWrap} ${styles.composerMetaTrailing}`}>
              {trailing}
            </div>
          ) : null}
          {!renderSkeleton && isDesktop && overflowCount > 0 ? (
            <button
              ref={moreBtnRef}
              type="button"
              className={styles.composerMetaMoreBtn}
              aria-expanded={overflowOpen}
              aria-haspopup="menu"
              title={t("chat.metaChipsMoreTitle", { count: overflowCount })}
              onClick={(e) => {
                if (overflowOpen) setOverflowOpen(false);
                else openOverflowMenu(e.currentTarget);
              }}
            >
              {t("chat.metaChipsMore", { count: overflowCount })}
            </button>
          ) : null}
        </div>
        {renderSkeleton ? (
          <span
            className={`${styles.metaChipSkeleton} ${styles.metaChipSkeletonMode}`}
            style={{ "--w": "4.8rem" } as CSSProperties}
            aria-hidden
          />
        ) : (
          modePicker
        )}
      </div>

      {!renderSkeleton && !isDesktop && composerMetaEdge.right ? (
        <span className={styles.composerMetaMore} aria-hidden>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none">
            <path
              d="M9 6l6 6-6 6"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      ) : null}

      {contextOpen && contextDisplay
        ? createPortal(
            <div
              ref={contextPanelRef}
              className={styles.contextTokenPanel}
              style={{ visibility: contextPanelReady ? "visible" : "hidden" }}
              role="dialog"
              aria-label={t("chat.contextTokensTitle")}
            >
              <div className={styles.contextTokenHead}>
                <span>{t("chat.contextTokensTitle")}</span>
                {contextDisplay.advancedRows.length ? (
                  <button
                    type="button"
                    className={styles.contextTokenMore}
                    aria-expanded={contextAdvanced}
                    onClick={() => setContextAdvanced((open) => !open)}
                  >
                    {contextAdvanced
                      ? t("chat.contextTokensAdvancedHide")
                      : t("chat.contextTokensAdvanced")}
                  </button>
                ) : null}
              </div>
              <dl className={styles.contextTokenList}>
                {(contextAdvanced
                  ? [...contextDisplay.rows, ...contextDisplay.advancedRows]
                  : contextDisplay.rows
                ).map((row) => (
                  <div className={styles.contextTokenRow} key={row.id}>
                    <dt className={styles.contextTokenKey} title={row.hint}>
                      {row.label}
                    </dt>
                    <dd className={styles.contextTokenVal}>{row.value}</dd>
                  </div>
                ))}
              </dl>
            </div>,
            document.body,
          )
        : null}

      {bgOpen && chatBgJobs.length > 0
        ? createPortal(
            <div
              ref={bgPanelRef}
              className={`${styles.contextTokenPanel} ${styles.bgPanel}`}
              style={{ visibility: bgPanelReady ? "visible" : "hidden" }}
              role="dialog"
              aria-label={t("bg.chipHint")}
            >
              <div className={styles.contextTokenHead}>{t("bg.title")}</div>
              <ul className={styles.bgList}>
                {chatBgJobs.map((job) => (
                  <li key={job.id} className={styles.bgItem}>
                    <span
                      className={`${styles.bgDot}${
                        job.status === "running"
                          ? ` ${styles.bgDotRunning}`
                          : job.status === "failed"
                            ? ` ${styles.bgDotFailed}`
                            : ""
                      }`}
                      aria-hidden
                    />
                    <span className={styles.bgItemText} title={job.script}>
                      {job.label}
                    </span>
                    <span className={styles.bgItemTime}>
                      {formatDuration(
                        (job.endedAt ?? Date.now()) - job.startedAt,
                        settings.locale ?? "en",
                        t,
                      )}
                    </span>
                    {job.status === "running" ? (
                      <button
                        type="button"
                        className={styles.bgStop}
                        title={t("bg.stop")}
                        aria-label={`${t("bg.stop")}: ${job.label}`}
                        onClick={() => {
                          void stopBackgroundJob(job.id).catch((err: unknown) =>
                            showToast(
                              t("bg.stopFailed", {
                                error: err instanceof Error ? err.message : String(err),
                              }),
                              { tone: "danger" },
                            ),
                          );
                        }}
                      >
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
                          <path
                            d="M7 7l10 10M17 7 7 17"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                          />
                        </svg>
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className={styles.bgAll}
                onClick={() => {
                  setBgOpen(false);
                  navigate("/tasks");
                }}
              >
                {t("bg.allTasks")}
              </button>
            </div>,
            document.body,
          )
        : null}

      <ModeMenu
        anchor={modeMenuAnchor}
        mode={promptMode}
        onPick={onPickPromptMode}
        onClose={closeModeMenu}
        variant="comfortable"
      />

      {overflowOpen && overflowItems.length > 0
        ? createPortal(
            <div
              ref={menuRef}
              className={styles.composerMetaOverflowMenu}
              style={{ visibility: overflowMenuReady ? "visible" : "hidden" }}
              role="menu"
            >
              {overflowItems.map((item) => (
                <div
                  key={item.id}
                  className={styles.composerMetaOverflowItem}
                  role="none"
                  onClick={() => setOverflowOpen(false)}
                >
                  {item.node}
                </div>
              ))}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
