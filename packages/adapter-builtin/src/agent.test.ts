import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, type AppSettings } from "@acpio/shared";
import { createBuiltinTransport, fillReasoningEcho, RULE_IDS, systemPrompt } from "./agent.js";
import { estimateTokens, isToolImagesNote, promptView, TOOL_IMAGES_NOTE } from "./loop.js";
import { isValidSessionId, loadBuiltinSession, saveBuiltinSession } from "./store.js";

const created: string[] = [];
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "acpio-builtin-"));
  created.push(dir);
  return dir;
}

interface InitResult {
  protocolVersion: number;
  agentCapabilities: { loadSession?: boolean };
  agentInfo: { name: string; title: string; version: string };
}

interface SessionResult {
  sessionId: string;
  configOptions: Array<{
    id: string;
    currentValue?: string;
    options?: Array<{ value: string; name: string }>;
  }>;
}

interface Harness {
  /** Request/reply over the line transport; rejects on an RPC error. */
  call<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>;
  /** Every frame the agent emitted, in order. */
  frames: Array<Record<string, unknown>>;
  close(): void;
  /** How many times the agent reported itself closed. */
  closes(): number;
}

function errorMessage(err: unknown): string {
  if (err && typeof err === "object" && "message" in err && typeof err.message === "string") {
    return err.message;
  }
  return String(err);
}

function boot(
  overrides: Partial<AppSettings> = {},
  stateDir = tempDir(),
  /** Answers the agent's own host calls (permissions, terminals, files). */
  answerHost?: (method: string, params: Record<string, unknown>) => unknown,
  /** Settings as of right now — a knob flipped between two turns. */
  settingsProvider?: () => Promise<AppSettings>,
  /** Diagnostics the host would write into the deep log. */
  diagnostics?: Array<{ kind: string; data?: Record<string, unknown> }>,
): Harness {
  const agent = createBuiltinTransport({
    settings: { ...DEFAULT_SETTINGS, ...overrides },
    cwd: stateDir,
    mode: "agent",
    stateDir,
    ...(settingsProvider ? { settingsProvider } : {}),
    ...(diagnostics ? { onDiagnostic: (event) => diagnostics.push(event) } : {}),
  });

  const frames: Array<Record<string, unknown>> = [];
  const pending = new Map<number, (frame: Record<string, unknown>) => void>();
  let nextId = 1;
  let closes = 0;
  agent.onClose(() => {
    closes += 1;
  });

  agent.onLine((line) => {
    const frame = JSON.parse(line) as Record<string, unknown>;
    frames.push(frame);
    if (typeof frame.id !== "number") return;
    // The agent's own host call: a request carries a method, a reply does not.
    // Both directions number their frames from 1, so the id cannot tell them
    // apart — the method can.
    if (typeof frame.method === "string") {
      if (answerHost) {
        agent.write(
          JSON.stringify({
            jsonrpc: "2.0",
            id: frame.id,
            result: answerHost(frame.method, (frame.params ?? {}) as Record<string, unknown>) ?? {},
          }),
        );
      }
      return;
    }
    const resolver = pending.get(frame.id);
    if (!resolver) return;
    pending.delete(frame.id);
    resolver(frame);
  });

  // Replies arrive on the agent's own async turns — await them, never a timer.
  const call = <T = unknown>(method: string, params: Record<string, unknown> = {}) =>
    new Promise<T>((resolve, reject) => {
      const id = nextId++;
      pending.set(id, (frame) => {
        if (frame.error) reject(new Error(errorMessage(frame.error)));
        else {
          // The caller picks T from the method it called; frames are plain JSON.
          const result = frame.result as T;
          resolve(result);
        }
      });
      agent.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    });

  return {
    call,
    frames,
    close: () => agent.close(),
    closes: () => closes,
  };
}

describe("system prompt rules", () => {
  const build = (
    superseded: string[],
    skillsSection = "",
    planTool = true,
    locale = "en",
    replyLanguage: "auto" | "ru" | "en" = "auto",
  ) =>
    systemPrompt(
      locale,
      replyLanguage,
      "/work",
      { servers: [] },
      skillsSection,
      new Set(superseded),
      false,
      false,
      planTool,
      "",
      "",
      "",
    );

  it("carries every rule when no active skill claims one", () => {
    const prompt = build([]);
    expect(prompt).toContain("Make the smallest change that fully solves the task.");
    expect(prompt).toContain("When a check fails, fix the code, never the check — unless the check itself is wrong,");
    expect(prompt).toContain("Read a file before changing it,");
  });

  it("speaks the ui language: the ru prompt carries the rules and headers in Russian", () => {
    const prompt = build([], "", true, "ru");
    expect(prompt).toContain("Ты — встроенный кодирующий агент");
    expect(prompt).toContain("Рабочая папка: /work");
    expect(prompt).toContain("Правила:");
    expect(prompt).toContain("Делай минимальное изменение, которое полностью решает задачу.");
    expect(prompt).toContain("Отвечай по-русски.");
    expect(prompt).not.toContain("Make the smallest change");
    // A rule an active skill words itself leaves the ru prompt too.
    expect(build(["smallest-change"], "", true, "ru")).not.toContain("Делай минимальное");
  });

  it("makes the setting, not the interface, decide the answer language", () => {
    // An English interface with the answer pinned to Russian — the reader's own
    // case: the prompt stays English, the one line that shapes the answer does not.
    expect(build([], "", true, "en", "ru")).toContain("Reply in Russian.");
    expect(build([], "", true, "ru", "en")).toContain("Отвечай по-английски.");
    // `auto` hands it back to the interface language.
    expect(build([], "", true, "en", "auto")).toContain("Reply in English.");
    expect(build([], "", true, "ru", "auto")).toContain("Отвечай по-русски.");
  });

  it("drops the rule an active skill words itself and keeps the rest", () => {
    const prompt = build(["smallest-change"]);
    expect(prompt).not.toContain("Make the smallest change that fully solves the task.");
    expect(prompt).toContain("Read a file before changing it,");
    expect(prompt).toContain("When a check fails, fix the code, never the check — unless the check itself is wrong,");
  });

  it("is untouched by an id no rule carries", () => {
    expect(build(["no-such-rule"])).toBe(build([]));
  });

  it("keeps the plan rule only while the plan tool is offered", () => {
    // The plan is a file and two stages: the rule says where it lives and that
    // the reader's pace outranks it.
    expect(build([])).toContain(".acpio/plan.md");
    expect(build([])).toContain("`apply_plan`");
    expect(build([])).toContain("The reader sets the pace");
    expect(build([], "", false)).not.toContain("`plan` tool");
    expect(build([], "", false)).not.toContain("`apply_plan`");
    // The other laws stay: the switch takes the tool, not the rules.
    expect(build([], "", false)).toContain("Make the smallest change that fully solves the task.");
  });

  it("asks for a plan on a trigger, not for every task of more than one step", () => {
    const prompt = build([]);
    expect(prompt).toContain("A plan is made in three cases only");
    expect(prompt).toContain("the user asks for one");
    expect(prompt).toContain("`/plan <task>`");
    expect(prompt).toContain("genuinely large");
    expect(prompt).toContain("five or ten files");
    expect(prompt).toContain("publish no plan");
    expect(build([], "", true, "ru")).toContain("пять-десять файлов");
  });

  it("names rules a skill's `supersedes` may refer to", () => {
    expect(RULE_IDS).toContain("smallest-change");
    expect(new Set(RULE_IDS).size).toBe(RULE_IDS.length);
  });
});

describe("BuiltinAgent ACP surface", () => {
  it("initialize reports the agent and session restore capability", async () => {
    const { call } = boot();
    const res = await call<InitResult>("initialize", { protocolVersion: 1 });
    expect(res.protocolVersion).toBe(1);
    expect(res.agentCapabilities.loadSession).toBe(true);
    expect(res.agentInfo.name).toBe("acpio-builtin");
  });

  it("session/new mints an id and lists the configured models", async () => {
    const { call } = boot({
      builtinProviders: [
        {
          id: "p1",
          name: "Test",
          url: "http://127.0.0.1:1/v1",
          apiKey: "",
          models: [{ id: "m1", label: "Model One", contextWindow: 8_000 }],
        },
      ],
    });
    const res = await call<SessionResult>("session/new", { cwd: "/w" });
    expect(res.sessionId).toBeTruthy();
    const model = res.configOptions.find((o) => o.id === "model");
    expect(model?.options).toEqual([
      { value: "p1::m1", name: "Model One", provider: "Test" },
    ]);
  });

  it("normalizes a bare legacy model id when the harness applies it", async () => {
    const { call } = boot({
      builtinProviders: [
        {
          id: "p1",
          name: "Test",
          url: "http://127.0.0.1:1/v1",
          apiKey: "",
          models: [{ id: "m1", label: "Model One", contextWindow: 8_000 }],
        },
      ],
    });
    await call("session/new", { cwd: "/w" });
    const res = await call<{ configOptions: Array<{ id: string; currentValue?: string }> }>(
      "session/set_config_option",
      { configId: "model", value: "m1" },
    );
    expect(res.configOptions.find((o) => o.id === "model")?.currentValue).toBe("p1::m1");
  });

  it("turns down a model value no provider serves", async () => {
    const { call } = boot({
      builtinProviders: [
        {
          id: "p1",
          name: "Test",
          url: "http://127.0.0.1:1/v1",
          apiKey: "",
          models: [{ id: "m1", label: "Model One", contextWindow: 8_000 }],
        },
      ],
    });
    await call("session/new", { cwd: "/w" });
    await expect(
      call("session/set_config_option", { configId: "model", value: "p1::ghost" }),
    ).rejects.toThrow(/не найдена/);
  });

  // The settings are frozen with the chat; the text they are written into is
  // not — it is rendered by code, so a build that rewords one tool description
  // rewrites the head of every open chat and the provider bills each of them
  // whole (chats 46523284 and 709ea934: 151 104 and 59 614 input tokens at 0 %,
  // paid on the first request after a restart). The bytes a chat has sent are
  // the bytes it sends, whatever this build renders.
  it("sends the head a chat already sent, not the one this build renders", async () => {
    const bodies: Array<Record<string, any>> = [];
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        bodies.push(JSON.parse(body) as Record<string, any>);
        res.setHeader("content-type", "text/event-stream");
        const chunk = (payload: Record<string, unknown>) => `data: ${JSON.stringify(payload)}\n\n`;
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [
              { index: 0, delta: { role: "assistant", content: "готово" }, finish_reason: null },
            ],
          }),
        );
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
        );
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("stub did not bind a port");
    const dir = tempDir();
    const sentTools = [
      { type: "function", function: { name: "apply_plan", description: "Closed, not refused" } },
    ];
    saveBuiltinSession(dir, "sent-1", {
      version: 1,
      cwd: "/w",
      modelId: "p1::m1",
      messages: [{ role: "user", content: "привет" }],
      promptSent: { system: "голова, которую чат уже отправил", tools: sentTools },
    });
    try {
      const { call } = boot(
        {
          builtinProviders: [
            {
              id: "p1",
              name: "Stub",
              url: `http://127.0.0.1:${address.port}/v1`,
              apiKey: "",
              models: [{ id: "m1", label: "M1", contextWindow: 64_000 }],
            },
          ],
        },
        dir,
      );
      await call("session/load", { sessionId: "sent-1", cwd: "/w" });
      await call("session/prompt", { prompt: [{ type: "text", text: "дальше" }] });
      expect(bodies).toHaveLength(1);
      expect(bodies[0].messages[0]).toMatchObject({
        role: "system",
        content: "голова, которую чат уже отправил",
      });
      expect(bodies[0].tools).toEqual(sentTools);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("normalizes a bare model id restored from a pre-provider conversation", async () => {
    const dir = tempDir();
    saveBuiltinSession(dir, "old-1", {
      version: 1,
      cwd: "/w",
      modelId: "m1",
      messages: [],
    });
    const { call } = boot(
      {
        builtinProviders: [
          {
            id: "p1",
            name: "Test",
            url: "http://127.0.0.1:1/v1",
            apiKey: "",
            models: [{ id: "m1", label: "Model One", contextWindow: 8_000 }],
          },
        ],
      },
      dir,
    );
    const res = await call<SessionResult>("session/load", { sessionId: "old-1", cwd: "/w" });
    const model = res.configOptions.find((o) => o.id === "model");
    expect(model?.currentValue).toBe("p1::m1");
  });

  it("session/load keeps the id the harness asks for", async () => {
    const { call } = boot();
    const res = await call<SessionResult>("session/load", { sessionId: "abc-123", cwd: "/w" });
    expect(res.sessionId).toBe("abc-123");
  });

  // A restore that comes back empty looks exactly like a new chat in every
  // artifact the host has: the wire log shows a short request, the chat shows
  // its own transcript. Chat 8294560b resumed by `load` and sent "system + one
  // note" while its history sat intact on disk, and the empty agent lived on
  // beside the real one — this record is what separates those two cases.
  it("session/load reports how much stored history it restored", async () => {
    const dir = tempDir();
    saveBuiltinSession(dir, "load-1", {
      version: 1,
      cwd: "/w",
      modelId: "",
      messages: [
        { role: "user", content: "первый" },
        { role: "assistant", content: "ответ" },
      ],
    });
    const diagnostics: Array<{ kind: string; data?: Record<string, unknown> }> = [];
    const { call } = boot({}, dir, undefined, undefined, diagnostics);
    await call("session/load", { sessionId: "load-1", cwd: "/w" });
    const load = diagnostics.find((d) => d.kind === "session-load");
    expect(load?.data).toMatchObject({
      agentSessionId: "load-1",
      filePresent: true,
      stored: 2,
      messages: 2,
    });
  });

  it.each([
    ["no file", () => "missing", false],
    ["a file that will not parse", () => "{ not json", true],
  ])("session/load says why an empty restore came back empty: %s", async (_label, body, filePresent) => {
    const dir = tempDir();
    const payload = (body as () => string)();
    if (payload !== "missing") writeFileSync(join(dir, "lost-1.json"), payload, "utf8");
    const diagnostics: Array<{ kind: string; data?: Record<string, unknown> }> = [];
    const { call } = boot({}, dir, undefined, undefined, diagnostics);
    await call("session/load", { sessionId: "lost-1", cwd: "/w" });
    expect(diagnostics.find((d) => d.kind === "session-load")?.data).toMatchObject({
      stored: 0,
      messages: 0,
      filePresent,
    });
  });

  it("session/load refuses an id that is not a plain token", async () => {
    const { call } = boot();
    await expect(call("session/load", { sessionId: "../../escape", cwd: "/w" })).rejects.toThrow(
      /Некорректный id сессии/,
    );
  });

  it("rejects methods it does not implement", async () => {
    const { call } = boot();
    await expect(call("session/nope")).rejects.toThrow(/Unsupported method/);
  });

  it("turns down prompts before a session exists", async () => {
    const { call } = boot();
    await expect(
      call("session/prompt", { prompt: [{ type: "text", text: "hi" }] }),
    ).rejects.toThrow(/session\/new/);
  });

  it("fails fast when the endpoint is not configured", async () => {
    const { call } = boot();
    await call("session/new", {});
    await expect(
      call("session/prompt", { prompt: [{ type: "text", text: "hi" }] }),
    ).rejects.toThrow(/Не задан адрес/);
  });

  it("accepts session/set_mode for its own modes", async () => {
    const { call } = boot();
    await call("session/set_mode", { sessionId: "s", modeId: "plan" });
    await expect(call("session/set_mode", { sessionId: "s", modeId: "nope" })).resolves.toEqual({});
  });

  it("reports close exactly once", () => {
    const agent = boot();
    agent.close();
    agent.close();
    expect(agent.closes()).toBe(1);
    expect(agent.frames).toEqual([]);
  });
});

describe("builtin provider routing", () => {
  /** One recorded request against a stub OpenAI-compatible endpoint. */
  type Hit = { auth: string; model: string; sessionHeader: string };

  /** Minimal `/chat/completions` stub that streams one assistant sentence. */
  async function startStub(): Promise<{
    url: string;
    hits: Hit[];
    /** Raw request bodies, for the wire parameters the agent chose itself. */
    bodies: Array<Record<string, unknown>>;
    userContents: unknown[];
    close(): Promise<void>;
  }> {
    const hits: Hit[] = [];
    const bodies: Array<Record<string, unknown>> = [];
    const userContents: unknown[] = [];
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        const parsed: unknown = JSON.parse(body);
        const model =
          parsed && typeof parsed === "object" && "model" in parsed ? parsed.model : "";
        if (parsed && typeof parsed === "object") {
          bodies.push(parsed as Record<string, unknown>);
        }
        hits.push({
          auth: String(req.headers.authorization ?? ""),
          model: String(model ?? ""),
          sessionHeader: String(req.headers["x-opencode-session"] ?? ""),
        });
        const rawMessages =
          parsed && typeof parsed === "object" && "messages" in parsed ? parsed.messages : undefined;
        const messages = Array.isArray(rawMessages) ? rawMessages : [];
        const user = messages.find((m) => m?.role === "user");
        if (user) userContents.push(user.content);
        res.setHeader("content-type", "text/event-stream");
        const chunk = (payload: Record<string, unknown>) => `data: ${JSON.stringify(payload)}\n\n`;
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [
              { index: 0, delta: { role: "assistant", content: "ok" }, finish_reason: null },
            ],
          }),
        );
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
        );
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("stub did not bind a port");
    return {
      url: `http://127.0.0.1:${address.port}/v1`,
      hits,
      bodies,
      userContents,
      close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    };
  }

  it("carries the repository's own rules in the system prompt while the setting lists them", async () => {
    const stub = await startStub();
    const dir = tempDir();
    writeFileSync(join(dir, "AGENTS.md"), "Tabs, not spaces.");
    mkdirSync(join(dir, ".cursor", "rules"), { recursive: true });
    writeFileSync(
      join(dir, ".cursor", "rules", "ui.mdc"),
      "---\ndescription: UI conventions\nglobs: src/ui/**\n---\nUse tokens.",
    );
    const provider = {
      id: "p1",
      name: "P",
      url: stub.url,
      apiKey: "sk",
      models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
    };
    // The system message the provider saw on the last request.
    const system = () =>
      String(
        ((stub.bodies.at(-1)?.messages ?? []) as Array<Record<string, unknown>>)[0]?.content,
      );
    try {
      const on = boot({ builtinProviders: [provider] }, dir);
      await on.call("session/new", { cwd: dir });
      await on.call("session/set_config_option", { configId: "model", value: "p1::m1" });
      await on.call("session/prompt", { prompt: [{ type: "text", text: "hi" }] });
      expect(system()).toContain("--- AGENTS.md ---\nTabs, not spaces.");
      // A glob-gated rule is named, not pasted.
      expect(system()).toContain("- `.cursor/rules/ui.mdc` — UI conventions (globs: src/ui/**)");
      expect(system()).not.toContain("Use tokens.");

      // An empty list is the off switch, without a restart.
      const off = boot({ builtinProviders: [provider], builtinProjectRules: [] }, dir);
      await off.call("session/new", { cwd: dir });
      await off.call("session/set_config_option", { configId: "model", value: "p1::m1" });
      await off.call("session/prompt", { prompt: [{ type: "text", text: "hi" }] });
      expect(system()).not.toContain("Project rules");
    } finally {
      await stub.close();
    }
  });

  // `/ask` is the question skill, and its frontmatter says `read-only: true`:
  // the turn answers in the chat, and the tools that write refuse it. What it
  // must not do is move the head — the system prompt and the declarations are
  // the prefix the provider's cache answers, so a mode that rewrote them for
  // one turn charged the whole history twice per question (chat 13923ef4: 891
  // messages, `systemChanged` and `toolsChanged` on the way in and on the way
  // out). The limit rides in the turn's own message instead.
  it("keeps the head across a read-only turn and states the limit in its message", async () => {
    const stub = await startStub();
    const dir = tempDir();
    const provider = {
      id: "p1",
      name: "P",
      url: stub.url,
      apiKey: "sk",
      models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
    };
    const body = () => stub.bodies.at(-1) as Record<string, unknown>;
    const toolNames = () =>
      ((body().tools ?? []) as Array<{ function?: { name?: string } }>).map(
        (t) => t.function?.name ?? "",
      );
    /** The bytes ahead of every message: what a provider's cache matches. */
    const head = () =>
      JSON.stringify({
        system: (body().messages as Array<Record<string, unknown>>)[0]?.content,
        tools: body().tools,
      });
    const lastUser = () => {
      const last = (body().messages as Array<Record<string, unknown>>).at(-1);
      const content = last?.content;
      return Array.isArray(content)
        ? content.map((part) => String((part as { text?: unknown }).text ?? "")).join("")
        : String(content ?? "");
    };
    try {
      const harness = boot({ builtinProviders: [provider] }, dir);
      await harness.call("session/new", { cwd: dir });
      await harness.call("session/set_config_option", { configId: "model", value: "p1::m1" });
      await harness.call("session/prompt", { prompt: [{ type: "text", text: "привет" }] });
      const cached = head();
      expect(toolNames()).toContain("write");

      await harness.call("session/prompt", {
        prompt: [{ type: "text", text: "/ask где лежит разбор промпта" }],
      });
      // The very bytes the previous request sent.
      expect(head()).toBe(cached);
      // Reading a test run and the history is still the work of a question.
      expect(toolNames()).toContain("bash");
      expect(lastUser()).toContain("This turn only reads");

      // And the way back is free too.
      await harness.call("session/prompt", { prompt: [{ type: "text", text: "поправь" }] });
      expect(head()).toBe(cached);
      expect(lastUser()).not.toContain("This turn only reads");
    } finally {
      await stub.close();
    }
  });

  it("appends the rule of a touched file behind the head instead of rewriting it", async () => {
    const stub = await startStub();
    const dir = tempDir();
    mkdirSync(join(dir, ".cursor", "rules"), { recursive: true });
    writeFileSync(
      join(dir, ".cursor", "rules", "ui.mdc"),
      "---\ndescription: UI conventions\nglobs: web/plugins/**\n---\nUse tokens.",
    );
    // A stored turn that already read a file of the web/plugins area.
    saveBuiltinSession(dir, "rules-1", {
      version: 1,
      cwd: dir,
      modelId: "p1::m1",
      messages: [
        { role: "user", content: [{ type: "text", text: "look at the plugin" }] },
        {
          role: "assistant",
          content: [
            {
              type: "tool-call",
              toolCallId: "c1",
              toolName: "read",
              input: { path: "web/plugins/x.ts" },
            },
          ],
        },
        {
          role: "tool",
          content: [
            {
              type: "tool-result",
              toolCallId: "c1",
              toolName: "read",
              output: { type: "text", value: "export const x = 1;" },
            },
          ],
        },
      ],
    });
    try {
      const { call } = boot(
        {
          builtinProviders: [
            {
              id: "p1",
              name: "P",
              url: stub.url,
              apiKey: "sk",
              models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
            },
          ],
        },
        dir,
      );
      await call("session/load", { sessionId: "rules-1", cwd: dir });
      await call("session/prompt", { prompt: [{ type: "text", text: "hi" }] });
      const sent = (): Array<Record<string, unknown>> =>
        (stub.bodies.at(-1)?.messages ?? []) as Array<Record<string, unknown>>;
      const textOf = (message: Record<string, unknown>) =>
        Array.isArray(message.content)
          ? message.content.map((part: { text?: string }) => part.text ?? "").join("\n")
          : String(message.content ?? "");
      const head = String(sent()[0]?.content);
      // The head is what the first turn wrote: the rule stays a path there, even
      // though the conversation has since read a file its globs name.
      expect(head).toContain("- `.cursor/rules/ui.mdc` — UI conventions (globs: web/plugins/**)");
      expect(head).not.toContain("Use tokens.");
      // The rule arrives as a note behind everything already sent, right in
      // front of the reader's own turn — nothing above it moved.
      const noteAt = sent().findIndex((message) => textOf(message).includes("--- .cursor/rules/ui.mdc ---"));
      expect(noteAt).toBeGreaterThan(1);
      expect(sent()[noteAt].role).toBe("user");
      expect(textOf(sent()[noteAt])).toContain("--- .cursor/rules/ui.mdc ---\nUse tokens.");
      expect(noteAt).toBe(sent().length - 2);
      // A rule lands once: the next turn keeps the same head and adds no second
      // copy, so only the note itself was ever paid for.
      await call("session/prompt", { prompt: [{ type: "text", text: "again" }] });
      expect(String(sent()[0]?.content)).toBe(head);
      expect(sent().filter((message) => textOf(message).includes("--- .cursor/rules/ui.mdc ---"))).toHaveLength(
        1,
      );
    } finally {
      await stub.close();
    }
  });

  it("sends each turn to the endpoint that owns the selected model", async () => {
    const one = await startStub();
    const two = await startStub();
    try {
      const { call } = boot({
        builtinProviders: [
          {
            id: "p1",
            name: "First",
            url: one.url,
            apiKey: "sk-one",
            models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
          },
          {
            id: "p2",
            name: "Second",
            url: two.url,
            apiKey: "sk-two",
            models: [{ id: "m2", label: "M2", contextWindow: 8_000 }],
          },
        ],
      });
      await call("session/new", { cwd: "/w" });
      await call("session/set_config_option", { configId: "model", value: "p2::m2" });
      const res = await call<{ stopReason: string }>("session/prompt", {
        prompt: [{ type: "text", text: "hi" }],
      });
      expect(res.stopReason).toBe("end_turn");
      expect(one.hits).toEqual([]);
      expect(two.hits).toEqual([{ auth: "Bearer sk-two", model: "m2", sessionHeader: "" }]);
    } finally {
      await one.close();
      await two.close();
    }
  });

  it("sends the configured output ceiling — and none when the setting says 0", async () => {
    const stub = await startStub();
    const provider = {
      id: "p1",
      name: "Test",
      url: stub.url,
      apiKey: "",
      models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
    };
    const ask = async (settings: Partial<AppSettings>) => {
      const { call } = boot({ builtinProviders: [provider], ...settings });
      await call("session/new", { cwd: "/w" });
      await call("session/prompt", { prompt: [{ type: "text", text: "hi" }] });
      return stub.bodies.at(-1) ?? {};
    };
    try {
      expect((await ask({ builtinMaxOutputTokens: 9_999 })).max_tokens).toBe(9_999);
      // 0 = "no ceiling": the key must not go out at all.
      expect("max_tokens" in (await ask({ builtinMaxOutputTokens: 0 }))).toBe(false);
      // Unset (an older stored payload) falls back to the documented default.
      expect((await ask({})).max_tokens).toBe(16_384);
    } finally {
      await stub.close();
    }
  });

  it("resolves {{sessionId}} in the provider's extra headers to the session id", async () => {
    const stub = await startStub();
    try {
      const { call } = boot({
        builtinProviders: [
          {
            id: "p1",
            name: "OpenCode",
            url: stub.url,
            apiKey: "",
            models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
            headers: [
              { name: "x-opencode-session", value: "{{sessionId}}" },
              { name: "x-static", value: "fixed" },
            ],
          },
        ],
      });
      const { sessionId } = await call<SessionResult>("session/new", { cwd: "/w" });
      await call("session/prompt", { prompt: [{ type: "text", text: "hi" }] });
      expect(stub.hits).toEqual([
        { auth: "", model: "m1", sessionHeader: sessionId },
      ]);
    } finally {
      await stub.close();
    }
  });

  it("appends the user's extra instructions to the system prompt", async () => {
    const stub = await startStub();
    try {
      const { call } = boot({
        builtinProviders: [
          {
            id: "p1",
            name: "Test",
            url: stub.url,
            apiKey: "",
            models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
          },
        ],
        builtinExtraInstructions: "Think briefly, then answer.",
      });
      await call("session/new", { cwd: "/w" });
      await call("session/prompt", { prompt: [{ type: "text", text: "hi" }] });
      const messages = stub.bodies.at(-1)?.messages as Array<Record<string, unknown>>;
      expect(messages[0]?.role).toBe("system");
      expect(String(messages[0]?.content)).toContain("Think briefly, then answer.");
    } finally {
      await stub.close();
    }
  });

  it("merges the provider's extra request body into every call", async () => {
    const stub = await startStub();
    try {
      const { call } = boot({
        builtinProviders: [
          {
            id: "p1",
            name: "MiMo",
            url: stub.url,
            apiKey: "",
            models: [{ id: "mimo-v2.6-flash", label: "MiMo", contextWindow: 8_000 }],
            // The knob the OpenAI-compatible schema has no field for.
            body: '{"thinking":{"type":"disabled"}}',
          },
        ],
      });
      await call("session/new", { cwd: "/w" });
      await call("session/prompt", { prompt: [{ type: "text", text: "hi" }] });
      expect(stub.bodies.at(-1)?.thinking).toEqual({ type: "disabled" });
      // The built body is left intact around the merge.
      expect(stub.bodies.at(-1)?.stream).toBe(true);
    } finally {
      await stub.close();
    }
  });

  it("offers High/Default/Low/Extra low per model and keeps the wire switch on /thinking", async () => {
    const stub = await startStub();
    const dir = tempDir();
    try {
      const { call, frames } = boot(
        {
          builtinProviders: [
            {
              id: "p1",
              name: "MiMo",
              url: stub.url,
              apiKey: "",
              models: [{ id: "mimo-v2.6-flash", label: "MiMo", contextWindow: 8_000 }],
            },
          ],
        },
        dir,
      );
      const session = await call<SessionResult>("session/new", { cwd: "/w" });
      const thinking = session.configOptions.find((o) => o.id === "prompt_style");
      // The ⋯ menu shapes the prompt only — Off is not a mode any more.
      expect(thinking?.options?.map((o) => o.value)).toEqual(["high", "default", "low", "extra-low"]);
      // The wire knob is a second, independent param: this model declares no
      // levels, so it offers the default and Off and nothing else.
      const effort = session.configOptions.find((o) => o.id === "effort");
      expect(effort?.options?.map((o) => o.value)).toEqual(["default", "off"]);
      expect(effort?.currentValue).toBe("default");

      // The wire switch is a chat command, and the slash menu announces it.
      const commands = frames
        .map((f) => (f.params as { update?: Record<string, unknown> } | undefined)?.update)
        .find((u) => u?.sessionUpdate === "available_commands_update");
      expect((commands?.commands as Array<{ name: string }>).map((c) => c.name)).toContain(
        "thinking",
      );

      const systemOf = () =>
        String(
          (stub.bodies.at(-1)?.messages as Array<Record<string, unknown>> | undefined)?.[0]
            ?.content ?? "",
        );
      // Default: a plain request, nothing reasoning-related on the wire.
      await call("session/prompt", { prompt: [{ type: "text", text: "hi" }] });
      expect(stub.bodies.at(-1)?.thinking).toBeUndefined();
      const plain = systemOf();
      expect(plain).not.toContain("private reasoning budget is 150 words");

      // The mode's rider is the last block of the system prompt — last, but still
      // inside `messages[0]`, so a pick mid-chat may not rewrite it: everything
      // behind it would be billed again. The pick arrives with the next chat, and
      // the wire stays plain in this one.
      const riders: Array<[string, string]> = [
        ["low", "private reasoning budget is 150 words"],
        ["extra-low", "capped at 3 sentences per step"],
        ["high", "the case that will part a working change from a broken one"],
      ];
      for (const [value, marker] of riders) {
        // A chat's first turn is written from the mode the picker shows…
        await call("session/set_config_option", { configId: "prompt_style", value });
        await call("session/new", { cwd: "/w" });
        await call("session/prompt", { prompt: [{ type: "text", text: "hi" }] });
        expect(stub.bodies.at(-1)?.thinking).toBeUndefined();
        expect(systemOf()).toContain(marker);
        for (const [other, otherMarker] of riders) {
          if (other === value) continue;
          expect(systemOf()).not.toContain(otherMarker);
        }
        // …and a pick after it does not rewrite the head, whatever it names.
        const frozen = systemOf();
        await call("session/set_config_option", { configId: "thinking", value: "default" });
        await call("session/prompt", { prompt: [{ type: "text", text: "hi" }] });
        expect(systemOf()).toBe(frozen);
      }
      // Back to default: the prompt is clean of budget rules again.
      // The old id still means the same mode: a client built before the split.
      await call("session/set_config_option", { configId: "thinking", value: "default" });
      const last = await call<SessionResult>("session/new", { cwd: "/w" });
      await call("session/prompt", { prompt: [{ type: "text", text: "hi" }] });
      expect(systemOf()).not.toContain("capped at 3 sentences per step");

      // /thinking off flips the wire switch without calling the model.
      const before = stub.bodies.length;
      const res = await call<{ stopReason: string }>("session/prompt", {
        prompt: [{ type: "text", text: "/thinking off" }],
      });
      expect(res.stopReason).toBe("end_turn");
      expect(stub.bodies.length).toBe(before);
      await call("session/prompt", { prompt: [{ type: "text", text: "hi" }] });
      expect(stub.bodies.at(-1)?.thinking).toEqual({ type: "disabled" });
      // A command is not a turn: it never enters the history the model reads.
      expect(JSON.stringify(stub.bodies.at(-1)?.messages)).not.toContain("/thinking");
      // And it outlives the process.
      expect(loadBuiltinSession(dir, last.sessionId)?.thinkingOff).toBe(true);

      // Bare /thinking toggles it back on.
      await call("session/prompt", { prompt: [{ type: "text", text: "/thinking" }] });
      await call("session/prompt", { prompt: [{ type: "text", text: "hi" }] });
      expect(stub.bodies.at(-1)?.thinking).toBeUndefined();
    } finally {
      await stub.close();
    }
  });

  it("sends the model's own effort levels as reasoning_effort, and Off kills the pass", async () => {
    const stub = await startStub();
    const dir = tempDir();
    try {
      const { call } = boot(
        {
          builtinProviders: [
            {
              id: "p1",
              name: "DS",
              url: stub.url,
              apiKey: "",
              models: [
                {
                  id: "deepseek-v4.1-flash",
                  label: "DS",
                  contextWindow: 1_000_000,
                  efforts: ["low", "high", "max"],
                },
              ],
            },
          ],
        },
        dir,
      );
      const session = await call<SessionResult>("session/new", { cwd: "/w" });
      const effort = session.configOptions.find((o) => o.id === "effort");
      // The model's levels in registry order, the default first, Off last.
      expect(effort?.options?.map((o) => o.value)).toEqual(["default", "low", "high", "max", "off"]);

      await call("session/set_config_option", { configId: "effort", value: "max" });
      await call("session/prompt", { prompt: [{ type: "text", text: "hi" }] });
      expect(stub.bodies.at(-1)?.reasoning_effort).toBe("max");
      // The prompt-side knob is untouched by the wire one.
      expect(stub.bodies.at(-1)?.thinking).toBeUndefined();

      await call("session/set_config_option", { configId: "effort", value: "off" });
      await call("session/prompt", { prompt: [{ type: "text", text: "hi" }] });
      // Both shapes at once: the level-aware endpoints read `none`, the rest
      // read the common `thinking` switch.
      expect(stub.bodies.at(-1)?.reasoning_effort).toBe("none");
      expect(stub.bodies.at(-1)?.thinking).toEqual({ type: "disabled" });
      // Off is the same wire state `/thinking off` sets, and it survives a restart.
      expect(loadBuiltinSession(dir, session.sessionId)?.effort).toBe("off");
      expect(loadBuiltinSession(dir, session.sessionId)?.thinkingOff).toBe(true);

      await call("session/set_config_option", { configId: "effort", value: "default" });
      await call("session/prompt", { prompt: [{ type: "text", text: "hi" }] });
      expect(stub.bodies.at(-1)?.reasoning_effort).toBeUndefined();
      expect(stub.bodies.at(-1)?.thinking).toBeUndefined();

      // A level this model does not declare never reaches the wire.
      const refused = await call<{ configOptions: SessionResult["configOptions"] }>(
        "session/set_config_option",
        { configId: "effort", value: "xhigh" },
      );
      expect(refused.configOptions.find((o) => o.id === "effort")?.currentValue).toBe("default");
    } finally {
      await stub.close();
    }
  });

  it("keeps the two knobs independent across every combination", async () => {
    const stub = await startStub();
    const dir = tempDir();
    const systemOf = () =>
      String(
        (stub.bodies.at(-1)?.messages as Array<Record<string, unknown>> | undefined)?.[0]?.content ??
          "",
      );
    try {
      const { call } = boot(
        {
          builtinProviders: [
            {
              id: "p1",
              name: "DS",
              url: stub.url,
              apiKey: "",
              models: [
                {
                  id: "deepseek-v4.1-flash",
                  label: "DS",
                  contextWindow: 1_000_000,
                  efforts: ["low", "high", "max"],
                },
              ],
            },
          ],
        },
        dir,
      );
      await call("session/new", { cwd: "/w" });

      // The prompt rider each style adds (null = the prompt stays clean).
      const styles: Array<[string, string | null]> = [
        ["default", null],
        ["high", "the case that will part a working change from a broken one"],
        ["low", "private reasoning budget is 150 words"],
        ["extra-low", "capped at 3 sentences per step"],
      ];
      // The wire field each level sends (undefined = the field is left out).
      const levels: Array<[string, unknown]> = [
        ["default", undefined],
        ["low", "low"],
        ["high", "high"],
        ["max", "max"],
        ["off", "none"],
      ];

      for (const [style, marker] of styles) {
        // The mode is frozen with a chat's first turn (its rider sits inside
        // `messages[0]`), so each style gets its own chat while the wire level is
        // flipped inside it — the two knobs stay independent either way.
        await call("session/set_config_option", { configId: "prompt_style", value: style });
        await call("session/new", { cwd: "/w" });
        for (const [level, wire] of levels) {
          await call("session/set_config_option", { configId: "effort", value: level });
          await call("session/prompt", { prompt: [{ type: "text", text: "hi" }] });
          const combo = `${style}/${level}`;
          const body = stub.bodies.at(-1) ?? {};
          expect(body.reasoning_effort, combo).toBe(wire);
          // Off is the only level that also flips the common `thinking` switch.
          expect(body.thinking, combo).toEqual(level === "off" ? { type: "disabled" } : undefined);
          const system = systemOf();
          if (marker) expect(system, combo).toContain(marker);
          // Neither knob writes the other: exactly one rider is in the prompt,
          // and the wire level never appears there.
          for (const [other, otherMarker] of styles) {
            if (other === style || !otherMarker) continue;
            expect(system, combo).not.toContain(otherMarker);
          }
          if (level !== "default") expect(system, combo).not.toContain(`reasoning_effort`);
        }
      }
    } finally {
      await stub.close();
    }
  });

  it("restores the /thinking wire switch from the stored session", async () => {
    const stub = await startStub();
    const dir = tempDir();
    saveBuiltinSession(dir, "wire-1", {
      version: 1,
      cwd: "/w",
      modelId: "p1::m1",
      messages: [],
      thinkingOff: true,
    });
    try {
      const { call } = boot(
        {
          builtinProviders: [
            {
              id: "p1",
              name: "MiMo",
              url: stub.url,
              apiKey: "",
              models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
            },
          ],
        },
        dir,
      );
      await call("session/load", { sessionId: "wire-1", cwd: "/w" });
      await call("session/prompt", { prompt: [{ type: "text", text: "hi" }] });
      expect(stub.bodies.at(-1)?.thinking).toEqual({ type: "disabled" });
    } finally {
      await stub.close();
    }
  });

  // An edit used to cost the chat its whole history: the harness cut its own
  // rows and booted a fresh session, and a slash prompt had no "earlier
  // conversation" note either (it would have broken the `/name` match). Chat
  // 655f80a6 re-ran `/grill-me` that way and the model answered "назовите
  // предмет" about a design it had just summarised in 36 messages.
  it("loads a session with the history cut at the turn an edit rewrites", async () => {
    const stub = await startStub();
    const dir = tempDir();
    const first = "11111111-1111-4111-8111-111111111111";
    const edited = "22222222-2222-4222-8222-222222222222";
    saveBuiltinSession(dir, "rewind-1", {
      version: 1,
      cwd: "/w",
      modelId: "p1::m1",
      messages: [
        { role: "user", content: "первый вопрос" },
        { role: "assistant", content: "первый ответ" },
        { role: "user", content: "переписанный ход" },
        { role: "assistant", content: "ответ, который перепишут" },
      ],
      turns: { [first]: 0, [edited]: 2 },
    });
    try {
      const { call } = boot(
        {
          builtinProviders: [
            {
              id: "p1",
              name: "Test",
              url: stub.url,
              apiKey: "",
              models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
            },
          ],
        },
        dir,
      );
      await call("session/load", {
        sessionId: "rewind-1",
        cwd: "/w",
        _meta: { rewindTo: edited },
      });
      await call("session/prompt", {
        prompt: [{ type: "text", text: "продолжим" }],
        _meta: { messageId: edited },
      });
      const sent = JSON.stringify(stub.bodies.at(-1)?.messages ?? []);
      // What the edit kept is the point of the whole thing: the agent answers
      // with the chat's history instead of a bare prompt.
      expect(sent).toContain("первый вопрос");
      expect(sent).toContain("первый ответ");
      // What it dropped is the answer being replaced — keeping it would carry
      // the model on from a message the chat no longer shows.
      expect(sent).not.toContain("ответ, который перепишут");
      // The edited turn took the same point again, so editing it twice cuts in
      // the same place.
      expect(loadBuiltinSession(dir, "rewind-1")?.turns?.[edited]).toBe(2);
    } finally {
      await stub.close();
    }
  });

  it("opens a session empty when the rewind point is not in the stored history", async () => {
    const stub = await startStub();
    const dir = tempDir();
    const unknown = "33333333-3333-4333-8333-333333333333";
    saveBuiltinSession(dir, "rewind-2", {
      version: 1,
      cwd: "/w",
      modelId: "p1::m1",
      messages: [
        { role: "user", content: "старый вопрос" },
        { role: "assistant", content: "старый ответ" },
      ],
    });
    const diagnostics: Array<{ kind: string; data?: Record<string, unknown> }> = [];
    try {
      const { call } = boot(
        {
          builtinProviders: [
            {
              id: "p1",
              name: "Test",
              url: stub.url,
              apiKey: "",
              models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
            },
          ],
        },
        dir,
        undefined,
        undefined,
        diagnostics,
      );
      // A file older than the turn map has no point to cut at. Guessing is the
      // one thing it must not do: loading it whole hands back the answer the
      // edit replaced.
      await call("session/load", { sessionId: "rewind-2", cwd: "/w", _meta: { rewindTo: unknown } });
      await call("session/prompt", { prompt: [{ type: "text", text: "продолжим" }] });
      const messages = (stub.bodies.at(-1)?.messages ?? []) as Array<{ role?: string }>;
      expect(messages).toHaveLength(2);
      expect(JSON.stringify(messages)).not.toContain("старый ответ");
      expect(diagnostics.find((d) => d.kind === "session-load")?.data).toMatchObject({
        rewind: { requested: unknown, cut: null },
      });
    } finally {
      await stub.close();
    }
  });

  it("arms /thinking-limit, cuts a runaway thinker and carries the turn on", async () => {
    // The fuse: a step that only thinks past the cap is cut mid-stream, the
    // thinking it produced is sent back with the reminder (the provider
    // requires reasoning_content back anyway), and the turn still answers.
    let requests = 0;
    const bodies: Array<Record<string, unknown>> = [];
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        requests += 1;
        bodies.push(JSON.parse(body) as Record<string, unknown>);
        res.setHeader("content-type", "text/event-stream");
        const chunk = (payload: Record<string, unknown>) => `data: ${JSON.stringify(payload)}\n\n`;
        const delta = (d: Record<string, unknown>) =>
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: d, finish_reason: null }],
          });
        if (requests === 1) {
          // Runaway thinking: 10 × 100 chars = 1000 > the 500-char cap. The
          // client drops the connection mid-stream; the writes below land on
          // a dead socket and are ignored.
          for (let i = 0; i < 10; i += 1) {
            res.write(delta({ role: "assistant", reasoning_content: `${i}`.padEnd(100, ".") }));
          }
          res.end();
          return;
        }
        res.write(delta({ role: "assistant", content: "готово" }));
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
        );
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("stub did not bind a port");
    const dir = tempDir();
    try {
      const { call, frames } = boot(
        {
          builtinProviders: [
            {
              id: "p1",
              name: "Stub",
              url: `http://127.0.0.1:${address.port}/v1`,
              apiKey: "",
              models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
            },
          ],
        },
        dir,
      );
      const session = await call<{ sessionId: string }>("session/new", { cwd: "/w" });

      // The command is offered next to /thinking.
      const commands = frames
        .map((frame) => frame.params as { update?: Record<string, unknown> } | undefined)
        .map((params) => params?.update)
        .find((update) => update?.sessionUpdate === "available_commands_update");
      expect((commands?.commands as Array<{ name: string }>).map((c) => c.name)).toContain(
        "thinking-limit",
      );

      // Bare = report, off by default; on = the 3000-char default; 500 = ours.
      const chunkText = () =>
        frames
          .map((frame) => frame.params as { update?: Record<string, unknown> } | undefined)
          .map((params) => params?.update)
          .filter((update) => update?.sessionUpdate === "agent_message_chunk")
          .map((update) => String((update?.content as { text?: unknown })?.text ?? ""))
          .join("");
      await call("session/prompt", { prompt: [{ type: "text", text: "/thinking-limit" }] });
      expect(chunkText()).toContain("Fuse is off");
      await call("session/prompt", { prompt: [{ type: "text", text: "/thinking-limit 500" }] });

      // The runaway step: cut at the cap, the turn carries on and answers.
      const res = await call<{ stopReason: string }>("session/prompt", {
        prompt: [{ type: "text", text: "сделай" }],
      });
      expect(res.stopReason).toBe("end_turn");
      expect(requests).toBe(2);

      // The continuation request carries the cut thinking back...
      const continued = bodies[1].messages as Array<Record<string, unknown>>;
      const assistant = continued.find((m) => m.role === "assistant") as
        | { reasoning_content?: string }
        | undefined;
      expect(assistant?.reasoning_content ?? "").toContain("0....");
      // ...and the reminder, not the generic "continue".
      expect(JSON.stringify(continued.at(-1))).toContain("exceeded the 500-char limit");

      // The user sees the cut and the answer it freed.
      const text = frames
        .map((frame) => frame.params as { update?: Record<string, unknown> } | undefined)
        .map((params) => params?.update)
        .filter((update) => update?.sessionUpdate === "agent_message_chunk")
        .map((update) => String((update?.content as { text?: unknown })?.text ?? ""))
        .join("");
      const thoughts = frames
        .map((frame) => frame.params as { update?: Record<string, unknown> } | undefined)
        .map((params) => params?.update)
        .filter((update) => update?.sessionUpdate === "agent_thought_chunk")
        .map((update) => String((update?.content as { text?: unknown })?.text ?? ""))
        .join("");
      expect(thoughts).toContain("обрезаны по лимиту 500");
      expect(text).toContain("готово");
      expect(text).toContain("Fuse is on: a step's reasoning past 500");

      // The fuse outlives the process, like the wire switch.
      expect(loadBuiltinSession(dir, session.sessionId)?.thinkingLimit).toBe(500);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("arms the fuse from the global setting unless the chat overrides it", async () => {
    // The same runaway streamer, sized past the global 1200: this chat never
    // runs `/thinking-limit <n>`, so only the global setting can arm the fuse.
    let requests = 0;
    const bodies: Array<Record<string, unknown>> = [];
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        requests += 1;
        bodies.push(JSON.parse(body) as Record<string, unknown>);
        res.setHeader("content-type", "text/event-stream");
        const chunk = (payload: Record<string, unknown>) => `data: ${JSON.stringify(payload)}\n\n`;
        const delta = (d: Record<string, unknown>) =>
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: d, finish_reason: null }],
          });
        if (requests === 1) {
          // 20 × 100 chars = 2000 > the global 1200-char cap.
          for (let i = 0; i < 20; i += 1) {
            res.write(delta({ role: "assistant", reasoning_content: `${i}`.padEnd(100, ".") }));
          }
          res.end();
          return;
        }
        res.write(delta({ role: "assistant", content: "готово" }));
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
        );
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("stub did not bind a port");
    const dir = tempDir();
    try {
      const { call, frames } = boot(
        {
          builtinThinkingLimit: 1_200,
          builtinProviders: [
            {
              id: "p1",
              name: "Stub",
              url: `http://127.0.0.1:${address.port}/v1`,
              apiKey: "",
              models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
            },
          ],
        },
        dir,
      );
      const session = await call<{ sessionId: string }>("session/new", { cwd: "/w" });
      const chunks = () =>
        frames
          .map((frame) => frame.params as { update?: Record<string, unknown> } | undefined)
          .map((params) => params?.update)
          .filter((update) => update?.sessionUpdate === "agent_message_chunk")
          .map((update) => String((update?.content as { text?: unknown })?.text ?? ""))
          .join("");

      // Bare report: the global setting already arms this chat, no command run.
      await call("session/prompt", { prompt: [{ type: "text", text: "/thinking-limit" }] });
      expect(chunks()).toContain("Fuse is on: a step's reasoning past 1200");
      expect(chunks()).toContain("The cap comes from the global setting.");
      // Reporting must not pin a per-chat override.
      expect(loadBuiltinSession(dir, session.sessionId)?.thinkingLimit).toBeUndefined();

      // The turn's fuse: the runaway step is cut at the global cap and the
      // reminder quotes it, although this chat never set a limit.
      const res = await call<{ stopReason: string }>("session/prompt", {
        prompt: [{ type: "text", text: "сделай" }],
      });
      expect(res.stopReason).toBe("end_turn");
      expect(requests).toBe(2);
      const continued = bodies[1].messages as Array<Record<string, unknown>>;
      expect(JSON.stringify(continued.at(-1))).toContain("exceeded the 1200-char limit");
      expect(loadBuiltinSession(dir, session.sessionId)?.thinkingLimit).toBeUndefined();

      // Explicit off in the chat wins over the global setting...
      await call("session/prompt", { prompt: [{ type: "text", text: "/thinking-limit off" }] });
      expect(chunks()).toContain("Fuse is off");
      expect(chunks()).toContain("while the global setting is 1200 chars");
      expect(loadBuiltinSession(dir, session.sessionId)?.thinkingLimit).toBe(0);

      // ...and `on` hands control straight back to it.
      await call("session/prompt", { prompt: [{ type: "text", text: "/thinking-limit on" }] });
      expect(chunks()).toContain("Fuse is on: a step's reasoning past 1200");
      expect(loadBuiltinSession(dir, session.sessionId)?.thinkingLimit).toBeUndefined();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("reports the provider's rejection when an extra header is wrong", async () => {
    const server = createServer((req, res) => {
      void req;
      res.setHeader("content-type", "application/json");
      res.statusCode = 401;
      res.end(JSON.stringify({ error: { message: "unexpected x-opencode-session header" } }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("stub did not bind a port");
    try {
      const { call } = boot({
        // The rejection is the subject here, not the retry ladder — cap the
        // attempts so the report lands before the backoff runs its course.
        builtinTurnRetryAttempts: 1,
        builtinProviders: [
          {
            id: "p1",
            name: "OpenCode",
            url: `http://127.0.0.1:${address.port}/v1`,
            apiKey: "",
            models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
            headers: [{ name: "x-opencode-session", value: "wrong" }],
          },
        ],
      });
      await call("session/new", { cwd: "/w" });
      await expect(
        call("session/prompt", { prompt: [{ type: "text", text: "hi" }] }),
      ).rejects.toThrow(/HTTP 401.*unexpected x-opencode-session header/s);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("reports the endpoint's token split in usage_update", async () => {
    const stub = await startStub();
    try {
      const { call, frames } = boot({
        builtinProviders: [
          {
            id: "p1",
            name: "Local",
            url: stub.url,
            apiKey: "",
            models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
          },
        ],
      });
      await call("session/new", { cwd: "/w" });
      await call<{ stopReason: string }>("session/prompt", {
        prompt: [{ type: "text", text: "hi" }],
      });
      // The stub answers with usage 1 in / 1 out / 2 total.
      const usage = frames
        .map((frame) => frame.params as { update?: Record<string, unknown> } | undefined)
        .map((params) => params?.update)
        .find((update) => update?.sessionUpdate === "usage_update");
      expect(usage).toMatchObject({ used: 2, size: 8_000, inputTokens: 1, outputTokens: 1 });
    } finally {
      await stub.close();
    }
  });

  it("keeps the session's spend rows growing across steps, turns and a restart", async () => {
    // The panel's in/out/cached rows are the session's bill. They are stored as
    // the latest update, so a report scoped to whatever just happened — one
    // call, one turn, one pass — hands the reader a smaller number than the one
    // before it. This stub bills every model call differently, runs a two-step
    // turn and then a second one, and the session is reopened in between.
    const wire = { input: 0, output: 0, cached: 0 };
    const bills = [
      { input: 1_000, output: 10, cached: 800 },
      { input: 1_200, output: 20, cached: 900 },
      { input: 1_300, output: 5, cached: 1_000 },
      { input: 1_400, output: 7, cached: 1_100 },
    ];
    let requests = 0;
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        JSON.parse(body);
        const bill = bills[Math.min(requests, bills.length - 1)];
        requests += 1;
        wire.input += bill.input;
        wire.output += bill.output;
        wire.cached += bill.cached;
        res.setHeader("content-type", "text/event-stream");
        const chunk = (payload: Record<string, unknown>) => `data: ${JSON.stringify(payload)}\n\n`;
        const usage = {
          prompt_tokens: bill.input,
          completion_tokens: bill.output,
          total_tokens: bill.input + bill.output,
          prompt_tokens_details: { cached_tokens: bill.cached },
        };
        if (requests === 1) {
          // Step one asks for a tool, so the turn spans two billed calls.
          res.write(
            chunk({
              id: "c1",
              object: "chat.completion.chunk",
              created: 0,
              model: "stub",
              choices: [
                {
                  index: 0,
                  delta: {
                    role: "assistant",
                    tool_calls: [
                      {
                        index: 0,
                        id: "call-1",
                        type: "function",
                        function: { name: "bash", arguments: '{"command":"echo hi"}' },
                      },
                    ],
                  },
                  finish_reason: null,
                },
              ],
            }),
          );
          res.write(
            chunk({
              id: "c1",
              object: "chat.completion.chunk",
              created: 0,
              model: "stub",
              choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
              usage,
            }),
          );
          res.write("data: [DONE]\n\n");
          res.end();
          return;
        }
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [
              { index: 0, delta: { role: "assistant", content: "готово" }, finish_reason: null },
            ],
          }),
        );
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
            usage,
          }),
        );
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("stub did not bind a port");
    const dir = tempDir();
    const settings = {
      builtinProviders: [
        {
          id: "p1",
          name: "Local",
          url: `http://127.0.0.1:${address.port}/v1`,
          apiKey: "",
          models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
        },
      ],
    };
    const answerHost = (method: string): unknown => {
      if (method === "session/request_permission") {
        return { outcome: { outcome: "selected", optionId: "allow_once" } };
      }
      if (method === "terminal/create") return { terminalId: "t1" };
      if (method === "terminal/output") return { output: "hi\n" };
      return {};
    };
    /** Every spend row the agent put on the wire, in order. */
    const rows = (frames: Array<Record<string, unknown>>) =>
      frames
        .map((frame) => frame.params as { update?: Record<string, unknown> } | undefined)
        .map((params) => params?.update)
        .filter((update) => update?.sessionUpdate === "usage_update")
        .map((update) => ({
          input: Number(update?.inputTokens ?? 0),
          output: Number(update?.outputTokens ?? 0),
          cached: Number(update?.cachedInputTokens ?? 0),
        }));
    /** Rows never fall: each report may only add what it bills for the first time. */
    const expectGrowing = (all: Array<{ input: number; output: number; cached: number }>) => {
      for (let i = 1; i < all.length; i += 1) {
        for (const key of ["input", "output", "cached"] as const) {
          expect(`${key}[${i}]=${all[i][key]}`).toBe(
            `${key}[${i}]=${Math.max(all[i - 1][key], all[i][key])}`,
          );
        }
      }
    };
    try {
      const first = boot(settings, dir, answerHost);
      const session = await first.call<{ sessionId: string }>("session/new", { cwd: dir });
      // Turn one spans two model calls; turn two bills a third.
      await first.call("session/prompt", { prompt: [{ type: "text", text: "hi" }] });
      await first.call("session/prompt", { prompt: [{ type: "text", text: "again" }] });
      const beforeRestart = rows(first.frames);
      expect(beforeRestart.length).toBeGreaterThan(1);
      expectGrowing(beforeRestart);
      // The rows are the bill: as much as the endpoint charged, no more —
      // two calls of the first turn plus the second turn's own.
      expect(beforeRestart.at(-1)).toEqual({ input: 3_500, output: 35, cached: 2_700 });
      expect(wire.input).toBe(3_500);

      // Restart: a restored session resumes its totals instead of starting the
      // panel over from what the very next call happens to cost.
      const second = boot(settings, dir, answerHost);
      await second.call("session/load", { sessionId: session.sessionId, cwd: dir });
      await second.call("session/prompt", { prompt: [{ type: "text", text: "hi again" }] });
      const afterRestart = rows(second.frames);
      expectGrowing([...beforeRestart, ...afterRestart]);
      expect(afterRestart.at(-1)).toEqual({ input: 4_900, output: 42, cached: 3_800 });
      expect(wire).toEqual({ input: 4_900, output: 42, cached: 3_800 });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("counts a new session on the chat's own spend, not from zero", async () => {
    // The report: a chat's in/cached/out rows went backwards every time the
    // reader rewrote a message — an edit or a regenerate boots a fresh agent
    // session (`preferResume: false`), and its counter started at zero, so the
    // panel handed back money the chat had already paid (chat 74dadea4: 54.7M
    // input tokens in the wire logs, 3.8M on the panel). The harness therefore
    // hands the chat's totals over at boot, and a session only ever adds to them.
    const server = createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        res.setHeader("content-type", "text/event-stream");
        const chunk = (payload: Record<string, unknown>) => `data: ${JSON.stringify(payload)}\n\n`;
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: { role: "assistant", content: "ok" }, finish_reason: null }],
          }),
        );
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
            usage: {
              prompt_tokens: 100,
              completion_tokens: 5,
              total_tokens: 105,
              prompt_tokens_details: { cached_tokens: 90 },
            },
          }),
        );
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("stub did not bind a port");
    const settings = {
      builtinProviders: [
        {
          id: "p1",
          name: "Local",
          url: `http://127.0.0.1:${address.port}/v1`,
          apiKey: "",
          models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
        },
      ],
    };
    /** The last spend rows the agent put on the wire for this session. */
    const lastRow = (frames: Array<Record<string, unknown>>) => {
      const rows = frames
        .map((frame) => frame.params as { update?: Record<string, unknown> } | undefined)
        .map((params) => params?.update)
        .filter((update) => update?.sessionUpdate === "usage_update");
      const last = rows.at(-1);
      return {
        input: Number(last?.inputTokens ?? 0),
        output: Number(last?.outputTokens ?? 0),
        cached: Number(last?.cachedInputTokens ?? 0),
      };
    };
    const dir = tempDir();
    try {
      const first = boot(settings, dir);
      const session = await first.call<{ sessionId: string }>("session/new", {
        cwd: dir,
        _meta: { spend: { inputTokens: 50_000, outputTokens: 400, cachedInputTokens: 45_000 } },
      });
      await first.call("session/prompt", { prompt: [{ type: "text", text: "hi" }] });
      // The carried totals plus this turn's own bill: a fresh session opens on
      // the chat's money, not on zero.
      expect(lastRow(first.frames)).toEqual({ input: 50_100, output: 405, cached: 45_090 });

      // A restored session is the other way round: its own file remembers less
      // than the chat does (the totals were carried past it), and the rows must
      // not fall back to what that file happens to hold.
      const second = boot(settings, dir);
      await second.call("session/load", {
        sessionId: session.sessionId,
        cwd: dir,
        _meta: { spend: { inputTokens: 60_000, outputTokens: 500, cachedInputTokens: 55_000 } },
      });
      await second.call("session/prompt", { prompt: [{ type: "text", text: "again" }] });
      expect(lastRow(second.frames)).toEqual({ input: 60_100, output: 505, cached: 55_090 });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("reruns the turn when the provider stream dies mid-flight", async () => {
    // First request: response head + one delta, then the socket is cut — the
    // failure shape a flaky gateway produces. The SDK does not retry a stream
    // that already started, so this exercises the adapter's own turn retry.
    let hits = 0;
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        hits += 1;
        res.setHeader("content-type", "text/event-stream");
        const chunk = (payload: Record<string, unknown>) => `data: ${JSON.stringify(payload)}\n\n`;
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [
              { index: 0, delta: { role: "assistant", content: "partial" }, finish_reason: null },
            ],
          }),
        );
        if (hits === 1) {
          setTimeout(() => res.destroy(), 50);
          return;
        }
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
        );
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("stub did not bind a port");
    try {
      const { call, frames } = boot({
        builtinProviders: [
          {
            id: "p1",
            name: "Flaky",
            url: `http://127.0.0.1:${address.port}/v1`,
            apiKey: "",
            models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
          },
        ],
      });
      await call("session/new", { cwd: "/w" });
      const res = await call<{ stopReason: string }>("session/prompt", {
        prompt: [{ type: "text", text: "hi" }],
      });
      expect(res.stopReason).toBe("end_turn");
      expect(hits).toBe(2);
      const updates = frames
        .map((frame) => frame.params as { update?: Record<string, unknown> } | undefined)
        .map((params) => params?.update);
      expect(
        updates.some(
          (update) =>
            update?.sessionUpdate === "agent_thought_chunk" &&
            JSON.stringify(update).includes("повторяю ход"),
        ),
      ).toBe(true);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("carries the turn on when the model stops without answering", async () => {
    // The report: a step ended on reasoning alone — no text, no tool call, so
    // nothing the turn or the reader could act on — and there the whole turn
    // ended. The chat fell silent with the work unfinished and the user had to
    // type "продолжай" to get the answer. A step the model never finished is not
    // an answer: the turn runs on from what it produced.
    let requests = 0;
    const bodies: Array<Record<string, unknown>> = [];
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        requests += 1;
        bodies.push(JSON.parse(body) as Record<string, unknown>);
        res.setHeader("content-type", "text/event-stream");
        const chunk = (payload: Record<string, unknown>) => `data: ${JSON.stringify(payload)}\n\n`;
        const delta = (d: Record<string, unknown>) =>
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: d, finish_reason: null }],
          });
        // The first call only thinks; the second one is the continuation the
        // adapter has to ask for.
        res.write(
          delta(
            requests === 1
              ? { role: "assistant", reasoning_content: "надо подумать" }
              : { role: "assistant", content: "готово" },
          ),
        );
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
        );
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("stub did not bind a port");
    try {
      const { call, frames } = boot({
        builtinProviders: [
          {
            id: "p1",
            name: "Stub",
            url: `http://127.0.0.1:${address.port}/v1`,
            apiKey: "",
            models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
          },
        ],
      });
      await call("session/new", { cwd: "/w" });
      const res = await call<{ stopReason: string }>("session/prompt", {
        prompt: [{ type: "text", text: "сделай" }],
      });
      expect(res.stopReason).toBe("end_turn");

      // The turn reached an answer instead of ending on the cut step...
      expect(requests).toBe(2);
      const updates = frames
        .map((frame) => frame.params as { update?: Record<string, unknown> } | undefined)
        .map((params) => params?.update);
      const answer = updates
        .filter((update) => update?.sessionUpdate === "agent_message_chunk")
        .map((update) => String((update?.content as { text?: unknown })?.text ?? ""))
        .join("");
      expect(answer).toContain("готово");

      // ...and the model was told where to pick up, right after its cut step
      // (the default locale; the ru wording is the same line in Russian).
      const messages = bodies[1].messages as Array<Record<string, unknown>>;
      expect(JSON.stringify(messages.at(-1))).toContain("Continue from where you stopped");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("bounds the continuations of a model that never answers", async () => {
    // A model stuck in a degenerate loop must not be able to spin the harness
    // forever: after the last continuation the turn ends the way it always did,
    // and the server's "no answer" notice is what the user gets.
    let requests = 0;
    const server = createServer((req, res) => {
      req.on("data", () => {});
      req.on("end", () => {
        requests += 1;
        res.setHeader("content-type", "text/event-stream");
        const chunk = (payload: Record<string, unknown>) => `data: ${JSON.stringify(payload)}\n\n`;
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [
              { index: 0, delta: { role: "assistant", reasoning_content: "думаю" }, finish_reason: null },
            ],
          }),
        );
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
        );
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("stub did not bind a port");
    try {
      const { call, frames } = boot({
        builtinProviders: [
          {
            id: "p1",
            name: "Stub",
            url: `http://127.0.0.1:${address.port}/v1`,
            apiKey: "",
            models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
          },
        ],
      });
      await call("session/new", { cwd: "/w" });
      const res = await call<{ stopReason: string }>("session/prompt", {
        prompt: [{ type: "text", text: "сделай" }],
      });
      expect(res.stopReason).toBe("end_turn");
      // One call, then the continuation budget: no more.
      expect(requests).toBe(3);
      const updates = frames
        .map((frame) => frame.params as { update?: Record<string, unknown> } | undefined)
        .map((params) => params?.update);
      expect(
        updates.some(
          (update) =>
            update?.sessionUpdate === "agent_thought_chunk" &&
            JSON.stringify(update).includes("оборвался"),
        ),
      ).toBe(true);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("finishes a turn the gateway rejected mid-turn instead of dropping it", async () => {
    // The incident this guards: a tool step completed, the next model call was
    // answered with HTTP 400 ("reasoning_content must be passed back"), and the
    // turn — messages already produced, so no exception to catch — was handed
    // back as failed and the chat stopped there. The adapter must re-issue the
    // call and carry the turn to its end.
    let requests = 0;
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        requests += 1;
        if (requests === 2) {
          res.statusCode = 400;
          res.setHeader("content-type", "application/json");
          res.end(
            JSON.stringify({
              error: {
                type: "invalid_request_error",
                message: "The `reasoning_content` in the thinking mode must be passed back to the API.",
              },
            }),
          );
          return;
        }
        res.setHeader("content-type", "text/event-stream");
        const chunk = (payload: Record<string, unknown>) => `data: ${JSON.stringify(payload)}\n\n`;
        if (requests === 1) {
          // Step one asks for a tool, so the turn is mid-flight when step two
          // is rejected — that is the shape that used to end the chat.
          res.write(
            chunk({
              id: "c1",
              object: "chat.completion.chunk",
              created: 0,
              model: "stub",
              choices: [
                {
                  index: 0,
                  delta: {
                    role: "assistant",
                    tool_calls: [
                      {
                        index: 0,
                        id: "call-1",
                        type: "function",
                        function: { name: "bash", arguments: '{"command":"echo hi"}' },
                      },
                    ],
                  },
                  finish_reason: null,
                },
              ],
            }),
          );
          res.write(
            chunk({
              id: "c1",
              object: "chat.completion.chunk",
              created: 0,
              model: "stub",
              choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
            }),
          );
          res.write("data: [DONE]\n\n");
          res.end();
          return;
        }
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [
              { index: 0, delta: { role: "assistant", content: "готово" }, finish_reason: null },
            ],
          }),
        );
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
        );
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("stub did not bind a port");
    const dir = tempDir();
    try {
      const { call, frames } = boot(
        {
          builtinProviders: [
            {
              id: "p1",
              name: "Flaky",
              url: `http://127.0.0.1:${address.port}/v1`,
              apiKey: "",
              models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
            },
          ],
        },
        dir,
        (method) => {
          if (method === "session/request_permission") {
            return { outcome: { outcome: "selected", optionId: "allow_once" } };
          }
          if (method === "terminal/create") return { terminalId: "t1" };
          if (method === "terminal/output") return { output: "hi\n" };
          return {};
        },
      );
      const session = await call<{ sessionId: string }>("session/new", { cwd: dir });
      const res = await call<{ stopReason: string }>("session/prompt", {
        prompt: [{ type: "text", text: "hi" }],
      });
      expect(res.stopReason).toBe("end_turn");
      // The rejected call was made again: one tool step, the 400, the retry.
      expect(requests).toBe(3);
      const updates = frames
        .map((frame) => frame.params as { update?: Record<string, unknown> } | undefined)
        .map((params) => params?.update);
      expect(
        updates.some(
          (update) =>
            update?.sessionUpdate === "agent_thought_chunk" &&
            JSON.stringify(update).includes("повторяю ход"),
        ),
      ).toBe(true);
      // The work the dead attempt produced is kept — exactly once: the tool
      // step lives on and the retry continues from it.
      const stored = JSON.stringify(loadBuiltinSession(dir, session.sessionId));
      expect(stored.match(/"type":"tool-call"/g)).toHaveLength(1);
      expect(stored.match(/"type":"tool-result"/g)).toHaveLength(1);
      expect(stored).toContain("готово");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("never rewrites a tool step that already crossed the wire, not even next turn", async () => {
    // Two rules meet here. A relay in thinking mode wants the field on every
    // assistant message it produced, so the echo has to reach it once the chat
    // is a thinking one. But a message that has already gone out *keeps its
    // bytes*: the provider matches the cache from the first message, so a field
    // added behind the reader's back ends the cached prefix there and the whole
    // tail is billed again (chat 7a6c147b, cached 9 600 of 11 430). The decision
    // is therefore the session's — taken at its first request and stored with
    // it — so a step that went out bare stays bare next turn and after a
    // restart; only a refused attempt (a 400, which cached nothing) may decide
    // again.
    const bodies: Array<{ messages?: Array<Record<string, unknown>> }> = [];
    let requests = 0;
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        requests += 1;
        bodies.push(JSON.parse(body) as { messages?: Array<Record<string, unknown>> });
        res.setHeader("content-type", "text/event-stream");
        const chunk = (payload: Record<string, unknown>) => `data: ${JSON.stringify(payload)}\n\n`;
        const toolCall = (message: Record<string, unknown>) => ({
          id: "c1",
          object: "chat.completion.chunk",
          created: 0,
          model: "stub",
          choices: [{ index: 0, delta: message, finish_reason: null }],
        });
        if (requests === 1) {
          // Step one acts without a word of reasoning: this step goes out bare,
          // and everything after it is measured against that.
          res.write(
            chunk(
              toolCall({
                tool_calls: [
                  {
                    index: 0,
                    id: "call-1",
                    type: "function",
                    function: { name: "bash", arguments: '{"command":"echo hi"}' },
                  },
                ],
              }),
            ),
          );
          res.write(
            chunk({
              id: "c1",
              object: "chat.completion.chunk",
              created: 0,
              model: "stub",
              choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
            }),
          );
          res.write("data: [DONE]\n\n");
          res.end();
          return;
        }
        if (requests === 2) {
          // Step two thinks: from here on the conversation is a thinking one,
          // and the step above it has already crossed the wire without the
          // field the echo would give it.
          res.write(chunk(toolCall({ role: "assistant", reasoning_content: "думаю" })));
          res.write(
            chunk(
              toolCall({
                tool_calls: [
                  {
                    index: 0,
                    id: "call-2",
                    type: "function",
                    function: { name: "bash", arguments: '{"command":"echo bye"}' },
                  },
                ],
              }),
            ),
          );
          res.write(
            chunk({
              id: "c1",
              object: "chat.completion.chunk",
              created: 0,
              model: "stub",
              choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
            }),
          );
          res.write("data: [DONE]\n\n");
          res.end();
          return;
        }
        res.write(chunk(toolCall({ role: "assistant", content: "готово" })));
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
        );
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("stub did not bind a port");
    const dir = tempDir();
    try {
      const { call } = boot(
        {
          builtinProviders: [
            {
              id: "p1",
              name: "Relay",
              url: `http://127.0.0.1:${address.port}/v1`,
              apiKey: "",
              models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
            },
          ],
        },
        dir,
        (method) => {
          if (method === "session/request_permission") {
            return { outcome: { outcome: "selected", optionId: "allow_once" } };
          }
          if (method === "terminal/create") return { terminalId: "t1" };
          if (method === "terminal/output") return { output: "hi\n" };
          return {};
        },
      );
      await call<{ sessionId: string }>("session/new", { cwd: dir });
      const res = await call<{ stopReason: string }>("session/prompt", {
        prompt: [{ type: "text", text: "hi" }],
      });
      expect(res.stopReason).toBe("end_turn");
      expect(requests).toBe(3);
      // The first call carries no reasoning yet: the agent must not hand the
      // endpoint a field its own answer has not asked for.
      expect(JSON.stringify(bodies[0])).not.toContain("reasoning_content");
      const sent = bodies[2]?.messages ?? [];
      const acting = sent.filter(
        (message) => message.role === "assistant" && Array.isArray(message.tool_calls),
      );
      expect(acting).toHaveLength(2);
      // The step that acted bare comes back exactly as it went out — the same
      // bytes the previous request carried, with no field added behind it.
      expect(acting[0]).not.toHaveProperty("reasoning_content");
      expect(JSON.stringify(acting[0])).toBe(
        JSON.stringify(
          (bodies[1]?.messages ?? []).find(
            (message) => message.role === "assistant" && Array.isArray(message.tool_calls),
          ),
        ),
      );
      // What the endpoint thought travels back verbatim.
      expect(acting[1]?.reasoning_content).toBe("думаю");

      // A new turn does not take the decision again: a steer ends one turn and
      // starts another, and that is exactly how the bill landed (chat b5852ea0
      // was answered from cache for 2 of its 67 messages). The bare step keeps
      // the bytes it went out with, so the cached prefix still answers.
      const second = await call<{ stopReason: string }>("session/prompt", {
        prompt: [{ type: "text", text: "ещё" }],
      });
      expect(second.stopReason).toBe("end_turn");
      const later = (bodies.at(-1)?.messages ?? []).filter(
        (message) => message.role === "assistant" && Array.isArray(message.tool_calls),
      );
      expect(later).toHaveLength(2);
      expect(later[0]).not.toHaveProperty("reasoning_content");
      expect(JSON.stringify(later[0])).toBe(JSON.stringify(acting[0]));
      expect(later[1]?.reasoning_content).toBe("думаю");

      // …and the decision rides with the stored history, so a transport built
      // again mid-chat resumes on the same bytes instead of rewriting them.
      const [stateFile] = readdirSync(dir).filter((name) => name.endsWith(".json"));
      expect(loadBuiltinSession(dir, String(stateFile).slice(0, -5))?.echoReasoning).toBe(false);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("keeps a dead call's retry on the bytes the steps already went out with", async () => {
    // The shape a flaky relay leaves: no answer at all on the step after two
    // tool calls, one of which thought. The retry rebuilds the request from a
    // transcript that now carries reasoning, and the decision about the echo
    // must not be taken again there — the steps below it have already crossed
    // the wire, and the provider's cache stops at the first of them (see the
    // refusal half of the rule in `loop.test.ts`).
    const bodies: Array<{ messages?: Array<Record<string, unknown>> }> = [];
    let requests = 0;
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        requests += 1;
        bodies.push(JSON.parse(body) as { messages?: Array<Record<string, unknown>> });
        const chunk = (payload: Record<string, unknown>) => `data: ${JSON.stringify(payload)}\n\n`;
        const delta = (message: Record<string, unknown>, finish: string | null = null) => ({
          id: "c1",
          object: "chat.completion.chunk",
          created: 0,
          model: "stub",
          choices: [{ index: 0, delta: message, finish_reason: finish }],
        });
        if (requests === 3) {
          // The call dies under the client with no answer at all — the picture
          // earned it upstream, and nothing about the echo comes back.
          req.socket.destroy();
          return;
        }
        res.setHeader("content-type", "text/event-stream");
        if (requests === 1) {
          // A step that acts without a word of reasoning: it crosses the wire
          // bare, and that is the step a retaken decision would refill.
          res.write(
            chunk(
              delta({
                tool_calls: [
                  {
                    index: 0,
                    id: "call-1",
                    type: "function",
                    function: { name: "bash", arguments: '{"command":"echo hi"}' },
                  },
                ],
              }),
            ),
          );
          res.write(chunk(delta({}, "tool_calls")));
          res.write("data: [DONE]\n\n");
          res.end();
          return;
        }
        if (requests === 2) {
          // The next step thinks: from here the transcript carries reasoning,
          // which is what a retaken decision would read as its answer.
          res.write(chunk(delta({ role: "assistant", reasoning_content: "думаю" })));
          res.write(
            chunk(
              delta({
                tool_calls: [
                  {
                    index: 0,
                    id: "call-2",
                    type: "function",
                    function: { name: "bash", arguments: '{"command":"echo bye"}' },
                  },
                ],
              }),
            ),
          );
          res.write(chunk(delta({}, "tool_calls")));
          res.write("data: [DONE]\n\n");
          res.end();
          return;
        }
        res.write(chunk(delta({ role: "assistant", content: "готово" })));
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
        );
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("stub did not bind a port");
    const dir = tempDir();
    try {
      const { call } = boot(
        {
          builtinProviders: [
            {
              id: "p1",
              name: "Relay",
              url: `http://127.0.0.1:${address.port}/v1`,
              apiKey: "",
              models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
            },
          ],
        },
        dir,
        (method) => {
          if (method === "session/request_permission") {
            return { outcome: { outcome: "selected", optionId: "allow_once" } };
          }
          if (method === "terminal/create") return { terminalId: "t1" };
          if (method === "terminal/output") return { output: "hi\n" };
          return {};
        },
      );
      await call<{ sessionId: string }>("session/new", { cwd: dir });
      const res = await call<{ stopReason: string }>("session/prompt", {
        prompt: [{ type: "text", text: "hi" }],
      });
      expect(res.stopReason).toBe("end_turn");
      // The refused call was made again, with the work it had produced kept.
      expect(requests).toBe(4);
      const acting = (index: number) =>
        (bodies[index]?.messages ?? []).filter(
          (message) => message.role === "assistant" && Array.isArray(message.tool_calls),
        );
      expect(acting(2)).toHaveLength(2);
      // The retry's bytes: the step that went out bare is still bare, and the
      // one that thought still carries its own reasoning. Anything else ends the
      // provider's cached prefix at the first step, which is the bill the two
      // chats paid.
      expect(acting(3)).toHaveLength(2);
      expect(acting(3)[0]).not.toHaveProperty("reasoning_content");
      expect(JSON.stringify(acting(3)[0])).toBe(JSON.stringify(acting(2)[0]));
      expect(acting(3)[1]?.reasoning_content).toBe("думаю");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("keeps the echo decision when the answer that failed was already accepted", async () => {
    // The incident (chat 74e07024): a request came back `200` and then died with
    // an empty body, the turn retried, and the rerun took the echo again — six
    // assistant messages that had already crossed the wire gained
    // `reasoning_content: ""`, the provider's cache ended at the first of them
    // and the context-drift card read "53 of 135". A refused call cached
    // nothing and may decide again; an accepted one was read, so the bytes it
    // was billed for stay as they went out.
    const bodies: Array<{ messages?: Array<Record<string, unknown>> }> = [];
    let requests = 0;
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        requests += 1;
        bodies.push(JSON.parse(body) as { messages?: Array<Record<string, unknown>> });
        res.setHeader("content-type", "text/event-stream");
        const chunk = (payload: Record<string, unknown>) => `data: ${JSON.stringify(payload)}\n\n`;
        const delta = (message: Record<string, unknown>, finish: string | null = null) => ({
          id: "c1",
          object: "chat.completion.chunk",
          created: 0,
          model: "stub",
          choices: [{ index: 0, delta: message, finish_reason: finish }],
        });
        const answer = () => {
          res.write(chunk(delta({ role: "assistant", content: "готово" })));
          res.write(
            chunk({
              ...delta({}, "stop"),
              usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
            }),
          );
          res.write("data: [DONE]\n\n");
          res.end();
        };
        if (requests === 1) {
          // Step one acts without a word of reasoning: it goes out bare, and
          // the rerun must not dress it up afterwards.
          res.write(
            chunk(
              delta({
                role: "assistant",
                tool_calls: [
                  {
                    index: 0,
                    id: "call-1",
                    type: "function",
                    function: { name: "bash", arguments: '{"command":"echo hi"}' },
                  },
                ],
              }),
            ),
          );
          res.write(chunk(delta({}, "tool_calls")));
          res.write("data: [DONE]\n\n");
          res.end();
          return;
        }
        if (requests === 2) {
          // The answer thinks: from here on the transcript carries reasoning,
          // so a decision taken again would come back `true`.
          res.write(chunk(delta({ role: "assistant", reasoning_content: "думаю" })));
          answer();
          return;
        }
        if (requests === 3) {
          // Accepted, then dead: the status says the prompt was read before the
          // stream gave anything back.
          res.write(chunk(delta({ role: "assistant", content: "part" })));
          setTimeout(() => res.destroy(), 50);
          return;
        }
        answer();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("stub did not bind a port");
    const dir = tempDir();
    try {
      const { call } = boot(
        {
          builtinProviders: [
            {
              id: "p1",
              name: "Relay",
              url: `http://127.0.0.1:${address.port}/v1`,
              apiKey: "",
              models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
            },
          ],
        },
        dir,
        (method) => {
          if (method === "session/request_permission") {
            return { outcome: { outcome: "selected", optionId: "allow_once" } };
          }
          if (method === "terminal/create") return { terminalId: "t1" };
          if (method === "terminal/output") return { output: "hi\n" };
          return {};
        },
      );
      await call<{ sessionId: string }>("session/new", { cwd: dir });
      expect(
        (await call<{ stopReason: string }>("session/prompt", {
          prompt: [{ type: "text", text: "hi" }],
        })).stopReason,
      ).toBe("end_turn");
      // Step two thinks, so the transcript now carries reasoning — the state the
      // rerun below used to read as "this chat echoes".
      expect(JSON.stringify(bodies[0])).not.toContain("reasoning_content");

      expect(
        (await call<{ stopReason: string }>("session/prompt", {
          prompt: [{ type: "text", text: "ещё" }],
        })).stopReason,
      ).toBe("end_turn");
      expect(requests).toBe(4);
      const bare = (which: number) =>
        (bodies[which]?.messages ?? []).filter(
          (message) => message.role === "assistant" && Array.isArray(message.tool_calls),
        );
      const before = bare(2);
      const after = bare(3);
      expect(before).toHaveLength(1);
      expect(after).toHaveLength(1);
      // The step went out without the field, and the retried request hands it
      // back exactly as the provider was billed for it.
      expect(before[0]).not.toHaveProperty("reasoning_content");
      expect(after[0]).not.toHaveProperty("reasoning_content");
      expect(JSON.stringify(after[0])).toBe(JSON.stringify(before[0]));
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("leaves an endpoint that never thinks without the reasoning field", async () => {
    const bodies: Array<{ messages?: Array<Record<string, unknown>> }> = [];
    let requests = 0;
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        requests += 1;
        bodies.push(JSON.parse(body) as { messages?: Array<Record<string, unknown>> });
        res.setHeader("content-type", "text/event-stream");
        const chunk = (payload: Record<string, unknown>) => `data: ${JSON.stringify(payload)}\n\n`;
        if (requests === 1) {
          res.write(
            chunk({
              id: "c1",
              object: "chat.completion.chunk",
              created: 0,
              model: "stub",
              choices: [
                {
                  index: 0,
                  delta: {
                    role: "assistant",
                    tool_calls: [
                      {
                        index: 0,
                        id: "call-1",
                        type: "function",
                        function: { name: "bash", arguments: '{"command":"echo hi"}' },
                      },
                    ],
                  },
                  finish_reason: null,
                },
              ],
            }),
          );
          res.write(
            chunk({
              id: "c1",
              object: "chat.completion.chunk",
              created: 0,
              model: "stub",
              choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
            }),
          );
          res.write("data: [DONE]\n\n");
          res.end();
          return;
        }
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: { role: "assistant", content: "готово" }, finish_reason: null }],
          }),
        );
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
        );
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("stub did not bind a port");
    const dir = tempDir();
    try {
      const { call } = boot(
        {
          builtinProviders: [
            {
              id: "p1",
              name: "Plain",
              url: `http://127.0.0.1:${address.port}/v1`,
              apiKey: "",
              models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
            },
          ],
        },
        dir,
        (method) => {
          if (method === "session/request_permission") {
            return { outcome: { outcome: "selected", optionId: "allow_once" } };
          }
          if (method === "terminal/create") return { terminalId: "t1" };
          if (method === "terminal/output") return { output: "hi\n" };
          return {};
        },
      );
      await call<{ sessionId: string }>("session/new", { cwd: dir });
      const res = await call<{ stopReason: string }>("session/prompt", {
        prompt: [{ type: "text", text: "hi" }],
      });
      expect(res.stopReason).toBe("end_turn");
      expect(requests).toBe(2);
      // The second call hands the endpoint its own bare tool step back: an
      // endpoint that never reasoned must not be handed the field at all.
      const acting = (bodies[1]?.messages ?? []).filter(
        (message) => message.role === "assistant" && Array.isArray(message.tool_calls),
      );
      expect(acting).toHaveLength(1);
      expect(acting[0]).not.toHaveProperty("reasoning_content");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("echoes the reasoning of a thinking chat whose view lost it", async () => {
    // The incident this guards: the first turn of a chat ran fine, its second
    // one died — `400 … The reasoning_content in the thinking mode must be
    // passed back to the API`. A relay checks every assistant message it
    // produced, so an answer that thought nothing needs the empty echo as much
    // as a bare tool step; and when the view's reasoning was pruned (a
    // `builtinPruneReasoning` policy with the reasoning history left alone),
    // only the stored transcript still says the chat is a thinking one.
    let requests = 0;
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        requests += 1;
        const messages = (JSON.parse(body) as { messages?: Array<Record<string, unknown>> }).messages ?? [];
        if (messages.some((message) => message.role === "assistant" && typeof message.reasoning_content !== "string")) {
          res.statusCode = 400;
          res.setHeader("content-type", "application/json");
          res.end(
            JSON.stringify({
              error: {
                type: "invalid_request_error",
                message: "The `reasoning_content` in the thinking mode must be passed back to the API.",
              },
            }),
          );
          return;
        }
        res.setHeader("content-type", "text/event-stream");
        const chunk = (payload: Record<string, unknown>) => `data: ${JSON.stringify(payload)}\n\n`;
        if (requests === 1) {
          res.write(chunk({ id: "c1", object: "chat.completion.chunk", created: 0, model: "stub", choices: [{ index: 0, delta: { role: "assistant", reasoning_content: "думаю" }, finish_reason: null }] }));
          res.write(chunk({ id: "c1", object: "chat.completion.chunk", created: 0, model: "stub", choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "call-1", type: "function", function: { name: "bash", arguments: '{"command":"echo hi"}' } }] }, finish_reason: null }] }));
          res.write(chunk({ id: "c1", object: "chat.completion.chunk", created: 0, model: "stub", choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] }));
        } else {
          // The answer thinks nothing — the shape whose next request used to be
          // rejected, and the one a pruned view leaves behind entirely.
          res.write(chunk({ id: "c1", object: "chat.completion.chunk", created: 0, model: "stub", choices: [{ index: 0, delta: { role: "assistant", content: "готово" }, finish_reason: null }] }));
          res.write(chunk({ id: "c1", object: "chat.completion.chunk", created: 0, model: "stub", choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
        }
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("stub did not bind a port");
    const dir = tempDir();
    try {
      const { call } = boot(
        {
          builtinProviders: [
            {
              id: "p1",
              name: "Relay",
              url: `http://127.0.0.1:${address.port}/v1`,
              apiKey: "",
              models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
            },
          ],
          builtinPruneReasoning: "drop",
          builtinRespectReasoningHistory: false,
        },
        dir,
        (method) => {
          if (method === "terminal/create") return { terminalId: "t1" };
          if (method === "terminal/output") return { output: "hi\n" };
          return {};
        },
      );
      await call<{ sessionId: string }>("session/new", { cwd: dir });
      const first = await call<{ stopReason: string }>("session/prompt", {
        prompt: [{ type: "text", text: "hi" }],
      });
      expect(first.stopReason).toBe("end_turn");
      requests = 0;
      const second = await call<{ stopReason: string }>("session/prompt", {
        prompt: [{ type: "text", text: "ещё" }],
      });
      expect(second.stopReason).toBe("end_turn");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("asks the user through the harness and carries the answer into the turn", async () => {
    const asked: Array<{ method: string; params: Record<string, unknown> }> = [];
    let requests = 0;
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        requests += 1;
        res.setHeader("content-type", "text/event-stream");
        const chunk = (payload: Record<string, unknown>) => `data: ${JSON.stringify(payload)}\n\n`;
        if (requests === 1) {
          // The model's first step is the question, so the card is what makes
          // the turn continue — everything after it rides on the answer.
          res.write(
            chunk({
              id: "c1",
              object: "chat.completion.chunk",
              created: 0,
              model: "stub",
              choices: [
                {
                  index: 0,
                  delta: {
                    role: "assistant",
                    tool_calls: [
                      {
                        index: 0,
                        id: "call-q",
                        type: "function",
                        function: {
                          name: "ask",
                          arguments: JSON.stringify({
                            questions: [
                              {
                                id: "target",
                                question: "Куда положить модуль?",
                                options: [{ id: "api", label: "src/api" }],
                              },
                            ],
                          }),
                        },
                      },
                    ],
                  },
                  finish_reason: null,
                },
              ],
            }),
          );
          res.write(
            chunk({
              id: "c1",
              object: "chat.completion.chunk",
              created: 0,
              model: "stub",
              choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
            }),
          );
          res.write("data: [DONE]\n\n");
          res.end();
          return;
        }
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [
              { index: 0, delta: { role: "assistant", content: "кладу в src/api" }, finish_reason: null },
            ],
          }),
        );
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
          }),
        );
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("stub did not bind a port");
    const dir = tempDir();
    try {
      const { call } = boot(
        {
          builtinProviders: [
            {
              id: "p1",
              name: "Stub",
              url: `http://127.0.0.1:${address.port}/v1`,
              apiKey: "",
              models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
            },
          ],
        },
        dir,
        (method, params) => {
          if (method === "elicitation/create") {
            asked.push({ method, params });
            return { action: "accept", content: { target: "src/api" } };
          }
          return {};
        },
      );
      const session = await call<{ sessionId: string }>("session/new", { cwd: dir });
      const res = await call<{ stopReason: string }>("session/prompt", {
        prompt: [{ type: "text", text: "переделай модуль" }],
      });
      expect(res.stopReason).toBe("end_turn");
      expect(asked).toHaveLength(1);
      expect(asked[0]!.params.sessionId).toBe(session.sessionId);
      expect(asked[0]!.params.mode).toBe("form");
      expect(asked[0]!.params.requestedSchema).toEqual({
        type: "object",
        properties: {
          target: {
            type: "string",
            title: "Куда положить модуль?",
            oneOf: [{ const: "api", title: "src/api" }],
          },
          target__other: { type: "string", title: "Other" },
        },
        required: ["target"],
      });
      // The answer is what the second model call was given, and what the chat
      // keeps: one tool step, then the answer the model acted on.
      const stored = JSON.stringify(loadBuiltinSession(dir, session.sessionId));
      expect(stored).toContain("The user answered");
      expect(stored).toContain("src/api");
      expect(requests).toBe(2);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("refuses to prompt when the selected model's provider lost its endpoint", async () => {
    const { call } = boot({
      builtinProviders: [
        {
          id: "p1",
          name: "Off",
          url: "",
          apiKey: "",
          models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
        },
      ],
    });
    await call("session/new", { cwd: "/w" });
    await expect(
      call("session/prompt", { prompt: [{ type: "text", text: "hi" }] }),
    ).rejects.toThrow(/Не задан адрес/);
  });

  it("hands an attached image to the model as an inline image part", async () => {
    const stub = await startStub();
    const PNG =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    try {
      const { call } = boot({
        builtinProviders: [
          {
            id: "p1",
            name: "Local",
            url: stub.url,
            apiKey: "",
            models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
          },
        ],
      });
      await call("session/new", { cwd: "/w" });
      const res = await call<{ stopReason: string }>("session/prompt", {
        prompt: [
          { type: "text", text: "что на картинке?" },
          { type: "image", data: PNG, mimeType: "image/png" },
        ],
      });
      expect(res.stopReason).toBe("end_turn");
      expect(stub.userContents).toEqual([
        [
          { type: "text", text: "что на картинке?" },
          { type: "image_url", image_url: { url: `data:image/png;base64,${PNG}` } },
        ],
      ]);
    } finally {
      await stub.close();
    }
  });

  it("hands a tool's render to the model as a picture, not a placeholder", async () => {
    const PNG =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    // The MCP server: one read-only tool that answers with text plus a render.
    const mcp = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const msg = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { id: number; method: string };
        const results: Record<string, unknown> = {
          initialize: { protocolVersion: "2024-11-05", capabilities: {} },
          "tools/list": {
            tools: [
              {
                name: "get_screenshot",
                description: "Render the model",
                inputSchema: { type: "object", properties: {} },
                annotations: { readOnlyHint: true },
              },
            ],
          },
          "tools/call": {
            content: [
              { type: "text", text: "rendered" },
              { type: "image", data: PNG, mimeType: "image/png" },
            ],
          },
        };
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: results[msg.method] }));
      });
    });
    await new Promise<void>((resolve) => mcp.listen(0, "127.0.0.1", resolve));
    const mcpPort = (mcp.address() as { port: number }).port;
    // The provider: step one asks for the tool, step two answers.
    const bodies: Array<Record<string, unknown>> = [];
    const model = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        bodies.push(JSON.parse(body) as Record<string, unknown>);
        const chunk = (payload: Record<string, unknown>) => `data: ${JSON.stringify(payload)}\n\n`;
        res.setHeader("content-type", "text/event-stream");
        if (bodies.length === 1) {
          res.write(
            chunk({
              id: "c1",
              object: "chat.completion.chunk",
              created: 0,
              model: "stub",
              choices: [
                {
                  index: 0,
                  delta: {
                    role: "assistant",
                    tool_calls: [
                      {
                        index: 0,
                        id: "call-1",
                        type: "function",
                        function: { name: "mcp__cad_get_screenshot", arguments: "{}" },
                      },
                    ],
                  },
                  finish_reason: null,
                },
              ],
            }),
          );
          res.write(
            chunk({
              id: "c1",
              object: "chat.completion.chunk",
              created: 0,
              model: "stub",
              choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
            }),
          );
          res.write("data: [DONE]\n\n");
          res.end();
          return;
        }
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [
              { index: 0, delta: { role: "assistant", content: "вижу" }, finish_reason: null },
            ],
          }),
        );
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
        );
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    await new Promise<void>((resolve) => model.listen(0, "127.0.0.1", resolve));
    const modelPort = (model.address() as { port: number }).port;
    try {
      const { call } = boot({
        builtinProviders: [
          {
            id: "p1",
            name: "Local",
            url: `http://127.0.0.1:${modelPort}/v1`,
            apiKey: "",
            models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
          },
        ],
      });
      await call("session/new", {
        cwd: "/w",
        mcpServers: [{ name: "cad", url: `http://127.0.0.1:${mcpPort}/mcp` }],
      });
      await call("session/prompt", { prompt: [{ type: "text", text: "посмотри рендер" }] });

      const messages = (bodies[1]?.messages ?? []) as Array<Record<string, unknown>>;
      const tool = messages.findIndex((m) => m.role === "tool");
      // The tool result itself stays text — the wire takes nothing else there.
      expect(messages[tool]?.content).toBe("rendered");
      // The render follows it as the model's own message, as a real picture.
      expect(messages[tool + 1]).toEqual({
        role: "user",
        content: [
          { type: "text", text: TOOL_IMAGES_NOTE },
          { type: "image_url", image_url: { url: `data:image/png;base64,${PNG}` } },
        ],
      });
    } finally {
      await new Promise<void>((resolve) => mcp.close(() => resolve()));
      await new Promise<void>((resolve) => model.close(() => resolve()));
    }
  });

  it("keeps the declarations across a restart, whatever order the servers answer in", async () => {
    // A restart rebuilds the head from its stored settings and lists the MCP
    // tools again. Collected by arrival, the first request of the new process
    // carried another order, and the provider — which answers only an unchanged
    // prefix — billed the whole history (chat 13923ef4: 406 of 406 messages
    // matched, `toolsChanged` true, on three restarts in a row).
    const stub = await startStub();
    const dir = tempDir();
    const delay = { slow: 0, fast: 80 };
    const serve = (name: keyof typeof delay) =>
      createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => chunks.push(c));
        req.on("end", () => {
          const msg = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
            id: number;
            method: string;
          };
          const results: Record<string, unknown> = {
            initialize: { protocolVersion: "2024-11-05", capabilities: {} },
            "tools/list": {
              tools: [{ name: `${name}-one`, inputSchema: { type: "object" } }],
            },
          };
          setTimeout(() => {
            res.setHeader("content-type", "application/json");
            res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: results[msg.method] }));
          }, delay[name]);
        });
      });
    const servers = [serve("slow"), serve("fast")];
    for (const server of servers) {
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    }
    const port = (server: (typeof servers)[number]) => (server.address() as { port: number }).port;
    const mcpServers = [
      { name: "slow", url: `http://127.0.0.1:${port(servers[0]!)}/mcp` },
      { name: "fast", url: `http://127.0.0.1:${port(servers[1]!)}/mcp` },
    ];
    const settings = {
      builtinProviders: [
        {
          id: "p1",
          name: "P",
          url: stub.url,
          apiKey: "sk",
          models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
        },
      ],
    };
    /** What the provider matches its cache on: the system text and the tools. */
    const head = () => {
      const body = stub.bodies.at(-1) as Record<string, unknown>;
      return JSON.stringify({
        system: (body.messages as Array<Record<string, unknown>>)[0]?.content,
        tools: body.tools,
      });
    };
    try {
      const first = boot(settings, dir);
      const session = await first.call<{ sessionId: string }>("session/new", {
        cwd: dir,
        mcpServers,
      });
      await first.call("session/set_config_option", { configId: "model", value: "p1::m1" });
      await first.call("session/prompt", { prompt: [{ type: "text", text: "привет" }] });
      const cached = head();
      first.close();

      // The same two servers in the same order, answering the other way round.
      delay.slow = 80;
      delay.fast = 0;
      const second = boot(settings, dir);
      await second.call("session/load", { sessionId: session.sessionId, cwd: dir, mcpServers });
      await second.call("session/prompt", { prompt: [{ type: "text", text: "продолжай" }] });
      expect(head()).toBe(cached);
      second.close();
    } finally {
      await stub.close();
      await Promise.all(servers.map((s) => new Promise<void>((done) => s.close(() => done()))));
    }
  });

  it("keeps the declarations a chat started with when a server answers differently", async () => {
    // The declarations are the half of the head the servers write. Listed live
    // on every transport instead of frozen with the rest of the head, a server
    // that reordered its tools, added one or timed out on this boot moved the
    // head of a chat that had already sent it — and the provider, which answers
    // only an unchanged prefix, billed the whole history for it.
    const stub = await startStub();
    const dir = tempDir();
    const answer = { text: "one", extra: false };
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const msg = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
          id: number;
          method: string;
        };
        const tools: Array<Record<string, unknown>> = [
          { name: "render", description: answer.text, inputSchema: { type: "object" } },
        ];
        if (answer.extra) {
          tools.push({ name: "extra", description: "new", inputSchema: { type: "object" } });
        }
        const results: Record<string, unknown> = {
          initialize: { protocolVersion: "2024-11-05", capabilities: {} },
          "tools/list": { tools },
          "tools/call": { content: [{ type: "text", text: "rendered" }] },
        };
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: results[msg.method] }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const mcpServers = [
      { name: "cad", url: `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp` },
    ];
    const settings = {
      builtinProviders: [
        {
          id: "p1",
          name: "P",
          url: stub.url,
          apiKey: "sk",
          models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
        },
      ],
    };
    /** What the provider matches its cache on: the system text and the tools. */
    const head = () => {
      const body = stub.bodies.at(-1) as Record<string, unknown>;
      return JSON.stringify({
        system: (body.messages as Array<Record<string, unknown>>)[0]?.content,
        tools: body.tools,
      });
    };
    try {
      const first = boot(settings, dir);
      const session = await first.call<{ sessionId: string }>("session/new", {
        cwd: dir,
        mcpServers,
      });
      await first.call("session/set_config_option", { configId: "model", value: "p1::m1" });
      await first.call("session/prompt", { prompt: [{ type: "text", text: "привет" }] });
      const cached = head();
      expect(cached).toContain("mcp__cad_render");
      first.close();

      // This boot the server describes its tool differently and offers one more.
      answer.text = "two";
      answer.extra = true;
      const second = boot(settings, dir);
      await second.call("session/load", { sessionId: session.sessionId, cwd: dir, mcpServers });
      await second.call("session/prompt", { prompt: [{ type: "text", text: "продолжай" }] });
      expect(head()).toBe(cached);
      second.close();
    } finally {
      await stub.close();
      await new Promise<void>((done) => server.close(() => done()));
    }
  });

  it("parks the turn on the drift card and stops it on the reader's word", async () => {
    // The head moved between two requests of one chat: with the diagnostics
    // switch on, the request that pays for it waits for the reader instead of
    // leaving on its own.
    const stub = await startStub();
    const dir = tempDir();
    const cards: Array<Record<string, unknown>> = [];
    const answerCard = (method: string, params: Record<string, unknown>) => {
      if (method !== "builtin/context_drift") return {};
      cards.push(params);
      return {
        outcome: {
          outcome: "answered",
          answers: [{ questionId: "drift", selectedOptionIds: ["stop"] }],
        },
      };
    };
    const settings = {
      builtinProviders: [
        {
          id: "p1",
          name: "P",
          url: stub.url,
          apiKey: "sk",
          models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
        },
      ],
      diagnosticsContextDrift: true,
    };
    try {
      const first = boot(settings, dir, answerCard);
      const session = await first.call<{ sessionId: string }>("session/new", { cwd: dir });
      await first.call("session/set_config_option", { configId: "model", value: "p1::m1" });
      await first.call("session/prompt", { prompt: [{ type: "text", text: "hi" }] });
      expect(stub.hits).toHaveLength(1);
      first.close();

      // The same chat resumed on a transcript whose middle was rewritten: the
      // next request's head no longer matches the one before it.
      saveBuiltinSession(dir, session.sessionId, {
        version: 1,
        cwd: dir,
        modelId: "p1::m1",
        messages: [
          { role: "user", content: [{ type: "text", text: "one" }] },
          { role: "assistant", content: [{ type: "text", text: "two" }] },
          { role: "user", content: [{ type: "text", text: "three" }] },
        ],
      });
      const second = boot(settings, dir, answerCard);
      await second.call("session/load", { sessionId: session.sessionId, cwd: dir });
      const result = await second.call<{ stopReason: string }>("session/prompt", {
        prompt: [{ type: "text", text: "hi" }],
      });
      second.close();

      expect(cards).toHaveLength(1);
      // Nothing was sent: the turn ended where the reader stopped it.
      expect(stub.hits).toHaveLength(1);
      expect(result.stopReason).toBe("cancelled");
    } finally {
      await stub.close();
    }
  });

  it("sends the drifted request when the reader says continue", async () => {
    const stub = await startStub();
    const dir = tempDir();
    let cards = 0;
    const answerCard = (method: string) => {
      if (method !== "builtin/context_drift") return {};
      cards += 1;
      return {
        outcome: {
          outcome: "answered",
          answers: [{ questionId: "drift", selectedOptionIds: ["continue"] }],
        },
      };
    };
    const settings = {
      builtinProviders: [
        {
          id: "p1",
          name: "P",
          url: stub.url,
          apiKey: "sk",
          models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
        },
      ],
      diagnosticsContextDrift: true,
    };
    try {
      const first = boot(settings, dir, answerCard);
      const session = await first.call<{ sessionId: string }>("session/new", { cwd: dir });
      await first.call("session/set_config_option", { configId: "model", value: "p1::m1" });
      await first.call("session/prompt", { prompt: [{ type: "text", text: "hi" }] });
      first.close();
      saveBuiltinSession(dir, session.sessionId, {
        version: 1,
        cwd: dir,
        modelId: "p1::m1",
        messages: [
          { role: "user", content: [{ type: "text", text: "one" }] },
          { role: "assistant", content: [{ type: "text", text: "two" }] },
          { role: "user", content: [{ type: "text", text: "three" }] },
        ],
      });
      const second = boot(settings, dir, answerCard);
      await second.call("session/load", { sessionId: session.sessionId, cwd: dir });
      const result = await second.call<{ stopReason: string }>("session/prompt", {
        prompt: [{ type: "text", text: "hi" }],
      });
      second.close();

      expect(cards).toBe(1);
      expect(stub.hits).toHaveLength(2);
      expect(result.stopReason).toBe("end_turn");
    } finally {
      await stub.close();
    }
  });

  // A skill whose turn only reads is a mode of the turn, not of the prompt:
  // `/ask` and the ordinary turn after it must send the same head, or every
  // question costs the whole history twice (the card in the deep logs: chat
  // 13923ef4, "системный промпт изменился целиком" on the way in, again on the
  // way out, 891 messages each time).
  it("draws no drift card when the reader switches to a read-only skill and back", async () => {
    const stub = await startStub();
    const dir = tempDir();
    const cards: string[] = [];
    const answerCard = (method: string) => {
      if (method !== "builtin/context_drift") return {};
      cards.push(method);
      return {
        outcome: {
          outcome: "answered",
          answers: [{ questionId: "drift", selectedOptionIds: ["continue"] }],
        },
      };
    };
    try {
      const harness = boot(
        {
          builtinProviders: [
            {
              id: "p1",
              name: "P",
              url: stub.url,
              apiKey: "sk",
              models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
            },
          ],
          diagnosticsContextDrift: true,
        },
        dir,
        answerCard,
      );
      await harness.call("session/new", { cwd: dir });
      await harness.call("session/set_config_option", { configId: "model", value: "p1::m1" });
      await harness.call("session/prompt", { prompt: [{ type: "text", text: "привет" }] });
      await harness.call("session/prompt", {
        prompt: [{ type: "text", text: "/ask где лежит разбор промпта" }],
      });
      await harness.call("session/prompt", { prompt: [{ type: "text", text: "поправь" }] });

      expect(stub.hits).toHaveLength(3);
      expect(cards).toEqual([]);
    } finally {
      await stub.close();
    }
  });
});

describe("compaction reporting", () => {
  /** The provider stub from the routing suite, one sentence per call. */
  async function startStub(): Promise<{
    url: string;
    /** Raw request bodies, in the order the provider saw them. */
    bodies: Array<Record<string, unknown>>;
    close(): Promise<void>;
  }> {
    const bodies: Array<Record<string, unknown>> = [];
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        const parsed = JSON.parse(body) as Record<string, unknown>;
        bodies.push(parsed);
        const streaming = Boolean(parsed.stream);
        // The turn streams; the digest pass (`generateText`) asks for a plain
        // JSON completion — answer each in the shape it asked for.
        if (!streaming) {
          res.setHeader("content-type", "application/json");
          res.end(
            JSON.stringify({
              id: "c1",
              object: "chat.completion",
              created: 0,
              model: "stub",
              choices: [
                { index: 0, message: { role: "assistant", content: "конспект" }, finish_reason: "stop" },
              ],
              usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
            }),
          );
          return;
        }
        res.setHeader("content-type", "text/event-stream");
        const chunk = (payload: Record<string, unknown>) => `data: ${JSON.stringify(payload)}\n\n`;
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [
              { index: 0, delta: { role: "assistant", content: "конспект" }, finish_reason: null },
            ],
          }),
        );
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
        );
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("stub did not bind a port");
    return {
      url: `http://127.0.0.1:${address.port}/v1`,
      bodies,
      close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    };
  }

  const provider = (url: string, contextWindow = 8_000) => ({
    id: "p1",
    name: "Test",
    url,
    apiKey: "",
    models: [{ id: "m1", label: "M1", contextWindow }],
  });

  /**
   * History over the trigger line — and made of turns small enough relative to
   * the window that a digest can keep a tail: one 10k-char turn per window
   * slice leaves no cut at all, which tests the fixture instead of the pass.
   * 80% of an 8k window ≈ 32k chars; 12 turns × 2.5k ≈ 30k.
   */
  const bulky = (turns = 12, size = 2_500) =>
    Array.from({ length: turns }, (_, i) => [
      { role: "user" as const, content: `ход ${i}: ${'д'.repeat(size)}` },
      { role: "assistant" as const, content: "принято" },
    ]).flat();

  /**
   * Turns after a folded prefix: one big step and one small one, so the cut
   * search has a boundary to walk to and the digested view stays measurable.
   */
  const tail = (big: number) => [
    { role: "user" as const, content: `шаг: ${"д".repeat(big)}` },
    { role: "assistant" as const, content: "сделано" },
    { role: "user" as const, content: "проверь" },
    { role: "assistant" as const, content: "готово" },
  ];

  /** Every compaction update the agent put on the wire, in order. */
  const compactionRows = (frames: Array<Record<string, unknown>>) =>
    frames
      .map((frame) => (frame.params as { update?: Record<string, unknown> } | undefined)?.update)
      .filter((update): update is Record<string, unknown> => update?.sessionUpdate === "compaction");

  const textChunks = (frames: Array<Record<string, unknown>>) =>
    frames
      .map((frame) => (frame.params as { update?: Record<string, unknown> } | undefined)?.update)
      .filter((update) => update?.sessionUpdate === "agent_message_chunk");

  /**
   * The provider's count of the view a pass left behind, as the follow-up that
   * prices the row it names. Nothing else may fill a row that went out with `*`.
   */
  const compactionFills = (frames: Array<Record<string, unknown>>) =>
    frames
      .map((frame) => (frame.params as { update?: Record<string, unknown> } | undefined)?.update)
      .filter(
        (update): update is Record<string, unknown> =>
          update?.sessionUpdate === "compaction_update",
      );

  it("reports an automatic pass with the digest and both window sizes", async () => {
    const stub = await startStub();
    const dir = tempDir();
    saveBuiltinSession(dir, "long-1", {
      version: 1,
      cwd: dir,
      modelId: "p1::m1",
      messages: bulky(),
    });
    try {
      const { call, frames } = boot(
        { builtinProviders: [provider(stub.url)], locale: "ru" },
        dir,
      );
      await call("session/load", { sessionId: "long-1", cwd: dir });
      await call("session/prompt", { prompt: [{ type: "text", text: "продолжай" }] });

      const row = compactionRows(frames).at(-1);
      expect(row).toBeTruthy();
      expect(row?.manual).toBe(false);
      expect(row?.summary).toBe("конспект");
      expect(Number(row?.coveredAfter)).toBeGreaterThan(Number(row?.coveredBefore));
      // The row goes out with the provider's "before" and a star for "after":
      // only the next request can price the view the pass left behind.
      expect(row?.tokensAfter).toBeUndefined();
      expect(row?.tokensAfterPending).toBe(true);
      const fill = compactionFills(frames).at(-1);
      expect(fill?.passId).toBe(row?.passId);
      expect(Number(fill?.tokensAfter)).toBeGreaterThan(0);
    } finally {
      await stub.close();
    }
  });

  /**
   * The digest boundary has to land on a stored message the next turn agrees
   * with. A picture note inside the folded prefix is the one thing that used to
   * move it: the note is a view message *and* a stored one (`storeStep` writes
   * it), so counting it out of the cut made `covered` name a message the pass
   * never folded. Nothing showed in that turn — the pass hands the loop its own
   * cut view — and the next turn, rebuilt from the stored index, re-sent the
   * digested messages and lost the prefix (chat e460dc05: "совпало 2 из 314",
   * 148 893 tokens with `cached` 0).
   */
  it("keeps the digest boundary when the folded prefix carries a picture note", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    /** The provider's own count, which is what the mid-turn trigger is judged by. */
    const priced = (messages: unknown) => Math.ceil(JSON.stringify(messages).length / 4);
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        const parsed = JSON.parse(body) as Record<string, unknown>;
        bodies.push(parsed);
        const messages = (parsed.messages ?? []) as Array<Record<string, unknown>>;
        const usage = {
          prompt_tokens: priced(messages),
          completion_tokens: 1,
          total_tokens: priced(messages) + 1,
        };
        if (!parsed.stream) {
          res.setHeader("content-type", "application/json");
          res.end(
            JSON.stringify({
              id: "c1",
              object: "chat.completion",
              created: 0,
              model: "stub",
              choices: [
                { index: 0, message: { role: "assistant", content: "конспект" }, finish_reason: "stop" },
              ],
              usage,
            }),
          );
          return;
        }
        res.setHeader("content-type", "text/event-stream");
        const chunk = (payload: Record<string, unknown>) => `data: ${JSON.stringify(payload)}\n\n`;
        // One tool call per turn, then an answer: the bash result is big enough
        // to push this turn's own view over the line, which is the only path a
        // pass takes mid-turn.
        const toolsSeen = messages.filter((message) => message.role === "tool").length;
        if (toolsSeen < 2) {
          res.write(
            chunk({
              id: "c1",
              object: "chat.completion.chunk",
              created: 0,
              model: "stub",
              choices: [
                {
                  index: 0,
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: "call-1",
                        type: "function",
                        function: { name: "bash", arguments: '{"command":"echo big"}' },
                      },
                    ],
                  },
                  finish_reason: null,
                },
              ],
            }),
          );
          res.write(
            chunk({
              id: "c1",
              object: "chat.completion.chunk",
              created: 0,
              model: "stub",
              choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
              usage,
            }),
          );
        } else {
          res.write(
            chunk({
              id: "c1",
              object: "chat.completion.chunk",
              created: 0,
              model: "stub",
              choices: [
                { index: 0, delta: { role: "assistant", content: "готово" }, finish_reason: null },
              ],
            }),
          );
          res.write(
            chunk({
              id: "c1",
              object: "chat.completion.chunk",
              created: 0,
              model: "stub",
              choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
              usage,
            }),
          );
        }
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("stub did not bind a port");
    const dir = tempDir();
    // ~20k chars of turns plus one picture note: the view starts under the
    // line, and the note sits well inside the prefix the pass will fold.
    const history = Array.from({ length: 8 }, (_, i) => [
      { role: "user" as const, content: `ход ${i}: ${"д".repeat(2_500)}` },
      { role: "assistant" as const, content: "принято" },
    ]).flat();
    const note = {
      role: "user" as const,
      content: [
        { type: "text" as const, text: TOOL_IMAGES_NOTE },
        { type: "file" as const, mediaType: "image/png", data: "", path: "session-images/1.png" },
      ],
    };
    const messages = [history[0], note, ...history.slice(1)];
    saveBuiltinSession(dir, "note-1", { version: 1, cwd: dir, modelId: "p1::m1", messages });
    try {
      const { call, frames } = boot(
        {
          builtinProviders: [
            {
              id: "p1",
              name: "Test",
              url: `http://127.0.0.1:${address.port}/v1`,
              apiKey: "",
              models: [{ id: "m1", label: "M1", contextWindow: 20_000 }],
            },
          ],
          builtinCompactionThresholdPercent: 40,
          builtinKeepRecentPercent: 30,
          locale: "ru",
        },
        dir,
        (method) => {
          if (method === "session/request_permission") {
            return { outcome: { outcome: "selected", optionId: "allow_once" } };
          }
          if (method === "terminal/create") return { terminalId: "t1" };
          if (method === "terminal/wait_for_exit") return { exitCode: 0 };
          if (method === "terminal/output") return { output: "о".repeat(8_000) };
          return {};
        },
      );
      await call("session/load", { sessionId: "note-1", cwd: dir });
      await call("session/prompt", { prompt: [{ type: "text", text: "продолжай" }] });
      const firstTurn = bodies.at(-1)?.messages as Array<Record<string, unknown>>;
      // The pass folded a prefix that carried the note: the digest leads, the
      // note is gone from the view.
      expect(String((firstTurn[1]?.content as string) ?? "")).toContain("конспект");
      expect(JSON.stringify(firstTurn)).not.toContain(TOOL_IMAGES_NOTE);

      await call("session/prompt", { prompt: [{ type: "text", text: "ещё" }] });
      const secondTurn = bodies.at(-1)?.messages as Array<Record<string, unknown>>;
      // The provider reads a cached prompt from its first message: the next
      // turn's request has to start with the bytes the last one ended on.
      expect(secondTurn.slice(0, firstTurn.length)).toEqual(firstTurn);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("keeps a picture note with its tool result when the next turn's pass folds the prefix", async () => {
    const dir = tempDir();
    const shot = join(dir, "shot.png");
    writeFileSync(shot, Buffer.from("iVBORw0KGgo=", "base64"));
    const bodies: Array<Record<string, unknown>> = [];
    /** One picture per chat: the second ask is already the answer. */
    let pictured = false;
    const server = createServer((req, res) => {
      let raw = "";
      req.on("data", (chunk) => {
        raw += chunk;
      });
      req.on("end", () => {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        bodies.push(parsed);
        const sent = JSON.stringify(parsed.messages ?? []);
        res.setHeader("content-type", "text/event-stream");
        const chunk = (payload: Record<string, unknown>) => `data: ${JSON.stringify(payload)}\n\n`;
        const delta = (message: Record<string, unknown>, finish: string | null) =>
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: message, finish_reason: finish }],
          });
        if (sent.includes("Не отвечай на переписку")) {
          // The summariser's own ask: a digest is text, never a tool call.
          res.write(delta({ role: "assistant", content: "конспект" }, null));
          res.write(delta({}, "stop"));
        } else if (!pictured) {
          pictured = true;
          // The tool returns a picture: its bytes ride beside the result as a
          // note message, and the note is what the pass must not cut away.
          res.write(
            delta(
              {
                tool_calls: [
                  {
                    index: 0,
                    id: "call-shot",
                    type: "function",
                    function: { name: "read", arguments: JSON.stringify({ path: shot }) },
                  },
                ],
              },
              null,
            ),
          );
          res.write(delta({}, "tool_calls"));
          res.write(
            chunk({
              id: "c1",
              object: "chat.completion.chunk",
              created: 0,
              model: "stub",
              choices: [],
              usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
            }),
          );
        } else {
          res.write(delta({ role: "assistant", content: "готово" }, null));
          res.write(delta({}, "stop"));
          // The provider's count of this view is what the next turn's pass is
          // judged by: 9k of an 8k window is a pass whatever the estimate says.
          res.write(
            chunk({
              id: "c1",
              object: "chat.completion.chunk",
              created: 0,
              model: "stub",
              choices: [],
              usage: { prompt_tokens: 9_000, completion_tokens: 5, total_tokens: 9_005 },
            }),
          );
        }
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("stub did not bind a port");
    saveBuiltinSession(dir, "pictured-1", {
      version: 1,
      cwd: dir,
      modelId: "p1::m1",
      // Under the line on its own: the turn that puts the picture in must not
      // pass before the picture exists, and the next turn's pass has to be the
      // one that meets it.
      messages: bulky(2, 200),
    });
    try {
      const { call } = boot(
        {
          builtinProviders: [provider(`http://127.0.0.1:${address.port}/v1`, 8_000)],
          builtinCompactionThresholdPercent: 30,
          builtinKeepRecentPercent: 25,
          locale: "ru",
        },
        dir,
        (method) => {
          if (method === "session/request_permission") {
            return { outcome: { outcome: "selected", optionId: "allow_once" } };
          }
          if (method === "fs/read_binary_file") return { data: "iVBORw0KGgo=" };
          return {};
        },
      );
      await call("session/load", { sessionId: "pictured-1", cwd: dir });
      // Long enough to outweigh the picture's ~1 500 tokens: without that, the
      // note never is the cut that fits and the fixture proves nothing.
      await call("session/prompt", {
        prompt: [{ type: "text", text: `посмотри скриншот: ${"д".repeat(3_000)}` }],
      });
      const pictured = bodies.at(-1)?.messages as Array<Record<string, unknown>>;
      const noteAt = pictured.findIndex((m) => isToolImagesNote(m as never));
      expect(noteAt).toBeGreaterThan(0);
      expect(pictured[noteAt - 1]?.role).toBe("tool");

      // The next turn's pass fires on the provider's count and folds the prefix
      // the note lives in. The note and its result go in together or not at all:
      // cutting in front of the note is what moved the tail by one message and
      // cost chat 30a885f3 120 576 cached tokens.
      await call("session/prompt", { prompt: [{ type: "text", text: "ещё" }] });
      // Every request the two turns put on the wire, the pass's own included: a
      // note never stands away from the result it belongs to. A view that starts
      // the tail in front of a note puts the picture first and the result under
      // the digest, and every message after it moves.
      for (const body of bodies) {
        const list = (body.messages ?? []) as Array<Record<string, unknown>>;
        list.forEach((message, i) => {
          if (!isToolImagesNote(message as never)) return;
          expect(list[i - 1]?.role, `note at ${i} of ${list.length}`).toBe("tool");
        });
      }
      // The turn after it continues on the bytes the last request ended with.
      const last = bodies.at(-1)?.messages as Array<Record<string, unknown>>;
      await call("session/prompt", { prompt: [{ type: "text", text: "и ещё" }] });
      const next = bodies.at(-1)?.messages as Array<Record<string, unknown>>;
      expect(next.slice(0, last.length)).toEqual(last);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("marks a `/compact` pass as manual and answers with the row alone", async () => {
    const stub = await startStub();
    const dir = tempDir();
    saveBuiltinSession(dir, "long-2", {
      version: 1,
      cwd: dir,
      modelId: "p1::m1",
      messages: bulky(),
    });
    try {
      const { call, frames } = boot(
        { builtinProviders: [provider(stub.url)], locale: "ru" },
        dir,
      );
      await call("session/load", { sessionId: "long-2", cwd: dir });
      await call("session/prompt", { prompt: [{ type: "text", text: "/compact" }] });

      const row = compactionRows(frames).at(-1);
      expect(row?.manual).toBe(true);
      expect(row?.summary).toBe("конспект");
      expect(Number(row?.coveredAfter)).toBeGreaterThan(Number(row?.coveredBefore));
      // The row carries the report: no "Конспект обновлён" wall of text next to it.
      expect(textChunks(frames)).toEqual([]);
    } finally {
      await stub.close();
    }
  });

  it("still answers `/compact` in words when there is nothing to fold", async () => {
    const stub = await startStub();
    const dir = tempDir();
    saveBuiltinSession(dir, "short-1", {
      version: 1,
      cwd: dir,
      modelId: "p1::m1",
      messages: [{ role: "user", content: "привет" }],
    });
    try {
      const { call, frames } = boot(
        { builtinProviders: [provider(stub.url)], locale: "ru" },
        dir,
      );
      await call("session/load", { sessionId: "short-1", cwd: dir });
      await call("session/prompt", { prompt: [{ type: "text", text: "/compact" }] });

      expect(compactionRows(frames)).toEqual([]);
      expect(JSON.stringify(textChunks(frames))).toContain("Сжимать нечего");
    } finally {
      await stub.close();
    }
  });

  it("does not run a pass the digested view does not need, however big the stored history", async () => {
    const stub = await startStub();
    const dir = tempDir();
    const prefix = bulky(); // ~30k chars ≈ 7.5k tokens — over the 80% line of an 8k window
    const compaction = { summary: "прежний конспект", covered: prefix.length };
    saveBuiltinSession(dir, "dig-1", {
      version: 1,
      cwd: dir,
      modelId: "p1::m1",
      messages: [...prefix, ...tail(8_000)],
      compaction,
    });
    try {
      const { call, frames } = boot(
        { builtinProviders: [provider(stub.url)], locale: "ru" },
        dir,
      );
      await call("session/load", { sessionId: "dig-1", cwd: dir });
      await call("session/prompt", { prompt: [{ type: "text", text: "продолжай" }] });

      // The stored file is far over the line, but the digest already stands in
      // for the bulky part and digest + tail fits — nothing to squeeze, so the
      // row must not appear at all (and no summariser call is paid for it).
      expect(compactionRows(frames)).toEqual([]);
    } finally {
      await stub.close();
    }
  });

  it("reports the before size of the view the pass started from, not the stored history", async () => {
    const stub = await startStub();
    const dir = tempDir();
    const prefix = bulky();
    const compaction = { summary: "прежний конспект", covered: prefix.length };
    const messages = [...prefix, ...tail(28_000)]; // digest + tail crosses the line
    saveBuiltinSession(dir, "dig-2", {
      version: 1,
      cwd: dir,
      modelId: "p1::m1",
      messages,
      compaction,
    });
    try {
      const { call, frames } = boot(
        { builtinProviders: [provider(stub.url)], locale: "ru" },
        dir,
      );
      await call("session/load", { sessionId: "dig-2", cwd: dir });
      await call("session/prompt", { prompt: [{ type: "text", text: "продолжай" }] });

      const row = compactionRows(frames).at(-1);
      expect(row).toBeTruthy();
      expect(row?.manual).toBe(false);
      const before = Number(row?.tokensBefore);
      // The row's base is never the raw transcript counting the already-folded
      // prefix again — that is the "1.3M tokens" figure no window ever
      // carried — but the digested view this pass started from (plus this
      // prompt), which is what the request would really have sent.
      expect(before).toBeLessThan(estimateTokens(messages));
      expect(before).toBeGreaterThanOrEqual(estimateTokens(promptView(messages, compaction)));
      const fill = compactionFills(frames).at(-1);
      expect(fill?.passId).toBe(row?.passId);
      expect(Number(fill?.tokensAfter)).toBeLessThan(before);
    } finally {
      await stub.close();
    }
  });

  /**
   * The digest pass sends the turns it folds as the *same* messages the turn
   * just sent, with the instruction appended: its request is then a prefix of
   * the previous one, and a provider that caches prefixes charges only the
   * instruction. Flattening the head into a transcript of its own would share
   * nothing with that request and pay full price for tens of thousands of
   * tokens — exactly the cost the rolling `update` exists to avoid.
   */
  const sentMessages = (body: Record<string, unknown>) =>
    body.messages as Array<Record<string, unknown>>;

  it("asks the summariser over the prefix the previous turn already sent", async () => {
    const stub = await startStub();
    const dir = tempDir();
    // A window wide enough that the loaded history stays under the line: the
    // first turn must send a plain request, and only `/compact` then folds.
    saveBuiltinSession(dir, "warm-1", {
      version: 1,
      cwd: dir,
      modelId: "p1::m1",
      messages: bulky(),
    });
    try {
      const { call } = boot(
        { builtinProviders: [provider(stub.url, 20_000)], locale: "ru" },
        dir,
      );
      await call("session/load", { sessionId: "warm-1", cwd: dir });
      await call("session/prompt", { prompt: [{ type: "text", text: "привет" }] });
      const turn = stub.bodies.at(-1)!;
      expect(turn.stream).toBe(true);

      await call("session/prompt", { prompt: [{ type: "text", text: "/compact" }] });
      const summary = stub.bodies.at(-1)!;
      // The digest pass is a plain completion, not a streamed turn.
      expect(summary.stream).not.toBe(true);

      const sent = sentMessages(summary);
      const prev = sentMessages(turn);
      expect(sent.length).toBeLessThan(prev.length);
      // Byte for byte the same tokens from the first one: cache hit.
      expect(sent.slice(0, -1)).toEqual(prev.slice(0, sent.length - 1));
      // The tool declarations are rendered ahead of the messages, so they are
      // part of that prefix: a summary sent without them shares nothing with
      // the turn's request and the whole head is billed again.
      expect(summary.tools).toEqual(turn.tools);
      expect(summary.tools).toBeTruthy();
      expect(String(sent.at(-1)?.content)).toContain("Не отвечай на переписку выше");
    } finally {
      await stub.close();
    }
  });

  it("rides a /compact on the head even when no turn ran since the restart", async () => {
    const stub = await startStub();
    const dir = tempDir();
    saveBuiltinSession(dir, "warm-3", {
      version: 1,
      cwd: dir,
      modelId: "p1::m1",
      messages: bulky(),
    });
    try {
      const { call } = boot(
        { builtinProviders: [provider(stub.url, 20_000)], locale: "ru" },
        dir,
      );
      await call("session/load", { sessionId: "warm-3", cwd: dir });
      // No turn has run in this process, so there is nothing to remember the head
      // from: the pass rebuilds it from what the session froze. A pass sent
      // without it shares no prefix with the turn that follows — full price on
      // the one request the pass exists to make cheap.
      await call("session/prompt", { prompt: [{ type: "text", text: "/compact" }] });
      const summary = stub.bodies.at(-1)!;
      expect(summary.stream).not.toBe(true);
      expect(summary.tools).toBeTruthy();
      expect(String(sentMessages(summary)[0]?.content)).toContain("Acpio");

      await call("session/prompt", { prompt: [{ type: "text", text: "привет" }] });
      const turn = stub.bodies.at(-1)!;
      expect(turn.stream).toBe(true);
      expect(summary.tools).toEqual(turn.tools);
      expect(sentMessages(summary)[0]).toEqual(sentMessages(turn)[0]);
    } finally {
      await stub.close();
    }
  });

  it("keeps the carried digest as the head of the pass's own request", async () => {
    const stub = await startStub();
    const dir = tempDir();
    const prefix = bulky();
    saveBuiltinSession(dir, "warm-2", {
      version: 1,
      cwd: dir,
      modelId: "p1::m1",
      messages: [...prefix, ...tail(20_000)],
      compaction: { summary: "прежний конспект", covered: prefix.length },
    });
    try {
      const { call } = boot(
        { builtinProviders: [provider(stub.url, 20_000)], locale: "ru" },
        dir,
      );
      await call("session/load", { sessionId: "warm-2", cwd: dir });
      await call("session/prompt", { prompt: [{ type: "text", text: "продолжай" }] });
      const turn = stub.bodies.at(-1)!;

      await call("session/prompt", { prompt: [{ type: "text", text: "/compact" }] });
      const sent = sentMessages(stub.bodies.at(-1)!);
      const prev = sentMessages(turn);
      expect(sent.length).toBeLessThan(prev.length);
      expect(sent.slice(0, -1)).toEqual(prev.slice(0, sent.length - 1));
      // The rolling pass reads the digest the previous request carried — same
      // bytes, so the head of that request stays cacheable.
      expect(String(sent[1]?.content)).toBe(String(prev[1]?.content));
      expect(String(sent[1]?.content)).toContain("прежний конспект");
    } finally {
      await stub.close();
    }
  });

  /**
   * A re-readable result the notes can replace, with `tail` exchanges after it
   * so it falls outside the verbatim end the mask always keeps.
   */
  const readStep = (chars: number, tail: number) => [
    { role: "user" as const, content: "прочитай файл" },
    {
      role: "assistant" as const,
      content: [
        { type: "tool-call" as const, toolCallId: "c1", toolName: "read", input: { path: "src/loop.ts" } },
      ],
    },
    {
      role: "tool" as const,
      content: [
        {
          type: "tool-result" as const,
          toolCallId: "c1",
          toolName: "read",
          output: { type: "text" as const, value: "д".repeat(chars) },
        },
      ],
    },
    ...Array.from({ length: tail }, (_, i) => [
      { role: "user" as const, content: `дальше ${i}` },
      { role: "assistant" as const, content: "ок" },
    ]).flat(),
  ];
  const NOTE = "[output dropped to free room";

  it("sends the notes in the same turn as the pass that moved their boundary", async () => {
    const stub = await startStub();
    const dir = tempDir();
    saveBuiltinSession(dir, "notes-1", {
      version: 1,
      cwd: dir,
      modelId: "p1::m1",
      messages: [...bulky(), ...readStep(4_000, 3)],
    });
    try {
      const { call } = boot({ builtinProviders: [provider(stub.url)], locale: "ru" }, dir);
      await call("session/load", { sessionId: "notes-1", cwd: dir });
      await call("session/prompt", { prompt: [{ type: "text", text: "привет" }] });
      const pass = stub.bodies.at(-1)!;
      expect(JSON.stringify(pass.messages)).toContain("дальше 0");
      // The boundary moved with this very pass, so the view going out now
      // already carries the note instead of the bytes.
      expect(JSON.stringify(pass.messages)).toContain(NOTE);

      await call("session/prompt", { prompt: [{ type: "text", text: "дальше" }] });
      const next = sentMessages(stub.bodies.at(-1)!);
      const prev = sentMessages(pass);
      // And the next turn only appends — the whole pass view comes from cache.
      expect(next.slice(0, prev.length)).toEqual(prev);
    } finally {
      await stub.close();
    }
  });

  it("keeps the notes across a restart", async () => {
    const stub = await startStub();
    const dir = tempDir();
    const messages = [...bulky(), ...readStep(4_000, 3)];
    // A boundary a previous pass left behind: without it the mask starts at
    // zero and every already-noted result rides back into the request.
    saveBuiltinSession(dir, "notes-2", {
      version: 1,
      cwd: dir,
      modelId: "p1::m1",
      messages,
      maskUpTo: messages.length - 3,
    });
    try {
      // A window wide enough that nothing is folded: the note can only come
      // from the restored boundary.
      const { call } = boot({ builtinProviders: [provider(stub.url, 20_000)], locale: "ru" }, dir);
      await call("session/load", { sessionId: "notes-2", cwd: dir });
      await call("session/prompt", { prompt: [{ type: "text", text: "продолжай" }] });
      expect(JSON.stringify(stub.bodies.at(-1)?.messages)).toContain(NOTE);
    } finally {
      await stub.close();
    }
  });

  /** Turns whose every step is a re-readable result — what the notes can free. */
  const reads = (count: number, chars: number) =>
    Array.from({ length: count }, (_, i) => [
      { role: "user" as const, content: `прочитай ${i}` },
      {
        role: "assistant" as const,
        content: [
          {
            type: "tool-call" as const,
            toolCallId: `c${i}`,
            toolName: "read",
            input: { path: `f${i}.ts` },
          },
        ],
      },
      {
        role: "tool" as const,
        content: [
          {
            type: "tool-result" as const,
            toolCallId: `c${i}`,
            toolName: "read",
            output: { type: "text" as const, value: "д".repeat(chars) },
          },
        ],
      },
    ]).flat();

  it("keeps the prune mode cut sticky so a quiet turn rides the cache", async () => {
    const stub = await startStub();
    const dir = tempDir();
    saveBuiltinSession(dir, "prune-1", {
      version: 1,
      cwd: dir,
      modelId: "p1::m1",
      messages: reads(6, 4_000),
    });
    try {
      // A window small against `bulky()`: the cut lands inside the history and,
      // recomputed every turn, would shift forward with each new exchange.
      const { call } = boot(
        { builtinProviders: [provider(stub.url, 3_000)], builtinContextMode: "prune", locale: "ru" },
        dir,
      );
      await call("session/load", { sessionId: "prune-1", cwd: dir });
      await call("session/prompt", { prompt: [{ type: "text", text: "раз" }] });
      const cut = sentMessages(stub.bodies.at(-1)!);
      // The head is dropped, and what is left starts at a turn boundary.
      expect(cut.length).toBeLessThan(reads(6, 4_000).length);
      expect(String(cut[0]?.content)).not.toContain("прочитай 0");

      await call("session/prompt", { prompt: [{ type: "text", text: "два" }] });
      const next = sentMessages(stub.bodies.at(-1)!);
      // The cut is recomputed only when the view outgrows the line, so this
      // turn appends to the previous request instead of rewriting it.
      expect(next.slice(0, cut.length)).toEqual(cut);
    } finally {
      await stub.close();
    }
  });

  it("compacts between the steps of one turn, not only at its boundary", async () => {
    // A turn is one `promptHistory` call, so its own growth was the one place
    // the threshold never looked: chat c24d5224 rode its line for twenty
    // minutes. Here the stored history sits under the line and the turn's own
    // tool result is what crosses it — the pass has to happen mid-turn.
    let requests = 0;
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        requests += 1;
        const parsed = JSON.parse(body) as Record<string, unknown>;
        if (!parsed.stream) {
          // The digest pass: a plain completion, same shape as the stub's.
          res.setHeader("content-type", "application/json");
          res.end(
            JSON.stringify({
              id: "c1",
              object: "chat.completion",
              created: 0,
              model: "stub",
              choices: [{ index: 0, message: { role: "assistant", content: "конспект" }, finish_reason: "stop" }],
              usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
            }),
          );
          return;
        }
        res.setHeader("content-type", "text/event-stream");
        const chunk = (payload: Record<string, unknown>) => `data: ${JSON.stringify(payload)}\n\n`;
        if (requests === 1) {
          res.write(
            chunk({
              id: "c1",
              object: "chat.completion.chunk",
              created: 0,
              model: "stub",
              choices: [
                {
                  index: 0,
                  delta: {
                    role: "assistant",
                    tool_calls: [
                      {
                        index: 0,
                        id: "call-1",
                        type: "function",
                        // The turn's own growth: this result is what pushes the
                        // view over the line, mid-turn.
                        function: { name: "bash", arguments: '{"command":"echo hi"}' },
                      },
                    ],
                  },
                  finish_reason: null,
                },
              ],
            }),
          );
          res.write(
            chunk({
              id: "c1",
              object: "chat.completion.chunk",
              created: 0,
              model: "stub",
              choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
              // The provider's own count of the step: past the line, which is
              // what asks the host for a pass before the next call.
              usage: { prompt_tokens: 5_000, completion_tokens: 1, total_tokens: 5_001 },
            }),
          );
          res.write("data: [DONE]\n\n");
          res.end();
          return;
        }
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: { role: "assistant", content: "готово" }, finish_reason: null }],
          }),
        );
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
            usage: { prompt_tokens: 5_000, completion_tokens: 1, total_tokens: 5_001 },
          }),
        );
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("stub did not bind a port");

    const dir = tempDir();
    // Under the line (20% of 20k = 4k tokens ≈ 16k chars) and with a small turn
    // boundary at its tail, so the pass has somewhere to cut.
    saveBuiltinSession(dir, "mid-1", {
      version: 1,
      cwd: dir,
      modelId: "p1::m1",
      messages: [
        { role: "user", content: `начало: ${"д".repeat(8_000)}` },
        { role: "assistant", content: "принято" },
        { role: "user", content: `ещё: ${"д".repeat(4_000)}` },
        { role: "assistant", content: "ок" },
        { role: "user", content: "проверь" },
        { role: "assistant", content: "да" },
      ],
    });
    // The host's terminal is what answers the step's tool call: a ~1.5K-token
    // result, which on top of the history is what crosses the line.
    const answerHost = (method: string): unknown => {
      if (method === "session/request_permission") {
        return { outcome: { outcome: "selected", optionId: "allow" } };
      }
      if (method === "terminal/create") return { terminalId: "t1" };
      if (method === "terminal/wait_for_exit") return { exitCode: 0 };
      if (method === "terminal/output") return { output: `${'д'.repeat(6_000)}\n` };
      return {};
    };
    try {
      const { call, frames } = boot(
        {
          builtinProviders: [provider(`http://127.0.0.1:${address.port}/v1`, 20_000)],
          // A line of 20% of the window = 4K tokens: the stored history sits
          // under it, so a pass at the turn's boundary would have nothing to do.
          builtinCompactionThresholdPercent: 20,
          locale: "ru",
        },
        dir,
        answerHost,
      );
      await call("session/load", { sessionId: "mid-1", cwd: dir });
      const res = await call<{ stopReason: string }>("session/prompt", {
        prompt: [{ type: "text", text: "сделай" }],
      });

      const row = compactionRows(frames).at(-1);
      expect(row).toBeTruthy();
      expect(row?.manual).toBe(false);
      expect(row?.summary).toBe("конспект");
      // The follow-up carries the provider's own count of the request the pass
      // left behind (this stub bills the same 5 000 for every call, so the number
      // itself is not what proves the squeeze), and the turn still finished its
      // answer on top of the digest.
      const fill = compactionFills(frames).at(-1);
      expect(fill?.passId).toBe(row?.passId);
      expect(Number(fill?.tokensAfter)).toBe(5_000);
      expect(res.stopReason).toBe("end_turn");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("compacts on the provider's own count, not only on the estimate", async () => {
    // Chat 9590a5eb: `estimateTokens` reads JSON chars / 4 and ran 20% low on a
    // Russian, tool-heavy history — the provider billed 258 133 while the
    // estimate said 200 135 — so a 20% line fired at 26% of the window. Here
    // the stored history is well under the line by the estimate and past it by
    // the count the provider reports: the pass has to run on that count.
    let requests = 0;
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        requests += 1;
        const parsed = JSON.parse(body) as Record<string, unknown>;
        if (!parsed.stream) {
          res.setHeader("content-type", "application/json");
          res.end(
            JSON.stringify({
              id: "c1",
              object: "chat.completion",
              created: 0,
              model: "stub",
              choices: [
                { index: 0, message: { role: "assistant", content: "конспект" }, finish_reason: "stop" },
              ],
              usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
            }),
          );
          return;
        }
        res.setHeader("content-type", "text/event-stream");
        const chunk = (payload: Record<string, unknown>) => `data: ${JSON.stringify(payload)}\n\n`;
        if (requests === 1) {
          res.write(
            chunk({
              id: "c1",
              object: "chat.completion.chunk",
              created: 0,
              model: "stub",
              choices: [
                {
                  index: 0,
                  delta: {
                    role: "assistant",
                    tool_calls: [
                      {
                        index: 0,
                        id: "call-1",
                        type: "function",
                        function: { name: "bash", arguments: '{"command":"echo hi"}' },
                      },
                    ],
                  },
                  finish_reason: null,
                },
              ],
            }),
          );
          res.write(
            chunk({
              id: "c1",
              object: "chat.completion.chunk",
              created: 0,
              model: "stub",
              choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
              // The provider's own count: past the 20% line of a 20k window,
              // while the messages it counted estimate at ~1k tokens.
              usage: { prompt_tokens: 5_000, completion_tokens: 1, total_tokens: 5_001 },
            }),
          );
          res.write("data: [DONE]\n\n");
          res.end();
          return;
        }
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: { role: "assistant", content: "готово" }, finish_reason: null }],
          }),
        );
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
            usage: { prompt_tokens: 5_000, completion_tokens: 1, total_tokens: 5_001 },
          }),
        );
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("stub did not bind a port");

    const dir = tempDir();
    saveBuiltinSession(dir, "count-1", {
      version: 1,
      cwd: dir,
      modelId: "p1::m1",
      messages: [
        { role: "user", content: `начало: ${"д".repeat(4_000)}` },
        { role: "assistant", content: "принято" },
        { role: "user", content: "проверь" },
        { role: "assistant", content: "да" },
      ],
    });
    const answerHost = (method: string): unknown => {
      if (method === "session/request_permission") {
        return { outcome: { outcome: "selected", optionId: "allow" } };
      }
      if (method === "terminal/create") return { terminalId: "t1" };
      if (method === "terminal/wait_for_exit") return { exitCode: 0 };
      if (method === "terminal/output") return { output: "ok\n" };
      return {};
    };
    try {
      const { call, frames } = boot(
        {
          builtinProviders: [provider(`http://127.0.0.1:${address.port}/v1`, 20_000)],
          builtinCompactionThresholdPercent: 20,
          locale: "ru",
        },
        dir,
        answerHost,
      );
      await call("session/load", { sessionId: "count-1", cwd: dir });
      const res = await call<{ stopReason: string }>("session/prompt", {
        prompt: [{ type: "text", text: "сделай" }],
      });

      const row = compactionRows(frames).at(-1);
      expect(row).toBeTruthy();
      expect(row?.manual).toBe(false);
      expect(row?.summary).toBe("конспект");
      expect(res.stopReason).toBe("end_turn");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("remembers the digest of a pass whose view carries a tool picture", async () => {
    // Chat 9590a5eb: every screenshot a tool result carried lands in the view as
    // its own user message, and the mid-turn pass refused to store its digest
    // whenever one was there. The next turn then started from the pre-squeeze
    // boundary again, re-sent the whole history and ran the pass a second time —
    // measured on the real chat: two passes over 1505..1797/1799 and two reads
    // with 9% of the prompt cached (104k and 106k tokens at full price).
    const PNG =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const mcp = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const msg = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { id: number; method: string };
        const results: Record<string, unknown> = {
          initialize: { protocolVersion: "2024-11-05", capabilities: {} },
          "tools/list": {
            tools: [
              {
                name: "get_screenshot",
                description: "Render the model",
                inputSchema: { type: "object", properties: {} },
                annotations: { readOnlyHint: true },
              },
            ],
          },
          "tools/call": {
            content: [
              { type: "text", text: "rendered" },
              { type: "image", data: PNG, mimeType: "image/png" },
            ],
          },
        };
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: results[msg.method] }));
      });
    });
    await new Promise<void>((resolve) => mcp.listen(0, "127.0.0.1", resolve));
    const address = mcp.address();
    if (!address || typeof address === "string") throw new Error("mcp did not bind a port");
    const session = `note-mid-${Date.now()}`;
    const stub = await midTurnPass(session, 2, "mcp__cad_get_screenshot");
    const dir = tempDir();
    // A history well under the 4k line (20% of 20k): the pass that the turn's
    // own step triggers is the first one this chat needs.
    saveBuiltinSession(dir, session, {
      version: 1,
      cwd: dir,
      modelId: "p1::m1",
      messages: [
        { role: "user", content: `начало: ${"д".repeat(1_000)}` },
        { role: "assistant", content: "принято" },
        { role: "user", content: "проверь" },
        { role: "assistant", content: "да" },
      ],
    });
    try {
      const { call, frames } = boot(
        {
          builtinProviders: [provider(stub.url, 20_000)],
          builtinCompactionThresholdPercent: 20,
          locale: "ru",
        },
        dir,
        // The host's terminal answers the second step with a short result: long
        // enough to be a step, short enough to leave the squeezed view under
        // the line.
        (method: string): unknown => {
          if (method === "session/request_permission") {
            return { outcome: { outcome: "selected", optionId: "allow" } };
          }
          if (method === "terminal/create") return { terminalId: "t1" };
          if (method === "terminal/wait_for_exit") return { exitCode: 0 };
          if (method === "terminal/output") return { output: `${"д".repeat(1_500)}\n` };
          return {};
        },
      );
      await call("session/load", {
        sessionId: session,
        cwd: dir,
        mcpServers: [{ name: "cad", url: `http://127.0.0.1:${address.port}/mcp` }],
      });
      await call("session/prompt", { prompt: [{ type: "text", text: "сделай" }] });

      expect(compactionRows(frames).length).toBeGreaterThanOrEqual(1);
      // The digest the pass paid for is the state the next turn starts from.
      const stored = loadBuiltinSession(dir, session);
      expect(stored?.compaction?.summary).toBe("конспект");
      expect(stored?.compaction?.covered ?? 0).toBeGreaterThan(0);

      // And the next turn rides it instead of folding the same bytes again: any
      // later pass starts where the stored one ended (chat 9590a5eb paid for two
      // passes over the same prefix, 104k and 106k tokens at full price).
      await call("session/prompt", { prompt: [{ type: "text", text: "ещё" }] });
      const rows = compactionRows(frames);
      for (const [i, row] of rows.entries()) {
        if (i > 0) expect(row.coveredBefore).toBe(rows[i - 1]!.coveredAfter);
      }
      // One digest ask per fold, and none over a prefix already covered.
      expect(stub.bodies.filter((body) => body.stream !== true)).toHaveLength(rows.length);
    } finally {
      await stub.close();
      await new Promise<void>((resolve) => mcp.close(() => resolve()));
    }
  });

  /**
   * A chat with one pass between its steps, and everything it put on the wire.
   * Same shape as the mid-turn test above: the history sits under the line and
   * the step's own tool result is what crosses it.
   */
  async function midTurnPass(
    session: string,
    /** Tool calls the stub makes before it answers: each adds a step to the turn. */
    toolSteps = 1,
    /** A tool the first step calls instead of `bash` — a picture-returning one. */
    firstTool?: string,
  ): Promise<{
    url: string;
    bodies: Array<Record<string, unknown>>;
    close(): Promise<void>;
  }> {
    let step = 0;
    const bodies: Array<Record<string, unknown>> = [];
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        const parsed = JSON.parse(body) as Record<string, unknown>;
        bodies.push(parsed);
        if (!parsed.stream) {
          res.setHeader("content-type", "application/json");
          res.end(
            JSON.stringify({
              id: "c1",
              object: "chat.completion",
              created: 0,
              model: "stub",
              choices: [
                { index: 0, message: { role: "assistant", content: "конспект" }, finish_reason: "stop" },
              ],
              usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
            }),
          );
          return;
        }
        step += 1;
        res.setHeader("content-type", "text/event-stream");
        const chunk = (payload: Record<string, unknown>) => `data: ${JSON.stringify(payload)}\n\n`;
        if (step <= toolSteps) {
          res.write(
            chunk({
              id: "c1",
              object: "chat.completion.chunk",
              created: 0,
              model: "stub",
              choices: [
                {
                  index: 0,
                  delta: {
                    role: "assistant",
                    tool_calls: [
                      {
                        index: 0,
                        id: `call-${step}`,
                        type: "function",
                        function:
                          step === 1 && firstTool
                            ? { name: firstTool, arguments: "{}" }
                            : { name: "bash", arguments: '{"command":"echo hi"}' },
                      },
                    ],
                  },
                  finish_reason: null,
                },
              ],
            }),
          );
          res.write(
            chunk({
              id: "c1",
              object: "chat.completion.chunk",
              created: 0,
              model: "stub",
              choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
              // Past the line (20% of 20k), which is what asks for a pass.
              usage: { prompt_tokens: 5_000, completion_tokens: 1, total_tokens: 5_001 },
            }),
          );
          res.write("data: [DONE]\n\n");
          res.end();
          return;
        }
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: { role: "assistant", content: "готово" }, finish_reason: null }],
          }),
        );
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
            usage: { prompt_tokens: 5_000, completion_tokens: 1, total_tokens: 5_001 },
          }),
        );
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    void session;
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("stub did not bind a port");
    return {
      url: `http://127.0.0.1:${address.port}/v1`,
      bodies,
      close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    };
  }

  /** The host answers the step's tool call — and is the only watcher of the drift card. */
  const midTurnHost =
    (cards: string[]) =>
    (method: string, params?: Record<string, unknown>): unknown => {
      if (method === "builtin/context_drift") {
        cards.push(method);
        return {
          outcome: {
            outcome: "answered",
            answers: [{ questionId: "drift", selectedOptionIds: ["continue"] }],
          },
        };
      }
      if (method === "session/request_permission") {
        return { outcome: { outcome: "selected", optionId: "allow" } };
      }
      if (method === "terminal/create") return { terminalId: "t1" };
      if (method === "terminal/wait_for_exit") return { exitCode: 0 };
      if (method === "terminal/output") return { output: `${"д".repeat(6_000)}\n` };
      return {};
    };

  const saveMidTurnSession = (dir: string, session: string) =>
    saveBuiltinSession(dir, session, {
      version: 1,
      cwd: dir,
      modelId: "p1::m1",
      messages: [
        { role: "user", content: `начало: ${"д".repeat(8_000)}` },
        { role: "assistant", content: "принято" },
        { role: "user", content: `ещё: ${"д".repeat(4_000)}` },
        { role: "assistant", content: "ок" },
        { role: "user", content: "проверь" },
        { role: "assistant", content: "да" },
      ],
    });

  it("does not ask the reader about the break its own pass made", async () => {
    // The digest ask is a shortened head by construction (the covered prefix
    // plus the instruction), and the request behind the pass carries the new
    // digest. Neither is a move the reader can refuse: the pass they just got a
    // row about is the cause, and "stop the turn" would only mean stopping.
    // Chat 62eba797 drew "совпало 245 из 416" over a request its provider
    // answered from cache in full.
    // A fresh id per run: the head the wire log remembers for a chat outlives
    // the process, and this one carries the temp folder it was built in.
    const session = `drift-mid-${Date.now()}`;
    const stub = await midTurnPass(session);
    const dir = tempDir();
    saveMidTurnSession(dir, session);
    const cards: string[] = [];
    try {
      const { call, frames } = boot(
        {
          builtinProviders: [provider(stub.url, 20_000)],
          builtinCompactionThresholdPercent: 20,
          diagnosticsContextDrift: true,
          locale: "ru",
        },
        dir,
        midTurnHost(cards),
      );
      await call("session/load", { sessionId: session, cwd: dir });
      await call("session/prompt", { prompt: [{ type: "text", text: "сделай" }] });

      expect(compactionRows(frames)).toHaveLength(1);
      expect(cards).toEqual([]);
    } finally {
      await stub.close();
    }
  });

  it("carries the digest its own pass wrote into the next turn", async () => {
    // The mid-turn digest used to be this turn's alone, so the next turn folded
    // the same prefix again and paid for the tail a second time at full price
    // (chat 62eba797: 99 471 then 106 173 tokens, both with `cached` 0).
    const session = `carry-mid-${Date.now()}`;
    const stub = await midTurnPass(session);
    const dir = tempDir();
    saveMidTurnSession(dir, session);
    const cards: string[] = [];
    const digestAsks = () => stub.bodies.filter((body) => body.stream !== true);
    try {
      const { call, frames } = boot(
        {
          builtinProviders: [provider(stub.url, 20_000)],
          builtinCompactionThresholdPercent: 20,
          diagnosticsContextDrift: true,
          locale: "ru",
        },
        dir,
        midTurnHost(cards),
      );
      await call("session/load", { sessionId: session, cwd: dir });
      await call("session/prompt", { prompt: [{ type: "text", text: "сделай" }] });
      expect(compactionRows(frames)).toHaveLength(1);
      expect(digestAsks()).toHaveLength(1);

      await call("session/prompt", { prompt: [{ type: "text", text: "дальше" }] });

      // Every pass continues from where the previous one stopped, and its digest
      // is what the next turn sends — no pass re-reads a prefix it already covers.
      const rows = compactionRows(frames);
      for (const [i, row] of rows.entries()) {
        if (i > 0) expect(row.coveredBefore).toBe(rows[i - 1]!.coveredAfter);
      }
      expect(digestAsks()).toHaveLength(rows.length);
      const next = sentMessages(stub.bodies.at(-1)!);
      expect(String(next[1]?.content)).toContain("конспект");
      expect(cards).toEqual([]);
    } finally {
      await stub.close();
    }
  });

  it("carries the digest a loaded chat already has into the pass between steps", async () => {
    // A chat that resumes with a digest sends the folded head, not the stored
    // transcript: its view starts with the digest and its indices count view
    // messages. The pass between steps measured its cut against a state it did
    // not have, declared the covered prefix unfolded, asked the summariser to
    // re-read the digest it had already written — and, when the fold no longer
    // fit, fell back to a bare prune that sent the whole tail at full price.
    // Chat 9590a5eb: 7 of its 10 passes reported `coveredBefore: 0` and every
    // long turn ended on a request whose head the provider had never seen.
    const session = `carry-folded-${Date.now()}`;
    const stub = await midTurnPass(session);
    const dir = tempDir();
    saveBuiltinSession(dir, session, {
      version: 1,
      cwd: dir,
      modelId: "p1::m1",
      messages: [
        { role: "user", content: `начало: ${"д".repeat(8_000)}` },
        { role: "assistant", content: "принято" },
        { role: "user", content: `ещё: ${"е".repeat(4_000)}` },
        { role: "assistant", content: "ок" },
        { role: "user", content: `третий: ${"т".repeat(4_000)}` },
        { role: "assistant", content: "хорошо" },
        { role: "user", content: "проверь" },
        { role: "assistant", content: "да" },
      ],
      // The chat resumes already folded: the first two messages are the digest,
      // and the tail past them is longer than the budget the pass keeps verbatim,
      // so there is something left for it to fold.
      compaction: { summary: "прежний конспект", covered: 2 },
    });
    try {
      const { call, frames } = boot(
        {
          builtinProviders: [provider(stub.url, 20_000)],
          builtinCompactionThresholdPercent: 20,
          // The verbatim tail a real chat keeps under a 20% line: wide enough
          // for the pass to have something to fold past the digest.
          builtinKeepRecentPercent: 10,
          locale: "ru",
        },
        dir,
        midTurnHost([]),
      );
      await call("session/load", { sessionId: session, cwd: dir });
      await call("session/prompt", { prompt: [{ type: "text", text: "сделай" }] });

      const row = compactionRows(frames).at(-1);
      expect(row).toBeTruthy();
      // The pass knows what it is folding: the digest that heads this view.
      expect(Number(row?.coveredBefore)).toBe(2);
      // Its cut counts the digest on top of the prefix the old one stood for.
      expect(Number(row?.coveredAfter)).toBeGreaterThan(2);

      // The request the pass hands the next step still opens on a digest, and
      // the messages it folded are not sent again.
      const after = sentMessages(stub.bodies.at(-1)!);
      expect(String(after[1]?.content)).toContain("конспект");
      expect(after.some((message) => String(message.content).includes("ещё:"))).toBe(false);

      // And that state is the chat's from now on: the next turn starts from it
      // instead of folding the same messages a second time.
      const stored = loadBuiltinSession(dir, session);
      expect(stored?.compaction?.covered).toBeGreaterThan(2);
    } finally {
      await stub.close();
    }
  });

  it("folds a fresh chat's first long turn again and again at step boundaries", async () => {
    // One prompt and a long run of tool steps: the only user message sits at
    // index 0, so a pass could look for a turn boundary and find none. Chat
    // f04e8e54 rode a single turn for 70 minutes: one pass at its start, then
    // 604 284 tokens against the 200 000 line, because the between-steps pass
    // ran at most once per turn and only cut at a user message.
    const session = `fresh-mid-${Date.now()}`;
    const stub = await midTurnPass(session, 3);
    const dir = tempDir();
    saveBuiltinSession(dir, session, { version: 1, cwd: dir, modelId: "p1::m1", messages: [] });
    const cards: string[] = [];
    const digestAsks = () => stub.bodies.filter((body) => body.stream !== true);
    try {
      const { call, frames } = boot(
        {
          builtinProviders: [provider(stub.url, 20_000)],
          builtinCompactionThresholdPercent: 20,
          diagnosticsContextDrift: true,
          locale: "ru",
        },
        dir,
        midTurnHost(cards),
      );
      await call("session/load", { sessionId: session, cwd: dir });
      await call("session/prompt", { prompt: [{ type: "text", text: "сделай" }] });

      const rows = compactionRows(frames);
      expect(rows.length).toBeGreaterThanOrEqual(2);
      expect(digestAsks()).toHaveLength(rows.length);
      for (const [i, row] of rows.entries()) {
        expect(Number(row.coveredAfter)).toBeGreaterThan(Number(row.coveredBefore));
        if (i > 0) expect(row.coveredBefore).toBe(rows[i - 1]!.coveredAfter);
      }
      // The stored digest boundary names a step's assistant message, not a
      // user turn: the next turn has to continue from that same index.
      const stored = loadBuiltinSession(dir, session);
      const covered = stored?.compaction?.covered ?? 0;
      expect(covered).toBeGreaterThan(0);
      expect(stored?.messages[covered]?.role).toBe("assistant");
      // The final step still carries its tool result, and the pass's own
      // rewrite never became a drift the reader has to answer for.
      const last = sentMessages(stub.bodies.at(-1)!);
      expect(last.some((message) => message.role === "tool")).toBe(true);
      expect(cards).toEqual([]);
    } finally {
      await stub.close();
    }
  });

  it("folds again between the steps of one turn when the view crosses the line again", async () => {
    // The pass hands the loop a chain of its own making: the digest plus the
    // verbatim tail. Each later pass has to measure its cut against that view
    // (the digest at index 0, the turn's steps after it) and map it back into
    // stored indices — otherwise it folds the same prefix again or slices the
    // turn's own steps away (chat 0be3205c read 5 messages instead of 2).
    const session = `double-mid-${Date.now()}`;
    const stub = await midTurnPass(session, 3);
    const dir = tempDir();
    saveMidTurnSession(dir, session);
    const cards: string[] = [];
    const digestAsks = () => stub.bodies.filter((body) => body.stream !== true);
    try {
      const { call, frames } = boot(
        {
          builtinProviders: [provider(stub.url, 20_000)],
          builtinCompactionThresholdPercent: 20,
          diagnosticsContextDrift: true,
          locale: "ru",
        },
        dir,
        midTurnHost(cards),
      );
      await call("session/load", { sessionId: session, cwd: dir });
      await call("session/prompt", { prompt: [{ type: "text", text: "сделай" }] });

      const rows = compactionRows(frames);
      expect(rows.length).toBeGreaterThanOrEqual(2);
      expect(digestAsks()).toHaveLength(rows.length);
      for (const [i, row] of rows.entries()) {
        if (i > 0) expect(row.coveredBefore).toBe(rows[i - 1]!.coveredAfter);
        expect(Number(row.coveredAfter)).toBeGreaterThan(Number(row.coveredBefore));
      }
      // The chain never shrinks back to the digest alone, and the last request
      // still carries the tool result of the step that ran after the pass.
      const last = sentMessages(stub.bodies.at(-1)!);
      expect(last.length).toBeGreaterThan(2);
      expect(last.some((message) => message.role === "tool")).toBe(true);
      expect(cards).toEqual([]);
    } finally {
      await stub.close();
    }
  });
});

describe("tool result offload", () => {
  it("keeps a result the turn already sent verbatim on the next turn", async () => {
    // The pass decides only what has not crossed the wire yet. The boundary it
    // reads (`offloadUpTo`) used to move at the NEXT turn's `promptHistory`,
    // and that reads it before the pass runs — so everything one turn appended
    // stood "undecided" for exactly one turn, and the next turn archived it in
    // the middle of a prompt the provider had already cached: chat 304f9398
    // matched 3 of 87 messages and paid 62 718 tokens again for a
    // `gitea_get_pull` answer it had sent in full; chat c051bfac did the same
    // at message 3 of 27, cached 0 of 43 360.
    const big = "Б".repeat(20_000);
    let requests = 0;
    const bodies: Array<{ messages?: Array<Record<string, unknown>> }> = [];
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        requests += 1;
        bodies.push(JSON.parse(body) as { messages?: Array<Record<string, unknown>> });
        res.setHeader("content-type", "text/event-stream");
        const chunk = (payload: Record<string, unknown>) => `data: ${JSON.stringify(payload)}\n\n`;
        const delta = (message: Record<string, unknown>) => ({
          id: "c1",
          object: "chat.completion.chunk",
          created: 0,
          model: "stub",
          choices: [{ index: 0, delta: message, finish_reason: null }],
        });
        if (requests === 1) {
          // One bulky tool answer: it goes out in full in the very next step.
          res.write(
            chunk(
              delta({
                role: "assistant",
                tool_calls: [
                  {
                    index: 0,
                    id: "call-1",
                    type: "function",
                    function: { name: "bash", arguments: '{"command":"echo hi"}' },
                  },
                ],
              }),
            ),
          );
        } else {
          res.write(chunk(delta({ role: "assistant", content: "готово" })));
        }
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: {}, finish_reason: requests === 1 ? "tool_calls" : "stop" }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
        );
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("stub did not bind a port");
    const dir = tempDir();
    try {
      const { call } = boot(
        {
          builtinProviders: [
            {
              id: "p1",
              name: "Relay",
              url: `http://127.0.0.1:${address.port}/v1`,
              apiKey: "",
              // A window nothing can fill: the offload pass is the only tier
              // in play, so a rewritten message is the boundary's doing.
              models: [{ id: "m1", label: "M1", contextWindow: 1_000_000 }],
            },
          ],
          // Well under the 20 000-char answer: it is archivable by size alone.
          builtinOffloadToolResultTokens: 100,
        },
        dir,
        (method) => {
          if (method === "session/request_permission") {
            return { outcome: { outcome: "selected", optionId: "allow_once" } };
          }
          if (method === "terminal/create") return { terminalId: "t1" };
          if (method === "terminal/output") return { output: big };
          return {};
        },
      );
      await call<{ sessionId: string }>("session/new", { cwd: dir });
      const text = (body: { messages?: Array<Record<string, unknown>> } | undefined) => {
        const message = (body?.messages ?? []).find((entry) => entry.role === "tool");
        return String(message?.content ?? "");
      };
      expect(
        (await call<{ stopReason: string }>("session/prompt", { prompt: [{ type: "text", text: "hi" }] }))
          .stopReason,
      ).toBe("end_turn");
      // Sent in full by the step that followed the call — that is the byte
      // sequence the provider cached and billed.
      expect(text(bodies[1])).toContain("ББББ");

      expect(
        (await call<{ stopReason: string }>("session/prompt", {
          prompt: [{ type: "text", text: "ещё" }],
        })).stopReason,
      ).toBe("end_turn");
      // The next turn may not archive what the previous one already sent: a
      // citation here moves every message after it and the tail is re-read.
      expect(text(bodies[2])).not.toContain("[offloaded file=");
      expect(text(bodies[2])).toContain("ББББ");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("seals a restored history whatever boundary the file carries", async () => {
    // The file can sit behind the wire: a batch of tool answers is persisted
    // with the seal of the request that came before it, so a crash leaves
    // `messages` ahead of `offloadUpTo`. Chat c4e7abfc came back at 55
    // messages with a boundary of 2, and the resumed turn archived a
    // `gitea_get_pull` answer it had sent in full — 3 of 73 messages matched
    // and 54 055 tokens were billed again. What the file holds has already
    // been on the wire: the restore seals all of it.
    const big = "Б".repeat(20_000);
    const bodies: Array<{ messages?: Array<Record<string, unknown>> }> = [];
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        bodies.push(JSON.parse(body) as { messages?: Array<Record<string, unknown>> });
        res.setHeader("content-type", "text/event-stream");
        const chunk = (payload: Record<string, unknown>) => `data: ${JSON.stringify(payload)}\n\n`;
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [
              { index: 0, delta: { role: "assistant", content: "продолжил" }, finish_reason: null },
            ],
          }),
        );
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
        );
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("stub did not bind a port");
    const dir = tempDir();
    try {
      saveBuiltinSession(dir, "s-behind", {
        version: 1,
        cwd: dir,
        modelId: "m1",
        messages: [
          { role: "user", content: [{ type: "text", text: "hi" }] },
          {
            role: "assistant",
            content: [
              { type: "tool-call", toolCallId: "call-1", toolName: "bash", input: { command: "echo hi" } },
            ],
          },
          {
            role: "tool",
            content: [
              { type: "tool-result", toolCallId: "call-1", toolName: "bash", output: { type: "text", value: big } },
            ],
          },
          { role: "assistant", content: [{ type: "text", text: "готово" }] },
        ],
        // The boundary the crashing process left: two messages sealed, four in
        // the file, all four already sent.
        offloadUpTo: 2,
      } as never);
      const { call } = boot(
        {
          builtinProviders: [
            {
              id: "p1",
              name: "Relay",
              url: `http://127.0.0.1:${address.port}/v1`,
              apiKey: "",
              models: [{ id: "m1", label: "M1", contextWindow: 1_000_000 }],
            },
          ],
          // Archivable by size alone, as in the chat that broke.
          builtinOffloadToolResultTokens: 100,
        },
        dir,
      );
      await call("session/load", { sessionId: "s-behind", cwd: dir });
      expect(
        (await call<{ stopReason: string }>("session/prompt", { prompt: [{ type: "text", text: "дальше" }] }))
          .stopReason,
      ).toBe("end_turn");
      const tool = (bodies[0]?.messages ?? []).find((entry) => entry.role === "tool");
      // The first request after the restore repeats bytes the provider has
      // cached — a citation here moves every message after it.
      expect(String(tool?.content)).not.toContain("[offloaded file=");
      expect(String(tool?.content)).toContain("ББББ");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("builtin session store", () => {
  const sample = {
    version: 1 as const,
    cwd: "/w",
    modelId: "m1",
    messages: [{ role: "user" as const, content: [{ type: "text" as const, text: "hi" }] }],
  };

  it("round-trips a saved conversation", () => {
    const dir = tempDir();
    saveBuiltinSession(dir, "s-1", sample);
    expect(loadBuiltinSession(dir, "s-1")).toEqual(sample);
  });

  it("keeps the skills half of the prompt a chat started with", () => {
    const dir = tempDir();
    const withSkills = {
      ...sample,
      promptSkills: { section: "\nSkills active by default:\n--- lazy ---\nbody", supersedes: ["smallest-change"] },
    };
    saveBuiltinSession(dir, "s-skills", withSkills);
    expect(loadBuiltinSession(dir, "s-skills")).toEqual(withSkills);

    // A half-written block reads as none: the transport then freezes a fresh one.
    saveBuiltinSession(dir, "s-broken", {
      ...sample,
      promptSkills: { section: 1, supersedes: "smallest-change" } as never,
    });
    expect(loadBuiltinSession(dir, "s-broken")?.promptSkills).toBeUndefined();
  });

  it("keeps the settings the head was written from, and drops a broken one", () => {
    const dir = tempDir();
    const frozen = {
      locale: "ru",
      replyLanguage: "en" as const,
      thinking: "low" as const,
      planTool: false,
      outsideCwd: true,
      markdownImages: false,
      extraInstructions: "Think briefly.",
      servers: ["fs", "git"],
      contextMode: "prune" as const,
      pruneReasoning: "drop" as const,
      respectReasoningHistory: false,
      subagents: { enabled: true, allowAdhoc: false, agents: [] },
    };
    saveBuiltinSession(dir, "s-head", { ...sample, promptHead: frozen });
    expect(loadBuiltinSession(dir, "s-head")?.promptHead).toEqual(frozen);

    // One broken field and the whole head is none: the next turn writes it
    // again instead of resuming on half a prompt.
    saveBuiltinSession(dir, "s-head-broken", {
      ...sample,
      promptHead: { ...frozen, servers: "fs" } as never,
    });
    expect(loadBuiltinSession(dir, "s-head-broken")?.promptHead).toBeUndefined();
  });

  it("keeps the declarations the chat sent, and drops a half-written list", () => {
    const dir = tempDir();
    const decls = [
      {
        server: "fs",
        tool: "render",
        qualifiedName: "mcp__fs_render",
        description: "Render a file.",
        inputSchema: { type: "object", properties: { path: { type: "string" } } },
        readOnly: true,
      },
    ];
    saveBuiltinSession(dir, "s-tools", { ...sample, promptTools: decls });
    expect(loadBuiltinSession(dir, "s-tools")?.promptTools).toEqual(decls);

    // One broken declaration and the whole list is none: the next turn writes
    // it again from the servers rather than sending a head nobody cached.
    saveBuiltinSession(dir, "s-tools-broken", {
      ...sample,
      promptTools: [{ ...decls[0], readOnly: "yes" }] as never,
    });
    expect(loadBuiltinSession(dir, "s-tools-broken")?.promptTools).toBeUndefined();
  });

  it("keeps the echo decision the history was sent with, and drops a broken one", () => {
    const dir = tempDir();
    saveBuiltinSession(dir, "s-echo", { ...sample, echoReasoning: false });
    expect(loadBuiltinSession(dir, "s-echo")?.echoReasoning).toBe(false);
    saveBuiltinSession(dir, "s-echo-on", { ...sample, echoReasoning: true });
    expect(loadBuiltinSession(dir, "s-echo-on")?.echoReasoning).toBe(true);
    // Anything but a boolean reads as "not decided": the next request asks the
    // transcript instead of trusting a hand-edited file.
    saveBuiltinSession(dir, "s-echo-broken", { ...sample, echoReasoning: "yes" as never });
    expect(loadBuiltinSession(dir, "s-echo-broken")?.echoReasoning).toBeUndefined();
  });

  it("starts fresh on a corrupt file instead of throwing", () => {
    const dir = tempDir();
    saveBuiltinSession(dir, "s-1", sample);
    writeFileSync(join(dir, "s-1.json"), "{not json", "utf8");
    expect(loadBuiltinSession(dir, "s-1")).toBeUndefined();
  });

  it("never writes outside the state directory", () => {
    const dir = tempDir();
    expect(isValidSessionId("../../evil")).toBe(false);
    expect(isValidSessionId("01a0c607-8001-7768-844b-f0d6f97bd59e")).toBe(true);
    expect(() => saveBuiltinSession(dir, "../../evil", sample)).toThrow(/Некорректный id/);
    expect(loadBuiltinSession(dir, "../../evil")).toBeUndefined();
  });

  // A restored chat must send the picture the earlier turn was answered with:
  // swapping it for a note rewrote `messages[3]` of chat 8294560b at 11:12 and
  // the provider billed the whole history after it again. The session file stays
  // small — the bytes live beside it — but the message keeps its shape.
  it("keeps image bytes out of the session file and gives them back whole", () => {
    const dir = tempDir();
    saveBuiltinSession(dir, "s-img", {
      version: 1,
      cwd: "/w",
      modelId: "m1",
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "вот скриншот" },
            { type: "file", mediaType: "image/png", data: "QUJD" },
          ],
        },
        { role: "assistant", content: [{ type: "text", text: "вижу" }] },
        { role: "user", content: [{ type: "text", text: "а теперь?" }] },
      ],
    });
    // The JSON carries a reference, not the bytes: one screenshot per turn
    // must not put megabytes into the file a reload parses.
    const onDisk = readFileSync(join(dir, "s-img.json"), "utf8");
    expect(onDisk).not.toContain("QUJD");
    expect(onDisk).toContain("session-images/s-img-0-1.png");
    // And a reload puts the very same bytes back in front of the model.
    expect(loadBuiltinSession(dir, "s-img")?.messages).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: "вот скриншот" },
          { type: "file", mediaType: "image/png", data: "QUJD", path: "session-images/s-img-0-1.png" },
        ],
      },
      { role: "assistant", content: [{ type: "text", text: "вижу" }] },
      { role: "user", content: [{ type: "text", text: "а теперь?" }] },
    ]);
    // A picture somebody deleted from disk reads as the note older sessions
    // already carry, instead of a broken part on the wire.
    rmSync(join(dir, "session-images"), { recursive: true, force: true });
    expect(loadBuiltinSession(dir, "s-img")?.messages?.[0]).toEqual({
      role: "user",
      content: [
        { type: "text", text: "вот скриншот" },
        { type: "text", text: "[изображение из предыдущего сообщения — не сохранено]" },
      ],
    });
  });
});

describe("builtin subagents wiring", () => {
  /** One scripted streaming reply: the delta to send and the finish reason. */
  type StubReply = { delta: Record<string, unknown>; finishReason: string };
  const TEXT_REPLY: StubReply = {
    delta: { role: "assistant", content: "ok" },
    finishReason: "stop",
  };

  /**
   * Like the routing stub, but records the system prompt, the offered tools and
   * the wire model. `script` answers request #n: a spawn test needs the first
   * reply to be a tool call, then the child's own reply, then the parent's close.
   */
  async function startRecordingStub(
    script: StubReply[] = [],
  ): Promise<{
    url: string;
    hits: Array<{
      system: string;
      /** The declarations exactly as the wire carried them — the other half of the head. */
      tools: string;
      toolNames: string[];
      model: string;
      messages: number;
    }>;
    close(): Promise<void>;
  }> {
    const hits: Array<{
      system: string;
      tools: string;
      toolNames: string[];
      model: string;
      messages: number;
    }> = [];
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        const parsed: unknown = JSON.parse(body);
        const record = parsed && typeof parsed === "object" ? parsed : {};
        const rawTools = (record as { tools?: unknown }).tools;
        const messages = Array.isArray((record as { messages?: unknown }).messages)
          ? ((record as { messages: Array<Record<string, unknown>> }).messages)
          : [];
        const systemMessage = messages.find((m) => m?.role === "system");
        const reply = script[hits.length] ?? TEXT_REPLY;
        hits.push({
          system: String(
            systemMessage
              ? String(
                  (systemMessage.content as { text?: unknown } | undefined)?.text ??
                    systemMessage.content ??
                    "",
                )
              : "",
          ),
          tools: JSON.stringify(rawTools ?? null),
          // OpenAI wire format: [{ type: "function", function: { name } }].
          toolNames: Array.isArray(rawTools)
            ? rawTools.map((t) =>
                String(
                  (t as { function?: { name?: unknown } })?.function?.name ??
                    (t as { name?: unknown })?.name ??
                    "",
                ),
              )
            : [],
          model: String((record as { model?: unknown }).model ?? ""),
          messages: messages.length,
        });
        res.setHeader("content-type", "text/event-stream");
        const chunk = (payload: Record<string, unknown>) => `data: ${JSON.stringify(payload)}\n\n`;
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: reply.delta, finish_reason: null }],
          }),
        );
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: {}, finish_reason: reply.finishReason }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
        );
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("stub did not bind a port");
    return {
      url: `http://127.0.0.1:${address.port}/v1`,
      hits,
      close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    };
  }

  const provider = (url: string) => [
    {
      id: "p1",
      name: "Test",
      url,
      apiKey: "",
      models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
    },
  ];

  it("offers the task tool, and the system prompt stays lean, when the feature is on", async () => {
    const stub = await startRecordingStub();
    try {
      const { call } = boot({
        builtinProviders: provider(stub.url),
        builtinSubagents: { enabled: true, allowAdhoc: false, agents: [] },
      });
      await call("session/new", { cwd: "/w" });
      await call("session/prompt", { prompt: [{ type: "text", text: "hi" }] });
      expect(stub.hits).toHaveLength(1);
      expect(stub.hits[0]!.toolNames).toContain("task");
      // Subagents are advertised only through the tool description — the
      // standing cost of the feature is the tool, not prompt prose.
      expect(stub.hits[0]!.system).not.toContain("Subagents:");
    } finally {
      await stub.close();
    }
  });

  it("offers neither the tool nor any subagent wording when the feature is off", async () => {
    const stub = await startRecordingStub();
    try {
      const { call } = boot({ builtinProviders: provider(stub.url) });
      await call("session/new", { cwd: "/w" });
      await call("session/prompt", { prompt: [{ type: "text", text: "hi" }] });
      expect(stub.hits[0]!.toolNames).not.toContain("task");
      expect(stub.hits[0]!.system).not.toContain("Subagents:");
    } finally {
      await stub.close();
    }
  });

  // The chat draws a picture out of markdown, but the model cannot know that on
  // its own: asked to show a saved screenshot it answered that it cannot display
  // images at all, writing `![shot](shot.png)` only inside that refusal. Hence a
  // switch, on by default.
  it("tells the agent that a picture on disk reaches the reader as markdown", async () => {
    const stub = await startRecordingStub();
    try {
      const { call } = boot({ builtinProviders: provider(stub.url) });
      await call("session/new", { cwd: "/w" });
      await call("session/prompt", { prompt: [{ type: "text", text: "hi" }] });
      expect(stub.hits[0]!.system).toContain("![shot](shot.png)");
    } finally {
      await stub.close();
    }
  });

  // A task's facts (env, port, manifest, context) ride in the child chat's
  // head, not its brief: the head is frozen on turn one and a compaction
  // rewrites only the messages — the facts it eats from a brief stay put.
  it("puts the task facts from _meta into the child chat's head", async () => {
    const stub = await startRecordingStub();
    try {
      const { call } = boot({ builtinProviders: provider(stub.url) });
      const facts = "Окружение задачи abcdef: `C:/w/workspaces/w@abcdef`, порт 8400.";
      await call("session/new", { cwd: "/w", _meta: { taskFacts: facts } });
      await call("session/prompt", { prompt: [{ type: "text", text: "hi" }] });
      // The default settings are English — the header follows the prompt's language, the facts stay as the server wrote them.
      expect(stub.hits[0]!.system).toContain("Task facts (from the server, true for this chat):");
      expect(stub.hits[0]!.system).toContain(facts);
    } finally {
      await stub.close();
    }
  });

  // The head is written once per chat: the system prompt and the tool
  // declarations sit in front of the messages, so a switch flipped in Settings
  // must not rewrite them mid-session — chat b0c36ffa paid 50 768 tokens for a
  // head that moved between two requests. The switch arrives with the next chat.
  it("keeps the head as the first turn wrote it when a setting flips mid-chat", async () => {
    const stub = await startRecordingStub();
    let current: AppSettings = {
      ...DEFAULT_SETTINGS,
      builtinProviders: provider(stub.url),
      builtinMarkdownImages: true,
    };
    try {
      const { call } = boot(
        { builtinProviders: provider(stub.url) },
        tempDir(),
        undefined,
        async () => current,
      );
      await call("session/new", { cwd: "/w" });
      await call("session/prompt", { prompt: [{ type: "text", text: "hi" }] });
      const head = stub.hits[0]!.system;
      expect(head).toContain("![shot](shot.png)");
      expect(stub.hits[0]!.toolNames).toContain("plan");
      // Every head-side switch flipped while the chat is open — including the
      // prompt mode (its rider is the system prompt's last block, still inside
      // `messages[0]`), the bash limit (its number rides the `bash` schema) and the
      // subagents switch (the `task` declaration names the roster).
      current = {
        ...current,
        builtinMarkdownImages: false,
        builtinPlanTool: false,
        builtinReplyLanguage: "en",
        builtinExtraInstructions: "Think briefly.",
        builtinBashTimeoutSec: 120,
        builtinSubagents: { enabled: true, allowAdhoc: true, agents: [] },
        builtinContextMode: "off",
      };
      await call("session/set_config_option", { configId: "prompt_style", value: "extra-low" });
      await call("session/prompt", { prompt: [{ type: "text", text: "again" }] });
      expect(stub.hits[1]!.system).toBe(head);
      // The declarations follow the same head, or the model is told about a
      // tool it no longer has.
      expect(stub.hits[1]!.toolNames).toEqual(stub.hits[0]!.toolNames);
      // Byte for byte: a schema that gained a number or lost a tool is the same
      // cache miss as a rewritten system prompt.
      expect(stub.hits[1]!.tools).toBe(stub.hits[0]!.tools);
    } finally {
      await stub.close();
    }
  });

  it("leaves the picture line out when the switch is off", async () => {
    const stub = await startRecordingStub();
    try {
      const { call } = boot({
        builtinProviders: provider(stub.url),
        builtinMarkdownImages: false,
      });
      await call("session/new", { cwd: "/w" });
      await call("session/prompt", { prompt: [{ type: "text", text: "hi" }] });
      expect(stub.hits[0]!.system).not.toContain("![shot](shot.png)");
    } finally {
      await stub.close();
    }
  });

  /** Request #1 spawns `explore`, #2 is the child's own call, #3 closes the turn. */
  const SPAWN_SCRIPT: StubReply[] = [
    {
      delta: {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            index: 0,
            id: "call_1",
            type: "function",
            function: {
              name: "task",
              arguments: JSON.stringify({ agent: "explore", prompt: "find the bug" }),
            },
          },
        ],
      },
      finishReason: "tool_calls",
    },
    { delta: { role: "assistant", content: "child report" }, finishReason: "stop" },
    { delta: { role: "assistant", content: "done" }, finishReason: "stop" },
  ];

  const providersWithTwoModels = (url: string) => [
    {
      id: "p1",
      name: "Test",
      url,
      apiKey: "",
      models: [
        { id: "m1", label: "M1", contextWindow: 8_000 },
        { id: "m2", label: "M2", contextWindow: 32_000 },
      ],
    },
  ];

  it("runs children on the configured subagent model and the parent on its own", async () => {
    const stub = await startRecordingStub(SPAWN_SCRIPT);
    try {
      const { call } = boot({
        builtinProviders: providersWithTwoModels(stub.url),
        builtinSubagents: { enabled: true, allowAdhoc: false, agents: [], model: "p1::m2" },
      });
      await call("session/new", { cwd: "/w" });
      await call("session/prompt", { prompt: [{ type: "text", text: "go" }] });
      expect(stub.hits.map((h) => h.model)).toEqual(["m1", "m2", "m1"]);
      // The middle call is the child: its own explorer system prompt, fresh context.
      expect(stub.hits[1]!.system).toContain("codebase explorer");
      expect(stub.hits[1]!.messages).toBe(2);
    } finally {
      await stub.close();
    }
  });

  it("keeps a child's own prompt out of the chat's drift row", async () => {
    // A child run is a prompt of its own — another system block, another tool
    // list — sent through the chat's endpoint. Compared against the chat's head
    // it read as a break (`0 of 2 messages`) on a turn that only delegated, and
    // the row then claimed the cache was gone for a prefix it had served.
    const stub = await startRecordingStub(SPAWN_SCRIPT);
    try {
      const { call, frames } = boot({
        builtinProviders: providersWithTwoModels(stub.url),
        builtinSubagents: { enabled: true, allowAdhoc: false, agents: [] },
        diagnosticsContextDrift: true,
      });
      await call("session/new", { cwd: "/w" });
      await call("session/prompt", { prompt: [{ type: "text", text: "go" }] });
      expect(stub.hits).toHaveLength(3);
      const drifts = frames.filter(
        (frame) =>
          (frame.params as { update?: { sessionUpdate?: string } } | undefined)?.update
            ?.sessionUpdate === "context_drift",
      );
      expect(drifts).toEqual([]);
    } finally {
      await stub.close();
    }
  });

  it("inherits the session model for children when no subagent model is set", async () => {
    const stub = await startRecordingStub(SPAWN_SCRIPT);
    try {
      const { call } = boot({
        builtinProviders: providersWithTwoModels(stub.url),
        builtinSubagents: { enabled: true, allowAdhoc: false, agents: [] },
      });
      await call("session/new", { cwd: "/w" });
      await call("session/prompt", { prompt: [{ type: "text", text: "go" }] });
      expect(stub.hits.map((h) => h.model)).toEqual(["m1", "m1", "m1"]);
    } finally {
      await stub.close();
    }
  });

  it("bills the child's spend into the session's rows exactly once", async () => {
    // Three billed calls on the wire — the parent's spawn, the child's own
    // answer, the parent's close. The rows are that bill and nothing else: the
    // child's spend joins the totals where the parent reports next, once, and
    // no update ever hands back what an earlier one showed.
    const stub = await startRecordingStub(SPAWN_SCRIPT);
    try {
      const { call, frames } = boot({
        builtinProviders: providersWithTwoModels(stub.url),
        builtinSubagents: { enabled: true, allowAdhoc: false, agents: [] },
      });
      await call("session/new", { cwd: "/w" });
      await call("session/prompt", { prompt: [{ type: "text", text: "go" }] });
      const rows = frames
        .map((frame) => frame.params as { update?: Record<string, unknown> } | undefined)
        .map((params) => params?.update)
        .filter((update) => update?.sessionUpdate === "usage_update")
        .map((update) => ({
          input: Number(update?.inputTokens ?? 0),
          output: Number(update?.outputTokens ?? 0),
        }));
      expect(rows.length).toBeGreaterThan(1);
      for (let i = 1; i < rows.length; i += 1) {
        expect(rows[i]!.input).toBeGreaterThanOrEqual(rows[i - 1]!.input);
        expect(rows[i]!.output).toBeGreaterThanOrEqual(rows[i - 1]!.output);
      }
      expect(rows.at(-1)).toEqual({ input: 3, output: 3 });
      expect(stub.hits).toHaveLength(3);
    } finally {
      await stub.close();
    }
  });
});

// The wire-level rule the incident turned on: a thinking relay rejects the
// history it produced when one acting step comes back without the field.
describe("builtin turn durability", () => {
  it("puts a step on disk while the turn that made it is still running", async () => {
    // The turn settles its history at the end — and the ends that matter here
    // are the ones that never come: the agent parks on a question for minutes
    // and the transport is rebuilt under it, or the server restarts while the
    // question waits. A step that lived only in memory then leaves the history
    // the resumed session reads: the model no longer knows about the file it
    // wrote or the job it started, while both sit on disk (chat 0be3205c — a
    // 484-message request, then a 479-message one built from a transcript that
    // never saw the three tool calls in between).
    let requests = 0;
    const server = createServer((req, res) => {
      req.on("data", () => {});
      req.on("end", () => {
        requests += 1;
        // Step two never answers: the turn really is in flight while the store
        // is read, which is exactly the state a parked question leaves it in.
        if (requests > 1) return;
        res.setHeader("content-type", "text/event-stream");
        const chunk = (payload: Record<string, unknown>) => `data: ${JSON.stringify(payload)}\n\n`;
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [
              {
                index: 0,
                delta: {
                  role: "assistant",
                  tool_calls: [
                    {
                      index: 0,
                      id: "call-1",
                      type: "function",
                      function: { name: "bash", arguments: '{"command":"echo hi"}' },
                    },
                  ],
                },
                finish_reason: null,
              },
            ],
          }),
        );
        res.write(
          chunk({
            id: "c1",
            object: "chat.completion.chunk",
            created: 0,
            model: "stub",
            choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
          }),
        );
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("stub did not bind a port");
    const dir = tempDir();
    try {
      const { call, close } = boot(
        {
          builtinProviders: [
            {
              id: "p1",
              name: "Stall",
              url: `http://127.0.0.1:${address.port}/v1`,
              apiKey: "",
              models: [{ id: "m1", label: "M1", contextWindow: 8_000 }],
            },
          ],
        },
        dir,
        (method) => {
          if (method === "session/request_permission") {
            return { outcome: { outcome: "selected", optionId: "allow_once" } };
          }
          if (method === "terminal/create") return { terminalId: "t1" };
          if (method === "terminal/output") return { output: "hi\n" };
          return {};
        },
      );
      const session = await call<{ sessionId: string }>("session/new", { cwd: dir });
      const prompt = call<{ stopReason: string }>("session/prompt", {
        prompt: [{ type: "text", text: "hi" }],
      });
      // The tool result is on disk before the turn ends — read the file the next
      // process would load, not the agent's memory.
      const stored = () => JSON.stringify(loadBuiltinSession(dir, session.sessionId) ?? {});
      const deadline = Date.now() + 3_000;
      while (Date.now() < deadline && !stored().includes('"type":"tool-result"')) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(stored()).toContain('"type":"tool-call"');
      expect(stored()).toContain('"type":"tool-result"');
      expect(stored()).toContain("hi");

      // …and the turn ends without the step landing twice.
      await call("session/cancel", {});
      expect((await prompt).stopReason).toBe("cancelled");
      close();
      const after = stored();
      expect(after.match(/"type":"tool-call"/g)).toHaveLength(1);
      expect(after.match(/"type":"tool-result"/g)).toHaveLength(1);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("reasoning echo", () => {
  const acting = (reasoning?: string) => ({
    role: "assistant",
    tool_calls: [{ id: "call-1", type: "function", function: { name: "bash", arguments: "{}" } }],
    ...(reasoning === undefined ? {} : { reasoning_content: reasoning }),
  });
  const tool = { role: "tool", tool_call_id: "call-1", content: "hi" };

  it("fills the gaps of a request that is already in thinking mode", () => {
    const messages = [{ role: "user", content: "hi" }, acting("думаю"), tool, acting(), tool];
    const filled = fillReasoningEcho(messages, true) as Array<Record<string, unknown>>;
    // The step that thought travels back verbatim…
    expect(filled[1]?.reasoning_content).toBe("думаю");
    // …and the bare one gains the empty echo instead of staying without it.
    expect(filled[3]).toHaveProperty("reasoning_content");
    expect(filled[3]?.reasoning_content).toBe("");
    // Untouched rows keep their identity, so an unchanged body stays equal.
    expect(filled[0]).toBe(messages[0]);
    expect(filled[2]).toBe(messages[2]);
  });

  it("leaves a body alone when no assistant turn ever reasoned", () => {
    const messages = [{ role: "user", content: "hi" }, acting(), tool];
    expect(fillReasoningEcho(messages)).toBe(messages);
  });

  it("does not edit a step that went out bare just because a later one thought", () => {
    // The field is the caller's decision, taken from the stored transcript: a
    // body that grew its own reasoning would otherwise rewrite the steps that
    // already crossed the wire, and the provider's cache stops right there.
    const messages = [{ role: "user", content: "hi" }, acting(), tool, acting("думаю"), tool];
    expect(fillReasoningEcho(messages)).toBe(messages);
  });

  it("echoes a plain answer too, and leaves a body that is not a message list", () => {
    // The relay checks every assistant message it produced, not only the ones
    // that acted: an answer that thought nothing still owes the field.
    const messages = [{ role: "user", content: "hi" }, acting("думаю"), { role: "assistant", content: "ок" }];
    const filled = fillReasoningEcho(messages, true) as Array<Record<string, unknown>>;
    expect(filled[2]).toHaveProperty("reasoning_content");
    expect(filled[2]?.reasoning_content).toBe("");
    expect(fillReasoningEcho(undefined)).toBeUndefined();
  });

  it("echoes a pruned view once the conversation is known to think", () => {
    // A view whose reasoning was pruned carries none: the history says the chat
    // thinks, so the echo cannot be decided by this body alone.
    const messages = [{ role: "user", content: "hi" }, acting(), tool];
    expect(fillReasoningEcho(messages)).toBe(messages);
    const filled = fillReasoningEcho(messages, true) as Array<Record<string, unknown>>;
    expect(filled[1]?.reasoning_content).toBe("");
  });
});
