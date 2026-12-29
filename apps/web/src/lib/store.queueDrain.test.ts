// @vitest-environment jsdom
// A request the reader queued behind a running turn goes over as soon as that
// turn is over — from every path that ends a turn, not only from the one frame
// that happened to carry the drain.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MessageDto, SessionDetailDto, SessionDto } from "@acpio/shared";

const apiMock = vi.hoisted(() => ({
  listSessions: vi.fn(),
  getSession: vi.fn(),
  getLiveTurn: vi.fn(),
  prompt: vi.fn(),
  cancel: vi.fn(),
  createSession: vi.fn(),
}));
vi.mock("./api", () => ({ api: apiMock }));

import { useAppStore } from "./store";

const SID = "s1";

function detail(messages: MessageDto[] = [], status: SessionDetailDto["status"] = "idle"): SessionDetailDto {
  return {
    id: SID,
    title: "Chat",
    provider: "omp",
    cwd: "C:/proj",
    mode: "agent",
    status,
    acpSessionId: "a1",
    themeId: null,
    sortOrder: 0,
    pinned: false,
    archived: false,
    mcpDisabledIds: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    lastMessageAt: "2026-01-01T00:00:00.000Z",
    messages,
  };
}

function row(status: SessionDto["status"] = "idle"): SessionDto {
  const { messages: _messages, ...rest } = detail([], status);
  return rest;
}

function boot() {
  useAppStore.setState({
    sessions: [row()],
    activeSessionId: SID,
    activeSession: detail(),
    sessionDetails: { [SID]: detail() },
    sessionLoading: false,
    inflight: 0,
    inflightBySession: {},
    promptEpoch: 0,
    cancelledPromptEpoch: -1,
    promptEpochBySession: {},
    cancelledPromptEpochBySession: {},
    promptQueue: [],
    error: null,
    settings: { ...useAppStore.getState().settings, multitask: false },
  });
}

function frame(status: SessionDto["status"]) {
  useAppStore.getState().handleWsEvent({
    type: "session.updated",
    sessionId: SID,
    session: row(status),
  });
}

const queue = () => useAppStore.getState().promptQueue;

/** Start a prompt and wait for this tab to paint the turn as running. */
async function startTurn() {
  await useAppStore.getState().sendPrompt("hi", { sessionId: SID });
  await vi.waitFor(() => expect(useAppStore.getState().activeSession?.status).toBe("running"));
  frame("running");
}

/** The last assistant message holds a tool row the agent never reported as done. */
function leaveToolRunning() {
  const live = useAppStore.getState().activeSession!;
  const last = live.messages[live.messages.length - 1]!;
  const messages = [...live.messages];
  messages[messages.length - 1] = {
    ...last,
    parts: [
      {
        id: "tool-1",
        messageId: last.id,
        type: "tool_call",
        order: 1,
        payload: { status: "running", title: "Bash" },
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    ],
  };
  const next = { ...live, messages };
  useAppStore.setState({
    activeSession: next,
    sessionDetails: { ...useAppStore.getState().sessionDetails, [SID]: next },
  });
}

describe("the queued request goes over when the turn is over", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMock.listSessions.mockResolvedValue([row()]);
    apiMock.getSession.mockResolvedValue(detail());
    apiMock.getLiveTurn.mockResolvedValue({ running: false, waiting: false });
    apiMock.prompt.mockResolvedValue(undefined);
    apiMock.cancel.mockResolvedValue({ ok: true });
    boot();
  });

  it("even when the terminal frame's last tool part still looks live", async () => {
    await startTurn();
    leaveToolRunning();
    await useAppStore.getState().sendPrompt("next", { sessionId: SID });
    expect(queue().map((q) => q.text)).toEqual(["next"]);
    apiMock.prompt.mockClear();

    // The detail the delayed-idle reconciliation fetches has the tool done.
    apiMock.getSession.mockResolvedValue(detail());
    frame("idle");

    await vi.waitFor(() => expect(apiMock.prompt).toHaveBeenCalledTimes(1), { timeout: 4000 });
    expect(apiMock.prompt.mock.calls[0]![1]).toBe("next");
    expect(queue()).toHaveLength(0);
  });

  it("even when the tree row already says idle and this tab sent nothing", async () => {
    // A turn someone else started: a list refresh landed after the DB write, so
    // the row is idle while the pane still reads running.
    useAppStore.setState({
      sessions: [row("idle")],
      activeSession: detail([], "running"),
      sessionDetails: { [SID]: detail([], "running") },
      promptQueue: [{ id: "q1", text: "next", sessionId: SID }],
    });
    apiMock.prompt.mockClear();

    frame("idle");

    await vi.waitFor(() => expect(apiMock.prompt).toHaveBeenCalledTimes(1));
    expect(apiMock.prompt.mock.calls[0]![1]).toBe("next");
    expect(queue()).toHaveLength(0);
  });

  it("and the turn the queue just started keeps its row and its busy marker", async () => {
    await startTurn();
    await useAppStore.getState().sendPrompt("next", { sessionId: SID });
    apiMock.prompt.mockClear();
    // Whatever the reconcile of the finished turn fetches, it describes that
    // turn — not the one the queue is already sending.
    apiMock.getSession.mockResolvedValue(detail());

    frame("idle");
    await vi.waitFor(() => expect(apiMock.prompt).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 0));

    expect(useAppStore.getState().sessions[0]?.status).toBe("running");

    await new Promise((r) => setTimeout(r, 400));
    expect(useAppStore.getState().activeSession?.status).toBe("running");
    expect(useAppStore.getState().inflightBySession[SID]).toBe(1);
  });

  it("but a prompt that never reached the server is not retried on the spot", async () => {
    apiMock.prompt.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    await expect(
      useAppStore.getState().sendPrompt("важное сообщение", { sessionId: SID }),
    ).rejects.toThrow("Failed to fetch");
    await new Promise((r) => setTimeout(r, 0));

    expect(apiMock.prompt).toHaveBeenCalledTimes(1);
    expect(queue().map((q) => q.text)).toEqual(["важное сообщение"]);
  });
});
