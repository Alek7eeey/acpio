// @vitest-environment jsdom
// A folder's "Wait prompt joins the queue" switch: a prompt typed into a Wait
// card while another task of that folder runs waits in the queue, and starts
// once the folder's running task stops.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { defaultBoardColumns, type BoardDto, type SessionDto } from "@acpio/shared";

const apiMock = vi.hoisted(() => ({
  prompt: vi.fn(),
}));
vi.mock("./api", () => ({ api: apiMock }));

import { useAppStore } from "./store";

const board = (waitQueue: Record<string, boolean>): BoardDto => ({
  id: "b1",
  name: "Delivery",
  folders: ["/projects/app"],
  folderTags: {},
  folderAutoRun: {},
  folderWaitQueue: waitQueue,
  columns: defaultBoardColumns(),
  sortOrder: 0,
  createdAt: "2026-09-20T10:00:00.000Z",
});

const task = (id: string, over: Partial<SessionDto> = {}): SessionDto => ({
  id,
  title: id,
  provider: "builtin",
  cwd: "/projects/app",
  mode: "agent",
  status: "idle",
  acpSessionId: null,
  themeId: null,
  sortOrder: 0,
  pinned: false,
  archived: false,
  favorite: false,
  boardId: "b1",
  taskDescription: id,
  startedAt: "2026-09-20T11:00:00.000Z",
  doneAt: null,
  boardColumnId: null,
  mcpDisabledIds: [],
  createdAt: "2026-09-20T10:05:00.000Z",
  updatedAt: "2026-09-20T10:05:00.000Z",
  lastMessageAt: "2026-09-20T10:05:00.000Z",
  ...over,
});

const queue = () => useAppStore.getState().promptQueue;

beforeEach(() => {
  vi.clearAllMocks();
  apiMock.prompt.mockResolvedValue(undefined);
  useAppStore.setState({
    boards: [board({ "/projects/app": true })],
    boardSessions: [task("running-task", { status: "running" }), task("wait-task")],
    promptQueue: [],
    inflightBySession: {},
    inflight: 0,
    composerModes: {},
    settings: { ...useAppStore.getState().settings, multitask: false },
  });
});

describe("folder queue for Wait prompts", () => {
  it("holds a Wait prompt behind the folder's running task", async () => {
    await useAppStore.getState().sendPrompt("keep going", { sessionId: "wait-task" });

    expect(apiMock.prompt).not.toHaveBeenCalled();
    expect(queue().map((item) => [item.sessionId, item.text])).toEqual([
      ["wait-task", "keep going"],
    ]);
  });

  it("starts the held prompt once the folder's running task stops", async () => {
    await useAppStore.getState().sendPrompt("keep going", { sessionId: "wait-task" });

    // Still running: the drain leaves the prompt in the queue.
    await useAppStore.getState().drainPromptQueue();
    expect(apiMock.prompt).not.toHaveBeenCalled();

    useAppStore.setState({ boardSessions: [task("running-task"), task("wait-task")] });
    await useAppStore.getState().drainPromptQueue();

    expect(apiMock.prompt).toHaveBeenCalledTimes(1);
    expect(apiMock.prompt.mock.calls[0]![0]).toBe("wait-task");
    expect(apiMock.prompt.mock.calls[0]![1]).toBe("keep going");
    expect(queue()).toHaveLength(0);
  });

  it("starts a Wait prompt at once when the folder is free", async () => {
    useAppStore.setState({ boardSessions: [task("wait-task")] });
    await useAppStore.getState().sendPrompt("right away", { sessionId: "wait-task" });

    expect(apiMock.prompt).toHaveBeenCalledTimes(1);
    expect(queue()).toHaveLength(0);
  });

  it("starts a Wait prompt at once when the folder switch is off", async () => {
    useAppStore.setState({ boards: [board({})] });
    await useAppStore.getState().sendPrompt("right away", { sessionId: "wait-task" });

    expect(apiMock.prompt).toHaveBeenCalledTimes(1);
  });
});
