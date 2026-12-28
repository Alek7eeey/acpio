// @vitest-environment jsdom
// The workspace flow tab: an agent's draft is previewed before a person
// accepts it, an accepted draft's comment stops hanging over the flow, and a
// flow can be saved as a template and loaded in another workspace.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  DEFAULT_SETTINGS,
  type FlowBody,
  type FlowDraftDto,
  type FlowTemplateDto,
  type FlowVersionDto,
  type WorkspaceDto,
} from "@acpio/shared";
import { useAppStore } from "../lib/store";
import { I18nProvider } from "../lib/i18n";
import { WorkspaceModal } from "./WorkspaceModal";

const base: FlowBody = {
  nodes: [
    { id: "ana", title: "Аналитика", kind: "chat", instructions: "" },
    { id: "done", title: "Готово", kind: "decision", instructions: "" },
  ],
  edges: [{ from: "ana", to: "done", gate: "auto" }],
};

const proposed: FlowBody = {
  nodes: [...base.nodes, { id: "qa", title: "Тесты", kind: "chat", instructions: "" }],
  edges: [
    { from: "ana", to: "qa", gate: "auto" },
    { from: "qa", to: "done", gate: "auto" },
  ],
};

const version1: FlowVersionDto = {
  cwd: "/ws",
  version: 1,
  body: base,
  author: "human",
  reason: "стартовый флоу",
  createdAt: "2026-10-12T10:00:00.000Z",
};

const draft: FlowDraftDto = {
  id: "d1",
  cwd: "/ws",
  baseVersion: 1,
  patch: { nodes: proposed.nodes, edges: proposed.edges },
  author: "agent-session-id",
  reason: "нужен QA",
  status: "draft",
  createdAt: "2026-10-12T10:05:00.000Z",
  updatedAt: "2026-10-12T10:05:00.000Z",
};

const ws: WorkspaceDto = {
  cwd: "/ws",
  enabled: true,
  flowVersion: 1,
  description: "",
  canCreateTasks: true,
  maxActiveTasks: null,
  maxChildChats: null,
  portFrom: 8400,
  portTo: 8499,
  portsPerTask: 2,
  drafts: [draft],
  createdAt: "2026-10-12T10:00:00.000Z",
  updatedAt: "2026-10-12T10:00:00.000Z",
};

const templateBody: FlowBody = {
  nodes: [{ id: "tpl", title: "Мой узел", kind: "decision", instructions: "" }],
  edges: [],
};

const templates: FlowTemplateDto[] = [
  { id: "builtin:dev", name: "Разработка", description: "", body: base, builtin: true, createdAt: null },
  { id: "t1", name: "Мой флоу", description: "", body: templateBody, builtin: false, createdAt: "2026-10-12T11:00:00.000Z" },
];

let versions: FlowVersionDto[] = [];
let drafts: FlowDraftDto[] = [];
let tpls: FlowTemplateDto[] = [];

const apiMock = vi.hoisted(() => ({
  getWorkspace: vi.fn(),
  createWorkspace: vi.fn(),
  updateWorkspace: vi.fn(),
  getFlow: vi.fn(),
  saveFlow: vi.fn(),
  acceptFlowDraft: vi.fn(),
  rejectFlowDraft: vi.fn(),
  listFlowTemplates: vi.fn(),
  saveFlowTemplate: vi.fn(),
  deleteFlowTemplate: vi.fn(),
  listModels: vi.fn(async () => ({ ok: true, provider: "omp", models: [] })),
}));
vi.mock("../lib/api", () => ({ api: apiMock }));

beforeEach(() => {
  versions = [version1];
  drafts = [draft];
  tpls = [...templates];
  useAppStore.setState({ settings: { ...DEFAULT_SETTINGS, locale: "ru" } });
  apiMock.getWorkspace.mockResolvedValue(ws);
  apiMock.getFlow.mockImplementation(async () => ({
    versions,
    drafts,
    latest: versions[versions.length - 1] ?? null,
    default: base,
  }));
  apiMock.listFlowTemplates.mockImplementation(async () => tpls);
  apiMock.acceptFlowDraft.mockImplementation(async () => {
    drafts = [];
    const flow: FlowVersionDto = {
      cwd: "/ws",
      version: 2,
      body: proposed,
      author: "agent-session-id",
      reason: "нужен QA",
      createdAt: "2026-10-12T10:06:00.000Z",
    };
    versions = [...versions, flow];
    return { ok: true, flow };
  });
  apiMock.saveFlowTemplate.mockImplementation(async (input: { name: string; body: FlowBody }) => {
    const tpl: FlowTemplateDto = {
      id: "t-new",
      name: input.name,
      description: "",
      body: input.body,
      builtin: false,
      createdAt: "2026-10-12T12:00:00.000Z",
    };
    tpls = [...tpls, tpl];
    return tpl;
  });
  apiMock.deleteFlowTemplate.mockImplementation(async (id: string) => {
    tpls = tpls.filter((tpl) => tpl.id !== id);
    return { ok: true };
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

async function renderFlowTab() {
  const result = render(
    <I18nProvider>
      <WorkspaceModal cwd="/ws" onClose={() => {}} />
    </I18nProvider>,
  );
  await userEvent.click(await screen.findByRole("tab", { name: "Флоу" }));
  await screen.findByText("Черновики оркестратора");
  return result;
}

describe("WorkspaceModal flow tab", () => {
  it("previews the version an agent proposes and drops its comment once accepted", async () => {
    await renderFlowTab();
    // The preview draws the patched flow, not only the saved one: the new
    // node exists before anything is applied.
    expect(screen.getByText("Предпросмотр v2")).toBeTruthy();
    expect(screen.getByText("Тесты")).toBeTruthy();
    // The version's reason lives in the collapsed history, not in the header.
    expect(document.querySelector("details")).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Принять" }));
    await waitFor(() => expect(apiMock.acceptFlowDraft).toHaveBeenCalledWith("d1"));
    await waitFor(() => expect(screen.queryByText("Предпросмотр v2")).toBeNull());
    // The flow now names the agent as the author, never its raw session id,
    // and keeps the accepted comment out of the always-visible header.
    expect(screen.getAllByText(/агент ·/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/agent-session-id/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Принять" })).toBeNull();
  });

  it("loads a template from the dropdown and deletes an own template from its row", async () => {
    await renderFlowTab();
    await userEvent.click(screen.getByRole("button", { name: /Выбрать шаблон/ }));
    const menu = await screen.findByRole("menu", { name: "Шаблон флоу" });
    expect(within(menu).getByRole("menuitem", { name: /Разработка/ })).toBeTruthy();
    await userEvent.click(within(menu).getByRole("menuitem", { name: /Мой флоу/ }));
    expect(screen.getByText(/Шаблон «Мой флоу» загружен/)).toBeTruthy();
    expect(screen.getAllByText("Мой узел").length).toBeGreaterThan(0);
    expect(screen.queryByRole("menu", { name: "Шаблон флоу" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Сохранить как шаблон" }));
    await userEvent.type(screen.getByPlaceholderText("Имя шаблона"), "Новый шаблон");
    await userEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() =>
      expect(apiMock.saveFlowTemplate).toHaveBeenCalledWith({ name: "Новый шаблон", body: templateBody }),
    );
    expect(screen.getByText(/Шаблон «Новый шаблон» сохранён/)).toBeTruthy();

    // An own template is deleted from its row right in the dropdown.
    await userEvent.click(screen.getByRole("button", { name: /Выбрать шаблон/ }));
    await screen.findByRole("menu", { name: "Шаблон флоу" });
    await userEvent.click(screen.getByRole("button", { name: "Удалить шаблон «Мой флоу»" }));
    await waitFor(() => expect(apiMock.deleteFlowTemplate).toHaveBeenCalledWith("t1"));
    expect(screen.getByText("Шаблон удалён")).toBeTruthy();
  });

  it("undoes and redoes a title edit as one typing step", async () => {
    await renderFlowTab();
    const editorNode = () =>
      screen.getAllByTitle(/Аналитика/).find((el) => el.getAttribute("role") === "button")!;
    await userEvent.click(editorNode());
    const input = (await screen.findByDisplayValue("Аналитика")) as HTMLInputElement;
    // Two keystrokes in one burst land as a single undo step.
    fireEvent.change(input, { target: { value: "Аналитика 1" } });
    fireEvent.change(input, { target: { value: "Аналитика 2" } });
    expect(editorNode().getAttribute("title")).toBe("Аналитика 2");

    await userEvent.click(screen.getByRole("button", { name: /Отменить/ }));
    expect(editorNode().getAttribute("title")).toBe("Аналитика");

    await userEvent.click(screen.getByRole("button", { name: /Повторить/ }));
    expect(editorNode().getAttribute("title")).toBe("Аналитика 2");

    // The app hotkeys Ctrl+Z / Ctrl+Y do the same from the keyboard.
    fireEvent.keyDown(document, { code: "KeyZ", key: "z", ctrlKey: true });
    expect(editorNode().getAttribute("title")).toBe("Аналитика");
    fireEvent.keyDown(document, { code: "KeyY", key: "y", ctrlKey: true });
    expect(editorNode().getAttribute("title")).toBe("Аналитика 2");
  });
});
