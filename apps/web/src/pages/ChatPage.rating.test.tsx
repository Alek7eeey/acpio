// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { DEFAULT_SETTINGS, type MessagePartDto, type SessionDetailDto } from "@acpio/shared";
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

const RATING_KEY = "acpio.msgRating.v1";

function part(id: string, order: number, text: string): MessagePartDto {
  return {
    id,
    messageId: "m1",
    type: "text",
    order,
    payload: { text },
    createdAt: "2026-09-30T10:00:02.000Z",
  };
}

const detail: SessionDetailDto = {
  id: "s1",
  title: "Rated answer",
  provider: "omp",
  cwd: "E:/proj",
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
  createdAt: "2026-09-30T10:00:00.000Z",
  updatedAt: "2026-09-30T10:00:03.000Z",
  lastMessageAt: "2026-09-30T10:00:03.000Z",
  messages: [
    { id: "u1", sessionId: "s1", role: "user", createdAt: "2026-09-30T10:00:00.000Z", parts: [] },
    {
      id: "m1",
      sessionId: "s1",
      role: "assistant",
      createdAt: "2026-09-30T10:00:01.000Z",
      parts: [part("x1", 0, "Готово: два файла")],
    },
  ],
};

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
  useAppStore.setState({
    settings: { ...DEFAULT_SETTINGS, locale: "ru" as const },
    sessions: [detail],
    activeSessionId: "s1",
    activeSession: detail,
    sessionLoading: false,
    error: null,
    chatPaneIds: ["s1"],
    focusedPaneIndex: 0,
    unseenFinishedTurns: {},
    sessionDetails: { s1: detail },
  });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

// The dislike icon always opened the comment dialog, so a rating could be given
// and never taken back: the stored "dislike" survived every reload.
describe("dislike rating", () => {
  it("is taken back by a second click instead of re-opening the dialog", async () => {
    const user = userEvent.setup();
    renderChat();
    await screen.findByText(/Готово: два файла/);

    const dislike = screen.getByLabelText("Не нравится");
    await user.click(dislike);
    await user.type(await screen.findByPlaceholderText(/Например/), "ответ не по теме");
    await user.click(screen.getByRole("button", { name: "Отправить отзыв" }));

    await waitFor(() =>
      expect(screen.getByLabelText("Не нравится").getAttribute("aria-pressed")).toBe("true"),
    );
    expect(JSON.parse(localStorage.getItem(RATING_KEY) ?? "{}")).toEqual({ m1: "dislike" });

    // The thanks card holds the dialog for a moment; the rating is already stored.
    await waitFor(() => expect(screen.queryByText("Спасибо! Диагностический дамп создан.")).toBeNull(), {
      timeout: 3000,
    });

    await user.click(screen.getByLabelText("Не нравится"));
    expect(screen.getByLabelText("Не нравится").getAttribute("aria-pressed")).toBe("false");
    expect(JSON.parse(localStorage.getItem(RATING_KEY) ?? "{}")).toEqual({});
    expect(screen.queryByRole("button", { name: "Отправить отзыв" })).toBeNull();
  });
});
