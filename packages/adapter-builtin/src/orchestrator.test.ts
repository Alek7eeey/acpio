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
    expect(Object.keys(orch)).not.toContain("stage_offer");
    expect(Object.keys(orch)).toContain("lease_env");
    expect(Object.keys(orch)).toContain("flow_edit");
    expect(Object.keys(orch)).toContain("chat_stop");
    // No wait tools: a chat's finished turn reaches the orchestrator as a note.
    expect(Object.keys(orch)).not.toContain("chat_wait");
    expect(Object.keys(orch)).not.toContain("task_wait");
    expect(Object.keys(orch)).toHaveLength(7 + 16);

    // A head frozen with `stageOffer` gets the extra tool; an older chat keeps
    // the declarations it already sent.
    const offered = createBuiltinTools({ host, ask, sessionId: "S1", orchestrator: true, stageOffer: true });
    expect(Object.keys(offered)).toContain("stage_offer");
    expect(Object.keys(offered)).toHaveLength(7 + 17);

    // The workspace button is frozen the same way: old heads keep 23 tools.
    const withWorkspace = createBuiltinTools({
      host,
      ask,
      sessionId: "S1",
      orchestrator: true,
      offerWorkspace: true,
    });
    expect(Object.keys(withWorkspace)).toContain("offer_workspace");
    expect(Object.keys(withWorkspace)).toHaveLength(7 + 17);
  });

  it("offer_workspace shows a button for the task's env folder", async () => {
    const host = {
      request: vi.fn(async () => ({
        text: "Кнопка «Открыть воркспейс» показана в чате.\nОкружение: E:/ws/workspaces/ws@abc123",
      })),
    };
    const orch = createBuiltinTools({
      host,
      ask,
      sessionId: "S1",
      orchestrator: true,
      offerWorkspace: true,
    });
    const out = await toolOf(orch, "offer_workspace").execute({ label: "Код задачи" }, CTX);
    expect(host.request).toHaveBeenCalledWith("builtin/board", {
      sessionId: "S1",
      op: "offer_workspace",
      label: "Код задачи",
    });
    expect(String(out)).toContain("E:/ws/workspaces/ws@abc123");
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

  it("ask_human names the file to review only in a head frozen with it", async () => {
    const host = { request: vi.fn(async () => ({ action: "accept", content: { answer: "да" } })) };
    const shapeOf = (tools: unknown) =>
      (toolOf(tools, "ask_human") as unknown as { inputSchema: { shape: Record<string, unknown> } })
        .inputSchema.shape;

    // An older head keeps the declaration bytes it already sent: no `review`
    // field, and a call that carries one leaves no marker for the card.
    const old = createBuiltinTools({ host, ask, sessionId: "S1", orchestrator: true, stageOffer: true });
    expect(shapeOf(old).review).toBeUndefined();
    await toolOf(old, "ask_human").execute(
      { question: "Апрув?", review: "reports/analysis.md" },
      CTX,
    );
    expect((host.request.mock.calls[0]![1] as Record<string, unknown>).acpio).toBeUndefined();

    // Frozen with the head: the field is declared and the card gets the file.
    const orch = createBuiltinTools({ host, ask, sessionId: "S1", orchestrator: true, askReview: true });
    expect(shapeOf(orch).review).toBeDefined();
    await toolOf(orch, "ask_human").execute(
      { question: "Апрув?", options: ["да", "нет"], review: " reports/analysis.md " },
      CTX,
    );
    const [, params] = host.request.mock.calls[1] as unknown as [string, Record<string, unknown>];
    expect(params.acpio).toEqual({ review: "reports/analysis.md" });

    // A chat leading several tasks names the one whose context holds the file.
    await toolOf(orch, "ask_human").execute(
      { question: "Апрув?", review: "reports/analysis.md", taskId: "t9" },
      CTX,
    );
    const [, scoped] = host.request.mock.calls[2] as unknown as [string, Record<string, unknown>];
    expect(scoped.acpio).toEqual({ review: "reports/analysis.md", taskId: "t9" });
  });

  it("stage_offer shows chat buttons and moves the task only after the person clicks approve", async () => {
    const host = {
      request: vi
        .fn()
        .mockResolvedValueOnce({
          taskId: "t1",
          from: "analytics",
          fromTitle: "Аналитика и план",
          to: "development",
          toTitle: "Разработка и проверка на живую",
        })
        .mockResolvedValueOnce({ action: "accept", content: { answer: "approve" } })
        .mockResolvedValueOnce({ text: "Человек подтвердил: стадия analytics → development." }),
    };
    const orch = createBuiltinTools({ host, ask, sessionId: "S1", orchestrator: true, stageOffer: true });
    const out = await toolOf(orch, "stage_offer").execute({ to: "development" }, CTX);
    expect(host.request.mock.calls[0]).toEqual([
      "builtin/board",
      { sessionId: "S1", op: "stage_offer", to: "development" },
    ]);
    const [method, params] = host.request.mock.calls[1] as unknown as [string, Record<string, unknown>];
    expect(method).toBe("elicitation/create");
    expect(params.acpio).toEqual({ submitOnChoose: true });
    expect(JSON.stringify(params.requestedSchema)).toContain("approve");
    expect(JSON.stringify(params.requestedSchema)).toContain("keep");
    expect(host.request.mock.calls[2]).toEqual([
      "builtin/board",
      { sessionId: "S1", op: "stage_approve", taskId: "t1", to: "development" },
    ]);
    expect(String(out)).toContain("подтвердил");
  });

  it("stage_offer names the file to review only in a head frozen with it", async () => {
    const offer = {
      taskId: "t1",
      from: "analytics",
      fromTitle: "Аналитика и план",
      to: "development",
      toTitle: "Разработка и проверка на живую",
    };
    const host = {
      request: vi
        .fn()
        .mockResolvedValueOnce(offer)
        .mockResolvedValueOnce({ action: "accept", content: { answer: "keep" } }),
    };
    const shapeOf = (tools: unknown) =>
      (toolOf(tools, "stage_offer") as unknown as { inputSchema: { shape: Record<string, unknown> } })
        .inputSchema.shape;

    // An older head keeps its declaration bytes: no `review` field, no marker.
    const old = createBuiltinTools({ host, ask, sessionId: "S1", orchestrator: true, stageOffer: true });
    expect(shapeOf(old).review).toBeUndefined();
    await toolOf(old, "stage_offer").execute(
      { to: "development", review: "reports/analysis.md" },
      CTX,
    );
    expect((host.request.mock.calls[1]![1] as Record<string, unknown>).acpio).toEqual({
      submitOnChoose: true,
    });

    // Frozen with the head: the approving card carries the file and the task
    // whose context holds it, so the viewer opens the report, not the chat's.
    host.request
      .mockResolvedValueOnce(offer)
      .mockResolvedValueOnce({ action: "accept", content: { answer: "keep" } });
    const orch = createBuiltinTools({
      host,
      ask,
      sessionId: "S1",
      orchestrator: true,
      stageOffer: true,
      askReview: true,
    });
    expect(shapeOf(orch).review).toBeDefined();
    await toolOf(orch, "stage_offer").execute(
      { to: "development", review: " reports/analysis.md " },
      CTX,
    );
    expect((host.request.mock.calls[3]![1] as Record<string, unknown>).acpio).toEqual({
      submitOnChoose: true,
      review: "reports/analysis.md",
      taskId: "t1",
    });
  });

  it("stage_offer leaves the task where it is when the person keeps the stage", async () => {
    const host = {
      request: vi
        .fn()
        .mockResolvedValueOnce({
          taskId: "t1",
          from: "analytics",
          fromTitle: "Аналитика и план",
          to: "development",
          toTitle: "Разработка и проверка на живую",
        })
        .mockResolvedValueOnce({ action: "accept", content: { answer: "keep" } }),
    };
    const orch = createBuiltinTools({ host, ask, sessionId: "S1", orchestrator: true, stageOffer: true });
    const out = await toolOf(orch, "stage_offer").execute({ to: "development" }, CTX);
    expect(host.request).toHaveBeenCalledTimes(2);
    expect(String(out)).toContain("оставил задачу на месте");
  });

  // A question cancelled without an answer (Stop, or a queued message sent
  // ahead of it) is not the person keeping the stage: the task stays put, but
  // the orchestrator must know the offer is still open and ask again.
  it("stage_offer tells a cancelled question apart from a refusal", async () => {
    const host = {
      request: vi
        .fn()
        .mockResolvedValueOnce({
          taskId: "t1",
          from: "analytics",
          fromTitle: "Аналитика и план",
          to: "development",
          toTitle: "Разработка и проверка на живую",
        })
        .mockResolvedValueOnce({ action: "cancel" }),
    };
    const orch = createBuiltinTools({ host, ask, sessionId: "S1", orchestrator: true, stageOffer: true });
    const out = await toolOf(orch, "stage_offer").execute({ to: "development" }, CTX);
    expect(host.request).toHaveBeenCalledTimes(2);
    expect(String(out)).toContain("Вопрос снят");
    expect(String(out)).toContain("stage_offer");
    expect(
      host.request.mock.calls.some((c) => (c[1] as { op?: string } | undefined)?.op === "stage_approve"),
    ).toBe(false);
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

  it("talks about stage_offer only in a head frozen with it; older heads keep ask_human", () => {
    const old = systemPrompt("ru", "auto", "C:/w", { servers: [] }, "", new Set(), false, false, true, "", "", "", true);
    const next = systemPrompt("ru", "auto", "C:/w", { servers: [] }, "", new Set(), false, false, true, "", "", "", true, "", true);
    expect(old).toContain("ask_human");
    expect(old).not.toContain("stage_offer");
    expect(next).toContain("stage_offer");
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
