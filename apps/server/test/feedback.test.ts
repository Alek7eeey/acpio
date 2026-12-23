import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import type { FeedbackJournalDto } from "@acpio/shared";
import { buildApp, useResetDb } from "./test-utils.js";

let app: FastifyInstance;
let root: string;

beforeEach(async () => {
  app = await buildApp();
  root = fs.mkdtempSync(path.join(os.tmpdir(), "acpio-feedback-"));
  fs.mkdirSync(path.join(root, "docs"), { recursive: true });
  fs.mkdirSync(path.join(root, ".git", "info"), { recursive: true });
  fs.writeFileSync(
    path.join(root, "docs", "guide.md"),
    "# Гид\n\nПервый шаг: сделать раз.\n\nВторой шаг: проверить два.\n",
    "utf8",
  );
});
useResetDb();

afterEach(async () => {
  await app.close();
  fs.rmSync(root, { recursive: true, force: true });
});

async function getFeedback(rel = "docs/guide.md") {
  return app.inject({
    method: "GET",
    url: `/api/feedback?root=${encodeURIComponent(root)}&path=${encodeURIComponent(rel)}`,
  });
}

async function postFeedback(payload: Record<string, unknown>) {
  return app.inject({
    method: "POST",
    url: "/api/feedback",
    payload: { root, path: "docs/guide.md", ...payload },
  });
}

describe("project Markdown feedback", () => {
  it("stores threads in .acpio/feedback, reads agent replies and re-anchors on report edits", async () => {
    const initial = await getFeedback();
    expect(initial.statusCode).toBe(200);
    expect(initial.json()).toMatchObject({
      file: "docs/guide.md",
      journalPath: ".acpio/feedback/docs/guide.feedback.md",
      round: 1,
      threads: [],
    });

    const added = await postFeedback({
      action: "add",
      text: "Расписать первый шаг",
      quote: "Первый шаг: сделать раз.",
      prefix: "Гид",
      suffix: "Второй шаг",
    });
    expect(added.statusCode).toBe(200);
    let journal = added.json() as FeedbackJournalDto;
    expect(journal.threads).toHaveLength(1);
    expect(journal.threads[0]!.anchor?.detached).toBe(false);
    const oldStart = journal.threads[0]!.anchor!.start;
    const journalFile = path.join(root, ".acpio", "feedback", "docs", "guide.feedback.md");
    expect(fs.existsSync(journalFile)).toBe(true);
    expect(fs.readFileSync(path.join(root, ".git", "info", "exclude"), "utf8")).toContain(
      ".acpio/",
    );
    expect(fs.readFileSync(journalFile, "utf8")).toContain("Расписать первый шаг");

    // The agent edits the report and the journal with ordinary file tools.
    fs.writeFileSync(
      path.join(root, "docs", "guide.md"),
      "# Гид\n\nНовый вводный абзац.\n\nПервый шаг: сделать раз.\n\nВторой шаг: проверить два.\n",
      "utf8",
    );
    fs.writeFileSync(
      journalFile,
      fs
        .readFileSync(journalFile, "utf8")
        .replace(
          "Расписать первый шаг\n",
          "Расписать первый шаг\n  - агент · круг 1: Расписал подробно\n",
        ),
      "utf8",
    );
    const next = await getFeedback();
    journal = next.json() as FeedbackJournalDto;
    expect(journal.threads[0]!.messages.at(-1)).toEqual({
      role: "agent",
      round: 1,
      text: "Расписал подробно",
    });
    expect(journal.threads[0]!.anchor?.detached).toBe(false);
    expect(journal.threads[0]!.anchor!.start).toBeGreaterThan(oldStart);

    const replied = await postFeedback({
      action: "reply",
      threadId: "r1",
      text: "Добавь ещё пример",
    });
    expect(replied.statusCode).toBe(200);
    journal = replied.json() as FeedbackJournalDto;
    expect(journal.threads[0]!.messages).toHaveLength(3);

    const resolved = await postFeedback({ action: "resolve", threadId: "r1" });
    expect((resolved.json() as FeedbackJournalDto).threads[0]!.resolved).toBe(true);
    const reopened = await postFeedback({
      action: "reopen",
      threadId: "r1",
      text: "Рано закрыли",
    });
    journal = reopened.json() as FeedbackJournalDto;
    expect(journal.threads[0]!.resolved).toBe(false);
    expect(journal.threads[0]!.messages.at(-1)).toMatchObject({
      role: "human",
      text: "Рано закрыли",
    });

    const round = await postFeedback({ action: "next_round" });
    expect((round.json() as FeedbackJournalDto).round).toBe(2);

    // A rewrite that removes the quote detaches the anchor instead of moving it.
    fs.writeFileSync(path.join(root, "docs", "guide.md"), "# Гид\n\nСовсем другой текст.\n", "utf8");
    const detached = await getFeedback();
    expect((detached.json() as FeedbackJournalDto).threads[0]!.anchor).toMatchObject({
      quote: "Первый шаг: сделать раз.",
      detached: true,
    });
  });

  it("refuses paths outside the project and non-Markdown files", async () => {
    const outside = await app.inject({
      method: "GET",
      url: `/api/feedback?root=${encodeURIComponent(root)}&path=${encodeURIComponent("../outside.md")}`,
    });
    expect(outside.statusCode).toBe(400);
    fs.writeFileSync(path.join(root, "docs", "notes.txt"), "text\n", "utf8");
    const notMd = await app.inject({
      method: "GET",
      url: `/api/feedback?root=${encodeURIComponent(root)}&path=${encodeURIComponent("docs/notes.txt")}`,
    });
    expect(notMd.statusCode).toBe(400);
    const missing = await getFeedback("docs/missing.md");
    expect(missing.statusCode).toBe(400);
  });
});
