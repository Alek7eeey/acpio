import { useCallback, useEffect, useState } from "react";
import type { TaskDetailDto } from "@acpio/shared";
import { api } from "../lib/api";
import { useT } from "../lib/i18n";
import styles from "./TaskDetailPanel.module.css";

/**
 * What a task is made of, read from `/api/tasks/:id`: its stage on the flow
 * with the moves the flow allows from there (a person is the approval a
 * `human` gate waits for), the environment it holds, the chats it lives in and
 * the journal of moves, approvals and questions. The board's peek and the flow
 * view draw the same block.
 */
export function TaskDetailPanel({
  taskId,
  onChanged,
  onOpenChat,
}: {
  taskId: string;
  /** A move or a close landed: the board should re-read its cards. */
  onChanged?: () => void;
  /** A chat of the task was picked: the caller opens it. */
  onOpenChat?: (chatId: string) => void;
}) {
  const t = useT();
  const [detail, setDetail] = useState<TaskDetailDto | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    let dropped = false;
    api.getTask(taskId).then(
      (d) => {
        if (!dropped) {
          setDetail(d);
          setFailed(false);
        }
      },
      () => {
        if (!dropped) setFailed(true);
      },
    );
    return () => {
      dropped = true;
    };
  }, [taskId]);

  useEffect(() => load(), [load]);

  const move = async (to: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.moveTaskStage(taskId, to);
      if (!res.ok) setError(t("common.error"));
      setDetail(await api.getTask(taskId));
      onChanged?.();
    } catch (err) {
      setError(String((err as { message?: string })?.message ?? err));
    } finally {
      setBusy(false);
    }
  };

  if (failed) return null;
  if (!detail) return <p className={styles.note}>{t("common.loading")}</p>;
  const { task, flow, stage, env, chats, events, fromTasks } = detail;
  const outgoing = (flow?.body.edges ?? []).filter((e) => e.from === (task.nodeId ?? ""));
  const entries = task.nodeId ? outgoing : (flow?.body.nodes ?? []).map((n) => ({ from: "", to: n.id, gate: "auto" as const }));
  const nodeTitle = (id: string | null) =>
    id ? (flow?.body.nodes.find((n) => n.id === id)?.title ?? id) : "—";

  return (
    <div className={styles.root}>
      <div className={styles.row}>
        <span className={styles.label}>{t("boardWs.taskStage")}</span>
        <span className={styles.value}>{stage ? stage.title : "—"}</span>
      </div>
      {entries.length > 0 && (
        <div className={styles.moves}>
          {entries.map((e) => (
            <button
              key={`${e.from}-${e.to}`}
              type="button"
              className={styles.moveBtn}
              disabled={busy}
              title={e.gate === "human" ? t("boardWs.flowGateHuman") : t("boardWs.flowGateAuto")}
              onClick={() => void move(e.to)}
            >
              {t("boardWs.taskMove")} → {nodeTitle(e.to)}
              {e.gate === "human" ? " · 👤" : ""}
            </button>
          ))}
        </div>
      )}
      {error && <p className={styles.error}>{error}</p>}
      <div className={styles.row}>
        <span className={styles.label}>{t("boardWs.taskEnv")}</span>
        <span className={styles.value}>
          {env ? (
            <>
              <code className={styles.path}>{env.path}</code> · {env.state}
            </>
          ) : (
            t("boardWs.noEnv")
          )}
        </span>
      </div>
      {fromTasks.length > 0 && (
        <div className={styles.row}>
          <span className={styles.label}>{t("boardWs.taskFrom")}</span>
          <span className={styles.value}>{fromTasks.map((id) => id.slice(0, 8)).join(", ")}</span>
        </div>
      )}
      {chats.length > 0 && (
        <div className={styles.col}>
          <span className={styles.label}>{t("boardWs.taskChats")}</span>
          <ul className={styles.list}>
            {chats.map((c) => (
              <li key={c.id} className={styles.listItem}>
                {onOpenChat ? (
                  <button
                    type="button"
                    className={`${styles.chatTitle} ${styles.chatLink}`}
                    title={t("boardWs.taskChatOpen")}
                    onClick={() => onOpenChat(c.id)}
                  >
                    {c.title}
                  </button>
                ) : (
                  <span className={styles.chatTitle}>{c.title}</span>
                )}
                <span className={styles.chatMeta}>
                  {c.nodeId ? `${nodeTitle(c.nodeId)} · ` : ""}
                  {c.status}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {events.length > 0 && (
        <div className={styles.col}>
          <span className={styles.label}>{t("boardWs.taskEvents")}</span>
          <ul className={styles.list}>
            {events.slice(-6).map((ev) => (
              <li key={ev.id} className={styles.listItem}>
                <span className={styles.chatTitle}>
                  {ev.kind}
                  {ev.toNode ? ` → ${nodeTitle(ev.toNode)}` : ""}
                </span>
                <span className={styles.chatMeta}>{ev.by === "human" ? "human" : ev.by.slice(0, 8)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
