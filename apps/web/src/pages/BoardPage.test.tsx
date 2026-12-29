// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, render, screen, waitFor, within, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import {
  DEFAULT_SETTINGS,
  defaultBoardColumns,
  type BoardColumnDto,
  type BoardDto,
  type FeedbackActionDto,
  type FeedbackJournalDto,
  type SessionDto,
  type TaskDetailDto,
} from "@acpio/shared";
import { useAppStore } from "../lib/store";
import { composerDraftSnapshot, forgetComposerDraft } from "../lib/composerDrafts";
import { I18nProvider } from "../lib/i18n";
import { BoardPage } from "./BoardPage";
import styles from "./BoardPage.module.css";
import pickerStyles from "../components/ModelPicker.module.css";

const apiMock = vi.hoisted(() => {
  /** A promise that never settles — the pending network round-trip. */
  const pending = <T,>(): Promise<T> => Promise.withResolvers<T>().promise;
  return {
    // The session-detail GET is the slow call this test guards: it stays
    // pending forever, so any handler that awaits it before navigating never
    // reaches the chat route and the assertion below fails.
    getSession: vi.fn(() => pending<unknown>()),
    // The board's list answers with what the store already holds: the seeded
    // cards stay as they are, and the page still sees the list arrive (it
    // waits on the skeleton until it does).
    listBoardSessions: vi.fn(async () => useAppStore.getState().boardSessions),
    // A drop inside a Todo group writes the group's order through this call.
    reorderSessions: vi.fn(async (items: Array<{ id: string; sortOrder: number }>) => items),
    // A drop onto another lane writes the card's placement through this one.
    // The server answers with the whole row it just wrote, so the fake merges
    // the patch into the card as the store currently holds it — not into the
    // fixture, which would smear every field the patch does not name.
    updateSession: vi.fn(async (id: string, patch: Record<string, unknown>) => ({
      ...(useAppStore.getState().boardSessions.find((row) => row.id === id) ?? task),
      ...patch,
      id,
    })),
    // Right-click + creates the task with no description before opening it.
    createSession: vi.fn(async (input: Record<string, unknown>) => ({
      ...task,
      id: "t2",
      title: "New chat",
      taskDescription: null,
      ...input,
    })),
    // openTask seeds a composer draft, whose debounced persist calls this
    // after the test's act window — it must not reject unhandled. The body
    // runs at call time, after module init, so the static import is live.
    updateSettings: vi.fn(async (patch: Record<string, unknown>) => ({
      ...DEFAULT_SETTINGS,
      ...patch,
    })),
    // The export dialog probes the server export dir when it opens.
    getExportDefaultDir: vi.fn(async () => ({ path: "/srv/exports" })),
    // The new-task form's model picker asks the agent what it can run.
    listModels: vi.fn(async () => ({ ok: true, models: [], modelParams: [] })),
    getModelParams: vi.fn(async () => ({ ok: true, modelParams: [] })),
    // The derived chat's source transcript, exported before the task is made.
    exportChatReference: vi.fn(async () => ({
      ok: true,
      path: "/srv/exports/ref.md",
      fileName: "ref.md",
      size: 42,
    })),
    // The board's own delete: the cross on a card and the card's menu both
    // reach it through the store, only after the confirm dialog.
    deleteSession: vi.fn(async () => ({ ok: true })),
    // The new-task form asks the picked agent for its `/` menu before the task
    // exists — the list itself comes from the test that needs one.
    agentCommands: vi.fn(async () => [] as Array<{ name: string; description: string }>),
    // The server picker behind the paperclip's second door lists a folder.
    browseDirectory: vi.fn(async () => ({ path: "C:/", parent: null, entries: [] })),
    // Starting a card from the board sends its description as the first turn.
    prompt: vi.fn(async () => undefined),
    setBoardFolderWaitQueue: vi.fn(async (_id: string, cwd: string, waitQueue: boolean) =>
      waitQueue ? { [cwd]: true } : {},
    ),
    // The files a reader copied in the file manager, named by the server: the
    // browser hides a copied file list from every script.
    clipboardFiles: vi.fn(async () => ({ files: [] as Array<{ name: string; path: string }> })),
    // Reordering the board's folders answers with the list it just wrote.
    setBoardFolders: vi.fn(async (_id: string, cwds: string[]) => ({ ok: true, folders: cwds })),
    // Workspaces of the board's folders: the stage badges and the flow view read them.
    listWorkspaces: vi.fn(async () => [] as unknown[]),
    // The peek's task inspector: no task row behind the seeded card.
    getTask: vi.fn(async () => {
      throw new Error("Not found");
    }),
    // The card pane's stage moves and environment returns.
    moveTaskStage: vi.fn(async () => ({ ok: true })),
    getTaskFeedback: vi.fn(async () => emptyJournal()),
    taskFeedback: vi.fn(async () => emptyJournal()),
    releaseWorkspaceEnv: vi.fn(async () => ({ id: "e1" })),
  };
});
vi.mock("../lib/api", () => ({ api: apiMock }));

// jsdom ships no matchMedia; the new-task picker reads a max-width query to
// decide between the popover and the mobile sheet.
if (!window.matchMedia) {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as never;
}

const board: BoardDto = {
  id: "b1",
  name: "Delivery",
  folders: ["/projects/app"],
  folderTags: {},
  folderAutoRun: {},
  folderWaitQueue: {},
  // A board always carries its four stage homes; the custom ones a test adds
  // are appended to this list.
  columns: defaultBoardColumns(),
  sortOrder: 0,
  createdAt: "2026-09-20T10:00:00.000Z",
};

const task: SessionDto = {
  id: "t1",
  title: "Login bug",
  provider: "omp",
  cwd: "/projects/app",
  mode: "agent",
  status: "idle",
  acpSessionId: null,
  themeId: null,
  sortOrder: 0,
  pinned: false,
  archived: false,
  boardId: "b1",
  taskDescription: "Fix the login bug",
  startedAt: null,
  doneAt: null,
  boardColumnId: null,
  mcpDisabledIds: [],
  createdAt: "2026-09-20T10:05:00.000Z",
  updatedAt: "2026-09-20T10:05:00.000Z",
  lastMessageAt: "2026-09-20T10:05:00.000Z",
};

function emptyJournal(file = "reports/analysis.md"): FeedbackJournalDto {
  return { file, journalPath: "reports/analysis.feedback.md", round: 1, threads: [] };
}

function installFeedbackMock() {
  let journal = emptyJournal();
  const apply = (action: FeedbackActionDto): FeedbackJournalDto => {
    if (action.action === "add") {
      const quote = action.quote?.trim() ?? "";
      journal = {
        ...journal,
        threads: [
          ...journal.threads,
          {
            id: `r${journal.threads.length + 1}`,
            resolved: false,
            quote: quote || null,
            anchor: quote
              ? {
                  quote,
                  prefix: action.prefix ?? "",
                  suffix: action.suffix ?? "",
                  section: "",
                  rev: "test",
                  start: 0,
                  end: quote.length,
                  detached: false,
                }
              : null,
            messages: [{ role: "human", round: journal.round, text: action.text }],
          },
        ],
      };
    } else if (action.action === "edit") {
      journal = {
        ...journal,
        threads: journal.threads.map((thread) =>
          thread.id === action.threadId
            ? {
                ...thread,
                messages: thread.messages.map((message, index) =>
                  index === 0 ? { ...message, text: action.text } : message,
                ),
              }
            : thread,
        ),
      };
    } else if (action.action === "delete") {
      journal = { ...journal, threads: journal.threads.filter((t) => t.id !== action.threadId) };
    } else if (action.action === "next_round") {
      journal = { ...journal, round: journal.round + 1 };
    }
    return journal;
  };
  apiMock.getTaskFeedback.mockImplementation(async () => journal);
  apiMock.taskFeedback.mockImplementation(async (_id, _path, action) => apply(action));
  return () => journal;
}

beforeEach(() => {
  apiMock.getTaskFeedback.mockReset().mockImplementation(async () => emptyJournal());
  apiMock.taskFeedback.mockReset().mockImplementation(async () => emptyJournal());
  // Typed text outlives the page on purpose (the board comes back with its
  // half-written task); each test starts with an empty draft registry.
  for (const key of Object.keys(composerDraftSnapshot())) forgetComposerDraft(key);
  useAppStore.setState({
    settings: DEFAULT_SETTINGS,
    boards: [board],
    boardSessions: [task],
    sessions: [],
    activeSessionId: null,
    activeSession: null,
    sessionLoading: false,
    // A rail narrowing outlives the page on purpose; each test starts wide.
    boardFilterCwd: {},
    // So does the header's collapse of the project rail.
    boardRailOpen: true,
    boardFavoritesOnly: {},
    // A mode picked on a card would outlive the test that picked it.
    composerModes: {},
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  // jsdom ships no scrollIntoView; the reading-position test installs a spy.
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
});

describe("Board loading skeleton", () => {
  // A board the store has not been handed yet: the wait has to read as a
  // skeleton, not as an empty board whose cards then pop in out of nowhere.
  it("draws the skeleton until the board's own list is in the store", async () => {
    useAppStore.setState({ boards: [], boardSessions: [] });
    const { container } = renderBoard();

    expect(screen.getByRole("status")).toBeTruthy();
    expect(container.querySelector("[data-column]")).toBeNull();

    act(() => {
      useAppStore.setState({ boards: [board], boardSessions: [task] });
    });

    expect(await screen.findByText("Fix the login bug")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("BoardPage card headline", () => {
  // The model-refined title lives in task.title, while the card body is the
  // task description — without a headline the refinement was invisible here.
  it("shows a refined title above the description", async () => {
    useAppStore.setState({
      boardSessions: [{ ...task, title: "Validate the login form" }],
    });
    renderBoard();

    const card = (await screen.findByText("Fix the login bug")).closest(
      "[data-task-id]",
    ) as HTMLElement;
    expect(within(card).getByText("Validate the login form")).toBeTruthy();
  });

  // Before refinement the title *is* the description's first line — showing
  // it too would print the same words twice on one card.
  it("omits the headline while the title still duplicates the description", async () => {
    useAppStore.setState({
      boardSessions: [{ ...task, title: "Fix the login bug" }],
    });
    renderBoard();

    await screen.findByText("Fix the login bug");
    expect(screen.queryByText("Fix the login bug")).toBeTruthy();
    // One element carries the text — the body, not a headline above it.
    expect(screen.getAllByText("Fix the login bug")).toHaveLength(1);
  });

  // The card says what its task runs on: the model pinned to it…
  it("names the model its task is pinned to, next to the agent", async () => {
    useAppStore.setState({
      boardSessions: [{ ...task, model: "pmuuvdc2xm3dz::deepseek-v4.1-flash" }],
    });
    renderBoard();

    const chip = await screen.findByText("Deepseek V4.1 Flash");
    expect(chip.closest("[data-task-id]")).toBeTruthy();
  });

  // …and, with nothing pinned, the agent's default from settings; with none
  // there either the chip says «auto» rather than naming a model nobody picked.
  it("falls back to the agent's default model, and says auto without one", async () => {
    useAppStore.setState({
      settings: { ...DEFAULT_SETTINGS, defaultModelByProvider: { omp: "openai/gpt-5.2" } },
      boardSessions: [{ ...task, model: null }],
    });
    const { unmount } = renderBoard();
    await screen.findByText("GPT 5.2");
    unmount();

    useAppStore.setState({ settings: DEFAULT_SETTINGS });
    renderBoard();
    await screen.findByText("auto");
  });

  // A task without a description falls back to the title as its body text.
  it("uses the title as the body when there is no description", async () => {
    useAppStore.setState({
      boardSessions: [{ ...task, title: "Empty-task title", taskDescription: "" }],
    });
    renderBoard();

    const body = await screen.findByText("Empty-task title");
    expect(body.closest("[data-task-id]")).toBeTruthy();
    // The body is the description-classed paragraph, not a headline.
    expect(body.className).toContain("cardText");
  });
});

describe("BoardPage Todo drag and drop", () => {
  const second: SessionDto = {
    ...task,
    id: "t2",
    title: "Second task",
    taskDescription: "Second task",
    sortOrder: 1,
    createdAt: "2026-09-20T10:06:00.000Z",
    updatedAt: "2026-09-20T10:06:00.000Z",
    lastMessageAt: "2026-09-20T10:06:00.000Z",
  };

  /** A drag as the browser reports it: press, move past the threshold, release
   *  over the card the point test answers with. */
  function dragCard(from: HTMLElement, over: HTMLElement) {
    // jsdom ships no point hit-testing; the card under the pointer is the one
    // the drag resolves against.
    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      writable: true,
      value: () => [over],
    });
    try {
      fireEvent.pointerDown(from, { pointerId: 1, pointerType: "mouse", button: 0, clientY: 10 });
      fireEvent.pointerMove(window, { pointerId: 1, pointerType: "mouse", clientY: 80 });
      fireEvent.pointerUp(window, { pointerId: 1, pointerType: "mouse", clientY: 80 });
    } finally {
      Reflect.deleteProperty(document, "elementsFromPoint");
    }
  }

  /** A touch that holds the card still first then moves is a drag, and the
   *  board must not pan under it — while a swipe that travels sooner is the
   *  scroll's and stays untouched (that was the broken half). */
  it("lets a touch swipe scroll the board and takes the card on a hold", async () => {
    const { container } = renderBoard();
    await screen.findByText("Fix the login bug");
    const card = container.querySelector('[data-task-id="t1"]') as HTMLElement;

    vi.useFakeTimers();
    // jsdom ships no point hit-testing: the finger travels over no lane at all.
    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      writable: true,
      value: () => [],
    });
    try {
      // A swipe travels before the hold: the drag gives up, nothing is blocked.
      fireEvent.pointerDown(card, { pointerId: 1, pointerType: "touch", clientY: 10 });
      fireEvent.pointerMove(window, { pointerId: 1, pointerType: "touch", clientX: 60, clientY: 10 });
      act(() => {
        vi.advanceTimersByTime(400);
      });
      expect(document.body.querySelector("[data-drag-preview]")).toBeNull();
      const swipe = new Event("touchmove", { cancelable: true, bubbles: true });
      window.dispatchEvent(swipe);
      expect(swipe.defaultPrevented).toBe(false);
      fireEvent.pointerUp(window, { pointerId: 1, pointerType: "touch", clientY: 10 });

      // A held finger owns the card: the pan is refused from the hold on, and
      // the card is carried as soon as the finger travels.
      fireEvent.pointerDown(card, { pointerId: 2, pointerType: "touch", clientY: 10 });
      act(() => {
        vi.advanceTimersByTime(400);
      });
      const held = new Event("touchmove", { cancelable: true, bubbles: true });
      window.dispatchEvent(held);
      expect(held.defaultPrevented).toBe(true);
      fireEvent.pointerMove(window, { pointerId: 2, pointerType: "touch", clientY: 80 });
      expect(document.body.querySelector("[data-drag-preview]")).toBeTruthy();
      const pan = new Event("touchmove", { cancelable: true, bubbles: true });
      window.dispatchEvent(pan);
      expect(pan.defaultPrevented).toBe(true);

      // The end of the drag hands the gesture back.
      fireEvent.pointerUp(window, { pointerId: 2, pointerType: "touch", clientY: 80 });
      const later = new Event("touchmove", { cancelable: true, bubbles: true });
      window.dispatchEvent(later);
      expect(later.defaultPrevented).toBe(false);
    } finally {
      vi.useRealTimers();
      Reflect.deleteProperty(document, "elementsFromPoint");
    }
  });

  // A phone has no right button, so the hold is where the card's menu lives:
  // a held finger lifted where it stood opens it, and nothing is carried.
  it("opens the card's menu on a held finger that lifts without travelling", async () => {
    const { container } = renderBoard();
    await screen.findByText("Fix the login bug");
    const card = container.querySelector('[data-task-id="t1"]') as HTMLElement;

    vi.useFakeTimers();
    try {
      fireEvent.pointerDown(card, { pointerId: 1, pointerType: "touch", clientX: 20, clientY: 10 });
      act(() => {
        vi.advanceTimersByTime(400);
      });
      // The hold arms the card; nothing rides under the finger until it moves.
      expect(document.body.querySelector("[data-drag-preview]")).toBeNull();
      fireEvent.pointerUp(window, { pointerId: 1, pointerType: "touch", clientX: 20, clientY: 10 });
    } finally {
      vi.useRealTimers();
    }

    await waitFor(() => expect(document.querySelector('[role="menu"]')).toBeTruthy());
  });

  // The same hold that travels is the drag — and a drag is not a menu.
  it("keeps the drag for a held finger that travels and opens no menu", async () => {
    const { container } = renderBoard();
    await screen.findByText("Fix the login bug");
    const card = container.querySelector('[data-task-id="t1"]') as HTMLElement;

    vi.useFakeTimers();
    try {
      fireEvent.pointerDown(card, { pointerId: 1, pointerType: "touch", clientX: 20, clientY: 10 });
      act(() => {
        vi.advanceTimersByTime(400);
      });
      // The point test has nothing to answer with in jsdom: the finger carries
      // the card over no lane, so the release writes nothing.
      Object.defineProperty(document, "elementsFromPoint", {
        configurable: true,
        writable: true,
        value: () => [],
      });
      try {
        fireEvent.pointerMove(window, {
          pointerId: 1,
          pointerType: "touch",
          clientX: 60,
          clientY: 10,
        });
        expect(document.body.querySelector("[data-drag-preview]")).toBeTruthy();
        fireEvent.pointerUp(window, { pointerId: 1, pointerType: "touch", clientX: 60, clientY: 10 });
      } finally {
        Reflect.deleteProperty(document, "elementsFromPoint");
      }
    } finally {
      vi.useRealTimers();
    }

    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  // The arrows move a card one slot at a time; the drag is the same move made
  // where the card is — the release writes the group's order the arrows write.
  it("moves a card below the one it was dropped on", async () => {
    useAppStore.setState({ boardSessions: [task, second] });
    const { container } = renderBoard();
    await screen.findByText("Fix the login bug");

    const cardOf = (id: string) =>
      container.querySelector(`[data-task-id="${id}"]`) as HTMLElement;
    dragCard(cardOf("t1"), cardOf("t2"));

    await waitFor(() => expect(apiMock.reorderSessions).toHaveBeenCalledTimes(1));
    expect(apiMock.reorderSessions.mock.calls[0][0]).toEqual([
      { id: "t2", themeId: null, sortOrder: 0 },
      { id: "t1", themeId: null, sortOrder: 1 },
    ]);
    // The lane shows the drop at once, before the server answers.
    const order = Array.from(
      container.querySelectorAll('[data-column="todo"] [data-task-id]'),
    ).map((el) => el.getAttribute("data-task-id"));
    expect(order).toEqual(["t2", "t1"]);

    // The pointerup that ends a drag is not a press on the card either.
    fireEvent.click(cardOf("t1"));
    expect(useAppStore.getState().activeSessionId).toBeNull();
  });

  // The swallow covers the one click its own pointerup produces: the next press
  // on a card — a lane's card included — opens that card as usual.
  it("opens a card of another lane on the press that follows a drag", async () => {
    const waiting: SessionDto = {
      ...second,
      id: "t3",
      title: "Waiting task",
      taskDescription: "Waiting task",
      startedAt: "2026-09-20T11:00:00.000Z",
      doneAt: null,
      sortOrder: 0,
    };
    useAppStore.setState({ boardSessions: [task, second, waiting] });
    const { container } = renderBoard();
    await screen.findByText("Waiting task");

    const cardOf = (id: string) =>
      container.querySelector(`[data-task-id="${id}"]`) as HTMLElement;
    dragCard(cardOf("t1"), cardOf("t2"));
    await waitFor(() => expect(apiMock.reorderSessions).toHaveBeenCalledTimes(1));

    await userEvent.click(cardOf("t3"));

    expect(useAppStore.getState().activeSessionId).toBe("t3");
  });

  // The project group is the list being reordered: a card of another folder is
  // no slot for this one, and the drop leaves the order alone.
  it("ignores a drop over a card of another project", async () => {
    const foreign: SessionDto = {
      ...second,
      id: "t9",
      cwd: "/projects/api",
      title: "Other project task",
      taskDescription: "Other project task",
      sortOrder: 0,
    };
    useAppStore.setState({
      boards: [{ ...board, folders: ["/projects/app", "/projects/api"] }],
      boardSessions: [task, second, foreign],
    });
    const { container } = renderBoard();
    await screen.findByText("Other project task");

    const cardOf = (id: string) =>
      container.querySelector(`[data-task-id="${id}"]`) as HTMLElement;
    dragCard(cardOf("t1"), cardOf("t9"));

    expect(apiMock.reorderSessions).not.toHaveBeenCalled();
    expect(
      useAppStore.getState().boardSessions.map((item) => [item.id, item.sortOrder]),
    ).toEqual([
      ["t1", 0],
      ["t2", 1],
      ["t9", 0],
    ]);
  });
});

describe("BoardPage group grip", () => {
  /** jsdom measures nothing: the lane, its scroller and the groups are handed
   *  boxes so the drop slot can be read off the geometry, as the browser does. */
  const rect = (top: number, height: number, width = 300) =>
    ({
      top,
      bottom: top + height,
      left: 0,
      right: width,
      width,
      height,
      x: 0,
      y: top,
      toJSON: () => ({}),
    }) as DOMRect;

  // Desktop has no arrows on a project group: the grip beside the + is the
  // handle. The pointer aimed at the lane's very top — over its header, where
  // no group stands — must still mean "above the first one".
  it("carries a folder's group to the very top by its grip", async () => {
    useAppStore.setState({
      boards: [{ ...board, folders: ["/projects/app", "/projects/other"] }],
      boardSessions: [],
    });
    const { container } = renderBoard();
    await waitFor(() => expect(container.querySelectorAll("[data-group]")).toHaveLength(2));
    const groups = [...container.querySelectorAll("[data-group]")] as HTMLElement[];
    // The arrows belong to touch; a mouse gets the grip.
    expect(screen.queryByLabelText("Move up")).toBeNull();
    const grip = container.querySelector('[data-group-grip="/projects/other"]') as HTMLElement;

    // The header stands 40px above the scroller that holds the two groups.
    const lane = container.querySelector('[data-column="todo"]') as HTMLElement;
    const scroller = groups[0]!.parentElement as HTMLElement;
    lane.getBoundingClientRect = () => rect(-40, 840);
    scroller.getBoundingClientRect = () => rect(0, 800);
    groups[0]!.getBoundingClientRect = () => rect(0, 80);
    groups[1]!.getBoundingClientRect = () => rect(88, 80);

    fireEvent.pointerDown(grip, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    fireEvent.pointerMove(window, {
      pointerId: 1,
      pointerType: "mouse",
      clientX: 100,
      clientY: -20,
    });
    fireEvent.pointerUp(window, {
      pointerId: 1,
      pointerType: "mouse",
      clientX: 100,
      clientY: -20,
    });

    await waitFor(() =>
      expect(apiMock.setBoardFolders).toHaveBeenCalledWith("b1", [
        "/projects/other",
        "/projects/app",
      ]),
    );
    expect(useAppStore.getState().boards[0]?.folders).toEqual([
      "/projects/other",
      "/projects/app",
    ]);
  });
});

describe("BoardPage custom columns", () => {
  /** A lane of the reader's own, outside the lifecycle. */
  const review: BoardColumnDto = {
    id: "col-review",
    title: "Review",
    color: "",
    kind: "manual",
    anchor: null,
    home: false,
    sortOrder: 4,
    sortMode: "manual",
    acceptsPrompt: true,
    instructions: "",
    keepOnRun: false,
    acceptsNewTasks: false,
  };

  /** A lane that writes new tasks, the way Todo's project groups do. */
  const writing: BoardColumnDto = { ...review, acceptsNewTasks: true };

  /** The lane's own strip on the board, once it is rendered. */
  const laneOf = async (container: HTMLElement, id: string) => {
    const lane = await waitFor(() => {
      const el = container.querySelector(`[data-column="${id}"]`) as HTMLElement | null;
      expect(el).toBeTruthy();
      return el!;
    });
    return lane;
  };

  const finishedTask: SessionDto = {
    ...task,
    id: "t2",
    title: "Finished task",
    taskDescription: "Finished task",
    startedAt: "2026-09-20T10:06:00.000Z",
  };

  // A lane may be where work is written: the switch in its settings gives it
  // the same "+" and the same form Todo's project groups write with, and the
  // card is born in the lane rather than flashing in Todo first.
  it("writes a new task in the lane that allows it, and the card is born there", async () => {
    useAppStore.setState({
      boards: [{ ...board, columns: [...defaultBoardColumns(), writing] }],
      boardSessions: [],
    });
    const { container } = renderBoard();
    const lane = await laneOf(container, "col-review");

    await userEvent.click(within(lane).getByRole("button", { name: "New task" }));
    const form = lane.querySelector("[data-column-form]") as HTMLElement;
    expect(form).toBeTruthy();
    // The project the card will belong to is on the form: a lane holds every
    // project's cards and a task owns exactly one.
    expect(within(form).getByText("app")).toBeTruthy();

    await userEvent.type(
      within(form).getByPlaceholderText("Describe the task…"),
      "Ship the review",
    );
    await userEvent.click(within(form).getByRole("button", { name: "Create" }));

    await waitFor(() =>
      expect(apiMock.createSession).toHaveBeenCalledWith(
        expect.objectContaining({ boardColumnId: "col-review", cwd: "/projects/app" }),
      ),
    );
    // The card stands where it was written — no round trip through Todo.
    await waitFor(() => expect(lane.querySelector('[data-task-id="t2"]')).toBeTruthy());
    expect(container.querySelector('[data-column="todo"] [data-task-id="t2"]')).toBeNull();
  });

  // A lane that was not allowed to write keeps holding only what was put in
  // it: no "+", no placeholder, no form.
  it("offers no form in a lane that does not allow writing", async () => {
    useAppStore.setState({
      boards: [{ ...board, columns: [...defaultBoardColumns(), review] }],
      boardSessions: [],
    });
    const { container } = renderBoard();
    const lane = await laneOf(container, "col-review");

    expect(lane.querySelector("[data-column-add]")).toBeNull();
    expect(within(lane).queryByRole("button", { name: "Add task" })).toBeNull();
    expect(within(lane).queryByPlaceholderText("Describe the task…")).toBeNull();
  });

  // A task belongs to a project, and a lane holds every project's cards: with
  // more than one on the board and none narrowed to, the "+" asks which one
  // before it opens a form that would have to guess.
  it("asks which project a card is written for when the board holds several", async () => {
    useAppStore.setState({
      boards: [
        {
          ...board,
          folders: ["/projects/app", "/projects/site"],
          columns: [...defaultBoardColumns(), writing],
        },
      ],
      boardSessions: [],
    });
    const { container } = renderBoard();
    const lane = await laneOf(container, "col-review");

    await userEvent.click(within(lane).getByRole("button", { name: "New task" }));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getAllByRole("menuitem").map((el) => el.textContent)).toEqual([
      "app",
      "site",
    ]);
    await userEvent.click(within(menu).getByRole("menuitem", { name: "site" }));

    const form = lane.querySelector("[data-column-form]") as HTMLElement;
    expect(within(form).getByText("site")).toBeTruthy();
    await userEvent.type(
      within(form).getByPlaceholderText("Describe the task…"),
      "Take the site",
    );
    await userEvent.click(within(form).getByRole("button", { name: "Create" }));

    await waitFor(() =>
      expect(apiMock.createSession).toHaveBeenCalledWith(
        expect.objectContaining({ boardColumnId: "col-review", cwd: "/projects/site" }),
      ),
    );
  });

  it("renders a lane the reader added and keeps the card standing in it", async () => {
    useAppStore.setState({
      boards: [{ ...board, columns: [...defaultBoardColumns(), review] }],
      boardSessions: [{ ...finishedTask, boardColumnId: "col-review" }],
    });
    const { container } = renderBoard();
    await screen.findByText("Finished task");

    const lane = container.querySelector('[data-column="col-review"]') as HTMLElement;
    expect(lane).toBeTruthy();
    expect(within(lane).getByText("Review")).toBeTruthy();
    expect(lane.querySelector('[data-task-id="t2"]')).toBeTruthy();
    // The lifecycle would have put it in Wait: the placement wins.
    expect(container.querySelector('[data-column="wait"] [data-task-id="t2"]')).toBeNull();
  });

  // A lane is a place, never a condition: it holds what was dropped in it and
  // claims nothing, so Wait keeps every card the lifecycle puts there.
  it("leaves a finished turn in Wait while no hand puts it elsewhere", async () => {
    const question: SessionDto = {
      ...finishedTask,
      id: "t3",
      title: "Question task",
      taskDescription: "Question task",
      status: "waiting",
    };
    useAppStore.setState({
      boards: [{ ...board, columns: [...defaultBoardColumns(), review] }],
      boardSessions: [finishedTask, question],
    });
    const { container } = renderBoard();
    await screen.findByText("Finished task");
    await screen.findByText("Question task");

    const waitLane = container.querySelector('[data-column="wait"]') as HTMLElement;
    expect(waitLane.querySelector('[data-task-id="t2"]')).toBeTruthy();
    expect(waitLane.querySelector('[data-task-id="t3"]')).toBeTruthy();
    expect(
      (container.querySelector('[data-column="col-review"]') as HTMLElement).querySelector(
        '[data-task-id="t2"]',
      ),
    ).toBeNull();
  });

  // The mark belongs to the status, not to the lane: a card parked on a
  // question in a lane of the reader's own says so exactly as it does in Wait.
  it("marks a parked question in a lane of its own", async () => {
    const question: SessionDto = {
      ...finishedTask,
      status: "waiting",
    };
    useAppStore.setState({
      boards: [{ ...board, columns: [...defaultBoardColumns(), review] }],
      boardSessions: [{ ...question, boardColumnId: "col-review" }],
    });
    const { container } = renderBoard();
    await screen.findByText("Finished task");

    const lane = container.querySelector('[data-column="col-review"]') as HTMLElement;
    const card = lane.querySelector('[data-task-id="t2"]') as HTMLElement;
    expect(within(card).getByText("Waiting for input")).toBeTruthy();
  });

  it("places a card in another lane when it is dragged there", async () => {
    useAppStore.setState({
      boards: [{ ...board, columns: [...defaultBoardColumns(), review] }],
      boardSessions: [task],
    });
    const { container } = renderBoard();
    await screen.findByText("Fix the login bug");

    const card = container.querySelector('[data-task-id="t1"]') as HTMLElement;
    const lane = container.querySelector('[data-column="col-review"]') as HTMLElement;
    // jsdom ships no point hit-testing: the lane under the pointer is the one
    // the drag resolves against.
    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      writable: true,
      value: () => [lane],
    });
    try {
      fireEvent.pointerDown(card, { pointerId: 1, pointerType: "mouse", button: 0, clientY: 10 });
      fireEvent.pointerMove(window, { pointerId: 1, pointerType: "mouse", clientY: 20 });

      // The card the hand carries is on screen under the pointer, and the card
      // itself is dimmed where it lay.
      const preview = document.body.querySelector("[data-drag-preview]") as HTMLElement | null;
      expect(preview?.textContent).toContain("Fix the login bug");
      expect(card.className).toContain("cardDragging");

      fireEvent.pointerUp(window, { pointerId: 1, pointerType: "mouse", clientY: 20 });
    } finally {
      Reflect.deleteProperty(document, "elementsFromPoint");
    }

    // Released: the copy is gone, and the drop was written.
    expect(document.body.querySelector("[data-drag-preview]")).toBeNull();
    await waitFor(() => expect(apiMock.updateSession).toHaveBeenCalledTimes(1));
    expect(apiMock.updateSession.mock.calls[0][1]).toEqual({ boardColumnId: "col-review" });
  });

  // The strip is a row wider than the window, so a card carried to its edge
  // scrolls it — and a hand that stops there releases over a lane no move had
  // resolved yet. The drop lands on the lane under the pointer now.
  it("drops on the lane the pointer is over at release, not on the last move's", async () => {
    useAppStore.setState({
      boards: [{ ...board, columns: [...defaultBoardColumns(), review] }],
      boardSessions: [task],
    });
    const { container } = renderBoard();
    await screen.findByText("Fix the login bug");

    const card = container.querySelector('[data-task-id="t1"]') as HTMLElement;
    const lane = container.querySelector('[data-column="col-review"]') as HTMLElement;
    // Nothing under the hand on the way, Review under it at the release.
    let under: HTMLElement[] = [];
    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      writable: true,
      value: () => under,
    });
    try {
      fireEvent.pointerDown(card, { pointerId: 1, pointerType: "mouse", button: 0, clientY: 10 });
      fireEvent.pointerMove(window, { pointerId: 1, pointerType: "mouse", clientY: 20 });
      under = [lane];
      fireEvent.pointerUp(window, { pointerId: 1, pointerType: "mouse", clientY: 20 });
    } finally {
      Reflect.deleteProperty(document, "elementsFromPoint");
    }

    await waitFor(() => expect(apiMock.updateSession).toHaveBeenCalledTimes(1));
    expect(apiMock.updateSession.mock.calls[0][1]).toEqual({ boardColumnId: "col-review" });
  });

  // A card dragged out of Todo into a lane of its own keeps its way into the
  // first turn: the play button used to live in Todo alone, so a card in Review
  // that never ran had no door left to its description.
  it("starts a card that never ran wherever it stands", async () => {
    useAppStore.setState({
      boards: [{ ...board, columns: [...defaultBoardColumns(), review] }],
      boardSessions: [{ ...task, boardColumnId: "col-review" }],
    });
    const { container } = renderBoard();
    await screen.findByText("Fix the login bug");

    const card = container.querySelector(
      '[data-column="col-review"] [data-task-id="t1"]',
    ) as HTMLElement;
    await userEvent.click(within(card).getByRole("button", { name: "Start work" }));

    await waitFor(() => expect(apiMock.prompt).toHaveBeenCalledTimes(1));
    // The description is the first turn, exactly as it is from Todo.
    expect(apiMock.prompt.mock.calls[0]![1]).toBe("Fix the login bug");
  });

  // A prompt typed into a lane is the reader's own words: the lane's
  // instructions went with the card's first turn there (once, see the prompt
  // route), so the entry promises nothing extra — no line under it.
  it("adds no line under the prompt entry, whatever the lane carries", async () => {
    useAppStore.setState({
      boards: [
        {
          ...board,
          columns: [...defaultBoardColumns(), { ...review, instructions: "Проведи ревью" }],
        },
      ],
      boardSessions: [{ ...finishedTask, boardColumnId: "col-review" }],
    });
    const { container } = renderBoard();
    const card = await screen.findByText("Finished task");

    fireEvent.contextMenu(card);
    await userEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", { name: "Next prompt" }),
    );

    expect(container.querySelector("[data-column-note-line]")).toBeNull();
  });

  // The instructions are the column's, so the settings field follows the column
  // the editor is on: a lane with words shows them, a home without shows none.
  it("keeps each column's instructions with that column in the editor", async () => {
    useAppStore.setState({
      boards: [
        {
          ...board,
          columns: [...defaultBoardColumns(), { ...review, instructions: "Проведи ревью" }],
        },
      ],
    });
    const { container } = renderBoard();
    const rail = container.querySelector("aside") as HTMLElement;
    await userEvent.click(within(rail).getByRole("button", { name: "Board columns" }));
    const dialog = await screen.findByRole("dialog");
    const field = () => dialog.querySelector("[data-column-instructions]") as HTMLTextAreaElement;

    // The editor opens on Todo, which adds nothing.
    expect(field().value).toBe("");
    await userEvent.click(dialog.querySelector('[data-column-id="col-review"]') as HTMLElement);
    expect(field().value).toBe("Проведи ревью");
  });

  // The column's own instructions are invisible on the board unless the lane
  // says it has them: the mark carries the text on a rest of the pointer.
  it("marks the lane that adds instructions to its cards' turns", async () => {
    useAppStore.setState({
      boards: [
        {
          ...board,
          columns: [
            ...defaultBoardColumns(),
            { ...review, instructions: "Проведи ревью изменений" },
          ],
        },
      ],
      boardSessions: [{ ...finishedTask, boardColumnId: "col-review" }],
    });
    const { container } = renderBoard();
    await screen.findByText("Finished task");

    const mark = container.querySelector(
      '[data-column="col-review"] [data-column-instructions-mark]',
    ) as HTMLElement;
    expect(mark.getAttribute("title")).toBe("Проведи ревью изменений");
    // A lane with nothing to add wears no mark.
    expect(
      container.querySelector('[data-column="wait"] [data-column-instructions-mark]'),
    ).toBeNull();
  });

  // A drag is a gesture, not a selection: the pointer travels over the card's
  // own words, and the press has already anchored a selection there by the time
  // the threshold is crossed — a whole card painted blue on the way to the next
  // lane. The drag owns the gesture, so the page stops selecting while it lasts
  // and picks the habit up again on release.
  it("selects no text while a card is being dragged", async () => {
    useAppStore.setState({ boardSessions: [task] });
    const { container } = renderBoard();
    await screen.findByText("Fix the login bug");

    const card = container.querySelector('[data-task-id="t1"]') as HTMLElement;
    // The point stays on the card being read: this gesture is about the text
    // under the pointer, not about where it would land.
    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      writable: true,
      value: () => [card],
    });
    // The selection the press on the card's text already started.
    const range = document.createRange();
    range.selectNodeContents(card);
    window.getSelection()?.addRange(range);
    try {
      fireEvent.pointerDown(card, { pointerId: 1, pointerType: "mouse", button: 0, clientY: 10 });
      fireEvent.pointerMove(window, { pointerId: 1, pointerType: "mouse", clientY: 80 });

      expect(document.body.style.getPropertyValue("user-select")).toBe("none");
      expect(window.getSelection()?.rangeCount).toBe(0);

      fireEvent.pointerUp(window, { pointerId: 1, pointerType: "mouse", clientY: 80 });
    } finally {
      Reflect.deleteProperty(document, "elementsFromPoint");
    }

    // Released: the page selects its text again.
    expect(document.body.style.getPropertyValue("user-select")).toBe("");
  });

  // The card itself is the handle: a drag icon on the card was one control too
  // many, and the whole card already answers the pointer.
  it("carries no drag icon on its cards", async () => {
    const { container } = renderBoard();
    await screen.findByText("Fix the login bug");
    expect(container.querySelectorAll("[data-task-grip]").length).toBe(0);
  });

  // One button into the columns editor: the one beside "Add folder" in the
  // rail. The strip itself ends with the last lane — no add slot, and no
  // per-lane ⋯ menu in the heads; its free space answers a right-click instead.
  it("opens the columns editor from the rail button, not from the strip", async () => {
    const { container } = renderBoard();
    await screen.findByText("Fix the login bug");

    expect(container.querySelector("[data-add-column-lane]")).toBeNull();
    expect(container.querySelectorAll("[data-column]").length).toBe(4);
    expect(screen.queryByRole("button", { name: "Configure column" })).toBeNull();

    const rail = container.querySelector("aside") as HTMLElement;
    await userEvent.click(within(rail).getByRole("button", { name: "Board columns" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.querySelectorAll("[data-column-id]").length).toBe(4);
  });

  // The free space of a lane is the lane: a right-click there names that
  // column, and the editor opens on it — not on the column arranged last.
  it("opens the columns editor on the column whose free space was right-clicked", async () => {
    const { container } = renderBoard();
    await screen.findByText("Fix the login bug");

    fireEvent.contextMenu(container.querySelector('[data-column="wait"]') as HTMLElement);
    await userEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", { name: "Configure column “Wait”" }),
    );

    const dialog = await screen.findByRole("dialog");
    const pressed = [...dialog.querySelectorAll("[data-column-id]")]
      .filter((el) => el.getAttribute("aria-pressed") === "true")
      .map((el) => el.getAttribute("data-column-id"));
    expect(pressed).toEqual(["wait"]);
  });

  // A press on a card is the card's: the lane's menu must not open under the
  // menu the card put there.
  it("leaves a press on a card to the card's own menu", async () => {
    const { container } = renderBoard();
    const card = (await screen.findByText("Fix the login bug")).closest(
      "[data-task-id]",
    ) as HTMLElement;
    fireEvent.contextMenu(card);

    expect(screen.getByRole("menu")).toBeTruthy();
    expect(container.querySelector("[data-column-settings-command]")).toBeNull();
  });

  // The toolbar's heart narrows the board to its starred cards — a filter over
  // the same lanes, so a starred card is read where it stands, not in a list.
  it("shows only starred cards, each in its own column, while the filter is on", async () => {
    const plain: SessionDto = {
      ...task,
      id: "t4",
      title: "Plain task",
      taskDescription: "Plain task",
    };
    useAppStore.setState({
      boards: [{ ...board, columns: [...defaultBoardColumns(), review] }],
      boardSessions: [
        { ...task, favorite: true },
        plain,
        { ...finishedTask, favorite: true, boardColumnId: "col-review" },
      ],
      boardFavoritesOnly: { b1: true },
    });
    const { container } = renderBoard();
    await screen.findByText("Fix the login bug");

    // Starred cards keep their columns and a card of their own.
    expect(container.querySelector('[data-column="todo"] [data-task-id="t1"]')).toBeTruthy();
    expect(
      container.querySelector('[data-column="col-review"] [data-task-id="t2"]'),
    ).toBeTruthy();
    // The unstarred card is filtered out, and the lanes say why they are empty.
    expect(container.querySelector('[data-task-id="t4"]')).toBeNull();
    expect(container.querySelectorAll('[data-task-id]').length).toBe(2);

    // Releasing the filter brings the whole board back.
    useAppStore.setState({ boardFavoritesOnly: { b1: false } });
    await screen.findByText("Plain task");
    expect(container.querySelectorAll("[data-task-id]").length).toBe(3);
  });

  // A stage column is not a place a card can be put by hand — the lifecycle
  // owns it. The drag says so under the pointer instead of quietly doing
  // nothing, and nothing is written on release.
  /** Press a card, move the pointer over a lane and hold it there: the caller
   *  reads what the lane says, then releases the gesture. */
  function hoverOver(card: HTMLElement, lane: HTMLElement) {
    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      writable: true,
      value: () => [lane],
    });
    fireEvent.pointerDown(card, { pointerId: 1, pointerType: "mouse", button: 0, clientY: 10 });
    fireEvent.pointerMove(window, { pointerId: 1, pointerType: "mouse", clientY: 40 });
    return () => {
      fireEvent.pointerUp(window, { pointerId: 1, pointerType: "mouse", clientY: 40 });
      Reflect.deleteProperty(document, "elementsFromPoint");
    };
  }

  // Todo is the lifecycle's own answer: a card cannot be put back to «not
  // started», so the lane refuses the drop instead of quietly doing nothing.
  it("refuses a drop on Todo, marking it with a cross", async () => {
    useAppStore.setState({
      boards: [{ ...board, columns: [...defaultBoardColumns(), review] }],
      boardSessions: [{ ...finishedTask, boardColumnId: "col-review" }],
    });
    const { container } = renderBoard();
    await screen.findByText("Finished task");

    const card = container.querySelector('[data-task-id="t2"]') as HTMLElement;
    const todoLane = container.querySelector('[data-column="todo"]') as HTMLElement;
    const release = hoverOver(card, todoLane);
    try {
      expect(todoLane.textContent).toContain("✕");
      expect(todoLane.className).toContain("columnDropBlocked");
    } finally {
      release();
    }

    expect(apiMock.updateSession).not.toHaveBeenCalled();
    expect(useAppStore.getState().boardSessions[0]!.boardColumnId).toBe("col-review");
  });

  // Wait takes a card only when there is something to undo — a closed mark or
  // a placement. A Todo card has neither, so dropping it there is refused.
  it("refuses Wait for a card with nothing to release", async () => {
    useAppStore.setState({
      boards: [{ ...board, columns: [...defaultBoardColumns(), review] }],
      boardSessions: [task],
    });
    const { container } = renderBoard();
    await screen.findByText("Fix the login bug");

    const card = container.querySelector('[data-task-id="t1"]') as HTMLElement;
    const waitLane = container.querySelector('[data-column="wait"]') as HTMLElement;
    const release = hoverOver(card, waitLane);
    try {
      expect(waitLane.textContent).toContain("✕");
    } finally {
      release();
    }
    expect(apiMock.updateSession).not.toHaveBeenCalled();
  });

  // In Progress is no place a hand can make, but it *is* where a running card
  // stands: the drop from a lane of the reader's takes the placement away —
  // the very write «Вернуть в работу» in the card's menu makes — and the
  // lifecycle holds the card again.
  it("takes a running card back into In Progress from a lane of its own", async () => {
    const running: SessionDto = {
      ...finishedTask,
      status: "running",
      boardColumnId: "col-review",
    };
    useAppStore.setState({
      boards: [{ ...board, columns: [...defaultBoardColumns(), review] }],
      boardSessions: [running],
    });
    const { container } = renderBoard();
    await screen.findByText("Finished task");

    const reviewLane = container.querySelector('[data-column="col-review"]') as HTMLElement;
    const card = reviewLane.querySelector('[data-task-id="t2"]') as HTMLElement;
    expect(card).toBeTruthy();
    const progressLane = container.querySelector('[data-column="progress"]') as HTMLElement;
    expect(progressLane.querySelector('[data-task-id="t2"]')).toBeNull();

    const release = hoverOver(card, progressLane);
    try {
      // The lane says what it will do before the hand lets go.
      expect(progressLane.querySelector('[data-drop-mark="reopen"]')).toBeTruthy();
    } finally {
      release();
    }

    // Only the placement is written: the card is running, and its own row
    // already says so.
    await waitFor(() => expect(apiMock.updateSession).toHaveBeenCalledTimes(1));
    expect(apiMock.updateSession.mock.calls[0]![1]).toEqual({ boardColumnId: null });

    await waitFor(() => expect(progressLane.querySelector('[data-task-id="t2"]')).toBeTruthy());
    expect(reviewLane.querySelector('[data-task-id="t2"]')).toBeNull();
  });

  // Done is a stage door a hand *can* open: dropping the card there is the
  // card's own «Отметить готовой» button, made with the pointer.
  it("marks a card ready when it is dropped on Done", async () => {
    useAppStore.setState({
      boards: [{ ...board, columns: [...defaultBoardColumns(), review] }],
      boardSessions: [finishedTask],
    });
    const { container } = renderBoard();
    await screen.findByText("Finished task");

    const card = container.querySelector('[data-task-id="t2"]') as HTMLElement;
    const doneLane = container.querySelector('[data-column="done"]') as HTMLElement;
    const release = hoverOver(card, doneLane);
    try {
      // The lane says what it will do before the hand lets go.
      expect(doneLane.querySelector('[data-drop-mark="done"]')).toBeTruthy();
    } finally {
      release();
    }

    await waitFor(() => expect(apiMock.updateSession).toHaveBeenCalledTimes(1));
    expect(apiMock.updateSession.mock.calls[0]![1]).toMatchObject({
      doneAt: expect.any(String),
    });
    await waitFor(() =>
      expect(doneLane.querySelector('[data-task-id="t2"]')).toBeTruthy(),
    );
  });

  // A lane of the reader's own keeps the card through its turns, but closing
  // it is the lifecycle's answer: the drop on Done puts the card in Done
  // instead of leaving it on its lane with just «Вернуть в работу» on it.
  it("moves a parked card into Done when it is dropped there", async () => {
    useAppStore.setState({
      boards: [{ ...board, columns: [...defaultBoardColumns(), review] }],
      boardSessions: [{ ...finishedTask, boardColumnId: "col-review" }],
    });
    const { container } = renderBoard();
    await screen.findByText("Finished task");

    const reviewLane = container.querySelector('[data-column="col-review"]') as HTMLElement;
    const card = reviewLane.querySelector('[data-task-id="t2"]') as HTMLElement;
    expect(card).toBeTruthy();
    const doneLane = container.querySelector('[data-column="done"]') as HTMLElement;
    expect(doneLane.querySelector('[data-task-id="t2"]')).toBeNull();

    const release = hoverOver(card, doneLane);
    try {
      expect(doneLane.querySelector('[data-drop-mark="done"]')).toBeTruthy();
    } finally {
      release();
    }

    // The closed mark and the placement reach the server together: a card that
    // is closed belongs to Done, so its lane goes with the mark.
    await waitFor(() => expect(apiMock.updateSession).toHaveBeenCalled());
    const written = Object.assign(
      {},
      ...apiMock.updateSession.mock.calls.map((call) => call[1]),
    );
    expect(typeof written.doneAt).toBe("string");
    expect(written.boardColumnId).toBeNull();

    // And the card is read where the gesture put it.
    await waitFor(() => expect(doneLane.querySelector('[data-task-id="t2"]')).toBeTruthy());
    expect(reviewLane.querySelector('[data-task-id="t2"]')).toBeNull();
  });

  // A closed card keeps its stamp when it is parked on a lane of its own, and
  // that is not a lock on its stage: the drop on Done takes it back (the lane
  // goes, the mark stays as it was), so a finished card comes home without a
  // trip through «Вернуть в работу».
  it("takes a closed card back into Done from the lane it was dropped on", async () => {
    const closed = { ...finishedTask, doneAt: "2026-09-21T10:00:00.000Z" };
    useAppStore.setState({
      boards: [{ ...board, columns: [...defaultBoardColumns(), review] }],
      boardSessions: [closed],
    });
    const { container } = renderBoard();
    await screen.findByText("Finished task");

    const doneLane = container.querySelector('[data-column="done"]') as HTMLElement;
    const reviewLane = container.querySelector('[data-column="col-review"]') as HTMLElement;
    const cardIn = (lane: HTMLElement) =>
      lane.querySelector('[data-task-id="t2"]') as HTMLElement | null;
    expect(cardIn(doneLane)).toBeTruthy();

    // Done → its own lane: the hand placement wins, the mark rides along.
    hoverOver(cardIn(doneLane)!, reviewLane)();
    await waitFor(() => expect(cardIn(reviewLane)).toBeTruthy());
    expect(useAppStore.getState().boardSessions[0]!.boardColumnId).toBe("col-review");

    // And back: the lane is a place, not a stage the card has left.
    const release = hoverOver(cardIn(reviewLane)!, doneLane);
    try {
      expect(doneLane.querySelector('[data-drop-mark="done"]')).toBeTruthy();
    } finally {
      release();
    }

    await waitFor(() => expect(cardIn(doneLane)).toBeTruthy());
    expect(cardIn(reviewLane)).toBeNull();
    // The stamp was the card's own and stays so — only the lane went with the
    // drop, and Done keeps its log order.
    const after = useAppStore.getState().boardSessions[0]!;
    expect(after.boardColumnId).toBeNull();
    expect(after.doneAt).toBe("2026-09-21T10:00:00.000Z");
  });

  // Wait is the other door: a closed card dropped there is reopened, and a
  // placement it carried goes with the mark — it is back to the workflow.
  it("reopens a card dropped on Wait and lets go of its placement", async () => {
    useAppStore.setState({
      boards: [{ ...board, columns: [...defaultBoardColumns(), review] }],
      boardSessions: [
        {
          ...finishedTask,
          boardColumnId: "col-review",
          doneAt: "2026-09-21T10:00:00.000Z",
        },
      ],
    });
    const { container } = renderBoard();
    await screen.findByText("Finished task");

    const card = container.querySelector('[data-task-id="t2"]') as HTMLElement;
    const waitLane = container.querySelector('[data-column="wait"]') as HTMLElement;
    const release = hoverOver(card, waitLane);
    try {
      expect(waitLane.querySelector('[data-drop-mark="reopen"]')).toBeTruthy();
    } finally {
      release();
    }

    await waitFor(() => expect(apiMock.updateSession).toHaveBeenCalledTimes(2));
    const patches = apiMock.updateSession.mock.calls.map((call) => call[1]);
    expect(patches).toContainEqual({ doneAt: null });
    expect(patches).toContainEqual({ boardColumnId: null });
  });
});

describe("BoardPage card click", () => {
  // Regression: the click used to await the full session-detail round-trip
  // before navigate(), so the board sat unresponsive for seconds.
  it("opens the chat before the session detail arrives", async () => {
    render(
      <MemoryRouter initialEntries={["/board/b1"]}>
        <I18nProvider>
          <Routes>
            <Route path="/board/:boardId" element={<BoardPage />} />
            <Route path="/chat" element={<div>chat opened</div>} />
          </Routes>
        </I18nProvider>
      </MemoryRouter>,
    );

    const card = await screen.findByText("Fix the login bug");
    await userEvent.click(card);

    // Route flipped while getSession is still pending.
    expect(await screen.findByText("chat opened")).toBeTruthy();
    // Selection armed in the same tick: the chat mounts on this task with the
    // skeleton up, not on a previous chat or an empty thread.
    expect(useAppStore.getState().activeSessionId).toBe("t1");
    expect(useAppStore.getState().sessionLoading).toBe(true);
    expect(apiMock.getSession).toHaveBeenCalledWith("t1");
  });
});

describe("Board Done lane order", () => {
  // Done is read as a completion log: the task finished a minute ago belongs
  // above the one finished last week, whatever order they were dragged into.
  it("lists finished tasks newest-first, ignoring the manual order", async () => {
    const finished = (id: string, text: string, doneAt: string, sortOrder: number): SessionDto => ({
      ...task,
      id,
      title: id,
      taskDescription: text,
      startedAt: "2026-09-20T11:00:00.000Z",
      doneAt,
      sortOrder,
      createdAt: "2026-09-20T10:00:00.000Z",
    });
    const older = finished("t-old", "Shipped last week", "2026-09-21T10:00:00.000Z", 0);
    const newest = finished("t-new", "Shipped a minute ago", "2026-09-27T10:00:00.000Z", 5);
    const middle = finished("t-mid", "Shipped yesterday", "2026-09-26T10:00:00.000Z", 2);
    useAppStore.setState({ boardSessions: [older, newest, middle] });

    const { container } = render(
      <MemoryRouter initialEntries={["/board/b1"]}>
        <I18nProvider>
          <Routes>
            <Route path="/board/:boardId" element={<BoardPage />} />
          </Routes>
        </I18nProvider>
      </MemoryRouter>,
    );

    await screen.findByText("Shipped a minute ago");
    const lane = container.querySelector('[data-column="done"] .columnBody, [data-column="done"]');

    const order = Array.from(lane!.querySelectorAll("[data-task-id]")).map((el) =>
      el.getAttribute("data-task-id"),
    );
    expect(order).toEqual(["t-new", "t-mid", "t-old"]);
  });
});

describe("Board Wait lane order", () => {
  // Wait is a finish log as well: the turn that ended a minute ago belongs
  // above one that ended yesterday, whatever order the cards were dragged into.
  it("lists tasks whose turn finished last on top, ignoring the manual order", async () => {
    const finished = (id: string, text: string, updatedAt: string, sortOrder: number): SessionDto => ({
      ...task,
      id,
      title: id,
      taskDescription: text,
      status: "idle",
      startedAt: "2026-09-20T11:00:00.000Z",
      doneAt: null,
      updatedAt,
      sortOrder,
      createdAt: "2026-09-20T10:00:00.000Z",
    });
    const oldest = finished("t-old", "Finished yesterday", "2026-09-26T10:00:00.000Z", 0);
    const newest = finished("t-new", "Finished a minute ago", "2026-09-27T10:00:00.000Z", 5);
    const middle = finished("t-mid", "Finished an hour ago", "2026-09-27T09:00:00.000Z", 2);
    useAppStore.setState({ boardSessions: [oldest, newest, middle] });

    const { container } = render(
      <MemoryRouter initialEntries={["/board/b1"]}>
        <I18nProvider>
          <Routes>
            <Route path="/board/:boardId" element={<BoardPage />} />
          </Routes>
        </I18nProvider>
      </MemoryRouter>,
    );

    await screen.findByText("Finished a minute ago");
    const lane = container.querySelector('[data-column="wait"] .columnBody, [data-column="wait"]');

    const order = Array.from(lane!.querySelectorAll("[data-task-id]")).map((el) =>
      el.getAttribute("data-task-id"),
    );
    expect(order).toEqual(["t-new", "t-mid", "t-old"]);
  });
});

describe("BoardPage card menu on a Wait card", () => {
  const finished = (id: string, text: string): SessionDto => ({
    ...task,
    id,
    title: id,
    taskDescription: text,
    status: "idle",
    startedAt: "2026-09-20T11:00:00.000Z",
  });

  // Wait is a log, and a day of finished turns leaves a lane of cards each
  // closed by its own button. From any card standing there the menu closes the
  // whole lane at once — the same door the card's own button goes through.
  it("closes every card in the lane from a card's menu", async () => {
    useAppStore.setState({
      boardSessions: [finished("t-a", "First finished"), finished("t-b", "Second finished")],
    });
    renderBoard();
    fireEvent.contextMenu(await screen.findByText("First finished"));

    await userEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", { name: "Mark all done" }),
    );

    await waitFor(() => expect(apiMock.updateSession).toHaveBeenCalledTimes(2));
    for (const call of apiMock.updateSession.mock.calls) {
      expect(call[1]).toEqual({ doneAt: expect.any(String), boardColumnId: null });
    }
    expect(screen.queryByRole("menu")).toBeNull();
  });

  // A card outside Wait has no log to close in one press: Todo's list is work
  // not yet done, so the row belongs to the Wait lane alone.
  it("offers no such command on a card outside the Wait lane", async () => {
    renderBoard();
    fireEvent.contextMenu(await screen.findByText("Fix the login bug"));

    expect(
      within(screen.getByRole("menu")).queryByRole("menuitem", { name: "Mark all done" }),
    ).toBeNull();
  });
});

/** The chat a board task opened, with a way back like the browser's. */
function ChatStub() {
  const navigate = useNavigate();
  return (
    <div>
      chat opened
      <button type="button" onClick={() => navigate(-1)}>
        back to board
      </button>
    </div>
  );
}

describe("Board reading position", () => {
  /** The board, its task's chat and a way back — two visits in one test. */
  function renderTrip() {
    return render(
      <MemoryRouter initialEntries={["/board/b1"]}>
        <I18nProvider>
          <Routes>
            <Route path="/board/:boardId" element={<BoardPage />} />
            <Route path="/chat" element={<ChatStub />} />
          </Routes>
        </I18nProvider>
      </MemoryRouter>,
    );
  }

  /** The lane's own scroller: the group head is the lane's first child. */
  function todoLaneOf(container: HTMLElement) {
    return (container.querySelector('[data-column="todo"]') as HTMLElement)
      .children[1] as HTMLElement;
  }

  // The board unmounts when a task opens, so without a memory of its lanes the
  // reader comes back to the top and has to hunt for the card they clicked.
  it("returns to the lane and rail they left, with the opened task in view", async () => {
    // Two visits to the board: the one that reads the position, the return.
    apiMock.listBoardSessions
      .mockResolvedValueOnce([task])
      .mockResolvedValueOnce([task]);
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;

    const { container } = render(
      <MemoryRouter initialEntries={["/board/b1"]}>
        <I18nProvider>
          <Routes>
            <Route path="/board/:boardId" element={<BoardPage />} />
            <Route path="/chat" element={<ChatStub />} />
          </Routes>
        </I18nProvider>
      </MemoryRouter>,
    );

    await screen.findByText("Fix the login bug");
    const todoLane = () =>
      (container.querySelector('[data-column="todo"]') as HTMLElement).children[1] as HTMLElement;
    const rail = () => container.querySelector("aside") as HTMLElement;

    // The reader scrolls the lane and the rail away from the top...
    todoLane().scrollTop = 240;
    todoLane().dispatchEvent(new Event("scroll"));
    rail().scrollTop = 40;
    rail().dispatchEvent(new Event("scroll"));

    // ...opens the task, and comes back.
    await userEvent.click(screen.getByText("Fix the login bug"));
    expect(await screen.findByText("chat opened")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "back to board" }));
    await screen.findByText("Fix the login bug");

    await waitFor(() => expect(todoLane().scrollTop).toBe(240));
    expect(rail().scrollTop).toBe(40);
    // The trip's origin card: nearest means "already on screen — stay put".
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
  });

  // The task list is a refresh, not the position: the cards the reader left sit
  // in the store already, so a slow board GET must not hold the scroll hostage.
  it("restores the position without waiting for the task list", async () => {
    // The first visit reads the list; the second one's GET never settles.
    apiMock.listBoardSessions
      .mockResolvedValueOnce([task])
      .mockImplementationOnce(() => new Promise<SessionDto[]>(() => {}));
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;

    const { container } = renderTrip();
    await screen.findByText("Fix the login bug");

    todoLaneOf(container).scrollTop = 240;
    todoLaneOf(container).dispatchEvent(new Event("scroll"));

    await userEvent.click(screen.getByText("Fix the login bug"));
    expect(await screen.findByText("chat opened")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "back to board" }));
    await screen.findByText("Fix the login bug");

    await waitFor(() => expect(todoLaneOf(container).scrollTop).toBe(240));
    expect(scrollIntoView).toHaveBeenCalled();
  });

  // The trip's origin is the card that was clicked, not whatever chat happens
  // to be focused by the time the reader comes back — they may have moved on.
  it("scrolls to the card the trip started at, not the focused chat", async () => {
    apiMock.listBoardSessions.mockResolvedValueOnce([task]);
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;

    const { container } = renderTrip();
    await screen.findByText("Fix the login bug");
    await userEvent.click(screen.getByText("Fix the login bug"));
    expect(await screen.findByText("chat opened")).toBeTruthy();

    // Another chat took the screen while the board waited on the shelf.
    act(() => useAppStore.setState({ activeSessionId: "t9" }));

    await userEvent.click(screen.getByRole("button", { name: "back to board" }));
    await screen.findByText("Fix the login bug");

    const card = container.querySelector('[data-task-id="t1"]');
    await waitFor(() => expect(scrollIntoView.mock.contexts).toContain(card));
  });

  // A card whose lane arrives with the list, a frame after the position, is
  // still scrolled to — once, on the list change that brings it.
  it("scrolls to the origin card once it arrives with the list", async () => {
    apiMock.listBoardSessions.mockResolvedValueOnce([task]);
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;

    const { container } = renderTrip();
    await screen.findByText("Fix the login bug");
    await userEvent.click(screen.getByText("Fix the login bug"));
    expect(await screen.findByText("chat opened")).toBeTruthy();

    // The return starts on an empty board: nothing has come back from the
    // server yet, so the origin card is not in the tree when the position is.
    act(() => useAppStore.setState({ boardSessions: [] }));
    apiMock.listBoardSessions.mockResolvedValueOnce([task]);

    await userEvent.click(screen.getByRole("button", { name: "back to board" }));
    await screen.findByText("Fix the login bug");

    const card = container.querySelector('[data-task-id="t1"]');
    await waitFor(() => expect(scrollIntoView.mock.contexts).toContain(card));
  });
});

describe("Board rail folder filter", () => {
  // Same trip as above, and the same loss: a narrowed rail is a view state the
  // unmounting board has to remember, or coming back shows every project again.
  it("keeps the chosen folder after a task's chat and back", async () => {
    // Two visits again: the one that narrows the rail, the return.
    apiMock.listBoardSessions.mockResolvedValueOnce([task]).mockResolvedValueOnce([task]);

    const { container } = render(
      <MemoryRouter initialEntries={["/board/b1"]}>
        <I18nProvider>
          <Routes>
            <Route path="/board/:boardId" element={<BoardPage />} />
            <Route path="/chat" element={<ChatStub />} />
          </Routes>
        </I18nProvider>
      </MemoryRouter>,
    );

    await screen.findByText("Fix the login bug");
    const railRow = () =>
      container.querySelector('[data-rail-cwd="/projects/app"]') as HTMLElement;
    const railBtn = () => railRow().querySelector("button") as HTMLElement;

    await userEvent.click(railBtn());
    expect(railRow().className).toContain(styles.railRowOn);

    await userEvent.click(screen.getByText("Fix the login bug"));
    await userEvent.click(await screen.findByRole("button", { name: "back to board" }));
    await screen.findByText("Fix the login bug");

    await waitFor(() => expect(railRow().className).toContain(styles.railRowOn));
  });

  // The pick belongs to its board: the board switched to opens on the folder it
  // was left on, never on the one the board left behind was narrowed to.
  it("opens the other board on its own remembered folder", async () => {
    const folders = ["/projects/app", "/projects/web"];
    useAppStore.setState({
      boards: [
        { ...board, folders },
        { ...board, id: "b2", name: "Support", folders, sortOrder: 1 },
      ],
      boardFilterCwd: { b2: "/projects/web" },
    });

    function SwitchBoard() {
      const navigate = useNavigate();
      return (
        <button type="button" onClick={() => navigate("/board/b2")}>
          open second board
        </button>
      );
    }

    const { container } = render(
      <MemoryRouter initialEntries={["/board/b1"]}>
        <I18nProvider>
          <SwitchBoard />
          <Routes>
            <Route path="/board/:boardId" element={<BoardPage />} />
          </Routes>
        </I18nProvider>
      </MemoryRouter>,
    );

    await screen.findByText("Fix the login bug");
    const rowOn = (cwd: string) =>
      (container.querySelector(`[data-rail-cwd="${cwd}"]`) as HTMLElement).className.includes(
        styles.railRowOn,
      );
    const allOn = () =>
      (container.querySelector("[data-rail-all]") as HTMLElement).className.includes(
        styles.railItemOn,
      );

    await userEvent.click(
      (container.querySelector('[data-rail-cwd="/projects/app"] button') as HTMLElement),
    );
    expect(rowOn("/projects/app")).toBe(true);

    await userEvent.click(screen.getByRole("button", { name: "open second board" }));
    await waitFor(() => expect(rowOn("/projects/web")).toBe(true));
    expect(rowOn("/projects/app")).toBe(false);
    expect(allOn()).toBe(false);
  });

  // A folder the board no longer holds cannot narrow it: the board opens wide.
  it("falls back to all projects when the remembered folder is gone", async () => {
    useAppStore.setState({ boardFilterCwd: { b1: "/projects/gone" } });
    const { container } = renderBoard();
    await screen.findByText("Fix the login bug");
    expect(
      (container.querySelector("[data-rail-all]") as HTMLElement).className,
    ).toContain(styles.railItemOn);
  });
});

describe("Board project rail collapse", () => {
  const railOf = (container: HTMLElement) => container.querySelector("aside") as HTMLElement;
  // Not by name: the phone's action bar carries a "Проекты" button too, and
  // jsdom applies no stylesheet, so its `display: none` cannot tell them apart.
  const strip = (container: HTMLElement) =>
    container.querySelector("[data-board-rail]") as HTMLElement | null;
  const panel = (container: HTMLElement) =>
    container.querySelector("[data-board-rail-expand]") as HTMLElement | null;

  // Folded, the rail leaves a column of icons rather than nothing: the way back
  // is a 40px button beside the tree's own splitter, not a 6px sliver next to
  // it. jsdom resolves no media query, so the class the desktop rule hangs on
  // is what is asserted for the folded rail.
  it("folds the rail to an icon panel and unfolds it again", async () => {
    const { container } = renderBoard();
    await screen.findByText("Fix the login bug");
    expect(railOf(container).className).not.toContain(styles.railHidden);
    expect(strip(container)).toBeTruthy();
    expect(panel(container)).toBeNull();

    await userEvent.click(strip(container) as HTMLElement);

    expect(useAppStore.getState().boardRailOpen).toBe(false);
    expect(railOf(container).className).toContain(styles.railHidden);
    expect(strip(container)).toBeNull();
    expect(panel(container)).toBeTruthy();

    await userEvent.click(panel(container) as HTMLElement);

    expect(railOf(container).className).not.toContain(styles.railHidden);
    expect(panel(container)).toBeNull();
  });

  // The icons are the folded rail's whole point: a press has to reach the two
  // dialogs the open rail carries, and the projects list has to come out of the
  // third without unfolding it.
  it("hands the projects list out of the folded panel", async () => {
    useAppStore.setState({ boardRailOpen: false });
    const { container } = renderBoard();
    await screen.findByText("Fix the login bug");

    // A rest over the icon, as the compositor reports it — `userEvent.hover`
    // reaches the mouse handlers only.
    fireEvent.pointerOver(container.querySelector("[data-rail-projects]") as HTMLElement);

    // The same rows the open rail carries: every project, then the folders.
    const menu = await screen.findByRole("menu");
    expect(menu.querySelector("[data-rail-projects-all]")).toBeTruthy();
    await userEvent.click(menu.querySelector('[data-rail-project="/projects/app"]') as HTMLElement);

    // The row is the filter, exactly as on the open rail — and it outlives the
    // menu, which folds away with the pick.
    expect(useAppStore.getState().boardFilterCwd.b1).toBe("/projects/app");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  // Default: the board opens with its projects in sight.
  it("keeps the rail when the board opens", async () => {
    const { container } = renderBoard();

    await screen.findByText("Fix the login bug");
    expect(railOf(container).className).not.toContain(styles.railHidden);
  });
});

describe("BoardPage right-click new task", () => {
  // Right-click on the folder's + opens the standard new-chat picker with the
  // folder locked; confirming it creates the task empty and opens its chat, so
  // the first message forms it — the shape a chat has from the folder tree.
  it("opens the picker, then creates the task with no description", async () => {
    useAppStore.setState({
      adapters: [{ id: "omp", label: "OMP" } as never],
      agentAvailability: { omp: true },
    });
    render(
      <MemoryRouter initialEntries={["/board/b1"]}>
        <I18nProvider>
          <Routes>
            <Route path="/board/:boardId" element={<BoardPage />} />
            <Route path="/chat" element={<div>chat opened</div>} />
          </Routes>
        </I18nProvider>
      </MemoryRouter>,
    );

    await screen.findByText("Fix the login bug");
    const group = document.querySelector("[data-group]") as HTMLElement;
    fireEvent.contextMenu(within(group).getByLabelText("New task"));

    // The locked picker, not a silent create.
    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(apiMock.createSession).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: /Создать|Create/ }));

    await waitFor(() =>
      expect(apiMock.createSession).toHaveBeenCalledWith({
        boardId: "b1",
        cwd: "/projects/app",
        taskDescription: "",
        provider: "omp",
      }),
    );
    // The empty task never got a title from a description — the server names
    // it from the first message.
    expect(apiMock.createSession.mock.calls[0][0]).not.toHaveProperty("title");
    expect(await screen.findByText("chat opened")).toBeTruthy();
  });
});

function renderBoard() {
  return render(
    <MemoryRouter initialEntries={["/board/b1"]}>
      <I18nProvider>
        <Routes>
          <Route path="/board/:boardId" element={<BoardPage />} />
          {/* A card's chat and a derived chat both navigate here; without the
              route react-router warns on every test that opens one. */}
          <Route path="/chat" element={<div>chat opened</div>} />
        </Routes>
      </I18nProvider>
    </MemoryRouter>,
  );
}

describe("Board lane paging", () => {
  // A lane of 25+ cards is mounted a page at a time: the reader gets twenty,
  // and the lane asks for the next page only once its end comes on screen.
  const many: SessionDto[] = Array.from({ length: 26 }, (_, i) => ({
    ...task,
    id: `p${i}`,
    title: `Task ${i}`,
    taskDescription: `Fix the bug ${i}`,
    sortOrder: i,
  }));

  /** The lane's own scroller: the group head is the lane's first child. */
  const laneOf = (container: HTMLElement) =>
    (container.querySelector('[data-column="todo"]') as HTMLElement).children[1] as HTMLElement;

  it("mounts a page of a long lane and the rest as it is scrolled", async () => {
    useAppStore.setState({ boardSessions: many });
    const { container } = renderBoard();
    await screen.findByText("Fix the bug 0");

    const lane = laneOf(container);
    expect(lane.querySelectorAll("[data-task-id]")).toHaveLength(20);
    // jsdom measures nothing, so the lane's own height is stated for the test.
    Object.defineProperty(lane, "scrollHeight", { value: 2600, configurable: true });
    Object.defineProperty(lane, "clientHeight", { value: 600, configurable: true });

    // Halfway down the mounted page there is nothing more to ask for.
    lane.scrollTop = 900;
    fireEvent.scroll(lane);
    expect(lane.querySelectorAll("[data-task-id]")).toHaveLength(20);

    // At the mounted end the next page joins, and the last card is in it.
    lane.scrollTop = 1900;
    fireEvent.scroll(lane);
    await waitFor(() => expect(lane.querySelectorAll("[data-task-id]")).toHaveLength(26));
    expect(screen.getByText("Fix the bug 25")).toBeTruthy();
  });
});

describe("BoardPage new task form slash menu", () => {
  // A task's skill is the `/name` its first message opens with, and every
  // harness this app drives speaks ACP — so the form offers the menu of the
  // agent the task is written for, not only the in-process one's (whose skills
  // the server can read from files): a spawned agent is asked for its own list.
  it("offers a spawned agent's own commands for the task's folder", async () => {
    useAppStore.setState({
      boardSessions: [],
      adapters: [{ id: "omp", label: "OMP" } as never],
      agentAvailability: { omp: true },
    });
    apiMock.agentCommands.mockResolvedValue([
      { name: "review", description: "Review the branch I am on" },
    ]);
    renderBoard();
    await screen.findByText("Add task");

    const group = document.querySelector("[data-group]") as HTMLElement;
    await userEvent.click(within(group).getByRole("button", { name: "Add task" }));
    const textarea = within(group).getByPlaceholderText(
      "Describe the task…",
    ) as HTMLTextAreaElement;

    // Asked for the agent picked for the task, in the task's own folder — the
    // commands of a CLI depend on both.
    expect(apiMock.agentCommands).toHaveBeenCalledWith("omp", "/projects/app");

    await userEvent.type(textarea, "/");
    const option = await screen.findByRole("option", { name: /\/review/ });
    expect(option.textContent).toContain("Review the branch I am on");

    // Picking it writes the command the agent expands as the first token.
    await userEvent.click(option);
    expect(textarea.value).toBe("/review ");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  // The description becomes the task's first message, and an agent honours a
  // skill named anywhere in it — so a `/` typed after other words offers the
  // folder's skills too. The commands that only mean something as the message's
  // first token (`/clear`, `/compact`) stay out there, exactly as in a chat.
  it("offers skills mid-description, and nothing but skills", async () => {
    useAppStore.setState({
      boardSessions: [],
      adapters: [{ id: "omp", label: "OMP" } as never],
      agentAvailability: { omp: true },
    });
    apiMock.agentCommands.mockResolvedValue([
      { name: "humanizer", description: "Remove signs of AI writing (project skill)" },
      { name: "review", description: "Review the branch I am on" },
    ]);
    renderBoard();
    await screen.findByText("Add task");

    const group = document.querySelector("[data-group]") as HTMLElement;
    await userEvent.click(within(group).getByRole("button", { name: "Add task" }));
    const textarea = within(group).getByPlaceholderText(
      "Describe the task…",
    ) as HTMLTextAreaElement;

    await userEvent.type(textarea, "Правь /");
    const option = await screen.findByRole("option", { name: /\/humanizer/ });
    expect(option.textContent).toContain("Remove signs of AI writing");
    expect(screen.queryByRole("option", { name: /\/review/ })).toBeNull();

    // Picking it puts the skill where the caret is, not at the line's start.
    await userEvent.click(option);
    expect(textarea.value).toBe("Правь /humanizer ");

    // A command that is not a skill is not offered inside a message: it would
    // be a literal `/rev` there, not a command the agent would run.
    await userEvent.clear(textarea);
    await userEvent.type(textarea, "Правь /rev");
    expect(screen.queryByRole("option", { name: /\/review/ })).toBeNull();
  });
});

describe("BoardPage new task form", () => {
  // The lane's own placeholder is the same door as the group's "+": a project
  // group without tasks shows a card-shaped "Add task" instead of bare space.
  it("opens the form from the Todo lane placeholder", async () => {
    useAppStore.setState({ boardSessions: [] });
    renderBoard();
    await screen.findByText("Add task");

    const group = document.querySelector("[data-group]") as HTMLElement;
    await userEvent.click(within(group).getByRole("button", { name: "Add task" }));

    expect(within(group).getByPlaceholderText("Describe the task…")).toBeTruthy();
    // The form takes the placeholder's place rather than stacking on it.
    expect(within(group).queryByRole("button", { name: "Add task" })).toBeNull();
  });

  // The form opens on two rows — one line of text, one row saying in words
  // what the task starts on with the actions beside it — instead of a stack of
  // labelled pickers.
  it("openly compact: one line of text and one line of words, no controls", async () => {
    useAppStore.setState({ boardSessions: [] });
    renderBoard();
    await screen.findByText("Add task");

    const group = document.querySelector("[data-group]") as HTMLElement;
    await userEvent.click(within(group).getByRole("button", { name: "Add task" }));
    const textarea = within(group).getByPlaceholderText(
      "Describe the task…",
    ) as HTMLTextAreaElement;
    // One line to start: the box grows with the text instead of opening tall.
    expect(textarea.getAttribute("rows")).toBe("1");

    const box = textarea.closest(`.${styles.composer}`) as HTMLElement;
    const row = box.querySelector(`.${styles.composerFooter}`) as HTMLElement | null;
    expect(row).toBeTruthy();
    expect(within(row).getByRole("button", { name: "Cancel" })).toBeTruthy();
    expect(within(row).getByRole("button", { name: "Create" })).toBeTruthy();

    // The paperclip keeps the line above, so the info and the two actions read
    // as one row: what the task starts on at the left, what it does at the
    // right, and no third button between them.
    const tools = box.querySelector(`.${styles.composerTools}`) as HTMLElement | null;
    expect(tools).toBeTruthy();
    expect(within(tools).getByRole("button", { name: /^Attach/ })).toBeTruthy();
    expect(within(row).getAllByRole("button").length).toBe(3);

    // What the task starts on is words, not controls: one pressable line that
    // names the agent and the model, and no picker or switch standing in the
    // form at all — those are read far more often than they are changed.
    const line = within(row).getByRole("button", { name: /^What the task starts on:/ });
    expect(line.textContent).toContain("auto");
    expect(within(row).queryByRole("switch")).toBeNull();
    expect(row.querySelectorAll(`.${pickerStyles.modelTrigger}`).length).toBe(0);
    // Nothing of the panel until it is asked for.
    expect(screen.queryByRole("dialog", { name: "What the task starts on" })).toBeNull();

    // The press opens the same settings as controls: agent, model, and the
    // start switch with its words on.
    await userEvent.click(line);
    const panel = await screen.findByRole("dialog", { name: "What the task starts on" });
    expect(within(panel).getByRole("switch")).toBeTruthy();

    // The switch keeps what was picked across reloads, so the test takes it from
    // wherever the suite left it: off, where the line says nothing about
    // starting — an off switch is not news, and the line is a summary.
    if (within(panel).getByRole("switch").getAttribute("aria-checked") === "true") {
      await userEvent.click(within(panel).getByRole("switch"));
    }
    await userEvent.click(line);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(line.textContent).not.toContain("Start immediately");
    await userEvent.click(line);
    const reopened = await screen.findByRole("dialog", { name: "What the task starts on" });
    expect(within(reopened).getByRole("switch")).toBeTruthy();
    expect(within(reopened).getByText("Start immediately")).toBeTruthy();
    // Real controls — labels, chevrons, their own menus — but at a row's size:
    // every trigger in the panel is the dense one, none is page-sized. (The
    // model picker joins once the agent has reported its models, so the count
    // itself is the agent's alone here.)
    const dense = reopened.querySelectorAll(`.${pickerStyles.denseTrigger}`);
    expect(dense.length).toBeGreaterThan(0);
    expect(reopened.querySelectorAll(`.${pickerStyles.modelTrigger}`).length).toBe(dense.length);
    expect(reopened.querySelectorAll(`.${pickerStyles.modelTriggerBlock}`).length).toBe(0);
    expect(within(reopened).getByText("Agent")).toBeTruthy();

    // Setting it there is what the line then states, without a control of its
    // own ever standing on the form.
    await userEvent.click(within(reopened).getByRole("switch"));
    await userEvent.click(line);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(line.textContent).toContain("Start immediately");

    // No other block under the textarea: the labelled pickers are gone.
    expect(box.querySelectorAll(`.${styles.composerField}`).length).toBe(0);
    expect(box.querySelectorAll(`.${styles.composerActions}`).length).toBe(0);
  });

  // The report: the line under the box said «auto» and the panel's model row
  // said «Select model» while Settings already name the model the task starts
  // on — the pick read as unmade, and the task was created on the agent's own
  // default instead of that model.
  it("opens on the model the settings default the agent to", async () => {
    useAppStore.setState({
      boardSessions: [],
      settings: {
        ...DEFAULT_SETTINGS,
        defaultProvider: "opencode",
        defaultModel: "gpt-5-codex",
      },
      adapters: [{ id: "opencode", label: "OpenCode" } as never],
      agentAvailability: { opencode: true },
    });
    apiMock.listModels.mockResolvedValue({
      ok: true,
      models: [
        { value: "gpt-5-codex", name: "GPT-5 Codex" },
        { value: "claude-sonnet-4", name: "Claude Sonnet 4" },
      ],
      modelParams: [],
    } as never);
    // jsdom ships no scrollIntoView; the picker's list scrolls its row in.
    Element.prototype.scrollIntoView = () => {};

    renderBoard();
    await screen.findByText("Add task");
    const group = document.querySelector("[data-group]") as HTMLElement;
    await userEvent.click(within(group).getByRole("button", { name: "Add task" }));

    // The agent and the model, in the words the settings already picked — an
    // empty pick is «auto», and this form no longer has one.
    const line = within(group).getByRole("button", { name: /^What the task starts on:/ });
    await waitFor(() => expect(line.textContent).toContain("OpenCode · GPT-5 Codex"));
    expect(line.textContent).not.toContain("auto");

    // The panel says the same, and it is a real pick: the menu stands on that
    // model, and another one chosen there is what the line then states.
    await userEvent.click(line);
    const panel = await screen.findByRole("dialog", { name: "What the task starts on" });
    expect(within(panel).queryByRole("button", { name: "Select model" })).toBeNull();
    await userEvent.click(within(panel).getByRole("button", { name: /GPT-5 Codex/ }));
    expect(
      (await screen.findByRole("option", { name: /GPT-5 Codex/ })).getAttribute("aria-selected"),
    ).toBe("true");
    await userEvent.click(screen.getByRole("option", { name: /Claude Sonnet 4/ }));
    await waitFor(() => expect(line.textContent).toContain("OpenCode · Claude Sonnet 4"));

    // The start switch outlives the suite, and only the created task is this
    // test's business — a turn started by it is not.
    if (within(panel).getByRole("switch").getAttribute("aria-checked") === "true") {
      await userEvent.click(within(panel).getByRole("switch"));
    }
    await userEvent.click(line);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // And the task is created on the model the form states.
    await userEvent.type(
      within(group).getByPlaceholderText("Describe the task…"),
      "Ship the release",
    );
    await userEvent.click(within(group).getByRole("button", { name: "Create" }));
    await waitFor(() =>
      expect(apiMock.createSession).toHaveBeenCalledWith(
        expect.objectContaining({ provider: "opencode", model: "claude-sonnet-4" }),
      ),
    );
  });

  // The mode belongs to the prompt, so it is picked where the prompt is written:
  // the task is formed in Todo, and the card that runs it carries the choice.
  it("starts a task formed in Todo in the mode picked in its form", async () => {
    renderBoard();
    await screen.findByText("Fix the login bug");
    const group = document.querySelector("[data-group]") as HTMLElement;
    await userEvent.click(within(group).getByLabelText("New task"));

    // Agent is the absence of a pill, exactly as in the chat's field: the mode
    // is picked on the empty field's right click, and only then does a pill
    // appear — with the cross that goes back to agent.
    const field = within(group).getByPlaceholderText("Describe the task…");
    expect(within(group).queryByText("Agent")).toBeNull();
    fireEvent.contextMenu(field);
    await userEvent.click(await screen.findByRole("menuitem", { name: /Plan/ }));
    await waitFor(() =>
      expect(within(group).getByRole("button", { name: /^Plan/ })).toBeTruthy(),
    );

    await userEvent.type(field, "Разбери импорт");
    await userEvent.click(within(group).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(apiMock.createSession).toHaveBeenCalled());

    // The created task carries the mode, so the board's own start sends it.
    expect(useAppStore.getState().composerModes["t2"]).toBe("plan");
    const card = (await screen.findByText("Разбери импорт")).closest(
      "[data-task-id]",
    ) as HTMLElement;
    expect(card.getAttribute("data-composer-mode")).toBe("plan");
    await userEvent.click(within(card).getByLabelText("Start work"));
    await waitFor(() =>
      expect(apiMock.prompt).toHaveBeenCalledWith("t2", "/plan Разбери импорт", {}),
    );
  });

  // The paperclip offers the modes on a rest, like the chat's field: the button
  // a hand already sits on is the nearest place to switch, and the form stays
  // put while the pointer crosses onto the popup.
  it("offers the modes on a rest over the form's paperclip", async () => {
    renderBoard();
    await screen.findByText("Fix the login bug");
    const group = document.querySelector("[data-group]") as HTMLElement;
    await userEvent.click(within(group).getByLabelText("New task"));
    const paperclip = within(group).getByRole("button", { name: /^Attach/ });

    fireEvent.pointerEnter(paperclip);
    const menu = await screen.findByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((row) => row.textContent?.replace("✓", "")),
    ).toEqual(["Agent", "Plan", "Ask", "Investigate"]);

    fireEvent.pointerLeave(paperclip);
    fireEvent.pointerEnter(menu);
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Plan" }));

    // The pill is the chat's, and the form the pick was made in is still open.
    await waitFor(() =>
      expect(within(group).getByRole("button", { name: /^Plan/ })).toBeTruthy(),
    );
    expect(within(group).getByPlaceholderText("Describe the task…")).toBeTruthy();
  });

  // Shift alone over the empty description steps the mode the task is written
  // in, the last one wrapping back to the first: the whole ring without opening
  // a menu. A Shift that types a capital letter stays that letter's, and Shift
  // over words already written is a modifier of those words.
  it("steps the mode of a task being written on a Shift press", async () => {
    renderBoard();
    await screen.findByText("Fix the login bug");
    const group = document.querySelector("[data-group]") as HTMLElement;
    await userEvent.click(within(group).getByLabelText("New task"));
    const field = within(group).getByPlaceholderText("Describe the task…");
    const shiftTap = () => {
      fireEvent.keyDown(field, { key: "Shift", shiftKey: true });
      fireEvent.keyUp(field, { key: "Shift" });
    };
    // Agent is the absence of a pill, so the pill's own word is the mode in
    // force.
    const pillMode = () =>
      ["Plan", "Ask", "Investigate"].find((name) =>
        within(group).queryByRole("button", { name }),
      ) ?? null;

    shiftTap();
    expect(pillMode()).toBe("Plan");
    shiftTap();
    expect(pillMode()).toBe("Ask");
    shiftTap();
    expect(pillMode()).toBe("Investigate");
    // The ring closes on the first mode: back to agent, which is a pill no more.
    shiftTap();
    expect(pillMode()).toBeNull();

    // Shift+«Ж» is a capital letter: the press was part of the letter, and the
    // task keeps the mode it had.
    fireEvent.keyDown(field, { key: "Shift", shiftKey: true });
    fireEvent.keyDown(field, { key: "Ж", shiftKey: true });
    fireEvent.keyUp(field, { key: "Ж" });
    fireEvent.keyUp(field, { key: "Shift" });
    expect(pillMode()).toBeNull();

    // A description already written takes the shortcut away: the press belongs
    // to the words in the field, not to the task's mode.
    await userEvent.type(field, "Разбери импорт");
    shiftTap();
    expect(pillMode()).toBeNull();
  });

  // The switch in Settings → Hotkeys → Composer turns that press off here too:
  // the board reads the same setting the chat's field does.
  it("leaves the task's mode alone on a Shift press when the switch is off", async () => {
    useAppStore.setState({
      settings: { ...DEFAULT_SETTINGS, chatShiftModeCycle: false },
    });
    renderBoard();
    await screen.findByText("Fix the login bug");
    const group = document.querySelector("[data-group]") as HTMLElement;
    await userEvent.click(within(group).getByLabelText("New task"));
    const field = within(group).getByPlaceholderText("Describe the task…");

    fireEvent.keyDown(field, { key: "Shift", shiftKey: true });
    fireEvent.keyUp(field, { key: "Shift" });
    expect(within(group).queryByRole("button", { name: "Plan" })).toBeNull();
  });

  // A phone has no right button, so the form's paperclip keeps its two doors:
  // a tap picks a file from the device, a long press (the browser's own
  // contextmenu) from the server. The mode never answers either of them — on a
  // phone it lives on a long press in the empty field instead.
  it("keeps the form paperclip's two doors on touch", async () => {
    renderBoard();
    await screen.findByText("Fix the login bug");
    const group = document.querySelector("[data-group]") as HTMLElement;
    await userEvent.click(within(group).getByLabelText("New task"));
    const paperclip = within(group).getByRole("button", { name: /^Attach/ });

    fireEvent.contextMenu(paperclip);
    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(screen.queryByRole("menu")).toBeNull();
    // The form the press came from is still open under the picker.
    expect(within(group).getByPlaceholderText("Describe the task…")).toBeTruthy();
  });

  // A right click over words the reader picked is the browser's: copy, search,
  // translate. A card that took that press offered nothing to do any of them.
  it("leaves a right click on picked words to the browser", async () => {
    renderBoard();
    const text = await screen.findByText("Fix the login bug");
    const range = document.createRange();
    range.selectNodeContents(text);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);

    fireEvent.contextMenu(text);
    expect(screen.queryByRole("menu")).toBeNull();

    // Nothing picked: the same press is the card's own menu.
    window.getSelection()?.removeAllRanges();
    fireEvent.contextMenu(text);
    expect(await screen.findByRole("menu")).toBeTruthy();
  });

  it("offers the modes and the basic commands on an empty right click in the form", async () => {
    renderBoard();
    await screen.findByText("Fix the login bug");
    const group = document.querySelector("[data-group]") as HTMLElement;
    await userEvent.click(within(group).getByLabelText("New task"));
    const box = within(group).getByPlaceholderText("Describe the task…") as HTMLTextAreaElement;

    fireEvent.contextMenu(box);
    const menu = await screen.findByRole("menu");
    const rows = within(menu)
      .getAllByRole("menuitem")
      .map((row) => (row.textContent ?? "").replace("✓", ""));
    // The chat's field menu in full: the modes, then the four editing rows.
    for (const label of [
      "Agent",
      "Plan",
      "Ask",
      "Investigate",
      "Paste",
      "Select all",
      "Undo",
      "Redo",
    ]) {
      expect(rows.some((row) => row.startsWith(label))).toBe(true);
    }
    // Each of the four wears its own glyph, as in the chat's field.
    expect(menu.querySelectorAll("svg")).toHaveLength(4);

    // The mode picked there is the chip's: one state, two doors.
    await userEvent.click(within(menu).getByRole("menuitem", { name: /Plan/ }));
    await waitFor(() =>
      expect(within(group).getByRole("button", { name: "Plan" })).toBeTruthy(),
    );

    // Words picked in the field go back to the browser's own menu.
    await userEvent.type(box, "разбери");
    box.setSelectionRange(0, 3);
    fireEvent.contextMenu(box);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  // The report: right-click → «Вставить» pasted text but never a file copied in
  // Explorer. The browser keeps a copied file list to itself, so the server on
  // this machine names the paths and the form takes the file as it is — no
  // upload, and the name goes into the description like any other attachment.
  it("attaches a file copied in the file manager from the field's menu", async () => {
    apiMock.clipboardFiles.mockResolvedValueOnce({
      files: [{ name: "largeWindows1251_3.txt", path: "E:/logs/largeWindows1251_3.txt" }],
    });
    renderBoard();
    await screen.findByText("Fix the login bug");
    const group = document.querySelector("[data-group]") as HTMLElement;
    await userEvent.click(within(group).getByLabelText("New task"));
    const box = within(group).getByPlaceholderText("Describe the task…");

    fireEvent.contextMenu(box);
    const menu = await screen.findByRole("menu");
    await userEvent.click(within(menu).getByRole("menuitem", { name: /^Paste/ }));

    await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe("largeWindows1251_3.txt"));
    expect(group.querySelector(`.${styles.fileChip}`)?.textContent).toContain(
      "largeWindows1251_3.txt",
    );
  });

  // The chat composer offers a wall of pasted text as a file; the board's field
  // is the same field, so it makes the same offer — the block becomes a chip of
  // the task, uploaded with it, and the description keeps its name.
  it("offers a big paste as a file and names the file in the description", async () => {
    renderBoard();
    await screen.findByText("Fix the login bug");
    const group = document.querySelector("[data-group]") as HTMLElement;
    await userEvent.click(within(group).getByLabelText("New task"));
    const box = within(group).getByPlaceholderText("Describe the task…") as HTMLTextAreaElement;

    const block = Array.from({ length: 40 }, (_, i) => `лог строка ${i}`).join("\n");
    fireEvent.paste(box, { clipboardData: { getData: () => block, files: [], items: [] } });

    // Nothing lands in the field until the reader answers the offer.
    expect(box.value).toBe("");
    await userEvent.click(within(group).getByRole("button", { name: "Paste as file" }));

    await waitFor(() => expect(box.value).toMatch(/^pasted-text-.+\.txt$/));
    expect(group.querySelector(`.${styles.fileChip}`)?.textContent).toContain(box.value);
  });

  it("puts a big paste in as text when that is the answer", async () => {
    renderBoard();
    await screen.findByText("Fix the login bug");
    const group = document.querySelector("[data-group]") as HTMLElement;
    await userEvent.click(within(group).getByLabelText("New task"));
    const box = within(group).getByPlaceholderText("Describe the task…") as HTMLTextAreaElement;

    const block = Array.from({ length: 40 }, (_, i) => `лог строка ${i}`).join("\n");
    fireEvent.paste(box, { clipboardData: { getData: () => block, files: [], items: [] } });
    await userEvent.click(within(group).getByRole("button", { name: "Paste as text" }));

    await waitFor(() => expect(box.value).toBe(block));
    expect(group.querySelector(`.${styles.fileChip}`)).toBeNull();
  });

  // The report: the field's menu outlived the first keystroke and covered the
  // task being written under it.
  it("steps the form's menu aside as soon as the reader types", async () => {
    renderBoard();
    await screen.findByText("Fix the login bug");
    const group = document.querySelector("[data-group]") as HTMLElement;
    await userEvent.click(within(group).getByLabelText("New task"));
    const box = within(group).getByPlaceholderText("Describe the task…") as HTMLTextAreaElement;

    fireEvent.contextMenu(box);
    expect(await screen.findByRole("menu")).toBeTruthy();

    box.focus();
    await userEvent.type(box, "р", { skipClick: true });

    expect(screen.queryByRole("menu")).toBeNull();
    // The letter is the field's: the form keeps the task it was given.
    expect(box.value).toBe("р");
  });

  // Regression: the form ignored every press outside it, so an accidental "+"
  // left it in the lane until Cancel was found — an empty form still goes away.
  it("dismisses an empty form on a press outside it", async () => {
    renderBoard();
    await screen.findByText("Fix the login bug");

    const group = document.querySelector("[data-group]") as HTMLElement;
    await userEvent.click(within(group).getByLabelText("New task"));
    expect(within(group).getByPlaceholderText("Describe the task…")).toBeTruthy();

    fireEvent.mouseDown(document.body);

    expect(screen.queryByPlaceholderText("Describe the task…")).toBeNull();
    // Back to the placeholder, and reopening it starts an empty form.
    expect(within(group).getByRole("button", { name: "Add task" })).toBeTruthy();
    await userEvent.click(within(group).getByRole("button", { name: "Add task" }));
    expect((within(group).getByPlaceholderText("Describe the task…") as HTMLTextAreaElement).value).toBe("");
  });

  // The report: a press anywhere outside the form dropped it and took the
  // half-written task with it. A form the user has written in stays put.
  it("keeps a typed form and its text on a press outside it", async () => {
    renderBoard();
    await screen.findByText("Fix the login bug");

    const group = document.querySelector("[data-group]") as HTMLElement;
    await userEvent.click(within(group).getByLabelText("New task"));
    await userEvent.type(within(group).getByPlaceholderText("Describe the task…"), "Half-typed");

    // Stray presses outside the block, more than once.
    fireEvent.mouseDown(document.body);
    fireEvent.mouseDown(document.body);

    const kept = within(group).getByPlaceholderText(
      "Describe the task…",
    ) as HTMLTextAreaElement;
    expect(kept.value).toBe("Half-typed");
  });

  // The report: an empty form was dropped by a press outside it even though an
  // agent had been picked in its settings panel — no text, but a choice made.
  it("keeps an empty form whose agent was picked on a press outside it", async () => {
    useAppStore.setState({
      // No model picker: the form would ask for the agent's catalog, and that
      // answer is cached for the whole file (a later test asks for its own).
      settings: { ...DEFAULT_SETTINGS, boardTaskModelPicker: false },
      adapters: [
        { id: "omp", label: "OMP" } as never,
        { id: "cursor", label: "Cursor" } as never,
      ],
      agentAvailability: { omp: true, cursor: true },
    });
    renderBoard();
    await screen.findByText("Fix the login bug");

    const group = document.querySelector("[data-group]") as HTMLElement;
    await userEvent.click(within(group).getByLabelText("New task"));

    // jsdom ships no scrollIntoView, and the picker's list scrolls its row in.
    Element.prototype.scrollIntoView = () => {};

    // Nothing written: only the agent changes, in the panel the info line opens.
    await userEvent.click(
      within(group).getByRole("button", { name: /^What the task starts on:/ }),
    );
    const panel = await screen.findByRole("dialog", { name: "What the task starts on" });
    await userEvent.click(within(panel).getByRole("button", { name: "Cursor" }));
    await userEvent.click(await screen.findByRole("option", { name: "OMP" }));

    fireEvent.mouseDown(document.body);

    const kept = within(group).getByPlaceholderText(
      "Describe the task…",
    ) as HTMLTextAreaElement;
    expect(kept.value).toBe("");

    // The agents go back to what the file found: a form opened on a leaked one
    // asks for its catalog, and that answer is cached for the whole file.
    useAppStore.setState({ adapters: [], agentAvailability: {} });
  });

  // The folder's own "+" is outside the form too: pressing it used to reset
  // the form through the same dismissal path and wipe the text.
  it("keeps the text when the same folder's + is pressed again", async () => {
    renderBoard();
    await screen.findByText("Fix the login bug");

    const group = document.querySelector("[data-group]") as HTMLElement;
    await userEvent.click(within(group).getByLabelText("New task"));
    await userEvent.type(within(group).getByPlaceholderText("Describe the task…"), "Half-typed");

    await userEvent.click(within(group).getByLabelText("New task"));

    const kept = within(group).getByPlaceholderText(
      "Describe the task…",
    ) as HTMLTextAreaElement;
    expect(kept.value).toBe("Half-typed");
  });

  // Escape (and Cancel) are still the way out of a form with text in it.
  it("drops a typed form on Escape", async () => {
    renderBoard();
    await screen.findByText("Fix the login bug");

    const group = document.querySelector("[data-group]") as HTMLElement;
    await userEvent.click(within(group).getByLabelText("New task"));
    await userEvent.type(within(group).getByPlaceholderText("Describe the task…"), "Half-typed");

    await userEvent.keyboard("{Escape}");

    expect(screen.queryByPlaceholderText("Describe the task…")).toBeNull();
    expect(within(group).getByRole("button", { name: "Add task" })).toBeTruthy();
  });

  it("keeps the form for a press inside it", async () => {
    renderBoard();
    await screen.findByText("Fix the login bug");

    const group = document.querySelector("[data-group]") as HTMLElement;
    await userEvent.click(within(group).getByLabelText("New task"));
    const textarea = within(group).getByPlaceholderText("Describe the task…");

    fireEvent.mouseDown(textarea);

    expect(screen.getByPlaceholderText("Describe the task…")).toBeTruthy();
  });
});

describe("BoardPage card context menu", () => {
  // Board tasks live outside the chat tree, so the tree row menu never
  // reaches them: the card carries its own context menu, and exporting the
  // task's chat is the entry it opens with.
  it("exports a task's chat from the card's context menu", async () => {
    renderBoard();
    const card = await screen.findByText("Fix the login bug");

    fireEvent.contextMenu(card);

    const menu = screen.getByRole("menu");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Export chat" }));

    // The dialog took over — same title key, so the format radio disambiguates.
    expect(await screen.findByRole("radio", { name: "Markdown (.md)" })).toBeTruthy();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  // A board task lives off the tree, so this menu is the only place its chat's
  // link can be handed on — the same link a chat row copies.
  it("shares a task's chat from the card's context menu", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    renderBoard();
    const card = await screen.findByText("Fix the login bug");

    fireEvent.contextMenu(card);
    await userEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", { name: "Share" }),
    );

    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/chat?session=t1`);
    expect(await screen.findByText("Chat link copied")).toBeTruthy();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  // The menu carries the same delete the card's cross does: it asks first,
  // and the confirmation is what drops the task.
  it("deletes a task from the card's context menu", async () => {
    renderBoard();
    const card = await screen.findByText("Fix the login bug");

    fireEvent.contextMenu(card);
    const menu = screen.getByRole("menu");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Delete" }));

    const dialog = await screen.findByRole("dialog", { name: "Delete chat?" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(screen.queryByText("Fix the login bug")).toBeNull());
    expect(apiMock.deleteSession).toHaveBeenCalledWith("t1");
  });

  it("dismisses the card menu on a press outside it", async () => {
    renderBoard();
    const card = await screen.findByText("Fix the login bug");

    fireEvent.contextMenu(card);
    expect(screen.getByRole("menu")).toBeTruthy();

    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  // A chat born from another one may run on another model and effort: the
  // dialog offers both, and they reach the create call untouched.
  it("creates the derived chat on the model and effort picked in the dialog", async () => {
    // Another test leaves an agent in the registry: with none the dialog falls
    // back to the source chat's own agent, whose catalog this mock answers.
    useAppStore.setState({
      boardSessions: [{ ...task, provider: "cursor" }],
      adapters: [],
      agentAvailability: {},
    });
    // Not `Once`: the catalogs are cached per provider for the module's life,
    // so an earlier test in this file may already have asked (and answered).
    apiMock.listModels.mockResolvedValue({
      ok: true,
      models: [{ value: "gpt-5", name: "GPT-5" }],
      modelParams: [{ id: "effort", name: "Effort", options: [{ value: "high", name: "High" }] }],
    } as never);
    // The effort belongs to the model picked, so it is asked for by name.
    apiMock.getModelParams.mockResolvedValueOnce({
      ok: true,
      modelParams: [{ id: "effort", name: "Effort", options: [{ value: "high", name: "High" }] }],
    } as never);

    // jsdom ships no scrollIntoView; the picker scrolls its list to the pick.
    Element.prototype.scrollIntoView = () => {};
    renderBoard();
    fireEvent.contextMenu(await screen.findByText("Fix the login bug"));
    await userEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", { name: /New chat based on this/ }),
    );

    const dialog = await screen.findByRole("dialog", { name: "New chat based on this chat" });
    const pick = async (label: string, option: string) => {
      const field = (await within(dialog).findByText(label)).parentElement as HTMLElement;
      await userEvent.click(within(field).getByRole("button"));
      await userEvent.click(await screen.findByRole("option", { name: option }));
    };
    await pick("Model", "GPT 5");
    await pick("Effort", "High");
    await userEvent.click(within(dialog).getByRole("button", { name: "Create" }));

    await waitFor(() =>
      expect(apiMock.createSession).toHaveBeenCalledWith(
        expect.objectContaining({ model: "gpt-5", modelParams: { effort: "high" } }),
      ),
    );
  });
});

describe("BoardPage card chat peek", () => {
  /** A task that has run: it sits in Wait, so its chat exists to be read. */
  const ran: SessionDto = {
    ...task,
    startedAt: "2026-09-20T11:00:00.000Z",
  };
  const detail: TaskDetailDto = {
    task: {
      id: "t1",
      boardId: "b1",
      cwd: "/projects/app",
      title: "Fix the login bug",
      description: "",
      flowVersion: 1,
      nodeId: null,
      leadSessionId: null,
      createdBySessionId: null,
      sourceTaskId: null,
      contextDir: "",
      externalRef: null,
      state: "open",
      createdAt: "2026-09-20T11:00:00.000Z",
      updatedAt: "2026-09-20T11:00:00.000Z",
    },
    chats: [{ ...ran, nodeId: null }],
    events: [],
    env: null,
    flow: null,
    stage: null,
    fromTasks: [],
    context: [{ path: "reports/analyze.md", size: 2048, link: false }],
    ports: [],
    workspace: null,
  };

  // The report: reading what a task is made of meant leaving the board. The
  // card's menu opens the task card pane — a right drawer over the board —
  // and the board stays where it was.
  it("opens the task card pane without leaving the board", async () => {
    useAppStore.setState({ boardSessions: [ran] });
    apiMock.getTask.mockResolvedValueOnce(detail);
    renderBoard();

    fireEvent.contextMenu(await screen.findByText("Fix the login bug"));
    await userEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", { name: "Peek at the chat" }),
    );

    const pane = await screen.findByRole("dialog", { name: "Task card: stage, env, chats" });
    await waitFor(() => expect(within(pane).getByText("reports/analyze.md")).toBeTruthy());
    expect(within(pane).getByText(/2\.0 KB/)).toBeTruthy();
    // The pane was filled behind the board, not opened on it.
    expect(apiMock.getTask).toHaveBeenCalledWith("t1");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(useAppStore.getState().activeSessionId).toBeNull();
  });

  // A card that has not started has nothing to peek at.
  it("offers no peek for a task still in Todo", async () => {
    renderBoard();

    fireEvent.contextMenu(await screen.findByText("Fix the login bug"));

    expect(
      within(screen.getByRole("menu")).queryByRole("menuitem", { name: "Peek at the chat" }),
    ).toBeNull();
  });

  it("dismisses the pane on a press outside it", async () => {
    useAppStore.setState({ boardSessions: [ran] });
    apiMock.getTask.mockResolvedValueOnce(detail);
    renderBoard();

    fireEvent.contextMenu(await screen.findByText("Fix the login bug"));
    await userEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", { name: "Peek at the chat" }),
    );
    const pane = await screen.findByRole("dialog", { name: "Task card: stage, env, chats" });

    fireEvent.mouseDown(pane.parentElement as HTMLElement);

    expect(screen.queryByRole("dialog", { name: "Task card: stage, env, chats" })).toBeNull();
  });

  // A human gate is the moment the task waits for a person: the pane shows the
  // approval bar (mock 7.2) and "Agree" sends the very same stage move.
  it("shows the approval bar on a human gate and moves the stage on Agree", async () => {
    const gateDetail: TaskDetailDto = {
      ...detail,
      task: { ...detail.task, nodeId: "dev", leadSessionId: "c1" },
      chats: [{ ...ran, id: "c1", nodeId: null, title: "Orchestrator" }],
      flow: {
        cwd: "/projects/app",
        version: 1,
        body: {
          nodes: [
            { id: "dev", title: "Development", kind: "chat", instructions: "" },
            { id: "rev", title: "Review", kind: "chat", instructions: "" },
          ],
          edges: [{ from: "dev", to: "rev", gate: "human" }],
        },
        author: "human",
        reason: "",
        createdAt: "2026-09-20T11:00:00.000Z",
      },
      stage: { id: "dev", title: "Development" },
    };
    useAppStore.setState({ boardSessions: [ran] });
    apiMock.getTask.mockResolvedValue(gateDetail);
    renderBoard();

    fireEvent.contextMenu(await screen.findByText("Fix the login bug"));
    await userEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", { name: "Peek at the chat" }),
    );
    const pane = await screen.findByRole("dialog", { name: "Task card: stage, env, chats" });
    await waitFor(() => expect(within(pane).getByText("Approval")).toBeTruthy());
    expect(within(pane).getByText("edge «Development → Review»")).toBeTruthy();
    expect(within(pane).getByRole("button", { name: "Rework" })).toBeTruthy();

    await userEvent.click(within(pane).getByRole("button", { name: "Agree" }));

    await waitFor(() => expect(apiMock.moveTaskStage).toHaveBeenCalledWith("t1", "rev"));
  });

  // "Rework" with remarks writes them next to the report and names that file
  // to the orchestrator, instead of sending only the canned refusal.
  it("writes the remarks of a human gate to the journal and names the file to the orchestrator", async () => {
    const gateDetail: TaskDetailDto = {
      ...detail,
      task: { ...detail.task, nodeId: "dev", leadSessionId: "c1" },
      chats: [{ ...ran, id: "c1", nodeId: null, title: "Orchestrator" }],
      flow: {
        cwd: "/projects/app",
        version: 1,
        body: {
          nodes: [
            {
              id: "dev",
              title: "Development",
              kind: "chat",
              instructions: "Напиши отчёт в reports/analysis.md.",
            },
            { id: "rev", title: "Review", kind: "chat", instructions: "" },
          ],
          edges: [{ from: "dev", to: "rev", gate: "human" }],
        },
        author: "human",
        reason: "",
        createdAt: "2026-09-20T11:00:00.000Z",
      },
      stage: { id: "dev", title: "Development" },
    };
    installFeedbackMock();
    useAppStore.setState({ boardSessions: [ran] });
    apiMock.getTask.mockResolvedValue(gateDetail);
    renderBoard();

    fireEvent.contextMenu(await screen.findByText("Fix the login bug"));
    await userEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", { name: "Peek at the chat" }),
    );
    const pane = await screen.findByRole("dialog", { name: "Task card: stage, env, chats" });
    await waitFor(() => expect(within(pane).getByText("Approval")).toBeTruthy());
    const box = within(pane).getByRole("textbox", { name: "Remark on the report" });
    await userEvent.type(box, "Spell out step 2");
    await waitFor(() =>
      expect(apiMock.taskFeedback).toHaveBeenCalledWith(
        "t1",
        "reports/analysis.md",
        expect.objectContaining({ action: "add", text: "Spell out step 2" }),
      ),
    );
    await userEvent.click(within(pane).getByRole("button", { name: "Rework" }));

    await waitFor(() =>
      expect(apiMock.taskFeedback).toHaveBeenCalledWith("t1", "reports/analysis.md", {
        action: "next_round",
      }),
    );
    await waitFor(() =>
      expect(apiMock.prompt).toHaveBeenCalledWith(
        "c1",
        expect.stringContaining("reports/analysis.feedback.md"),
        expect.objectContaining({ delivery: "queue" }),
      ),
    );
    // The words stay in the journal; the field starts empty for the next round.
    expect((box as HTMLTextAreaElement).value).toBe("");
  });

  // An inline remark is a journal thread anchored to its quote; the same file
  // is named to the orchestrator, and the remark stays in the report's history.
  it("sends inline remarks on the report with the gate's rework", async () => {
    const gateDetail: TaskDetailDto = {
      ...detail,
      task: { ...detail.task, nodeId: "dev", leadSessionId: "c1" },
      chats: [{ ...ran, id: "c1", nodeId: null, title: "Orchestrator" }],
      flow: {
        cwd: "/projects/app",
        version: 1,
        body: {
          nodes: [
            {
              id: "dev",
              title: "Development",
              kind: "chat",
              instructions: "Напиши отчёт в reports/analysis.md.",
            },
            { id: "rev", title: "Review", kind: "chat", instructions: "" },
          ],
          edges: [{ from: "dev", to: "rev", gate: "human" }],
        },
        author: "human",
        reason: "",
        createdAt: "2026-09-20T11:00:00.000Z",
      },
      stage: { id: "dev", title: "Development" },
      context: [{ path: "reports/analysis.md", size: 40, link: false }],
    };
    installFeedbackMock();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        statusText: "OK",
        arrayBuffer: async () =>
          new TextEncoder().encode("# Отчёт\n\nПервая строка отчёта\n").buffer,
      })),
    );
    useAppStore.setState({ boardSessions: [ran] });
    apiMock.getTask.mockResolvedValue(gateDetail);
    renderBoard();

    fireEvent.contextMenu(await screen.findByText("Fix the login bug"));
    await userEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", { name: "Peek at the chat" }),
    );
    const pane = await screen.findByRole("dialog", { name: "Task card: stage, env, chats" });
    await userEvent.click(within(pane).getByRole("button", { name: /reports\/analysis\.md/ }));
    const viewer = await screen.findByRole("dialog", { name: "File viewer" });
    await within(viewer).findByText("Первая строка отчёта");
    await userEvent.click(within(viewer).getByRole("button", { name: /Remarks/ }));
    fireEvent.mouseUp(within(viewer).getByText("Первая строка отчёта"));
    const composer = await screen.findByRole("dialog", { name: "Comment" });
    fireEvent.change(within(composer).getByRole("textbox"), {
      target: { value: "Уточни цифры" },
    });
    await userEvent.click(within(composer).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(within(viewer).getAllByText("Уточни цифры").length).toBeGreaterThan(0));
    await userEvent.click(within(viewer).getByRole("button", { name: "Close" }));
    await waitFor(() =>
      expect(within(pane).getByText(/Remarks in the report text: 1/)).toBeTruthy(),
    );
    await userEvent.click(within(pane).getByRole("button", { name: "Rework" }));

    await waitFor(() =>
      expect(apiMock.taskFeedback).toHaveBeenCalledWith(
        "t1",
        "reports/analysis.md",
        expect.objectContaining({ action: "add", text: "Уточни цифры", quote: "Первая строка отчёта" }),
      ),
    );
    await waitFor(() =>
      expect(apiMock.taskFeedback).toHaveBeenCalledWith("t1", "reports/analysis.md", {
        action: "next_round",
      }),
    );
    await waitFor(() =>
      expect(apiMock.prompt).toHaveBeenCalledWith(
        "c1",
        expect.stringContaining("reports/analysis.feedback.md"),
        expect.objectContaining({ delivery: "queue" }),
      ),
    );
  });

  // The environment block reads as the mock: the folder name, the ports it
  // holds and the way back to the pool.
  it("shows the environment ports and returns the environment to the pool", async () => {
    const envDetail: TaskDetailDto = {
      ...detail,
      env: {
        id: "f3dkhg",
        cwd: "/projects/app",
        path: "/projects/app/workspaces/app@f3dkhg",
        state: "ready",
        taskId: "t1",
        createdAt: "2026-09-20T11:00:00.000Z",
        updatedAt: "2026-09-20T11:00:00.000Z",
      },
      ports: ["8403"],
    };
    useAppStore.setState({ boardSessions: [ran] });
    apiMock.getTask.mockResolvedValue(envDetail);
    renderBoard();

    fireEvent.contextMenu(await screen.findByText("Fix the login bug"));
    await userEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", { name: "Peek at the chat" }),
    );
    const pane = await screen.findByRole("dialog", { name: "Task card: stage, env, chats" });
    await waitFor(() => expect(within(pane).getByText("8403")).toBeTruthy());
    expect(within(pane).getByText("app@f3dkhg")).toBeTruthy();

    await userEvent.click(within(pane).getByRole("button", { name: "return to the pool" }));

    await waitFor(() => expect(apiMock.releaseWorkspaceEnv).toHaveBeenCalledWith("f3dkhg", "used"));
  });

  // A task the orchestrator created has no card of its own on the board: the
  // pane of the orchestrator's card opens it by its id, not from the card list.
  it("switches the pane to a task the orchestrator keeps in its own card", async () => {
    useAppStore.setState({ boardSessions: [ran] });
    const first: TaskDetailDto = {
      ...detail,
      task: { ...detail.task, nodeId: "dev", leadSessionId: "c1" },
      chats: [{ ...ran, id: "c1", nodeId: null, title: "Orchestrator" }],
      orchestratorTasks: [
        { id: "t1", title: "Fix the login bug", state: "open", stage: null },
        { id: "t9", title: "Kept in the orchestrator's card", state: "open", stage: null },
      ],
    };
    const second: TaskDetailDto = {
      ...detail,
      task: {
        ...detail.task,
        id: "t9",
        title: "Kept in the orchestrator's card",
        leadSessionId: "c1",
      },
      chats: [{ ...ran, id: "c1", nodeId: null, title: "Orchestrator" }],
    };
    apiMock.getTask.mockResolvedValueOnce(first);
    apiMock.getTask.mockResolvedValueOnce(second);
    renderBoard();

    fireEvent.contextMenu(await screen.findByText("Fix the login bug"));
    await userEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", { name: "Peek at the chat" }),
    );
    const pane = await screen.findByRole("dialog", { name: "Task card: stage, env, chats" });
    await userEvent.click(
      await within(pane).findByRole("button", { name: /Kept in the orchestrator's card/ }),
    );

    await waitFor(() => expect(apiMock.getTask).toHaveBeenCalledWith("t9"));
    const next = await screen.findByRole("dialog", { name: "Task card: stage, env, chats" });
    expect(next.getAttribute("data-task-id")).toBe("t9");
    await waitFor(() =>
      expect(within(next).getByText("Kept in the orchestrator's card")).toBeTruthy(),
    );
  });
});

describe("BoardPage add-task placeholder style", () => {
  // The placeholder is a settings-driven look: the card-shaped block stays the
  // default, a slim row and "off" are the opt-outs for people who read six
  // empty groups as six big dashed buttons.
  it("shows the card-shaped placeholder by default", async () => {
    renderBoard();
    await screen.findByText("Fix the login bug");
    useAppStore.setState({ boardSessions: [] });
    expect(await screen.findByText("Add task")).toBeTruthy();
  });

  it("keeps the compact row out of the card shape", async () => {
    useAppStore.setState({ settings: { ...DEFAULT_SETTINGS, boardAddCardStyle: "compact" } });
    renderBoard();
    await screen.findByText("Fix the login bug");
    useAppStore.setState({ boardSessions: [] });

    const button = (await screen.findByText("Add task")) as HTMLElement;
    expect(button.className).toContain(styles.addCardCompact);
  });

  it("renders no placeholder when the style is hidden", async () => {
    useAppStore.setState({ settings: { ...DEFAULT_SETTINGS, boardAddCardStyle: "hidden" } });
    renderBoard();
    await screen.findByText("Fix the login bug");
    useAppStore.setState({ boardSessions: [] });
    expect(screen.queryByText("Add task")).toBeNull();
  });
});

describe("BoardPage file drop", () => {
  /** A drop as the browser reports a file dragged in from the file manager. */
  function dropFile(target: EventTarget, file: File) {
    return fireEvent.drop(target, { dataTransfer: { types: ["Files"], files: [file] } });
  }

  // The new-task form is the one place on the board a file can be attached to,
  // so a file dragged over the board while it is open lands in it as a chip.
  it("attaches a dropped file to the open new-task form", async () => {
    useAppStore.setState({ boardSessions: [] });
    renderBoard();
    await screen.findByText("Add task");
    const group = document.querySelector("[data-group]") as HTMLElement;
    await userEvent.click(within(group).getByRole("button", { name: "Add task" }));
    within(group).getByPlaceholderText("Describe the task…");

    const taken = dropFile(window, new File(["x"], "plan.pdf", { type: "application/pdf" }));

    // Taken by the form, not followed by the browser: a refused drop is what
    // opened the file in a tab of its own.
    expect(taken).toBe(false);
    await waitFor(() => expect(group.querySelector(`.${styles.fileChip}`)).toBeTruthy());
    expect(group.querySelector(`.${styles.fileChip}`)?.textContent).toContain("plan.pdf");

    // The description names the file as well — the chip below the box is not
    // part of what the task, and so the agent, is told — and the name is
    // painted as the link it is (a textarea cannot colour a range itself).
    const textarea = within(group).getByPlaceholderText(
      "Describe the task…",
    ) as HTMLTextAreaElement;
    expect(textarea.value).toBe("plan.pdf");
    expect(group.querySelector(`.${styles.composerMirrorLink}`)?.textContent).toBe("plan.pdf");
  });

  // A click on an attached file's name in the description opens that file —
  // the chip under the field is not the only door.
  it("opens a file from its name in the description", async () => {
    useAppStore.setState({ boardSessions: [] });
    renderBoard();
    await screen.findByText("Add task");
    const group = document.querySelector("[data-group]") as HTMLElement;
    await userEvent.click(within(group).getByRole("button", { name: "Add task" }));
    within(group).getByPlaceholderText("Describe the task…");

    dropFile(window, new File(["x"], "plan.pdf", { type: "application/pdf" }));
    const link = await waitFor(() => {
      const el = group.querySelector(`.${styles.composerMirrorLink}`);
      expect(el).toBeTruthy();
      return el!;
    });

    fireEvent.click(link);
    expect(await screen.findByLabelText("File viewer")).toBeTruthy();
  });

  // Every file is named, not only the last one, and each name is painted as
  // its own link — the description says what the task starts on.
  it("names every dropped file in the description", async () => {
    useAppStore.setState({ boardSessions: [] });
    renderBoard();
    await screen.findByText("Add task");
    const group = document.querySelector("[data-group]") as HTMLElement;
    await userEvent.click(within(group).getByRole("button", { name: "Add task" }));
    const textarea = within(group).getByPlaceholderText(
      "Describe the task…",
    ) as HTMLTextAreaElement;

    dropFile(window, new File(["x"], "plan.pdf", { type: "application/pdf" }));
    dropFile(window, new File(["x"], "notes.md", { type: "text/markdown" }));

    await waitFor(() => expect(textarea.value).toBe("plan.pdf notes.md"));
    expect(
      Array.from(group.querySelectorAll(`.${styles.composerMirrorLink}`)).map(
        (el) => el.textContent,
      ),
    ).toEqual(["plan.pdf", "notes.md"]);
  });

  // The chip's own press offers the link that names the file — the name the
  // description says, the same thing the chat composer hands over.
  it("copies the file's name from its chip", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    useAppStore.setState({ boardSessions: [] });
    renderBoard();
    await screen.findByText("Add task");
    const group = document.querySelector("[data-group]") as HTMLElement;
    await userEvent.click(within(group).getByRole("button", { name: "Add task" }));
    within(group).getByPlaceholderText("Describe the task…");

    dropFile(window, new File(["x"], "plan.pdf", { type: "application/pdf" }));
    await waitFor(() => expect(group.querySelector(`.${styles.fileChip}`)).toBeTruthy());

    fireEvent.contextMenu(group.querySelector(`.${styles.fileChip}`)!);
    await userEvent.click(await screen.findByText("Copy link to file"));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith("plan.pdf"));
  });

  // With no form open there is nothing to attach a file to, and the board is
  // still no reason to leave the page: the drop is refused either way.
  it("refuses a file dropped on the board while no form is open", async () => {
    renderBoard();
    await screen.findByText("Fix the login bug");
    const lane = document.querySelector('[data-column="todo"]') as HTMLElement;

    const taken = dropFile(lane, new File(["x"], "plan.pdf", { type: "application/pdf" }));

    expect(taken).toBe(false);
    expect(screen.queryByText("plan.pdf")).toBeNull();
  });
});

// The report: a card's pencil opened a second, poorer editor — a bare box and an
// agent pick — while the task had been written in the full form. The card is now
// rewritten in that same form, filled with what the task stands on.
//
// It sits at the end of the file on purpose: the agent catalogues are cached per
// provider for the module's life, and this one answers for its own agent.
describe("BoardPage task edit form", () => {
  it("rewrites a Todo card in the new-task form, opened on the task", async () => {
    useAppStore.setState({
      // The pickers are settings switches: this test is about the form having
      // them at all, so both are on. The settings default is another model, so
      // a form that ignored the task's own pick would say so.
      settings: {
        ...DEFAULT_SETTINGS,
        boardTaskModelPicker: true,
        defaultModel: "claude-sonnet-4",
      },
      adapters: [{ id: "cursor", label: "Cursor" } as never],
      agentAvailability: { cursor: true },
      boardSessions: [{ ...task, provider: "cursor", model: "gpt-5-codex" }],
    });
    apiMock.listModels.mockResolvedValue({
      ok: true,
      models: [{ value: "gpt-5-codex", name: "GPT-5 Codex" }],
      modelParams: [],
    } as never);
    // jsdom ships no scrollIntoView; the pickers scroll their row in.
    Element.prototype.scrollIntoView = () => {};

    renderBoard();
    const card = (await screen.findByText("Fix the login bug")).closest(
      "[data-task-id]",
    ) as HTMLElement;
    await userEvent.click(within(card).getByLabelText("Edit task"));

    // The same box as the creation form, holding the task's own text.
    const box = within(card).getByPlaceholderText("Describe the task…") as HTMLTextAreaElement;
    expect(box.value).toBe("Fix the login bug");
    const form = box.closest(`.${styles.composer}`) as HTMLElement;
    expect(form).toBeTruthy();

    // …with the paperclip and the start line, and the model is the task's own.
    const tools = form.querySelector(`.${styles.composerTools}`) as HTMLElement;
    expect(within(tools).getByRole("button", { name: /^Attach/ })).toBeTruthy();
    const line = within(form).getByRole("button", { name: /^What the task starts on:/ });
    await waitFor(() => expect(line.textContent).toContain("Cursor ·"));
    // The task's model, not the settings default the create form would open on.
    expect(line.textContent).toContain("Codex");
    expect(line.textContent).not.toContain("Sonnet");
    expect(line.textContent).not.toContain("auto");

    // The panel is the creation form's too — minus the switch that belongs to
    // creating («start immediately» is what the board does with NEW tasks).
    await userEvent.click(line);
    const panel = await screen.findByRole("dialog", { name: "What the task starts on" });
    expect(within(panel).queryByRole("switch")).toBeNull();
    await userEvent.click(line);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // An edit saves what a creation creates.
    expect(within(form).getByRole("button", { name: "Save" })).toBeTruthy();
    expect(within(form).queryByRole("button", { name: "Create" })).toBeNull();

    await userEvent.clear(box);
    await userEvent.type(box, "Fix the login token");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(apiMock.updateSession).toHaveBeenCalledWith(
        "t1",
        expect.objectContaining({
          taskDescription: "Fix the login token",
          title: "Fix the login token",
          provider: "cursor",
          model: "gpt-5-codex",
        }),
      ),
    );
    // The form is gone and the card carries the rewritten text.
    await waitFor(() => expect(screen.queryByPlaceholderText("Describe the task…")).toBeNull());
    expect(within(card).getByText("Fix the login token")).toBeTruthy();

    // The agents go back to what the file found: a form opened on a leaked one
    // asks for its catalog, and that answer is cached for the whole file.
    useAppStore.setState({ adapters: [], agentAvailability: {} });
  });
});

describe("BoardPage card prompt mode", () => {
  // A board task is a chat, so it sends its prompts in a mode like one: the
  // card's menu picks it, and the card wears it as a border colour — a chip in
  // the card's first row pushed the row wider than the card, and a board card
  // has no room to spare.
  it("picks the mode in the card's menu and outlines the card with it", async () => {
    renderBoard();
    const card = (await screen.findByText("Fix the login bug")).closest(
      "[data-task-id]",
    ) as HTMLElement;
    // The file's locale is the default English one, like every other case here.
    expect(card.getAttribute("data-composer-mode")).toBeNull();

    fireEvent.contextMenu(card);
    const menu = screen.getByRole("menu");
    expect(
      within(menu).getByRole("menuitem", { name: "Agent" }).getAttribute("aria-current"),
    ).toBe("true");

    await userEvent.click(within(menu).getByRole("menuitem", { name: "Plan" }));

    // The card carries the mode as state, and the map it wrote is the
    // composer's own — the task's chat opens already in it.
    expect(card.getAttribute("data-composer-mode")).toBe("plan");
    expect(useAppStore.getState().composerModes.t1).toBe("plan");
    expect(screen.queryByRole("menu")).toBeNull();

    // The menu comes back with the mode in force, so a second pick is a switch.
    fireEvent.contextMenu(card);
    expect(
      screen.getByRole("menuitem", { name: "Plan" }).getAttribute("aria-current"),
    ).toBe("true");
  });

  // The mode is formed with the prompt, and a prompt is formed in Todo: a card
  // that has already run is handed to its agent, so its menu carries no mode
  // list — the mode it wears is the one it was written in.
  it("offers no mode list on a card that has already run", async () => {
    useAppStore.setState({
      boardSessions: [{ ...task, startedAt: "2026-09-20T11:00:00.000Z" }],
    });
    renderBoard();
    const card = (await screen.findByText("Fix the login bug")).closest(
      "[data-task-id]",
    ) as HTMLElement;

    fireEvent.contextMenu(card);
    const menu = await screen.findByRole("menu");
    expect(within(menu).queryByRole("menuitem", { name: "Plan" })).toBeNull();
    expect(within(menu).queryByText("Mode")).toBeNull();
    // The card's own rows are untouched.
    expect(within(menu).getByRole("menuitem", { name: /Delete/ })).toBeTruthy();
  });

  // The card's editor is the one place the mode is spelled out, in the pill the
  // chat's composer wears — with the same cross back to agent.
  it("shows the mode as the composer's pill while the card is edited", async () => {
    useAppStore.setState({ composerModes: { t1: "plan" } });
    renderBoard();
    const card = (await screen.findByText("Fix the login bug")).closest(
      "[data-task-id]",
    ) as HTMLElement;

    await userEvent.click(within(card).getByRole("button", { name: "Edit task" }));
    expect(within(card).getByText("Plan")).toBeTruthy();

    await userEvent.click(within(card).getByRole("button", { name: "Back to agent" }));
    expect(useAppStore.getState().composerModes.t1).toBe("agent");
    expect(card.getAttribute("data-composer-mode")).toBeNull();
  });
});


describe("Board folder queue for Wait prompts", () => {
  const runningTask: SessionDto = {
    ...task,
    id: "t-run",
    title: "Running task",
    taskDescription: "Running task",
    status: "running",
    startedAt: "2026-09-20T10:06:00.000Z",
  };
  const waitingTask: SessionDto = {
    ...task,
    id: "t-wait",
    title: "Waiting task",
    taskDescription: "Waiting task",
    startedAt: "2026-09-20T10:06:00.000Z",
  };

  // The entry says where the prompt lands before it is sent, and the card that
  // stays in Wait says the words are waiting their turn.
  it("says a Wait prompt will queue and holds it on the card", async () => {
    useAppStore.setState({
      boards: [{ ...board, folderWaitQueue: { "/projects/app": true } }],
      boardSessions: [runningTask, waitingTask],
    });
    const { container } = renderBoard();
    const card = (await screen.findByText("Waiting task")).closest(
      "[data-task-id]",
    ) as HTMLElement;
    fireEvent.contextMenu(card);
    await userEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", { name: "Next prompt" }),
    );

    expect(container.querySelector('[data-prompt-route="queue"]')).toBeTruthy();
    await userEvent.type(
      within(card).getByPlaceholderText("Type the next prompt…"),
      "keep going",
    );
    await userEvent.click(within(card).getByRole("button", { name: "Queue" }));

    await waitFor(() =>
      expect(container.querySelector("[data-queued-prompt]")?.textContent).toContain("keep going"),
    );
    expect(apiMock.prompt).not.toHaveBeenCalled();
    expect(card.closest('[data-column="wait"]')).toBeTruthy();
  });

  // The switch lives beside the folder's task queue, in its menu.
  it("switches the folder's Wait queue on from the folder menu", async () => {
    useAppStore.setState({ boardSessions: [waitingTask] });
    const { container } = renderBoard();
    await screen.findByText("Waiting task");
    const row = container.querySelector('[data-rail-cwd="/projects/app"] button') as HTMLElement;
    fireEvent.contextMenu(row);

    // Both queue switches sit in the flyout the parent row opens.
    const parent = await screen.findByRole("menuitem", { name: "Task queue" });
    await userEvent.click(parent);
    const submenu = await screen.findByRole("menu", { name: "Task queue" });
    const item = within(submenu).getByRole("menuitemcheckbox", {
      name: "Queue replies from Wait",
    });
    expect(item.getAttribute("aria-checked")).toBe("false");
    await userEvent.click(item);

    await waitFor(() =>
      expect(apiMock.setBoardFolderWaitQueue).toHaveBeenCalledWith(
        "b1",
        "/projects/app",
        true,
      ),
    );
    expect(container.querySelector('[data-queue-badge="wait"]')).toBeTruthy();
  });
});

describe("BoardPage task card pane", () => {
  // `?task=<id>` is the door from a task's chat: the board opens that card's
  // pane (stage, env, chats) right away.
  it("opens the task pane from ?task=", async () => {
    render(
      <MemoryRouter initialEntries={["/board/b1?task=t1"]}>
        <I18nProvider>
          <Routes>
            <Route path="/board/:boardId" element={<BoardPage />} />
          </Routes>
        </I18nProvider>
      </MemoryRouter>,
    );

    const dialog = await screen.findByRole("dialog");
    expect(dialog.getAttribute("data-task-id")).toBe("t1");
  });
});

describe("BoardPage group selection", () => {
  /** A lane of the reader's own, to move a selection into. */
  const review: BoardColumnDto = {
    id: "col-review",
    title: "Review",
    color: "",
    kind: "manual",
    anchor: null,
    home: false,
    sortOrder: 4,
    sortMode: "manual",
    acceptsPrompt: true,
    instructions: "",
    keepOnRun: false,
    acceptsNewTasks: false,
  };
  /** A second lane of the reader's, to move a selection into. */
  const later: BoardColumnDto = { ...review, id: "col-later", title: "Later", sortOrder: 5 };
  const second: SessionDto = {
    ...task,
    id: "t2",
    title: "Second task",
    taskDescription: "Second task",
    sortOrder: 1,
    createdAt: "2026-09-20T10:06:00.000Z",
    updatedAt: "2026-09-20T10:06:00.000Z",
    lastMessageAt: "2026-09-20T10:06:00.000Z",
  };
  const third: SessionDto = {
    ...task,
    id: "t3",
    title: "Third task",
    taskDescription: "Third task",
    sortOrder: 2,
    createdAt: "2026-09-20T10:07:00.000Z",
    updatedAt: "2026-09-20T10:07:00.000Z",
    lastMessageAt: "2026-09-20T10:07:00.000Z",
  };
  /** Todo carries no selection box: a pickable card stands in a lane. */
  const inLane = (item: SessionDto, lane = "col-review"): SessionDto => ({
    ...item,
    boardColumnId: lane,
  });
  const boardWithLanes = (sessions: SessionDto[]) => {
    useAppStore.setState({
      boards: [{ ...board, columns: [...defaultBoardColumns(), review, later] }],
      boardSessions: sessions,
    });
  };

  const selectBoth = async () => {
    const boxes = await screen.findAllByRole("checkbox", { name: "Select card" });
    expect(boxes).toHaveLength(2);
    await userEvent.click(boxes[0]!);
    await userEvent.click(boxes[1]!);
  };

  it("leaves the Todo lane without checkboxes or selection", async () => {
    useAppStore.setState({ boardSessions: [task, second] });
    renderBoard();
    const card = await screen.findByText("Fix the login bug");
    expect(screen.queryAllByRole("checkbox", { name: "Select card" })).toHaveLength(0);

    // A Ctrl-click is the card's usual click here: it opens the chat.
    fireEvent.click(card, { ctrlKey: true });
    expect(await screen.findByText("chat opened")).toBeTruthy();
  });

  it("stars every selected card at once from the selection's menu, and Escape drops the selection", async () => {
    boardWithLanes([inLane(task), inLane(second)]);
    renderBoard();
    await selectBoth();

    // A click on a card of the selection toggles it instead of opening the chat.
    await userEvent.click(screen.getByText("Second task"));
    await userEvent.click(screen.getByText("Second task"));

    fireEvent.contextMenu(screen.getByText("Fix the login bug"));
    const menu = await screen.findByRole("menu", { name: "Selected: 2" });
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Add to favorites" }));
    await waitFor(() => {
      expect(apiMock.updateSession).toHaveBeenCalledWith("t1", { favorite: true });
      expect(apiMock.updateSession).toHaveBeenCalledWith("t2", { favorite: true });
    });

    // Escape clears the selection: the next right-click is a card's own menu.
    await userEvent.keyboard("{Escape}");
    fireEvent.contextMenu(screen.getByText("Fix the login bug"));
    const single = await screen.findByRole("menu");
    expect(screen.queryByRole("menu", { name: /^Selected: / })).toBeNull();
    expect(within(single).getByRole("menuitem", { name: "Export chat" })).toBeTruthy();
  });

  it("deletes the selected cards after the confirmation", async () => {
    boardWithLanes([inLane(task), inLane(second)]);
    renderBoard();
    await selectBoth();

    fireEvent.contextMenu(screen.getByText("Fix the login bug"));
    const menu = await screen.findByRole("menu", { name: "Selected: 2" });
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Delete" }));

    const dialog = await screen.findByRole("dialog", { name: "Delete selected tasks?" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(apiMock.deleteSession).toHaveBeenCalledWith("t1");
      expect(apiMock.deleteSession).toHaveBeenCalledWith("t2");
    });
    await waitFor(() => expect(screen.queryByText("Second task")).toBeNull());
  });

  it("hides the card checkboxes when the setting is off, and Ctrl-click still selects", async () => {
    useAppStore.setState({
      settings: { ...DEFAULT_SETTINGS, boardCardCheckboxes: false },
    });
    boardWithLanes([inLane(task), inLane(second)]);
    renderBoard();
    const card = await screen.findByText("Fix the login bug");
    expect(screen.queryAllByRole("checkbox", { name: "Select card" })).toHaveLength(0);

    fireEvent.click(card, { ctrlKey: true });
    fireEvent.contextMenu(card);
    expect(await screen.findByRole("menu", { name: "Selected: 1" })).toBeTruthy();
  });

  it("switches the card checkboxes from the board, and off hides every one of them", async () => {
    useAppStore.setState({
      settings: { ...DEFAULT_SETTINGS, boardCardCheckboxes: false },
    });
    boardWithLanes([inLane(task), inLane(second)]);
    const { container } = renderBoard();
    const card = await screen.findByText("Fix the login bug");
    expect(screen.queryAllByRole("checkbox", { name: "Select card" })).toHaveLength(0);

    const toggle = container.querySelector("[data-select-mode]") as HTMLElement;
    await userEvent.click(toggle);
    // The switch is the setting: the boxes arrive once the save lands.
    await waitFor(() => {
      expect(toggle.getAttribute("aria-pressed")).toBe("true");
      expect(screen.getAllByRole("checkbox", { name: "Select card" })).toHaveLength(2);
    });
    expect(apiMock.updateSettings).toHaveBeenLastCalledWith({ boardCardCheckboxes: true });

    // Picked cards go away with the boxes.
    const boxes = screen.getAllByRole("checkbox", { name: "Select card" });
    await userEvent.click(boxes[0]!);
    await userEvent.click(boxes[1]!);
    fireEvent.contextMenu(card);
    expect(await screen.findByRole("menu", { name: "Selected: 2" })).toBeTruthy();
    await userEvent.keyboard("{Escape}");

    await userEvent.click(toggle);
    await waitFor(() => {
      expect(toggle.getAttribute("aria-pressed")).toBe("false");
      expect(screen.queryAllByRole("checkbox", { name: "Select card" })).toHaveLength(0);
    });
    expect(apiMock.updateSettings).toHaveBeenLastCalledWith({ boardCardCheckboxes: false });
    // The selection went with them: a right-click is a card's own menu.
    fireEvent.contextMenu(card);
    const single = await screen.findByRole("menu");
    expect(within(single).getByRole("menuitem", { name: "Export chat" })).toBeTruthy();
  });

  it("selects every card outside Todo from the selection's menu", async () => {
    boardWithLanes([inLane(task), inLane(second), third]);
    renderBoard();
    // The Todo card (third) carries no box: only the two lane cards do.
    const boxes = await screen.findAllByRole("checkbox", { name: "Select card" });
    expect(boxes).toHaveLength(2);
    await userEvent.click(boxes[0]!);

    fireEvent.contextMenu(screen.getByText("Fix the login bug"));
    const menu = await screen.findByRole("menu", { name: "Selected: 1" });
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Select all (2)" }));
    expect(screen.queryByRole("menu")).toBeNull();

    // Both lane cards are picked now, and the command has nothing left to add.
    fireEvent.contextMenu(screen.getByText("Second task"));
    const all = await screen.findByRole("menu", { name: "Selected: 2" });
    expect(
      within(all).getByRole("menuitem", { name: "Select all (2)" }).hasAttribute("disabled"),
    ).toBe(true);

    // A Todo card stays a plain card: its right-click is its own menu.
    await userEvent.keyboard("{Escape}");
    fireEvent.contextMenu(screen.getByText("Third task"));
    const single = await screen.findByRole("menu");
    expect(within(single).getByRole("menuitem", { name: "Export chat" })).toBeTruthy();
    expect(screen.queryByRole("menu", { name: /^Selected: / })).toBeNull();
  });

  it("right-click on a selected card offers only the selection's commands", async () => {
    boardWithLanes([inLane(task), inLane(second)]);
    renderBoard();
    await selectBoth();

    fireEvent.contextMenu(screen.getByText("Fix the login bug"));
    const menu = await screen.findByRole("menu", { name: "Selected: 2" });
    // Only what several cards take at once — no single-card rows.
    expect(within(menu).queryByRole("menuitem", { name: "Export chat" })).toBeNull();
    expect(within(menu).queryByRole("menuitem", { name: "Share" })).toBeNull();
    expect(within(menu).getByRole("menuitem", { name: "Add to favorites" })).toBeTruthy();
    // A stage home that would not take these cards stays shut.
    expect(
      within(menu).getByRole("menuitem", { name: "In Progress" }).hasAttribute("disabled"),
    ).toBe(true);

    await userEvent.click(within(menu).getByRole("menuitem", { name: "Later" }));
    await waitFor(() => {
      expect(apiMock.updateSession).toHaveBeenCalledWith("t1", { boardColumnId: "col-later" });
      expect(apiMock.updateSession).toHaveBeenCalledWith("t2", { boardColumnId: "col-later" });
    });
    expect(screen.queryByRole("menu")).toBeNull();
    await waitFor(() =>
      expect(
        document.querySelectorAll('[data-column="col-later"] [data-task-id]'),
      ).toHaveLength(2),
    );
    // The selection is spent on the move: a right-click is a card's own again.
    fireEvent.contextMenu(screen.getByText("Fix the login bug"));
    const single = await screen.findByRole("menu");
    expect(within(single).getByRole("menuitem", { name: "Export chat" })).toBeTruthy();
  });

  it("right-click on a card outside the selection keeps the card's own menu", async () => {
    boardWithLanes([inLane(task), inLane(second)]);
    renderBoard();
    const boxes = await screen.findAllByRole("checkbox", { name: "Select card" });
    await userEvent.click(boxes[0]!);

    fireEvent.contextMenu(screen.getByText("Second task"));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: "Export chat" })).toBeTruthy();
    expect(within(menu).queryByRole("menuitem", { name: "Review" })).toBeNull();
    expect(within(menu).queryByRole("menuitem", { name: /Select all/ })).toBeNull();
    expect(screen.queryByRole("menu", { name: "Selected: 1" })).toBeNull();
  });
});
