// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type MessagePartDto,
  type SessionDetailDto,
} from "@acpio/shared";
import { api } from "../lib/api";
import { useAppStore } from "../lib/store";
import { I18nProvider } from "../lib/i18n";
import { expandReasoning, expandSteps } from "../../test/expandSteps";
import { ChatPage } from "./ChatPage";
import styles from "./ChatPage.module.css";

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

// jsdom ships no scrollIntoView; the question prompt keeps its active option in view.
if (!("scrollIntoView" in Element.prototype)) {
  Element.prototype.scrollIntoView = () => {};
}

function part(id: string, type: MessagePartDto["type"], order: number, text: string): MessagePartDto {
  return {
    id,
    messageId: "m1",
    type,
    order,
    payload: { text },
    createdAt: "2026-09-30T10:00:02.000Z",
  };
}

/** A finished turn with two reasoning phases — the shape the reader scrolls
 *  through when the transcript is expanded after the agent stopped. */
const detail: SessionDetailDto = {
  id: "s1",
  title: "Two phases",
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
      parts: [
        part("t1", "thought", 0, "Сначала посмотрю файлы"),
        part("x1", "text", 1, "Проверил папку"),
        part("t2", "thought", 2, "Теперь читаю файлы"),
        part("x2", "text", 3, "Готово: два файла"),
      ],
    },
  ],
};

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

describe("finished turn reasoning headers", () => {
  // The reader who scrolled past a reasoning phase could only fold it from the
  // collapsed spoiler header — reachable only by scrolling back. Every open
  // phase inside the body pins its own header now.
  it("pins every phase header inside the expanded transcript", async () => {
    const { container } = render(
      <MemoryRouter initialEntries={["/chat"]}>
        <I18nProvider>
          <ChatPage />
        </I18nProvider>
      </MemoryRouter>,
    );

    await expandReasoning(container);
    await screen.findAllByText(/Сначала посмотрю файлы|Теперь читаю файлы/);

    const spoilerHeader = container.querySelector<HTMLElement>(`.${styles.steps} > .${styles.stepsToggle}`);
    expect(spoilerHeader).toBeTruthy();

    const pinnedRuns = container.querySelectorAll(
      `.${styles.stepsBody} .${styles.stepsToggle}${`.${styles.stepsToggleSticky}`}`,
    );
    expect(pinnedRuns.length).toBe(2);
  });
});

// A model with thinking off writes a lone "." as its message text before every
// tool call, and the harness stores it as a text part between two stretches of
// reasoning. It is filler, not a sentence: it must not reach the reader, and it
// must not split the reasoning either side of it into two blocks.
describe("a lone dot from a thinking-off model", () => {
  const dotted: SessionDetailDto = {
    ...detail,
    messages: [
      detail.messages[0]!,
      {
        id: "m1",
        sessionId: "s1",
        role: "assistant",
        createdAt: "2026-09-30T10:00:01.000Z",
        parts: [
          part("t1", "thought", 0, "Сначала посмотрю файлы"),
          part("d1", "text", 1, "."),
          part("t2", "thought", 2, "Теперь читаю файлы"),
          part("d2", "text", 3, "."),
          part("x1", "text", 4, "Готово: два файла"),
        ],
      },
    ],
  };

  beforeEach(() => {
    useAppStore.setState({
      sessions: [dotted],
      activeSession: dotted,
      sessionDetails: { s1: dotted },
    });
  });

  it("drops the dot and keeps the reasoning in one block", async () => {
    const { container } = render(
      <MemoryRouter initialEntries={["/chat"]}>
        <I18nProvider>
          <ChatPage />
        </I18nProvider>
      </MemoryRouter>,
    );

    await screen.findByText(/Готово: два файла/);
    await expandReasoning(container);

    const blocks = Array.from(container.querySelectorAll<HTMLElement>(`.${styles.thought}`));
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.textContent).toContain("Сначала посмотрю файлы");
    expect(blocks[0]!.textContent).toContain("Теперь читаю файлы");
    const dots = Array.from(container.querySelectorAll("*")).filter(
      (el) => el.textContent?.trim() === ".",
    );
    expect(dots).toHaveLength(0);
  });
});

// A picture in an agent answer is a file it saved itself: a path in its own text
// and, for a harness that generates images, a `status` part with `kind: "image"`
// (the core's normalized event). Neither had a way to the reader — no route
// served those bytes and nothing read the status part at all.
describe("pictures in an agent answer", () => {
  const pictured: SessionDetailDto = {
    ...detail,
    messages: [
      detail.messages[0]!,
      {
        id: "m1",
        sessionId: "s1",
        role: "assistant",
        createdAt: "2026-09-30T10:00:01.000Z",
        parts: [
          part("t1", "thought", 0, "Сначала проверю интерфейс"),
          {
            id: "c1",
            messageId: "m1",
            type: "tool_call",
            order: 1,
            payload: { toolCallId: "call_shell", title: "Shell", status: "completed" },
            createdAt: "2026-09-30T10:00:02.000Z",
          },
          {
            id: "x1",
            messageId: "m1",
            type: "text",
            order: 2,
            payload: { text: "Скриншот: ![shot](.acpio-attachments/s1/shot.png)" },
            createdAt: "2026-09-30T10:00:02.000Z",
          },
          {
            id: "g1",
            messageId: "m1",
            type: "status",
            order: 3,
            payload: { kind: "image", filePath: "C:\\tmp\\generated.png", prompt: "кот в шляпе" },
            createdAt: "2026-09-30T10:00:03.000Z",
          },
        ],
      },
    ],
  };

  beforeEach(() => {
    useAppStore.setState({
      sessions: [pictured],
      activeSession: pictured,
      sessionDetails: { s1: pictured },
    });
  });

  function renderPictured() {
    return render(
      <MemoryRouter initialEntries={["/chat"]}>
        <I18nProvider>
          <ChatPage />
        </I18nProvider>
      </MemoryRouter>,
    );
  }

  /** The URL the chat's own file route is addressed with, for a raw path. */
  function fileUrl(path: string): string {
    return `/api/sessions/s1/file?path=${encodeURIComponent(path)}&inline=1`;
  }

  it("serves the path in the answer and the generated picture through the chat's file route", async () => {
    const { container } = renderPictured();
    await screen.findByText(/Скриншот:/);

    const srcs = Array.from(container.querySelectorAll("img")).map((img) =>
      img.getAttribute("src"),
    );
    expect(srcs).toContain(fileUrl("C:\\tmp\\generated.png"));
    expect(srcs.some((src) => src?.includes(encodeURIComponent(".acpio-attachments/s1/shot.png")))).toBe(
      true,
    );
  });

  // The picture is the turn's result, not one of its steps: inside the collapsed
  // "Работал" transcript the reader would never find what the agent made.
  it("keeps the generated picture out of the work block", async () => {
    const { container } = renderPictured();
    await screen.findByText(/Скриншот:/);

    const row = container.querySelector<HTMLElement>(`.${styles.agentImageRow}`);
    expect(row).toBeTruthy();
    expect(row!.querySelector("img")?.getAttribute("alt")).toBe("кот в шляпе");
    expect(row!.closest(`.${styles.agentPhase}`)).toBeNull();
    expect(row!.closest(`.${styles.steps}`)).toBeNull();
  });
});

describe("parked question", () => {
  // The reported layout: the model narrates, asks, and parks on the reader.
  // The turn must read as finished — one run block above, then the lead-in
  // joined to the card — instead of grey narration under a fresh run header
  // that claims work is still going on.
  const rawQuestions = [
    { id: "place", question: "Где разместить блок?", options: [{ label: "Интерфейс" }] },
  ];
  const uiQuestions = [
    { id: "place", prompt: "Где разместить блок?", options: [{ id: "opt0", label: "Интерфейс" }] },
  ];
  const leadIn = "Посмотрел, как это устроено. Коротко по фактам:";
  const asked: SessionDetailDto = {
    ...detail,
    status: "waiting",
    messages: [
      detail.messages[0]!,
      {
        id: "m1",
        sessionId: "s1",
        role: "assistant",
        createdAt: "2026-09-30T10:00:01.000Z",
        parts: [
          {
            id: "t1",
            messageId: "m1",
            type: "thought",
            order: 0,
            payload: { text: "Сначала посмотрю настройки" },
            createdAt: "2026-09-30T10:00:01.000Z",
          },
          {
            id: "x1",
            messageId: "m1",
            type: "text",
            order: 1,
            payload: { text: leadIn },
            createdAt: "2026-09-30T10:00:01.000Z",
          },
          // The ask row is recorded between the lead-in and the question.
          {
            id: "a1",
            messageId: "m1",
            type: "tool_call",
            order: 2,
            payload: {
              toolCallId: "call_ask",
              title: "ask",
              status: "cancelled",
              raw: { rawInput: { questions: rawQuestions } },
            },
            createdAt: "2026-09-30T10:00:01.000Z",
          },
          {
            id: "q1",
            messageId: "m1",
            type: "question",
            order: 3,
            payload: {
              requestId: "req1",
              pending: true,
              title: "Где разместить блок?",
              questions: uiQuestions,
            },
            createdAt: "2026-09-30T10:00:01.000Z",
          },
        ],
      },
    ],
  };

  beforeEach(() => {
    useAppStore.setState({
      // No meta chips: the mocked api answers git calls with `{}`, and the git
      // chip reads `status.files` off it.
      settings: {
        ...DEFAULT_SETTINGS,
        locale: "ru" as const,
        chatMetaChips: [],
      },
      sessions: [asked],
      activeSessionId: "s1",
      activeSession: asked,
      sessionLoading: false,
      error: null,
      chatPaneIds: ["s1"],
      focusedPaneIndex: 0,
      unseenFinishedTurns: {},
      sessionDetails: { s1: asked },
    });
  });

  it("shows the model as finished: one run block, then the lead-in with the card", async () => {
    const { container } = render(
      <MemoryRouter initialEntries={["/chat"]}>
        <I18nProvider>
          <ChatPage />
        </I18nProvider>
      </MemoryRouter>,
    );

    // The prompt hangs as its own block, still waiting for the reader.
    expect(container.querySelector("[data-question-prompt]")).toBeTruthy();
    expect(container.textContent).toContain("Ожидание ввода");

    // One block of finished work above the card — the ask call rides into it
    // instead of opening a second one right over the prompt.
    const runHeaders = container.querySelectorAll(
      `.${styles.agentTimeline} .${styles.stepsToggle}`,
    );
    expect(runHeaders).toHaveLength(1);

    // The lead-in travels with the question, not as loose narration in the
    // timeline above it.
    const lead = screen.getByText(leadIn);
    expect(lead.closest(`.${styles.questionBucket}`)).toBeTruthy();

    // Nothing on screen claims the agent is still generating.
    expect(container.textContent).not.toContain("Работаю");
  });
});

describe("parked plan card", () => {
  // The plan was formed and `apply_plan` sits inside the approval request: the
  // session is "waiting", but that is not the agent working. The answer must
  // read as finished, and the card under it is what the reader answers — the
  // vague "Ожидание ввода" over it only asked what input was expected.
  const planWaiting: SessionDetailDto = {
    ...detail,
    status: "waiting",
    messages: [
      detail.messages[0]!,
      {
        id: "m1",
        sessionId: "s1",
        role: "assistant",
        createdAt: "2026-09-30T10:00:01.000Z",
        parts: [
          part("t1", "thought", 0, "Разложу работу по шагам"),
          part("x1", "text", 1, "Вот план — он в панели справа."),
        ],
      },
    ],
  };

  beforeEach(() => {
    useAppStore.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        locale: "ru" as const,
        chatMetaChips: [],
      },
      sessions: [planWaiting],
      activeSessionId: "s1",
      activeSession: planWaiting,
      sessionLoading: false,
      error: null,
      chatPaneIds: ["s1"],
      focusedPaneIndex: 0,
      unseenFinishedTurns: {},
      sessionDetails: { s1: planWaiting },
      pendingPermission: null,
      pendingQuestion: {
        sessionId: "s1",
        requestId: "r1",
        kind: "create_plan",
        payload: {
          name: "План как файл",
          overview: "План переезжает в файл.",
          stage: "draft",
          path: ".acpio/plan.md",
          entries: [{ content: "Написать planFile.ts", status: "pending" }],
        },
      },
    });
  });

  afterEach(() => {
    useAppStore.setState({ pendingQuestion: null });
  });

  it("finishes the answer and leaves the card as the only thing to answer", async () => {
    const { container } = render(
      <MemoryRouter initialEntries={["/chat"]}>
        <I18nProvider>
          <ChatPage />
        </I18nProvider>
      </MemoryRouter>,
    );

    await screen.findByText("Вот план — он в панели справа.");

    // The card names the plan and carries its two answers: the panel itself is
    // where the plan is read, and it opens on its own when it is composed.
    expect(screen.getByText("План готов к подтверждению")).toBeTruthy();
    expect(screen.getByText("Одобрить")).toBeTruthy();
    expect(screen.queryByText("Открыть план")).toBeNull();

    // Nothing claims the agent is generating, and nothing asks a vague question
    // the card already answers.
    expect(container.textContent).not.toContain("Работаю");
    expect(container.textContent).not.toContain("Ожидание ввода");
    // The run above the plan reads as finished work.
    expect(container.textContent).toContain("Работал");
  });
});

describe("compaction row", () => {
  /** The turn that ran the squeeze: the row, then the work it was folded for. */
  const compacted: SessionDetailDto = {
    ...detail,
    messages: [
      detail.messages[0]!,
      {
        id: "m1",
        sessionId: "s1",
        role: "assistant",
        createdAt: "2026-09-30T10:00:01.000Z",
        parts: [
          part("t1", "thought", 0, "Сначала посмотрю файлы"),
          {
            id: "c1",
            messageId: "m1",
            type: "compaction",
            order: 1,
            payload: {
              manual: false,
              coveredBefore: 0,
              coveredAfter: 6,
              tokensBefore: 9_000,
              tokensAfter: 2_500,
              summary: "Задача: починить парсер\nСделано: тесты",
            },
            createdAt: "2026-09-30T10:00:01.000Z",
          },
          // Work on both sides of the squeeze, so the turn really does fold into
          // a "Работал" spoiler and the row has something to stand between: a row
          // asserted inside a body that never rendered proves nothing.
          part("x1", "text", 2, "Проверил папку"),
          part("t2", "thought", 3, "Теперь читаю файлы"),
          part("x2", "text", 4, "Готово: два файла"),
        ],
      },
    ],
  };

  beforeEach(() => {
    useAppStore.setState({
      settings: { ...DEFAULT_SETTINGS, locale: "ru" as const },
      sessions: [compacted],
      activeSessionId: "s1",
      activeSession: compacted,
      sessionLoading: false,
      error: null,
      chatPaneIds: ["s1"],
      focusedPaneIndex: 0,
      unseenFinishedTurns: {},
      sessionDetails: { s1: compacted },
    });
  });

  const renderThread = () =>
    render(
      <MemoryRouter initialEntries={["/chat"]}>
        <I18nProvider>
          <ChatPage />
        </I18nProvider>
      </MemoryRouter>,
    );

  it("stands inside the turn it squeezed, in place: sizes, turns, digest behind the toggle", async () => {
    const { container } = renderThread();
    await expandSteps(container);
    await screen.findByText("Контекст сжат");

    // The turn is folded, as always — and the squeeze is a line of it: the work
    // the window held stands above the row, the work that ran on the digest
    // below it, exactly where the agent crossed that line.
    const spoiler = container.querySelector<HTMLElement>(`.${styles.steps}`);
    expect(spoiler).toBeTruthy();
    expect(spoiler?.textContent).toContain("Сначала посмотрю файлы");

    const row = container.querySelector<HTMLElement>("[data-compaction-id]");
    expect(row).toBeTruthy();
    expect(row?.closest(`.${styles.stepsBody}`)).not.toBeNull();
    const body = row?.closest(`.${styles.stepsBody}`) as HTMLElement;
    const rows = [...body.children];
    const at = rows.indexOf(row!);
    expect(rows[at - 1]?.textContent).toContain("Сначала посмотрю файлы");
    expect(rows[at + 1]?.textContent).toContain("Проверил папку");
    expect(rows.slice(at + 1).map((el) => el.textContent ?? "").join(" ")).toContain(
      "Теперь читаю файлы",
    );

    expect(row?.textContent).toContain("ходы 1–6");
    expect(row?.textContent).toContain("9k → 2.5k токенов");
    expect(row?.textContent).toContain("показать конспект");
    expect(container.textContent).not.toContain("починить парсер");

    // The digest itself is what the row is for — readable back, not a footnote.
    await userEvent.click(screen.getByRole("button", { name: "показать конспект" }));
    expect(container.textContent).toContain("починить парсер");
    expect(screen.getByRole("button", { name: "скрыть конспект" })).toBeTruthy();
  });

  it("holds a star where the squeezed size goes until the provider names it", async () => {
    // Only the request after the pass can price the view it left, and the
    // estimate that stood here before read 200 135 where the provider billed
    // 258 133 (chat 9590a5eb). The follow-up fills this row; a `*` is honest,
    // a second wrong number is not.
    const pending: SessionDetailDto = {
      ...compacted,
      messages: compacted.messages.map((message) =>
        message.id !== "m1"
          ? message
          : {
              ...message,
              parts: message.parts.map((item) =>
                item.type !== "compaction"
                  ? item
                  : { ...item, payload: { ...item.payload, tokensAfterPending: true, tokensAfter: undefined } },
              ),
            },
      ),
    };
    useAppStore.setState({
      sessions: [pending],
      activeSession: pending,
      sessionDetails: { s1: pending },
    });

    const { container } = renderThread();
    await expandSteps(container);
    await screen.findByText("Контекст сжат");

    const row = container.querySelector<HTMLElement>("[data-compaction-id]");
    expect(row?.textContent).toContain("9k → * токенов");
    expect(row?.textContent).not.toContain("2.5k");
  });
});

describe("context drift row", () => {
  /** A turn that reported its own request head moving mid-history. */
  const drifted = (logMode: string, driftFile?: string): SessionDetailDto => ({
    ...detail,
    messages: [
      detail.messages[0]!,
      {
        id: "m1",
        sessionId: "s1",
        role: "assistant",
        createdAt: "2026-09-30T10:00:01.000Z",
        parts: [
          part("t1", "thought", 0, "Сначала посмотрю файлы"),
          {
            id: "d1",
            messageId: "m1",
            type: "context_drift",
            order: 1,
            payload: {
              messages: 85,
              prevMessages: 81,
              prefixSame: 77,
              logMode,
              ...(driftFile ? { driftFile } : {}),
            },
            createdAt: "2026-09-30T10:00:01.000Z",
          },
          part("x1", "text", 2, "Продолжаю"),
        ],
      },
    ],
  });

  const mount = (session: SessionDetailDto) => {
    useAppStore.setState({
      settings: { ...DEFAULT_SETTINGS, locale: "ru" as const },
      sessions: [session],
      activeSessionId: "s1",
      activeSession: session,
      sessionLoading: false,
      error: null,
      chatPaneIds: ["s1"],
      focusedPaneIndex: 0,
      unseenFinishedTurns: {},
      sessionDetails: { s1: session },
    });
    return render(
      <MemoryRouter initialEntries={["/chat"]}>
        <I18nProvider>
          <ChatPage />
        </I18nProvider>
      </MemoryRouter>,
    );
  };

  it("says where the head moved and hands over the chat's own log in full mode", async () => {
    const { container } = mount(drifted("full"));
    await expandSteps(container);
    await screen.findByText("Контекст изменился в середине");

    const row = container.querySelector<HTMLElement>("[data-context-drift-id]");
    expect(row).toBeTruthy();
    expect(row?.textContent).toContain("совпало 77 из 81 сообщений, сейчас 85");

    // The bodies behind the warning are one click away, and only that chat's.
    const link = row?.querySelector<HTMLAnchorElement>("a");
    expect(link?.getAttribute("href")).toBe("/api/wire-log/archive?session=s1");
  });

  // The archive is a zip of the whole folder; the event is the one record that
  // says why this request was billed in full. The card that showed the miss
  // names it, or the reader learns a miss happened and then hunts for it.
  it("names the event file the miss was written to", async () => {
    const { container } = mount(drifted("full", "s1/drift-0002-1795205758175.json"));
    await expandSteps(container);
    await screen.findByText("Контекст изменился в середине");

    const row = container.querySelector<HTMLElement>("[data-context-drift-id]");
    expect(row?.textContent).toContain("событие: s1/drift-0002-1795205758175.json");
  });

  it("holds the turn on its own row instead of asking as the agent", async () => {
    const parked = drifted("off");
    const driftPart = parked.messages[1]!.parts[1]!;
    driftPart.payload = {
      ...driftPart.payload,
      requestId: "r1",
      pending: true,
      title: "Контекст изменился в середине хода",
      questions: [
        {
          id: "drift",
          prompt: "Запрос ещё не отправлен. Кэш провайдера отвечает только на неизменное начало.",
          options: [
            { id: "continue", label: "Продолжить" },
            { id: "stop", label: "Остановить ход" },
          ],
        },
      ],
    };
    const { container } = mount(parked);
    await expandSteps(container);
    await screen.findByText("Ход приостановлен");

    // The loop held its own next request: nothing here may read as the model
    // asking the reader a question.
    expect(container.textContent).not.toContain("Вопрос агента");
    expect(screen.getByRole("button", { name: "Остановить ход" })).toBeTruthy();
  });

  /** The same turn, still live, with its drift row answered (or still holding). */
  const liveDrift = (pending: boolean): SessionDetailDto => {
    // A live turn reads the git chip and the provider patch through the api the
    // blanket mock answers with `{}`.
    (api as unknown as Record<string, unknown>).updateSettings = vi.fn(
      async () => DEFAULT_SETTINGS as AppSettings,
    );
    (api as unknown as Record<string, unknown>).gitStatus = vi.fn(async () => null);
    const session = drifted("off");
    session.status = "running";
    const driftPart = session.messages[1]!.parts[1]!;
    driftPart.payload = {
      ...driftPart.payload,
      requestId: "r1",
      pending,
      ...(pending ? {} : { answerSummary: "Продолжить" }),
      questions: [{ id: "drift", prompt: "Запрос ещё не отправлен.", options: [] }],
    };
    return session;
  };

  // The card is answered with "Продолжить" and the loop works on: the run above
  // it keeps the frozen "Работал" it ended with, and the row is not a run — with
  // nothing trailing the timeline, the turn claimed to be over while the agent
  // was busy again (Stop button and all).
  it("keeps saying the agent works after the drift card is answered", async () => {
    const { container } = mount(liveDrift(false));
    await screen.findByText("Контекст изменился в середине");

    expect(container.textContent).toContain("Работаю");
  });

  // The other side of the same row: while it still waits for the reader the
  // agent is parked, so the resumed-work block must not appear under it.
  it("does not claim work over a card still waiting for its answer", async () => {
    const { container } = mount(liveDrift(true));
    await screen.findByText("Ход приостановлен");

    expect(container.textContent).not.toContain("Работаю");
  });

  it("asks for logging instead of offering a download that would be empty", async () => {
    const { container } = mount(drifted("off"));
    await expandSteps(container);
    await screen.findByText("Контекст изменился в середине");

    const row = container.querySelector<HTMLElement>("[data-context-drift-id]");
    expect(row?.querySelector("a")).toBeNull();
    expect(row?.textContent).toContain("включи полное логирование");
  });
});

// The row header is one ellipsized line, so a long shell command lost its own
// text: the body offered the tool's output only, and a row still running could
// not be opened at all.
describe("a call too long for its row", () => {
  const command =
    "cd /c/MyFolder/Proj/scad && npx tsc --noEmit -p tsconfig.json 2>&1 | head -5; PYTHONIOENCODING=utf-8 npx tsx scripts/check.ts";
  const running: SessionDetailDto = {
    ...detail,
    status: "running",
    messages: [
      detail.messages[0]!,
      {
        id: "m1",
        sessionId: "s1",
        role: "assistant",
        createdAt: "2026-09-30T10:00:01.000Z",
        parts: [
          {
            id: "c1",
            messageId: "m1",
            type: "tool_call",
            order: 0,
            payload: { toolCallId: "call_bash", title: `bash ${command}`, status: "in_progress" },
            createdAt: "2026-09-30T10:00:02.000Z",
          },
        ],
      },
    ],
  };

  beforeEach(() => {
    // The agent probe saves a provider patch through this call; the blanket api
    // mock answers `{}`, which would wipe the settings for every chip below.
    (api as unknown as Record<string, unknown>).updateSettings = vi.fn(
      async () => DEFAULT_SETTINGS as AppSettings,
    );
    // Same shape problem: the git chip reads `status.files.length`, and the
    // blanket mock's `{}` is a status without files.
    (api as unknown as Record<string, unknown>).gitStatus = vi.fn(async () => null);
    useAppStore.setState({
      settings: { ...DEFAULT_SETTINGS, locale: "ru" as const },
      sessions: [running],
      activeSessionId: "s1",
      activeSession: running,
      sessionLoading: false,
      error: null,
      chatPaneIds: ["s1"],
      focusedPaneIndex: 0,
      unseenFinishedTurns: {},
      sessionDetails: { s1: running },
    });
  });

  it("opens the running row and shows the whole command", async () => {
    const { container } = render(
      <MemoryRouter initialEntries={["/chat"]}>
        <I18nProvider>
          <ChatPage />
        </I18nProvider>
      </MemoryRouter>,
    );

    await expandSteps(container);
    await screen.findByText(/bash cd \/c\/MyFolder/);
    const row = container.querySelector<HTMLElement>(`.${styles.partToggle}`);
    expect(row).toBeTruthy();
    expect(row!.hasAttribute("disabled")).toBe(false);

    await userEvent.click(row!);
    const body = container.querySelector<HTMLElement>(`.${styles.toolBody}`);
    expect(body?.textContent).toContain(command);
  });
});

// A finished MCP call answered with one line of JSON longer than the collapsed
// hint. The hint is that line clipped to 90 chars, and the body used to drop the
// "duplicate" line — the whole answer — so expanding showed a sentence cut
// mid-word. The arguments the call ran with were never shown at all.
describe("a finished MCP call", () => {
  const answer =
    '{"data":[{"id":0,"uuid":"wt5hqpyih732e6qc71h7wwfs","description":"The private key for the tool"}]}';
  const withCall: SessionDetailDto = {
    ...detail,
    messages: [
      detail.messages[0]!,
      {
        id: "m1",
        sessionId: "s1",
        role: "assistant",
        createdAt: "2026-09-30T10:00:01.000Z",
        parts: [
          {
            id: "c9",
            messageId: "m1",
            type: "tool_call",
            order: 0,
            payload: {
              toolCallId: "call_mcp",
              title: "mcp__coolify__manage_private_key",
              status: "completed",
              raw: {
                toolName: "mcp__coolify__manage_private_key",
                rawInput: { id: 0, description: "The private key" },
                content: [{ type: "content", content: { type: "text", text: answer } }],
              },
            },
            createdAt: "2026-09-30T10:00:02.000Z",
          },
        ],
      },
    ],
  };

  beforeEach(() => {
    (api as unknown as Record<string, unknown>).updateSettings = vi.fn(
      async () => DEFAULT_SETTINGS as AppSettings,
    );
    (api as unknown as Record<string, unknown>).gitStatus = vi.fn(async () => null);
    useAppStore.setState({
      settings: { ...DEFAULT_SETTINGS, locale: "ru" as const },
      sessions: [withCall],
      activeSessionId: "s1",
      activeSession: withCall,
      sessionLoading: false,
      error: null,
      chatPaneIds: ["s1"],
      focusedPaneIndex: 0,
      unseenFinishedTurns: {},
      sessionDetails: { s1: withCall },
    });
  });

  it("shows the arguments it ran with and the whole answer", async () => {
    const { container } = render(
      <MemoryRouter initialEntries={["/chat"]}>
        <I18nProvider>
          <ChatPage />
        </I18nProvider>
      </MemoryRouter>,
    );

    await expandSteps(container);
    await screen.findByText("mcp__coolify__manage_private_key");
    const row = container.querySelector<HTMLElement>(`.${styles.partToggle}`);
    await userEvent.click(row!);

    const body = container.querySelector<HTMLElement>(`.${styles.toolBody}`);
    expect(body?.textContent).toContain("Аргументы вызова");
    expect(body?.textContent).toContain('"description": "The private key"');
    expect(body?.textContent).toContain("Результат");
    expect(body?.textContent).toContain(answer);
  });
});
