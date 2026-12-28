import { Link, useNavigate } from "react-router-dom";
import { createPortal } from "react-dom";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  Fragment,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type FormEvent,
  type MouseEvent,
  type ReactNode,
  type CSSProperties,
  type RefObject,

} from "react";
import {
  isGenericToolTitle,
  isPlaceholderSubagentTitle,
  isSubagentToolCall,
  migrateModelParamValues,
  toolDisplayTitle,
  modelForProvider,
  modelForSession,
  modelParamsForSession,
  resolveParamsForModel,
  pushRecentModel,
  type AgentMode,
  type MessageDto,
  type MessagePartDto,
  type ModelParamDto,
  type SessionDetailDto,
  type SlashCommandDto,
  isShellSession,
  effectiveMcpServers,
  isProtocolPlaceholder,
  isBackgroundJobNote,
  parseBackgroundJobNote,
  type AttachSource,
  type BackgroundJobNote,
  type BackgroundJobNoteStatus,
} from "@acpio/shared";
import { api } from "../lib/api";
import { harnessNamesForCopy, isAgentUsable, usableAgentIds } from "../lib/harness";
import { planReasoningCollapseScroll } from "../lib/reasoningCollapseScroll";
import { composerCaretOnFirstLine, composerCaretOnLastLine } from "../lib/composerCaretLines";
import {
  STICK_ECHO_MS,
  followsThreadBottom,
  scrollHandsThreadToReader,
  showsJumpToLatest,
  threadScrollRearmsBottom,
} from "../lib/chatScroll";
import { useLocale, useT } from "../lib/i18n";
import { useBrowserLocation } from "../lib/usePathname";
import { FALLBACK_CHAT_PANES } from "../lib/chatPanes";
import {
  discardComposerPaneWork,
  newComposerPaneKey,
  readComposerDraft,
  readComposerDraftFiles,
  setComposerAttachments,
  setComposerDraft,
  setComposerDraftFiles,
} from "../lib/composerDrafts";
import { splitLinkNames } from "../lib/linkNames";
import { isLargePastedText, pastedTextFileName } from "../lib/pasteAsFile";
import { useChatSplitAllowed, usePhonePanelLayout } from "../lib/panelLayout";
import { isTypingKey, useFixedMenuPlacement } from "../lib/menuPosition";
import { sanitizeCatalogModes, selectLiveSessionDetail, useAppStore, type PendingAttachment } from "../lib/store";
import { buildAgentTimeline, finalAnswerPart, isSingleItemTimeline, splitQuestionPreamble, stepsPartsStillLive, turnAnswerVisible, unansweredQuestionParts, type AgentQuestionItem, type AgentTimelineItem } from "../lib/assistantTurnTimeline.js";
import {
  formatDuration,
  partDurations,
  partTtfts,
  sumDurations,
  turnFirstTokenMs,
} from "../lib/partTiming.js";
import { messagePlainText } from "../lib/messageText.js";
import { buildPromptRailItems } from "../lib/promptRail.js";
import {
  readClosedPlanKeys,
  readDismissedPlanIds,
  rememberClosedPlan,
  rememberDismissedPlan,
} from "../lib/dismissedPlans.js";
import { AttachDialog } from "../components/AttachDialog";
import { ChatPromptRail } from "../components/ChatPromptRail";
import { PromptQueueBar } from "../components/PromptQueueBar";
import { McpChatDialog } from "../components/McpChatDialog";
import { submitDiagnosticsDump } from "../lib/diagnostics";
import {
  dominantLanguage,
  startReadAloud,
  stopReadAloud,
  stripMarkdownForSpeech,
} from "../lib/tts";
import { removeLikedMessage, saveLikedMessage } from "../lib/likedMessages";
import { AppDialog } from "../components/AppDialog";
import { ModelPicker } from "../components/ModelPicker";
import { HoverTip } from "../components/HoverTip";
import { SettingsNotice } from "../components/SettingsNotice";
import { ChatInlinePrompt } from "../components/ChatInlinePrompt";
import {
  ChatQuestionAnswered,
  ChatQuestionPrompt,
  type QuestionPromptPayload,
} from "../components/ChatQuestionPrompt";
import { PlanSidePanel, PlanTabButton } from "../components/PlanSidePanel";
import { ConsoleSidePanel } from "../components/ConsoleSidePanel";
import {
  ComposerGitBranchBar,
  GitComposerLoadingBar,
  useGitStatus,
  type GitChangesAgentCommand,
} from "../components/ComposerGitBar";
import { GitChangesSidePanel } from "../components/GitChangesSidePanel";
import { ComposerMetaChips } from "../components/ComposerMetaChips";
import { BoardTaskPeek } from "../components/BoardTaskPeek";
import {
  coercePlanPayload,
  collectPlanComments,
  emptyPlanComments,
  formatPlanComments,
  type PlanComment,
  type PlanComments,
  type PlanPayload,
} from "../components/PlanApprovalBody";
import { OptionPicker } from "../components/OptionPicker";
import {
  collectRecentCwds,
  CreateSessionFolderPicker,
} from "../components/CreateSessionFolderPicker";
import { MarkdownContent, MarkdownImage } from "../components/MarkdownContent";
import { ImageViewer, type ViewerPicture } from "../components/ImageViewer";
import { FileViewer } from "../components/FileViewer";
import { ShareLinkTip, useShareLinkTip } from "../components/ShareLinkTip";
import { SlashCommandMenu } from "../components/SlashCommandMenu";
import { chatLink } from "../lib/shareLink";
import { notifyTurnComplete } from "../lib/notify";
import { useFillPanelWhenChatTight } from "../lib/panelLayout";
import { canonicalCwd } from "@acpio/shared";
import { isImageFile } from "../lib/pathSegments";
import { openFileInEditor, openWorkspaceInEditor } from "../lib/fileOpen";
import { sessionTreeDisplayTitle } from "../lib/sessionTitle";
import {
  armMessageHotkey,
  messageHotkeyLabels,
  prefersHotkeyHints,
  registerMessageHotkeys,
  setMessageHotkeyHover,
  subscribeHotkeyHintPreference,
  updateMessageHotkeys,
  type MessageHotAction,
} from "../lib/messageHotkeys";
import { isTouchUi } from "../lib/pointerUi";
import { showToast } from "../lib/toast";
import { takeComposerAttachments } from "../lib/pendingComposerAttachments";
import {
  buildSlashInsertion,
  filterSlashCommands,
  findSlashCommand,
  getSlashContext,
  isSlashCommandReadyToSend,
  mergeSlashCommands,
  parseSlashCommandText,
  slashCommandRequiresInput,
  splitSlashCommandHighlight,
} from "../lib/slashCommands";
import { slashListStillLoading } from "../lib/sessionSlashCommands";
import {
  COMPOSER_MODES,
  COMPOSER_MODE_LABEL_KEY,
  composerModeOf,
  stripComposerMode,
  type ComposerMode,
} from "../lib/composerMode";
import { useShiftModeCycle } from "../lib/useShiftModeCycle";
import { shouldShowGitComposerUi } from "../lib/gitUi";
import { composerEditShortcuts } from "../lib/editShortcuts";
// The mode palette, read by the pill, the switcher and the sent message alike.
import "../lib/modeColors.css";
import styles from "./ChatPage.module.css";

const URL_RE = /https?:\/\/[^\s<>"')\]]+/g;

/** Split text into text and link segments, making URLs clickable. */
function renderThoughtText(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  URL_RE.lastIndex = 0;
  while ((match = URL_RE.exec(text)) !== null) {
    if (match.index > lastIdx) {
      parts.push(text.slice(lastIdx, match.index));
    }
    const url = match[0];
    parts.push(
      <span
        key={match.index}
        role="link"
        tabIndex={0}
        style={{ color: "var(--accent)", textDecoration: "underline", cursor: "pointer", textUnderlineOffset: "2px" }}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); window.open(url, "_blank", "noopener,noreferrer"); }}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); window.open(url, "_blank", "noopener,noreferrer"); } }}
      >
        {url}
      </span>,
    );
    lastIdx = match.index + url.length;
  }
  if (lastIdx < text.length) {
    parts.push(text.slice(lastIdx));
  }
  return parts;
}

/** Desktop-only: avoid popping the mobile keyboard during stream / scroll updates. */
function shouldAutoFocusComposer() {
  if (typeof window === "undefined") return true;
  return window.matchMedia("(pointer: fine)").matches;
}

const MSG_RATING_KEY = "acpio.msgRating.v1";
type MsgRating = "like" | "dislike";

function readMessageRating(messageId: string): MsgRating | null {
  try {
    const raw = localStorage.getItem(MSG_RATING_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, MsgRating>;
    return map[messageId] ?? null;
  } catch {
    return null;
  }
}

function writeMessageRating(messageId: string, rating: MsgRating | null) {
  try {
    const raw = localStorage.getItem(MSG_RATING_KEY);
    const map: Record<string, MsgRating> = raw ? JSON.parse(raw) : {};
    if (rating === null) delete map[messageId];
    else map[messageId] = rating;
    localStorage.setItem(MSG_RATING_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

function userMessageHistory(messages: MessageDto[]): Array<{ id: string; text: string }> {
  const out: Array<{ id: string; text: string }> = [];
  for (const msg of messages) {
    if (msg.role !== "user") continue;
    const text = messagePlainText(msg);
    // A background job's note is machine output that only travels as a prompt;
    // ↑ in the composer recalls what the reader wrote, never that.
    if (text && !isBackgroundJobNote(text)) out.push({ id: msg.id, text });
  }
  return out;
}

/**
 * One step of the composer's own undo: the text, its caret and where the
 * history cursor stood. A programmatic replacement (↑ recalling a sent prompt)
 * wipes the textarea's native undo history — React wrote the value — so the
 * draft it replaced survives only here.
 */
type ComposerSnapshot = {
  text: string;
  start: number;
  end: number;
  historyIndex: number;
  historyDraft: string;
};

const COMPOSER_UNDO_LIMIT = 100;

type MessageCtxHandle = {
  openAt: (x: number, y: number) => void;
};

function readDomSelection(): string {
  const value = window.getSelection()?.toString() ?? "";
  return value.trim() ? value : "";
}

async function copyTextToClipboard(value: string) {
  if (!value) return;
  await navigator.clipboard.writeText(value);
}

function selectionInsideMessage(messageId: string): boolean {
  const sel = window.getSelection();
  if (!sel?.rangeCount) return false;
  const node = sel.anchorNode;
  if (!node) return false;
  const el = node instanceof Element ? node : node.parentElement;
  const safeId = messageId.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return Boolean(el?.closest(`[data-msg-hotkey="${safeId}"]`));
}

/** The menu's shortcut labels live with the keys themselves
 *  (`messageHotkeyLabels`): the settings page lists the same table. */
function useShowHotkeyHints() {
  const [show, setShow] = useState(() => prefersHotkeyHints());
  useEffect(() => subscribeHotkeyHintPreference(() => setShow(prefersHotkeyHints())), []);
  return show;
}

function MsgMenuItem({
  label,
  shortcut,
  disabled,
  active,
  onClick,
  children,
}: {
  label: string;
  shortcut?: string;
  disabled?: boolean;
  /** The row is the state in force rather than an offer (a checked mode). */
  active?: boolean;
  onClick: () => void;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      aria-current={active ? "true" : undefined}
      className={styles.msgActionMenuItem}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
      <span className={styles.msgActionMenuLabel}>{label}</span>
      {active ? <IconCheck /> : null}
      {shortcut ? <span className={styles.msgActionMenuKbd}>{shortcut}</span> : null}
    </button>
  );
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  const units = ["Б", "КБ", "МБ", "ГБ"];
  let i = 0;
  let v = bytes;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 ? Math.round(v) : Math.round(v * 10) / 10} ${units[i]}`;
}

const MAX_ATTACH_COUNT = 8;
/** Ceiling on one attachment, the server's own (it pipes the body to disk, so
 *  this is a backstop against a runaway, not a judgement about the file). The
 *  old 15 MB refused a 16 MB log while the board pretended to take it. */
const MAX_ATTACH_SIZE = 1024 * 1024 * 1024;

/**
 * Attachment sitting in the composer. A pasted image gets its chip (and a
 * local preview) on the paste event itself — the chip is created in
 * "uploading" state and the server path is filled in when the upload lands,
 * so the UI never waits for the network.
 */
type ComposerAttachment = {
  id: string;
  name: string;
  /** Staged path on the server; null while (or if) the upload has not landed. */
  path: string | null;
  /** What this file is in the composer text — its name alone (see
   *  `composerAttachmentText`). Known before the upload: the name is. */
  link?: string;
  size: number;
  status: "uploading" | "ready" | "error";
  error?: string;
  /** Object URL of the local file — instant preview, no server round-trip. */
  previewUrl?: string;
  /** Where its bytes can be read before it is sent: the blob above, or the
   *  session's own route for a file the server already holds. */
  viewUrl?: string;
  /** The queue row it came from owns it: rewriting the row cannot drop it. */
  locked?: boolean;
};

/** Where a file already on the server is read: the chat's own route by path —
 *  the same one a staged chip is committed to at send (see `readyAttachments`). */
function stagedFileUrl(sessionId: string | null, path: string): string | null {
  if (!sessionId || !path) return null;
  return `/api/sessions/${encodeURIComponent(sessionId)}/file?path=${encodeURIComponent(path)}&inline=1`;
}

let composerAttachmentSeq = 0;

function nextComposerAttachmentId(): string {
  composerAttachmentSeq += 1;
  return `attach-${composerAttachmentSeq}`;
}

/** Composer attachments that are staged and therefore sendable. */
function readyAttachments(files: ComposerAttachment[]): PendingAttachment[] {
  return files.flatMap((f) => (f.status === "ready" && f.path ? [{ name: f.name, path: f.path }] : []));
}

/** Every file the clipboard carries — a screenshot, a document, an archive.
 *  Text paste is left to the browser: only real files are staged. */
function collectClipboardFiles(data: DataTransfer | null): File[] {
  if (!data) return [];
  const out: File[] = [];
  const seen = new Set<string>();
  const push = (file: File | null) => {
    if (!file) return;
    const key = `${file.name}:${file.size}:${file.type}:${file.lastModified}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(file);
  };
  if (data.files?.length) {
    for (const file of data.files) push(file);
  }
  if (out.length === 0 && data.items) {
    for (const item of data.items) {
      if (item.kind === "file") push(item.getAsFile());
    }
  }
  return out;
}

/** Whether a drag carries files, as opposed to the app's own row drags. */
function dragHasFiles(data: DataTransfer | null): boolean {
  return Array.from(data?.types ?? []).includes("Files");
}

function extForImageMime(mime: string): string {
  switch (mime.toLowerCase()) {
    case "image/jpeg":
    case "image/jpg":
      return ".jpg";
    case "image/gif":
      return ".gif";
    case "image/webp":
      return ".webp";
    case "image/bmp":
      return ".bmp";
    case "image/avif":
      return ".avif";
    default:
      return ".png";
  }
}

function clipboardImageName(file: File, index: number): string {
  const ext = extForImageMime(file.type || "image/png");
  const raw = (file.name || "").trim();
  if (raw && raw !== "image.png" && raw !== "image.jpg") {
    return raw.includes(".") ? raw : `${raw}${ext}`;
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  return `clipboard-${stamp}${index > 0 ? `-${index + 1}` : ""}${ext}`;
}

/** Extensions for the non-image MIME types a clipboard blob can arrive as;
 *  the server falls back to the name (or `.bin`) for anything else. */
const FILE_EXT_BY_MIME: Record<string, string> = {
  "text/plain": ".txt",
  "text/markdown": ".md",
  "text/csv": ".csv",
  "text/html": ".html",
  "application/json": ".json",
  "application/pdf": ".pdf",
  "application/zip": ".zip",
  "application/gzip": ".gz",
  "application/x-tar": ".tar",
  "application/msword": ".doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
  "application/vnd.ms-excel": ".xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
  "application/vnd.ms-powerpoint": ".ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
  "audio/mpeg": ".mp3",
  "audio/wav": ".wav",
  "audio/ogg": ".ogg",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
};

/**
 * Name for a pasted file. An image keeps the clipboard naming above; any other
 * file is copied from the file manager with its real name, so that one is kept
 * as it arrived (the server appends an extension from the MIME type when the
 * name has none) and only a nameless blob gets a timestamped name.
 */
function clipboardFileName(file: File, index: number): string {
  if (file.type.startsWith("image/")) return clipboardImageName(file, index);
  const raw = (file.name || "").trim();
  if (raw) return raw;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const ext = FILE_EXT_BY_MIME[file.type.toLowerCase()] ?? "";
  return `file-${stamp}${index > 0 ? `-${index + 1}` : ""}${ext}`;
}

/** Picked files keep their real name; the server appends an extension from the
 *  MIME type when a nameless file has none. */
function deviceFileName(file: File, index: number): string {
  const raw = (file.name || "").trim();
  if (raw) return raw;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  return `file-${stamp}${index > 0 ? `-${index + 1}` : ""}`;
}

/**
 * What a staged file is in the composer text: its own name, nothing else.
 *
 * The field is where the reader types, and the path a staged upload has —
 * `.acpio-attachments/<session id>/<name>` — is a UUID's worth of noise that
 * names nothing they chose; a markdown link written around the name is syntax
 * in a place that shows text. So the field says the name, the same text is
 * painted as a link under the caret (see `ComposerMirror`), and the message
 * says it too (see `UserMessage`) — while the address behind it is written
 * where only the agent reads it, on the server (see `runPrompt`).
 */
function composerAttachmentText(name: string): string {
  return name;
}

/** The names the chips above the composer put into its text, one per file. */
function attachmentLinksOf(files: ComposerAttachment[]): string[] {
  return files.map((file) => file.link ?? composerAttachmentText(file.name));
}

/** Whether the composer holds nothing but such links: a staged file names
 *  itself in the text, which is not the reader asking to send a prompt. A link
 *  into a chat's attachment folder counts on its own — a draft restored after
 *  a reload keeps its text, but never the chips that wrote it. */
function isOnlyAttachmentLinks(value: string, links: string[]): boolean {
  let rest = value;
  for (const link of links) rest = rest.split(link).join(" ");
  return (
    rest
      // A link a message carries or an older draft spells out: the name alone
      // is already stripped above, through the list of names the chips hold.
      .replace(/\[([^\]]*)\]\((?:\1|\.acpio-attachments\/[^)\s]+)\)/g, " ")
      .trim().length === 0
  );
}

/** Take a link back out of the composer text — the file it named never landed,
 *  so the link would point at nothing. The separator that joined it to the
 *  text goes with it. */
function removeComposerLink(value: string, link: string): string {
  const at = value.indexOf(link);
  if (at < 0) return value;
  let start = at;
  let end = at + link.length;
  if (value[end] === " ") end += 1;
  else if (value[start - 1] === " ") start -= 1;
  return value.slice(0, start) + value.slice(end);
}

/**
 * The composer's own text, painted under the textarea.
 *
 * A textarea cannot colour a range of its text, and an attached file has to
 * read as the link it is: the name in the accent colour, underlined. So the
 * same text is drawn here with the names marked, while the textarea keeps what
 * a textarea is good at — the caret, the selection, the editing; its own text
 * is transparent (see `.pillInput`). The two boxes therefore have to agree on
 * every metric that moves a glyph: padding, font, wrapping, overflow. The
 * mirror is a scroll box of its own for exactly that reason — it grows a
 * scrollbar when the textarea does, so the text does not rewrap in one of them.
 */
function ComposerMirror({
  text,
  names,
  mirrorRef,
  onOpenName,
}: {
  text: string;
  names: string[];
  mirrorRef: RefObject<HTMLDivElement | null>;
  /** Opens the file a link in the field names. */
  onOpenName?: (name: string) => void;
}) {
  const t = useT();
  const parts = useMemo(() => splitLinkNames(text, names), [text, names]);
  return (
    <div ref={mirrorRef} className={styles.pillMirror} aria-hidden>
      {parts.map((part, i) =>
        part.link ? (
          <span
            key={i}
            className={styles.pillLink}
            title={t("chat.viewFile")}
            // The caret and the focus stay in the field: looking at the file
            // is not a click into the text.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onOpenName?.(part.text)}
          >
            {part.text}
          </span>
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
      {/* A trailing newline is a line the textarea reserves and a div does not. */}
      {text.endsWith("\n") ? "\u200b" : null}
    </div>
  );
}

function MessageArticle({
  msg,
  noteParts,
  isLiveAssistant,
  turnActive,
  stepsStreaming,
  onEditUser,
  onRegenerate,
  activeSession,
  autoExpandSteps,
  stepsGlobalTick,
  keepComposerFocus,
  textareaRef,
  onSlashCommandClick,
}: {
  msg: MessageDto;
  /** Settled background jobs folded into this turn as its own last steps
   *  (see `foldedNotes` in the thread). */
  noteParts?: MessagePartDto[];
  isLiveAssistant: boolean;
  turnActive: boolean;
  stepsStreaming: boolean;
  onEditUser: (messageId: string, value: string) => void;
  onRegenerate: () => void;
  activeSession: SessionDetailDto | null;
  autoExpandSteps: boolean;
  stepsGlobalTick: number;
  keepComposerFocus: RefObject<boolean>;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  onSlashCommandClick?: (command: string) => void;
}) {
  // A settled background job reaches the chat as a prompt — the agent has to be
  // woken with it — so it is a user message on the wire. It is not the reader's
  // own text, and it does not read as one: see {@link BackgroundNoteMessage}.
  const t = useT();
  const note = msg.role === "user" ? parseBackgroundJobNote(messagePlainText(msg)) : null;
  const chatQuestion =
    msg.role === "user" && !note ? parseChatQuestionNote(messagePlainText(msg)) : null;
  const chatNote =
    msg.role === "user" && !note && !chatQuestion ? parseChatDoneNote(messagePlainText(msg)) : null;
  // A line another chat or a stage move wrote into this transcript reads as
  // the harness's, not as the reader's: the badge says who spoke.
  const origin = msg.role === "user" && msg.origin && msg.origin !== "human" ? msg.origin : null;
  return (
    <article
      key={msg.id}
      data-message-id={msg.id}
      className={`${styles.msg} ${styles[msg.role]} ${note || chatNote || chatQuestion ? styles.note : ""} ${isLiveAssistant ? styles.live : ""}`}
      onMouseEnter={() => setMessageHotkeyHover(msg.id)}
      onMouseLeave={() => setMessageHotkeyHover(null)}
      onMouseDown={(e) => {
        // A click is an aim at this message even when a word was typed over it
        // since the pointer arrived (see `armMessageHotkey`).
        if (e.button === 0) armMessageHotkey(msg.id);
        if (!keepComposerFocus.current) return;
        const target = e.target as HTMLElement;
        if (target.closest("button,a,input,textarea")) return;
        const onUp = () => {
          window.removeEventListener("mouseup", onUp);
          const sel = window.getSelection();
          if (sel && !sel.isCollapsed && sel.toString().trim()) return;
          textareaRef.current?.focus({ preventScroll: true });
        };
        window.addEventListener("mouseup", onUp);
      }}
    >
      {msg.role === "user" ? (
        note ? (
          <BackgroundNoteMessage message={msg} note={note} />
        ) : chatQuestion ? (
          <div className={styles.noteMsg}>
            <ChatQuestionNoteCard note={chatQuestion} />
          </div>
        ) : chatNote ? (
          <div className={styles.noteMsg}>
            <ChatNoteCard note={chatNote} />
          </div>
        ) : (
          <>
            {origin ? (
              <span
                className={styles.originBadge}
                data-origin={origin}
                title={origin === "orchestrator" ? t("boardWs.originOrch") : origin}
              >
                {originLabel(origin)}
              </span>
            ) : null}
            <UserMessage message={msg} onEdit={onEditUser} onSlashCommandClick={onSlashCommandClick} />
          </>
        )
      ) : msg.role === "system" ? (
        <SettingsNotice message={msg} />
      ) : (
        <AssistantParts
          message={msg}
          noteParts={noteParts}
          session={activeSession}
          onRegenerate={onRegenerate}
          turnActive={turnActive}
          stepsStreaming={stepsStreaming}
          autoExpandSteps={autoExpandSteps}
          stepsGlobalTick={stepsGlobalTick}
        />
      )}
    </article>
  );
}

/** A file a message carries, as its own text and its chip name it. */
type MessageFile = {
  name: string;
  /** The session's route to the bytes — the viewer adds `?inline=1` to it. */
  href: string;
  size: number;
  /** Its path on disk: what the code pane opens, when the reader sends clicks there. */
  path: string;
  sessionId: string;
};

function highlightUserText(
  text: string,
  knownNames?: Iterable<string>,
  onSlashClick?: (command: string) => void,
  slashClickTitle?: string,
  /** Files this message carries: their names in the text are links to them. */
  attachments: MessageFile[] = [],
  /** The message's pictures, in reading order: a name opens the viewer on its own. */
  pictures: ViewerPicture[] = [],
) {
  return splitSlashCommandHighlight(text, knownNames).map((seg, i) =>
    seg.kind === "command" ? (
      onSlashClick ? (
        <button
          key={`${i}-${seg.value}`}
          type="button"
          className={styles.userSlashCmd}
          title={slashClickTitle}
          aria-label={slashClickTitle ? `${slashClickTitle}: ${seg.value}` : seg.value}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onSlashClick(seg.value);
          }}
        >
          {seg.value}
        </button>
      ) : (
        <span key={`${i}-${seg.value}`} className={styles.userSlashCmd}>
          {seg.value}
        </span>
      )
    ) : (
      <Fragment key={i}>{linkifyUserText(seg.value, attachments, i, pictures)}</Fragment>
    ),
  );
}

/** The runs of a message's text, an attached file's own name made a link. */
function linkifyUserText(
  value: string,
  attachments: MessageFile[],
  keyPrefix: number,
  pictures: ViewerPicture[] = [],
): ReactNode {
  if (attachments.length === 0) return value;
  return splitLinkNames(
    value,
    attachments.map((file) => file.name),
  ).map((run, i) => {
    if (!run.link) return <Fragment key={`${keyPrefix}-${i}`}>{run.text}</Fragment>;
    const picture = pictures.findIndex((p) => p.alt === run.text);
    if (picture >= 0) {
      return (
        <UserFilePictureLink
          key={`${keyPrefix}-${i}`}
          name={run.text}
          pictures={pictures}
          startIndex={picture}
        />
      );
    }
    const file = attachments.find((f) => f.name === run.text);
    // A name the message itself no longer carries (a part removed by an edit)
    // stays plain text: a link to nothing is worse than no link.
    return file ? (
      <UserFileLink key={`${keyPrefix}-${i}`} file={file} />
    ) : (
      <Fragment key={`${keyPrefix}-${i}`}>{run.text}</Fragment>
    );
  });
}

/**
 * An attached file's name in a message. A file that is no picture opens where
 * its chip does — the code pane when that is where the reader sends clicks and
 * the pane can hold the file, else the viewer — instead of leaving the app as a
 * browser tab or a download.
 */
function UserFileLink({ file }: { file: MessageFile }) {
  const [viewing, setViewing] = useState(false);
  return (
    <>
      <button
        type="button"
        className={styles.userFileLink}
        title={file.name}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={() => {
          if (file.path && openFileInEditor({ path: file.path, sessionId: file.sessionId })) return;
          setViewing(true);
        }}
      >
        {file.name}
      </button>
      {viewing
        ? createPortal(
            <FileViewer
              file={{ name: file.name, url: `${file.href}?inline=1`, size: file.size }}
              onClose={() => setViewing(false)}
            />,
            document.body,
          )
        : null}
    </>
  );
}

/** An attached picture's name in a message: it opens under the same viewer the
 *  agent's own images get, not a bare tab with the raw file. */
function UserFilePictureLink({
  name,
  pictures,
  startIndex,
}: {
  name: string;
  pictures: ViewerPicture[];
  startIndex: number;
}) {
  const [viewing, setViewing] = useState(false);
  return (
    <>
      <button
        type="button"
        className={styles.userFileLink}
        title={name}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={() => setViewing(true)}
      >
        {name}
      </button>
      {viewing
        ? createPortal(
            <ImageViewer
              pictures={pictures}
              startIndex={startIndex}
              onClose={() => setViewing(false)}
            />,
            document.body,
          )
        : null}
    </>
  );
}

function UserMessage({
  message,
  onEdit,
  onSlashCommandClick,
}: {
  message: MessageDto;
  onEdit: (messageId: string, text: string) => void;
  onSlashCommandClick?: (command: string) => void;
}) {
  const t = useT();
  const text = messagePlainText(message);
  // A prompt sent in a mode carries the skill that runs it as its first token.
  // The token is not the reader's text: the bubble shows what they wrote and
  // the badge above it says which mode did the work.
  const mode = composerModeOf(text);
  const ctxRef = useRef<MessageCtxHandle | null>(null);
  const fileParts = message.parts.filter((p) => p.type === "file");
  const textParts = message.parts.filter((p) => p.type === "text");
  /** Two or more files would stack a preview per image into a tall block, so
   *  they collapse into the bare chips: paperclip, name, download. */
  const compactFiles = fileParts.length > 1;
  /** The message's own pictures, so a click on one opens the viewer instead of
   *  a tab — the same look the agent's images get. */
  const pictures: ViewerPicture[] = fileParts.flatMap((p) => {
    const name = String(p.payload.name ?? "").trim();
    const fileId = String(p.payload.fileId ?? "").trim();
    if (!name || !fileId || !isImageFile(name)) return [];
    return [
      {
        src: `/api/sessions/${encodeURIComponent(message.sessionId)}/attachments/${encodeURIComponent(fileId)}?inline=1`,
        alt: name,
      },
    ];
  });

  if (!text && fileParts.length === 0) return null;

  // The reader rewrote this bubble: the server keeps the moment, so the mark
  // survives a reload and reads the same in every tab.
  const editedAt = message.editedAt ? new Date(message.editedAt) : null;
  const editedTitle =
    editedAt && !Number.isNaN(editedAt.getTime()) ? editedAt.toLocaleString() : undefined;

  // The files this message carries, by the name its text says: the message
  // reads like the field that wrote it — the name as a link — and the address
  // behind it is this message's own file part.
  const attachments = fileParts.flatMap((p) => {
    const name = String(p.payload.name ?? "").trim();
    const fileId = String(p.payload.fileId ?? "").trim();
    if (!name || !fileId) return [];
    return [
      {
        name,
        href: `/api/sessions/${encodeURIComponent(message.sessionId)}/attachments/${encodeURIComponent(fileId)}`,
        size: Number(p.payload.size ?? 0),
        path: typeof p.payload.path === "string" ? p.payload.path : "",
        sessionId: message.sessionId,
      },
    ];
  });

  const body = text ? (
    // A message a mode sent wears that mode's colour as its whole face — the
    // tint is the indicator, and the name sits quietly inside it. Agent mode
    // leaves the bubble exactly as it always was.
    <div
      className={styles.userBubble}
      contentEditable={false}
      suppressContentEditableWarning
      data-composer-mode={mode === "agent" ? undefined : mode}
    >
      {mode === "agent" ? null : (
        <span className={styles.userModeLabel}>{t(COMPOSER_MODE_LABEL_KEY[mode])}</span>
      )}
      {textParts.map((part, index) => (
        <div key={part.id}>
          {highlightUserText(
            index === 0 ? stripComposerMode(String(part.payload.text ?? "")) : String(part.payload.text ?? ""),
            undefined,
            onSlashCommandClick,
            t("common.insertSlashCommand"),
            attachments,
            pictures,
          )}
        </div>
      ))}
    </div>
  ) : null;

  return (
    <div
      className={styles.userMsg}
      data-msg-hotkey={message.id}
      onContextMenu={(e) => {
        // Mobile: keep native long-press text selection; no custom menu.
        if (isTouchUi()) return;
        const target = e.target as HTMLElement;
        if (target.closest("a, button, input, textarea")) return;
        e.preventDefault();
        ctxRef.current?.openAt(e.clientX, e.clientY);
      }}
    >
      {body}
      {fileParts.length > 0 ? (
        <div
          className={`${styles.userFiles} ${compactFiles ? styles.userFilesCompact : ""}`.trim()}
          data-variant={compactFiles ? "compact" : "full"}
        >
          {fileParts.map((p) => {
            const name = String(p.payload.name ?? "file");
            return (
              <UserFileItem
                key={p.id}
                part={p}
                sessionId={message.sessionId}
                compact={compactFiles}
                pictures={pictures}
                startIndex={pictures.findIndex((picture) => picture.alt === name)}
              />
            );
          })}
        </div>
      ) : null}
      {message.editedAt ? (
        <span className={styles.editedMark} title={editedTitle}>
          {t("chat.messageEdited")}
        </span>
      ) : null}
      <UserMessageActions
        messageId={message.id}
        // The reader's own words, so a copy carries them and an edit reopens
        // them; the mode is re-applied on the way out (`withComposerMode`).
        text={stripComposerMode(text)}
        createdAt={message.createdAt}
        onEdit={() => onEdit(message.id, stripComposerMode(text))}
        ctxRef={ctxRef}
      />
    </div>
  );
}

/** Status chip of a note block: the colour says whether the job is worth a look. */
const NOTE_STATUS_TONE: Record<BackgroundJobNoteStatus, string> = {
  exited: "noteChipOk",
  failed: "noteChipBad",
  killed: "noteChipMuted",
  running: "noteChipLive",
  unknown: "noteChipMuted",
};

/**
 * A completed background job, as the runner handed it to the chat: a header
 * line («task, how it ended, what ran») that opens into the command, the log
 * path and the output tail. Machine output, so it is left-aligned with the
 * answers rather than shaped like the reader's own bubble.
 *
 * The same card is drawn wherever a note can appear: inside the turn that took
 * it (a `note` part, the common case) and as a message of its own, which is
 * what a note that had to start a turn of its own becomes.
 */
function BackgroundNoteCard({ note }: { note: BackgroundJobNote }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const statusLabel =
    note.status === "exited"
      ? t("bg.statusExited")
      : note.status === "failed"
        ? t("bg.statusFailed")
        : note.status === "killed"
          ? t("bg.statusKilled")
          : note.status === "running"
            ? t("bg.statusRunning")
            : "";

  return (
    <div className={`${styles.noteCard} ${open ? styles.noteCardOpen : ""}`}>
      <button
        type="button"
        className={styles.noteHead}
        aria-expanded={open}
        title={open ? t("common.toolCollapse") : t("common.toolExpand")}
        onClick={() => setOpen((v) => !v)}
      >
        <span className={styles.noteChevron} data-open={open ? "true" : undefined}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
            <path
              d="M9 6l6 6-6 6"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
        <span className={styles.noteIcon} aria-hidden>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
            <rect x="3" y="4" width="18" height="16" rx="2.5" stroke="currentColor" strokeWidth="1.7" />
            <path
              d="M7 9l2.5 2.5L7 14M12 15h5"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
        <span className={styles.noteTitle}>{t("bg.noteTitle")}</span>
        {note.label ? <span className={styles.noteLabel}>«{note.label}»</span> : null}
        {statusLabel ? (
          <span className={`${styles.noteChip} ${styles[NOTE_STATUS_TONE[note.status]]}`}>
            {statusLabel}
          </span>
        ) : null}
        <span className={styles.noteSpacer} />
        {note.exitCode ? (
          <span className={styles.noteMeta}>
            {t("bg.exitCode")} {note.exitCode}
          </span>
        ) : null}
        {note.elapsed ? <span className={styles.noteMeta}>{note.elapsed}</span> : null}
        {note.id ? <span className={styles.noteMeta}>{note.id}</span> : null}
      </button>
      {open ? (
        <div className={styles.noteBody}>
          {note.command ? (
            <div className={styles.noteField}>
              <span className={styles.noteFieldLabel}>{t("bg.noteCommand")}</span>
              <code className={styles.noteCode}>{note.command}</code>
            </div>
          ) : null}
          {note.logPath ? (
            <div className={styles.noteField}>
              <span className={styles.noteFieldLabel}>{t("bg.logPath")}</span>
              <code className={styles.noteCodeMuted}>{note.logPath}</code>
            </div>
          ) : null}
          <div className={styles.noteField}>
            <span className={styles.noteFieldLabel}>{t("bg.noteOutput")}</span>
            {note.output ? (
              <pre className={styles.noteOutput}>{note.output}</pre>
            ) : (
              <span className={styles.noteEmpty}>{t("bg.noteNoOutput")}</span>
            )}
          </div>
          {note.rest.length > 0 ? (
            <pre className={styles.noteOutput}>{note.rest.join("\n")}</pre>
          ) : null}
          {note.hint ? <div className={styles.noteHint}>{note.hint}</div> : null}
        </div>
      ) : null}
      </div>
  );
}

/** A finished turn of a child chat, as the server writes it into the owner's
 *  transcript: `[Чат] «<title>» (id <uuid>) закончил ход (status idle)…`. */
interface ChatDoneNote {
  id: string;
  title: string;
  status: "idle" | "error" | "waiting";
}

function parseChatDoneNote(text: string): ChatDoneNote | null {
  const m =
    /^\[(?:Чат|Chat)\]\s*[«"]([\s\S]*?)[»"]\s*\(id\s+([^()\s]+)\)[\s\S]*?\(status (idle|error|waiting)\)/i.exec(
      text.trimStart(),
    );
  if (!m) return null;
  return {
    title: m[1]!.trim(),
    id: m[2]!.trim(),
    status: m[3]!.toLowerCase() as ChatDoneNote["status"],
  };
}

/** A child chat's question, as the server relays it into the owner's
 *  transcript: `[Чат] «<title>» (id <uuid>) спрашивает и ждёт ответа:` then the
 *  question, a blank line, and how to answer. The answering line names the
 *  tools for the model — the reader gets the question itself. */
interface ChatQuestionNote {
  id: string;
  title: string;
  question: string;
}

function parseChatQuestionNote(text: string): ChatQuestionNote | null {
  const body = text.trim();
  const m =
    /^\[(?:Чат|Chat)\]\s*[«"]([\s\S]*?)[»"]\s*\(id\s+([^()\s]+)\)\s*(?:спрашивает и ждёт ответа|asks and waits for an answer)/i.exec(
      body,
    );
  if (!m) return null;
  const rest = body.slice(m[0].length).replace(/^:?\s*\n?/, "");
  // The paragraph after the blank line tells the model how to answer; it is
  // not the question and has no business in the card.
  const question = rest.split(/\n\s*\n/)[0]!.trim();
  return { title: m[1]!.trim(), id: m[2]!.trim(), question };
}

/** One chat, one card — wherever the orchestrator's history mentions a chat
 *  (the note about its finished turn, the row that opened it, its question), it
 *  draws this card; only the status chip inside says what the chat is doing
 *  right now. */
function ChatCard({
  id,
  title,
  status,
  children,
}: {
  id: string;
  title: string;
  status: string;
  children?: ReactNode;
}) {
  const t = useT();
  const selectSession = useAppStore((s) => s.selectSession);
  const chip =
    status === "running"
      ? { label: t("bg.chatNoteRunning"), tone: styles.noteChipLive }
      : status === "waiting"
        ? { label: t("bg.chatNoteWaiting"), tone: styles.noteChipLive }
        : status === "error"
          ? { label: t("bg.chatNoteError"), tone: styles.noteChipBad }
          : status === "closed"
            ? { label: t("bg.chatNoteClosed"), tone: styles.noteChipMuted }
            : status === "idle"
              ? { label: t("bg.chatNoteDone"), tone: styles.noteChipOk }
              : null;
  return (
    <div className={styles.noteCard}>
      <button
        type="button"
        className={styles.noteHead}
        title={t("boardWs.taskChatOpen")}
        onClick={() => void selectSession(id)}
      >
        <span className={styles.noteIcon} aria-hidden>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
            <path
              d="M4 7a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3h-6l-4 3.5V16H7a3 3 0 0 1-3-3V7Z"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinejoin="round"
            />
          </svg>
        </span>
        <span className={styles.noteTitle}>{t("bg.chatNoteTitle")}</span>
        <span className={styles.noteLabel}>«{title}»</span>
        {chip ? <span className={`${styles.noteChip} ${chip.tone}`}>{chip.label}</span> : null}
        <span className={styles.noteSpacer} />
        <span className={styles.noteMeta}>{id.slice(0, 8)}</span>
      </button>
      {children ? <div className={styles.noteBody}>{children}</div> : null}
    </div>
  );
}

/** The card for a turn-done note: the chat's card, with the status the note
 *  was written with. */
function ChatNoteCard({ note }: { note: ChatDoneNote }) {
  return <ChatCard id={note.id} title={note.title} status={note.status} />;
}

/** The card for a chat's question: the same card, its chip saying the chat is
 *  waiting, and the question the chat asks inside it. */
function ChatQuestionNoteCard({ note }: { note: ChatQuestionNote }) {
  return (
    <ChatCard id={note.id} title={note.title} status="waiting">
      <div className={styles.noteQuestion}>
        {note.question.split("\n").map((line, i) => (
          <div
            key={i}
            className={/^\s{2,}/.test(line) ? styles.noteQuestionSub : styles.noteQuestionLine}
          >
            {line.trim()}
          </div>
        ))}
      </div>
    </ChatCard>
  );
}

/** A note the chat had to deliver as a prompt: it is a message of its own, so
 *  it carries the message's own affordances (copy, time) around the card. */
function BackgroundNoteMessage({ message, note }: { message: MessageDto; note: BackgroundJobNote }) {
  const ctxRef = useRef<MessageCtxHandle | null>(null);
  const text = messagePlainText(message);
  return (
    <div
      className={styles.noteMsg}
      data-msg-hotkey={message.id}
      onContextMenu={(e) => {
        if (isTouchUi()) return;
        const target = e.target as HTMLElement;
        if (target.closest("a, button, input, textarea")) return;
        e.preventDefault();
        ctxRef.current?.openAt(e.clientX, e.clientY);
      }}
    >
      <BackgroundNoteCard note={note} />
      <UserMessageActions
        messageId={message.id}
        text={text}
        createdAt={message.createdAt}
        onEdit={() => {}}
        allowEdit={false}
        ctxRef={ctxRef}
      />
    </div>
  );
}

/**
 * One attached file under a user message. A raster image gets an inline
 * preview; when the file has been deleted from the session folder the preview
 * request 404s, so the broken-image icon is replaced by a short notice telling
 * the reader the file is gone (and the download link is dropped).
 */
function UserFileItem({
  part,
  sessionId,
  compact = false,
  pictures = [],
  startIndex = -1,
}: {
  part: MessagePartDto;
  sessionId: string;
  /** Chip only: no inline preview and no size line, for a message with many files. */
  compact?: boolean;
  /** The message's pictures: the preview opens them, this file first. */
  pictures?: ViewerPicture[];
  startIndex?: number;
}) {
  const t = useT();
  const [viewing, setViewing] = useState(false);
  /** The file under the file viewer — a picture goes to the picture one above. */
  const [fileViewing, setFileViewing] = useState(false);
  const name = String(part.payload.name ?? "file");
  const fileId = String(part.payload.fileId ?? "");
  const size = Number(part.payload.size ?? 0);
  const [missing, setMissing] = useState(false);
  const href = fileId
    ? `/api/sessions/${sessionId}/attachments/${encodeURIComponent(fileId)}`
    : undefined;
  const showPreview = Boolean(href) && isImageFile(name) && !compact;
  // The attachment's own path on disk — the file part stores it, the route above
  // reads the bytes by it — so the code pane can open the same file the chip
  // would have downloaded. A picture or a file outside the chat's folder is
  // refused there and keeps the download.
  const path = typeof part.payload.path === "string" ? part.payload.path : "";
  const chip = (
    <>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
        <path
          d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span className={styles.userFileMeta}>
        <span className={styles.userFileName}>{name}</span>
        {!compact && size > 0 ? (
          <span className={styles.userFileSize}>{formatBytes(size)}</span>
        ) : null}
      </span>
    </>
  );
  return (
    <div className={styles.userFileItem}>
      {showPreview ? (
        missing ? (
          <div className={styles.userFileMissing} role="note">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
              <path d="M3 3l18 18" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
              <path
                d="M21 15V5a2 2 0 0 0-2-2H9"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M3.59 3.59A2 2 0 0 0 3 5v14a2 2 0 0 0 2 2h14a2 2 0 0 0 1.41-.59"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M10.41 10.41a2 2 0 1 1-2.83-2.83M18 12l3 3M13.5 13.5 6 21"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span>{t("chat.attachmentDeleted")}</span>
          </div>
        ) : (
          <button
            type="button"
            className={styles.userFilePreviewWrap}
            title={name}
            onClick={() => setViewing(true)}
          >
            <img
              className={styles.userFilePreview}
              src={`${href}?inline=1`}
              alt={name}
              loading="lazy"
              onError={() => setMissing(true)}
            />
          </button>
        )
      ) : null}
      {href && !missing ? (
        <a
          className={styles.userFileChip}
          href={href}
          download={name}
          title={name}
          onClick={(e) => {
            // Where the reader sends a click (see lib/fileOpen.ts) wins over
            // anything this chip could draw: the code pane for a text file it
            // holds. A file that pane will not take opens where the git panel
            // would show it — the picture under the picture viewer, everything
            // else under the file viewer — instead of leaving the app as a
            // download.
            if (path && openFileInEditor({ path, sessionId })) {
              e.preventDefault();
              return;
            }
            e.preventDefault();
            if (isImageFile(name) && startIndex >= 0) setViewing(true);
            else setFileViewing(true);
          }}
        >
          {chip}
        </a>
      ) : (
        <span className={styles.userFileChip}>{chip}</span>
      )}
      {viewing && startIndex >= 0
        ? createPortal(
            <ImageViewer
              pictures={pictures}
              startIndex={startIndex}
              onClose={() => setViewing(false)}
            />,
            document.body,
          )
        : null}
      {fileViewing && href
        ? createPortal(
            <FileViewer
              file={{ name, url: `${href}?inline=1`, size }}
              onClose={() => setFileViewing(false)}
            />,
            document.body,
          )
        : null}
    </div>
  );
}

function MsgIcon({ children }: { children: ReactNode }) {
  return (
    <svg className={styles.msgActionIcon} viewBox="0 0 24 24" fill="none" aria-hidden>
      {children}
    </svg>
  );
}

/** The one checked row of the field's mode switcher. */
function IconCheck() {
  return (
    <MsgIcon>
      <path
        d="M5 12.5l4.5 4.5L19 7"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </MsgIcon>
  );
}

function IconCopy({ done = false }: { done?: boolean }) {
  if (done) {
    return (
      <MsgIcon>
        <path
          d="M5 13l4 4L19 7"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </MsgIcon>
    );
  }
  return (
    <MsgIcon>
      <rect x="8" y="8" width="13" height="13" rx="2.5" stroke="currentColor" strokeWidth="1.85" />
      <path
        d="M8 16H6.5A2.5 2.5 0 0 1 4 13.5v-9A2.5 2.5 0 0 1 6.5 2H15.5A2.5 2.5 0 0 1 18 4.5V8"
        stroke="currentColor"
        strokeWidth="1.85"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </MsgIcon>
  );
}

function IconEdit() {
  return (
    <MsgIcon>
      <path
        d="M4 20h4.8L20 8.8 15.2 4 4 15.2V20Z"
        stroke="currentColor"
        strokeWidth="1.85"
        strokeLinejoin="round"
      />
      <path d="M12.8 6.8 17.2 11.2" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" />
    </MsgIcon>
  );
}

/** Speaker glyph sized to match other 24×24 msg-action icons. */
function IconReadAloud() {
  return (
    <MsgIcon>
      <path
        d="M11 5 6 9H2v6h4l5 4V5Z"
        stroke="currentColor"
        strokeWidth="1.85"
        strokeLinejoin="round"
      />
      <path
        d="M15.5 8.5a5 5 0 0 1 0 7"
        stroke="currentColor"
        strokeWidth="1.85"
        strokeLinecap="round"
      />
      <path
        d="M19 5.5a9 9 0 0 1 0 13"
        stroke="currentColor"
        strokeWidth="1.85"
        strokeLinecap="round"
      />
    </MsgIcon>
  );
}

function IconPaste() {
  return (
    <MsgIcon>
      <path d="M9 3h6v4H9V3Z" stroke="currentColor" strokeWidth="1.85" strokeLinejoin="round" />
      <path
        d="M9 5H6.5A1.5 1.5 0 0 0 5 6.5v13A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5v-13A1.5 1.5 0 0 0 17.5 5H15"
        stroke="currentColor"
        strokeWidth="1.85"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </MsgIcon>
  );
}

function IconSelectAll() {
  return (
    <MsgIcon>
      <path
        d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"
        stroke="currentColor"
        strokeWidth="1.85"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </MsgIcon>
  );
}

function IconUndo() {
  return (
    <MsgIcon>
      <path
        d="M4 9h10.5a5.5 5.5 0 0 1 0 11H8"
        stroke="currentColor"
        strokeWidth="1.85"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="m8 5-4 4 4 4"
        stroke="currentColor"
        strokeWidth="1.85"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </MsgIcon>
  );
}

function IconRedo() {
  return (
    <MsgIcon>
      <path
        d="M20 9H9.5a5.5 5.5 0 0 0 0 11H16"
        stroke="currentColor"
        strokeWidth="1.85"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="m16 5 4 4-4 4"
        stroke="currentColor"
        strokeWidth="1.85"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </MsgIcon>
  );
}

function UserMessageActions({
  messageId,
  text,
  createdAt,
  onEdit,
  ctxRef,
  allowEdit = true,
}: {
  messageId: string;
  text: string;
  createdAt: string;
  onEdit: () => void;
  ctxRef?: RefObject<MessageCtxHandle | null>;
  /** A note the runner wrote is not the reader's text: no "edit and resend". */
  allowEdit?: boolean;
}) {
  const t = useT();
  const settings = useAppStore((s) => s.settings);
  const showHints = useShowHotkeyHints();
  const [copied, setCopied] = useState(false);
  const [ctxPos, setCtxPos] = useState<{ x: number; y: number } | null>(null);
  const [ctxSelection, setCtxSelection] = useState("");
  const menuRef = useRef<HTMLDivElement>(null);
  const runRef = useRef<(action: MessageHotAction) => boolean>(() => false);

  const copy = async () => {
    try {
      await copyTextToClipboard(text);
      setCopied(true);
      showToast(t("common.toastCopied"), { tone: "success", id: "clipboard" });
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      // ignore
    }
  };

  const copySelection = async () => {
    try {
      await copyTextToClipboard(ctxSelection || readDomSelection());
      setCopied(true);
      showToast(t("common.toastCopied"), { tone: "success", id: "clipboard" });
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      // ignore
    }
  };

  const chatActions = settings.chatActions ?? [];
  const menuActions = useMemo(
    () =>
      chatActions.filter(
        (a) => allowEdit ? a === "copy" || a === "edit" : a === "copy",
      ),
    [chatActions, allowEdit],
  );
  const shortcuts = messageHotkeyLabels();
  const showCtxMenu = Boolean(ctxPos && (menuActions.length > 0 || ctxSelection));

  runRef.current = (action) => {
    if (action === "copySelection") {
      if (!menuActions.includes("copy") && !readDomSelection() && !ctxSelection) return false;
      setCtxPos(null);
      void copySelection().finally(() => setCtxSelection(""));
      return true;
    }
    if (action === "copy") {
      if (!menuActions.includes("copy")) return false;
      setCtxPos(null);
      setCtxSelection("");
      void copy();
      return true;
    }
    if (action === "edit") {
      if (!menuActions.includes("edit")) return false;
      setCtxPos(null);
      setCtxSelection("");
      onEdit();
      return true;
    }
    return false;
  };

  useImperativeHandle(
    ctxRef,
    () => ({
      openAt: (x, y) => {
        setCtxSelection(readDomSelection());
        setCtxPos({
          x: Math.min(Math.max(8, x), window.innerWidth - 240),
          y: Math.min(Math.max(8, y), window.innerHeight - 160),
        });
        setMessageHotkeyHover(messageId);
        armMessageHotkey(messageId);
      },
    }),
    [messageId],
  );

  useEffect(() => {
    const target = {
      id: messageId,
      menuOpen: Boolean(ctxPos),
      has: (action: MessageHotAction) => {
        if (action === "copySelection") return menuActions.includes("copy") || Boolean(readDomSelection());
        if (action === "copy" || action === "edit") return menuActions.includes(action);
        return false;
      },
      run: (action: MessageHotAction) => runRef.current(action),
      selectionInMessage: () => selectionInsideMessage(messageId),
    };
    const unreg = registerMessageHotkeys(target);
    updateMessageHotkeys(target);
    return unreg;
  }, [messageId, ctxPos, menuActions]);

  useEffect(() => {
    if (!ctxPos) return;
    const onDown = (e: Event) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setCtxPos(null);
        setCtxSelection("");
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setCtxPos(null);
        setCtxSelection("");
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("touchstart", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("touchstart", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [ctxPos]);

  if (!menuActions.length && !settings.chatShowMessageTime && !showCtxMenu) return null;

  const hint = (value: string | undefined) => (showHints ? value : undefined);

  return (
    <>
      {(menuActions.length > 0 || settings.chatShowMessageTime) && (
        <div className={`${styles.msgActions} ${styles.userMsgActions}`} aria-label={t("common.actions")}>
          {chatActions.map((id) => {
            if (id === "copy") {
              return (
                <button
                  key={id}
                  type="button"
                  className={styles.msgAction}
                  title={copied ? t("common.copied") : t("common.copy")}
                  aria-label={t("common.copy")}
                  onClick={() => void copy()}
                >
                  <IconCopy done={copied} />
                </button>
              );
            }
            if (id === "edit") {
              if (!allowEdit) return null;
              return (
                <button
                  key={id}
                  type="button"
                  className={styles.msgAction}
                  title={t("common.edit")}
                  aria-label={t("common.edit")}
                  onClick={() => onEdit()}
                >
                  <IconEdit />
                </button>
              );
            }
            return null;
          })}
          {settings.chatShowMessageTime ? (
            <span className={styles.msgTime} aria-hidden>
              {new Date(createdAt).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </span>
          ) : null}
        </div>
      )}
      {showCtxMenu &&
        ctxPos &&
        createPortal(
          <div
            ref={menuRef}
            className={styles.msgActionMenu}
            style={{ left: ctxPos.x, top: ctxPos.y }}
            role="menu"
            aria-label={t("common.actions")}
          >
            {ctxSelection ? (
              <MsgMenuItem
                label={t("common.copySelection")}
                shortcut={hint(shortcuts.copySelection)}
                onClick={() => {
                  setCtxPos(null);
                  void copySelection().finally(() => setCtxSelection(""));
                }}
              >
                <IconCopy />
              </MsgMenuItem>
            ) : null}
            {menuActions.map((id) => {
              if (id === "copy") {
                return (
                  <MsgMenuItem
                    key={id}
                    label={
                      ctxSelection
                        ? t("common.copyMessage")
                        : copied
                          ? t("common.copied")
                          : t("common.copy")
                    }
                    shortcut={hint(ctxSelection ? shortcuts.copyMessage : shortcuts.copy)}
                    onClick={() => {
                      setCtxPos(null);
                      setCtxSelection("");
                      void copy();
                    }}
                  >
                    <IconCopy done={copied} />
                  </MsgMenuItem>
                );
              }
              if (id === "edit") {
                return (
                  <MsgMenuItem
                    key={id}
                    label={t("common.edit")}
                    shortcut={hint(shortcuts.edit)}
                    onClick={() => {
                      setCtxPos(null);
                      setCtxSelection("");
                      onEdit();
                    }}
                  >
                    <IconEdit />
                  </MsgMenuItem>
                );
              }
              return null;
            })}
          </div>,
          document.body,
        )}
    </>
  );
}

/** A text part that is nothing but dots. A model with thinking off writes a
 *  lone "." as its message text before each tool call (see the omp/deepseek
 *  transcript): filler, not a sentence the reader should get. */
function isDotOnlyText(part: MessagePartDto): boolean {
  return part.type === "text" && /^\.+$/.test(String(part.payload.text ?? "").trim());
}

function coalesceParts(parts: MessagePartDto[]): MessagePartDto[] {
  const out: MessagePartDto[] = [];
  for (const part of parts) {
    const prev = out[out.length - 1];
    // Merge consecutive parts of the same type (thought, text)
    if (
      prev &&
      part.type === prev.type &&
      (part.type === "thought" || part.type === "text")
    ) {
      out[out.length - 1] = {
        ...prev,
        payload: { ...prev.payload, text: String(prev.payload.text ?? "") + String(part.payload.text ?? "") },
      };
      continue;
    }
    out.push(part);
  }
  return out;
}

function extractStructuredText(value: unknown): string {
  if (!value) return "";
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return "";
    if (
      (trimmed.startsWith("[") && trimmed.endsWith("]")) ||
      (trimmed.startsWith("{") && trimmed.endsWith("}"))
    ) {
      try {
        return extractStructuredText(JSON.parse(trimmed));
      } catch {
        return value;
      }
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value
      .map((item) => extractStructuredText(item))
      .filter(Boolean)
      .join("\n\n");
  }
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    if (typeof obj.text === "string") return obj.text;
    if (typeof obj.output === "string") return obj.output;
    if (typeof obj.result === "string") return obj.result;
    if (obj.content !== undefined) return extractStructuredText(obj.content);
  }
  return "";
}

function titleFromSubagentBody(text: string): string {
  const heading = text.match(/^###\s+([^\n\[]+?)(?:\s*\[|$)/m);
  if (heading?.[1]?.trim()) return heading[1].trim();
  const label = text.match(/^\s*Label:\s*(.+)$/m);
  if (label?.[1]?.trim()) return label[1].trim();
  const taskResult = text.match(/<task-result\b[^>]*\bid="([^"]+)"/i);
  if (taskResult?.[1]?.trim()) return taskResult[1].trim();
  return "";
}

function resolveSubagentTitle(part: MessagePartDto, body: string): string {
  const raw = (part.payload.raw as Record<string, unknown> | undefined) ?? {};
  const args = (raw.rawInput ?? raw.input ?? raw.arguments) as Record<string, unknown> | undefined;
  const candidates = [
    part.payload.description,
    part.payload.title,
    raw.title,
    raw.description,
    raw.name,
    raw.label,
    args?.description,
    args?.title,
    args?.name,
    titleFromSubagentBody(body),
    part.payload.subagentType,
  ]
    .map((v) => String(v ?? "").trim())
    .filter(Boolean)
    .filter((v) => !isGenericSubagentTitle(v));
  return candidates[0] ?? "";
}

/** Result + live thinking. Launch Task prompts stay hidden; completion text that
 *  older sessions stored in `payload.prompt` still shows when it isn't the input prompt. */
function resolveSubagentBody(part: MessagePartDto): string {
  const raw = (part.payload.raw as Record<string, unknown> | undefined) ?? {};
  const args = (raw.rawInput ?? raw.input ?? raw.arguments) as Record<string, unknown> | undefined;
  const launchPrompt = extractStructuredText(args?.prompt).trim();
  const result = (
    extractStructuredText(part.payload.result) ||
    extractStructuredText(raw.result) ||
    extractStructuredText(raw.content) ||
    extractStructuredText(raw.output)
  ).trim();
  const storedPrompt = (
    extractStructuredText(part.payload.prompt) ||
    extractStructuredText(raw.prompt)
  ).trim();
  const completion =
    result ||
    (storedPrompt && storedPrompt !== launchPrompt ? storedPrompt : "");
  const thinking = Array.isArray(part.payload.thinking) ? part.payload.thinking : [];
  const thoughts = thinking
    .map((t) => (typeof t === "string" ? t.trim() : ""))
    .filter(Boolean)
    .join("\n\n");
  if (completion && thoughts) return `${completion}\n\n${thoughts}`;
  return completion || thoughts;
}

/** Compact nested tool → synthetic tool_call part so we reuse ToolCallRow UI. */
function nestedToolAsPart(
  parent: MessagePartDto,
  tool: { name?: string; args?: string; status?: string },
  index: number,
): MessagePartDto {
  const name = String(tool.name ?? "tool").trim() || "tool";
  const argsRaw = String(tool.args ?? "").trim();
  let rawInput: unknown = argsRaw || undefined;
  if (argsRaw.startsWith("{") || argsRaw.startsWith("[")) {
    try {
      rawInput = JSON.parse(argsRaw) as unknown;
    } catch {
      /* keep string */
    }
  }
  const status = String(tool.status ?? "").toLowerCase();
  const normalized =
    status === "running" || status === "in_progress" || status === "pending"
      ? "in_progress"
      : status === "failed"
        ? "failed"
        : "completed";
  const argsText =
    rawInput && typeof rawInput === "object"
      ? JSON.stringify(rawInput, null, 2)
      : argsRaw;
  return {
    id: `${parent.id}:nested-tool:${index}:${name}`,
    messageId: parent.messageId,
    type: "tool_call",
    order: index,
    createdAt: parent.createdAt,
    payload: {
      title: name,
      status: normalized,
      raw: {
        toolName: name,
        ...(rawInput !== undefined ? { rawInput } : {}),
        // Nested feeds rarely include stdout — expose args as expandable detail.
        ...(argsText && normalized !== "in_progress"
          ? { content: [{ type: "content", content: { type: "text", text: argsText } }] }
          : {}),
      },
    },
  };
}

function SubagentForkIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="7" cy="6" r="2.2" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="17" cy="12" r="2.2" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="7" cy="18" r="2.2" stroke="currentColor" strokeWidth="1.6" />
      <path
        d="M9.1 7.2 14.7 11.1M9.1 16.8 14.7 12.9"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

function SubagentPartView({
  part,
  streaming,
  sessionId,
}: {
  part: MessagePartDto;
  streaming?: boolean;
  sessionId: string | null;
}) {
  const t = useT();
  const locale = useLocale();
  const [open, setOpenState] = useState(() => expandedPartIds.get(part.id) ?? false);
  const setOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    setOpenState((prev) => {
      const value = typeof next === "function" ? next(prev) : next;
      expandedPartIds.set(part.id, value);
      return value;
    });
  };

  const body = resolveSubagentBody(part);
  const title = resolveSubagentTitle(part, body);
  // Wall time the core stamped when the spawn tool closed — opencode reports
  // no metrics, this is the one duration every harness shares.
  const durationMs = typeof part.payload.durationMs === "number" ? part.payload.durationMs : 0;
  const timeText = formatDuration(durationMs, locale, t);
  const tools = Array.isArray(part.payload.tools)
    ? (part.payload.tools as Array<{ name?: string; args?: string; status?: string }>)
    : [];
  const status = String(part.payload.status ?? "");
  const working = streaming && status === "running";
  const live = streaming && status !== "completed" && status !== "failed";
  const busy = working || live;
  const failed = status === "failed";
  const hasContent = Boolean(body.trim() || tools.length);

  // Open as soon as the subagent is live so title + streaming body stay visible.
  useEffect(() => {
    if (busy) setOpen(true);
  }, [busy]);

  return (
    <div
      className={`${styles.subagent} ${open ? styles.subagentOpen : ""} ${
        busy ? styles.subagentBusy : ""
      } ${failed ? styles.subagentFailed : ""}`}
    >
      <button
        type="button"
        className={styles.subagentToggle}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        onMouseDown={(e) => e.preventDefault()}
      >
        <span
          className={`${styles.subagentGlyph} ${busy ? styles.subagentGlyphLive : ""}`}
          aria-hidden
        >
          <SubagentForkIcon />
        </span>
        <span className={styles.subagentLabelWrap}>
          <span className={styles.subagentKind}>{t("agent.subagent")}</span>
          {title ? <span className={styles.subagentTitle}>{title}</span> : null}
        </span>
        {failed ? (
          <span className={styles.subagentStatus}>
            {t("common.subagentFailed").replace(/^\s*·\s*/, "")}
          </span>
        ) : null}
        {timeText ? <span className={styles.subagentTime}>{timeText}</span> : null}
        <svg
          className={`${styles.subagentChevron} ${open ? styles.subagentChevronOpen : ""}`}
          width="11"
          height="11"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden
        >
          <path
            d="M9 6l6 6-6 6"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      {open && hasContent ? (
        <div className={styles.subagentBody}>
          {tools.length ? (
            <div className={styles.subagentTools}>
              {tools.map((tool, i) => {
                const name = String(tool.name ?? "tool").trim() || "tool";
                const args = String(tool.args ?? "").trim();
                const toolBusy =
                  Boolean(streaming) &&
                  (tool.status === "running" ||
                    (busy && i === tools.length - 1 && tool.status !== "completed"));
                return (
                  <ToolCallRow
                    key={`${part.id}:nested-tool:${i}:${name}:${args.slice(0, 24)}`}
                    part={nestedToolAsPart(part, tool, i)}
                    streaming={toolBusy}
                  />
                );
              })}
            </div>
          ) : null}
          {body.trim() ? (
            <MarkdownContent text={body} className={styles.subagentMarkdown} sessionId={sessionId} />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function PartView({
  part,
  streaming,
  embedded = false,
  sessionId = null,
}: {
  part: MessagePartDto;
  streaming?: boolean;
  embedded?: boolean;
  /** The chat the part belongs to — a local image path is resolved against it. */
  sessionId?: string | null;
}) {
  const t = useT();
  const [open, setOpenState] = useState(() => expandedPartIds.get(part.id) ?? false);
  const setOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    setOpenState((prev) => {
      const value = typeof next === "function" ? next(prev) : next;
      expandedPartIds.set(part.id, value);
      return value;
    });
  };

  const toggleProps = {
    type: "button" as const,
    tabIndex: -1,
    className: styles.partToggle,
    onMouseDown: (e: MouseEvent) => e.preventDefault(),
  };

  if (part.type === "text") {
    const text = String(part.payload.text ?? "");
    if (!text.trim()) return null;
    return (
      <MarkdownContent
        text={text}
        streaming={streaming}
        sessionId={sessionId}
        // A picture this part shows and the browser cannot draw is reported
        // against this message — the server judges whether it is still the
        // chat's newest answer (see `reportBrokenPicture`).
        messageId={part.messageId}
        className={embedded ? styles.textEmbedded : streaming ? styles.streaming : undefined}
      />
    );
  }

  if (part.type === "thought") {
    const text = String(part.payload.text ?? "").trim();
    if (!text) return null;
    const body = <div className={styles.thoughtBody}>{renderThoughtText(text)}</div>;
    if (embedded) {
      return (
        <div className={`${styles.thoughtEmbedded} ${streaming ? styles.thoughtLive : ""}`}>
          {body}
        </div>
      );
    }
    // Standalone thoughts are folded into the thinking spoiler; keep a minimal fallback.
    return (
      <div className={`${styles.thought} ${streaming ? styles.thoughtLive : ""}`}>
        <button {...toggleProps} onClick={() => setOpen(!open)} aria-expanded={open}>
          <span className={styles.thoughtLabel}>
            {streaming ? <span className={styles.pulseDot} /> : null}
            {t("common.reasoning")}
          </span>
          <span className={styles.thoughtChevron} aria-hidden>
            {open ? "▾" : "▸"}
          </span>
        </button>
        {open && body}
      </div>
    );
  }

  if (part.type === "subagent") {
    return <SubagentPartView part={part} streaming={streaming} sessionId={sessionId} />;
  }

  // A settled background job written into this turn. The phased timeline draws
  // it in place; this is the same card for chats that render parts flat.
  if (part.type === "compaction") {
    return <CompactionRow part={part} sessionId={sessionId} />;
  }

  if (part.type === "note") {
    const text = String(part.payload.text ?? "").trim();
    const question = parseChatQuestionNote(text);
    if (question) return <ChatQuestionNoteCard note={question} />;
    const chatNote = parseChatDoneNote(text);
    if (chatNote) return <ChatNoteCard note={chatNote} />;
    const note = parseBackgroundJobNote(text);
    return note ? <BackgroundNoteCard note={note} /> : null;
  }

  if (part.type === "context_drift") {
    return <ContextDriftRow part={part} sessionId={sessionId} />;
  }

  // Question parts render inside StepsSpoiler / AgentTurnTimeline, not here.
  // Errors are shown only in the composer banner (store.error), never in-thread.
  if (part.type === "tool_call" || part.type === "error") {
    return null;
  }

  return null;
}

function QuestionPartView({ part, sessionId }: { part: MessagePartDto; sessionId: string }) {
  const answerQuestionFor = useAppStore((s) => s.answerQuestionFor);
  const payload = part.payload as QuestionPromptPayload & { requestId?: string };
  const requestId = String(payload.requestId ?? "");

  if (payload.pending) {
    return (
      <ChatQuestionPrompt
        embedded
        payload={payload}
        sessionId={sessionId}
        onAnswer={(result) => void answerQuestionFor(sessionId, requestId, result)}
      />
    );
  }

  return <ChatQuestionAnswered payload={payload} />;
}

/** A prompt plus the lead-in text that introduced it. The model narrates
 *  ("I need to check X") and then asks; that text sits inside the same wrapper
 *  as the prompt, so it can never be read as a loose answer floating above the
 *  question or fall under a closed spoiler of its own.
 *
 *  An unanswered prompt also states the state of the turn: the agent is parked
 *  on the reader, no token is coming, and the harness-reported time above is a
 *  frozen figure, not a running one. Without that line the only "busy" signals
 *  on screen (a pulsing header, a live timer, a Stop button) all claimed work
 *  while the agent had already stopped. */
function QuestionBucketView({
  item,
  sessionId,
}: {
  item: AgentQuestionItem;
  sessionId: string;
}) {
  const t = useT();
  return (
    <div className={styles.questionBucket}>
      {item.preamble.map((part) => (
        <div key={part.id} className={styles.questionPreamble}>
          {part.type === "text" ? (
            <MarkdownContent text={String(part.payload.text ?? "")} sessionId={sessionId} />
          ) : (
            renderTimelinePart(part, false, false, sessionId)
          )}
        </div>
      ))}
      <QuestionPartView part={item.part} sessionId={sessionId} />
      {item.part.payload.pending ? (
        <div className={styles.questionParked}>
          <span className={styles.questionParkedDot} aria-hidden />
          {t("common.waitingInput")}
        </div>
      ) : null}
    </div>
  );
}

/**
 * One compaction pass, on the surface of the thread.
 *
 * Unfolded into the turn's work it was invisible twice over: the reader had to
 * open the "Работал" block to learn the window had been squeezed, and opening
 * it showed the squeeze mixed in with the tools that followed. Here it keeps
 * its own row — what the harness folded away, how far the window shrank, and
 * the digest itself behind the toggle, where it can be read back, quoted and
 * checked against what the agent later does.
 */
/**
 * A request whose head no longer matched the request before it.
 *
 * The provider matches a cached prompt from the first message, so everything
 * past the shared prefix is billed at full price. The row says where the head
 * moved — and, when the wire log keeps the bodies, hands over that chat's files
 * so the answer is in the archive instead of in a guess.
 */
function ContextDriftRow({ part, sessionId }: { part: MessagePartDto; sessionId?: string | null }) {
  const t = useT();
  const answerQuestionFor = useAppStore((s) => s.answerQuestionFor);
  const requestId = String(part.payload.requestId ?? "");
  const pending = part.payload.pending === true && Boolean(requestId);
  const question = (
    Array.isArray(part.payload.questions) ? part.payload.questions : []
  )[0] as
    | { id?: string; prompt?: string; options?: Array<{ id: string; label: string }> }
    | undefined;
  const answer = String(part.payload.answerSummary ?? "").trim();
  const messages = Number(part.payload.messages ?? 0);
  const prevMessages = Number(part.payload.prevMessages ?? 0);
  const prefixSame = Number(part.payload.prefixSame ?? 0);
  const reasons = [
    part.payload.systemChanged === true ? t("chat.contextDriftSystem") : "",
    part.payload.toolsChanged === true ? t("chat.contextDriftTools") : "",
  ].filter(Boolean);
  const full = String(part.payload.logMode ?? "") === "full";
  const driftFile = String(part.payload.driftFile ?? "").trim();
  const archiveHref = sessionId
    ? `/api/wire-log/archive?session=${encodeURIComponent(sessionId)}`
    : "";
  return (
    <div className={styles.compactionRow} data-context-drift-id={part.id}>
      <div className={styles.compactionHead} title={t("chat.contextDriftHint")}>
        <span className={styles.compactionIcon} aria-hidden>
          ⚠
        </span>
        <span className={styles.compactionTitle}>{t("chat.contextDriftTitle")}</span>
        <span className={styles.compactionMeta}>
          {t("chat.contextDriftMeta", { same: prefixSame, prev: prevMessages, now: messages })}
          {reasons.length > 0 ? ` · ${reasons.join(" · ")}` : ""}
        </span>
        {full && archiveHref ? (
          <a className={styles.contextDriftLink} href={archiveHref} download>
            {t("chat.contextDriftDownload")}
          </a>
        ) : (
          <span className={styles.compactionMeta}>{t("chat.contextDriftNoLog")}</span>
        )}
        {/* The one record that explains this miss, named where the miss is
            shown: otherwise the reader learns the card exists and then hunts
            the log folder for the file that goes with it. */}
        {driftFile ? (
          <span className={styles.compactionMeta}>
            {t("chat.contextDriftFile", { file: driftFile })}
          </span>
        ) : null}
      </div>
      {/* The loop held its own next request here — this is not the model
          asking anything, so the decision lives on this row: no question
          bubble, no preamble the agent never wrote. */}
      {pending ? (
        <div className={styles.contextDriftCard}>
          <div className={styles.contextDriftCardTitle}>{t("chat.contextDriftParked")}</div>
          {question?.prompt ? (
            <p className={styles.contextDriftPrompt}>{question.prompt}</p>
          ) : null}
          <div className={styles.contextDriftActions}>
            {(question?.options ?? []).map((option) => (
              <button
                key={option.id}
                type="button"
                className={styles.contextDriftButton}
                disabled={!sessionId}
                onClick={() =>
                  void answerQuestionFor(sessionId ?? "", requestId, {
                    outcome: {
                      answers: [
                        { questionId: question?.id ?? "drift", selectedOptionIds: [option.id] },
                      ],
                    },
                  })
                }
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      ) : answer ? (
        <div className={styles.contextDriftAnswer}>
          <span className={styles.contextDriftAnswerLabel}>{t("chat.contextDriftYourAnswer")}</span>
          {answer}
        </div>
      ) : null}
    </div>
  );
}

function CompactionRow({ part, sessionId }: { part: MessagePartDto; sessionId?: string | null }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const manual = part.payload.manual === true;
  const summary = String(part.payload.summary ?? "").trim();
  const coveredBefore = Number(part.payload.coveredBefore ?? 0);
  const coveredAfter = Number(part.payload.coveredAfter ?? 0);
  const tokensBefore = Number(part.payload.tokensBefore ?? 0);
  const tokensAfter = Number(part.payload.tokensAfter ?? 0);
  const tokensAfterPending = part.payload.tokensAfterPending === true;
  const meta = [
    coveredAfter > coveredBefore
      ? t("chat.compactionTurns", { from: coveredBefore + 1, to: coveredAfter })
      : "",
    tokensBefore > 0 && tokensAfter > 0
      ? t("chat.compactionTokens", {
          from: formatCompact(tokensBefore),
          to: formatCompact(tokensAfter),
        })
      : // The pass just rewrote the view and no request has carried it yet. An
        // estimate here is the one number on the row known to lie (billed
        // 258 133 against 200 135 estimated in chat 9590a5eb), so the provider's
        // count replaces this `*` as soon as the next request is billed.
        tokensBefore > 0 && tokensAfterPending
        ? t("chat.compactionTokensPending", { from: formatCompact(tokensBefore) })
        : "",
  ].filter(Boolean);
  return (
    <div className={styles.compactionRow} data-compaction-id={part.id}>
      <div className={styles.compactionHead} title={t("chat.compactionHint")}>
        <span className={styles.compactionIcon} aria-hidden>
          ⤵
        </span>
        <span className={styles.compactionTitle}>
          {manual ? t("chat.compactionManualTitle") : t("chat.compactionTitle")}
        </span>
        {meta.length > 0 ? (
          <span
            className={styles.compactionMeta}
            title={
              tokensBefore > 0
                ? tokensAfter > 0
                  ? t("chat.compactionTokensHint")
                  : tokensAfterPending
                    ? t("chat.compactionTokensPendingHint")
                    : undefined
                : undefined
            }
          >
            {meta.join(" · ")}
          </span>
        ) : null}
        {summary ? (
          <button
            type="button"
            className={styles.compactionToggle}
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
          >
            {open ? t("chat.compactionHide") : t("chat.compactionShow")}
          </button>
        ) : null}
      </div>
      {open && summary ? (
        <div className={styles.compactionBody}>
          <MarkdownContent text={summary} sessionId={sessionId} />
        </div>
      ) : null}
    </div>
  );
}

/** A status part carrying a generated image — the core's normalized `image`
 *  event (`{kind:"image", filePath}`). It renders as a picture, never as text. */
function isGeneratedImagePart(part: MessagePartDto): boolean {
  return part.type === "status" && String(part.payload.kind ?? "") === "image";
}

/** The picture a harness image event produced. Nothing read that part before, so
 *  a generation finished as silence; it takes its own row outside the work block
 *  — inside a collapsed "Работал" spoiler the reader would never find it. */
function GeneratedImageRow({ part, sessionId }: { part: MessagePartDto; sessionId: string }) {
  const prompt = String(part.payload.prompt ?? part.payload.description ?? "").trim();
  const file = String(
    part.payload.filePath ?? part.payload.path ?? part.payload.file ?? part.payload.url ?? "",
  ).trim();
  if (!file) return null;
  return (
    <div className={styles.agentImageRow} data-agent-image-id={part.id}>
      <MarkdownImage src={file} alt={prompt} sessionId={sessionId} />
    </div>
  );
}

/** Icon for thinking toggle (composer) and in-message thinking header. */
function ThoughtSparkIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M12 3.2 13.2 8.1 18 9.3 13.2 10.5 12 15.4 10.8 10.5 6 9.3 10.8 8.1 12 3.2Z"
        stroke="currentColor"
        strokeWidth="1.55"
        strokeLinejoin="round"
      />
      <path
        d="M18.2 14.2 18.8 16.6 21.2 17.2 18.8 17.8 18.2 20.2 17.6 17.8 15.2 17.2 17.6 16.6 18.2 14.2Z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path
        d="M6.2 13.8 6.7 15.8 8.7 16.3 6.7 16.8 6.2 18.8 5.7 16.8 3.7 16.3 5.7 15.8 6.2 13.8Z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    </svg>
  );
}
/** Compact token count: 1234 → "1.2k", 1234567 → "1.2M". */
function formatCompact(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) {
    const v = n / 1000;
    return `${v >= 100 ? Math.round(v) : v.toFixed(1).replace(/\.0$/, "")}k`;
  }
  const v = n / 1_000_000;
  return `${v.toFixed(1).replace(/\.0$/, "")}M`;
}

/** Path of an env folder an orchestrator offered to open: `offer_workspace`
 *  answers with the server-resolved folder on a fixed line. */
function offeredWorkspacePath(part: MessagePartDto): string {
  const raw = (part.payload.raw ?? {}) as Record<string, unknown>;
  if (String(raw.toolName ?? "") !== "offer_workspace") return "";
  const text = toolOutputText(part);
  const match = text.match(/^Окружение:\s*(.+\S)\s*$/m);
  return match?.[1]?.trim() ?? "";
}

/** Full text output of a tool call (string or array of content blocks). */
function toolOutputText(part: MessagePartDto): string {
  const raw = (part.payload.raw ?? {}) as Record<string, unknown>;
  const rawOutput = (raw.rawOutput ?? {}) as Record<string, unknown>;
  const content = raw.content ?? rawOutput.content;
  let text = "";
  if (Array.isArray(content)) {
    for (const block of content) {
      const b = (block ?? {}) as Record<string, unknown>;
      const inner = b.content as Record<string, unknown> | undefined;
      const t =
        typeof inner?.text === "string"
          ? inner.text
          : typeof b.text === "string"
            ? b.text
            : "";
      text += t;
    }
  } else if (typeof content === "string") {
    text = content;
  }
  return text.trim();
}

/** A chat the orchestrator opened from this call: `spawn_chat`, `stage_move`
 *  and `stage_offer` answer with the new chat's id inside their result text —
 *  the row takes a chip that jumps to that chat. */
function spawnedChatId(part: MessagePartDto): string | null {
  const raw = (part.payload.raw ?? {}) as Record<string, unknown>;
  const name = String(raw.toolName ?? "");
  if (name !== "spawn_chat" && name !== "stage_move" && name !== "stage_offer") return null;
  const text = toolOutputText(part);
  const m = text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  return m ? m[0] : null;
}

/** The chat a `spawn_chat` / `stage_move` row opened: the same card the
 *  turn-done note draws, with the chat's live status. */
function SpawnedChatChip({ part }: { part: MessagePartDto }) {
  const chatId = spawnedChatId(part);
  const title = useAppStore((s) =>
    chatId ? (s.sessions.find((x) => x.id === chatId)?.title ?? "") : "",
  );
  const status = useAppStore((s) =>
    chatId ? (s.sessions.find((x) => x.id === chatId)?.status ?? "") : "",
  );
  if (!chatId || !title) return null;
  return <ChatCard id={chatId} title={title} status={status} />;
}

/** Buttons an orchestrator turn left under collapsed work: opened chats and
 *  offered environments, so neither hides inside an unfolded turn. */
function SpawnedChatPeek({ parts }: { parts: MessagePartDto[] }) {
  const spawned = parts.filter((p) => spawnedChatId(p));
  const offered = parts.filter((p) => offeredWorkspacePath(p));
  if (!spawned.length && !offered.length) return null;
  return (
    <div className={styles.spawnPeek}>
      {spawned
        .slice()
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
        .map((part) => (
          <SpawnedChatChip key={part.id} part={part} />
        ))}
      {offered
        .slice()
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
        .map((part) => (
          <OfferedWorkspaceChip key={part.id} part={part} />
        ))}
    </div>
  );
}

/** The button an orchestrator's `offer_workspace` call draws: opens the task's
 *  env folder in the code pane, keeping the chat alongside. */
function OfferedWorkspaceChip({ part }: { part: MessagePartDto }) {
  const t = useT();
  const path = offeredWorkspacePath(part);
  if (!path) return null;
  const raw = (part.payload.raw ?? {}) as Record<string, unknown>;
  const input = raw.rawInput ?? raw.input ?? raw.arguments;
  const rawLabel =
    input && typeof input === "object" && !Array.isArray(input)
      ? (input as { label?: unknown }).label
      : undefined;
  const label = typeof rawLabel === "string" && rawLabel.trim() ? rawLabel.trim() : t("chat.openWorkspace");
  const folder = path.split(/[\\/]/).filter(Boolean).pop() ?? path;
  return (
    <button
      type="button"
      className={styles.workspaceChip}
      title={path}
      onClick={() => openWorkspaceInEditor(path)}
    >
      <svg className={styles.workspaceChipIcon} viewBox="0 0 24 24" fill="none" aria-hidden>
        <path
          d="M3.5 7.5A2 2 0 0 1 5.5 5.5h4l2 2h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-9Z"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
      </svg>
      <span className={styles.workspaceChipLabel}>{label}</span>
      <span className={styles.workspaceChipPath}>{folder}</span>
    </button>
  );
}

/** The call's arguments, exactly as the agent sent them. */
function toolArgumentsText(part: MessagePartDto): string {
  const raw = (part.payload.raw ?? {}) as Record<string, unknown>;
  const input = raw.rawInput ?? raw.input ?? raw.arguments;
  if (input == null) return "";
  if (typeof input === "string") return input.trim();
  if (typeof input !== "object") return String(input).trim();
  // `{}` is what several harnesses send for a call without arguments — an
  // empty spoiler would claim there is something to read.
  if (!Array.isArray(input) && !Object.keys(input as Record<string, unknown>).length) return "";
  try {
    // Pretty-printed: one long line hides the field the row was opened for.
    return JSON.stringify(input, null, 2);
  } catch {
    return "";
  }
}

/** Failure a tool reported instead of output. Harnesses that put nothing in
 *  `content` still record why they failed here (`error`, or raw `stderr`), and
 *  without this the row collapsed to its title with the reason invisible. */
function toolErrorText(part: MessagePartDto): string {
  const raw = (part.payload.raw ?? {}) as Record<string, unknown>;
  const rawOutput = (raw.rawOutput ?? {}) as Record<string, unknown>;
  for (const value of [rawOutput.error, raw.error, rawOutput.stderr, raw.stderr]) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

/** Short human-readable outcome of a tool: written/read path or output first line. */
function toolOutputDetail(part: MessagePartDto): string {
  const raw = (part.payload.raw ?? {}) as Record<string, unknown>;
  const rawOutput = (raw.rawOutput ?? {}) as Record<string, unknown>;
  const resolvedPath =
    (rawOutput.details as { resolvedPath?: string } | undefined)?.resolvedPath ?? "";
  const text = toolOutputText(part);
  if (resolvedPath) {
    const short = resolvedPath.split(/[\\/]/).slice(-2).join("/");
    if (text.includes("Successfully wrote")) return `✎ ${short}`;
    if (text.includes("Successfully deleted")) return `− ${short}`;
    return short;
  }
  return text.split("\n")[0]?.slice(0, 90) ?? "";
}

/** Absolute path (file/dir/URL) a tool worked on, when the agent reported it. */
function toolPath(part: MessagePartDto): string {
  const raw = (part.payload.raw ?? {}) as Record<string, unknown>;
  const details = ((raw.rawOutput ?? {}) as Record<string, unknown>).details as
    | Record<string, unknown>
    | undefined;
  if (!details) return "";
  if (typeof details.resolvedPath === "string" && details.resolvedPath) {
    return details.resolvedPath;
  }
  if (typeof details.url === "string" && details.url) {
    return details.url;
  }
  return "";
}

/** Extra meta bits (method, line count) shown next to the tool path. */
function toolMetaExtra(part: MessagePartDto): string {
  const raw = (part.payload.raw ?? {}) as Record<string, unknown>;
  const details = ((raw.rawOutput ?? {}) as Record<string, unknown>).details as
    | Record<string, unknown>
    | undefined;
  if (!details) return "";
  const bits: string[] = [];
  if (typeof details.method === "string" && details.method) {
    bits.push(details.method);
  }
  if (typeof details.totalLines === "number") {
    bits.push(`${details.totalLines} lines`);
  }
  return bits.join(" · ");
}

/** How far the pointer may travel and still count as a click, not a selection drag. */
const CLICK_SLOP_PX = 4;

/** Clickable local path — opens folder in explorer, URLs in browser. */
function PathLink({
  path,
  children,
  className,
}: {
  path: string;
  children?: ReactNode;
  className?: string;
}) {
  const isUrl = /^https?:\/\//i.test(path);
  // Where the press started: a press that travelled was dragging to select the
  // path, and the mouseup click that ends it is not a click on the link.
  const pressedAt = useRef<{ x: number; y: number } | null>(null);
  const open = () => {
    if (isUrl) {
      window.open(path, "_blank", "noopener,noreferrer");
    } else if (openFileInEditor({ path })) {
      // The reader asked for files to open in the code pane beside the chat.
    } else {
      // For files, open the parent folder so the user can see the file
      // in Explorer instead of opening the file in its default editor.
      const sep = path.includes("\\") ? "\\" : "/";
      const lastPart = path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "";
      const isFile = lastPart.includes(".");
      const target = isFile ? path.substring(0, path.lastIndexOf(sep)) : path;
      void api.openPath(target).catch(() => {});
    }
  };
  return (
    <span
      className={`${styles.pathLink}${className ? ` ${className}` : ""}`}
      title={path}
      role="link"
      tabIndex={0}
      onMouseDown={(e) => {
        pressedAt.current = { x: e.clientX, y: e.clientY };
      }}
      onClick={(e) => {
        e.stopPropagation();
        const from = pressedAt.current;
        pressedAt.current = null;
        // A drag that selected the path also ends in a click here; launching
        // Explorer for it is how Documents windows opened "by themselves"
        // while the reader was only copying text out of a tool output.
        if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > CLICK_SLOP_PX) return;
        open();
      }}
      onKeyDown={(e) => {
        // Enter only: Space is how the reader scrolls the transcript, and the
        // link keeps focus after a click, so it re-opened Explorer unasked.
        if (e.key === "Enter") {
          e.preventDefault();
          e.stopPropagation();
          open();
        }
      }}
    >
      {children ?? path}
    </span>
  );
}
/** Windows absolute paths (`C:\…` / `C:/…`) inside free text. */
const ABS_PATH_RE = /\b([A-Za-z]:[\\/][^\s"<>|?*]+)/g;

function splitPathText(text: string, keyPrefix: string): ReactNode[] {
  const parts = text.split(ABS_PATH_RE);
  const out: ReactNode[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part) continue;
    if (i % 2 === 1) {
      // Trailing punctuation (`, . : ) ] }`) belongs to the sentence, not the path.
      const openTarget = part.replace(/[.,;:)\]}]+$/, "");
      if (openTarget) {
        out.push(
          <PathLink key={`${keyPrefix}-p${i}`} path={openTarget}>
            {part}
          </PathLink>,
        );
      } else {
        out.push(<Fragment key={`${keyPrefix}-t${i}`}>{part}</Fragment>);
      }
    } else {
      out.push(<Fragment key={`${keyPrefix}-t${i}`}>{part}</Fragment>);
    }
  }
  return out;
}

/** Like splitPathText but also renders URLs as clickable links. */
function splitToolText(text: string, keyPrefix: string): ReactNode[] {
  const pathParts = text.split(ABS_PATH_RE);
  const out: ReactNode[] = [];
  for (let i = 0; i < pathParts.length; i++) {
    const part = pathParts[i];
    if (!part) continue;
    if (i % 2 === 1) {
      // Path match
      const openTarget = part.replace(/[.,;:)\]}]+$/, "");
      if (openTarget) {
        out.push(<PathLink key={`${keyPrefix}-p${i}`} path={openTarget}>{part}</PathLink>);
      } else {
        out.push(<Fragment key={`${keyPrefix}-t${i}`}>{part}</Fragment>);
      }
    } else {
      // Plain text — detect URLs
      out.push(...renderToolText(part, keyPrefix, i));
    }
  }
  return out;
}

/** Render plain text with clickable URLs. */
function renderToolText(text: string, keyPrefix: string, partIdx: number): ReactNode[] {
  const parts: ReactNode[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  URL_RE.lastIndex = 0;
  while ((match = URL_RE.exec(text)) !== null) {
    if (match.index > lastIdx) {
      parts.push(text.slice(lastIdx, match.index));
    }
    const url = match[0];
    parts.push(
      <span
        key={`${keyPrefix}-u${partIdx}-${match.index}`}
        role="link"
        tabIndex={0}
        style={{ color: "var(--accent)", textDecoration: "underline", cursor: "pointer", textUnderlineOffset: "2px" }}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); window.open(url, "_blank", "noopener,noreferrer"); }}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); window.open(url, "_blank", "noopener,noreferrer"); } }}
      >
        {url}
      </span>,
    );
    lastIdx = match.index + url.length;
  }
  if (lastIdx < text.length) {
    parts.push(text.slice(lastIdx));
  }
  return parts;
}

/** Renders tool output text: paths become PathLink, URLs become clickable links. */
function ToolOutputView({ text }: { text: string }) {
  const isDiff = /^(diff --git |--- |\+\+\+ |@@ )/m.test(text);
  if (!isDiff) {
    return <div className={styles.toolOutput}>{splitToolText(text, "o")}</div>;
  }
  const lines = text.split("\n");
  return (
    <div className={`${styles.toolOutput} ${styles.toolDiff}`}>
      {lines.map((line, idx) => {
        let cls = "";
        if (line.startsWith("+++") || line.startsWith("---")) cls = styles.diffFile;
        else if (line.startsWith("@@")) cls = styles.diffHunk;
        else if (line.startsWith("+")) cls = styles.diffAdd;
        else if (line.startsWith("-")) cls = styles.diffDel;
        return (
          <div key={idx} className={cls}>
            {line === "" ? "\u00A0" : splitToolText(line, `l${idx}`)}
          </div>
        );
      })}
    </div>
  );
}

const TOOL_OUTPUT_CAP = 20000;

/** Call text this long no longer fits the one-line header, so the row keeps the
 *  whole call in its body (measured in characters — width varies with the font). */
const TOOL_TITLE_INLINE_CAP = 48;

// Expand/collapse state survives virtualization remounts: message rows unmount
// when scrolled out of the virtual window, so local useState would lose which
// tool outputs / thought spoilers / steps blocks the user opened.
import { expandedPartIds, expandedStepsByMessage } from "../lib/expandedSteps";

/** Initial height guess for a virtualized message row; refined by measurement. */
function estimateMessageRowHeight(msg: MessageDto | undefined): number {
  if (!msg) return 60;
  let chars = 0;
  let parts = 0;
  for (const p of msg.parts) {
    parts++;
    const text = p.payload?.text ?? p.payload?.message;
    if (typeof text === "string") chars += text.length;
  }
  return Math.min(720, Math.max(56, 56 + parts * 22 + chars * 0.35));
}

/** A labelled monospace block inside an expanded tool row: without the label
 *  the reader cannot tell what the call was given from what it answered. */
function ToolSection({ label, text }: { label: string; text: string }) {
  const t = useT();
  const truncated = text.length > TOOL_OUTPUT_CAP;
  return (
    <div className={styles.toolSection}>
      <span className={styles.toolSectionLabel}>{label}</span>
      <ToolOutputView
        text={`${truncated ? text.slice(0, TOOL_OUTPUT_CAP) : text}${
          truncated ? `\n… ${t("common.outputTruncated")}` : ""
        }`}
      />
    </div>
  );
}

function ToolCallRow({ part, streaming, durationMs, ttftMs }: { part: MessagePartDto; streaming?: boolean; durationMs?: number; ttftMs?: number }) {
  const t = useT();
  const locale = useLocale();
  const [open, setOpenState] = useState(() => expandedPartIds.get(part.id) ?? false);
  const setOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    setOpenState((prev) => {
      const value = typeof next === "function" ? next(prev) : next;
      expandedPartIds.set(part.id, value);
      return value;
    });
  };
  const spawnedId = spawnedChatId(part);
  // Stored pre-fix parts can still carry a generic MCP label ("MCP: tool") —
  // the real name lives in raw.toolName; Cursor MCP calls only carry the args,
  // so the display falls back to the call's subject (query/path/…).
  const raw = (part.payload.raw ?? {}) as Record<string, unknown>;
  const rawInput = raw.rawInput ?? raw.input ?? raw.arguments;
  const title =
    toolDisplayTitle(
      String(part.payload.title ?? part.payload.description ?? ""),
      typeof raw.toolName === "string" ? raw.toolName : undefined,
      rawInput,
    ) || "Tool";
  // The header is a one-line row, so it shows the call's first line. OMP sends
  // the whole command/code as the title — the rest stays readable in the body.
  const titleLine = title.split("\n")[0].trim() || title;
  // A long one-line call (a shell command with `&&`, a list of paths) clips at
  // the same ellipsis as a multi-line one, so the body has to carry the whole
  // call too — otherwise the command a row stands for is never readable.
  const fullTitle = title.trim();
  const titleClipped = fullTitle !== titleLine || fullTitle.length > TOOL_TITLE_INLINE_CAP;
  const status = String(part.payload.status ?? "").toLowerCase();
  const statusActive =
    status === "in_progress" || status === "pending" || status === "running";
  const busy = Boolean(streaming && statusActive);
  // Precise execution stamped by the server at the tool's terminal status beats
  // the span fallback: the span runs until the *next* part, so it also covers
  // the model's silence before its first token. Live rows keep ticking on the
  // span until the terminal status lands; old transcripts carry no stamp.
  const preciseMs =
    typeof part.payload.durationMs === "number" ? part.payload.durationMs : undefined;
  const shownDuration = formatDuration(preciseMs ?? durationMs ?? 0, locale, t);
  const shownTtft = formatDuration(ttftMs ?? 0, locale, t);
  const detail = busy ? "" : toolOutputDetail(part);
  const output = busy ? "" : toolOutputText(part);
  const errorText = busy ? "" : toolErrorText(part);
  const path = busy ? "" : toolPath(part);
  const metaExtra = busy ? "" : toolMetaExtra(part);
  // Arguments are worth reading while the call still runs — that is when the
  // reader asks what the row is doing.
  const argsText = toolArgumentsText(part);

  // Normalize snippets for de-dup comparisons ("✎ " / "− " prefixes, "URL: " prefix).
  const normSnippet = (s: string) =>
    s.replace(/^[✎−]\s*/, "").trim().replace(/^URL:\s*/i, "");

  const hintNorm = normSnippet(detail);
  const pathNorm = normSnippet(path);

  // What the tool answered. A failure is an answer too; many tools report
  // neither (a search that matched nothing, an OMP `execute` with silent
  // stdout), and then the call itself is all the body has left — the header
  // ellipsized it away. That fallback stays unlabelled: it is not a result.
  const resultText = output.trim() ? output : errorText.trim() ? errorText : "";
  const callText =
    !busy && !resultText && !isGenericToolTitle(title) && !titleClipped ? title : "";

  // The hint is the result's first line clipped to 90 chars, so when the result
  // starts with it the hint says nothing new. Drop the hint, never the result
  // line: this used to remove the line itself, and a one-line MCP answer then
  // showed nothing but its own clipped prefix.
  const firstNorm = normSnippet((resultText || callText).split("\n")[0] ?? "");
  const hintDuplicated = !!hintNorm && (firstNorm === hintNorm || firstNorm.startsWith(hintNorm));
  const hintCoveredByMeta =
    !!pathNorm &&
    (pathNorm === hintNorm || pathNorm.startsWith(hintNorm) || hintNorm.startsWith(pathNorm));
  const showHint = !!detail && !hintCoveredByMeta && !hintDuplicated;

  // A clipped call stays openable even while it runs: reading the command is
  // exactly what the reader wants from a row that has been busy for minutes.
  const expandable = titleClipped || !!argsText || !!resultText || !!callText;
  const toggle = () => {
    if (expandable) setOpen((v) => !v);
  };
  return (
    <div className={styles.thought}>
      <div className={styles.toolRow}>
      <button
        type="button"
        tabIndex={expandable ? undefined : -1}
        className={styles.partToggle}
        onMouseDown={(e) => e.preventDefault()}
        onClick={toggle}
        disabled={!expandable}
        aria-expanded={expandable ? open : undefined}
        aria-label={
          expandable ? (open ? t("common.toolCollapse") : t("common.toolExpand")) : undefined
        }
        title={
          expandable ? (open ? t("common.toolCollapse") : t("common.toolExpand")) : undefined
        }
      >
        <span className={styles.thoughtLabel}>
          {busy ? (
            <span className={styles.toolLoader} aria-hidden />
          ) : (
            <span className={styles.toolCheck} aria-hidden>
              ✓
            </span>
          )}
          <span className={`${styles.toolName}${busy ? ` ${styles.toolNameBusy}` : ""}`}>
            {titleLine}
          </span>
        </span>
        {shownDuration ? <span className={styles.thoughtTime}>{shownDuration}</span> : null}
        {shownTtft ? (
          <span className={styles.thoughtTime} title={t("common.ttftHint", { value: shownTtft })}>
            {t("common.ttftBadge", { value: shownTtft })}
          </span>
        ) : null}
        {expandable ? (
          <span className={styles.thoughtChevron} aria-hidden>
            {open ? "\u25be" : "\u25b8"}
          </span>
        ) : null}
      </button>
      </div>
      {spawnedId ? (
        <div className={styles.chatCardRow}>
          <SpawnedChatChip part={part} />
        </div>
      ) : null}
      {!busy && offeredWorkspacePath(part) ? (
        <div className={styles.chatCardRow}>
          <OfferedWorkspaceChip part={part} />
        </div>
      ) : null}
      {open ? (
        <div className={styles.toolBody}>
          {argsText ? (
            <ToolSection label={t("common.toolArguments")} text={argsText} />
          ) : titleClipped ? (
            // No arguments to carry the call: the header clipped it, so the body
            // is the only place the whole command exists.
            <ToolOutputView text={fullTitle} />
          ) : null}
          {showHint ? (
            path ? (
              <PathLink path={path} className={styles.toolDetail}>
                {detail}
              </PathLink>
            ) : (
              <span className={styles.toolDetail}>{detail}</span>
            )
          ) : null}
          {path || metaExtra ? (
            <div className={styles.toolMeta}>
              {path ? <PathLink path={path} /> : null}
              {path && metaExtra ? <span aria-hidden> · </span> : null}
              {metaExtra ? <span>{metaExtra}</span> : null}
            </div>
          ) : null}
          {resultText ? (
            <ToolSection label={t("common.toolResult")} text={resultText} />
          ) : callText ? (
            <ToolOutputView text={callText} />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** First content the reader sees after `node` inside `limit`, walking up out of
 *  the block's own wrapper (a timeline phase sits inside `.agentTimeline`). */
function nextContentAfter(node: HTMLElement, limit: HTMLElement): HTMLElement | null {
  let cur: HTMLElement | null = node;
  while (cur && cur !== limit) {
    const next = cur.nextElementSibling;
    if (next instanceof HTMLElement) return next;
    cur = cur.parentElement;
  }
  return null;
}

type PendingReasoningCollapse =
  | { kind: "hold"; anchor: HTMLElement; offset: number }
  | { kind: "align" };

/**
 * Collapse a reasoning block without losing the reader's place.
 *
 * The body is up to tens of thousands of pixels tall, so closing it moves
 * everything after it at once; the browser clamps `scrollTop` and the reader
 * lands somewhere unrelated. The scroll fix-up runs after the collapse has been
 * rendered — `planReasoningCollapseScroll` picks between holding the reply in
 * place and bringing the collapsed block to the top of the scrollport.
 */
function useReasoningCollapseScroll(
  blockRef: RefObject<HTMLDivElement | null>,
  open: boolean,
  setOpen: (next: boolean) => void,
) {
  const pendingRef = useRef<PendingReasoningCollapse | null>(null);

  const threadOf = (block: HTMLElement | null) =>
    block?.closest<HTMLElement>(`.${styles.thread}`) ?? null;

  const collapse = () => {
    const block = blockRef.current;
    const thread = threadOf(block);
    const next = block && thread ? nextContentAfter(block, thread) : null;
    if (block && thread) {
      const view = thread.getBoundingClientRect();
      const plan = planReasoningCollapseScroll({
        viewportTop: view.top,
        viewportBottom: view.bottom,
        blockTop: block.getBoundingClientRect().top,
        nextTop: next ? next.getBoundingClientRect().top : null,
      });
      pendingRef.current =
        plan.kind === "hold"
          ? { kind: "hold", anchor: plan.anchor === "next" && next ? next : block, offset: plan.offset }
          : { kind: "align" };
    } else {
      pendingRef.current = null;
    }
    setOpen(false);
  };

  useLayoutEffect(() => {
    const pending = pendingRef.current;
    pendingRef.current = null;
    const block = blockRef.current;
    const thread = threadOf(block);
    if (!pending || !block || !thread) return;
    const place = () => {
      const view = thread.getBoundingClientRect();
      if (pending.kind === "hold" && pending.anchor.isConnected) {
        // Content that shrank away above moved up on screen by the removed
        // height; scrolling back by the same amount restores the offset.
        thread.scrollTop += pending.anchor.getBoundingClientRect().top - view.top - pending.offset;
        return;
      }
      thread.scrollTop += block.getBoundingClientRect().top - view.top;
    };
    place();
    // Virtualized rows re-measure after this commit — settle on real heights.
    const raf = window.requestAnimationFrame(place);
    return () => window.cancelAnimationFrame(raf);
  }, [open, blockRef]);

  return collapse;
}

/** Icon-only collapse control that floats inside an expanded reasoning body.
 *  It sticks to the bottom of the thread scrollport, so a long transcript can
 *  be closed from where it is being read — the header toggle is pinned to the
 *  top of the screen, which on phones means reaching all the way back up.
 *  Only the live (last) phase pins: two sticky buttons would overlap. */
function StepsCollapseButton({
  onClick,
  sticky = true,
}: {
  onClick: () => void;
  sticky?: boolean;
}) {
  const t = useT();
  return (
    <button
      type="button"
      className={`${styles.stepsCollapse}${sticky ? ` ${styles.stepsCollapseSticky}` : ""}`}
      onClick={onClick}
      title={t("common.collapseThinking")}
      aria-label={t("common.collapseThinking")}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
        <path
          d="M6 15l6-6 6 6"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  );
}

function StickyStepsToggle({
  open,
  liveHeader,
  label,
  time = "",
  onClick,
  sticky = true,
}: {
  open: boolean;
  liveHeader: boolean;
  label: string;
  /** Measured span shown next to the label, e.g. "12 с" / "1 мин 5 с". */
  time?: string;
  onClick: () => void;
  /** When false, header stays in normal flow (older timeline phases). */
  sticky?: boolean;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [isStuck, setIsStuck] = useState(false);
  const enableSticky = sticky && open;

  useEffect(() => {
    const el = ref.current;
    if (!el || !enableSticky || typeof IntersectionObserver === "undefined") {
      setIsStuck(false);
      return;
    }
    const root = el.closest(`.${styles.thread}`) ?? null;
    const padTop =
      root instanceof Element
        ? Number.parseFloat(getComputedStyle(root).paddingTop) || 0
        : 0;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry) return;
        const rootTop = entry.rootBounds?.top ?? 0;
        setIsStuck(entry.boundingClientRect.top <= rootTop + padTop + 2);
      },
      {
        root: root instanceof Element ? root : null,
        threshold: [1],
        rootMargin: `-${Math.max(0, padTop)}px 0px 0px 0px`,
      },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [enableSticky]);

  return (
    <button
      ref={ref}
      type="button"
      tabIndex={-1}
      className={`${styles.stepsToggle}${enableSticky ? ` ${styles.stepsToggleSticky}` : ""}`}
      data-stuck={enableSticky && isStuck ? "true" : "false"}
      aria-expanded={open}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      <span className={styles.stepsIcon}>
        <ThoughtSparkIcon size={16} />
      </span>
      <span className={styles.stepsTitle}>
        {liveHeader ? <span className={styles.pulseDot} /> : null}
        {label}
        {time ? <span className={styles.stepsTime}>{time}</span> : null}
      </span>
      <span
        className={`${styles.stepsChevron} ${open ? styles.stepsChevronOpen : ""}`}
        aria-hidden
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none">
          <path
            d="M9 6l6 6-6 6"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
    </button>
  );
}

function StepsSpoiler({
  parts,
  streaming,
  turnActive,
  autoExpand,
  messageId,
  sessionId,
  stepsGlobalTick,
  durations,
  timeMs,
  body,
  skipOuter,
  firstTokenMs,
}: {
  parts: MessagePartDto[];
  streaming: boolean;
  turnActive?: boolean;
  autoExpand: boolean;
  messageId: string;
  sessionId: string;
  stepsGlobalTick: number;
  /** Measured span per part, for the rows inside the body. */
  durations?: Map<string, number>;
  /** Measured span of this spoiler's own contents. Overrides the turn-wide
   *  stamp the harness reports on thoughts, which covers the answer too. */
  timeMs?: number;
  /** Pre-rendered open body. The agent-turn timeline passes its phased items
   *  here so the finished turn keeps the same structure it streamed with;
   *  without it the spoiler renders `parts` flat. */
  body?: ReactNode;
  /** True when the phased body holds exactly one item (one run, or a lone
   *  text/question). The outer header would only wrap that single inner
   *  spoiler, so the caller lets the body render directly instead. */
  skipOuter?: boolean;
  /** Time from the prompt to the turn's first token. The phased caller renders
   *  it inside its own body; the flat body above needs it here. */
  firstTokenMs?: number;
}) {
  const t = useT();
  const locale = useLocale();
  const [open, setOpenState] = useState(
    () => expandedStepsByMessage.get(messageId) ?? autoExpand,
  );
  const setOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    setOpenState((prev) => {
      const value = typeof next === "function" ? next(prev) : next;
      expandedStepsByMessage.set(messageId, value);
      return value;
    });
  };
  const blockRef = useRef<HTMLDivElement>(null);
  const collapseBlock = useReasoningCollapseScroll(blockRef, open, setOpen);
  const [holdEmptyLive, setHoldEmptyLive] = useState(streaming);

  /**
   * Height of this spoiler's own header, published as `--steps-head-h`: the run
   * headers inside the open body pin just below it (see `.stepsToggleSticky`)
   * instead of exactly over it, so the turn's collapse control and the run's
   * own stay reachable at the same time.
   */
  useEffect(() => {
    const root = blockRef.current;
    const head = root?.firstElementChild;
    if (!root || !(head instanceof HTMLElement)) return;
    if (!head.classList.contains(styles.stepsToggle)) return;
    const publish = () => root.style.setProperty("--steps-head-h", `${head.offsetHeight}px`);
    publish();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(publish);
    observer.observe(head);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--steps-head-h");
    };
  }, [open, skipOuter, body]);
  useEffect(() => {
    if (streaming) {
      setHoldEmptyLive(true);
      return;
    }
    if (parts.length > 0) {
      setHoldEmptyLive(false);
      return;
    }
    const id = window.setTimeout(() => setHoldEmptyLive(false), 160);
    return () => window.clearTimeout(id);
  }, [streaming, parts.length]);

  const prevAutoExpandRef = useRef(autoExpand);
  useEffect(() => {
    if (prevAutoExpandRef.current === autoExpand) return;
    prevAutoExpandRef.current = autoExpand;
    setOpen(autoExpand);
  }, [autoExpand, setOpen]);

  const prevTickRef = useRef(stepsGlobalTick);
  useEffect(() => {
    if (prevTickRef.current === stepsGlobalTick) return;
    prevTickRef.current = stepsGlobalTick;
    if (stepsGlobalTick === 0) return;
    setOpen(autoExpand);
  }, [stepsGlobalTick, autoExpand, setOpen]);

  // A parked question renders joined to its lead-in text; every other part keeps
  // the flat emission-order body. The lead-in is claimed here (and filtered out
  // of `parts` by the caller), so it is never rendered twice.
  //
  // Folded above the two early returns below, unconditionally: a hook cannot be
  // skipped, and a block that goes from "no parts" (or from a `skipOuter` body)
  // to a real transcript renders one hook more than the render before it. React
  // answers that by tearing the whole tree down — a blank page, not a warning.
  const parkedPreambles = useMemo(() => {
    if (!unansweredQuestionParts(parts).length) return null;
    return new Map(
      buildAgentTimeline(parts)
        .filter((item): item is AgentQuestionItem => item.kind === "question")
        .map((item) => [item.key, item] as const),
    );
  }, [parts]);

  const liveHeader = streaming || holdEmptyLive || (Boolean(turnActive) && parts.length === 0);

  if (parts.length === 0 && !liveHeader) return null;

  // A finished turn whose whole transcript is one item — a single run, or a
  // lone intermediate text — does not need the outer header: it would wrap
  // exactly one inner spoiler (or nothing to hide). The caller passes the
  // phased body already rendered; show it as-is.
  if (skipOuter && body) return <div className={styles.steps}>{body}</div>;

  const stepsLength = parts.length;
  const ttfts = partTtfts(parts);
  const subagentParts = parts.filter((p) => p.type === "subagent");
  const showSubagentsOutside = !open && subagentParts.length > 0;

  // Span of this spoiler's own contents, measured from the part timeline.
  // `timeMs` lets the phased caller pass the sum it already computed; otherwise
  // it is summed here, so both modes state the same number for the same block.
  // The harness-reported `durationMs` on thoughts is the whole ACP request
  // (answer included) and is deliberately not used.
  const spanMs = timeMs ?? (durations ? sumDurations(parts, durations) : 0);
  const label = liveHeader ? t("common.working") : t("common.worked");

  const renderPart = (part: MessagePartDto, idx: number, listLength: number) => {
    if (part.type === "question") {
      return <QuestionPartView key={part.id} part={part} sessionId={sessionId} />;
    }
    const status = String(part.payload.status ?? "").toLowerCase();
    const toolLive =
      status === "in_progress" || status === "pending" || status === "running";
    const isLast = streaming && idx === listLength - 1;
    const live =
      part.type === "tool_call" || part.type === "subagent" ? streaming && toolLive : isLast;
    return part.type === "tool_call" ? (
      <ToolCallRow
        key={part.id}
        part={part}
        streaming={live}
        durationMs={durations?.get(part.id)}
        ttftMs={ttfts.get(part.id)}
      />
    ) : (
      <PartView key={part.id} part={part} embedded streaming={live} sessionId={sessionId} />
    );
  };

  const renderFlatPart = (part: MessagePartDto, idx: number) => {
    const bucket = parkedPreambles?.get(part.id);
    if (bucket) return <QuestionBucketView key={part.id} item={bucket} sessionId={sessionId} />;
    return renderPart(part, idx, stepsLength);
  };

  return (
    <div className={`${styles.steps} ${open ? styles.stepsOpen : ""}`} ref={blockRef}>
      <StickyStepsToggle
        open={open}
        liveHeader={liveHeader}
        label={label}
        time={formatDuration(spanMs, locale, t)}
        onClick={() => (open ? collapseBlock() : setOpen(true))}
      />
      {showSubagentsOutside ? (
        <div className={styles.stepsSubagentsPeek}>
          {subagentParts
            .slice()
            .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
            .map((part, idx) => renderPart(part, idx, subagentParts.length))}
        </div>
      ) : null}
      {!open ? <SpawnedChatPeek parts={parts} /> : null}
      {open && parts.length > 0 && (
        <div className={styles.stepsBody}>
          {body ?? (
            <>
              <FirstTokenRow ms={firstTokenMs} />
              {[...parts]
                .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
                .map((part, idx) => renderFlatPart(part, idx))}
            </>
          )}
          <StepsCollapseButton onClick={collapseBlock} />
        </div>
      )}
    </div>
  );
}

function renderTimelineAction(
  part: MessagePartDto,
  streaming: boolean,
  sessionId: string | null,
  durationMs?: number,
  ttftMs?: number,
) {
  const status = String(part.payload.status ?? "").toLowerCase();
  const toolLive =
    status === "in_progress" || status === "pending" || status === "running";
  const live = streaming && toolLive;
  if (part.type === "subagent") {
    return <SubagentPartView part={part} streaming={live} sessionId={sessionId} />;
  }
  return <ToolCallRow part={part} streaming={live} durationMs={durationMs} ttftMs={ttftMs} />;
}

/**
 * The turn's first token, on a line of its own above the work.
 *
 * A row badge would lie here: every `ttftMs` in the transcript measures a tool
 * (tool result → next token), and the very first request of a turn has no tool
 * behind it — which is exactly why the wait that a reader stares at was the one
 * wait with no number on screen. The server stamps this one on the turn's first
 * part (`firstTokenMs`), so it says the same thing for a turn that opened with
 * reasoning, with a tool call, or with plain text.
 */
function FirstTokenRow({ ms }: { ms?: number }) {
  const t = useT();
  const locale = useLocale();
  const value = ms == null ? "" : formatDuration(ms, locale, t);
  if (!value) return null;
  return (
    <div className={styles.stepsLeadRow} title={t("common.firstTokenHint", { value })}>
      <span className={styles.stepsLeadIcon} aria-hidden>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none">
          <circle cx="12" cy="12" r="8.4" stroke="currentColor" strokeWidth="1.7" />
          <path
            d="M12 7.6V12l3 1.9"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
      {t("common.firstTokenRow", { value })}
    </div>
  );
}

/** A single thought block: its own spoiler, because a reasoning block is often
 *  thousands of characters and would flatten the run it sits in. */
function ThoughtBlock({
  part,
  autoExpand,
  streaming,
  durationMs,
}: {
  part: MessagePartDto;
  autoExpand: boolean;
  streaming: boolean;
  durationMs?: number;
}) {
  const t = useT();
  const locale = useLocale();
  const openKey = `thought:${part.id}`;
  const [open, setOpenState] = useState(() => expandedPartIds.get(openKey) ?? autoExpand);
  const setOpen = (next: boolean) => {
    setOpenState(next);
    expandedPartIds.set(openKey, next);
  };
  const blockRef = useRef<HTMLDivElement>(null);
  const collapseBlock = useReasoningCollapseScroll(blockRef, open, () => setOpen(false));

  const prevAutoExpandRef = useRef(autoExpand);
  useEffect(() => {
    if (prevAutoExpandRef.current === autoExpand) return;
    prevAutoExpandRef.current = autoExpand;
    setOpen(autoExpand);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoExpand]);

  const text = String(part.payload.text ?? "").trim();
  if (!text) return null;

  return (
    <div className={styles.thought} ref={blockRef}>
      <button
        type="button"
        tabIndex={-1}
        className={styles.partToggle}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => (open ? collapseBlock() : setOpen(true))}
        aria-expanded={open}
      >
        <span className={styles.thoughtLabel}>
          {streaming ? <span className={styles.pulseDot} /> : null}
          {t("common.reasoning")}
        </span>
        <span className={styles.thoughtTime}>{formatDuration(durationMs ?? 0, locale, t)}</span>
        <span className={styles.thoughtChevron} aria-hidden>
          {open ? "\u25be" : "\u25b8"}
        </span>
      </button>
      {open ? <div className={styles.thoughtBody}>{renderThoughtText(text)}</div> : null}
    </div>
  );
}

/** Renders one timeline part at run depth: thoughts get their own spoiler,
 *  tools/subagents a bare row. */
function renderTimelinePart(
  part: MessagePartDto,
  streaming: boolean,
  autoExpand: boolean,
  sessionId: string | null,
  durationMs?: number,
  ttftMs?: number,
) {
  return part.type === "thought" ? (
    <ThoughtBlock
      part={part}
      autoExpand={autoExpand}
      streaming={streaming}
      durationMs={durationMs}
    />
  ) : (
    renderTimelineAction(part, streaming, sessionId, durationMs, ttftMs)
  );
}

/** One contiguous stretch of agent activity — thoughts and tool calls in
 *  emission order. While the turn runs this is what streams on screen; after it
 *  stops the same block is what sits inside the single collapsed spoiler.
 *
 *  Its header time is the measured span of its own parts (`durationMs`, ticking
 *  while the run is live), never the turn-wide stamp the harness reports. */
function ActivityRunBlock({
  parts,
  streaming,
  paused = false,
  autoExpand,
  runKey,
  sessionId,
  durationMs,
  durations,
  stepsGlobalTick,
  sticky = true,
  stickyCollapse = sticky,
  firstTokenMs,
}: {
  parts: MessagePartDto[];
  streaming: boolean;
  /** Turn parked on the user: the header must state the block as finished
   *  rather than pulse "Работаю…" over an agent that is waiting. */
  paused?: boolean;
  autoExpand: boolean;
  runKey: string;
  /** The chat a local image path in these parts is resolved against. */
  sessionId: string | null;
  durationMs: number;
  durations: Map<string, number>;
  stepsGlobalTick: number;
  /** Pin this run's header while it is on screen (see AgentTimelineItems). */
  sticky?: boolean;
  /** Pin the floating bottom button too — live run only, or two of them would
   *  land on top of each other while their bodies are both on screen. */
  stickyCollapse?: boolean;
  /** Time from the prompt to the turn's first token. Only the turn's FIRST run
   *  gets it, and it sits inside the body: it is a fact about the work, so it
   *  opens and closes with the work. */
  firstTokenMs?: number;
}) {
  const t = useT();
  const locale = useLocale();
  const openKey = `steps-run:${runKey}`;
  const [open, setOpenState] = useState(() => expandedPartIds.get(openKey) ?? autoExpand);
  const setOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    setOpenState((prev) => {
      const value = typeof next === "function" ? next(prev) : next;
      expandedPartIds.set(openKey, value);
      return value;
    });
  };
  const blockRef = useRef<HTMLDivElement>(null);
  const collapseBlock = useReasoningCollapseScroll(blockRef, open, setOpen);

  const prevAutoExpandRef = useRef(autoExpand);
  useEffect(() => {
    if (prevAutoExpandRef.current === autoExpand) return;
    prevAutoExpandRef.current = autoExpand;
    setOpen(autoExpand);
  }, [autoExpand, setOpen]);

  const prevTickRef = useRef(stepsGlobalTick);
  useEffect(() => {
    if (prevTickRef.current === stepsGlobalTick) return;
    prevTickRef.current = stepsGlobalTick;
    if (stepsGlobalTick === 0) return;
    setOpen(autoExpand);
  }, [stepsGlobalTick, autoExpand, setOpen]);

  const label = streaming && !paused ? t("common.working") : t("common.worked");
  const ttfts = partTtfts(parts);

  return (
    <div className={styles.agentPhase} ref={blockRef}>
      <StickyStepsToggle
        open={open}
        liveHeader={streaming && !paused}
        label={label}
        time={formatDuration(durationMs, locale, t)}
        sticky={sticky}
        onClick={() => (open ? collapseBlock() : setOpen(true))}
      />
      {!open ? <SpawnedChatPeek parts={parts} /> : null}
      {open && parts.length > 0 ? (
        <div className={styles.stepsBody}>
          <FirstTokenRow ms={firstTokenMs} />
          {parts.map((part, idx) => {
            const isLast = idx === parts.length - 1;
            return (
              <Fragment key={part.id}>
                {renderTimelinePart(
                  part,
                  streaming && isLast,
                  autoExpand,
                  sessionId,
                  durations.get(part.id),
                  ttfts.get(part.id),
                )}
              </Fragment>
            );
          })}
          <StepsCollapseButton sticky={stickyCollapse} onClick={collapseBlock} />
        </div>
      ) : null}
    </div>
  );
}

/** The turn's items in emission order — used inline while the agent generates
 *  and, unchanged, as the body of the finished spoiler. */
function AgentTimelineItems({
  items,
  streaming,
  paused = false,
  autoExpand,
  messageId,
  sessionId,
  durations,
  stepsGlobalTick,
  firstTokenMs,
  stickyRuns = true,
}: {
  items: AgentTimelineItem[];
  streaming: boolean;
  /** Turn parked on the user (see ActivityRunBlock). */
  paused?: boolean;
  autoExpand: boolean;
  messageId: string;
  sessionId: string;
  durations: Map<string, number>;
  stepsGlobalTick: number;
  /** Time from the prompt to the turn's first token. It rides on the first run
   *  block, not on this list: a row outside the blocks would sit above a
   *  collapsed header, and the reader asked for it to live under one. */
  firstTokenMs?: number;
  /** Pinned phase headers belong to the block the reader is inside: whichever
   *  run sits under the top edge of the scrollport keeps its header (and its
   *  collapse control) reachable without scrolling back up — live turns and the
   *  open body of a finished one alike. Inside a spoiler the run header pins
   *  under the spoiler's own header, never over it, so both stay tappable
   *  (`.stepsBody .stepsToggleSticky`). */
  stickyRuns?: boolean;
}) {
  // A live turn says "Работаю…" on its trailing run, and only there. When the
  // last thing in the timeline is not a run — the drift row the reader just
  // answered "Продолжить", a settled note, a compaction — nothing carried the
  // sign: the run above kept the frozen "Работал" it ended with while the loop
  // was already working on (Stop button and all). The waiting block goes after
  // it, exactly as it does before a turn's first part. A card still waiting for
  // the reader is the exception: the agent is parked, the row says "Ход
  // приостановлен", and nothing may pulse over it.
  const tail = items[items.length - 1];
  const tailHolds =
    (tail?.kind === "question" || tail?.kind === "context_drift") &&
    Boolean(tail.part.payload.pending);
  const shown =
    streaming && tail && !tailHolds && tail.kind !== "run" && tail.kind !== "text"
      ? [...items, EMPTY_LIVE_RUN]
      : items;
  // The first-token row goes inside the turn's first run — a turn can open on a
  // text item (a preamble the model streamed before its first tool), and the
  // number belongs with the work, not above an answer.
  const firstRunIdx = shown.findIndex((item) => item.kind === "run");
  return (
    <>
      {shown.map((item, idx) => {
        const isLast = idx === shown.length - 1;
        if (item.kind === "run") {
          // Keyed by position, not by the run's first part: the empty live block
          // that waits for the first token has no part to name it after, so a
          // part-id key made it swap identity the moment reasoning arrived —
          // the block remounted and dropped to collapsed under the reader.
          const runKey = `${messageId}:${idx}`;
          return (
            <ActivityRunBlock
              key={runKey}
              parts={item.parts}
              streaming={streaming && isLast}
              paused={paused}
              autoExpand={autoExpand}
              runKey={runKey}
              sessionId={sessionId}
              durationMs={sumDurations(item.parts, durations)}
              durations={durations}
              stepsGlobalTick={stepsGlobalTick}
              sticky={stickyRuns}
              stickyCollapse={stickyRuns && isLast}
              firstTokenMs={idx === firstRunIdx ? firstTokenMs : undefined}
            />
          );
        }
        if (item.kind === "text") {
          return (
            <PartView
              key={item.key}
              part={item.part}
              embedded
              streaming={streaming && isLast}
              sessionId={sessionId}
            />
          );
        }

        if (item.kind === "compaction") {
          // Where the agent's window was squeezed, in place: the work above it
          // is what filled the context, the work below already ran on the
          // digest. Sits on its own row for the same reason a note does.
          return <CompactionRow key={item.key} part={item.part} sessionId={sessionId} />;
        }

        if (item.kind === "context_drift") {
          // The head of a request moved between two calls: drawn on its own row
          // for the same reason a compaction row is — it says what happened to
          // the window, not what the agent did with it.
          return <ContextDriftRow key={item.key} part={item.part} sessionId={sessionId} />;
        }

        if (item.kind === "note") {
          // A settled background job, written into this turn where it arrived:
          // it belongs to the work above and to the answer below it alike, so it
          // is drawn between them rather than appended to the turn's tail.
          const text = String(item.part.payload.text ?? "").trim();
          const question = parseChatQuestionNote(text);
          if (question) return <ChatQuestionNoteCard key={item.key} note={question} />;
          const chatNote = parseChatDoneNote(text);
          if (chatNote) return <ChatNoteCard key={item.key} note={chatNote} />;
          const note = parseBackgroundJobNote(text);
          return note ? (
            <BackgroundNoteCard key={item.key} note={note} />
          ) : (
            <pre key={item.key} className={styles.noteOutput}>
              {text}
            </pre>
          );
        }

        if (item.kind === "question") {
          return <QuestionBucketView key={item.key} item={item} sessionId={sessionId} />;
        }
        return null;
      })}
    </>
  );
}

/** The live turn's block before its first part arrives. */
const EMPTY_LIVE_RUN: AgentTimelineItem = { kind: "run", parts: [] };

function AgentTurnTimeline({
  parts,
  streaming,
  paused = false,
  autoExpand,
  messageId,
  sessionId,
  durations,
  stepsGlobalTick,
  firstTokenMs,
}: {
  parts: MessagePartDto[];
  streaming: boolean;
  /** The turn is parked on the user (open question / permission prompt): no
   *  token is coming until they answer, so nothing may claim to be working or
   *  keep counting. */
  paused?: boolean;
  autoExpand: boolean;
  messageId: string;
  sessionId: string;
  durations: Map<string, number>;
  stepsGlobalTick: number;
  /** Time from the prompt to the turn's first token — drawn above the work. */
  firstTokenMs?: number;
}) {
  const items = useMemo(() => buildAgentTimeline(parts), [parts]);
  const [holdEmptyLive, setHoldEmptyLive] = useState(streaming);
  useEffect(() => {
    if (streaming) {
      setHoldEmptyLive(true);
      return;
    }
    if (parts.length > 0) {
      setHoldEmptyLive(false);
      return;
    }
    const id = window.setTimeout(() => setHoldEmptyLive(false), 160);
    return () => window.clearTimeout(id);
  }, [streaming, parts.length]);

  const liveHeader = (streaming || holdEmptyLive) && !paused;
  if (items.length === 0 && !liveHeader) return null;
  // A live turn opens before its first part exists. That empty block goes
  // through the same list as the real runs so it keeps its identity when the
  // first thought lands - a separate branch made React tear the block down and
  // build it again under the reader.
  const shown = items.length === 0 ? [EMPTY_LIVE_RUN] : items;

  return (
    <div className={styles.agentTimeline}>
      <AgentTimelineItems
        items={shown}
        streaming={(streaming || items.length === 0) && !paused}
        paused={paused}
        autoExpand={autoExpand}
        messageId={messageId}
        sessionId={sessionId}
        durations={durations}
        stepsGlobalTick={stepsGlobalTick}
        firstTokenMs={firstTokenMs}
      />
    </div>
  );
}

function hasRenderableAssistantContent(parts: MessagePartDto[]) {
  return parts.some((p) => {
    if (p.type === "question") return true;
    // A turn that only took a note still happened, and the note says so.
    if (p.type === "note") return true;
    // Harness filler for empty model messages renders as nothing.
    if (p.type === "text") {
      const text = String(p.payload.text ?? "");
      return Boolean(text.trim()) && !isProtocolPlaceholder(text);
    }
    // A picture is the whole content of a generation turn.
    if (isGeneratedImagePart(p)) return true;
    if (p.type === "thought") {
      return Boolean(String(p.payload.text ?? "").trim());
    }
    if (p.type === "subagent" || p.type === "tool_call") {
      return true;
    }
    // A compaction row is the whole transcript of a manual `/compact` turn.
    if (p.type === "compaction") return true;
    // A drift row is the turn's own report about its window.
    if (p.type === "context_drift") return true;
    return false;
  });
}

function assistantPlainText(message: MessageDto) {
  return coalesceParts(message.parts)
    .filter((p) => p.type === "text" && !isProtocolPlaceholder(String(p.payload.text ?? "")))
    .map((p) => String(p.payload.text ?? ""))
    .join("\n\n")
    .trim();
}

function MessageActions({
  message,
  session,
  onRegenerate,
  hidden = false,
  ctxRef,
}: {
  message: MessageDto;
  session: SessionDetailDto | null;
  onRegenerate: () => void;
  hidden?: boolean;
  ctxRef?: RefObject<MessageCtxHandle | null>;
}) {
  const t = useT();
  const settings = useAppStore((s) => s.settings);
  const showHints = useShowHotkeyHints();
  const speakingMessageId = useAppStore((s) => s.speakingMessageId);
  const setSpeakingMessageId = useAppStore((s) => s.setSpeakingMessageId);
  const setTtsLoading = useAppStore((s) => s.setTtsLoading);
  const text = messagePlainText(message);
  const [copied, setCopied] = useState(false);
  const [rating, setRatingState] = useState<MsgRating | null>(() => readMessageRating(message.id));
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null);
  const [ctxPos, setCtxPos] = useState<{ x: number; y: number } | null>(null);
  const [ctxSelection, setCtxSelection] = useState("");
  const { tip: shareTip, shareLink } = useShareLinkTip();
  const [dislikeOpen, setDislikeOpen] = useState(false);
  const [dislikeText, setDislikeText] = useState("");
  const [dislikeBusy, setDislikeBusy] = useState(false);
  const [dislikeDone, setDislikeDone] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const ctxMenuRef = useRef<HTMLDivElement>(null);
  const runRef = useRef<(action: MessageHotAction) => boolean>(() => false);
  const speaking = speakingMessageId === message.id;

  useImperativeHandle(
    ctxRef,
    () => ({
      openAt: (x, y) => {
        setMenuPos(null);
        setCtxSelection(readDomSelection());
        setCtxPos({
          x: Math.min(Math.max(8, x), window.innerWidth - 240),
          y: Math.min(Math.max(8, y), window.innerHeight - 280),
        });
        setMessageHotkeyHover(message.id);
        armMessageHotkey(message.id);
      },
    }),
    [message.id],
  );

  const copy = async () => {
    try {
      await copyTextToClipboard(text);
      setCopied(true);
      showToast(t("common.toastCopied"), { tone: "success", id: "clipboard" });
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      // ignore
    }
  };

  const copySelection = async () => {
    try {
      await copyTextToClipboard(ctxSelection || readDomSelection());
      setCopied(true);
      showToast(t("common.toastCopied"), { tone: "success", id: "clipboard" });
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      // ignore
    }
  };

  /** Share a deep link to this message: open the same chat, jump to it. */
  const shareAt = (x: number, y: number) => {
    if (!text) return;
    void shareLink(chatLink(session?.id ?? "", message.id), t("chat.shareCopied"), x, y);
  };

  const share = (e: MouseEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    shareAt(Math.min(rect.right - 224, window.innerWidth - 240), rect.bottom);
  };

  const setRating = (next: MsgRating | null) => {
    const prev = rating;
    writeMessageRating(message.id, next);
    setRatingState(next);
    // Keep the "liked" collection in sync: like → add, unlike/dislike → drop.
    if (next === "like") {
      saveLikedMessage({
        messageId: message.id,
        sessionId: session?.id ?? "",
        sessionTitle: session?.title ?? "",
        text,
        at: new Date().toISOString(),
      });
      showToast(t("common.toastLiked"), { tone: "success", id: `rate-${message.id}` });
    } else {
      removeLikedMessage(message.id);
      if (next === "dislike") {
        showToast(t("common.toastDisliked"), { tone: "info", id: `rate-${message.id}` });
      } else if (prev === "like") {
        showToast(t("common.toastUnliked"), { tone: "info", id: `rate-${message.id}` });
      }
    }
  };

  useEffect(() => {
    // Stop read-aloud if this message unmounts (session switch, regeneration…).
    return () => {
      if (useAppStore.getState().speakingMessageId === message.id) stopReadAloud();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [message.id]);

  const toggleSpeak = () => {
    setMenuPos(null);
    setCtxPos(null);
    if (speaking) {
      stopReadAloud();
      return;
    }
    const clean = stripMarkdownForSpeech(text);
    if (!clean) return;
    // Flip the stop button immediately; the spinner shows while the engine
    // generates the audio.
    setSpeakingMessageId(message.id);
    setTtsLoading(true);
    startReadAloud(clean, dominantLanguage(clean), settings.ttsVoiceGender ?? "", {
      onPlaying: () => setTtsLoading(false),
      onEnd: () => {
        setSpeakingMessageId(null);
        setTtsLoading(false);
      },
    });
  };

  useEffect(() => {
    if (!menuPos && !ctxPos) return;
    const onDown = (e: Event) => {
      const node = e.target as Node;
      if (menuRef.current?.contains(node) || ctxMenuRef.current?.contains(node)) return;
      setMenuPos(null);
      setCtxPos(null);
      setCtxSelection("");
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setMenuPos(null);
      setCtxPos(null);
      setCtxSelection("");
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("touchstart", onDown);
    document.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("touchstart", onDown);
      document.removeEventListener("keydown", onEsc);
    };
  }, [menuPos, ctxPos]);

  const openMenu = (e: MouseEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setMenuPos({
      x: Math.min(rect.right - 184, window.innerWidth - 200),
      y: rect.bottom + 6,
    });
  };

  const submitDislike = async () => {
    const comment = dislikeText.trim();
    if (!comment || dislikeBusy) return;
    setDislikeBusy(true);
    try {
      await submitDiagnosticsDump({
        reason: "dislike",
        note: comment,
        sessionId: session?.id,
        dislike: { messageId: message.id, role: message.role, text, comment },
      });
      setRating("dislike");
      setDislikeDone(true);
      window.setTimeout(() => {
        setDislikeOpen(false);
        setDislikeDone(false);
        setDislikeText("");
        setDislikeBusy(false);
      }, 1400);
    } catch {
      setDislikeBusy(false);
    }
  };

  const tabIndex = hidden ? -1 : undefined;
  const likeActive = rating === "like";
  const dislikeActive = rating === "dislike";

  // Configurable actions in the user's order. "edit" lives on user messages
  // only. Every enabled action renders as an icon in its configured position
  // (read-aloud included); the "⋯" overflow holds anything beyond the icons.
  const chatActions = settings.chatActions ?? [];
  const enabledActions = useMemo(
    () => chatActions.filter((a) => a !== "edit"),
    [chatActions],
  );
  const iconActions = enabledActions.slice(0, 6);
  const overflowActions = enabledActions.slice(6);

  const runCtxAction = (id: (typeof enabledActions)[number]) => {
    const at = ctxPos;
    setCtxPos(null);
    setCtxSelection("");
    switch (id) {
      case "copy":
        void copy();
        break;
      case "like":
        setRating(likeActive ? null : "like");
        break;
      case "dislike":
        setDislikeOpen(true);
        break;
      case "share":
        if (at) shareAt(at.x, at.y);
        else shareAt(window.innerWidth - 40, window.innerHeight - 40);
        break;
      case "regenerate":
        onRegenerate();
        break;
      case "readAloud":
        toggleSpeak();
        break;
      default:
        break;
    }
  };

  runRef.current = (action) => {
    if (action === "copySelection") {
      if (!enabledActions.includes("copy")) return false;
      setCtxPos(null);
      void copySelection().finally(() => setCtxSelection(""));
      return true;
    }
    if (action === "copy" || action === "like" || action === "dislike" || action === "share" || action === "regenerate" || action === "readAloud") {
      if (!enabledActions.includes(action)) return false;
      if (action === "regenerate" && !session) return false;
      runCtxAction(action);
      return true;
    }
    return false;
  };

  useEffect(() => {
    const target = {
      id: message.id,
      menuOpen: Boolean(ctxPos),
      has: (action: MessageHotAction) => {
        if (action === "copySelection") return enabledActions.includes("copy");
        if (action === "edit") return false;
        return enabledActions.includes(action) && !(action === "regenerate" && !session);
      },
      run: (action: MessageHotAction) => runRef.current(action),
      selectionInMessage: () => selectionInsideMessage(message.id),
    };
    const unreg = registerMessageHotkeys(target);
    updateMessageHotkeys(target);
    return unreg;
  }, [message.id, ctxPos, enabledActions, session]);

  const shortcuts = messageHotkeyLabels();
  const hint = (value: string | undefined) => (showHints ? value : undefined);

  const ctxShortcut = (id: (typeof enabledActions)[number]) => {
    switch (id) {
      case "copy":
        return hint(ctxSelection ? shortcuts.copyMessage : shortcuts.copy);
      case "like":
        return hint(shortcuts.like);
      case "dislike":
        return hint(shortcuts.dislike);
      case "share":
        return hint(shortcuts.share);
      case "regenerate":
        return hint(shortcuts.regenerate);
      case "readAloud":
        return hint(shortcuts.readAloud);
      default:
        return undefined;
    }
  };

  const ctxLabel = (id: (typeof enabledActions)[number]) => {
    switch (id) {
      case "copy":
        return ctxSelection
          ? t("common.copyMessage")
          : copied
            ? t("common.copied")
            : t("common.copy");
      case "like":
        return likeActive ? t("chat.liked") : t("common.like");
      case "dislike":
        return dislikeActive ? t("chat.disliked") : t("common.dislike");
      case "share":
        return t("common.share");
      case "regenerate":
        return t("chat.regenerate");
      case "readAloud":
        return speaking ? t("chat.stopReading") : t("chat.readAloud");
      default:
        return id;
    }
  };

  const renderIconAction = (id: (typeof iconActions)[number]) => {
    switch (id) {
      case "copy":
        return (
          <button
            type="button"
            className={styles.msgAction}
            title={copied ? t("common.copied") : t("common.copy")}
            aria-label={t("common.copy")}
            tabIndex={tabIndex}
            onClick={() => void copy()}
          >
            <IconCopy done={copied} />
          </button>
        );
      case "like":
        return (
          <button
            type="button"
            className={`${styles.msgAction}${likeActive ? ` ${styles.msgActionActive}` : ""}`}
            title={likeActive ? t("chat.liked") : t("common.like")}
            aria-label={likeActive ? t("chat.liked") : t("common.like")}
            aria-pressed={likeActive}
            tabIndex={tabIndex}
            onClick={() => setRating(likeActive ? null : "like")}
          >
            <MsgIcon>
              <path
                d="M7 11v9H5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h2Zm0 0 4.2-7.2A2.2 2.2 0 0 1 13.2 3h.3a2 2 0 0 1 2 2.3L14.8 11H20a2 2 0 0 1 2 2.3l-1.1 5.2A3 3 0 0 1 18 21H7"
                stroke="currentColor"
                strokeWidth="1.85"
                strokeLinejoin="round"
              />
            </MsgIcon>
          </button>
        );
      case "dislike":
        return (
          <button
            type="button"
            className={`${styles.msgAction}${dislikeActive ? ` ${styles.msgActionActive}` : ""}`}
            title={dislikeActive ? t("chat.disliked") : t("common.dislike")}
            aria-label={dislikeActive ? t("chat.disliked") : t("common.dislike")}
            aria-pressed={dislikeActive}
            tabIndex={tabIndex}
            onClick={() => (dislikeActive ? setRating(null) : setDislikeOpen(true))}
          >
            <MsgIcon>
              <path
                d="M17 13V4h2a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2Zm0 0-4.2 7.2A2.2 2.2 0 0 1 10.8 21h-.3a2 2 0 0 1-2-2.3L9.2 13H4a2 2 0 0 1-2-2.3L3.1 5.5A3 3 0 0 1 6 3h11"
                stroke="currentColor"
                strokeWidth="1.85"
                strokeLinejoin="round"
              />
            </MsgIcon>
          </button>
        );
      case "share":
        return (
          <button
            type="button"
            className={styles.msgAction}
            title={t("common.share")}
            aria-label={t("common.share")}
            tabIndex={tabIndex}
            onClick={(e) => void share(e)}
          >
            <MsgIcon>
              <path
                d="M12 3v10M12 3l-3.5 3.5M12 3l3.5 3.5M5 14v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"
                stroke="currentColor"
                strokeWidth="1.85"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </MsgIcon>
          </button>
        );
      case "regenerate":
        return (
          <button
            type="button"
            className={styles.msgAction}
            title={t("chat.regenerate")}
            aria-label={t("chat.regenerate")}
            disabled={!session}
            tabIndex={tabIndex}
            onClick={onRegenerate}
          >
            <MsgIcon>
              <path
                d="M4 12a8 8 0 0 1 13.7-5.7L20 8M20 4v4h-4M20 12a8 8 0 0 1-13.7 5.7L4 16M4 20v-4h4"
                stroke="currentColor"
                strokeWidth="1.85"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </MsgIcon>
          </button>
        );
      case "readAloud":
        return (
          <button
            type="button"
            className={`${styles.msgAction}${speaking ? ` ${styles.msgActionActive}` : ""}`}
            title={speaking ? t("chat.stopReading") : t("chat.readAloud")}
            aria-label={speaking ? t("chat.stopReading") : t("chat.readAloud")}
            aria-pressed={speaking}
            tabIndex={tabIndex}
            onClick={toggleSpeak}
          >
            <IconReadAloud />
          </button>
        );
      default:
        return null;
    }
  };

  return (
    <div
      className={`${styles.msgActions}${hidden ? ` ${styles.msgActionsHidden}` : ""}`}
      aria-label={t("common.actions")}
      aria-hidden={hidden}
    >
      {iconActions.map((id) => (
        // Keyed here rather than on each button: the case that renders null
        // (an action this message cannot offer) is the same list member.
        <Fragment key={id}>{renderIconAction(id)}</Fragment>
      ))}
      {overflowActions.length > 0 && (
        <button
          type="button"
          className={styles.msgAction}
          title={t("common.more")}
          aria-label={t("common.more")}
          aria-haspopup="menu"
          aria-expanded={Boolean(menuPos)}
          tabIndex={tabIndex}
          onClick={openMenu}
        >
          <MsgIcon>
            <circle cx="5" cy="12" r="1.7" fill="currentColor" />
            <circle cx="12" cy="12" r="1.7" fill="currentColor" />
            <circle cx="19" cy="12" r="1.7" fill="currentColor" />
          </MsgIcon>
        </button>
      )}

      {settings.chatShowMessageTime ? (
        <span className={styles.msgTime} aria-hidden>
          {new Date(message.createdAt).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          })}
        </span>
      ) : null}

      {menuPos &&
        createPortal(
          <div
            ref={menuRef}
            className={styles.msgActionMenu}
            style={{ left: menuPos.x, top: menuPos.y }}
            role="menu"
            aria-label={t("common.more")}
          >
            {overflowActions.map((id) =>
              id === "readAloud" ? (
                <button
                  key={id}
                  type="button"
                  role="menuitem"
                  className={styles.msgActionMenuItem}
                  onClick={toggleSpeak}
                >
                  <IconReadAloud />
                  {speaking ? t("chat.stopReading") : t("chat.readAloud")}
                </button>
              ) : null,
            )}
          </div>,
          document.body,
        )}

      {ctxPos &&
        (enabledActions.length > 0 || ctxSelection) &&
        createPortal(
          <div
            ref={ctxMenuRef}
            className={styles.msgActionMenu}
            style={{ left: ctxPos.x, top: ctxPos.y }}
            role="menu"
            aria-label={t("common.actions")}
          >
            {ctxSelection ? (
              <MsgMenuItem
                label={t("common.copySelection")}
                shortcut={hint(shortcuts.copySelection)}
                onClick={() => {
                  setCtxPos(null);
                  void copySelection().finally(() => setCtxSelection(""));
                }}
              >
                <IconCopy />
              </MsgMenuItem>
            ) : null}
            {enabledActions.map((id) => (
              <MsgMenuItem
                key={id}
                label={ctxLabel(id)}
                shortcut={ctxShortcut(id)}
                disabled={id === "regenerate" && !session}
                onClick={() => runCtxAction(id)}
              >
                {id === "copy" ? <IconCopy done={copied} /> : null}
                {id === "like" ? (
                  <MsgIcon>
                    <path
                      d="M7 11v9H5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h2Zm0 0 4.2-7.2A2.2 2.2 0 0 1 13.2 3h.3a2 2 0 0 1 2 2.3L14.8 11H20a2 2 0 0 1 2 2.3l-1.1 5.2A3 3 0 0 1 18 21H7"
                      stroke="currentColor"
                      strokeWidth="1.85"
                      strokeLinejoin="round"
                    />
                  </MsgIcon>
                ) : null}
                {id === "dislike" ? (
                  <MsgIcon>
                    <path
                      d="M17 13V4h2a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2Zm0 0-4.2 7.2A2.2 2.2 0 0 1 10.8 21h-.3a2 2 0 0 1-2-2.3L9.2 13H4a2 2 0 0 1-2-2.3L3.1 5.5A3 3 0 0 1 6 3h11"
                      stroke="currentColor"
                      strokeWidth="1.85"
                      strokeLinejoin="round"
                    />
                  </MsgIcon>
                ) : null}
                {id === "share" ? (
                  <MsgIcon>
                    <path
                      d="M12 3v10M12 3l-3.5 3.5M12 3l3.5 3.5M5 14v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"
                      stroke="currentColor"
                      strokeWidth="1.85"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </MsgIcon>
                ) : null}
                {id === "regenerate" ? (
                  <MsgIcon>
                    <path
                      d="M4 12a8 8 0 0 1 13.7-5.7L20 8M20 4v4h-4M20 12a8 8 0 0 1-13.7 5.7L4 16M4 20v-4h4"
                      stroke="currentColor"
                      strokeWidth="1.85"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </MsgIcon>
                ) : null}
                {id === "readAloud" ? <IconReadAloud /> : null}
              </MsgMenuItem>
            ))}
          </div>,
          document.body,
        )}

      <ShareLinkTip tip={shareTip} />
      {dislikeOpen &&
        createPortal(
          <AppDialog
            title={t("chat.dislikeTitle")}
            description={t("chat.dislikeDesc")}
            onClose={() => {
              if (!dislikeBusy) setDislikeOpen(false);
            }}
            actions={
              dislikeDone ? (
                <span className={styles.dislikeDone}>{t("chat.dislikeSent")}</span>
              ) : (
                <>
                  <button
                    type="button"
                    className={styles.dialogGhost}
                    disabled={dislikeBusy}
                    onClick={() => setDislikeOpen(false)}
                  >
                    {t("common.cancel")}
                  </button>
                  <button
                    type="button"
                    className={styles.dialogPrimary}
                    disabled={!dislikeText.trim() || dislikeBusy}
                    onClick={() => void submitDislike()}
                  >
                    {dislikeBusy ? t("chat.dislikeSending") : t("chat.dislikeSubmit")}
                  </button>
                </>
              )
            }
          >
            <textarea
              className={styles.dislikeField}
              value={dislikeText}
              onChange={(e) => setDislikeText(e.target.value)}
              placeholder={t("chat.dislikePlaceholder")}
              rows={4}
              autoFocus
            />
          </AppDialog>,
          document.body,
        )}
    </div>
  );
}

function subagentKey(part: MessagePartDto): string | null {
  const id = String(
    part.payload.toolCallId ??
      part.payload.tool_call_id ??
      (part.payload.raw as { toolCallId?: string; tool_call_id?: string } | undefined)?.toolCallId ??
      (part.payload.raw as { tool_call_id?: string } | undefined)?.tool_call_id ??
      "",
  ).trim();
  if (id) return `call:${id}`;
  const taskId = String(
    part.payload.task_id ??
      part.payload.taskId ??
      (part.payload.raw as { task_id?: string; taskId?: string } | undefined)?.task_id ??
      (part.payload.raw as { taskId?: string } | undefined)?.taskId ??
      "",
  ).trim();
  if (taskId) return `task:${taskId}`;
  // omp roster/progress cards carry the registry agent id; merge duplicate
  // cards for the same agent (e.g. one from tool_call routing, one from
  // _omp/agents/update) into a single card.
  const agentId = String(part.payload.agentId ?? "").trim();
  if (agentId) return `agent:${agentId}`;
  return null;
}

function subagentDisplayTitle(part: MessagePartDto): string {
  const raw = (part.payload.raw as Record<string, unknown> | undefined) ?? {};
  const args = (raw.rawInput ?? raw.input ?? raw.arguments) as Record<string, unknown> | undefined;
  const candidates = [
    part.payload.description,
    part.payload.title,
    args?.description,
    args?.title,
    raw.description,
    raw.title,
    part.payload.subagentType,
  ]
    .map((v) => String(v ?? "").trim())
    .filter((v) => v && !isPlaceholderSubagentTitle(v));
  return candidates[0] ?? "";
}

function isGenericSubagentTitle(title: string) {
  return isPlaceholderSubagentTitle(title);
}

function preferSubagentPart(a: MessagePartDto, b: MessagePartDto): MessagePartDto {
  const aTitle = subagentDisplayTitle(a);
  const bTitle = subagentDisplayTitle(b);
  const aGeneric = isGenericSubagentTitle(aTitle);
  const bGeneric = isGenericSubagentTitle(bTitle);
  if (aGeneric && !bGeneric) return { ...a, payload: { ...a.payload, ...b.payload, title: bTitle || aTitle, description: bTitle || aTitle } };
  if (!aGeneric && bGeneric) return { ...a, payload: { ...a.payload, ...b.payload, title: aTitle, description: aTitle } };
  // Prefer longer/more specific title, keep richer payload.
  const title = bTitle.length > aTitle.length ? bTitle : aTitle;
  return {
    ...a,
    type: "subagent",
    payload: {
      ...a.payload,
      ...b.payload,
      title: title || aTitle || bTitle || "",
      description: title || aTitle || bTitle || "",
    },
  };
}

function isSubagentLike(part: MessagePartDto) {
  if (part.type === "subagent") return true;
  if (part.type !== "tool_call") return false;
  const raw = (part.payload.raw as Record<string, unknown> | undefined) ?? {};
  const kind = String(raw.kind ?? part.payload.kind ?? "").trim();
  const toolName = String(raw.toolName ?? "").trim();
  const title = String(part.payload.title ?? part.payload.description ?? "").trim();
  // Registered adapters' subagent tool kinds + the built-in heuristic fallback.
  const metaKinds = useAppStore.getState().adapters.flatMap((a) => a.subagentToolKinds);
  if (isSubagentToolCall(kind) || metaKinds.includes(kind.toLowerCase())) return true;
  if (isSubagentToolCall(toolName) || metaKinds.includes(toolName.toLowerCase())) return true;
  // Cursor sometimes emits the Task spawn as a plain tool_call titled "Task: …".
  if (/^task\s*:/i.test(title)) return true;
  // Cursor Task often arrives as kind=other with description+prompt args.
  if (kind.toLowerCase() === "other") {
    const args = (raw.rawInput ?? raw.input ?? raw.arguments) as Record<string, unknown> | undefined;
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

function coalesceAssistantParts(
  parts: MessagePartDto[],
): MessagePartDto[] {
  // Filler dots are dropped before the merge, so the reasoning either side of
  // them stays adjacent and coalesces into one block instead of two split by an
  // empty line.
  const coalesced = coalesceParts(parts.filter((part) => !isDotOnlyText(part)));
  const out: MessagePartDto[] = [];
  const subagentIndexByKey = new Map<string, number>();

  for (const part of coalesced) {
    if (part.type === "error") {
      // Composer banner only — never keep error parts in the visible thread model.
      continue;
    }
    if (part.type === "thought" || part.type === "text") {
      out.push(part);
      continue;
    }

    const raw = (part.payload.raw as Record<string, unknown> | undefined) ?? {};
    const toolName = String(raw.toolName ?? "").trim().toLowerCase();
    const title = String(part.payload.title ?? part.payload.description ?? "").trim();
    const looksLikeTaskSpawn =
      toolName === "task" || /^task\s*:/i.test(title) || /^subagent(\s+task)?$/i.test(title);

    // Drop redundant Task spawn tool rows when they aren't promoteable, or
    // continue into subagent promotion below when they are.
    // Cursor often sends Task with empty rawInput at start — still promote.
    if (part.type === "tool_call" && looksLikeTaskSpawn && !isSubagentLike(part)) {
      const asEarly: MessagePartDto = {
        ...part,
        type: "subagent",
        payload: {
          ...part.payload,
          status:
            part.payload.status === "pending" || part.payload.status === "in_progress"
              ? "running"
              : part.payload.status || "running",
        },
      };
      const key = subagentKey(asEarly);
      if (key && subagentIndexByKey.has(key)) {
        const idx = subagentIndexByKey.get(key)!;
        out[idx] = preferSubagentPart(out[idx], asEarly);
        continue;
      }
      if (key) subagentIndexByKey.set(key, out.length);
      out.push(asEarly);
      continue;
    }

    // Regular tool calls surface inside the thinking block.
    if (!isSubagentLike(part)) {
      out.push(part);
      continue;
    }

    const args = (raw.rawInput ?? raw.input ?? raw.arguments) as Record<string, unknown> | undefined;
    const betterTitle = String(
      part.payload.description ??
        args?.description ??
        raw.description ??
        part.payload.title ??
        "",
    ).trim();
    const asSubagent: MessagePartDto =
      part.type === "tool_call"
        ? {
            ...part,
            type: "subagent",
            payload: {
              ...part.payload,
              ...(betterTitle && !isGenericSubagentTitle(betterTitle)
                ? { title: betterTitle, description: betterTitle }
                : {}),
              status:
                part.payload.status === "pending" || part.payload.status === "in_progress"
                  ? "running"
                  : part.payload.status,
            },
          }
        : part;
    const key = subagentKey(asSubagent);

    if (key && subagentIndexByKey.has(key)) {
      const idx = subagentIndexByKey.get(key)!;
      out[idx] = preferSubagentPart(out[idx], asSubagent);
      continue;
    }

    // Drop completed placeholder cards only — never hide a live subagent just
    // because another one already has a nicer title (that caused staggered appearance).
    const cardTitle = subagentDisplayTitle(asSubagent);
    const cardStatus = String(asSubagent.payload.status ?? "").toLowerCase();
    const cardLive =
      cardStatus === "running" ||
      cardStatus === "pending" ||
      cardStatus === "in_progress" ||
      !cardStatus;
    if (
      !cardLive &&
      (isGenericSubagentTitle(cardTitle) || /^task\s*:/i.test(cardTitle))
    ) {
      const hasNamed = out.some(
        (p) => p.type === "subagent" && !isGenericSubagentTitle(subagentDisplayTitle(p)),
      );
      if (hasNamed) continue;
    }

    if (key) subagentIndexByKey.set(key, out.length);
    out.push(asSubagent);
  }

  return out;
}

function AssistantParts({
  message,
  noteParts,
  session,
  onRegenerate,
  turnActive,
  stepsStreaming,
  autoExpandSteps,
  stepsGlobalTick,
}: {
  message: MessageDto;
  /** Background-job notes folded into this turn: they arrived after it, as
   *  messages of their own, and are drawn as its last work rows. */
  noteParts?: MessagePartDto[];
  session: SessionDetailDto | null;
  onRegenerate: () => void;
  turnActive: boolean;
  stepsStreaming: boolean;
  autoExpandSteps: boolean;
  stepsGlobalTick: number;
}) {
  // Keep typewriter "live" after the turn so late/peeled text still types out
  // instead of dumping in one frame when status flips to idle.
  const [paintStreaming, setPaintStreaming] = useState(stepsStreaming);
  const wasStreamingRef = useRef(stepsStreaming);
  useEffect(() => {
    if (stepsStreaming) {
      wasStreamingRef.current = true;
      setPaintStreaming(true);
      return;
    }
    // After a user-initiated stop (session already idle), show actions
    // immediately — no need to wait for late-arriving text.
    if (wasStreamingRef.current && session?.status === "idle") {
      wasStreamingRef.current = false;
      setPaintStreaming(false);
      return;
    }
    wasStreamingRef.current = false;
    const id = window.setTimeout(() => setPaintStreaming(false), 3200);
    return () => window.clearTimeout(id);
  }, [stepsStreaming, session?.status]);

  const parts = useMemo(() => {
    const own = coalesceAssistantParts(message.parts);
    // Folded notes ride at the turn's tail, in the order their jobs settled.
    return noteParts && noteParts.length > 0 ? [...own, ...noteParts] : own;
  }, [message.parts, noteParts]);

  // A parked question renders outside the spoiler (see below), so the "Working…"
  // header never covers an agent that is really waiting for the user.
  const parkedQuestions = useMemo(() => unansweredQuestionParts(parts), [parts]);
  const parked = parkedQuestions.length > 0;
  // Text the model wrote right before a parked question is that question's own
  // lead-in: it renders joined to the prompt, never as a loose block above it.
  // Peeled into the answer slot it sat under a closed "Работал" header with the
  // prompt below — a preamble detached from the question it introduces.
  const preamblesByQuestion = useMemo(
    () => (parked ? splitQuestionPreamble(parts) : new Map<string, MessagePartDto[]>()),
    [parked, parts],
  );
  const parkedPreambleParts = useMemo(() => {
    const ids = new Set<string>();
    for (const list of preamblesByQuestion.values()) for (const p of list) ids.add(p.id);
    return ids;
  }, [preamblesByQuestion]);
  /** A turn that is nothing but the squeeze: the `/compact` request itself. */
  const onlySqueeze = useMemo(
    () => parts.length > 0 && parts.every((p) => p.type === "compaction" || p.type === "error"),
    [parts],
  );
  // The final answer (last text part in emission order) stays outside the
  // steps block; intermediate texts, tools, and subagents interleave inside
  // it in emission order — same nesting as Cursor's thinking transcript.
  const stepsParts = useMemo(() => {
    const finalText = finalAnswerPart(parts, { streaming: stepsStreaming });
    return parts.filter(
      (p) =>
        p !== finalText &&
        p.type !== "error" &&
        // A compaction row is a thing that happened inside the turn — the very
        // line where the agent's window was squeezed — so it is drawn in place,
        // breaking the work the way a note does. A turn that is nothing but the
        // squeeze (a manual `/compact`) would then hide behind a closed "Работал"
        // header, so that one keeps the row on the surface (see `compactionParts`).
        (!onlySqueeze || p.type !== "compaction") &&
        // A generated picture is the turn's result, not a step of it — inside
        // the spoiler the reader would have to open it to see what was made.
        !isGeneratedImagePart(p) &&
        !parkedQuestions.includes(p) &&
        !parkedPreambleParts.has(p.id),
    );
  }, [parts, stepsStreaming, onlySqueeze, parkedQuestions, parkedPreambleParts]);
  const compactionParts = useMemo(
    () => (onlySqueeze ? parts.filter((p) => p.type === "compaction") : []),
    [onlySqueeze, parts],
  );
  const generatedImages = useMemo(
    () => parts.filter(isGeneratedImagePart),
    [parts],
  );
  const stepsLive = useMemo(
    () => stepsPartsStillLive(parts, stepsStreaming),
    [parts, stepsStreaming],
  );
  const mainParts = useMemo(() => {
    const finalText = finalAnswerPart(parts, { streaming: stepsStreaming });
    return parts.filter((p) => p === finalText && p.type !== "error");
  }, [parts, stepsStreaming]);
  const plain = useMemo(() => {
    return mainParts
      .filter((p) => p.type === "text")
      .map((p) => String(p.payload.text ?? ""))
      .join("\n\n")
      .trim();
  }, [mainParts]);
  const actionsCtxRef = useRef<MessageCtxHandle | null>(null);
  // Spans for every spoiler (thoughts, tools, aggregate blocks) come from the
  // part timeline of the whole message — including the answer, which is what
  // gives the trailing steps part its end. While generation is running the
  // open-ended trailing part is bounded by `now` and grows once a second — but
  // not while the turn is parked on a question: nobody is working then, so the
  // ticker (and the interval behind it) must stop with the agent.
  const live = !parked && (stepsStreaming || turnActive);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!live) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [live]);
  const durations = useMemo(
    () => partDurations(parts, { now: live ? now : undefined }),
    [parts, now, live],
  );
  const firstTokenMs = useMemo(() => turnFirstTokenMs(parts), [parts]);
  // Agent-turn timeline — the only reading of a turn. While the agent is still
  // generating (state 1) the turn reads as spoiler → text → spoiler → text …,
  // and it stays that way until the last token. Once generation stops (state 2)
  // everything but the final text folds into one spoiler whose body is that
  // same transcript.
  const timelineItems = useMemo(() => buildAgentTimeline(stepsParts), [stepsParts]);
  // A parked question renders in its own slot below (never inside a spoiler), so
  // its lead-in text has to travel with it: the bucket is the only place that
  // transcript appears on screen.
  const parkedBuckets = useMemo<AgentQuestionItem[]>(() => {
    const items: AgentQuestionItem[] = [];
    for (const [id, preamble] of preamblesByQuestion) {
      const part = parts.find((p) => p.id === id);
      if (part) items.push({ kind: "question", part, preamble, key: id });
    }
    return items;
  }, [preamblesByQuestion, parts]);

  return (
    <div
      className={styles.parts}
      data-msg-hotkey={message.id}
      onContextMenu={(e) => {
        if (isTouchUi()) return;
        const target = e.target as HTMLElement;
        if (target.closest("a, button, input, textarea")) return;
        if (!plain) return;
        e.preventDefault();
        actionsCtxRef.current?.openAt(e.clientX, e.clientY);
      }}
    >
      {compactionParts.map((part) => (
        <CompactionRow key={part.id} part={part} sessionId={message.sessionId} />
      ))}
      {turnActive ? (
        <AgentTurnTimeline
          parts={stepsParts}
          streaming={!parked && (stepsStreaming || turnActive)}
          paused={parked}
          autoExpand={autoExpandSteps}
          messageId={message.id}
          sessionId={message.sessionId}
          durations={durations}
          stepsGlobalTick={stepsGlobalTick}
          firstTokenMs={firstTokenMs}
        />
      ) : timelineItems.length > 0 ? (
        <StepsSpoiler
          parts={stepsParts}
          streaming={false}
          turnActive={false}
          autoExpand={autoExpandSteps}
          messageId={message.id}
          sessionId={message.sessionId}
          durations={durations}
          timeMs={sumDurations(stepsParts, durations)}
          stepsGlobalTick={stepsGlobalTick}
          skipOuter={isSingleItemTimeline(timelineItems)}
          body={
            <AgentTimelineItems
              items={timelineItems}
              streaming={false}
              autoExpand={autoExpandSteps}
              messageId={message.id}
              sessionId={message.sessionId}
              durations={durations}
              stepsGlobalTick={stepsGlobalTick}
              firstTokenMs={firstTokenMs}
            />
          }
        />
      ) : stepsParts.length > 0 || (turnActive && !parked) ? (
        <StepsSpoiler
          parts={stepsParts}
          streaming={stepsLive}
          turnActive={turnActive}
          autoExpand={autoExpandSteps}
          messageId={message.id}
          sessionId={message.sessionId}
          durations={durations}
          stepsGlobalTick={stepsGlobalTick}
          firstTokenMs={firstTokenMs}
        />
      ) : null}
      {generatedImages.map((part) => (
        <GeneratedImageRow key={part.id} part={part} sessionId={message.sessionId} />
      ))}
      {parkedBuckets.map((item) => (
        <QuestionBucketView key={item.key} item={item} sessionId={message.sessionId} />
      ))}
      {mainParts.map((part, idx) => {
        const isLast = idx === mainParts.length - 1;
        return (
          <PartView
            key={part.id}
            part={part}
            sessionId={message.sessionId}
            streaming={
              paintStreaming && isLast && part.type === "text"
            }
          />
        );
      })}
      {plain ? (
        <MessageActions
          message={message}
          session={session}
          onRegenerate={onRegenerate}
          hidden={paintStreaming}
          ctxRef={actionsCtxRef}
        />
      ) : null}
    </div>
  );
}

/** What a plan part holds, in one string: the agent republishes the plan by
 *  changing this, and a hand edit stands in until it does. */
function planPayloadSignature(payload: PlanPayload | undefined): string {
  return payload ? JSON.stringify(payload) : "";
}

/** What makes a plan *this* plan: its name, its file and its steps. A step the
 *  agent closes is a change inside the same plan — the panel stays as it is. */
function planAutoOpenKey(payload: PlanPayload): string {
  return [
    payload.name ?? "",
    payload.path ?? "",
    (payload.todos ?? []).map((todo) => todo.content).join("|"),
  ].join("\u0000");
}

/** Who put a message in a transcript, when it was not the reader: the
 *  orchestrator or another chat — the badge the feed and the composer's queue
 *  both draw. */
function originLabel(origin: string): string {
  return origin === "orchestrator" ? "◆ Оркестратор" : origin.replace(/^chat:/, "chat ").slice(0, 12);
}

/** What the panel's X remembers: this plan, in this chat. The same steps in
 *  another chat are another chat's plan, not the one the reader closed. */
function closedPlanId(chat: string | null, key: string): string {
  return `${chat ?? ""}\u0000${key}`;
}

/** Latest plan-ish part of the session, with the id of the part that carried it. */
function findLatestPlanPart(
  session: { messages: MessageDto[] } | null,
  dismissed: ReadonlySet<string>,
): { id: string; payload: PlanPayload } | null {
  if (!session) return null;
  // Only the newest one counts: once the reader removes it, an older plan must
  // not pop back into the panel in its place.
  for (let mi = session.messages.length - 1; mi >= 0; mi -= 1) {
    const parts = session.messages[mi]?.parts ?? [];
    for (let pi = parts.length - 1; pi >= 0; pi -= 1) {
      const part = parts[pi];
      if (!part) continue;
      if (part.type !== "plan" && part.type !== "question" && part.type !== "permission") continue;
      if (dismissed.has(part.id)) return null;
      const coerced = coercePlanPayload(part.payload);
      return coerced ? { id: part.id, payload: coerced } : null;
    }
  }
  return null;
}

function modelParamsEqual(a: Record<string, string>, b: Record<string, string>) {
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (const key of aKeys) {
    if (a[key] !== b[key]) return false;
  }
  return true;
}

const EMPTY_MODEL_PARAMS: ModelParamDto[] = [];

function modelParamListsEqual(a: ModelParamDto[], b: ModelParamDto[]) {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].id !== b[i].id || a[i].currentValue !== b[i].currentValue) return false;
  }
  return true;
}

type ChatPaneBind = {
  sessionId: string | null;
  paneIndex: number;
  paneCount: number;
  focused: boolean;
};

const ChatPaneContext = createContext<ChatPaneBind | null>(null);

/** Share of the thread's height that counts as "where the reader is": a prompt
 *  becomes current once its message passes the middle of the viewport, which is
 *  also where a jump from the rail parks the message it targets. */
const ACTIVE_PROMPT_LINE = 0.5;

/** Hidden pixels that still count as "at the end of the chat". */
const ACTIVE_PROMPT_BOTTOM_PX = 24;

function useDesktopSplit() {
  const desktop = useChatSplitAllowed();
  const collapseToSinglePane = useAppStore((s) => s.collapseToSinglePane);
  useEffect(() => {
    if (!desktop) collapseToSinglePane();
  }, [collapseToSinglePane, desktop]);
  return desktop;
}

function ChatThread() {
  const bind = useContext(ChatPaneContext);
  const t = useT();
  const activeSession = useAppStore((s) =>
    bind?.sessionId ? selectLiveSessionDetail(s, bind.sessionId) : s.activeSession,
  );
  const loading = useAppStore((s) => s.loading);
  const sessionLoading = useAppStore(
    (s) => Boolean(bind?.sessionId) && s.activeSessionId === bind?.sessionId && s.sessionLoading,
  );
  const restoring = useAppStore((s) => {
    const id = bind?.sessionId ?? s.activeSessionId;
    return Boolean(id && s.restoringSessionIds[id]);
  });
  const initializing = useAppStore((s) => {
    const id = bind?.sessionId ?? s.activeSessionId;
    return Boolean(id && s.initializingSessionIds[id]);
  });
  const selectSession = useAppStore((s) => s.selectSession);
  const openTaskPane = useAppStore((s) => s.openTaskPane);
  // The chat that leads this task — what the "◆ Оркестратор" chip jumps to.
  const orchestratorId =
    activeSession?.leadSessionId && activeSession.leadSessionId !== activeSession.id
      ? activeSession.leadSessionId
      : null;
  const orchestratorTitle = useAppStore((s) =>
    orchestratorId ? (s.sessions.find((x) => x.id === orchestratorId)?.title ?? "") : "",
  );
  const focusMessageId = useAppStore((s) => s.focusMessageId);
  const setFocusMessageId = useAppStore((s) => s.setFocusMessageId);
  const speakingMessageId = useAppStore((s) => s.speakingMessageId);
  const ttsLoading = useAppStore((s) => s.ttsLoading);
  // Don't subscribe to the full sessions list — tree reorder (lastMessageAt)
  // would re-render the chat pane for no reason. Only take what the pane needs.
  const hasSessions = useAppStore((s) => s.sessions.length > 0);
  const storeActiveSessionId = useAppStore((s) => s.activeSessionId);
  // Keep the skeleton visible for at least a moment so fast loads don't
  // flash a blank thread. The timer runs once per appearance and survives
  // the data arriving early (no cleanup on showSkeleton flip).
  const [skeletonHold, setSkeletonHold] = useState(false);
  const skeletonTimerRef = useRef<number | null>(null);
  const focusScrollKeyRef = useRef<string | null>(null);
  const focusScrollTriesRef = useRef(0);
  const showSkeleton = bind?.sessionId
    ? sessionLoading || (!activeSession && (loading || hasSessions))
    : sessionLoading || (!activeSession && (loading || hasSessions));
  useEffect(() => {
    if (!showSkeleton) return;
    setSkeletonHold(true);
    if (skeletonTimerRef.current !== null) return;
    skeletonTimerRef.current = window.setTimeout(() => {
      skeletonTimerRef.current = null;
      setSkeletonHold(false);
    }, 350);
  }, [showSkeleton]);
  const renderSkeleton = showSkeleton || skeletonHold;
  const settings = useAppStore((s) => s.settings);
  const consoleOpen = useAppStore((s) => s.consoleOpen);
  const setConsoleOpen = useAppStore((s) => s.setConsoleOpen);
  const gitPanelOpen = useAppStore((s) => s.gitPanelOpen);
  const pageRef = useRef<HTMLDivElement>(null);
  const setGitPanelOpen = useAppStore((s) => s.setGitPanelOpen);
  const saveSettings = useAppStore((s) => s.saveSettings);
  const toggleFavoriteModel = useAppStore((s) => s.toggleFavoriteModel);
  const sendPromptStore = useAppStore((s) => s.sendPrompt);
  const warnIfHarnessNotConfigured = useAppStore((s) => s.warnIfHarnessNotConfigured);
  const sendPrompt = useCallback(
    (
      text: string,
      opts?: { editMessageId?: string; attachments?: PendingAttachment[]; internal?: boolean },
    ) => sendPromptStore(text, { ...opts, sessionId: bind?.sessionId ?? undefined }),
    [sendPromptStore, bind?.sessionId],
  );
  /**
   * The changes chip's right-click menu sends its command as a prompt: a commit
   * here is the agent's job, so it rides the same send path as typed text and
   * queues behind a running turn instead of interrupting it.
   */
  const runGitChangesCommand = useCallback(
    (command: GitChangesAgentCommand) => {
      void sendPrompt(command);
    },
    [sendPrompt],
  );
  const cancelPromptStore = useAppStore((s) => s.cancelPrompt);
  const cancelPrompt = useCallback(
    () => cancelPromptStore(bind?.sessionId ?? undefined),
    [cancelPromptStore, bind?.sessionId],
  );
  const createSession = useAppStore((s) => s.createSession);
  const importHarnessSession = useAppStore((s) => s.importHarnessSession);
  const agentAvailability = useAppStore((s) => s.agentAvailability);
  const adapters = useAppStore((s) => s.adapters);
  const adaptersLoaded = useAppStore((s) => s.adaptersLoaded);
  const error = useAppStore((s) => (!bind || bind.focused ? s.error : null));
  const modelsCatalog = useAppStore((s) => s.modelsCatalog);
  const modelsLoading = useAppStore((s) => s.modelsLoading);
  const ensureModels = useAppStore((s) => s.ensureModels);
  const rememberModelsCatalog = useAppStore((s) => s.rememberModelsCatalog);
  const pendingPermission = useAppStore((s) => {
    const p = s.pendingPermission;
    if (!p) return null;
    if (bind?.sessionId && p.sessionId !== bind.sessionId) return null;
    return p;
  });
  const pendingQuestion = useAppStore((s) => {
    const p = s.pendingQuestion;
    if (!p) return null;
    if (bind?.sessionId && p.sessionId !== bind.sessionId) return null;
    return p;
  });
  const answerQuestion = useAppStore((s) => s.answerQuestion);
  const promptQueueAll = useAppStore((s) => s.promptQueue);
  const promptQueue = useMemo(
    () =>
      bind?.sessionId
        ? promptQueueAll.filter((q) => q.sessionId === bind.sessionId)
        : promptQueueAll,
    [bind?.sessionId, promptQueueAll],
  );
  const inflight = useAppStore((s) =>
    bind?.sessionId ? (s.inflightBySession?.[bind.sessionId] ?? 0) : s.inflight,
  );
  const sendQueuedPromptNow = useAppStore((s) => s.sendQueuedPromptNow);
  const deliverServerQueuedPrompt = useAppStore((s) => s.deliverServerQueuedPrompt);
  const updateQueuedPrompt = useAppStore((s) => s.updateQueuedPrompt);
  const [text, setText] = useState("");
  const textRef = useRef(text);
  textRef.current = text;
  const composerSessionId = bind?.sessionId ?? activeSession?.id ?? null;
  const composerSessionRef = useRef<string | null>(null);
  /** A pane whose chat does not exist yet has no id to key its draft on. */
  const composerPaneKeyRef = useRef("");
  if (!composerPaneKeyRef.current) composerPaneKeyRef.current = newComposerPaneKey();
  const composerKey = composerSessionId ?? composerPaneKeyRef.current;
  const hasText = text.trim().length > 0;
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  /** The queued request the composer is rewriting — the queue has no field of
   *  its own: the pencil above hands the text down here (see `PromptQueueBar`). */
  const [editingQueueId, setEditingQueueId] = useState<string | null>(null);
  /** The composer holds a rewrite — of a sent message or of a queued request —
   *  so it recalls no history. */
  const rewriting = editingMessageId !== null || editingQueueId !== null;
  /** The rewrite is of a message the agent already has: that one takes no
   *  files, because an edit rewrites words and the message keeps the files it
   *  came with. A queued request has gone nowhere yet — the field takes files
   *  and Send hands them to the row (see `submitMessage`). */
  const editingSent = editingMessageId !== null;
  /** The plan card was refused and the reader is answering it with words: the
   *  composer is that answer's field, and what it sends goes back to the turn
   *  that asked — not out as a prompt of its own. */
  const [planRejecting, setPlanRejecting] = useState(false);
  const [composerMultiline, setComposerMultiline] = useState(false);
  const composerMultilineRef = useRef(false);
  const [cursorPos, setCursorPos] = useState(0);
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashKeyboardNav, setSlashKeyboardNav] = useState(false);
  const [slashMenuDismissed, setSlashMenuDismissed] = useState(false);
  const [planPanelOpen, setPlanPanelOpen] = useState(false);
  /** The plan the reader approved — its own content, without the stage. While it
   *  is still the plan on screen the panel offers no second approval; the agent's
   *  republish of `stage: applying` (or a reworked plan, whose steps differ) is
   *  what puts the button back. */
  const [approvedPlanKey, setApprovedPlanKey] = useState<string | null>(null);
  /** The reader's comments on the plan — batched while they type and sent to
   *  the agent in one piece with the answer. Kept here so the card's approve
   *  and the panel's send the same batch. */
  const [planComments, setPlanComments] = useState<PlanComments>(() => emptyPlanComments());
  /** The pace the reader picked — the card's popup, the panel's switch, and the
   *  approval that follows them all read this, not the file's lagging copy. */
  const [planPace, setPlanPace] = useState<"whole" | "step">("whole");
  const prevPaneCountRef = useRef(bind?.paneCount ?? 1);

  const openPlanPanel = useCallback(() => {
    setConsoleOpen(false);
    setGitPanelOpen(false);
    setPlanPanelOpen(true);
  }, [setConsoleOpen, setGitPanelOpen]);

  const toggleConsolePanel = useCallback(() => {
    if (consoleOpen) {
      setConsoleOpen(false);
      return;
    }
    setPlanPanelOpen(false);
    setGitPanelOpen(false);
    setConsoleOpen(true);
  }, [consoleOpen, setConsoleOpen, setGitPanelOpen]);

  const openGitChangesPanel = useCallback(() => {
    if (gitPanelOpen) {
      setGitPanelOpen(false);
      return;
    }
    setPlanPanelOpen(false);
    setConsoleOpen(false);
    setGitPanelOpen(true);
  }, [gitPanelOpen, setConsoleOpen, setGitPanelOpen]);

  useEffect(() => {
    const n = bind?.paneCount ?? 1;
    if (prevPaneCountRef.current <= 1 && n > 1) {
      setPlanPanelOpen(false);
      setConsoleOpen(false);
      setGitPanelOpen(false);
    }
    prevPaneCountRef.current = n;
  }, [bind?.paneCount, setConsoleOpen, setGitPanelOpen]);

  const [modelParamValues, setModelParamValues] = useState<Record<string, string>>(
    () => modelParamsForSession(settings, null),
  );
  const [model, setModel] = useState(modelForProvider(settings, settings.defaultProvider));
  const [folderPicker, setFolderPicker] = useState<{ x: number; y: number } | null>(null);
  /** Steps blocks start collapsed and stay that way: the composer's
   *  "Размышления" chip is gone, so nothing force-opens a turn's reasoning and
   *  the reader opens a block themselves. */
  const autoExpandSteps = false;
  const stepsGlobalTick = 0;
  /** Model value whose params are currently being fetched (⋯ flyout / prefetch). */
  const [paramsLoadingFor, setParamsLoadingFor] = useState<string | null>(null);
  /** Per-model config-option schemas, keyed by model value. */
  const [paramsByModel, setParamsByModel] = useState<Record<string, ModelParamDto[]>>({});
  const [stableParams, setStableParams] = useState<ModelParamDto[]>([]);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  /** The painted copy of the composer text (see `ComposerMirror`). */
  const mirrorRef = useRef<HTMLDivElement>(null);
  /** -1 = composer draft; 0..n-1 = browsing sent user messages (oldest→newest). */
  const composerHistoryIndexRef = useRef(-1);
  const composerHistoryDraftRef = useRef("");
  const composerHistoryApplyingRef = useRef(false);
  /** ↑ on the first line armed the recall: the next ↑ (no other key between)
   *  is the one that puts the previous prompt in the field. */
  const composerHistoryArmedRef = useRef(false);
  /** Composer states a history recall replaced, newest last — Ctrl+Z's stack. */
  const composerUndoRef = useRef<ComposerSnapshot[]>([]);
  const composerRedoRef = useRef<ComposerSnapshot[]>([]);
  const threadRef = useRef<HTMLDivElement>(null);
  /** Thread viewport box (top + height) — the prompt rail's track. */
  const [threadBox, setThreadBox] = useState({ top: 0, height: 0 });
  /** Prompt whose turn the reader is in — lit in the rail. */
  const [activePromptId, setActivePromptId] = useState<string | null>(null);
  /** Ids the rail actually shows, so an attachment-only prompt never wins. */
  const railPromptIdsRef = useRef<Set<string>>(new Set());
  /** Bottom-most rail pill: the prompt the reader ends on when at the end. */
  const lastPromptIdRef = useRef<string | null>(null);
  const messageEndRef = useRef<HTMLDivElement>(null);
  const userJustSentRef = useRef(false);
  const keepComposerFocus = useRef(false);
  /** Entering a chat puts the caret in its composer, once that input is laid out. */
  const pendingChatFocusRef = useRef(false);
  const paramsCacheRef = useRef(new Map<string, ModelParamDto[]>());
  const paramsInflightRef = useRef(new Map<string, Promise<ModelParamDto[]>>());
  const modelRef = useRef(model);
  modelRef.current = model;
  const [pendingFiles, setPendingFiles] = useState<ComposerAttachment[]>([]);
  /** Staged files that would go with this prompt—a picture is a message on its
   *  own, so a chip is enough to send. Rewriting a sent message keeps them out:
   *  an edit only rewrites the text of a message that is already there. */
  const hasSendableAttachments =
    !editingSent && pendingFiles.some((f) => f.status === "ready" && f.path);
  const canSend = hasText || hasSendableAttachments;
  /** A drag carrying files is over the composer right now. */
  const [fileDropActive, setFileDropActive] = useState(false);
  /** Object URLs behind the composer previews, keyed by attachment id: revoked
      the moment a chip leaves the composer so the blobs are not pinned. */
  const previewUrlsRef = useRef(new Map<string, string>());
  /** Chips removed while their upload was still in flight: the bytes land
      after the chip is gone, so the upload deletes them itself. */
  const discardedAttachmentsRef = useRef(new Set<string>());
  /** Right click on a chip above the composer: its menu, anchored at the
   *  pointer, offers the link that names the file in the text. */
  const [chipMenu, setChipMenu] = useState<{ x: number; y: number; file: ComposerAttachment } | null>(
    null,
  );
  const chipMenuRef = useRef<HTMLDivElement | null>(null);
  const chipMenuStyle = useFixedMenuPlacement(chipMenu, chipMenuRef);
  /** A staged chip the reader is looking at before sending it: the file is on
   *  the server or in a blob the composer still holds, and either way it is
   *  readable without a round trip through a message. */
  const [viewedChip, setViewedChip] = useState<{ name: string; url: string; size: number } | null>(
    null,
  );

  useEffect(() => {
    if (!chipMenu) return;
    // Any press elsewhere, a scroll or Escape closes the menu — the same rules
    // the message context menu follows.
    const onPointerDown = (event: Event) => {
      if (chipMenuRef.current?.contains(event.target as Node)) return;
      setChipMenu(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setChipMenu(null);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("touchstart", onPointerDown);
    window.addEventListener("scroll", onPointerDown, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("touchstart", onPointerDown);
      window.removeEventListener("scroll", onPointerDown, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [chipMenu]);

  /** Right click on the empty field (no selection): the quick commands it can
   *  send by itself, then the basic editing ones. A picked word keeps the
   *  browser's own menu. */
  const [composerMenu, setComposerMenu] = useState<{ x: number; y: number } | null>(null);
  const composerMenuRef = useRef<HTMLDivElement | null>(null);
  const composerMenuStyle = useFixedMenuPlacement(composerMenu, composerMenuRef);
  // The editing rows carry their shortcuts only while the reader wants hints.
  const showHints = useShowHotkeyHints();
  const hint = (value: string) => (showHints ? value : undefined);
  const composerShortcuts = composerEditShortcuts();

  useEffect(() => {
    if (!composerMenu) return;
    // Same closing rules as the chip menu above: a press elsewhere, a scroll,
    // Escape — or the first character typed into the field underneath it.
    const onPointerDown = (event: Event) => {
      if (composerMenuRef.current?.contains(event.target as Node)) return;
      setComposerMenu(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" || isTypingKey(event)) setComposerMenu(null);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("touchstart", onPointerDown);
    window.addEventListener("scroll", onPointerDown, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("touchstart", onPointerDown);
      window.removeEventListener("scroll", onPointerDown, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [composerMenu]);

  const [attachError, setAttachError] = useState<string | null>(null);
  /** A pasted block waiting for the reader's answer: keep it as a file (link in
   *  the text, the file as an attachment) or paste it as text after all. */
  const [pasteOffer, setPasteOffer] = useState<string | null>(null);
  /** Where the offered block would have landed: the caret range the paste
   *  replaced. The block is not in the composer while the offer waits, so the
   *  range is kept aside and the text goes back in exactly there. */
  const pasteOfferAtRef = useRef<{ start: number; end: number } | null>(null);
  /** An unanswered offer holds the field: it takes no text until the reader
   *  says whether the block is a file or the text itself (see the textarea's
   *  `readOnly`), and the caret sits on the answer meanwhile. */
  const pasteOfferPending = pasteOffer !== null;
  const pasteOfferAnswerRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!pasteOfferPending) return;
    // The question is the next thing the reader has to do, and the field they
    // were typing in no longer takes a key: the caret moves onto the answer.
    requestAnimationFrame(() => pasteOfferAnswerRef.current?.focus({ preventScroll: true }));
  }, [pasteOfferPending]);
  const [attachDialogOpen, setAttachDialogOpen] = useState(false);
  /** Native picker for files on the device the browser runs on. */
  const deviceFileInputRef = useRef<HTMLInputElement>(null);
  const [mcpDialogOpen, setMcpDialogOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceHint, setVoiceHint] = useState<string | null>(null);
  const voiceInputRef = useRef<import("../lib/audioDevice").VoiceInputController | null>(null);
  const micComposerEnabled = (settings.chatComposerButtons ?? []).includes("mic");
  const [voiceSupported, setVoiceSupported] = useState(true);

  useEffect(() => {
    if (!micComposerEnabled) return;
    let cancelled = false;
    void import("../lib/audioDevice").then((m) => {
      if (!cancelled) setVoiceSupported(m.supportsSpeechRecognition());
    });
    return () => {
      cancelled = true;
    };
  }, [micComposerEnabled]);

  const toggleVoiceInput = () => {
    if (listening) {
      voiceInputRef.current?.stop();
      return;
    }
    void import("../lib/audioDevice").then((m) => {
      if (!m.supportsSpeechRecognition()) {
        setVoiceSupported(false);
        setVoiceHint(t("chat.voiceUnsupported"));
        window.setTimeout(() => setVoiceHint(null), 3000);
        return;
      }
      voiceInputRef.current = m.startVoiceInput(settings.locale === "en" ? "en" : "ru", {
        onTranscript: (next) => {
          setText(next);
          setCursorPos(next.length);
          setComposerMultilineIfNeeded(next.includes("\n"));
          requestAnimationFrame(() => {
            const el = textareaRef.current;
            if (el) syncComposerSize(el);
          });
        },
        onListeningChange: (active) => {
          setListening(active);
          if (!active) voiceInputRef.current = null;
        },
        onBlocked: () => {
          setVoiceHint(t("chat.voiceBlocked"));
          window.setTimeout(() => setVoiceHint(null), 3000);
        },
        onUnsupported: () => {
          setVoiceSupported(false);
          setVoiceHint(t("chat.voiceUnsupported"));
          window.setTimeout(() => setVoiceHint(null), 3000);
        },
        onEnd: () => focusComposer(),
      });
    });
  };

  useEffect(() => {
    return () => {
      voiceInputRef.current?.abort();
      voiceInputRef.current = null;
    };
  }, []);

  const sessionBusy =
    activeSession?.status === "running" || activeSession?.status === "waiting";
  const turnBusy = sessionBusy || inflight > 0;
  const lastAssistantParts = useMemo(() => {
    const last = [...(activeSession?.messages ?? [])]
      .reverse()
      .find((m) => m.role === "assistant");
    return last ? coalesceAssistantParts(last.parts) : [];
  }, [activeSession?.messages]);
  const answerVisible = useMemo(() => turnAnswerVisible(lastAssistantParts), [lastAssistantParts]);
  /** A plan card in the dock is the turn parked inside `apply_plan`: the agent
   *  writes no token until the reader answers, so the answer below it must read
   *  as finished instead of pulsing "Работаю…" over a plan that is already
   *  written. The card itself is what is waiting. */
  const planPending = pendingQuestion?.kind === "create_plan";
  // A card answered any other way (approved, closed with the X, or gone with the
  // turn) ends the refusal: the composer goes back to sending prompts.
  useEffect(() => {
    if (!planPending) setPlanRejecting(false);
  }, [planPending]);
  const stepsStreaming = turnBusy && !answerVisible && !planPending;

  // MCP servers this chat's agent session runs with: the folder's list
  // (globals minus folder-disabled, plus folder-specific) plus the servers its
  // own MCP files declare, minus the ids this chat disabled in its dialog.
  const projectMcp = useAppStore((s) => s.projectMcp);
  const refreshProjectMcp = useAppStore((s) => s.refreshProjectMcp);
  const projectServers = activeSession
    ? (projectMcp[canonicalCwd(activeSession.cwd)]?.servers ?? [])
    : [];
  const chatMcp = activeSession
    ? effectiveMcpServers(
        settings,
        activeSession.mcpDisabledIds,
        activeSession.cwd,
        projectServers,
      )
    : [];
  // Folder MCP files can change on disk at any time; rescan for the folder the
  // open chat runs in, so the chip and both dialogs reflect the current file.
  const activeCwd = activeSession?.cwd ?? null;
  useEffect(() => {
    if (activeCwd) void refreshProjectMcp(activeCwd);
  }, [activeCwd, refreshProjectMcp]);
  const promptEpoch = useAppStore((s) => s.promptEpoch);
  const cancelledPromptEpoch = useAppStore((s) => s.cancelledPromptEpoch);

  // Notify when a turn finishes while the tab is hidden (skips cancelled turns).
  const prevStreaming = useRef(turnBusy);
  useEffect(() => {
    const wasStreaming = prevStreaming.current;
    prevStreaming.current = turnBusy;
    if (!wasStreaming || turnBusy) return;
    if (cancelledPromptEpoch === promptEpoch) return; // user hit Stop
    if (document.hidden) {
      notifyTurnComplete(activeSession?.title);
    }
  }, [turnBusy, activeSession?.title, promptEpoch, cancelledPromptEpoch]);

  // Parked on an open prompt: Stop no longer aborts running work — the agent is
  // idle, and pressing it dismisses the question. The button has to say so.
  const questionParked = pendingQuestion?.kind === "ask_question";
  /** Plans the reader removed from the right-hand panel, by the part that carried them. */
  const [dismissedPlanIds, setDismissedPlanIds] = useState<ReadonlySet<string>>(
    () => new Set(readDismissedPlanIds()),
  );
  /** Plans the reader closed with the panel's X — they do not open themselves
   *  again, not in this chat and not when it is opened a second time. */
  const [closedPlanKeys, setClosedPlanKeys] = useState<ReadonlySet<string>>(
    () => new Set(readClosedPlanKeys()),
  );
  const activePlanPart = useMemo((): { id: string; payload: PlanPayload } | null => {
    if (planPending && pendingQuestion) {
      const payload = coercePlanPayload(pendingQuestion.payload);
      return payload ? { id: pendingQuestion.requestId ?? "pending", payload } : null;
    }
    return findLatestPlanPart(activeSession, dismissedPlanIds);
  }, [planPending, pendingQuestion, activeSession, dismissedPlanIds]);
  /** The plan the reader just wrote by hand into `.acpio/plan.md`, with the
   *  signature of the part it replaced. Only an agent that polls its own file
   *  republishes an edit, and a plan still waiting for its approval has nobody
   *  to do that — so the panel would keep drawing the text the reader just
   *  replaced and the pencil would read as broken. `base` is what keeps it
   *  honest: as soon as the agent's own payload changes, the file is its story
   *  again. */
  const [handEditedPlan, setHandEditedPlan] = useState<{
    base: string;
    payload: PlanPayload;
  } | null>(null);
  const planPartSignature = planPayloadSignature(activePlanPart?.payload);
  /** The plan whose file answered "no plan file": a folder keeps one file and a
   *  chat's history outlives it, so a plan on screen can be the one thing left
   *  of a file that is gone — or another chat's by now. The switches it cannot
   *  move are not drawn, and only for that very plan. */
  const [filelessPlan, setFilelessPlan] = useState<string | null>(null);
  const activePlan =
    (handEditedPlan && handEditedPlan.base === planPartSignature
      ? handEditedPlan.payload
      : null) ??
    activePlanPart?.payload ??
    null;
  /** Drop the plan from the panel — the thread keeps the message it came from,
   *  so it is the panel and the composer chip that go away, not the history. */
  const removeActivePlan = () => {
    const part = activePlanPart;
    if (!part || planPending) return;
    setDismissedPlanIds((prev) => {
      const next = new Set(prev);
      next.add(part.id);
      return next;
    });
    rememberDismissedPlan(part.id);
    setPlanPanelOpen(false);
  };
  /** The X in the panel's header: the reader is done with this plan, so it is
   *  not drawn at them again — not on a republish of the same plan, and not when
   *  the chat is opened later. A plan with other steps is a different plan. */
  const closePlanPanel = () => {
    setPlanPanelOpen(false);
    const key = activePlan ? planAutoOpenKey(activePlan) : "";
    if (!key) return;
    const id = closedPlanId(activeSession?.id ?? null, key);
    rememberClosedPlan(id);
    setClosedPlanKeys((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
  };

  /**
   * The plan's own file: only the built-in agent keeps one, and only there does
   * the pace mean anything. A plan another agent published is accepted through
   * the card alone, exactly as before.
   */
  const planHasFile = Boolean(activePlan?.stage && activePlan?.path);

  /** Write the plan's own switches into `.acpio/plan.md`. A file that is gone, or
   *  another chat's, answers 404 — a switch with nothing to move, which is not an
   *  application error to report over the chat. */
  const writePlanFile = async (patch: {
    stage?: "draft" | "applying";
    pacing?: "whole" | "step";
  }) => {
    const sid = activeSession?.id;
    if (!sid) return false;
    try {
      await api.setSessionPlan(sid, patch);
      return true;
    } catch {
      setFilelessPlan(planPartSignature);
      return false;
    }
  };

  /**
   * The pace, pressed before the work starts: the pick is the panel's at once.
   * The panel draws the plan the parked card asked about, and that snapshot never
   * learns a pace the file took afterwards — a switch reading it back used to sit
   * on the old value however many times it was pressed.
   */
  const pickPlanPace = (pacing: "whole" | "step") => {
    const onFile = activePlan?.pacing === "step" ? "step" : "whole";
    setPlanPace(pacing);
    void writePlanFile({ pacing }).then((written) => {
      if (!written) setPlanPace(onFile);
    });
  };

  useEffect(() => {
    setPlanPace(activePlan?.pacing === "step" ? "step" : "whole");
  }, [activePlan?.pacing]);

  /** The plan as the reader approved it, stage aside: a reworked plan carries
   *  different steps, so it is a new key and can be approved again. */
  const planKey = useMemo(() => {
    if (!activePlan) return "";
    return [
      activePlan.name ?? "",
      activePlan.overview ?? "",
      (activePlan.plan ?? "").slice(0, 200),
      (activePlan.todos ?? []).map((todo) => `${todo.content}:${todo.status}`).join("|"),
    ].join("\u0000");
  }, [activePlan]);
  /** An approval is already on its way: the panel and the card must not ask
   *  twice while the plan still reads as the draft the reader just approved. */
  const planApproving =
    approvedPlanKey !== null && approvedPlanKey === planKey && activePlan?.stage !== "applying";

  /** Say yes to the plan. The stage goes into `.acpio/plan.md` first: it is what
   *  `apply_plan` and the panel both read, and what keeps the panel from offering
   *  the same approval a moment later. A card whose turn is parked is answered —
   *  that turn goes on with the plan. A draft nobody waits on (the reader turned
   *  the card down earlier, or the agent never asked) starts with a prompt the
   *  chat never shows: they clicked a button, they typed no request. */
  /** The comments the reader has collected so far — what the answer carries. */
  const planCommentBatch = (): PlanComment[] => collectPlanComments(planComments);

  const approvePlan = async (target: "pending" | "draft", pacing?: "whole" | "step") => {
    const sid = activeSession?.id;
    if (!sid) return;
    setApprovedPlanKey(planKey);
    // The pace comes from the reader — the card's popup or the panel's switch —
    // never from the default the file happens to carry.
    const pace = pacing ?? planPace;
    // Typing a comment sends nothing; the approval is the one moment the batch
    // goes to the agent, as part of the yes it is.
    const comments = planCommentBatch();
    setPlanComments(emptyPlanComments());
    // The write is awaited: an answer that overtakes it starts at the old pace.
    if (planHasFile) await writePlanFile({ stage: "applying", pacing: pace });
    if (target === "pending") {
      void answerQuestion({
        outcome: {
          outcome: "accepted",
          ...(comments.length ? { comments } : {}),
        },
      });
      return;
    }
    const prompt = comments.length
      ? `${t("planPanel.approvePrompt")}\n\n${t("planPanel.commentsIntro")}\n${formatPlanComments(comments)}`
      : t("planPanel.approvePrompt");
    void sendPrompt(prompt, { internal: true });
  };

  /** «Отклонить», from the card or from the panel: the words go into the
   *  composer the reader already types in, and Enter sends them back as the
   *  answer. Nothing is answered yet — the refusal waits for those words. */
  const startPlanReject = () => {
    setPlanRejecting(true);
    requestAnimationFrame(() => focusComposer());
  };

  /** Closing the card is not one of its answers, but the parked turn still has
   *  to end: until it does the reader's next prompt would sit in the queue.
   *  `cancelled` is what ACP calls a dismissed request — no verdict, so the
   *  agent reports its own result instead of a refusal nobody gave (it used to
   *  read the X as the reader's no and answer that message). The plan keeps its
   *  draft stage and stays in the panel. */
  const dismissPlanCard = () => {
    if (!planPending) return;
    void answerQuestion({ outcome: { outcome: "cancelled" } });
  };

  /** The plan file itself, verbatim — what the panel's editor opens and saves. */
  const readPlanText = async () => {
    const sid = activeSession?.id;
    if (!sid) throw new Error("no session");
    const res = await api.getSessionPlan(sid);
    return res.text ?? "";
  };
  const writePlanText = async (text: string) => {
    const sid = activeSession?.id;
    if (!sid) return;
    try {
      // The answer carries the plan the server read back out of the file: the
      // panel draws that at once, instead of waiting for an agent that may have
      // no turn left to poll its own file.
      const res = await api.setSessionPlan(sid, { text });
      const written = res?.plan ? coercePlanPayload(res.plan) : null;
      if (written) setHandEditedPlan({ base: planPartSignature, payload: written });
    } catch (err) {
      useAppStore.setState({ error: err instanceof Error ? err.message : String(err) });
      throw err;
    }
  };

  // Another chat's approval says nothing about this chat's plan, and neither
  // does another chat's hand edit — not even one that happens to read alike.
  // It runs before the auto open below: that one decides what the chat being
  // opened shows.
  useEffect(() => {
    setPlanPanelOpen(false);
    setApprovedPlanKey(null);
    setHandEditedPlan(null);
    setFilelessPlan(null);
    setPlanComments(emptyPlanComments());
  }, [activeSession?.id]);

  // A new card is a new question: comments written for the plan it replaced do
  // not belong to this one. Closing the card is not a new question — the plan
  // stays a draft in the panel and the comments are still the reader's.
  const lastPlanRequestRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    const requestId =
      pendingQuestion?.kind === "create_plan" ? pendingQuestion.requestId : undefined;
    if (requestId && requestId !== lastPlanRequestRef.current) {
      setPlanComments(emptyPlanComments());
    }
    lastPlanRequestRef.current = requestId;
  }, [pendingQuestion?.kind, pendingQuestion?.requestId]);

  /** The panel opens itself once per plan: the chat it belongs to, the plan it
   *  was opened for, and the approval that plan was parked on. A closed step is
   *  the same plan — its panel must not pop back — and a chat opened with a plan
   *  nobody waits on keeps the layout the reader left it with: one plan file per
   *  folder means every chat there has one lying about, and none of them is news. */
  const planAutoOpenRef = useRef<{
    chat: string | null;
    key: string | null;
    parked: string | null;
  }>({ chat: null, key: null, parked: null });

  useEffect(() => {
    const chat = activeSession?.id ?? null;
    const key = activePlan ? planAutoOpenKey(activePlan) : null;
    // The approval the plan is parked on, by its own request: being asked again
    // after a rejection is a new question, and opens the panel again.
    const parked = planPending ? (pendingQuestion?.requestId ?? "pending") : null;
    const opened = planAutoOpenRef.current;
    const openPanel = () => {
      planAutoOpenRef.current = { chat, key, parked };
      // Reading and answering the plan is the one moment the panel is worth
      // taking over the chat for. It used to be every update, which is why it
      // was suppressed on a narrow screen.
      setConsoleOpen(false);
      setGitPanelOpen(false);
      setPlanPanelOpen(true);
    };
    // While the detail is still on its way the thread is a stub and its plan has
    // not arrived yet: the plan of a chat being opened is not news.
    if (sessionLoading) {
      planAutoOpenRef.current = { chat, key, parked: null };
      return;
    }
    // A plan the reader closed with the X is not news, whoever publishes it: the
    // panel stays where they left it, and only another plan opens it again.
    if (key && closedPlanKeys.has(closedPlanId(chat, key))) {
      planAutoOpenRef.current = { chat, key, parked };
      return;
    }
    // A plan parked on its approval is a question above the input: the panel
    // drawing the plan it asks about comes back with it.
    if (parked && opened.parked !== parked) {
      openPanel();
      return;
    }
    if (opened.chat !== chat) {
      planAutoOpenRef.current = { chat, key, parked };
      return;
    }
    if (!key || opened.key === key) return;
    openPanel();
  }, [
    activePlan,
    activeSession?.id,
    sessionLoading,
    closedPlanKeys,
    planPending,
    pendingQuestion?.requestId,
    setConsoleOpen,
    setGitPanelOpen,
  ]);

  useEffect(() => {
    if (consoleOpen || gitPanelOpen) setPlanPanelOpen(false);
  }, [consoleOpen, gitPanelOpen]);

  useEffect(() => {
    if (!planPanelOpen) return;
    if (consoleOpen) setConsoleOpen(false);
    if (gitPanelOpen) setGitPanelOpen(false);
  }, [planPanelOpen, consoleOpen, gitPanelOpen, setConsoleOpen, setGitPanelOpen]);

  const setComposerMultilineIfNeeded = (next: boolean) => {
    composerMultilineRef.current = next;
    setComposerMultiline((prev) => (prev === next ? prev : next));
  };

  const applyComposerHeight = (el: HTMLTextAreaElement) => {
    el.style.height = "auto";
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 40), 160)}px`;
  };

  const resetComposerHistory = () => {
    composerHistoryIndexRef.current = -1;
    composerHistoryDraftRef.current = "";
    composerHistoryArmedRef.current = false;
  };

  const clearComposerUndo = () => {
    composerUndoRef.current = [];
    composerRedoRef.current = [];
  };

  const applyComposerHistoryText = (value: string, caret?: { start: number; end: number }) => {
    const start = Math.min(caret?.start ?? value.length, value.length);
    const end = Math.min(caret?.end ?? value.length, value.length);
    composerHistoryApplyingRef.current = true;
    setSlashMenuDismissed(true);
    setText(value);
    setCursorPos(start);
    setComposerMultilineIfNeeded(value.includes("\n"));
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus({ preventScroll: true });
        el.setSelectionRange(start, end);
        syncComposerSize(el);
      }
      composerHistoryApplyingRef.current = false;
    });
  };

  /** The composer as it stands — the step Ctrl+Z would come back to. */
  const composerSnapshot = (): ComposerSnapshot => {
    const el = textareaRef.current;
    const start = el?.selectionStart ?? textRef.current.length;
    const end = el?.selectionEnd ?? start;
    return {
      text: textRef.current,
      start,
      end,
      historyIndex: composerHistoryIndexRef.current,
      historyDraft: composerHistoryDraftRef.current,
    };
  };

  const pushComposerUndo = (snapshot: ComposerSnapshot) => {
    composerUndoRef.current.push(snapshot);
    if (composerUndoRef.current.length > COMPOSER_UNDO_LIMIT) composerUndoRef.current.shift();
    composerRedoRef.current = [];
  };

  const restoreComposerSnapshot = (snapshot: ComposerSnapshot) => {
    composerHistoryIndexRef.current = snapshot.historyIndex;
    composerHistoryDraftRef.current = snapshot.historyDraft;
    applyComposerHistoryText(snapshot.text, snapshot);
  };

  /**
   * Walk the composer's own undo/redo stacks. False when there is no step to
   * take: typing is the browser's own undo to handle, and these stacks never
   * shadow it while a recall is not what put the text there.
   */
  const stepComposerUndo = (direction: "undo" | "redo") => {
    const from = direction === "undo" ? composerUndoRef.current : composerRedoRef.current;
    const to = direction === "undo" ? composerRedoRef.current : composerUndoRef.current;
    const snapshot = from.pop();
    if (!snapshot) return false;
    to.push(composerSnapshot());
    restoreComposerSnapshot(snapshot);
    return true;
  };

  const navigateComposerHistory = (direction: "prev" | "next") => {
    if (rewriting || composerLocked) return false;
    const history = userMessageHistory(activeSession?.messages ?? []);
    if (history.length === 0) return false;

    // Taken before the cursor moves: the recall overwrites this, and Ctrl+Z
    // has to put it back exactly (the draft, with the caret where it was).
    const before = composerSnapshot();
    let idx = composerHistoryIndexRef.current;
    if (direction === "prev") {
      if (idx === -1) {
        composerHistoryDraftRef.current = textRef.current;
        idx = history.length - 1;
      } else if (idx > 0) {
        idx -= 1;
      } else {
        return false;
      }
    } else if (idx === -1) {
      return false;
    } else if (idx < history.length - 1) {
      idx += 1;
    } else {
      resetComposerHistory();
      pushComposerUndo(before);
      applyComposerHistoryText(composerHistoryDraftRef.current);
      return true;
    }

    composerHistoryIndexRef.current = idx;
    pushComposerUndo(before);
    applyComposerHistoryText(history[idx]!.text);
    return true;
  };

  const syncComposerSize = (el: HTMLTextAreaElement) => {
    const value = el.value;
    // Never poke width — that flicker + single↔multi oscillation is what made the pill "dance".
    el.style.width = "";

    const hasNewline = value.includes("\n");
    if (!hasNewline) {
      if (composerMultilineRef.current) {
        el.style.overflowY = "auto";
        applyComposerHeight(el);
        if (!value.trim()) {
          el.style.height = "";
          el.style.overflowY = "hidden";
          el.scrollTop = 0;
          setComposerMultilineIfNeeded(false);
        }
        return;
      }

      if (el.scrollWidth > el.clientWidth + 1) {
        setComposerMultilineIfNeeded(true);
        el.style.overflowY = "auto";
        requestAnimationFrame(() => applyComposerHeight(el));
        return;
      }

      el.style.height = "";
      el.style.overflowY = "hidden";
      el.scrollTop = 0;
      setComposerMultilineIfNeeded(false);
      return;
    }

    setComposerMultilineIfNeeded(true);
    el.style.overflowY = "auto";
    applyComposerHeight(el);
  };

  useEffect(() => {
    if (composerSessionRef.current === composerSessionId) return;
    // The outgoing chat's draft is already in the registry (live sync below). A
    // pane that just got its chat moves from the pane token to the new id: carry
    // the text over, then drop the token — a stale one would pin the reload
    // guard on forever.
    const carried = readComposerDraft(composerPaneKeyRef.current);
    if (composerSessionId && carried) setComposerDraft(composerSessionId, carried);
    discardComposerPaneWork(composerPaneKeyRef.current);
    composerSessionRef.current = composerSessionId;
    const next = composerSessionId ? readComposerDraft(composerSessionId) : "";
    resetComposerHistory();
    // Another chat's steps are not this composer's to undo.
    clearComposerUndo();
    // Nor is its verdict on a file: a chip's complaint outlived the chat it was
    // made in and followed the reader into every other one (reported: «Файл
    // «largeWindows1251_3.txt» больше 15 МБ» above every chat in the app).
    setAttachError(null);
    setText(next);
    setCursorPos(next.length);
    setSlashMenuDismissed(false);
    setComposerMultilineIfNeeded(next.includes("\n"));
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.setSelectionRange(next.length, next.length);
      syncComposerSize(el);
    });
  }, [composerSessionId]);

  // A chat opened "based on another chat" carries the exported transcript as
  // a file already staged on the server: land it as a ready chip (path known,
  // no upload). Taken once — the registry entry dies with this read.
  useEffect(() => {
    if (!composerSessionId) return;
    const staged = takeComposerAttachments(composerSessionId);
    if (!staged.length) return;
    setPendingFiles((prev) =>
      [
        ...prev,
        ...staged.map((f) => ({
          id: nextComposerAttachmentId(),
          name: f.name,
          path: f.path,
          size: f.size ?? 0,
          status: "ready" as const,
          viewUrl: stagedFileUrl(composerSessionId, f.path) ?? undefined,
        })),
      ].slice(0, MAX_ATTACH_COUNT),
    );
  }, [composerSessionId]);

  // Files the draft staged before the page was reloaded: the text names them
  // by name alone, so their chips come back from the paths the draft kept —
  // ready, nothing to upload, and the link gets its destination back at send.
  useEffect(() => {
    if (!composerSessionId) return;
    const kept = readComposerDraftFiles(composerSessionId);
    if (!kept.length) return;
    setPendingFiles((prev) => {
      const named = new Set(prev.map((f) => f.name));
      const restored = kept
        .filter((f) => !named.has(f.name))
        .map((f) => ({
          id: nextComposerAttachmentId(),
          name: f.name,
          path: f.path,
          size: 0,
          status: "ready" as const,
          viewUrl: stagedFileUrl(composerSessionId, f.path) ?? undefined,
        }));
      return restored.length ? [...prev, ...restored].slice(0, MAX_ATTACH_COUNT) : prev;
    });
  }, [composerSessionId]);

  // Live, not on switch: the reload guard reads the registry at unload time, so
  // it has to see the text as it is typed — and the chips of attachments the
  // server has already stored but no message references yet.
  useEffect(() => {
    setComposerDraft(composerKey, text);
  }, [composerKey, text]);

  useEffect(() => {
    setComposerAttachments(composerKey, pendingFiles.length);
    // The paths travel with the draft: a link the field shows as `[name]()` is
    // written out in full when the message goes, reload or not.
    setComposerDraftFiles(
      composerKey,
      pendingFiles.flatMap((f) => (f.status === "ready" && f.path ? [{ name: f.name, path: f.path }] : [])),
    );
    return () => setComposerAttachments(composerKey, 0);
  }, [composerKey, pendingFiles]);

  const isShellSessionActive = isShellSession(activeSession?.provider);
  const panelFillsChat = useFillPanelWhenChatTight(
    pageRef,
    Boolean(
      (planPanelOpen && activePlan) ||
        (consoleOpen && !isShellSessionActive) ||
        gitPanelOpen,
    ),
  );
  const agentProvider = isShellSessionActive ? null : (activeSession?.provider ?? null);
  const agentOffline = Boolean(agentProvider && agentAvailability[agentProvider] === false);
  /**
   * The chat's harness was switched off in Settings → Connection. The session
   * and its history stay, but nothing may spawn or resume it again, so the
   * composer locks with an explicit reason instead of failing on send.
   */
  const agentDisabled = Boolean(
    adaptersLoaded && agentProvider && !adapters.some((a) => a.id === agentProvider),
  );
  const agentUnavailable = agentOffline || agentDisabled;
  // A harness a probe confirmed, plus the built-in agent whose probe only says
  // "no endpoint or model yet" — the composer names that itself before a prompt.
  const noOnlineAgents =
    !isShellSessionActive &&
    !agentProvider &&
    usableAgentIds(agentAvailability, adapters).length === 0;
  const agentMissing = noOnlineAgents;
  const catalog =
    agentProvider && modelsCatalog?.provider === agentProvider ? modelsCatalog : null;
  const models = catalog?.models ?? [];
  const modelParams = catalog?.modelParams ?? EMPTY_MODEL_PARAMS;
  const modeOptions = agentProvider
    ? sanitizeCatalogModes(agentProvider, catalog?.modes)
    : [];
  const modeSwitcher = modeOptions.length >= 2 ? modeOptions : [];
  const sessionMode = activeSession?.mode ?? settings.defaultMode;
  // Block typing while agent missing, or while models are loading with empty list.
  // Once the agent is already answering, don't keep the composer stuck on "loading models".
  const isEmptyChat = !(activeSession?.messages.some((m) => m.role === "user"));
  const git = useGitStatus(composerSessionId, undefined, {
    cwd: activeSession?.cwd,
    hasCwd: Boolean(activeSession?.cwd?.trim()),
    sessionStatus: activeSession?.status,
    streaming: turnBusy,
    isEmptyChat,
    gitPanelOpen,
  });
  const gitChips = settings.chatMetaChips ?? [];
  const gitBranchChipOn = gitChips.includes("gitBranch");
  const gitChangesChipOn = gitChips.includes("gitChanges");
  const gitMetaChipOn = gitBranchChipOn || gitChangesChipOn;
  const showGitComposer = useMemo(
    () =>
      gitMetaChipOn &&
      shouldShowGitComposerUi({
        loading: git.loading,
        awaiting: git.awaiting,
        status: git.status,
        hasCwd: Boolean(activeSession?.cwd?.trim()),
      }),
    [activeSession?.cwd, git.awaiting, git.loading, git.status, gitMetaChipOn],
  );
  const gitBranchBelow =
    gitBranchChipOn && (settings.chatGitBranchPosition ?? "below") !== "above";
  // Empty chats stay centered while models/ACP warm up — OMP is slower than Cursor.
  // A chat whose agent runtime is still coming up takes no input at all: text
  // typed into it would race the start (and a prompt sent from a chat the agent
  // has not booted for is what leaves it spinning). `initializingSessionIds`
  // clears when the runtime answers, on the first send, or after its own
  // safety timeout, so the lock cannot outlive the boot.
  const chatInitializing = initializing && !isShellSessionActive;
  const composerLocked =
    agentMissing ||
    agentUnavailable ||
    chatInitializing ||
    (!isEmptyChat &&
      !!agentProvider &&
      !turnBusy &&
      !agentUnavailable &&
      modelsLoading &&
      models.length === 0);
  /** Links the staged files name themselves by in the text. */
  const attachmentLinks = useMemo(() => attachmentLinksOf(pendingFiles), [pendingFiles]);
  // Keep Stop tied to the live turn (inflight/session), not to "answer started" —
  // otherwise the button vanishes for seconds while Cursor is still thinking.
  // The reader typing the next prompt is asking to queue it behind the running
  // turn, so the square becomes Send; text the composer refuses (a locked one)
  // is not that, and a parked question is not a running turn at all — Stop there
  // dismisses the question and typing must not take it away. Links the chips
  // wrote for their own files are not a prompt either: a file staged mid-turn
  // keeps Stop, so it waits for the next prompt instead of riding this one.
  const hasPromptText = hasText && !isOnlyAttachmentLinks(text, attachmentLinks);
  const showStop = turnBusy && !questionParked && !(hasPromptText && !composerLocked);

  const slashCommands = useMemo(
    () => mergeSlashCommands(activeSession?.slashCommands, t),
    [activeSession?.slashCommands, t],
  );
  // The chat's mode: the skill its prompts run as. It belongs to the chat, not
  // to the message, so it stays until the reader switches it back.
  const sessionId = bind?.sessionId ?? null;
  // The field's mode is the *next* prompt's. While the composer holds a queued
  // request (`editingQueueId`) the mode it wears is that request's: it goes out
  // in the mode it was written in, whichever way it leaves the queue — so the
  // chip over the words must say that mode, not the chat's.
  const sessionComposerMode = useAppStore(
    (s) => (sessionId ? s.composerModes[sessionId] : undefined) ?? "agent",
  );
  const queuedEditMode = useAppStore((s) =>
    editingQueueId
      ? (s.promptQueue.find((q) => q.id === editingQueueId)?.mode ?? "agent")
      : null,
  );
  const composerMode = queuedEditMode ?? sessionComposerMode;
  const setComposerMode = useAppStore((s) => s.setComposerMode);
  const setQueuedPromptMode = useAppStore((s) => s.setQueuedPromptMode);
  const slashCtx = useMemo(() => getSlashContext(text, cursorPos), [text, cursorPos]);
  const filteredSlashCommands = useMemo(() => {
    if (!slashCtx) return [];
    return filterSlashCommands(slashCommands, slashCtx.query, {
      midPromptSkillOnly: slashCtx.midPrompt,
    });
  }, [slashCommands, slashCtx]);
  const slashLoading = slashListStillLoading(activeSession?.slashCommands);
  // The composer stays open during a turn and queues what is typed into it, so
  // the menu belongs to whatever the reader is writing — the queued prompt asks
  // for a skill the same way a parked question does.
  const slashMenuOpen =
    !slashMenuDismissed &&
    slashCtx != null &&
    (slashLoading || filteredSlashCommands.length > 0);

  const slashInputHint = useMemo(() => {
    const parsed = parseSlashCommandText(text);
    if (!parsed || parsed.args) return null;
    const cmd = findSlashCommand(slashCommands, parsed.name);
    if (!cmd || !slashCommandRequiresInput(cmd)) return null;
    return cmd.inputHint ?? cmd.description;
  }, [text, slashCommands]);

  const insertSlashCommand = (cmd: SlashCommandDto) => {
    const insertion = buildSlashInsertion(cmd);
    const start = slashCtx?.start ?? 0;
    const end = Math.max(cursorPos, start);
    const next = text.slice(0, start) + insertion + text.slice(end);
    const caret = start + insertion.length;
    setText(next);
    setCursorPos(caret);
    setSlashMenuDismissed(true);
    setComposerMultilineIfNeeded(next.includes("\n"));
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus({ preventScroll: true });
      el.setSelectionRange(caret, caret);
      syncComposerSize(el);
    });
  };

  useEffect(() => {
    setSlashIndex(0);
    setSlashKeyboardNav(false);
    if (slashCtx && composerHistoryIndexRef.current === -1) {
      setSlashMenuDismissed(false);
    }
  }, [slashCtx?.query, slashCtx?.start]);

  const applySlashCommand = (cmd: SlashCommandDto) => {
    insertSlashCommand(cmd);
  };

  const insertComposerSlashCommand = useCallback(
    (cmdToken: string) => {
      const name = cmdToken.replace(/^\//, "").trim();
      const cmd = findSlashCommand(slashCommands, name);
      const next = cmd ? buildSlashInsertion(cmd) : `${cmdToken.trim()} `;
      resetComposerHistory();
      setEditingMessageId(null);
      setText(next);
      setCursorPos(next.length);
      setComposerMultilineIfNeeded(next.includes("\n"));
      setSlashMenuDismissed(true);
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus({ preventScroll: true });
        el.setSelectionRange(next.length, next.length);
        syncComposerSize(el);
      });
    },
    [slashCommands],
  );

  /** A staged file no prompt will carry anymore has to leave the folder too:
   *  the chip was the only reference to those bytes. Best effort — a file
   *  already gone, or one the server keeps (picked from disk, not staged here),
   *  needs no error on screen. */
  const discardStagedFile = useCallback(
    (stagedPath: string | null) => {
      const sessionId = activeSession?.id;
      if (!sessionId || !stagedPath) return;
      void api.deleteAttachment(sessionId, stagedPath).catch(() => {});
    },
    [activeSession?.id],
  );

  /**
   * Put text into the composer — the insert the browser would have done itself
   * had the paste not been intercepted, or a link to a staged file. `at` is the
   * caret range the insert replaces; "end" appends to what is typed (the
   * paperclip's own place); left out, the caret as it stands.
   */
  const insertComposerText = useCallback(
    (insertion: string, at?: { start: number; end: number } | "end" | null) => {
      const el = textareaRef.current;
      const current = el ? el.value : text;
      const caretNow = el?.selectionStart ?? current.length;
      const start =
        at === "end"
          ? current.length
          : at
            ? Math.min(Math.max(at.start, 0), current.length)
            : caretNow;
      const end =
        at === "end"
          ? current.length
          : at
            ? Math.min(Math.max(at.end, start), current.length)
            : (el?.selectionEnd ?? start);
      // The insert keeps off the word on its left, or two files pasted one
      // after another glue their names into one.
      const body =
        start > 0 && !/\s/.test(current[start - 1]!) && !/^\s/.test(insertion)
          ? ` ${insertion}`
          : insertion;
      const next = current.slice(0, start) + body + current.slice(end);
      const caret = start + body.length;
      // An offer still waiting for its answer holds a caret range in this text:
      // text written before it (a file's link, say) moves it along, so the
      // block still lands where it was pasted.
      const offered = pasteOfferAtRef.current;
      if (offered) {
        const delta = body.length - (end - start);
        const move = (pos: number) => (pos >= end ? pos + delta : pos >= start ? caret : pos);
        pasteOfferAtRef.current = { start: move(offered.start), end: move(offered.end) };
      }
      // A programmatic insert is a fresh edit: the composer history cursor has
      // to leave the recalled prompt, exactly as typing after it does.
      if (!composerHistoryApplyingRef.current && composerHistoryIndexRef.current !== -1) {
        resetComposerHistory();
      }
      setText(next);
      setCursorPos(caret);
      setComposerMultilineIfNeeded(next.includes("\n"));
      requestAnimationFrame(() => {
        const node = textareaRef.current;
        if (!node) return;
        node.focus({ preventScroll: true });
        node.setSelectionRange(caret, caret);
        syncComposerSize(node);
      });
    },
    [text],
  );

  const stageDeviceFiles = useCallback(
    (
      files: File[],
      resolveName: (file: File, index: number) => string,
      hooks?: {
        /** The upload landed — the caller may point at the staged file. */
        onSaved?: (saved: { name: string; path: string; size: number }) => void;
        /** The upload failed; the chip above the composer already says so. */
        onFailed?: (err: unknown) => void;
        /** Write a link to every staged file into the composer — at the caret
         *  range a paste replaced, or "end" for the paperclip and a drop. The
         *  name is known before the upload, so the link goes in at once. */
        linkAt?: { start: number; end: number } | "end";
      },
    ): ComposerAttachment[] => {
      const sessionId = activeSession?.id;
      if (!sessionId || files.length === 0) return [];
      // A running turn does not block staging: the bytes land in the session
      // folder and ride the *next* prompt, while the composer shows Stop
      // instead of Send, so nothing can go out by accident. Blocking it here
      // (and on the paperclip and paste) meant a screenshot taken while the
      // agent worked could not be queued at all.
      if (editingSent || composerLocked) return [];

      const oversized = files.find((f) => f.size > MAX_ATTACH_SIZE);
      if (oversized) {
        setAttachError(t("chat.fileTooLarge", { name: oversized.name || "file" }));
      }
      const ok = files.filter((f) => f.size <= MAX_ATTACH_SIZE);
      if (ok.length === 0) return [];

      const room = Math.max(0, MAX_ATTACH_COUNT - pendingFiles.length);
      if (ok.length > room) setAttachError(t("chat.tooManyFiles"));
      const accepted = ok.slice(0, room);
      if (accepted.length === 0) return [];

      // Chips (with a local preview) land synchronously, before any await —
      // the upload fills in the staged path in the background.
      const entries: ComposerAttachment[] = accepted.map((file, i) => {
        const id = nextComposerAttachmentId();
        // One object URL per file: the chip's thumbnail for a real image, and
        // what the viewer reads for anything else — an <img> pointed at an
        // icon-less blob (a PDF, an archive) would just render broken, but the
        // viewer knows what to do with those bytes.
        const blobUrl = URL.createObjectURL(file);
        previewUrlsRef.current.set(id, blobUrl);
        const previewUrl = file.type.startsWith("image/") ? blobUrl : undefined;
        const name = resolveName(file, i);
        return {
          id,
          name,
          path: null,
          link: composerAttachmentText(name),
          size: file.size,
          status: "uploading",
          previewUrl,
          viewUrl: blobUrl,
        };
      });
      setAttachError(null);
      setPendingFiles((prev) => [...prev, ...entries].slice(0, MAX_ATTACH_COUNT));

      // Every staged file is named in the text as well: the message keeps a
      // link to it beside the chip, and the agent is handed that same path.
      const links =
        hooks?.linkAt === undefined
          ? null
          : entries.map((entry) => composerAttachmentText(entry.name));
      if (links) insertComposerText(links.join(" "), hooks?.linkAt);

      const patch = (id: string, next: Partial<ComposerAttachment>) => {
        setPendingFiles((prev) =>
          prev.map((f) => (f.id === id ? { ...f, ...next } : f)),
        );
      };
      // Uploads run in parallel: each file gets its own request, so a slow one
      // never holds up the others.
      accepted.forEach((file, i) => {
        const entry = entries[i]!;
        const link = links?.[i] ?? null;
        void api
          .uploadAttachment(sessionId, file, entry.name)
          .then((saved) => {
            // The chip left the composer while this upload was still in
            // flight: no prompt will ever carry the file, so it must not stay
            // behind in the folder once the bytes land.
            if (discardedAttachmentsRef.current.delete(entry.id)) {
              discardStagedFile(saved.path);
              return;
            }
            // The server had to rename the file (its name was already taken):
            // the link in the text must follow, or it points at nothing.
            const renamed =
              saved.name !== entry.name ? composerAttachmentText(saved.name) : null;
            if (link && renamed) setText((prev) => prev.replace(link, renamed));
            patch(entry.id, {
              name: saved.name,
              path: saved.path,
              link: renamed ?? entry.link,
              size: saved.size,
              status: "ready",
              error: undefined,
            });
            hooks?.onSaved?.(saved);
          })
          .catch((err: unknown) => {
            discardedAttachmentsRef.current.delete(entry.id);
            // Nothing landed, so nothing may be named in the text either.
            if (link) setText((prev) => removeComposerLink(prev, link));
            patch(entry.id, {
              status: "error",
              error: err instanceof Error ? err.message : String(err),
            });
            hooks?.onFailed?.(err);
          });
      });
      return entries;
    },
    [
      activeSession?.id,
      composerLocked,
      discardStagedFile,
      editingSent,
      insertComposerText,
      pendingFiles.length,
      t,
    ],
  );

  const attachPastedFiles = useCallback(
    (files: File[], at: { start: number; end: number }) =>
      stageDeviceFiles(files, clipboardFileName, { linkAt: at }),
    [stageDeviceFiles],
  );

  const attachPickedFiles = useCallback(
    (files: File[]) => stageDeviceFiles(files, deviceFileName, { linkAt: "end" }),
    [stageDeviceFiles],
  );

  /**
   * Files that already live on the server — picked from its disk, or copied in
   * the file manager (see `pasteIntoComposer`) — become chips as they are:
   * there is nothing to upload, and the link to each one goes into the field
   * where the pick would have put it.
   */
  const stageServerFiles = useCallback(
    (
      files: Array<{ name: string; path: string }>,
      at: { start: number; end: number } | "end" = "end",
    ): void => {
      if (files.length === 0) return;
      // The same door the clipboard meets: a sent message's edit names no file
      // the agent does not already have, and its link would point at nothing.
      if (editingSent) return;
      if (pendingFiles.length + files.length > MAX_ATTACH_COUNT) {
        setAttachError(t("chat.tooManyFiles"));
        return;
      }
      setAttachError(null);
      setPendingFiles((prev) => [
        ...prev,
        ...files.map((f) => ({
          id: nextComposerAttachmentId(),
          name: f.name,
          path: f.path,
          link: composerAttachmentText(f.name),
          size: 0,
          status: "ready" as const,
          viewUrl: stagedFileUrl(activeSession?.id ?? null, f.path) ?? undefined,
        })),
      ]);
      insertComposerText(files.map((f) => composerAttachmentText(f.name)).join(" "), at);
    },
    [activeSession?.id, editingSent, insertComposerText, pendingFiles.length, t],
  );

  const pasteOfferAsText = useCallback(() => {
    if (pasteOffer === null) return;
    setPasteOffer(null);
    insertComposerText(pasteOffer, pasteOfferAtRef.current);
    pasteOfferAtRef.current = null;
  }, [insertComposerText, pasteOffer]);

  /**
   * Keep the pasted block as a file: the bytes are staged like any other
   * attachment (chip above the composer) and the text keeps a short link to
   * it. The link is written at once — the name is known before the upload — so
   * Send never waits on the request and the message cannot lose the reference.
   */
  const pasteOfferAsFile = useCallback(() => {
    if (pasteOffer === null) return;
    const block = pasteOffer;
    const at = pasteOfferAtRef.current;
    setPasteOffer(null);
    pasteOfferAtRef.current = null;
    const sessionId = activeSession?.id;
    if (!sessionId) {
      insertComposerText(block, at);
      return;
    }
    const name = pastedTextFileName();
    const link = composerAttachmentText(name);
    const staged = stageDeviceFiles(
      [new File([block], name, { type: "text/plain" })],
      () => name,
      {
        // The file never landed (or the server renamed it): the block must not
        // be left behind a link that points nowhere.
        onSaved: (saved) => {
          if (saved.name === name) return;
          const renamed = composerAttachmentText(saved.name);
          setText((prev) => prev.replace(link, renamed));
        },
        onFailed: () => {
          setText((prev) => (prev.includes(link) ? prev.replace(link, block) : prev));
        },
      },
    );
    // No room (or nothing stageable): the paste itself must not be dropped.
    if (staged.length === 0) {
      insertComposerText(block, at);
      return;
    }
    insertComposerText(link, at);
  }, [activeSession?.id, insertComposerText, pasteOffer, stageDeviceFiles]);

  /** A big paste waits for the answer; a second one does not replace (and so
   *  lose) the first — that one goes in where it was pasted, and the new block
   *  is offered for the range this paste replaced. */
  const offerPasteAsFile = useCallback(
    (pasted: string, at: { start: number; end: number }) => {
      let next = at;
      if (pasteOffer !== null) {
        const prev = pasteOffer;
        const prevAt = pasteOfferAtRef.current ?? { start: next.start, end: next.start };
        insertComposerText(prev, prevAt);
        // The previous block now occupies the composer, so the range of this
        // paste shifts by its length — the same coordinates, one insert later.
        const shift = prev.length;
        const prevStart = Math.min(prevAt.start, prevAt.end);
        const prevEnd = Math.max(prevAt.start, prevAt.end);
        const move = (pos: number) =>
          pos >= prevEnd ? pos + shift : pos >= prevStart ? prevStart + shift : pos;
        next = { start: move(at.start), end: move(at.end) };
      }
      pasteOfferAtRef.current = next;
      setPasteOffer(pasted);
    },
    [insertComposerText, pasteOffer],
  );

  const onComposerDragOver = useCallback(
    (e: ReactDragEvent<HTMLElement>) => {
      if (composerLocked || editingSent) return;
      if (!dragHasFiles(e.dataTransfer)) return;
      // Without preventDefault the browser would open the dropped file
      // instead of handing it to the composer.
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      setFileDropActive(true);
    },
    [composerLocked, editingSent],
  );

  const onComposerDragLeave = useCallback((e: ReactDragEvent<HTMLElement>) => {
    const next = e.relatedTarget;
    // Moving between the composer's own children is not leaving it.
    if (next instanceof Node && e.currentTarget.contains(next)) return;
    setFileDropActive(false);
  }, []);

  const onComposerDrop = useCallback(
    (e: ReactDragEvent<HTMLElement>) => {
      if (composerLocked || editingSent) return;
      if (!dragHasFiles(e.dataTransfer)) return;
      e.preventDefault();
      setFileDropActive(false);
      // Dropped files carry real names from the file manager, so they stage
      // the same way as picked ones.
      const files = Array.from(e.dataTransfer.files ?? []);
      if (files.length > 0) attachPickedFiles(files);
    },
    [attachPickedFiles, composerLocked, editingSent],
  );

  /** A file dropped anywhere in the chat belongs to the composer: the thread
   *  under the cursor is not a drop target, so without this the browser opens
   *  the file in the window instead — a JSON replaces the chat with itself. */
  const onPageDragOver = useCallback(
    (e: ReactDragEvent<HTMLElement>) => {
      if (!dragHasFiles(e.dataTransfer)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = composerLocked || editingSent ? "none" : "copy";
    },
    [composerLocked, editingSent],
  );

  const onPageDrop = useCallback(
    (e: ReactDragEvent<HTMLElement>) => {
      if (!dragHasFiles(e.dataTransfer)) return;
      // A drop on the composer already staged its files on the way here.
      if (e.defaultPrevented) return;
      e.preventDefault();
      setFileDropActive(false);
      if (composerLocked || editingSent) return;
      const files = Array.from(e.dataTransfer.files ?? []);
      if (files.length > 0) attachPickedFiles(files);
    },
    [attachPickedFiles, composerLocked, editingSent],
  );

  const attachDefaultSource: AttachSource =
    settings.attachDefaultSource === "server" ? "server" : "device";
  const attachOtherSource: AttachSource = attachDefaultSource === "server" ? "device" : "server";

  const openAttachSource = useCallback((source: AttachSource) => {
    if (source === "server") {
      setAttachDialogOpen(true);
      return;
    }
    const input = deviceFileInputRef.current;
    if (!input) return;
    // Re-picking the same file must fire onChange again.
    input.value = "";
    input.click();
  }, []);

  const attachSourceLabels: Record<AttachSource, string> = {
    device: t("chat.attachPickDevice"),
    server: t("chat.attachPickServer"),
  };

  const removePendingFile = useCallback(
    (file: ComposerAttachment) => {
      const url = previewUrlsRef.current.get(file.id);
      if (url) {
        previewUrlsRef.current.delete(file.id);
        URL.revokeObjectURL(url);
      }
      // The file itself goes with the chip: nothing else points at those
      // bytes. An upload still in flight deletes its own copy once it lands.
      if (file.status === "uploading") discardedAttachmentsRef.current.add(file.id);
      else discardStagedFile(file.path);
      setPendingFiles((prev) => prev.filter((f) => f.id !== file.id));
    },
    [discardStagedFile],
  );

  /** What a chip's copy hands over: the very thing the composer shows — the
   *  file's name (see `composerAttachmentText`) — not the path form the message
   *  is written with. A path belongs to the app: it is put into the link as the
   *  message goes out, and a reader who copies the chip wants the name. */
  const attachmentChipLink = useCallback(
    (file: ComposerAttachment) => file.link ?? composerAttachmentText(file.name),
    [],
  );

  const copyAttachmentLink = useCallback(
    (file: ComposerAttachment) => {
      void copyTextToClipboard(attachmentChipLink(file))
        .then(() => showToast(t("common.toastCopied"), { tone: "success", id: "clipboard" }))
        .catch(() => {});
    },
    [attachmentChipLink, t],
  );

  const attachmentsUploading = pendingFiles.some((f) => f.status === "uploading");

  /** A file named in the composer's own text opens where its chip does. */
  const openPendingFile = useCallback(
    (name: string) => {
      const file = pendingFiles.find((f) => (f.link ?? composerAttachmentText(f.name)) === name);
      if (file?.viewUrl) setViewedChip({ name: file.name, url: file.viewUrl, size: file.size });
    },
    [pendingFiles],
  );

  /** The pencil on a queue row: the request's text moves into the composer,
   *  where it is rewritten and written back into the queue on send. */
  const beginQueueEdit = (item: { id: string; text: string }) => {
    resetComposerHistory();
    setEditingMessageId(null);
    setEditingQueueId(item.id);
    setText(item.text);
    // The row's files come back with its text: its names read as the links
    // they are, and the chips show what the request carries. The row owns
    // them (see `locked`).
    const queued = promptQueueAll.find((q) => q.id === item.id);
    setPendingFiles(
      (queued?.attachments ?? []).map((a) => ({
        id: nextComposerAttachmentId(),
        name: a.name,
        path: a.path,
        link: composerAttachmentText(a.name),
        size: 0,
        status: "ready" as const,
        locked: true,
        viewUrl: stagedFileUrl(queued?.sessionId ?? composerSessionId, a.path) ?? undefined,
      })),
    );
    setCursorPos(item.text.length);
    setComposerMultilineIfNeeded(item.text.includes("\n"));
    setSlashMenuDismissed(true);
    window.requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      syncComposerSize(el);
      el.setSelectionRange(item.text.length, item.text.length);
    });
  };

  /** Leave the rewrite without touching the queue — the request keeps its text. */
  const cancelQueueEdit = () => {
    setEditingQueueId(null);
    resetComposerHistory();
    clearComposerUndo();
    setText("");
    setPendingFiles([]);
    setCursorPos(0);
    setComposerMultilineIfNeeded(false);
    const el = textareaRef.current;
    if (el) {
      el.style.height = "auto";
      el.focus();
    }
  };

  // The queued request can leave the queue from under the composer — drained by
  // the agent, sent now from its own arrow, deleted in the other pane. The edit
  // then has nowhere to land, so the composer keeps the text as a fresh draft.
  useEffect(() => {
    if (!editingQueueId) return;
    if (promptQueueAll.some((q) => q.id === editingQueueId)) return;
    setEditingQueueId(null);
    // The row is gone (drained or deleted): the files it owned are not a
    // draft's to send somewhere else.
    setPendingFiles((prev) => prev.filter((f) => !f.locked));
  }, [editingQueueId, promptQueueAll]);

  const submitMessage = (raw: string) => {
    // An unanswered offer holds the field: the block is neither in the text nor
    // decided yet, so a prompt sent now would go out without it — and «as text»
    // is an answer the reader never gave. The question's own buttons are the
    // only way past it.
    if (pasteOfferPending) return;
    // The text leaves as it was typed: an attached file is named here, and the
    // address the agent reads is written into its copy of the prompt on the
    // server — the message the reader sees keeps the name (see `UserMessage`).
    const value = raw.trim();
    // Rewriting a queued request: the composer is its editor, so this is a
    // write back into the queue — nothing goes to the agent here. An empty text
    // is not worth a row, so the request keeps the text it had.
    // A file staged here is being staged for this request: the row keeps the
    // files it already carries (nothing in this field can delete one of those —
    // the queue still owns them) and gains the ones the field added.
    if (editingQueueId) {
      // An upload still on the wire has no path yet, so the row would carry a
      // link to a file nobody can read: Send waits for it, as it does for any
      // other prompt.
      if (attachmentsUploading) return;
      const queued = promptQueueAll.find((q) => q.id === editingQueueId);
      // The field holds the row's own files too (see `beginQueueEdit`): only
      // the ones staged here are new to the row.
      const owned = new Set((queued?.attachments ?? []).map((a) => a.path));
      const added = readyAttachments(pendingFiles).filter((a) => !owned.has(a.path));
      if (queued && (added.length > 0 || (value && value !== queued.text))) {
        updateQueuedPrompt(
          queued.id,
          value || queued.text,
          added.length > 0 ? [...(queued.attachments ?? []), ...added] : undefined,
        );
      }
      if (pendingFiles.length > 0) {
        for (const url of previewUrlsRef.current.values()) URL.revokeObjectURL(url);
        previewUrlsRef.current.clear();
        setPendingFiles([]);
      }
      cancelQueueEdit();
      return;
    }
    // The plan card was refused: this is not a prompt for the queue but the
    // answer the parked turn waits for, and the agent reworks the plan from it.
    if (planRejecting) {
      if (!value) return;
      setText("");
      setPlanRejecting(false);
      setComposerMultilineIfNeeded(false);
      setCursorPos(0);
      const comments = planCommentBatch();
      setPlanComments(emptyPlanComments());
      void answerQuestion({
        outcome: {
          outcome: "rejected",
          reason: value,
          ...(comments.length ? { comments } : {}),
        },
      });
      return;
    }
    if ((!value && !hasSendableAttachments) || composerLocked || attachmentsUploading) return;
    if (!isSlashCommandReadyToSend(value, slashCommands)) {
      if (shouldAutoFocusComposer()) focusComposer();
      return;
    }
    // A harness that cannot take a prompt yet (the built-in agent without an
    // endpoint or a model) is named here, before the composer is wiped — the
    // draft is the reader's text and a failed send would only queue it.
    if (warnIfHarnessNotConfigured(bind?.sessionId ?? null)) {
      if (shouldAutoFocusComposer()) focusComposer();
      return;
    }
    // A card waiting on the plan is not a turn at work: the prompt is not made
    // to stand in the queue behind it, and the card is not answered on the
    // reader's behalf either. Closing it is the step the X takes — that turn
    // ends with the plan still a draft — and the queue's own drain hands the
    // prompt over the moment it does.
    if (planPending) void answerQuestion({ outcome: { outcome: "cancelled" } });
    if (shouldAutoFocusComposer()) {
      keepComposerFocus.current = true;
    } else {
      keepComposerFocus.current = false;
    }
    userJustSentRef.current = true;
    const editId = editingMessageId;
    // An edit sends no files: the chips it shows are the message's own and stay
    // on it (see `replaceUserMessageText`), and a file staged here cannot reach
    // an edit at all — `editingSent` keeps the paperclip shut.
    const attach = editId ? [] : readyAttachments(pendingFiles);
    for (const url of previewUrlsRef.current.values()) URL.revokeObjectURL(url);
    previewUrlsRef.current.clear();
    resetComposerHistory();
    clearComposerUndo();
    setText("");
    setPasteOffer(null);
    pasteOfferAtRef.current = null;
    setEditingMessageId(null);
    setCursorPos(0);
    setComposerMultilineIfNeeded(false);
    setSlashMenuDismissed(true);
    setPendingFiles([]);
    setAttachError(null);
    const el = textareaRef.current;
    if (el) {
      el.style.height = "auto";
    }
    const sendOpts = editId
      ? { editMessageId: editId }
      : attach.length > 0
        ? { attachments: attach }
        : undefined;
    if (shouldAutoFocusComposer()) {
      focusComposer();
      void sendPrompt(value, sendOpts).finally(() => {
        requestAnimationFrame(focusComposer);
        window.setTimeout(focusComposer, 0);
        window.setTimeout(focusComposer, 100);
      });
    } else {
      textareaRef.current?.blur();
      void sendPrompt(value, sendOpts);
    }
  };

  /** Switch the mode. The menu row is the whole interaction: the skill it stands
   *  for is added on the way out, never typed into the field. While the field
   *  holds a queued request, the pick is that request's — writing it to the chat
   *  instead would leave the row going out in a mode the chip no longer shows. */
  const chooseComposerMode = (mode: ComposerMode) => {
    setComposerMenu(null);
    if (editingQueueId) setQueuedPromptMode(editingQueueId, mode);
    else if (sessionId) setComposerMode(sessionId, mode);
    // Every door to the mode is a press on a menu that closes itself, and the
    // row that was pressed leaves with the focus: the mode is only worth
    // switching to write in it, so the caret goes back to the field at once.
    requestAnimationFrame(() => textareaRef.current?.focus({ preventScroll: true }));
  };

  /** Shift on its own over the field steps the mode, through the same door the
   *  menu row takes — a queued request keeps its own mode either way. */
  const shiftMode = useShiftModeCycle(
    composerMode,
    chooseComposerMode,
    settings.chatShiftModeCycle !== false,
  );

  /**
   * Every row of the input's right-click menu writes itself into the field and
   * stops there: a right click is a way to turn the draft into the argument of
   * a skill or of a commit of it, without retyping it — not a way to send
   * anything. The draft becomes the command's argument, the reader's Enter
   * sends it. `command` is written as it is: `/name` for a skill, bare for the
   * git rows.
   */
  const insertComposerCommand = (command: string) => {
    setComposerMenu(null);
    const draft = text.trim();
    // The space belongs to the command, empty draft or not: the caret lands
    // after it, so what is typed next is the argument, not the name.
    const next = `${command} ${draft}`;
    setText(next);
    setCursorPos(next.length);
    setComposerMultilineIfNeeded(next.includes("\n"));
    // The field is in the way of the slash menu now: the command is chosen.
    setSlashMenuDismissed(true);
    window.requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(next.length, next.length);
      syncComposerSize(el);
    });
  };

  /**
   * Paste from the menu as Ctrl+V would: text lands over the selection, and a
   * wall of it is offered as a file first. A clipboard with no text on it is
   * asked for a picture — a screenshot is the other half of a paste.
   *
   * A file copied in the file manager is the third half, and the browser hides
   * it: `clipboard.read()` answers one item with no readable types at all, and
   * the files exist only inside a `paste` event, which a click cannot raise
   * (measured on Chromium 141: Ctrl+V delivers `largeWindows1251_3.txt` as a
   * 16 MB `text/plain` File, the very same clipboard reads back as nothing).
   * The server runs on this machine, so it names them instead — the file rides
   * in as a path, with nothing to upload.
   */
  const pasteIntoComposer = async () => {
    setComposerMenu(null);
    const el = textareaRef.current;
    const start = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? start;
    let pasted = "";
    try {
      pasted = await navigator.clipboard.readText();
    } catch {
      pasted = "";
    }
    if (pasted) {
      if (isLargePastedText(pasted)) offerPasteAsFile(pasted, { start, end });
      else insertComposerText(pasted, { start, end });
      return;
    }
    try {
      const items = await navigator.clipboard.read();
      const files: File[] = [];
      for (const item of items) {
        for (const type of item.types) {
          if (type.startsWith("text/")) continue;
          const blob = await item.getType(type);
          files.push(new File([blob], "", { type: blob.type || type }));
        }
      }
      if (files.length > 0) {
        attachPastedFiles(files, { start, end });
        return;
      }
    } catch {
      /* No clipboard permission, or no such API: nothing readable there. */
    }
    const copied = await api.clipboardFiles().catch(() => ({ files: [] }));
    if (copied.files?.length) stageServerFiles(copied.files, { start, end });
  };

  /** Highlight the whole draft, so the next key replaces it. */
  const selectAllComposer = () => {
    setComposerMenu(null);
    const el = textareaRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(0, el.value.length);
    setCursorPos(el.value.length);
  };

  /**
   * The field's own history, reached through the browser: the undo stack of a
   * textarea belongs to it, and a menu row cannot type for the reader.
   */
  const stepComposerHistory = (direction: "undo" | "redo") => {
    setComposerMenu(null);
    const el = textareaRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    document.execCommand(direction);
  };

  /** Regenerate an assistant reply: resend its user prompt as an edit. */
  const regenerate = (msg: MessageDto) => {
    const messages = activeSession?.messages ?? [];
    const idx = messages.findIndex((m) => m.id === msg.id);
    for (let i = idx - 1; i >= 0; i -= 1) {
      const prev = messages[i];
      if (!prev || prev.role !== "user") continue;
      const value = messagePlainText(prev);
      if (!value.trim()) return;
      // Same housekeeping as submitMessage: clear the composer, resend as an
      // edit (the server truncates the old reply and regenerates it).
      userJustSentRef.current = true;
      setText("");
      setEditingMessageId(null);
      setCursorPos(0);
      setComposerMultilineIfNeeded(false);
      setSlashMenuDismissed(true);
      const el = textareaRef.current;
      if (el) el.style.height = "auto";
      const send = () => sendPrompt(value, { editMessageId: prev.id });
      if (shouldAutoFocusComposer()) {
        focusComposer();
        send().finally(() => {
          requestAnimationFrame(focusComposer);
          window.setTimeout(focusComposer, 0);
          window.setTimeout(focusComposer, 100);
        });
      } else {
        textareaRef.current?.blur();
        void send();
      }
      return;
    }
  };

  // Rebuild only when the set of folder paths changes — not on every
  // lastMessageAt bump (tree promote), so the chat pane stays still.
  const recentCwdsKey = useAppStore((s) => {
    const uniq = [
      ...new Set(
        s.sessions
          .map((session) => (session.cwd ?? "").trim())
          .filter(Boolean),
      ),
    ].sort();
    return `${s.settings.defaultCwd ?? ""}\0${s.sessions.length}\0${uniq.join("\0")}`;
  });
  const recentCwds = useMemo(() => {
    const s = useAppStore.getState();
    return collectRecentCwds(s.sessions, s.settings.defaultCwd);
  }, [recentCwdsKey]);
  useEffect(() => {
    if (!agentProvider) return;
    // Soft refresh only — force on every mount (esp. cloudCatalog agents) was
    // rewriting modelsCatalog and bouncing composer state before the first send.
    void useAppStore.getState().loadAdapters().then(() => {
      void ensureModels(agentProvider);
    });
    void api.warmModelParams(agentProvider);
  }, [agentProvider, ensureModels]);

  useEffect(() => {
    if (!model) {
      setStableParams([]);
      return;
    }
    const cached = paramsCacheRef.current.get(model);
    if (cached?.length) {
      setStableParams((prev) => (modelParamListsEqual(prev, cached) ? prev : cached));
      return;
    }
    setStableParams((prev) => (modelParamListsEqual(prev, modelParams) ? prev : modelParams));
    if (modelParams.length) {
      paramsCacheRef.current.set(model, modelParams);
    }
  }, [modelParams, model]);

  useEffect(() => {
    const session = activeSession?.provider === agentProvider ? activeSession : null;
    if (!catalog?.models.length) {
      setModel((prev) => {
        const next = modelForSession(settings, session) || "";
        return prev === next ? prev : next;
      });
      setModelParamValues((prev) => {
        const next = modelParamsForSession(settings, session);
        return modelParamsEqual(prev, next) ? prev : next;
      });
      return;
    }
    const preferred = modelForSession(settings, session) || catalog.currentModel || "";
    const nextModel =
      preferred && catalog.models.some((m) => m.value === preferred)
        ? preferred
        : catalog.currentModel || catalog.models[0]?.value || "";
    setModel((prev) => (prev === nextModel ? prev : nextModel));
    const exposed = catalog.modelParams ?? [];
    if (!exposed.length) {
      setModelParamValues((prev) => {
        const next = modelParamsForSession(settings, session);
        return modelParamsEqual(prev, next) ? prev : next;
      });
      return;
    }
    const pinned = session?.modelParams;
    const base =
      pinned && Object.keys(pinned).length
        ? pinned
        : resolveParamsForModel(settings, agentProvider, nextModel, exposed);
    const migrated = migrateModelParamValues(base, exposed);
    const nextParams = Object.keys(migrated).length
      ? migrated
      : Object.fromEntries(
          exposed
            .filter((p) => p.currentValue != null && p.currentValue !== "")
            .map((p) => [p.id, p.currentValue!]),
        );
    setModelParamValues((prev) => (modelParamsEqual(prev, nextParams) ? prev : nextParams));
  }, [
    catalog,
    settings.defaultModel,
    settings.defaultModelParams,
    settings.defaultModelByProvider,
    settings.defaultModelParamsByProvider,
    settings.modelParamsByProviderModel,
    settings.recentModelsByProvider,
    agentProvider,
    activeSession?.id,
    activeSession?.model,
    activeSession?.modelParams,
  ]);

  const applyModelSelection = async (
    nextModel: string,
    nextParams: Record<string, string>,
    /** Schema to migrate `nextParams` against — the target model's own params
     *  when a flyout on another row picked values, else the current model's. */
    schema?: ModelParamDto[],
    /** True only when the user explicitly picked params in a ⋯ flyout: those
     *  values then belong to this model and are remembered per-model. */
    explicitParams = false,
  ) => {
    const targetParams = schema ?? modelParams;
    // Alias-aware prune (effort ↔ reasoning). Don't wipe before options load.
    const supported =
      targetParams.length === 0 ? nextParams : migrateModelParamValues(nextParams, targetParams);
    const sessionId = activeSession?.id ?? null;
    const prevModel = model;
    const prevParams = modelParamValues;
    const prevSettings = settings;

    setModel(nextModel);
    setModelParamValues(supported);

    // Mirror onModeChange: keep session + defaults in sync immediately so the
    // catalog sync effect does not revert the pick while ACP restarts.
    useAppStore.setState((s) => {
      const provider = agentProvider;
      const settingsPatch: Partial<typeof s.settings> = {};
      if (provider) {
        settingsPatch.defaultModelByProvider = {
          ...s.settings.defaultModelByProvider,
          [provider]: nextModel,
        };
        settingsPatch.recentModelsByProvider = {
          ...s.settings.recentModelsByProvider,
          [provider]: pushRecentModel(s.settings.recentModelsByProvider?.[provider], nextModel),
        };
        if (explicitParams) {
          settingsPatch.modelParamsByProviderModel = {
            ...s.settings.modelParamsByProviderModel,
            [provider]: {
              ...s.settings.modelParamsByProviderModel?.[provider],
              [nextModel]: supported,
            },
          };
        }
        // Provider default follows the last known-good value for this model:
        // explicit picks propagate, plain switches keep prior effort.
        if (supported && Object.keys(supported).length > 0) {
          settingsPatch.defaultModelParamsByProvider = {
            ...s.settings.defaultModelParamsByProvider,
            [provider]: supported,
          };
          if (s.settings.defaultProvider === provider) {
            settingsPatch.defaultModelParams = supported;
          }
        }
        if (s.settings.defaultProvider === provider) {
          settingsPatch.defaultModel = nextModel;
        }
      }
      return {
        settings: { ...s.settings, ...settingsPatch },
        sessions: sessionId
          ? s.sessions.map((row) =>
              row.id === sessionId
                ? { ...row, model: nextModel, modelParams: supported }
                : row,
            )
          : s.sessions,
        activeSession:
          sessionId && s.activeSession?.id === sessionId
            ? { ...s.activeSession, model: nextModel, modelParams: supported }
            : s.activeSession,
      };
    });

    if (!agentProvider) return targetParams;

    const rollbackModelSelection = () => {
      setModel(prevModel);
      setModelParamValues(prevParams);
      useAppStore.setState((s) => ({
        settings: prevSettings,
        sessions: sessionId
          ? s.sessions.map((row) =>
              row.id === sessionId
                ? { ...row, model: prevModel, modelParams: prevParams }
                : row,
            )
          : s.sessions,
        activeSession:
          sessionId && s.activeSession?.id === sessionId
            ? { ...s.activeSession, model: prevModel, modelParams: prevParams }
            : s.activeSession,
      }));
    };

    if (sessionId) {
      try {
        const res = await api.setSessionModel(sessionId, nextModel, supported);
        if (!res.pending && res.appliedLive === false) {
          // The agent rejected the pick and kept its own model. Show reality:
          // roll the optimistic chip state back to the model that still runs.
          rollbackModelSelection();
          useAppStore.setState({
            error:
              res.message ??
              t("models.pickRejected", {
                model: nextModel,
                actual: res.currentModel ?? "",
              }),
          });
          return targetParams;
        }
        // Prefer agent-refreshed params, but keep prior Effort if the payload is empty.
        const nextModelParams =
          res.modelParams && res.modelParams.length > 0 ? res.modelParams : targetParams;
        if (res.models?.length || (res.modelParams && res.modelParams.length > 0)) {
          rememberModelsCatalog({
            provider: agentProvider,
            models: res.models?.length ? res.models : models,
            modelParams: nextModelParams,
            // Never keep prior Cursor modes when the agent returns an empty list (OMP).
            modes: res.modes ?? [],
            currentModel: res.currentModel ?? nextModel,
            at: Date.now(),
          });
          setModelParamValues((prev) => migrateModelParamValues(prev, nextModelParams));
          if (explicitParams && Object.keys(supported).length > 0) {
            // The agent confirmed the pick — persist it for this model so a
            // later switch back restores exactly this effort.
            const cur = useAppStore.getState().settings;
            void api
              .updateSettings({
                modelParamsByProviderModel: {
                  ...cur.modelParamsByProviderModel,
                  [agentProvider]: {
                    ...cur.modelParamsByProviderModel?.[agentProvider],
                    [nextModel]: supported,
                  },
                },
              })
              .catch(() => {});
          }
          return nextModelParams;
        }
      } catch (err) {
        rollbackModelSelection();
        useAppStore.setState({
          error: err instanceof Error ? err.message : String(err),
        });
      }
    } else {
      try {
        const cur = useAppStore.getState().settings;
        await saveSettings({
          defaultModelByProvider: {
            ...cur.defaultModelByProvider,
            [agentProvider]: nextModel,
          },
          recentModelsByProvider: {
            ...cur.recentModelsByProvider,
            [agentProvider]: pushRecentModel(cur.recentModelsByProvider?.[agentProvider], nextModel),
          },
          ...(explicitParams
            ? {
                modelParamsByProviderModel: {
                  ...cur.modelParamsByProviderModel,
                  [agentProvider]: {
                    ...cur.modelParamsByProviderModel?.[agentProvider],
                    [nextModel]: supported,
                  },
                },
              }
            : {}),
          ...(Object.keys(supported).length > 0
            ? {
                defaultModelParamsByProvider: {
                  ...cur.defaultModelParamsByProvider,
                  [agentProvider]: supported,
                },
                ...(cur.defaultProvider === agentProvider
                  ? { defaultModelParams: supported }
                  : {}),
              }
            : {}),
          ...(cur.defaultProvider === agentProvider ? { defaultModel: nextModel } : {}),
        });
      } catch (err) {
        rollbackModelSelection();
        useAppStore.setState({
          error: err instanceof Error ? err.message : String(err),
        });
        return targetParams;
      }
      const cat = await ensureModels(agentProvider, { force: true });
      return cat?.modelParams ?? targetParams;
    }
    return targetParams;
  };

  const commitParams = useCallback((m: string, list: ModelParamDto[]) => {
    paramsCacheRef.current.set(m, list);
    setParamsByModel((prev) => (prev[m] === list ? prev : { ...prev, [m]: list }));
  }, []);

  const loadParamsForModel = useCallback(
    async (nextModel: string) => {
      const cached = paramsCacheRef.current.get(nextModel);
      if (cached?.length) {
        commitParams(nextModel, cached);
        if (nextModel === modelRef.current) {
          setStableParams((prev) => (modelParamListsEqual(prev, cached) ? prev : cached));
        }
        return;
      }
      if (!agentProvider) return;
      const pending = paramsInflightRef.current.get(nextModel);
      if (pending) {
        await pending;
        return;
      }
      const run = (async () => {
        setParamsLoadingFor((cur) => (cur === nextModel ? cur : nextModel));
        try {
          const res = await api.getModelParams(agentProvider, nextModel, {
            sessionId: activeSession?.id,
          });
          const committed = res.modelParams?.length ? res.modelParams : [];
          commitParams(nextModel, committed);
          if (committed.length && nextModel === modelRef.current) {
            setStableParams(committed);
            // Read the live catalog instead of closing over the render's arrays:
            // `catalog?.models ?? []` is a fresh array whenever no catalog matches
            // this chat's provider, so a dependency on it (and on `catalog?.modes`)
            // recreated this callback every render. The effect below then re-ran
            // forever — a params request per render, with the picker left unable
            // to label the model because its catalog stayed out of sync.
            const live = useAppStore.getState().modelsCatalog;
            const liveMatches = live?.provider === agentProvider;
            rememberModelsCatalog({
              provider: agentProvider,
              models: liveMatches ? live.models : [],
              modelParams: committed,
              modes: liveMatches ? (live.modes ?? []) : [],
              currentModel: nextModel,
              at: Date.now(),
            });
          }
          return committed;
        } finally {
          setParamsLoadingFor((cur) => (cur === nextModel ? null : cur));
        }
      })();
      paramsInflightRef.current.set(nextModel, run);
      try {
        return await run;
      } finally {
        paramsInflightRef.current.delete(nextModel);
      }
    },
    [activeSession?.id, agentProvider, commitParams],
  );

  useEffect(() => {
    if (!agentProvider || !model) return;
    void loadParamsForModel(model);
  }, [agentProvider, model, activeSession?.id, loadParamsForModel]);

  const onModelChange = async (value: string) => {
    // Effort is sequential: provider's last value is the base, an explicit
    // per-model pick wins. Never carry the *previous* model's raw values —
    // they often aren't valid for the new one and used to break the session.
    const schema = paramsByModel[value] ?? (value === model ? modelParams : []);
    const resolved = resolveParamsForModel(settings, agentProvider, value, schema);
    await applyModelSelection(value, resolved, schema.length ? schema : undefined);
    void loadParamsForModel(value);
  };

  const modeLabel = (value: string, fallback?: string) => {
    if (value === "agent") return t("modes.agent");
    if (value === "plan") return t("modes.plan");
    if (value === "ask") return t("modes.ask");
    return (fallback || value).trim() || value;
  };

  const onModeChange = async (nextMode: string) => {
    if (nextMode !== "agent" && nextMode !== "plan" && nextMode !== "ask") return;
    const mode = nextMode as AgentMode;
    if (mode === sessionMode) return;

    const sessionId = activeSession?.id ?? null;
    const prevMode = sessionMode;
    const prevSettingsMode = settings.defaultMode;

    // Show the new mode immediately — ACP sync can take seconds.
    useAppStore.setState((s) => ({
      settings: { ...s.settings, defaultMode: mode },
      sessions: sessionId
        ? s.sessions.map((row) => (row.id === sessionId ? { ...row, mode } : row))
        : s.sessions,
      activeSession:
        sessionId && s.activeSession?.id === sessionId
          ? { ...s.activeSession, mode }
          : s.activeSession,
    }));

    try {
      if (sessionId) {
        const res = await api.setSessionMode(sessionId, mode);
        if (res.session) {
          useAppStore.setState((s) => ({
            settings: { ...s.settings, defaultMode: mode },
            sessions: s.sessions.map((row) => (row.id === res.session!.id ? res.session! : row)),
            activeSession:
              s.activeSession?.id === res.session!.id
                ? { ...s.activeSession, ...res.session!, mode: res.session!.mode ?? mode }
                : s.activeSession,
          }));
        }
      } else {
        await saveSettings({ defaultMode: mode });
      }
    } catch (err) {
      useAppStore.setState((s) => ({
        error: err instanceof Error ? err.message : String(err),
        settings: { ...s.settings, defaultMode: prevSettingsMode },
        sessions: sessionId
          ? s.sessions.map((row) => (row.id === sessionId ? { ...row, mode: prevMode } : row))
          : s.sessions,
        activeSession:
          sessionId && s.activeSession?.id === sessionId
            ? { ...s.activeSession, mode: prevMode }
            : s.activeSession,
      }));
    }
  };

  const onParamsChange = async (target: string, next: Record<string, string>) => {
    // The ⋯ flyout belongs to `target`'s row: apply against target's own schema
    // and switch the session to it, so the pick actually reaches the agent.
    const schema = target === model ? modelParams : (paramsByModel[target] ?? modelParams);
    const fresh = await applyModelSelection(target, next, schema, true);
    if (fresh?.length) {
      commitParams(target, fresh);
      if (target === modelRef.current) {
        setStableParams(fresh);
      }
    }
  };

  const focusComposer = () => {
    if (!shouldAutoFocusComposer()) return;
    if (useAppStore.getState().consoleOpen) return;
    const el = textareaRef.current;
    if (!el) return;
    if (document.activeElement !== el) {
      el.focus({ preventScroll: true });
      const len = el.value.length;
      try {
        el.setSelectionRange(len, len);
      } catch {
        // ignore
      }
    }
    // Don't syncComposerSize here during stream — height thrash makes the thread jump.
  };

  useEffect(() => {
    if (!consoleOpen) return;
    keepComposerFocus.current = false;
    textareaRef.current?.blur();
  }, [consoleOpen]);

  useEffect(() => {
    const el = textareaRef.current;
    if (el) syncComposerSize(el);
  }, [text]);

  useEffect(() => {
    if (turnBusy) {
      // Keep focus if the user is typing, but never yank the caret into the
      // input just because a stream started (queued turns chain streams and
      // would otherwise flash a blinking cursor on every new reply).
      keepComposerFocus.current = shouldAutoFocusComposer();
      return;
    }
    const t = window.setTimeout(() => {
      keepComposerFocus.current = false;
    }, 300);
    return () => window.clearTimeout(t);
  }, [turnBusy]);

  const messageCount = activeSession?.messages.length ?? 0;

  const emptyReady = Boolean(activeSession) && isEmptyChat && !restoring && !isShellSessionActive;
  const restoringEmpty = Boolean(activeSession) && !renderSkeleton && isEmptyChat && restoring;
  // The chat row exists (optimistic) but the agent runtime is still coming up:
  // keep the empty-chat layout and say so instead of looking like a ready chat.
  // An offline/disabled harness never warms up, so it keeps its own messaging.
  const initializingEmpty =
    Boolean(activeSession) &&
    !renderSkeleton &&
    isEmptyChat &&
    initializing &&
    !isShellSessionActive &&
    !agentUnavailable &&
    !agentMissing;
  // Loading windows (skeleton, session creation, boot) keep the composer out
  // of the layout so an empty chat's input never renders at the bottom and
  // then jumps to center — it appears in its final position once ready. The
  // first-run welcome state (no sessions at all) keeps its composer.
  const composerHeld =
    renderSkeleton || (!activeSession && (sessionLoading || loading || hasSessions));
  const showThreadSkeleton = composerHeld;

  // A chat opened from another route (the board) mounts this page while the
  // composer is held — rendered but `display: none`. The [text] sync above then
  // measures a zero-width box, so a long draft stays on one scrolling line.
  // Measure again once the composer is actually laid out.
  useEffect(() => {
    if (composerHeld) return;
    const frame = requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) syncComposerSize(el);
    });
    return () => cancelAnimationFrame(frame);
  }, [composerHeld]);
  // Messages another chat put in this chat's server queue (`chat_send` into a
  // busy chat) are transcript rows already, but the reader sees them in the
  // composer's queue bar until their own turn takes the runtime.
  const queuedIds = useMemo(
    () => new Set(activeSession?.queuedMessageIds ?? []),
    [activeSession?.queuedMessageIds],
  );
  // What the queue bar names: the sender and the text, in the order the turns
  // will run.
  const queuedRows = useMemo(() => {
    const msgs = activeSession?.messages ?? [];
    const byId = new Map(msgs.map((m) => [m.id, m] as const));
    return (activeSession?.queuedMessageIds ?? []).flatMap((id) => {
      const m = byId.get(id);
      if (!m) return [];
      const text = messagePlainText(m);
      // A harness note waiting its turn — a stage chat finished, a background
      // job settled — is not a request the reader queued: it sat in the bar as
      // their own line under a pending question card, while the transcript
      // draws it as its own card once it wakes the chat.
      if (
        m.role === "user" &&
        (parseChatDoneNote(text) || parseChatQuestionNote(text) || parseBackgroundJobNote(text))
      )
        return [];
      const origin = m.origin ?? "human";
      return [{ id: m.id, text, label: origin === "human" ? "" : originLabel(origin) }];
    });
  }, [activeSession?.messages, activeSession?.queuedMessageIds]);

  // Each user message starts a new turn segment (one request + its replies) —
  // with multitask on, segments get distinct cards so concurrent requests
  // read as separate workspaces instead of one interleaved feed.
  const segments = useMemo(() => {
    // A line still waiting in the queue is not part of the transcript yet:
    // leaving it out keeps the running assistant the last row of the feed —
    // which is what marks the turn live (chat dcb9db8d read as finished).
    const msgs = (activeSession?.messages ?? []).filter((m) => !queuedIds.has(m.id));
    const out: MessageDto[][] = [];
    let current: MessageDto[] = [];
    for (const m of msgs) {
      if (m.role === "user" && current.length > 0) {
        out.push(current);
        current = [];
      }
      current.push(m);
    }
    if (current.length > 0) out.push(current);
    return out;
  }, [activeSession?.messages, queuedIds]);

  // A settled background job reaches the chat as a prompt (the agent has to be
  // woken with it), so on the wire it is a user message of its own. The reader
  // does not read it as their own turn: it belongs to the work that produced it
  // and to the answers that follow, so it is folded into the assistant turn
  // above it as one more step row instead of standing as a block of its own.
  const foldedNotes = useMemo(() => {
    const into = new Map<string, MessagePartDto[]>();
    const hidden = new Set<string>();
    let host: MessageDto | null = null;
    // The host survives a segment boundary: a note opens a segment of its own
    // (it is a user message), and it is the turn *before* it that carries it.
    for (const segment of segments) {
      for (const m of segment) {
        if (m.role === "assistant") {
          // Only a turn that is actually drawn can carry a note into view.
          host = hasRenderableAssistantContent(m.parts) ? m : null;
          continue;
        }
        if (m.role !== "user") continue;
        const text = messagePlainText(m);
        if (!isBackgroundJobNote(text)) {
          host = null;
          continue;
        }
        if (!host) continue;
        const rows = into.get(host.id) ?? [];
        const lastOrder = [...host.parts, ...rows].reduce(
          (max, p) => Math.max(max, p.order ?? 0),
          0,
        );
        rows.push({
          id: `note:${m.id}`,
          messageId: host.id,
          type: "note",
          order: lastOrder + 1,
          payload: { text },
          createdAt: m.createdAt,
        });
        into.set(host.id, rows);
        hidden.add(m.id);
      }
    }
    return { into, hidden };
  }, [segments]);

  /** The last row the feed actually draws (a folded note rides inside the turn
   *  above it): the live turn is marked on it, never on a hidden row. */
  const lastMessageId = useMemo(() => {
    const last = segments.at(-1);
    if (!last) return undefined;
    for (let i = last.length - 1; i >= 0; i -= 1) {
      const m = last[i]!;
      if (!foldedNotes.hidden.has(m.id)) return m.id;
    }
    return undefined;
  }, [segments, foldedNotes]);

  // ── Message virtualization ────────────────────────────────────────────────
  // Beyond a threshold the flat message feed is windowed with
  // @tanstack/react-virtual; small feeds keep the plain render untouched.
  const messageRows = useMemo(
    () =>
      segments.flatMap((segment, segIndex) =>
        segment
          .filter((m) => {
            // Folded into the turn above it — see `foldedNotes`.
            if (foldedNotes.hidden.has(m.id)) return false;
            // A settings notice IS its own notice part: one stored without it
            // would render as an empty row.
            if (m.role === "system") return m.parts.some((p) => p.type === "notice");
            return (
              m.role !== "assistant" ||
              hasRenderableAssistantContent(m.parts) ||
              m.id === lastMessageId
            );
          })
          .map((msg, idx) => ({
            msg,
            segStart: idx === 0,
            showDivider:
              settings.multitask && inflight >= 2 && segIndex === segments.length - 1 && idx === 0,
          })),
      ),
    [segments, foldedNotes, settings.multitask, inflight, lastMessageId],
  );
  // Prompt rail: the user's prompts as an ordered column beside the thread.
  const promptRailItems = useMemo(
    () => buildPromptRailItems(messageRows.map((r) => r.msg)),
    [messageRows],
  );
  /** Top of the thread the rail may not use: the split button's corner. */
  const splitFabInset = useSplitFabShown() ? SPLIT_FAB_RAIL_INSET_PX : 0;
  // Window sooner than the tree: reply messages can be huge (long texts, many
  // tool parts), so a session with a few dozen messages is already expensive.
  // Trigger on message count OR estimated total height (~px, from the same
  // heuristic the virtualizer seeds unmeasured rows with).
  const CHAT_VIRT_MIN_MESSAGES = 25;
  const CHAT_VIRT_MAX_ESTIMATED_PX = 8000;
  const chatVirtual =
    messageRows.length > CHAT_VIRT_MIN_MESSAGES ||
    messageRows.reduce((acc, r) => acc + estimateMessageRowHeight(r.msg), 0) >
      CHAT_VIRT_MAX_ESTIMATED_PX;
  const chatVirtualizer = useVirtualizer({
    count: chatVirtual ? messageRows.length : 0,
    getScrollElement: () => threadRef.current,
    estimateSize: (index) => estimateMessageRowHeight(messageRows[index]?.msg),
    overscan: 6,
    // Glue the viewport to the true bottom: when near the end, any measured
    // height delta (estimate→actual, streaming growth) shifts the scroll by
    // exactly that delta, so the landing converges to the real bottom even
    // when the last reply measures far taller than its estimate.
    anchorTo: "end",
    // New messages while at the end auto-scroll to the bottom.
    followOnAppend: true,
  });

  // Scroll to + highlight the focused message once its session has rendered.
  useEffect(() => {
    if (!focusMessageId) return;
    const paneSessionId = bind?.sessionId ?? storeActiveSessionId;
    if (paneSessionId && storeActiveSessionId && paneSessionId !== storeActiveSessionId) return;
    if (sessionLoading || showSkeleton) return;

    const idx = messageRows.findIndex((r) => r.msg.id === focusMessageId);
    if (idx < 0) return;

    if (focusScrollKeyRef.current !== focusMessageId) {
      focusScrollKeyRef.current = focusMessageId;
      focusScrollTriesRef.current = 0;
    }

    if (chatVirtual) {
      chatVirtualizer.scrollToIndex(idx, { align: "center" });
    }

    let cancelled = false;
    const tryFocus = () => {
      if (cancelled) return;
      focusScrollTriesRef.current += 1;
      // Scoped to the thread: the prompt rail tags its pills with the same id,
      // and a message outside the virtualiser's window is simply not in the DOM
      // yet — a document-wide lookup would find the pill and scroll nothing.
      const el = threadRef.current?.querySelector(
        `[data-message-id="${CSS.escape(focusMessageId)}"]`,
      );
      if (el) {
        // One highlight at a time. Jumps from the prompt rail land back to
        // back, and the previous target stays lit for its own 2.4s — two lit
        // messages read as "the click went to the neighbour".
        for (const lit of document.querySelectorAll(`.${styles.msgFocus}`)) {
          lit.classList.remove(styles.msgFocus);
        }
        el.scrollIntoView({ block: "center", behavior: "smooth" });
        el.classList.add(styles.msgFocus);
        window.setTimeout(() => el.classList.remove(styles.msgFocus), 2400);
        setFocusMessageId(null);
        focusScrollKeyRef.current = null;
        return;
      }
      if (focusScrollTriesRef.current >= 40) {
        setFocusMessageId(null);
        focusScrollKeyRef.current = null;
        return;
      }
      window.setTimeout(tryFocus, 120);
    };

    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(tryFocus);
    });

    return () => {
      cancelled = true;
    };
  }, [
    focusMessageId,
    setFocusMessageId,
    messageRows,
    chatVirtual,
    chatVirtualizer,
    sessionLoading,
    showSkeleton,
    storeActiveSessionId,
    bind?.sessionId,
  ]);

  const renderArticle = (msg: MessageDto, isLiveAssistant: boolean) => {
    if (msg.role === "assistant" && !hasRenderableAssistantContent(msg.parts) && !isLiveAssistant) {
      return null;
    }
    if (msg.role === "system" && !msg.parts.some((p) => p.type === "notice")) return null;
    return (
      <MessageArticle
        key={msg.id}
        msg={msg}
        noteParts={foldedNotes.into.get(msg.id)}
        isLiveAssistant={isLiveAssistant}
        // The plan card parks the turn (see `planPending`): the last answer is
        // drawn in its finished form, with the card right under it.
        turnActive={isLiveAssistant && !planPending}
        stepsStreaming={isLiveAssistant ? stepsStreaming : false}
        onEditUser={(messageId, value) => {
          setEditingMessageId(messageId);
          setText(value);
          // The message's own files come back with its text, shown so the
          // reader sees what the bubble carries while rewriting it. They are
          // this message's, not a draft's: nothing is staged, nothing is sent
          // (see `sendPrompt` below) and nothing can be dropped here — the edit
          // rewrites words, and the files stay on the message.
          setPendingFiles(
            msg.parts.flatMap((part) => {
              if (part.type !== "file") return [];
              const name = String(part.payload.name ?? "").trim();
              const fileId = String(part.payload.fileId ?? "").trim();
              if (!name) return [];
              return [
                {
                  id: nextComposerAttachmentId(),
                  name,
                  path: null,
                  link: composerAttachmentText(name),
                  size: Number(part.payload.size ?? 0),
                  status: "ready" as const,
                  // A file already on the server needs no object URL: the
                  // session's own route is what both the picture's preview and
                  // the viewer read.
                  previewUrl:
                    fileId && isImageFile(name)
                      ? `/api/sessions/${encodeURIComponent(msg.sessionId)}/attachments/${encodeURIComponent(fileId)}?inline=1`
                      : undefined,
                  viewUrl: fileId
                    ? `/api/sessions/${encodeURIComponent(msg.sessionId)}/attachments/${encodeURIComponent(fileId)}?inline=1`
                    : undefined,
                },
              ];
            }),
          );
          window.requestAnimationFrame(() => {
            const el = textareaRef.current;
            if (!el) return;
            el.focus();
            syncComposerSize(el);
            const end = value.length;
            el.setSelectionRange(end, end);
          });
        }}
        onRegenerate={() => regenerate(msg)}
        activeSession={activeSession}
        autoExpandSteps={autoExpandSteps}
        stepsGlobalTick={stepsGlobalTick}
        keepComposerFocus={keepComposerFocus}
        textareaRef={textareaRef}
        onSlashCommandClick={insertComposerSlashCommand}
      />
    );
  };

  const renderMessageRow = (row: (typeof messageRows)[number]) => (
    <Fragment key={row.msg.id}>
      {row.showDivider ? (
        <div className={styles.turnDivider} aria-hidden>
          <span className={styles.turnDividerLabel}>
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none">
              <path
                d="M13 2 4.5 13.5H11L9.5 22 19 10h-6.5L13 2Z"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinejoin="round"
              />
            </svg>
            {t("chat.parallelTurn")}
          </span>
        </div>
      ) : null}
      {renderArticle(
        row.msg,
        turnBusy && row.msg.role === "assistant" && row.msg.id === lastMessageId,
      )}
    </Fragment>
  );
  const activeSessionId = activeSession?.id ?? null;
  const streamDigest = useMemo(() => {
    if (!activeSession?.messages.length) return `${activeSession?.status ?? ""}`;
    let parts = 0;
    let chars = 0;
    for (const m of activeSession.messages) {
      parts += m.parts.length;
      for (const p of m.parts) {
        const text = p.payload?.text;
        if (typeof text === "string") chars += text.length;
        const message = p.payload?.message;
        if (typeof message === "string") chars += message.length;
      }
    }
    return `${parts}:${chars}:${activeSession.status}`;
  }, [activeSession?.messages, activeSession?.status]);
  // Context chip renders ACP-reported usage only: no estimate fallback, and no
  // chip at all until the harness has reported `usedTokens` for this session.
  const contextDisplay = useMemo(() => {
    const acp = activeSession?.usage ?? null;
    const used = acp?.usedTokens;
    if (used == null) return null;
    const win = acp?.contextWindow;
    const cost = acp?.cost;
    const cached = acp?.cachedInputTokens;
    // Harnesses may report a real `used` with window 0 — that is "unknown", not a
    // 0-token window, so the window clause is dropped instead of printing a zero.
    const windowKnown = win != null && win > 0;
    const percent = windowKnown ? Math.round((used / win) * 100) : null;
    const usageLabel = windowKnown
      ? `${formatCompact(used)} / ${formatCompact(win)}`
      : formatCompact(used);
    const label =
      settings.chatChipOptions.context.format === "percent" && percent != null
        ? `${percent}%`
        : usageLabel;
    const title = [
      windowKnown
        ? t("chat.contextAcpTooltip", {
            used: used.toLocaleString(),
            window: win.toLocaleString(),
          })
        : t("chat.contextAcpTooltipNoWindow", { used: used.toLocaleString() }),
      cost != null
        ? t("chat.contextAcpCost", {
            cost: cost.toLocaleString(undefined, { maximumFractionDigits: 4 }),
          })
        : null,
      cached != null && cached > 0
        ? t("chat.contextAcpCached", { tokens: cached.toLocaleString() })
        : null,
    ]
      .filter((part): part is string => part != null)
      .join(" · ");
    // The rows the click opens: the spend the label cannot carry. Total is the
    // whole bill of the pass — cached + uncached input plus output — and cache
    // percent is the cached share of the input it comes from.
    const input = acp?.inputTokens ?? null;
    const output = acp?.outputTokens ?? null;
    const cacheTokens = cached ?? null;
    const uncached = input != null && cacheTokens != null ? Math.max(0, input - cacheTokens) : null;
    const total = input != null && output != null ? input + output : null;
    // Tenths of a percent: a rounded integer turns 98.9 into a flat 99 and hides
    // the drift the reader is watching for.
    const cachePercent =
      input != null && input > 0 && cacheTokens != null
        ? Math.round((cacheTokens / input) * 1000) / 10
        : null;
    // A field the harness never sent reads "—": a confident 0 would be a lie.
    const num = (value: number | null) => (value == null ? "—" : value.toLocaleString());
    // Compaction is a fact of THIS chat: how many passes have run, and what
    // their digests cost in output tokens.
    let compactions = 0;
    let digestTokens: number | null = null;
    for (const message of activeSession?.messages ?? []) {
      for (const part of message.parts) {
        if (part.type !== "compaction") continue;
        compactions += 1;
        const reported = part.payload.summaryOutputTokens;
        const value = typeof reported === "number" && Number.isFinite(reported) ? reported : null;
        if (value != null) digestTokens = (digestTokens ?? 0) + value;
      }
    }
    const rows = [
      // The two figures the chip itself quotes, spelled out: the window, and
      // what fills it right now.
      {
        id: "window",
        label: t("chat.contextTokensWindow"),
        // Same "0 = unknown" rule as the label: a windowless harness reads "—".
        value: windowKnown ? win.toLocaleString() : "—",
      },
      { id: "used", label: t("chat.contextTokensUsed"), value: used.toLocaleString() },
      {
        id: "cache",
        label: t("chat.contextTokensCache"),
        value:
          cachePercent == null
            ? "—"
            : `${cachePercent.toLocaleString(undefined, {
                minimumFractionDigits: 1,
                maximumFractionDigits: 1,
              })}%`,
      },
      { id: "total", label: t("chat.contextTokensTotal"), value: num(total) },
      { id: "cached", label: t("chat.contextTokensCached"), value: num(cacheTokens) },
      { id: "uncached", label: t("chat.contextTokensUncached"), value: num(uncached) },
      { id: "output", label: t("chat.contextTokensOutput"), value: num(output) },
      {
        id: "cost",
        label: t("chat.contextTokensCost"),
        // Same figure and rounding the chip's tooltip already quotes: the money
        // the harness itself reports, never a price list of our own.
        value:
          cost == null
            ? "—"
            : cost.toLocaleString(undefined, { maximumFractionDigits: 4 }),
      },
      ...(compactions > 0
        ? [
            {
              id: "compactions",
              label: t("chat.contextTokensCompactions"),
              value: compactions.toLocaleString(),
            },
            { id: "digest", label: t("chat.contextTokensDigest"), value: num(digestTokens) },
          ]
        : []),
    ];
    // Behind the panel's "Advanced" switch: the split of the uncached input that
    // says whether the bill is our fault. A provider's own miss is a request
    // whose head went out unchanged and was billed in full anyway — the same
    // bytes it served from cache a minute earlier (see the agent's `onHead`).
    const coldMisses = acp?.coldMisses;
    const coldTokens = acp?.coldMissTokens;
    const movedHead =
      uncached != null && coldTokens != null ? Math.max(0, uncached - coldTokens) : null;
    const advancedRows = [
      {
        id: "provider-cold",
        label: t("chat.contextTokensColdMisses"),
        value: num(coldMisses ?? null),
      },
      {
        id: "provider-cold-tokens",
        label: t("chat.contextTokensColdMissTokens"),
        value: num(coldTokens ?? null),
      },
      {
        id: "moved-head",
        label: t("chat.contextTokensMovedHead"),
        value: num(movedHead),
      },
    ];
    return { label, title, rows, advancedRows };
  }, [activeSession?.usage, activeSession?.messages, settings.chatChipOptions.context.format, t]);

  const prevSessionIdRef = useRef<string | null>(null);
  const stickToBottomRef = useRef(true);
  const suppressScrollWatchRef = useRef(false);
  /** Last observed scrollTop, for telling a reader's upward drag from growth. */
  const lastScrollTopRef = useRef(0);
  /**
   * Until this timestamp a scroll landing at the bottom is the pin's own echo,
   * not the reader arriving there — see `threadScrollRearmsBottom`.
   */
  const stickEchoUntilRef = useRef(0);
  /** Pin to bottom across skeleton → first paint of an unloaded chat. */
  const pendingBottomPinRef = useRef(false);
  /**
   * The timer that ends `pendingBottomPinRef`. It lives in a ref because the
   * pin's layout effect re-runs on every streamed chunk (the digest is a
   * dependency), and a timer cancelled by each run never fires at all: the pin
   * stayed latched for the whole turn and every token yanked the viewport back
   * down, so a chat opened while its answer was streaming could not be scrolled
   * up at all.
   */
  const pinSettleTimerRef = useRef(0);
  const [scrolledAway, setScrolledAway] = useState(false);
  /** The prompt the rail brackets its column on. While the end of the thread is
   *  on screen (`!scrolledAway`, the same flag that keeps the "jump to latest"
   *  button away) it is the last prompt: a chat whose end the reader already
   *  sees must not have the rail promising prompts below its column. The
   *  reading line can lag there — a tall answer under the last prompt leaves it
   *  far above the line, and a measured id is one more thing that can be stale. */
  const railActiveId = scrolledAway
    ? activePromptId
    : (promptRailItems[promptRailItems.length - 1]?.id ?? activePromptId);
  const scrollRafRef = useRef(0);
  const threadInnerRef = useRef<HTMLDivElement>(null);

  /**
   * Counts the reader taking the thread away. A pin carries the count it was
   * made with, because its second half lands a frame later: the stream writes a
   * token, the reader's wheel arrives inside that same frame, and the frame's
   * follow-up used to scroll back down and re-arm the pin over the reader's
   * intent. With a thinking model writing every few milliseconds there is
   * almost always such a pin in flight, so a reader scrolling up to re-read a
   * reasoning block was dragged back to the bottom on nearly every attempt.
   */
  const readerTakeoversRef = useRef(0);

  /** The thread follows again — which also ends the reader's takeover, so the
   *  follower's growth tolerance belongs to them once more. */
  const armStick = () => {
    readerTakeoversRef.current = 0;
    stickToBottomRef.current = true;
  };

  /**
   * The reader taking the thread away, latched on the intent rather than on the
   * scroll it causes: the wheel is reported first, so the pin yields before the
   * next token's growth can pull the viewport back down. Every step of the drag
   * latches it again, which is what keeps the window open the whole way.
   */
  const releaseStickToBottom = () => {
    readerTakeoversRef.current += 1;
    stickToBottomRef.current = false;
    stickEchoUntilRef.current = Date.now() + STICK_ECHO_MS;
  };

  const scrollThreadToEnd = () => {
    const thread = threadRef.current;
    if (!thread) return;
    // Putting the thread back at the end ends the reader's takeover: from here
    // the follower's own tolerance applies again, or a chunk that outran this
    // scroll would silently stop the thread from following.
    armStick();
    // Counted from here, so a wheel that lands in this pin's own frame makes its
    // second half stale.
    const takeovers = readerTakeoversRef.current;
    suppressScrollWatchRef.current = true;
    setScrolledAway(false);
    thread.scrollTop = thread.scrollHeight;
    window.requestAnimationFrame(() => {
      const node = threadRef.current;
      // The reader took the thread after this pin was made: it is stale, and
      // neither scrolling nor re-arming it is theirs to lose.
      if (readerTakeoversRef.current !== takeovers) {
        suppressScrollWatchRef.current = false;
        return;
      }
      if (node) node.scrollTop = node.scrollHeight;
      suppressScrollWatchRef.current = false;
      armStick();
    });
  };

  // Which prompt's turn the reader is in: the last rail prompt whose message
  // starts above the reading line (ACTIVE_PROMPT_LINE). That line always falls
  // inside the virtualiser's window, which is why the DOM is enough here.
  const syncActivePrompt = () => {
    const thread = threadRef.current;
    const ids = railPromptIdsRef.current;
    if (!thread || ids.size === 0) {
      setActivePromptId(null);
      return;
    }
    // At the very end the reader is on the last prompt, whatever the viewport
    // shows: the answer to it can be shorter than the previous turn, leaving the
    // last prompt above the reading line and the pill above it lit instead.
    const hidden = thread.scrollHeight - thread.scrollTop - thread.clientHeight;
    if (hidden <= ACTIVE_PROMPT_BOTTOM_PX && lastPromptIdRef.current) {
      const last = lastPromptIdRef.current;
      setActivePromptId((prev) => (prev === last ? prev : last));
      return;
    }
    const line =
      thread.getBoundingClientRect().top + thread.clientHeight * ACTIVE_PROMPT_LINE;
    let first: string | null = null;
    let active: string | null = null;
    for (const el of thread.querySelectorAll<HTMLElement>("[data-message-id]")) {
      const id = el.dataset.messageId;
      if (!id || !ids.has(id)) continue;
      if (!first) first = id;
      if (el.getBoundingClientRect().top > line) break;
      active = id;
    }
    // Nothing above the line yet (the reader is at the very top): the prompt
    // on screen is the first one.
    const next = active ?? first;
    setActivePromptId((prev) => (prev === next ? prev : next));
  };

  const scheduleScrollToEnd = () => {
    if (!stickToBottomRef.current && !userJustSentRef.current && !pendingBottomPinRef.current) {
      return;
    }
    if (scrollRafRef.current) return;
    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = 0;
      if (stickToBottomRef.current || userJustSentRef.current || pendingBottomPinRef.current) {
        scrollThreadToEnd();
      }
    });
  };

  // The queue bar pushes the composer down and can cover the last messages —
  // jump to the very bottom whenever a new item is queued.
  const prevQueueLenRef = useRef(0);
  useEffect(() => {
    if (promptQueue.length > prevQueueLenRef.current) {
      scrollThreadToEnd();
    }
    prevQueueLenRef.current = promptQueue.length;
  }, [promptQueue.length]);

  useEffect(() => {
    const thread = threadRef.current;
    if (!thread) return;
    /** One reading of the scrollport, shared by both scroll questions. */
    const metrics = (prevScrollTop: number) => ({
      scrollTop: thread.scrollTop,
      prevScrollTop,
      scrollHeight: thread.scrollHeight,
      clientHeight: thread.clientHeight,
    });
    const onScroll = () => {
      const top = thread.scrollTop;
      const prevTop = lastScrollTopRef.current;
      lastScrollTopRef.current = top;
      syncActivePrompt();
      if (suppressScrollWatchRef.current) return;
      // While pinning a freshly opened chat, ignore intermediate layouts that
      // look like "scrolled away" (skeleton → content height jumps).
      if (pendingBottomPinRef.current) {
        stickToBottomRef.current = true;
        setScrolledAway(false);
        return;
      }
      const next = metrics(prevTop);
      if (scrollHandsThreadToReader(next)) {
        // Not only the wheel: a slow drag delivers a long run of these, and each
        // one has to re-arm the window, or the growth gets the pin back in the
        // middle of the drag and pulls the reader down with it.
        releaseStickToBottom();
      } else {
        if (
          threadScrollRearmsBottom(
            next,
            Date.now(),
            stickEchoUntilRef.current,
            readerTakeoversRef.current > 0,
          )
        ) {
          armStick();
        } else {
          stickToBottomRef.current = false;
        }
      }
      setScrolledAway(showsJumpToLatest(next));
    };
    /**
     * The wheel is the one input that reports the reader's intent before the
     * movement it makes, so the pin is read here: up hands the thread over at
     * once, down at the bottom takes it back. Without this the listener only
     * hears the echo of a wheel the pin already answered.
     */
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY > 0) {
        if (followsThreadBottom(metrics(thread.scrollTop))) {
          stickEchoUntilRef.current = 0;
          stickToBottomRef.current = true;
        }
        return;
      }
      if (e.deltaY < 0) releaseStickToBottom();
    };
    // Opening a block is the reader choosing what to read: stop following the
    // stream, or the growth re-pins to the bottom and the block's first line
    // scrolls out of view the moment it is expanded. The pill is not raised
    // here — the expansion itself decides how much ends up out of sight, and
    // the resize observer watching the thread reports that.
    const onPointerDown = (e: Event) => {
      const target = e.target as HTMLElement | null;
      const onBlockHeader = target?.closest(
        `.${styles.stepsToggle}, .${styles.partToggle}, .${styles.subagentToggle}`,
      );
      if (!onBlockHeader) return;
      releaseStickToBottom();
    };
    thread.addEventListener("scroll", onScroll, { passive: true });
    thread.addEventListener("pointerdown", onPointerDown);
    thread.addEventListener("wheel", onWheel, { passive: true });
    return () => {
      thread.removeEventListener("scroll", onScroll);
      thread.removeEventListener("pointerdown", onPointerDown);
      thread.removeEventListener("wheel", onWheel);
    };
  }, [storeActiveSessionId]);

  useEffect(() => {
    const inner = threadInnerRef.current;
    if (!inner || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (stickToBottomRef.current || userJustSentRef.current || pendingBottomPinRef.current) {
        scrollThreadToEnd();
        return;
      }
      // Detached from the stream, growth only changes how much of the thread is
      // out of sight: the pin stays where the reader left it, and the pill is
      // the one thing to re-read. Without this a long reply arriving below the
      // fold would never raise it — nothing scrolls, so no scroll event fires.
      const thread = threadRef.current;
      if (!thread) return;
      setScrolledAway(
        showsJumpToLatest({
          scrollTop: thread.scrollTop,
          prevScrollTop: thread.scrollTop,
          scrollHeight: thread.scrollHeight,
          clientHeight: thread.clientHeight,
        }),
      );
    });
    ro.observe(inner);
    return () => ro.disconnect();
  }, [storeActiveSessionId, renderSkeleton]);

  // Rail geometry: the thread's own box, so the pills stop where the composer
  // starts instead of running across it. The thread keeps its height while its
  // content scrolls, so a resize observer is the whole subscription.
  useEffect(() => {
    const thread = threadRef.current;
    if (!thread || typeof ResizeObserver === "undefined") return;
    const sync = () => {
      const next = { top: thread.offsetTop, height: thread.clientHeight };
      setThreadBox((prev) =>
        prev.top === next.top && prev.height === next.height ? prev : next,
      );
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(thread);
    return () => ro.disconnect();
  }, [storeActiveSessionId, isShellSessionActive, renderSkeleton]);

  // The rail's prompt list changed (chat opened, message arrived): re-read which
  // prompt the reader is in once the new rows have laid out.
  useEffect(() => {
    railPromptIdsRef.current = new Set(promptRailItems.map((item) => item.id));
    lastPromptIdRef.current = promptRailItems[promptRailItems.length - 1]?.id ?? null;
    const raf = window.requestAnimationFrame(syncActivePrompt);
    return () => window.cancelAnimationFrame(raf);
  }, [promptRailItems, storeActiveSessionId]);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current) window.cancelAnimationFrame(scrollRafRef.current);
      if (pinSettleTimerRef.current) window.clearTimeout(pinSettleTimerRef.current);
    };
  }, []);

  // Mark a bottom-pin whenever the store switches chats (often before detail arrives).
  useLayoutEffect(() => {
    if (storeActiveSessionId === prevSessionIdRef.current) return;
    prevSessionIdRef.current = storeActiveSessionId;
    stickToBottomRef.current = true;
    userJustSentRef.current = false;
    pendingBottomPinRef.current = Boolean(storeActiveSessionId);
    // A settle still running belongs to the chat that was just left.
    if (pinSettleTimerRef.current) window.clearTimeout(pinSettleTimerRef.current);
    pinSettleTimerRef.current = 0;
    if (!shouldAutoFocusComposer()) {
      pendingChatFocusRef.current = false;
      textareaRef.current?.blur();
    } else if (keepComposerFocus.current) {
      pendingChatFocusRef.current = false;
      focusComposer();
    } else if (bind && !bind.focused) {
      // Another pane's chat: the caret is that pane's business, not this one's.
      pendingChatFocusRef.current = false;
    } else {
      // The reader came here to write, so the caret belongs in the input — an
      // empty chat's centred composer and one with a history under it alike.
      pendingChatFocusRef.current = Boolean(storeActiveSessionId);
    }
  }, [storeActiveSessionId]);

  useEffect(() => {
    if (!pendingChatFocusRef.current) return;
    if (useAppStore.getState().consoleOpen) {
      pendingChatFocusRef.current = false;
      return;
    }
    if (!storeActiveSessionId) {
      pendingChatFocusRef.current = false;
      return;
    }
    // Wait for the input itself: the skeleton keeps the composer out of the
    // layout, and an empty chat's centred one is only ready a moment later.
    if (composerHeld) return;
    if (isEmptyChat && !emptyReady) return;
    pendingChatFocusRef.current = false;
    const id = storeActiveSessionId;
    const focus = () => {
      const state = useAppStore.getState();
      if (state.activeSessionId !== id) return;
      if (state.consoleOpen) return;
      // A card waiting for an answer (a permission, a question, a plan) owns the
      // keyboard: the caret would take the reader's next arrow or Enter with it.
      const parked = state.pendingQuestion ?? state.pendingPermission;
      if (parked && parked.sessionId === id) return;
      focusComposer();
    };
    const raf = window.requestAnimationFrame(focus);
    const t = window.setTimeout(focus, 0);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(t);
    };
  }, [emptyReady, composerHeld, storeActiveSessionId, isEmptyChat]);

  // Snap to bottom once the thread is actually painted (after skeleton), and
  // keep pinning through the first content/layout settles.
  useLayoutEffect(() => {
    if (!pendingBottomPinRef.current) return;
    if (renderSkeleton) return;
    if (!storeActiveSessionId) {
      pendingBottomPinRef.current = false;
      return;
    }
    if (isEmptyChat) {
      pendingBottomPinRef.current = false;
      return;
    }
    // Detail for another chat may still be on screen while the new id loads.
    if (activeSession && activeSession.id !== storeActiveSessionId) return;

    scrollThreadToEnd();
    const raf = window.requestAnimationFrame(() => scrollThreadToEnd());
    const t1 = window.setTimeout(() => scrollThreadToEnd(), 0);
    // Held across the re-runs this effect gets while the chat is streaming: the
    // pin has to end 120ms after the chat opened, not 120ms after its last token.
    if (!pinSettleTimerRef.current) {
      pinSettleTimerRef.current = window.setTimeout(() => {
        pinSettleTimerRef.current = 0;
        scrollThreadToEnd();
        pendingBottomPinRef.current = false;
      }, 120);
    }
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(t1);
    };
  }, [
    renderSkeleton,
    storeActiveSessionId,
    activeSessionId,
    messageCount,
    lastMessageId,
    streamDigest,
    isEmptyChat,
  ]);

  // Snap on send, stream tokens, and permission prompts.
  useLayoutEffect(() => {
    const thread = threadRef.current;
    if (!thread) return;
    if (pendingBottomPinRef.current) return;
    const scrollPromptId =
      pendingPermission?.requestId ??
      (pendingQuestion?.kind !== "ask_question" ? pendingQuestion?.requestId : null) ??
      null;
    if (userJustSentRef.current || scrollPromptId) {
      stickToBottomRef.current = true;
      userJustSentRef.current = false;
      scrollThreadToEnd();
      return;
    }
    // Follow while streaming — but only when the user is already at the
    // bottom; scrolled-away readers keep their place while thoughts grow.
    if (turnBusy) {
      if (stickToBottomRef.current) scrollThreadToEnd();
      return;
    }
    if (!stickToBottomRef.current) return;
    scheduleScrollToEnd();
  }, [
    lastMessageId,
    messageCount,
    streamDigest,
    turnBusy,
    pendingPermission?.requestId,
    pendingQuestion?.kind,
    pendingQuestion?.requestId,
  ]);

  useEffect(() => {
    const thread = threadRef.current;
    if (!thread) return;
    const onFocusIn = (e: FocusEvent) => {
      if (!shouldAutoFocusComposer() || !keepComposerFocus.current) return;
      const target = e.target as HTMLElement | null;
      if (!target || target === textareaRef.current) return;
      // Don't steal focus from permission / question actions or other controls in the thread.
      if (
        target.closest(
          "button, a, input, textarea, select, [role='button'], [role='option'], [role='menuitem'], [data-question-prompt]",
        )
      ) {
        return;
      }
      if (thread.contains(target)) {
        focusComposer();
      }
    };
    thread.addEventListener("focusin", onFocusIn);
    return () => thread.removeEventListener("focusin", onFocusIn);
  }, []);

  useEffect(() => {
    return () => {
      keepComposerFocus.current = false;
      textareaRef.current?.blur();
      for (const url of previewUrlsRef.current.values()) URL.revokeObjectURL(url);
      previewUrlsRef.current.clear();
    };
  }, []);

  const focusChatPane = useAppStore((s) => s.focusChatPane);
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    submitMessage(text);
  };

  const paneFocused = !bind || bind.focused;
  /**
   * A split pane the reader is not working in does not scroll: the wheel spends
   * far more time over the other half of the window than the reader means it to,
   * and a pane that moves under them is a pane they have to find their place in
   * again. One click anywhere in it focuses it, so nothing is out of reach.
   */
  const paneScrollLocked = Boolean(bind && bind.paneCount > 1 && !bind.focused);
  /**
   * The wheel is the only input that reaches a pane without focusing it, and it
   * reaches the scroll areas nested inside it too (a tall tool output has its own
   * `overflow: auto`) — `overflow: hidden` on the thread cannot stop those, so a
   * locked pane swallows the wheel outright.
   */
  useEffect(() => {
    const pane = pageRef.current;
    if (!paneScrollLocked || !pane) return;
    const onWheel = (e: WheelEvent) => {
      // Ctrl+wheel is the browser's page zoom, and the trackpad pinch that
      // reports itself the same way: that is the reader sizing the window, not
      // scrolling this pane.
      if (e.ctrlKey || e.metaKey) return;
      e.preventDefault();
    };
    pane.addEventListener("wheel", onWheel, { passive: false });
    return () => pane.removeEventListener("wheel", onWheel);
  }, [paneScrollLocked]);

  const activeRightPanel =
    planPanelOpen && activePlan
      ? "plan"
      : consoleOpen && !isShellSessionActive
        ? "console"
        : gitPanelOpen
          ? "git"
          : null;

  return (
    <div
      ref={pageRef}
      className={`${styles.page} ${
        activeRightPanel === "plan" ? styles.pageWithPlan : ""
      } ${activeRightPanel === "console" ? styles.pageWithConsole : ""} ${
        activeRightPanel === "git" ? styles.pageWithGit : ""
      } ${panelFillsChat ? styles.pagePanelFill : ""} ${bind && bind.paneCount > 1 ? styles.pageInSplit : ""}`}
      onPointerDown={() => {
        if (bind && !bind.focused) focusChatPane(bind.paneIndex);
      }}
      onDragOver={onPageDragOver}
      onDrop={onPageDrop}
    >
      <div className={`${styles.mainColumn}${emptyReady || restoringEmpty || initializingEmpty ? ` ${styles.mainColumnEmptyReady}` : ""}${isShellSessionActive ? ` ${styles.mainColumnShell}` : ""}`}>
      {isShellSessionActive && activeSession ? (
        <div className={styles.shellConsoleMain}>
          {!showThreadSkeleton ? (
            <ConsoleSidePanel
              sessionId={activeSession.id}
              open
              variant="inline"
              cwd={activeSession.cwd}
            />
          ) : (
            <div className={styles.threadSkeleton} role="status" aria-label={t("chat.loadingChat")}>
              <div className={styles.skeletonTurn}>
                <div className={styles.skeletonLine} style={{ "--w": "64%" } as CSSProperties} />
                <div className={styles.skeletonLine} style={{ "--w": "86%" } as CSSProperties} />
              </div>
            </div>
          )}
        </div>
      ) : (
      <>
      <div
        className={`${styles.thread}${paneScrollLocked ? ` ${styles.threadScrollLocked}` : ""}`}
        ref={threadRef}
      >
        {showThreadSkeleton ? (
          <div className={styles.threadSkeleton} role="status" aria-label={t("chat.loadingChat")}>
            <div className={styles.skeletonTurn}>
              <div className={styles.skeletonLine} style={{ "--w": "64%" } as CSSProperties} />
              <div className={styles.skeletonLine} style={{ "--w": "86%" } as CSSProperties} />
              <div className={styles.skeletonLine} style={{ "--w": "48%" } as CSSProperties} />
            </div>
            <div className={`${styles.skeletonTurn} ${styles.skeletonTurnUser}`}>
              <div className={styles.skeletonBubble} style={{ "--w": "46%" } as CSSProperties} />
            </div>
            <div className={styles.skeletonTurn}>
              <div className={styles.skeletonLine} style={{ "--w": "58%" } as CSSProperties} />
              <div className={styles.skeletonLine} style={{ "--w": "74%" } as CSSProperties} />
            </div>
            <div className={`${styles.skeletonTurn} ${styles.skeletonTurnUser}`}>
              <div className={styles.skeletonBubble} style={{ "--w": "34%" } as CSSProperties} />
            </div>
            <div className={styles.skeletonTurn}>
              <div className={styles.skeletonLine} style={{ "--w": "70%" } as CSSProperties} />
              <div className={styles.skeletonLine} style={{ "--w": "52%" } as CSSProperties} />
            </div>
            <div className={`${styles.skeletonTurn} ${styles.skeletonTurnUser}`}>
              <div className={styles.skeletonBubble} style={{ "--w": "40%" } as CSSProperties} />
            </div>
            <div className={styles.skeletonTurn}>
              <div className={styles.skeletonLine} style={{ "--w": "60%" } as CSSProperties} />
              <div className={styles.skeletonLine} style={{ "--w": "80%" } as CSSProperties} />
            </div>
          </div>
        ) : (
        <div key={activeSession?.id ?? "empty"} className={styles.threadInner} ref={threadInnerRef}>

        {!activeSession && !sessionLoading && !loading && !hasSessions && (
          <div className={styles.empty}>
            <h1>
              <span>Acp</span>io
            </h1>
            <p>
              {t("chat.emptyDescription", {
                agents: harnessNamesForCopy(adapters, t("chat.emptyAgentsAny")),
              })}
            </p>
            {agentMissing ? <p>{t("common.noAgentsOnline")}</p> : null}
            <div className={styles.emptyActions}>
              {!agentMissing ? (
                <>
                  <button
                    type="button"
                    onClick={(e) => {
                      const rect = (e.currentTarget as HTMLButtonElement).getBoundingClientRect();
                      setFolderPicker({ x: rect.left, y: rect.bottom + 8 });
                    }}
                  >
                    {t("chat.newSession")}
                  </button>
                  <Link
                    className={styles.secondary}
                    to="/settings"
                    style={{ display: "inline-flex", alignItems: "center" }}
                  >
                    {t("common.settings")}
                  </Link>
                </>
              ) : null}
            </div>
          </div>
        )}

        {chatVirtual ? (
          <div
            style={{
              height: chatVirtualizer.getTotalSize(),
              position: "relative",
              width: "100%",
              // Absolute children contribute no content height, so the flex
              // column would shrink this container and cap the scroll area.
              flexShrink: 0,
            }}
          >
            {chatVirtualizer.getVirtualItems().map((vi) => {
              const row = messageRows[vi.index];
              if (!row) return null;
              // Keep the tight user→assistant pairing the plain feed has
              // (.msg.user + .msg.assistant { margin-top: -7px }) — the pull-up
              // stays inside the previous row's padding zone.
              const tight =
                row.msg.role === "assistant" &&
                messageRows[vi.index - 1]?.msg.role === "user";
              return (
                <div
                  key={row.msg.id}
                  data-index={vi.index}
                  ref={chatVirtualizer.measureElement}
                  style={{
                    position: "absolute",
                    // Offset with `top`, never `transform: translateY()`: a
                    // transform here makes the browser resolve the sticky
                    // spoiler headers inside the row against the transformed
                    // box, which parks an opened header at the *bottom* of its
                    // own block — below the body it heads.
                    top: vi.start,
                    left: 0,
                    width: "100%",
                    paddingBottom: 12,
                  }}
                >
                  {tight ? (
                    <div style={{ marginTop: -7 }}>{renderMessageRow(row)}</div>
                  ) : (
                    renderMessageRow(row)
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <>
            {segments.map((segment, segIndex) => (
              <Fragment key={segment[0]?.id ?? `seg-${segIndex}`}>
                {settings.multitask && inflight >= 2 && segIndex === segments.length - 1 && (
                  <div className={styles.turnDivider} aria-hidden>
                    <span className={styles.turnDividerLabel}>
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none">
                        <path
                          d="M13 2 4.5 13.5H11L9.5 22 19 10h-6.5L13 2Z"
                          stroke="currentColor"
                          strokeWidth="1.9"
                          strokeLinejoin="round"
                        />
                      </svg>
                      {t("chat.parallelTurn")}
                    </span>
                  </div>
                )}
                <div className={styles.turnSegment}>
                  {segment.map((msg) => {
                    // Folded into the turn above it — see `foldedNotes`.
                    if (foldedNotes.hidden.has(msg.id)) return null;
                    const isLiveAssistant =
                      turnBusy && msg.role === "assistant" && msg.id === lastMessageId;
                    return renderArticle(msg, isLiveAssistant);
                  })}
                </div>
              </Fragment>
            ))}
          </>
        )}
        <div ref={messageEndRef} className={styles.threadEnd} aria-hidden />
        </div>
        )}
      </div>

      {(pendingPermission ||
        (pendingQuestion &&
          pendingQuestion.kind !== "ask_question" &&
          pendingQuestion.kind !== "context_drift")) &&
      (!pendingPermission || pendingPermission.sessionId === activeSession?.id) &&
      (!pendingQuestion || pendingQuestion.sessionId === activeSession?.id) ? (
        <div className={styles.inlinePromptDock}>
          <ChatInlinePrompt
            onAcceptPlan={
              planPending ? (pacing) => void approvePlan("pending", pacing) : undefined
            }
            onDismissPlan={planPending ? dismissPlanCard : undefined}
            onRejectPlan={planPending ? startPlanReject : undefined}
            rejectingPlan={planPending && planRejecting}
            onCancelReject={() => setPlanRejecting(false)}
            askPace={planHasFile}
            busy={planApproving}
          />
        </div>
      ) : null}

      {error && <div className={styles.banner}>{error}</div>}

      {!isShellSessionActive ? (
      <form
        className={`${styles.composer}${composerHeld ? ` ${styles.composerSkeleton}` : ""}${
          emptyReady || restoringEmpty || initializingEmpty ? ` ${styles.composerEmptyReady}` : ""
        }${fileDropActive ? ` ${styles.composerDropActive}` : ""}`}
        onSubmit={onSubmit}
        onDragOver={onComposerDragOver}
        onDragLeave={onComposerDragLeave}
        onDrop={onComposerDrop}
      >
        {scrolledAway && activeSession && !emptyReady && !restoringEmpty ? (
          <button
            type="button"
            className={styles.jumpLatest}
            // Act on the click, never on the press: the pill floats over the
            // bottom of the thread, right where a thumb rests, so a drag that
            // starts on it is the reader scrolling up — a press there pulled
            // the thread back to the bottom, and no swipe could get away from
            // it. A drag is not a click, so the pill stays out of the gesture.
            onClick={() => scrollThreadToEnd()}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
              <path
                d="M12 4v14m0 0 5-5m-5 5-5-5"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span className={styles.jumpLatestLabel}>{t("chat.jumpToLatest")}</span>
          </button>
        ) : null}
        <div className={styles.composerInner}>
          {restoringEmpty ? (
            <p className={styles.emptyReadyLead}>{t("chat.sessionRestoring")}</p>
          ) : initializingEmpty ? (
            <p className={styles.initializingLead} role="status">
              <span className={styles.initializingSpin} aria-hidden="true" />
              {t("chat.initializing")}
            </p>
          ) : emptyReady ? (
            <p className={styles.emptyReadyLead}>{t("chat.emptyReady")}</p>
          ) : null}
          {/* The queue rides with the composer, not above it: an empty chat
              centres its input in the whole pane, and a bar left outside that
              block would pin itself to the top of the screen instead of the
              line the requests are waiting for. */}
          {(promptQueue.length > 0 || queuedRows.length > 0) && (
            <PromptQueueBar
              items={promptQueue}
              incoming={queuedRows}
              onEdit={beginQueueEdit}
              editingId={editingQueueId}
              onDeliverIncoming={(id) => {
                if (composerSessionId) void deliverServerQueuedPrompt(composerSessionId, id);
              }}
            />
          )}
          <div className={styles.composerStatusSlot} aria-live="polite">
            {editingMessageId && (
              <div className={styles.typingBar}>
                <span>{t("chat.editingMessage")}</span>
                <button
                  type="button"
                  className={styles.editCancel}
                  onClick={() => {
                    setEditingMessageId(null);
                    resetComposerHistory();
                    setText("");
                    // The chips belonged to the message, not to the draft.
                    setPendingFiles([]);
                    setComposerMultilineIfNeeded(false);
                  }}
                >
                  {t("common.cancel")}
                </button>
              </div>
            )}
            {!editingMessageId && editingQueueId && (
              <div className={styles.typingBar}>
                <span>{t("chat.editingQueued")}</span>
                <button
                  type="button"
                  className={styles.editCancel}
                  onClick={cancelQueueEdit}
                >
                  {t("common.cancel")}
                </button>
              </div>
            )}
            {!rewriting && agentOffline && (
              <div className={styles.typingBar}>{t("common.thisChatAgentOffline")}</div>
            )}
            {!rewriting && agentDisabled && (
              <div className={styles.typingBar}>{t("common.thisChatAgentDisabled")}</div>
            )}
            {!rewriting && agentMissing && (
              <div className={styles.typingBar}>{t("common.noAgentsOnline")}</div>
            )}
            {!rewriting &&
              !agentMissing &&
              !agentUnavailable &&
              !planPending &&
              activeSession?.status === "waiting" && (
                // The plan card above says what is waited for ("План готов к
                // подтверждению") and carries the buttons; a vague "Ожидание
                // ввода" right under it only asks the reader what input.
                <div className={styles.typingBar}>{t("common.waitingInput")}</div>
              )}
            {!rewriting &&
              !agentMissing &&
              !agentUnavailable &&
              !chatInitializing &&
              composerLocked &&
              !turnBusy && (
                <div className={styles.typingBar}>
                  <span className={styles.modelsLoaderSpin} aria-hidden />
                  <span>{t("common.loadingModels")}</span>
                </div>
              )}
          </div>
          {pasteOfferPending && (
            <div
              className={styles.pasteOffer}
              role="group"
              aria-label={t("chat.pasteAsFileTitle")}
              aria-live="polite"
            >
              <span className={styles.pasteOfferCopy}>
                <span className={styles.pasteOfferTitle}>{t("chat.pasteAsFileTitle")}</span>
                <span className={styles.pasteOfferHint}>{t("chat.pasteAsFileHint")}</span>
                {/* The field is shut until this is answered: the line says so
                    where the answer is, not in a tooltip. */}
                <span className={styles.pasteOfferAsk}>{t("chat.pasteAsFileHold")}</span>
              </span>
              <span className={styles.pasteOfferActions}>
                <button
                  ref={pasteOfferAnswerRef}
                  type="button"
                  className={styles.pasteOfferPrimary}
                  onClick={pasteOfferAsFile}
                >
                  {t("chat.pasteAsFile")}
                </button>
                <button
                  type="button"
                  className={styles.pasteOfferGhost}
                  onClick={pasteOfferAsText}
                >
                  {t("chat.pasteAsText")}
                </button>
              </span>
            </div>
          )}
          {(pendingFiles.length > 0 || attachError) && (
            <div className={styles.pendingFiles}>
              {attachError ? <span className={styles.attachError}>{attachError}</span> : null}
              {pendingFiles.map((f) => {
                const status =
                  f.status === "uploading"
                    ? t("chat.attachmentUploading")
                    : f.status === "error"
                      ? f.error ?? t("chat.attachmentUploadFailed")
                      : f.size > 0
                        ? formatBytes(f.size)
                        : "";
                return (
                  <span
                    key={f.id}
                    className={styles.pendingFileChip}
                    data-status={f.status}
                    // A file is worth a look before it goes: the whole chip is
                    // the way in, and the bytes are already here — a blob for a
                    // paste, the session's own route for a path picked on disk.
                    role={f.viewUrl ? "button" : undefined}
                    tabIndex={f.viewUrl ? 0 : undefined}
                    title={f.viewUrl ? t("chat.viewFile") : undefined}
                    onClick={() => {
                      if (f.viewUrl) setViewedChip({ name: f.name, url: f.viewUrl, size: f.size });
                    }}
                    onKeyDown={(e) => {
                      if (!f.viewUrl || (e.key !== "Enter" && e.key !== " ")) return;
                      e.preventDefault();
                      setViewedChip({ name: f.name, url: f.viewUrl, size: f.size });
                    }}
                    onContextMenu={(e) => {
                      // The link that names this file in the text is one press
                      // away — the same markdown link the composer writes.
                      e.preventDefault();
                      setChipMenu({ x: e.clientX, y: e.clientY, file: f });
                    }}
                  >
                    {f.previewUrl ? (
                      <img className={styles.pendingFileThumb} src={f.previewUrl} alt="" />
                    ) : (
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden>
                        <path
                          d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"
                          stroke="currentColor"
                          strokeWidth="1.7"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    )}
                    <span className={styles.pendingFileMeta}>
                      <span className={styles.pendingFileName}>{f.name}</span>
                      {status ? (
                        <span className={styles.pendingFileSize}>{status}</span>
                      ) : null}
                    </span>
                    {/* A chip an edit of a sent message shows is the
                        message's own file: it is there to be seen, not to be
                        taken away — that edit rewrites words, and the files
                        stay. A queued request's own chip is the row's file
                        too, so only the ones staged here can go. */}
                    {editingSent || f.locked ? null : (
                      <button
                        type="button"
                        className={styles.pendingFileRemove}
                        aria-label={t("chat.removeFile")}
                        title={t("chat.removeFile")}
                        onClick={(e) => {
                          // Dropping the file is not looking at it: the chip's own
                          // press must not open the viewer under this click.
                          e.stopPropagation();
                          removePendingFile(f);
                        }}
                      >
                        ×
                      </button>
                    )}
                  </span>
                );
              })}
            </div>
          )}
          {chipMenu
            ? createPortal(
                <div
                  ref={chipMenuRef}
                  className={styles.msgActionMenu}
                  style={chipMenuStyle ?? undefined}
                  role="menu"
                  aria-label={chipMenu.file.name}
                >
                  <MsgMenuItem
                    label={t("chat.copyAttachmentLink")}
                    onClick={() => {
                      copyAttachmentLink(chipMenu.file);
                      setChipMenu(null);
                    }}
                  >
                    <IconCopy />
                  </MsgMenuItem>
                </div>,
                document.body,
              )
            : null}
          {viewedChip
            ? createPortal(
                // A picture keeps its own viewer (zoom, rotate, gestures);
                // everything else opens where the git panel would draw it.
                isImageFile(viewedChip.name) ? (
                  <ImageViewer
                    pictures={[{ src: viewedChip.url, alt: viewedChip.name }]}
                    onClose={() => setViewedChip(null)}
                  />
                ) : (
                  <FileViewer file={viewedChip} onClose={() => setViewedChip(null)} />
                ),
                document.body,
              )
            : null}
          {composerMenu
            ? createPortal(
                <div
                  ref={composerMenuRef}
                  className={styles.msgActionMenu}
                  style={composerMenuStyle ?? undefined}
                  role="menu"
                  aria-label={t("chat.composerMenu")}
                >
                  {COMPOSER_MODES.map((mode) => (
                    <MsgMenuItem
                      key={mode}
                      label={t(COMPOSER_MODE_LABEL_KEY[mode])}
                      active={composerMode === mode}
                      onClick={() => chooseComposerMode(mode)}
                    >
                      <span
                        className={styles.modeDot}
                        data-composer-mode={mode}
                        aria-hidden
                      />
                    </MsgMenuItem>
                  ))}
                  {/* The git rows write into the field like the skill ones: the
                      chip's own menu is what sends a commit straight. They need a
                      repo, or there is nothing to commit. */}
                  {git.status?.repo
                    ? [
                        <div key="sep" className={styles.msgActionMenuSep} />,
                        ...(["commit", "commit+push"] as const).map((command) => (
                          <MsgMenuItem
                            key={command}
                            label={command}
                            onClick={() => insertComposerCommand(command)}
                          />
                        )),
                      ]
                    : null}
                  {/* The basic rows come after the quick ones: an empty press
                      on the field is where a reader looks for paste. */}
                  <div className={styles.msgActionMenuSep} />
                  <MsgMenuItem
                    label={t("chat.paste")}
                    shortcut={hint(composerShortcuts.paste)}
                    onClick={() => void pasteIntoComposer()}
                  >
                    <IconPaste />
                  </MsgMenuItem>
                  <MsgMenuItem
                    label={t("chat.selectAll")}
                    shortcut={hint(composerShortcuts.selectAll)}
                    onClick={selectAllComposer}
                  >
                    <IconSelectAll />
                  </MsgMenuItem>
                  <MsgMenuItem
                    label={t("chat.undo")}
                    shortcut={hint(composerShortcuts.undo)}
                    onClick={() => stepComposerHistory("undo")}
                  >
                    <IconUndo />
                  </MsgMenuItem>
                  <MsgMenuItem
                    label={t("chat.redo")}
                    shortcut={hint(composerShortcuts.redo)}
                    onClick={() => stepComposerHistory("redo")}
                  >
                    <IconRedo />
                  </MsgMenuItem>
                </div>,
                document.body,
              )
            : null}
          <ComposerMetaChips
            renderSkeleton={renderSkeleton}
            settings={settings}
            activeSession={activeSession}
            chatMcp={chatMcp}
            availableMcpCount={
              activeSession
                ? effectiveMcpServers(settings, undefined, activeSession.cwd, projectServers)
                    .length
                : 0
            }
            contextDisplay={contextDisplay}
            consoleOpen={activeRightPanel === "console"}
            onToggleConsole={() => toggleConsolePanel()}
            modeSwitcher={modeSwitcher}
            sessionMode={sessionMode}
            composerLocked={composerLocked}
            onModeChange={onModeChange}
            promptMode={composerMode}
            onPickPromptMode={chooseComposerMode}
            onOpenMcpDialog={() => setMcpDialogOpen(true)}
            modeLabel={modeLabel}
            planChip={{
              visible: Boolean(activePlan) && activeRightPanel !== "plan",
              open: activeRightPanel === "plan",
              pending: planPending,
              onClick: openPlanPanel,
            }}
            gitChip={
              showGitComposer
                ? {
                    status: git.status,
                    loading: git.loading,
                    awaiting: git.awaiting,
                    branchBusy: git.branchBusy,
                    branchesLoading: git.branchesLoading,
                    onCheckout: git.checkout,
                    onDeleteBranch: git.deleteBranch,
                    onLoadBranches: () => void git.loadBranches(),
                    changesOpen: gitPanelOpen,
                    onOpenChanges: openGitChangesPanel,
                    onAgentCommand: runGitChangesCommand,
                  }
                : undefined
            }
            orchestratorChip={
              orchestratorId
                ? { onClick: () => void selectSession(orchestratorId), title: orchestratorTitle }
                : undefined
            }
            taskCardChip={
              activeSession?.taskId && activeSession.workspace === true
                ? { onClick: () => openTaskPane(activeSession.taskId!) }
                : undefined
            }
          />
          <div
            className={`${styles.pill} ${composerMultiline ? styles.pillMultiline : ""} ${
              turnBusy ? styles.pillBusy : ""
            } ${composerLocked ? styles.pillLoading : ""} ${
              pasteOfferPending ? styles.pillHeld : ""
            } ${attachmentLinks.length ? styles.pillPainted : ""}`}
          >
            <SlashCommandMenu
              open={slashMenuOpen}
              preferAbove
              loading={slashLoading && slashCtx != null}
              loadingLabel={t("common.slashCommandsLoading")}
              commands={filteredSlashCommands}
              activeIndex={slashIndex}
              scrollActiveIntoView={slashKeyboardNav}
              anchorRef={textareaRef}
              onSelect={applySlashCommand}
              onActiveIndexChange={(idx) => {
                setSlashKeyboardNav(false);
                setSlashIndex(idx);
              }}
            />
            <div className={styles.pillInputWrap}>
              <ComposerMirror
                text={text}
                names={attachmentLinks}
                mirrorRef={mirrorRef}
                onOpenName={openPendingFile}
              />
              <textarea
              ref={textareaRef}
              className={styles.pillInput}
              value={text}
              onScroll={(e) => {
                // One text, two boxes: the painted copy follows the one the
                // caret lives in, or the reader sees the line twice.
                const mirror = mirrorRef.current;
                if (!mirror) return;
                mirror.scrollTop = e.currentTarget.scrollTop;
                mirror.scrollLeft = e.currentTarget.scrollLeft;
              }}
              onChange={(e) => {
                if (composerLocked) return;
                if (!composerHistoryApplyingRef.current && composerHistoryIndexRef.current !== -1) {
                  resetComposerHistory();
                }
                setText(e.target.value);
                setCursorPos(e.target.selectionStart);
                syncComposerSize(e.currentTarget);
              }}
              onBlur={(e) => {
                const next = e.relatedTarget instanceof Element ? e.relatedTarget : null;
                if (next?.closest('[role="listbox"]')) return;
                setSlashMenuDismissed(true);
              }}
              onContextMenu={(e) => {
                // Words the reader picked belong to the browser: its own menu
                // carries them (copy, search, translate). The quick commands
                // are for the empty field, where the click drops a caret.
                const el = e.currentTarget;
                if (el.selectionStart !== el.selectionEnd) return;
                e.preventDefault();
                setComposerMenu({ x: e.clientX, y: e.clientY });
              }}
              onClick={(e) => {
                setCursorPos(e.currentTarget.selectionStart);
              }}
              onKeyUp={(e) => {
                setCursorPos(e.currentTarget.selectionStart);
                // A locked field changes no mode: its prompts cannot go out.
                if (!composerLocked && !pasteOfferPending) shiftMode.onKeyUp(e);
              }}
              onPaste={(e) => {
                if (composerLocked || editingSent) return;
                const files = collectClipboardFiles(e.clipboardData);
                if (files.length > 0) {
                  e.preventDefault();
                  // The link to every pasted file lands exactly where the
                  // paste itself would have: over the selected range.
                  const start = e.currentTarget.selectionStart ?? text.length;
                  const end = e.currentTarget.selectionEnd ?? start;
                  attachPastedFiles(files, { start, end });
                  return;
                }
                // A wall of pasted text would swamp the composer (and the
                // message), so it is offered as a file first; anything shorter
                // is left to the browser, exactly as before.
                const pasted = e.clipboardData?.getData("text/plain") ?? "";
                if (!isLargePastedText(pasted)) return;
                e.preventDefault();
                const start = e.currentTarget.selectionStart ?? text.length;
                const end = e.currentTarget.selectionEnd ?? start;
                offerPasteAsFile(pasted, { start, end });
              }}
              placeholder={
                pasteOfferPending
                  ? t("chat.pasteAsFileHold")
                  : planRejecting
                    ? t("question.planRejectHint")
                    : (slashInputHint ??
                      (chatInitializing
                        ? ""
                        : composerLocked && !agentMissing && !agentUnavailable
                          ? t("common.loadingModels")
                          : t("common.messageOrCommand")))
              }
              rows={1}
              disabled={composerLocked}
              readOnly={composerLocked || pasteOfferPending}
              aria-busy={composerLocked || undefined}
              onKeyDown={(e) => {
                // Every key counts, locked field or not: the shortcut is a press
                // Shift makes alone, and Shift+«Ж» is a capital letter.
                shiftMode.onKeyDown(e);
                if (composerLocked) {
                  e.preventDefault();
                  return;
                }
                // An unanswered offer holds the field: no key reaches the text,
                // and Tab still walks into the question's own buttons.
                if (pasteOfferPending) {
                  if (e.key !== "Tab") e.preventDefault();
                  return;
                }
                // Recalling history takes two ↑ presses in a row: any other key
                // between them means the reader was doing something else.
                if (e.key !== "ArrowUp") composerHistoryArmedRef.current = false;
                // Undo/redo over a recalled prompt. The browser's own undo is
                // gone by then — React wrote the textarea's value — so Ctrl+Z
                // on a fresh draft is left to it, and only a replaced composer
                // is served from these stacks.
                if (
                  (e.ctrlKey || e.metaKey) &&
                  !e.altKey &&
                  (e.code === "KeyZ" ||
                    e.code === "KeyY" ||
                    e.key?.toLowerCase() === "z" ||
                    e.key?.toLowerCase() === "y")
                ) {
                  const redo =
                    e.code === "KeyY" || e.key?.toLowerCase() === "y" || e.shiftKey;
                  if (stepComposerUndo(redo ? "redo" : "undo")) {
                    e.preventDefault();
                    return;
                  }
                }
                const slashMenuHandlesArrows =
                  slashMenuOpen && filteredSlashCommands.length > 1;
                if (slashMenuHandlesArrows) {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setSlashKeyboardNav(true);
                    setSlashIndex((i) => Math.min(i + 1, filteredSlashCommands.length - 1));
                    return;
                  }
                  if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setSlashKeyboardNav(true);
                    setSlashIndex((i) => Math.max(i - 1, 0));
                    return;
                  }
                  if (e.key === "Tab" || e.key === "Enter") {
                    e.preventDefault();
                    const cmd = filteredSlashCommands[slashIndex];
                    if (cmd) applySlashCommand(cmd);
                    return;
                  }
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setSlashMenuDismissed(true);
                    return;
                  }
                }
                if (
                  !e.altKey &&
                  !e.ctrlKey &&
                  !e.metaKey &&
                  !e.shiftKey &&
                  (e.key === "ArrowUp" || e.key === "ArrowDown") &&
                  (!slashMenuOpen || filteredSlashCommands.length <= 1)
                ) {
                  const el = e.currentTarget;
                  const up = e.key === "ArrowUp";
                  const onFirst = up && composerCaretOnFirstLine(el);
                  const onLast = !up && composerCaretOnLastLine(el);
                  // Off in Settings → Interface → Chat: the arrows are the
                  // caret's alone, and nothing is ever recalled.
                  const recalls = settings.chatArrowHistory !== false;
                  if (onFirst) {
                    // The first ↑ on the top row only arms the recall — the
                    // caret reaches there while the reader walks up a draft,
                    // and swapping that draft for an old prompt on one stray
                    // press is what this guards. The second ↑ does it, and a
                    // third goes further back as before.
                    const armed = composerHistoryArmedRef.current;
                    composerHistoryArmedRef.current = recalls;
                    if (recalls && armed && navigateComposerHistory("prev")) {
                      e.preventDefault();
                      return;
                    }
                  } else if (onLast && recalls && navigateComposerHistory("next")) {
                    // ↓ only walks back to the draft a recall replaced, so one
                    // press is enough.
                    e.preventDefault();
                    return;
                  }
                }
                if (slashMenuOpen && filteredSlashCommands.length === 1) {
                  if (e.key === "Tab" || e.key === "Enter") {
                    e.preventDefault();
                    const cmd = filteredSlashCommands[slashIndex];
                    if (cmd) applySlashCommand(cmd);
                    return;
                  }
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setSlashMenuDismissed(true);
                    return;
                  }
                }
                // A rewritten queued request is dropped the way the queue used
                // to drop it inline: Escape leaves the edit, the row keeps its text.
                if (e.key === "Escape" && editingQueueId) {
                  e.preventDefault();
                  cancelQueueEdit();
                  return;
                }
                if (e.key === "Enter" && !e.shiftKey) {
                  // Enter-to-send (default): Enter submits, Ctrl/Shift+Enter
                  // is a newline. Off: Enter inserts a newline and Ctrl+Enter
                  // submits.
                  const submitKey =
                    settings.chatEnterToSend !== false
                      ? !e.ctrlKey && !e.metaKey
                      : e.ctrlKey || e.metaKey;
                  if (submitKey) {
                    e.preventDefault();
                    onSubmit(e);
                  }
                }
              }}
            />
            </div>

            <div className={styles.pillFooter}>
              {(settings.chatComposerButtons ?? []).includes("attach") && (
              <button
                type="button"
                className={styles.attachBtn}
                aria-label={attachSourceLabels[attachDefaultSource]}
                title={`${attachSourceLabels[attachDefaultSource]} · ${t("chat.attachSwapHint", {
                  other: attachSourceLabels[attachOtherSource],
                })}`}
                disabled={composerLocked || editingSent}
                onClick={() => openAttachSource(attachDefaultSource)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  openAttachSource(attachOtherSource);
                }}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
                  <path
                    d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
              )}
              {/* The chat's mode, right of the paperclip: a pill in the mode's
                  own colour, so the reader sees how the prompt will go out
                  while typing. The mode itself is picked in the row above (the
                  prompt-mode chip) or by the field's right click; the pill
                  carries the one way out of it. */}
              {composerMode !== "agent" ? (
                <span
                  className={styles.modePill}
                  data-composer-mode={composerMode}
                  title={t(COMPOSER_MODE_LABEL_KEY[composerMode])}
                >
                  {t(COMPOSER_MODE_LABEL_KEY[composerMode])}
                  <button
                    type="button"
                    className={styles.modePillExit}
                    aria-label={t("chat.modeExit")}
                    title={t("chat.modeExit")}
                    onClick={() => chooseComposerMode("agent")}
                  >
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden>
                      <path
                        d="M6 6l12 12M18 6 6 18"
                        stroke="currentColor"
                        strokeWidth="2.4"
                        strokeLinecap="round"
                      />
                    </svg>
                  </button>
                </span>
              ) : null}
              <input
                ref={deviceFileInputRef}
                type="file"
                multiple
                hidden
                onChange={(e) => {
                  const files = Array.from(e.currentTarget.files ?? []);
                  e.currentTarget.value = "";
                  attachPickedFiles(files);
                }}
              />

              {voiceHint && <span className={styles.voiceHint}>{voiceHint}</span>}

              <div className={styles.pillFooterEnd}>
                {!agentDisabled && (settings.chatComposerButtons ?? []).includes("model") && (
                <ModelPicker
                  className={styles.composerModel}
                  model={model}
                  models={models}
                  params={stableParams}
                  paramValues={modelParamValues}
                  paramsByModel={paramsByModel}
                  paramsLoading={paramsLoadingFor != null}
                  paramsLoadingFor={paramsLoadingFor ?? undefined}
                  loading={composerLocked || modelsLoading}
                  disabled={agentMissing || agentOffline}
                  onOpen={() => {
                    if (!agentProvider) return;
                    void api.warmModelParams(agentProvider);
                    const cached = useAppStore.getState().modelsCatalog;
                    const needsCatalog =
                      !cached ||
                      cached.provider !== agentProvider ||
                      (cached.models?.length ?? 0) === 0;
                    void ensureModels(agentProvider, { force: needsCatalog });
                    if (model) void loadParamsForModel(model);
                  }}
                  onChange={(v) => void onModelChange(v)}
                  onParamsOpen={(v) => loadParamsForModel(v)}
                  onParamsChange={(target, next) => void onParamsChange(target, next)}
                  showParamsMenu
                  recentModels={agentProvider ? settings.recentModelsByProvider?.[agentProvider] : undefined}
                  favoriteModels={agentProvider ? settings.favoriteModelsByProvider?.[agentProvider] : undefined}
                  onToggleFavorite={(v) => agentProvider && toggleFavoriteModel(agentProvider, v)}
                />
                )}

                {showStop ? (
                  <button
                    type="button"
                    className={styles.stopBtn}
                    title={questionParked ? t("common.cancelQuestion") : t("common.stop")}
                    aria-label={questionParked ? t("common.cancelQuestion") : t("common.stop")}
                    onClick={() => void cancelPrompt()}
                  >
                    <svg className={styles.stopIcon} width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                      <rect x="4" y="4" width="16" height="16" rx="2.5" />
                    </svg>
                  </button>
                ) : (
                  <>
                    {(settings.chatComposerButtons ?? []).includes("mic") && (
                    <button
                      type="button"
                      className={`${styles.micBtn} ${
                        canSend ? styles.micBtnGhost : styles.micBtnSendSlot
                      }${listening ? ` ${styles.micBtnActive}` : ""}`}
                      title={listening ? t("chat.voiceListening") : t("chat.voiceInput")}
                      aria-label={listening ? t("chat.voiceListening") : t("chat.voiceInput")}
                      aria-pressed={listening}
                      disabled={composerLocked || pasteOfferPending || !voiceSupported}
                      onClick={toggleVoiceInput}
                    >
                      <svg
                        className={hasText ? styles.micIconStroke : undefined}
                        width="17"
                        height="17"
                        viewBox="0 0 24 24"
                        fill="none"
                        aria-hidden
                      >
                        <rect
                          x="9"
                          y="3"
                          width="6"
                          height="11"
                          rx="3"
                          stroke="currentColor"
                          strokeWidth="1.8"
                        />
                        <path
                          d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"
                          stroke="currentColor"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                        />
                      </svg>
                    </button>
                    )}
                    {canSend && (
                      <button
                        type="submit"
                        className={styles.sendBtn}
                        disabled={
                          composerLocked || attachmentsUploading || !canSend || pasteOfferPending
                        }
                        title={
                          agentMissing
                            ? t("common.noAgentsOnline")
                            : agentDisabled
                              ? t("common.thisChatAgentDisabled")
                            : agentOffline
                              ? t("common.thisChatAgentOffline")
                            : composerLocked
                              ? t("common.loadingModels")
                              : pasteOfferPending
                                ? t("chat.pasteAsFileHold")
                                : attachmentsUploading
                                  ? t("chat.attachmentUploading")
                                  : t("common.send")
                        }
                        aria-label={t("common.send")}
                      >
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
                          <path
                            d="M12 19V5M12 5l-6 6M12 5l6 6"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
          {showGitComposer && gitBranchBelow ? (
            git.status?.repo ? (
              <div className={styles.gitComposerFooter}>
                <ComposerGitBranchBar
                  variant="composerSubtle"
                  status={git.status}
                  branchBusy={git.branchBusy}
                  onCheckout={git.checkout}
                  onDeleteBranch={git.deleteBranch}
                  onLoadBranches={() => void git.loadBranches()}
                  branchesLoading={git.branchesLoading}
                />
              </div>
            ) : git.loading || git.awaiting ? (
              <div className={styles.gitComposerFooter}>
                <GitComposerLoadingBar variant="composerSubtle" />
              </div>
            ) : null
          ) : null}
        </div>
      </form>
      ) : null}

      {folderPicker && (
        <CreateSessionFolderPicker
          x={folderPicker.x}
          y={folderPicker.y}
          defaultCwd={settings.defaultCwd ?? ""}
          recentCwds={recentCwds}
          agents={adapters
            .map((a) => ({ id: a.id, label: a.label }))
            .map((a) => ({ ...a, online: isAgentUsable(agentAvailability, adapters, a.id) }))}
          preferredProvider={settings.defaultProvider}
          onClose={() => setFolderPicker(null)}
          onConfirm={async (cwd, provider) => {
            setFolderPicker(null);
            try {
              await createSession(cwd, provider);
              if (shouldAutoFocusComposer()) focusComposer();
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
            setFolderPicker(null);
            try {
              await importHarnessSession({
                provider: row.provider,
                acpSessionId: row.acpSessionId,
                cwd: row.cwd,
                title: row.title,
              });
              if (shouldAutoFocusComposer()) focusComposer();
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
      <AttachDialog
        open={attachDialogOpen}
        initialDir={activeSession?.cwd}
        onClose={() => setAttachDialogOpen(false)}
        onAttach={(files) => {
          // Files picked from the server are already staged — nothing to upload.
          stageServerFiles(files);
        }}
      />
      <McpChatDialog
        open={mcpDialogOpen}
        sessionId={activeSession?.id ?? null}
        cwd={activeSession?.cwd}
        mcpDisabledIds={activeSession?.mcpDisabledIds}
        projectServers={projectServers}
        onClose={() => setMcpDialogOpen(false)}
      />
      {paneFocused ? (
        <PlanTabButton
          visible={Boolean(activePlan) && activeRightPanel !== "plan"}
          open={activeRightPanel === "plan"}
          pending={planPending}
          onClick={openPlanPanel}
        />
      ) : null}
      </>
      )}
      {!isShellSessionActive && promptRailItems.length > 0 ? (
        <ChatPromptRail
          items={promptRailItems}
          /* The split button floats in the thread's top-left corner: the column
             starts under it instead of drawing pills across the icon. */
          top={threadBox.top + splitFabInset}
          height={threadBox.height - splitFabInset}
          activeId={railActiveId}
          onSelect={setFocusMessageId}
        />
      ) : null}
      </div>

      <div className={styles.planPanelDock}>
        <PlanSidePanel
          plan={activePlan}
          open={activeRightPanel === "plan" && (!bind || bind.focused)}
          pending={planPending}
          fillPane={panelFillsChat}
          onClose={closePlanPanel}
          onRemove={planPending ? undefined : removeActivePlan}
          /* One approval, two places it can come from: the card's own question
             while a turn is parked on it, the footer's button for a draft nobody
             waits on. Both write the stage into `.acpio/plan.md`. */
          onAccept={planPending && !planRejecting ? () => void approvePlan("pending") : undefined}
          onApprove={
            activePlan?.stage === "draft" && activeSession && !planRejecting
              ? () => void approvePlan("draft")
              : undefined
          }
          /* Remembered here as well: the approval right after the switch must use
             the pick, not the file the agent has not read yet. */
          onPacing={
            planHasFile && activeSession && filelessPlan !== planPartSignature
              ? pickPlanPace
              : undefined
          }
          pacing={planPace}
          onReadText={activeSession ? readPlanText : undefined}
          onWriteText={activeSession ? writePlanText : undefined}
          approving={planApproving}
          comments={planComments}
          onComments={setPlanComments}
          /* Refusing asks what to change, and the composer is where the reader
             types it: those words go back to the agent as the answer to its own
             question, and it reworks the plan in the same turn. While they are
             being typed the footer's own answers step aside — the composer's
             bar carries the refusal, and two places asking at once is one too
             many. */
          onReject={planPending && !planRejecting ? startPlanReject : undefined}
        />
      </div>

      {(!bind || bind.focused) && speakingMessageId && (
        <button
          type="button"
          className={styles.ttsStopFab}
          title={ttsLoading ? t("chat.ttsGenerating") : t("chat.stopReading")}
          aria-label={ttsLoading ? t("chat.ttsGenerating") : t("chat.stopReading")}
          onClick={() => stopReadAloud()}
        >
          {ttsLoading ? (
            <span className={styles.ttsStopSpin} aria-hidden />
          ) : (
            <span className={styles.ttsStopBars} aria-hidden>
              <span />
              <span />
              <span />
              <span />
            </span>
          )}
        </button>
      )}
      {(!bind || bind.focused) && (
        <>
          {activeSession && !isShellSessionActive ? (
            <ConsoleSidePanel
              sessionId={activeSession.id}
              open={activeRightPanel === "console" && (!bind || bind.focused)}
              onClose={() => setConsoleOpen(false)}
            />
          ) : null}
        </>
      )}
      {activeSession ? (
        <GitChangesSidePanel
          sessionId={activeSession.id}
          open={gitPanelOpen && (!bind || bind.focused)}
          status={git.status}
          statusLoading={git.loading}
          awaitingGit={git.awaiting}
          branchBusy={git.branchBusy}
          onClose={() => setGitPanelOpen(false)}
          onStatusChange={git.applyStatus}
          onCheckout={git.checkout}
          onDeleteBranch={git.deleteBranch}
        />
      ) : null}
    </div>
  );
}

/** The floating split button, and the corner it takes from the thread's top-left:
 *  the prompt rail is told to start below it, so no pill runs under the icon. */
const SPLIT_FAB_RAIL_INSET_PX = 44;

/** Whether the thread carries the floating split button: a desktop chat in a
 *  single pane. The button draws itself by this, and the rail keeps clear by it. */
function useSplitFabShown() {
  // Both hooks run on every render: `&&` here short-circuits the settings hook
  // once the viewport narrows past the split breakpoint, and React unmounts the
  // whole app on the changed hook count.
  const splitAllowed = useChatSplitAllowed();
  const splitEnabled = useAppStore((s) => s.settings.chatSplit !== false);
  const count = useAppStore((s) => Math.max(1, s.chatPaneIds?.length ?? 1));
  return splitAllowed && splitEnabled && count === 1;
}

function SplitToggleFab() {
  const t = useT();
  const setChatPaneCount = useAppStore((s) => s.setChatPaneCount);
  if (!useSplitFabShown()) return null;
  return (
    <button
      type="button"
      className={`${styles.splitFab} ${styles.fabSplit}`}
      aria-pressed={false}
      aria-label={t("chat.splitTwo")}
      title={t("chat.splitTwo")}
      onClick={() => setChatPaneCount?.(2)}
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
        <rect x="3.5" y="5" width="17" height="14" rx="2.2" stroke="currentColor" strokeWidth="1.7" />
        <path d="M12 5.5v13" stroke="currentColor" strokeWidth="1.7" />
      </svg>
    </button>
  );
}

/** The code pane belongs to the chat beside it — same session, same folder. This
 * is its switch, and it lives in the chat view: the sidebar may be hidden. */
function EditorToggleFab({ enabled }: { enabled: boolean }) {
  const t = useT();
  const split = useAppStore((s) => s.settings.editorSplit);
  const saveSettings = useAppStore((s) => s.saveSettings);
  if (!enabled) return null;
  const open = split !== "off";
  return (
    <button
      type="button"
      className={styles.splitFab}
      aria-pressed={open}
      aria-label={t("common.editor")}
      title={t("common.editor")}
      onClick={() => void saveSettings({ editorSplit: open ? "off" : "left" })}
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
        <path
          d="M9 8 5 12l4 4M15 8l4 4-4 4"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  );
}

function SplitPaneChrome({
  paneIndex,
  sessionId,
  focused,
  closable,
  showUnsplit,
}: {
  paneIndex: number;
  sessionId: string | null;
  focused: boolean;
  closable: boolean;
  showUnsplit: boolean;
}) {
  const t = useT();
  const sessionTitle = useAppStore((s) => {
    if (!sessionId) return null;
    const detail = s.sessionDetails?.[sessionId];
    const row = s.sessions.find((x) => x.id === sessionId);
    return detail?.title ?? row?.title ?? null;
  });
  const sessionProvider = useAppStore((s) => {
    if (!sessionId) return undefined;
    const detail = s.sessionDetails?.[sessionId];
    const row = s.sessions.find((x) => x.id === sessionId);
    return detail?.provider ?? row?.provider;
  });
  const running = useAppStore((s) => {
    if (!sessionId) return false;
    const st =
      s.sessionDetails?.[sessionId]?.status ?? s.sessions.find((x) => x.id === sessionId)?.status;
    return st === "running" || st === "waiting";
  });
  const focusChatPane = useAppStore((s) => s.focusChatPane);
  const closeChatPane = useAppStore((s) => s.closeChatPane);
  const collapseToSinglePane = useAppStore((s) => s.collapseToSinglePane);
  return (
    <div
      className={`${styles.splitChrome}${focused ? ` ${styles.splitChromeFocused}` : ""}`}
      onPointerDown={() => focusChatPane(paneIndex)}
    >
      <span className={styles.splitChromeTitle}>
        {running ? <span className={styles.splitChromeLive} aria-hidden /> : null}
        <span className={styles.splitChromeName}>
          {sessionTitle
            ? sessionTreeDisplayTitle(sessionTitle, sessionProvider, t("common.newChat"))
            : t("chat.splitEmptyTitle")}
        </span>
      </span>
      {showUnsplit ? (
        <button
          type="button"
          className={styles.splitChromeUnsplit}
          aria-label={t("chat.splitOne")}
          title={t("chat.splitOne")}
          onClick={(e) => {
            e.stopPropagation();
            collapseToSinglePane();
          }}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
            <rect x="6.5" y="5.5" width="11" height="13" rx="1.5" stroke="currentColor" strokeWidth="1.7" />
          </svg>
        </button>
      ) : null}
      {closable ? (
        <button
          type="button"
          className={styles.splitChromeClose}
          aria-label={t("chat.splitClose")}
          title={t("chat.splitClose")}
          onClick={(e) => {
            e.stopPropagation();
            closeChatPane(paneIndex);
          }}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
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
}

export function ChatPage() {
  const t = useT();
  const navigate = useNavigate();
  const { search } = useBrowserLocation();
  const desktop = useDesktopSplit();
  const phone = usePhonePanelLayout();
  const splitSetting = useAppStore((s) => s.settings.chatSplit !== false);
  const paneIds = useAppStore((s) => s.chatPaneIds) ?? FALLBACK_CHAT_PANES;
  const focusedPaneIndex = useAppStore((s) => s.focusedPaneIndex ?? 0);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const selectSession = useAppStore((s) => s.selectSession);
  const taskPaneId = useAppStore((s) => s.taskPaneId);
  const reportView = useAppStore((s) => s.reportView);
  const closeReportView = useAppStore((s) => s.closeReportView);
  const answerQuestionFor = useAppStore((s) => s.answerQuestionFor);
  const openTaskPane = useAppStore((s) => s.openTaskPane);
  const closeTaskPane = useAppStore((s) => s.closeTaskPane);
  const taskPaneTitle = useAppStore((s) =>
    s.taskPaneId ? s.activeSession?.tasks?.find((x) => x.id === s.taskPaneId)?.title : undefined,
  );
  // The card pane and the report belong to the chat they were opened over:
  // leaving the page or switching chats drops them, so the next chat starts as
  // it was.
  useEffect(
    () => () => {
      closeTaskPane();
      closeReportView();
    },
    [closeTaskPane, closeReportView, activeSessionId],
  );
  const setFocusMessageId = useAppStore((s) => s.setFocusMessageId);
  const collapseToSinglePane = useAppStore((s) => s.collapseToSinglePane);
  const slots = desktop && splitSetting && paneIds.length > 1 ? paneIds : [activeSessionId];
  const paneCount = slots.length;
  const split = desktop && splitSetting && paneCount > 1;

  // Deep link ?session=<id>&message=<id> (share links, liked messages):
  // open the chat and jump to the message, then clean the URL.
  useEffect(() => {
    const params = new URLSearchParams(search);
    const targetSession = params.get("session");
    const targetMessage = params.get("message");
    if (!targetSession && !targetMessage) return;

    let cancelled = false;
    void (async () => {
      if (targetSession && targetSession !== useAppStore.getState().activeSessionId) {
        await selectSession(targetSession);
      }
      if (cancelled) return;
      if (targetMessage) setFocusMessageId(targetMessage);
      navigate("/chat", { replace: true });
    })();

    return () => {
      cancelled = true;
    };
  }, [search, navigate, selectSession, setFocusMessageId]);

  useEffect(() => {
    if (!desktop || !splitSetting) collapseToSinglePane();
  }, [desktop, splitSetting, collapseToSinglePane]);

  return (
    <div className={split ? styles.splitWorkspace : styles.splitSingle}>
      <div className={styles.fabRow}>
        <SplitToggleFab />
        <EditorToggleFab enabled={!phone} />
      </div>
      <div
        className={split ? styles.splitCols : styles.splitColsSingle}
        style={split ? { gridTemplateColumns: `repeat(${paneCount}, minmax(0, 1fr))` } : undefined}
      >
        {slots.map((sessionId, paneIndex) => {
          const focused = paneIndex === focusedPaneIndex || paneCount === 1;
          return (
            <section
              key={`pane-${paneIndex}`}
              className={`${styles.splitPane}${focused ? ` ${styles.splitPaneFocused}` : ""}`}
            >
              {split ? (
                <SplitPaneChrome
                  paneIndex={paneIndex}
                  sessionId={sessionId}
                  focused={focused}
                  closable={paneCount > 1}
                  showUnsplit={paneIndex === paneCount - 1}
                />
              ) : null}
              {sessionId || paneCount === 1 ? (
                <ChatPaneContext.Provider
                  value={{ sessionId, paneIndex, paneCount, focused }}
                >
                  <ChatThread />
                </ChatPaneContext.Provider>
              ) : (
                <div className={styles.splitEmpty}>
                  <p>{t("chat.splitEmpty")}</p>
                </div>
              )}
            </section>
          );
        })}
      </div>
      {taskPaneId ? (
        <BoardTaskPeek
          key={taskPaneId}
          taskId={taskPaneId}
          fallbackTitle={taskPaneTitle}
          onSelectTask={openTaskPane}
          onOpen={(chatId) => {
            closeTaskPane();
            void selectSession(chatId);
          }}
          onClose={closeTaskPane}
        />
      ) : null}
      {reportView
        ? createPortal(
            <FileViewer
              file={{
                name: reportView.path,
                url: `/api/tasks/${encodeURIComponent(reportView.taskId)}/context-file?path=${encodeURIComponent(reportView.path)}`,
              }}
              onClose={closeReportView}
              feedback={{ kind: "task", taskId: reportView.taskId, path: reportView.path }}
              // Opened from the question card: the reader came to look at the
              // file before answering, so remarks are on at once and the card's
              // own options sit bottom-right — one click answers and closes.
              initialFeedbackOn={reportView.answer !== null}
              actions={
                reportView.answer
                  ? {
                      options: reportView.answer.options,
                      onChoose: (optionId) => {
                        const answer = reportView.answer;
                        if (!answer) return;
                        void answerQuestionFor(answer.sessionId, answer.requestId, {
                          outcome: {
                            outcome: "answered",
                            answers: [{ questionId: answer.questionId, selectedOptionIds: [optionId] }],
                          },
                        });
                        closeReportView();
                      },
                    }
                  : undefined
              }
            />,
            document.body,
          )
        : null}
    </div>
  );
}
