// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BrowserRouter } from "react-router-dom";
import { DEFAULT_SETTINGS, type BoardDto, type SessionDto } from "@acpio/shared";
import { useAppStore } from "../lib/store";
import { I18nProvider } from "../lib/i18n";
import { AppShell } from "./AppShell";
import styles from "./AppShell.module.css";

vi.mock("../lib/api", () => ({
  api: {
    mcpStatus: async () => ({}),
    getSession: () => new Promise<never>(() => {}),
    // What the settings PUT answers: the shell writes the editor's switch.
    updateSettings: async (patch: Record<string, unknown>) => ({ ...DEFAULT_SETTINGS, ...patch }),
  },
}));
// The shell picks a page from the path; which page it picked is the whole
// point here, and the pages themselves bring terminals and networks with them.
vi.mock("../pages/ChatPage", () => ({ ChatPage: () => <div data-testid="chat-page" /> }));
vi.mock("../pages/BoardPage", () => ({ BoardPage: () => <div data-testid="board-page" /> }));
vi.mock("../pages/SettingsPage", () => ({
  SettingsPage: () => <div data-testid="settings-page" />,
}));
vi.mock("../pages/TasksPage", () => ({ TasksPage: () => <div data-testid="tasks-page" /> }));
// The code pane is asked which folder it was given: one instance per folder is
// the point, and the real page brings editors and language servers with it.
// The real page draws the chat toggle in its status bar when the shell hands it
// a handler — the only way out of a pane that has the whole window.
vi.mock("../pages/EditorPage", () => ({
  EditorPage: ({
    root,
    chatHidden,
    onToggleChat,
  }: {
    root?: string;
    chatHidden?: boolean;
    onToggleChat?: () => void;
  }) => (
    <div data-testid="editor-page" data-root={root ?? ""}>
      {onToggleChat ? (
        <button
          type="button"
          aria-label={chatHidden ? "Показать чат" : "Скрыть чат"}
          onClick={onToggleChat}
        />
      ) : null}
    </div>
  ),
}));

// jsdom has no matchMedia, and modules the shell imports read it in their own
// bodies — so it is in place before those imports run, not after them.
vi.hoisted(() => {
  if (typeof window !== "undefined" && !window.matchMedia) {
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
});

function session(id: string, boardId: string | null): SessionDto {
  return {
    id,
    title: id,
    provider: "omp",
    cwd: "E:/proj",
    mode: "agent",
    status: "idle",
    acpSessionId: null,
    themeId: null,
    sortOrder: 0,
    pinned: false,
    archived: false,
    boardId,
    taskDescription: null,
    startedAt: null,
    doneAt: null,
    mcpDisabledIds: [],
    createdAt: "2026-09-20T10:00:00.000Z",
    updatedAt: "2026-09-20T10:00:00.000Z",
    lastMessageAt: "2026-09-20T10:00:00.000Z",
  };
}

const board: BoardDto = {
  id: "b1",
  name: "Delivery",
  folders: ["E:/proj"],
  sortOrder: 0,
  createdAt: "2026-09-20T10:00:00.000Z",
};

/** A plain chat, and a task's chat — the one that belongs to the board. */
const chat = session("s1", null);
const task = session("s2", board.id);

function seed(active: SessionDto) {
  useAppStore.setState({
    settings: { ...DEFAULT_SETTINGS, locale: "ru" as const },
    sessions: [chat, task],
    boards: [board],
    boardSessions: [],
    knownFolders: ["E:/proj"],
    activeSessionId: active.id,
    activeSession: { ...active, messages: [] },
    sessionLoading: false,
    chatPaneIds: [active.id],
    focusedPaneIndex: 0,
    unseenFinishedTurns: {},
    bgJobs: [],
    adapters: [],
    adaptersLoaded: true,
    agentAvailability: {},
    sidebarOpen: true,
  });
}

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState({}, "", "/");
  seed(chat);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useAppStore.setState({ editorRootChoice: null, openEditors: [] });
});

function renderShell(path: string) {
  // The shell reads the address bar itself (`useBrowserLocation`), so the
  // starting page is set there — as a reload of that URL would set it.
  window.history.replaceState({}, "", path);
  const { container } = render(
    <BrowserRouter>
      <I18nProvider>
        <AppShell />
      </I18nProvider>
    </BrowserRouter>,
  );
  // The header's brand chip: the app's name and version, beside the update
  // chip — the very button the report presses.
  const brand = container.querySelector<HTMLButtonElement>(
    `.${styles.headerBrandSlot} button.${styles.brandGo}`,
  );
  if (!brand) throw new Error("the header carries no brand chip");
  return brand;
}

describe("the brand chip's way home", () => {
  // The board holds the screen and the tree marks it as the open one, so the
  // chip must leave the reader there — not drop them into the chat that
  // happened to be open before.
  it("keeps the open board open", async () => {
    const brand = renderShell("/board/b1");
    // The board is a chunk of its own now, so the first frame is the shell.
    expect(await screen.findByTestId("board-page")).toBeTruthy();

    await userEvent.click(brand);

    expect(window.location.pathname).toBe("/board/b1");
    expect(screen.queryByTestId("chat-page")).toBeNull();
    expect(screen.getByTestId("board-page")).toBeTruthy();
    // The press goes nowhere, so the hint names the page rather than a trip.
    expect(brand.getAttribute("title")).toBe("Delivery");
  });

  // A task's chat is opened from the board, and the tree keeps the board lit
  // while the task is read: the same press leads back to it.
  it("returns to the board the open chat belongs to", async () => {
    seed(task);
    const brand = renderShell("/chat");
    expect(screen.getByTestId("chat-page")).toBeTruthy();
    expect(brand.getAttribute("title")).toBe("Назад к доске «Delivery»");

    await userEvent.click(brand);

    expect(window.location.pathname).toBe("/board/b1");
    expect(screen.getByTestId("board-page")).toBeTruthy();
  });

  // A chat's detail lands a moment after the press, and the previous one sits
  // under the skeleton until then: the header still names the chat being
  // opened, not the one the reader left.
  it("names the chat being opened while its thread loads", () => {
    useAppStore.setState({ activeSessionId: task.id, sessionLoading: true });
    window.history.replaceState({}, "", "/chat");
    const { container } = render(
      <BrowserRouter>
        <I18nProvider>
          <AppShell />
        </I18nProvider>
      </BrowserRouter>,
    );

    expect(container.querySelector(`.${styles.headerChatTitle}`)?.textContent).toBe(task.title);
  });

  // Two panes on different folders: the folder you leave keeps its code pane —
  // tab, buffers and all — and only the focused one is on screen.
  it("keeps one editor per folder and shows the focused pane's", async () => {
    const other = { ...chat, id: "s3", cwd: "E:/other" };
    useAppStore.setState({
      settings: { ...DEFAULT_SETTINGS, locale: "ru" as const, editorSplit: "right" as const },
      sessions: [chat, other],
      chatPaneIds: [chat.id, other.id],
      focusedPaneIndex: 0,
    });
    window.history.replaceState(null, "", "/chat");
    const { container } = render(
      <BrowserRouter>
        <I18nProvider>
          <AppShell />
        </I18nProvider>
      </BrowserRouter>,
    );
    const slots = () => Array.from(container.querySelectorAll<HTMLElement>(`.${styles.editorSlot}`));
    // The editor is its own chunk: it arrives after the shell's first frame.
    await waitFor(() => {
      expect(
        slots().map((slot) => slot.querySelector<HTMLElement>("[data-testid=editor-page]")?.dataset.root),
      ).toEqual(["E:/proj"]);
    });

    act(() => useAppStore.setState({ focusedPaneIndex: 1 }));

    expect(slots()).toHaveLength(2);
    const shown = slots().filter((slot) => !slot.hidden);
    expect(shown).toHaveLength(1);
    expect(shown[0].querySelector<HTMLElement>("[data-testid=editor-page]")?.dataset.root).toBe("E:/other");
  });

  it("shows an explicitly opened env folder instead of the chat's workspace root", async () => {
    const envRoot = "E:/proj/workspaces/proj@abc123";
    useAppStore.setState({
      settings: { ...DEFAULT_SETTINGS, locale: "ru" as const, editorSplit: "right" as const },
      editorRootChoice: { root: envRoot, chatId: chat.id },
      openEditors: [],
    });
    window.history.replaceState(null, "", "/chat");
    const { container } = render(
      <BrowserRouter>
        <I18nProvider>
          <AppShell />
        </I18nProvider>
      </BrowserRouter>,
    );
    await waitFor(() => {
      expect(
        container.querySelector<HTMLElement>("[data-testid=editor-page]")?.dataset.root,
      ).toBe(envRoot);
    });
  });

  // No board is lit: the chip is still the way to the chat.
  it("opens the chat when no board is lit", async () => {
    const brand = renderShell("/tasks");
    expect(brand.getAttribute("title")).toBe("Открыть чат");

    await userEvent.click(brand);

    expect(window.location.pathname).toBe("/chat");
    expect(screen.getByTestId("chat-page")).toBeTruthy();
  });
});

describe("the phone header's toolbar drawer", () => {
  // The icon cluster collapses behind the ⋯ button on a phone; its actions
  // live in the drawer, and Settings leaves it for the settings page.
  it("opens from the ⋯ button and reaches settings", async () => {
    renderShell("/chat");
    await userEvent.click(screen.getByRole("button", { name: "Ещё" }));
    const drawer = screen.getByRole("dialog", { name: "Панель инструментов" });

    await userEvent.click(within(drawer).getByRole("button", { name: "Настройки" }));

    await waitFor(() => expect(window.location.pathname).toBe("/settings"));
    expect(screen.queryByRole("dialog", { name: "Панель инструментов" })).toBeNull();
  });

  it("closes on Escape and keeps the page", async () => {
    renderShell("/chat");
    await userEvent.click(screen.getByRole("button", { name: "Ещё" }));
    expect(screen.getByRole("dialog", { name: "Панель инструментов" })).toBeTruthy();

    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("dialog", { name: "Панель инструментов" })).toBeNull();
    expect(window.location.pathname).toBe("/chat");
  });
});

describe("a child chat's way back", () => {
  // The chat a task's orchestrator spawned is not a dead end: its parent stands
  // in the header as a crumb, and a press returns there — no trip to the board.
  it("leads from a child chat back to its parent chat", async () => {
    const child: SessionDto = {
      ...chat,
      id: "s3",
      title: "init env",
      parentSessionId: task.id,
      taskId: task.id,
      tasks: [{ id: task.id, title: task.title, boardId: board.id }],
    };
    seed(child);
    useAppStore.setState({ sessions: [chat, task, child] });

    renderShell("/chat");
    const back = await screen.findByRole("button", { name: "◆ Оркестратор" });
    await userEvent.click(back);

    await waitFor(() => expect(useAppStore.getState().activeSessionId).toBe(task.id));
  });
});

/** jsdom measures every element as 0px: the column the panes share is faked. */
function stubRoom(px: number) {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get: () => px,
  });
}

describe("the code pane's stretch", () => {
  afterEach(() => {
    delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
  });

  function renderSplit() {
    useAppStore.setState({
      settings: { ...DEFAULT_SETTINGS, locale: "ru" as const, editorSplit: "right" as const },
    });
    // The pane was stretched wide on a big screen and kept its width.
    localStorage.setItem("acpio.editorWidth.v1", "900");
    window.history.replaceState({}, "", "/chat");
    const { container } = render(
      <BrowserRouter>
        <I18nProvider>
          <AppShell />
        </I18nProvider>
      </BrowserRouter>,
    );
    const panes = container.querySelectorAll<HTMLElement>(`.${styles.splitPane}`);
    return { chatPane: panes[0], editorPane: panes[1], container };
  }

  // 1000px beside the tree: the chat keeps its 420px and the pane gets the rest
  // of the column — the stored 900px never squeezes it to a sliver.
  it("stops at the width the chat still reads at", () => {
    stubRoom(1000);
    const { chatPane, editorPane } = renderSplit();

    expect(chatPane.hidden).toBe(false);
    expect(editorPane.style.flex).toBe("0 0 575px");
  });

  // Under the two minimums there is no room for a chat beside the pane: the
  // pane takes the whole window instead of leaving the chat unusable.
  it("takes the whole window when the chat no longer fits", () => {
    stubRoom(700);
    const { chatPane, editorPane, container } = renderSplit();

    expect(chatPane.hidden).toBe(true);
    expect(editorPane.style.flex).toBe("");
    expect(container.querySelector(`.${styles.editorSplitter}`)).toBeNull();
  });

  // The pane holds the whole window, so the chat it stands in for is out of
  // reach: the toggle has to close the pane — on a phone there is no other way
  // out of an editor the desktop left open.
  it("closes the pane that has the whole window and gives the chat back", async () => {
    stubRoom(700);
    const { chatPane } = renderSplit();

    await userEvent.click(await screen.findByRole("button", { name: "Показать чат" }));

    await waitFor(() => expect(useAppStore.getState().settings.editorSplit).toBe("off"));
    expect(chatPane.hidden).toBe(false);
  });
});

// The chip's bubble hangs over the page below the header, where the page's own
// sticky heads live: inside the header it shared the header's stacking context
// (200) and the Settings head — same 200, later in the document — painted its
// Save button and rows straight across the bubble.
describe("the agent chip's bubble", () => {
  it("is mounted on the body, outside the header's stacking context", async () => {
    useAppStore.setState({
      adapters: [
        {
          id: "omp",
          label: "OMP",
          enabled: true,
          commandField: "ompCommand",
          argsField: "ompArgs",
          defaultCommand: "omp",
          defaultArgs: [],
        } as never,
      ],
      agentAvailability: { omp: true },
      agentProbing: {},
    });
    renderShell("/chat");

    const chip = screen.getByRole("button", { name: /харнесс|harness/i });
    await userEvent.hover(chip);
    const tip = await screen.findByRole("tooltip");

    expect(tip.parentElement).toBe(document.body);
    expect(tip.closest("header")).toBeNull();
  });
});
