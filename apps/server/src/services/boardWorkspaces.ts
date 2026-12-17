/**
 * Board workspaces: tasks, their context folders, workspace folders with repos
 * and resource templates, the env pool and leases, and the flow (versions +
 * agent drafts). The server owns the rules (edges, gates, leases); the chats
 * only ask. Nothing here opens chats or runs prompts — that lives in
 * `acp/sessionManager.ts`, which composes these functions with `createSession`
 * and `runPrompt`.
 *
 * Experiments live on an isolated DB (`scripts/dev-db.mjs`), so paths under
 * DATA_DIR follow the DB the way attachments already do.
 */
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import type {
  BoardTaskDto,
  FlowBody,
  FlowDraftDto,
  FlowEdge,
  FlowNode,
  FlowPatch,
  FlowVersionDto,
  TaskEventDto,
  WorkspaceDto,
  WorkspaceEnvDto,
  WorkspaceRepoDto,
  WorkspaceResourceDto,
} from "@acpio/shared";
import { canonicalCwd } from "@acpio/shared";
import { db, DATA_DIR } from "../db/client.js";
import {
  boardTasks,
  flowDrafts,
  flowVersions,
  resourceLeases,
  sessions,
  taskEvents,
  workspaceEnvs,
  workspaceRepos,
  workspaceResources,
  workspaces,
} from "../db/schema.js";

const execFileAsync = promisify(execFile);

// ── paths & junctions ───────────────────────────────────────────────────────

/** Root of task contexts. Overridable so tests never write into `data/`. */
export function taskContextRoot(): string {
  return process.env.ACPIO_TASK_CONTEXT_DIR || path.join(DATA_DIR, "task-context");
}

export function contextDirFor(taskId: string): string {
  return path.join(taskContextRoot(), taskId);
}

/** Windows junction (no admin, no symlink privilege); a real symlink elsewhere. */
function linkDir(target: string, link: string): void {
  fs.mkdirSync(path.dirname(link), { recursive: true });
  let exists = false;
  try {
    exists = fs.lstatSync(link).isSymbolicLink() || fs.statSync(link).isDirectory();
  } catch {
    exists = false;
  }
  if (exists) {
    let same = false;
    try {
      same = fs.realpathSync(link).toLowerCase() === fs.realpathSync(target).toLowerCase();
    } catch {
      same = false;
    }
    if (same) return;
    removeLink(link);
  }
  fs.symlinkSync(target, link, process.platform === "win32" ? "junction" : "dir");
}

/** Remove a link (junction or symlink) without ever touching its target. */
export function removeLink(link: string): void {
  let st: fs.Stats;
  try {
    st = fs.lstatSync(link);
  } catch {
    return;
  }
  if (!st.isSymbolicLink() && !st.isDirectory()) return;
  try {
    fs.unlinkSync(link);
  } catch {
    // Windows junctions are directories to the fs API: rmdir removes the link.
    try {
      fs.rmdirSync(link);
    } catch {
      /* gone already */
    }
  }
}

/** Make `data/task-context/<id>/{reports,notes}` and persist `context_dir`. */
export async function ensureTaskContext(taskId: string): Promise<string> {
  const dir = contextDirFor(taskId);
  fs.mkdirSync(path.join(dir, "reports"), { recursive: true });
  fs.mkdirSync(path.join(dir, "notes"), { recursive: true });
  await db
    .update(boardTasks)
    .set({ contextDir: dir })
    .where(and(eq(boardTasks.id, taskId), ne(boardTasks.contextDir, dir)));
  return dir;
}

/** Point `<cwd>/.acpio/context` at the task's context folder. */
export function linkContextDir(cwd: string, taskId: string): void {
  if (!cwd) return;
  const dir = contextDirFor(taskId);
  fs.mkdirSync(path.join(dir, "reports"), { recursive: true });
  linkDir(dir, path.join(cwd, ".acpio", "context"));
}

/** An orchestrator's link to a task it leads: `<orch cwd>/.acpio/tasks/<taskId>`. */
export function linkOrchestratorTask(orchCwd: string, taskId: string): void {
  if (!orchCwd) return;
  const dir = contextDirFor(taskId);
  fs.mkdirSync(path.join(dir, "reports"), { recursive: true });
  linkDir(dir, path.join(orchCwd, ".acpio", "tasks", taskId));
}

/** `brief.md` — the task's own brief, which every chat of the task reads. */
export function writeBriefMd(task: { id: string; title: string; description: string; sourceTaskId?: string | null }): void {
  const dir = contextDirFor(task.id);
  fs.mkdirSync(path.join(dir, "reports"), { recursive: true });
  const lines = [`# ${task.title || "Задача"}`, "", task.description.trim() || "(описание не задано)", ""];
  if (task.sourceTaskId) lines.push(`Отпочкована от задачи ${task.sourceTaskId}.`, "");
  lines.push(`Задача: ${task.id}`, "", "Отчёты стадий — в `reports/`, заметки — в `notes/`.", "");
  fs.writeFileSync(path.join(dir, "brief.md"), lines.join("\n"), "utf8");
}

/** Remove a chat folder's `.acpio/context` link (its target stays). */
export function unlinkContextDir(cwd: string): void {
  if (!cwd) return;
  removeLink(path.join(cwd, ".acpio", "context"));
}

function listJunctionIds(dir: string): string[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() || d.isSymbolicLink()).map((d) => d.name);
  } catch {
    return [];
  }
}

/** Tasks whose context this task reads (`from/<id>` links). */
export function listTaskFrom(taskId: string): string[] {
  return listJunctionIds(path.join(contextDirFor(taskId), "from"));
}

/** Whether following `from` from `start` can reach `needle`. */
function fromReaches(start: string, needle: string): boolean {
  const seen = new Set<string>();
  const stack = [start];
  while (stack.length) {
    const cur = stack.pop()!;
    if (cur === needle) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const next of listTaskFrom(cur)) stack.push(next);
  }
  return false;
}

/** Live `from/<sourceId>` junction: the target's context, never a copy. */
export async function linkTaskFrom(taskId: string, sourceId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (sourceId === taskId) return { ok: false, error: "задача не может ссылаться сама на себя" };
  const source = await getTask(sourceId);
  if (!source) return { ok: false, error: `задачи ${sourceId} нет` };
  if (fromReaches(sourceId, taskId)) return { ok: false, error: "ссылка создала бы цикл from" };
  await ensureTaskContext(sourceId);
  const dir = await ensureTaskContext(taskId);
  fs.mkdirSync(path.join(dir, "from"), { recursive: true });
  linkDir(contextDirFor(sourceId), path.join(dir, "from", sourceId));
  return { ok: true };
}

// ── tasks ───────────────────────────────────────────────────────────────────

function mapTask(row: typeof boardTasks.$inferSelect): BoardTaskDto {
  return {
    id: row.id,
    boardId: row.boardId,
    cwd: row.cwd,
    title: row.title,
    description: row.description,
    flowVersion: row.flowVersion ?? null,
    nodeId: row.nodeId ?? null,
    leadSessionId: row.leadSessionId ?? null,
    createdBySessionId: row.createdBySessionId ?? null,
    sourceTaskId: row.sourceTaskId ?? null,
    contextDir: row.contextDir,
    externalRef: row.externalRef ?? null,
    state: (row.state as BoardTaskDto["state"]) ?? "open",
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function taskRow(id: string): Promise<typeof boardTasks.$inferSelect | null> {
  const [row] = await db.select().from(boardTasks).where(eq(boardTasks.id, id)).limit(1);
  return row ?? null;
}

export async function getTask(id: string): Promise<BoardTaskDto | null> {
  const row = await taskRow(id);
  return row ? mapTask(row) : null;
}

export async function listTasks(boardId: string): Promise<BoardTaskDto[]> {
  const rows = await db
    .select()
    .from(boardTasks)
    .where(eq(boardTasks.boardId, boardId))
    .orderBy(asc(boardTasks.createdAt));
  return rows.map(mapTask);
}

/** Tasks a chat leads (open ones first, in creation order). */
export async function listTasksByLead(sessionId: string): Promise<BoardTaskDto[]> {
  const rows = await db
    .select()
    .from(boardTasks)
    .where(eq(boardTasks.leadSessionId, sessionId))
    .orderBy(asc(boardTasks.createdAt));
  return rows.map(mapTask);
}

/** Tie a chat to a task (and to the node/parent it belongs to). */
export async function tagSession(
  sessionId: string,
  patch: { taskId?: string | null; nodeId?: string | null; parentSessionId?: string | null },
): Promise<void> {
  await db.update(sessions).set(patch).where(eq(sessions.id, sessionId));
}

export async function taskChatIds(taskId: string): Promise<string[]> {
  const rows = await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.taskId, taskId));
  return rows.map((r) => r.id);
}

export async function leadTaskOfSession(sessionId: string): Promise<BoardTaskDto | null> {
  const rows = await listTasksByLead(sessionId);
  return rows.find((t) => t.state === "open") ?? rows[0] ?? null;
}

/** Whether the chat leads a task in a workspace — what makes it an orchestrator. */
export async function isOrchestratorChat(sessionId: string): Promise<boolean> {
  const rows = await db
    .select({ id: boardTasks.id, cwd: boardTasks.cwd })
    .from(boardTasks)
    .where(and(eq(boardTasks.leadSessionId, sessionId), eq(boardTasks.state, "open")))
    .limit(1);
  if (!rows[0]) return false;
  return Boolean(await workspaceRow(rows[0].cwd));
}

export async function createTask(input: {
  boardId: string;
  cwd: string;
  title?: string;
  description?: string;
  leadSessionId?: string | null;
  createdBySessionId?: string | null;
  sourceTaskId?: string | null;
  flowVersion?: number | null;
  nodeId?: string | null;
  from?: string[];
  /** Pre-generate the id so the card session can carry it in the same write. */
  id?: string;
}): Promise<BoardTaskDto> {
  const id = input.id ?? randomUUID();
  const cwd = canonicalCwd(input.cwd);
  const dir = contextDirFor(id);
  fs.mkdirSync(path.join(dir, "reports"), { recursive: true });
  fs.mkdirSync(path.join(dir, "notes"), { recursive: true });
  const [row] = await db
    .insert(boardTasks)
    .values({
      id,
      boardId: input.boardId,
      cwd,
      title: input.title ?? "",
      description: input.description ?? "",
      flowVersion: input.flowVersion ?? null,
      nodeId: input.nodeId ?? null,
      leadSessionId: input.leadSessionId ?? null,
      createdBySessionId: input.createdBySessionId ?? null,
      sourceTaskId: input.sourceTaskId ?? null,
      contextDir: dir,
      state: "open",
    })
    .returning();
  writeBriefMd({ id, title: input.title ?? "", description: input.description ?? "", sourceTaskId: input.sourceTaskId ?? null });
  await appendEvent({ taskId: id, kind: "created", by: input.createdBySessionId ?? "human", note: input.title ?? "" });
  for (const src of input.from ?? []) {
    const linked = await linkTaskFrom(id, src);
    if (!linked.ok) await appendEvent({ taskId: id, kind: "note", by: "human", note: `from ${src}: ${linked.error}` });
  }
  return mapTask(row);
}

export async function updateTask(
  id: string,
  patch: Partial<{
    title: string;
    description: string;
    leadSessionId: string | null;
    flowVersion: number | null;
    nodeId: string | null;
    state: string;
    externalRef: string | null;
  }>,
): Promise<void> {
  await db
    .update(boardTasks)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(boardTasks.id, id));
}

/** Close a task: the card, context, chats and incoming `from` links live on. */
export async function closeTask(id: string, by = "human", note = ""): Promise<boolean> {
  const task = await taskRow(id);
  if (!task) return false;
  await updateTask(id, { state: "closed" });
  await db.update(sessions).set({ doneAt: new Date() }).where(eq(sessions.taskId, id));
  await appendEvent({ taskId: id, kind: "closed", by, note });
  // The orchestrator stops leading it: its `.acpio/tasks/<id>` link is spent.
  if (task.leadSessionId) {
    const lead = await db
      .select({ cwd: sessions.cwd })
      .from(sessions)
      .where(eq(sessions.id, task.leadSessionId))
      .limit(1);
    if (lead[0]?.cwd) removeLink(path.join(lead[0].cwd, ".acpio", "tasks", id));
  }
  return true;
}

/** Delete a task: chats archived, incoming `from` links gone, env back to pool. */
export async function deleteTask(id: string): Promise<boolean> {
  const task = await taskRow(id);
  if (!task) return false;
  // Incoming from/<id> links in every other task's context.
  const all = await db.select({ id: boardTasks.id }).from(boardTasks).where(ne(boardTasks.id, id));
  for (const other of all) {
    const link = path.join(contextDirFor(other.id), "from", id);
    if (fs.existsSync(link)) removeLink(link);
  }
  // Env back to the pool; task chats archived (not erased).
  const envs = await db.select().from(workspaceEnvs).where(eq(workspaceEnvs.taskId, id));
  for (const env of envs) await releaseEnv(env.id, "used");
  await db.delete(resourceLeases).where(eq(resourceLeases.taskId, id));
  await db.update(sessions).set({ archived: true }).where(eq(sessions.taskId, id));
  await db.delete(boardTasks).where(eq(boardTasks.id, id));
  return true;
}

// ── journal ─────────────────────────────────────────────────────────────────

export async function appendEvent(input: {
  taskId: string;
  kind: string;
  fromNode?: string | null;
  toNode?: string | null;
  by?: string;
  note?: string;
  payload?: unknown;
}): Promise<TaskEventDto> {
  const [row] = await db
    .insert(taskEvents)
    .values({
      taskId: input.taskId,
      kind: input.kind,
      fromNode: input.fromNode ?? null,
      toNode: input.toNode ?? null,
      by: input.by ?? "human",
      note: input.note ?? "",
      payload: input.payload ?? null,
    })
    .returning();
  return mapEvent(row);
}

function mapEvent(row: typeof taskEvents.$inferSelect): TaskEventDto {
  return {
    id: row.id,
    taskId: row.taskId,
    kind: row.kind,
    fromNode: row.fromNode ?? null,
    toNode: row.toNode ?? null,
    by: row.by,
    note: row.note,
    payload: row.payload ?? null,
    at: row.at.toISOString(),
  };
}

export async function listEvents(taskId: string): Promise<TaskEventDto[]> {
  const rows = await db
    .select()
    .from(taskEvents)
    .where(eq(taskEvents.taskId, taskId))
    .orderBy(asc(taskEvents.at));
  return rows.map(mapEvent);
}

// ── workspaces ──────────────────────────────────────────────────────────────

async function workspaceRow(cwd: string): Promise<typeof workspaces.$inferSelect | null> {
  const key = canonicalCwd(cwd);
  if (!key) return null;
  const [row] = await db.select().from(workspaces).where(eq(workspaces.cwd, key)).limit(1);
  return row ?? null;
}

export async function isWorkspace(cwd: string): Promise<boolean> {
  return Boolean(await workspaceRow(cwd));
}

function mapRepo(row: typeof workspaceRepos.$inferSelect): WorkspaceRepoDto {
  return {
    id: row.id,
    cwd: row.cwd,
    name: row.name,
    path: row.path,
    branch: row.branch,
    role: row.role,
    sortOrder: row.sortOrder,
  };
}

function mapResource(row: typeof workspaceResources.$inferSelect): WorkspaceResourceDto {
  return {
    id: row.id,
    cwd: row.cwd,
    kind: row.kind,
    template: row.template,
    rangeFrom: row.rangeFrom ?? null,
    rangeTo: row.rangeTo ?? null,
    perTask: row.perTask,
    sortOrder: row.sortOrder,
  };
}

function mapEnv(row: typeof workspaceEnvs.$inferSelect): WorkspaceEnvDto {
  return {
    id: row.id,
    cwd: row.cwd,
    path: row.path,
    state: row.state as WorkspaceEnvDto["state"],
    taskId: row.taskId ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapFlow(row: typeof flowVersions.$inferSelect): FlowVersionDto {
  return {
    cwd: row.cwd,
    version: row.version,
    body: row.body as FlowBody,
    author: row.author,
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
  };
}

function mapDraft(row: typeof flowDrafts.$inferSelect): FlowDraftDto {
  return {
    id: row.id,
    cwd: row.cwd,
    baseVersion: row.baseVersion,
    patch: row.patch as FlowPatch,
    author: row.author,
    reason: row.reason,
    status: row.status as FlowDraftDto["status"],
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function latestFlow(cwd: string): Promise<FlowVersionDto | null> {
  const key = canonicalCwd(cwd);
  const [row] = await db
    .select()
    .from(flowVersions)
    .where(eq(flowVersions.cwd, key))
    .orderBy(desc(flowVersions.version))
    .limit(1);
  return row ? mapFlow(row) : null;
}

export async function getFlowVersion(cwd: string, version: number): Promise<FlowVersionDto | null> {
  const [row] = await db
    .select()
    .from(flowVersions)
    .where(and(eq(flowVersions.cwd, canonicalCwd(cwd)), eq(flowVersions.version, version)))
    .limit(1);
  return row ? mapFlow(row) : null;
}

export async function listFlowVersions(cwd: string): Promise<FlowVersionDto[]> {
  const rows = await db
    .select()
    .from(flowVersions)
    .where(eq(flowVersions.cwd, canonicalCwd(cwd)))
    .orderBy(asc(flowVersions.version));
  return rows.map(mapFlow);
}

export async function listDrafts(cwd: string): Promise<FlowDraftDto[]> {
  const rows = await db
    .select()
    .from(flowDrafts)
    .where(eq(flowDrafts.cwd, canonicalCwd(cwd)))
    .orderBy(desc(flowDrafts.createdAt));
  return rows.map(mapDraft);
}

export async function workspaceDto(cwd: string): Promise<WorkspaceDto | null> {
  const key = canonicalCwd(cwd);
  const ws = await workspaceRow(key);
  if (!ws) return null;
  const [repos, resources, envs, drafts, flow] = await Promise.all([
    db.select().from(workspaceRepos).where(eq(workspaceRepos.cwd, key)).orderBy(asc(workspaceRepos.sortOrder)),
    db.select().from(workspaceResources).where(eq(workspaceResources.cwd, key)).orderBy(asc(workspaceResources.sortOrder)),
    db.select().from(workspaceEnvs).where(eq(workspaceEnvs.cwd, key)).orderBy(asc(workspaceEnvs.createdAt)),
    db.select().from(flowDrafts).where(eq(flowDrafts.cwd, key)).orderBy(desc(flowDrafts.createdAt)),
    latestFlow(key),
  ]);
  return {
    cwd: ws.cwd,
    flowVersion: flow?.version ?? 0,
    canCreateTasks: ws.canCreateTasks,
    maxActiveTasks: ws.maxActiveTasks ?? null,
    maxChildChats: ws.maxChildChats ?? null,
    repos: repos.map(mapRepo),
    resources: resources.map(mapResource),
    envs: envs.map(mapEnv),
    drafts: drafts.map(mapDraft),
    createdAt: ws.createdAt.toISOString(),
    updatedAt: ws.updatedAt.toISOString(),
  };
}

/** Make a folder a workspace (idempotent). */
export async function createWorkspace(cwd: string, withFlow = true): Promise<WorkspaceDto> {
  const key = canonicalCwd(cwd);
  if (!key) throw new Error("cwd required");
  await db.insert(workspaces).values({ cwd: key }).onConflictDoNothing();
  if (withFlow && !(await latestFlow(key))) {
    await saveFlowVersion(key, defaultFlowBody(), { author: "human", reason: "стартовый флоу" });
  }
  const dto = await workspaceDto(key);
  return dto!;
}

export async function updateWorkspace(
  cwd: string,
  patch: Partial<{ canCreateTasks: boolean; maxActiveTasks: number | null; maxChildChats: number | null }>,
): Promise<WorkspaceDto | null> {
  const key = canonicalCwd(cwd);
  await db.insert(workspaces).values({ cwd: key }).onConflictDoNothing();
  await db
    .update(workspaces)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(workspaces.cwd, key));
  return workspaceDto(key);
}

export async function deleteWorkspace(cwd: string): Promise<void> {
  const key = canonicalCwd(cwd);
  await db.delete(workspaceRepos).where(eq(workspaceRepos.cwd, key));
  await db.delete(workspaceResources).where(eq(workspaceResources.cwd, key));
  await db.delete(resourceLeases).where(eq(resourceLeases.cwd, key));
  await db.delete(flowDrafts).where(eq(flowDrafts.cwd, key));
  await db.delete(flowVersions).where(eq(flowVersions.cwd, key));
  await db.delete(workspaces).where(eq(workspaces.cwd, key));
}

/** Workspace folders of a board (for badges and the workspace menu). */
export async function listWorkspaceCwds(): Promise<string[]> {
  const rows = await db.select({ cwd: workspaces.cwd }).from(workspaces);
  return rows.map((r) => r.cwd);
}

export async function addRepo(
  cwd: string,
  input: { name?: string; path: string; branch?: string; role?: string },
): Promise<WorkspaceRepoDto> {
  const key = canonicalCwd(cwd);
  await db.insert(workspaces).values({ cwd: key }).onConflictDoNothing();
  const siblings = await db.select().from(workspaceRepos).where(eq(workspaceRepos.cwd, key));
  const [row] = await db
    .insert(workspaceRepos)
    .values({
      cwd: key,
      name: input.name?.trim() || path.basename(input.path),
      path: canonicalCwd(input.path),
      branch: input.branch?.trim() ?? "",
      role: input.role?.trim() ?? "",
      sortOrder: siblings.length,
    })
    .returning();
  return mapRepo(row);
}

export async function updateRepo(
  id: string,
  patch: Partial<{ name: string; path: string; branch: string; role: string }>,
): Promise<WorkspaceRepoDto | null> {
  const [row] = await db.update(workspaceRepos).set(patch).where(eq(workspaceRepos.id, id)).returning();
  return row ? mapRepo(row) : null;
}

export async function deleteRepo(id: string): Promise<void> {
  await db.delete(workspaceRepos).where(eq(workspaceRepos.id, id));
}

export async function addResource(
  cwd: string,
  input: { kind: string; template?: string; rangeFrom?: number | null; rangeTo?: number | null; perTask?: number },
): Promise<WorkspaceResourceDto> {
  const key = canonicalCwd(cwd);
  await db.insert(workspaces).values({ cwd: key }).onConflictDoNothing();
  const siblings = await db.select().from(workspaceResources).where(eq(workspaceResources.cwd, key));
  const [row] = await db
    .insert(workspaceResources)
    .values({
      cwd: key,
      kind: input.kind.trim(),
      template: input.template?.trim() ?? "",
      rangeFrom: input.rangeFrom ?? null,
      rangeTo: input.rangeTo ?? null,
      perTask: Math.max(1, input.perTask ?? 1),
      sortOrder: siblings.length,
    })
    .returning();
  return mapResource(row);
}

export async function updateResource(
  id: string,
  patch: Partial<{ kind: string; template: string; rangeFrom: number | null; rangeTo: number | null; perTask: number }>,
): Promise<WorkspaceResourceDto | null> {
  const [row] = await db.update(workspaceResources).set(patch).where(eq(workspaceResources.id, id)).returning();
  return row ? mapResource(row) : null;
}

export async function deleteResource(id: string): Promise<void> {
  await db.delete(workspaceResources).where(eq(workspaceResources.id, id));
}

// ── flow ────────────────────────────────────────────────────────────────────

/** The starter flow of a workspace: analysis → development → review → done. */
export function defaultFlowBody(): FlowBody {
  return {
    nodes: [
      {
        id: "ana",
        title: "Аналитика",
        kind: "chat",
        instructions:
          "Изучи задачу и контекст в .acpio/context (brief.md, reports/). Напиши отчёт в reports/analysis.md: что меняем, где, риски.",
      },
      {
        id: "dev",
        title: "Разработка",
        kind: "chat",
        instructions:
          "Прочитай reports/analysis.md и правь ветку в этом клоне. В конце — отчёт в reports/dev.md: что сделано, какие файлы, что проверено.",
      },
      {
        id: "rev",
        title: "Ревью",
        kind: "chat",
        instructions: "Проверь изменения в ветке task/<id>, отчёт — в reports/review.md.",
      },
      { id: "done", title: "Готово", kind: "decision", instructions: "" },
    ],
    edges: [
      { from: "ana", to: "dev", gate: "auto" },
      { from: "dev", to: "rev", gate: "auto" },
      { from: "rev", to: "done", gate: "human" },
    ],
  };
}

/** Structural check of a flow body; null = valid. */
export function validateFlowBody(body: FlowBody): string | null {
  if (!body || !Array.isArray(body.nodes) || !Array.isArray(body.edges)) return "флоу без nodes/edges";
  const ids = new Set<string>();
  for (const n of body.nodes) {
    if (!n || typeof n.id !== "string" || !n.id.trim()) return "у узла нет id";
    if (ids.has(n.id)) return `узел ${n.id} повторяется`;
    ids.add(n.id);
    if (n.kind !== "chat" && n.kind !== "decision") return `у узла ${n.id} неверный kind: ${String(n.kind)}`;
  }
  const seen = new Set<string>();
  for (const e of body.edges) {
    if (!e || typeof e.from !== "string" || typeof e.to !== "string") return "ребро без from/to";
    if (!ids.has(e.from)) return `ребро из неизвестного узла ${e.from}`;
    if (!ids.has(e.to)) return `ребро в неизвестный узел ${e.to}`;
    if (e.gate !== "auto" && e.gate !== "human") return `у ребра ${e.from}→${e.to} неверный gate`;
    const key = `${e.from}→${e.to}`;
    if (seen.has(key)) return `ребро ${key} повторяется`;
    seen.add(key);
  }
  return null;
}

/** Apply a draft patch: the keys it carries replace the base arrays. */
export function applyFlowPatch(base: FlowBody, patch: FlowPatch): FlowBody {
  return {
    nodes: patch.nodes ?? base.nodes,
    edges: patch.edges ?? base.edges,
  };
}

export async function saveFlowVersion(
  cwd: string,
  body: FlowBody,
  opts: { author?: string; reason?: string } = {},
): Promise<FlowVersionDto> {
  const key = canonicalCwd(cwd);
  const err = validateFlowBody(body);
  if (err) throw new Error(err);
  const latest = await latestFlow(key);
  const version = (latest?.version ?? 0) + 1;
  const [row] = await db
    .insert(flowVersions)
    .values({
      cwd: key,
      version,
      body,
      author: opts.author ?? "human",
      reason: opts.reason ?? "",
    })
    .returning();
  return mapFlow(row);
}

/** Render `.acpio/context/flow.md` — what the orchestrator reads at its start. */
export function renderFlowMd(flow: FlowVersionDto, stageId: string | null): string {
  const lines: string[] = [];
  lines.push(`# Флоу воркспейса · v${flow.version}`);
  lines.push("");
  if (stageId) lines.push(`Текущая стадия: **${flow.body.nodes.find((n) => n.id === stageId)?.title ?? stageId}**`, "");
  lines.push("## Узлы");
  for (const n of flow.body.nodes) {
    const cur = n.id === stageId ? " ← сейчас" : "";
    lines.push(`- \`${n.id}\` · ${n.title} · ${n.kind}${cur}`);
    if (n.instructions) lines.push(`  инструкция: ${n.instructions}`);
  }
  lines.push("", "## Переходы");
  for (const e of flow.body.edges) {
    lines.push(`- ${e.from} → ${e.to}${e.gate === "human" ? " (нужен апрув человека)" : ""}`);
  }
  lines.push(
    "",
    "Двигать стадию — `stage_move(taskId, to, note?)`. Править флоу — `flow_edit(patch, reason)`: это только черновик, применить может только человек.",
  );
  return lines.join("\n") + "\n";
}

export async function writeFlowMd(taskId: string): Promise<void> {
  const task = await taskRow(taskId);
  if (!task) return;
  const flow = task.flowVersion != null ? await getFlowVersion(task.cwd, task.flowVersion) : await latestFlow(task.cwd);
  if (!flow) return;
  await ensureTaskContext(taskId);
  fs.writeFileSync(path.join(contextDirFor(taskId), "flow.md"), renderFlowMd(flow, task.nodeId ?? null), "utf8");
}

/** Flow version a task is pinned to (falls back to the workspace's latest). */
export async function flowForTask(taskId: string): Promise<FlowVersionDto | null> {
  const task = await taskRow(taskId);
  if (!task) return null;
  return task.flowVersion != null ? await getFlowVersion(task.cwd, task.flowVersion) : await latestFlow(task.cwd);
}

/** An agent's flow change is only a draft; nothing is applied here. */
export async function createDraft(
  cwd: string,
  input: { patch: FlowPatch; author: string; reason?: string },
): Promise<FlowDraftDto> {
  const key = canonicalCwd(cwd);
  const latest = await latestFlow(key);
  const base = latest?.body ?? defaultFlowBody();
  const merged = applyFlowPatch(base, input.patch ?? {});
  const err = validateFlowBody(merged);
  if (err) throw new Error(`патч не сходится с флоу: ${err}`);
  const [row] = await db
    .insert(flowDrafts)
    .values({
      cwd: key,
      baseVersion: latest?.version ?? 0,
      patch: input.patch ?? {},
      author: input.author,
      reason: input.reason ?? "",
      status: "draft",
    })
    .returning();
  return mapDraft(row);
}

export async function getDraft(id: string): Promise<FlowDraftDto | null> {
  const [row] = await db.select().from(flowDrafts).where(eq(flowDrafts.id, id)).limit(1);
  return row ? mapDraft(row) : null;
}

/** A person accepts a draft → the next version (author = the agent, reason kept).
 *  A draft written against an older version can no longer be accepted. */
export async function acceptDraft(id: string): Promise<{ ok: true; flow: FlowVersionDto } | { ok: false; error: string; draft: FlowDraftDto }> {
  const draft = await getDraft(id);
  if (!draft) throw new Error("черновик не найден");
  if (draft.status !== "draft") return { ok: false, error: "черновик уже закрыт", draft };
  const latest = await latestFlow(draft.cwd);
  if ((latest?.version ?? 0) !== draft.baseVersion) {
    const [row] = await db.update(flowDrafts).set({ status: "stale", updatedAt: new Date() }).where(eq(flowDrafts.id, id)).returning();
    return { ok: false, error: "черновик устарел: база уже не последняя версия", draft: mapDraft(row) };
  }
  const merged = applyFlowPatch(latest!.body, draft.patch);
  const flow = await saveFlowVersion(draft.cwd, merged, { author: draft.author, reason: draft.reason });
  await db.update(flowDrafts).set({ status: "accepted", updatedAt: new Date() }).where(eq(flowDrafts.id, id));
  return { ok: true, flow };
}

export async function rejectDraft(id: string): Promise<FlowDraftDto | null> {
  const [row] = await db
    .update(flowDrafts)
    .set({ status: "rejected", updatedAt: new Date() })
    .where(eq(flowDrafts.id, id))
    .returning();
  return row ? mapDraft(row) : null;
}

// ── stage moves ─────────────────────────────────────────────────────────────

export type StageMoveOutcome =
  | { ok: true; moved: string; node: FlowNode; flow: FlowVersionDto; from: string | null; edgeGate: FlowEdge["gate"] | null }
  | { ok: false; error: string };

/**
 * Move a task along the flow. The server holds the rules: an edge must exist
 * between the current node and the target, and a `human` gate refuses an agent
 * (`by !== "human"`) — a person taking the step in the UI IS the approval.
 */
export async function moveTaskStage(
  taskId: string,
  to: string,
  opts: { by: string; note?: string },
): Promise<StageMoveOutcome> {
  const task = await taskRow(taskId);
  if (!task) return { ok: false, error: `задачи ${taskId} нет` };
  if (task.state === "closed") return { ok: false, error: "задача закрыта" };
  const flow = await flowForTask(taskId);
  if (!flow) return { ok: false, error: "у задачи нет флоу" };
  const target = flow.body.nodes.find((n) => n.id === to);
  if (!target) return { ok: false, error: `во флоу нет узла ${to}` };
  const from = task.nodeId ?? null;
  let edge: FlowEdge | undefined;
  if (from) {
    edge = flow.body.edges.find((e) => e.from === from && e.to === to);
    if (!edge) return { ok: false, error: `перехода ${from} → ${to} нет во флоу` };
    if (edge.gate === "human" && opts.by !== "human") {
      return { ok: false, error: `переход «${from} → ${to}» требует подтверждения человека (ask_human)` };
    }
  }
  await updateTask(taskId, { nodeId: to, ...(task.flowVersion == null ? { flowVersion: flow.version } : {}) });
  await appendEvent({
    taskId,
    kind: "move",
    fromNode: from,
    toNode: to,
    by: opts.by,
    note: opts.note ?? "",
  });
  if (edge?.gate === "human" && opts.by === "human") {
    await appendEvent({ taskId, kind: "approve", fromNode: from, toNode: to, by: "human" });
  }
  await writeFlowMd(taskId);
  return { ok: true, moved: to, node: target, flow, from, edgeGate: edge?.gate ?? null };
}

/** Brief handed to the chat a `chat`-node opens: node instruction + context paths + note. */
export function nodeBrief(node: FlowNode, taskId: string, note?: string): string {
  const lines: string[] = [];
  lines.push(node.instructions?.trim() || `Стадия «${node.title}».`);
  lines.push("");
  lines.push("Контекст задачи: `.acpio/context` (brief.md, reports/). Отчёт этой стадии пиши в `reports/`.");
  if (note?.trim()) lines.push("", `От оркестратора: ${note.trim()}`);
  lines.push("", `Задача: ${taskId}.`);
  return lines.join("\n");
}

// ── env pool, leases, resources ─────────────────────────────────────────────

export async function taskEnv(taskId: string): Promise<WorkspaceEnvDto | null> {
  const [row] = await db.select().from(workspaceEnvs).where(eq(workspaceEnvs.taskId, taskId)).limit(1);
  return row ? mapEnv(row) : null;
}

async function git(args: string[], cwd?: string): Promise<{ ok: boolean; out: string; err: string }> {
  try {
    const { stdout, stderr } = await execFileAsync("git", args, {
      cwd,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
    });
    return { ok: true, out: stdout, err: stderr };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return { ok: false, out: String(e.stdout ?? ""), err: String(e.stderr ?? e.message ?? err) };
  }
}

/** Keep `.acpio/` out of `git status` inside a task clone. */
function excludeAcpio(repoDir: string): void {
  try {
    const infoDir = path.join(repoDir, ".git", "info");
    if (!fs.existsSync(path.join(repoDir, ".git"))) return;
    fs.mkdirSync(infoDir, { recursive: true });
    const file = path.join(infoDir, "exclude");
    const prev = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    if (!prev.split(/\r?\n/).includes(".acpio/")) fs.appendFileSync(file, `${prev.endsWith("\n") || !prev ? "" : "\n"}.acpio/\n`);
  } catch {
    /* an env that is not a git checkout still works — the exclude is cosmetic */
  }
}

function nextEnvIndex(cwd: string, base: string, taskId: string): number {
  const clonesDir = path.join(cwd, "clones");
  let n = 1;
  try {
    for (const name of fs.readdirSync(clonesDir)) {
      const m = name.match(new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}@${taskId}-(\\d+)$`));
      if (m) n = Math.max(n, Number(m[1]) + 1);
    }
  } catch {
    /* no clones yet */
  }
  return n;
}

function renderEnvManifest(input: {
  envId: string;
  workspace: string;
  taskId: string;
  branch: string;
  state: string;
  repos: WorkspaceRepoDto[];
  leases: Array<{ kind: string; value: string }>;
}): string {
  const lines = [
    `# Окружение ${input.envId}`,
    "",
    `- воркспейс: ${input.workspace}`,
    `- задача: ${input.taskId}`,
    `- ветка: ${input.branch}`,
    `- состояние: ${input.state}`,
    "",
    "## Репозитории",
    ...input.repos.map((r) => `- ${r.name || path.basename(r.path)} · ${r.path}${r.branch ? ` · база ${r.branch}` : ""}${r.role ? ` · ${r.role}` : ""}`),
    "",
    "## Ресурсы",
    ...(input.leases.length ? input.leases.map((l) => `- ${l.kind}: ${l.value}`) : ["- (нет)"]),
    "",
  ];
  return lines.join("\n");
}

function writeEnvManifest(envPath: string, manifest: string): void {
  const dir = path.join(envPath, ".acpio", "envs");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "manifest.md"), manifest, "utf8");
}

/**
 * Hand the task its environment: a free one from the pool (`ready`/`used`), or
 * a fresh clone of the workspace's repos (`clones/<ws>@<task>-<n>`, branch
 * `task/<task>`) with its resource leases and manifest. `ok:false` only when
 * there is nothing to clone or git failed — the caller falls back to the
 * workspace folder.
 */
export async function leaseEnv(
  taskId: string,
): Promise<{ ok: true; env: WorkspaceEnvDto; reused: boolean; leases: Array<{ kind: string; value: string }> } | { ok: false; error: string }> {
  const task = await taskRow(taskId);
  if (!task) return { ok: false, error: `задачи ${taskId} нет` };
  const cwd = task.cwd;
  const free = await db
    .select()
    .from(workspaceEnvs)
    .where(and(eq(workspaceEnvs.cwd, cwd), isNull(workspaceEnvs.taskId), inArray(workspaceEnvs.state, ["ready", "used"])))
    .limit(1);
  if (free[0]) {
    const [row] = await db
      .update(workspaceEnvs)
      .set({ taskId, updatedAt: new Date() })
      .where(eq(workspaceEnvs.id, free[0].id))
      .returning();
    return { ok: true, env: mapEnv(row), reused: true, leases: [] };
  }
  const repos = await db.select().from(workspaceRepos).where(eq(workspaceRepos.cwd, cwd)).orderBy(asc(workspaceRepos.sortOrder));
  if (!repos.length) return { ok: false, error: "в воркспейсе не заведено ни одного репозитория — клонировать нечего" };

  const base = path.basename(cwd) || "workspace";
  const n = nextEnvIndex(cwd, base, taskId);
  const envPath = path.join(cwd, "clones", `${base}@${taskId}-${n}`);
  fs.mkdirSync(envPath, { recursive: true });
  const envId = randomUUID();
  const branch = `task/${taskId}`;
  const dirs: string[] = [];
  for (const repo of repos) {
    if (!repo.path || !fs.existsSync(repo.path)) {
      fs.rmSync(envPath, { recursive: true, force: true });
      return { ok: false, error: `репозиторий ${repo.name || repo.path} не найден: ${repo.path}` };
    }
    const dest = repos.length === 1 ? envPath : path.join(envPath, repo.name || path.basename(repo.path));
    const cloneArgs = ["clone", "--quiet", ...(repo.branch ? ["-b", repo.branch] : []), repo.path, dest];
    const cloned = await git(cloneArgs);
    if (!cloned.ok) {
      fs.rmSync(envPath, { recursive: true, force: true });
      return { ok: false, error: `git clone ${repo.path} не удался: ${cloned.err.trim() || cloned.out.trim()}` };
    }
    const switched = await git(["-C", dest, "checkout", "--quiet", "-b", branch]);
    if (!switched.ok) await git(["-C", dest, "checkout", "--quiet", branch]);
    excludeAcpio(dest);
    dirs.push(dest);
  }
  const [envRow] = await db
    .insert(workspaceEnvs)
    .values({ id: envId, cwd, path: envPath, state: "new", taskId })
    .returning();
  let leases: Array<{ kind: string; value: string }>;
  try {
    leases = await allocateResources(cwd, taskId, envId);
  } catch (err) {
    // Nothing is handed out half-made: the fresh clone is dropped with its row.
    await db.delete(workspaceEnvs).where(eq(workspaceEnvs.id, envId));
    await db.delete(resourceLeases).where(eq(resourceLeases.envId, envId));
    fs.rmSync(envPath, { recursive: true, force: true });
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  writeEnvManifest(
    envPath,
    renderEnvManifest({ envId, workspace: cwd, taskId, branch, state: "new", repos: repos.map(mapRepo), leases: leases.map((l) => ({ kind: l.kind, value: l.value })) }),
  );
  return { ok: true, env: mapEnv(envRow), reused: false, leases: leases.map((l) => ({ kind: l.kind, value: l.value })) };
}

/** Return an env to the pool: task link dropped, its `.acpio/context` gone,
 *  its leases freed. The env folder itself (with its clones) stays. */
export async function releaseEnv(envId: string, state?: WorkspaceEnvDto["state"]): Promise<WorkspaceEnvDto | null> {
  const [row] = await db.select().from(workspaceEnvs).where(eq(workspaceEnvs.id, envId)).limit(1);
  if (!row) return null;
  unlinkContextDir(row.path);
  await db.delete(resourceLeases).where(eq(resourceLeases.envId, envId));
  const [next] = await db
    .update(workspaceEnvs)
    .set({ taskId: null, state: state ?? "used", updatedAt: new Date() })
    .where(eq(workspaceEnvs.id, envId))
    .returning();
  return mapEnv(next);
}

/** Register an env folder a chat prepared by hand. */
export async function registerEnv(taskId: string, envPath: string): Promise<WorkspaceEnvDto> {
  const task = await taskRow(taskId);
  if (!task) throw new Error(`задачи ${taskId} нет`);
  const abs = path.resolve(task.cwd, envPath);
  const [existing] = await db.select().from(workspaceEnvs).where(eq(workspaceEnvs.path, abs)).limit(1);
  if (existing) {
    const [row] = await db
      .update(workspaceEnvs)
      .set({ taskId, updatedAt: new Date() })
      .where(eq(workspaceEnvs.id, existing.id))
      .returning();
    return mapEnv(row);
  }
  const [row] = await db
    .insert(workspaceEnvs)
    .values({ cwd: task.cwd, path: abs, state: "new", taskId })
    .returning();
  return mapEnv(row);
}

/** Allocate the workspace's resources for a task (optionally tied to an env).
 *  `UNIQUE(cwd, kind, value)` is the arbiter: a taken value is skipped. */
export async function allocateResources(
  cwd: string,
  taskId: string,
  envId?: string | null,
  opts: { kind?: string; count?: number } = {},
): Promise<Array<{ kind: string; value: string }>> {
  const rows = await db
    .select()
    .from(workspaceResources)
    .where(opts.kind ? and(eq(workspaceResources.cwd, cwd), eq(workspaceResources.kind, opts.kind)) : eq(workspaceResources.cwd, cwd))
    .orderBy(asc(workspaceResources.sortOrder));
  if (opts.kind && !rows.length) throw new Error(`в воркспейсе нет ресурса вида «${opts.kind}»`);
  const out: Array<{ kind: string; value: string }> = [];
  for (const res of rows) {
    const want = Math.max(1, opts.count ?? res.perTask);
    const taken = new Set(
      (
        await db
          .select({ value: resourceLeases.value })
          .from(resourceLeases)
          .where(and(eq(resourceLeases.cwd, cwd), eq(resourceLeases.kind, res.kind)))
      ).map((r) => r.value),
    );
    const candidates: string[] = [];
    if (res.rangeFrom != null && res.rangeTo != null) {
      for (let port = res.rangeFrom; port <= res.rangeTo && candidates.length < want; port++) {
        const v = String(port);
        if (!taken.has(v)) candidates.push(v);
      }
    } else {
      const tpl = res.template || `${res.kind}_<task>_<n>`;
      for (let n = 1; candidates.length < want && n < 1000; n++) {
        const v = tpl.replace(/<task>/g, taskId).replace(/<n>/g, String(n));
        if (!taken.has(v)) candidates.push(v);
      }
    }
    if (candidates.length < want) {
      throw new Error(`ресурс ${res.kind}: свободных значений не осталось (нужно ${want}, есть ${candidates.length})`);
    }
    for (const value of candidates) {
      const [lease] = await db
        .insert(resourceLeases)
        .values({ cwd, kind: res.kind, value, taskId, envId: envId ?? null })
        .onConflictDoNothing()
        .returning();
      if (lease) out.push({ kind: res.kind, value });
    }
  }
  return out;
}

export async function listTaskLeases(taskId: string): Promise<Array<{ kind: string; value: string; envId: string | null }>> {
  const rows = await db.select().from(resourceLeases).where(eq(resourceLeases.taskId, taskId));
  return rows.map((r) => ({ kind: r.kind, value: r.value, envId: r.envId ?? null }));
}

/** Limits a task-creating orchestrator is checked against. */
export async function orchestratorLimits(cwd: string, sessionId: string): Promise<
  | { ok: true; ws: WorkspaceDto }
  | { ok: false; error: string }
> {
  const ws = await workspaceDto(cwd);
  if (!ws) return { ok: false, error: "папка не воркспейс" };
  if (!ws.canCreateTasks) return { ok: false, error: "в воркспейсе выключено «оркестратор может заводить задачи»" };
  if (ws.maxActiveTasks != null) {
    const active = await db
      .select({ id: boardTasks.id })
      .from(boardTasks)
      .where(and(eq(boardTasks.leadSessionId, sessionId), eq(boardTasks.state, "open")));
    if (active.length >= ws.maxActiveTasks) {
      return { ok: false, error: `лимит активных задач на оркестратора: ${ws.maxActiveTasks}` };
    }
  }
  return { ok: true, ws };
}

/** How many child chats are running under an orchestrator right now. */
export async function runningChildChats(sessionId: string): Promise<number> {
  const rows = await db
    .select({ id: sessions.id })
    .from(sessions)
    .where(and(eq(sessions.parentSessionId, sessionId), eq(sessions.status, "running"), isNull(sessions.boardId)));
  return rows.length;
}

export { sql };
