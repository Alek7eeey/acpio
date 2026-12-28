/**
 * The orchestrator's tools: an agent that leads a workspace task does not do
 * the work itself — it opens chats, waits for them, moves the task along the
 * flow, leases the environment and resources, and asks the human when the
 * decision is theirs. Every call is one RPC to the server (`builtin/board`)
 * which owns the rules: edges and gates, leases, limits.
 *
 * Declared only for a chat whose frozen head says `orchestrator` — a child
 * chat is built without the flag, so subagents never get these tools.
 */
import { tool, type ToolSet } from "ai";
import { z } from "zod";
import type { HostClient } from "./host.js";
import { askRequestedSchema, renderAskAnswers, type AskQuestion } from "./tools.js";

export interface OrchestratorToolOptions {
  host: HostClient;
  sessionId: string;
  /** Read-only turn (`/ask`): every board tool refuses, the declarations stay. */
  readOnly?: boolean;
  /** Declare `stage_offer`; frozen in the head so an older chat keeps its tools. */
  stageOffer?: boolean;
  /** `ask_human` may name the file to review; frozen with the head so an older
   *  chat keeps the declaration bytes it already sent. */
  askReview?: boolean;
  /** `offer_workspace` shows a button opening the task's env folder in the code
   *  editor; frozen with the head so an older chat keeps its tool list. */
  offerWorkspace?: boolean;
}

const READ_ONLY_REFUSAL =
  "Read-only turn: this orchestrator tool was not performed. The answer in the chat is the whole result.";

/** Every tool answer is text: a string or `{text}` from the server. */
function asText(res: unknown): string {
  if (typeof res === "string") return res;
  if (res && typeof res === "object" && typeof (res as { text?: unknown }).text === "string") {
    return (res as { text: string }).text;
  }
  return JSON.stringify(res ?? null);
}

export function makeOrchestratorTools(opts: OrchestratorToolOptions): ToolSet {
  const { host, sessionId } = opts;
  const board = (params: Record<string, unknown>) => host.request<Record<string, unknown>>("builtin/board", { sessionId, ...params });
  const guard = () => {
    if (opts.readOnly === true) throw new Error(READ_ONLY_REFUSAL);
  };
  const call = async (params: Record<string, unknown>): Promise<string> => {
    guard();
    return asText(await board(params));
  };

  const spawnChat = tool({
    description:
      "Open a new worker chat in a folder of the workspace and give it a brief right away. Returns the chat id; when " +
      "the chat finishes its turn (or asks a question) a note arrives here on its own with that id — read the answer " +
      "with `chat_result`. Brief it as you would a person: what to do, not where things are — the chat's " +
      "system prompt names its env, its task context and where the report goes. " +
      "`cwd` is a folder relative to the workspace root: a folder of your own (make it with bash first) works — it " +
      "takes no env and no clone. Without `cwd` the chat works in the task environment, the repo checkout itself " +
      "(its root, where AGENTS.md and the repo's rules sit). Clone the repo into an env folder first: a chat in an " +
      "empty env folder is refused.",
    inputSchema: z.object({
      brief: z
        .string()
        .describe(
          "The goal in one sentence, as a person would say it: «Add a board workspaces section to the README». " +
            "The chat already has its clone, branch, port, manifest, task context and where the report goes — give the goal, nothing else.",
        ),
      title: z.string().optional().describe("Short chat title shown in the rail."),
      cwd: z
        .string()
        .optional()
        .describe(
          "Folder for the chat, relative to the workspace root; default = the task environment. Your own new folder fits too: make it with bash first.",
        ),
      taskId: z
        .string()
        .optional()
        .describe("The task the chat works for — needed only when this chat leads more than one task."),
    }),
    execute: async (input) => call({ op: "spawn_chat", ...input }),
  });

  const chatSend = tool({
    description:
      "Send a message to a chat of a task you lead (it continues its work from where it is). When its turn ends a note " +
      "arrives here on its own. When the chat is waiting on a question (its question is relayed here), the message is " +
      "delivered as the answer and the chat carries on. By default the message waits in the chat's queue until its running turn ends; " +
      "`delivery: \"steer\"` interrupts that turn and delivers the message at once — what the chat was doing is stopped, " +
      "so reserve it for a change of plan rather than an addition.",
    inputSchema: z.object({
      chatId: z.string(),
      text: z.string(),
      delivery: z
        .enum(["queue", "steer"])
        .optional()
        .describe(
          "`queue` (default): wait until the chat's current turn ends. `steer`: interrupt the running turn and send now.",
        ),
    }),
    execute: async (input) => call({ op: "chat_send", ...input }),
  });

  const chatResult = tool({
    description: "The chat's last answer plus the list of report files it left in `reports/`.",
    inputSchema: z.object({ chatId: z.string() }),
    execute: async (input) => call({ op: "chat_result", ...input }),
  });

  const chatRead = tool({
    description: "The last messages of a chat (a short preview of who said what).",
    inputSchema: z.object({
      chatId: z.string(),
      limit: z.number().int().positive().max(40).optional(),
    }),
    execute: async (input) => call({ op: "chat_read", ...input }),
  });

  const chatStop = tool({
    description:
      "Stop a chat's running turn: it goes idle at once and keeps its history; `chat_send` continues it later. " +
      "`task_close` stops every chat of the task at once.",
    inputSchema: z.object({ chatId: z.string() }),
    execute: async (input) => call({ op: "chat_stop", ...input }),
  });

  const askReview = opts.askReview === true;
  const askHuman = tool({
    description:
      "Ask the human a question and wait for the answer. Use it when the decision is theirs — a choice between two " +
      "approaches, missing access. For a `human` gate on the flow use `stage_offer`: its buttons do the move. " +
      "`options` turns it into a choice list." +
      (askReview
        ? " When the answer needs a file read first — a stage's plan or report — pass `review`: the card then leads " +
          "with a button that opens that file in the viewer, where the person reads it and leaves remarks. " +
          "The question is the question alone, one line (e.g. «Approve the move to development?»): the result is that " +
          "file and the person opens it from the card — do not retell it in the question. " +
          "An approval's options name the action the person takes, not a state: e.g. «Апрув, в разработку» / " +
          "«Отправить на доработку» (approve and move / send back for rework), not «Есть замечания»."
        : ""),
    inputSchema: z.object({
      question: z.string(),
      options: z.array(z.string()).optional(),
      multiple: z.boolean().optional(),
      ...(askReview
        ? {
            review: z
              .string()
              .optional()
              .describe(
                "A file of the task context the person should read before answering, e.g. `reports/analysis.md`. " +
                  "The card gives them a button that opens it in the report viewer, where they leave remarks.",
              ),
            taskId: z
              .string()
              .optional()
              .describe(
                "The task whose context holds `review` — only needed when this chat leads more than one task.",
              ),
          }
        : {}),
    }),
    execute: async (input) => {
      guard();
      const marked = input as { review?: string; taskId?: string };
      const review = askReview ? String(marked.review ?? "").trim() : "";
      const reviewTaskId = askReview ? String(marked.taskId ?? "").trim() : "";
      const questions: AskQuestion[] = [
        {
          id: "answer",
          question: input.question,
          ...(input.options?.length
            ? {
                options: input.options.map((label, i) => ({ id: String(i + 1), label })),
                multiple: input.multiple === true,
              }
            : {}),
        },
      ];
      const res = await host.request<{ action?: string; content?: Record<string, unknown> }>("elicitation/create", {
        sessionId,
        mode: "form",
        message: input.question,
        requestedSchema: askRequestedSchema(questions),
        // The card draws the file the question is about as a button into the
        // viewer: the reader reads it and leaves remarks there (host marker).
        ...(review ? { acpio: { review, ...(reviewTaskId ? { taskId: reviewTaskId } : {}) } } : {}),
      });
      if (res?.action === "decline") return "The human declined to answer. Do not ask again — continue on a stated assumption or stop and explain.";
      if (res?.action !== "accept") return "The question was left unanswered. Ask again if it still blocks you, otherwise continue and state what you assumed.";
      return renderAskAnswers(questions, res.content ?? {});
    },
  });

  const createTask = tool({
    description:
      "Create a new task on the same board, led by this chat. `from` names tasks whose context the new task reads " +
      "(live `from/<id>` links in its task context). Fails when the workspace forbids orchestrator-created tasks " +
      "or the active-task limit is reached.",
    inputSchema: z.object({
      title: z.string(),
      brief: z.string().describe("The task description — what it is and what done looks like."),
      from: z.array(z.string()).optional(),
    }),
    execute: async (input) => call({ op: "create_task", ...input }),
  });

  const taskList = tool({
    description: "The tasks this chat leads: id, title, open/closed, current stage.",
    inputSchema: z.object({}),
    execute: async () => call({ op: "task_list" }),
  });

  const taskSend = tool({
    description: "Send a message to the lead chat of another task this chat leads.",
    inputSchema: z.object({ taskId: z.string(), text: z.string() }),
    execute: async (input) => call({ op: "task_send", ...input }),
  });

  const taskClose = tool({
    description: "Close a task: its card is done, its chats are stopped. The context stays.",
    inputSchema: z.object({ taskId: z.string(), note: z.string().optional() }),
    execute: async (input) => call({ op: "task_close", ...input }),
  });

  const leaseEnv = tool({
    description:
      "Take an environment for the task: a free one from the pool (`ready`/`used`), otherwise a fresh empty folder " +
      "`workspaces/<ws>@<code>` (six base32 letters) with ports from the workspace range and a manifest stub " +
      "`.acpio/envs/<code>.md` in the workspace root. That folder is the clone root itself: the server makes the " +
      "folder, and you clone the repo into it — `git clone <url> .` right in the folder root, from the links in " +
      "`.acpio/workspace.md` — then `spawn_chat`. With cwd there a chat gets AGENTS.md and the repo's rules by " +
      "default, on the branch you checked out; write what was cloned into the manifest. Fails only when the port range has no free ports.",
    inputSchema: z.object({ taskId: z.string().optional() }),
    execute: async (input) => call({ op: "lease_env", ...input }),
  });

  const releaseEnv = tool({
    description: "Return an environment to the pool (its leases are freed; the folder stays). `state` tells the pool what it is.",
    inputSchema: z.object({
      envId: z.string(),
      state: z.enum(["used", "ready", "unknown"]).optional(),
    }),
    execute: async (input) => call({ op: "release_env", ...input }),
  });

  const leaseResource = tool({
    description: "Lease ports from the workspace's port range for the task; the server hands out free numbers only.",
    inputSchema: z.object({
      count: z.number().int().positive().optional().describe("How many ports; omit for the workspace default."),
      taskId: z.string().optional(),
    }),
    execute: async (input) => call({ op: "lease_resource", ...input }),
  });

  const registerEnv = tool({
    description: "Bind an environment the task prepared by hand (a folder in the workspace) to the task.",
    inputSchema: z.object({ path: z.string(), taskId: z.string().optional() }),
    execute: async (input) => call({ op: "register_env", ...input }),
  });

  const stageOffer = tool({
    description:
      "Ask the person to approve a `human` gate in the chat: shows two buttons — move the task to `to`, or keep the " +
      "stage. The task moves only when the person clicks the move button (that click is the human approval), and the " +
      "next stage chat opens right away. Use it instead of `ask_human` or `stage_move` on a human gate; do not move " +
      "the task yourself." +
      (askReview
        ? " Pass `review` when the approval needs a file read first: the same card then has a button that opens that " +
          "file in the viewer, where the person leaves remarks."
        : ""),
    inputSchema: z.object({
      taskId: z.string().optional(),
      to: z.string(),
      ...(askReview
        ? {
            review: z
              .string()
              .optional()
              .describe(
                "A file of the task context the person should read before approving, e.g. `reports/analysis.md` — " +
                  "the card gives them a button that opens it in the report viewer, where they leave remarks.",
              ),
          }
        : {}),
    }),
    execute: async (input) => {
      guard();
      const review = askReview ? String((input as { review?: string }).review ?? "").trim() : "";
      const info = await host.request<{
        taskId?: string;
        fromTitle?: string;
        toTitle?: string;
        to?: string;
      }>("builtin/board", {
        sessionId,
        op: "stage_offer",
        ...(input.taskId ? { taskId: input.taskId } : {}),
        to: input.to,
      });
      const taskId = info.taskId ?? input.taskId ?? "";
      const to = info.to ?? input.to;
      const fromTitle = info.fromTitle ?? "";
      const toTitle = info.toTitle ?? to;
      const question = fromTitle
        ? `Перевести задачу со стадии «${fromTitle}» на «${toTitle}»?`
        : `Перевести задачу на стадию «${toTitle}»?`;
      const questions: AskQuestion[] = [
        {
          id: "answer",
          question,
          options: [
            { id: "approve", label: `Перевести на «${toTitle}»` },
            { id: "keep", label: "Оставить как есть" },
          ],
          allow_free_text: false,
        },
      ];
      const res = await host.request<{ action?: string; content?: Record<string, unknown> }>("elicitation/create", {
        sessionId,
        mode: "form",
        message: question,
        requestedSchema: askRequestedSchema(questions),
        // The chat card draws these as direct buttons: one click answers the
        // question and the server moves the task under the person's click.
        acpio: { submitOnChoose: true, ...(review ? { review, ...(taskId ? { taskId } : {}) } : {}) },
      });
      // A question cancelled without an answer (Stop, or a queued message sent
      // ahead of it) is not the person refusing: the offer is still open, so
      // ask again instead of recording a decision nobody made.
      if (res?.action === "cancel") {
        return "Вопрос снят без ответа (ход остановлен или человек отправил сообщение раньше ответа) — задача осталась на стадии. Если предложение ещё в силе, предложи переход заново через stage_offer.";
      }
      if (res?.action !== "accept") {
        return "Человек не подтвердил переход — задача осталась на стадии. Не двигай её без нового согласия.";
      }
      const answer = String(res.content?.answer ?? "");
      if (answer !== "approve") {
        return `Человек оставил задачу на месте${fromTitle ? ` («${fromTitle}»)` : ""}. Не двигай её без нового согласия.`;
      }
      const moved = await host.request<{ text?: string }>("builtin/board", {
        sessionId,
        op: "stage_approve",
        taskId,
        to,
      });
      return asText(moved);
    },
  });

  const stageMove = tool({
    description:
      "Move a task along its flow: `to` is a node id. The server checks that an edge exists from the current node; " +
      "an edge with gate `human` refuses an agent — use `stage_offer` and let the person click. A `chat` node " +
      "starts its chat — the chat the task already worked through that node when it is a return (rework), else a " +
      "new one; the node's instruction and the task facts are in that chat's system prompt. " +
      "A `decision` node is a pure choice point: the transition is the whole step.",
    inputSchema: z.object({
      taskId: z.string().optional(),
      to: z.string(),
      note: z
        .string()
        .optional()
        .describe(
          "The goal in one sentence, as a person would say it: «Add a board workspaces section to the README» — " +
            "the chat already has its clone, branch, port, manifest, task context and stage instruction. Omit to just start it.",
        ),
    }),
    execute: async (input) => call({ op: "stage_move", ...input }),
  });

  const offerWorkspace = tool({
    description:
      "Show the person a button in the chat that opens the task's environment folder " +
      "(`workspaces/<ws>@<code>`, the repository checkout) in the code editor. Call it when the person " +
      "should look at the code/workspace or asks for a button to open it; it only shows the button — " +
      "the person decides whether to click. Needs the task's environment (`lease_env` first when there is none).",
    inputSchema: z.object({
      taskId: z
        .string()
        .optional()
        .describe("The task whose environment is offered — needed only when this chat leads more than one task."),
      label: z
        .string()
        .optional()
        .describe("Short button label, e.g. the env folder name; omitted uses the default one."),
    }),
    execute: async (input) => call({ op: "offer_workspace", ...input }),
  });

  const flowEdit = tool({
    description:
      "Propose a change to the workspace flow as a draft: `patch` carries `nodes` and/or `edges` (arrays replace " +
      "wholesale); `reason` says why. Only a human can accept the draft — never claim the flow has changed.",
    inputSchema: z.object({
      reason: z.string(),
      patch: z.object({
        nodes: z
          .array(
            z.object({
              id: z.string(),
              title: z.string(),
              kind: z.enum(["chat", "decision"]),
              instructions: z.string(),
              agent: z.string().optional(),
              model: z.string().optional(),
            }),
          )
          .optional(),
        edges: z
          .array(
            z.object({
              from: z.string(),
              to: z.string(),
              gate: z.enum(["auto", "human"]),
              when: z.string().optional(),
            }),
          )
          .optional(),
      }),
    }),
    execute: async (input) => call({ op: "flow_edit", ...input }),
  });

  return {
    spawn_chat: spawnChat,
    chat_send: chatSend,
    chat_result: chatResult,
    chat_read: chatRead,
    chat_stop: chatStop,
    ask_human: askHuman,
    create_task: createTask,
    task_list: taskList,
    task_send: taskSend,
    task_close: taskClose,
    lease_env: leaseEnv,
    release_env: releaseEnv,
    lease_resource: leaseResource,
    register_env: registerEnv,
    ...(opts.stageOffer === true ? { stage_offer: stageOffer } : {}),
    ...(opts.offerWorkspace === true ? { offer_workspace: offerWorkspace } : {}),
    stage_move: stageMove,
    flow_edit: flowEdit,
  } as ToolSet;
}
