/**
 * Board cards are sessions, but the work they stand for is a task whose chats
 * are the card's own chat, its orchestrator and the chats the orchestrator
 * opened. The board reads a card's lane from the chat's life (`boardColumnOf`),
 * so a card led by another chat has to borrow that chat's life: a task in
 * progress reads as running while its chats work and waiting when one asks a
 * person. The badge and the lead come from the same row.
 */
import { and, eq, inArray } from "drizzle-orm";
import type { FlowVersionDto, SessionDto } from "@acpio/shared";
import { db } from "../db/client.js";
import { boardTasks, sessions, workspaces } from "../db/schema.js";
import { getFlowVersion, latestFlow } from "./boardWorkspaces.js";

type TaskRow = typeof boardTasks.$inferSelect;
type FlowCache = Map<string, FlowVersionDto | null>;

/** The stage a task stands on, with the flow node's rendered title. */
async function taskStage(task: TaskRow, cache: FlowCache): Promise<SessionDto["stage"]> {
  if (!task.nodeId) return null;
  const key = `${task.cwd}#${task.flowVersion ?? 0}`;
  let flow = cache.get(key);
  if (flow === undefined) {
    flow = task.flowVersion != null ? await getFlowVersion(task.cwd, task.flowVersion) : await latestFlow(task.cwd);
    cache.set(key, flow);
  }
  const node = flow?.body.nodes.find((n) => n.id === task.nodeId);
  return { id: task.nodeId, title: node?.title ?? task.nodeId };
}

async function workspaceCwds(cwds: string[]): Promise<Set<string>> {
  const unique = [...new Set(cwds)];
  if (!unique.length) return new Set();
  const rows = await db
    .select({ cwd: workspaces.cwd })
    .from(workspaces)
    .where(and(inArray(workspaces.cwd, unique), eq(workspaces.enabled, true)));
  return new Set(rows.map((r) => r.cwd));
}

export async function enrichBoardCards(cards: SessionDto[]): Promise<SessionDto[]> {
  if (!cards.length) return cards;
  const boardIds = [...new Set(cards.map((c) => c.boardId).filter((b): b is string => Boolean(b)))];
  const taskRows = boardIds.length
    ? await db.select().from(boardTasks).where(inArray(boardTasks.boardId, boardIds))
    : [];
  const byId = new Map(taskRows.map((t) => [t.id, t]));
  // A chat may lead several tasks (the orchestrator's own card task, plus the
  // ones it created): one list per lead, not one task per lead — the card
  // reads the life of every task it leads.
  const byLead = new Map<string, (typeof taskRows)[number]>();
  const ledBy = new Map<string, (typeof taskRows)[number][]>();
  for (const t of taskRows) {
    if (!t.leadSessionId) continue;
    if (!byLead.has(t.leadSessionId)) byLead.set(t.leadSessionId, t);
    const list = ledBy.get(t.leadSessionId);
    if (list) list.push(t);
    else ledBy.set(t.leadSessionId, [t]);
  }
  const taskOf = (card: SessionDto) =>
    (card.taskId ? byId.get(card.taskId) : undefined) ?? byLead.get(card.id);
  const taskIdsOf = (card: SessionDto): string[] => [
    ...(taskOf(card) ? [taskOf(card)!.id] : []),
    ...(ledBy.get(card.id) ?? []).map((t) => t.id),
  ];
  const taskIds = [...new Set(cards.flatMap(taskIdsOf))];
  const chatRows = taskIds.length
    ? await db
        .select({
          id: sessions.id,
          taskId: sessions.taskId,
          status: sessions.status,
          startedAt: sessions.startedAt,
          doneAt: sessions.doneAt,
        })
        .from(sessions)
        .where(inArray(sessions.taskId, taskIds))
    : [];
  const chatsByTask = new Map<string, typeof chatRows>();
  for (const row of chatRows) {
    if (!row.taskId) continue;
    const list = chatsByTask.get(row.taskId);
    if (list) list.push(row);
    else chatsByTask.set(row.taskId, [row]);
  }
  // A card's own chat is an orchestrator when the task lives in a workspace
  // and it is the chat that leads it — the same rule `isOrchestratorChat`
  // applies in the server, read from rows this function already has.
  const wsCwds = await workspaceCwds(taskRows.map((t) => t.cwd));
  const flowCache: FlowCache = new Map();
  const out: SessionDto[] = [];
  for (const card of cards) {
    const task = taskOf(card);
    if (!task) {
      out.push(card);
      continue;
    }
    const led = ledBy.get(card.id) ?? [];
    const chats = taskIdsOf(card).flatMap((id) => chatsByTask.get(id) ?? []);
    const others = chats.filter((c) => c.id !== card.id && !c.doneAt);
    let status = card.status;
    if (status === "idle") {
      // A question open in any of the card's chats outranks work in the others:
      // the card waits on the person, whatever else runs.
      if (others.some((c) => c.status === "waiting")) status = "waiting";
      else if (others.some((c) => c.status === "running")) status = "running";
    }
    const started =
      card.startedAt ??
      (others
        .map((c) => c.startedAt)
        .filter((d): d is Date => d instanceof Date)
        .sort((a, b) => a.getTime() - b.getTime())[0]?.toISOString() ??
        null);
    out.push({
      ...card,
      status,
      startedAt: started,
      // The card row doubles as the first orchestrator's chat: a handover
      // marks that chat done, and the mark is the chat's, not the card's. A
      // card led by another chat is done only when the task itself closes.
      doneAt: task.leadSessionId === card.id || task.state === "closed" ? card.doneAt : null,
      leadSessionId: task.leadSessionId ?? null,
      // A chat leads its own card task and any task it created afterwards: one
      // of them open in a workspace makes it an orchestrator. A card that
      // works for another chat's task is a worker — not one, whatever stale
      // task row still names it lead.
      orchestrator:
        task.leadSessionId === card.id &&
        [task, ...led].some(
          (t) => t.state === "open" && t.leadSessionId === card.id && wsCwds.has(t.cwd),
        ),
      workspace: wsCwds.has(task.cwd),
      stage: await taskStage(task, flowCache),
      taskId: task.id,
    });
  }
  return out;
}

/**
 * Chats that work for a board task — a stage chat, a child, or an orchestrator
 * that leads tasks — are not cards, so the board list never carries them; yet
 * the chat header and the tree need the frame they work in: which task, which
 * board, which stage, and who leads. Cards get all of that from the board
 * list; plain `/api/sessions` has to hand it out itself.
 */
export async function enrichTaskChats(list: SessionDto[]): Promise<SessionDto[]> {
  if (!list.length) return list;
  const ids = list.map((s) => s.id);
  const taskIds = [...new Set(list.map((s) => s.taskId).filter((t): t is string => Boolean(t)))];
  const ownRows = taskIds.length ? await db.select().from(boardTasks).where(inArray(boardTasks.id, taskIds)) : [];
  const ledRows = await db.select().from(boardTasks).where(inArray(boardTasks.leadSessionId, ids));
  // A task is in both lists when a chat of the same task is in the tree too:
  // one row per task, or an orchestrator would count it twice.
  const rows = [...new Map([...ownRows, ...ledRows].map((t) => [t.id, t])).values()];
  if (!rows.length) return list;
  const wsCwds = await workspaceCwds(rows.map((t) => t.cwd));
  const byTask = new Map(rows.map((t) => [t.id, t]));
  const ledBy = new Map<string, TaskRow[]>();
  for (const t of rows) {
    if (!t.leadSessionId) continue;
    const tasks = ledBy.get(t.leadSessionId);
    if (tasks) tasks.push(t);
    else ledBy.set(t.leadSessionId, [t]);
  }
  const flowCache: FlowCache = new Map();
  const out: SessionDto[] = [];
  for (const s of list) {
    const own = s.taskId ? byTask.get(s.taskId) : undefined;
    const led = (ledBy.get(s.id) ?? []).filter((t) => t.id !== own?.id);
    if (!own && !led.length) {
      out.push(s);
      continue;
    }
    const all = own ? [own, ...led] : led;
    out.push({
      ...s,
      taskId: own?.id ?? s.taskId ?? null,
      leadSessionId: own?.leadSessionId ?? s.leadSessionId ?? null,
      orchestrator: (own ? own.leadSessionId === s.id : true) &&
        all.some((t) => t.state === "open" && t.leadSessionId === s.id && wsCwds.has(t.cwd)),
      workspace: own ? wsCwds.has(own.cwd) : led.some((t) => wsCwds.has(t.cwd)),
      stage: own ? await taskStage(own, flowCache) : (s.stage ?? null),
      tasks: [...(own ? [own] : []), ...led].map((t) => ({
        id: t.id,
        title: t.title,
        boardId: t.boardId,
      })),
    });
  }
  return out;
}
