// @vitest-environment jsdom
//
// The orchestrator's transcript is where the reader sees what it did: a
// `spawn_chat` / `stage_move` row that opened a chat carries a chip with that
// chat's title — a click jumps to the chat it made.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { DEFAULT_SETTINGS, type MessagePartDto, type SessionDetailDto } from "@acpio/shared";
import { useAppStore } from "../lib/store";
import { I18nProvider } from "../lib/i18n";
import { expandSteps } from "../../test/expandSteps";
import { ChatPage } from "./ChatPage";

vi.mock("../lib/api", () => {
  const target: Record<string, unknown> = {};
  return {
    api: new Proxy(target, {
      get: (t, prop: string) => {
        if (prop === "then") return undefined;
        if (!(prop in t)) t[prop] = vi.fn(async () => ({}));
        return t[prop];
      },
    }),
  };
});
vi.mock("../lib/useSessionSocket", () => ({ useSessionSocket: () => {} }));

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
if (!("ResizeObserver" in window)) {
  (window as unknown as Record<string, unknown>).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
if (!("scrollIntoView" in Element.prototype)) {
  Element.prototype.scrollIntoView = () => {};
}

const CHAT_ID = "7b2e4d5c-1111-4222-8333-944455556666";

function part(
  id: string,
  type: MessagePartDto["type"],
  order: number,
  payload: Record<string, unknown>,
): MessagePartDto {
  return { id, messageId: "a1", type, order, payload, createdAt: "2026-10-16T09:33:02.000Z" };
}

/** A result text the server answers `spawn_chat` / `stage_move` with. */
function toolCall(id: string, toolName: string, result: string): MessagePartDto {
  return part(id, "tool_call", 0, {
    toolCallId: `call_${id}`,
    title: toolName,
    status: "completed",
    raw: {
      toolName,
      rawInput: { taskId: "s1", to: "ana", note: "Добавь в README раздел" },
      content: [{ type: "content", content: { type: "text", text: result } }],
    },
  });
}

function detail(parts: MessagePartDto[], id = "s1", title = "Оркестратор"): SessionDetailDto {
  return {
    id,
    title,
    provider: "builtin",
    cwd: "C:/proj",
    mode: "agent",
    status: "idle",
    acpSessionId: null,
    themeId: null,
    sortOrder: 0,
    pinned: false,
    archived: false,
    boardId: null,
    taskDescription: null,
    startedAt: null,
    doneAt: null,
    mcpDisabledIds: [],
    createdAt: "2026-10-16T09:33:00.000Z",
    updatedAt: "2026-10-16T09:33:03.000Z",
    lastMessageAt: "2026-10-16T09:33:03.000Z",
    messages: [
      {
        id: "u1",
        sessionId: id,
        role: "user",
        createdAt: "2026-10-16T09:33:00.000Z",
        parts: [part("p1", "text", 0, { text: "Добавь в README раздел" })],
      },
      {
        id: "a1",
        sessionId: id,
        role: "assistant",
        createdAt: "2026-10-16T09:33:01.000Z",
        parts,
      },
    ],
  };
}

function mount(parts: MessagePartDto[], opts?: { live?: boolean }) {
  const orch = { ...detail(parts), status: (opts?.live ? "running" : "idle") as SessionDetailDto["status"] };
  const child = detail([], CHAT_ID, "Аналитика · README");
  useAppStore.setState({
    settings: { ...DEFAULT_SETTINGS, locale: "ru" as const, chatMetaChips: [] },
    sessions: [orch, child],
    activeSessionId: "s1",
    activeSession: orch,
    sessionDetails: { s1: orch, [CHAT_ID]: child },
    sessionLoading: false,
    error: null,
    chatPaneIds: ["s1"],
    focusedPaneIndex: 0,
    unseenFinishedTurns: {},
    inflight: 0,
    inflightBySession: { s1: 0 },
    promptEpoch: 0,
    cancelledPromptEpoch: 0,
    promptEpochBySession: {},
    cancelledPromptEpochBySession: {},
    pendingQuestion: null,
  });
}

function renderChat() {
  return render(
    <MemoryRouter initialEntries={["/chat"]}>
      <I18nProvider>
        <ChatPage />
      </I18nProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("a chat opened from the orchestrator's transcript", () => {
  it("spawn_chat row carries a chip to the chat it started", async () => {
    mount([
      toolCall(
        "c1",
        "spawn_chat",
        `Чат ${CHAT_ID} запущен в C:/proj/workspaces/acpio@abc: «Аналитика». Окончание хода придёт отдельным сообщением.`,
      ),
    ]);
    const selectSession = vi.fn(async () => {});
    useAppStore.setState({ selectSession });
    const { container } = renderChat();
    await new Promise((r) => setTimeout(r, 60));
    await expandSteps(container);

    const chip = await screen.findByText(/Аналитика · README/);
    const button = chip.closest("button");
    expect(button).toBeTruthy();
    // The same chat card the turn-done note draws: title, status chip, short id.
    expect(button?.textContent).toContain("Чат");
    expect(button?.textContent).toContain("закончил ход");
    expect(button?.textContent).toContain(CHAT_ID.slice(0, 8));
    // The chip is its own button beside the row toggle, never nested in it.
    expect(button?.closest("button")).toBe(button);
    await userEvent.click(button!);
    expect(selectSession).toHaveBeenCalledWith(CHAT_ID);
  }, 20_000);

  it("stage_move row carries the chip too", async () => {
    mount([
      toolCall(
        "c2",
        "stage_move",
        `Стадия старт → ana («Аналитика»). Открыт чат стадии ${CHAT_ID}; окончание хода придёт отдельным сообщением.`,
      ),
    ]);
    const { container } = renderChat();
    await new Promise((r) => setTimeout(r, 60));
    await expandSteps(container);

    expect(await screen.findByText(/Аналитика · README/)).toBeTruthy();
  }, 20_000);

  it("a collapsed turn still shows the chip: scrolling sees what was spawned", async () => {
    mount([
      toolCall(
        "c4",
        "spawn_chat",
        `Чат ${CHAT_ID} запущен в C:/proj/workspaces/acpio@abc: «Аналитика». Окончание хода придёт отдельным сообщением.`,
      ),
    ]);
    const selectSession = vi.fn(async () => {});
    useAppStore.setState({ selectSession });
    renderChat();

    // No expandSteps: the finished turn stays folded, the chip rides its header.
    const chip = await screen.findByText(/Аналитика · README/);
    await userEvent.click(chip.closest("button")!);
    expect(selectSession).toHaveBeenCalledWith(CHAT_ID);
  }, 20_000);

  it("a live turn (still working, waiting for the chat) shows the chip too", async () => {
    mount(
      [
        toolCall(
          "c5",
          "stage_move",
          `Стадия старт → ana («Аналитика»). Открыт чат стадии ${CHAT_ID}; окончание хода придёт отдельным сообщением.`,
        ),
      ],
      { live: true },
    );
    renderChat();

    // No expandSteps: the live run is folded, the chip rides under its header.
    expect(await screen.findByText(/Аналитика · README/)).toBeTruthy();
  }, 20_000);

  it("a chat the server opened reaches the history without a reload", async () => {
    mount([
      toolCall(
        "c6",
        "stage_move",
        `Стадия rev → dev («Разработка»). Открыт чат стадии ${CHAT_ID}; окончание хода придёт отдельным сообщением.`,
      ),
    ]);
    // This tab was open before the orchestrator opened the chat, so its list
    // never carried the row: the server announces it only on the frame that
    // claims the chat's first turn.
    const child = detail([], CHAT_ID, "Аналитика · README");
    const { messages: _messages, ...childRow } = child;
    useAppStore.setState({ sessions: [useAppStore.getState().sessions[0]!] });
    renderChat();
    expect(screen.queryByText(/Аналитика · README/)).toBeNull();

    useAppStore.getState().handleWsEvent({
      type: "session.updated",
      sessionId: CHAT_ID,
      session: { ...childRow, status: "running" },
    });

    expect(await screen.findByText(/Аналитика · README/)).toBeTruthy();
  }, 20_000);

  it("offer_workspace shows a button that opens the env folder in the editor", async () => {
    mount([
      toolCall(
        "c7",
        "offer_workspace",
        "Кнопка «Открыть воркспейс» показана в чате.\nОкружение: C:/proj/workspaces/acpio@abc",
      ),
    ]);
    useAppStore.setState({
      settings: { ...useAppStore.getState().settings, editorSplit: "left" },
      editorRootChoice: null,
      openEditors: [],
    });
    renderChat();

    const chip = await screen.findByRole("button", { name: /Открыть воркспейс/ });
    expect(chip.textContent).toContain("acpio@abc");
    await userEvent.click(chip);
    expect(useAppStore.getState().editorRootChoice?.root).toBe("C:/proj/workspaces/acpio@abc");
    expect(useAppStore.getState().openEditors.some((pane) => pane.root === "C:/proj/workspaces/acpio@abc")).toBe(
      true,
    );
  }, 20_000);

  it("a refused spawn shows no chip", async () => {
    mount([toolCall("c3", "spawn_chat", "лимит дочерних чатов оркестратора: 2")]);
    const { container } = renderChat();
    await new Promise((r) => setTimeout(r, 60));
    await expandSteps(container);

    expect(screen.queryByText(/Аналитика · README/)).toBeNull();
  }, 20_000);
});
