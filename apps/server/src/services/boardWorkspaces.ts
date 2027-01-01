/**
 * Board workspaces: tasks, their context folders, workspace folders (the text
 * description + port range), the env pool and leases, and the flow (versions +
 * agent drafts). The server owns the rules (edges, gates, leases); the chats
 * only ask. Nothing here opens chats or runs prompts — that lives in
 * `acp/sessionManager.ts`, which composes these functions with `createSession`
 * and `runPrompt`.
 *
 * Experiments live on an isolated DB (`scripts/dev-db.mjs`), so paths under
 * DATA_DIR follow the DB the way attachments already do.
 */
import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, or } from "drizzle-orm";
import type {
  AcpUsage,
  BoardTaskDto,
  FlowBody,
  FlowDraftDto,
  FlowEdge,
  FlowNode,
  FlowPatch,
  FlowTemplateDto,
  FlowVersionDto,
  TaskEventDto,
  TaskSummaryDto,
  WorkspaceDto,
  WorkspaceEnvDto,
  WorkspaceEnvItemDto,
} from "@acpio/shared";
import { applyFlowPatch, canonicalCwd } from "@acpio/shared";
import { db, DATA_DIR } from "../db/client.js";
import {
  boardTasks,
  flowDrafts,
  flowTemplates,
  flowVersions,
  resourceLeases,
  sessions,
  taskEvents,
  workspaceEnvs,
  workspaces,
} from "../db/schema.js";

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

/** Where a chat's folder shows the task context, relative to that folder. The
 *  workspace root is home to every task on the board, so each task gets its
 *  own link there (`.acpio/tasks/<id>`); an env clone belongs to one task and
 *  carries its context as `.acpio/context`. */
export function contextRelPath(cwd: string, taskId: string): string {
  return cwd && fs.existsSync(workspaceMdPath(cwd)) ? `.acpio/tasks/${taskId}` : ".acpio/context";
}

/**
 * A path a chat names, resolved in the chat's folder — with `.acpio/tasks/<id>`
 * followed into the task's context folder when that link is already gone.
 *
 * Closing a task drops the lead chat's link (see `closeTask`) while the context
 * folder stays, and the orchestrator writes its final answer right after the
 * close still naming the link: the picture behind it has to resolve.
 */
export function resolveChatPath(cwd: string, raw: string): string {
  if (path.isAbsolute(raw)) return path.resolve(raw);
  const direct = path.resolve(cwd, raw);
  const link = /^\.acpio[\\/]tasks[\\/]([^\\/]+)(?:[\\/](.*))?$/.exec(raw);
  const id = link?.[1];
  if (!id || id === "." || id === ".." || fs.existsSync(direct)) return direct;
  return path.join(contextDirFor(id), link?.[2] ?? "");
}

/** Point the chat's folder at the task's context folder (see `contextRelPath`).
 *  In a clone (the env folder is the repo root) the link is kept out of git. */
export function linkContextDir(cwd: string, taskId: string): void {
  if (!cwd) return;
  const dir = contextDirFor(taskId);
  fs.mkdirSync(path.join(dir, "reports"), { recursive: true });
  linkDir(dir, path.join(cwd, contextRelPath(cwd, taskId)));
  excludeAcpioFromGit(cwd);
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

/** The task's context folder as a flat list: a file per row, a junction
 *  (`from/<id>`) with `link: true` and the title of the task it points at. The
 *  task card pane reads it; nothing here writes.
 *
 *  Only the task's own documents are listed: brief.md, flow.md, reports/,
 *  notes/ and the from/ links. The rest of the folder (a `tmp/` of logs and
 *  benchmarks, stray patches at the root — 600 files on one task) is the
 *  agent's scratchpad and stays out of the card. */
export async function listContextFiles(
  taskId: string,
  maxDepth = 4,
): Promise<Array<{ path: string; size: number; link: boolean; title?: string }>> {
  const out: Array<{ path: string; size: number; link: boolean; title?: string }> = [];
  const root = contextDirFor(taskId);
  const walk = (dir: string, rel: string, depth: number): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (/\.feedback\.md$/i.test(entry.name)) continue;
      const abs = path.join(dir, entry.name);
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      let stat: fs.Stats;
      try {
        stat = fs.lstatSync(abs);
      } catch {
        continue;
      }
      if (stat.isSymbolicLink()) {
        out.push({ path: `${relPath}/`, size: 0, link: true });
      } else if (stat.isDirectory()) {
        if (depth < maxDepth) walk(abs, relPath, depth + 1);
      } else {
        out.push({ path: relPath, size: stat.size, link: false });
      }
    }
  };
  for (const name of ["brief.md", "flow.md"]) {
    try {
      const stat = fs.lstatSync(path.join(root, name));
      if (stat.isFile()) out.push({ path: name, size: stat.size, link: false });
    } catch {
      /* not written yet */
    }
  }
  walk(path.join(root, "reports"), "reports", 0);
  walk(path.join(root, "notes"), "notes", 0);
  for (const name of listJunctionIds(path.join(root, "from"))) {
    out.push({ path: `from/${name}/`, size: 0, link: true });
  }
  out.sort((a, b) => a.path.localeCompare(b.path));
  const fromIds = out
    .filter((f) => f.link && f.path.startsWith("from/"))
    .map((f) => f.path.slice("from/".length, -1));
  if (fromIds.length) {
    const rows = await db
      .select({ id: boardTasks.id, title: boardTasks.title })
      .from(boardTasks)
      .where(inArray(boardTasks.id, fromIds));
    const titles = new Map(rows.map((r) => [r.id, r.title]));
    for (const f of out) {
      if (!f.link || !f.path.startsWith("from/")) continue;
      const title = titles.get(f.path.slice("from/".length, -1));
      if (title) f.title = title;
    }
  }
  return out;
}

/** Ports the task's environment holds (`resource_leases` of kind `port`). */
export async function taskPorts(taskId: string): Promise<string[]> {
  const rows = await db
    .select({ value: resourceLeases.value })
    .from(resourceLeases)
    .where(and(eq(resourceLeases.taskId, taskId), eq(resourceLeases.kind, "port")));
  return rows.map((r) => r.value).sort((a, b) => Number(a) - Number(b));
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

/** The orchestrator's tasks as its card lists them: stage title and state. */
export async function orchestratorTaskList(
  task: BoardTaskDto,
  currentFlow: FlowVersionDto | null,
): Promise<TaskSummaryDto[]> {
  const list = task.leadSessionId ? await listTasksByLead(task.leadSessionId) : [];
  if (!list.some((t) => t.id === task.id)) list.unshift(task);
  return Promise.all(
    list.map(async (t) => {
      const flow = t.id === task.id ? currentFlow : await flowForTask(t.id);
      const node = t.nodeId ? flow?.body.nodes.find((n) => n.id === t.nodeId) : undefined;
      return {
        id: t.id,
        title: t.title,
        state: t.state,
        stage: t.nodeId ? { id: t.nodeId, title: node?.title ?? t.nodeId } : null,
      };
    }),
  );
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
  const ws = await workspaceRow(rows[0].cwd);
  return Boolean(ws?.enabled);
}

/**
 * The orchestrator a child chat reports to once its turn ends: the chat that
 * spawned it, or the lead of the task whose stage chat it is. Null for an
 * orchestrator itself (the card's own chat, or a fresh lead chat tagged with
 * the task it leads), for a plain chat, and for a task that is gone or closed
 * — nobody to wake there.
 */
export async function chatOwner(sessionId: string): Promise<string | null> {
  const rows = await db
    .select({
      id: sessions.id,
      taskId: sessions.taskId,
      parentSessionId: sessions.parentSessionId,
    })
    .from(sessions)
    .where(eq(sessions.id, sessionId))
    .limit(1);
  const row = rows[0];
  if (!row || !row.taskId || row.taskId === row.id) return null;
  const task = await getTask(row.taskId);
  if (!task || task.state !== "open") return null;
  const owner = row.parentSessionId ?? task.leadSessionId ?? null;
  return owner === sessionId ? null : owner;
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

/** Close a task: the card, context, chats and incoming `from` links live on,
 *  while its envs and port leases go back to the pool. */
export async function closeTask(id: string, by = "human", note = ""): Promise<boolean> {
  const task = await taskRow(id);
  if (!task) return false;
  if (task.state !== "closed") {
    await updateTask(id, { state: "closed" });
    await db.update(sessions).set({ doneAt: new Date() }).where(eq(sessions.taskId, id));
    await appendEvent({ taskId: id, kind: "closed", by, note });
  }
  // The orchestrator stops leading it: its `.acpio/tasks/<id>` link is spent.
  await unlinkLeadTaskLink(task.leadSessionId, id);
  // A finished task leaves no workspace busy: envs return to the pool and
  // their ports are freed, whether the task was closed by hand, by the
  // orchestrator or by reaching the terminal stage.
  const envs = await db.select().from(workspaceEnvs).where(eq(workspaceEnvs.taskId, id));
  for (const env of envs) await releaseEnv(env.id, "used");
  await db.delete(resourceLeases).where(eq(resourceLeases.taskId, id));
  return true;
}

/** Reopen a closed task (a Reopen on the board or a prompt written into the
 *  card). The env went back to the pool on close; the next lease takes one. */
export async function reopenTask(id: string, by = "human"): Promise<boolean> {
  const task = await taskRow(id);
  if (!task) return false;
  if (task.state === "open") return true;
  await updateTask(id, { state: "open" });
  // Reopen wakes the lead and the chats that work for it (stage chats, spawned
  // children); an orchestrator chat retired by a handover stays done — the
  // replacement finished it, not the close — and an archived chat was put
  // away on purpose (a stage chat of a flow the task no longer runs).
  await db
    .update(sessions)
    .set({ doneAt: null })
    .where(
      and(
        eq(sessions.taskId, id),
        eq(sessions.archived, false),
        or(
          eq(sessions.id, task.leadSessionId ?? ""),
          isNotNull(sessions.nodeId),
          isNotNull(sessions.parentSessionId),
        ),
      ),
    );
  await appendEvent({ taskId: id, kind: "reopened", by });
  await linkLeadTaskLink(task.leadSessionId, id);
  return true;
}

/** Make another chat the task's lead — the one chat that moves its stages.
 *  The old lead loses the task's `.acpio/tasks/<id>` link and is done; the new
 *  one gets the link; the journal records the handover. */
export async function setTaskLead(taskId: string, leadSessionId: string, by = "human"): Promise<boolean> {
  const task = await taskRow(taskId);
  if (!task) return false;
  if (task.leadSessionId === leadSessionId) return true;
  const prev = task.leadSessionId;
  await updateTask(taskId, { leadSessionId });
  await unlinkLeadTaskLink(prev, taskId);
  await linkLeadTaskLink(leadSessionId, taskId);
  // The chat that lost the task is finished — unless another open task still
  // stands behind it: one chat can lead several and lives on for them.
  if (prev) {
    const rest = await db
      .select({ id: boardTasks.id })
      .from(boardTasks)
      .where(
        and(eq(boardTasks.leadSessionId, prev), eq(boardTasks.state, "open"), ne(boardTasks.id, taskId)),
      )
      .limit(1);
    if (!rest.length) await db.update(sessions).set({ doneAt: new Date() }).where(eq(sessions.id, prev));
  }
  await appendEvent({ taskId, kind: "orch", by });
  return true;
}

/** Drop the lead chat's `.acpio/tasks/<id>` link — a closed or deleted task
 *  leaves no folder behind in the workspace root. */
async function unlinkLeadTaskLink(leadSessionId: string | null, taskId: string): Promise<void> {
  if (!leadSessionId) return;
  const lead = await db
    .select({ cwd: sessions.cwd })
    .from(sessions)
    .where(eq(sessions.id, leadSessionId))
    .limit(1);
  if (lead[0]?.cwd) removeLink(path.join(lead[0].cwd, ".acpio", "tasks", taskId));
}

/** Bring the lead chat's `.acpio/tasks/<id>` link back when its task reopens. */
async function linkLeadTaskLink(leadSessionId: string | null, taskId: string): Promise<void> {
  if (!leadSessionId) return;
  const lead = await db
    .select({ cwd: sessions.cwd })
    .from(sessions)
    .where(eq(sessions.id, leadSessionId))
    .limit(1);
  if (lead[0]?.cwd) {
    fs.mkdirSync(path.join(contextDirFor(taskId), "reports"), { recursive: true });
    linkDir(contextDirFor(taskId), path.join(lead[0].cwd, ".acpio", "tasks", taskId));
  }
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
  await unlinkLeadTaskLink(task.leadSessionId, id);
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

/** Pending drafts of a workspace. A resolved one (accepted, rejected, stale)
 *  stays in the table for the record but is no longer an offer: listing it kept
 *  the agent's comment hanging over the flow after the person had applied it. */
export async function listDrafts(cwd: string): Promise<FlowDraftDto[]> {
  const rows = await db
    .select()
    .from(flowDrafts)
    .where(and(eq(flowDrafts.cwd, canonicalCwd(cwd)), eq(flowDrafts.status, "draft")))
    .orderBy(desc(flowDrafts.createdAt));
  return rows.map(mapDraft);
}

export async function workspaceDto(cwd: string): Promise<WorkspaceDto | null> {
  const key = canonicalCwd(cwd);
  const ws = await workspaceRow(key);
  if (!ws) return null;
  const [drafts, flow] = await Promise.all([listDrafts(key), latestFlow(key)]);
  return {
    cwd: ws.cwd,
    enabled: ws.enabled,
    flowVersion: flow?.version ?? 0,
    description: readWorkspaceDescription(key),
    canCreateTasks: ws.canCreateTasks,
    maxActiveTasks: ws.maxActiveTasks ?? null,
    maxChildChats: ws.maxChildChats ?? null,
    portFrom: ws.portFrom,
    portTo: ws.portTo,
    portsPerTask: ws.portsPerTask,
    drafts,
    createdAt: ws.createdAt.toISOString(),
    updatedAt: ws.updatedAt.toISOString(),
  };
}

/** The workspace's own text: `.acpio/workspace.md` — repo links, how to bring
 *  the env up, agreements. Free-form; the server only stores and reads it. */
export function workspaceMdPath(cwd: string): string {
  return path.join(cwd, ".acpio", "workspace.md");
}

function readWorkspaceDescription(cwd: string): string {
  try {
    return fs.readFileSync(workspaceMdPath(cwd), "utf8");
  } catch {
    return "";
  }
}

function writeWorkspaceDescription(cwd: string, text: string): void {
  const file = workspaceMdPath(cwd);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, "utf8");
}

/** The starter text of a new workspace: the questions a person answers once. */
function workspaceStarter(name: string): string {
  return [
    `# Воркспейс · ${name}`,
    "",
    "Свободный текст: ссылки на репозитории, что и откуда клонировать, как поднять окружение, договорённости.",
    "",
    "## Репозитории",
    "- (этот каталог; другие — путём или git URL)",
    "",
    "## Как поднять",
    "- (что запустить, какие сервисы и порты)",
    "",
    "## Договорённости",
    "- (что важно знать чатам воркспейса)",
    "",
  ].join("\n");
}

/** Make a folder a workspace (idempotent). */
export async function createWorkspace(cwd: string, withFlow = true): Promise<WorkspaceDto> {
  const key = canonicalCwd(cwd);
  if (!key) throw new Error("cwd required");
  await db.insert(workspaces).values({ cwd: key }).onConflictDoNothing();
  if (withFlow && !(await latestFlow(key))) {
    await saveFlowVersion(key, defaultFlowBody(), { author: "human", reason: "стартовый флоу" });
  }
  if (!fs.existsSync(workspaceMdPath(key))) {
    writeWorkspaceDescription(key, workspaceStarter(path.basename(key) || key));
  }
  const dto = await workspaceDto(key);
  return dto!;
}

export async function updateWorkspace(
  cwd: string,
  patch: Partial<{
    description: string;
    enabled: boolean;
    canCreateTasks: boolean;
    maxActiveTasks: number | null;
    maxChildChats: number | null;
    portFrom: number;
    portTo: number;
    portsPerTask: number;
  }>,
): Promise<WorkspaceDto | null> {
  const key = canonicalCwd(cwd);
  await db.insert(workspaces).values({ cwd: key }).onConflictDoNothing();
  const cur = await workspaceRow(key);
  if (!cur) return null;
  const { description, ...rest } = patch;
  const portFrom = rest.portFrom ?? cur.portFrom;
  const portTo = rest.portTo ?? cur.portTo;
  if (portFrom < 1 || portTo > 65535 || portFrom > portTo) {
    throw new Error(`диапазон портов ${portFrom}–${portTo} неверный: нужно 1–65535 и начало ≤ конца`);
  }
  if (rest.portsPerTask != null && rest.portsPerTask < 1) {
    throw new Error("портов на задачу должно быть не меньше одного");
  }
  await db
    .update(workspaces)
    .set({ ...rest, portFrom, portTo, updatedAt: new Date() })
    .where(eq(workspaces.cwd, key));
  if (description !== undefined) writeWorkspaceDescription(key, description);
  return workspaceDto(key);
}

export async function deleteWorkspace(cwd: string): Promise<void> {
  const key = canonicalCwd(cwd);
  await db.delete(resourceLeases).where(eq(resourceLeases.cwd, key));
  await db.delete(flowDrafts).where(eq(flowDrafts.cwd, key));
  await db.delete(flowVersions).where(eq(flowVersions.cwd, key));
  await db.delete(workspaces).where(eq(workspaces.cwd, key));
  fs.rmSync(workspaceMdPath(key), { force: true });
}

/** Workspace folders of a board (for badges and the workspace menu). */
export async function listWorkspaceCwds(): Promise<string[]> {
  const rows = await db.select({ cwd: workspaces.cwd }).from(workspaces);
  return rows.map((r) => r.cwd);
}

// ── flow ────────────────────────────────────────────────────────────────────

/** The starter flow of a workspace: analysis and plan → development and a
 *  live check → acceptance → done. A person approves the entry into development
 *  and the acceptance; acceptance can send the task back to development. */
export function defaultFlowBody(): FlowBody {
  return {
    nodes: [
      {
        id: "analytics",
        title: "Аналитика и план",
        kind: "chat",
        instructions:
          "Изучи задачу и контекст в .acpio/context (brief.md, reports/). Напиши отчёт в reports/analysis.md: что меняем, где, риски, пошаговый план работ и как проверим результат на живую. Отчёт — основание для апрува человеком перехода к разработке. В ответе дай ссылку на отчёт: [reports/analysis.md](reports/analysis.md).",
      },
      {
        id: "development",
        title: "Разработка и проверка на живую",
        kind: "chat",
        instructions:
          "Прочитай reports/analysis.md и правь ветку в этом клоне по плану. Затем проверь результат на живую: собери и запусти приложение в окружении, пройди сценарий задачи (UI — в браузере), а не только тестами. В конце — отчёт в reports/dev.md: что сделано, какие файлы, как и чем проверено на живую и что показала проверка. В ответе дай ссылку на отчёт: [reports/dev.md](reports/dev.md).",
      },
      {
        id: "acceptance",
        title: "Приёмка",
        kind: "chat",
        instructions:
          "Проверь изменения в ветке task/<id>, отчёт reports/dev.md и результат на живом окружении; отчёт — в reports/review.md. Если задача визуальная (меняет интерфейс, вёрстку, внешний вид), обязателен показ скриншотов: сохрани скриншоты в reports/ и покажи их в ответе через ![описание](путь); визуальная задача без скриншотов не принимается. В ответе дай ссылку на отчёт: [reports/review.md](reports/review.md).",
      },
      { id: "done", title: "Готово", kind: "decision", instructions: "" },
    ],
    edges: [
      { from: "analytics", to: "development", gate: "human" },
      { from: "development", to: "acceptance", gate: "auto" },
      { from: "acceptance", to: "done", gate: "human" },
      { from: "acceptance", to: "development", gate: "auto" },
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
    if ((n.x !== undefined && !Number.isFinite(n.x)) || (n.y !== undefined && !Number.isFinite(n.y)))
      return `у узла ${n.id} неверные координаты`;
  }
  const seen = new Set<string>();
  for (const e of body.edges) {
    if (!e || typeof e.from !== "string" || typeof e.to !== "string") return "ребро без from/to";
    if (!ids.has(e.from)) return `ребро из неизвестного узла ${e.from}`;
    if (!ids.has(e.to)) return `ребро в неизвестный узел ${e.to}`;
    if (e.gate !== "auto" && e.gate !== "human") return `у ребра ${e.from}→${e.to} неверный gate`;
    if (e.when !== undefined && (typeof e.when !== "string" || e.when.length > 200))
      return `у ребра ${e.from}→${e.to} неверное условие`;
    const key = `${e.from}→${e.to}`;
    if (seen.has(key)) return `ребро ${key} повторяется`;
    seen.add(key);
  }
  return null;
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
    const run = [n.agent ? `агент: ${n.agent}` : "", n.model ? `модель: ${n.model}` : ""]
      .filter(Boolean)
      .join(", ");
    lines.push(`- \`${n.id}\` · ${n.title} · ${n.kind}${run ? ` · ${run}` : ""}${cur}`);
    if (n.instructions) lines.push(`  инструкция: ${n.instructions}`);
  }
  lines.push("", "## Переходы");
  for (const e of flow.body.edges) {
    lines.push(`- ${e.from} → ${e.to}${e.gate === "human" ? " (нужен апрув человека)" : ""}${e.when ? ` — ${e.when}` : ""}`);
  }
  lines.push(
    "",
    "Двигать стадию — `stage_move(taskId, to, note?)`; переход с human-gate предлагай человеку через `stage_offer(taskId, to)` — кнопки в чате сами переведут стадию. Править флоу — `flow_edit(patch, reason)`: это только черновик, применить может только человек.",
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

/** Start the task over on the workspace's current flow: the pinned version and
 *  the stage reached were the run of the orchestrator being replaced. Pins the
 *  latest version, clears the stage, rewrites `flow.md`, and puts the old run's
 *  stage chats away — their heads are frozen with the stage instruction they
 *  were opened for, so the new flow has to open its own instead of continuing
 *  them. */
export async function restartTaskFlow(taskId: string): Promise<void> {
  const task = await taskRow(taskId);
  if (!task) return;
  const flow = await latestFlow(task.cwd);
  await updateTask(taskId, { flowVersion: flow?.version ?? null, nodeId: null });
  await db
    .update(sessions)
    .set({ doneAt: new Date(), archived: true })
    .where(and(eq(sessions.taskId, taskId), isNotNull(sessions.nodeId), eq(sessions.archived, false)));
  await writeFlowMd(taskId);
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

// ── flow templates ──────────────────────────────────────────────────────────

const BUILTIN_TEMPLATE_PREFIX = "builtin:";

/** The standard flows shipped with acpio: every workspace can start from one. */
export function builtinFlowTemplates(): FlowTemplateDto[] {
  const dev = defaultFlowBody();
  const first = dev.nodes[0];
  const last = dev.nodes[dev.nodes.length - 1];
  return [
    {
      id: `${BUILTIN_TEMPLATE_PREFIX}dev`,
      name: "Разработка",
      description:
        "Аналитика и план → разработка и проверка на живую → приёмка → готово; апрув человека — на входе в разработку и на приёмке.",
      body: dev,
      builtin: true,
      createdAt: null,
    },
    {
      id: `${BUILTIN_TEMPLATE_PREFIX}research`,
      name: "Исследование",
      description: "Аналитика и план → готово: один чат-стадия и решение, без апрувов.",
      body: {
        nodes: [first, last],
        edges: [{ from: first.id, to: last.id, gate: "auto" }],
      },
      builtin: true,
      createdAt: null,
    },
  ];
}

function mapTemplate(row: typeof flowTemplates.$inferSelect): FlowTemplateDto {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    body: row.body as FlowBody,
    builtin: false,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Standard templates first, then the reader's own, oldest first. */
export async function listFlowTemplates(): Promise<FlowTemplateDto[]> {
  const rows = await db.select().from(flowTemplates).orderBy(asc(flowTemplates.createdAt));
  return [...builtinFlowTemplates(), ...rows.map(mapTemplate)];
}

/** Save a workspace's flow as a reusable template, usable in any workspace. */
export async function saveFlowTemplate(input: {
  name: string;
  description?: string;
  body: FlowBody;
}): Promise<FlowTemplateDto> {
  const name = input.name.trim();
  if (!name) throw new Error("у шаблона должно быть имя");
  if (name.length > 120) throw new Error("имя шаблона длиннее 120 знаков");
  const err = validateFlowBody(input.body);
  if (err) throw new Error(`шаблон не сохранён: ${err}`);
  const [row] = await db
    .insert(flowTemplates)
    .values({ name, description: (input.description ?? "").trim().slice(0, 500), body: input.body })
    .returning();
  return mapTemplate(row);
}

/** Delete a reader's template; the standard ones ship in code and stay. */
export async function deleteFlowTemplate(id: string): Promise<boolean> {
  if (id.startsWith(BUILTIN_TEMPLATE_PREFIX)) return false;
  const rows = await db.delete(flowTemplates).where(eq(flowTemplates.id, id)).returning({ id: flowTemplates.id });
  return rows.length > 0;
}

// ── stage moves ─────────────────────────────────────────────────────────────

export type StageMoveOutcome =
  | {
      ok: true;
      moved: string;
      node: FlowNode;
      flow: FlowVersionDto;
      from: string | null;
      edgeGate: FlowEdge["gate"] | null;
      closed: boolean;
    }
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
      return { ok: false, error: `переход «${from} → ${to}» требует подтверждения человека (stage_offer)` };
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
  // A decision node with no way out is the end of the flow: the task is
  // finished, so it closes now and gives its workspace env back to the pool.
  const closed = target.kind === "decision" && !flow.body.edges.some((e) => e.from === target.id);
  if (closed) await closeTask(taskId, opts.by, opts.note ?? "");
  return { ok: true, moved: to, node: target, flow, from, edgeGate: edge?.gate ?? null, closed };
}

/** Brief handed to the chat a `chat`-node opens: node instruction + note. The
 *  task's own facts (env, port, manifest, context) are not here — they ride in
 *  the chat's head (see `taskFacts`), which survives compaction. */
export function nodeBrief(node: FlowNode, note?: string): string {
  // As a person would put it: the orchestrator's note, no form lines. The
  // stage's instruction and the task facts ride in the chat's head (see
  // `taskFacts`) — repeating them in the message read like a form the server
  // fills for the chat.
  const text = note?.trim();
  return text || `Приступай к стадии «${node.title}».`;
}

/** The chat this task already worked through the node in — a return to the node
 *  (rework, acceptance → development) continues it instead of opening another:
 *  its head is frozen with the same stage instruction and its history holds the
 *  branch, the env and the decisions the provider already cached. */
export async function stageChatOf(taskId: string, nodeId: string): Promise<{ id: string } | null> {
  const rows = await db
    .select({ id: sessions.id })
    .from(sessions)
    .where(and(eq(sessions.taskId, taskId), eq(sessions.nodeId, nodeId), eq(sessions.archived, false)))
    .orderBy(desc(sessions.createdAt))
    .limit(1);
  return rows[0] ?? null;
}

/** Brief of a stage chat the task returns to when the caller gave no note: a
 *  fresh chat learns the stage from its head, a continued one has to be told
 *  why it was woken. */
export function reentryBrief(node: FlowNode, fromTitle: string | null): string {
  const from = fromTitle ? ` с «${fromTitle}»` : "";
  return `Задача вернулась на стадию «${node.title}»${from}. Продолжи работу с места, где остановился: отчёты и замечания человека — в контексте задачи (reports/).`;
}

/** How long a provider is assumed to still serve a prefix from its cache: past
 *  that, continuing a chat pays its whole history at the full price. */
const STAGE_CHAT_CACHE_KEEP_MS = 10 * 60_000;
/** Share of the context window past which a stage chat is not continued even
 *  warm: a nearly full history compacts within the first turns and pays again. */
const STAGE_CHAT_FULL_SHARE = 0.8;
/** Share of the window a cold chat may hold and still beat a fresh one: a new
 *  chat pays its head and a report read instead of this much uncached input. */
const STAGE_CHAT_COLD_SHARE = 0.25;
/** The same ceiling for harnesses that report tokens but no window size. */
const STAGE_CHAT_COLD_TOKENS = 150_000;

/** Whether a return to a stage should continue the node's chat or open a fresh
 *  one. Measured stage chats end a stage at 60–600k tokens of a 1M window: a
 *  warm cache makes continuing them cheap (95% of the session's input was
 *  cache reads), while a cold 600k history billed in full on the first turn is
 *  worse than a new chat that reads the reports. */
export function reuseStageChat(
  chat: { usage?: AcpUsage | null; lastMessageAt?: string | null; updatedAt?: string; status?: string },
  now = Date.now(),
): boolean {
  const used = chat.usage?.usedTokens ?? 0;
  const window = chat.usage?.contextWindow ?? 0;
  if (window > 0 && used >= window * STAGE_CHAT_FULL_SHARE) return false;
  const last = Date.parse(chat.lastMessageAt ?? chat.updatedAt ?? "");
  if (Number.isFinite(last) && now - last < STAGE_CHAT_CACHE_KEEP_MS) return true;
  if (used <= 0) return true; // nothing reported: no reason to drop the history
  return used <= (window > 0 ? window * STAGE_CHAT_COLD_SHARE : STAGE_CHAT_COLD_TOKENS);
}

/** The server's facts about a task for a child chat's head: where the env is,
 *  its port, the manifest, the task context. They used to be the top of the
 *  brief — a compaction ate them; the head is frozen at the first turn and is
 *  sent on every request. */
export async function taskFacts(taskId: string, nodeId?: string, cwd?: string): Promise<string> {
  const task = await taskRow(taskId);
  if (!task) return "";
  const facts: string[] = [`Задача ${taskId}.`];
  const env = await taskEnv(taskId);
  if (env) {
    const ports = await taskPorts(taskId);
    facts.push(
      `Окружение задачи ${env.id}: \`${env.path}\`${ports.length ? `, ${ports.length > 1 ? "порты" : "порт"} ${ports.join(", ")}` : ""}.`,
    );
    facts.push(`Манифест окружения — \`${path.join(task.cwd, ".acpio", "envs", `${env.id}.md`)}\`.`);
  }
  const ctx = contextRelPath(cwd ?? task.cwd, taskId);
  facts.push(`Контекст задачи — \`${ctx}\` (brief.md, reports/); результат — файлом в \`${ctx}/reports/\`.`);
  facts.push(
    "Отчёт человеку показывай ссылкой вида [reports/<файл>.md](reports/<файл>.md) — по клику он откроет просмотрщик отчёта и оставит замечания.",
  );
  if (nodeId) {
    // The stage instruction comes from the flow version the task is pinned to,
    // the same one its `flow.md` shows — not from whatever the workspace moved on to.
    const flow = await flowForTask(taskId);
    const node = flow?.body.nodes.find((n) => n.id === nodeId);
    if (node?.instructions?.trim()) facts.push(`Стадия «${node.title}»: ${node.instructions.trim()}`);
  }
  return facts.join("\n");
}

// ── env pool, leases, ports ─────────────────────────────────────────────────

export async function taskEnv(taskId: string): Promise<WorkspaceEnvDto | null> {
  const [row] = await db.select().from(workspaceEnvs).where(eq(workspaceEnvs.taskId, taskId)).limit(1);
  return row ? mapEnv(row) : null;
}

/** The env's short code: six base32 letters (a–z, 2–7) — the folder is
 *  `workspaces/<ws>@<code>` and the manifest `.acpio/envs/<code>.md`. */
function envCode(): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
  let out = "";
  for (const b of randomBytes(6)) out += alphabet[b % 32];
  return out;
}

/** A code no other env holds — the row id and the folder name are the same code. */
async function uniqueEnvCode(cwd: string, base: string): Promise<string> {
  for (let i = 0; i < 32; i++) {
    const code = envCode();
    const [taken] = await db
      .select({ id: workspaceEnvs.id })
      .from(workspaceEnvs)
      .where(eq(workspaceEnvs.id, code))
      .limit(1);
    if (taken) continue;
    if (fs.existsSync(path.join(cwd, "workspaces", `${base}@${code}`))) continue;
    return code;
  }
  throw new Error("не удалось подобрать код окружения");
}

/** The manifest of an env — `.acpio/envs/<envId>.md` in the workspace root.
 *  Not inside the env folder: that folder is the repository clone itself, and
 *  a stray `.acpio` at its root would only dirty the working tree. The server
 *  writes only who/where: what was cloned and how to bring it up is written
 *  by whoever holds the env, not by the server. */
function renderEnvManifest(input: { envId: string; workspace: string; taskId: string }): string {
  return [
    `# Окружение ${input.envId}`,
    "",
    `- воркспейс: ${input.workspace}`,
    `- задача: ${input.taskId}`,
    "",
    "Что здесь склонировано и как это поднять — ниже. Пишет тот, кто держит окружение.",
    "",
  ].join("\n");
}

function writeEnvManifest(wsCwd: string, fileName: string, manifest: string): void {
  const dir = path.join(wsCwd, ".acpio", "envs");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, fileName), manifest, "utf8");
}

/** Keep `.acpio/` out of git in a clone: the env folder is the repo root, and
 *  the context link sits right there. Local exclude only — the tracked
 *  `.gitignore` belongs to the repository, not to us. */
export function excludeAcpioFromGit(dir: string): void {
  const git = path.join(dir, ".git");
  let exclude: string;
  try {
    if (!fs.statSync(git).isDirectory()) return;
  } catch {
    return;
  }
  exclude = path.join(git, "info", "exclude");
  try {
    fs.mkdirSync(path.dirname(exclude), { recursive: true });
    const cur = fs.existsSync(exclude) ? fs.readFileSync(exclude, "utf8") : "";
    if (cur.split(/\r?\n/).some((line) => line.trim().replace(/^\//, "").replace(/\/$/, "") === ".acpio")) return;
    fs.writeFileSync(
      exclude,
      `${cur}${cur && !cur.endsWith("\n") ? "\n" : ""}.acpio/\n`,
      "utf8",
    );
  } catch {
    /* best-effort: a folder without git is a plain folder */
  }
}

/**
 * Hand the task its environment: a free one from the pool (`ready`/`used`), or
 * a fresh empty folder `workspaces/<ws>@<code>` (six base32 letters) with ports
 * from the workspace range and a manifest stub `.acpio/envs/<code>.md` in the
 * workspace root. The folder is the clone root itself: the server clones
 * nothing — the init chat reads `.acpio/workspace.md` and checks the repo out
 * straight into that folder, on the branches it picks. `ok:false` only when
 * there are no free ports.
 */
export async function leaseEnv(
  taskId: string,
): Promise<{ ok: true; env: WorkspaceEnvDto; reused: boolean; leases: Array<{ kind: string; value: string }> } | { ok: false; error: string }> {
  const task = await taskRow(taskId);
  if (!task) return { ok: false, error: `задачи ${taskId} нет` };
  if (task.state === "closed") return { ok: false, error: "задача закрыта" };
  const cwd = task.cwd;
  // A task may already hold one: the server rents an env when the work begins
  // (`claimTaskEnv`), and the orchestrator's `lease_env` then only names it.
  // A fresh env still reads as created — the chat has to clone into it.
  const held = await taskEnv(taskId);
  if (held) {
    const leases = await listTaskLeases(taskId);
    return {
      ok: true,
      env: held,
      reused: held.state !== "new",
      leases: leases.map(({ kind, value }) => ({ kind, value })),
    };
  }
  const free = await db
    .select()
    .from(workspaceEnvs)
    .where(and(eq(workspaceEnvs.cwd, cwd), isNull(workspaceEnvs.taskId), inArray(workspaceEnvs.state, ["ready", "used"])))
    .limit(1);
  if (free[0]) {
    let leases: Array<{ kind: string; value: string }>;
    try {
      leases = await allocatePorts(cwd, taskId, free[0].id);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    const [row] = await db
      .update(workspaceEnvs)
      .set({ taskId, updatedAt: new Date() })
      .where(eq(workspaceEnvs.id, free[0].id))
      .returning();
    return { ok: true, env: mapEnv(row), reused: true, leases };
  }
  const base = path.basename(cwd) || "workspace";
  const envId = await uniqueEnvCode(cwd, base);
  const envPath = path.join(cwd, "workspaces", `${base}@${envId}`);
  // An empty folder is the point: the init chat clones the repo straight into
  // it, so a chat with this cwd stands at the repo root (AGENTS.md and all).
  fs.mkdirSync(envPath, { recursive: true });
  let leases: Array<{ kind: string; value: string }>;
  try {
    leases = await allocatePorts(cwd, taskId, envId);
  } catch (err) {
    // Nothing is handed out half-made: the fresh folder is dropped with nothing in it.
    fs.rmSync(envPath, { recursive: true, force: true });
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  const [envRow] = await db
    .insert(workspaceEnvs)
    .values({ id: envId, cwd, path: envPath, state: "new", taskId })
    .returning();
  writeEnvManifest(cwd, `${envId}.md`, renderEnvManifest({ envId, workspace: cwd, taskId }));
  return { ok: true, env: mapEnv(envRow), reused: false, leases };
}

/**
 * Rent the task's environment when its chat starts work — called on the first
 * claimed turn of a task chat, so the env is held from the moment the card
 * starts and not only when the model remembers to call `lease_env`. Idempotent:
 * a task holding an env keeps it. Null for a plain chat; errors (no free ports)
 * are the caller's to swallow — a turn must not fail over the pool.
 */
export async function claimTaskEnv(sessionId: string): Promise<WorkspaceEnvDto | null> {
  const [row] = await db
    .select({ taskId: sessions.taskId })
    .from(sessions)
    .where(eq(sessions.id, sessionId))
    .limit(1);
  if (!row?.taskId) return null;
  const res = await leaseEnv(row.taskId);
  return res.ok ? res.env : null;
}

/** Return an env to the pool: task link dropped, its `.acpio/context` gone,
 *  its leases freed. The env folder itself stays. */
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

/** Every env of the workspace for its dialog: who holds it, its ports, whether
 *  the folder is still on disk. */
export async function listEnvs(cwd: string): Promise<WorkspaceEnvItemDto[]> {
  const key = canonicalCwd(cwd);
  const rows = await db
    .select()
    .from(workspaceEnvs)
    .where(eq(workspaceEnvs.cwd, key))
    .orderBy(desc(workspaceEnvs.updatedAt));
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const leaseRows = await db
    .select()
    .from(resourceLeases)
    .where(and(inArray(resourceLeases.envId, ids), eq(resourceLeases.kind, "port")));
  const portsOf = new Map<string, string[]>();
  for (const l of leaseRows) {
    if (!l.envId) continue;
    const list = portsOf.get(l.envId);
    if (list) list.push(l.value);
    else portsOf.set(l.envId, [l.value]);
  }
  const taskIds = [...new Set(rows.map((r) => r.taskId).filter((t): t is string => Boolean(t)))];
  const titles = taskIds.length
    ? await db.select({ id: boardTasks.id, title: boardTasks.title }).from(boardTasks).where(inArray(boardTasks.id, taskIds))
    : [];
  const titleOf = new Map(titles.map((t) => [t.id, t.title]));
  return rows.map((r) => ({
    ...mapEnv(r),
    taskTitle: r.taskId ? (titleOf.get(r.taskId) ?? null) : null,
    ports: (portsOf.get(r.id) ?? []).sort((a, b) => Number(a) - Number(b)),
    exists: fs.existsSync(r.path),
  }));
}

/** Remove a folder tree, clearing read-only bits first (Windows refuses those). */
function removeDir(dir: string): void {
  const stack = [dir];
  while (stack.length) {
    const p = stack.pop()!;
    let st: fs.Stats;
    try {
      st = fs.lstatSync(p);
    } catch {
      continue;
    }
    try {
      fs.chmodSync(p, 0o666);
    } catch {
      /* a junction or a system file may refuse — rmSync reports it */
    }
    if (st.isDirectory()) for (const name of fs.readdirSync(p)) stack.push(path.join(p, name));
  }
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}

/** Delete an env for good: its folder, its leases and its row. A busy env is
 *  refused — it belongs to a task; return it to the pool first. Only a folder
 *  under the workspace's `workspaces/` is removed: `register_env` may bind a
 *  hand-made one elsewhere, and that folder stays (its row goes). */
export async function deleteEnv(envId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const [row] = await db.select().from(workspaceEnvs).where(eq(workspaceEnvs.id, envId)).limit(1);
  if (!row) return { ok: false, error: "окружения нет" };
  if (row.taskId) return { ok: false, error: "окружение занято задачей — сначала верни его в пул" };
  const rel = path.relative(path.join(row.cwd, "workspaces"), row.path);
  if (rel && !rel.startsWith("..") && !path.isAbsolute(rel) && fs.existsSync(row.path)) {
    unlinkContextDir(row.path);
    // Rename first: Windows refuses to rename a tree a process holds (a server
    // started inside the clone, a chat's cwd), and the refused rename leaves
    // the folder whole — rmSync there deleted `.git` and died half-way (EPERM
    // on `workspaces/acpio@qxxbsm`, the running stand on port 8400 held it).
    const doomed = `${row.path}.deleting-${Date.now()}`;
    try {
      fs.renameSync(row.path, doomed);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? "?";
      return {
        ok: false,
        error: `папка занята (${code}) — её держит процесс или открытый файл; останови его и повтори`,
      };
    }
    try {
      removeDir(doomed);
    } catch (err) {
      console.warn("[board] env folder left as", doomed, err);
    }
  }
  // The manifest lives in the workspace root (`.acpio/envs/<id>.md`), not in
  // the env folder — it goes with the env.
  try {
    fs.rmSync(path.join(row.cwd, ".acpio", "envs", `${row.id}.md`), { force: true });
  } catch {
    /* a leftover manifest is harmless */
  }
  await db.delete(resourceLeases).where(eq(resourceLeases.envId, envId));
  await db.delete(workspaceEnvs).where(eq(workspaceEnvs.id, envId));
  return { ok: true };
}

/** Register an env folder a chat prepared by hand. */
export async function registerEnv(taskId: string, envPath: string): Promise<WorkspaceEnvDto> {
  const task = await taskRow(taskId);
  if (!task) throw new Error(`задачи ${taskId} нет`);
  if (task.state === "closed") throw new Error("задача закрыта");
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

/** Ports from the workspace range for a task (tied to its env, if any).
 *  `UNIQUE(cwd, kind, value)` is the arbiter: a taken port is skipped; when the
 *  range cannot cover the ask, nothing is leased at all. */
export async function allocatePorts(
  cwd: string,
  taskId: string,
  envId?: string | null,
  count?: number,
): Promise<Array<{ kind: string; value: string }>> {
  const key = canonicalCwd(cwd);
  const ws = await workspaceRow(key);
  if (!ws) throw new Error(`папка ${key} не воркспейс — портов нет`);
  const want = Math.max(1, count ?? ws.portsPerTask);
  const taken = new Set(
    (
      await db
        .select({ value: resourceLeases.value })
        .from(resourceLeases)
        .where(and(eq(resourceLeases.cwd, key), eq(resourceLeases.kind, "port")))
    ).map((r) => r.value),
  );
  const out: Array<{ kind: string; value: string }> = [];
  const inserted: string[] = [];
  for (let port = ws.portFrom; port <= ws.portTo && out.length < want; port++) {
    const value = String(port);
    if (taken.has(value)) continue;
    const [lease] = await db
      .insert(resourceLeases)
      .values({ cwd: key, kind: "port", value, taskId, envId: envId ?? null })
      .onConflictDoNothing()
      .returning();
    if (lease) {
      inserted.push(lease.id);
      out.push({ kind: "port", value });
    }
  }
  if (out.length < want) {
    if (inserted.length) await db.delete(resourceLeases).where(inArray(resourceLeases.id, inserted));
    throw new Error(
      `в диапазоне портов ${ws.portFrom}–${ws.portTo} не хватает свободных: нужно ${want}, свободно ${out.length}`,
    );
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
  if (!ws.enabled) return { ok: false, error: "воркспейс выключен" };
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
