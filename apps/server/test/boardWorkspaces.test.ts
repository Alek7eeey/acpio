// Board workspaces through the doors the UI uses: a workspace folder (its own
// text + port range), a task created from the board form, the task's flow
// (edges, gates, drafts), its environment (pool folder + port leases) and the
// card the board reads back.

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { FlowBody, FlowTemplateDto, SessionDto, TaskDetailDto, WorkspaceDto, WsServerEvent } from "@acpio/shared";
import { canonicalCwd } from "@acpio/shared";
import { buildApp, useResetDb } from "./test-utils.js";
import { db } from "../src/db/client.js";
import { sessions as sessionsTable } from "../src/db/schema.js";
import { disposeRuntime, runBoardOp } from "../src/acp/sessionManager.js";
import * as boardWs from "../src/services/boardWorkspaces.js";
import { enrichBoardCards } from "../src/services/boardCards.js";
import {
  claimBoardTaskTurn,
  createSession,
  listBoardSessions,
  updateSession,
} from "../src/services/sessions.js";
import { ensureSchema } from "../src/db/ensureSchema.js";
import { addWsClient } from "../src/services/wsHub.js";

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

async function newCard(boardId: string, cwd: string, title: string): Promise<SessionDto> {
  const res = await app.inject({
    method: "POST",
    url: "/api/sessions",
    payload: { boardId, cwd, provider: "builtin", title, taskDescription: "сделать" },
  });
  expect(res.statusCode).toBe(200);
  return res.json() as SessionDto;
}

describe("board workspaces", () => {
  beforeEach(async () => {
    app = await buildApp();
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "acpio-bw-"));
    prevContextRoot = process.env.ACPIO_TASK_CONTEXT_DIR;
    process.env.ACPIO_TASK_CONTEXT_DIR = path.join(tmp, "task-context");
  });
  // After `buildApp` — the wipe needs the tables the schema just created.
  useResetDb();
  afterEach(async () => {
    // A plain chat opened here fires a warm-up that outlives the test: dispose
    // its runtime while the folder is still there, or the late warm failure
    // logs after the worker has gone (EnvironmentTeardownError).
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

  it("a board card is a task with its context folder and flow version", async () => {
    const cwd = path.join(tmp, "ws");
    fs.mkdirSync(cwd, { recursive: true });
    await createWorkspace(cwd);
    const boardId = await newBoard(cwd);
    const card = await newCard(boardId, cwd, "Первая");

    const detail = await app.inject({ method: "GET", url: `/api/tasks/${card.id}` });
    expect(detail.statusCode).toBe(200);
    const dto = detail.json() as TaskDetailDto;
    expect(dto.task.leadSessionId).toBe(card.id);
    expect(dto.task.flowVersion).toBe(1);
    expect(dto.chats.map((c) => c.id)).toContain(card.id);
    // Each task has its own link in the workspace root — `.acpio/tasks/<id>`;
    // the single `.acpio/context` belongs to env clones, not to the root.
    expect(fs.existsSync(path.join(cwd, ".acpio", "tasks", card.id, "brief.md"))).toBe(true);
    expect(fs.existsSync(path.join(cwd, ".acpio", "tasks", card.id, "flow.md"))).toBe(true);
    expect(fs.existsSync(path.join(cwd, ".acpio", "context"))).toBe(false);
    const other = await newCard(boardId, cwd, "Вторая");
    expect(fs.existsSync(path.join(cwd, ".acpio", "tasks", other.id, "brief.md"))).toBe(true);
    expect(fs.existsSync(path.join(cwd, ".acpio", "tasks", card.id, "brief.md"))).toBe(true);

    // A context file opens from the task card by its relative path; the task's
    // context folder is the border it cannot cross.
    const brief = await app.inject({ method: "GET", url: `/api/tasks/${card.id}/context-file?path=brief.md` });
    expect(brief.statusCode).toBe(200);
    expect(brief.body).toContain("Первая");
    const escape = await app.inject({ method: "GET", url: `/api/tasks/${card.id}/context-file?path=../../outside.txt` });
    expect(escape.statusCode).toBe(400);
    const missing = await app.inject({ method: "GET", url: `/api/tasks/${card.id}/context-file?path=nope.md` });
    expect(missing.statusCode).toBe(404);

    // The board list carries the task link and the lead for the card.
    const list = await app.inject({ method: "GET", url: `/api/sessions?boardId=${boardId}` });
    const cards = list.json() as SessionDto[];
    const mine = cards.find((c) => c.id === card.id)!;
    expect(mine.taskId).toBe(dto.task.id);
    expect(mine.leadSessionId).toBe(card.id);
  });

  it("lists the task's own context documents and hides the agent's scratch", async () => {
    const cwd = path.join(tmp, "ws");
    fs.mkdirSync(cwd, { recursive: true });
    await createWorkspace(cwd);
    const boardId = await newBoard(cwd);
    const card = await newCard(boardId, cwd, "Документы");
    const other = await newCard(boardId, cwd, "Источник");
    const dir = boardWs.contextDirFor(card.id);
    // Real documents alongside what the agent dumped: a tmp/ of logs and
    // benchmark output, stray patches at the root, feedback sidecars by reports.
    fs.mkdirSync(path.join(dir, "reports", "shots"), { recursive: true });
    fs.mkdirSync(path.join(dir, "tmp", "nested"), { recursive: true });
    fs.writeFileSync(path.join(dir, "reports", "review.md"), "# Отчёт\n", "utf8");
    fs.writeFileSync(path.join(dir, "reports", "review.feedback.md"), "# Замечания\n", "utf8");
    fs.writeFileSync(path.join(dir, "reports", "shots", "a.png"), "png", "utf8");
    fs.writeFileSync(path.join(dir, "notes", "note.md"), "заметка", "utf8");
    fs.writeFileSync(path.join(dir, "tmp", "analysis.json"), "{}", "utf8");
    fs.writeFileSync(path.join(dir, "tmp", "nested", "bench.log"), "log", "utf8");
    fs.writeFileSync(path.join(dir, "copy-corpus.ps1"), "script", "utf8");
    fs.writeFileSync(path.join(dir, "parked.patch"), "patch", "utf8");
    await boardWs.linkTaskFrom(other.id, card.id);

    const res = await app.inject({ method: "GET", url: `/api/tasks/${card.id}` });
    expect(res.statusCode).toBe(200);
    const dto = res.json() as TaskDetailDto;
    expect(dto.context.map((f) => f.path)).toEqual([
      "brief.md",
      "flow.md",
      "notes/note.md",
      "reports/review.md",
      "reports/shots/a.png",
    ]);

    const linked = await app.inject({ method: "GET", url: `/api/tasks/${other.id}` });
    const linkedDto = linked.json() as TaskDetailDto;
    expect(linkedDto.context.find((f) => f.path === `from/${card.id}/`)).toMatchObject({
      link: true,
      title: "Документы",
    });
  });

  it("a human move takes a human gate and appends a chat-node event", async () => {
    const cwd = path.join(tmp, "ws");
    fs.mkdirSync(cwd, { recursive: true });
    await createWorkspace(cwd);
    const boardId = await newBoard(cwd);
    const card = await newCard(boardId, cwd, "Задача");
    const task = (await boardWs.getTask(card.id))!;

    // A task with no stage starts at any node: `analytics` is an entry.
    const first = await boardWs.moveTaskStage(task.id, "analytics", { by: "human" });
    expect(first.ok).toBe(true);
    // No edge analytics → done exists → refused even for a person.
    const bad = await boardWs.moveTaskStage(task.id, "done", { by: "human" });
    expect(bad.ok).toBe(false);
    // `analytics → development` is a human gate: an agent is refused, a person passes.
    const denied = await boardWs.moveTaskStage(task.id, "development", { by: "session-1" });
    expect(denied.ok).toBe(false);
    expect(!denied.ok && denied.error).toMatch(/человека/);
    const second = await boardWs.moveTaskStage(task.id, "development", { by: "human" });
    expect(second.ok).toBe(true);
    // `development → acceptance` and the way back are auto: an agent passes.
    const third = await boardWs.moveTaskStage(task.id, "acceptance", { by: "session-1" });
    expect(third.ok).toBe(true);
    const back = await boardWs.moveTaskStage(task.id, "development", { by: "session-1" });
    expect(back.ok).toBe(true);
    const again = await boardWs.moveTaskStage(task.id, "acceptance", { by: "session-1" });
    expect(again.ok).toBe(true);
    // `acceptance → done` is a human gate too.
    const blocked = await boardWs.moveTaskStage(task.id, "done", { by: "session-1" });
    expect(blocked.ok).toBe(false);
    expect(!blocked.ok && blocked.error).toMatch(/человека/);
    const taken = await boardWs.moveTaskStage(task.id, "done", { by: "human" });
    expect(taken.ok).toBe(true);

    const events = await boardWs.listEvents(task.id);
    expect(events.filter((e) => e.kind === "move").length).toBe(6);
    expect(events.filter((e) => e.kind === "approve").length).toBe(2);
    expect((await boardWs.getTask(task.id))?.nodeId).toBe("done");
  });

  it("flow drafts: an agent proposes, a person accepts; a stale draft is refused", async () => {
    const cwd = path.join(tmp, "ws");
    fs.mkdirSync(cwd, { recursive: true });
    await createWorkspace(cwd);
    const latest = (await boardWs.latestFlow(cwd))!;
    const body: FlowBody = {
      nodes: [...latest.body.nodes, { id: "qa", title: "QA", kind: "chat", instructions: "Проверь" }],
      edges: [
        ...latest.body.edges.filter((e) => !(e.from === "acceptance" && e.to === "done")),
        { from: "acceptance", to: "qa", gate: "auto" },
        { from: "qa", to: "done", gate: "human" },
      ],
    };
    const draft = await boardWs.createDraft(cwd, { patch: { nodes: body.nodes, edges: body.edges }, author: "chat-1", reason: "нужен QA" });
    expect(draft.baseVersion).toBe(1);
    // An invalid patch is refused outright.
    await expect(boardWs.createDraft(cwd, { patch: { edges: [{ from: "analytics", to: "nope", gate: "auto" }] }, author: "chat-1" })).rejects.toThrow();

    expect((await boardWs.listDrafts(cwd)).map((d) => d.id)).toEqual([draft.id]);
    const accepted = await boardWs.acceptDraft(draft.id);
    expect(accepted.ok).toBe(true);
    const v2 = (await boardWs.latestFlow(cwd))!;
    expect(v2.version).toBe(2);
    expect(v2.body.nodes.some((n) => n.id === "qa")).toBe(true);
    expect(v2.author).toBe("chat-1");
    // An applied draft is no longer an offer: its comment stops hanging over
    // the flow, and the list carries only what still waits for a person.
    expect(await boardWs.listDrafts(cwd)).toHaveLength(0);
    const flowList = await app.inject({ method: "GET", url: `/api/flows?cwd=${encodeURIComponent(cwd)}` });
    expect((flowList.json() as { drafts: unknown[] }).drafts).toHaveLength(0);

    // A draft written against v2 can no longer be accepted once v3 is current.
    const stale = await boardWs.createDraft(cwd, {
      patch: { nodes: v2.body.nodes.map((n) => (n.id === "analytics" ? { ...n, title: "Анализ" } : n)) },
      author: "chat-2",
    });
    await boardWs.saveFlowVersion(cwd, v2.body, { author: "human", reason: "правка" });
    const refused = await boardWs.acceptDraft(stale.id);
    expect(refused.ok).toBe(false);
    expect(!refused.ok && refused.draft.status).toBe("stale");
    expect(await boardWs.listDrafts(cwd)).toHaveLength(0);
  });

  it("feedback is a Markdown journal beside the stage's report and the agent replies in it", async () => {
    const cwd = path.join(tmp, "ws");
    fs.mkdirSync(cwd, { recursive: true });
    await createWorkspace(cwd);
    const boardId = await newBoard(cwd);
    const card = await newCard(boardId, cwd, "Задача");
    const task = (await boardWs.getTask(card.id))!;
    await boardWs.moveTaskStage(task.id, "analytics", { by: "human" });
    const context = boardWs.contextDirFor(task.id);
    fs.mkdirSync(path.join(context, "reports"), { recursive: true });
    fs.writeFileSync(
      path.join(context, "reports", "analysis.md"),
      "# План\n\nШаг 2: проверка только тестами.\n",
      "utf8",
    );

    const initial = await app.inject({
      method: "GET",
      url: `/api/tasks/${task.id}/feedback`,
    });
    expect(initial.statusCode).toBe(200);
    expect(initial.json()).toMatchObject({
      file: "reports/analysis.md",
      journalPath: "reports/analysis.feedback.md",
      round: 1,
      threads: [],
    });

    const saved = await app.inject({
      method: "POST",
      url: `/api/tasks/${task.id}/feedback`,
      payload: {
        action: "add",
        text: "Шаг 2 расписать подробнее; проверка только тестами.",
        quote: "проверка только тестами",
        prefix: "Шаг 2:",
      },
    });
    expect(saved.statusCode).toBe(200);
    const savedBody = saved.json() as { journalPath: string; threads: Array<{ id: string; anchor: { detached: boolean } }> };
    expect(savedBody.journalPath).toBe("reports/analysis.feedback.md");
    expect(savedBody.threads[0]).toMatchObject({ id: "r1" });
    expect(savedBody.threads[0]!.anchor.detached).toBe(false);
    const file = path.join(context, "reports", "analysis.feedback.md");
    const written = fs.readFileSync(file, "utf8");
    expect(written).toContain("reports/analysis.md");
    expect(written).toContain("Шаг 2 расписать подробнее");
    const viaRoute = await app.inject({
      method: "GET",
      url: `/api/tasks/${task.id}/context-file?path=reports/analysis.feedback.md`,
    });
    expect(viaRoute.body).toContain("Шаг 2 расписать подробнее");

    // The agent edits the same file with its ordinary file tools: append a reply.
    const edited = fs
      .readFileSync(file, "utf8")
      .replace(
        "Шаг 2 расписать подробнее; проверка только тестами.\n",
        "Шаг 2 расписать подробнее; проверка только тестами.\n  - агент · круг 1: Расписал шаг 2.\n",
      );
    fs.writeFileSync(file, edited, "utf8");
    const afterReply = await app.inject({
      method: "GET",
      url: `/api/tasks/${task.id}/feedback`,
    });
    const replyThread = (afterReply.json() as { threads: Array<{ messages: Array<{ role: string; text: string }> }> }).threads[0]!;
    expect(replyThread.messages).toHaveLength(2);
    expect(replyThread.messages[1]).toEqual({ role: "agent", round: 1, text: "Расписал шаг 2." });

    const nextRound = await app.inject({
      method: "POST",
      url: `/api/tasks/${task.id}/feedback`,
      payload: { action: "next_round" },
    });
    expect(nextRound.statusCode).toBe(200);
    expect((nextRound.json() as { round: number }).round).toBe(2);

    // Another `.md` in the context has its own sidecar journal.
    fs.mkdirSync(path.join(context, "notes"), { recursive: true });
    fs.writeFileSync(path.join(context, "notes", "extra.md"), "# Заметки\n\nТекст.\n", "utf8");
    const extra = await app.inject({
      method: "POST",
      url: `/api/tasks/${task.id}/feedback`,
      payload: { path: "notes/extra.md", action: "add", text: "Уточнить заметку" },
    });
    expect(extra.statusCode).toBe(200);
    expect((extra.json() as { journalPath: string }).journalPath).toBe("notes/extra.feedback.md");
    expect(fs.existsSync(path.join(context, "notes", "extra.feedback.md"))).toBe(true);

    // The acceptance stage has its own report; its remarks land beside that one.
    await boardWs.moveTaskStage(task.id, "development", { by: "human" });
    await boardWs.moveTaskStage(task.id, "acceptance", { by: "session-1" });
    fs.writeFileSync(
      path.join(context, "reports", "review.md"),
      "# Приёмка\n\nСкриншот не показывает меню.\n",
      "utf8",
    );
    const review = await app.inject({
      method: "POST",
      url: `/api/tasks/${task.id}/feedback`,
      payload: { action: "add", text: "Скриншот не показывает меню." },
    });
    expect(review.statusCode).toBe(200);
    expect((review.json() as { journalPath: string }).journalPath).toBe("reports/review.feedback.md");

    // Empty words are refused.
    const empty = await app.inject({
      method: "POST",
      url: `/api/tasks/${task.id}/feedback`,
      payload: { action: "add", text: "   " },
    });
    expect(empty.statusCode).toBe(400);

    // Removing a draft thread leaves no journal file behind once it is empty.
    const threadId = (review.json() as { threads: Array<{ id: string }> }).threads[0]!.id;
    const removed = await app.inject({
      method: "POST",
      url: `/api/tasks/${task.id}/feedback`,
      payload: { action: "delete", threadId },
    });
    expect(removed.statusCode).toBe(200);
    expect(fs.existsSync(path.join(context, "reports", "review.feedback.md"))).toBe(false);
  });

  it("flow templates: standard ones ship with acpio, a saved flow is reusable and deletable", async () => {
    const list = await app.inject({ method: "GET", url: "/api/flows/templates" });
    expect(list.statusCode).toBe(200);
    const { templates } = list.json() as { templates: FlowTemplateDto[] };
    expect(templates.filter((t) => t.builtin).map((t) => t.id)).toContain("builtin:dev");
    expect(templates.some((t) => t.id === "builtin:research")).toBe(true);

    const body = boardWs.defaultFlowBody();
    expect(body.nodes.find((n) => n.id === "analytics")?.instructions).toContain(
      "[reports/analysis.md](reports/analysis.md)",
    );
    expect(body.nodes.find((n) => n.id === "development")?.instructions).toContain(
      "[reports/dev.md](reports/dev.md)",
    );
    expect(body.nodes.find((n) => n.id === "acceptance")?.instructions).toContain(
      "[reports/review.md](reports/review.md)",
    );
    body.nodes.push({ id: "qa", title: "QA", kind: "chat", instructions: "Проверь" });
    const saved = await app.inject({
      method: "POST",
      url: "/api/flows/templates",
      payload: { name: "С QA", body },
    });
    expect(saved.statusCode).toBe(200);
    const tpl = saved.json() as FlowTemplateDto;
    expect(tpl.builtin).toBe(false);
    expect(tpl.body.nodes.some((n) => n.id === "qa")).toBe(true);

    const after = (await app.inject({ method: "GET", url: "/api/flows/templates" })).json() as {
      templates: FlowTemplateDto[];
    };
    expect(after.templates.some((t) => t.id === tpl.id)).toBe(true);

    // A template is a whole flow: an edge to nowhere is refused outright.
    const bad = await app.inject({
      method: "POST",
      url: "/api/flows/templates",
      payload: { name: "Плохой", body: { nodes: [], edges: [{ from: "a", to: "b", gate: "auto" }] } },
    });
    expect(bad.statusCode).toBe(400);

    // The standard templates are not the reader's to delete.
    const delBuiltin = await app.inject({ method: "DELETE", url: "/api/flows/templates/builtin%3Adev" });
    expect(delBuiltin.statusCode).toBe(404);
    const del = await app.inject({ method: "DELETE", url: `/api/flows/templates/${tpl.id}` });
    expect(del.statusCode).toBe(200);
    const gone = (await app.inject({ method: "GET", url: "/api/flows/templates" })).json() as {
      templates: FlowTemplateDto[];
    };
    expect(gone.templates.some((t) => t.id === tpl.id)).toBe(false);
  });

  it("the workspace text is a file; ports come from the range; the pool returns the env", async () => {
    const wsDir = path.join(tmp, "ws");
    fs.mkdirSync(wsDir, { recursive: true });
    const boardId = await newBoard(wsDir);
    const created = await createWorkspace(wsDir);
    // A new workspace starts with its own text file and the default port range.
    expect(created.portFrom).toBe(8400);
    expect(created.portTo).toBe(8499);
    expect(created.portsPerTask).toBe(2);
    expect(fs.existsSync(path.join(wsDir, ".acpio", "workspace.md"))).toBe(true);
    expect(created.description).toContain("## Репозитории");

    // The person edits the text and narrows the port range — no repo/resource rows.
    const patched = await app.inject({
      method: "PATCH",
      url: "/api/workspaces",
      payload: {
        cwd: wsDir,
        description: "## Репозитории\n- этот каталог\n",
        portFrom: 8400,
        portTo: 8401,
        portsPerTask: 2,
      },
    });
    expect(patched.statusCode).toBe(200);
    expect((patched.json() as WorkspaceDto).description).toBe("## Репозитории\n- этот каталог\n");
    expect(fs.readFileSync(path.join(wsDir, ".acpio", "workspace.md"), "utf8")).toContain("этот каталог");
    // A range that runs backwards is refused.
    const bad = await app.inject({
      method: "PATCH",
      url: "/api/workspaces",
      payload: { cwd: wsDir, portFrom: 8500, portTo: 8499 },
    });
    expect(bad.statusCode).toBe(400);

    const card = await newCard(boardId, wsDir, "Задача с окружением");
    const task = (await boardWs.getTask(card.id))!;

    const leased = await boardWs.leaseEnv(task.id);
    expect(leased.ok).toBe(true);
    if (!leased.ok) return;
    expect(leased.reused).toBe(false);
    // The server makes an empty folder (the clone root itself) and the manifest
    // stub in the workspace — it clones nothing.
    expect(leased.env.id).toMatch(/^[a-z2-7]{6}$/);
    expect(leased.env.path).toBe(path.join(wsDir, "workspaces", `ws@${leased.env.id}`));
    expect(fs.existsSync(leased.env.path)).toBe(true);
    expect(fs.readdirSync(leased.env.path)).toEqual([]);
    expect(fs.existsSync(path.join(wsDir, ".acpio", "envs", `${leased.env.id}.md`))).toBe(true);
    // A clone at that folder: the context link lands at its root and git is
    // told to ignore it — a local exclude, not a tracked .gitignore.
    fs.mkdirSync(path.join(leased.env.path, ".git", "info"), { recursive: true });
    boardWs.linkContextDir(leased.env.path, task.id);
    expect(fs.existsSync(path.join(leased.env.path, ".acpio", "context", "brief.md"))).toBe(true);
    expect(fs.readFileSync(path.join(leased.env.path, ".git", "info", "exclude"), "utf8")).toContain(".acpio/");
    // ports: both of the range, unique
    const leases = await boardWs.listTaskLeases(task.id);
    expect(leases.map((l) => l.value).sort()).toEqual(["8400", "8401"]);

    // A second task finds the range exhausted → nothing leased, no env row.
    const card2 = await newCard(boardId, wsDir, "Вторая");
    const task2 = (await boardWs.getTask(card2.id))!;
    const second = await boardWs.leaseEnv(task2.id);
    expect(second.ok).toBe(false);
    expect(await boardWs.taskEnv(task2.id)).toBeNull();
    expect(await boardWs.listTaskLeases(task2.id)).toEqual([]);

    // Release: env returns to the pool, its leases are freed.
    const released = await boardWs.releaseEnv(leased.env.id, "used");
    expect(released?.taskId).toBeNull();
    expect(released?.state).toBe("used");
    expect(await boardWs.listTaskLeases(task.id)).toEqual([]);

    // Now the second task takes the free env from the pool and gets the ports again.
    const fromPool = await boardWs.leaseEnv(task2.id);
    expect(fromPool.ok).toBe(true);
    if (fromPool.ok) {
      expect(fromPool.reused).toBe(true);
      expect(fromPool.env.id).toBe(leased.env.id);
      expect(fromPool.leases.map((l) => l.value).sort()).toEqual(["8400", "8401"]);
    }

    // The task's facts a child chat gets in its head (not its brief — a
    // compaction eats a brief): env and its ports, the manifest, the context.
    const facts = await boardWs.taskFacts(task2.id);
    expect(facts).toContain(`Задача ${task2.id}.`);
    expect(facts).toContain(`Окружение задачи ${leased.env.id}`);
    expect(facts).toContain(leased.env.path);
    expect(facts).toContain("порты 8400, 8401");
    expect(facts).toContain(path.join(wsDir, ".acpio", "envs", `${leased.env.id}.md`));
    expect(facts).toContain(`.acpio/tasks/${task2.id}`);
    // In an env clone the same context is the chat's own `.acpio/context`.
    expect(await boardWs.taskFacts(task2.id, undefined, leased.env.path)).toContain("Контекст задачи — `.acpio/context`");
    // A stage chat's head carries its stage instruction, so its message is only
    // the orchestrator's note — as a person would put it, no form lines.
    const stageFacts = await boardWs.taskFacts(task2.id, "analytics");
    expect(stageFacts).toContain("Стадия «Аналитика и план»");
    expect(stageFacts).toContain("reports/analysis.md");
    // The agent is told the link shape the chat turns into the report viewer.
    expect(stageFacts).toContain("[reports/<файл>.md](reports/<файл>.md)");
    const ana = { id: "ana", title: "Аналитика", kind: "chat" as const, instructions: "Изучи задачу и напиши отчёт." };
    expect(boardWs.nodeBrief(ana, "Проверь отчёт")).toBe("Проверь отчёт");
    expect(boardWs.nodeBrief(ana)).toBe("Приступай к стадии «Аналитика».");

    // The workspace dialog lists its envs: who holds it, its ports. A busy env
    // cannot be deleted; a free one goes with its folder and its leases.
    const listed = await boardWs.listEnvs(wsDir);
    expect(listed.map((e) => e.id)).toEqual([leased.env.id]);
    expect(listed[0].taskId).toBe(task2.id);
    expect(listed[0].taskTitle).toBe("Вторая");
    expect(listed[0].ports).toEqual(["8400", "8401"]);
    expect(listed[0].exists).toBe(true);
    expect((await boardWs.deleteEnv(leased.env.id)).ok).toBe(false);
    await boardWs.releaseEnv(leased.env.id, "used");
    expect(await boardWs.deleteEnv(leased.env.id)).toEqual({ ok: true });
    expect(fs.existsSync(leased.env.path)).toBe(false);
    expect(fs.existsSync(path.join(wsDir, ".acpio", "envs", `${leased.env.id}.md`))).toBe(false);
    expect(await boardWs.listEnvs(wsDir)).toEqual([]);
  });

  it("a task reaching the terminal stage closes and returns its env to the pool", async () => {
    const cwd = path.join(tmp, "ws");
    fs.mkdirSync(cwd, { recursive: true });
    await createWorkspace(cwd);
    const boardId = await newBoard(cwd);
    const card = await newCard(boardId, cwd, "Задача");
    const task = (await boardWs.getTask(card.id))!;
    await boardWs.moveTaskStage(task.id, "analytics", { by: "human" });
    const leased = await boardWs.leaseEnv(task.id);
    expect(leased.ok).toBe(true);
    if (!leased.ok) return;
    await boardWs.moveTaskStage(task.id, "development", { by: "human" });
    await boardWs.moveTaskStage(task.id, "acceptance", { by: "session-1" });
    const done = await boardWs.moveTaskStage(task.id, "done", { by: "human" });
    expect(done.ok).toBe(true);
    if (!done.ok) return;
    expect(done.closed).toBe(true);

    const closed = await boardWs.getTask(task.id);
    expect(closed?.state).toBe("closed");
    expect(closed?.nodeId).toBe("done");
    expect(await boardWs.taskEnv(task.id)).toBeNull();
    expect(await boardWs.listTaskLeases(task.id)).toEqual([]);
    const listed = (await boardWs.listEnvs(cwd)).find((e) => e.id === leased.env.id);
    expect(listed?.taskId).toBeNull();
    expect(listed?.state).toBe("used");
    expect((await boardWs.listEvents(task.id)).some((e) => e.kind === "closed")).toBe(true);
    const cardRow = (await listBoardSessions(boardId)).find((c) => c.id === card.id);
    expect(cardRow?.doneAt).toBeTruthy();

    // Writing into the card reopens the task; the released env is still free
    // and the next lease takes it from the pool.
    await claimBoardTaskTurn(task.id);
    expect((await boardWs.getTask(task.id))?.state).toBe("open");
    expect(await boardWs.taskEnv(task.id)).toBeNull();
    const again = await boardWs.leaseEnv(task.id);
    expect(again.ok).toBe(true);
    if (again.ok) expect(again.reused).toBe(true);
  });

  it("Done on the board closes the task and frees its env; Reopen brings the task back open", async () => {
    const cwd = path.join(tmp, "ws");
    fs.mkdirSync(cwd, { recursive: true });
    await createWorkspace(cwd);
    const boardId = await newBoard(cwd);
    const card = await newCard(boardId, cwd, "Задача");
    const task = (await boardWs.getTask(card.id))!;
    const leased = await boardWs.leaseEnv(task.id);
    expect(leased.ok).toBe(true);
    if (!leased.ok) return;

    const done = await app.inject({
      method: "PATCH",
      url: `/api/sessions/${card.id}`,
      payload: { doneAt: new Date().toISOString(), boardColumnId: null },
    });
    expect(done.statusCode).toBe(200);
    expect((await boardWs.getTask(task.id))?.state).toBe("closed");
    expect(await boardWs.taskEnv(task.id)).toBeNull();
    expect(await boardWs.listTaskLeases(task.id)).toEqual([]);
    expect((await boardWs.listEnvs(cwd)).find((e) => e.id === leased.env.id)?.taskId).toBeNull();

    const reopened = await app.inject({
      method: "PATCH",
      url: `/api/sessions/${card.id}`,
      payload: { doneAt: null },
    });
    expect(reopened.statusCode).toBe(200);
    expect((await boardWs.getTask(task.id))?.state).toBe("open");
    expect(await boardWs.taskEnv(task.id)).toBeNull();
    expect((await boardWs.listEvents(task.id)).some((e) => e.kind === "reopened")).toBe(true);

    // Closing the task outright takes back the env leased again for it.
    const again = await boardWs.leaseEnv(task.id);
    expect(again.ok).toBe(true);
    const closed = await app.inject({ method: "POST", url: `/api/tasks/${task.id}/close`, payload: {} });
    expect(closed.statusCode).toBe(200);
    expect((await boardWs.getTask(task.id))?.state).toBe("closed");
    expect(await boardWs.taskEnv(task.id)).toBeNull();
    expect(await boardWs.listTaskLeases(task.id)).toEqual([]);
  });

  it("a card deleted takes its task with it", async () => {
    const cwd = path.join(tmp, "ws");
    fs.mkdirSync(cwd, { recursive: true });
    await createWorkspace(cwd);
    const boardId = await newBoard(cwd);
    const card = await newCard(boardId, cwd, "Без репо");

    const del = await app.inject({ method: "DELETE", url: `/api/sessions/${card.id}` });
    expect(del.statusCode).toBe(200);
    expect(await boardWs.getTask(card.id)).toBeNull();
  });

  it("a lead chat's running state and stage reach its card", async () => {
    const cwd = path.join(tmp, "ws");
    fs.mkdirSync(cwd, { recursive: true });
    await createWorkspace(cwd);
    const boardId = await newBoard(cwd);
    const lead = await newCard(boardId, cwd, "Оркестратор");
    const leadTask = (await boardWs.getTask(lead.id))!;
    // A second card led by the same orchestrator chat.
    const otherTask = await boardWs.createTask({
      boardId,
      cwd,
      title: "Вторая под тем же оркестратором",
      leadSessionId: lead.id,
    });
    const card2 = await newCard(boardId, cwd, "Вторая");
    await boardWs.tagSession(card2.id, { taskId: otherTask.id });
    await boardWs.moveTaskStage(otherTask.id, "analytics", { by: "human" });

    const cards = await enrichBoardCards(await listBoardSessions(boardId));
    const view = cards.find((c) => c.id === card2.id)!;
    expect(view.leadSessionId).toBe(lead.id);
    expect(view.taskId).toBe(otherTask.id);
    expect(view.stage).toEqual({ id: "analytics", title: "Аналитика и план" });
    // Its own row is idle: the card reads the orchestrator's life instead.
    expect(view.status).toBe("idle");
    // The chat that leads the task in a workspace is an orchestrator; a card
    // led by another chat is not.
    expect(cards.find((c) => c.id === lead.id)!.orchestrator).toBe(true);
    expect(view.orchestrator).toBe(false);
    expect(leadTask.leadSessionId).toBe(lead.id);
  });

  it("a task detail lists the tasks its orchestrator leads", async () => {
    const cwd = path.join(tmp, "ws");
    fs.mkdirSync(cwd, { recursive: true });
    await createWorkspace(cwd);
    const boardId = await newBoard(cwd);
    const lead = await newCard(boardId, cwd, "Оркестратор");
    const other = await boardWs.createTask({
      boardId,
      cwd,
      title: "Вторая",
      leadSessionId: lead.id,
    });
    await boardWs.moveTaskStage(other.id, "analytics", { by: "human" });

    const detail = (
      await app.inject({ method: "GET", url: `/api/tasks/${other.id}` })
    ).json() as TaskDetailDto;
    expect(
      (detail.orchestratorTasks ?? []).map((row) => ({
        id: row.id,
        title: row.title,
        state: row.state,
        stage: row.stage?.title ?? null,
      })),
    ).toEqual([
      { id: lead.id, title: "Оркестратор", state: "open", stage: null },
      { id: other.id, title: "Вторая", state: "open", stage: "Аналитика и план" },
    ]);
    // The lead chat belongs to a task of its own, so it is not among this
    // task's chats — the card pane names it above them, and needs it here.
    expect(detail.chats.map((c) => c.id)).toContain(lead.id);
    const own = (
      await app.inject({ method: "GET", url: `/api/tasks/${lead.id}` })
    ).json() as TaskDetailDto;
    expect(own.orchestratorTasks?.map((row) => row.id)).toEqual([lead.id, other.id]);
  });

  // A task the orchestrator creates lives in the orchestrator's card, not as a
  // card of its own: the card session such a task used to be born with is
  // dropped by the one-time migration.
  it("drops the card session of a task the orchestrator created", async () => {
    const cwd = path.join(tmp, "ws");
    fs.mkdirSync(cwd, { recursive: true });
    await createWorkspace(cwd);
    const boardId = await newBoard(cwd);
    const lead = await newCard(boardId, cwd, "Оркестратор");
    const legacy = await createSession({
      title: "Задача оркестратора",
      provider: "builtin",
      cwd,
      mode: "agent",
      boardId,
    });
    const task = await boardWs.createTask({
      id: legacy.id,
      boardId,
      cwd,
      title: legacy.title,
      leadSessionId: lead.id,
      createdBySessionId: lead.id,
    });
    await boardWs.tagSession(legacy.id, { taskId: task.id });

    db.run(sql`PRAGMA user_version = 3`);
    await ensureSchema();

    expect((await listBoardSessions(boardId)).map((c) => c.id)).toEqual([lead.id]);
    expect(await boardWs.getTask(task.id)).not.toBeNull();
    expect(await boardWs.taskChatIds(task.id)).not.toContain(legacy.id);
  });

  it("the row a card is handed in carries its orchestrator chips from the start", async () => {
    const cwd = path.join(tmp, "ws");
    fs.mkdirSync(cwd, { recursive: true });
    await createWorkspace(cwd);
    const boardId = await newBoard(cwd);
    // The list row the board reads carries the chips (◆ Оркестратор and the
    // task card button) from the start.
    const card = await newCard(boardId, cwd, "Задача");
    const rows = (
      await app.inject({ method: "GET", url: `/api/sessions?boardId=${boardId}` })
    ).json() as SessionDto[];
    const row = rows.find((c) => c.id === card.id)!;
    expect(row.orchestrator).toBe(true);
    expect(row.leadSessionId).toBe(row.id);
    expect(row.taskId).toBe(row.id);
    // Moving it into «In Progress» answers with the card's row as well, and the
    // turn starting writes the row again — no door may leave the card bare.
    const moved = await app.inject({
      method: "PATCH",
      url: `/api/sessions/${card.id}`,
      payload: { boardColumnId: "progress" },
    });
    expect(moved.statusCode).toBe(200);
    const parked = moved.json() as SessionDto;
    expect(parked.orchestrator).toBe(true);
    expect(parked.leadSessionId).toBe(card.id);
    const running = (await updateSession(card.id, { status: "running" }))!;
    expect(running.orchestrator).toBe(true);
    expect(running.leadSessionId).toBe(card.id);
    expect(running.stage).toBeNull();
  });

  it("an orchestrator is a chat that leads a task in a workspace", async () => {
    const cwd = path.join(tmp, "ws");
    fs.mkdirSync(cwd, { recursive: true });
    const boardId = await newBoard(cwd);
    const plain = await newCard(boardId, cwd, "Без воркспейса");
    expect(await boardWs.isOrchestratorChat(plain.id)).toBe(false);
    await createWorkspace(cwd);
    const inWs = await newCard(boardId, cwd, "В воркспейсе");
    expect(await boardWs.isOrchestratorChat(inWs.id)).toBe(true);
    const other = await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: { provider: "builtin", cwd, title: "Обычный чат" },
    });
    expect(await boardWs.isOrchestratorChat((other.json() as SessionDto).id)).toBe(false);
  });

  it("a fresh chat becomes the task's orchestrator; the old lead loses stage_move", async () => {
    const cwd = path.join(tmp, "ws");
    fs.mkdirSync(cwd, { recursive: true });
    await createWorkspace(cwd);
    const boardId = await newBoard(cwd);
    const card = await newCard(boardId, cwd, "Задача");

    const res = await app.inject({ method: "POST", url: `/api/tasks/${card.id}/orchestrator` });
    expect(res.statusCode).toBe(200);
    const { session } = res.json() as { session: SessionDto };
    expect(session.id).not.toBe(card.id);
    expect(session.cwd).toBe(canonicalCwd(cwd));

    // The task is the same task: one context folder, one flow, one journal line.
    const task = (await boardWs.getTask(card.id))!;
    expect(task.leadSessionId).toBe(session.id);
    expect(task.nodeId).toBeNull();
    expect(await boardWs.isOrchestratorChat(session.id)).toBe(true);
    expect(await boardWs.isOrchestratorChat(card.id)).toBe(false);
    expect((await boardWs.listEvents(card.id)).some((e) => e.kind === "orch")).toBe(true);
    expect(fs.existsSync(path.join(cwd, ".acpio", "tasks", card.id))).toBe(true);

    // The replaced chat is done at once; the card stays on the board — the
    // mark belongs to the chat, the task is still open.
    const doneAtOf = async (id: string) =>
      ((await app.inject({ method: "GET", url: `/api/sessions/${id}` })).json() as SessionDto).doneAt;
    expect(await doneAtOf(card.id)).toBeTruthy();
    expect(await doneAtOf(session.id)).toBeNull();
    const boardCards = await enrichBoardCards(await listBoardSessions(boardId));
    expect(boardCards.find((c) => c.id === card.id)?.doneAt).toBeNull();

    // The lead check decides, not a frozen tool list: the old chat's board
    // tools refuse, the new chat leads the task.
    await expect(
      runBoardOp({ sessionId: card.id }, { op: "stage_move", taskId: card.id, to: "analytics" }),
    ).rejects.toThrow(/ведёт не этот чат/);
    const listed = await runBoardOp({ sessionId: session.id }, { op: "task_list" });
    expect(String(listed.text)).toContain(card.id);

    // A question in the new orchestrator holds the card in wait, even while a
    // stage chat works.
    const stage = await createSession({ title: "Аналитика", provider: "builtin", cwd, mode: "agent" });
    await boardWs.tagSession(stage.id, { taskId: card.id, nodeId: "analytics", parentSessionId: null });
    await updateSession(stage.id, { status: "running" });
    await updateSession(session.id, { status: "waiting" });
    const parked = await enrichBoardCards(await listBoardSessions(boardId));
    expect(parked.find((c) => c.id === card.id)?.status).toBe("waiting");

    // The `.acpio/tasks/<id>` link follows the lead to its own folder.
    const other = path.join(tmp, "other");
    fs.mkdirSync(other, { recursive: true });
    const otherChat = await createSession({ provider: "builtin", cwd: other, mode: "agent", title: "Другой чат" });
    await boardWs.setTaskLead(card.id, otherChat.id, "human");
    await boardWs.tagSession(otherChat.id, { taskId: card.id });
    expect(fs.existsSync(path.join(cwd, ".acpio", "tasks", card.id))).toBe(false);
    expect(fs.existsSync(path.join(other, ".acpio", "tasks", card.id))).toBe(true);
    expect(await doneAtOf(session.id)).toBeTruthy();

    // A closed task has nothing to hand over.
    await app.inject({ method: "POST", url: `/api/tasks/${card.id}/close`, payload: {} });
    const refused = await app.inject({ method: "POST", url: `/api/tasks/${card.id}/orchestrator` });
    expect(refused.statusCode).toBe(409);

    // Reopen wakes the lead; the chats a handover finished stay done — also
    // through the board's own Reopen (PATCH doneAt:null on the card row).
    expect(await doneAtOf(otherChat.id)).toBeTruthy();
    const reopened = await app.inject({
      method: "PATCH",
      url: `/api/sessions/${card.id}`,
      payload: { doneAt: null },
    });
    expect(reopened.statusCode).toBe(200);
    expect(await doneAtOf(otherChat.id)).toBeNull();
    expect(await doneAtOf(card.id)).toBeTruthy();
    expect(await doneAtOf(session.id)).toBeTruthy();
  });

  it("a new orchestrator starts the task over on the workspace's current flow", async () => {
    const cwd = path.join(tmp, "ws");
    fs.mkdirSync(cwd, { recursive: true });
    await createWorkspace(cwd);
    const boardId = await newBoard(cwd);
    const card = await newCard(boardId, cwd, "Задача");
    // The task walked flow v1 up to development and has its stage chat there.
    await boardWs.moveTaskStage(card.id, "analytics", { by: "human" });
    await boardWs.moveTaskStage(card.id, "development", { by: "human" });
    const stageChat = await createSession({ provider: "builtin", cwd, mode: "agent", title: "Разработка" });
    await boardWs.tagSession(stageChat.id, { taskId: card.id, nodeId: "development" });
    expect((await boardWs.getTask(card.id))?.flowVersion).toBe(1);

    // The workspace's flow moves on to v2 with another set of nodes; the
    // running task stays on the version it was pinned to.
    const v2: FlowBody = {
      nodes: [
        { id: "plan", title: "План", kind: "chat", instructions: "Составь план." },
        { id: "ship", title: "Выпуск", kind: "chat", instructions: "Выпусти." },
      ],
      edges: [{ from: "plan", to: "ship", gate: "auto" }],
    };
    await boardWs.saveFlowVersion(cwd, v2, { author: "human", reason: "новый флоу" });
    expect((await boardWs.flowForTask(card.id))?.version).toBe(1);

    const res = await app.inject({ method: "POST", url: `/api/tasks/${card.id}/orchestrator` });
    expect(res.statusCode).toBe(200);
    // The handover starts the task over on v2 from the top.
    const task = (await boardWs.getTask(card.id))!;
    expect(task.flowVersion).toBe(2);
    expect(task.nodeId).toBeNull();
    const detail = (await app.inject({ method: "GET", url: `/api/tasks/${card.id}` })).json() as TaskDetailDto;
    expect(detail.flow?.version).toBe(2);
    expect(detail.stage).toBeNull();
    const flowMd = fs.readFileSync(path.join(boardWs.contextDirFor(card.id), "flow.md"), "utf8");
    expect(flowMd).toContain("v2");
    expect(flowMd).toContain("plan");
    expect(flowMd).not.toContain("← сейчас");

    // The old run's stage chat is finished and put away: its frozen head holds
    // v1's stage instruction, so the new flow opens its own chat.
    expect(await boardWs.stageChatOf(card.id, "development")).toBeNull();
    const retired = (
      await app.inject({ method: "GET", url: `/api/sessions/${stageChat.id}` })
    ).json() as SessionDto;
    expect(retired.doneAt).toBeTruthy();
    expect(retired.archived).toBe(true);

    // From no stage any node of the new flow is a legal start.
    const moved = await boardWs.moveTaskStage(card.id, "plan", { by: "human" });
    expect(moved.ok).toBe(true);
    expect((await boardWs.getTask(card.id))?.flowVersion).toBe(2);
  });

  it("a new orchestrator is refused for a task outside a workspace", async () => {
    const cwd = path.join(tmp, "plain");
    fs.mkdirSync(cwd, { recursive: true });
    const boardId = await newBoard(cwd);
    const card = await newCard(boardId, cwd, "Без воркспейса");
    const res = await app.inject({ method: "POST", url: `/api/tasks/${card.id}/orchestrator` });
    expect(res.statusCode).toBe(400);
    expect((await boardWs.getTask(card.id))?.leadSessionId).toBe(card.id);
  });

  it("a task chat says whether its task lives in a workspace", async () => {
    const plainCwd = path.join(tmp, "plain");
    fs.mkdirSync(plainCwd, { recursive: true });
    const plainBoard = await newBoard(plainCwd);
    const plain = await newCard(plainBoard, plainCwd, "Без воркспейса");
    const plainDetail = (
      await app.inject({ method: "GET", url: `/api/sessions/${plain.id}` })
    ).json() as SessionDto;
    expect(plainDetail.workspace).toBe(false);

    const wsCwd = path.join(tmp, "ws");
    fs.mkdirSync(wsCwd, { recursive: true });
    await createWorkspace(wsCwd);
    const wsBoard = await newBoard(wsCwd);
    const inWs = await newCard(wsBoard, wsCwd, "В воркспейсе");
    const wsDetail = (
      await app.inject({ method: "GET", url: `/api/sessions/${inWs.id}` })
    ).json() as SessionDto;
    expect(wsDetail.workspace).toBe(true);

    const regular = await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: { provider: "builtin", cwd: wsCwd, title: "Обычный чат" },
    });
    const regularDetail = (
      await app.inject({ method: "GET", url: `/api/sessions/${(regular.json() as SessionDto).id}` })
    ).json() as SessionDto;
    expect(regularDetail.workspace).toBeUndefined();
  });

  it("a chat the orchestrator opened reaches the tab with its task frame", async () => {
    const cwd = path.join(tmp, "ws");
    fs.mkdirSync(cwd, { recursive: true });
    await createWorkspace(cwd);
    const boardId = await newBoard(cwd);
    const card = await newCard(boardId, cwd, "Задача");
    const stage = (await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: { provider: "builtin", cwd, title: "Аналитика" },
    })).json() as SessionDto;
    await boardWs.tagSession(stage.id, { taskId: card.id, nodeId: "analytics", parentSessionId: null });

    // A tab that never listed the chat sees only this frame: without the task
    // frame the chat header has no way back to its orchestrator or the board.
    const events: WsServerEvent[] = [];
    const handlers = new Map<string, () => void>();
    addWsClient({
      readyState: 1,
      send: (payload: string) => events.push(JSON.parse(payload) as WsServerEvent),
      on: (name: string, handler: () => void) => handlers.set(name, handler),
      ping: () => {},
      terminate: () => {},
    } as never);
    try {
      await updateSession(stage.id, { status: "running" });
    } finally {
      handlers.get("close")?.();
    }
    const frame = events.find((e) => e.type === "session.updated" && e.sessionId === stage.id);
    expect(frame?.session.tasks).toEqual([{ id: card.id, title: card.title, boardId }]);
    expect(frame?.session.leadSessionId).toBe(card.id);
  });

  it("a child chat names the orchestrator it reports to; an orchestrator and a plain chat name nobody", async () => {
    const cwd = path.join(tmp, "ws");
    fs.mkdirSync(cwd, { recursive: true });
    await createWorkspace(cwd);
    const boardId = await newBoard(cwd);
    const card = await newCard(boardId, cwd, "Задача");
    const plain = (await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: { provider: "builtin", cwd, title: "Обычный чат" },
    })).json() as SessionDto;
    const spawned = (await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: { provider: "builtin", cwd, title: "Ребёнок" },
    })).json() as SessionDto;
    await boardWs.tagSession(spawned.id, { taskId: card.id, parentSessionId: card.id, nodeId: null });
    const stage = (await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: { provider: "builtin", cwd, title: "Аналитика" },
    })).json() as SessionDto;
    await boardWs.tagSession(stage.id, { taskId: card.id, nodeId: "analytics", parentSessionId: null });

    // A chat spawned by the orchestrator and a stage chat both report to the lead.
    expect(await boardWs.chatOwner(spawned.id)).toBe(card.id);
    expect(await boardWs.chatOwner(stage.id)).toBe(card.id);
    // The orchestrator card carries its own id as taskId — nobody above it.
    expect(await boardWs.chatOwner(card.id)).toBeNull();
    expect(await boardWs.chatOwner(plain.id)).toBeNull();
    // A closed task wakes nobody.
    expect(await boardWs.closeTask(card.id, "human", "")).toBe(true);
    expect(await boardWs.chatOwner(spawned.id)).toBeNull();
    expect(await boardWs.chatOwner(stage.id)).toBeNull();
  });
});

describe("flow node coordinates", () => {
  it("accepts finite canvas positions and rejects broken ones", () => {
    const node = { id: "a", title: "A", kind: "chat" as const, instructions: "" };
    expect(boardWs.validateFlowBody({ nodes: [{ ...node, x: 40, y: 60 }], edges: [] })).toBeNull();
    expect(boardWs.validateFlowBody({ nodes: [{ ...node, x: Number.NaN, y: 0 }], edges: [] })).toMatch(
      /координаты/,
    );
  });

  it("checks the edge condition is a short string", () => {
    const nodes = [
      { id: "a", title: "A", kind: "chat" as const, instructions: "" },
      { id: "b", title: "B", kind: "chat" as const, instructions: "" },
    ];
    expect(
      boardWs.validateFlowBody({ nodes, edges: [{ from: "a", to: "b", gate: "auto", when: "есть замечания" }] }),
    ).toBeNull();
    expect(
      boardWs.validateFlowBody({ nodes, edges: [{ from: "a", to: "b", gate: "auto", when: "x".repeat(201) }] }),
    ).toMatch(/условие/);
  });

  it("names a node's agent and model in flow.md", () => {
    const flow = {
      cwd: "/ws",
      version: 1,
      body: {
        nodes: [
          { id: "a", title: "A", kind: "chat" as const, instructions: "", agent: "omp", model: "gpt" },
        ],
        edges: [],
      },
      author: "human",
      reason: "",
      createdAt: "2026-01-01T00:00:00.000Z",
    };
    expect(boardWs.renderFlowMd(flow, null)).toContain("агент: omp, модель: gpt");
  });
});

describe("pausing a workspace", () => {
  beforeEach(async () => {
    app = await buildApp();
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "acpio-bw-"));
  });
  useResetDb();
  afterEach(async () => {
    await app.close();
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      /* junctions on Windows may hold the dir for a moment */
    }
  });

  it("turns off without deleting the flow and turns back on", async () => {
    const cwd = path.join(tmp, "ws-pause");
    fs.mkdirSync(cwd, { recursive: true });
    const created = await createWorkspace(cwd);
    expect(created.enabled).toBe(true);
    expect(created.flowVersion).toBe(1);

    const off = await app.inject({
      method: "PATCH",
      url: "/api/workspaces",
      payload: { cwd, enabled: false },
    });
    expect(off.statusCode).toBe(200);
    expect((off.json() as WorkspaceDto).enabled).toBe(false);

    const listed = (await app.inject({ method: "GET", url: "/api/workspaces" })).json() as {
      workspaces: WorkspaceDto[];
    };
    const paused = listed.workspaces.find((w) => w.cwd.endsWith("ws-pause"))!;
    expect(paused.enabled).toBe(false);
    expect(paused.flowVersion).toBe(1);
    expect(await boardWs.isWorkspace(cwd)).toBe(true);
    expect(await boardWs.orchestratorLimits(cwd, "anyone")).toMatchObject({ ok: false });

    const on = await app.inject({
      method: "PATCH",
      url: "/api/workspaces",
      payload: { cwd, enabled: true },
    });
    expect((on.json() as WorkspaceDto).enabled).toBe(true);
  });
});
