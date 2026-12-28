// @vitest-environment jsdom
// A stage agent's report link in chat opens the report in the viewer with a
// feedback journal; the card's approval bar shows the same journal's threads.

import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { DEFAULT_SETTINGS } from "@acpio/shared";
import { useAppStore } from "../lib/store";
import type { FeedbackActionDto, FeedbackJournalDto, TaskDetailDto } from "@acpio/shared";
import { I18nProvider } from "../lib/i18n";
import { BoardTaskPeek } from "./BoardTaskPeek";

let journal: FeedbackJournalDto = {
  file: "reports/analysis.md",
  journalPath: "reports/analysis.feedback.md",
  round: 1,
  threads: [],
};

const { getTask, getTaskFeedback, taskFeedback, prompt, newTaskOrchestrator } = vi.hoisted(() => ({
  getTask: vi.fn(),
  getTaskFeedback: vi.fn(),
  taskFeedback: vi.fn(),
  prompt: vi.fn(async () => ({ ok: true })),
  newTaskOrchestrator: vi.fn(),
}));
vi.mock("../lib/api", () => ({
  api: { getTask, getTaskFeedback, taskFeedback, prompt, newTaskOrchestrator },
}));

function emptyJournal(): FeedbackJournalDto {
  return {
    file: "reports/analysis.md",
    journalPath: "reports/analysis.feedback.md",
    round: 1,
    threads: [],
  };
}

function applyMockAction(_id: string, _path: string | null | undefined, action: FeedbackActionDto) {
  if (action.action === "add") {
    const quote = action.quote?.trim() ?? "";
    const id = `r${journal.threads.length + 1}`;
    journal = {
      ...journal,
      threads: [
        ...journal.threads,
        {
          id,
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
  } else if (action.action === "reply") {
    journal = {
      ...journal,
      threads: journal.threads.map((thread) =>
        thread.id === action.threadId
          ? {
              ...thread,
              resolved: false,
              messages: [
                ...thread.messages,
                { role: "human" as const, round: journal.round, text: action.text },
              ],
            }
          : thread,
      ),
    };
  } else if (action.action === "resolve") {
    journal = {
      ...journal,
      threads: journal.threads.map((thread) =>
        thread.id === action.threadId ? { ...thread, resolved: true } : thread,
      ),
    };
  } else if (action.action === "reopen") {
    journal = {
      ...journal,
      threads: journal.threads.map((thread) =>
        thread.id === action.threadId
          ? {
              ...thread,
              resolved: false,
              messages: [
                ...thread.messages,
                {
                  role: "human" as const,
                  round: journal.round,
                  text: action.text?.trim() || "Вернуть в работу",
                },
              ],
            }
          : thread,
      ),
    };
  } else if (action.action === "next_round") {
    journal = { ...journal, round: journal.round + 1 };
  }
  return Promise.resolve(journal);
}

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
  getTaskFeedback.mockReset();
  taskFeedback.mockReset();
  newTaskOrchestrator.mockReset();
  prompt.mockClear();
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
  it("writes a general remark into the journal as it is typed and sends a new round", async () => {
    journal = emptyJournal();
    getTask.mockResolvedValue(detail);
    getTaskFeedback.mockImplementation(async () => journal);
    taskFeedback.mockImplementation(applyMockAction);

    render(view());

    const box = await screen.findByLabelText("Remark on the report");
    fireEvent.change(box, { target: { value: "Общее замечание" } });
    await waitFor(() =>
      expect(taskFeedback).toHaveBeenCalledWith(
        "t1",
        "reports/analysis.md",
        expect.objectContaining({ action: "add", text: "Общее замечание" }),
      ),
    );
    await waitFor(() => expect(screen.getByText("Общее замечание")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "Rework" }));
    await waitFor(() => expect(prompt).toHaveBeenCalled());
    const [chatId, note, opts] = prompt.mock.calls[0] as unknown as [string, string, unknown];
    expect(chatId).toBe("c1");
    expect(note).toContain("reports/analysis.feedback.md");
    expect(note).toContain("круг 2");
    expect(opts).toEqual({ delivery: "queue" });
    expect(taskFeedback).toHaveBeenCalledWith("t1", "reports/analysis.md", {
      action: "next_round",
    });
    await waitFor(() =>
      expect((screen.getByLabelText("Remark on the report") as HTMLTextAreaElement).value).toBe(""),
    );
  });

  it("opens the task's env folder in the editor from the card", async () => {
    journal = emptyJournal();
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
    journal = emptyJournal();
    getTaskFeedback.mockImplementation(async () => journal);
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
    journal = emptyJournal();
    getTask.mockResolvedValue(detail);
    getTaskFeedback.mockImplementation(async () => journal);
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
    journal = emptyJournal();
    getTask.mockResolvedValue({
      ...detail,
      task: { ...detail.task, leadSessionId: "c2" },
      chats: [
        { ...detail.chats[0], doneAt: "2026-10-12T11:00:00.000Z" },
        { ...detail.chats[0], id: "c2", title: "Новый оркестратор" },
      ],
    });
    getTaskFeedback.mockImplementation(async () => journal);
    render(view());
    // The retired chat sits off the flow and reads done, the new lead idle.
    expect(await screen.findByText("done")).toBeTruthy();
    expect(screen.getByText("Оркестратор")).toBeTruthy();
    expect(screen.getByText("idle")).toBeTruthy();
  });
});
