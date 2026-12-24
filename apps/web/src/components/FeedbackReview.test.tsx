// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  DEFAULT_SETTINGS,
  type FeedbackActionDto,
  type FeedbackJournalDto,
  type FeedbackThreadDto,
} from "@acpio/shared";
import { useAppStore } from "../lib/store";
import { I18nProvider } from "../lib/i18n";
import { FeedbackReview, type FeedbackController } from "./FeedbackReview";

beforeEach(() => {
  useAppStore.setState({ settings: { ...DEFAULT_SETTINGS, locale: "ru" as const } });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function applyAction(journal: FeedbackJournalDto, action: FeedbackActionDto): FeedbackJournalDto {
  if (action.action === "add") {
    const quote = action.quote?.trim() ?? "";
    const id = `r${journal.threads.length + 1}`;
    return {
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
  }
  const mapThread = (id: string, change: (thread: FeedbackThreadDto) => FeedbackThreadDto) => ({
    ...journal,
    threads: journal.threads.map((thread) => (thread.id === id ? change(thread) : thread)),
  });
  switch (action.action) {
    case "resolve":
      return mapThread(action.threadId, (thread) => ({ ...thread, resolved: true }));
    case "reopen":
      return mapThread(action.threadId, (thread) => ({
        ...thread,
        resolved: false,
        messages: [
          ...thread.messages,
          { role: "human", round: journal.round, text: action.text?.trim() || "Вернуть в работу" },
        ],
      }));
    case "reply":
      return mapThread(action.threadId, (thread) => ({
        ...thread,
        resolved: false,
        messages: [
          ...thread.messages,
          { role: "human", round: journal.round, text: action.text },
        ],
      }));
    case "edit":
      return mapThread(action.threadId, (thread) => {
        let at = -1;
        thread.messages.forEach((message, index) => {
          if (message.role === "human") at = index;
        });
        if (at < 0) return thread;
        return {
          ...thread,
          messages: thread.messages.map((message, index) =>
            index === at ? { ...message, text: action.text } : message,
          ),
        };
      });
    case "delete":
      return { ...journal, threads: journal.threads.filter((t) => t.id !== action.threadId) };
    default:
      return journal;
  }
}

function emptyJournal(file = "reports/analysis.md"): FeedbackJournalDto {
  return { file, journalPath: "reports/analysis.feedback.md", round: 1, threads: [] };
}

function Harness({
  text,
  initial,
  onAction,
}: {
  text: string;
  initial: FeedbackJournalDto;
  onAction?: (action: FeedbackActionDto) => void;
}) {
  const [journal, setJournal] = useState(initial);
  const act = async (action: FeedbackActionDto) => {
    onAction?.(action);
    const next = applyAction(journal, action);
    setJournal(next);
    return next;
  };
  const controller: FeedbackController = { journal, act };
  return (
    <I18nProvider>
      <FeedbackReview text={text} controller={controller} enabled />
    </I18nProvider>
  );
}

describe("FeedbackReview journal layer", () => {
  it("marks overlapping quotes and highlights the pressed thread's quote", async () => {
    const initial: FeedbackJournalDto = {
      ...emptyJournal(),
      threads: [
        {
          id: "r1",
          resolved: false,
          quote: "Первый пункт",
          anchor: {
            quote: "Первый пункт",
            prefix: "Отчёт",
            suffix: "",
            section: "Отчёт",
            rev: "test",
            start: 0,
            end: 12,
            detached: false,
          },
          messages: [{ role: "human", round: 1, text: "Целиком" }],
        },
      ],
    };
    const { container } = render(
      <Harness text={"# Отчёт\n\nПервый пункт\n"} initial={initial} />,
    );
    await waitFor(() =>
      expect(container.querySelector("mark[data-plan-note]")?.textContent).toBe("Первый пункт"),
    );
    const card = container.querySelector<HTMLElement>("[data-feedback-thread='r1']")!;
    expect(card).toBeTruthy();
    // The card hangs right under the paragraph it annotates: a list at the end
    // of the report made the reader scroll back and forth to read the numbers.
    expect(container.querySelector("p [data-feedback-thread='r1']")).toBeTruthy();
    expect(screen.queryByText("Замечания в тексте")).toBeNull();
    fireEvent.mouseOver(card);
    await waitFor(() =>
      expect(
        Array.from(container.querySelectorAll("mark[data-plan-note-hover]"))
          .map((el) => el.textContent)
          .join(""),
      ).toBe("Первый пункт"),
    );
    fireEvent.mouseOut(card, { relatedTarget: document.body });
    await waitFor(() =>
      expect(container.querySelectorAll("mark[data-plan-note-hover]")).toHaveLength(0),
    );
  });

  it("quotes a selection across two paragraphs and adds it as an anchored thread", async () => {
    const onAction = vi.fn();
    const { container } = render(
      <Harness
        text={"# Отчёт\n\nПервая строка\n\nВторая строка\n"}
        initial={emptyJournal()}
        onAction={onAction}
      />,
    );
    await waitFor(() => expect(container.querySelectorAll("p")).toHaveLength(2));
    const [first, second] = Array.from(container.querySelectorAll("p"));
    const range = document.createRange();
    range.setStart(first!.firstChild!, 7);
    range.setEnd(second!.firstChild!, 6);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    fireEvent.mouseUp(first!);

    const composer = await screen.findByRole("dialog", { name: "Комментарий" });
    expect(composer.textContent).toContain("«строка Вторая»");
    fireEvent.change(within(composer).getByRole("textbox"), { target: { value: "Свяжи строки" } });
    fireEvent.click(within(composer).getByRole("button", { name: "Добавить" }));
    await waitFor(() => expect(onAction).toHaveBeenCalled());
    expect(onAction.mock.calls[0]![0]).toEqual(
      expect.objectContaining({
        action: "add",
        text: "Свяжи строки",
        quote: "строка Вторая",
      }),
    );
    selection.removeAllRanges();
    await waitFor(() =>
      expect(
        Array.from(container.querySelectorAll("mark[data-plan-note]"))
          .map((el) => el.textContent)
          .join(""),
      ).toBe("строкаВторая"),
    );
    expect(await screen.findByText("Свяжи строки")).toBeTruthy();
  });

  it("quotes the whole line even when another remark already sits in it", async () => {
    const onAction = vi.fn();
    const initial: FeedbackJournalDto = {
      ...emptyJournal(),
      threads: [
        {
          id: "r1",
          resolved: false,
          quote: "Первый",
          anchor: {
            quote: "Первый",
            prefix: "Отчёт",
            suffix: "пункт",
            section: "Отчёт",
            rev: "test",
            start: 0,
            end: 6,
            detached: false,
          },
          messages: [{ role: "human", round: 1, text: "Уточни" }],
        },
      ],
    };
    const { container } = render(
      <Harness
        text={"# Отчёт\n\nПервый пункт\n"}
        initial={initial}
        onAction={onAction}
      />,
    );
    await waitFor(() => expect(container.querySelector("p mark")).toBeTruthy());
    fireEvent.mouseUp(container.querySelector("p")!);
    const composer = await screen.findByRole("dialog", { name: "Комментарий" });
    expect(composer.textContent).toContain("«Первый пункт»");
    fireEvent.change(within(composer).getByRole("textbox"), {
      target: { value: "На всю строку" },
    });
    fireEvent.click(within(composer).getByRole("button", { name: "Добавить" }));
    await waitFor(() => expect(onAction).toHaveBeenCalled());
    expect(onAction.mock.calls[0]![0]).toEqual(
      expect.objectContaining({ action: "add", quote: "Первый пункт", text: "На всю строку" }),
    );
    await waitFor(() =>
      expect(
        Array.from(container.querySelectorAll("sup[data-plan-note-badge]")).map(
          (el) => el.textContent,
        ),
      ).toEqual(["1", "2"]),
    );
  });

  it("adds a general remark without a quote and shows it in the loose list", async () => {
    const onAction = vi.fn();
    render(<Harness text={"# Отчёт\n\nТекст\n"} initial={emptyJournal()} onAction={onAction} />);
    const input = screen.getByLabelText("Общее замечание");
    fireEvent.change(input, { target: { value: "Вопрос по срокам" } });
    fireEvent.click(screen.getByRole("button", { name: "Добавить" }));
    await waitFor(() => expect(onAction).toHaveBeenCalled());
    expect(onAction.mock.calls[0]![0]).toEqual({ action: "add", text: "Вопрос по срокам" });
    expect(await screen.findByText("Вопрос по срокам")).toBeTruthy();
    expect(screen.getByText("Ждёт агента")).toBeTruthy();
  });

  it("keeps detached remarks in the list and out of the text", async () => {
    const initial: FeedbackJournalDto = {
      ...emptyJournal(),
      threads: [
        {
          id: "r1",
          resolved: false,
          quote: "Пропавший текст",
          anchor: {
            quote: "Пропавший текст",
            prefix: "",
            suffix: "",
            section: "",
            rev: "old",
            start: 0,
            end: 0,
            detached: true,
          },
          messages: [{ role: "human", round: 1, text: "Было в тексте" }],
        },
      ],
    };
    const { container } = render(<Harness text={"# Отчёт\n\nДругой текст\n"} initial={initial} />);
    expect(await screen.findByText("Замечания вне текста")).toBeTruthy();
    expect(screen.getByText("Было в тексте")).toBeTruthy();
    expect(container.querySelector("mark[data-plan-note]")).toBeNull();
    expect(screen.getByText(/Текст не найден после правки/)).toBeTruthy();
  });

  it("lets the person fix a remark before the agent has answered", async () => {
    const onAction = vi.fn();
    const initial: FeedbackJournalDto = {
      ...emptyJournal(),
      threads: [
        {
          id: "r1",
          resolved: false,
          quote: "Первый пункт",
          anchor: {
            quote: "Первый пункт",
            prefix: "Отчёт",
            suffix: "",
            section: "Отчёт",
            rev: "test",
            start: 0,
            end: 12,
            detached: false,
          },
          messages: [{ role: "human", round: 1, text: "Опечатка" }],
        },
      ],
    };
    render(<Harness text={"# Отчёт\n\nПервый пункт\n"} initial={initial} onAction={onAction} />);
    fireEvent.click(await screen.findByRole("button", { name: "Изменить замечание" }));
    const area = screen.getByRole("textbox", { name: "Изменить замечание" });
    fireEvent.keyDown(area, { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "Изменить замечание" })).toBeNull();
    expect(onAction).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Изменить замечание" }));
    const again = screen.getByRole("textbox", { name: "Изменить замечание" });
    fireEvent.change(again, { target: { value: "Исправлено" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(onAction).toHaveBeenCalled());
    expect(onAction.mock.calls[0]![0]).toEqual({
      action: "edit",
      threadId: "r1",
      text: "Исправлено",
    });
    await waitFor(() => expect(screen.getByText("Исправлено")).toBeTruthy());
  });

  it("resolves, reopens and replies in a thread; the status follows the messages", async () => {
    const initial: FeedbackJournalDto = {
      ...emptyJournal(),
      threads: [
        {
          id: "r1",
          resolved: false,
          quote: "Первый пункт",
          anchor: {
            quote: "Первый пункт",
            prefix: "Отчёт",
            suffix: "",
            section: "Отчёт",
            rev: "test",
            start: 0,
            end: 12,
            detached: false,
          },
          messages: [
            { role: "human", round: 1, text: "Уточни" },
            { role: "agent", round: 2, text: "Уточнил" },
          ],
        },
      ],
    };
    render(<Harness text={"# Отчёт\n\nПервый пункт\n"} initial={initial} />);
    await waitFor(() => expect(screen.getByText("Уточнил")).toBeTruthy());
    expect(screen.getByText("Ждёт проверки")).toBeTruthy();
    // Once the agent has answered, the remark is history: no editing it.
    expect(screen.queryByRole("button", { name: "Изменить замечание" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Решено" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Вернуть" })).toBeTruthy());
    expect(screen.queryByText("Ждёт проверки")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Вернуть" }));
    await waitFor(() => expect(screen.getByText("Ждёт агента")).toBeTruthy());
    expect(screen.getByText("Вернуть в работу")).toBeTruthy();

    const input = screen.getByPlaceholderText("Уточнить или ответить…");
    fireEvent.change(input, { target: { value: "Ещё вопрос" } });
    fireEvent.click(screen.getByRole("button", { name: "Ответить" }));
    await waitFor(() => expect(screen.getByText("Ещё вопрос")).toBeTruthy());
  });
});
