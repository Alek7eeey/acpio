import { describe, expect, it } from "vitest";
import { answerOutcomeFromText, formatQuestionNote } from "./questionRelay.js";

// The payload shapes the two question cards write: a form elicitation from
// `ask`/`ask_human` and an agent's `ask_question`.
const ONE_WITH_OPTIONS = {
  title: "Which database?",
  questions: [
    {
      id: "db",
      prompt: "Which database?",
      options: [
        { id: "pg", label: "Postgres" },
        { id: "sq", label: "SQLite" },
      ],
      freeTextField: "db__other",
      freeTextLabel: "Other",
    },
  ],
};

describe("question relay: the note to the orchestrator", () => {
  it("names the chat, the question and its options, and how to answer", () => {
    const note = formatQuestionNote({
      locale: "ru",
      chatName: "Воркер",
      chatId: "c1",
      payload: ONE_WITH_OPTIONS,
    });
    expect(note).toContain("«Воркер» (id c1) спрашивает");
    expect(note).toContain("Which database?");
    expect(note).toContain("Postgres / SQLite");
    expect(note).toContain('chat_send(chatId: "c1"');
    expect(note).toContain("ask_human");
    // The card's message repeats the single question — said once, not twice.
    expect(note.match(/Which database\?/g)?.length).toBe(1);
  });

  it("lists several questions one per line and asks for one answer line each", () => {
    const note = formatQuestionNote({
      locale: "en",
      chatName: "Worker",
      chatId: "c2",
      payload: {
        title: "2 questions before I continue.",
        questions: [
          { id: "a", prompt: "Which db?", options: [{ id: "1", label: "Postgres" }] },
          { id: "b", prompt: "Run migrations?", options: [{ id: "1", label: "yes" }, { id: "2", label: "no" }] },
        ],
      },
    });
    expect(note).toContain("2 questions before I continue.");
    expect(note).toContain("1. Which db?");
    expect(note).toContain("2. Run migrations?");
    expect(note).toContain("one per line");
  });
});

describe("question relay: the orchestrator's words back into an answer", () => {
  it("picks an option by its label or id", () => {
    const byLabel = answerOutcomeFromText(ONE_WITH_OPTIONS, "Postgres") as {
      outcome: { outcome: string; answers: Array<{ questionId: string; selectedOptionIds: string[] }> };
    };
    expect(byLabel.outcome.outcome).toBe("answered");
    expect(byLabel.outcome.answers).toEqual([{ questionId: "db", selectedOptionIds: ["pg"] }]);

    const byId = answerOutcomeFromText(ONE_WITH_OPTIONS, " sq ") as typeof byLabel;
    expect(byId.outcome.answers[0]?.selectedOptionIds).toEqual(["sq"]);
  });

  it("keeps the words as the answer when the card takes free text", () => {
    const out = answerOutcomeFromText(ONE_WITH_OPTIONS, "DuckDB, we only need a file") as {
      outcome: { answers: Array<{ questionId: string; selectedOptionIds: string[]; freeText?: string }> };
    };
    expect(out.outcome.answers).toEqual([
      { questionId: "db", selectedOptionIds: [], freeText: "DuckDB, we only need a file" },
    ]);
  });

  it("answers a plain text question with the words themselves", () => {
    const out = answerOutcomeFromText(
      { title: "Name?", questions: [{ id: "answer", prompt: "Name?", options: [], textInput: true }] },
      "acpio",
    ) as { outcome: { answers: Array<{ questionId: string; freeText?: string }> } };
    expect(out.outcome.answers).toEqual([{ questionId: "answer", selectedOptionIds: [], freeText: "acpio" }]);
  });

  it("refuses a card that offers neither an option nor free text, naming the options", () => {
    const closed = {
      title: "Pick",
      questions: [{ id: "q", prompt: "Pick", options: [{ id: "1", label: "да" }, { id: "2", label: "нет" }] }],
    };
    expect(() => answerOutcomeFromText(closed, "пожалуй")).toThrow(/да \/ нет/);
    // A sentence around one option still names that option.
    const out = answerOutcomeFromText(closed, "думаю, да") as {
      outcome: { answers: Array<{ selectedOptionIds: string[] }> };
    };
    expect(out.outcome.answers[0]?.selectedOptionIds).toEqual(["1"]);
    // Both options in one sentence: the orchestrator has to choose.
    expect(() => answerOutcomeFromText(closed, "да или нет")).toThrow(/нескольким вариантам/);
  });

  it("answers several questions by lines, in the card's order", () => {
    const payload = {
      title: "2 questions",
      questions: [
        { id: "a", prompt: "Which db?", options: [{ id: "1", label: "Postgres" }] },
        { id: "b", prompt: "Run migrations?", options: [], textInput: true },
      ],
    };
    const out = answerOutcomeFromText(payload, "Postgres\nда, сразу") as {
      outcome: { answers: Array<{ questionId: string; selectedOptionIds: string[]; freeText?: string }> };
    };
    expect(out.outcome.answers).toEqual([
      { questionId: "a", selectedOptionIds: ["1"] },
      { questionId: "b", selectedOptionIds: [], freeText: "да, сразу" },
    ]);
    expect(() => answerOutcomeFromText(payload, "Postgres")).toThrow(/по строке на каждый/);
  });
});
