#!/usr/bin/env node
/**
 * Does the context ever get cut without a digest being started?
 *
 * The rule this checks: in `summary` mode a request's head may move only when a
 * compaction pass ran and its digest became the new head — or when the view does
 * not fit the provider's window at all. Anything else is a cut nobody asked for:
 * the provider's cached prefix dies and the chat pays for its whole history again
 * (chat 5d7ab80d: 4 messages off the opening turn, 190 498 tokens at full price,
 * no digest request on the wire).
 *
 *   node scripts/context-cuts.mjs [--dir data/wire-log] [--session <id8>] [--all]
 *
 * Reads the `drift-*.json` bodies the wire log writes in `full` mode (the word
 * `full` in the log folder's `on` file, or `ACPIO_WIRE_LOG=full`): each one is a
 * request whose prefix moved, and carries both the previous and the new head.
 * Sessions logged without bodies cannot be classified and are counted apart.
 */
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 && args[at + 1] ? args[at + 1] : fallback;
};
const dir = path.resolve(arg("dir", "data/wire-log"));
const only = arg("session", "");
const all = args.includes("--all");

/** The head a pass writes — `COMPACT_MARKER` in `packages/adapter-builtin/src/loop.ts`. */
const DIGEST_HEAD = "[Compacted earlier conversation";

if (!fs.existsSync(dir)) {
  console.log(`no wire log in ${dir} — start the server with ACPIO_WIRE_LOG=full`);
  process.exit(0);
}

const headText = (messages) => {
  const head = messages.find((m) => m.role !== "system");
  if (!head) return "";
  if (typeof head.content === "string") return head.content;
  return (head.content ?? []).map((part) => part?.text ?? "").join("");
};

const sessions = fs
  .readdirSync(dir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && entry.name.startsWith(only))
  .map((entry) => entry.name);

const events = [];
let unreadable = 0;
for (const session of sessions) {
  let files;
  try {
    files = fs.readdirSync(path.join(dir, session));
  } catch {
    continue;
  }
  for (const file of files) {
    if (!file.startsWith("drift-") || !file.endsWith(".json")) continue;
    let entry;
    try {
      entry = JSON.parse(fs.readFileSync(path.join(dir, session, file), "utf8"));
    } catch {
      continue;
    }
    if (entry.kind !== "drift") continue;
    let messages;
    try {
      messages = JSON.parse(entry.body).messages ?? [];
    } catch {
      unreadable += 1;
      continue;
    }
    const text = headText(messages);
    events.push({
      session,
      ts: entry.ts,
      lane: entry.lane || "(main)",
      prev: entry.prevMessages,
      now: entry.messages,
      same: entry.prefixSame,
      digest: text.startsWith(DIGEST_HEAD),
    });
  }
}

const moved = events.filter((event) => !event.digest);
const cuts = moved.filter((event) => event.now < event.prev);
const grew = moved.filter((event) => event.now >= event.prev);

const mainLaneCuts = cuts.filter((event) => event.lane === "(main)");

const line = (label, value) => console.log(`  ${label.padEnd(46)} ${value}`);
console.log(`context head moves in ${dir}`);
line("requests whose prefix moved", events.length);
line("  head is the pass's digest", events.length - moved.length);
line("  head is a plain message", moved.length);
line("    of those, fewer messages (a cut)", cuts.length);
line("    of those, same or more (lane switch)", grew.length);
line("cuts on a main lane", mainLaneCuts.length);
line("unreadable drift files (no body logged)", unreadable);

const show = all ? cuts : mainLaneCuts;
if (show.length) {
  console.log("");
  console.log("cut without a digest started:");
  for (const event of show) {
    console.log(
      `  ${event.session}  ${event.ts}  ${String(event.lane).padEnd(9)}  ${event.prev} → ${event.now}  prefixSame ${event.same}`,
    );
  }
}

if (!mainLaneCuts.length) {
  console.log("");
  console.log("main lanes: every move of the head is a digest a pass wrote.");
}
