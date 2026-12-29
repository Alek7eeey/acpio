import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  boardColumn,
  boardColumnHome,
  boardColumnOf,
  boardColumnsInOrder,
  canonicalCwd,
  compareBoardTasks,
  defaultBoardColumns,
  titleFromTaskDescription,
  type AgentProvider,
  type AttachSource,
  type BoardColumn,
  type BoardColumnDto,
  modelDisplayName,
  modelForProvider,
  modelParamFamily,
  modelParamLabel,
  type ModelOption,
  type ModelParamDto,
  type SessionDto,
  type SlashCommandDto,
  type TaskAttachmentDto,
} from "@acpio/shared";
import { AttachDialog } from "../components/AttachDialog";
import { WorkspaceModal } from "../components/WorkspaceModal";
import { BoardColumnsDialog, pickBoardColumn } from "../components/BoardColumnsDialog";
import { BoardTaskPeek } from "../components/BoardTaskPeek";
import { ModelPicker } from "../components/ModelPicker";
import { CreateSessionFolderPicker } from "../components/CreateSessionFolderPicker";
import { ExportDialog } from "../components/ExportDialog";
import { FileViewer } from "../components/FileViewer";
import { McpFolderDialog } from "../components/McpFolderDialog";
import { OptionPicker } from "../components/OptionPicker";
import { ShareLinkTip, useShareLinkTip } from "../components/ShareLinkTip";
import { chatLink } from "../lib/shareLink";
import { PickButton } from "../components/PathPickField";
import { ServerFolderBrowseDialog } from "../components/ServerFolderBrowseDialog";
import { SlashCommandMenu } from "../components/SlashCommandMenu";
import { ModeHoverMenu } from "../components/ModeMenu";
import { api } from "../lib/api";
import { COMPOSER_MODES, COMPOSER_MODE_LABEL_KEY, type ComposerMode } from "../lib/composerMode";
import { useShiftModeCycle } from "../lib/useShiftModeCycle";
import { composerEditShortcuts } from "../lib/editShortcuts";
import { prefersHotkeyHints } from "../lib/messageHotkeys";
import { useIsTouchUi } from "../lib/pointerUi";
import { isTypingKey } from "../lib/menuPosition";
// The mode palette, read by the card's pill and its switcher alike.
import "../lib/modeColors.css";
import { readComposerDraft, setComposerDraft, setComposerDraftFiles } from "../lib/composerDrafts";
import { splitLinkNames } from "../lib/linkNames";
import { isLargePastedText, pastedTextFileName, spliceComposerText } from "../lib/pasteAsFile";
import { showToast } from "../lib/toast";
import { stageComposerAttachments } from "../lib/pendingComposerAttachments";
import {
  buildSlashInsertion,
  filterSlashCommands,
  getSlashContext,
  mergeSlashCommands,
} from "../lib/slashCommands";
import { toggleBoardAutoStart, useBoardAutoStart } from "../lib/boardAutoStart";
import { boardFolderHoldsWaitPrompt } from "../lib/boardFolderQueue";
import { harnessLabel, isAgentUsable, pickCreateProvider } from "../lib/harness";
import { useT } from "../lib/i18n";
import { folderLabel } from "../lib/pathSegments";
import { useAppStore, type PendingAttachment } from "../lib/store";
import styles from "./BoardPage.module.css";

/** The name a stage home wears when its title is left empty (i18n). */
const STAGE_TITLE: Record<BoardColumn, string> = {
  todo: "chat.colTodo",
  progress: "chat.colProgress",
  wait: "chat.colWait",
  done: "chat.colDone",
};

/** Where the reader left a board: rail, horizontal lane strip, each lane. */
type BoardScrollState = {
  rail: number;
  /** On phones the rail scrolls inside its own list, on desktop it is the rail. */
  railList: number;
  columnsX: number;
  /** Per column id — a board's lanes are the reader's, not a fixed four. */
  columns: Record<string, number>;
};

/**
 * Reading positions kept while a task's chat takes the screen — the board
 * unmounts on the way out, so coming back starts at the top without this.
 * In-memory on purpose: a scroll offset is a reading position, not data.
 */
const boardScrollByBoard: Record<string, BoardScrollState> = {};

/**
 * The card a trip into a task's chat started at, taken where it is a fact: the
 * click. The focused session cannot stand in for it — the reader may have moved
 * to another chat (or into a subsession) before coming back, and then the board
 * would put some other card, or no card at all, on screen.
 */
const boardOriginByBoard: Record<string, string> = {};

/**
 * The task the card pane shows: a board card, or a task the orchestrator keeps
 * in its own card — one with no card of its own on the board.
 */
type TaskPeek = { taskId: string; title: string; cwd: string; card: SessionDto | null };

/** Frames a lane that is still too short for the saved offset is given. */
const RESTORE_FRAMES = 10;

/**
 * A lane of this many cards mounts them a page at a time: a column that holds
 * hundreds hands the reader the first page instead of every card, and the rest
 * join as it scrolls. A shorter lane renders exactly as the board always did.
 */
const LANE_WINDOW_MIN = 25;
/** Cards one page of a paged lane holds. */
const LANE_PAGE = 20;
/** How close to the mounted end of a lane the next page joins it, in px. */
const LANE_LOAD_AHEAD = 240;
/** A card's height, near enough to guess which page a saved offset reaches. */
const LANE_CARD_HEIGHT = 96;

/**
 * The new-task form a board was left with — its folder and, when it was written
 * in a lane of the reader's own, that lane. The form itself dies with the page,
 * so without this a trip to a task's chat and back shows an empty lane with the
 * half-written task nowhere in sight. In-memory like the reading positions
 * above; the text itself is the composer draft keyed by `boardTaskDraftKey`,
 * which outlives the form the way a chat's draft outlives its pane.
 */
const composerFormByBoard: Record<string, NewTaskForm> = {};

/**
 * Where a new task is being written: the project folder it belongs to and the
 * lane it will stand in — `null` for Todo's project group, the one place that
 * writes without a lane of its own.
 */
type NewTaskForm = { cwd: string; columnId: string | null };

/** Where a board folder's new-task text lives between visits — one per folder. */
function boardTaskDraftKey(boardId: string | undefined, cwd: string): string {
  return `board:${boardId ?? ""}:${cwd}`;
}

/**
 * The board's favourite mark — one heart drawn at every size it is shown in: the
 * small badge on a starred card, the section row in the rail and the card menu's
 * command. `filled` reads as "this is a favourite", the outline as "make it one".
 */
function HeartIcon({ size = 12, filled = false }: { size?: number; filled?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <path
        d="M12 20.4 4.9 13.4A4.9 4.9 0 0 1 11.8 6.5l.2.2.2-.2a4.9 4.9 0 0 1 6.9 6.9L12 20.4Z"
        fill={filled ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

type TodoGroup = { cwd: string; label: string; loose: boolean; tasks: SessionDto[] };

/** Where a board folder is named: the project rail, its Todo lane head, the folders dialog. */
type FolderSpot = "rail" | "lane" | "dialog";

/** The folder whose tag is being edited, and the row that took the editor over. */
type FolderTagEdit = { cwd: string; where: FolderSpot };

/** A stable empty lane, so a board without cards does not re-make the array. */
const EMPTY_TASKS: SessionDto[] = [];

/** Files one new task may carry — the same ceiling the chat composer has. */
const MAX_TASK_FILES = 8;

/** Hold this long on a touch screen and the paperclip opens its other source —
 *  a phone has no right button to open it with. */
const ATTACH_HOLD_MS = 500;

/**
 * The task box opens on one line and grows with the text: a form that starts
 * small costs one line of lane, and a long description still fits — it stops
 * growing at `TEXTAREA_MAX_PX` and scrolls from there.
 */
const TEXTAREA_MIN_PX = 36;
const TEXTAREA_MAX_PX = 160;

/** How long a finger must hold a card still before it becomes a drag. A swipe
 *  that moves earlier belongs to the lane's scroll, not to the card. */
const TOUCH_DRAG_HOLD_MS = 300;

/**
 * Folders the "new chat based on this chat" dialog offers: the board's own
 * folders in rail order — the new chat is a card of this board — falling back
 * to the source chat's folder only when the board has none yet.
 */
function deriveFolderOptions(task: SessionDto, folders: string[]): string[] {
  if (folders.length) return folders;
  return [task.cwd];
}
/** One file picked for the task being written: a file the browser holds — up to
 *  be uploaded with the task — or one already on the server's disk, plus a
 *  preview when a picture is the thing the browser holds (an <img> pointed at a
 *  server path would only render broken). */
type DraftFile = {
  id: string;
  name: string;
  /** Device pick: uploaded to the task once it exists. */
  file?: File;
  /** Server pick: already staged on the server, only bound to the task. */
  path?: string;
  url?: string;
};

/** Every file out of a paste payload — a screenshot, a document, an archive. */
function clipboardFiles(data: DataTransfer | null): File[] {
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
  for (const file of data.files ?? []) push(file);
  if (out.length > 0) return out;
  for (const item of data.items ?? []) {
    if (item.kind !== "file") continue;
    push(item.getAsFile());
  }
  return out;
}

/** Whether a drag carries files, as opposed to a card being dragged — that one
 *  moves by pointer and never fills a dataTransfer. */
function dragHasFiles(data: DataTransfer | null): boolean {
  return Array.from(data?.types ?? []).includes("Files");
}

/**
 * Models a new task may start on, per agent — asked once per visit and kept
 * for the next opening of the form. A failed probe is dropped so a later
 * opening retries instead of pinning an empty list.
 */
const taskCatalogCache = new Map<
  AgentProvider,
  Promise<{ models: ModelOption[]; params: ModelParamDto[] }>
>();

function loadTaskCatalog(provider: AgentProvider) {
  const cached = taskCatalogCache.get(provider);
  if (cached) return cached;
  const pending = api
    .listModels(provider)
    .then((res) => ({ models: res.models ?? [], params: res.modelParams ?? [] }));
  taskCatalogCache.set(provider, pending);
  pending.catch(() => taskCatalogCache.delete(provider));
  return pending;
}

/** One model's own params (its effort values), cached the same way. */
const taskParamsCache = new Map<string, Promise<ModelParamDto[]>>();

function loadTaskModelParams(provider: AgentProvider, model: string) {
  const key = `${provider}::${model}`;
  const cached = taskParamsCache.get(key);
  if (cached) return cached;
  const pending = api.getModelParams(provider, model).then((res) => res.modelParams ?? []);
  taskParamsCache.set(key, pending);
  pending.catch(() => taskParamsCache.delete(key));
  return pending;
}

/** The glyph of one editing row: the same four the chat's field menu draws. */
function EditMenuIcon({ children }: { children: ReactNode }) {
  return (
    <svg className={styles.menuIcon} viewBox="0 0 24 24" fill="none" aria-hidden>
      {children}
    </svg>
  );
}

function IconPaste() {
  return (
    <EditMenuIcon>
      <path d="M9 3h6v4H9V3Z" stroke="currentColor" strokeWidth="1.85" strokeLinejoin="round" />
      <path
        d="M9 5H6.5A1.5 1.5 0 0 0 5 6.5v13A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5v-13A1.5 1.5 0 0 0 17.5 5H15"
        stroke="currentColor"
        strokeWidth="1.85"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </EditMenuIcon>
  );
}

function IconSelectAll() {
  return (
    <EditMenuIcon>
      <path
        d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"
        stroke="currentColor"
        strokeWidth="1.85"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </EditMenuIcon>
  );
}

function IconUndo() {
  return (
    <EditMenuIcon>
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
    </EditMenuIcon>
  );
}

function IconRedo() {
  return (
    <EditMenuIcon>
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
    </EditMenuIcon>
  );
}

/**
 * The board's inline new-task form. What is being written — the description
 * and the pictures — lives here rather than on the page: a keystroke or a
 * pasted screenshot then repaints this form alone, while the rail, the lanes
 * and every card stay as they are. Held on the page, each of those updates
 * re-rendered the whole board, so on a lane with a few dozen cards the card
 * the user was describing appeared to answer a beat late.
 */
const NewTaskComposer = memo(function NewTaskComposer({
  cwd,
  busy,
  boxRef,
  inputRef,
  dirtyRef,
  agentOptions,
  showAgentPicker,
  showModelPicker,
  showModelParams,
  defaultProvider,
  attachSource,
  draftKey,
  seed,
  submitLabel,
  modeChip,
  modePicker,
  persistDraft = true,
  showAutoStart = true,
  onSubmit,
  onCancel,
}: {
  cwd: string;
  /** A creation is already in flight — the form must not start a second one. */
  busy: boolean;
  /** The form as a whole: the page keeps a press outside it from dismissing it. */
  boxRef: RefObject<HTMLDivElement | null>;
  /** The textarea, so the page can put the caret back into text it kept. */
  inputRef: RefObject<HTMLTextAreaElement | null>;
  /** What is written here: the page weighs a press outside the form on it. */
  dirtyRef: RefObject<boolean>;
  /** The agents the form may pick from — empty hides the picker. */
  agentOptions: Array<{ id: string; label: string; online: boolean }>;
  /** Settings switch: whether the form offers its agent picker at all. */
  showAgentPicker: boolean;
  /** Settings switches: the model a task starts on, and its effort. */
  showModelPicker: boolean;
  /** Settings switch: whether the model chip carries its params menu (⋯). */
  showModelParams: boolean;
  /** The agent the form opens on — the settings default while it is online. */
  defaultProvider: AgentProvider | null;
  /** Which source a plain click opens — the setting the chat composer obeys. */
  attachSource: AttachSource;
  /** The composer draft this form writes into: the text outlives the form, so
   *  leaving the board for a task's chat keeps the half-written task. */
  draftKey: string;
  /** A task being rewritten (the edit of a Todo card): its text, the files it
   *  already carries, the model it starts on and that model's params fill the
   *  very fields a new task is written into — the form is the same one, opened
   *  on the task. */
  seed?: {
    text: string;
    model?: string | null;
    params?: Record<string, string> | null;
    files?: TaskAttachmentDto[];
  };
  /** What the primary button says: an edit saves where a creation creates. */
  submitLabel: string;
  /** The prompt mode the card sends in, as the chat's field shows it: a small
   *  chip beside the paperclip. A card being created has no mode yet. */
  modeChip?: ReactNode;
  /** The mode the description goes out in, offered by the field's right click
   *  beside the basic commands the chat's composer carries. */
  modePicker?: { value: ComposerMode; onChange: (mode: ComposerMode) => void };
  /** Whether the text lives on in the draft registry after the form closes.
   *  A rewrite keeps its text in the card it belongs to, so it does not. */
  persistDraft?: boolean;
  /** The board's «starts by itself» switch: a creation's question, not an
   *  edit's — the switch changes what the board does with NEW tasks. */
  showAutoStart?: boolean;
  onSubmit: (
    cwd: string,
    description: string,
    files: File[],
    /** Server picks: nothing to upload, only paths to carry into the task. */
    attachments: PendingAttachment[],
    provider: AgentProvider | null,
    /** Model the task boots on (empty = the agent's default) and its params. */
    model: string,
    modelParams: Record<string, string>,
  ) => void;
  onCancel: () => void;
}) {
  const t = useT();
  /** What the box opens on: the task being rewritten, or the draft the reader
   *  left in this folder's form. */
  const [draft, setDraft] = useState(() => seed?.text ?? readComposerDraft(draftKey));
  /** Files for the task being written — uploaded with it, staged in acpio. A
   *  rewritten card opens on the files its task already carries. */
  const [files, setFiles] = useState<DraftFile[]>(() =>
    (seed?.files ?? []).map((entry, i) => ({
      id: `seed-file-${i}`,
      name: entry.name,
      path: entry.path,
    })),
  );
  /** Agent this task is created for; empty = the default the form opened on. */
  const [draftProvider, setDraftProvider] = useState<AgentProvider | "">("");
  /** Model this task starts on; empty = whatever the agent defaults to. */
  const [draftModel, setDraftModel] = useState(() => seed?.model ?? "");
  /** Params of that model (effort, fast, …) as picked in its own menu. */
  const [draftParams, setDraftParams] = useState<Record<string, string>>(
    () => seed?.params ?? {},
  );
  const [taskModels, setTaskModels] = useState<ModelOption[]>([]);
  /** Params of the model the task would start on — what the ⋯ menu edits. */
  const [taskParams, setTaskParams] = useState<ModelParamDto[]>([]);
  /** Params of any other model whose ⋯ was opened, keyed by model value. */
  const [paramsByModel, setParamsByModel] = useState<Record<string, ModelParamDto[]>>({});
  /** The model whose params are being fetched (the menu shows a loader). */
  const [paramsLoadingFor, setParamsLoadingFor] = useState<string | null>(null);
  const fileSeq = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  /** The paperclip: the mode picker hangs from it on a rest (ModeHoverMenu). */
  const attachBtnRef = useRef<HTMLButtonElement>(null);
  /** The server's filesystem picker, open while its source is the one chosen. */
  const [attachDialogOpen, setAttachDialogOpen] = useState(false);
  /** Caret in the description — where a skill picked from the menu lands. */
  const [caret, setCaret] = useState(() => seed?.text.length ?? 0);
  /** The block a big paste left waiting for an answer, and the range it
   *  replaced — the offer the chat composer makes, kept for this field too. */
  const [pasteOffer, setPasteOffer] = useState<string | null>(null);
  const pasteAtRef = useRef<{ start: number; end: number } | null>(null);
  /** The painted copy of the description (see `splitLinkNames`). */
  const mirrorRef = useRef<HTMLDivElement>(null);
  /** The chip whose link is being offered, and where the menu stands. */
  const [fileMenu, setFileMenu] = useState<{ x: number; y: number; entry: DraftFile } | null>(
    null,
  );
  /** A file named in the description opened for a look. */
  const [viewingFile, setViewingFile] = useState<{
    name: string;
    url: string;
    size: number;
    blob?: boolean;
  } | null>(null);
  useEffect(() => {
    if (!fileMenu) return;
    const onDown = (event: globalThis.MouseEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest('[role="menu"]')) return;
      setFileMenu(null);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [fileMenu]);
  /** The menu a chat of this agent would open, listed while nothing is attached yet. */
  const [skills, setSkills] = useState<SlashCommandDto[]>([]);
  const [skillsLoading, setSkillsLoading] = useState(false);
  const [skillIndex, setSkillIndex] = useState(0);
  const [skillKeyboardNav, setSkillKeyboardNav] = useState(false);
  /** Escape closes the menu for the token it was open on. */
  const [skillMenuDismissed, setSkillMenuDismissed] = useState(false);
  const createAutoStart = useBoardAutoStart("create");
  /** Where the field's right click opened its menu: the press dropped a caret
   *  into an empty field, and this is what stands beside it. */
  const [fieldMenu, setFieldMenu] = useState<{ x: number; y: number } | null>(null);
  /** The keys beside the editing rows, unless the reader switched them off. */
  const showEditShortcuts = prefersHotkeyHints();
  /** Shift on its own over the description steps the mode the task is written
   *  in — the ring the field's menu lists, the last mode wrapping to the first. */
  const shiftMode = useShiftModeCycle(
    modePicker?.value ?? "agent",
    (next) => modePicker?.onChange(next),
    useAppStore((s) => s.settings.chatShiftModeCycle !== false),
  );
  /**
   * The field's own undo/redo: the stack belongs to the browser and a menu row
   * cannot type for the reader, so the row reaches it the way the chat's does.
   * The guarded call is what keeps a browser (or a test environment) without
   * the command from throwing on a press.
   */
  const stepFieldHistory = (direction: "undo" | "redo") => {
    const el = inputRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    if (typeof document.execCommand === "function") document.execCommand(direction);
  };
  useEffect(() => {
    if (!fieldMenu) return;
    const onDown = (event: globalThis.MouseEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest('[role="menu"]')) return;
      setFieldMenu(null);
    };
    // Typing closes it too: the menu sits over the task being written, and the
    // field keeps the caret while it is open.
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" || isTypingKey(event)) setFieldMenu(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [fieldMenu]);

  const provider = draftProvider || defaultProvider;
  const settings = useAppStore((s) => s.settings);
  /** The model this task starts on: the pick made in the panel, else the one
   *  the settings default that agent to. Empty means the agent's own default —
   *  the only case the line calls «auto». */
  const model = draftModel || modelForProvider(settings, provider);
  /** Any agent has a `/` menu to offer — every harness this app drives speaks
   *  ACP, and announces its commands. */
  const skillsOffered = Boolean(provider);

  // A task's skill is the `/name` its first message opens with, so the menu is
  // the one a chat of that agent would open: its own commands and the folder's
  // skills. No session exists yet to announce it, so the server asks the agent
  // itself — the built-in one reads its `SKILL.md` files, the rest answer from
  // a throwaway session it starts and disposes.
  useEffect(() => {
    if (!skillsOffered || !cwd) {
      setSkills([]);
      setSkillsLoading(false);
      return;
    }
    let live = true;
    setSkillsLoading(true);
    void api
      .agentCommands(provider, cwd)
      .then((found) => {
        // The composer's own shape: `off` skills are already gone, a hidden one
        // stays (hidden means out of the model's prompt, not out of the menu),
        // and sanitizing and ordering happen here exactly as in a chat.
        if (live) setSkills(mergeSlashCommands(found, t));
      })
      .catch(() => {
        if (live) setSkills([]);
      })
      .finally(() => {
        if (live) setSkillsLoading(false);
      });
    return () => {
      live = false;
    };
  }, [provider, skillsOffered, cwd, t]);

  // Another agent offers another set of models: a pick made for one of them
  // means nothing on the next, so the form starts over with the agent default.
  // A form opened on a task keeps what that task stands on — the reset below
  // is for an agent switched by hand, not for the opening itself.
  const openedRef = useRef(true);
  useEffect(() => {
    if (openedRef.current) openedRef.current = false;
    else {
      setDraftModel("");
      setDraftParams({});
    }
    setTaskModels([]);
    setTaskParams([]);
    setParamsByModel({});
    if (!provider || !showModelPicker) return;
    let live = true;
    void loadTaskCatalog(provider)
      .then((catalog) => {
        if (!live) return;
        setTaskModels(catalog.models);
        // No model picked: the catalogue's params describe the agent default.
        setTaskParams(catalog.params);
      })
      .catch(() => {
        if (!live) return;
        setTaskModels([]);
        setTaskParams([]);
      });
    return () => {
      live = false;
    };
  }, [provider, showModelPicker]);

  // Effort, fast mode and the rest belong to a model: they are read from the
  // schema the agent reports for the model the task will start on — the same
  // menu a chat's composer opens from its model chip.
  useEffect(() => {
    if (!provider || !showModelPicker) return;
    let live = true;
    setParamsLoadingFor(draftModel || null);
    void (draftModel
      ? loadTaskModelParams(provider, draftModel)
      : loadTaskCatalog(provider).then((catalog) => catalog.params)
    )
      .then((params) => {
        if (!live) return;
        setTaskParams(params);
        setParamsByModel((prev) => ({ ...prev, [draftModel]: params }));
      })
      .catch(() => {
        if (live) setTaskParams([]);
      })
      .finally(() => {
        if (live) setParamsLoadingFor(null);
      });
    return () => {
      live = false;
    };
  }, [provider, draftModel, showModelPicker]);

  /** Load one model's params for its ⋯ flyout (the loader covers the wait). */
  const loadParamsFor = (modelValue: string) => {
    if (!provider || paramsByModel[modelValue]) return;
    setParamsLoadingFor(modelValue);
    void (modelValue
      ? loadTaskModelParams(provider, modelValue)
      : loadTaskCatalog(provider).then((catalog) => catalog.params)
    )
      .then((params) => setParamsByModel((prev) => ({ ...prev, [modelValue]: params })))
      .catch(() => setParamsByModel((prev) => ({ ...prev, [modelValue]: [] })))
      .finally(() => setParamsLoadingFor(null));
  };

  /** Params picked for a model: picking them also picks that model. */
  const applyTaskParams = (targetModel: string, next: Record<string, string>) => {
    setDraftModel(targetModel);
    setDraftParams(next);
  };

  // A `/` opens the menu anywhere in the description: at its opening every
  // command is offered (the agent expands that one itself), and after other
  // words only the skills — the commands that mean something as the message's
  // first token are not one — exactly as in a chat's composer.
  const slashCtx = useMemo(() => getSlashContext(draft, caret), [draft, caret]);
  const matchingSkills = useMemo(
    () =>
      slashCtx
        ? filterSlashCommands(skills, slashCtx.query, {
            midPromptSkillOnly: slashCtx.midPrompt,
          })
        : [],
    [skills, slashCtx],
  );
  const skillMenuOpen =
    skillsOffered &&
    !skillMenuDismissed &&
    slashCtx !== null &&
    (skillsLoading || matchingSkills.length > 0);

  // Every new query starts the highlight over; leaving the token re-arms the
  // menu an Escape had closed.
  useEffect(() => {
    setSkillIndex(0);
    setSkillKeyboardNav(false);
  }, [slashCtx?.query]);
  useEffect(() => {
    if (!slashCtx) setSkillMenuDismissed(false);
  }, [slashCtx]);

  /** Put `/name ` in place of the half-written token and keep the caret after it. */
  const insertSkill = (skill: SlashCommandDto) => {
    const insertion = buildSlashInsertion(skill);
    const start = slashCtx?.start ?? 0;
    const end = Math.max(start, caret);
    const caretAfter = start + insertion.length;
    setDraft(draft.slice(0, start) + insertion + draft.slice(end));
    setCaret(caretAfter);
    setSkillMenuDismissed(true);
    const input = inputRef.current;
    if (input) {
      // The new value lands with the next paint; the caret follows it.
      requestAnimationFrame(() => {
        input.focus();
        input.setSelectionRange(caretAfter, caretAfter);
      });
    }
  };

  // The form is opened by a "+" (or by a card's pencil), so the caret belongs
  // in it — at the end of a task's own text, where the rewrite starts.
  const seedText = seed?.text ?? "";
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    if (seedText) input.setSelectionRange(seedText.length, seedText.length);
  }, [inputRef, seedText]);

  // Live, not on unmount: the board is unmounted by a trip to a task's chat,
  // and what was being written has to be in the registry by then. A form that
  // is cancelled or created clears its entry on its own way out.
  useEffect(() => {
    if (!persistDraft) return;
    setComposerDraft(draftKey, draft);
  }, [draftKey, draft, persistDraft]);

  // A press outside only drops a form that costs nothing to drop: this ref is
  // how the page sees that there is text (or a pasted file) to protect — or an
  // agent, model or params picked for the task, which the empty text hides.
  useEffect(() => {
    dirtyRef.current =
      draft.trim().length > 0 ||
      pasteOffer !== null ||
      files.length > 0 ||
      draftProvider !== "" ||
      draftModel !== "" ||
      Object.keys(draftParams).length > 0;
  }, [dirtyRef, draft, pasteOffer, files, draftProvider, draftModel, draftParams]);

  // The previews are object URLs of files the user picked: nothing else
  // releases them, so a dismissed form (or a board left behind) must.
  const filesRef = useRef(files);
  filesRef.current = files;
  useEffect(
    () => () => {
      for (const entry of filesRef.current) {
        if (entry.url) URL.revokeObjectURL(entry.url);
      }
    },
    [],
  );

  /** Put text into the description over a range, the caret left after it —
   *  where the paste that text came from would have landed. */
  const insertDraftText = (insertion: string, at: { start: number; end: number } | null) => {
    const range = at ?? { start: draft.length, end: draft.length };
    const start = Math.min(Math.max(range.start, 0), draft.length);
    const end = Math.min(Math.max(range.end, start), draft.length);
    setDraft(`${draft.slice(0, start)}${insertion}${draft.slice(end)}`);
    const after = start + insertion.length;
    // An offer still waiting for its answer holds a range in this text: what is
    // written before it moves it along, so the block still lands where it was
    // pasted.
    const offered = pasteAtRef.current;
    if (offered) {
      const delta = insertion.length - (end - start);
      const move = (pos: number) => (pos >= end ? pos + delta : pos >= start ? after : pos);
      pasteAtRef.current = { start: move(offered.start), end: move(offered.end) };
    }
    setCaret(after);
    requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      input.setSelectionRange(after, after);
    });
  };

  /** A big paste waits for the answer; a second one does not replace (and so
   *  lose) the first — that one goes in where it was pasted, and the new block
   *  is offered for the range this paste replaced. */
  const offerPasteAsFile = (pasted: string, at: { start: number; end: number }) => {
    let next = at;
    if (pasteOffer !== null) {
      const prev = pasteOffer;
      const prevAt = pasteAtRef.current ?? { start: next.start, end: next.start };
      insertDraftText(prev, prevAt);
      const shift = prev.length;
      const prevStart = Math.min(prevAt.start, prevAt.end);
      const prevEnd = Math.max(prevAt.start, prevAt.end);
      const move = (pos: number) =>
        pos >= prevEnd ? pos + shift : pos >= prevStart ? prevStart + shift : pos;
      next = { start: move(at.start), end: move(at.end) };
    }
    pasteAtRef.current = next;
    setPasteOffer(pasted);
  };

  /** The offer taken as text: the block goes back in where the paste replaced. */
  const pasteOfferAsText = () => {
    if (pasteOffer === null) return;
    const block = pasteOffer;
    const at = pasteAtRef.current;
    setPasteOffer(null);
    pasteAtRef.current = null;
    insertDraftText(block, at);
  };

  /** The offer taken as a file: the block becomes a chip of the task — uploaded
   *  with it — and the description keeps its name. No room for another file
   *  means the block goes in as text: the paste itself is never dropped. */
  const pasteOfferAsFile = () => {
    if (pasteOffer === null) return;
    const block = pasteOffer;
    const at = pasteAtRef.current;
    setPasteOffer(null);
    pasteAtRef.current = null;
    if (files.length >= MAX_TASK_FILES) {
      insertDraftText(block, at);
      return;
    }
    fileSeq.current += 1;
    const name = pastedTextFileName();
    setFiles((prev) =>
      [
        ...prev,
        {
          id: `task-file-${fileSeq.current}`,
          name,
          file: new File([block], name, { type: "text/plain" }),
        },
      ].slice(0, MAX_TASK_FILES),
    );
    insertDraftText(name, at);
  };

  /** Clipboard text, put in at the caret: the field's own paste is the
   *  browser's, which the menu that replaced it has to do itself. A clipboard
   *  holding no text but a file copied in the file manager is the case the
   *  browser keeps to itself — see the chat's `pasteIntoComposer` — so the
   *  server, on this machine, names the file and it is attached by its path. */
  const pasteFromClipboard = async () => {
    let text = "";
    try {
      text = await navigator.clipboard.readText();
    } catch {
      text = ""; // no clipboard permission, or no such API: ask for files
    }
    if (!text) {
      const copied = await api.clipboardFiles().catch(() => ({ files: [] }));
      if (copied.files?.length) addServerFiles(copied.files);
      return;
    }
    const el = inputRef.current;
    const start = Math.min(el?.selectionStart ?? caret, draft.length);
    const end = Math.max(start, Math.min(el?.selectionEnd ?? start, draft.length));
    // A wall of text is offered as a file first, exactly as Ctrl+V offers it.
    if (isLargePastedText(text)) offerPasteAsFile(text, { start, end });
    else insertDraftText(text, { start, end });
  };

  /** Put the names of the files just attached into the description, at the
   *  caret, and leave it after them — the same place a skill lands. */
  const insertFileNames = (names: string[]) => {
    if (names.length === 0) return;
    const at = Math.min(Math.max(caret, 0), draft.length);
    const before = draft.slice(0, at);
    const pad = before && !/\s$/.test(before) ? " " : "";
    insertDraftText(`${pad}${names.join(" ")}`, { start: at, end: at });
  };

  /** Add drafts to the row, dropping whatever goes past the ceiling — and the
   *  previews of what was dropped with it. */
  const appendDrafts = (created: DraftFile[]) => {
    const room = Math.max(0, MAX_TASK_FILES - files.length);
    for (const entry of created.slice(room)) {
      if (entry.url) URL.revokeObjectURL(entry.url);
    }
    const added = created.slice(0, room);
    if (added.length === 0) return;
    setFiles((prev) => [...prev, ...added].slice(0, MAX_TASK_FILES));
    // The description says what the task starts on, the way the chat composer
    // does: a chip below the box is not part of what the agent is told.
    insertFileNames(added.map((entry) => entry.name));
  };

  /** Pick up files from the file input or the clipboard (a screenshot, a PDF). */
  const addFiles = (picked: File[]) => {
    if (!picked.length) return;
    appendDrafts(
      picked.map((file) => {
        fileSeq.current += 1;
        return {
          id: `task-file-${fileSeq.current}`,
          name: file.name,
          file,
          url: file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined,
        };
      }),
    );
  };

  /** A file dragged in from the file manager belongs to this form: the board is
   *  a set of places and this one is where a file can be attached. Taken
   *  anywhere on the page, because the form itself is a thin strip of one lane
   *  — and taken at all only while the form is open. Without taking the drop
   *  the browser opens the file in the window instead, replacing the board with
   *  itself; the page swallows what no open form can use. */
  const addFilesRef = useRef(addFiles);
  addFilesRef.current = addFiles;
  useEffect(() => {
    const onDragOver = (e: DragEvent) => {
      if (!dragHasFiles(e.dataTransfer)) return;
      // Without this the drop is refused and the browser navigates to the file.
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    };
    const onDrop = (e: DragEvent) => {
      if (!dragHasFiles(e.dataTransfer)) return;
      e.preventDefault();
      const dropped = Array.from(e.dataTransfer?.files ?? []);
      if (dropped.length) addFilesRef.current(dropped);
    };
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  /** A file picked on the server is already on its disk: there is nothing to
   *  upload, the task only has to carry its path into the first turn. */
  const addServerFiles = (picked: PendingAttachment[]) => {
    if (!picked.length) return;
    appendDrafts(
      picked.map((entry) => {
        fileSeq.current += 1;
        return { id: `task-file-${fileSeq.current}`, name: entry.name, path: entry.path };
      }),
    );
  };

  /** The names the description paints as links — one per attached file. */
  const fileNames = useMemo(() => files.map((entry) => entry.name), [files]);

  /** A click on a file's name in the description opens that file: the chip
   *  under the field is not the only door. */
  const openDraftFile = (name: string) => {
    const entry = files.find((f) => f.name === name);
    if (!entry) return;
    if (entry.url) {
      setViewingFile({ name: entry.name, url: entry.url, size: entry.file?.size ?? 0 });
    } else if (entry.file) {
      setViewingFile({
        name: entry.name,
        url: URL.createObjectURL(entry.file),
        size: entry.file.size,
        blob: true,
      });
    } else if (entry.path) {
      setViewingFile({
        name: entry.name,
        url: `/api/fs/file?path=${encodeURIComponent(entry.path)}`,
        size: 0,
      });
    }
  };

  const closeViewer = () => {
    if (viewingFile?.blob) URL.revokeObjectURL(viewingFile.url);
    setViewingFile(null);
  };

  const removeFile = (id: string) => {
    const gone = files.find((entry) => entry.id === id);
    if (gone?.url) URL.revokeObjectURL(gone.url);
    setFiles((prev) => prev.filter((entry) => entry.id !== id));
  };

  const submit = () => {
    // An offer still waiting for its answer is not lost by pressing Create: no
    // choice means «paste as text», and the block goes back into the very range
    // the paste replaced — the chat composer's rule.
    const description =
      pasteOffer === null
        ? draft
        : spliceComposerText(draft, pasteOffer, pasteAtRef.current);
    void onSubmit(
      cwd,
      description,
      files.flatMap((entry) => (entry.file ? [entry.file] : [])),
      files.flatMap((entry) => (entry.path ? [{ name: entry.name, path: entry.path }] : [])),
      draftProvider || defaultProvider,
      showModelPicker ? model : "",
      showModelPicker ? draftParams : {},
    );
  };

  // The box follows its own text: taller for what is typed, short again when
  // the draft is cleared. Sized after every draft change, so a restored draft
  // comes back at the height it needs rather than clipped to one line.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(Math.max(el.scrollHeight, TEXTAREA_MIN_PX), TEXTAREA_MAX_PX)}px`;
  }, [draft]);

  const attachSourceLabels: Record<AttachSource, string> = {
    device: t("chat.attachPickDevice"),
    server: t("chat.attachPickServer"),
  };
  const otherAttachSource: AttachSource = attachSource === "server" ? "device" : "server";

  const openAttachSource = (source: AttachSource) => {
    if (source === "server") {
      setAttachDialogOpen(true);
      return;
    }
    const input = fileInputRef.current;
    if (!input) return;
    // Re-picking the same file must fire onChange again.
    input.value = "";
    input.click();
  };

  /** A press already opened the other source: the click that follows it — a
   *  right-click's, or a hold's on a touch screen — must not open the default
   *  one on top of it. */
  const otherOpenedRef = useRef(false);
  const holdTimerRef = useRef<number | null>(null);

  const cancelHold = () => {
    if (holdTimerRef.current === null) return;
    window.clearTimeout(holdTimerRef.current);
    holdTimerRef.current = null;
  };
  useEffect(() => cancelHold, []);

  const openOtherSource = () => {
    otherOpenedRef.current = true;
    openAttachSource(otherAttachSource);
  };

  const onAttachPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    otherOpenedRef.current = false;
    // Only a finger holds: a mouse and a pen have a right button for this.
    if (e.pointerType !== "touch") return;
    cancelHold();
    holdTimerRef.current = window.setTimeout(() => {
      holdTimerRef.current = null;
      if (otherOpenedRef.current) return;
      openOtherSource();
    }, ATTACH_HOLD_MS);
  };

  /** What the task starts on, as the line states it: agent, model, and «starts
   *  by itself» only while that is on — an off switch is not news. */
  const startSummary = [
    agentOptions.find((agent) => agent.id === provider)?.label ?? "",
    model
      ? modelDisplayName(
          model,
          taskModels.find((entry) => entry.value === model)?.name,
          t("models.auto"),
        )
      : t("models.auto"),
    ...(showAutoStart && createAutoStart ? [t("chat.boardAutoStart")] : []),
  ]
    .filter(Boolean)
    .join(" · ");

  /** The panel the info line opens, the box it hangs from, and where it was
   *  finally placed (measured, so it never runs off the window). */
  const [startPanel, setStartPanel] = useState<{ rect: DOMRect } | null>(null);
  const [startPanelPos, setStartPanelPos] = useState<{ left: number; top: number } | null>(null);
  const startPanelRef = useRef<HTMLDivElement>(null);
  const startLineRef = useRef<HTMLButtonElement>(null);

  /** Open the controls over the line they state: the panel hangs from that
   *  line's own box — under it where the form sits high on the board, over it
   *  where the lane has run to the bottom of the window. */
  const openStartPanel = () => {
    const rect = startLineRef.current?.getBoundingClientRect();
    if (!rect) return;
    setStartPanel({ rect });
  };

  useLayoutEffect(() => {
    if (!startPanel) {
      setStartPanelPos(null);
      return;
    }
    const el = startPanelRef.current;
    if (!el) return;
    const { rect } = startPanel;
    const height = el.offsetHeight;
    const left = Math.max(
      12,
      Math.min(rect.left, window.innerWidth - el.offsetWidth - 12),
    );
    let top = rect.bottom + 6;
    if (top + height > window.innerHeight - 12) top = rect.top - height - 6;
    setStartPanelPos({ left, top: Math.max(12, top) });
  }, [startPanel]);

  // A press outside the panel — or on the line that opened it — closes it; so
  // does Escape, the same answer the board's other menus give.
  useEffect(() => {
    if (!startPanel) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (startPanelRef.current?.contains(target)) return;
      if (startLineRef.current?.contains(target)) return;
      // The pickers in the panel hang their menus in portals of their own: a
      // press inside one chooses, it must not drop the panel underneath — the
      // menu would unmount on the press and the click would land nowhere.
      if (target instanceof Element && target.closest('[role="dialog"], [role="listbox"]')) return;
      setStartPanel(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setStartPanel(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [startPanel]);

  return (
    <div ref={boxRef} className={styles.composer}>
      {/* Skills the folder offers, offered before the task exists: the pick
          hands the first message its `/name` and the agent expands it there. */}
      <div className={styles.composerText}>
        {/* The description's own text, painted: an attached file is named here
            by its name, and a textarea cannot colour a range of its text. */}
        <div ref={mirrorRef} className={styles.composerMirror} aria-hidden>
          {splitLinkNames(draft, fileNames).map((part, i) =>
            part.link ? (
              <span
                key={i}
                className={styles.composerMirrorLink}
                title={t("chat.viewFile")}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => openDraftFile(part.text)}
              >
                {part.text}
              </span>
            ) : (
              <span key={i}>{part.text}</span>
            ),
          )}
          {draft.endsWith("\n") ? "\u200b" : null}
        </div>
      <textarea
        ref={inputRef}
        className={styles.composerInput}
        rows={1}
        value={draft}
        onScroll={(e) => {
          // One text, two boxes: the painted copy follows the one the caret is in.
          const mirror = mirrorRef.current;
          if (!mirror) return;
          mirror.scrollTop = e.currentTarget.scrollTop;
          mirror.scrollLeft = e.currentTarget.scrollLeft;
        }}
        placeholder={t("chat.boardTaskPlaceholder")}
        aria-label={t("chat.boardTaskPlaceholder")}
        onChange={(e) => {
          setDraft(e.target.value);
          setCaret(e.target.selectionStart ?? e.target.value.length);
        }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
        onContextMenu={(e) => {
          // Words the reader picked belong to the browser: its own menu copies
          // them. The quick commands are for the empty field, where the press
          // drops a caret — exactly the rule the chat's composer keeps.
          const el = e.currentTarget;
          if (el.selectionStart !== el.selectionEnd) return;
          if (!modePicker) return;
          e.preventDefault();
          setFieldMenu({ x: e.clientX, y: e.clientY });
        }}
        onPaste={(e) => {
          const pasted = clipboardFiles(e.clipboardData);
          if (pasted.length) {
            e.preventDefault();
            addFiles(pasted);
            return;
          }
          // A wall of pasted text would swamp the description (and the task),
          // so it is offered as a file first — the chat composer's own rule;
          // anything shorter is left to the browser.
          const text = e.clipboardData?.getData("text/plain") ?? "";
          if (!isLargePastedText(text)) return;
          e.preventDefault();
          const start = e.currentTarget.selectionStart ?? draft.length;
          const end = e.currentTarget.selectionEnd ?? start;
          offerPasteAsFile(text, { start, end });
        }}
        onKeyDown={(e) => {
          // Every key counts: the mode shortcut is a press Shift makes alone,
          // and Shift+«Ж» is a capital letter.
          shiftMode.onKeyDown(e);
          // The menu holds the arrows, Enter and Escape while it is open, the
          // way the chat composer's does — those keys would otherwise send or
          // dismiss the task under a list the user is reading.
          if (skillMenuOpen && !skillsLoading && matchingSkills.length > 0) {
            const active = Math.min(skillIndex, matchingSkills.length - 1);
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const step = e.key === "ArrowDown" ? 1 : -1;
              setSkillKeyboardNav(true);
              setSkillIndex(
                (active + step + matchingSkills.length) % matchingSkills.length,
              );
              return;
            }
            if (e.key === "Enter" || e.key === "Tab") {
              e.preventDefault();
              insertSkill(matchingSkills[active]);
              return;
            }
            if (e.key === "Escape") {
              e.preventDefault();
              setSkillMenuDismissed(true);
              return;
            }
          }
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            submit();
          }
          if (e.key === "Escape") onCancel();
        }}
        onKeyUp={shiftMode.onKeyUp}
      />
      </div>
      {/* The chat composer's offer, over the field it was pasted into: the
          block becomes a file of the task, or the text itself. */}
      {pasteOffer !== null && (
        <div
          className={styles.pasteOffer}
          role="group"
          aria-label={t("chat.pasteAsFileTitle")}
        >
          <span className={styles.pasteOfferCopy}>
            <span className={styles.pasteOfferTitle}>{t("chat.pasteAsFileTitle")}</span>
            <span className={styles.pasteOfferHint}>{t("chat.pasteAsFileHint")}</span>
          </span>
          <span className={styles.pasteOfferActions}>
            <button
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
      {fileMenu
        ? createPortal(
            <div
              className={styles.menu}
              style={{ left: fileMenu.x, top: fileMenu.y }}
              role="menu"
              aria-label={fileMenu.entry.name}
            >
              <button
                type="button"
                role="menuitem"
                className={styles.menuItem}
                onClick={() => {
                  const name = fileMenu.entry.name;
                  setFileMenu(null);
                  void navigator.clipboard
                    .writeText(name)
                    .then(() => showToast(t("common.toastCopied"), { tone: "success" }))
                    .catch(() => {});
                }}
              >
                {t("chat.copyAttachmentLink")}
              </button>
            </div>,
            document.body,
          )
        : null}
      <SlashCommandMenu
        open={skillMenuOpen}
        commands={matchingSkills}
        activeIndex={Math.min(skillIndex, Math.max(0, matchingSkills.length - 1))}
        scrollActiveIntoView={skillKeyboardNav}
        anchorRef={inputRef}
        loading={skillsLoading}
        loadingLabel={t("common.slashCommandsLoading")}
        onSelect={insertSkill}
        onActiveIndexChange={(index) => {
          setSkillKeyboardNav(false);
          setSkillIndex(index);
        }}
      />
      {files.length ? (
        <div className={styles.composerFiles}>
          {files.map((entry) => (
            <span
              key={entry.id}
              className={styles.fileChip}
              onContextMenu={(e) => {
                // The link that names this file is one press away — the same
                // name the description says, not the path behind it.
                e.preventDefault();
                e.stopPropagation();
                setFileMenu({ x: e.clientX, y: e.clientY, entry });
              }}
            >
              {entry.url ? (
                <img className={styles.fileThumb} src={entry.url} alt="" />
              ) : (
                <svg
                  className={styles.fileGlyph}
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  aria-hidden
                >
                  <path
                    d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              )}
              <span className={styles.fileName}>{entry.name}</span>
              <button
                type="button"
                className={styles.fileRemove}
                title={t("chat.removeFile")}
                aria-label={t("chat.removeFile")}
                onClick={() => removeFile(entry.id)}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      ) : null}

      <input
        ref={fileInputRef}
        className={styles.fileInput}
        type="file"
        multiple
        aria-label={t("chat.boardAttachFile")}
        onChange={(e) => {
          addFiles(Array.from(e.target.files ?? []));
          // Clear it so the same file can be picked again after being
          // removed from the row.
          e.target.value = "";
        }}
      />
      <AttachDialog
        open={attachDialogOpen}
        initialDir={cwd}
        onClose={() => setAttachDialogOpen(false)}
        onAttach={addServerFiles}
      />
      {viewingFile
        ? createPortal(
            <FileViewer file={viewingFile} onClose={closeViewer} />,
            document.body,
          )
        : null}

      {/* The paperclip takes the line above: it is not one of the values the
          task starts on, and sharing their line pushed the info and the two
          actions onto a second one. Here the chips and the buttons read as one
          row — what is said and what it does — with the attach button over
          them, where a hand looks for files before it looks at the values. */}
      <div className={styles.composerTools}>
        <button
          ref={attachBtnRef}
          type="button"
          className={styles.attachFile}
          aria-label={attachSourceLabels[attachSource]}
          title={`${attachSourceLabels[attachSource]} · ${t("chat.attachSwapHint", {
            other: attachSourceLabels[otherAttachSource],
          })}`}
          onPointerDown={onAttachPointerDown}
          onPointerUp={cancelHold}
          onPointerCancel={cancelHold}
          onPointerLeave={cancelHold}
          onClick={() => {
            if (otherOpenedRef.current) {
              otherOpenedRef.current = false;
              return;
            }
            openAttachSource(attachSource);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            if (otherOpenedRef.current) {
              otherOpenedRef.current = false;
              return;
            }
            openOtherSource();
          }}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
            <path
              d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
        {/* Right of the paperclip, the way the chat's field shows it. */}
        {modeChip}
        {/* A rest on the paperclip offers the modes — the chat field's own
            gesture, and the button's clips and clicks stay as they were. */}
        {modePicker ? (
          <ModeHoverMenu
            anchorRef={attachBtnRef}
            mode={modePicker.value}
            onPick={modePicker.onChange}
          />
        ) : null}
      </div>

      {/* Everything the task starts on, stated in words — the agent, the model,
          and whether it goes off by itself. These are read far more often than
          they are changed, so they cost one line of text and no control at
          all; the press opens the panel that sets them, where the same pickers
          stand at the size a control is set at. */}
      <div className={styles.composerFooter}>
        <button
          ref={startLineRef}
          type="button"
          className={styles.startInfo}
          title={startSummary}
          aria-haspopup="dialog"
          aria-expanded={startPanel != null}
          aria-label={`${t("chat.boardTaskStart")}: ${startSummary}`}
          onClick={() => {
            if (startPanel) setStartPanel(null);
            else openStartPanel();
          }}
        >
          {startSummary}
        </button>
        <div className={styles.composerButtons}>
          <button type="button" className={styles.ghostBtn} onClick={onCancel}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className={styles.primaryBtn}
            disabled={(!draft.trim() && pasteOffer === null) || busy}
            onClick={submit}
          >
            {submitLabel}
          </button>
        </div>
      </div>

      {/* The same settings as controls, in the panel the info line opens — real
          ones, with their menus and chevrons, but at the size of a row: the
          panel is a convenience beside the form, not a settings page, and a
          page-sized control set on a 264px lane swallowed the lane. */}
      {startPanel
        ? createPortal(
            <div
              ref={startPanelRef}
              className={styles.startPanel}
              style={{
                left: startPanelPos?.left ?? 0,
                top: startPanelPos?.top ?? 0,
                visibility: startPanelPos ? "visible" : "hidden",
              }}
              role="dialog"
              aria-label={t("chat.boardTaskStart")}
            >
              {showAgentPicker && agentOptions.length ? (
                <div className={styles.startRow}>
                  <span className={styles.startRowLabel}>{t("chat.boardTaskAgent")}</span>
                  <OptionPicker
                    dense
                    variant="compact"
                    placement="up"
                    menuTitle={t("chat.boardTaskAgent")}
                    placeholder={t("common.pickAgent")}
                    value={draftProvider || defaultProvider || ""}
                    options={agentOptions.map((agent) => ({
                      value: agent.id,
                      label: agent.label,
                    }))}
                    onChange={(value) => setDraftProvider(value as AgentProvider)}
                  />
                </div>
              ) : null}
              {showModelPicker && taskModels.length ? (
                <div className={styles.startRow}>
                  <span className={styles.startRowLabel}>{t("common.model")}</span>
                  <ModelPicker
                    dense
                    model={model}
                    models={taskModels}
                    params={taskParams}
                    paramValues={draftParams}
                    paramsByModel={paramsByModel}
                    paramsLoading={paramsLoadingFor != null}
                    paramsLoadingFor={paramsLoadingFor ?? undefined}
                    showParamsMenu={showModelParams}
                    placement="up"
                    variant="compact"
                    onChange={(value) => setDraftModel(value)}
                    onParamsOpen={(value) => loadParamsFor(value)}
                    onParamsChange={(target, next) => applyTaskParams(target, next)}
                  />
                </div>
              ) : null}
              {showAutoStart ? (
                <button
                  type="button"
                  role="switch"
                  aria-checked={createAutoStart}
                  className={`${styles.startRow} ${styles.startSwitch}${
                    createAutoStart ? ` ${styles.switchOn}` : ""
                  }`}
                  onClick={() => toggleBoardAutoStart("create")}
                >
                  {t("chat.boardAutoStart")}
                  <span className={`${styles.switchTrack} ${styles.switchTrackSmall}`} aria-hidden>
                    <span className={styles.switchKnob} />
                  </span>
                </button>
              ) : null}
            </div>,
            document.body,
          )
        : null}
      {fieldMenu
        ? createPortal(
            <div
              className={styles.menu}
              style={{ left: fieldMenu.x, top: fieldMenu.y }}
              role="menu"
            >
              {modePicker ? (
                <>
                  <div className={styles.menuHead}>{t("chat.modeSection")}</div>
                  {COMPOSER_MODES.map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      role="menuitem"
                      className={styles.menuItem}
                      aria-current={modePicker.value === mode ? "true" : undefined}
                      onClick={() => {
                        modePicker.onChange(mode);
                        setFieldMenu(null);
                      }}
                    >
                      <span className={styles.modeDot} data-composer-mode={mode} aria-hidden />
                      <span className={styles.menuModeLabel}>
                        {t(COMPOSER_MODE_LABEL_KEY[mode])}
                      </span>
                      {modePicker.value === mode ? (
                        <span className={styles.menuModeCheck} aria-hidden>
                          ✓
                        </span>
                      ) : null}
                    </button>
                  ))}
                  <div className={styles.menuDivider} aria-hidden />
                </>
              ) : null}
              {/* The basic rows an empty press is looked at for — the very four
                  the chat's field offers, with their glyphs and their keys,
                  doing what the browser would do if its own menu were here. */}
              {(
                [
                  {
                    id: "paste",
                    label: t("chat.paste"),
                    icon: <IconPaste />,
                    run: () => void pasteFromClipboard(),
                  },
                  {
                    id: "selectAll",
                    label: t("chat.selectAll"),
                    icon: <IconSelectAll />,
                    run: () => {
                      const el = inputRef.current;
                      if (!el) return;
                      el.focus({ preventScroll: true });
                      el.setSelectionRange(0, el.value.length);
                      setCaret(el.value.length);
                    },
                  },
                  {
                    id: "undo",
                    label: t("chat.undo"),
                    icon: <IconUndo />,
                    // The field's undo stack is the browser's: the row reaches
                    // it the way the chat's does — its own history is not ours
                    // to keep.
                    run: () => stepFieldHistory("undo"),
                  },
                  {
                    id: "redo",
                    label: t("chat.redo"),
                    icon: <IconRedo />,
                    run: () => stepFieldHistory("redo"),
                  },
                ] as const
              ).map((row) => (
                <button
                  key={row.id}
                  type="button"
                  role="menuitem"
                  className={styles.menuItem}
                  onClick={() => {
                    setFieldMenu(null);
                    row.run();
                  }}
                >
                  {row.icon}
                  <span className={styles.menuModeLabel}>{row.label}</span>
                  {showEditShortcuts ? (
                    <span className={styles.menuShortcut}>
                      {composerEditShortcuts()[row.id]}
                    </span>
                  ) : null}
                </button>
              ))}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
});

/**
 * The board's own shape while its data is on the way: the project rail and the
 * lanes it will hold, drawn as shimmer bars. Without it the wait reads as an
 * empty board and the cards then pop in out of nowhere.
 */
function BoardSkeleton({ lanes, railFolded }: { lanes: number; railFolded: boolean }) {
  const t = useT();
  return (
    <div className={styles.page} role="status" aria-label={t("common.loading")}>
      <div className={styles.body}>
        <aside className={`${styles.rail}${railFolded ? ` ${styles.railHidden}` : ""}`}>
          <div className={styles.railList}>
            {[62, 44, 70, 52, 38].map((width, row) => (
              <div key={row} className={styles.railRow}>
                <span className={`${styles.railItem} ${styles.skeletonRailRow}`}>
                  <span
                    className={styles.skeletonBar}
                    style={{ "--w": `${width}%` } as CSSProperties}
                  />
                </span>
              </div>
            ))}
          </div>
        </aside>
        <div className={styles.columns}>
          {Array.from({ length: lanes }, (_, lane) => (
            <section key={lane} className={styles.column}>
              <div className={styles.columnHead}>
                <span className={`${styles.skeletonBar} ${styles.skeletonLaneTitle}`} />
              </div>
              <div className={styles.columnBody}>
                {[0, 1, 2].map((card) => (
                  <div key={card} className={styles.skeletonCard}>
                    <span className={`${styles.skeletonBar} ${styles.skeletonChip}`} />
                    <span
                      className={styles.skeletonBar}
                      style={{ "--w": card === 1 ? "72%" : "90%" } as CSSProperties}
                    />
                    <span
                      className={styles.skeletonBar}
                      style={{ "--w": card === 1 ? "54%" : "66%" } as CSSProperties}
                    />
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}

export function BoardPage({ boardId: boardIdProp }: { boardId?: string } = {}) {
  // The shell hands the id over as a prop; the route element inside <Routes>
  // reaches it through params. Both exist because AppShell switches pages by
  // pathname, while the route tree only keeps the path from falling through.
  const { boardId: routeBoardId = "" } = useParams();
  const boardId = boardIdProp ?? routeBoardId;
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const t = useT();

  const boards = useAppStore((s) => s.boards);
  const board = boards.find((b) => b.id === boardId) ?? null;
  /** The board's folder tags, keyed by canonical cwd (a board from before they
   *  existed carries none). */
  const folderTags = board?.folderTags ?? {};
  /** Folders whose tasks run one after another, keyed by canonical cwd. */
  const folderAutoRun = board?.folderAutoRun;
  /** Folders whose Wait prompts wait behind the folder's running task. */
  const folderWaitQueue = board?.folderWaitQueue;
  const tasks = useAppStore((s) => s.boardSessions);
  const inflightBySession = useAppStore((s) => s.inflightBySession);
  const promptQueue = useAppStore((s) => s.promptQueue);
  const removeQueuedPrompt = useAppStore((s) => s.removeQueuedPrompt);
  const defaultCwd = useAppStore((s) => s.settings.defaultCwd ?? "");
  const preferredProvider = useAppStore((s) => s.settings.defaultProvider ?? null);
  /** What a card's model chip falls back to while nothing is pinned to it. */
  const defaultModel = useAppStore((s) => s.settings.defaultModel ?? "");
  const defaultModelByProvider = useAppStore((s) => s.settings.defaultModelByProvider);
  /** Look of the "Add task" placeholder an empty group offers (settings). */
  const boardAddCardStyle = useAppStore((s) => s.settings.boardAddCardStyle ?? "card");
  /** Whether the new-task form offers its agent picker (on unless switched off). */
  const taskAgentPicker = useAppStore((s) => s.settings.boardTaskAgentPicker !== false);
  /** The same switch, for the form's model and effort pickers. */
  const taskModelPicker = useAppStore((s) => s.settings.boardTaskModelPicker !== false);
  const taskEffortPicker = useAppStore((s) => s.settings.boardTaskEffortPicker !== false);
  /** First-message preview under a model-written card title (settings). */
  const boardShowFirstMessage = useAppStore((s) => s.settings.boardShowFirstMessage ?? true);
  /** Selection checkboxes on the cards; off hides them, Ctrl/Cmd-click selects. */
  const boardCardCheckboxes = useAppStore((s) => s.settings.boardCardCheckboxes ?? true);
  const saveSettings = useAppStore((s) => s.saveSettings);
  /** Which source the new-task form's paperclip opens on a plain click. */
  const attachDefaultSource: AttachSource =
    useAppStore((s) => s.settings.attachDefaultSource) === "server" ? "server" : "device";
  const adapters = useAppStore((s) => s.adapters);
  const agentAvailability = useAppStore((s) => s.agentAvailability);
  const refreshBoardSessions = useAppStore((s) => s.refreshBoardSessions);
  const setOpenBoardId = useAppStore((s) => s.setOpenBoardId);
  const createBoardTask = useAppStore((s) => s.createBoardTask);
  const setTaskDone = useAppStore((s) => s.setTaskDone);
  const setTaskColumn = useAppStore((s) => s.setTaskColumn);
  const setTaskFavorite = useAppStore((s) => s.setTaskFavorite);
  const setTaskProvider = useAppStore((s) => s.setTaskProvider);
  // A board task is a chat, so its prompt mode is the chat's own — the same map
  // the composer writes, keyed by the session id the card already is.
  const composerModes = useAppStore((s) => s.composerModes);
  const setComposerMode = useAppStore((s) => s.setComposerMode);
  const updateBoardTask = useAppStore((s) => s.updateBoardTask);
  const deleteBoardTask = useAppStore((s) => s.deleteBoardTask);
  const setBoardFolders = useAppStore((s) => s.setBoardFolders);
  const setBoardFolderTag = useAppStore((s) => s.setBoardFolderTag);
  const setBoardFolderAutoRun = useAppStore((s) => s.setBoardFolderAutoRun);
  const setBoardFolderWaitQueue = useAppStore((s) => s.setBoardFolderWaitQueue);
  const reorderBoardTasks = useAppStore((s) => s.reorderBoardTasks);
  const selectSession = useAppStore((s) => s.selectSession);
  const sendPrompt = useAppStore((s) => s.sendPrompt);
  const warnIfHarnessNotConfigured = useAppStore((s) => s.warnIfHarnessNotConfigured);
  // Shared with the shell header, whose board title row carries the button that
  // opens this page's folders dialog.
  const foldersOpen = useAppStore((s) => s.boardFoldersOpen);
  const setFoldersOpen = useAppStore((s) => s.setBoardFoldersOpen);
  // The rail's fold: its strip is the only handle on it, and the flag outlives
  // the page — a reader who opens a card's chat comes back to the board they
  // left, rail still folded.
  const boardRailOpen = useAppStore((s) => s.boardRailOpen);
  const setBoardRailOpen = useAppStore((s) => s.setBoardRailOpen);
  const boardFilterCwd = useAppStore((s) => s.boardFilterCwd);
  /** The toolbar's heart: the board narrowed to its starred cards. */
  const boardFavoritesOnly = useAppStore((s) => s.boardFavoritesOnly);
  const favoritesOnly = boardId ? boardFavoritesOnly[boardId] === true : false;
  const setBoardFilterCwd = useAppStore((s) => s.setBoardFilterCwd);

  /** Agents for the task picker — the same shape the chat tree's picker takes. */
  const agentOptions = useMemo(
    () =>
      adapters.map((a) => ({
        id: a.id,
        label: a.label,
        online: isAgentUsable(agentAvailability, adapters, a.id),
      })),
    [adapters, agentAvailability],
  );

  /**
   * The agent a new task goes to unless the form says otherwise: the default
   * agent from settings while it is online, the first online one otherwise —
   * exactly what the new-chat picker preselects.
   */
  const defaultTaskProvider = useMemo(
    () => pickCreateProvider(agentAvailability, adapters, preferredProvider),
    [adapters, agentAvailability, preferredProvider],
  );

  const [newTaskPicker, setNewTaskPicker] = useState<{ x: number; y: number; cwd: string } | null>(
    null,
  );

  /** Folders made workspaces (stage badges, the folder menu). */
  const [workspaceCwd, setWorkspaceCwd] = useState<string | null>(null);
  const workspaces = useAppStore((s) => s.workspaces);
  const refreshWorkspaces = useAppStore((s) => s.refreshWorkspaces);
  const setWorkspaceEnabled = useAppStore((s) => s.setWorkspaceEnabled);
  useEffect(() => {
    void refreshWorkspaces();
  }, [refreshWorkspaces, boardId, board?.folders.length]);

  /**
   * The rail's narrowing belongs to its board: the store keeps the last pick
   * per board (the browser keeps the map across a reload), so switching boards
   * lands on the new board's own folder — or all projects.
   */
  const savedFilterCwd = boardId ? boardFilterCwd[boardId] ?? null : null;
  // A folder the board no longer holds and no card of it is left cannot narrow it.
  const filterCwd =
    savedFilterCwd &&
    board &&
    !board.folders.includes(savedFilterCwd) &&
    !tasks.some((task) => task.cwd === savedFilterCwd)
      ? null
      : savedFilterCwd;
  const setFilterCwd = (cwd: string | null) => {
    if (boardId) setBoardFilterCwd(boardId, cwd);
  };
  const [newTaskForm, setNewTaskForm] = useState<NewTaskForm | null>(() => {
    // The form the board was left with comes back — but only because its text
    // did: an empty form is nothing to come back to.
    const left = boardId ? composerFormByBoard[boardId] : undefined;
    return left && readComposerDraft(boardTaskDraftKey(boardId, left.cwd)) ? left : null;
  });
  /** The lane whose "+" is asking which project the new card belongs to. */
  const [laneMenu, setLaneMenu] = useState<{ x: number; y: number; columnId: string } | null>(
    null,
  );
  /** A lane's own menu: the free space of a column, right-clicked. */
  const [columnMenu, setColumnMenu] = useState<{
    x: number;
    y: number;
    columnId: string;
    name: string;
  } | null>(null);
  const [columnMenuPos, setColumnMenuPos] = useState<{ x: number; y: number } | null>(null);
  const [draft, setDraft] = useState("");
  /** Agent the form's picker shows; empty = the default agent of the settings. */
  const [draftProvider, setDraftProvider] = useState<AgentProvider | "">("");
  /** Bumped on every close, so a reopened form starts empty again. */
  const [composerEpoch, setComposerEpoch] = useState(0);
  const [creating, setCreating] = useState(false);
  /**
   * The mode the task being written will be sent in, and the chip's menu.
   * The mode belongs to the prompt, so it is picked where the prompt is written
   * — in Todo's form — instead of being hunted for on a card that already runs.
   */
  const [newTaskMode, setNewTaskMode] = useState<ComposerMode>("agent");
  const [newTaskModeMenu, setNewTaskModeMenu] = useState<{ x: number; bottom: number } | null>(
    null,
  );
  useEffect(() => {
    if (!newTaskModeMenu) return;
    const onDown = (event: globalThis.MouseEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest('[role="menu"]')) return;
      setNewTaskModeMenu(null);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [newTaskModeMenu]);
  /** Creation form: send the description as the first message on create. */
  const createAutoStart = useBoardAutoStart("create");
  const [agentMenu, setAgentMenu] = useState<{ task: SessionDto; x: number; y: number } | null>(
    null,
  );
  /** The task card's own context menu (right-click anywhere on the card). */
  const [taskMenu, setTaskMenu] = useState<{ task: SessionDto; x: number; y: number } | null>(
    null,
  );
  const [taskMenuPos, setTaskMenuPos] = useState<{ x: number; y: number } | null>(null);
  const { tip: shareTip, shareLink } = useShareLinkTip();
  /** The task whose card pane is open. */
  const [peek, setPeek] = useState<TaskPeek | null>(null);
  /** A folder's context menu (rail row, board lane head, folders dialog row). */
  const [folderMenu, setFolderMenu] = useState<
    ({ cwd: string; where: FolderSpot } & { x: number; y: number }) | null
  >(null);
  const [folderMenuPos, setFolderMenuPos] = useState<{ x: number; y: number } | null>(null);
  /** The folder menu's queue flyout — opened on hover (or a tap) of its parent row. */
  const [queueSubmenu, setQueueSubmenu] = useState<{ x: number; y: number } | null>(null);
  const queueSubmenuRef = useRef<HTMLDivElement>(null);
  const queueCloseTimer = useRef<number | null>(null);
  /** The folder whose tag is being edited inline, and where it is edited. */
  const [tagEdit, setTagEdit] = useState<FolderTagEdit | null>(null);
  /** The tag as typed — committed on Enter or on blur, dropped on Escape. */
  const [tagDraft, setTagDraft] = useState("");
  const [exportTaskId, setExportTaskId] = useState<string | null>(null);
  /** The chat "based on this chat" is being born from: source + chosen folder. */
  const [deriveTask, setDeriveTask] = useState<SessionDto | null>(null);
  const [deriveFolder, setDeriveFolder] = useState<string | null>(null);
  /** Agent the derived chat is created for; empty = the settings default. */
  const [deriveProvider, setDeriveProvider] = useState<AgentProvider | "">("");
  /** Model the derived chat starts on and its effort; empty = agent default. */
  const [deriveModel, setDeriveModel] = useState("");
  const [deriveEffort, setDeriveEffort] = useState("");
  const [deriveModels, setDeriveModels] = useState<ModelOption[]>([]);
  const [deriveEffortParam, setDeriveEffortParam] = useState<ModelParamDto | null>(null);
  const [deriveBusy, setDeriveBusy] = useState(false);
  const [deriveError, setDeriveError] = useState<string | null>(null);

  /** The agent the derived chat runs on — the pick the creation below makes. */
  const deriveAgent: AgentProvider | null =
    deriveProvider || defaultTaskProvider || deriveTask?.provider || null;

  // The derived chat offers the same model and effort picks the new-task form
  // does, read from the catalogs of the agent it will run on.
  useEffect(() => {
    setDeriveModel("");
    setDeriveEffort("");
    setDeriveModels([]);
    setDeriveEffortParam(null);
    if (!deriveTask || !deriveAgent || !taskModelPicker) return;
    let live = true;
    void loadTaskCatalog(deriveAgent)
      .then((catalog) => {
        if (live) setDeriveModels(catalog.models);
      })
      .catch(() => {
        if (live) setDeriveModels([]);
      });
    return () => {
      live = false;
    };
  }, [deriveTask, deriveAgent, taskModelPicker]);

  useEffect(() => {
    setDeriveEffort("");
    setDeriveEffortParam(null);
    if (!deriveTask || !deriveAgent || !taskEffortPicker) return;
    let live = true;
    void loadTaskCatalog(deriveAgent)
      .then((catalog) => (deriveModel ? loadTaskModelParams(deriveAgent, deriveModel) : catalog.params))
      .then((params) => {
        if (!live) return;
        setDeriveEffortParam(
          params.find((p) => modelParamFamily(p.id) === "effort" && p.options.length > 0) ?? null,
        );
      })
      .catch(() => {
        if (live) setDeriveEffortParam(null);
      });
    return () => {
      live = false;
    };
  }, [deriveTask, deriveAgent, deriveModel, taskEffortPicker]);
  const [railOpen, setRailOpen] = useState(false);
  // The folders dialog's own "Добавить папку" browses in the page: a board
  // folder is a path on the server's disk, and the OS dialog that a
  // `PickButton` would open there is drawn by the server process — a window
  // that can fail to appear at all, leaving the request to time out five
  // minutes later as if the button were dead.
  const [browseOpen, setBrowseOpen] = useState(false);
  const [mcpCwd, setMcpCwd] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<SessionDto[] | null>(null);
  /** The Todo card being rewritten: its edit form is the new-task form. */
  const [editTaskId, setEditTaskId] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  /** The Wait card whose next prompt is being typed on the board, and the text. */
  const [promptTaskId, setPromptTaskId] = useState<string | null>(null);
  const [promptDraft, setPromptDraft] = useState("");
  const [sendingPrompt, setSendingPrompt] = useState(false);
  const agentMenuRef = useRef<HTMLDivElement>(null);
  const taskMenuRef = useRef<HTMLDivElement>(null);
  const folderMenuRef = useRef<HTMLDivElement>(null);
  const columnMenuRef = useRef<HTMLDivElement>(null);
  /** The new-task form as a whole — a press inside it must not dismiss it. */
  const composerBoxRef = useRef<HTMLDivElement>(null);
  /** The card editor as a whole — a press inside it must not dismiss it. */
  const taskEditorRef = useRef<HTMLDivElement>(null);
  /** What is written in it — text, files, or the picks a task starts on. */
  const editDirtyRef = useRef(false);
  const editInputRef = useRef<HTMLTextAreaElement>(null);
  /** The quick-prompt form as a whole — a press inside it must not dismiss it. */
  const promptBoxRef = useRef<HTMLDivElement>(null);
  /** Its textarea: a press that did not dismiss the form puts the caret back. */
  const composerInputRef = useRef<HTMLTextAreaElement>(null);
  /** Whether the open form holds text or pictures — never dropped by a press. */
  const composerDirtyRef = useRef(false);
  const railRef = useRef<HTMLElement>(null);
  const railDragRef = useRef<{ startY: number; lastY: number } | null>(null);
  /** The projects list the folded rail's icon hands out on a hover, and where. */
  const [projectsMenu, setProjectsMenu] = useState<{ x: number; y: number } | null>(null);
  const projectsBtnRef = useRef<HTMLButtonElement>(null);
  /** The hover's grace period: a pointer crossing the gap is not a leave. */
  const projectsTimer = useRef<number | null>(null);
  const railListRef = useRef<HTMLDivElement>(null);
  const columnsRef = useRef<HTMLDivElement>(null);
  const columnRefs = useRef(new Map<string, HTMLDivElement>());
  /** The columns dialog: the strip's own settings, opened from any lane's ⋮. */
  const [columnsOpen, setColumnsOpen] = useState(false);
  /** Lanes being put back are mid-restore: their scroll events are ours, not
   *  the reader's, and must not overwrite the position we are restoring to. */
  const restoringRef = useRef(false);
  const restoredBoardRef = useRef<string | null>(null);
  /** The trip's card has been brought on screen — asked for once per visit. */
  const originScrolledRef = useRef(false);
  /**
   * Cards mounted per lane, by board and lane id. Only a lane of
   * LANE_WINDOW_MIN or more reads this: a short lane mounts all of its cards
   * and never asks for another page.
   */
  const [laneMounted, setLaneMounted] = useState<Record<string, number>>({});
  /** Each lane's full card count, read by `revealLane` where it runs. */
  const laneTotalsRef = useRef<Record<string, number>>({});

  /**
   * Mount enough of a lane to reach `top` in it. The reading position is the
   * reader's, so a lane that mounts a page at a time has to hold that offset
   * before it can be written at all — otherwise the scroller clamps to the
   * mounted end and the board opens somewhere else.
   */
  const revealLane = useCallback(
    (columnId: string, top: number) => {
      const total = laneTotalsRef.current[columnId] ?? 0;
      if (total <= LANE_WINDOW_MIN || top <= 0) return;
      // Card heights are an estimate: enough pages to cover the offset, never
      // the whole lane — a page past the guess is cheap, a lane mounted whole
      // is the cost this feature exists to remove.
      const guessed = Math.ceil((top + LANE_LOAD_AHEAD) / LANE_CARD_HEIGHT);
      const pages = Math.ceil(guessed / LANE_PAGE) * LANE_PAGE;
      const needed = Math.min(total, Math.max(LANE_PAGE, pages));
      const key = `${boardId ?? ""}:${columnId}`;
      setLaneMounted((current) =>
        (current[key] ?? LANE_PAGE) >= needed ? current : { ...current, [key]: needed },
      );
    },
    [boardId],
  );

  /**
   * Close the new-task form. The form owns what it held and releases the
   * previews when it unmounts; the epoch makes the next open a fresh form
   * even when it is the same folder's "+" that reopens the one on screen.
   */
  const closeNewTask = useCallback(() => {
    composerDirtyRef.current = false;
    setNewTaskForm(null);
    setComposerEpoch((epoch) => epoch + 1);
  }, []);

  /**
   * Open the new-task form for a folder. A form already on screen that holds
   * a half-written task is not swapped out or reset by a click outside it —
   * the writer keeps it (caret and all) until they cancel, escape or create.
   * An empty form gives way to the one asked for, as before.
   */
  const openComposer = useCallback(
    (cwd: string, columnId: string | null = null) => {
      if (composerDirtyRef.current) {
        composerInputRef.current?.focus();
        return;
      }
      closeNewTask();
      setNewTaskForm({ cwd, columnId });
    },
    [closeNewTask],
  );

  /**
   * The new-task form in a lane of the reader's own. A task belongs to a
   * project, and a lane holds every project's cards, so the folder is the one
   * the rail narrows the board to, the board's only folder — or the reader's
   * pick, offered as a menu on the lane's "+".
   */
  const openLaneComposer = (e: React.MouseEvent<HTMLElement>, columnId: string) => {
    const folders = board?.folders ?? [];
    // The rail's narrowing only names a project while that project is the
    // board's own: a card of a folder the board dropped cannot be created.
    const narrowed = filterCwd && folders.includes(filterCwd) ? filterCwd : null;
    const only = narrowed ?? (folders.length === 1 ? folders[0]! : null);
    if (only) {
      openComposer(only, columnId);
      return;
    }
    if (!folders.length) return;
    const rect = e.currentTarget.getBoundingClientRect();
    setLaneMenu({ x: rect.left, y: rect.bottom + 4, columnId });
  };

  /** Tasks arrive over the network; the position waits for this board's list. */
  const [tasksReady, setTasksReady] = useState(false);
  useEffect(() => {
    setTasksReady(false);
    if (!boardId) return;
    void refreshBoardSessions(boardId).finally(() => setTasksReady(true));
  }, [boardId, refreshBoardSessions]);

  // `/board/<id>?task=<taskId>` is the door from a task's chat: the board opens
  // that task's pane (stage, env, chats) and drops the param, so a reload does
  // not open it again. A task the orchestrator keeps in its own card has no
  // card on the board; the pane opens it by its id all the same.
  useEffect(() => {
    const want = searchParams.get("task");
    if (!want) return;
    const card = tasks.find((item) => item.id === want || item.taskId === want);
    const next = new URLSearchParams(searchParams);
    next.delete("task");
    setSearchParams(next, { replace: true });
    setPeek(
      card
        ? { taskId: card.taskId ?? card.id, title: card.title, cwd: card.cwd, card }
        : { taskId: want, title: "", cwd: "", card: null },
    );
  }, [tasks, searchParams, setSearchParams]);

  // A reconnect re-reads this board's tasks along with the rest of the
  // server-owned state; the store cannot tell which board is on screen from the
  // route, so the page hands its id over while it is mounted.
  useEffect(() => {
    setOpenBoardId(boardId || null);
    return () => setOpenBoardId(null);
  }, [boardId, setOpenBoardId]);

  const saveScroll = () => {
    if (!boardId || restoringRef.current) return;
    const columns: Record<string, number> = {};
    for (const [id, el] of columnRefs.current) columns[id] = el.scrollTop;
    boardScrollByBoard[boardId] = {
      rail: railRef.current?.scrollTop ?? 0,
      railList: railListRef.current?.scrollTop ?? 0,
      columnsX: columnsRef.current?.scrollLeft ?? 0,
      columns,
    };
  };

  /**
   * The card the trip started at, on screen — `nearest` scrolls only if it
   * drifted out of view. Asked for once: a list change that carries no card
   * (or the same one) must not move the reader again.
   */
  const scrollToOrigin = useCallback(() => {
    if (originScrolledRef.current) return;
    const origin = boardId ? boardOriginByBoard[boardId] : undefined;
    if (!origin) return;
    const card = document.querySelector<HTMLElement>(`[data-task-id="${origin}"]`);
    if (!card) return;
    originScrolledRef.current = true;
    card.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [boardId]);

  /**
   * Put the reader where they left the board — same rail, same lanes — then
   * make sure the card the trip started at is on screen.
   *
   * Answers whether the position is settled. A lane still too short to hold its
   * saved offset (the cards are in the DOM, their pictures and fonts settle a
   * beat later) says no, and the caller gives it a few frames: the position is
   * the reader's, not the network's, so nothing here waits on a fetch — the
   * board's task list is already in the store when this page mounts, and its
   * refresh only replaces the cards underneath.
   */
  const restorePosition = useCallback(() => {
    if (!boardId || restoredBoardRef.current === boardId) return true;
    const saved = boardScrollByBoard[boardId];
    if (!saved) {
      restoredBoardRef.current = boardId;
      return true;
    }
    restoringRef.current = true;
    if (railRef.current) railRef.current.scrollTop = saved.rail;
    if (railListRef.current) railListRef.current.scrollTop = saved.railList;
    if (columnsRef.current) columnsRef.current.scrollLeft = saved.columnsX;
    let tooShort = false;
    for (const [id, top] of Object.entries(saved.columns)) {
      const el = columnRefs.current.get(id);
      if (!el) continue;
      // A long lane mounts a page at a time: it must grow to hold the offset
      // before the offset can be written into it.
      revealLane(id, top);
      el.scrollTop = top;
      if (top <= 0 || el.scrollTop >= top - 1) continue;
      // A lane that mounts a page at a time has not arrived just because it
      // stands at its mounted end: it is short of the offset, gets more frames,
      // and `revealLane` grows it until the offset fits.
      const paged = (laneTotalsRef.current[id] ?? 0) > LANE_WINDOW_MIN;
      if (paged || el.scrollTop < el.scrollHeight - el.clientHeight - 1) tooShort = true;
    }
    if (tooShort) return false;
    restoredBoardRef.current = boardId;
    restoringRef.current = false;
    scrollToOrigin();
    return true;
  }, [boardId, revealLane, scrollToOrigin]);

  useLayoutEffect(() => {
    if (!boardId) return;
    let frame: number | null = null;
    let tries = 0;
    const tick = () => {
      frame = null;
      if (restorePosition()) return;
      if (++tries >= RESTORE_FRAMES) {
        // A lane that will not grow does not get to keep the reader's own
        // scrolling muted: land where the clamp left us and let it go.
        restoredBoardRef.current = boardId;
        restoringRef.current = false;
        scrollToOrigin();
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [boardId, tasks, restorePosition, scrollToOrigin]);

  // A card that was not in the tree when the position was restored — its list
  // arriving a beat later — is scrolled to on that change, once.
  useLayoutEffect(() => {
    if (restoredBoardRef.current !== boardId) return;
    scrollToOrigin();
  }, [boardId, tasks, scrollToOrigin]);

  // A board that vanished (deleted elsewhere) must not strand the user here.
  useEffect(() => {
    if (boards.length && !board) navigate("/chat", { replace: true });
  }, [boards, board, navigate]);

  // The open flag is shared with the shell header, so leaving the board has to
  // clear it: a dialog still open at unmount would otherwise pop up by itself
  // on the next visit to the board.
  useEffect(() => () => setFoldersOpen(false), [setFoldersOpen]);

  // Each form starts on the default agent instead of the last agent picked.
  useEffect(() => {
    setDraftProvider("");
  }, [newTaskForm]);

  // A form left open is part of where the reader was: the board remembers the
  // folder (and the lane) it belongs to, and its text waits in that folder's
  // composer draft.
  useEffect(() => {
    if (!boardId) return;
    if (newTaskForm) composerFormByBoard[boardId] = newTaskForm;
    else delete composerFormByBoard[boardId];
  }, [newTaskForm, boardId]);

  /**
   * The new-task form belongs to its group, not to the screen: a press anywhere
   * else dismisses an empty one exactly like its own Cancel button, so an
   * accidental "+" (or a change of mind) does not leave a form sitting in the
   * lane. A form with something written in it is a different matter: dropping
   * it takes the half-written task with it, so a press outside leaves it be.
   * The lane's placeholder opens the same form again with one click.
   */
  useEffect(() => {
    if (!newTaskForm) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (composerBoxRef.current?.contains(target)) return;
      // A dialog (or a picker's list) the board opened on top owns the press:
      // choosing there closes the form through its own handler. The form's own
      // mode menu is one of them — a mode picked before the first word would
      // otherwise take the empty form, and the pick, with it.
      if (
        target instanceof Element &&
        target.closest('[role="dialog"], [role="listbox"], [role="menu"]')
      )
        return;
      if (composerDirtyRef.current) return;
      closeNewTask();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [newTaskForm]);

  // The lane's project menu and the lane's own menu are a press away from what
  // they open: a press outside them (or Escape) is a reader who changed their
  // mind.
  useEffect(() => {
    if (!laneMenu && !columnMenu) return;
    const onDown = (event: globalThis.MouseEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest('[role="menu"]')) return;
      setLaneMenu(null);
      setColumnMenu(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setLaneMenu(null);
      setColumnMenu(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [laneMenu, columnMenu]);

  /**
   * The card editor and the quick-prompt form belong to their card, exactly
   * like the new-task form belongs to its group: a press anywhere else closes
   * them the way their own Cancel button does, so a half-typed rewrite — or a
   * prompt that was never sent — is not left sitting in the lane. A dialog the
   * board opened on top keeps the press.
   */
  useEffect(() => {
    if (!editTaskId && !promptTaskId) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (taskEditorRef.current?.contains(target)) return;
      if (promptBoxRef.current?.contains(target)) return;
      // The agent picker of the editor hangs its menu in a portal of its own:
      // a press inside it chooses, it must not drop the editor underneath.
      if (
        target instanceof Element &&
        target.closest('[role="dialog"], [role="listbox"], [role="menu"]')
      )
        return;
      // A form that holds something is not dropped by a press outside it — the
      // same rule the new-task form keeps: Cancel or Escape is the way it goes.
      if (editTaskId && editDirtyRef.current) return;
      cancelTaskEdit();
      cancelPromptEntry();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [editTaskId, promptTaskId]);

  useEffect(() => {
    if (!railOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setRailOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [railOpen]);

  /** The folded rail's flyout answers Escape, and leaves no timer behind. */
  useEffect(() => {
    if (!projectsMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setProjectsMenu(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [projectsMenu]);

  useEffect(
    () => () => {
      if (projectsTimer.current !== null) window.clearTimeout(projectsTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (!agentMenu) return;
    const onDown = (e: MouseEvent) => {
      if (agentMenuRef.current?.contains(e.target as Node)) return;
      setAgentMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || isTypingKey(e)) setAgentMenu(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [agentMenu]);

  useEffect(() => {
    if (!taskMenu) return;
    const onDown = (e: MouseEvent) => {
      if (taskMenuRef.current?.contains(e.target as Node)) return;
      setTaskMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || isTypingKey(e)) setTaskMenu(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [taskMenu]);

  useEffect(() => {
    if (!folderMenu) return;
    const onDown = (e: MouseEvent) => {
      if (folderMenuRef.current?.contains(e.target as Node)) return;
      if (queueSubmenuRef.current?.contains(e.target as Node)) return;
      setFolderMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || isTypingKey(e)) setFolderMenu(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [folderMenu]);

  /**
   * The board's lanes in display order. The board hands them over; a board read
   * before it carried any (or a page rendered before its list arrived) falls
   * back to the four stage homes, so the strip is never empty.
   */
  const boardColumns = useMemo(() => boardColumnsInOrder(board?.columns), [board?.columns]);
  const columnById = useMemo(
    () => new Map(boardColumns.map((column) => [column.id, column])),
    [boardColumns],
  );
  /** The Todo home: the lane that groups by project and feeds the folder queue. */
  const todoColumnId = boardColumnHome(boardColumns, "todo")?.id ?? "todo";

  /**
   * The lane the open new-task form stands in, `null` for Todo's project
   * group. A column the board no longer has (deleted in another tab) falls
   * back to the group of its folder: the half-written task must not vanish
   * with a lane.
   */
  const laneFormId =
    newTaskForm?.columnId && columnById.has(newTaskForm.columnId) ? newTaskForm.columnId : null;

  /**
   * Whether a lane may write tasks at all: a task belongs to a project of the
   * board, so a board that has no folder yet has nowhere to put one.
   */
  const laneWritesTasks = (board?.folders.length ?? 0) > 0;

  // A lane's form is written at the top of the lane: one scrolled to its end
  // would otherwise open the form above the reader's view.
  useLayoutEffect(() => {
    const lane = laneFormId ? columnRefs.current.get(laneFormId) : null;
    if (lane) lane.scrollTop = 0;
  }, [laneFormId]);

  /**
   * The cards the board shows: all of them, or only the starred ones while the
   * toolbar's heart is pressed. A filter over the same lanes — a starred card
   * keeps the column it stands in, grouped by project exactly as before.
   */
  const visibleTasks = useMemo(
    () => (favoritesOnly ? tasks.filter((task) => task.favorite) : tasks),
    [favoritesOnly, tasks],
  );

  const columns = useMemo(() => {
    const byColumn: Record<string, SessionDto[]> = {};
    for (const column of boardColumns) byColumn[column.id] = [];
    for (const task of visibleTasks) {
      const id = boardColumnOf(task, boardColumns);
      (byColumn[id] ??= []).push(task);
    }
    for (const column of boardColumns) {
      // A lane orders its cards the way its config says: the reader's own order
      // (what the arrows and the drag write), or a log — newest first by the
      // stamp the lane is about. Wait is such a log: its row is written when
      // the turn ends, so `updatedAt` is that finish time, and opening the chat
      // boots the agent as a bookkeeping write that leaves the stamp alone.
      byColumn[column.id].sort(compareBoardTasks(column.sortMode));
    }
    return byColumn;
  }, [boardColumns, visibleTasks]);

  /** The cards of the Todo home, whose lane is the one arranged by project. */
  const todoTasks = columns[todoColumnId] ?? EMPTY_TASKS;

  /** Todo lanes group by project; unknown cwds (folder removed from the board) trail. */
  const groups = useMemo<TodoGroup[]>(() => {
    const out: TodoGroup[] = [];
    const seen = new Set<string>();
    const push = (cwd: string, loose: boolean) => {
      if (seen.has(cwd)) return;
      seen.add(cwd);
      out.push({
        cwd,
        label: folderLabel(cwd, cwd),
        loose,
        tasks: todoTasks.filter((task) => task.cwd === cwd),
      });
    };
    for (const cwd of board?.folders ?? []) push(cwd, false);
    for (const task of todoTasks) push(task.cwd, true);
    return out.filter((group) => !group.loose || group.tasks.length > 0);
  }, [board, todoTasks]);

  const visibleGroups = filterCwd ? groups.filter((group) => group.cwd === filterCwd) : groups;

  /**
   * Group selection of the board's cards: the checkbox on a card, a Ctrl/Cmd
   * click or a plain click once something is selected toggles it, and the bar
   * the selection opens commands every selected card at once.
   */
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkMenu, setBulkMenu] = useState<{ x: number; y: number } | null>(null);
  /** A card is selectable outside the Todo lane: Todo carries no boxes at all. */
  const isSelectable = (task: SessionDto) =>
    boardColumnOf(task, boardColumns) !== todoColumnId;
  const [bulkMenuPos, setBulkMenuPos] = useState<{ x: number; y: number } | null>(null);
  const bulkMenuRef = useRef<HTMLDivElement | null>(null);
  const selectedTasks = useMemo(
    () => (selectedIds.size ? tasks.filter((task) => selectedIds.has(task.id)) : EMPTY_TASKS),
    [tasks, selectedIds],
  );
  const selectionActive = selectedTasks.length > 0;
  const allSelectedFavorite = selectionActive && selectedTasks.every((task) => task.favorite);
  const toggleSelected = (id: string) =>
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const clearSelection = () => {
    setSelectedIds((current) => (current.size ? new Set<string>() : current));
  };
  /** The board's switch is the setting itself: off hides every box at once. */
  const toggleCheckboxes = () => {
    if (boardCardCheckboxes) clearSelection();
    void saveSettings({ boardCardCheckboxes: !boardCardCheckboxes });
  };
  /** The cards the board shows now, outside Todo — what "select all" takes. */
  const selectableTasks = useMemo(
    () =>
      (filterCwd ? visibleTasks.filter((task) => task.cwd === filterCwd) : visibleTasks).filter(
        (task) => boardColumnOf(task, boardColumns) !== todoColumnId,
      ),
    [boardColumns, filterCwd, todoColumnId, visibleTasks],
  );

  // A card gone from the board (deleted here or elsewhere) — or one that came
  // to stand in Todo, where nothing is selectable — leaves the selection.
  useEffect(() => {
    setSelectedIds((current) => {
      if (!current.size) return current;
      const live = new Set(tasks.filter(isSelectable).map((task) => task.id));
      const next = new Set([...current].filter((id) => live.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [boardColumns, tasks, todoColumnId]);

  useEffect(() => clearSelection(), [boardId]);

  // Escape leaves the selection; an open menu claims the press first.
  useEffect(() => {
    if (!selectionActive) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (document.querySelector('[role="menu"]')) return;
      clearSelection();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [selectionActive]);

  // The selection's own right-click menu folds like the card's: a press outside
  // it or Escape closes it, and the selection stays.
  useEffect(() => {
    if (!bulkMenu) return;
    const onDown = (event: MouseEvent) => {
      if (bulkMenuRef.current?.contains(event.target as Node)) return;
      setBulkMenu(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" || isTypingKey(event)) setBulkMenu(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [bulkMenu]);

  /**
   * What a lane does with a card: the same answer a drag's drop gets, so the
   * bulk move offers exactly the moves the lanes accept.
   */
  const laneAction = (
    task: SessionDto,
    column: BoardColumnDto,
  ): "placement" | "done" | "reopen" | "blocked" => {
    if (column.kind !== "stage") return "placement";
    if (column.anchor === "done") {
      return task.doneAt ? (task.boardColumnId ? "done" : "blocked") : "done";
    }
    if (column.anchor === "wait") {
      return task.doneAt || task.boardColumnId ? "reopen" : "blocked";
    }
    if (task.boardColumnId && boardColumn(task) === column.anchor) return "reopen";
    return "blocked";
  };

  /** Whether putting the card in the lane changes anything. */
  const laneActionMoves = (task: SessionDto, column: BoardColumnDto) => {
    const action = laneAction(task, column);
    if (action === "blocked") return false;
    if (action === "placement") return (task.boardColumnId ?? null) !== column.id;
    if (action === "done") return task.doneAt ? Boolean(task.boardColumnId) : true;
    return Boolean(task.doneAt || task.boardColumnId);
  };

  const moveSelectedTo = (column: BoardColumnDto) => {
    const writes: Promise<void>[] = [];
    for (const task of selectedTasks) {
      if (!laneActionMoves(task, column)) continue;
      const action = laneAction(task, column);
      if (action === "placement") writes.push(setTaskColumn(task.id, column.id));
      else if (action === "done") {
        writes.push(task.doneAt ? setTaskColumn(task.id, null) : setTaskDone(task.id, true));
      } else if (action === "reopen") {
        if (task.doneAt) writes.push(setTaskDone(task.id, false));
        if (task.boardColumnId) writes.push(setTaskColumn(task.id, null));
      }
    }
    setBulkMenu(null);
    clearSelection();
    void Promise.all(writes);
  };

  const favoriteSelected = () => {
    // Every card is starred already: the press takes the stars off instead.
    const favorite = !allSelectedFavorite;
    void Promise.all(selectedTasks.map((task) => setTaskFavorite(task.id, favorite)));
  };

  /** Every lane's card count, for a lane that mounts a page at a time. */
  const laneTotals = useMemo(() => {
    const out: Record<string, number> = {};
    for (const column of boardColumns) out[column.id] = (columns[column.id] ?? EMPTY_TASKS).length;
    return out;
  }, [boardColumns, columns]);
  // Read from the restore, which runs before this render's memos are in hand.
  useLayoutEffect(() => {
    laneTotalsRef.current = laneTotals;
  }, [laneTotals]);

  /** How many of a lane's cards are mounted: all of them in a short lane. */
  const mountedCards = (columnId: string, total: number) => {
    if (total <= LANE_WINDOW_MIN) return total;
    return Math.min(total, laneMounted[`${boardId ?? ""}:${columnId}`] ?? LANE_PAGE);
  };

  /** One more page for a paged lane whose mounted end has come on screen. */
  const growLane = (columnId: string, el: HTMLElement, total: number) => {
    if (total <= LANE_WINDOW_MIN) return;
    if (el.scrollTop + el.clientHeight < el.scrollHeight - LANE_LOAD_AHEAD) return;
    const key = `${boardId ?? ""}:${columnId}`;
    setLaneMounted((current) => {
      const shown = current[key] ?? LANE_PAGE;
      if (shown >= total) return current;
      return { ...current, [key]: Math.min(total, shown + LANE_PAGE) };
    });
  };

  /**
   * The Todo lane's mounted cards, spread over the groups in the order the lane
   * shows them. A group whose page has not come yet keeps its head and its
   * count and nothing else, so a folder is never lost behind the paging.
   */
  const todoMounted = useMemo(() => {
    const out = new Map<string, SessionDto[]>();
    let left = mountedCards(
      todoColumnId,
      visibleGroups.reduce((sum, group) => sum + group.tasks.length, 0),
    );
    for (const group of visibleGroups) {
      if (left <= 0) break;
      const taken = group.tasks.slice(0, left);
      out.set(group.cwd, taken);
      left -= taken.length;
    }
    return out;
  }, [boardId, laneMounted, todoColumnId, visibleGroups]);

  // A lane whose mounted page does not fill its body has no scroll to ask for
  // the next one: on a tall screen the board would sit at its first page.
  useLayoutEffect(() => {
    for (const [id, el] of columnRefs.current) {
      const total = laneTotals[id] ?? 0;
      if (el.clientHeight > 0 && el.scrollHeight <= el.clientHeight) growLane(id, el, total);
    }
  }, [laneMounted, laneTotals]);

  /**
   * Open a task in the normal chat. A task that never started seeds its
   * description into the composer draft (never sent): the first turn starts
   * when the user presses Enter, exactly like any other chat. A started task
   * opens clean — its description was already sent as the first message, and
   * re-seeding would copy it into the input on every reopen.
   */
  const openTask = async (task: SessionDto, provider?: AgentProvider) => {
    // A task led by another chat (an orchestrator): the click opens the chat
    // that owns its work — the card's own empty row is not a chat to read.
    if (task.leadSessionId && task.leadSessionId !== task.id) {
      if (boardId) boardOriginByBoard[boardId] = task.id;
      navigate("/chat");
      await selectSession(task.leadSessionId);
      return;
    }
    const description = task.taskDescription?.trim();
    if (!task.startedAt && description && !readComposerDraft(task.id)) {
      setComposerDraft(task.id, description);
      // The files the task carries are what that text names: without them the
      // draft paints the names as plain words and the first turn goes out with
      // no chips — the attachment looked gone after a reopen.
      setComposerDraftFiles(task.id, task.taskAttachments ?? []);
    }
    // The click answers before the network: navigate runs with no await
    // ahead of it, and on the common path selectSession's synchronous prefix
    // (active id + loading skeleton) lands in the same React batch — the
    // detail GET streams in behind the chat instead of gating it. The
    // agent-menu PATCH keeps its place ahead of that GET: a detail fetched
    // first would adopt the provider the user just replaced.
    // The card this trip starts at is noted where it is still a fact: the
    // focused session may be another chat by the time the reader comes back.
    if (boardId) boardOriginByBoard[boardId] = task.id;
    navigate("/chat");
    if (provider && provider !== task.provider) await setTaskProvider(task.id, provider);
    await selectSession(task.id);
  };

  /**
   * Start a task from the board: send the description as the first message
   * and stay put. The claimed turn stamps startedAt server-side, so the card
   * leaves Todo over the session mirror — no navigation, no draft.
   */
  const startTask = async (task: SessionDto, provider?: AgentProvider) => {
    if (provider && provider !== task.provider) await setTaskProvider(task.id, provider);
    const text = task.taskDescription?.trim() || task.title;
    if (text) await sendPrompt(text, { sessionId: task.id });
  };

  /** Tasks this board has already handed to their agent on this visit — by the
   *  folder queue or by the creation form's own "start immediately". */
  const queuedRef = useRef(new Set<string>());

  /**
   * A folder is busy while one of its tasks runs — or a prompt for one has
   * just gone out (the turn is on the wire, the card still reads idle).
   */
  const folderBusy = (cwd: string) =>
    tasks.some(
      (task) =>
        task.cwd === cwd &&
        (task.status === "running" || (inflightBySession[task.id] ?? 0) > 0),
    );

  /**
   * Folder queue: with "run one after another" switched on for a folder, its
   * Todo cards start by themselves, top to bottom — one at a time, each next
   * one leaving as soon as the folder's running task stops. A card handed over
   * once is never handed over again, so a refresh of the list cannot start the
   * same task twice. `queuedRef` is what keeps that promise across the two doors
   * that start a card: the creation form claims the task it just created, and a
   * card the queue itself picked up is left to the queue.
   */
  useEffect(() => {
    if (!tasksReady || !board) return;
    for (const cwd of board.folders) {
      // One at a time: the folder waits for the task still running in it.
      if (folderBusy(cwd)) continue;
      // A prompt the reader typed in a card and the folder queue holds goes
      // before the queue's own Todo cards: the reader is waiting for that turn.
      if (
        promptQueue.some((item) =>
          tasks.some((task) => task.id === item.sessionId && task.cwd === cwd),
        )
      ) {
        continue;
      }
      if (!folderAutoRun?.[cwd]) continue;
      const next = groups.find((group) => group.cwd === cwd)?.tasks[0];
      if (!next || queuedRef.current.has(next.id)) continue;
      // A card with no text has nothing to send — it waits for the user.
      if (!(next.taskDescription?.trim() || next.title)) continue;
      queuedRef.current.add(next.id);
      void startTask(next).catch(() => queuedRef.current.delete(next.id));
    }
  }, [board, folderAutoRun, groups, inflightBySession, promptQueue, startTask, tasks, tasksReady]);

  const submitNewTask = useCallback(
    async (
      cwd: string,
      rawDescription: string,
      files: File[],
      attachments: PendingAttachment[],
      rawProvider: AgentProvider | null,
      rawModel: string,
      modelParams: Record<string, string>,
    ) => {
            const description = rawDescription.trim();
      if (!description || creating) return;
      // The form's own pick, or the default agent it opened on; a form without
      // the picker leaves the choice to the server (settings default).
      const provider = taskAgentPicker ? rawProvider || defaultTaskProvider : null;
      setCreating(true);
      const created = await createBoardTask({ boardId, cwd, description,
        // The lane the form was opened in travels with the creation itself, so
        // the card is born standing there — a placement written after it would
        // show the card in Todo for a round trip first.
        columnId: laneFormId ?? null,
        ...(provider ? { provider } : {}),
        ...(taskModelPicker && rawModel ? { model: rawModel } : {}),
        ...(taskEffortPicker && Object.keys(modelParams).length ? { modelParams } : {}),
        files,
        attachments,
      });
      setCreating(false);
      if (!created) return; // keep the form so nothing the user typed is lost
      // The mode the task was written in, before anything can send it: the
      // folder queue may have picked the fresh card up already, and the start
      // below reads the chat's mode, not this form's.
      if (newTaskMode !== "agent") setComposerMode(created.id, newTaskMode);
      setNewTaskMode("agent");
      // The task is born: the form's text has no form left to come back to.
      setComposerDraft(boardTaskDraftKey(boardId, cwd), "");
      closeNewTask();
      // The folder queue may have picked the fresh card up already: the board
      // re-renders over the created task before this continuation runs. Starting
      // it here as well sent the description twice — the second copy waited in
      // the prompt queue behind the turn the first one had just started.
      if (createAutoStart && !queuedRef.current.has(created.id)) {
        queuedRef.current.add(created.id);
        void startTask(created);
      }
    },
    [
      boardId,
      closeNewTask,
      createAutoStart,
      createBoardTask,
      creating,
      defaultTaskProvider,
      laneFormId,
      newTaskMode,
      setComposerMode,
      taskAgentPicker,
      taskEffortPicker,
      taskModelPicker,
    ],
  );

  /**
   * The board's new-task form, wherever it opens: Todo's project group, or a
   * lane the reader allowed to write tasks. It is the same form either way —
   * one draft per folder, the same agent and model picks — and only the place
   * the card is born in differs.
   */
  const renderNewTaskForm = (cwd: string, key: string) => (
    <NewTaskComposer
      key={`${key}:${composerEpoch}`}
      cwd={cwd}
      busy={creating}
      boxRef={composerBoxRef}
      inputRef={composerInputRef}
      dirtyRef={composerDirtyRef}
      onSubmit={submitNewTask}
      agentOptions={agentOptions}
      showAgentPicker={taskAgentPicker}
      showModelPicker={taskModelPicker}
      showModelParams={taskEffortPicker}
      defaultProvider={defaultTaskProvider}
      attachSource={attachDefaultSource}
      draftKey={boardTaskDraftKey(boardId, cwd)}
      submitLabel={t("common.create")}
      modePicker={{ value: newTaskMode, onChange: setNewTaskMode }}
      // The prompt's mode is picked while the prompt is written: this form is
      // where a task is formed. The chat's field wears this pill only when a
      // mode is in force: agent is the absence of one, and a row that says
      // «Агент» reads like a harness pick that is not there. The empty field's
      // right click is where the modes are chosen.
      modeChip={
        newTaskMode === "agent" ? undefined : (
          <span
            className={styles.modeChip}
            data-composer-mode={newTaskMode}
            title={`${t(COMPOSER_MODE_LABEL_KEY[newTaskMode])} · ${t("chat.modeShiftHint")}`}
          >
            <button
              type="button"
              className={styles.modeChipLabel}
              aria-haspopup="menu"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                setNewTaskModeMenu({
                  x: rect.left,
                  bottom: window.innerHeight - rect.top + 6,
                });
              }}
            >
              <span className={styles.modeDot} data-composer-mode={newTaskMode} aria-hidden />
              {t(COMPOSER_MODE_LABEL_KEY[newTaskMode])}
            </button>
            <button
              type="button"
              className={styles.modeChipExit}
              aria-label={t("chat.modeExit")}
              title={t("chat.modeExit")}
              onClick={() => setNewTaskMode("agent")}
            >
              <svg width="9" height="9" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path
                  d="M6 6l12 12M18 6 6 18"
                  stroke="currentColor"
                  strokeWidth="2.8"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          </span>
        )
      }
      onCancel={() => {
        // Cancel is the way out of a half-written task: the form goes, and so
        // does its text.
        setComposerDraft(boardTaskDraftKey(boardId, cwd), "");
        closeNewTask();
      }}
    />
  );

  /**
   * Right-click on a folder's **+**: rather than the inline description form,
   * open the standard new-chat picker with the folder locked, then create the
   * task empty for the agent it confirms — the shape a chat has when it comes
   * from the folder tree, where nothing is described up front and the first
   * message is what names and forms the task. The card rests in **Todo** until
   * that first turn runs.
   */
  const openTaskPicker = (e: React.MouseEvent, cwd: string) => {
    e.preventDefault();
    setNewTaskPicker({ x: e.clientX, y: e.clientY, cwd });
  };

  const createEmptyTask = async (cwd: string, provider: AgentProvider) => {
    if (creating) return;
    setCreating(true);
    const created = await createBoardTask({ boardId, cwd, description: "", provider });
    setCreating(false);
    if (!created) return;
    await openTask(created);
  };

  const moveGroup = (cwd: string, dir: -1 | 1) => {
    const folders = [...(board?.folders ?? [])];
    const from = folders.indexOf(cwd);
    const to = from + dir;
    if (from < 0 || to < 0 || to >= folders.length) return;
    [folders[from], folders[to]] = [folders[to], folders[from]];
    void setBoardFolders(boardId, folders);
  };

  /** Touch keeps the arrows; a mouse gets the grip instead. */
  const isTouchUi = useIsTouchUi();
  /** Folder group carried by its grip in the Todo lane, and the group it would
   *  stand above or below on release. */
  const [draggingGroupCwd, setDraggingGroupCwd] = useState<string | null>(null);
  const [groupDropHint, setGroupDropHint] = useState<{
    cwd: string;
    position: "above" | "below";
  } | null>(null);
  /** Board folders as the last render drew them: a group drop commits onto the
   *  order it releases over, not the one the drag started under. */
  const boardFoldersRef = useRef<string[]>(board?.folders ?? []);
  useLayoutEffect(() => {
    boardFoldersRef.current = board?.folders ?? [];
  }, [board]);

  /**
   * Drag a folder group up or down by its grip. The Todo lane draws its groups
   * in `board.folders` order, so the drop rewrites that one list — the same
   * write Move up / Move down make.
   *
   * The slot is read off the lane's own geometry, not off the element under the
   * pointer: over the lane's header or the gap between two groups the pointer
   * still means "above the first" or "below the last", and neither of those
   * spots is anybody's group. The group whole middle stands below the pointer
   * takes it above itself; under every middle the carried one goes below the
   * last. A pointer near the lane's top or bottom edge creeps the list under
   * it, so a group from the far end of a long board reaches the very top.
   */
  const startGroupDrag = (cwd: string) => (e: React.PointerEvent<HTMLElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const el = e.currentTarget as HTMLElement;
    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    /** The lane the grip stands in, and the scroller its groups ride. */
    const lane = el.closest("[data-column]") as HTMLElement | null;
    const scroller = (el.closest("[data-group]")?.parentElement ?? null) as HTMLElement | null;
    let moved = false;
    let lastX = startX;
    let lastY = startY;
    let over: string | null = null;
    let position: "above" | "below" | null = null;
    /** The pending frame of the edge scroll, if any. */
    let edgeFrame: number | null = null;

    /** Where a release at this point would put the carried group. */
    const track = (x: number, y: number) => {
      let next: { cwd: string; position: "above" | "below" } | null = null;
      const laneBox = lane?.getBoundingClientRect();
      if (lane && laneBox && x >= laneBox.left && x <= laneBox.right && y >= laneBox.top && y <= laneBox.bottom) {
        // The carried group is not its own neighbour: the slot is chosen among
        // the others, which is also what makes a drop onto its own place a
        // no-op instead of a wrong move.
        const others = [...lane.querySelectorAll("[data-group]")].filter(
          (group) => group.getAttribute("data-group") !== cwd,
        ) as HTMLElement[];
        for (const group of others) {
          const rect = group.getBoundingClientRect();
          if (y < rect.top + rect.height / 2) {
            next = { cwd: group.getAttribute("data-group") ?? "", position: "above" };
            break;
          }
        }
        const last = others[others.length - 1];
        if (!next && last) {
          next = { cwd: last.getAttribute("data-group") ?? "", position: "below" };
        }
      }
      over = next?.cwd ?? null;
      position = next?.position ?? null;
      setGroupDropHint((prev) =>
        prev && next && prev.cwd === next.cwd && prev.position === next.position ? prev : next,
      );
    };

    /** Near the top or bottom edge the list creeps, and the slot follows it
     *  under a pointer that rests there instead of moving. */
    const EDGE_ZONE = 56;
    const EDGE_STEP = 14;
    const edgeScroll = () => {
      edgeFrame = null;
      if (!moved || !scroller || !lane) return;
      const rect = scroller.getBoundingClientRect();
      const laneBox = lane.getBoundingClientRect();
      if (lastX < laneBox.left || lastX > laneBox.right) return;
      if (lastY < laneBox.top || lastY > laneBox.bottom) return;
      let dy = 0;
      if (lastY < rect.top + EDGE_ZONE) dy = -EDGE_STEP;
      else if (lastY > rect.bottom - EDGE_ZONE) dy = EDGE_STEP;
      if (!dy) return;
      const before = scroller.scrollTop;
      scroller.scrollTop = before + dy;
      track(lastX, lastY);
      if (scroller.scrollTop !== before) edgeFrame = window.requestAnimationFrame(edgeScroll);
    };

    const finish = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      if (edgeFrame !== null) window.cancelAnimationFrame(edgeFrame);
      document.body.style.cursor = "";
      document.body.style.removeProperty("user-select");
      document.body.style.removeProperty("-webkit-user-select");
      setDraggingGroupCwd(null);
      setGroupDropHint(null);
    };

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      if (!moved) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return;
        moved = true;
        setDraggingGroupCwd(cwd);
        document.body.style.cursor = "grabbing";
        // The pointer travels over the head's words as the drag does, and the
        // browser would paint them blue on the way.
        document.body.style.setProperty("user-select", "none");
        document.body.style.setProperty("-webkit-user-select", "none");
      }
      lastX = ev.clientX;
      lastY = ev.clientY;
      track(lastX, lastY);
      if (edgeFrame === null) edgeFrame = window.requestAnimationFrame(edgeScroll);
    };

    /** A cancelled gesture (the browser took the pointer over) drops the drag. */
    const onCancel = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      finish();
    };

    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      const targetCwd = over;
      const side = position;
      finish();
      if (!moved || !targetCwd || !side) return;
      const folders = [...boardFoldersRef.current];
      const from = folders.indexOf(cwd);
      if (from < 0) return;
      folders.splice(from, 1);
      const to = folders.indexOf(targetCwd);
      if (to < 0) return;
      folders.splice(side === "above" ? to : to + 1, 0, cwd);
      // A drop that lands where the group already stood writes nothing.
      if (folders.every((item, index) => item === boardFoldersRef.current[index])) return;
      void setBoardFolders(boardId, folders);
    };

    // The pointer keeps streaming to the grip when it leaves the 18px handle.
    try {
      el.setPointerCapture(pointerId);
    } catch {
      // capture is best-effort (the pointer may already be gone)
    }
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };

  const moveTask = (list: SessionDto[], task: SessionDto, dir: -1 | 1) => {
    const from = list.findIndex((item) => item.id === task.id);
    const to = from + dir;
    if (from < 0 || to < 0 || to >= list.length) return;
    const next = [...list];
    [next[from], next[to]] = [next[to], next[from]];
    void reorderBoardTasks(
      next.map((item, index) => ({ id: item.id, themeId: item.themeId, sortOrder: index })),
    );
  };

  /** Card being dragged inside its Todo group, and the slot it would land in. */
  const [draggingTaskId, setDraggingTaskId] = useState<string | null>(null);
  const [taskDropHint, setTaskDropHint] = useState<{
    id: string;
    position: "above" | "below";
  } | null>(null);
  /** The lane a dragged card is over — a drop there moves it between columns. */
  const [dragOverColumnId, setDragOverColumnId] = useState<string | null>(null);
  /** The lane that cannot take the card (a stage home): marked with a cross. */
  const [dragBlockedColumnId, setDragBlockedColumnId] = useState<string | null>(null);
  /** The card as it travels under the pointer — the thing the hand carries. */
  const [dragPreview, setDragPreview] = useState<{
    x: number;
    y: number;
    text: string;
  } | null>(null);
  /** True from the moment a gesture becomes a drag: the card's menu stays shut,
   *  and the pointer shows it is carrying something. */
  const dragActiveRef = useRef(false);
  /** A stage home that takes the card as an action, not as a place: «Готово»
   *  (Done) and «вернуть в работу» (Wait) are gestures of their own. */
  const [dragActionMark, setDragActionMark] = useState<{
    columnId: string;
    kind: "done" | "reopen";
  } | null>(null);
  /** A card drag ends on the pointerup the browser still reads as a click. */
  const suppressCardClickRef = useRef(false);
  /** Groups as the last render drew them: a drag commits onto the order it
   *  releases over, not the one it started under. */
  const groupsRef = useRef(groups);
  useLayoutEffect(() => {
    groupsRef.current = groups;
  }, [groups]);

  /**
   * Drag a card. Three drops are possible, and the pointer decides which:
   *
   *  - over a lane the reader owns — the card moves there, and stays by
   *    placement;
   *  - over Done — the card is marked ready (`doneAt`), the same write the
   *    card's «Отметить готовой» button makes, and it settles in Done: a lane
   *    the card was parked on goes with the mark, because a closed card is
   *    the lifecycle's, not the reader's. A card already closed but standing
   *    on a lane comes back the same way, keeping its own stamp — the lane is
   *    a place, not a stage the card has left;
   *  - over Wait — back to the workflow: the closed mark is dropped and any
   *    placement with it, so the card lands where its lifecycle says;
   *  - over Todo or In Progress — a card the lifecycle already puts there (a
   *    running one in In Progress, a never-started one in Todo) comes home:
   *    its placement is dropped and the lane holds it again; any other card
   *    is refused, because the lifecycle decides what stands in those two and
   *    the lane answers with a cross;
   *  - inside its own Todo group — the pointer twin of the card's up/down
   *    arrows. The card under the pointer marks the slot it would land in, and
   *    the release writes that one order through the same `sortOrder` list the
   *    arrows write. A card of another project is no slot at all: the group is
   *    the list being reordered.
   *
   * The card itself is the handle: a mouse takes it at once, a finger after a
   * short hold (a swipe that moves earlier is the lane's scroll). While it
   * travels, a copy of the card rides under the pointer — the reader always
   * sees what they are carrying and where it would land.
   *
   * A phone has no right button, so the hold is also where the card's menu
   * lives: the hold arms the card and blocks the lane's pan, the first travel
   * turns it into the drag, and a finger lifted where it stood opens the menu
   * — the press that the card answers with a right-click on a desktop.
   */
  const startTaskDrag =
    (task: SessionDto, group: TodoGroup | null) =>
    (e: React.PointerEvent<HTMLElement>) => {
      // A right-click is the card's menu, not a drag.
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const target = e.target as HTMLElement;
      if (target.closest("button, input, textarea")) return;

      const el = e.currentTarget as HTMLElement;
      const pointerId = e.pointerId;
      const startX = e.clientX;
      const startY = e.clientY;
      const isTouch = e.pointerType === "touch";
      const text = task.taskDescription?.trim() || task.title;
      const fromColumnId = columnOf(task).id;
      let moved = false;
      /** True while the hand carries the card: what the edge scroll follows. */
      let carrying = false;
      /** Where the pointer stands, as the last move left it. */
      let lastX = startX;
      /** The pending frame of the edge scroll, if any. */
      let edgeFrame: number | null = null;
      /** The finger has held long enough: the card is the gesture's, waiting
       *  for a travel to make it a drag — or for the lift that opens its menu. */
      let held = false;
      /**
       * The board must not pan under a drag. Before the hold the listener sits
       * idle so a swipe over a card still scrolls; it is registered on the
       * press, not at the hold, because the browser decides at touchstart
       * whether it may scroll without asking anyone.
       */
      const blockPan = (ev: TouchEvent) => {
        if (moved || held) ev.preventDefault();
      };
      if (isTouch) window.addEventListener("touchmove", blockPan, { passive: false });
      /**
       * A card carried to the strip's edge scrolls it. The lanes are one row
       * wider than the window, so without this a card from Todo could reach only
       * the lanes already on screen — «Review» stayed a place it could not be
       * put in. The loop reads the pointer as it stands, so a hand that rests at
       * the edge keeps the strip moving instead of needing another move.
       */
      const EDGE_ZONE = 72;
      const EDGE_STEP = 16;
      const edgeScroll = () => {
        const strip = columnsRef.current;
        if (strip) {
          const rect = strip.getBoundingClientRect();
          if (lastX > rect.right - EDGE_ZONE) strip.scrollLeft += EDGE_STEP;
          else if (lastX < rect.left + EDGE_ZONE) strip.scrollLeft -= EDGE_STEP;
        }
        if (carrying) edgeFrame = window.requestAnimationFrame(edgeScroll);
      };
      /** The gesture became a drag: the card leaves its slot and follows the pointer. */
      const begin = (x: number, y: number) => {
        moved = true;
        carrying = true;
        edgeFrame = window.requestAnimationFrame(edgeScroll);
        dragActiveRef.current = true;
        setDraggingTaskId(task.id);
        setDragPreview({ x, y, text });
        // The whole page carries the card: the cursor says so everywhere, and
        // no word on it is being selected — the pointer travels over the text
        // as the drag does, so the browser would paint it blue on the way.
        document.body.style.cursor = "grabbing";
        // The press may already have started a selection inside the threshold;
        // the drag owns the gesture, so that one goes with it.
        window.getSelection()?.removeAllRanges();
        document.body.style.setProperty("user-select", "none");
        document.body.style.setProperty("-webkit-user-select", "none");
        // Once the drag owns the gesture, the pointer keeps streaming to the
        // card even when it travels off it.
        try {
          el.setPointerCapture(pointerId);
        } catch {
          // capture is best-effort (the pointer may already be gone)
        }
      };
      /** A finger that moves before the hold scrolls the lane instead. */
      let holdTimer: number | null = isTouch
        ? window.setTimeout(() => {
            holdTimer = null;
            held = true;
            // The held card is the gesture's already: the browser's own long
            // press must not open a menu under a finger that may still move
            // it, and the menu the lift opens is this page's own.
            dragActiveRef.current = true;
          }, TOUCH_DRAG_HOLD_MS)
        : null;
      let overId: string | null = null;
      let overPosition: "above" | "below" | null = null;
      let overColumnId: string | null = null;
      let blockedColumnId: string | null = null;
      let homeAction: "done" | "reopen" | null = null;

      /**
       * What a lane does with this card: take it as a placement, take it as a
       * stage action, or refuse it. Done and Wait are the two stage doors a
       * reader actually wants (mark ready, send back to work). Todo and In
       * Progress are the lifecycle's answer alone, so their door opens for one
       * card only: the one the lifecycle already puts there — a card parked on
       * a lane of the reader's coming home by losing its placement. A running
       * card thus walks back into In Progress, a never-started one into Todo;
       * everything else is refused with a cross.
       */
      const resolveTarget = (laneId: string): "placement" | "done" | "reopen" | "blocked" => {
        const column = columnById.get(laneId);
        if (!column) return "blocked";
        if (column.kind !== "stage") return "placement";
        if (column.anchor === "done") {
          // A closed card standing on a lane of its own is Done's already: the
          // drop there is the way back home, so it takes the card and lets the
          // lane go instead of refusing it.
          return task.doneAt ? (task.boardColumnId ? "done" : "blocked") : "done";
        }
        if (column.anchor === "wait") {
          return task.doneAt || task.boardColumnId ? "reopen" : "blocked";
        }
        if (task.boardColumnId && boardColumn(task) === column.anchor) return "reopen";
        return "blocked";
      };
      suppressCardClickRef.current = false;

      /** The card under the point, with the group standing around it. */
      const cardAtPoint = (x: number, y: number) => {
        for (const node of document.elementsFromPoint(x, y)) {
          const card = node.closest("[data-task-id]") as HTMLElement | null;
          if (!card) continue;
          const lane = card.closest("[data-group]") as HTMLElement | null;
          return { card, id: card.getAttribute("data-task-id") ?? "", cwd: lane?.dataset.group ?? "" };
        }
        return null;
      };

      /** The lane under the point — a card's lane or the lane's own body. */
      const columnAtPoint = (x: number, y: number): string | null => {
        for (const node of document.elementsFromPoint(x, y)) {
          const lane = node.closest("[data-column]") as HTMLElement | null;
          if (lane) return lane.getAttribute("data-column");
        }
        return null;
      };

      const finish = () => {
        if (holdTimer !== null) {
          window.clearTimeout(holdTimer);
          holdTimer = null;
        }
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
        window.removeEventListener("touchmove", blockPan);
        carrying = false;
        if (edgeFrame !== null) {
          window.cancelAnimationFrame(edgeFrame);
          edgeFrame = null;
        }
        dragActiveRef.current = false;
        document.body.style.cursor = "";
        document.body.style.removeProperty("user-select");
        document.body.style.removeProperty("-webkit-user-select");
        setDraggingTaskId(null);
        setDragPreview(null);
        setTaskDropHint(null);
        setDragOverColumnId(null);
        setDragBlockedColumnId(null);
        setDragActionMark(null);
        if (moved) suppressCardClickRef.current = true;
      };

      /**
       * What the pointer is over: a lane (and what it would do with the card),
       * or a slot inside the group being reordered. `onMove` calls it on every
       * move, and the drop calls it once more — the strip may have scrolled
       * under a resting hand (the edge scroll), so the lane there now is not
       * the lane the last move resolved.
       */
      const track = (x: number, y: number) => {
        const laneId = columnAtPoint(x, y);
        if (laneId && laneId !== fromColumnId) {
          // Another lane is the target: a slot inside a group means nothing
          // there, and the lane itself says what it would do with the card —
          // take it, act on it, or refuse it with a cross.
          const target = resolveTarget(laneId);
          overColumnId = target === "placement" ? laneId : null;
          blockedColumnId = target === "blocked" ? laneId : null;
          homeAction =
            target === "done" || target === "reopen" ? (target as "done" | "reopen") : null;
          overId = null;
          overPosition = null;
          setTaskDropHint(null);
          setDragOverColumnId(target === "blocked" ? null : laneId);
          setDragBlockedColumnId(target === "blocked" ? laneId : null);
          setDragActionMark(homeAction ? { columnId: laneId, kind: homeAction } : null);
          return;
        }
        overColumnId = null;
        blockedColumnId = null;
        homeAction = null;
        setDragOverColumnId(null);
        setDragBlockedColumnId(null);
        setDragActionMark(null);

        const hit = cardAtPoint(x, y);
        // The dragged card itself means "no target": it already holds its slot.
        if (group && hit && hit.id !== task.id && hit.cwd === group.cwd) {
          const rect = hit.card.getBoundingClientRect();
          const position = y < rect.top + rect.height / 2 ? "above" : "below";
          overId = hit.id;
          overPosition = position;
          setTaskDropHint({ id: hit.id, position });
        } else {
          overId = null;
          overPosition = null;
          setTaskDropHint(null);
        }
      };

      const onMove = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        if (!moved) {
          const distance = Math.hypot(ev.clientX - startX, ev.clientY - startY);
          // A finger must hold the card still first: a touch that travels
          // sooner is the lane's scroll, and stealing it would make a lane of
          // cards impossible to scroll.
          if (isTouch && !held) {
            if (distance > 8 && holdTimer !== null) {
              window.clearTimeout(holdTimer);
              holdTimer = null;
              finish();
            }
            return;
          }
          if (distance < 8) return;
          begin(ev.clientX, ev.clientY);
        }
        lastX = ev.clientX;
        setDragPreview((current) =>
          current ? { ...current, x: ev.clientX, y: ev.clientY } : current,
        );
        track(ev.clientX, ev.clientY);
      };

      /** A cancelled gesture (the browser took the pointer over) drops the drag. */
      const onCancel = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        finish();
      };

      const onUp = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        // The strip may have scrolled under a hand that stopped at its edge:
        // the drop lands on the lane the pointer is over now, not on the one
        // the last move happened to resolve.
        if (moved) track(ev.clientX, ev.clientY);
        const over = overId;
        const position = overPosition;
        const lane = overColumnId;
        const blocked = blockedColumnId;
        const action = homeAction;
        // A held finger lifted where it stood carried the card nowhere: that
        // press is the card's menu, the one a mouse reaches with a right click.
        const menu = held && !moved;
        finish();
        if (menu) {
          // The lift still arrives as a click on the card, which would open the
          // task under the menu just opened.
          suppressCardClickRef.current = true;
          openTaskMenu(ev, task);
          return;
        }
        if (!moved) return;
        // A stage home refused the card: the drop is a no-op, with nothing
        // written and the card staying where it stood.
        if (blocked) return;
        if (action === "done") {
          // A closed card keeps its own stamp — the Done log is ordered by it —
          // so what the drop takes away here is only the lane it was parked on.
          if (task.doneAt) {
            if (task.boardColumnId) void setTaskColumn(task.id, null);
            return;
          }
          void setTaskDone(task.id, true);
          return;
        }
        if (action === "reopen") {
          // Back to the workflow: the closed mark goes, and a placement the
          // card carried with it (a Done card of a lane of its own) goes too.
          if (task.doneAt) void setTaskDone(task.id, false);
          if (task.boardColumnId) void setTaskColumn(task.id, null);
          return;
        }
        if (lane) {
          void setTaskColumn(task.id, lane);
          return;
        }
        if (!group || !over || !position) return;

        const list = groupsRef.current.find((item) => item.cwd === group.cwd)?.tasks ?? [];
        const from = list.findIndex((item) => item.id === task.id);
        if (from < 0) return;
        const next = [...list];
        const [landing] = next.splice(from, 1);
        const to = next.findIndex((item) => item.id === over);
        if (!landing || to < 0) return;
        next.splice(position === "above" ? to : to + 1, 0, landing);
        void reorderBoardTasks(
          next.map((item, index) => ({ id: item.id, themeId: item.themeId, sortOrder: index })),
        );
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
    };

  /**
   * The mobile rail is a bottom sheet, so it has to answer the swipe-down
   * gesture a sheet is expected to answer. Dragging follows the pointer live
   * through a CSS variable and dismisses past a third of the sheet's height.
   */
  const onRailGrabberDown = (e: React.PointerEvent<HTMLElement>) => {
    const el = railRef.current;
    if (!el || window.innerWidth >= 900) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    railDragRef.current = { startY: e.clientY, lastY: e.clientY };
    el.dataset.dragging = "true";
  };

  const onRailGrabberMove = (e: React.PointerEvent<HTMLElement>) => {
    const drag = railDragRef.current;
    const el = railRef.current;
    if (!drag || !el) return;
    drag.lastY = e.clientY;
    const dy = Math.max(0, e.clientY - drag.startY);
    el.style.setProperty("--rail-drag", `${dy}px`);
  };

  /**
   * The folded rail is icons only, so the projects list comes out of one of
   * them — on hover, as a flyout beside the panel. It opens from the button's
   * own box, so it lands beside the icon wherever the board sits, and the close
   * is delayed: a pointer crossing the gap never lands on nothing.
   */
  const openProjectsMenu = () => {
    if (projectsTimer.current !== null) {
      window.clearTimeout(projectsTimer.current);
      projectsTimer.current = null;
    }
    const rect = projectsBtnRef.current?.getBoundingClientRect();
    if (!rect) return;
    setProjectsMenu({
      x: Math.min(rect.right + 6, window.innerWidth - 250),
      y: Math.min(rect.top, Math.max(8, window.innerHeight - 320)),
    });
  };

  const holdProjectsMenu = () => {
    if (projectsTimer.current === null) return;
    window.clearTimeout(projectsTimer.current);
    projectsTimer.current = null;
  };

  const foldProjectsMenu = () => {
    if (projectsTimer.current !== null) window.clearTimeout(projectsTimer.current);
    projectsTimer.current = window.setTimeout(() => {
      projectsTimer.current = null;
      setProjectsMenu(null);
    }, 160);
  };

  const onRailGrabberUp = (e: React.PointerEvent<HTMLElement>) => {
    const drag = railDragRef.current;
    const el = railRef.current;
    railDragRef.current = null;
    if (!drag || !el) return;
    delete el.dataset.dragging;
    el.style.removeProperty("--rail-drag");
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // already released
    }
    const dy = Math.max(0, drag.lastY - drag.startY);
    if (dy > Math.max(64, el.offsetHeight / 3)) setRailOpen(false);
  };

  /**
   * Right-click on the card's play icon: run the task with an agent other than
   * the one it was created for. The new-task form has an agent picker of its
   * own (settings), and with it on the agent was already picked when the task
   * was created — then the arrow has no second choice to offer, and the press
   * falls through to the card's menu like it does on the card's other icons.
   */
  const openAgentMenu = (e: React.MouseEvent, task: SessionDto) => {
    if (taskAgentPicker) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setAgentMenu({
      task,
      x: Math.max(12, Math.min(rect.left, window.innerWidth - 240)),
      y: Math.min(rect.bottom + 6, window.innerHeight - 300),
    });
  };

  /** Open the card menu where the press landed; place it after measuring. A
   *  desktop right-click and a phone's hold both arrive here — the held press
   *  is not a React mouse event, so the two share its shape, not its type. */
  const openTaskMenu = (
    e: { clientX: number; clientY: number; preventDefault(): void; stopPropagation(): void },
    task: SessionDto,
  ) => {
    e.preventDefault();
    e.stopPropagation();
    // A long press that has already become a drag must not open the menu under
    // the card the finger is carrying.
    if (dragActiveRef.current) return;
    // A card of the running selection answers with the selection's own menu:
    // only what several cards can be told at once.
    if (selectionActive && selectedIds.has(task.id)) {
      setTaskMenu(null);
      setBulkMenu({ x: e.clientX, y: e.clientY });
      return;
    }
    setBulkMenu(null);
    setTaskMenu({ task, x: e.clientX, y: e.clientY });
  };

  /**
   * Read a task's chat without leaving the board: the card's menu hands over to
   * the floating peek, hung by the place the menu stood — the same press the
   * board reads as "what is this task doing" stays on the board.
   */
  const openTaskPeek = (task: SessionDto) => {
    setTaskMenu(null);
    setPeek({ taskId: task.taskId ?? task.id, title: task.title, cwd: task.cwd, card: task });
  };

  /**
   * Rewrite a task card where it lies: the card opens the same form a new task
   * is written in, filled with what the task says — its text, its agent, the
   * model it will start on — so a card is never corrected in a poorer editor
   * than the one that wrote it.
   */
  const startTaskEdit = (task: SessionDto) => {
    setTaskMenu(null);
    editDirtyRef.current = false;
    setEditTaskId(task.id);
  };

  const cancelTaskEdit = () => {
    editDirtyRef.current = false;
    setEditTaskId(null);
  };

  /** Commit the card editor; an empty text is never saved — a card without one
   *  is nothing to read. A task still in Todo has not reached its agent yet, so
   *  the text, the agent, the model and the files are all still the card's to
   *  change — written in the one patch the creation form would have sent. */
  const submitTaskEdit = async (
    task: SessionDto,
    description: string,
    files: File[],
    attachments: PendingAttachment[],
    provider: AgentProvider | null,
    model: string,
    modelParams: Record<string, string>,
  ) => {
    const text = description.trim();
    if (!text || savingEdit) return;
    setSavingEdit(true);
    await updateBoardTask(task.id, {
      description: text,
      provider: provider ?? task.provider,
      model,
      modelParams,
      files,
      attachments,
    });
    setSavingEdit(false);
    cancelTaskEdit();
  };

  /**
   * Quick prompt: the next message to a task that is waiting is typed on its
   * own card and sent from there — a task that stopped with a question, or
   * simply finished its turn, is answered without leaving the board for its
   * chat. The send goes through the same door the chat's composer uses, so a
   * task whose agent is still busy has the text queued instead of lost.
   */
  const startPromptEntry = (task: SessionDto) => {
    setTaskMenu(null);
    setPromptDraft("");
    setPromptTaskId(task.id);
  };

  const cancelPromptEntry = () => {
    setPromptTaskId(null);
    setPromptDraft("");
  };

  /** Send the typed prompt; a send that fails keeps the form and its text. */
  const submitPrompt = async (task: SessionDto) => {
    const text = promptDraft.trim();
    if (!text || sendingPrompt) return;
    // The card's agent cannot take it yet: say why and keep what was typed.
    if (warnIfHarnessNotConfigured(task.id)) return;
    setSendingPrompt(true);
    try {
      await sendPrompt(text, { sessionId: task.id });
    } finally {
      setSendingPrompt(false);
    }
    cancelPromptEntry();
  };

  /** Measure → clamp into the viewport, before paint (no wrong-spot flash). */
  useLayoutEffect(() => {
    const el = taskMenuRef.current;
    if (!taskMenu || !el) {
      setTaskMenuPos(null);
      return;
    }
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    const x = Math.min(
      Math.max(12, taskMenu.x),
      Math.max(12, window.innerWidth - width - 12),
    );
    const y = Math.min(
      Math.max(12, taskMenu.y),
      Math.max(12, window.innerHeight - height - 12),
    );
    setTaskMenuPos((prev) => (prev && prev.x === x && prev.y === y ? prev : { x, y }));
  });

  /** The selection's right-click menu is placed after measuring, like a card's. */
  useLayoutEffect(() => {
    const el = bulkMenuRef.current;
    if (!bulkMenu || !el) {
      setBulkMenuPos(null);
      return;
    }
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    const x = Math.min(Math.max(12, bulkMenu.x), Math.max(12, window.innerWidth - width - 12));
    const y = Math.min(Math.max(12, bulkMenu.y), Math.max(12, window.innerHeight - height - 12));
    setBulkMenuPos((prev) => (prev && prev.x === x && prev.y === y ? prev : { x, y }));
  });

  /** Open a folder's context menu where the press landed; placed after measuring. */
  const openFolderMenu = (e: React.MouseEvent, cwd: string, where: FolderSpot) => {
    e.preventDefault();
    e.stopPropagation();
    setFolderMenu({ cwd, where, x: e.clientX, y: e.clientY });
  };

  const workspaceOf = (cwd: string) => {
    const key = canonicalCwd(cwd);
    return workspaces.find((w) => canonicalCwd(w.cwd) === key);
  };

  const toggleWorkspace = async (cwd: string) => {
    try {
      await setWorkspaceEnabled(cwd, workspaceOf(cwd)?.enabled !== true);
    } catch (err) {
      showToast(String((err as { message?: string })?.message ?? err), { tone: "danger" });
    }
  };

  const clearQueueTimer = () => {
    if (queueCloseTimer.current != null) {
      window.clearTimeout(queueCloseTimer.current);
      queueCloseTimer.current = null;
    }
  };
  const closeQueueSubmenuSoon = () => {
    clearQueueTimer();
    queueCloseTimer.current = window.setTimeout(() => setQueueSubmenu(null), 160);
  };
  const openQueueSubmenu = (el: HTMLElement) => {
    clearQueueTimer();
    const r = el.getBoundingClientRect();
    const width = 250;
    const flip = r.right + width + 8 > window.innerWidth;
    setQueueSubmenu({
      x: flip ? Math.max(8, r.left - width - 4) : r.right + 4,
      y: Math.max(8, Math.min(r.top - 5, window.innerHeight - 130)),
    });
  };

  useEffect(() => {
    if (!folderMenu) {
      clearQueueTimer();
      setQueueSubmenu(null);
    }
  }, [folderMenu]);
  useEffect(() => () => clearQueueTimer(), []);

  /** Measure → clamp into the viewport, before paint (no wrong-spot flash). */
  useLayoutEffect(() => {
    const el = folderMenuRef.current;
    if (!folderMenu || !el) {
      setFolderMenuPos(null);
      return;
    }
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    const x = Math.min(
      Math.max(12, folderMenu.x),
      Math.max(12, window.innerWidth - width - 12),
    );
    const y = Math.min(
      Math.max(12, folderMenu.y),
      Math.max(12, window.innerHeight - height - 12),
    );
    setFolderMenuPos((prev) => (prev && prev.x === x && prev.y === y ? prev : { x, y }));
  });

  /**
   * The Wait lane closed in one press: the card's menu carries it, so the whole
   * log of finished turns goes without a press per card. Only the cards on
   * screen are closed, so with a folder filter the command means what the
   * reader sees — and the card the menu was opened on goes along with them.
   */
  const finishWaitLane = () => {
    const card = taskMenu?.task;
    setTaskMenu(null);
    if (!card) return;
    for (const lane of columns[columnOf(card).id] ?? EMPTY_TASKS) {
      if (lane.doneAt || (filterCwd && lane.cwd !== filterCwd)) continue;
      void setTaskDone(lane.id, true);
    }
  };

  /** The folder menu's first command: start the inline new-task form on the folder. */
  const addTaskToFolder = (cwd: string) => {
    setFolderMenu(null);
    setFoldersOpen(false);
    setRailOpen(false);
    setFilterCwd(cwd);
    setNewTaskForm({ cwd, columnId: null });
    setDraft("");
  };

  /**
   * Start editing a folder's tag on the row the menu was opened from — the
   * rail row, its Todo lane head or the folders dialog row. The editor stays
   * where it was invoked, so the row the user pointed at is the one that goes
   * editable; a rail row keeps the rail as it is (its mobile sheet stays open
   * under the editor) rather than moving it to a lane that may be off screen.
   */
  const startFolderTagEdit = (cwd: string, where: FolderSpot) => {
    setFolderMenu(null);
    setTagDraft(folderTags[cwd] ?? "");
    setTagEdit({ cwd, where });
  };

  /** Commit the inline folder-tag editor; an empty value clears the tag. */
  const commitFolderTag = () => {
    const edit = tagEdit;
    setTagEdit(null);
    if (!edit || tagDraft.trim() === (folderTags[edit.cwd] ?? "")) return;
    void setBoardFolderTag(boardId, edit.cwd, tagDraft);
  };

  /**
   * A folder's tag where the folder is named: the quiet chip, or the inline
   * editor when this very row is the one the tag is being edited in (Enter
   * saves, Escape cancels, an empty value clears it).
   */
  const renderFolderTag = (cwd: string, where?: FolderSpot) => {
    if (where && tagEdit?.cwd === cwd && tagEdit.where === where) {
      return (
        <input
          className={styles.folderTagEdit}
          value={tagDraft}
          maxLength={80}
          placeholder={t("chat.folderTagPlaceholder")}
          aria-label={t("chat.folderTagTitle")}
          title={t("chat.folderTagTitle")}
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          onChange={(e) => setTagDraft(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") commitFolderTag();
            else if (e.key === "Escape") setTagEdit(null);
          }}
          onBlur={() => {
            if (tagEdit?.cwd === cwd && tagEdit.where === where) commitFolderTag();
          }}
        />
      );
    }
    const tag = folderTags[cwd];
    return tag ? (
      <span className={styles.folderTag} title={tag}>
        {tag}
      </span>
    ) : null;
  };

  /**
   * Marker on a folder with a queue armed: the switches themselves live in the
   * folder menu, this says at a glance which of them holds the queue.
   */
  const renderQueueBadge = (cwd: string) => {
    const queue = folderAutoRun?.[cwd] === true;
    const waitQueue = folderWaitQueue?.[cwd] === true;
    if (!queue && !waitQueue) return null;
    const title = [
      queue ? t("chat.boardFolderQueue") : null,
      waitQueue ? t("chat.boardFolderWaitQueue") : null,
    ]
      .filter(Boolean)
      .join(" · ");
    return (
      <span
        className={styles.queueBadge}
        title={title}
        data-queue-badge={queue ? (waitQueue ? "both" : "tasks") : "wait"}
        aria-hidden
      >
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none">
          <path
            d="M4 7h11M4 12h11M4 17h7"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
          <path d="M17 11v7l6-3.5-6-3.5Z" fill="currentColor" />
        </svg>
      </span>
    );
  };

  /** The name a lane wears: the reader's own, or a stage home's built-in one. */
  const columnTitle = (column: BoardColumnDto) =>
    column.title || (column.anchor ? t(STAGE_TITLE[column.anchor]) : "");

  /** The lane rows the selection can move to — shared by the bar and the menu. */
  const renderBulkColumns = () =>
    boardColumns.map((column) => {
      const canMove = selectedTasks.some((task) => laneActionMoves(task, column));
      return (
        <button
          key={column.id}
          type="button"
          role="menuitem"
          className={styles.menuItem}
          disabled={!canMove}
          title={canMove ? undefined : t("chat.boardMoveUnavailable")}
          onClick={() => moveSelectedTo(column)}
        >
          {columnTitle(column)}
        </button>
      );
    });

  /**
   * A lane's own menu: a right-click on the free space of a column names that
   * column, so the editor opens on it instead of on whatever was arranged last.
   */
  const openColumnMenu = (e: React.MouseEvent, column: BoardColumnDto) => {
    // A press belongs to whatever took it: a card, a group head, the field of
    // the form standing in the lane — or, over words the reader picked, to the
    // browser itself.
    if (e.defaultPrevented || composerBoxRef.current?.contains(e.target as Node)) return;
    const picked = window.getSelection();
    if (picked && !picked.isCollapsed) return;
    e.preventDefault();
    e.stopPropagation();
    setColumnMenu({
      columnId: column.id,
      name: columnTitle(column),
      x: e.clientX,
      y: e.clientY,
    });
  };

  /** Measure → clamp into the viewport, before paint (no wrong-spot flash). */
  useLayoutEffect(() => {
    const el = columnMenuRef.current;
    if (!columnMenu || !el) {
      setColumnMenuPos(null);
      return;
    }
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    const x = Math.min(Math.max(12, columnMenu.x), Math.max(12, window.innerWidth - width - 12));
    const y = Math.min(Math.max(12, columnMenu.y), Math.max(12, window.innerHeight - height - 12));
    setColumnMenuPos((prev) => (prev && prev.x === x && prev.y === y ? prev : { x, y }));
  });

  /** The lane menu's one command: the strip's editor, opened on that column. */
  const configureColumn = (columnId: string) => {
    setColumnMenu(null);
    if (board) pickBoardColumn(board.id, columnId);
    setColumnsOpen(true);
  };

  /** The lane a card stands in — placed there by the reader, or by its stage. */
  const columnOf = (task: SessionDto): BoardColumnDto =>
    columnById.get(boardColumnOf(task, boardColumns)) ?? boardColumns[0]!;

  /** The prompt mode a card's chat sends in — `agent` unless one was picked. */
  const taskMode = (task: SessionDto) => composerModes[task.id] ?? "agent";

  /** The model a card runs on: its own pick, else the agent's default (settings). */
  const taskModelLabel = (task: SessionDto) =>
    modelDisplayName(
      task.model?.trim() ||
        defaultModelByProvider?.[task.provider] ||
        (preferredProvider === task.provider ? defaultModel : ""),
      undefined,
      t("models.auto"),
    );

  const renderCard = (task: SessionDto, group: TodoGroup | null) => {
    const column = columnOf(task);
    const mode = taskMode(task);
    const selected = selectedIds.has(task.id);
    // Todo cards carry no selection box and take no part in a selection.
    const selectable = column.id !== todoColumnId;
    const modelLabel = taskModelLabel(task);
    const inTodo = column.id === todoColumnId;
    const index = group ? group.tasks.findIndex((item) => item.id === task.id) : -1;
    const dropHint = taskDropHint?.id === task.id ? taskDropHint.position : null;
    const description = task.taskDescription?.trim();
    const text = description || task.title;
    // A title the model refined (or a user renamed) no longer repeats the
    // description's first line — it takes the card's headline. An untouched
    // title *is* that first line, so showing it would double the same words.
    const headline =
      description && task.title !== titleFromTaskDescription(description) ? task.title : "";
    // With the headline taken by a refined title the first message is a second
    // block the board setting may drop; without a headline it *is* the card.
    const showFirstMessage = !headline || boardShowFirstMessage;
    // Where a prompt typed here lands: the folder queue can hold it behind the
    // folder's running task, and the entry says so before the words are sent.
    const waitQueueOn = folderWaitQueue?.[task.cwd] === true;
    const willQueue =
      waitQueueOn &&
      boardFolderHoldsWaitPrompt(
        { boards: board ? [board] : [], boardSessions: tasks, inflightBySession },
        task.id,
      );
    const queuedPrompts = promptQueue.filter((item) => item.sessionId === task.id);
    return (
      <article
        key={task.id}
        data-task-id={task.id}
        // The slot a drop would take is drawn just outside the card's box, so
        // it is a fact of the card the lane's containment has to know about.
        data-drop={dropHint ?? undefined}
        // The mode a card sends in, worn as a coloured border: it says the
        // state without ever taking a row of the card's width.
        data-composer-mode={mode === "agent" ? undefined : mode}
        className={`${styles.card} ${task.status === "running" ? styles.cardLive : ""}${
          boardCardCheckboxes && selectable ? ` ${styles.cardWithCheck}` : ""
        }${selected ? ` ${styles.cardSelected}` : ""}${
          draggingTaskId === task.id ? ` ${styles.cardDragging}` : ""
        }${
          dropHint === "above"
            ? ` ${styles.cardDropAbove}`
            : dropHint === "below"
              ? ` ${styles.cardDropBelow}`
              : ""
        }`}
        onClick={(e) => {
          // The pointerup that ended a drag still arrives as a click.
          if (suppressCardClickRef.current) return;
          // A card in a selection toggles it; Ctrl/Cmd-click starts one
          // without leaving the board. A Todo card is never a pick.
          if (selectable && (selectionActive || e.ctrlKey || e.metaKey)) {
            toggleSelected(task.id);
            return;
          }
          void openTask(task);
        }}
        onContextMenu={(e) => {
          // Words the reader picked belong to the browser: its own menu copies
          // them, and a card that took that press would offer nothing to do it.
          const picked = window.getSelection();
          if (picked && !picked.isCollapsed) return;
          openTaskMenu(e, task);
        }}
        onPointerDown={(e) => {
          // Every press on a card is a fresh gesture — the suppression belongs
          // to the pointerup that ended the drag, and nothing else.
          suppressCardClickRef.current = false;
          startTaskDrag(task, group)(e);
        }}
      >
        {/* One card of a group selection: the box sits in the card's own left
            gutter and never opens the chat; the board's switch hides every
            box. */}
        {boardCardCheckboxes && selectable ? (
          <input
            type="checkbox"
            className={styles.cardCheck}
            data-card-select=""
            checked={selected}
            aria-label={t("chat.boardSelectCard")}
            title={t("chat.boardSelectCard")}
            onClick={(e) => e.stopPropagation()}
            onChange={() => toggleSelected(task.id)}
          />
        ) : null}
        <div className={styles.cardTop}>
          {/* Chips wrap onto a second line: a stage and a lead beside a long
              folder name would otherwise squeeze one to a letter and cut the
              other off at the card's edge. */}
          <span className={styles.cardTags}>
            <span className={styles.chip} title={task.cwd}>
              {folderLabel(task.cwd, task.cwd)}
            </span>
            {/* The flow stage the task stands on (the card is the task, not its chat). */}
            {task.stage ? (
              <span className={styles.stageBadge} title={t("boardWs.taskStage")}>
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" aria-hidden>
                  <path
                    d="M5 12h14M13 6l6 6-6 6"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                {task.stage.title}
              </span>
            ) : null}
            {/* A card led by another chat, or a card whose own chat is the
                workspace task's orchestrator: the chip opens that chat, the card
                button beside it opens the task card pane. A card of a plain folder
                has neither — its chat is the whole story. */}
            {task.orchestrator || (task.leadSessionId && task.leadSessionId !== task.id) ? (
              <>
                <button
                  type="button"
                  className={styles.leadChip}
                  title={t("boardWs.leadChipHint")}
                  onClick={(e) => {
                    e.stopPropagation();
                    const lead = task.leadSessionId && task.leadSessionId !== task.id ? task.leadSessionId : task.id;
                    if (boardId) boardOriginByBoard[boardId] = task.id;
                    navigate("/chat");
                    void selectSession(lead);
                  }}
                >
                  {t("boardWs.leadChip")}
                </button>
                <button
                  type="button"
                  className={styles.cardTaskBtn}
                  title={t("boardWs.taskCardHint")}
                  aria-label={t("boardWs.taskCardHint")}
                  onClick={(e) => {
                    e.stopPropagation();
                    openTaskPeek(task);
                  }}
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
                    <rect x="3.5" y="4.5" width="17" height="15" rx="2.4" stroke="currentColor" strokeWidth="2" />
                    <path d="M3.5 9.5h17M9.5 9.5v10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                  </svg>
                </button>
              </>
            ) : null}
            {/* A starred card says so with a small heart and nothing else —
                the mark is read at a glance, not pressed: the card's menu is
                where the star is set and dropped. */}
            {task.favorite ? (
              <span className={styles.favoriteMark} title={t("chat.boardFavorites")}>
                <HeartIcon size={11} filled />
              </span>
            ) : null}
            {/* The folder's tag rides on the card, so it is read in every
                column — Todo already wears it on the lane head. */}
            {!inTodo ? renderFolderTag(task.cwd) : null}
          </span>
          <span className={styles.cardActions}>
            {/* A card that never ran can be started from wherever it stands: a
                card dragged out of Todo into a lane of the reader's own (the
                «Review» one) would otherwise have no door to its first turn,
                and the lane's own instructions along with it. */}
            {inTodo || !task.startedAt ? (
              <>
                <button
                  type="button"
                  className={styles.iconBtn}
                  title={t("chat.boardEditTask")}
                  aria-label={t("chat.boardEditTask")}
                  onClick={(e) => {
                    e.stopPropagation();
                    startTaskEdit(task);
                  }}
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
                    <path
                      d="M4.5 19.5h15M6 15.5l9.6-9.6a1.7 1.7 0 0 1 2.4 2.4L8.4 18H6v-2.5Z"
                      stroke="currentColor"
                      strokeWidth="1.7"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
                <button
                  type="button"
                  className={`${styles.iconBtn} ${styles.iconStart}`}
                  title={t("chat.boardStart")}
                  aria-label={t("chat.boardStart")}
                  onClick={(e) => {
                    e.stopPropagation();
                    void startTask(task);
                  }}
                  onContextMenu={(e) => openAgentMenu(e, task)}
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden>
                    <path d="M8 5.5v13l11-6.5-11-6.5Z" fill="currentColor" />
                  </svg>
                </button>
                {group && !group.loose ? (
                  <>
                    <button
                      type="button"
                      className={styles.iconBtn}
                      disabled={index <= 0}
                      title={t("chat.moveFolderUp")}
                      aria-label={t("chat.moveFolderUp")}
                      onClick={(e) => {
                        e.stopPropagation();
                        moveTask(group.tasks, task, -1);
                      }}
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
                        <path
                          d="m6 14 6-6 6 6"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </button>
                    <button
                      type="button"
                      className={styles.iconBtn}
                      disabled={index < 0 || index >= group.tasks.length - 1}
                      title={t("chat.moveFolderDown")}
                      aria-label={t("chat.moveFolderDown")}
                      onClick={(e) => {
                        e.stopPropagation();
                        moveTask(group.tasks, task, 1);
                      }}
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
                        <path
                          d="m6 10 6 6 6-6"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </button>
                  </>
                ) : null}
              </>
            ) : null}
            <button
              type="button"
              className={`${styles.iconBtn} ${styles.iconDanger}`}
              title={t("common.delete")}
              aria-label={t("common.delete")}
              onClick={(e) => {
                e.stopPropagation();
                setConfirmDelete([task]);
              }}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path
                  d="M6 6l12 12M18 6 6 18"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          </span>
        </div>
        {/* Who the card runs on and on what model, in one pill: a line of its
            own under the folder, so a narrow lane ellipsizes the model name
            rather than squeezing the agent beside it. */}
        <div className={styles.cardMeta}>
          <span
            className={`${styles.agentBadge}${
              agentAvailability[task.provider] === false ? ` ${styles.agentBadgeOff}` : ""
            }`}
            title={`${harnessLabel(task.provider, adapters)} · ${modelLabel}`}
          >
            <span className={styles.agentBadgeName}>
              {harnessLabel(task.provider, adapters)}
            </span>
            <span className={styles.agentBadgeSep} aria-hidden>
              ·
            </span>
            <span className={styles.agentBadgeModel}>{modelLabel}</span>
          </span>
        </div>
        {headline ? <p className={styles.cardTitle}>{headline}</p> : null}
        {editTaskId === task.id ? (
          /* The card opens the form a new task is written in — the same box,
             paperclip, start line and actions — filled with what this task
             stands on. The editor takes the card over where the card lies, so
             the rewrite stays on the lane and in the group it belongs to. */
          <div
            className={styles.cardEditForm}
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.stopPropagation()}
            // A press in the form is writing, not carrying the card.
            onPointerDown={(e) => e.stopPropagation()}
          >
            <NewTaskComposer
              cwd={task.cwd}
              busy={savingEdit}
              boxRef={taskEditorRef}
              inputRef={editInputRef}
              dirtyRef={editDirtyRef}
              agentOptions={agentOptions}
              showAgentPicker={taskAgentPicker}
              showModelPicker={taskModelPicker}
              showModelParams={taskEffortPicker}
              defaultProvider={task.provider}
              attachSource={attachDefaultSource}
              draftKey={`board-edit:${task.id}`}
              persistDraft={false}
              seed={{
                text: task.taskDescription?.trim() || task.title,
                model: task.model ?? "",
                params: task.modelParams ?? {},
                files: task.taskAttachments ?? [],
              }}
              submitLabel={t("common.save")}
              showAutoStart={false}
              modePicker={{ value: mode, onChange: (next) => setComposerMode(task.id, next) }}
              // The mode the card sends in, in the field's own words: a chip
              // right of the paperclip, with the way back to agent.
              modeChip={
                mode === "agent" ? undefined : (
                  <span
                    className={styles.modeChip}
                    data-composer-mode={mode}
                    title={`${t(COMPOSER_MODE_LABEL_KEY[mode])} · ${t(
                      "chat.modeShiftHint",
                    )}`}
                  >
                    {t(COMPOSER_MODE_LABEL_KEY[mode])}
                    <button
                      type="button"
                      className={styles.modeChipExit}
                      aria-label={t("chat.modeExit")}
                      title={t("chat.modeExit")}
                      onClick={() => setComposerMode(task.id, "agent")}
                    >
                      <svg width="9" height="9" viewBox="0 0 24 24" fill="none" aria-hidden>
                        <path
                          d="M6 6l12 12M18 6 6 18"
                          stroke="currentColor"
                          strokeWidth="2.8"
                          strokeLinecap="round"
                        />
                      </svg>
                    </button>
                  </span>
                )
              }
              onSubmit={(cwd, description, files, attachments, provider, model, modelParams) =>
                void submitTaskEdit(
                  task,
                  description,
                  files,
                  attachments,
                  provider,
                  model,
                  modelParams,
                )
              }
              onCancel={cancelTaskEdit}
            />
          </div>
        ) : showFirstMessage ? (
          <p className={styles.cardText}>{text}</p>
        ) : null}
        {column.acceptsPrompt && promptTaskId === task.id ? (
          /* The next prompt is typed on the card itself: the task's own text
             stays readable above it, and nothing leaves the board. */
          <div
            ref={promptBoxRef}
            className={styles.cardEdit}
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.stopPropagation()}
          >
            <textarea
              className={styles.composerInput}
              value={promptDraft}
              maxLength={20000}
              placeholder={t("chat.boardNextPromptPlaceholder")}
              aria-label={t("chat.boardNextPrompt")}
              autoFocus
              onChange={(e) => setPromptDraft(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void submitPrompt(task);
                } else if (e.key === "Escape") {
                  cancelPromptEntry();
                }
              }}
            />
            {waitQueueOn ? (
              <span className={styles.promptRoute} data-prompt-route={willQueue ? "queue" : "now"}>
                <span className={styles.queueDot} aria-hidden />
                {willQueue ? t("chat.boardPromptWillQueue") : t("chat.boardPromptStartsNow")}
              </span>
            ) : null}
            <div className={styles.composerActions}>
              <button type="button" className={styles.ghostBtn} onClick={cancelPromptEntry}>
                {t("common.cancel")}
              </button>
              <button
                type="button"
                className={styles.primaryBtn}
                disabled={!promptDraft.trim() || sendingPrompt}
                onClick={() => void submitPrompt(task)}
              >
                {willQueue ? t("chat.boardSendToQueue") : t("common.send")}
              </button>
            </div>
          </div>
        ) : null}
        {queuedPrompts.map((item) => (
          /* A prompt the folder queue holds: the card stays in Wait and says
             the words are waiting their turn, with a way to take them back. */
          <span
            key={item.id}
            className={styles.queuedRow}
            title={item.text}
            data-queued-prompt=""
          >
            <span className={styles.queueDot} aria-hidden />
            <span className={styles.queuedText}>
              {t("chat.boardQueuedPrompt")}: {item.text}
            </span>
            <button
              type="button"
              className={styles.queuedCancel}
              aria-label={t("chat.boardQueuedPromptRemove")}
              title={t("chat.boardQueuedPromptRemove")}
              onClick={(e) => {
                e.stopPropagation();
                removeQueuedPrompt(item.id);
              }}
            >
              ×
            </button>
          </span>
        ))}
        {task.status === "running" ? (
          <span className={styles.liveRow}>
            <span className={styles.pulse} aria-hidden />
            {t("chat.colProgress")}
          </span>
        ) : null}
        {task.status === "waiting" ? (
          /* The agent asked and is standing still. Without this mark a card
             parked on a question reads exactly like one whose turn merely
             ended — and a lane of the reader's own keeps the card where it
             was, so the mark has to follow the status, not the lane. */
          <span className={styles.waitRow} title={t("common.waitingInput")}>
            <span className={styles.waitDot} aria-hidden />
            {t("common.waitingInput")}
          </span>
        ) : null}
        {column.anchor === "wait" && !task.doneAt ? (
          <button
            type="button"
            className={styles.doneToggle}
            onClick={(e) => {
              e.stopPropagation();
              void setTaskDone(task.id, true);
            }}
          >
            {t("chat.boardMarkDone")}
          </button>
        ) : null}
        {task.doneAt ? (
          <button
            type="button"
            className={styles.doneToggle}
            onClick={(e) => {
              e.stopPropagation();
              void setTaskDone(task.id, false);
            }}
          >
            {t("chat.boardReopen")}
          </button>
        ) : null}
      </article>
    );
  };

  // The board's own row and its task list are still on the wire: an empty board
  // is the answer, not the wait for one. A list the store already holds (a
  // return from a task's chat) stands for itself — only a page with nothing to
  // draw waits, and it waits on the skeleton.
  if (!board || (!tasksReady && tasks.length === 0)) {
    return <BoardSkeleton lanes={boardColumns.length} railFolded={!boardRailOpen} />;
  }

  return (
    <div
      className={styles.page}
      // A file dragged in from the file manager is never a reason to leave the
      // board — a JSON would replace the board with itself. What the board can
      // take is the new-task form, which picks the drop up while it is open;
      // with no form open the drop is refused rather than followed.
      onDragOver={(e) => {
        if (!dragHasFiles(e.dataTransfer)) return;
        e.preventDefault();
      }}
      onDrop={(e) => {
        if (!dragHasFiles(e.dataTransfer)) return;
        e.preventDefault();
      }}
    >
      {/* The board's title row lives in the shell header, above the page: one
          top bar for the whole view instead of a second header under it. */}

      <div className={styles.body}>
        {railOpen ? (
          <button
            type="button"
            className={styles.railScrim}
            aria-hidden="true"
            tabIndex={-1}
            onClick={() => setRailOpen(false)}
          />
        ) : null}
        <aside
          ref={railRef}
          className={`${styles.rail} ${railOpen ? styles.railOpen : ""} ${
            boardRailOpen ? "" : styles.railHidden
          }`}
          onScroll={saveScroll}
        >
          {/* Mobile sheet handle: the rail is pulled up from the bottom there,
              so it must be draggable back down. */}
          <span
            className={styles.railGrabber}
            aria-hidden="true"
            onPointerDown={onRailGrabberDown}
            onPointerMove={onRailGrabberMove}
            onPointerUp={onRailGrabberUp}
            onPointerCancel={onRailGrabberUp}
          />
          <div ref={railListRef} className={styles.railList} onScroll={saveScroll}>
            <div className={styles.railRow}>
              <button
                type="button"
                data-rail-all=""
                className={`${styles.railItem} ${filterCwd === null ? styles.railItemOn : ""}`}
                onClick={() => {
                  setFilterCwd(null);
                  setRailOpen(false);
                }}
              >
                <span className={styles.railLabel}>{t("chat.boardAllProjects")}</span>
                <span className={styles.railCount}>{visibleTasks.length}</span>
              </button>
              {/* Checkbox mode: the boxes stand on every card and a click picks
                  one instead of opening the chat. */}
              <button
                type="button"
                className={`${styles.railAdd} ${styles.railSelect}${
                  boardCardCheckboxes ? ` ${styles.railSelectOn}` : ""
                }`}
                data-select-mode=""
                title={t("chat.boardSelectMode")}
                aria-label={t("chat.boardSelectMode")}
                aria-pressed={boardCardCheckboxes}
                onClick={toggleCheckboxes}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
                  <rect
                    x="4"
                    y="4"
                    width="16"
                    height="16"
                    rx="3"
                    stroke="currentColor"
                    strokeWidth="1.8"
                  />
                  <path
                    d="m8 12.2 2.8 2.8L16 9.4"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            </div>
            {groups.map((group) => {
              /** This row took the tag editor over, and it opens right here. */
              const editingTag = tagEdit?.cwd === group.cwd && tagEdit.where === "rail";
              const ws = workspaceOf(group.cwd);
              const row = (
                <>
                  <span className={styles.railLabel}>{group.label}</span>
                  {ws ? (
                    <span
                      className={styles.railWorkspace}
                      data-off={!ws.enabled || undefined}
                      title={ws.enabled ? t("boardWs.workspace") : t("boardWs.workspaceOff")}
                    >
                      ◈
                    </span>
                  ) : null}
                  {renderFolderTag(group.cwd, editingTag ? "rail" : undefined)}
                  {renderQueueBadge(group.cwd)}
                  <span className={styles.railCount}>
                    {visibleTasks.filter((task) => task.cwd === group.cwd).length}
                  </span>
                </>
              );
              return (
                <div
                  key={group.cwd}
                  data-rail-cwd={group.cwd}
                  className={`${styles.railRow} ${
                    filterCwd === group.cwd ? styles.railRowOn : ""
                  }`}
                >
                  {/* A tag editor is a text field, and a field cannot live
                      inside a button: the edited row is a plain container for
                      as long as it holds the editor, its neighbours stay
                      buttons. */}
                  {editingTag ? (
                    <div
                      className={`${styles.railItem} ${styles.railItemEditing}`}
                      title={group.cwd}
                    >
                      {row}
                    </div>
                  ) : (
                    <button
                      type="button"
                      className={styles.railItem}
                      title={group.cwd}
                      onClick={() => {
                        setFilterCwd(filterCwd === group.cwd ? null : group.cwd);
                        setRailOpen(false);
                      }}
                      onContextMenu={(e) => openFolderMenu(e, group.cwd, "rail")}
                    >
                      {row}
                    </button>
                  )}
                  <button
                    type="button"
                    className={styles.railAdd}
                    title={t("chat.boardAddTaskHint")}
                    aria-label={t("chat.boardAddTask")}
                    onClick={() => {
                      setFilterCwd(group.cwd);
                      setNewTaskForm({ cwd: group.cwd, columnId: null });
                      setRailOpen(false);
                    }}
                    onContextMenu={(e) => openTaskPicker(e, group.cwd)}
                  >
                    +
                  </button>
                </div>
              );
            })}
            <button
              type="button"
              className={styles.railAddFolder}
              onClick={() => {
                setFoldersOpen(true);
                setRailOpen(false);
              }}
            >
              {t("chat.boardAddFolder")}
            </button>
            <button
              type="button"
              className={styles.railAddFolder}
              onClick={() => {
                setColumnsOpen(true);
                setRailOpen(false);
              }}
            >
              {t("chat.boardColumns")}
            </button>
          </div>
        </aside>
        {/* Folded, the rail leaves an icon panel — the way the chat tree does —
            so the way back is a 44px button, not a 6px sliver fighting the
            tree's own splitter beside it. The gutter folds it; the panel
            unfolds it, and its projects icon lists the projects on hover. A
            phone keeps its bottom sheet and the action bar. */}
        {boardRailOpen ? (
          <button
            type="button"
            className={styles.railSplitter}
            data-board-rail=""
            aria-label={t("chat.boardProjects")}
            title={t("chat.boardProjects")}
            aria-expanded
            onClick={() => setBoardRailOpen(false)}
          >
            {/* A box the arrow fills: the board's gutter has no room for a glyph
                swimming in a 24-unit square. */}
            <svg width="7" height="12" viewBox="0 0 9 15" fill="none" aria-hidden>
              <path
                d="M6.6 1.6 2 7.5l4.6 5.9"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        ) : (
          <div className={styles.railMini}>
            <button
              type="button"
              className={styles.railMiniBtn}
              data-board-rail-expand=""
              title={t("chat.boardExpandRail")}
              aria-label={t("chat.boardExpandRail")}
              onClick={() => {
                setProjectsMenu(null);
                setBoardRailOpen(true);
              }}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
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
            <button
              ref={projectsBtnRef}
              type="button"
              className={`${styles.railMiniBtn}${
                projectsMenu || filterCwd !== null ? ` ${styles.railMiniBtnOn}` : ""
              }`}
              data-rail-projects=""
              title={t("chat.boardProjects")}
              aria-label={t("chat.boardProjects")}
              aria-haspopup="menu"
              aria-expanded={projectsMenu != null}
              // Over/out rather than enter/leave: React only synthesizes the
              // enter pair in a browser, and a pointer crossing the button's
              // own glyph must not count as leaving it.
              onPointerOver={(e) => {
                if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                openProjectsMenu();
              }}
              onPointerOut={(e) => {
                if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                foldProjectsMenu();
              }}
              onFocus={openProjectsMenu}
              onBlur={foldProjectsMenu}
              onClick={openProjectsMenu}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path
                  d="M4 5.5h6l1.6 2H20v11H4z"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
            <button
              type="button"
              className={`${styles.railMiniBtn}${boardCardCheckboxes ? ` ${styles.railMiniBtnOn}` : ""}`}
              data-select-mode-mini=""
              title={t("chat.boardSelectMode")}
              aria-label={t("chat.boardSelectMode")}
              aria-pressed={boardCardCheckboxes}
              onClick={toggleCheckboxes}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
                <rect
                  x="4"
                  y="4"
                  width="16"
                  height="16"
                  rx="3"
                  stroke="currentColor"
                  strokeWidth="1.7"
                />
                <path
                  d="m8 12.2 2.8 2.8L16 9.4"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
            <button
              type="button"
              className={styles.railMiniBtn}
              title={t("chat.boardAddFolder")}
              aria-label={t("chat.boardAddFolder")}
              onClick={() => setFoldersOpen(true)}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path
                  d="M4 5.5h6l1.6 2H20v11H4z"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinejoin="round"
                />
                <path
                  d="M12 10.5v6M9 13.5h6"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                />
              </svg>
            </button>
            <button
              type="button"
              className={styles.railMiniBtn}
              title={t("chat.boardColumns")}
              aria-label={t("chat.boardColumns")}
              onClick={() => setColumnsOpen(true)}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
                <rect
                  x="3.5"
                  y="5"
                  width="4.4"
                  height="14"
                  rx="1.4"
                  stroke="currentColor"
                  strokeWidth="1.7"
                />
                <rect
                  x="9.8"
                  y="5"
                  width="4.4"
                  height="14"
                  rx="1.4"
                  stroke="currentColor"
                  strokeWidth="1.7"
                />
                <rect
                  x="16.1"
                  y="5"
                  width="4.4"
                  height="14"
                  rx="1.4"
                  stroke="currentColor"
                  strokeWidth="1.7"
                />
              </svg>
            </button>
          </div>
        )}

        <div ref={columnsRef} className={styles.columns} onScroll={saveScroll}>
          {boardColumns.map((column) => {
            const lane = columns[column.id] ?? EMPTY_TASKS;
            const cards = filterCwd ? lane.filter((task) => task.cwd === filterCwd) : lane;
            const isTodo = column.id === todoColumnId;
            const mounted = mountedCards(column.id, cards.length);
            return (
              <section
                key={column.id}
                onContextMenu={(e) => openColumnMenu(e, column)}
                className={`${styles.column}${
                  dragOverColumnId === column.id ? ` ${styles.columnDrop}` : ""
                }${dragBlockedColumnId === column.id ? ` ${styles.columnDropBlocked}` : ""}`}
                data-column={column.id}
                data-column-color={column.color || undefined}
                style={
                  column.color
                    ? ({ "--column-color": column.color } as CSSProperties)
                    : undefined
                }
                data-column-takes={
                  column.kind !== "stage" || column.anchor === "done" || column.anchor === "wait"
                    ? "yes"
                    : "no"
                }
              >
                {/* What the lane would do with the card, said under the pointer
                    itself: a cross for a lane that refuses it, a tick for Done
                    (it closes the card) and a return arrow for Wait (it sends
                    the card back to the workflow). */}
                {dragBlockedColumnId === column.id ? (
                  <div
                    className={`${styles.columnMark} ${styles.columnMarkBlocked}`}
                    data-drop-mark="blocked"
                    aria-hidden
                  >
                    ✕
                  </div>
                ) : dragActionMark?.columnId === column.id ? (
                  <div
                    className={`${styles.columnMark} ${styles.columnMarkAction}`}
                    data-drop-mark={dragActionMark.kind}
                    aria-hidden
                  >
                    {dragActionMark.kind === "done" ? "✓" : "↩"}
                  </div>
                ) : null}
                <div className={styles.columnHead}>
                  <span className={styles.columnTitle}>{columnTitle(column)}</span>
                  {/* A column that adds instructions to its cards' turns says
                      so, with the instructions themselves on the pointer's rest. */}
                  {column.instructions ? (
                    <span
                      className={styles.columnInstructionsMark}
                      data-column-instructions-mark=""
                      role="img"
                      aria-label={t("chat.boardColumnInstructionsMark")}
                      title={column.instructions}
                    >
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden>
                        <path
                          d="M5 7h14M5 12h14M5 17h9"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                        />
                      </svg>
                    </span>
                  ) : null}
                  <span className={styles.columnCount}>{cards.length}</span>
                  {/* A lane the reader allows to write tasks offers the same
                      "+" Todo's project groups do. */}
                  {column.acceptsNewTasks && laneWritesTasks ? (
                    <>
                      <span className={styles.groupSpacer} />
                      <button
                        type="button"
                        className={styles.iconBtn}
                        data-column-add=""
                        // No right click here: an empty chat belongs to a
                        // folder's "+", and this one already asks the project.
                        title={t("chat.boardAddTask")}
                        aria-label={t("chat.boardAddTask")}
                        onClick={(e) => openLaneComposer(e, column.id)}
                      >
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
                          <path
                            d="M12 5v14M5 12h14"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                          />
                        </svg>
                      </button>
                    </>
                  ) : null}
                </div>
                <div
                  ref={(el) => {
                    if (el) columnRefs.current.set(column.id, el);
                    else columnRefs.current.delete(column.id);
                  }}
                  className={`${styles.columnBody}${
                    cards.length > LANE_WINDOW_MIN ? ` ${styles.laneLong}` : ""
                  }`}
                  onScroll={(e) => {
                    saveScroll();
                    // The mounted end reached: this lane's next page joins it.
                    growLane(column.id, e.currentTarget, cards.length);
                  }}
                >
                  {/* The lane's own new-task form: the same form Todo writes
                      with, in the lane the reader allowed. It sits under the
                      project the card will belong to, because a lane holds
                      every project's cards and a task owns exactly one. */}
                  {laneFormId === column.id && newTaskForm ? (
                    <div className={styles.group} data-column-form={column.id}>
                      <div className={styles.groupHead}>
                        <span className={styles.groupName} title={newTaskForm.cwd}>
                          {folderLabel(newTaskForm.cwd, newTaskForm.cwd)}
                        </span>
                        {renderFolderTag(newTaskForm.cwd, "lane")}
                      </div>
                      {renderNewTaskForm(newTaskForm.cwd, column.id)}
                    </div>
                  ) : !isTodo &&
                    column.acceptsNewTasks &&
                    laneWritesTasks &&
                    boardAddCardStyle !== "hidden" ? (
                    <button
                      type="button"
                      className={
                        boardAddCardStyle === "compact"
                          ? `${styles.addCard} ${styles.addCardCompact}`
                          : styles.addCard
                      }
                      title={t("chat.boardAddTaskCard")}
                      onClick={(e) => openLaneComposer(e, column.id)}
                    >
                      {t("chat.boardAddTaskCard")}
                    </button>
                  ) : null}
                  {isTodo
                    ? visibleGroups.map((group, groupIndex) => (
                        <div
                          key={group.cwd}
                          className={`${styles.group}${
                            draggingGroupCwd === group.cwd ? ` ${styles.groupDragging}` : ""
                          }${
                            groupDropHint?.cwd === group.cwd
                              ? groupDropHint.position === "above"
                                ? ` ${styles.groupDropAbove}`
                                : ` ${styles.groupDropBelow}`
                              : ""
                          }`}
                          data-group={group.cwd}
                        >
                          <div
                            className={styles.groupHead}
                            onContextMenu={(e) => openFolderMenu(e, group.cwd, "lane")}
                          >
                            <span className={styles.groupName} title={group.cwd}>
                              {group.label}
                            </span>
                            {renderFolderTag(group.cwd, "lane")}
                            {renderQueueBadge(group.cwd)}
                            <span className={styles.groupCount}>{group.tasks.length}</span>
                            <span className={styles.groupSpacer} />
                            <span className={styles.groupActions}>
                              {!group.loose ? (
                                isTouchUi ? (
                                  <>
                                    <button
                                      type="button"
                                      className={styles.iconBtn}
                                      disabled={groupIndex === 0}
                                      title={t("chat.moveFolderUp")}
                                      aria-label={t("chat.moveFolderUp")}
                                      onClick={() => moveGroup(group.cwd, -1)}
                                    >
                                      <svg
                                        width="12"
                                        height="12"
                                        viewBox="0 0 24 24"
                                        fill="none"
                                        aria-hidden
                                      >
                                        <path
                                          d="m6 14 6-6 6 6"
                                          stroke="currentColor"
                                          strokeWidth="2"
                                          strokeLinecap="round"
                                          strokeLinejoin="round"
                                        />
                                      </svg>
                                    </button>
                                    <button
                                      type="button"
                                      className={styles.iconBtn}
                                      disabled={groupIndex === visibleGroups.length - 1}
                                      title={t("chat.moveFolderDown")}
                                      aria-label={t("chat.moveFolderDown")}
                                      onClick={() => moveGroup(group.cwd, 1)}
                                    >
                                      <svg
                                        width="12"
                                        height="12"
                                        viewBox="0 0 24 24"
                                        fill="none"
                                        aria-hidden
                                      >
                                        <path
                                          d="m6 10 6 6 6-6"
                                          stroke="currentColor"
                                          strokeWidth="2"
                                          strokeLinecap="round"
                                          strokeLinejoin="round"
                                        />
                                      </svg>
                                    </button>
                                  </>
                                ) : (
                                  <span
                                    className={styles.groupGrip}
                                    role="button"
                                    tabIndex={-1}
                                    data-group-grip={group.cwd}
                                    title={t("chat.reorderFolder")}
                                    aria-label={t("chat.reorderFolder")}
                                    onPointerDown={startGroupDrag(group.cwd)}
                                  >
                                    <svg
                                      width="10"
                                      height="14"
                                      viewBox="0 0 10 14"
                                      fill="currentColor"
                                      aria-hidden
                                    >
                                      <circle cx="2.5" cy="2.5" r="1.2" />
                                      <circle cx="7.5" cy="2.5" r="1.2" />
                                      <circle cx="2.5" cy="7" r="1.2" />
                                      <circle cx="7.5" cy="7" r="1.2" />
                                      <circle cx="2.5" cy="11.5" r="1.2" />
                                      <circle cx="7.5" cy="11.5" r="1.2" />
                                    </svg>
                                  </span>
                                )
                              ) : null}
                              <button
                                type="button"
                                className={styles.iconBtn}
                                title={t("chat.boardAddTaskHint")}
                                aria-label={t("chat.boardAddTask")}
                                onClick={() => openComposer(group.cwd)}
                                onContextMenu={(e) => openTaskPicker(e, group.cwd)}
                              >
                                <svg
                                  width="12"
                                  height="12"
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  aria-hidden
                                >
                                  <path
                                    d="M12 5v14M5 12h14"
                                    stroke="currentColor"
                                    strokeWidth="2"
                                    strokeLinecap="round"
                                  />
                                </svg>
                              </button>
                            </span>
                          </div>
                          {newTaskForm?.cwd === group.cwd && !laneFormId ? (
                            renderNewTaskForm(group.cwd, group.cwd)
                          ) : boardAddCardStyle !== "hidden" ? (
                            <button
                              type="button"
                              className={
                                boardAddCardStyle === "compact"
                                  ? `${styles.addCard} ${styles.addCardCompact}`
                                  : styles.addCard
                              }
                              title={t("chat.boardAddTaskCard")}
                              onClick={() => openComposer(group.cwd)}
                            >
                              {t("chat.boardAddTaskCard")}
                            </button>
                          ) : null}
                          {(todoMounted.get(group.cwd) ?? EMPTY_TASKS).map((task) =>
                            renderCard(task, group),
                          )}
                        </div>
                      ))
                    : cards.slice(0, mounted).map((task) => renderCard(task, null))}
                  {/* A lane narrowed to nothing says which narrowing left it
                      empty: no cards at all, or none of them starred. */}
                  {isTodo && !visibleGroups.length ? (
                    <p className={styles.empty}>
                      {favoritesOnly ? t("chat.boardNoFavorites") : t("chat.boardNoFolders")}
                    </p>
                  ) : null}
                  {!isTodo && !cards.length ? (
                    <p className={styles.empty}>
                      {favoritesOnly ? t("chat.boardNoFavorites") : t("chat.boardNoTasks")}
                    </p>
                  ) : null}
                </div>
              </section>
            );
          })}
        </div>
      </div>

      {/* Mobile only: both actions live under the thumb instead of the top
          corners, where a one-handed grip cannot reach them. */}
      <div className={styles.actions}>
        <button
          type="button"
          className={`${styles.actionBtn} ${
            railOpen || filterCwd !== null ? styles.actionBtnOn : ""
          }`}
          aria-expanded={railOpen}
          onClick={() => setRailOpen((open) => !open)}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
            <path
              d="M4 5.5h6l1.6 2H20v11H4z"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinejoin="round"
            />
          </svg>
          <span className={styles.actionLabel}>
            {filterCwd ? folderLabel(filterCwd, filterCwd) : t("chat.boardProjects")}
          </span>
        </button>
        <button
          type="button"
          className={styles.actionBtn}
          onClick={() => setFoldersOpen(true)}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
            <rect
              x="3.5"
              y="5"
              width="17"
              height="14"
              rx="2.4"
              stroke="currentColor"
              strokeWidth="1.7"
            />
            <path
              d="M9.5 5v14M14.5 5v14"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
            />
          </svg>
          <span className={styles.actionLabel}>{t("chat.boardFoldersTitle")}</span>
        </button>
        <button type="button" className={styles.actionBtn} onClick={() => setColumnsOpen(true)}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
            <rect
              x="3.5"
              y="5"
              width="4"
              height="14"
              rx="1.4"
              stroke="currentColor"
              strokeWidth="1.7"
            />
            <rect
              x="10"
              y="5"
              width="4"
              height="14"
              rx="1.4"
              stroke="currentColor"
              strokeWidth="1.7"
            />
            <rect
              x="16.5"
              y="5"
              width="4"
              height="14"
              rx="1.4"
              stroke="currentColor"
              strokeWidth="1.7"
            />
          </svg>
          <span className={styles.actionLabel}>{t("chat.boardColumns")}</span>
        </button>
        <button
          type="button"
          className={`${styles.actionBtn}${boardCardCheckboxes ? ` ${styles.actionBtnOn}` : ""}`}
          data-select-mode-action=""
          aria-pressed={boardCardCheckboxes}
          onClick={toggleCheckboxes}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
            <rect x="4" y="4" width="16" height="16" rx="3" stroke="currentColor" strokeWidth="1.7" />
            <path
              d="m8 12.2 2.8 2.8L16 9.4"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span className={styles.actionLabel}>{t("chat.boardSelectModeShort")}</span>
        </button>
      </div>

      {/* The folded rail's projects icon hands the list out here: same rows as
          the rail, marked where the board is narrowed, and a press picks one. */}
      {projectsMenu &&
        createPortal(
          <div
            className={styles.menu}
            style={{ left: projectsMenu.x, top: projectsMenu.y }}
            role="menu"
            aria-label={t("chat.boardProjects")}
            onPointerOver={holdProjectsMenu}
            onPointerOut={foldProjectsMenu}
          >
            <div className={styles.menuHead}>{t("chat.boardProjects")}</div>
            <button
              type="button"
              role="menuitem"
              data-rail-projects-all=""
              className={`${styles.menuItem}${filterCwd === null ? ` ${styles.menuItemOn}` : ""}`}
              onClick={() => {
                setFilterCwd(null);
                setProjectsMenu(null);
              }}
            >
              <span className={styles.railLabel}>{t("chat.boardAllProjects")}</span>
              <span className={styles.railCount}>{visibleTasks.length}</span>
            </button>
            {groups.map((group) => (
              <button
                key={group.cwd}
                type="button"
                role="menuitem"
                data-rail-project={group.cwd}
                title={group.cwd}
                className={`${styles.menuItem}${
                  filterCwd === group.cwd ? ` ${styles.menuItemOn}` : ""
                }`}
                onClick={() => {
                  setFilterCwd(filterCwd === group.cwd ? null : group.cwd);
                  setProjectsMenu(null);
                }}
              >
                <span className={styles.railLabel}>{group.label}</span>
                <span className={styles.railCount}>
                  {visibleTasks.filter((task) => task.cwd === group.cwd).length}
                </span>
              </button>
            ))}
          </div>,
          document.body,
        )}

      {agentMenu &&
        createPortal(
          <div
            ref={agentMenuRef}
            className={styles.menu}
            style={{ left: agentMenu.x, top: agentMenu.y }}
            role="menu"
          >
            <div className={styles.menuHead}>{t("chat.boardStartOther")}</div>
            {/* The arrow that opened this menu is the start button itself, so
                the agent picked here is a start, not a question to re-ask. */}
            {adapters.map((adapter) => (
              <button
                key={adapter.id}
                type="button"
                role="menuitem"
                className={styles.menuItem}
                onClick={() => {
                  const task = agentMenu.task;
                  setAgentMenu(null);
                  void startTask(task, adapter.id);
                }}
              >
                <span
                  className={`${styles.dot} ${
                    agentAvailability[adapter.id] ? styles.dotOn : styles.dotOff
                  }`}
                  aria-hidden
                />
                {adapter.label}
              </button>
            ))}
          </div>,
          document.body,
        )}

            {newTaskModeMenu &&
        createPortal(
          <div
            className={styles.menu}
            style={{ left: newTaskModeMenu.x, bottom: newTaskModeMenu.bottom }}
            role="menu"
          >
            <div className={styles.menuHead}>{t("chat.modeSection")}</div>
            {COMPOSER_MODES.map((mode) => (
              <button
                key={mode}
                type="button"
                role="menuitem"
                className={styles.menuItem}
                aria-current={newTaskMode === mode ? "true" : undefined}
                onClick={() => {
                  setNewTaskMode(mode);
                  setNewTaskModeMenu(null);
                }}
              >
                <span className={styles.modeDot} data-composer-mode={mode} aria-hidden />
                <span className={styles.menuModeLabel}>{t(COMPOSER_MODE_LABEL_KEY[mode])}</span>
                {newTaskMode === mode ? (
                  <span className={styles.menuModeCheck} aria-hidden>
                    ✓
                  </span>
                ) : null}
              </button>
            ))}
          </div>,
          document.body,
        )}

      <ShareLinkTip tip={shareTip} />

      {taskMenu &&
        createPortal(
          <div
            ref={taskMenuRef}
            className={styles.menu}
            style={{
              left: taskMenuPos?.x ?? taskMenu.x,
              top: taskMenuPos?.y ?? taskMenu.y,
              visibility: taskMenuPos ? "visible" : "hidden",
            }}
            role="menu"
          >
            {/* A task is a chat, and a chat sends its prompts in a mode: the
                four rows the composer's right click offers stand here too, so
                the mode is picked where the card is, not after opening it. */}
            {/* The mode is formed with the prompt, and a prompt is formed in
                Todo: a card that already runs, closed or waiting offers no
                mode list — its mode is what it was written in. */}
            {columnOf(taskMenu.task).id === todoColumnId ? (
              <>
                <div className={styles.menuHead}>{t("chat.modeSection")}</div>
                {COMPOSER_MODES.map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    role="menuitem"
                    className={styles.menuItem}
                    aria-current={taskMode(taskMenu.task) === mode ? "true" : undefined}
                    onClick={() => {
                      const id = taskMenu.task.id;
                      setTaskMenu(null);
                      setComposerMode(id, mode);
                    }}
                  >
                    <span
                      className={styles.modeDot}
                      data-composer-mode={mode}
                      aria-hidden
                    />
                    <span className={styles.menuModeLabel}>
                      {t(COMPOSER_MODE_LABEL_KEY[mode])}
                    </span>
                    {taskMode(taskMenu.task) === mode ? (
                      <span className={styles.menuModeCheck} aria-hidden>
                        ✓
                      </span>
                    ) : null}
                  </button>
                ))}
                <div className={styles.menuDivider} aria-hidden />
              </>
            ) : null}
            {/* A task that has run has a dialogue worth glancing at, so the
                card's menu opens with the peek; a card that never started has
                none yet. */}
            {taskMenu.task.startedAt ? (
              <button
                type="button"
                role="menuitem"
                className={styles.menuItem}
                onClick={() => openTaskPeek(taskMenu.task)}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden>
                  <path
                    d="M4 6.5A1.5 1.5 0 0 1 5.5 5h13A1.5 1.5 0 0 1 20 6.5v8a1.5 1.5 0 0 1-1.5 1.5H12l-4.5 3.5V16H5.5A1.5 1.5 0 0 1 4 14.5v-8Z"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                {t("chat.boardPeekCard")}
              </button>
            ) : null}
            {/* A task that has not started is still only a description, so it
                stays rewritable; once it runs, the text is what was sent. */}
            {!taskMenu.task.startedAt ? (
              <button
                type="button"
                role="menuitem"
                className={styles.menuItem}
                onClick={() => startTaskEdit(taskMenu.task)}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden>
                  <path
                    d="M4.5 19.5h15M6 15.5l9.6-9.6a1.7 1.7 0 0 1 2.4 2.4L8.4 18H6v-2.5Z"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                {t("chat.boardEditTask")}
              </button>
            ) : null}
            {/* A Wait card is a task whose agent stopped — its turn finished,
                or it is asking something — so what is most likely wanted from
                the board is the next prompt, typed right here. A Done card is
                the same door: writing into a task the user had closed reopens
                it, so the prompt is offered here instead of a Reopen first. */}
            {columnOf(taskMenu.task).acceptsPrompt ? (
              <button
                type="button"
                role="menuitem"
                className={styles.menuItem}
                onClick={() => startPromptEntry(taskMenu.task)}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden>
                  <path
                    d="M12 19V5M12 5l-6 6M12 5l6 6"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                {t("chat.boardNextPrompt")}
              </button>
            ) : null}
            {/* Wait is a log of finished turns, and closing it card by card is
                a press per card: from any card standing there the menu closes
                the whole lane at once. */}
            {columnOf(taskMenu.task).anchor === "wait" ? (
              <button
                type="button"
                role="menuitem"
                className={styles.menuItem}
                onClick={finishWaitLane}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden>
                  <path
                    d="m5 12.5 4.5 4.5L19 7.5"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                {t("chat.boardMarkAllDone")}
              </button>
            ) : null}
            {/* A card the reader parked on a lane of its own comes back to the
                workflow by losing the placement. Moving *between* lanes is the
                drag's job — the menu does not offer a list of them. */}
            {taskMenu.task.boardColumnId ? (
              <button
                type="button"
                role="menuitem"
                className={styles.menuItem}
                onClick={() => {
                  const task = taskMenu.task;
                  setTaskMenu(null);
                  void setTaskColumn(task.id, null);
                }}
              >
                <span className={styles.menuIcon} aria-hidden>
                  ↩
                </span>
                {t("chat.boardReturnToFlow")}
              </button>
            ) : null}
            {/* Star the card (or drop the star): a favourite wears a small heart
                on the board and a row in the rail's Favorites section. */}
            <button
              type="button"
              role="menuitem"
              className={styles.menuItem}
              onClick={() => {
                const task = taskMenu.task;
                setTaskMenu(null);
                void setTaskFavorite(task.id, !task.favorite);
              }}
            >
              <span
                className={`${styles.menuIcon} ${
                  taskMenu.task.favorite ? styles.menuIconHeart : ""
                }`}
              >
                <HeartIcon size={13} filled={Boolean(taskMenu.task.favorite)} />
              </span>
              {taskMenu.task.favorite ? t("chat.boardRemoveFavorite") : t("chat.boardAddFavorite")}
            </button>
            {/* The task's chat, shareable like any other chat: the card lives
                off the tree, so its menu is the only place to hand the link on. */}
            <button
              type="button"
              role="menuitem"
              className={styles.menuItem}
              onClick={() => {
                const task = taskMenu.task;
                const at = taskMenuPos ?? { x: taskMenu.x, y: taskMenu.y };
                setTaskMenu(null);
                void shareLink(chatLink(task.id), t("chat.shareChatCopied"), at.x, at.y);
              }}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path
                  d="M12 3v10M12 3l-3.5 3.5M12 3l3.5 3.5M5 14v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              {t("common.share")}
            </button>
            <button
              type="button"
              role="menuitem"
              className={styles.menuItem}
              onClick={() => {
                const task = taskMenu.task;
                setTaskMenu(null);
                setExportTaskId(task.id);
              }}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path
                  d="M12 3v12m0 0 5-5m-5 5-5-5M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              {t("chat.exportChat")}
            </button>
            <button
              type="button"
              role="menuitem"
              className={styles.menuItem}
              onClick={() => {
                const task = taskMenu.task;
                setTaskMenu(null);
                setDeriveError(null);
                // The chat lives on this board, so its folder comes from the
                // board's own set; the source folder wins as the default
                // when it is in it.
                const options = deriveFolderOptions(task, board?.folders ?? []);
                setDeriveFolder(options.includes(task.cwd) ? task.cwd : (options[0] ?? task.cwd));
                setDeriveProvider("");
                setDeriveTask(task);
              }}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path
                  d="M7 5v6a4 4 0 0 0 4 4h6m0 0-3-3m3 3-3 3"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              {t("chat.boardDeriveChat")}
            </button>
            {/* The same door the card's cross opens: the confirm dialog, so a
                right-click cannot drop a chat the buttons would have asked
                about. */}
            <button
              type="button"
              role="menuitem"
              className={`${styles.menuItem} ${styles.menuItemDanger}`}
              onClick={() => {
                const task = taskMenu.task;
                setTaskMenu(null);
                setConfirmDelete([task]);
              }}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path
                  d="M4.5 6.5h15M9.5 6.5V5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v1.5M7 6.5l.8 12a1 1 0 0 0 1 1h6.4a1 1 0 0 0 1-1l.8-12M10.5 10.5v5M13.5 10.5v5"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              {t("common.delete")}
            </button>
          </div>,
          document.body,
        )}

      {/* A right-click on a card of the selection: only what several cards can
          be told at once — favourite, move to a lane, delete. */}
      {bulkMenu &&
        createPortal(
          <div
            ref={bulkMenuRef}
            className={styles.menu}
            style={{
              left: bulkMenuPos?.x ?? bulkMenu.x,
              top: bulkMenuPos?.y ?? bulkMenu.y,
              visibility: bulkMenuPos ? "visible" : "hidden",
            }}
            role="menu"
            aria-label={t("chat.boardSelectedCount", { count: selectedTasks.length })}
            data-bulk-menu=""
          >
            <div className={styles.menuHead}>
              {t("chat.boardSelectedCount", { count: selectedTasks.length })}
            </div>
            <button
              type="button"
              role="menuitem"
              className={styles.menuItem}
              disabled={
                selectableTasks.length > 0 &&
                selectableTasks.every((task) => selectedIds.has(task.id))
              }
              onClick={() => {
                setBulkMenu(null);
                setSelectedIds(new Set(selectableTasks.map((task) => task.id)));
              }}
            >
              {t("chat.boardSelectAll", { count: selectableTasks.length })}
            </button>
            <div className={styles.menuDivider} aria-hidden />
            <button
              type="button"
              role="menuitem"
              className={styles.menuItem}
              onClick={() => {
                setBulkMenu(null);
                favoriteSelected();
              }}
            >
              <span
                className={`${styles.menuIcon}${
                  allSelectedFavorite ? ` ${styles.menuIconHeart}` : ""
                }`}
              >
                <HeartIcon size={13} filled={allSelectedFavorite} />
              </span>
              {allSelectedFavorite ? t("chat.boardRemoveFavorite") : t("chat.boardAddFavorite")}
            </button>
            <div className={styles.menuDivider} aria-hidden />
            <div className={styles.menuHead}>{t("chat.boardMoveToColumn")}</div>
            {renderBulkColumns()}
            <div className={styles.menuDivider} aria-hidden />
            <button
              type="button"
              role="menuitem"
              className={`${styles.menuItem} ${styles.menuItemDanger}`}
              onClick={() => {
                setBulkMenu(null);
                setConfirmDelete(selectedTasks);
              }}
            >
              {t("common.delete")}
            </button>
          </div>,
          document.body,
        )}

      {peek ? (
        <BoardTaskPeek
          key={peek.taskId}
          taskId={peek.taskId}
          fallbackTitle={peek.title}
          fallbackCwd={peek.cwd}
          onOpen={(chatId) => {
            const target = peek;
            setPeek(null);
            // A card's chat is opened the way its card opens it (a draft for
            // a task that never started, the lead chat for a card led by an
            // orchestrator); a task with no card has no chat of its own — the
            // pane names the chat that owns it.
            if (target.card) void openTask(target.card);
            else {
              navigate("/chat");
              void selectSession(chatId);
            }
          }}
          onClose={() => setPeek(null)}
          onSelectTask={(nextTaskId) => {
            // A task kept in the orchestrator's card has no card of its own on
            // the board; the pane opens it by its id either way.
            const card =
              useAppStore
                .getState()
                .boardSessions.find((c) => (c.taskId ?? c.id) === nextTaskId) ?? null;
            setPeek(
              card
                ? { taskId: card.taskId ?? card.id, title: card.title, cwd: card.cwd, card }
                : { taskId: nextTaskId, title: "", cwd: "", card: null },
            );
          }}
          onTaskChanged={() => {
            if (boardId) void refreshBoardSessions(boardId);
          }}
        />
      ) : null}

      {workspaceCwd && (
        <WorkspaceModal
          cwd={workspaceCwd}
          onClose={() => setWorkspaceCwd(null)}
          onChanged={() => {
            void refreshWorkspaces();
            if (boardId) void refreshBoardSessions(boardId);
          }}
        />
      )}
      {folderMenu &&
        createPortal(
          <div
            ref={folderMenuRef}
            className={styles.menu}
            style={{
              left: folderMenuPos?.x ?? folderMenu.x,
              top: folderMenuPos?.y ?? folderMenu.y,
              visibility: folderMenuPos ? "visible" : "hidden",
            }}
            role="menu"
          >
            <button
              type="button"
              role="menuitem"
              className={styles.menuItem}
              onClick={() => addTaskToFolder(folderMenu.cwd)}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path
                  d="M12 5v14M5 12h14"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                />
              </svg>
              {t("chat.boardAddTask")}
            </button>
            {(() => {
              const ws = workspaceOf(folderMenu.cwd);
              const on = ws?.enabled === true;
              return (
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={on}
                  className={styles.menuItem}
                  onClick={() => {
                    const cwd = folderMenu.cwd;
                    setFolderMenu(null);
                    void toggleWorkspace(cwd);
                  }}
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden>
                    <path
                      d="M12 3.5 20.5 12 12 20.5 3.5 12 12 3.5Z"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinejoin="round"
                      fill={on ? "currentColor" : "none"}
                    />
                  </svg>
                  {t("chat.folderWorkspace")}
                </button>
              );
            })()}
            {/* A folder made a workspace: its orchestrator switches, env pool
                and flow live in one dialog (the wizard creates it). */}
            <button
              type="button"
              role="menuitem"
              className={styles.menuItem}
              onClick={() => {
                const cwd = folderMenu.cwd;
                setFolderMenu(null);
                setWorkspaceCwd(cwd);
              }}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path
                  d="M4 7.5 12 3l8 4.5v9L12 21l-8-4.5v-9ZM12 12l8-4.5M12 12 4 7.5M12 12v9"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                />
              </svg>
              {t("chat.folderWorkspaceSettings")}
            </button>
            <button
              type="button"
              role="menuitem"
              className={styles.menuItem}
              onClick={() => startFolderTagEdit(folderMenu.cwd, folderMenu.where)}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path
                  d="M4.5 7.5h15V18a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 18V7.5Z"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                />
                <path
                  d="M7.5 11h9M7.5 14.5h5.5"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
              {t("chat.folderTagMenu")}
            </button>
            {/* Both queue settings live in a flyout: the folder row opens it on
                hover (a tap opens it too), and the two switches are its items. */}
            <div
              className={styles.submenuHost}
              onMouseEnter={(e) => openQueueSubmenu(e.currentTarget)}
              onMouseLeave={closeQueueSubmenuSoon}
            >
              <button
                type="button"
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={queueSubmenu != null}
                className={`${styles.menuItem} ${
                  folderAutoRun?.[folderMenu.cwd] || folderWaitQueue?.[folderMenu.cwd]
                    ? styles.menuToggleOn
                    : ""
                }`}
                onClick={(e) => openQueueSubmenu(e.currentTarget)}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden>
                  <path
                    d="M4 6h16M4 12h16M4 18h10"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                  />
                </svg>
                {t("chat.boardFolderQueueMenu")}
                <span className={styles.submenuArrow} aria-hidden>
                  ›
                </span>
              </button>
            </div>
          </div>,
          document.body,
        )}

      {folderMenu &&
        queueSubmenu &&
        createPortal(
          <div
            ref={queueSubmenuRef}
            className={`${styles.menu} ${styles.submenuMenu}`}
            style={{ left: queueSubmenu.x, top: queueSubmenu.y }}
            role="menu"
            aria-label={t("chat.boardFolderQueueMenu")}
            onMouseEnter={clearQueueTimer}
            onMouseLeave={closeQueueSubmenuSoon}
          >
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={folderAutoRun?.[folderMenu.cwd] === true}
              className={`${styles.menuItem} ${
                folderAutoRun?.[folderMenu.cwd] ? styles.menuToggleOn : ""
              }`}
              onClick={() => {
                // The menu stays open: both switches are often flipped in one go.
                const cwd = folderMenu.cwd;
                void setBoardFolderAutoRun(boardId, cwd, !folderAutoRun?.[cwd]);
              }}
            >
              <span className={styles.submenuCheck} aria-hidden>
                {folderAutoRun?.[folderMenu.cwd] ? "✓" : ""}
              </span>
              {t("chat.boardFolderQueue")}
            </button>
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={folderWaitQueue?.[folderMenu.cwd] === true}
              className={`${styles.menuItem} ${
                folderWaitQueue?.[folderMenu.cwd] ? styles.menuToggleOn : ""
              }`}
              title={t("chat.boardFolderWaitQueueHint")}
              data-folder-wait-queue=""
              onClick={() => {
                const cwd = folderMenu.cwd;
                void setBoardFolderWaitQueue(boardId, cwd, !folderWaitQueue?.[cwd]);
              }}
            >
              <span className={styles.submenuCheck} aria-hidden>
                {folderWaitQueue?.[folderMenu.cwd] ? "✓" : ""}
              </span>
              {t("chat.boardFolderWaitQueue")}
            </button>
          </div>,
          document.body,
        )}

      {/* The free space of a lane is the lane itself: a right-click there
          names that column and opens the editor already on it. */}
      {columnMenu &&
        createPortal(
          <div
            ref={columnMenuRef}
            className={styles.menu}
            style={{
              left: columnMenuPos?.x ?? columnMenu.x,
              top: columnMenuPos?.y ?? columnMenu.y,
              visibility: columnMenuPos ? "visible" : "hidden",
            }}
            role="menu"
          >
            <button
              type="button"
              role="menuitem"
              className={styles.menuItem}
              data-column-settings-command=""
              onClick={() => configureColumn(columnMenu.columnId)}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden>
                <rect
                  x="3.5"
                  y="5"
                  width="4.4"
                  height="14"
                  rx="1.4"
                  stroke="currentColor"
                  strokeWidth="1.7"
                />
                <rect
                  x="9.8"
                  y="5"
                  width="4.4"
                  height="14"
                  rx="1.4"
                  stroke="currentColor"
                  strokeWidth="1.7"
                />
                <rect
                  x="16.1"
                  y="5"
                  width="4.4"
                  height="14"
                  rx="1.4"
                  stroke="currentColor"
                  strokeWidth="1.7"
                />
              </svg>
              {t("chat.boardColumnSettingsNamed", { name: columnMenu.name })}
            </button>
          </div>,
          document.body,
        )}

      {/* A lane's "+" asks which project the new card belongs to: a task owns
          exactly one, and the lane holds them all. The pick opens the form in
          that folder — the lane it stands in is already known. */}
      {laneMenu &&
        createPortal(
          <div
            className={styles.menu}
            style={{ left: laneMenu.x, top: laneMenu.y }}
            role="menu"
            aria-label={t("chat.boardAddTask")}
          >
            {(board?.folders ?? []).map((cwd) => (
              <button
                key={cwd}
                type="button"
                role="menuitem"
                className={styles.menuItem}
                title={cwd}
                onClick={() => {
                  const columnId = laneMenu.columnId;
                  setLaneMenu(null);
                  openComposer(cwd, columnId);
                }}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden>
                  <path
                    d="M3.5 6.5h6l1.6 2h9.4v9.5a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5V6.5Z"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinejoin="round"
                  />
                </svg>
                {folderLabel(cwd, cwd)}
              </button>
            ))}
          </div>,
          document.body,
        )}

      {foldersOpen &&
        createPortal(
          <div className={styles.backdrop} onClick={() => setFoldersOpen(false)}>
            <div
              className={styles.modal}
              role="dialog"
              aria-modal="true"
              aria-label={t("chat.boardFoldersTitle")}
              onClick={(e) => e.stopPropagation()}
            >
              <div className={styles.modalTitle}>{t("chat.boardFoldersTitle")}</div>
              {board?.folders.length ? (
                <div className={styles.folderList}>
                  {board.folders.map((cwd) => (
                    <div
                      key={cwd}
                      className={styles.folderRow}
                      onContextMenu={(e) => openFolderMenu(e, cwd, "dialog")}
                    >
                      {(() => {
                        const ws = workspaceOf(cwd);
                        return ws ? (
                          <span
                            className={styles.folderWorkspace}
                            data-off={!ws.enabled || undefined}
                            title={ws.enabled ? t("boardWs.workspace") : t("boardWs.workspaceOff")}
                          >
                            ◈
                          </span>
                        ) : null;
                      })()}
                      <span className={styles.folderPath} title={cwd}>
                        {cwd}
                      </span>
                      {renderFolderTag(cwd, "dialog")}
                      <button
                        type="button"
                        className={styles.iconBtn}
                        title={t("chat.mcpFolderMenu")}
                        aria-label={t("chat.mcpFolderMenu")}
                        onClick={() => setMcpCwd(cwd)}
                      >
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
                          <rect
                            x="3.5"
                            y="4"
                            width="17"
                            height="7"
                            rx="1.6"
                            stroke="currentColor"
                            strokeWidth="1.7"
                          />
                          <rect
                            x="3.5"
                            y="13"
                            width="17"
                            height="7"
                            rx="1.6"
                            stroke="currentColor"
                            strokeWidth="1.7"
                          />
                          <circle cx="7.5" cy="7.5" r="1" fill="currentColor" />
                          <circle cx="7.5" cy="16.5" r="1" fill="currentColor" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        className={`${styles.iconBtn} ${styles.iconDanger}`}
                        title={t("chat.boardRemoveFolder")}
                        aria-label={t("chat.boardRemoveFolder")}
                        onClick={() =>
                          void setBoardFolders(
                            boardId,
                            (board?.folders ?? []).filter((item) => item !== cwd),
                          )
                        }
                      >
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
                          <path
                            d="M6 6l12 12M18 6 6 18"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                          />
                        </svg>
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className={styles.modalText}>{t("chat.boardNoFolders")}</p>
              )}
              <div className={styles.modalActions}>
                <button
                  type="button"
                  className={styles.ghostBtn}
                  onClick={() => setBrowseOpen(true)}
                >
                  {t("chat.boardAddFolder")}
                </button>
                <button
                  type="button"
                  className={styles.primaryBtn}
                  onClick={() => setFoldersOpen(false)}
                >
                  {t("common.close")}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {confirmDelete &&
        createPortal(
          <div className={styles.backdrop} onClick={() => setConfirmDelete(null)}>
            <div
              className={styles.modal}
              role="dialog"
              aria-modal="true"
              aria-label={
                confirmDelete.length > 1
                  ? t("chat.boardDeleteSelectedTitle")
                  : t("chat.deleteSessionTitle")
              }
              onClick={(e) => e.stopPropagation()}
            >
              <div className={styles.modalTitle}>
                {confirmDelete.length > 1
                  ? t("chat.boardDeleteSelectedTitle")
                  : t("chat.deleteSessionTitle")}
              </div>
              <p className={styles.modalText}>
                {confirmDelete.length > 1
                  ? t("chat.boardDeleteSelectedBody", { count: confirmDelete.length })
                  : t("chat.deleteSessionBody")}
              </p>
              <div className={styles.modalActions}>
                <button
                  type="button"
                  className={styles.ghostBtn}
                  onClick={() => setConfirmDelete(null)}
                >
                  {t("common.cancel")}
                </button>
                <button
                  type="button"
                  className={styles.dangerBtn}
                  onClick={() => {
                    const ids = confirmDelete.map((task) => task.id);
                    setConfirmDelete(null);
                    setSelectedIds((current) =>
                      current.size
                        ? new Set([...current].filter((id) => !ids.includes(id)))
                        : current,
                    );
                    void Promise.all(ids.map((id) => deleteBoardTask(id)));
                  }}
                >
                  {t("common.delete")}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {deriveTask &&
        createPortal(
          <div className={styles.backdrop} onClick={() => setDeriveTask(null)}>
            <div
              className={`${styles.modal} ${styles.modalFixed}`}
              role="dialog"
              aria-modal="true"
              aria-label={t("chat.deriveChatTitle")}
              onClick={(e) => e.stopPropagation()}
            >
              <div className={styles.modalTitle}>{t("chat.deriveChatTitle")}</div>
              <p className={styles.modalText}>{t("chat.deriveChatHint")}</p>
              <div className={styles.folderList}>
                {deriveFolderOptions(deriveTask, board?.folders ?? []).map((cwd) => (
                  <label key={cwd} className={styles.folderRow}>
                    <input
                      type="radio"
                      name="derive-chat-folder"
                      checked={deriveFolder === cwd}
                      onChange={() => setDeriveFolder(cwd)}
                    />
                    <span className={styles.folderPath} title={cwd}>
                      {folderLabel(cwd, cwd)}
                    </span>
                  </label>
                ))}
              </div>
              {/* The agent the derived chat goes to: the default one from
                  settings unless another is picked here — the same row the
                  board's new-task form carries. */}
              <div className={styles.composerField}>
                <span className={styles.composerFieldLabel}>{t("chat.boardTaskAgent")}</span>
                <OptionPicker
                  variant="compact"
                  placement="down"
                  menuTitle={t("chat.boardTaskAgent")}
                  placeholder={t("common.pickAgent")}
                  value={deriveProvider || defaultTaskProvider || deriveTask.provider}
                  options={agentOptions.map((agent) => ({ value: agent.id, label: agent.label }))}
                  onChange={(value) => setDeriveProvider(value as AgentProvider)}
                />
              </div>
              {taskModelPicker && deriveModels.length ? (
                <div className={styles.composerField}>
                  <span className={styles.composerFieldLabel}>{t("chat.boardTaskModel")}</span>
                  <OptionPicker
                    variant="compact"
                    placement="up"
                    menuTitle={t("chat.boardTaskModel")}
                    placeholder={t("models.default")}
                    value={deriveModel}
                    options={[
                      { value: "", label: t("models.default") },
                      ...deriveModels.map((option) => ({
                        value: option.value,
                        label: modelDisplayName(option.value, option.name, t("models.auto")),
                      })),
                    ]}
                    onChange={setDeriveModel}
                  />
                </div>
              ) : null}
              {taskEffortPicker && deriveEffortParam ? (
                <div className={styles.composerField}>
                  <span className={styles.composerFieldLabel}>{t("models.effort")}</span>
                  <OptionPicker
                    variant="compact"
                    placement="up"
                    menuTitle={t("models.effort")}
                    placeholder={t("models.default")}
                    value={deriveEffort}
                    options={[
                      { value: "", label: t("models.default") },
                      ...deriveEffortParam.options.map((option) => ({
                        value: option.value,
                        label: modelParamLabel(deriveEffortParam.id, option.value, option.name),
                      })),
                    ]}
                    onChange={setDeriveEffort}
                  />
                </div>
              ) : null}
              <div className={styles.modalActions}>
                <PickButton
                  className={styles.ghostBtn}
                  caption={t("chat.boardDeriveBrowse")}
                  start={deriveFolder ?? defaultCwd}
                  onPick={setDeriveFolder}
                />
                <span className={styles.folderSpacer} />
                <button
                  type="button"
                  className={styles.ghostBtn}
                  onClick={() => setDeriveTask(null)}
                >
                  {t("common.cancel")}
                </button>
                <button
                  type="button"
                  className={styles.primaryBtn}
                  disabled={!deriveFolder || deriveBusy}
                  onClick={() => {
                    const task = deriveTask;
                    const cwd = deriveFolder;
                    if (!task || !cwd || deriveBusy) return;
                    // No pick here means the default agent of the settings —
                    // the source chat's own agent only when nothing is online.
                    const provider = deriveProvider || defaultTaskProvider || task.provider;
                    setDeriveBusy(true);
                    setDeriveError(null);
                    void (async () => {
                      try {
                        const ref = await api.exportChatReference(task.id);
                        const created = await createBoardTask({
                          boardId,
                          cwd,
                          description: "",
                          provider,
                          ...(taskModelPicker && deriveModel ? { model: deriveModel } : {}),
                          ...(taskEffortPicker && deriveEffortParam && deriveEffort
                            ? { modelParams: { [deriveEffortParam.id]: deriveEffort } }
                            : {}),
                        });
                        if (!created) {
                          setDeriveError(t("chat.deriveChatFailed"));
                          return;
                        }
                        stageComposerAttachments(created.id, [
                          { name: ref.fileName, path: ref.path, size: ref.size },
                        ]);
                        setDeriveTask(null);
                        await openTask(created);
                      } catch (err) {
                        setDeriveError(err instanceof Error ? err.message : String(err));
                      } finally {
                        setDeriveBusy(false);
                      }
                    })();
                  }}
                >
                  {deriveBusy ? t("chat.deriveChatWorking") : t("common.create")}
                </button>
              </div>
              {deriveError && <p className={styles.modalError}>{deriveError}</p>}
            </div>
          </div>,
          document.body,
        )}

      {mcpCwd &&
        createPortal(
          <McpFolderDialog open cwd={mcpCwd} onClose={() => setMcpCwd(null)} />,
          document.body,
        )}

      <ServerFolderBrowseDialog
        open={browseOpen}
        initialPath={defaultCwd}
        onClose={() => setBrowseOpen(false)}
        onSelect={(path) => {
          const folders = board?.folders ?? [];
          setBrowseOpen(false);
          if (!folders.includes(path)) void setBoardFolders(boardId, [...folders, path]);
        }}
      />

      {newTaskPicker && (
        <CreateSessionFolderPicker
          x={newTaskPicker.x}
          y={newTaskPicker.y}
          lockedCwd={newTaskPicker.cwd}
          agentOnly
          recentCwds={[]}
          agents={agentOptions}
          preferredProvider={preferredProvider}
          onClose={() => setNewTaskPicker(null)}
          onConfirm={async (cwd, provider) => {
            setNewTaskPicker(null);
            await createEmptyTask(cwd, provider as AgentProvider);
          }}
        />
      )}

      {exportTaskId &&
        createPortal(
          <ExportDialog open sessionId={exportTaskId} onClose={() => setExportTaskId(null)} />,
          document.body,
        )}

      {/* What the hand carries: a copy of the card rides under the pointer, so
          a drag always says *which* card is moving, not just where it would
          land. It is a picture, not a control — nothing under it hears the
          pointer while the drag is live. */}
      {dragPreview
        ? createPortal(
            <div
              className={styles.dragPreview}
              data-drag-preview=""
              style={{
                left: Math.max(
                  8,
                  Math.min(dragPreview.x + 14, window.innerWidth - 236),
                ),
                top: Math.max(8, Math.min(dragPreview.y + 14, window.innerHeight - 96)),
              }}
              aria-hidden
            >
              {dragPreview.text}
            </div>,
            document.body,
          )
        : null}

      {/* The strip's own settings: the four homes (never deleted) and the lanes
          the reader adds. Opened from any lane's ⋮ and from the rail. */}
      <BoardColumnsDialog
        open={columnsOpen}
        board={board}
        onClose={() => setColumnsOpen(false)}
      />
    </div>
  );
}
