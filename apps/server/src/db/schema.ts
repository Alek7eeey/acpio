import { primaryKey, sqliteTable, text, integer } from "drizzle-orm/sqlite-core";
import { randomUUID } from "node:crypto";

/** UUID text PK; the SQLite-level default lives in ensureSchema's DDL. */
const id = () => text("id").primaryKey().$defaultFn(() => randomUUID());

/** ms-precision timestamp stored as INTEGER (unix epoch ms). */
const createdAt = () =>
  integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date());

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value", { mode: "json" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const chatThemes = sqliteTable("chat_themes", {
  id: id(),
  name: text("name").notNull(),
  /** Legacy unused; session cwd is the source of truth for folders. */
  path: text("path").notNull().default(""),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: createdAt(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const sessions = sqliteTable("sessions", {
  id: id(),
  title: text("title").notNull().default("Новый чат"),
  provider: text("provider").notNull().default("cursor"),
  cwd: text("cwd").notNull().default(""),
  mode: text("mode").notNull().default("agent"),
  status: text("status").notNull().default("idle"),
  acpSessionId: text("acp_session_id"),
  themeId: text("theme_id").references(() => chatThemes.id, { onDelete: "set null" }),
  sortOrder: integer("sort_order").notNull().default(0),
  pinned: integer("pinned", { mode: "boolean" }).notNull().default(false),
  archived: integer("archived", { mode: "boolean" }).notNull().default(false),
  /** Starred on its board — the board's Favorites section reads this. */
  favorite: integer("favorite", { mode: "boolean" }).notNull().default(false),
  /** MCP server ids disabled for this chat only. */
  mcpDisabledIds: text("mcp_disabled_ids", { mode: "json" })
    .notNull()
    .$defaultFn(() => []),
  /** Latest ACP-reported token/context usage (null until/if reported). */
  usage: text("usage", { mode: "json" }),
  /** Board task this chat belongs to (null = a regular chat). */
  taskId: text("task_id"),
  /** Flow node this chat was opened for (a stage chat); null = outside the flow. */
  nodeId: text("node_id"),
  /** Chat that spawned this one (orchestrator → child). */
  parentSessionId: text("parent_session_id"),
  /** Model pinned to this chat at creation; empty means follow settings (legacy rows). */
  model: text("model").notNull().default(""),
  modelParams: text("model_params", { mode: "json" })
    .notNull()
    .$defaultFn(() => ({})),
  /** Board partition: null = regular chat; otherwise the owning board id. */
  boardId: text("board_id"),
  /** Board task description (card text / first-message prefill). */
  taskDescription: text("task_description"),
  /** Board column the reader put this card in by hand (null = follow the
   *  lifecycle). Cleared by a claimed turn unless the column keeps its cards. */
  boardColumnId: text("board_column_id"),
  /** The column's instructions this card's chat has already been handed: the
   *  note goes with the first turn of the card in the column and never again,
   *  so the same text is not re-sent on every follow-up. `""` = none yet. */
  boardNoteSent: text("board_note_sent").notNull().default(""),
  /** The pictures the previous answer pointed at and the reader could not see,
   *  as JSON `{ path, reason }[]` (see `addBrokenPictures`): the next turn turns
   *  them into a note and clears the row, so one list rides one turn.
   *  `""` = nothing broke. */
  pictureNote: text("picture_note").notNull().default(""),
  /** Pictures attached when the task was created: staged in acpio's own data
   *  folder and carried along by the task's first turn. */
  taskAttachments: text("task_attachments", { mode: "json" })
    .notNull()
    .$defaultFn(() => []),
  /** First turn start of a board task (Todo ⇄ Wait split). */
  startedAt: integer("started_at", { mode: "timestamp_ms" }),
  /** User-marked completion of a board task (Wait ⇄ Done). */
  doneAt: integer("done_at", { mode: "timestamp_ms" }),
  createdAt: createdAt(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const messages = sqliteTable("messages", {
  id: id(),
  sessionId: text("session_id")
    .notNull()
    .references(() => sessions.id, { onDelete: "cascade" }),
  role: text("role").notNull(),
  /** Who put the message in: `human` | `orchestrator` | `chat:<id>`. */
  origin: text("origin").notNull().default("human"),
  createdAt: createdAt(),
  /** Set when the reader rewrote the message; NULL for one sent once. */
  editedAt: integer("edited_at", { mode: "timestamp_ms" }),
});

export const messageParts = sqliteTable("message_parts", {
  id: id(),
  messageId: text("message_id")
    .notNull()
    .references(() => messages.id, { onDelete: "cascade" }),
  type: text("type").notNull(),
  order: integer("order").notNull().default(0),
  payload: text("payload", { mode: "json" }).notNull().$defaultFn(() => ({})),
  createdAt: createdAt(),
});

/** Folders that have ever held chats — keeps empty folders visible. */
export const chatFolders = sqliteTable("chat_folders", {
  cwd: text("cwd").primaryKey(),
  sortOrder: integer("sort_order").notNull().default(0),
  /** Optional one-line note shown next to the folder name in the tree. */
  tag: text("tag"),
  createdAt: createdAt(),
});

/** Kanban boards: isolated workspaces with their own folders and tasks. */
export const boards = sqliteTable("boards", {
  id: id(),
  name: text("name").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: createdAt(),
});

/** A board card's task: what the card IS, apart from the chat that leads it. */
export const boardTasks = sqliteTable("board_tasks", {
  id: id(),
  boardId: text("board_id").notNull(),
  /** Workspace folder this task belongs to (the board folder's cwd). */
  cwd: text("cwd").notNull().default(""),
  title: text("title").notNull().default(""),
  description: text("description").notNull().default(""),
  flowVersion: integer("flow_version"),
  nodeId: text("node_id"),
  /** Chat that leads the task (null = no orchestrator). */
  leadSessionId: text("lead_session_id"),
  /** Chat whose `create_task` produced this task (null = made by a human). */
  createdBySessionId: text("created_by_session_id"),
  sourceTaskId: text("source_task_id"),
  /** `data/task-context/<id>` — where `.acpio/context` points. */
  contextDir: text("context_dir").notNull().default(""),
  externalRef: text("external_ref"),
  state: text("state").notNull().default("open"),
  createdAt: createdAt(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** Journal of a task: stage moves, approvals, questions, creation. */
export const taskEvents = sqliteTable("task_events", {
  id: id(),
  taskId: text("task_id").notNull(),
  kind: text("kind").notNull(),
  fromNode: text("from_node"),
  toNode: text("to_node"),
  /** `human` or the session id that acted. */
  by: text("by").notNull().default("human"),
  note: text("note").notNull().default(""),
  payload: text("payload", { mode: "json" }),
  at: integer("at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** Client presence beacons: the tab stayed focused (`focus`) or the reader
 *  touched input devices (`input`). Timestamps only — no key, coordinate or
 *  value is ever sent, just which chat was in front of the reader. */
export const userActivity = sqliteTable("user_activity", {
  id: id(),
  kind: text("kind").notNull(),
  sessionId: text("session_id"),
  cwd: text("cwd").notNull().default(""),
  createdAt: createdAt(),
});

/** A folder that became a workspace: its orchestrator switches, flow and the
 *  port range the server hands out (the description itself is the text file
 *  `.acpio/workspace.md`, not a row). */
export const workspaces = sqliteTable("workspaces", {
  cwd: text("cwd").primaryKey(),
  /** Off pauses the workspace without deleting its flow or settings. */
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  canCreateTasks: integer("can_create_tasks", { mode: "boolean" }).notNull().default(true),
  maxActiveTasks: integer("max_active_tasks"),
  maxChildChats: integer("max_child_chats"),
  portFrom: integer("port_from").notNull().default(8400),
  portTo: integer("port_to").notNull().default(8499),
  portsPerTask: integer("ports_per_task").notNull().default(2),
  createdAt: createdAt(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const workspaceEnvs = sqliteTable("workspace_envs", {
  id: id(),
  cwd: text("cwd").notNull(),
  path: text("path").notNull(),
  /** new | ready | used | unknown */
  state: text("state").notNull().default("new"),
  /** Task currently holding the env (null = free in the pool). */
  taskId: text("task_id"),
  createdAt: createdAt(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** Server-adjudicated leases: `UNIQUE(cwd, kind, value)` keeps two tasks off
 *  the same port/db/env at once. */
export const resourceLeases = sqliteTable("resource_leases", {
  id: id(),
  cwd: text("cwd").notNull(),
  kind: text("kind").notNull(),
  value: text("value").notNull(),
  taskId: text("task_id").notNull(),
  envId: text("env_id"),
  createdAt: createdAt(),
});

export const flowVersions = sqliteTable("flow_versions", {
  cwd: text("cwd").notNull(),
  version: integer("version").notNull(),
  /** JSON FlowBody. */
  body: text("body", { mode: "json" }).notNull(),
  author: text("author").notNull().default("human"),
  reason: text("reason").notNull().default(""),
  createdAt: createdAt(),
});

export const flowDrafts = sqliteTable("flow_drafts", {
  id: id(),
  cwd: text("cwd").notNull(),
  baseVersion: integer("base_version").notNull(),
  /** JSON FlowPatch. */
  patch: text("patch", { mode: "json" }).notNull(),
  author: text("author").notNull().default("human"),
  reason: text("reason").notNull().default(""),
  /** draft | accepted | rejected | stale */
  status: text("status").notNull().default("draft"),
  createdAt: createdAt(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** Reusable flows saved by the reader. The standard templates ship in code
 *  (`builtinFlowTemplates`), not as rows here. */
export const flowTemplates = sqliteTable("flow_templates", {
  id: id(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  /** JSON FlowBody. */
  body: text("body", { mode: "json" }).notNull(),
  createdAt: createdAt(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** The board's configured project folders, in display/group order. */
export const boardFolders = sqliteTable("board_folders", {
  id: id(),
  boardId: text("board_id")
    .notNull()
    .references(() => boards.id, { onDelete: "cascade" }),
  cwd: text("cwd").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  /** Optional one-line note shown next to the folder name on the board. */
  tag: text("tag"),
  /**
   * Run this folder's tasks one after another: the next Todo card starts as
   * soon as the folder's running task stops, top to bottom.
   */
  autoRun: integer("auto_run", { mode: "boolean" }).notNull().default(false),
  /**
   * A prompt typed into a Wait card of this folder joins the folder's queue:
   * it waits for the folder's running task to finish instead of starting at
   * once. Off = the prompt starts right away.
   */
  waitQueue: integer("wait_queue", { mode: "boolean" }).notNull().default(false),
});

/**
 * A board's columns: the four stage homes (seeded with the board, undeletable)
 * and whatever lanes the reader added — a rule over a stage, or a lane of its
 * own. Order and behavior are data, so a board is arranged without a rebuild.
 */
export const boardColumns = sqliteTable("board_columns", {
  /** Stable token the board uses: `todo|progress|wait|done` for the homes,
   *  `col-…` for a column the reader added. A task's placement stores this.
   *  Unique per board — every board has a `todo`, its own row. */
  id: text("id").notNull(),
  boardId: text("board_id")
    .notNull()
    .references(() => boards.id, { onDelete: "cascade" }),
  /** Shown title; empty for a home (its name comes from i18n by id). */
  title: text("title").notNull().default(""),
  /** The column's own colour as `#rrggbb`; empty = the theme's look. */
  color: text("color").notNull().default(""),
  /** `stage` (the home of a lifecycle stage) | `manual` (a lane of the reader's). */
  kind: text("kind").notNull().default("manual"),
  /** The lifecycle stage a home stands for; null = a lane outside the lifecycle. */
  anchor: text("anchor"),
  /** 1 for the one column per stage the lifecycle puts cards in. */
  home: integer("home", { mode: "boolean" }).notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
  /** manual | created | updated | done — the order the lane shows its cards in. */
  sortMode: text("sort_mode").notNull().default("manual"),
  acceptsPrompt: integer("accepts_prompt", { mode: "boolean" }).notNull().default(true),
  /** The column's own instructions, added to the turn of every card in it. */
  instructions: text("instructions").notNull().default(""),
  /** 1 — a begun turn leaves the card here (a lane holds what the reader put
   *  in it); 0 — the turn takes it back to the lifecycle. */
  keepOnRun: integer("keep_on_run", { mode: "boolean" }).notNull().default(true),
  /** 1 — the lane writes new tasks, as Todo's project groups do; 0 — a lane
   *  holds what was parked in it. A stage home never carries it. */
  acceptsNewTasks: integer("accepts_new_tasks", { mode: "boolean" })
    .notNull()
    .default(false),
  createdAt: createdAt(),
}, (table) => [primaryKey({ columns: [table.boardId, table.id] })]);
