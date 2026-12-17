// Regression: two ensureAcp callers in the same tick must share ONE agent boot.
// The dedupe guards used to run before the async lookups that reserve the boot
// slot, so a chat created and prompted together booted two agents, left
// `rt.client` pointing at the second, and hung the first one's permission
// answers (they were routed through rt.client to the idle impostor).
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentMode, AgentProvider } from "@acpio/shared";
import { ensureSchema } from "../db/ensureSchema.js";
import { appendPart, createMessage, createSession, deleteSession } from "../services/sessions.js";
import { disposeRuntime, ensureAcp } from "./sessionManager.js";

const cwd = mkdtempSync(path.join(tmpdir(), "acpio-ensure-"));
const sessionId = "ensure-boot-reservation";
const opts: { provider: AgentProvider; cwd: string; mode: AgentMode } = {
  provider: "builtin",
  cwd,
  mode: "agent",
};

beforeAll(async () => {
  await ensureSchema();
});

afterAll(() => {
  disposeRuntime(sessionId);
  rmSync(cwd, { recursive: true, force: true });
});

describe("ensureAcp boot reservation", () => {
  it("gives concurrent callers the same agent instead of booting twice", async () => {
    const [first, second] = await Promise.all([
      ensureAcp(sessionId, opts),
      ensureAcp(sessionId, opts),
    ]);
    expect(second).toBe(first);
    // A later caller reuses the completed boot.
    expect(await ensureAcp(sessionId, opts)).toBe(first);
  });

  // The handle outlives the runtime that minted it: `att://<name>` stays in the
  // chat's history, while the set it resolves against lives in memory and dies
  // with the runtime. After a restart the same `read att://<name>` answered
  // "No attachment … the files it was sent: none" (chats d061b0cc, f26f8501,
  // 74dadea4) and `bash` handed the literal handle to the shell (950ce3d6).
  it("opens a handle recorded in the chat's history, not only one sent this run", async () => {
    const store = mkdtempSync(path.join(tmpdir(), "acpio-att-"));
    const notes = path.join(store, "notes.md");
    writeFileSync(notes, "# notes\n");
    const session = await createSession({ provider: "builtin", cwd, mode: "agent" });
    const msg = await createMessage(session.id, "user");
    await appendPart(session.id, msg.id, "file", { name: "notes.md", path: notes });
    try {
      const client = await ensureAcp(session.id, opts);
      const res = (await client.handleClientMethod("fs/read_text_file", {
        path: "att://notes.md",
      })) as { content: string };
      expect(res.content).toBe("# notes\n");
    } finally {
      disposeRuntime(session.id);
      await deleteSession(session.id);
      rmSync(store, { recursive: true, force: true });
    }
  });
});
