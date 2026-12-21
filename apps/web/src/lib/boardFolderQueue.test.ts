// @vitest-environment jsdom
// The folder queue's Wait rule: a prompt typed into a Wait card waits behind
// the folder's running task only when the folder says so and that task exists.
import { describe, expect, it } from "vitest";
import { defaultBoardColumns, type BoardDto, type SessionDto } from "@acpio/shared";
import { boardFolderHoldsWaitPrompt } from "./boardFolderQueue";

const board = (waitQueue: Record<string, boolean>): BoardDto => ({
  id: "b1",
  name: "Delivery",
  folders: ["/proj"],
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
  cwd: "/proj",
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

const facts = (waitQueue: Record<string, boolean>, sessions: SessionDto[]) => ({
  boards: [board(waitQueue)],
  boardSessions: sessions,
});

describe("boardFolderHoldsWaitPrompt", () => {
  it("holds a Wait prompt while another task of the folder runs", () => {
    const state = facts({ "/proj": true }, [task("a", { status: "running" }), task("b")]);
    expect(boardFolderHoldsWaitPrompt(state, "b")).toBe(true);
  });

  it("does not count the task itself as the folder's running work", () => {
    const state = facts({ "/proj": true }, [task("b")]);
    expect(boardFolderHoldsWaitPrompt(state, "b")).toBe(false);
  });

  it("does not hold when the folder switch is off", () => {
    const state = facts({}, [task("a", { status: "running" }), task("b")]);
    expect(boardFolderHoldsWaitPrompt(state, "b")).toBe(false);
  });

  it("does not hold a card outside the Wait column", () => {
    const state = facts({ "/proj": true }, [
      task("a", { status: "running" }),
      task("b", { startedAt: null }),
    ]);
    expect(boardFolderHoldsWaitPrompt(state, "b")).toBe(false);
  });
});
