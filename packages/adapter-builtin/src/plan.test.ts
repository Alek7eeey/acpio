import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { DEFAULT_SETTINGS, type AppSettings } from "@acpio/shared";
import { createBuiltinTransport } from "./agent.js";

/** What the stub model answers one request with: a tool call or plain text. */
type Reply = { tool?: { name: string; args: unknown }; text?: string };

/** What the reader answers one plan card with: a yes, a no and their words, or
 *  a dismissal — the card closed with the X, nothing said either way. */
type ApprovalAnswer = {
  outcome: "accepted" | "rejected" | "cancelled";
  reason?: string;
  comments?: Array<{ anchor?: string; text: string }>;
};

type Chunk = (payload: unknown) => string;

/** One streamed answer on the wire the built-in agent reads. */
function answer(reply: Reply, index: number, chunk: Chunk): string {
  const delta = reply.tool
    ? {
        role: "assistant",
        tool_calls: [
          {
            index: 0,
            id: `call-${index}`,
            type: "function",
            function: { name: reply.tool.name, arguments: JSON.stringify(reply.tool.args) },
          },
        ],
      }
    : { role: "assistant", content: reply.text ?? "ok" };
  return [
    chunk({
      id: "c1",
      object: "chat.completion.chunk",
      created: 0,
      model: "stub",
      choices: [{ index: 0, delta, finish_reason: null }],
    }),
    chunk({
      id: "c1",
      object: "chat.completion.chunk",
      created: 0,
      model: "stub",
      choices: [{ index: 0, delta: {}, finish_reason: reply.tool ? "tool_calls" : "stop" }],
    }),
    "data: [DONE]\n\n",
  ].join("");
}

/**
 * A stub OpenAI-compatible endpoint answering `replies` in order (the last one
 * repeats), plus a booted built-in agent over it. `bodies` are the requests the
 * model received — the prompt and the tool declarations it was handed; `dir` is
 * the working folder the plan file lands in.
 */
async function boot(
  replies: Reply[],
  settings: Partial<AppSettings> = {},
  /** What the reader answers the plan approval card with — one answer, or one
   *  per card the turn raises (the last one repeats). */
  approval: "accepted" | "rejected" | ApprovalAnswer[] = "accepted",
  /** Working folder to share with another chat — its own when omitted. */
  sharedDir?: string,
): Promise<{
  frames: Array<Record<string, unknown>>;
  bodies: Array<Record<string, unknown>>;
  dir: string;
  sessionId: string;
  prompt: (text: string) => Promise<void>;
  close: () => Promise<void>;
}> {
  const bodies: Array<Record<string, unknown>> = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => {
      body += c;
    });
    req.on("end", () => {
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(body) as Record<string, unknown>;
      } catch {
        /* a body we cannot read answers like an empty turn */
      }
      bodies.push(parsed);
      const reply = replies[Math.min(bodies.length - 1, replies.length - 1)] ?? { text: "ok" };
      res.setHeader("content-type", "text/event-stream");
      res.end(
        answer(reply, bodies.length, (payload) => `data: ${JSON.stringify(payload)}\n\n`),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  const dir = sharedDir ?? mkdtempSync(join(tmpdir(), "acpio-plan-"));
  const agent = createBuiltinTransport({
    settings: {
      ...DEFAULT_SETTINGS,
      builtinProviders: [
        {
          id: "p1",
          name: "Stub",
          url: `http://127.0.0.1:${address.port}/v1`,
          apiKey: "",
          models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
        },
      ],
      ...settings,
    },
    cwd: dir,
    mode: "agent",
    stateDir: dir,
  });
  const frames: Array<Record<string, unknown>> = [];
  const pending = new Map<number, (f: Record<string, unknown>) => void>();
  /** Cards answered so far — `approval` may hold one answer per card. */
  let approvals = 0;
  let nextId = 1;
  agent.onLine((line) => {
    const frame = JSON.parse(line) as Record<string, unknown>;
    frames.push(frame);
    // The approval card is the harness's: answer it like the panel would.
    if (frame.method === "builtin/plan_approval") {
      const answers: ApprovalAnswer[] = Array.isArray(approval)
        ? approval
        : [{ outcome: approval }];
      const answer = answers[Math.min(approvals, answers.length - 1)] ?? { outcome: "rejected" };
      approvals += 1;
      agent.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: frame.id,
          result: {
            outcome: {
              outcome: answer.outcome,
              ...(answer.reason ? { reason: answer.reason } : {}),
              ...(answer.comments ? { comments: answer.comments } : {}),
            },
          },
        }),
      );
      return;
    }
    if (typeof frame.id !== "number" || typeof frame.method === "string") return;
    const done = pending.get(frame.id);
    pending.delete(frame.id);
    done?.(frame);
  });
  const call = (method: string, params: Record<string, unknown> = {}) =>
    new Promise<Record<string, unknown>>((resolve) => {
      const id = nextId++;
      pending.set(id, (f) => resolve((f.result ?? {}) as Record<string, unknown>));
      agent.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    });
  await call("initialize", { protocolVersion: 1 });
  const opened = await call("session/new", { cwd: dir });
  return {
    frames,
    bodies,
    dir,
    sessionId: String(opened.sessionId ?? ""),
    prompt: async (text) => {
      await call("session/prompt", { prompt: [{ type: "text", text }] });
    },
    close: async () => {
      agent.close();
      // A folder two chats share belongs to the caller.
      if (!sharedDir) rmSync(dir, { recursive: true, force: true });
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/** Every `session/update: plan` frame the harness would draw in the panel. */
function planUpdates(frames: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  return frames
    .filter(
      (f) =>
        f.method === "session/update" &&
        (f.params as { update?: { sessionUpdate?: string } })?.update?.sessionUpdate === "plan",
    )
    .map((f) => (f.params as { update: Record<string, unknown> }).update);
}

/** Text of the last message a request carried — the nudge, when there is one. */
function lastMessageText(body: Record<string, unknown>): string {
  const messages = (body.messages ?? []) as Array<{ content?: unknown }>;
  const content = messages.at(-1)?.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) =>
      part && typeof part === "object" ? String((part as { text?: unknown }).text ?? "") : "",
    )
    .join("\n");
}

function nudges(bodies: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  return bodies.filter((body) => lastMessageText(body).includes("The plan is not finished"));
}

const DOCUMENT = {
  name: "Переписать экспорт чата",
  problem: "Экспорт теряет план: читатель копирует переписку и остаётся без шагов.",
  overview: "Экспорт знает про план, но не про туду: три шага, последний — тесты.",
  plan: "## Файлы\n\n`chatExport.ts` — ветка `plan`.\n\n## Проверка\n\n`npm test`.",
};

const STEPS = [
  { content: "Read the code", status: "in_progress" },
  { content: "Fix it" },
];

const CLOSED = [
  { content: "Read the code", status: "completed" },
  { content: "Fix it", status: "completed" },
];

it("writes the plan file and publishes it, keeping the document on a status-only call", async () => {
  const { frames, prompt, dir, close } = await boot([
    { tool: { name: "plan", args: { ...DOCUMENT, entries: STEPS } } },
    // The steps that land: the model sends the statuses alone.
    { tool: { name: "plan", args: { entries: CLOSED } } },
    { text: "Готово." },
  ]);
  try {
    await prompt("составь план");
    const updates = planUpdates(frames);
    expect(updates).toHaveLength(2);
    // The plan is a file the reader can open, edit and keep.
    const file = join(dir, ".acpio", "plan.md");
    expect(existsSync(file)).toBe(true);
    const onDisk = readFileSync(file, "utf8");
    expect(onDisk).toContain("stage: draft");
    expect(onDisk).toContain(DOCUMENT.name);
    expect(onDisk).toContain("- [x] Read the code");
    // The panel gets the same state, plus where it lives.
    expect(updates[0]).toEqual({
      sessionUpdate: "plan",
      ...DOCUMENT,
      path: ".acpio/plan.md",
      stage: "draft",
      pacing: "whole",
      entries: [
        { content: "Read the code", status: "in_progress", priority: "medium" },
        { content: "Fix it", status: "pending", priority: "medium" },
      ],
    });
    // The second call carries no document of its own — the plan stays in the
    // panel instead of being replaced by a bare list.
    expect(updates[1]).toMatchObject({
      ...DOCUMENT,
      entries: [
        { content: "Read the code", status: "completed", priority: "medium" },
        { content: "Fix it", status: "completed", priority: "medium" },
      ],
    });
  } finally {
    await close();
  }
});

it("sends the model back to finish a plan the reader approved", async () => {
  const { frames, bodies, prompt, close } = await boot([
    {
      tool: {
        name: "plan",
        args: { problem: DOCUMENT.problem, overview: DOCUMENT.overview, entries: STEPS },
      },
    },
    { tool: { name: "apply_plan", args: {} } },
    // The model calls it done with both steps still open: the turn is not over.
    { text: "Готово." },
    { tool: { name: "plan", args: { entries: CLOSED } } },
    { text: "Готово." },
  ]);
  try {
    await prompt("сделай");
    // plan, apply, answer, the nudge, the finished plan and its answer.
    expect(bodies).toHaveLength(5);
    const last = lastMessageText(bodies[3] ?? {});
    expect(last).toContain("The plan is not finished");
    expect(last).toContain("Read the code (in_progress)");
    expect(last).toContain("Fix it (pending)");
    // Approval flipped the stage the panel draws.
    expect(planUpdates(frames).some((update) => update.stage === "applying")).toBe(true);
    const notes = frames
      .map((f) => (f.params as { update?: { sessionUpdate?: string; content?: { text?: string } } }))
      .filter((u) => u?.update?.sessionUpdate === "agent_thought_chunk")
      .map((u) => String(u?.update?.content?.text ?? ""));
    expect(notes.join("\n")).toContain("План не закрыт");
  } finally {
    await close();
  }
});

it("hands a refusal's own words to the model and asks again in the same turn", async () => {
  const { frames, bodies, prompt, close } = await boot(
    [
      { tool: { name: "plan", args: { ...DOCUMENT, entries: STEPS } } },
      { tool: { name: "apply_plan", args: {} } },
      // The reader asked for a step that was missing: the plan answers it and the
      // card comes back — same turn, no new prompt.
      {
        tool: {
          name: "plan",
          args: { entries: [...STEPS, { content: "Cover the branch with a test" }] },
        },
      },
      { tool: { name: "apply_plan", args: {} } },
      // The approved plan's steps land, so no finish nudge is in play here.
      {
        tool: {
          name: "plan",
          args: {
            entries: [
              { content: "Read the code", status: "completed" },
              { content: "Fix it", status: "completed" },
              { content: "Cover the branch with a test", status: "completed" },
            ],
          },
        },
      },
      { text: "Готово." },
    ],
    {},
    [{ outcome: "rejected", reason: "Добавь шаг с тестом" }, { outcome: "accepted" }],
  );
  try {
    await prompt("сделай");
    // plan, apply, the words from the refusal, the reworked plan, apply, done.
    expect(bodies).toHaveLength(6);
    const words = lastMessageText(bodies[2] ?? {});
    expect(words).toContain("Добавь шаг с тестом");
    expect(words).toContain("`apply_plan`");
    // The reworked plan reached the panel before the second card did, and it is
    // still a draft: the refusal cost nothing but the words.
    expect(planUpdates(frames)[2]).toMatchObject({
      stage: "draft",
      entries: [
        { content: "Read the code", status: "in_progress" },
        { content: "Fix it", status: "pending" },
        { content: "Cover the branch with a test", status: "pending" },
      ],
    });
  } finally {
    await close();
  }
});

it("ends the turn on a closed card without reporting a refusal", async () => {
  const { frames, bodies, prompt, close } = await boot(
    [
      { tool: { name: "plan", args: { ...DOCUMENT, entries: STEPS } } },
      { tool: { name: "apply_plan", args: {} } },
      // The card was dismissed, not answered: the model owes its own result.
      { text: "План остался черновиком в панели." },
    ],
    {},
    [{ outcome: "cancelled" }],
  );
  try {
    await prompt("составь план");
    // plan, apply, the dismissal — and nothing asking for the card again.
    expect(bodies).toHaveLength(3);
    const told = lastMessageText(bodies[2] ?? {});
    expect(told).toContain("closed the card");
    expect(told).not.toContain("did not approve");
    expect(nudges(bodies)).toHaveLength(0);
    expect(planUpdates(frames).every((update) => update.stage !== "applying")).toBe(true);
  } finally {
    await close();
  }
});

it("never pushes a plan the reader has not approved", async () => {
  const { bodies, prompt, close } = await boot([
    { tool: { name: "plan", args: { entries: STEPS } } },
    // A draft is what the reader is reading: stopping here is the whole point.
    { text: "План готов, смотри." },
  ]);
  try {
    await prompt("составь план, ничего не делай");
    expect(bodies).toHaveLength(2);
    expect(nudges(bodies)).toHaveLength(0);
  } finally {
    await close();
  }
});

it("sends the model back to raise the card it announced but never asked for", async () => {
  // Seen in a real chat: the model published the plan, wrote "the card above the
  // input approves it" and ended the turn — `apply_plan` was never called, so no
  // card was drawn and the reader had nothing to answer.
  const { frames, bodies, prompt, close } = await boot([
    {
      tool: {
        name: "plan",
        args: {
          ...DOCUMENT,
          entries: [{ content: "Fix it" }],
        },
      },
    },
    { text: "План готов — карточка над вводом открывает его и просит одобрения." },
    { tool: { name: "apply_plan", args: {} } },
    { tool: { name: "plan", args: { entries: [{ content: "Fix it", status: "completed" }] } } },
    { text: "Начинаю." },
  ]);
  try {
    await prompt("сделай");
    // plan, the nudge, the call it forgot, the step it closes, and the answer.
    expect(bodies).toHaveLength(5);
    expect(lastMessageText(bodies[2] ?? {})).toContain("`apply_plan`");
    // The card is really raised: the approval flipped the stage the panel draws.
    expect(planUpdates(frames).some((update) => update.stage === "applying")).toBe(true);
  } finally {
    await close();
  }
});

it("hands the reader's line comments back with the approval", async () => {
  const { bodies, prompt, close } = await boot(
    [
      { tool: { name: "plan", args: { ...DOCUMENT, entries: STEPS } } },
      { tool: { name: "apply_plan", args: {} } },
      { tool: { name: "plan", args: { entries: CLOSED } } },
      { text: "Готово." },
    ],
    {},
    [
      {
        outcome: "accepted",
        comments: [
          { anchor: "Шаги 2: «Fix it»", text: "Добавь тест на крайний случай" },
          { text: "Не трогай соседний модуль" },
        ],
      },
    ],
  );
  try {
    await prompt("сделай");
    const approved = lastMessageText(bodies[2] ?? {});
    expect(approved).toContain("Добавь тест на крайний случай");
    expect(approved).toContain("Шаги 2: «Fix it»");
    expect(approved).toContain("Не трогай соседний модуль");
  } finally {
    await close();
  }
});

it("does not raise the approval card again for a draft already worked through", async () => {
  // How a real chat got a second card after the work was done: the reader said
  // «план одобряю, но закончи ход; план не меняй» through the refusal's words,
  // so the stage stayed `draft`; then came «делай», the agent did the whole
  // plan and closed every step — and the old nudge asked to approve it anyway.
  const { frames, bodies, prompt, close } = await boot(
    [
      { tool: { name: "plan", args: { ...DOCUMENT, entries: STEPS } } },
      { tool: { name: "apply_plan", args: {} } },
      { text: "План не менял." },
      { tool: { name: "plan", args: { entries: CLOSED } } },
      { text: "Готово." },
    ],
    {},
    [{ outcome: "rejected", reason: "план одобряю, но закончи ход; план не меняй" }],
  );
  try {
    await prompt("составь план");
    await prompt("делай");
    expect(bodies).toHaveLength(5);
    expect(nudges(bodies)).toHaveLength(0);
    expect(frames.filter((f) => f.method === "builtin/plan_approval")).toHaveLength(1);
    expect(planUpdates(frames).some((update) => update.stage === "applying")).toBe(false);
  } finally {
    await close();
  }
});

it("leaves the model alone when the reader asked for one step at a time", async () => {
  const { bodies, prompt, close } = await boot([
    { tool: { name: "plan", args: { entries: STEPS } } },
    { tool: { name: "apply_plan", args: { pacing: "step" } } },
    { text: "Первый шаг сделал." },
  ]);
  try {
    await prompt("по одному шагу, спрашивай меня");
    // plan, apply, the answer — and nothing after it: the floor is the reader's.
    expect(bodies).toHaveLength(3);
    expect(nudges(bodies)).toHaveLength(0);
  } finally {
    await close();
  }
});

it("nudges at most twice when the model will not close an approved plan", async () => {
  const { bodies, prompt, close } = await boot([
    {
      tool: {
        name: "plan",
        args: {
          problem: "Экспорт теряет план.",
          entries: [{ content: "Fix it", status: "in_progress" }],
        },
      },
    },
    { tool: { name: "apply_plan", args: {} } },
    // From here on the model only ever answers, never closing the step.
    { text: "Не могу." },
  ]);
  try {
    await prompt("сделай");
    // plan, apply, answer, the first nudge, the second — then the turn is let go.
    expect(bodies).toHaveLength(5);
    expect(nudges(bodies)).toHaveLength(2);
  } finally {
    await close();
  }
});

it("keeps one chat's plan out of the other chat in the same folder", async () => {
  // Two chats, one working folder — the case where the same plan opened in both:
  // the plan file is shared, so the file has to say whose plan it is.
  const folder = mkdtempSync(join(tmpdir(), "acpio-plan-two-chats-"));
  const a = await boot(
    [
      // No `problem`: this plan is not up for approval, the file's ownership is
      // what this test is about.
      { tool: { name: "plan", args: { name: DOCUMENT.name, entries: STEPS } } },
      { text: "План готов." },
      // A closes its steps later on: the file moves under the other chat's watcher.
      { tool: { name: "plan", args: { entries: CLOSED } } },
      { text: "Готово." },
    ],
    {},
    "accepted",
    folder,
  );
  try {
    await a.prompt("составь план");
    const file = join(folder, ".acpio", "plan.md");
    expect(planUpdates(a.frames)).toHaveLength(1);

    const b = await boot(
      [{ tool: { name: "plan", args: { entries: [{ content: "Свой шаг" }] } } }, { text: "ok" }],
      {},
      "accepted",
      folder,
    );
    try {
      // The file moves while B is open: A's plan is not B's news.
      await a.prompt("закрой шаги");
      await new Promise((resolve) => setTimeout(resolve, 1_600));
      expect(planUpdates(b.frames)).toHaveLength(0);
      // The plan file names its chat, and that is what the two of them go by.
      expect(readFileSync(file, "utf8")).toContain(`chat: ${a.sessionId}`);
      // B's own plan starts from nothing — not from the steps A left in the file.
      await b.prompt("составь свой план");
      const [own] = planUpdates(b.frames);
      expect(own).toMatchObject({ entries: [{ content: "Свой шаг", status: "pending" }] });
      expect(own?.name).toBeUndefined();
      // The file is B's now, and A's plan went to the archive instead of being
      // overwritten where it lay.
      expect(readFileSync(file, "utf8")).toContain(`chat: ${b.sessionId}`);
      expect(readdirSync(join(folder, ".acpio", "plans"))).toHaveLength(1);
    } finally {
      await b.close();
    }
  } finally {
    await a.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

it("leaves the plan tools out of the turn when the switch is off", async () => {
  const { bodies, prompt, close } = await boot([{ text: "ok" }], { builtinPlanTool: false });
  try {
    await prompt("сделай");
    const tools = (bodies[0]?.tools ?? []) as Array<{ function?: { name?: string } }>;
    const names = tools.map((t) => t.function?.name);
    expect(names).not.toContain("plan");
    expect(names).not.toContain("apply_plan");
    const messages = (bodies[0]?.messages ?? []) as Array<{ role?: string; content?: unknown }>;
    expect(String(messages[0]?.content ?? "")).not.toContain("`plan` tool");
  } finally {
    await close();
  }
});
