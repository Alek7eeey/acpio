// The orchestrator's stage chats and its several tasks: a return to a stage
// continues that stage's chat (its context is already assembled there) instead
// of opening another, and the board tools address a chat by the task the chat
// belongs to — never by "the first open task".

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { boardColumn } from "@acpio/shared";
import type { BoardTaskDto, SessionDetailDto, SessionDto, WorkspaceDto } from "@acpio/shared";
import { buildApp, useResetDb } from "./test-utils.js";
import { db } from "../src/db/client.js";
import { sessions as sessionsTable } from "../src/db/schema.js";
import { disposeRuntime, runBoardOp, runPrompt, setAgentAvailable } from "../src/acp/sessionManager.js";
import * as boardWs from "../src/services/boardWorkspaces.js";
import { createSession, getSessionDetail, updateSession } from "../src/services/sessions.js";

const FAKE_AGENT = fileURLToPath(new URL("./fake-agent.mjs", import.meta.url));

let app: FastifyInstance;
let tmp: string;
let prevContextRoot: string | undefined;

async function newBoard(cwd: string): Promise<string> {
  const res = await app.inject({ method: "POST", url: "/api/boards", payload: { name: "Доска" } });
  const board = res.json() as { id: string };
  const put = await app.inject({
    method: "PUT",
    url: `/api/boards/${board.id}/folders`,
    payload: { cwds: [cwd] },
  });
  expect(put.statusCode).toBe(200);
  return board.id;
}

async function createWorkspace(cwd: string): Promise<WorkspaceDto> {
  const res = await app.inject({ method: "POST", url: "/api/workspaces", payload: { cwd } });
  expect(res.statusCode).toBe(200);
  return res.json() as WorkspaceDto;
}

/** Point the omp adapter at the deterministic fake agent. */
async function connectAgent() {
  setAgentAvailable("omp", true);
  await app.inject({
    method: "PUT",
    url: "/api/settings",
    payload: {
      connectedProvider: "omp",
      defaultProvider: "omp",
      ompCommand: process.execPath,
      ompArgs: [FAKE_AGENT],
    },
  });
}

async function newCard(boardId: string, cwd: string, title: string): Promise<SessionDto> {
  const res = await app.inject({
    method: "POST",
    url: "/api/sessions",
    payload: { boardId, cwd, provider: "omp", title, taskDescription: "сделать" },
  });
  expect(res.statusCode).toBe(200);
  return res.json() as SessionDto;
}

function userTexts(detail: SessionDetailDto | null): string[] {
  return (detail?.messages ?? [])
    .filter((m) => m.role === "user")
    .map((m) => m.parts.filter((p) => p.type === "text").map((p) => String(p.payload?.text ?? "")).join("\n"));
}

/** Poll the chat until a user message carries `needle` (runPrompt is fire-and-forget). */
async function waitForUserText(sessionId: string, needle: string): Promise<SessionDetailDto> {
  const deadline = Date.now() + 10_000;
  let last: SessionDetailDto | null = null;
  while (Date.now() < deadline) {
    last = await getSessionDetail(sessionId);
    if (userTexts(last).some((t) => t.includes(needle))) return last!;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error(`no user message with «${needle}» in ${sessionId}: ${JSON.stringify(userTexts(last))}`);
}

/** Poll the chat until `cond` holds on its detail. */
async function waitForDetail(
  sessionId: string,
  cond: (detail: SessionDetailDto) => boolean,
): Promise<SessionDetailDto> {
  const deadline = Date.now() + 10_000;
  let last: SessionDetailDto | null = null;
  while (Date.now() < deadline) {
    last = await getSessionDetail(sessionId);
    if (last && cond(last)) return last;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error(`condition not met in ${sessionId} (status ${last?.status ?? "none"})`);
}

function allTexts(detail: SessionDetailDto | null): string[] {
  return (detail?.messages ?? []).flatMap((m) =>
    m.parts.filter((p) => p.type === "text").map((p) => String(p.payload?.text ?? "")),
  );
}

/** The question the chat is parked on, if any. */
function openQuestion(detail: SessionDetailDto | null) {
  for (const m of detail?.messages ?? []) {
    for (const p of m.parts) {
      if (p.type === "question" && p.payload.pending) return p;
    }
  }
  return null;
}

describe("board orchestrator: stage chats and several tasks", () => {
  beforeEach(async () => {
    app = await buildApp();
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "acpio-bo-"));
    prevContextRoot = process.env.ACPIO_TASK_CONTEXT_DIR;
    process.env.ACPIO_TASK_CONTEXT_DIR = path.join(tmp, "task-context");
  });
  // After `buildApp` — the wipe needs the tables the schema just created.
  useResetDb();
  afterEach(async () => {
    for (const row of await db.select({ id: sessionsTable.id }).from(sessionsTable)) disposeRuntime(row.id);
    await app.close();
    if (prevContextRoot === undefined) delete process.env.ACPIO_TASK_CONTEXT_DIR;
    else process.env.ACPIO_TASK_CONTEXT_DIR = prevContextRoot;
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      /* junctions on Windows may hold the dir for a moment */
    }
  });

  it("a return to a stage continues that stage's chat instead of opening another", async () => {
    const cwd = path.join(tmp, "ws");
    fs.mkdirSync(cwd, { recursive: true });
    await createWorkspace(cwd);
    await connectAgent();
    const boardId = await newBoard(cwd);
    const card = await newCard(boardId, cwd, "Задача");
    const task = (await boardWs.getTask(card.id))!;
    const move = async (to: string, note?: string) => {
      const res = await app.inject({
        method: "POST",
        url: `/api/tasks/${task.id}/stage`,
        payload: { to, ...(note ? { note } : {}) },
      });
      expect(res.statusCode).toBe(200);
      return res.json() as { chatId?: string; task: BoardTaskDto };
    };

    const analytics = await move("analytics");
    const dev = await move("development");
    expect(dev.chatId).toBeTruthy();
    expect(dev.chatId).not.toBe(analytics.chatId);
    await move("acceptance");

    // acceptance → development: the development chat gets the person's words.
    const back = await move("development", "Сделай кнопку меню вставок");
    expect(back.task.nodeId).toBe("development");
    expect(back.chatId).toBe(dev.chatId);
    const withNote = await waitForUserText(dev.chatId!, "Сделай кнопку меню вставок");
    const note = withNote.messages.find(
      (m) => m.role === "user" && m.parts.some((p) => String(p.payload?.text ?? "").includes("Сделай кнопку меню вставок")),
    );
    expect(note?.origin).toBe("orchestrator");

    // A return with no note still says why the chat was woken.
    await move("acceptance");
    const backDefault = await move("development");
    expect(backDefault.chatId).toBe(dev.chatId);
    await waitForUserText(
      dev.chatId!,
      "Задача вернулась на стадию «Разработка и проверка на живую» с «Приёмка»",
    );

    // «Разработка» has one chat: the returns never opened another.
    const devChats = (await db.select().from(sessionsTable)).filter(
      (s) => s.taskId === task.id && s.nodeId === "development",
    );
    expect(devChats.map((s) => s.id)).toEqual([dev.chatId]);
  });

  it("a stage chat is continued while the cache is warm or the context small", () => {
    const now = Date.parse("2026-01-01T12:00:00Z");
    const big = { contextWindow: 1_000_000, usedTokens: 600_000 };
    // Warm: minutes after the stage chat's last turn its prefix is still cached.
    expect(boardWs.reuseStageChat({ usage: big, lastMessageAt: "2026-01-01T11:57:00Z" }, now)).toBe(true);
    // Cold: the same 600k would be billed in full — a fresh chat reads the reports instead.
    expect(boardWs.reuseStageChat({ usage: big, lastMessageAt: "2026-01-01T06:00:00Z" }, now)).toBe(false);
    // Cold but small (the usual 100–200k stage chat): continuing still beats rebuilding.
    expect(
      boardWs.reuseStageChat(
        { usage: { contextWindow: 1_000_000, usedTokens: 170_000 }, lastMessageAt: "2026-01-01T06:00:00Z" },
        now,
      ),
    ).toBe(true);
    // Nearly full: even warm it would compact within the first turns.
    expect(
      boardWs.reuseStageChat(
        { usage: { contextWindow: 1_000_000, usedTokens: 850_000 }, lastMessageAt: "2026-01-01T11:59:00Z" },
        now,
      ),
    ).toBe(false);
    // No usage reported: the history is the only context there is — keep it.
    expect(boardWs.reuseStageChat({ usage: null, lastMessageAt: "2026-01-01T06:00:00Z" }, now)).toBe(true);
  });

  it("a nearly full stage chat is left behind: the return opens a fresh chat with the return brief", async () => {
    const cwd = path.join(tmp, "ws");
    fs.mkdirSync(cwd, { recursive: true });
    await createWorkspace(cwd);
    await connectAgent();
    const boardId = await newBoard(cwd);
    const card = await newCard(boardId, cwd, "Задача");
    const task = (await boardWs.getTask(card.id))!;
    const move = async (to: string) => {
      const res = await app.inject({ method: "POST", url: `/api/tasks/${task.id}/stage`, payload: { to } });
      expect(res.statusCode).toBe(200);
      return res.json() as { chatId?: string };
    };
    await move("analytics");
    const dev = await move("development");
    await move("acceptance");
    // The development chat ended its stage at 90% of the window.
    await db
      .update(sessionsTable)
      .set({ usage: { contextWindow: 1_000_000, usedTokens: 900_000 } })
      .where(eq(sessionsTable.id, dev.chatId!));

    const back = await move("development");
    expect(back.chatId).toBeTruthy();
    expect(back.chatId).not.toBe(dev.chatId);
    const fresh = await getSessionDetail(back.chatId!);
    expect(fresh?.taskId).toBe(task.id);
    expect(fresh?.nodeId).toBe("development");
    await waitForUserText(
      back.chatId!,
      "Задача вернулась на стадию «Разработка и проверка на живую» с «Приёмка»",
    );
  });

  it("an orchestrator that leads several tasks works with the chats of each", async () => {
    const cwd = path.join(tmp, "ws");
    fs.mkdirSync(cwd, { recursive: true });
    await createWorkspace(cwd);
    await connectAgent();
    const boardId = await newBoard(cwd);
    const lead = await newCard(boardId, cwd, "Оркестратор");
    const other = await boardWs.createTask({ boardId, cwd, title: "Вторая", leadSessionId: lead.id });
    await boardWs.moveTaskStage(other.id, "development", { by: "human" });
    const chat = await createSession({ title: "Разработка · Вторая", provider: "omp", cwd, mode: "agent" });
    await boardWs.tagSession(chat.id, { taskId: other.id, nodeId: "development", parentSessionId: null });

    // chat_send reaches the chat of the second task (it used to be refused as
    // "не принадлежит задаче <первая>").
    const sent = await runBoardOp({ sessionId: lead.id }, { op: "chat_send", chatId: chat.id, text: "Продолжи с места остановки" });
    expect(String((sent as { text?: string }).text)).toContain(chat.id);

    // spawn_chat names the task: with two tasks "the first open" is a guess.
    const spawned = await runBoardOp({ sessionId: lead.id }, { op: "spawn_chat", taskId: other.id, brief: "Проверь сборку" });
    const childId = String((spawned as { chatId?: string }).chatId);
    expect((await getSessionDetail(childId))?.taskId).toBe(other.id);

    // Ops that do not name their task refuse to guess when several are open.
    await expect(runBoardOp({ sessionId: lead.id }, { op: "lease_env" })).rejects.toThrow(/несколько задач/);

    // A chat of a task this orchestrator does not lead is refused.
    const otherLead = await newCard(boardId, cwd, "Другой оркестратор");
    const foreignTask = await boardWs.createTask({ boardId, cwd, title: "Чужая", leadSessionId: otherLead.id });
    const foreign = await createSession({ title: "Разработка · Чужая", provider: "omp", cwd, mode: "agent" });
    await boardWs.tagSession(foreign.id, { taskId: foreignTask.id, nodeId: "development", parentSessionId: null });
    await expect(
      runBoardOp({ sessionId: lead.id }, { op: "chat_send", chatId: foreign.id, text: "Чужое" }),
    ).rejects.toThrow(/не принадлежит/);
  });

  it("a card whose chat leads several tasks keeps its orchestrator badge and reads their life", async () => {
    const cwd = path.join(tmp, "ws");
    fs.mkdirSync(cwd, { recursive: true });
    await createWorkspace(cwd);
    const boardId = await newBoard(cwd);
    const lead = await newCard(boardId, cwd, "Оркестратор");
    const other = await boardWs.createTask({ boardId, cwd, title: "Вторая", leadSessionId: lead.id });
    await boardWs.moveTaskStage(other.id, "analytics", { by: "human" });
    const chat = await createSession({ title: "Аналитика · Вторая", provider: "omp", cwd, mode: "agent" });
    await boardWs.tagSession(chat.id, { taskId: other.id, nodeId: "analytics", parentSessionId: null });
    await updateSession(chat.id, { status: "running" });
    // Its own card task is closed while it still leads the second one.
    await boardWs.closeTask(lead.id, "human", "");

    const cards = (await app.inject({ method: "GET", url: `/api/sessions?boardId=${boardId}` })).json() as SessionDto[];
    const row = cards.find((c) => c.id === lead.id)!;
    expect(row.orchestrator).toBe(true);
    expect(row.status).toBe("running");
    const detail = (await app.inject({ method: "GET", url: `/api/sessions/${lead.id}` })).json() as SessionDto;
    expect(detail.orchestrator).toBe(true);
  });

  it("a child chat's question is relayed to the orchestrator, and its chat_send is the answer", async () => {
    const cwd = path.join(tmp, "ws");
    fs.mkdirSync(cwd, { recursive: true });
    await createWorkspace(cwd);
    await connectAgent();
    const boardId = await newBoard(cwd);
    const lead = await newCard(boardId, cwd, "Оркестратор");

    // The child asks on its first turn (`ELICIT:` is the fake agent's question
    // card) and stays parked on it.
    const spawned = await runBoardOp({ sessionId: lead.id }, { op: "spawn_chat", brief: "ELICIT:Which branch?" });
    const childId = String((spawned as { chatId?: string }).chatId);
    await waitForDetail(childId, (d) => d.status === "waiting" && Boolean(openQuestion(d)));

    // The orchestrator wakes on the question itself — it does not have to be
    // watching the child chat: the note names the chat, the question and its
    // options, and the one way to answer.
    const woken = await waitForUserText(lead.id, "Which branch?");
    const note = userTexts(woken).find((t) => t.includes("Which branch?"))!;
    expect(note).toContain(childId);
    expect(note).toContain("Pick one");
    expect(note).toContain("red / green");
    expect(note).toContain("chat_send");

    // The orchestrator's message answers the question: the child's parked card
    // takes it and the turn runs on with that answer.
    const answered = await runBoardOp({ sessionId: lead.id }, { op: "chat_send", chatId: childId, text: "green" });
    expect(String((answered as { text?: string }).text)).toContain("Ответ передан");
    const done = await waitForDetail(
      childId,
      (d) => d.status === "idle" && allTexts(d).some((t) => t.includes('"answer":"green"')),
    );
    expect(openQuestion(done)).toBeNull();
  });

  it("a note landing in a chat parked on a question keeps its row waiting and the card in wait", async () => {
    const cwd = path.join(tmp, "ws");
    fs.mkdirSync(cwd, { recursive: true });
    await createWorkspace(cwd);
    await connectAgent();
    const boardId = await newBoard(cwd);
    const lead = await newCard(boardId, cwd, "Оркестратор");

    await app.inject({
      method: "POST",
      url: `/api/sessions/${lead.id}/prompt`,
      payload: { text: "ELICIT-ASK:Approve?|yes;no" },
    });
    await waitForDetail(lead.id, (d) => d.status === "waiting" && Boolean(openQuestion(d)));

    // A child's turn-done note: it only queues behind the open question.
    await runPrompt(lead.id, "[Чат] «Дочерний» закончил ход (status idle).", {
      provider: "omp",
      cwd,
      mode: "agent",
      delivery: "afterStep",
      backgroundJobNote: true,
    });

    const detail = (await app.inject({ method: "GET", url: `/api/sessions/${lead.id}` })).json() as SessionDetailDto;
    expect(detail.status).toBe("waiting");
    expect(openQuestion(detail)?.payload.pending).toBe(true);
    const cards = (await app.inject({ method: "GET", url: `/api/sessions?boardId=${boardId}` })).json() as SessionDto[];
    expect(boardColumn(cards.find((c) => c.id === lead.id)!)).toBe("wait");
  });
});
