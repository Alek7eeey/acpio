import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { BUILTIN_BASH_TIMEOUT_SEC_MAX, TERMINAL_WAIT_MAX_MS } from "@acpio/shared";
import { readPlan, writePlan, type PlanState } from "./planFile.js";
import {
  createBuiltinTools,
  shellCommand,
  windowRead,
  type PlanBridge,
  type PlanComment,
} from "./tools.js";

/** Tool execution options the SDK passes; only abortSignal is used here. */
const CTX = { abortSignal: new AbortController().signal, toolCallId: "C1" };

type HostMock = { request: Mock };

function setup(host?: HostMock, ask?: Mock) {
  const h: HostMock = host ?? { request: vi.fn(async () => ({})) };
  const a: Mock = ask ?? vi.fn(async () => undefined);
  return {
    tools: createBuiltinTools({ host: h, ask: a, sessionId: "S1" }),
    host: h,
    ask: a,
  };
}

const exec = (tools: Record<string, any>, name: string, input: unknown) =>
  tools[name].execute(input, CTX);

describe("createBuiltinTools", () => {
  it("exposes exactly the editing tools", () => {
    expect(Object.keys(setup().tools)).toEqual([
      "read",
      "glob",
      "grep",
      "write",
      "edit",
      "bash",
      "ask",
    ]);
  });

  // A read-only turn (a `/ask` invocation) still declares every tool — the
  // declarations are the head the provider caches, and dropping two of them for
  // one turn billed the whole history twice per question — and refuses the ones
  // that write instead.
  it("keeps its declarations on a read-only turn and refuses what writes", async () => {
    const host = { request: vi.fn(async () => ({ content: "x", hash: "h" })) };
    const plan: PlanBridge = {
      file: "/w/.acpio/plan.md",
      path: ".acpio/plan.md",
      read: () => undefined,
      write: () => undefined,
      approve: async () => ({ accepted: true }),
    };
    const readOnly = createBuiltinTools({
      host,
      ask: vi.fn(async () => undefined),
      sessionId: "S1",
      plan,
      subagents: { settings: { enabled: true, agents: [] }, bridge: () => null },
      readOnly: true,
    });
    expect(Object.keys(readOnly)).toEqual([
      "read",
      "glob",
      "grep",
      "write",
      "edit",
      "bash",
      "ask",
      "plan",
      "apply_plan",
      "task",
    ]);
    for (const [name, input] of [
      ["write", { path: "f.txt", content: "x" }],
      ["edit", { path: "f.txt", edits: [{ old_string: "a", new_string: "b" }] }],
      ["plan", { name: "P" }],
      ["apply_plan", {}],
      ["task", { prompt: "go" }],
    ] as const) {
      await expect(exec(readOnly, name, input)).rejects.toThrow(/Read-only turn/);
    }
    // Nothing reached the file system behind the refusal.
    expect(host.request).not.toHaveBeenCalled();
  });

  it("read passes the window through to the host", async () => {
    const { tools, host } = setup();
    host.request.mockResolvedValue({ content: "line" });
    await expect(exec(tools, "read", { path: "f.txt", line: 2, limit: 3 })).resolves.toBe("line");
    expect(host.request).toHaveBeenCalledWith("fs/read_text_file", {
      path: "f.txt",
      line: 2,
      limit: 3,
    });
  });

  it("read of a picture asks the host for bytes and hands them to the turn", async () => {
    const host = { request: vi.fn(async () => ({ data: "iVBORw0KGgo=" })) };
    const onImages = vi.fn();
    const tools = createBuiltinTools({
      host,
      ask: vi.fn(async () => undefined),
      sessionId: "S1",
      onImages,
    });
    await expect(exec(tools, "read", { path: "render/top.png" })).resolves.toBe(
      "render/top.png — picture attached",
    );
    expect(host.request).toHaveBeenCalledWith("fs/read_binary_file", { path: "render/top.png" });
    expect(onImages).toHaveBeenCalledWith("C1", [{ data: "iVBORw0KGgo=", mimeType: "image/png" }]);
  });

  it("read without a window asks for the whole file", async () => {    const { tools, host } = setup();
    host.request.mockResolvedValue({ content: "all of it" });
    await expect(exec(tools, "read", { path: "f.txt" })).resolves.toBe("all of it");
    expect(host.request).toHaveBeenCalledWith("fs/read_text_file", { path: "f.txt" });
  });

  it("read shows the hash that write demands", async () => {
    const { tools, host } = setup();
    host.request.mockResolvedValue({ content: "all of it", hash: "1a2b3" });
    await expect(exec(tools, "read", { path: "f.txt" })).resolves.toBe("all of it\n[hash 1a2b3]");
  });

  it("write forwards the hash it was given, and reports the new one", async () => {
    const { tools, host } = setup();
    host.request.mockResolvedValue({ hash: "9f8e7" });
    await expect(
      exec(tools, "write", { path: "f.txt", content: "new", expect: "1a2b3" }),
    ).resolves.toBe("Wrote 3 characters to f.txt [hash 9f8e7]");
    expect(host.request).toHaveBeenCalledWith("fs/write_text_file", {
      path: "f.txt",
      content: "new",
      expect: "1a2b3",
    });
  });

  it("edit writes against the version it just read", async () => {
    const { tools, host } = setup();
    host.request.mockImplementation(async (method: string) =>
      method === "fs/read_text_file" ? { content: "one\n", hash: "1a2b3" } : { hash: "9f8e7" },
    );
    await expect(
      exec(tools, "edit", { path: "f.txt", edits: [{ old_string: "one", new_string: "two" }] }),
    ).resolves.toBe("Replaced 1 occurrence(s) in f.txt");
    expect(host.request).toHaveBeenCalledWith("fs/write_text_file", {
      path: "f.txt",
      content: "two\n",
      expect: "1a2b3",
    });
  });

  it("write asks permission before the file is touched", async () => {
    const { tools, host, ask } = setup();
    await exec(tools, "write", { path: "f.txt", content: "new" });
    expect(ask).toHaveBeenCalledWith({
      title: "write f.txt",
      kind: "edit",
      input: { path: "f.txt" },
    });
    expect(host.request).toHaveBeenCalledWith("fs/write_text_file", {
      path: "f.txt",
      content: "new",
    });
    expect(ask.mock.invocationCallOrder[0]).toBeLessThan(host.request.mock.invocationCallOrder[0]!);
  });

  it("declined permission never reaches the file", async () => {
    const ask: Mock = vi.fn(async () => {
      throw new Error("Операция отклонена: write f.txt");
    });
    const { tools, host } = setup(undefined, ask);
    await expect(exec(tools, "write", { path: "f.txt", content: "new" })).rejects.toThrow(
      /отклонена/,
    );
    expect(host.request).not.toHaveBeenCalled();
  });

  it("glob lists what the host matched, with each file's size", async () => {
    const { tools, host } = setup();
    host.request.mockResolvedValue({
      files: [
        { path: "a.ts", bytes: 2048 },
        { path: "b.ts", bytes: 512 },
      ],
      truncated: false,
    });
    await expect(exec(tools, "glob", { pattern: "**/*.ts" })).resolves.toBe(
      "  2.0 KB  a.ts\n   512 B  b.ts",
    );
    expect(host.request).toHaveBeenCalledWith("fs/glob", { pattern: "**/*.ts" });
  });

  it("glob survives a host that reports no size at all", async () => {
    const { tools, host } = setup();
    host.request.mockResolvedValue({ files: [{ path: "a.ts" }], truncated: false });
    await expect(exec(tools, "glob", { pattern: "**/*.ts" })).resolves.toBe("       ?  a.ts");
  });

  it("glob says so when nothing matched", async () => {
    const { tools } = setup();
    await expect(exec(tools, "glob", { pattern: "*.rs" })).resolves.toContain("No files match");
  });

  it("grep heads each file once and lists its hits underneath", async () => {
    const { tools, host } = setup();
    host.request.mockResolvedValue({
      hits: [
        { path: "a.ts", line: 3, text: "calcTotal()" },
        { path: "a.ts", line: 9, text: "calcTotal()" },
        { path: "b.ts", line: 1, text: "calcTotal()" },
      ],
      files: [
        { path: "a.ts", bytes: 2048, lines: 120 },
        { path: "b.ts", bytes: 512, lines: 8 },
      ],
      truncated: false,
    });
    await expect(exec(tools, "grep", { pattern: "calcTotal", ignore_case: true })).resolves.toBe(
      "a.ts (2.0 KB, 120 lines)\n  3: calcTotal()\n  9: calcTotal()\n" +
        "b.ts (512 B, 8 lines)\n  1: calcTotal()",
    );
    expect(host.request).toHaveBeenCalledWith("fs/search", {
      pattern: "calcTotal",
      ignore_case: true,
    });
  });

  it("grep says where else to look when the ignore files hid folders", async () => {
    const { tools, host } = setup();
    host.request.mockResolvedValue({
      hits: [],
      files: [],
      truncated: false,
      ignoredDirCount: 3,
      ignoredDirs: ["ConsoleServer/bin", "web/dist"],
    });
    const out = (await exec(tools, "grep", { pattern: "MZ" })) as string;
    expect(out).toContain("No matches for /MZ/");
    expect(out).toContain(
      "3 folder(s) listed in the ignore files — ConsoleServer/bin, web/dist (and 1 more)",
    );
    // Both hints have to be actions the tool really takes.
    expect(out).toContain('grep({ path: "ConsoleServer/bin" })');
    expect(out).toContain("grep inside a folder to list the ignored ones there");
  });

  it("grep names the skipped folders under a result too", async () => {
    const { tools, host } = setup();
    host.request.mockResolvedValue({
      hits: [{ path: "a.ts", line: 1, text: "x" }],
      files: [{ path: "a.ts", bytes: 512, lines: 8 }],
      ignoredDirCount: 1,
      ignoredDirs: ["bin"],
    });
    const out = (await exec(tools, "grep", { pattern: "x" })) as string;
    expect(out).toContain("1 folder(s) listed in the ignore files — bin");
    // Nothing was left out of the list, so no "and N more".
    expect(out).not.toContain("more)");
  });

  it("grep marks a truncated result", async () => {
    const { tools, host } = setup();
    host.request.mockResolvedValue({
      hits: [{ path: "a.ts", line: 1, text: "x" }],
      files: [{ path: "a.ts", bytes: 512, lines: 8 }],
      truncated: true,
    });
    await expect(exec(tools, "grep", { pattern: "x" })).resolves.toContain("more matches than shown");
  });

  it("edit applies every entry against the original text", async () => {
    const { tools, host } = setup();
    host.request.mockImplementation(async (method: string) =>
      method === "fs/read_text_file" ? { content: "one two three" } : {},
    );
    await expect(
      exec(tools, "edit", {
        path: "f.txt",
        edits: [
          { old_string: "one", new_string: "1" },
          { old_string: "three", new_string: "3" },
        ],
      }),
    ).resolves.toContain("Replaced 2");
    expect(host.request).toHaveBeenCalledWith("fs/write_text_file", {
      path: "f.txt",
      content: "1 two 3",
    });
  });

  it("edit replace_all rewrites every occurrence", async () => {
    const { tools, host } = setup();
    host.request.mockImplementation(async (method: string) =>
      method === "fs/read_text_file" ? { content: "x x" } : {},
    );
    await expect(
      exec(tools, "edit", { path: "f.txt", edits: [{ old_string: "x", new_string: "y", replace_all: true }] }),
    ).resolves.toContain("Replaced 2");
    expect(host.request).toHaveBeenCalledWith("fs/write_text_file", {
      path: "f.txt",
      content: "y y",
    });
  });

  it("edit refuses an ambiguous match instead of guessing", async () => {
    const { tools, host } = setup();
    host.request.mockResolvedValue({ content: "x x" });
    await expect(
      exec(tools, "edit", { path: "f.txt", edits: [{ old_string: "x", new_string: "y" }] }),
    ).rejects.toThrow(/matches 2 times/);
    expect(host.request).toHaveBeenCalledTimes(1); // read only, no write
  });

  it("edit refuses when the anchor is gone", async () => {
    const { tools, host } = setup();
    host.request.mockResolvedValue({ content: "abc" });
    await expect(
      exec(tools, "edit", { path: "f.txt", edits: [{ old_string: "zz", new_string: "y" }] }),
    ).rejects.toThrow(/not found/);
    expect(host.request).toHaveBeenCalledTimes(1);
  });

  it("edit refuses overlapping entries before writing", async () => {
    const { tools, host } = setup();
    host.request.mockResolvedValue({ content: "abcdef" });
    await expect(
      exec(tools, "edit", {
        path: "f.txt",
        edits: [
          { old_string: "abcd", new_string: "X" },
          { old_string: "cdef", new_string: "Y" },
        ],
      }),
    ).rejects.toThrow(/overlap/);
    expect(host.request).toHaveBeenCalledTimes(1);
  });

  it("bash runs the command through the host terminal", async () => {
    const { tools, host, ask } = setup();
    host.request.mockImplementation(async (method: string) => {
      if (method === "terminal/create") return { terminalId: "T1" };
      if (method === "terminal/wait_for_exit") return { exitCode: 0, signal: null };
      if (method === "terminal/output") return { output: "hello\n", truncated: false };
      return {};
    });
    const out = await exec(tools, "bash", { command: "echo hello" });
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ kind: "execute" }));
    expect(out).toContain("exit code: 0");
    expect(out).not.toContain("took");
    expect(out).toContain("hello");
    expect(host.request.mock.calls.map((c: unknown[]) => c[0])).toEqual([
      "terminal/create",
      "terminal/wait_for_exit",
      "terminal/output",
      "terminal/release",
    ]);
  });

  it("a slow command says how long it took, so the model sees the price", async () => {
    const { tools, host } = setup();
    host.request.mockImplementation(async (method: string) => {
      if (method === "terminal/create") return { terminalId: "T1" };
      if (method === "terminal/wait_for_exit") return { exitCode: 0, signal: null };
      if (method === "terminal/output") return { output: "slow\n", truncated: false };
      return {};
    });
    const now = vi.spyOn(Date, "now").mockReturnValueOnce(1_000);
    now.mockReturnValue(513_000);
    try {
      const out = await exec(tools, "bash", { command: "node scripts/check.mjs" });
      expect(out).toContain("exit code: 0 (took 512s)");
    } finally {
      now.mockRestore();
    }
  });

  it("bash waits for the configured timeout unless the call names one", async () => {
    const host: HostMock = { request: vi.fn(async () => ({})) };
    host.request.mockImplementation(async (method: string) => {
      if (method === "terminal/create") return { terminalId: "T1" };
      if (method === "terminal/wait_for_exit") return { exitCode: 0, signal: null };
      return {};
    });
    const tools = createBuiltinTools({
      host,
      ask: vi.fn(async () => undefined),
      sessionId: "S1",
      bashTimeoutMs: 20_000,
    });
    await exec(tools, "bash", { command: "echo hello" });
    expect(host.request).toHaveBeenCalledWith("terminal/wait_for_exit", {
      terminalId: "T1",
      timeoutMs: 20_000,
    });
    await exec(tools, "bash", { command: "echo hello", timeout_ms: 240_000 });
    expect(host.request).toHaveBeenCalledWith("terminal/wait_for_exit", {
      terminalId: "T1",
      timeoutMs: 240_000,
    });
  });

  it("a killed command says which limit bit and what to do", async () => {
    const host: HostMock = { request: vi.fn(async () => ({})) };
    host.request.mockImplementation(async (method: string) => {
      if (method === "terminal/create") return { terminalId: "T1" };
      if (method === "terminal/wait_for_exit") throw new Error("Terminal timed out after 15000ms");
      if (method === "terminal/output") return { output: "step 3 of 9 done\n" };
      return {};
    });
    const tools = createBuiltinTools({
      host,
      ask: vi.fn(async () => undefined),
      sessionId: "S1",
      bashTimeoutMs: 15_000,
    });
    // The turn keeps its reason instead of a bare SIGKILL, and the terminal is
    // still released — a killed command must not leave one hanging.
    const killed = exec(tools, "bash", { command: "git log -S x --all" });
    await expect(killed).rejects.toThrow(/killed after 15s .*timeout_ms/s);
    // The output the command did print comes back with the error: without it
    // the model has to wrap commands in `timeout N … > file` to see anything.
    await expect(killed).rejects.toThrow(/output before the kill ---\nstep 3 of 9 done/);
    // The model cannot open Settings: a path to it only invites "raise the limit"
    // instead of the narrowing the message asks for.
    await expect(killed).rejects.not.toThrow(/Settings/);
    expect(host.request.mock.calls.map((c: unknown[]) => c[0])).toContain("terminal/release");
  });

  // The setting's ceiling is the default's, not the call's: a build may ask for
  // half an hour in one call, and the host reads the same constant.
  it("lets one call name a wait past the settings ceiling", () => {
    const { tools } = setup();
    const schema = tools.bash.inputSchema as any;
    expect(schema.parse({ command: "x", timeout_ms: TERMINAL_WAIT_MAX_MS }).timeout_ms).toBe(
      TERMINAL_WAIT_MAX_MS,
    );
    expect(() => schema.parse({ command: "x", timeout_ms: TERMINAL_WAIT_MAX_MS + 1 })).toThrow();
    // The description carries that same number, not a stale copy of it.
    const field = (tools.bash.inputSchema as any).shape.timeout_ms;
    expect(field.description).toContain(`max ${TERMINAL_WAIT_MAX_MS / 1000}s`);
    // The setting's ceiling stays where it is: it bounds the default, not a call.
    expect(TERMINAL_WAIT_MAX_MS).toBeGreaterThan(BUILTIN_BASH_TIMEOUT_SEC_MAX * 1000);
  });

  // The description states this tool's limit and what a kill costs. Where else
  // to put long work is the model's call: the route depends on the chat (a
  // background tool that Settings → MCP can switch off, `&`, a watcher).
  it("states the kill and its cost without prescribing a route", () => {
    const { tools } = setup();
    expect(tools.bash.description).toContain("killed and its output is lost");
    expect(tools.bash.description).toContain("pass a bigger `timeout_ms` up front");
    expect(tools.bash.description).not.toContain("background-job tool");
    expect(tools.bash.description).not.toContain("cmd &");
  });

  it("declined bash never spawns a terminal", async () => {
    const ask: Mock = vi.fn(async () => {
      throw new Error("Операция отклонена: bash");
    });
    const { tools, host } = setup(undefined, ask);
    await expect(exec(tools, "bash", { command: "echo hi" })).rejects.toThrow(/отклонена/);
    expect(host.request).not.toHaveBeenCalled();
  });

  it("ask shows the question card the CLI agents use", async () => {
    const { tools, host } = setup();
    host.request.mockResolvedValue({ action: "accept", content: { target: "src/api" } });
    await exec(tools, "ask", { questions: [{ id: "target", question: "Where to put it?" }] });
    expect(host.request).toHaveBeenCalledWith("elicitation/create", {
      sessionId: "S1",
      mode: "form",
      message: "Where to put it?",
      requestedSchema: {
        type: "object",
        properties: { target: { type: "string", title: "Where to put it?" } },
        required: ["target"],
      },
    });
  });

  it("ask maps options, multi-select and the Other field into the form", async () => {
    const { tools, host } = setup();
    host.request.mockResolvedValue({ action: "accept", content: {} });
    await exec(tools, "ask", {
      questions: [
        {
          id: "scope",
          question: "How far?",
          description: "Pick one.",
          options: [
            { id: "types", label: "Types only", description: "No runtime change" },
            { id: "all", label: "Everything" },
          ],
        },
        {
          id: "files",
          question: "Which files?",
          multiple: true,
          options: [{ id: "a.ts", label: "a.ts" }],
        },
      ],
    });
    const [, params] = host.request.mock.calls.at(-1) as [string, { requestedSchema: unknown }];
    expect(params.requestedSchema).toEqual({
      type: "object",
      properties: {
        scope: {
          type: "string",
          title: "How far?",
          description: "Pick one.",
          oneOf: [
            { const: "types", title: "Types only", description: "No runtime change" },
            { const: "all", title: "Everything" },
          ],
        },
        scope__other: { type: "string", title: "Other" },
        files: {
          type: "array",
          title: "Which files?",
          items: { anyOf: [{ const: "a.ts", title: "a.ts" }] },
        },
        files__other: { type: "string", title: "Other" },
      },
      required: ["scope", "files"],
    });
  });

  it("ask drops the Other field only when the model opts out", async () => {
    const { tools, host } = setup();
    host.request.mockResolvedValue({ action: "accept", content: {} });
    await exec(tools, "ask", {
      questions: [
        {
          id: "scope",
          question: "How far?",
          allow_free_text: false,
          options: [{ id: "all", label: "Everything" }],
        },
        {
          id: "files",
          question: "Which files?",
          multiple: true,
          allow_free_text: false,
          options: [{ id: "a.ts", label: "a.ts" }],
        },
      ],
    });
    const [, params] = host.request.mock.calls.at(-1) as [string, { requestedSchema: any }];
    expect(Object.keys(params.requestedSchema.properties)).toEqual(["scope", "files"]);
  });

  it("ask hands the model one line per answer, without repeating the question", async () => {
    const { tools, host } = setup();
    host.request.mockResolvedValue({
      action: "accept",
      content: {
        scope: "types",
        scope__other: "types + docs",
        files: ["a.ts", "b.ts"],
      },
    });
    const out = await exec(tools, "ask", {
      questions: [
        { id: "scope", question: "How far?", allow_free_text: true },
        { id: "files", question: "Which files?" },
      ],
    });
    expect(out).toBe(
      "The user answered:\n- scope: \"types\" — their own words: \"types + docs\"\n- files: \"a.ts\", \"b.ts\"",
    );
  });

  it("ask marks a question the user left empty", async () => {
    const { tools, host } = setup();
    host.request.mockResolvedValue({ action: "accept", content: { target: "" } });
    await expect(
      exec(tools, "ask", { questions: [{ id: "target", question: "Where?" }] }),
    ).resolves.toBe("The user answered:\n- target: (no answer)");
  });

  it("a declined question continues the turn instead of failing it", async () => {
    const { tools, host } = setup();
    host.request.mockResolvedValue({ action: "decline" });
    await expect(
      exec(tools, "ask", { questions: [{ id: "target", question: "Where?" }] }),
    ).resolves.toContain("declined to answer");
  });

  it("a skipped question continues the turn instead of failing it", async () => {
    const { tools, host } = setup();
    host.request.mockResolvedValue({ action: "cancel" });
    await expect(
      exec(tools, "ask", { questions: [{ id: "target", question: "Where?" }] }),
    ).resolves.toContain("left unanswered");
  });

  // The hand-written schema validates nothing, so the guard has to: a malformed
  // call must come back as something the model can correct in its next step.
  it.each([
    [{}, /non-empty `questions`/],
    [{ questions: [] }, /non-empty `questions`/],
    [{ questions: "Where?" }, /non-empty `questions`/],
    [{ questions: [{ id: "target" }] }, /needs an `id` and a `question`/],
    [{ questions: [{ id: "t", question: "Where?", options: "src/api" }] }, /`options` must be an array/],
    [{ questions: [{ id: "t", question: "Where?", options: [{ label: "src/api" }] }] }, /needs an `id`/],
  ])("ask answers a malformed call with a sentence: %j", async (input, expected) => {
    const { tools, host } = setup();
    await expect(exec(tools, "ask", input)).rejects.toThrow(expected);
    // Nothing reached the user: a broken call must not open a card.
    expect(host.request).not.toHaveBeenCalled();
  });

  it("ask reads a bare option as its own label and an empty list as free text", async () => {
    const { tools, host } = setup();
    host.request.mockResolvedValue({ action: "accept", content: {} });
    await exec(tools, "ask", {
      questions: [
        { id: "target", question: "Where?", options: [{ id: "src/api" }] },
        { id: "note", question: "Anything else?", options: [] },
      ],
    });
    const [, params] = host.request.mock.calls.at(-1) as [string, { requestedSchema: any }];
    expect(params.requestedSchema.properties.target).toEqual({
      type: "string",
      title: "Where?",
      oneOf: [{ const: "src/api", title: "src/api" }],
    });
    expect(params.requestedSchema.properties.note).toEqual({ type: "string", title: "Anything else?" });
  });
});

describe("read windowing", () => {
  it("returns small files untouched", () => {
    const content = "a\r\nb\r\nc";
    expect(windowRead(content, "f.mjs", 1)).toBe(content);
  });

  it("caps a long file at 2000 lines and names the line to continue from", () => {
    const content = Array.from({ length: 5_000 }, (_, i) => `line ${i + 1}`).join("\n");
    const out = windowRead(content, "big.mjs", 1);
    expect(out).toContain("truncated at 2000 lines");
    expect(out).toContain("big.mjs has 5000 lines");
    expect(out).toContain("line: 2001");
    expect(out.split("\n").length).toBeLessThan(2_100);
  });

  it("continues from the requested window, not from the top", () => {
    const content = Array.from({ length: 5_000 }, (_, i) => `line ${i + 1}`).join("\n");
    const out = windowRead(content, "big.mjs", 2_001);
    expect(out).toContain("line: 4001");
  });

  it("counts the continuation in the caller's line numbering", () => {
    // 3000 CRLF lines: the kept text must stay byte-faithful (no LF rewriting).
    const content = Array.from({ length: 3_000 }, () => "x").join("\r\n");
    const out = windowRead(content, "crlf.txt", 1);
    expect(out.slice(0, 4)).toBe("x\r\nx");
    expect(out).toContain("line: 2001");
  });

  it("also caps a windowed read that is still too large", () => {
    const content = Array.from({ length: 3_000 }, (_, i) => `line ${i + 1}`).join("\n");
    const out = windowRead(content, "big.mjs", 1_001);
    expect(out).toContain("truncated at 2000 lines");
    expect(out).toContain("line: 3001");
  });
});

describe("bash shell selection", () => {
  // The regression this guards: running these commands through cmd.exe on
  // Windows mangles nested quotes into "Unterminated string constant", which
  // costs the agent whole steps (it writes a script file and retries instead).
  const QUOTED = "node -e \"console.log('a b'.split(' ').join('-'))\"";

  it("parses POSIX quoting wherever a POSIX shell exists", () => {
    const { command, args } = shellCommand(QUOTED);
    if (process.platform === "win32" && command === "cmd.exe") {
      // No Git Bash / sh on this machine: cmd.exe is the documented fallback.
      return;
    }
    const res = spawnSync(command, args, { encoding: "utf8" });
    const output = `${res.stdout ?? ""}${res.stderr ?? ""}`;
    expect(output).not.toMatch(/Unterminated string|Invalid or unexpected token/i);
    expect(res.status).toBe(0);
    expect(res.stdout.trim()).toBe("a-b");
  });
});

describe("createBuiltinTools with subagents", () => {
  const host = { request: vi.fn(async () => ({})) };
  const ask = vi.fn(async () => undefined);
  const bridge = {
    mode: "agent",
    ask,
    model: {},
    contextWindow: 1_000,
    cwd: "/w",
    signal: new AbortController().signal,
    settings: { enabled: true, allowAdhoc: true, agents: [] },
    emit: vi.fn(),
    buildChildTools: vi.fn(() => ({ read: { description: "read" } })),
    usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, totalTokens: 0 },
    results: new Map(),
    slots: { acquire: async () => () => {} },
  } as unknown as Parameters<typeof createBuiltinTools>[0]["subagents"];

  it("adds the `task` tool only when the bridge is present", () => {
    expect(Object.keys(createBuiltinTools({ host, ask }))).not.toContain("task");
    expect(Object.keys(createBuiltinTools({ host, ask, subagents: bridge }))).toEqual([
      "read",
      "glob",
      "grep",
      "write",
      "edit",
      "bash",
      "ask",
      "task",
    ]);
  });

  it("describes the roster and the ad-hoc rules for the model", () => {
    const tools = createBuiltinTools({ host, mode: "agent", ask, subagents: bridge });
    const description = String((tools.task as { description: string }).description);
    expect(description).toContain("explore —");
    expect(description).toContain("ad-hoc");
    expect(description).toContain("cannot spawn");
  });
});

describe("the plan tools", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  /** A tool set over a real plan file in a temp folder, with the panel's side stubbed. */
  const setupPlan = (accepted = true, feedback?: string, comments?: PlanComment[]) => {
    const dir = mkdtempSync(join(tmpdir(), "acpio-plan-tools-"));
    dirs.push(dir);
    const file = join(dir, "plan.md");
    const published: PlanState[] = [];
    const approve = vi.fn(async () => ({
      accepted,
      ...(feedback ? { feedback } : {}),
      ...(comments ? { comments } : {}),
    }));
    const bridge: PlanBridge = {
      file,
      path: ".acpio/plan.md",
      read: () => readPlan(file),
      write: (state) => {
        writePlan(file, state);
        published.push(state);
      },
      approve,
    };
    const tools = createBuiltinTools({
      host: { request: vi.fn(async () => ({})) },
      ask: vi.fn(async () => undefined),
      sessionId: "S1",
      plan: bridge,
    });
    return { tools, file, published, approve };
  };

  it("is offered only to the session's own tool set", () => {
    expect(Object.keys(setup().tools)).not.toContain("plan");
    expect(Object.keys(setupPlan().tools)).toContain("apply_plan");
  });

  it("writes the steps into the plan file, and publishes the same state", async () => {
    const { tools, file, published } = setupPlan();
    await expect(
      exec(tools, "plan", {
        entries: [
          { content: " Read the code ", status: "in_progress" },
          { content: "Fix it" },
          { content: "   " },
        ],
      }),
    ).resolves.toContain("2 step(s)");
    const onDisk = readPlan(file);
    expect(onDisk?.entries).toEqual([
      { content: "Read the code", status: "in_progress", priority: "medium" },
      { content: "Fix it", status: "pending", priority: "medium" },
    ]);
    expect(onDisk?.stage).toBe("draft");
    expect(published.at(-1)).toEqual(onDisk);
  });

  it("carries the document into the file when the user asked for a plan", async () => {
    const { tools, file } = setupPlan();
    await expect(
      exec(tools, "plan", {
        name: " Export ",
        overview: "  Three steps. ",
        plan: "## Файлы\n\n`chatExport.ts`.",
        entries: [{ content: "Read the code" }],
      }),
    ).resolves.toContain("Plan published");
    const onDisk = readPlan(file);
    expect(onDisk?.name).toBe("Export");
    expect(onDisk?.overview).toBe("Three steps.");
    // The detailed part keeps its own headings; only the wrapper is the file's.
    expect(onDisk?.plan).toBe("## Файлы\n\n`chatExport.ts`.");
  });

  it("keeps the document a later status call carries none of", async () => {
    const { tools, file } = setupPlan();
    await exec(tools, "plan", {
      name: "Export",
      overview: "Three steps.",
      entries: [{ content: "Read the code" }],
    });
    await exec(tools, "plan", { name: "  ", entries: [{ content: "Read the code", status: "completed" }] });
    const onDisk = readPlan(file);
    expect(onDisk?.name).toBe("Export");
    expect(onDisk?.overview).toBe("Three steps.");
    expect(onDisk?.entries[0]?.status).toBe("completed");
  });

  it("republishes the file untouched when the call carries nothing", async () => {
    const { tools, file, published } = setupPlan();
    await exec(tools, "plan", { entries: [{ content: "Read the code" }] });
    const before = published.length;
    await exec(tools, "plan", {});
    expect(published).toHaveLength(before + 1);
    expect(published.at(-1)?.entries.map((e) => e.content)).toEqual(["Read the code"]);
    expect(readPlan(file)?.entries).toHaveLength(1);
  });

  it("asks the reader before implementing, and only approval flips the stage", async () => {
    const { tools, file, approve } = setupPlan(true);
    await exec(tools, "plan", {
      problem: "The export drops the plan, so a reader loses it on copy.",
      overview: "Add a plan branch to the export.",
      entries: [{ content: "Read the code" }],
    });
    await expect(exec(tools, "apply_plan", {})).resolves.toContain("Plan approved");
    expect(approve).toHaveBeenCalledTimes(1);
    expect(readPlan(file)?.stage).toBe("applying");
  });

  it("leaves the plan in draft when the reader says no, and ends the turn there", async () => {
    const { tools, file } = setupPlan(false);
    await exec(tools, "plan", {
      problem: "The export drops the plan.",
      entries: [{ content: "Read the code" }],
    });
    const answer = await exec(tools, "apply_plan", {});
    expect(answer).toContain("did not approve");
    // A refusal is not an invitation to rework the plan on the reader's behalf:
    // their own words come next. The plan stays a draft until then.
    expect(answer).toContain("end the turn");
    expect(readPlan(file)?.stage).toBe("draft");
  });

  it("does not turn a closed card into a refusal the reader never gave", async () => {
    const { tools, file, approve } = setupPlan(false);
    await exec(tools, "plan", {
      problem: "The export drops the plan.",
      entries: [{ content: "Read the code" }],
    });
    // The X dismissed the card: no words, and no verdict of the reader's.
    approve.mockResolvedValueOnce({ accepted: false, dismissed: true });
    const answer = await exec(tools, "apply_plan", {});
    expect(answer).toContain("closed the card");
    expect(answer).not.toContain("did not approve");
    expect(answer).toContain("End the turn");
    expect(readPlan(file)?.stage).toBe("draft");
  });

  it("hands the reader's own words back so the same turn reworks the plan", async () => {
    const { tools, file, approve } = setupPlan(false, "Добавь шаг с тестами");
    await exec(tools, "plan", {
      problem: "The export drops the plan.",
      entries: [{ content: "Read the code" }],
    });
    const answer = await exec(tools, "apply_plan", {});
    // What the reader typed is the answer the model has to act on — not a
    // refusal to swallow and end the turn over.
    expect(answer).toContain("Добавь шаг с тестами");
    expect(answer).toContain("apply_plan");
    expect(answer).not.toContain("end the turn");
    expect(readPlan(file)?.stage).toBe("draft");

    // The same turn asks again, and this time the reader agrees.
    approve.mockResolvedValueOnce({ accepted: true });
    await exec(tools, "plan", { entries: [{ content: "Read the code" }, { content: "Tests" }] });
    await expect(exec(tools, "apply_plan", {})).resolves.toContain("Plan approved");
    expect(readPlan(file)?.stage).toBe("applying");
  });

  it("takes the pace from the call and keeps it", async () => {
    const { tools, file } = setupPlan(true);
    await exec(tools, "plan", {
      problem: "The export drops the plan.",
      entries: [{ content: "Read the code" }],
    });
    await exec(tools, "apply_plan", { pacing: "step" });
    expect(readPlan(file)?.pacing).toBe("step");
  });

  it("hands the reader's comments to the model with the approval", async () => {
    const { tools, file } = setupPlan(true, undefined, [
      { anchor: "Шаги 2: «Тесты»", text: "Покрой крайний случай" },
      { text: "Не трогай соседний модуль" },
    ]);
    await exec(tools, "plan", {
      problem: "The export drops the plan.",
      entries: [{ content: "Read the code" }, { content: "Тесты" }],
    });
    const answer = await exec(tools, "apply_plan", {});
    expect(answer).toContain("Покрой крайний случай");
    expect(answer).toContain("Шаги 2: «Тесты»");
    expect(answer).toContain("Не трогай соседний модуль");
    expect(readPlan(file)?.stage).toBe("applying");
  });

  it("raises no approval card for a draft whose steps are all completed", async () => {
    const { tools, file, approve } = setupPlan(true);
    await exec(tools, "plan", {
      problem: "The export drops the plan.",
      entries: [{ content: "Read the code", status: "completed" }],
    });
    const answer = await exec(tools, "apply_plan", {});
    expect(answer).toContain("nothing left to approve");
    expect(approve).not.toHaveBeenCalled();
    expect(readPlan(file)?.stage).toBe("draft");
  });

  it("refuses to apply a plan that has no steps", async () => {
    const { tools, approve } = setupPlan(true);
    await expect(exec(tools, "apply_plan", {})).rejects.toThrow(/no steps yet/);
    expect(approve).not.toHaveBeenCalled();
  });

  it("refuses to apply a plan that states no problem", async () => {
    // What the reader approves is the problem and its solution: a list with no
    // reason behind it is not something to agree with.
    const { tools, file, approve } = setupPlan(true);
    await exec(tools, "plan", { overview: "Three steps.", entries: [{ content: "Read the code" }] });
    await expect(exec(tools, "apply_plan", {})).rejects.toThrow(/states no problem/);
    expect(approve).not.toHaveBeenCalled();
    expect(readPlan(file)?.stage).toBe("draft");

    // Said once, the plan is approvable — and the problem is in the file.
    await exec(tools, "plan", { problem: "The export drops the plan." });
    expect(readPlan(file)?.problem).toBe("The export drops the plan.");
    await expect(exec(tools, "apply_plan", {})).resolves.toContain("Plan approved");
  });
});
