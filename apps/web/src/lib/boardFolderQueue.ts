import { boardColumn, type BoardDto, type SessionDto } from "@acpio/shared";

/** The slice of the store the folder queue's Wait rule is read from. */
export type BoardFolderQueueFacts = {
  boards: ReadonlyArray<BoardDto>;
  boardSessions: ReadonlyArray<SessionDto>;
  inflightBySession?: Record<string, number>;
};

/**
 * Whether a prompt typed into this board task has to wait its turn: the task
 * stands in Wait, its folder has "Wait prompt joins the queue" switched on, and
 * another task of that folder is working (or a prompt has just gone out to it).
 */
export function boardFolderHoldsWaitPrompt(
  facts: BoardFolderQueueFacts,
  sessionId: string | null | undefined,
): boolean {
  if (!sessionId) return false;
  const task = facts.boardSessions.find((row) => row.id === sessionId);
  if (!task || boardColumn(task) !== "wait") return false;
  const board = facts.boards.find((row) => row.id === task.boardId);
  if (!board?.folderWaitQueue?.[task.cwd]) return false;
  return facts.boardSessions.some(
    (row) =>
      row.cwd === task.cwd &&
      row.id !== task.id &&
      (row.status === "running" || (facts.inflightBySession?.[row.id] ?? 0) > 0),
  );
}
