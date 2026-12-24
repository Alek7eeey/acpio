// Deterministic fake ACP agent (NDJSON over stdio) for the AcpClient
// integration suite. Behavior is fixed; a few env vars switch error paths:
//   FAKE_PROMPT_ERROR=1   → session/prompt fails
//   FAKE_PROMPT_BUSY=1    → every session/prompt fails OMP-style session_busy
//                            (-32003, data.reason="session_busy")
//   FAKE_PROMPT_BUSY_ONCE=1 → only the first session/prompt fails that way
//   FAKE_AUTONOMOUS=1     → streams an autonomous turn after session/new with
//                            no owning prompt (OMP background-job wake);
//                            session/prompt while it streams answers session_busy
//   prompt containing "EXIT-NOW" → process exits with code 1 mid-turn
//   prompt containing "SLOW-ACTIVE" → streams updates then finishes (tests timeout extend)
//   prompt containing "SLOW-SILENT" → stays quiet then finishes (tests hard timeout)
//   prompt containing "TOOL-SILENT" → opens a tool, runs it past the idle
//                            ceiling, then completes the tool and the turn
//                            (the open tool must keep the prompt alive)
//   prompt containing "TOOL-THEN-SILENT" → opens and closes a tool at once,
//                            then stays quiet (the exemption must be released)
//   prompt containing "TOOL-NOEND" → opens a tool and finishes the turn
//                            without ever closing it (a stale entry must not
//                            exempt the NEXT prompt from its idle ceiling)
//   prompt containing "SLOW-HANG" → streams one thought, then holds the turn
//                            open forever: only an interrupt can free the runtime
//   prompt containing "SUBAGENT-CHILD" → speaks opencode's subagent wire: a
//                            "subagent" spawn tool_call plus
//                            opencode/session/child_update frames (status/
//                            update) — one merged subagent card is the result
//   prompt starting with "PERMISSION:" → issues session/request_permission
//                                  and waits for the client's decision
//   prompt starting with "ELICIT:" → issues elicitation/create (form mode),
//                                  waits, then echoes the answer back
//   prompt starting with "SAY:<text>" → answers with exactly that text (the
//                                  orchestrator's own words in the chat, driven
//                                  by an internal prompt that leaves no bubble)
//   prompt starting with "ELICIT-ASK:<prompt>|<opt;opt>[|<review path>]"
//                                  (`;` between options: a label may carry a comma)
//                                → the approval card the builtin orchestrator's
//                                  ask_human draws: one question with options,
//                                  the file to read first (acpio.review), and
//                                  the picked label read back as the answer
//   prompt starting with "ASK:<title>|<prompt>|<opt,opt>" → issues
//                                  session/ask_question with those choices and
//                                  waits for the answer (the inline question
//                                  card: two buttons, no free text)
//   prompt starting with "MCP-LIST" → replies with the MCP server names the
//                                  client sent for this session (new/load/resume)
//   prompt starting with "ELICIT-DIE:" → issues elicitation/create, ends the
//                                  turn, then exits(1) before any answer
//   FAKE_COMMANDS=1       → announces available_commands right after
//                            session/new, the way a real harness does (the
//                            board's new-task form asks for that list before
//                            any session exists)
import readline from "node:readline";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CONFIG_OPTIONS = [
  {
    id: "model",
    name: "Model",
    type: "select",
    currentValue: "fake-model",
    options: [
      { value: "fake-model", name: "Fake Model" },
      { value: "other", name: "Other" },
    ],
  },
  {
    id: "mode",
    name: "Mode",
    type: "select",
    currentValue: "default",
    options: [{ value: "default", name: "Default" }],
  },
];

let nextSession = 1;
const sessions = new Set();
/** sessionId → server names the client passed at new/resume/load. */
const mcpBySession = new Map();
const pending = new Map(); // requestId → { resolve }

/** Remaining session/prompt calls that answer session_busy (env-driven, read at spawn). */
let busyPromptsLeft =
  process.env.FAKE_PROMPT_BUSY === "1"
    ? Number.POSITIVE_INFINITY
    : process.env.FAKE_PROMPT_BUSY_ONCE === "1"
      ? 1
      : 0;
/** True while the autonomous (never-prompted) turn streams. */
let autonomousBusy = false;

/** The exact shape OMP answers a prompt issued during its own turn with. */
function sessionBusyError() {
  const err = new Error(
    "Agent is already processing. Use steer() or followUp() to queue messages, or wait for completion.",
  );
  err.code = -32003;
  err.data = { reason: "session_busy", hint: "steer|followUp|wait" };
  return err;
}

/** The harness's own `/` menu, sent right after session/new (`FAKE_COMMANDS=1`). */
function announceCommands(sessionId) {
  if (process.env.FAKE_COMMANDS !== "1") return;
  notify("session/update", {
    sessionId,
    update: {
      sessionUpdate: "available_commands_update",
      availableCommands: [
        { name: "fake-command", description: "A command only this harness knows" },
      ],
    },
  });
}

/** After session/new, stream a turn the host never prompted (OMP bg-job wake). */
function startAutonomousTurn(sessionId) {
  if (process.env.FAKE_AUTONOMOUS !== "1") return;
  autonomousBusy = true;
  void (async () => {
    try {
      const chunks = ["autonomous start", "autonomous middle", "autonomous done"];
      for (let i = 0; i < chunks.length; i++) {
        await sleep(i === 0 ? 100 : 450);
        notify("session/update", {
          sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            messageId: `auto-${i}`,
            content: { type: "text", text: chunks[i] },
          },
        });
      }
    } finally {
      autonomousBusy = false;
    }
  })();
}

function write(msg) {
  process.stdout.write(JSON.stringify(msg) + "\n");
}
function notify(method, params) {
  write({ jsonrpc: "2.0", method, params });
}
function waitForResponse(id) {
  return new Promise((resolve) => pending.set(id, { resolve }));
}

async function handle(method, params, id) {
  switch (method) {
    case "initialize":
      return {
        protocolVersion: 1,
        agentCapabilities: {
          loadSession: true,
          mcpCapabilities: { http: true },
          promptCapabilities: { embeddedContext: true },
          sessionCapabilities: { resume: {}, close: {} },
        },
        serverInfo: { name: "fake-agent", version: "1.0.0" },
      };
    case "authenticate":
      return {};
    case "session/new": {
      const sessionId = `fake-sess-${nextSession++}`;
      sessions.add(sessionId);
      if (Array.isArray(params.mcpServers)) {
        mcpBySession.set(
          sessionId,
          params.mcpServers.map((s) => String(s?.name ?? "")),
        );
      }
      startAutonomousTurn(sessionId);
      announceCommands(sessionId);
      return {
        sessionId,
        configOptions: structuredClone(CONFIG_OPTIONS),
        modes: { availableModes: [] },
      };
    }
    case "session/resume": {
      const sid = String(params.sessionId ?? "");
      if (!sid.startsWith("fake-sess-")) throw new Error(`ACP session not found: ${sid}`);
      if (Array.isArray(params.mcpServers)) {
        mcpBySession.set(
          sid,
          params.mcpServers.map((s) => String(s?.name ?? "")),
        );
      }
      return { configOptions: structuredClone(CONFIG_OPTIONS) };
    }
    case "session/load": {
      const sid = String(params.sessionId ?? "");
      if (!sid.startsWith("fake-sess-")) throw new Error(`ACP session not found: ${sid}`);
      if (Array.isArray(params.mcpServers)) {
        mcpBySession.set(
          sid,
          params.mcpServers.map((s) => String(s?.name ?? "")),
        );
      }
      // Per ACP: replay stored history via session/update before responding.
      notify("session/update", {
        sessionId: sid,
        update: {
          sessionUpdate: "user_message_chunk",
          messageId: "m1",
          content: { type: "text", text: "earlier user message" },
        },
      });
      notify("session/update", {
        sessionId: sid,
        update: {
          sessionUpdate: "agent_message_chunk",
          messageId: "m2",
          content: { type: "text", text: "earlier agent reply" },
        },
      });
      return { configOptions: structuredClone(CONFIG_OPTIONS) };
    }
    case "session/prompt": {
      if (process.env.FAKE_PROMPT_ERROR === "1") {
        throw new Error("fake prompt failure");
      }
      if (busyPromptsLeft > 0) {
        busyPromptsLeft -= 1;
        throw sessionBusyError();
      }
      if (autonomousBusy) throw sessionBusyError();
      const text = String(params.prompt?.[0]?.text ?? "");
      if (text.includes("EXIT-NOW")) {
        process.exit(1);
      }
      if (text.includes("SUBAGENT-CHILD")) {
        // opencode's exact subagent shape (see tmp/probe output): the parent
        // spawn call carries `name`, the child stream rides its own method.
        const root = String(params.sessionId);
        const child = "ses_childfake0001";
        const ids = { rootSessionId: root, childSessionId: child, parentSessionId: root, depth: 1, title: "Answer 2+2" };
        notify("session/update", {
          sessionId: root,
          update: {
            sessionUpdate: "tool_call",
            toolCallId: "sub-t1",
            name: "subagent",
            title: "subagent",
            kind: "think",
            status: "pending",
            locations: [],
            rawInput: {},
          },
        });
        notify("session/update", {
          sessionId: root,
          update: {
            sessionUpdate: "tool_call_update",
            toolCallId: "sub-t1",
            status: "in_progress",
            kind: "think",
            title: "subagent",
            locations: [],
            rawInput: { agent: "general", description: "Answer 2+2", prompt: "What is 2+2?" },
          },
        });
        notify("opencode/session/child_update", { ...ids, type: "status", status: "running" });
        notify("opencode/session/child_update", {
          ...ids,
          type: "update",
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "4" },
            _meta: { "opencode/child-session": { id: child, parentID: root, depth: 1, title: "Answer 2+2" } },
          },
        });
        notify("opencode/session/child_update", { ...ids, type: "status", status: "completed" });
        notify("session/update", {
          sessionId: root,
          update: {
            sessionUpdate: "tool_call_update",
            toolCallId: "sub-t1",
            status: "completed",
            content: [{ type: "content", content: { type: "text", text: "4" } }],
          },
        });
        notify("session/update", {
          sessionId: root,
          update: {
            sessionUpdate: "agent_message_chunk",
            messageId: "sub-final",
            content: { type: "text", text: "4" },
          },
        });
        return { stopReason: "end_turn" };
      }
      if (text.includes("SLOW-ACTIVE")) {
        // Keep sending traffic past a short host timeout so the client must
        // extend the wait instead of rejecting an active turn.
        for (let i = 0; i < 6; i++) {
          await sleep(45);
          notify("session/update", {
            sessionId: params.sessionId,
            update: {
              sessionUpdate: "agent_thought_chunk",
              messageId: `slow-${i}`,
              content: { type: "text", text: `tick ${i}` },
            },
          });
        }
        notify("session/update", {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            messageId: "slow-final",
            content: { type: "text", text: "slow-active done" },
          },
        });
        return { stopReason: "end_turn" };
      }
      if (text.includes("SLOW-HANG")) {
        // A turn that never ends on its own. A host that queues the next prompt
        // behind it waits forever; one that interrupts sends it right away.
        notify("session/update", {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "agent_thought_chunk",
            messageId: "hang-0",
            content: { type: "text", text: "hang tick" },
          },
        });
        await new Promise(() => {});
      }
      if (text.includes("SLOW-SILENT")) {
        await sleep(250);
        return { stopReason: "end_turn" };
      }
      if (text.includes("TOOL-SILENT")) {
        // The tool runs silently past the short idle ceiling: the open
        // tool_call is the only thing saying the agent is alive.
        notify("session/update", {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "tool_call",
            toolCallId: "tool-silent-1",
            title: "js eval",
            toolName: "js",
            kind: "execute",
            status: "in_progress",
          },
        });
        await sleep(300);
        notify("session/update", {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "tool_call_update",
            toolCallId: "tool-silent-1",
            status: "completed",
          },
        });
        notify("session/update", {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            messageId: "tool-silent-final",
            content: { type: "text", text: "tool silent done" },
          },
        });
        return { stopReason: "end_turn" };
      }
      if (text.includes("TOOL-THEN-SILENT")) {
        // Tool opens and closes immediately — nothing is running afterwards,
        // so the idle ceiling must fire exactly as it does without a tool.
        notify("session/update", {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "tool_call",
            toolCallId: "tool-quick-1",
            title: "js eval",
            toolName: "js",
            kind: "execute",
            status: "in_progress",
          },
        });
        notify("session/update", {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "tool_call_update",
            toolCallId: "tool-quick-1",
            status: "completed",
          },
        });
        await sleep(400);
        return { stopReason: "end_turn" };
      }
      if (text.includes("TOOL-NOEND")) {
        // The tool never reports a terminal status: whatever the host tracked
        // for it must not survive into the next prompt.
        notify("session/update", {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "tool_call",
            toolCallId: "tool-noend-1",
            title: "js eval",
            toolName: "js",
            kind: "execute",
            status: "in_progress",
          },
        });
        return { stopReason: "end_turn" };
      }
      if (text.startsWith("ELICIT-DIE:")) {
        // Ask, complete the turn, then die before any answer arrives: the host
        // must keep the question answerable across the agent's death.
        const requestId = `elicit-die-${nextSession++}-${Date.now()}`;
        write({
          jsonrpc: "2.0",
          id: requestId,
          method: "elicitation/create",
          params: {
            sessionId: params.sessionId,
            mode: "form",
            message: text.slice("ELICIT-DIE:".length).trim(),
            requestedSchema: {
              type: "object",
              properties: { answer: { type: "string", title: "Pick one", enum: ["red", "green"] } },
              required: ["answer"],
            },
          },
        });
        setTimeout(() => process.exit(1), 150);
        return { stopReason: "end_turn" };
      }
      if (text.startsWith("MCP-LIST")) {
        const names = mcpBySession.get(String(params.sessionId ?? "")) ?? [];
        notify("session/update", {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            messageId: "mcp-list",
            content: { type: "text", text: `mcp=${names.join(",")}` },
          },
        });
        return { stopReason: "end_turn" };
      }
      if (text.startsWith("ASK:")) {
        // The inline question card: a title, one prompt, and the options the
        // caller names — the shape words a one-pick card is drawn from.
        // The host appends its own note to the first prompt of a chat, so only
        // the line that carries the request is read.
        const [title = "Question", prompt = "", options = "yes,no"] = (
          text.split("\n")[0] ?? text
        )
          .slice("ASK:".length)
          .split("|");
        // The row that carries the drift warning itself, so a spec sees what the
        // chat drew before the card: the numbers, and the archive link.
        notify("session/update", {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "context_drift",
            sessionId: params.sessionId,
            seq: 4,
            messages: 6,
            prevMessages: 4,
            prefixSame: 2,
            systemChanged: false,
            toolsChanged: false,
            logMode: "full",
          },
        });
        const requestId = `ask-${nextSession++}-${Date.now()}`;
        write({
          jsonrpc: "2.0",
          id: requestId,
          method: "session/ask_question",
          params: {
            sessionId: params.sessionId,
            title,
            questions: [
              {
                id: "ask",
                prompt,
                options: options
                  .split(",")
                  .map((entry, i) => ({ id: `opt-${i}`, label: entry.trim() })),
              },
            ],
          },
        });
        const answer = await waitForResponse(requestId);
        return { stopReason: "end_turn", questionAnswer: answer };
      }
      if (text.startsWith("SAY:")) {
        notify("session/update", {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            messageId: `say-${nextSession++}`,
            content: { type: "text", text: text.slice("SAY:".length).trim() },
          },
        });
        return { stopReason: "end_turn" };
      }
      if (text.startsWith("ELICIT-ASK:")) {
        // The approval card the builtin orchestrator's `ask_human` draws: one
        // question with options, the file the answer is about, and the picked
        // label read back — the flow's human step, without a model.
        const [prompt = "", options = "", review = ""] = (text.split("\n")[0] ?? text)
          .slice("ELICIT-ASK:".length)
          .split("|");
        const choices = options
          .split(";")
          .map((label) => label.trim())
          .filter(Boolean);
        const requestId = `elicit-ask-${nextSession++}-${Date.now()}`;
        write({
          jsonrpc: "2.0",
          id: requestId,
          method: "elicitation/create",
          params: {
            sessionId: params.sessionId,
            mode: "form",
            message: prompt.trim(),
            requestedSchema: {
              type: "object",
              properties: {
                answer: {
                  type: "string",
                  title: prompt.trim(),
                  oneOf: choices.map((label, i) => ({ const: `opt-${i}`, title: label })),
                },
                answer__other: { type: "string", title: "Other" },
              },
              required: ["answer"],
            },
            ...(review.trim() ? { acpio: { review: review.trim() } } : {}),
          },
        });
        const reply = await waitForResponse(requestId);
        const picked = String(reply?.content?.answer ?? "");
        const label = choices[Number(picked.replace("opt-", ""))] ?? picked;
        notify("session/update", {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            messageId: `elicit-ask-${nextSession++}`,
            content: { type: "text", text: `Принял: ${label}` },
          },
        });
        return { stopReason: "end_turn" };
      }
      if (text.startsWith("ELICIT:")) {
        const requestId = `elicit-${nextSession++}-${Date.now()}`;
        write({
          jsonrpc: "2.0",
          id: requestId,
          method: "elicitation/create",
          params: {
            sessionId: params.sessionId,
            mode: "form",
            message: text.slice("ELICIT:".length).trim(),
            requestedSchema: {
              type: "object",
              properties: {
                answer: {
                  type: "string",
                  title: "Pick one",
                  enum: ["red", "green"],
                },
              },
              required: ["answer"],
            },
          },
        });
        const reply = await waitForResponse(requestId);
        notify("session/update", {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            messageId: "elicit-final",
            content: { type: "text", text: `elicitation reply: ${JSON.stringify(reply)}` },
          },
        });
        return { stopReason: "end_turn" };
      }
      if (text.startsWith("PERMISSION:")) {
        const requestId = `perm-${nextSession++}-${Date.now()}`;
        write({
          jsonrpc: "2.0",
          id: requestId,
          method: "session/request_permission",
          params: {
            sessionId: params.sessionId,
            request: { type: "request_approval", message: text.slice("PERMISSION:".length) },
          },
        });
        const decision = await waitForResponse(requestId);
        return { stopReason: "end_turn", permissionDecision: decision };
      }
      if (text.includes("PHASED")) {
        // thought → tool → thought → text: reasoning phases must stay
        // separate blocks interleaved with the tool row.
        notify("session/update", {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "agent_thought_chunk",
            messageId: "am1",
            content: { type: "text", text: "phase one thinking" },
          },
        });
        notify("session/update", {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "tool_call",
            toolCallId: "tool-phased-1",
            title: "search_files",
            toolName: "search_files",
            kind: "other",
            status: "pending",
          },
        });
        notify("session/update", {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "tool_call_update",
            toolCallId: "tool-phased-1",
            status: "completed",
            rawOutput: { ok: true },
          },
        });
        notify("session/update", {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "agent_thought_chunk",
            messageId: "am2",
            content: { type: "text", text: "phase two thinking" },
          },
        });
        notify("session/update", {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            messageId: "am3",
            content: { type: "text", text: "phased answer" },
          },
        });
        return { stopReason: "end_turn" };
      }
      if (text.includes("PICTURE")) {
        // An answer that shows a picture it saved itself: the markdown is a
        // plain path in the chat's folder, the way a real agent writes one.
        notify("session/update", {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            messageId: "pic1",
            content: { type: "text", text: "Screenshot: ![shot](shot.png)" },
          },
        });
        return { stopReason: "end_turn" };
      }
      if (text.includes("PLACEHOLDER")) {
        // OMP-style filler for a model message that came out empty: the harness
        // sends it as a regular message chunk after the turn's activity.
        notify("session/update", {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "agent_thought_chunk",
            messageId: "am1",
            content: { type: "text", text: "worked, said nothing" },
          },
        });
        notify("session/update", {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            messageId: "am2",
            content: {
              type: "text",
              text: "[System: Empty message content sanitised to satisfy protocol]",
            },
          },
        });
        return { stopReason: "end_turn" };
      }
      notify("session/update", {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: "agent_thought_chunk",
          messageId: "am1",
          content: { type: "text", text: "thinking hard" },
        },
      });
      notify("session/update", {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          messageId: "am2",
          content: { type: "text", text: `echo: ${text}` },
        },
      });
      return { stopReason: "end_turn" };
    }
    case "session/cancel":
      return {};
    case "session/set_config_option":
      return {
        configOptions: CONFIG_OPTIONS.map((o) =>
          o.id === params.configId ? { ...o, currentValue: String(params.value ?? "") } : o,
        ),
      };
    case "session/set_mode":
      return {};
    case "session/close":
      sessions.delete(params.sessionId);
      return {};
    default:
      throw new Error(`unknown method: ${method}`);
  }
}

const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  if (msg.id !== undefined && pending.has(msg.id)) {
    // A response to one of our outbound requests (e.g. permission decision).
    const entry = pending.get(msg.id);
    pending.delete(msg.id);
    entry.resolve(msg.result ?? msg.error);
    return;
  }
  if (msg.id === undefined) return; // client notification — ignore
  handle(String(msg.method ?? ""), msg.params ?? {}, msg.id)
    .then((result) => write({ jsonrpc: "2.0", id: msg.id, result }))
    .catch((err) => {
      const e = err instanceof Error ? err : new Error(String(err));
      write({
        jsonrpc: "2.0",
        id: msg.id,
        error: {
          code: typeof e.code === "number" ? e.code : -32000,
          message: e.message,
          ...(e.data === undefined ? {} : { data: e.data }),
        },
      });
    });
});
