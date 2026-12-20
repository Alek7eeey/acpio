import { describe, expect, it, vi } from "vitest";
import { systemPrompt } from "./agent.js";
import { createBuiltinTools } from "./tools.js";

const CTX = { abortSignal: new AbortController().signal, toolCallId: "C1" };
const ask = vi.fn(async () => undefined);
type ExecTool = { execute: (input: unknown, ctx: unknown) => Promise<unknown> };
const toolOf = (tools: unknown, name: string): ExecTool => (tools as Record<string, ExecTool>)[name]!;

describe("orchestrator tools", () => {
  it("are declared only for a chat whose head says orchestrator", () => {
    const host = { request: vi.fn(async () => ({ text: "ok" })) };
    const plain = createBuiltinTools({ host, ask, sessionId: "S1" });
    expect(Object.keys(plain)).toEqual(["read", "glob", "grep", "write", "edit", "bash", "ask"]);
    const orch = createBuiltinTools({ host, ask, sessionId: "S1", orchestrator: true });
    expect(Object.keys(orch)).toContain("spawn_chat");
    expect(Object.keys(orch)).toContain("stage_move");
    expect(Object.keys(orch)).toContain("lease_env");
    expect(Object.keys(orch)).toContain("flow_edit");
    expect(Object.keys(orch)).toContain("chat_stop");
    // No wait tools: a chat's finished turn reaches the orchestrator as a note.
    expect(Object.keys(orch)).not.toContain("chat_wait");
    expect(Object.keys(orch)).not.toContain("task_wait");
    expect(Object.keys(orch)).toHaveLength(7 + 16);
  });

  it("speaks to the server over builtin/board and returns its text", async () => {
    const host = { request: vi.fn(async () => ({ chatId: "c1", text: "Чат c1 запущен." })) };
    const orch = createBuiltinTools({ host, ask, sessionId: "S1", orchestrator: true });
    const out = await toolOf(orch, "spawn_chat").execute({ brief: "сделай отчёт", title: "Отчёт" }, CTX);
    expect(host.request).toHaveBeenCalledWith("builtin/board", {
      sessionId: "S1",
      op: "spawn_chat",
      brief: "сделай отчёт",
      title: "Отчёт",
    });
    expect(out).toBe("Чат c1 запущен.");
  });

  it("refuses on a read-only turn without dropping the declarations", async () => {
    const host = { request: vi.fn(async () => ({ text: "ok" })) };
    const orch = createBuiltinTools({ host, ask, sessionId: "S1", orchestrator: true, readOnly: true });
    expect(Object.keys(orch)).toContain("stage_move");
    await expect(toolOf(orch, "stage_move").execute({ to: "dev" }, CTX)).rejects.toThrow(/Read-only/);
    expect(host.request).not.toHaveBeenCalled();
  });

  it("ask_human travels as an elicitation the harness draws with its own card", async () => {
    const host = { request: vi.fn(async () => ({ action: "accept", content: { answer: "да" } })) };
    const orch = createBuiltinTools({ host, ask, sessionId: "S1", orchestrator: true });
    const out = await toolOf(orch, "ask_human").execute({ question: "Продолжать?", options: ["да", "нет"] }, CTX);
    const [method, params] = host.request.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(method).toBe("elicitation/create");
    expect(params.sessionId).toBe("S1");
    expect(params.message).toBe("Продолжать?");
    expect(String(out)).toContain("да");
  });
});

describe("orchestrator prompt block", () => {
  const base = () =>
    systemPrompt("ru", "auto", "C:/w", { servers: [] }, "", new Set(), false, false, true, "", "", "");

  it("is in the head only when the flag is on, and only adds lines after the rest", () => {
    const plain = base();
    const withOrch = systemPrompt("ru", "auto", "C:/w", { servers: [] }, "", new Set(), false, false, true, "", "", "", true);
    expect(plain).not.toContain("оркестратор задачи");
    expect(withOrch).toContain("оркестратор задачи");
    // Stable prefix: the flag only appends to the tail of the prompt.
    expect(withOrch.startsWith(plain)).toBe(true);
  });

  it("warns the orchestrator that a workspaces/<ws>@<code> folder may belong to another task", () => {
    const ru = systemPrompt("ru", "auto", "C:/w", { servers: [] }, "", new Set(), false, false, true, "", "", "", true);
    const en = systemPrompt("en", "auto", "C:/w", { servers: [] }, "", new Set(), false, false, true, "", "", "", true);
    expect(ru).toContain("может принадлежать другой задаче");
    expect(en).toContain("may be held by another task");
    expect(base()).not.toContain("может принадлежать другой задаче");
  });

  it("keeps the task facts in the head, after the rest — a brief loses them on compaction", () => {
    const plain = base();
    const facts = "Окружение задачи abcdef: `C:/w/workspaces/w@abcdef`, порт 8400.";
    const withFacts = systemPrompt("ru", "auto", "C:/w", { servers: [] }, "", new Set(), false, false, true, "", "", "", false, facts);
    expect(plain).not.toContain("Факты задачи");
    expect(withFacts).toContain("Факты задачи (от сервера, верны для этого чата):");
    expect(withFacts).toContain("Окружение задачи abcdef");
    expect(withFacts.startsWith(plain)).toBe(true);
  });
});
