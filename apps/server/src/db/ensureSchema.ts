import { sql } from "drizzle-orm";
import { db } from "./client.js";

function isDuplicateColumn(err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  const causeMsg =
    err && typeof err === "object" && "cause" in err && err.cause instanceof Error
      ? err.cause.message
      : "";
  return /duplicate column/i.test(msg) || /duplicate column/i.test(causeMsg);
}

/**
 * Idempotent schema bootstrap for local/dev without migration files.
 * SQLite dialect; mirrors src/db/schema.ts. Called at server boot, so a
 * fresh clone works without running drizzle-kit push first.
 */
export async function ensureSchema() {
  db.run(sql`
    CREATE TABLE IF NOT EXISTS chat_themes (
      id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
      name TEXT NOT NULL,
      path TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    )
  `);

  db.run(sql`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
      title TEXT NOT NULL DEFAULT 'Новый чат',
      provider TEXT NOT NULL DEFAULT 'cursor',
      cwd TEXT NOT NULL DEFAULT '',
      mode TEXT NOT NULL DEFAULT 'agent',
      status TEXT NOT NULL DEFAULT 'idle',
      acp_session_id TEXT,
      theme_id TEXT REFERENCES chat_themes(id) ON DELETE SET NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      pinned INTEGER NOT NULL DEFAULT 0,
      archived INTEGER NOT NULL DEFAULT 0,
      favorite INTEGER NOT NULL DEFAULT 0,
      mcp_disabled_ids TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    )
  `);
  // Idempotent migration: CREATE TABLE IF NOT EXISTS above won't alter an
  // existing sessions table, so add the column here if it's missing.
  // drizzle wraps the SqliteError in a DrizzleError, so inspect both the
  // message and the underlying cause when tolerating "already exists".
  try {
    db.run(sql`ALTER TABLE sessions ADD COLUMN usage TEXT`);
  } catch (err) {
    if (!isDuplicateColumn(err)) throw err;
  }
  try {
    db.run(sql`ALTER TABLE sessions ADD COLUMN model TEXT NOT NULL DEFAULT ''`);
  } catch (err) {
    if (!isDuplicateColumn(err)) throw err;
  }
  try {
    db.run(sql`ALTER TABLE sessions ADD COLUMN model_params TEXT NOT NULL DEFAULT '{}'`);
  } catch (err) {
    if (!isDuplicateColumn(err)) throw err;
  }
  try {
    db.run(sql`ALTER TABLE sessions ADD COLUMN board_id TEXT`);
  } catch (err) {
    if (!isDuplicateColumn(err)) throw err;
  }
  try {
    db.run(sql`ALTER TABLE sessions ADD COLUMN task_description TEXT`);
  } catch (err) {
    if (!isDuplicateColumn(err)) throw err;
  }
  try {
    db.run(sql`ALTER TABLE sessions ADD COLUMN task_attachments TEXT NOT NULL DEFAULT '[]'`);
  } catch (err) {
    if (!isDuplicateColumn(err)) throw err;
  }
  try {
    db.run(sql`ALTER TABLE sessions ADD COLUMN started_at INTEGER`);
  } catch (err) {
    if (!isDuplicateColumn(err)) throw err;
  }
  try {
    db.run(sql`ALTER TABLE sessions ADD COLUMN done_at INTEGER`);
  } catch (err) {
    if (!isDuplicateColumn(err)) throw err;
  }
  // A board card the user starred: the board's Favorites section lists it.
  try {
    db.run(sql`ALTER TABLE sessions ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0`);
  } catch (err) {
    if (!isDuplicateColumn(err)) throw err;
  }

  db.run(sql`
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
      session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    )
  `);

  // A message the reader rewrote: the thread shows one bubble and says it was
  // edited, instead of a new message appearing next to the old one.
  try {
    db.run(sql`ALTER TABLE messages ADD COLUMN edited_at INTEGER`);
  } catch (err) {
    if (!isDuplicateColumn(err)) throw err;
  }

  db.run(sql`
    CREATE TABLE IF NOT EXISTS message_parts (
      id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      "order" INTEGER NOT NULL DEFAULT 0,
      payload TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    )
  `);

  // Opening a chat reads every part of every message of that session. Without
  // these indexes each per-message parts lookup is a full scan of
  // message_parts — 500+ MB in a long-lived install, ~40 s per large chat.
  db.run(sql`CREATE INDEX IF NOT EXISTS messages_session_created_idx
    ON messages(session_id, created_at)`);
  db.run(sql`CREATE INDEX IF NOT EXISTS message_parts_message_idx
    ON message_parts(message_id, "order", created_at)`);

  // The boot sweep hunts tool calls still in flight by their payload status
  // (reconcileStaleSessions). Unindexed that is a full scan of message_parts —
  // 420k rows, ~1.3 GB of payload: 1.5 s warm, and 105 s of a blocked event
  // loop on a cold file cache after a restart — the port was open and answered
  // nothing until the scan ended. The expression index turns the sweep into a
  // three-key lookup; the WHERE keeps it to the tool_call parts alone.
  db.run(sql`CREATE INDEX IF NOT EXISTS message_parts_tool_status_idx
    ON message_parts(json_extract(payload, '$.status'))
    WHERE type = 'tool_call'`);

  db.run(sql`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    )
  `);
  // Folders that have ever held chats — survives deleting the last chat, so
  // empty folders stay visible across devices until explicitly removed.
  db.run(sql`
    CREATE TABLE IF NOT EXISTS chat_folders (
      cwd TEXT PRIMARY KEY,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    )
  `);

  try {
    db.run(sql`ALTER TABLE chat_folders ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0`);
  } catch (err) {
    if (!isDuplicateColumn(err)) throw err;
  }

  // Optional one-line note shown next to the folder name in the chat tree.
  try {
    db.run(sql`ALTER TABLE chat_folders ADD COLUMN tag TEXT`);
  } catch (err) {
    if (!isDuplicateColumn(err)) throw err;
  }

  db.run(sql`
    CREATE TABLE IF NOT EXISTS boards (
      id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
      name TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    )
  `);

  db.run(sql`
    CREATE TABLE IF NOT EXISTS board_folders (
      id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
      board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      cwd TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0
    )
  `);

  db.run(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS board_folders_board_cwd
    ON board_folders(board_id, cwd)
  `);

  // Optional one-line note shown next to the folder name on the board.
  try {
    db.run(sql`ALTER TABLE board_folders ADD COLUMN tag TEXT`);
  } catch (err) {
    if (!isDuplicateColumn(err)) throw err;
  }

  // Folder runs its tasks one after another (task queue), off by default.
  try {
    db.run(sql`ALTER TABLE board_folders ADD COLUMN auto_run INTEGER NOT NULL DEFAULT 0`);
  } catch (err) {
    if (!isDuplicateColumn(err)) throw err;
  }

  // A prompt typed in a Wait card joins the folder's queue, off by default.
  try {
    db.run(sql`ALTER TABLE board_folders ADD COLUMN wait_queue INTEGER NOT NULL DEFAULT 0`);
  } catch (err) {
    if (!isDuplicateColumn(err)) throw err;
  }

  // Columns are the board's own data: the four stage homes plus the lanes the
  // reader adds. A board that has none is seeded on its first read
  // (ensureBoardColumns), so an older database upgrades without a migration.
  db.run(sql`
    CREATE TABLE IF NOT EXISTS board_columns (
      id TEXT NOT NULL,
      board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      title TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT 'manual',
      anchor TEXT,
      home INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      sort_mode TEXT NOT NULL DEFAULT 'manual',
      accepts_prompt INTEGER NOT NULL DEFAULT 1,
      instructions TEXT NOT NULL DEFAULT '',
      keep_on_run INTEGER NOT NULL DEFAULT 1,
      accepts_new_tasks INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      PRIMARY KEY (board_id, id)
    )
  `);

  db.run(sql`
    CREATE INDEX IF NOT EXISTS board_columns_board_order
    ON board_columns(board_id, sort_order)
  `);

  // A column carries its own colour; a board from before colours existed keeps
  // the theme's look (the empty default), so nothing is written for it.
  try {
    db.run(sql`ALTER TABLE board_columns ADD COLUMN color TEXT NOT NULL DEFAULT ''`);
  } catch (err) {
    if (!isDuplicateColumn(err)) throw err;
  }

  // A column may carry instructions of its own; every column written before
  // them carries none, which is exactly what the empty default means.
  try {
    db.run(sql`ALTER TABLE board_columns ADD COLUMN instructions TEXT NOT NULL DEFAULT ''`);
  } catch (err) {
    if (!isDuplicateColumn(err)) throw err;
  }

  // A lane starts as a place to park cards, never as a place to write them:
  // every column written before the switch carries 0 — the form appears in a
  // lane only once its reader allows it there.
  try {
    db.run(sql`ALTER TABLE board_columns ADD COLUMN accepts_new_tasks INTEGER NOT NULL DEFAULT 0`);
  } catch (err) {
    if (!isDuplicateColumn(err)) throw err;
  }

  // A lane holds what the reader put in it: `keep_on_run` now defaults to 1,
  // because a hand placement is a decision and not a step of the lifecycle.
  // Rows written under the old default carry 0, which reads as “a begun turn
  // takes the card back” — flip those once, marked in `user_version`, so a lane
  // the reader switches off afterwards stays off on the next boot.
  const version = db.get(sql`PRAGMA user_version`) as { user_version?: number } | undefined;
  if ((version?.user_version ?? 0) < 1) {
    db.run(sql`UPDATE board_columns SET keep_on_run = 1 WHERE home = 0`);
    db.run(sql`PRAGMA user_version = 1`);
  }

  // The column a card was placed in by hand; NULL = follow the lifecycle.
  try {
    db.run(sql`ALTER TABLE sessions ADD COLUMN board_column_id TEXT`);
  } catch (err) {
    if (!isDuplicateColumn(err)) throw err;
  }

  // The column's instructions a card's chat has already been handed: the note
  // rides the first turn in the column and never repeats, so every row written
  // before it carries "" — nothing sent yet.
  try {
    db.run(sql`ALTER TABLE sessions ADD COLUMN board_note_sent TEXT NOT NULL DEFAULT ''`);
  } catch (err) {
    if (!isDuplicateColumn(err)) throw err;
  }

  // The pictures the last answer pointed at and the reader could not see: they
  // wait here (JSON) for the chat's next turn, so the model learns what its own
  // link did without the reader typing the complaint. Every row written before
  // this column says "" — nothing broke.
  try {
    db.run(sql`ALTER TABLE sessions ADD COLUMN picture_note TEXT NOT NULL DEFAULT ''`);
  } catch (err) {
    if (!isDuplicateColumn(err)) throw err;
  }

  // ── Board workspaces: tasks, flow, resources ──────────────────────────────
  // A board card is a task; the chat that leads it (and its children) carry
  // `task_id`. Columns are added to the existing tables rather than swapping
  // them: every old card becomes a task in the backfill below and keeps
  // working as before.
  db.run(sql`
    CREATE TABLE IF NOT EXISTS board_tasks (
      id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
      board_id TEXT NOT NULL,
      cwd TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      flow_version INTEGER,
      node_id TEXT,
      lead_session_id TEXT,
      created_by_session_id TEXT,
      source_task_id TEXT,
      context_dir TEXT NOT NULL DEFAULT '',
      external_ref TEXT,
      state TEXT NOT NULL DEFAULT 'open',
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    )
  `);
  db.run(sql`CREATE INDEX IF NOT EXISTS board_tasks_board ON board_tasks(board_id)`);
  db.run(sql`CREATE INDEX IF NOT EXISTS board_tasks_lead ON board_tasks(lead_session_id)`);

  db.run(sql`
    CREATE TABLE IF NOT EXISTS task_events (
      id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
      task_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      from_node TEXT,
      to_node TEXT,
      by TEXT NOT NULL DEFAULT 'human',
      note TEXT NOT NULL DEFAULT '',
      payload TEXT,
      at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    )
  `);
  db.run(sql`CREATE INDEX IF NOT EXISTS task_events_task ON task_events(task_id, at)`);

  // Presence beacons from the page: one row per focused minute and per input
  // burst. Kept here rather than in the opt-in deep log so a usage query can
  // read them with plain SQL; no foreign key — beacons outlive deleted chats.
  db.run(sql`
    CREATE TABLE IF NOT EXISTS user_activity (
      id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
      kind TEXT NOT NULL,
      session_id TEXT,
      cwd TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    )
  `);
  db.run(sql`CREATE INDEX IF NOT EXISTS user_activity_created_at ON user_activity(created_at)`);

  db.run(sql`
    CREATE TABLE IF NOT EXISTS workspaces (
      cwd TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL DEFAULT 1,
      can_create_tasks INTEGER NOT NULL DEFAULT 1,
      max_active_tasks INTEGER,
      max_child_chats INTEGER,
      port_from INTEGER NOT NULL DEFAULT 8400,
      port_to INTEGER NOT NULL DEFAULT 8499,
      ports_per_task INTEGER NOT NULL DEFAULT 2,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    )
  `);

  db.run(sql`
    CREATE TABLE IF NOT EXISTS workspace_envs (
      id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
      cwd TEXT NOT NULL,
      path TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'new',
      task_id TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    )
  `);
  try {
    db.run(sql`ALTER TABLE workspaces ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1`);
  } catch (err) {
    if (!isDuplicateColumn(err)) throw err;
  }
  db.run(sql`CREATE INDEX IF NOT EXISTS workspace_envs_cwd ON workspace_envs(cwd)`);

  db.run(sql`
    CREATE TABLE IF NOT EXISTS resource_leases (
      id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
      cwd TEXT NOT NULL,
      kind TEXT NOT NULL,
      value TEXT NOT NULL,
      task_id TEXT NOT NULL,
      env_id TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    )
  `);
  // The arbiter: one live lease per (workspace, kind, value). Two orchestrators
  // asking in the same second cannot be handed the same port or db.
  db.run(sql`CREATE UNIQUE INDEX IF NOT EXISTS resource_leases_unique ON resource_leases(cwd, kind, value)`);

  db.run(sql`
    CREATE TABLE IF NOT EXISTS flow_versions (
      cwd TEXT NOT NULL,
      version INTEGER NOT NULL,
      body TEXT NOT NULL,
      author TEXT NOT NULL DEFAULT 'human',
      reason TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      PRIMARY KEY (cwd, version)
    )
  `);

  db.run(sql`
    CREATE TABLE IF NOT EXISTS flow_drafts (
      id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
      cwd TEXT NOT NULL,
      base_version INTEGER NOT NULL,
      patch TEXT NOT NULL,
      author TEXT NOT NULL DEFAULT 'human',
      reason TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft',
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    )
  `);

  db.run(sql`
    CREATE TABLE IF NOT EXISTS flow_templates (
      id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    )
  `);

  try {
    db.run(sql`ALTER TABLE sessions ADD COLUMN task_id TEXT`);
  } catch (err) {
    if (!isDuplicateColumn(err)) throw err;
  }
  try {
    db.run(sql`ALTER TABLE sessions ADD COLUMN node_id TEXT`);
  } catch (err) {
    if (!isDuplicateColumn(err)) throw err;
  }
  try {
    db.run(sql`ALTER TABLE sessions ADD COLUMN parent_session_id TEXT`);
  } catch (err) {
    if (!isDuplicateColumn(err)) throw err;
  }
  try {
    db.run(sql`ALTER TABLE messages ADD COLUMN origin TEXT NOT NULL DEFAULT 'human'`);
  } catch (err) {
    if (!isDuplicateColumn(err)) throw err;
  }

  // Every board card written before tasks existed becomes a task whose lead
  // chat is the card's own session; a chat written from other chats is on its
  // own (`origin = 'human'` is the column default). Marked in `user_version`
  // so a card deleted later is not resurrected on the next boot.
  const wsVersion = db.get(sql`PRAGMA user_version`) as { user_version?: number } | undefined;
  if ((wsVersion?.user_version ?? 0) < 2) {
    db.run(sql`
      INSERT INTO board_tasks
        (board_id, cwd, title, description, lead_session_id, context_dir, state, created_at, updated_at)
      SELECT s.board_id, s.cwd, s.title, COALESCE(s.task_description, ''), s.id, '',
             CASE WHEN s.done_at IS NOT NULL THEN 'closed' ELSE 'open' END,
             s.created_at, s.updated_at
      FROM sessions s
      WHERE s.board_id IS NOT NULL AND s.task_id IS NULL
    `);
    db.run(sql`
      UPDATE sessions SET task_id = (
        SELECT bt.id FROM board_tasks bt WHERE bt.lead_session_id = sessions.id
      )
      WHERE board_id IS NOT NULL AND task_id IS NULL
        AND EXISTS (SELECT 1 FROM board_tasks bt WHERE bt.lead_session_id = sessions.id)
    `);
    db.run(sql`PRAGMA user_version = 2`);
  }

  // The workspace stopped being a form: repos and named resources lived in
  // tables that only the settings dialog could fill, while the agreement is
  // «links and how to run — free text in `.acpio/workspace.md`, server hands
  // out ports only». Drop the two tables and add the port range.
  const v3 = db.get(sql`PRAGMA user_version`) as { user_version?: number } | undefined;
  if ((v3?.user_version ?? 0) < 3) {
    try {
      db.run(sql`ALTER TABLE workspaces ADD COLUMN port_from INTEGER NOT NULL DEFAULT 8400`);
    } catch (err) {
      if (!isDuplicateColumn(err)) throw err;
    }
    try {
      db.run(sql`ALTER TABLE workspaces ADD COLUMN port_to INTEGER NOT NULL DEFAULT 8499`);
    } catch (err) {
      if (!isDuplicateColumn(err)) throw err;
    }
    try {
      db.run(sql`ALTER TABLE workspaces ADD COLUMN ports_per_task INTEGER NOT NULL DEFAULT 2`);
    } catch (err) {
      if (!isDuplicateColumn(err)) throw err;
    }
    db.run(sql`DROP TABLE IF EXISTS workspace_repos`);
    db.run(sql`DROP TABLE IF EXISTS workspace_resources`);
    db.run(sql`PRAGMA user_version = 3`);
  }

  // A task the orchestrator creates lives in the orchestrator's card, not as a
  // card of its own on the board. The card session such a task used to be born
  // with is dropped when nobody wrote into it; one that carries messages stays
  // as a plain chat instead of a board card.
  const v4 = db.get(sql`PRAGMA user_version`) as { user_version?: number } | undefined;
  if ((v4?.user_version ?? 0) < 4) {
    db.run(sql`
      DELETE FROM sessions
      WHERE board_id IS NOT NULL
        AND id IN (SELECT id FROM board_tasks WHERE created_by_session_id IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.session_id = sessions.id)
    `);
    db.run(sql`
      UPDATE sessions SET board_id = NULL, board_column_id = NULL
      WHERE board_id IS NOT NULL
        AND id IN (SELECT id FROM board_tasks WHERE created_by_session_id IS NOT NULL)
    `);
    db.run(sql`PRAGMA user_version = 4`);
  }

  // Accounts were never wired — this is a single-user local install — so the
  // two tables only gathered dust in every dump. Drop them from databases that
  // already carry them; auth_sessions goes first, it references users.
  db.run(sql`DROP TABLE IF EXISTS auth_sessions`);
  db.run(sql`DROP TABLE IF EXISTS users`);

  // Drop legacy seed themes — chats stay, just ungrouped (ON DELETE SET NULL).
  db.run(sql`
    DELETE FROM chat_themes
    WHERE name IN ('Общее', 'Работа', 'Идеи')
  `);
}
