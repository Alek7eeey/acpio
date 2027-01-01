import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import type { SessionDto, TaskDetailDto, TaskEventDto } from "@acpio/shared";
import type { TranslateFn } from "@acpio/i18n";
import { api } from "../lib/api";
import { openWorkspaceInEditor } from "../lib/fileOpen";
import { useT } from "../lib/i18n";
import { useAppStore } from "../lib/store";
import styles from "./BoardTaskPeek.module.css";
import { FileViewer } from "./FileViewer";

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

/** A chat's status as the pane words it. */
function statusText(t: TranslateFn, status: SessionDto["status"]): string {
  switch (status) {
    case "running":
      return t("boardWs.statusRunning");
    case "waiting":
      return t("boardWs.statusWaiting");
    case "error":
      return t("boardWs.statusError");
    case "closed":
      return t("boardWs.statusClosed");
    default:
      return t("boardWs.statusIdle");
  }
}

/** A chat's status in the pane: a chat finished by a handover or a closed task
 *  reads `done`, whatever its live status says. */
function chatStatusText(t: TranslateFn, c: SessionDto): string {
  return c.doneAt ? t("boardWs.statusDone") : statusText(t, c.status);
}

/** Swap arrows: hand the task over to a fresh orchestrator chat. */
function SwapGlyph() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M4 8h15l-4-4" />
      <path d="M20 16H5l4 4" />
    </svg>
  );
}

/**
 * The task card pane: a right-hand drawer (410px) over the dimmed board — the
 * orchestrator's task list when it leads several tasks, the stage chip with
 * its moves, the orchestrator, chats grouped by flow node, the context
 * folder, the environment and the journal. A human gate is the orchestrator's
 * to offer in the chat (`stage_offer`); the card draws no approval bar of its
 * own, and its stage chip is the way for a person to take the move by hand.
 * A press outside or Escape closes it; a task row switches the pane to that
 * task, a chat row opens that chat, "go to chat" opens the task's chat.
 */
export function BoardTaskPeek({
  taskId,
  fallbackTitle,
  fallbackCwd,
  onOpen,
  onClose,
  onTaskChanged,
  onSelectTask,
}: {
  taskId: string;
  /** The card's title and folder while the task detail is still on its way. */
  fallbackTitle?: string;
  fallbackCwd?: string;
  /** "Открыть чат": the chat that owns the task — its orchestrator, else the task itself. */
  onOpen: (chatId: string) => void;
  onClose: () => void;
  /** A stage move from the pane landed: the board re-reads its cards. */
  onTaskChanged?: () => void;
  /** Switch the pane to another task of the same orchestrator. */
  onSelectTask?: (taskId: string) => void;
}) {
  const t = useT();
  const navigate = useNavigate();
  const selectSession = useAppStore((s) => s.selectSession);
  const refreshSessions = useAppStore((s) => s.refreshSessions);
  const [detail, setDetail] = useState<TaskDetailDto | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [movesOpen, setMovesOpen] = useState(false);
  const [viewing, setViewing] = useState<{ name: string; url: string; size: number } | null>(null);
  const nodes = detail?.flow?.body.nodes ?? [];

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

  const reload = async () => {
    setDetail(await api.getTask(taskId));
    onTaskChanged?.();
  };

  // A clean orchestrator chat for this task: the task starts over on the
  // workspace's current flow (the pinned version and the stage went with the
  // old run), the context folder and the workspace stay; the new chat leads
  // the task from here, the old one keeps its history and its stage moves are
  // refused from now on.
  const newOrchestrator = async () => {
    setBusy(true);
    setError(null);
    try {
      const { session } = await api.newTaskOrchestrator(taskId);
      onTaskChanged?.();
      await refreshSessions();
      openChat(session.id);
    } catch (err) {
      setError(String((err as { message?: string })?.message ?? err));
    } finally {
      setBusy(false);
    }
  };

  const move = async (to: string) => {
    setBusy(true);
    setError(null);
    setMovesOpen(false);
    try {
      const res = await api.moveTaskStage(taskId, to);
      if (!res.ok) setError(t("common.error"));
      await reload();
    } catch (err) {
      setError(String((err as { message?: string })?.message ?? err));
    } finally {
      setBusy(false);
    }
  };

  const release = async (envId: string) => {
    setBusy(true);
    setError(null);
    try {
      await api.releaseWorkspaceEnv(envId, "used");
      await reload();
    } catch (err) {
      setError(String((err as { message?: string })?.message ?? err));
    } finally {
      setBusy(false);
    }
  };

  const nodeTitle = (id: string | null) =>
    id ? (nodes.find((n) => n.id === id)?.title ?? id) : "—";
  const chats = detail?.chats ?? [];
  const lead = detail?.task.leadSessionId
    ? chats.find((c) => c.id === detail.task.leadSessionId) ?? null
    : null;
  const entries: Array<{ from: string; to: string; gate: string }> = detail?.task.nodeId
    ? (detail?.flow?.body.edges ?? []).filter((e) => e.from === detail?.task.nodeId)
    : nodes.map((n) => ({ from: "", to: n.id, gate: "auto" }));
  const viewingMarkdown =
    viewing !== null &&
    /\.(md|markdown)$/i.test(viewing.name) &&
    !/\.feedback\.md$/i.test(viewing.name) &&
    !viewing.name.replace(/\\/g, "/").startsWith("from/");
  // The lead chat has its own section above, so the chat list skips it (mock
  // 7.2 counts only the spawned chats).
  const listed = lead ? chats.filter((c) => c.id !== lead.id) : chats;

  // Chats under their flow node, in the flow's order; a chat without a node
  // (or of a node the flow no longer has) is one more group — "off the flow".
  const groups: Array<{ key: string; title: string; chats: SessionDto[] }> = [];
  for (const n of nodes) {
    const list = listed.filter((c) => c.nodeId === n.id);
    if (list.length) groups.push({ key: n.id, title: n.title, chats: list });
  }
  const loose = listed.filter((c) => !c.nodeId || !nodes.some((n) => n.id === c.nodeId));
  if (loose.length) groups.push({ key: "__loose", title: t("boardWs.paneLooseChats"), chats: loose });

  const title = detail?.task.title ?? fallbackTitle ?? "";
  const cwd = detail?.task.cwd ?? fallbackCwd ?? "";
  const files = detail?.context ?? [];
  const env = detail?.env ?? null;
  const ports = detail?.ports ?? [];
  const envName = env ? lastSegment(env.path) : "";
  const events = detail?.events ?? [];
  const orchestratorTasks = detail?.orchestratorTasks ?? [];
  const currentTaskId = detail?.task.id ?? null;

  // A chat's meta tag: the environment it runs in, else its status.
  const chatMeta = (c: SessionDto) => (c.nodeId && envName ? envName : chatStatusText(t, c));

  const byLabel = (by: string): string => {
    if (by === "human") return t("boardWs.evHuman");
    const chat = chats.find((c) => c.id === by);
    return chat ? chat.title : by.slice(0, 8);
  };

  const eventTitle = (ev: TaskEventDto): string => {
    switch (ev.kind) {
      case "created":
        return t("boardWs.evCreated");
      case "closed":
        return t("boardWs.evClosed");
      case "reopened":
        return t("boardWs.evReopened");
      case "note":
        return t("boardWs.evNote");
      case "node_chat":
        return t("boardWs.evNodeChat", { node: nodeTitle(ev.toNode) });
      case "approve":
        return t("boardWs.evApproved", {
          from: nodeTitle(ev.fromNode),
          to: nodeTitle(ev.toNode),
        });
      case "move":
        return `${nodeTitle(ev.fromNode)} → ${nodeTitle(ev.toNode)}`;
      case "orch":
        return t("boardWs.evOrch");
      default:
        return ev.kind;
    }
  };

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
        data-task-id={taskId}
      >
        <div className={styles.head}>
          <span className={styles.title} title={title}>
            {title}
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
        {detail && orchestratorTasks.length > 1 ? (
          <section className={`${styles.sec} ${styles.tasksSec}`}>
            <h4>
              {t("boardWs.paneTasks")}
              <span>{t("boardWs.paneTasksCount", { count: orchestratorTasks.length })}</span>
            </h4>
            {orchestratorTasks.map((item) => {
              const current = item.id === currentTaskId;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`${styles.orow} ${styles.orowBtn}`}
                  aria-current={current ? "true" : undefined}
                  title={item.title}
                  onClick={() => {
                    if (!current) onSelectTask?.(item.id);
                  }}
                >
                  <span className={styles.nm}>{item.title}</span>
                  <span className={styles.stt}>
                    {item.stage ? item.stage.title : t("boardWs.stageNone")}
                    {item.state === "closed" ? ` · ${t("boardWs.statusClosed")}` : ""}
                  </span>
                </button>
              );
            })}
          </section>
        ) : null}
        <div className={styles.sub}>
          {detail ? (
            <span className={styles.stageWrap}>
              <button
                type="button"
                className={styles.stage}
                disabled={entries.length === 0}
                title={entries.length === 0 ? t("boardWs.taskNoMove") : t("boardWs.stage")}
                aria-expanded={movesOpen}
                onClick={() => setMovesOpen((v) => !v)}
              >
                {detail.stage ? detail.stage.title : t("boardWs.stageNone")}
                <svg width="9" height="9" viewBox="0 0 24 24" fill="none" aria-hidden>
                  <path
                    d="m6 9 6 6 6-6"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
              {movesOpen && entries.length > 0 ? (
                <span className={styles.pop}>
                  {entries.map((e) => (
                    <button
                      key={`${e.from}-${e.to}`}
                      type="button"
                      className={styles.moveItem}
                      disabled={busy}
                      onClick={() => void move(e.to)}
                    >
                      {t("boardWs.taskMove")} → {nodeTitle(e.to)}
                      {e.gate === "human" ? " · 👤" : ""}
                    </button>
                  ))}
                </span>
              ) : null}
            </span>
          ) : null}
          {cwd ? (
            <span className={styles.chip} title={cwd}>
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path
                  d="M12 3.4 4.2 7.4v9.2l7.8 4 7.8-4V7.4L12 3.4Z"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinejoin="round"
                />
                <path
                  d="M4.2 7.4 12 11.4l7.8-4M12 11.4v9.2"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinejoin="round"
                />
              </svg>
              {lastSegment(cwd)}
            </span>
          ) : null}
          {detail?.task.externalRef ? (
            <span className={styles.chip}>{detail.task.externalRef}</span>
          ) : null}
        </div>

        {failed ? (
          <p className={styles.note}>{t("chat.boardPeekFailed")}</p>
        ) : !detail ? (
          <p className={styles.note}>{t("common.loading")}</p>
        ) : (
          <div className={styles.scroll}>
            <section className={styles.sec}>
              <h4>
                {t("boardWs.paneOrchestrators")}
                {lead ? null : <span>{t("boardWs.paneNoOrch")}</span>}
                <button
                  type="button"
                  className={`${styles.btn} ${styles.replaceOrch}`}
                  disabled={busy || detail.task.state === "closed"}
                  title={t("boardWs.paneReplaceOrchHint")}
                  aria-label={t("boardWs.paneReplaceOrch")}
                  onClick={() => void newOrchestrator()}
                >
                  <SwapGlyph />
                </button>
              </h4>
              {lead ? (
                <div className={styles.orow}>
                  <span className={styles.nm} title={lead.title}>
                    ◆ {lead.title} <span className={styles.stt}>· {t("boardWs.paneLeads")}</span>
                  </span>
                  <span className={styles.stt}>
                    <span className={styles.dot} data-status={lead.doneAt ? "done" : lead.status} />
                    {chatStatusText(t, lead)}
                  </span>
                  <button
                    type="button"
                    className={styles.btn}
                    onClick={() => openChat(lead.id)}
                  >
                    {t("boardWs.paneOpen")}
                  </button>
                </div>
              ) : null}
            </section>

            {listed.length > 0 ? (
              <section className={styles.sec}>
                <h4>
                  {t("boardWs.paneChats")}
                  <span>{listed.length}</span>
                </h4>
                {groups.map((g) => (
                  <div key={g.key} className={styles.group}>
                    <div className={styles.groupHead}>
                      <span>{g.title}</span>
                      {g.chats.length}
                    </div>
                    {g.chats.map((c) => (
                      <div key={c.id} className={styles.orow}>
                        <span className={styles.dot} data-status={c.doneAt ? "done" : c.status} />
                        <span className={styles.nm} title={c.title}>
                          {c.title}
                        </span>
                        <span className={styles.stt}>{chatMeta(c)}</span>
                        <button
                          type="button"
                          className={styles.btn}
                          onClick={() => openChat(c.id)}
                        >
                          {t("boardWs.paneOpen")}
                        </button>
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
                  <span>.acpio/context · {t("boardWs.paneFiles", { count: files.length })}</span>
                </h4>
                {files.map((f) =>
                  f.link ? (
                    <div key={f.path} className={styles.frow}>
                      <b className={styles.fname}>{f.path}</b>
                      <span className={styles.meta}>
                        {f.title
                          ? t("boardWs.paneJunctionTo", { title: f.title })
                          : `→ ${t("boardWs.paneJunction")}`}
                      </span>
                    </div>
                  ) : (
                    <button
                      key={f.path}
                      type="button"
                      className={`${styles.frow} ${styles.frowOpen}`}
                      title={t("boardWs.paneOpenFile")}
                      onClick={() =>
                        setViewing({
                          name: f.path,
                          url: `/api/tasks/${encodeURIComponent(taskId)}/context-file?path=${encodeURIComponent(f.path)}`,
                          size: f.size,
                        })
                      }
                    >
                      <b className={styles.fname}>{f.path}</b>
                      <span className={styles.meta}>{fmtSize(f.size)}</span>
                    </button>
                  ),
                )}
              </section>
            ) : null}

            <section className={styles.sec}>
              <h4>
                {t("boardWs.paneEnv")}
                {env ? <span>{t("boardWs.paneEnvHeld")}</span> : null}
              </h4>
              {env ? (
                <div className={styles.envBox}>
                  <b title={env.path}>{envName}</b>
                  {ports.length > 0 ? (
                    <>
                      {" · "}
                      {t("boardWs.panePorts")} <b>{ports.join(", ")}</b>
                    </>
                  ) : null}
                  <br />
                  {t("boardWs.paneEnvBack")}: <b>{env.state}</b> ·{" "}
                  <button
                    type="button"
                    className={styles.btn}
                    disabled={busy}
                    onClick={() => void release(env.id)}
                  >
                    {t("boardWs.paneEnvRelease")}
                  </button>
                </div>
              ) : (
                <p className={styles.note}>{t("boardWs.noEnv")}</p>
              )}
            </section>

            <section className={styles.sec}>
              <h4>
                {t("boardWs.paneJournal")}
                <span>{t("boardWs.paneJournalAll")}</span>
              </h4>
              {events
                .slice(-40)
                .reverse()
                .map((ev) => (
                  <div key={ev.id} className={styles.logrow}>
                    <span className={styles.time}>{fmtTime(ev.at)}</span>
                    <span className={styles.logText}>
                      <b>{eventTitle(ev)}</b>
                      {" · "}
                      {byLabel(ev.by)}
                      {ev.kind !== "created" && ev.note ? ` · ${ev.note}` : ""}
                    </span>
                  </div>
                ))}
            </section>

            {error ? <p className={styles.error}>{error}</p> : null}
          </div>
        )}

        <div className={styles.foot}>
          <button
            type="button"
            className={styles.open}
            disabled={!(env?.path ?? cwd)}
            title={env?.path ?? cwd}
            onClick={() => {
              const target = env?.path ?? cwd;
              if (!target || !openWorkspaceInEditor(target)) return;
              navigate("/chat");
            }}
          >
            {t("common.editor")}
          </button>
          <button
            type="button"
            className={styles.open}
            onClick={() => onOpen(lead?.id ?? taskId)}
          >
            {t("common.goToChat")}
          </button>
        </div>
      </aside>
      {viewing ? (
        <FileViewer
          file={viewing}
          onClose={() => setViewing(null)}
          feedback={
            viewingMarkdown
              ? { kind: "task", taskId, path: viewing.name }
              : undefined
          }
        />
      ) : null}
    </div>,
    document.body,
  );
}
