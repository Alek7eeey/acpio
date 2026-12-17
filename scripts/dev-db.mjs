#!/usr/bin/env node
/**
 * Isolated dev stand for the board-workspaces work: a copy of the live
 * `data/acpio.db` under `data/board-dev/` with its own `instanceLock`,
 * `DATA_DIR` (attachments, agent-sessions, wire-log all follow the DB path)
 * and its own ports. The live database is only read — an online page backup
 * takes a consistent copy while the live server keeps running.
 *
 *   node scripts/dev-db.mjs copy    # (re)create the copy if it is missing
 *   node scripts/dev-db.mjs reset   # throw the stand away and copy the live DB again
 *
 * Then, in two shells (the live stand keeps 18741/18751):
 *   DATABASE_PATH=<absolute path printed below> ACPIO_PORT=18742 npm run dev:server
 *   ACPIO_PORT=18742 npm run dev:web -- --port 18752
 * The DB path MUST be absolute: `npm run dev -w @acpio/server` starts the
 * server with `apps/server` as cwd, and a relative path would create a fresh
 * empty database there instead of opening the stand's copy.
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Database = require("better-sqlite3");

const root = path.resolve(import.meta.dirname, "..");
const live = process.env.ACPIO_LIVE_DB || path.join(root, "data", "acpio.db");
const dir = path.join(root, "data", "board-dev");
const dst = path.join(dir, "acpio.db");

const cmd = process.argv[2] ?? "copy";
if (cmd !== "copy" && cmd !== "reset") {
  console.error("usage: node scripts/dev-db.mjs copy|reset");
  process.exit(2);
}
if (cmd === "reset" && fs.existsSync(dir)) {
  fs.rmSync(dir, { recursive: true, force: true });
}
if (cmd === "copy" && fs.existsSync(dst)) {
  console.log(`[dev-db] ${path.relative(root, dst)} already exists — run \`reset\` to refresh it from the live DB`);
  process.exit(0);
}
if (!fs.existsSync(live)) {
  console.error(`[dev-db] live DB not found: ${live} (set ACPIO_LIVE_DB to point elsewhere)`);
  process.exit(1);
}

fs.mkdirSync(dir, { recursive: true });
const db = new Database(live, { readonly: true });
try {
  // Page-level online backup: works while the live server holds the DB open,
  // and is linear in the file size (VACUUM INTO re-sorts every page — minutes
  // on the multi-GB live DB).
  await db.backup(dst);
} finally {
  db.close();
}

// Pictures a copied chat still points at: keep them next to the copy so the
// stand never reads the live attachments folder.
const liveAtt = path.join(path.dirname(live), "attachments");
const dstAtt = path.join(dir, "attachments");
if (fs.existsSync(liveAtt) && !fs.existsSync(dstAtt)) {
  fs.cpSync(liveAtt, dstAtt, { recursive: true });
}

// The copy is taken while the live server may be mid-turn: the chat that was
// running is stored as "running"/"waiting", so the stand's boot sweep sees an
// interrupted turn and re-drives it — a second copy of the live chat, spending
// tokens and holding its tools against the real workspace. Seen on the stand's
// first start: `continuing 1 interrupted chat(s)` for the live chat. Park the
// turn state and switch the auto-continue off in the copy only.
const copy = new Database(dst);
try {
  copy.prepare("UPDATE sessions SET status = 'idle' WHERE status IN ('running', 'waiting')").run();
  const row = copy.prepare("SELECT value FROM settings WHERE key = 'app'").get();
  const stored = row ? JSON.parse(String(row.value)) : {};
  stored.resumeInterruptedTurns = false;
  copy
    .prepare(
      "INSERT INTO settings (key, value, updated_at) VALUES ('app', ?, ?) " +
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    )
    .run(JSON.stringify(stored), Date.now());
} finally {
  copy.close();
}

console.log(`[dev-db] copy ready: ${path.relative(root, dst)}`);
console.log(`  DATABASE_PATH=${dst} ACPIO_PORT=18742 npm run dev:server`);
console.log("  cd apps/web && ACPIO_PORT=18742 npm run dev -- --port 18752");
