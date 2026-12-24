import { selectLiveSessionDetail, useAppStore } from "./store";

/**
 * The task a chat's report links belong to: the chat's own task, or the single
 * task it leads (an orchestrator). A chat with no task, or one leading several,
 * has no one report to open.
 */
export function useReportTaskId(sessionId?: string | null): string | null {
  return useAppStore((s) => {
    if (!sessionId) return null;
    const detail = selectLiveSessionDetail(s, sessionId);
    if (!detail) return null;
    // An orchestrator chat is a card of its own while it works in the contexts
    // of the tasks it leads: its own `taskId` names no report of theirs — the
    // live one led the task's report to the orchestrator's empty context.
    const led = detail.tasks ?? [];
    if (detail.orchestrator) return led.length === 1 ? led[0]!.id : null;
    return detail.taskId ?? (led.length === 1 ? led[0]!.id : null);
  });
}
