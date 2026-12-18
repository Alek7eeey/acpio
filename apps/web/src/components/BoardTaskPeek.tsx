import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import type { SessionDto, TaskDetailDto } from "@acpio/shared";
import { api } from "../lib/api";
import { useT } from "../lib/i18n";
import { useAppStore } from "../lib/store";
import styles from "./BoardTaskPeek.module.css";

/** Basename of a path, either separator. */
function lastSegment(p: string): string {
  return p.split(/[\\/]/).filter(Boolean).pop() ?? p;
}

/** A context file's size the way the pane prints it. */
function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

/** HH:MM of a journal entry. */
function fmtTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/**
 * The task card pane: a right-hand drawer (410px) over the dimmed board —
 * the task's orchestrator, the stage moves, chats grouped by flow node, the
 * context folder, the environment and the journal. A press outside or Escape
 * closes it; a chat row opens that chat, "go to chat" opens the task's chat.
 */
export function BoardTaskPeek({
  task,
  onOpen,
  onClose,
  onTaskChanged,
}: {
  task: SessionDto;
  onOpen: () => void;
  onClose: () => void;
  /** A stage move from the pane landed: the board re-reads its cards. */
  onTaskChanged?: () => void;
}) {
  const t = useT();
  const navigate = useNavigate();
  const selectSession = useAppStore((s) => s.selectSession);
  const taskId = task.taskId ?? task.id;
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

  // Escape dismisses the pane; a press on the backdrop does the same.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const openChat = (chatId: string) => {
    onClose();
    navigate("/chat");
    void selectSession(chatId);
  };

  const move = async (to: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.moveTaskStage(taskId, to);
      if (!res.ok) setError(t("common.error"));
      setDetail(await api.getTask(taskId));
      onTaskChanged?.();
    } catch (err) {
      setError(String((err as { message?: string })?.message ?? err));
    } finally {
      setBusy(false);
    }
  };

  const nodes = detail?.flow?.body.nodes ?? [];
  const nodeTitle = (id: string | null) =>
    id ? (nodes.find((n) => n.id === id)?.title ?? id) : "—";
  const chats = detail?.chats ?? [];
  const lead = detail?.task.leadSessionId
    ? chats.find((c) => c.id === detail.task.leadSessionId) ?? null
    : null;
  const entries = detail?.task.nodeId
    ? (detail?.flow?.body.edges ?? []).filter((e) => e.from === detail?.task.nodeId)
    : nodes.map((n) => ({ from: "", to: n.id, gate: "auto" as const }));

  // Chats under their flow node, in the flow's order; a chat without a node
  // (or of a node the flow no longer has) is one more group — "off the flow".
  const groups: Array<{ key: string; title: string; chats: SessionDto[] }> = [];
  for (const n of nodes) {
    const list = chats.filter((c) => c.nodeId === n.id);
    if (list.length) groups.push({ key: n.id, title: n.title, chats: list });
  }
  const loose = chats.filter((c) => !c.nodeId || !nodes.some((n) => n.id === c.nodeId));
  if (loose.length) groups.push({ key: "__loose", title: t("boardWs.paneLooseChats"), chats: loose });

  const files = detail?.context ?? [];
  const env = detail?.env ?? null;
  const events = detail?.events ?? [];

  return createPortal(
    <div
      className={styles.backdrop}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        className={styles.drawer}
        role="dialog"
        aria-label={t("boardWs.taskCardHint")}
        data-task-id={task.id}
      >
        <div className={styles.head}>
          <span className={styles.title} title={task.title}>
            {task.title}
          </span>
          <button
            type="button"
            className={styles.close}
            title={t("common.close")}
            aria-label={t("common.close")}
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <div className={styles.sub}>
          {detail?.stage ? <span className={styles.stage}>{detail.stage.title}</span> : null}
          <span className={styles.chip} title={task.cwd}>
            {lastSegment(task.cwd)}
          </span>
        </div>

        {failed ? (
          <p className={styles.note}>{t("chat.boardPeekFailed")}</p>
        ) : !detail ? (
          <p className={styles.note}>{t("common.loading")}</p>
        ) : (
          <div className={styles.scroll}>
            {lead ? (
              <section className={styles.sec}>
                <h4>{t("boardWs.paneOrchestrators")}</h4>
                <div className={styles.row}>
                  <span className={styles.grow} title={lead.title}>
                    ◆ {lead.title}
                  </span>
                  <span className={styles.meta}>{lead.status}</span>
                  <button
                    type="button"
                    className={styles.btn}
                    onClick={() => openChat(lead.id)}
                  >
                    {t("boardWs.paneOpen")}
                  </button>
                </div>
              </section>
            ) : null}

            <section className={styles.sec}>
              <h4>
                {t("boardWs.stage")}
                {detail.stage ? <span>{detail.stage.title}</span> : null}
              </h4>
              {entries.length > 0 ? (
                <div className={styles.moves}>
                  {entries.map((e) => (
                    <button
                      key={`${e.from}-${e.to}`}
                      type="button"
                      className={styles.btn}
                      disabled={busy}
                      title={e.gate === "human" ? t("boardWs.flowGateHuman") : t("boardWs.flowGateAuto")}
                      onClick={() => void move(e.to)}
                    >
                      {t("boardWs.taskMove")} → {nodeTitle(e.to)}
                      {e.gate === "human" ? " · 👤" : ""}
                    </button>
                  ))}
                </div>
              ) : (
                <p className={styles.note}>{t("boardWs.taskNoMove")}</p>
              )}
              {error ? <p className={styles.error}>{error}</p> : null}
            </section>

            {chats.length > 0 ? (
              <section className={styles.sec}>
                <h4>
                  {t("boardWs.paneChats")}
                  <span>{chats.length}</span>
                </h4>
                {groups.map((g) => (
                  <div key={g.key} className={styles.group}>
                    <div className={styles.groupHead}>
                      <span>{g.title}</span>
                      {g.chats.length}
                    </div>
                    {g.chats.map((c) => (
                      <div key={c.id} className={styles.row}>
                        <span className={styles.dot} data-status={c.status} />
                        <button
                          type="button"
                          className={styles.link}
                          title={t("boardWs.taskChatOpen")}
                          onClick={() => openChat(c.id)}
                        >
                          {c.title}
                        </button>
                        <span className={styles.meta}>{c.status}</span>
                      </div>
                    ))}
                  </div>
                ))}
              </section>
            ) : null}

            {files.length > 0 ? (
              <section className={styles.sec}>
                <h4>
                  {t("boardWs.paneContext")}
                  <span>.acpio/context · {files.length}</span>
                </h4>
                {files.map((f) => (
                  <div key={f.path} className={styles.frow}>
                    <b className={styles.fname}>{f.path}</b>
                    <span className={styles.meta}>{f.link ? "→ from" : fmtSize(f.size)}</span>
                  </div>
                ))}
              </section>
            ) : null}

            <section className={styles.sec}>
              <h4>{t("boardWs.taskEnv")}</h4>
              {env ? (
                <div className={styles.env} title={env.path}>
                  <code>{lastSegment(env.path)}</code> · {env.state}
                </div>
              ) : (
                <p className={styles.note}>{t("boardWs.noEnv")}</p>
              )}
            </section>

            {events.length > 0 ? (
              <section className={styles.sec}>
                <h4>
                  {t("boardWs.paneJournal")}
                  <span>{events.length}</span>
                </h4>
                {events
                  .slice(-30)
                  .reverse()
                  .map((ev) => (
                    <div key={ev.id} className={styles.logrow}>
                      <span className={styles.time}>{fmtTime(ev.at)}</span>
                      <span className={styles.grow}>
                        <b>
                          {ev.kind === "move"
                            ? `${nodeTitle(ev.fromNode)} → ${nodeTitle(ev.toNode)}`
                            : `${ev.kind}${ev.toNode ? ` → ${nodeTitle(ev.toNode)}` : ""}`}
                        </b>
                        {" · "}
                        {ev.by === "human" ? "human" : ev.by.slice(0, 8)}
                        {ev.note ? ` · ${ev.note}` : ""}
                      </span>
                    </div>
                  ))}
              </section>
            ) : null}
          </div>
        )}

        <div className={styles.foot}>
          <button type="button" className={styles.open} onClick={onOpen}>
            {t("common.goToChat")}
          </button>
        </div>
      </aside>
    </div>,
    document.body,
  );
}
