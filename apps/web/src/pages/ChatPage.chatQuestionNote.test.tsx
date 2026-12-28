// @vitest-environment jsdom
//
// A child chat's question reaches the orchestrator as a note the model has to
// act on: `[Чат] «…» (id …) спрашивает и ждёт ответа:` + the question + how to
// answer. The reader sees the same card a chat's turn-done note draws — the
// chat, its «ждёт ответа» chip and the question itself — not a bubble of the
// reader's own words and not the answering instructions written for the model.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DEFAULT_SETTINGS, type SessionDetailDto } from "@acpio/shared";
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

const CHILD_ID = "574ca8ca-78d5-450b-bce1-6eee27995ab2";
const QUESTION_NOTE = [
  `[Чат] «Выбор БД для миграций» (id ${CHILD_ID}) спрашивает и ждёт ответа:`,
  "Какую БД берём для проекта?",
  "   От этого зависит диалект SQL в миграциях.",
  "   Варианты: Postgres / SQLite",
  "",
  `Ответить — chat_send(chatId: "${CHILD_ID}", text: "…"): сообщение станет ответом на вопрос, и чат продолжит ход. Если решать должен человек — спроси его сам через ask_human и передай сюда его ответ.`,
].join("\n");

function chatWithQuestionNote(): SessionDetailDto {
  return {
    id: "s1",
    title: "Оркестратор: миграции",
    provider: "builtin",
    cwd: "C:/proj",
    mode: "agent",
    status: "running",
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
    lastMessageAt: "2026-01-01T00:00:03.000Z",
    messages: [
      {
        id: "m1",
        sessionId: "s1",
        role: "user",
        origin: `chat:${CHILD_ID}`,
        createdAt: "2026-01-01T00:00:03.000Z",
        parts: [
          {
            id: "p1",
            messageId: "m1",
            type: "text",
            order: 0,
            payload: { text: QUESTION_NOTE },
            createdAt: "2026-01-01T00:00:03.000Z",
          },
        ],
      },
    ],
  };
}

beforeEach(() => {
  const detail = chatWithQuestionNote();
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
    promptQueue: [],
  });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("a child chat's question in the owner's transcript", () => {
  it("draws the chat's card with the question, and keeps the model's instructions out of it", async () => {
    const { container } = render(
      <MemoryRouter initialEntries={["/chat"]}>
        <I18nProvider>
          <ChatPage />
        </I18nProvider>
      </MemoryRouter>,
    );
    await new Promise((r) => setTimeout(r, 100));

    // The header is the chat's card: which chat and what it is doing now.
    const head = screen.getByRole("button", { name: /Выбор БД для миграций/ });
    expect(head.textContent).toContain("Чат");
    expect(head.textContent).toContain("ждёт ответа");
    expect(head.textContent).toContain(CHILD_ID.slice(0, 8));

    // The question itself sits inside the card.
    expect(container.textContent).toContain("Какую БД берём для проекта?");
    expect(container.textContent).toContain("От этого зависит диалект SQL в миграциях.");
    expect(container.textContent).toContain("Варианты: Postgres / SQLite");

    // How to answer is for the model, not the reader.
    expect(container.textContent).not.toContain("chat_send");
    expect(container.textContent).not.toContain("ask_human");
  }, 20_000);
});
