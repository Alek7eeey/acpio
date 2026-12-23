import path from "node:path";
import { existsSync } from "node:fs";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  max,
  ne,
  or,
  sql,
} from "drizzle-orm";
import type {
  MessageDto,
  MessagePartDto,
  MessagePartType,
  SessionDetailDto,
  SessionDto,
  AgentMode,
  AgentProvider,
  AppSettings,
  SessionStatus,
  TaskAttachmentDto,
  AcpUsage,
} from "@acpio/shared";
import {
  canonicalCwd,
  modelForProvider,
  modelParamsForProvider,
  SHELL_SESSION_PROVIDER,
} from "@acpio/shared";
import { defaultSessionTitle } from "@acpio/i18n";
import { db, REPO_ROOT } from "../db/client.js";
import { adapters } from "../adapters/registry.js";
import { boardFolders, chatFolders, messageParts, messages, sessions } from "../db/schema.js";
import { boardColumnKeepsOnRun } from "./boards.js";
import { enrichBoardCards, enrichTaskChats } from "./boardCards.js";
import { reopenTask } from "./boardWorkspaces.js";
import { broadcastToSession } from "./wsHub.js";
import { getSettings } from "./settings.js";
import { rememberFolders } from "./folders.js";

function mapSession(
  row: typeof sessions.$inferSelect,
  lastMessageAt?: Date | string | null,
): SessionDto {
  const createdAt = row.createdAt.toISOString();
  // Only a real message stamps activity. Empty chats keep "" so open/warm
  // cannot promote them or show a relative time until the first send.
  const lastAt =
    lastMessageAt instanceof Date
      ? lastMessageAt.toISOString()
      : typeof lastMessageAt === "string" && lastMessageAt
        ? lastMessageAt
        : "";
  return {
    id: row.id,
    title: row.title,
    provider: row.provider as AgentProvider,
    cwd: canonicalCwd(row.cwd),
    mode: row.mode as AgentMode,
    status: row.status as SessionStatus,
    acpSessionId: row.acpSessionId,
    themeId: row.themeId ?? null,
    sortOrder: row.sortOrder ?? 0,
    pinned: row.pinned ?? false,
    archived: row.archived ?? false,
    favorite: row.favorite ?? false,
    boardId: row.boardId ?? null,
    taskDescription: row.taskDescription ?? null,
    taskAttachments: Array.isArray(row.taskAttachments)
      ? (row.taskAttachments as TaskAttachmentDto[])
      : [],
    startedAt: row.startedAt ? row.startedAt.toISOString() : null,
    doneAt: row.doneAt ? row.doneAt.toISOString() : null,
    boardColumnId: row.boardColumnId ?? null,
    taskId: row.taskId ?? null,
    nodeId: row.nodeId ?? null,
    parentSessionId: row.parentSessionId ?? null,
    mcpDisabledIds: Array.isArray(row.mcpDisabledIds)
      ? (row.mcpDisabledIds as string[])
      : [],
    createdAt,
    updatedAt: row.updatedAt.toISOString(),
    lastMessageAt: lastAt,
    usage: (row.usage as AcpUsage | null) ?? null,
    model: row.model || "",
    modelParams:
      row.modelParams && typeof row.modelParams === "object" && !Array.isArray(row.modelParams)
        ? (row.modelParams as Record<string, string>)
        : {},
  };
}

function mapPart(row: typeof messageParts.$inferSelect): MessagePartDto {
  return {
    id: row.id,
    messageId: row.messageId,
    type: row.type as MessagePartType,
    order: row.order,
    payload: (row.payload ?? {}) as Record<string, unknown>,
    createdAt: row.createdAt.toISOString(),
  };
}

async function loadLastMessageAts(sessionIds: string[]): Promise<Map<string, Date>> {
  const out = new Map<string, Date>();
  if (sessionIds.length === 0) return out;
  // Tree activity follows the last *user* prompt only — assistant stubs from
  // warm/turn start must not look like "used just now" after pin/rename/etc.
  const rows = await db
    .select({
      sessionId: messages.sessionId,
      lastAt: max(messages.createdAt),
    })
    .from(messages)
    .where(and(inArray(messages.sessionId, sessionIds), eq(messages.role, "user")))
    .groupBy(messages.sessionId);
  for (const row of rows) {
    if (row.lastAt) out.set(row.sessionId, row.lastAt);
  }
  return out;
}

async function withLastMessageAt(
  row: typeof sessions.$inferSelect,
): Promise<SessionDto> {
  const lastAts = await loadLastMessageAts([row.id]);
  return mapSession(row, lastAts.get(row.id) ?? null);
}

/** Sort + map a batch of session rows by activity, then board/sidebar order. */
async function mapSessionRows(rows: (typeof sessions.$inferSelect)[]): Promise<SessionDto[]> {
  const lastAts = await loadLastMessageAts(rows.map((r) => r.id));
  const mapped = rows.map((row) => mapSession(row, lastAts.get(row.id) ?? null));
  mapped.sort(
    (a, b) =>
      (b.lastMessageAt || b.createdAt).localeCompare(a.lastMessageAt || a.createdAt) ||
      a.sortOrder - b.sortOrder,
  );
  return mapped;
}

/** Regular chats only — board tasks are partitioned out of the chat tree. */
export async function listSessions(): Promise<SessionDto[]> {
  return mapSessionRows(await db.select().from(sessions).where(isNull(sessions.boardId)));
}

/** Every session of one provider across every partition (chat tree, boards,
 *  archive) — the bulk chat export reads the whole population at once. */
export async function listSessionsByProvider(provider: string): Promise<SessionDto[]> {
  return mapSessionRows(await db.select().from(sessions).where(eq(sessions.provider, provider)));
}

/** Sessions by id across every partition (chat tree and boards) — for sweeps
 *  over live agent runtimes, which are not partitioned. */
export async function listSessionsByIds(ids: string[]): Promise<SessionDto[]> {
  if (!ids.length) return [];
  return mapSessionRows(await db.select().from(sessions).where(inArray(sessions.id, ids)));
}

/** Tasks of one board — the board page's session list, in the user's own order. */
export async function listBoardSessions(boardId: string): Promise<SessionDto[]> {
  return mapSessionRows(
    await db
      .select()
      .from(sessions)
      .where(eq(sessions.boardId, boardId))
      .orderBy(asc(sessions.sortOrder), asc(sessions.createdAt)),
  );
}

export async function getSessionDetail(id: string): Promise<SessionDetailDto | null> {
  const rows = await db.select().from(sessions).where(eq(sessions.id, id)).limit(1);
  if (!rows[0]) return null;
  const msgRows = await db
    .select()
    .from(messages)
    .where(eq(messages.sessionId, id))
    .orderBy(asc(messages.createdAt));

  // One joined query for the whole chat. The per-message loop this replaces
  // cost a full message_parts scan per message (no covering index → ~40 s on
  // a long chat); grouping in memory keeps it a single round trip.
  const partRows = msgRows.length
    ? await db
        .select({ part: messageParts })
        .from(messageParts)
        .innerJoin(messages, eq(messages.id, messageParts.messageId))
        .where(eq(messages.sessionId, id))
        .orderBy(asc(messages.createdAt), asc(messageParts.order), asc(messageParts.createdAt))
    : [];

  const partsByMessage = new Map<string, MessagePartDto[]>();
  for (const row of partRows) {
    const list = partsByMessage.get(row.part.messageId);
    const dto = mapPart(row.part);
    if (list) list.push(dto);
    else partsByMessage.set(row.part.messageId, [dto]);
  }

  const result: MessageDto[] = msgRows.map((msg) => ({
    id: msg.id,
    sessionId: msg.sessionId,
    role: msg.role as MessageDto["role"],
    createdAt: msg.createdAt.toISOString(),
    origin: msg.origin || "human",
    ...(msg.editedAt ? { editedAt: msg.editedAt.toISOString() } : {}),
    parts: partsByMessage.get(msg.id) ?? [],
  }));

  const lastMessageAt =
    [...msgRows].reverse().find((m) => m.role === "user")?.createdAt ?? null;
  return { ...mapSession(rows[0], lastMessageAt), messages: result };
}

/**
 * Working directory of a session. Routes that only need the folder (every git
 * call does) must not go through `getSessionDetail`: that reads every message
 * and message part, which costs ~100 ms on a long chat.
 */
export async function getSessionCwd(id: string): Promise<string | null> {
  const rows = await db.select({ cwd: sessions.cwd }).from(sessions).where(eq(sessions.id, id)).limit(1);
  return rows[0] ? canonicalCwd(rows[0].cwd) : null;
}

/**
 * What the plan file's routes need and nothing else: the folder the file lives
 * in, and the agent session that owns it — the id the built-in agent writes into
 * the file as `chat:` (`session/new` mints its own, the row keeps it). A route
 * that reads one file must not pull every message of the chat through
 * `getSessionDetail`: the panel's pencil waits on that answer, and on a long chat
 * under a running turn the wait is what made the plan look uneditable.
 */
export async function getPlanSession(
  id: string,
): Promise<{ cwd: string; chatId: string } | null> {
  const rows = await db
    .select({ cwd: sessions.cwd, acpSessionId: sessions.acpSessionId })
    .from(sessions)
    .where(eq(sessions.id, id))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  return { cwd: canonicalCwd(row.cwd), chatId: row.acpSessionId ?? "" };
}

/**
 * Just the title — the title refinement reads it twice around a model call and
 * must not drag every message of a long chat through `getSessionDetail`.
 */
export async function getSessionTitle(id: string): Promise<string | null> {
  const rows = await db
    .select({ title: sessions.title })
    .from(sessions)
    .where(eq(sessions.id, id))
    .limit(1);
  return rows[0]?.title ?? null;
}

/**
 * Rewrite working directories stored in the pre-fix canonical form. A drive
 * root used to be written as the drive-relative `C:` (see `canonicalCwd`),
 * which no harness can start in — OMP answers `session/new` with an opaque
 * `-32603 Internal error` and the chat spins forever. Folder MCP overrides
 * hang off the same key, so chats and folders move together. Idempotent:
 * only values whose canonical form differs are touched.
 */
export async function repairStoredCwds(): Promise<string[]> {
  const stored = [
    ...(await db.selectDistinct({ cwd: sessions.cwd }).from(sessions)),
    ...(await db.select({ cwd: chatFolders.cwd }).from(chatFolders)),
    ...(await db.selectDistinct({ cwd: boardFolders.cwd }).from(boardFolders)),
  ];
  const stale = new Map<string, string>();
  for (const row of stored) {
    const next = canonicalCwd(row.cwd);
    if (next && next !== row.cwd) stale.set(row.cwd, next);
  }
  if (!stale.size) return [];

  for (const [from, to] of stale) {
    await db.update(sessions).set({ cwd: to }).where(eq(sessions.cwd, from));
    await db.update(boardFolders).set({ cwd: to }).where(eq(boardFolders.cwd, from));
    // chat_folders keys on cwd, and both spellings can be present at once.
    const [existing] = await db
      .select({ cwd: chatFolders.cwd })
      .from(chatFolders)
      .where(eq(chatFolders.cwd, to))
      .limit(1);
    if (existing) await db.delete(chatFolders).where(eq(chatFolders.cwd, from));
    else await db.update(chatFolders).set({ cwd: to }).where(eq(chatFolders.cwd, from));
  }
  return [...stale].map(([from, to]) => `${from} -> ${to}`);
}

export async function createSession(input: {
  /** Client-chosen id so an optimistic UI row keeps the server identity. */
  id?: string;
  title?: string;
  provider: AgentProvider;
  cwd: string;
  mode: AgentMode;
  themeId?: string | null;
  model?: string;
  modelParams?: Record<string, string>;
  acpSessionId?: string;
  /** Board partition — set only for tasks created from a board. */
  boardId?: string | null;
  /** The lane a board task is written in: the form opened in that column, so
   *  the card stands there from its first paint instead of jumping out of
   *  Todo a round trip later. */
  boardColumnId?: string | null;
  /** Task description (card text / first-message prefill) for board tasks. */
  taskDescription?: string | null;
  /** Files a board task is created with — already on the server's disk, so
   *  created together with it instead of bound in a second round trip. */
  taskAttachments?: TaskAttachmentDto[];
}): Promise<SessionDto> {
  const siblings = input.boardId
    ? await db.select().from(sessions).where(eq(sessions.boardId, input.boardId))
    : await db.select().from(sessions);
  const sortOrder = siblings.reduce((max, s) => Math.max(max, s.sortOrder ?? 0), -1) + 1;
  const settings = await getSettings();
  const cwd = canonicalCwd(input.cwd);
  // Pin the model this chat starts on. An empty `model` means "follow the
  // settings default", which silently follows every pick made in ANY chat: the
  // next message then boots a different model on the same ACP session, wiping
  // the prompt cache and (for some harnesses) the agent's context. Only an
  // explicit pick inside this chat may change it afterwards (setSessionModel).
  const pinnedModel =
    input.model?.trim() ||
    (input.provider === SHELL_SESSION_PROVIDER ? "" : modelForProvider(settings, input.provider));
  const pinnedParams =
    input.modelParams ??
    (pinnedModel ? modelParamsForProvider(settings, input.provider) : {});
  const defaultTitle =
    input.provider === SHELL_SESSION_PROVIDER
      ? path.basename(cwd) || defaultSessionTitle(settings.locale)
      : defaultSessionTitle(settings.locale);
  const [row] = await db
    .insert(sessions)
    .values({
      ...(input.id?.trim() ? { id: input.id.trim() } : {}),
      title: input.title ?? defaultTitle,
      provider: input.provider,
      cwd,
      mode: input.mode,
      status: "idle",
      themeId: input.themeId ?? null,
      sortOrder,
      ...(pinnedModel ? { model: pinnedModel } : {}),
      ...(Object.keys(pinnedParams).length ? { modelParams: pinnedParams } : {}),
      ...(input.acpSessionId?.trim() ? { acpSessionId: input.acpSessionId.trim() } : {}),
      ...(input.boardId ? { boardId: input.boardId } : {}),
      ...(input.boardId && input.boardColumnId
        ? { boardColumnId: input.boardColumnId }
        : {}),
      ...(input.taskDescription != null ? { taskDescription: input.taskDescription } : {}),
      ...(input.taskAttachments?.length
        ? { taskAttachments: input.taskAttachments.slice(0, MAX_TASK_ATTACHMENTS) }
        : {}),
    })
    .returning();
  // Keep the folder alive after the last chat in it is deleted. Board tasks
  // never seed the sidebar's folder list — their projects live on the board.
  if (row.cwd && !input.boardId) await rememberFolders([row.cwd]);
  return mapSession(row);
}

export async function updateSession(
  id: string,
  patch: Partial<{
    title: string;
    status: SessionStatus;
    acpSessionId: string | null;
    mode: AgentMode;
    cwd: string;
    provider: AgentProvider;
    themeId: string | null;
    sortOrder: number;
    pinned: boolean;
    archived: boolean;
    /** Starred on the board (the Favorites section reads it). */
    favorite: boolean;
    mcpDisabledIds: string[];
    model?: string;
    modelParams?: Record<string, string>;
    taskDescription?: string | null;
    doneAt?: Date | null;
    boardColumnId?: string | null;
  }>,
  /**
   * `{ touch: false }` records what the row *is* — the harness id a boot
   * negotiated, a status normalization — without claiming the agent did
   * anything. `updatedAt` is the row's activity stamp and the board's Wait
   * column orders by it (the moment a turn ends), so a bookkeeping write must
   * not move the card: merely opening a chat boots the agent and would
   * otherwise send that task to the top of the column.
   */
  opts?: { touch?: boolean },
): Promise<SessionDto | null> {
  if (patch.cwd !== undefined) patch.cwd = canonicalCwd(patch.cwd);
  const [row] = await db
    .update(sessions)
    .set({ ...patch, ...(opts?.touch === false ? {} : { updatedAt: new Date() }) })
    .where(eq(sessions.id, id))
    .returning();
  if (!row) return null;
  const dto = await withLastMessageAt(row);
  // The list row a tab keeps from this frame has to carry the task frame the
  // list and detail endpoints add (`tasks`, `leadSessionId`): a chat the
  // orchestrator opens mid-session reaches the tab only here, and without it
  // its header has no crumb to the task, the orchestrator or the board.
  // A board card is not a bare session row either: the stage and the
  // orchestrator that leads it are what its chips read. Answering a write (a
  // column drop, a star) or mirroring the row over WS with the bare DTO left
  // the card without those chips until the board was reloaded. Plain chats
  // pass through both — the enrichments ask nothing of a row without a board.
  const [card] = await enrichBoardCards([dto]);
  const [enriched] = await enrichTaskChats([card ?? dto]);
  const session = enriched ?? card ?? dto;
  broadcastToSession(id, { type: "session.updated", sessionId: id, session });
  return session;
}
/** How many pictures one board task may carry into its first turn. */
export const MAX_TASK_ATTACHMENTS = 8;

/**
 * Remember a picture attached to a board task at creation. The file itself is
 * already on disk (acpio's attachment folder); this only binds it to the task,
 * so the first turn carries it whenever that turn happens to run.
 */
export async function addTaskAttachments(
  id: string,
  items: TaskAttachmentDto[],
): Promise<void> {
  if (!items.length) return;
  const rows = await db
    .select({ list: sessions.taskAttachments })
    .from(sessions)
    .where(eq(sessions.id, id))
    .limit(1);
  if (!rows[0]) return;
  const current = Array.isArray(rows[0].list) ? (rows[0].list as TaskAttachmentDto[]) : [];
  const seen = new Set(current.map((a) => a.path));
  const next = [...current, ...items.filter((a) => !seen.has(a.path))].slice(
    0,
    MAX_TASK_ATTACHMENTS,
  );
  await db
    .update(sessions)
    .set({ taskAttachments: next, updatedAt: new Date() })
    .where(eq(sessions.id, id));
}

/**
 * Claim a turn on a board task — the two row facts a turn start settles:
 *
 *  - the first claimed turn stamps `startedAt`, the Todo ⇄ Wait split marker.
 *    Idempotent: only fires while the task has never started.
 *  - a task the user had closed is reopened by writing into it: a claimed turn
 *    drops the Done mark, so the card reads as work in progress while the agent
 *    runs and parks in Wait when it ends. Done is a log of tasks the user
 *    closed, not of tasks someone merely asked for another turn.
 */
export async function claimBoardTaskTurn(id: string): Promise<void> {
  // A lane of the reader's own holds the card they put in it — «Блок»,
  // «Отложенные», «На ревью» are places, not steps, so a begun turn leaves the
  // placement alone. A lane switched to hand its cards over (`keepOnRun` off)
  // returns them to the workflow at a turn start, the same promise Done keeps.
  const parked = await db
    .select({ boardId: sessions.boardId, boardColumnId: sessions.boardColumnId, taskId: sessions.taskId })
    .from(sessions)
    .where(eq(sessions.id, id))
    .limit(1);
  const parkedIn = parked[0]?.boardColumnId;
  const boardId = parked[0]?.boardId;
  if (parkedIn && boardId && !(await boardColumnKeepsOnRun(boardId, parkedIn))) {
    await db.update(sessions).set({ boardColumnId: null }).where(eq(sessions.id, id));
  }
  // A finished task closed on Done or at the terminal stage comes back to
  // work when its chat is written into, not only when Reopen is pressed.
  if (parked[0]?.taskId) await reopenTask(parked[0].taskId).catch(() => {});
  await db
    .update(sessions)
    .set({ doneAt: null })
    .where(and(eq(sessions.id, id), isNotNull(sessions.boardId), isNotNull(sessions.doneAt)));
  await db
    .update(sessions)
    .set({ startedAt: new Date() })
    .where(and(eq(sessions.id, id), isNotNull(sessions.boardId), isNull(sessions.startedAt)));
}

export async function saveSessionUsage(id: string, usage: AcpUsage | null): Promise<void> {
  await db
    .update(sessions)
    .set({ usage, updatedAt: new Date() })
    .where(eq(sessions.id, id));
}


export async function reorderSessions(
  items: Array<{ id: string; themeId: string | null; sortOrder: number }>,
): Promise<SessionDto[]> {
  for (const item of items) {
    await db
      .update(sessions)
      .set({
        themeId: item.themeId,
        sortOrder: item.sortOrder,
        updatedAt: new Date(),
      })
      .where(eq(sessions.id, item.id));
  }
  const ids = items.map((i) => i.id);
  if (ids.length === 0) return [];
  return mapSessionRows(await db.select().from(sessions).where(inArray(sessions.id, ids)));
}

export async function deleteSession(id: string): Promise<boolean> {
  const rows = await db.delete(sessions).where(eq(sessions.id, id)).returning();
  return rows.length > 0;
}

export async function createMessage(
  sessionId: string,
  role: MessageDto["role"],
  /** Who put it in the transcript: `human` | `orchestrator` | `chat:<id>`. */
  origin = "human",
): Promise<MessageDto> {
  const [row] = await db
    .insert(messages)
    .values({ sessionId, role, origin })
    .returning();
  const dto: MessageDto = {
    id: row.id,
    sessionId: row.sessionId,
    role: row.role as MessageDto["role"],
    createdAt: row.createdAt.toISOString(),
    origin: row.origin || "human",
    parts: [],
  };
  broadcastToSession(sessionId, { type: "message.created", sessionId, message: dto });
  // Touch updatedAt for bookkeeping, but do NOT broadcast session.updated —
  // that frame still carries the pre-turn status (idle) and made clients flash
  // the thinking header off/on when createMessage raced ahead of status=running.
  await db
    .update(sessions)
    .set({ updatedAt: row.createdAt })
    .where(eq(sessions.id, sessionId));
  return dto;
}

export async function appendPart(
  sessionId: string,
  messageId: string,
  type: MessagePartType,
  payload: Record<string, unknown>,
  order?: number,
): Promise<MessagePartDto> {
  const existing = await db
    .select({ order: messageParts.order })
    .from(messageParts)
    .where(eq(messageParts.messageId, messageId))
    .orderBy(desc(messageParts.order))
    .limit(1);
  const nextOrder = order ?? (existing[0]?.order ?? -1) + 1;
  const [row] = await db
    .insert(messageParts)
    .values({ messageId, type, payload, order: nextOrder })
    .returning();
  const part = mapPart(row);
  broadcastToSession(sessionId, {
    type: "part.appended",
    sessionId,
    messageId,
    part,
  });
  return part;
}

export async function updatePart(
  sessionId: string,
  partId: string,
  payload: Record<string, unknown>,
  type?: MessagePartType,
): Promise<MessagePartDto | null> {
  const existing = await db.select().from(messageParts).where(eq(messageParts.id, partId)).limit(1);
  if (!existing[0]) return null;
  const prev =
    existing[0].payload && typeof existing[0].payload === "object" && !Array.isArray(existing[0].payload)
      ? (existing[0].payload as Record<string, unknown>)
      : {};
  const [row] = await db
    .update(messageParts)
    .set({
      payload: { ...prev, ...payload },
      ...(type ? { type } : {}),
    })
    .where(eq(messageParts.id, partId))
    .returning();
  if (!row) return null;
  const part = mapPart(row);
  broadcastToSession(sessionId, {
    type: "part.updated",
    sessionId,
    messageId: row.messageId,
    part,
  });
  return part;
}

/**
 * Close a tool call Stop found in flight. The status it must not touch is read
 * and written by the same statement: the agent's own "completed" update can land
 * between a read and a write, and rewriting a finished call as halted makes the
 * transcript disagree with what the reader watched happen.
 */
export async function cancelPartIfOpen(
  sessionId: string,
  partId: string,
  /** Statuses that are already the call's last word. */
  terminal: readonly string[],
): Promise<MessagePartDto | null> {
  const [row] = await db
    .update(messageParts)
    .set({
      payload: sql`json_set(${messageParts.payload}, '$.status', 'cancelled', '$.interrupted', json('true'))`,
    })
    .where(
      and(
        eq(messageParts.id, partId),
        sql`coalesce(json_extract(${messageParts.payload}, '$.status'), '') not in (${sql.join(
          terminal.map((status) => sql`${status}`),
          sql`, `,
        )})`,
      ),
    )
    .returning();
  if (!row) return null;
  const part = mapPart(row);
  broadcastToSession(sessionId, {
    type: "part.updated",
    sessionId,
    messageId: row.messageId,
    part,
  });
  return part;
}

/** Current payload of a message part, or null if missing. */
export async function getPartPayload(partId: string): Promise<Record<string, unknown> | null> {
  const existing = await db.select().from(messageParts).where(eq(messageParts.id, partId)).limit(1);
  if (!existing[0]) return null;
  const payload = existing[0].payload;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return {};
  return payload as Record<string, unknown>;
}

function appendStreamText(prev: string, next: string): string {
  // Stream deltas already include their own spaces — never invent ones between
  // letters or subword tokens, or words get split like "Ex ce llen t".
  return prev + next;
}

/** `text` field of a part payload, validated at read time. */
function payloadText(payload: unknown): string {
  if (typeof payload !== "object" || payload === null || !("text" in payload)) return "";
  const text = payload.text;
  return typeof text === "string" ? text : "";
}

/**
 * Replayed or resumed turns re-emit an already-streamed thought verbatim
 * (full text after streamed chunks, or a fresh part in a sibling message).
 * Such re-emissions are long; short repeats can be legitimate thinking.
 */
const THOUGHT_DEDUPE_MIN_CHARS = 40;

/** Last stored thought part of the session (any message), with its timing. */
async function lastThoughtPartOfSession(
  sessionId: string,
): Promise<{ id: string; messageId: string; createdAt: Date; text: string } | null> {
  const rows = await db
    .select({
      id: messageParts.id,
      messageId: messageParts.messageId,
      createdAt: messages.createdAt,
      text: sql<string>`json_extract(${messageParts.payload}, '$.text')`,
    })
    .from(messageParts)
    .innerJoin(messages, eq(messages.id, messageParts.messageId))
    .where(and(eq(messages.sessionId, sessionId), eq(messageParts.type, "thought")))
    .orderBy(desc(messages.createdAt), desc(messageParts.order))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  return { id: row.id, messageId: row.messageId, createdAt: row.createdAt, text: row.text ?? "" };
}

/** True when a user message sits strictly between `after` and `beforeOrAt`. */
async function userMessageBetween(sessionId: string, after: Date, beforeOrAt: Date): Promise<boolean> {
  const rows = await db
    .select({ id: messages.id })
    .from(messages)
    .where(
      and(
        eq(messages.sessionId, sessionId),
        eq(messages.role, "user"),
        gt(messages.createdAt, after),
        lte(messages.createdAt, beforeOrAt),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

export async function appendTextChunk(
  sessionId: string,
  messageId: string,
  type: "text" | "thought",
  text: string,
  openPartId?: string | null,
  /** Extra fields stamped only when a NEW part is created (e.g. `ttftMs`). */
  extraPayload?: Record<string, unknown>,
): Promise<string> {
  if (!text) {
    return openPartId ?? (await appendPart(sessionId, messageId, type, { text: "", ...extraPayload })).id;
  }
  if (openPartId) {
    const rows = await db.select().from(messageParts).where(eq(messageParts.id, openPartId)).limit(1);
    if (rows[0] && rows[0].type === type && rows[0].messageId === messageId) {
      const prev = payloadText(rows[0].payload);
      // Full-text re-emission of an already-streamed thought (agent resumes
      // reasoning after tools, replay) must not double the block.
      if (
        type === "thought" &&
        text.trim().length >= THOUGHT_DEDUPE_MIN_CHARS &&
        prev.trimEnd().endsWith(text.trim())
      ) {
        return openPartId;
      }
      await updatePart(sessionId, openPartId, { text: appendStreamText(prev, text) });
      return openPartId;
    }
  }
  // New thought part: drop it when the exact same thought was just stored in
  // this turn (same message, or the previous assistant message with no user
  // input in between) — a resumed/replayed turn must not duplicate it.
  if (type === "thought" && text.trim().length >= THOUGHT_DEDUPE_MIN_CHARS) {
    const last = await lastThoughtPartOfSession(sessionId);
    if (last && last.text.trim() === text.trim()) {
      const sameTurn =
        last.messageId === messageId ||
        !(await userMessageBetween(sessionId, last.createdAt, await messageCreatedAt(messageId)));
      if (sameTurn) {
        // Anchor the turn's thought slot to this message so later genuine
        // chunks land here; the duplicate content itself is dropped.
        const anchor = await appendPart(sessionId, messageId, type, { text: "", ...extraPayload });
        return anchor.id;
      }
    }
  }
  const part = await appendPart(sessionId, messageId, type, { text, ...extraPayload });
  return part.id;
}

async function messageCreatedAt(messageId: string): Promise<Date> {
  const rows = await db.select({ createdAt: messages.createdAt }).from(messages).where(eq(messages.id, messageId)).limit(1);
  return rows[0]?.createdAt ?? new Date(0);
}

/** Keep `messageId`, delete every later message in the session (cascade parts). */
export async function truncateMessagesAfter(
  sessionId: string,
  messageId: string,
): Promise<MessageDto[]> {
  const rows = await db
    .select()
    .from(messages)
    .where(eq(messages.sessionId, sessionId))
    .orderBy(asc(messages.createdAt));
  const idx = rows.findIndex((m) => m.id === messageId);
  if (idx < 0) throw Object.assign(new Error("Message not found"), { statusCode: 404 });
  const toDelete = rows.slice(idx + 1);
  for (const row of toDelete) {
    await db.delete(messages).where(eq(messages.id, row.id));
  }
  const detail = await getSessionDetail(sessionId);
  const next = detail?.messages ?? [];
  broadcastToSession(sessionId, { type: "messages.replaced", sessionId, messages: next });
  if (detail) {
    const { messages: _msgs, slashCommands: _cmds, ...session } = detail;
    broadcastToSession(sessionId, { type: "session.updated", sessionId, session });
  }
  return next;
}

/**
 * Rewrite what a message says. Its `file` parts are not words: an edit changes
 * the text and leaves the files exactly as they were — the composer shows them
 * beside the text (see `UserMessage` in the chat page), so a rewrite that
 * silently took them away would be the bubble losing its own attachments.
 */
export async function replaceUserMessageText(
  sessionId: string,
  messageId: string,
  text: string,
): Promise<MessageDto> {
  const rows = await db.select().from(messages).where(eq(messages.id, messageId)).limit(1);
  if (!rows[0] || rows[0].sessionId !== sessionId || rows[0].role !== "user") {
    throw Object.assign(new Error("User message not found"), { statusCode: 404 });
  }
  // The stamp says what the bubble is: the text the reader sees now was written
  // over the one they sent, and the reply under it answers the rewrite.
  await db.update(messages).set({ editedAt: new Date() }).where(eq(messages.id, messageId));
  await db
    .delete(messageParts)
    .where(and(eq(messageParts.messageId, messageId), ne(messageParts.type, "file")));
  const trimmed = text.trim();
  const slashMatch = trimmed.match(/^\/([a-z][\w-]*(?::[a-z][\w-]*)?)/i);
  await appendPart(sessionId, messageId, "text", {
    text,
    ...(slashMatch ? { isSlashCommand: true, commandName: slashMatch[1] } : {}),
  });

  const detail = await getSessionDetail(sessionId);
  const updated = detail?.messages.find((m) => m.id === messageId);
  if (!updated) throw Object.assign(new Error("User message not found"), { statusCode: 404 });
  broadcastToSession(sessionId, { type: "messages.replaced", sessionId, messages: detail!.messages });
  if (detail) {
    const { messages: _msgs, slashCommands: _cmds, ...session } = detail;
    broadcastToSession(sessionId, { type: "session.updated", sessionId, session });
  }
  return updated;
}

/**
 * The folder of the most recently touched chat, acpio's own install folder
 * excepted. A chat asked for without a folder of its own inherits this one:
 * the server's cwd is where acpio lives, and an agent told to work there reads
 * and writes the harness's own sources instead of the project the reader had in
 * mind.
 */
export async function mostRecentChatCwd(): Promise<string> {
  const own = canonicalCwd(REPO_ROOT).toLowerCase();
  const rows = await db
    .select({ cwd: sessions.cwd })
    .from(sessions)
    .orderBy(desc(sessions.updatedAt))
    .limit(20);
  for (const row of rows) {
    const cwd = canonicalCwd(row.cwd);
    if (cwd && cwd.toLowerCase() !== own) return cwd;
  }
  return "";
}

const STUCK_TOOL_STATUSES = ["pending", "in_progress", "running"] as const;

/** `$.status` of a part payload, as SQL — the boot sweep filters in the query. */
const STUCK_TOOL_STATUS_SQL = sql`json_extract(${messageParts.payload}, '$.status') in (${sql.join(
  STUCK_TOOL_STATUSES.map((status) => sql`${status}`),
  sql`, `,
)})`;

const INTERRUPT_NOTE =
  "Сервер был перезапущен — этот ход прерван. Отправьте сообщение ещё раз.";

/**
 * Whether a chat that was mid-turn can be re-driven now: the harness must
 * still be usable (registered, switched on, and not declaring itself
 * unconfigured — a built-in agent without an endpoint), and the folder must
 * still exist, since no agent can start in a path that is gone. A chat parked
 * on an unanswered question never gets here: the human owes it an answer, not
 * a continuation.
 */
function canResumeInterruptedTurn(
  row: typeof sessions.$inferSelect,
  settings: AppSettings,
): boolean {
  const provider = row.provider as AgentProvider;
  if (provider === SHELL_SESSION_PROVIDER) return false;
  if (settings.disabledProviders.includes(provider)) return false;
  const adapter = adapters.get(provider);
  if (!adapter || adapter.unavailableReason?.(settings)) return false;
  // The row may still hold a pre-canonical cwd; repairStoredCwds runs later and
  // the driver reads the canonical form. Check what the agent will actually use.
  const cwd = canonicalCwd(row.cwd);
  return Boolean(cwd) && existsSync(cwd);
}

/**
 * Pin the resolved model on chats created before creation-time pinning: they
 * still carry an empty `model` and follow the global settings default, so a
 * pick made in another chat would switch them mid-conversation. Pinning uses
 * the value each chat resolves to right now, so the next message is unchanged.
 * One-shot per chat: a non-empty `model` is never touched again.
 */
export async function pinResolvedSessionModels(): Promise<number> {
  const settings = await getSettings();
  const rows = await db.select().from(sessions);
  let pinned = 0;
  for (const row of rows) {
    if (row.model || row.provider === SHELL_SESSION_PROVIDER) continue;
    const provider = row.provider as AgentProvider;
    const model = modelForProvider(settings, provider);
    if (!model) continue;
    const params = modelParamsForProvider(settings, provider);
    await updateSession(row.id, {
      model,
      ...(Object.keys(params).length ? { modelParams: params } : {}),
    });
    pinned++;
  }
  return pinned;
}

/**
 * After a server restart no ACP runtime survives. Two stale things remain in
 * the DB and would lock the UI forever:
 *  - sessions left in "running"/"waiting" (composer blocked);
 *  - tool_call parts with a non-terminal status (spinner + "выполняется…").
 * Reset both, and leave a visible note in the last assistant message.
 * Safe to call at boot: the runtime map is empty, so every such part/session
 * is stale by definition.
 *
 * The reset turn is handed back as {@link interrupted} so the caller can carry
 * the work on instead of asking the user to send the message again.
 */
export async function reconcileStaleSessions(): Promise<{
  sessions: number;
  parts: number;
  /**
   * Chats whose live turn died with the process and can be re-driven now:
   * the caller resumes their stored agent session and asks the agent to carry
   * on. Empty when the user switched auto-continue off.
   */
  interrupted: string[];
}> {
  const settings = await getSettings();
  const stale = await db
    .select()
    .from(sessions)
    .where(or(eq(sessions.status, "running"), eq(sessions.status, "waiting")));
  let fixedSessions = 0;
  let fixedParts = 0;
  const interrupted: string[] = [];

  // A session parked on an unanswered question is NOT stale: the agent asked
  // and is waiting for the human, and the question part is the durable,
  // answerable state (answering it after this restart re-drives the turn).
  // Only a turn that would spin forever without its runtime is reset.
  const parkedOnQuestion = new Set<string>();
  if (stale.length) {
    // Only the chats the sweep can reset are asked about: the note-and-question
    // pass used to read every question part of every chat, and this runs before
    // the first page is served.
    const questionParts = await db
      .select({ sessionId: messages.sessionId, payload: messageParts.payload })
      .from(messageParts)
      .innerJoin(messages, eq(messageParts.messageId, messages.id))
      .where(
        and(
          eq(messageParts.type, "question"),
          inArray(
            messages.sessionId,
            stale.map((row) => row.id),
          ),
        ),
      );
    for (const row of questionParts) {
      const payload = row.payload as { pending?: unknown } | null;
      if (payload?.pending === true) parkedOnQuestion.add(row.sessionId);
    }
  }

  for (const row of stale) {
    if (parkedOnQuestion.has(row.id)) continue;
    // Decide before the reset below: the "running" row is the only record that
    // a turn was live when the process died.
    if (settings.resumeInterruptedTurns && canResumeInterruptedTurn(row, settings)) {
      interrupted.push(row.id);
    }
    await updateSession(row.id, { status: "idle" });
    fixedSessions++;
  }

  // Flip stuck tool parts in every session (idle ones included — warm-up can
  // mask the session status while the part keeps spinning). The filter is in
  // the query: on a large history this pass read all 271k parts into JS with
  // their payloads — several seconds of a blocked event loop, during which the
  // port was open and answered nothing.
  const allParts = await db
    .select({ id: messageParts.id, sessionId: messages.sessionId })
    .from(messageParts)
    .innerJoin(messages, eq(messageParts.messageId, messages.id))
    .where(and(eq(messageParts.type, "tool_call"), STUCK_TOOL_STATUS_SQL));
  const touchedSessions = new Set<string>();
  for (const { id, sessionId } of allParts) {
    await updatePart(sessionId, id, { status: "error", interrupted: true });
    fixedParts++;
    touchedSessions.add(sessionId);
  }

  // One explanatory note per touched session (idempotent across restarts).
  // Chats that continue on their own get no note: the turn they were in the
  // middle of is not lost, and saying "send the message again" would contradict
  // the continuation message the resume writes into the chat.
  const continuing = new Set(interrupted);
  for (const sessionId of touchedSessions) {
    if (continuing.has(sessionId)) continue;
    const alreadyNoted = await db
      .select({ id: messageParts.id })
      .from(messageParts)
      .innerJoin(messages, eq(messageParts.messageId, messages.id))
      .where(
        and(
          eq(messages.sessionId, sessionId),
          eq(messageParts.type, "error"),
          // `json_extract` yields TEXT; comparing it to the boolean bind never matched,
          // so every restart appended another identical interrupt note.
          eq(sql`json_extract(${messageParts.payload}, '$.interrupted')`, sql`'true'`),
        ),
      )
      .limit(1);
    if (alreadyNoted[0]) continue;
    const rows = await db
      .select()
      .from(messages)
      .where(eq(messages.sessionId, sessionId))
      .orderBy(asc(messages.createdAt));
    const lastAssistant = rows.filter((m) => m.role === "assistant").at(-1);
    if (lastAssistant) {
      await appendPart(sessionId, lastAssistant.id, "error", {
        message: INTERRUPT_NOTE,
        interrupted: true,
      });
    }
  }

  return { sessions: fixedSessions, parts: fixedParts, interrupted };
}
