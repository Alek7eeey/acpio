// @vitest-environment jsdom
//
// Regression: the queue of requests waiting for the agent was a block above the
// whole composer, so in a chat whose first prompt never landed — the empty state
// that centres the input in the pane — the queue pinned itself to the top of the
// screen while the input sat in the middle. The queue belongs to the composer:
// it rides inside it and stays on the line right above the input.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { DEFAULT_SETTINGS, type SessionDetailDto } from "@acpio/shared";
import { api } from "../lib/api";
import { useAppStore } from "../lib/store";
import { I18nProvider } from "../lib/i18n";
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

/** A chat whose first prompt never reached the agent: no message, and the
 *  requests it left behind wait in the queue. */
function emptyChat(): SessionDetailDto {
  return {
    id: "s1",
    title: "Новый чат",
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
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    lastMessageAt: "2026-01-01T00:00:00.000Z",
    messages: [],
  };
}

beforeEach(() => {
  const detail = emptyChat();
  useAppStore.setState({
    settings: { ...DEFAULT_SETTINGS, locale: "ru" as const, chatMetaChips: [] },
    sessions: [detail],
    activeSessionId: "s1",
    activeSession: detail,
    sessionDetails: { s1: detail },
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
    promptQueue: [
      { id: "q1", text: "первый запрос", sessionId: "s1", editMessageId: null, attachments: undefined },
      { id: "q2", text: "второй запрос", sessionId: "s1", editMessageId: null, attachments: undefined },
    ],
  });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("the prompt queue of an empty chat", () => {
  it("rides inside the composer instead of hanging above it", async () => {
    const { container } = render(
      <MemoryRouter initialEntries={["/chat"]}>
        <I18nProvider>
          <ChatPage />
        </I18nProvider>
      </MemoryRouter>,
    );
    await new Promise((r) => setTimeout(r, 100));

    const queue = container.querySelector("[data-prompt-queue]");
    expect(queue?.textContent).toContain("первый запрос");
    // The composer's own block: the one that holds the input. An empty chat
    // centres it, so anything left outside it lands at the top of the pane.
    const composer = container.querySelector("textarea")?.closest("form");
    expect(composer).toBeTruthy();
    expect(composer!.contains(queue!)).toBe(true);
  }, 20_000);
});

// A prompt typed while the agent answers goes into the queue rather than to the
// turn, so the composer has to offer what the queued prompt may name — a skill
// chosen from the slash menu. The menu was shut for the whole turn, which left
// `/` as dead text until the answer finished.
describe("a prompt typed into the queue mid-turn", () => {
  it("opens the slash menu like any other draft", async () => {
    const running: SessionDetailDto = {
      ...emptyChat(),
      status: "running",
      slashCommands: [{ name: "ponytail", description: "Ленивый режим (project skill)" }],
    };
    useAppStore.setState({
      sessions: [running],
      activeSession: running,
      sessionDetails: { s1: running },
      inflightBySession: { s1: 1 },
    });
    const { container } = render(
      <MemoryRouter initialEntries={["/chat"]}>
        <I18nProvider>
          <ChatPage />
        </I18nProvider>
      </MemoryRouter>,
    );
    const input = container.querySelector("textarea");
    expect(input).toBeTruthy();
    await userEvent.type(input!, "/");

    // The menu is a portal on the body, not a child of the composer.
    const menu = document.querySelector('[role="listbox"]');
    expect(menu?.textContent).toContain("/ponytail");
  }, 20_000);
});

// The reported layout (chat dcb9db8d): the orchestrator wrote into the child
// chat while its turn was still running, and the server put the line in its
// queue. The child's live turn then read as finished — «Работал» — and the
// queued line sat on the right as if the reader had typed it. A queued message
// belongs to the queue above the composer, and the running turn stays live
// until the queued line's own turn takes the runtime.
describe("a message another chat queued in a chat that is still working", () => {
  const queuedId = "u2";
  const queuedText = "Учётка для входа на стенд";
  const busy: SessionDetailDto = {
    ...emptyChat(),
    status: "running",
    queuedMessageIds: [queuedId],
    messages: [
      {
        id: "u1",
        sessionId: "s1",
        role: "user",
        createdAt: "2026-01-01T00:00:01.000Z",
        origin: "orchestrator",
        parts: [
          {
            id: "p1",
            messageId: "u1",
            type: "text",
            order: 0,
            payload: { text: "Собрать ConsoleServer и web" },
            createdAt: "2026-01-01T00:00:01.000Z",
          },
        ],
      },
      {
        id: "a1",
        sessionId: "s1",
        role: "assistant",
        createdAt: "2026-01-01T00:00:02.000Z",
        parts: [
          {
            id: "p2",
            messageId: "a1",
            type: "tool_call",
            order: 0,
            payload: { toolCallId: "call1", title: "bash dotnet build", status: "in_progress" },
            createdAt: "2026-01-01T00:00:02.000Z",
          },
        ],
      },
      {
        id: queuedId,
        sessionId: "s1",
        role: "user",
        createdAt: "2026-01-01T00:00:03.000Z",
        origin: "chat:212d51bc-0000-0000-0000-000000000000",
        parts: [
          {
            id: "p3",
            messageId: queuedId,
            type: "text",
            order: 0,
            payload: { text: queuedText },
            createdAt: "2026-01-01T00:00:03.000Z",
          },
        ],
      },
    ],
  };

  beforeEach(() => {
    useAppStore.setState({
      sessions: [busy],
      activeSessionId: "s1",
      activeSession: busy,
      sessionDetails: { s1: busy },
      promptQueue: [],
      inflightBySession: { s1: 1 },
    });
  });

  it("waits in the composer's queue and keeps the running turn live", async () => {
    const { container } = render(
      <MemoryRouter initialEntries={["/chat"]}>
        <I18nProvider>
          <ChatPage />
        </I18nProvider>
      </MemoryRouter>,
    );
    await new Promise((r) => setTimeout(r, 100));

    // The turn whose tool call is still running reads as running.
    expect(container.textContent).toContain("Работаю");
    expect(container.textContent).not.toContain("Работал");

    // The queued line rides in the queue above the input...
    const queue = container.querySelector("[data-prompt-queue]");
    expect(queue?.textContent).toContain(queuedText);
    // ...and names the chat it came from, not the reader.
    expect(queue?.textContent).toContain("chat 212d51b");
    // ...and is not drawn in the transcript while it waits.
    expect(container.textContent?.split(queuedText)).toHaveLength(2);
  }, 20_000);
});

// The orchestrator asked the human a question; the stage chat finished its turn
// and the note landed in the orchestrator's queue behind the answer. It is the
// harness waking the chat, not a request the reader queued — and it hung in the
// composer's queue bar as the reader's own line under the question card.
describe("a stage chat's turn-done note waiting behind a question", () => {
  const noteText =
    '[Чат] «Аналитика и план» (id ab12cd34-0000-0000-0000-000000000000) закончил ход (status idle). Результат — chat_result, отчёты — reports/.';
  const waiting: SessionDetailDto = {
    ...emptyChat(),
    status: "waiting",
    queuedMessageIds: ["n1"],
    messages: [
      {
        id: "n1",
        sessionId: "s1",
        role: "user",
        createdAt: "2026-01-01T00:00:03.000Z",
        parts: [
          {
            id: "pn",
            messageId: "n1",
            type: "text",
            order: 0,
            payload: { text: noteText },
            createdAt: "2026-01-01T00:00:03.000Z",
          },
        ],
      },
    ],
  };

  it("stays out of the queue bar and out of the transcript", async () => {
    useAppStore.setState({
      sessions: [waiting],
      activeSessionId: "s1",
      activeSession: waiting,
      sessionDetails: { s1: waiting },
      promptQueue: [],
      inflightBySession: { s1: 1 },
    });
    const { container } = render(
      <MemoryRouter initialEntries={["/chat"]}>
        <I18nProvider>
          <ChatPage />
        </I18nProvider>
      </MemoryRouter>,
    );
    await new Promise((r) => setTimeout(r, 100));

    expect(container.querySelector("[data-prompt-queue]")).toBeNull();
    expect(container.textContent).not.toContain("Аналитика и план");
  }, 20_000);
});

// A message another chat sent into this chat waits in the server queue while
// the agent is parked on a question to the human. The queue cannot move until
// the answer — unless the row's own arrow sends that message now, the same
// «send now» the reader's own queued rows carry.
describe("a message queued by another chat behind a pending question", () => {
  const queued: SessionDetailDto = {
    ...emptyChat(),
    status: "waiting",
    queuedMessageIds: ["u2"],
    messages: [
      {
        id: "u2",
        sessionId: "s1",
        role: "user",
        origin: "chat:212d51bc-0000-0000-0000-000000000000",
        createdAt: "2026-01-01T00:00:03.000Z",
        parts: [
          {
            id: "p2",
            messageId: "u2",
            type: "text",
            order: 0,
            payload: { text: "сообщение другого чата" },
            createdAt: "2026-01-01T00:00:03.000Z",
          },
        ],
      },
    ],
  };

  it("sends it now from its queue row", async () => {
    const deliver = api.deliverQueuedMessage as unknown as ReturnType<typeof vi.fn>;
    deliver.mockClear();
    useAppStore.setState({
      sessions: [queued],
      activeSessionId: "s1",
      activeSession: queued,
      sessionDetails: { s1: queued },
      promptQueue: [],
      inflightBySession: { s1: 1 },
      pendingQuestion: {
        sessionId: "s1",
        requestId: "req1",
        kind: "ask_question",
        payload: { title: "Переводить задачу?", questions: [] },
      },
    });
    const { container } = render(
      <MemoryRouter initialEntries={["/chat"]}>
        <I18nProvider>
          <ChatPage />
        </I18nProvider>
      </MemoryRouter>,
    );
    await new Promise((r) => setTimeout(r, 100));

    const row = container.querySelector('[data-queue-id="u2"]') as HTMLElement | null;
    expect(row).toBeTruthy();
    await userEvent.click(row!.querySelector("button")!);
    expect(deliver).toHaveBeenCalledWith("s1", "u2");
  }, 20_000);
});
