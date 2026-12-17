/**
 * Board cards are sessions, but the work they stand for is a task whose chats
 * are the card's own chat, its orchestrator and the chats the orchestrator
 * opened. The board reads a card's lane from the chat's life (`boardColumnOf`),
 * so a card led by another chat has to borrow that chat's life: a task in
 * progress reads as running while its chats work and waiting when one asks a
 * person. The badge and the lead come from the same row.
 */
import { inArray } from "drizzle-orm";
import type { FlowVersionDto, SessionDto } from "@acpio/shared";
import { db } from "../db/client.js";
import { boardTasks, sessions } from "../db/schema.js";
import { getFlowVersion, latestFlow } from "./boardWorkspaces.js";

export async function enrichBoardCards(cards: SessionDto[]): Promise<SessionDto[]> {
  if (!cards.length) return cards;
  const boardIds = [...new Set(cards.map((c) => c.boardId).filter((b): b is string => Boolean(b)))];
  const taskRows = boardIds.length
    ? await db.select().from(boardTasks).where(inArray(boardTasks.boardId, boardIds))
    : [];
  const byId = new Map(taskRows.map((t) => [t.id, t]));
  const byLead = new Map<string, (typeof taskRows)[number]>();
  for (const t of taskRows) {
    if (t.leadSessionId && !byLead.has(t.leadSessionId)) byLead.set(t.leadSessionId, t);
  }
  const taskOf = (card: SessionDto) =>
    (card.taskId ? byId.get(card.taskId) : undefined) ?? byLead.get(card.id);
  const taskIds = [...new Set(cards.map((c) => taskOf(c)?.id).filter((id): id is string => Boolean(id)))];
  const chatRows = taskIds.length
    ? await db
        .select({
          id: sessions.id,
          taskId: sessions.taskId,
          status: sessions.status,
          startedAt: sessions.startedAt,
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
  const flowCache = new Map<string, FlowVersionDto | null>();
  const out: SessionDto[] = [];
  for (const card of cards) {
    const task = taskOf(card);
    if (!task) {
      out.push(card);
      continue;
    }
    const chats = chatsByTask.get(task.id) ?? [];
    const others = chats.filter((c) => c.id !== card.id);
    let status = card.status;
    if (status === "idle") {
      if (others.some((c) => c.status === "running")) status = "running";
      else if (others.some((c) => c.status === "waiting")) status = "waiting";
    }
    const started =
      card.startedAt ??
      (others
        .map((c) => c.startedAt)
        .filter((d): d is Date => d instanceof Date)
        .sort((a, b) => a.getTime() - b.getTime())[0]?.toISOString() ??
        null);
    let stage: SessionDto["stage"] = null;
    if (task.nodeId) {
      const key = `${task.cwd}#${task.flowVersion ?? 0}`;
      let flow = flowCache.get(key);
      if (flow === undefined) {
        flow = task.flowVersion != null ? await getFlowVersion(task.cwd, task.flowVersion) : await latestFlow(task.cwd);
        flowCache.set(key, flow);
      }
      const node = flow?.body.nodes.find((n) => n.id === task.nodeId);
      stage = { id: task.nodeId, title: node?.title ?? task.nodeId };
    }
    out.push({
      ...card,
      status,
      startedAt: started,
      leadSessionId: task.leadSessionId ?? null,
      stage,
      taskId: task.id,
    });
  }
  return out;
}
