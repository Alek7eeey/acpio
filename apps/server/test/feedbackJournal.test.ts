import { describe, expect, it } from "vitest";
import {
  addFeedbackThread,
  deleteFeedbackThread,
  editFeedbackThread,
  incrementFeedbackRound,
  makeFeedbackAnchor,
  parseFeedbackJournal,
  reconcileFeedbackAnchor,
  reopenFeedbackThread,
  renderFeedbackJournal,
  replyFeedbackThread,
  resolveFeedbackThread,
  type FeedbackJournalState,
} from "../src/services/feedbackJournal.js";

const report = [
  "# План",
  "",
  "Первый абзац: проверка только тестами.",
  "",
  "Второй абзац про приёмку.",
  "",
].join("\n");

function anchorFor(quote: string, prefix = "", suffix = "", text = report) {
  return makeFeedbackAnchor(text, { quote, prefix, suffix });
}

describe("feedback journal format", () => {
  it("round-trips threads, anchors, rounds and checkboxes through Markdown", () => {
    let state: FeedbackJournalState = { round: 1, threads: [] };
    const first = addFeedbackThread(state, report, {
      text: "Шаг 2 расписать подробнее.",
      quote: "проверка только тестами",
      prefix: "Первый абзац:",
      suffix: ".",
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    state = first.journal;
    const second = addFeedbackThread(state, report, { text: "Общий вопрос по срокам.", quote: "" });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    state = second.journal;
    expect(resolveFeedbackThread(state, "r1").ok).toBe(true);
    const md = renderFeedbackJournal({
      file: "reports/analysis.md",
      journalPath: "reports/analysis.feedback.md",
      ...state,
    });
    expect(md).toContain("- [x] r1 · «проверка только тестами»");
    expect(md).toContain("- [ ] r2 · общее");
    expect(md).toContain("человек · круг 1: Шаг 2 расписать подробнее.");
    expect(md).toContain("acpio:anchor");
    const parsed = parseFeedbackJournal(md);
    expect(parsed.round).toBe(1);
    expect(parsed.threads).toHaveLength(2);
    expect(parsed.threads[0]!.resolved).toBe(true);
    expect(parsed.threads[0]!.anchor?.quote).toBe("проверка только тестами");
    expect(parsed.threads[0]!.anchor?.detached).toBe(false);
    expect(parsed.threads[1]!.anchor).toBeNull();
    expect(parsed.threads[1]!.messages[0]!.text).toBe("Общий вопрос по срокам.");
  });

  it("reads an agent's reply and round edited straight into the file", () => {
    const md = [
      "# Замечания к reports/analysis.md",
      "",
      "<!-- acpio:feedback round=2 -->",
      "",
      "- [ ] r1 · «проверка только тестами»",
      "  - человек · круг 1: Проверь ещё и вручную",
      "  - агент · круг 2: Добавил ручную проверку в план",
      "",
    ].join("\n");
    const parsed = parseFeedbackJournal(md);
    expect(parsed.round).toBe(2);
    expect(parsed.threads[0]!.messages).toEqual([
      { role: "human", round: 1, text: "Проверь ещё и вручную" },
      { role: "agent", round: 2, text: "Добавил ручную проверку в план" },
    ]);
  });

  it("keeps old flat feedback readable as general threads", () => {
    const md = [
      "# Замечания к reports/analysis.md",
      "",
      "Стадия «Аналитика и план» не одобрена человеком.",
      "",
      "- «проверка только тестами»: расписать подробнее",
      "- общий вопрос",
      "",
    ].join("\n");
    const parsed = parseFeedbackJournal(md);
    expect(parsed.threads).toHaveLength(2);
    expect(parsed.threads[0]!.quote).toBe("проверка только тестами");
    expect(parsed.threads[0]!.messages[0]!.text).toBe("расписать подробнее");
    expect(parsed.threads[1]!.messages[0]!.text).toBe("общий вопрос");
  });
});

describe("feedback anchors", () => {
  it("moves a quote's offsets after an edit above it", () => {
    const anchor = anchorFor("проверка только тестами", "Первый абзац:", ".");
    expect(anchor.detached).toBe(false);
    const edited = report.replace("# План\n", "# План\n\nНовый длинный абзац перед всем.\n\nЕщё один.\n");
    const next = reconcileFeedbackAnchor(anchor, edited);
    expect(next.detached).toBe(false);
    expect(next.quote).toBe("проверка только тестами");
    expect(next.start).toBeGreaterThan(anchor.start);
    expect(next.rev).not.toBe(anchor.rev);
    expect(next.prefix).toContain("Первый абзац:");
  });

  it("detaches a quote when the text was deleted instead of guessing", () => {
    const anchor = anchorFor("проверка только тестами", "Первый абзац:", ".");
    const edited = report.replace("проверка только тестами", "другая проверка");
    const next = reconcileFeedbackAnchor(anchor, edited);
    expect(next.detached).toBe(true);
    expect(next.quote).toBe("проверка только тестами");
  });

  it("marks a repeated quote as detached when context can no longer choose", () => {
    const text = [
      "# Отчёт",
      "",
      "А Повтор здесь. Первый хвост.",
      "",
      "Б Повтор здесь. Второй хвост.",
      "",
    ].join("\n");
    const anchor = makeFeedbackAnchor(text, {
      quote: "Повтор здесь.",
      prefix: "А",
      suffix: "Первый",
    });
    expect(anchor.detached).toBe(false);
    expect(anchor.start).toBeLessThan(text.indexOf("Б"));
    const rewritten = [
      "# Отчёт",
      "",
      "В Повтор здесь. Третий хвост.",
      "",
      "Г Повтор здесь. Четвёртый хвост.",
      "",
    ].join("\n");
    const next = reconcileFeedbackAnchor(anchor, rewritten);
    expect(next.detached).toBe(true);
  });

  it("does not attach a brand-new ambiguous quote without context", () => {
    const text = "Повтор и Повтор.";
    const anchor = makeFeedbackAnchor(text, { quote: "Повтор" });
    expect(anchor.detached).toBe(true);
    expect(reconcileFeedbackAnchor(anchor, text).detached).toBe(true);
  });
});

describe("feedback thread operations", () => {
  it("adds, edits, replies, resolves, reopens and deletes by the person's rules", () => {
    let state: FeedbackJournalState = { round: 1, threads: [] };
    const added = addFeedbackThread(state, report, { text: "Поправить", quote: "" });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    state = added.journal;
    expect(editFeedbackThread(state, "r1", "Поправить точнее").ok).toBe(true);
    expect(state.threads[0]!.messages[0]!.text).toBe("Поправить точнее");
    expect(replyFeedbackThread(state, "r1", "Уточнение").ok).toBe(true);
    expect(state.threads[0]!.messages).toHaveLength(2);
    expect(resolveFeedbackThread(state, "r1").ok).toBe(true);
    expect(state.threads[0]!.resolved).toBe(true);
    expect(reopenFeedbackThread(state, "r1", "Ещё вопрос").ok).toBe(true);
    expect(state.threads[0]!.resolved).toBe(false);
    expect(state.threads[0]!.messages.at(-1)).toMatchObject({ role: "human", text: "Ещё вопрос" });
    state.threads[0]!.messages.push({ role: "agent", round: 1, text: "Ответ" });
    expect(deleteFeedbackThread(state, "r1").ok).toBe(false);
    expect(editFeedbackThread(state, "r1", "нельзя").ok).toBe(false);
    expect(incrementFeedbackRound(state).round).toBe(2);
  });
});
