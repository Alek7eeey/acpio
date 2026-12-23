// @vitest-environment jsdom
// A stage agent's report link in chat: clicking it opens that report in the
// viewer with the inline-remark layer active for the stage's human gate.

import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { TaskDetailDto } from "@acpio/shared";
import { I18nProvider } from "../lib/i18n";
import { BoardTaskPeek } from "./BoardTaskPeek";

const { getTask, saveTaskFeedback, clearTaskFeedback } = vi.hoisted(() => ({
  getTask: vi.fn(),
  saveTaskFeedback: vi.fn(async () => ({ ok: true, path: "reports/analysis.feedback.md" })),
  clearTaskFeedback: vi.fn(async () => ({ ok: true, path: "reports/analysis.feedback.md" })),
}));
vi.mock("../lib/api", () => ({ api: { getTask, saveTaskFeedback, clearTaskFeedback } }));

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
    createdAt: "2026-10-12T10:00:00.000Z",
  },
  chats: [],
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
  getTask.mockReset();
  saveTaskFeedback.mockClear();
  clearTaskFeedback.mockClear();
});

describe("a report link opened from the chat", () => {
  it("shows the report in the viewer with remarks available for the stage", async () => {
    getTask.mockResolvedValue(detail);
    const fetchMock = vi.fn(async () => ({
      ok: true,
      statusText: "OK",
      arrayBuffer: async () =>
        new TextEncoder().encode("# Отчёт\n\nПервая строка отчёта\n").buffer,
    }));
    vi.stubGlobal("fetch", fetchMock);
    const opened = vi.fn();

    render(
      <MemoryRouter>
        <I18nProvider>
          <BoardTaskPeek
            taskId="t1"
            initialReportPath="reports/analysis.md"
            onInitialReportOpened={opened}
            onOpen={() => {}}
            onClose={() => {}}
          />
        </I18nProvider>
      </MemoryRouter>,
    );

    const viewer = await screen.findByRole("dialog", { name: "File viewer" });
    await screen.findByText("Первая строка отчёта");
    expect(opened).toHaveBeenCalledTimes(1);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain(
      "/api/tasks/t1/context-file?path=reports%2Fanalysis.md",
    );

    fireEvent.mouseUp(screen.getByText("Первая строка отчёта"));
    await screen.findByRole("dialog", { name: "Comment" });
    expect(viewer).toBeTruthy();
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

  it("brings inline remarks and approval text back when the card is reopened", async () => {
    getTask.mockResolvedValue(detail);
    const fetchMock = vi.fn(async () => ({
      ok: true,
      statusText: "OK",
      arrayBuffer: async () =>
        new TextEncoder().encode("# Отчёт\n\nПервая строка отчёта\n").buffer,
    }));
    vi.stubGlobal("fetch", fetchMock);
    const view = () => (
      <MemoryRouter>
        <I18nProvider>
          <BoardTaskPeek
            taskId="t1"
            initialReportPath="reports/analysis.md"
            onInitialReportOpened={() => {}}
            onOpen={() => {}}
            onClose={() => {}}
          />
        </I18nProvider>
      </MemoryRouter>
    );
    const first = render(view());
    const viewer = await screen.findByRole("dialog", { name: "File viewer" });
    await screen.findByText("Первая строка отчёта");
    fireEvent.mouseUp(screen.getByText("Первая строка отчёта"));
    const composer = await screen.findByRole("dialog", { name: "Comment" });
    fireEvent.change(within(composer).getByRole("textbox"), {
      target: { value: "Уточни цифры" },
    });
    fireEvent.click(within(composer).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(within(viewer).getByDisplayValue("Уточни цифры")).toBeTruthy());

    fireEvent.change(screen.getByLabelText("Remarks on the report"), {
      target: { value: "Общее замечание" },
    });
    await waitFor(() => {
      const raw = localStorage.getItem("acpio.taskDraft.v1:t1") ?? "";
      expect(raw).toContain("Уточни цифры");
      expect(raw).toContain("Общее замечание");
    });
    // The draft is written to the stage's `.feedback.md` as soon as it exists,
    // not only when Rework is pressed.
    await waitFor(() =>
      expect(saveTaskFeedback).toHaveBeenLastCalledWith(
        "t1",
        "- «Первая строка отчёта»: Уточни цифры\n- Общее замечание",
      ),
    );

    first.unmount();
    render(view());
    await screen.findByRole("dialog", { name: "File viewer" });
    await waitFor(() => expect(screen.getByDisplayValue("Уточни цифры")).toBeTruthy());
    await waitFor(() =>
      expect(document.querySelector("mark[data-plan-note]")?.textContent).toBe(
        "Первая строка отчёта",
      ),
    );
    expect((screen.getByLabelText("Remarks on the report") as HTMLTextAreaElement).value).toBe(
      "Общее замечание",
    );
  });
});
