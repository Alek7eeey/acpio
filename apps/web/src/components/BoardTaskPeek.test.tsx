// @vitest-environment jsdom
// A stage agent's report link in chat opens the report in the viewer with a
// feedback journal; the card's approval bar shows the same journal's threads.

import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { FeedbackActionDto, FeedbackJournalDto, TaskDetailDto } from "@acpio/shared";
import { I18nProvider } from "../lib/i18n";
import { BoardTaskPeek } from "./BoardTaskPeek";

let journal: FeedbackJournalDto = {
  file: "reports/analysis.md",
  journalPath: "reports/analysis.feedback.md",
  round: 1,
  threads: [],
};

const { getTask, getTaskFeedback, taskFeedback, prompt } = vi.hoisted(() => ({
  getTask: vi.fn(),
  getTaskFeedback: vi.fn(),
  taskFeedback: vi.fn(),
  prompt: vi.fn(async () => ({ ok: true })),
}));
vi.mock("../lib/api", () => ({ api: { getTask, getTaskFeedback, taskFeedback, prompt } }));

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

function answerReport(text = "# Отчёт\n\nПервая строка отчёта\n") {
  return vi.fn(async () => ({
    ok: true,
    statusText: "OK",
    arrayBuffer: async () => new TextEncoder().encode(text).buffer,
  }));
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  getTask.mockReset();
  getTaskFeedback.mockReset();
  taskFeedback.mockReset();
  prompt.mockClear();
});

function view(initialReportPath?: string) {
  return (
    <MemoryRouter>
      <I18nProvider>
        <BoardTaskPeek
          taskId="t1"
          initialReportPath={initialReportPath}
          onInitialReportOpened={() => {}}
          onOpen={() => {}}
          onClose={() => {}}
        />
      </I18nProvider>
    </MemoryRouter>
  );
}

describe("a report link opened from the chat", () => {
  it("opens the viewer and turns remarking on only with the toggle", async () => {
    journal = emptyJournal();
    getTask.mockResolvedValue(detail);
    getTaskFeedback.mockImplementation(async () => journal);
    taskFeedback.mockImplementation(applyMockAction);
    const fetchMock = answerReport();
    vi.stubGlobal("fetch", fetchMock);

    render(view("reports/analysis.md"));

    await screen.findByRole("dialog", { name: "File viewer" });
    await screen.findByText("Первая строка отчёта");

    // The reader is off by default: a click on the text selects nothing.
    fireEvent.mouseUp(screen.getByText("Первая строка отчёта"));
    expect(screen.queryByRole("dialog", { name: "Comment" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Remarks/ }));
    fireEvent.mouseUp(screen.getByText("Первая строка отчёта"));
    const composer = await screen.findByRole("dialog", { name: "Comment" });
    fireEvent.change(within(composer).getByRole("textbox"), { target: { value: "Уточни цифры" } });
    fireEvent.click(within(composer).getByRole("button", { name: "Add" }));

    await waitFor(() =>
      expect(taskFeedback).toHaveBeenCalledWith(
        "t1",
        "reports/analysis.md",
        expect.objectContaining({
          action: "add",
          text: "Уточни цифры",
          quote: "Первая строка отчёта",
        }),
      ),
    );
    await waitFor(() =>
      expect(document.querySelector("mark[data-plan-note]")?.textContent).toBe(
        "Первая строка отчёта",
      ),
    );
    expect(screen.getAllByText("Уточни цифры").length).toBeGreaterThan(0);
  });

  it("restores general and inline remarks from the journal after reopening", async () => {
    journal = {
      file: "reports/analysis.md",
      journalPath: "reports/analysis.feedback.md",
      round: 1,
      threads: [
        {
          id: "r1",
          resolved: false,
          quote: null,
          anchor: null,
          messages: [{ role: "human", round: 1, text: "Общее замечание" }],
        },
        {
          id: "r2",
          resolved: false,
          quote: "Первая строка отчёта",
          anchor: {
            quote: "Первая строка отчёта",
            prefix: "Отчёт",
            suffix: "",
            section: "Отчёт",
            rev: "test",
            start: 0,
            end: 20,
            detached: false,
          },
          messages: [{ role: "human", round: 1, text: "Уточни цифры" }],
        },
      ],
    };
    getTask.mockResolvedValue(detail);
    getTaskFeedback.mockImplementation(async () => journal);
    taskFeedback.mockImplementation(applyMockAction);
    vi.stubGlobal("fetch", answerReport());

    render(view("reports/analysis.md"));

    await screen.findByRole("dialog", { name: "File viewer" });
    await screen.findByText("Первая строка отчёта");
    // The general thread lives in the approval bar below the viewer.
    expect(await screen.findByText("Общее замечание")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Remarks/ }));
    await waitFor(() =>
      expect(document.querySelector("mark[data-plan-note]")?.textContent).toBe(
        "Первая строка отчёта",
      ),
    );
    expect(screen.getAllByText("Уточни цифры").length).toBeGreaterThan(0);
  });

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
});
