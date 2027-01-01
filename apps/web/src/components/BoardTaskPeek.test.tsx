// @vitest-environment jsdom
// The task card pane: the orchestrator row and its handover, the tasks it
// leads, and the folder the card opens in the editor.

import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { DEFAULT_SETTINGS } from "@acpio/shared";
import { useAppStore } from "../lib/store";
import type { TaskDetailDto } from "@acpio/shared";
import { I18nProvider } from "../lib/i18n";
import { BoardTaskPeek } from "./BoardTaskPeek";

const { getTask, newTaskOrchestrator } = vi.hoisted(() => ({
  getTask: vi.fn(),
  newTaskOrchestrator: vi.fn(),
}));
vi.mock("../lib/api", () => ({
  api: { getTask, newTaskOrchestrator },
}));

const detail = {
  task: {
    id: "t1",
    boardId: "b1",
    cwd: "/w",
    title: "Задача",
    description: "",
    leadSessionId: "c1",
    nodeId: "dev",
    externalRef: null,
    state: "open",
    createdAt: "2026-10-12T10:00:00.000Z",
  },
  chats: [
    {
      id: "c1",
      title: "Оркестратор",
      status: "idle",
      cwd: "/w",
      provider: "builtin",
      createdAt: "2026-10-12T10:00:00.000Z",
      updatedAt: "2026-10-12T10:00:00.000Z",
    },
  ],
  flow: {
    cwd: "/w",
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
    createdAt: "2026-10-12T10:00:00.000Z",
  },
  stage: { id: "dev", title: "Development" },
  context: [{ path: "reports/analysis.md", size: 40, link: false }],
  env: null,
  ports: [],
  events: [],
} as unknown as TaskDetailDto;

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  useAppStore.setState({ editorRootChoice: null, openEditors: [] });
  getTask.mockReset();
  newTaskOrchestrator.mockReset();
});

function view() {
  return (
    <MemoryRouter>
      <I18nProvider>
        <BoardTaskPeek taskId="t1" onOpen={() => {}} onClose={() => {}} />
      </I18nProvider>
    </MemoryRouter>
  );
}

describe("the card pane", () => {
  it("opens the task's env folder in the editor from the card", async () => {
    getTask.mockResolvedValue({
      ...detail,
      env: {
        id: "abc123",
        cwd: "/w",
        path: "/w/workspaces/proj@abc123",
        state: "used",
        taskId: "t1",
      },
    } as unknown as TaskDetailDto);
    useAppStore.setState({
      settings: { ...DEFAULT_SETTINGS, editorSplit: "left" },
      editorRootChoice: null,
      openEditors: [],
      activeSessionId: null,
      activeSession: null,
      sessions: [],
      chatPaneIds: [null],
      focusedPaneIndex: 0,
    });
    render(
      <MemoryRouter initialEntries={["/board/b1"]}>
        <I18nProvider>
          <Routes>
            <Route
              path="/board/:id"
              element={<BoardTaskPeek taskId="t1" onOpen={() => {}} onClose={() => {}} />}
            />
            <Route path="/chat" element={<div>chat page</div>} />
          </Routes>
        </I18nProvider>
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole("button", { name: /^(Editor|Редактор)$/ }));
    await waitFor(() =>
      expect(useAppStore.getState().editorRootChoice).toEqual({
        root: "/w/workspaces/proj@abc123",
        chatId: null,
      }),
    );
    expect(useAppStore.getState().openEditors.some((pane) => pane.root === "/w/workspaces/proj@abc123")).toBe(
      true,
    );
    expect(await screen.findByText("chat page")).toBeTruthy();
  });

  it("lists the orchestrator's tasks and switches the card to another one", async () => {
    getTask.mockResolvedValue({
      ...detail,
      orchestratorTasks: [
        { id: "t1", title: "Первая", state: "open", stage: { id: "dev", title: "Разработка" } },
        { id: "t2", title: "Вторая", state: "open", stage: { id: "ana", title: "Аналитика" } },
        { id: "t3", title: "Готовая", state: "closed", stage: null },
      ],
    } as unknown as TaskDetailDto);
    const select = vi.fn();
    render(
      <MemoryRouter>
        <I18nProvider>
          <BoardTaskPeek
            taskId="t1"
            onSelectTask={select}
            onOpen={() => {}}
            onClose={() => {}}
          />
        </I18nProvider>
      </MemoryRouter>,
    );

    const tasksHeading = await screen.findByText("Orchestrator tasks");
    const stageChip = screen.getByRole("button", { name: "Development" });
    expect(
      tasksHeading.compareDocumentPosition(stageChip) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const first = screen.getByRole("button", { name: /Первая/ });
    const second = screen.getByRole("button", { name: /Вторая/ });
    const done = screen.getByRole("button", { name: /Готовая/ });
    expect(first.getAttribute("aria-current")).toBe("true");
    expect(second.getAttribute("aria-current")).toBeNull();
    expect(done.textContent).toContain("closed");
    fireEvent.click(first);
    expect(select).not.toHaveBeenCalled();
    fireEvent.click(second);
    expect(select).toHaveBeenCalledWith("t2");
  });

  it("gives the task a fresh orchestrator chat and opens it", async () => {
    getTask.mockResolvedValue(detail);
    newTaskOrchestrator.mockResolvedValue({
      session: { id: "c9", title: "Задача", provider: "builtin", cwd: "/w", mode: "agent", status: "idle" },
      task: detail.task,
    });
    const select = vi.fn(async () => {});
    const refresh = vi.fn(async () => {});
    const { selectSession, refreshSessions } = useAppStore.getState();
    useAppStore.setState({ selectSession: select, refreshSessions: refresh });
    const onClose = vi.fn();
    const onChanged = vi.fn();
    try {
      render(
        <MemoryRouter>
          <I18nProvider>
            <BoardTaskPeek taskId="t1" onOpen={() => {}} onClose={onClose} onTaskChanged={onChanged} />
          </I18nProvider>
        </MemoryRouter>,
      );
      fireEvent.click(await screen.findByRole("button", { name: "Replace orchestrator" }));
      await waitFor(() => expect(select).toHaveBeenCalledWith("c9"));
      expect(newTaskOrchestrator).toHaveBeenCalledWith("t1");
      expect(refresh).toHaveBeenCalled();
      expect(onChanged).toHaveBeenCalled();
      expect(onClose).toHaveBeenCalled();
    } finally {
      useAppStore.setState({ selectSession, refreshSessions });
    }
  });

  it("shows a chat finished by a handover as done", async () => {
    getTask.mockResolvedValue({
      ...detail,
      task: { ...detail.task, leadSessionId: "c2" },
      chats: [
        { ...detail.chats[0], doneAt: "2026-10-12T11:00:00.000Z" },
        { ...detail.chats[0], id: "c2", title: "Новый оркестратор" },
      ],
    });
    render(view());
    // The retired chat sits off the flow and reads done, the new lead idle.
    expect(await screen.findByText("done")).toBeTruthy();
    expect(screen.getByText("Оркестратор")).toBeTruthy();
    expect(screen.getByText("idle")).toBeTruthy();
  });
});
