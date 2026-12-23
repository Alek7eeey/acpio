import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import type { SessionDto, TaskDetailDto, TaskEventDto } from "@acpio/shared";
import type { TranslateFn } from "@acpio/i18n";
import { api } from "../lib/api";
import { useT } from "../lib/i18n";
import { useAppStore } from "../lib/store";
import styles from "./BoardTaskPeek.module.css";
import { FileViewer } from "./FileViewer";
import { collectPlanComments, formatPlanComments, type PlanNote } from "./MarkdownComments";

const TASK_DRAFT_KEY = "acpio.taskDraft.v1";

type TaskDraft = {
  /** Text typed into a human gate's remarks field, per edge. */
  feedback: Record<string, string>;
  /** Inline notes on the stage's report, per stage node. */
  notes: Record<string, PlanNote[]>;
};

function draftKey(taskId: string) {
  return `${TASK_DRAFT_KEY}:${taskId}`;
}

function isPlanNote(value: unknown): value is PlanNote {
  if (!value || typeof value !== "object") return false;
  const note = value as Record<string, unknown>;
  return (
    typeof note.id === "string" &&
    typeof note.quote === "string" &&
    typeof note.text === "string"
  );
}

/**
 * Unsent remarks belong to the task, not to the lifetime of the card pane:
 * closing the card or reloading the page must bring them back when the report
 * or the approval bar is opened again.
 */
function readTaskDraft(taskId: string): TaskDraft {
  const empty: TaskDraft = { feedback: {}, notes: {} };
  if (typeof localStorage === "undefined") return empty;
  try {
    const raw = localStorage.getItem(draftKey(taskId));
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return empty;
    const stored = parsed as { feedback?: unknown; notes?: unknown };
    const feedback: Record<string, string> = {};
    if (stored.feedback && typeof stored.feedback === "object") {
      for (const [edge, value] of Object.entries(stored.feedback)) {
        if (typeof value === "string") feedback[edge] = value;
      }
    }
    const notes: Record<string, PlanNote[]> = {};
    if (stored.notes && typeof stored.notes === "object") {
      for (const [stage, value] of Object.entries(stored.notes)) {
        if (!Array.isArray(value)) continue;
        const list = value.filter(isPlanNote).map((note) => ({
          id: note.id,
          quote: note.quote,
          text: note.text,
        }));
        if (list.length) notes[stage] = list;
      }
    }
    return { feedback, notes };
  } catch {
    return empty;
  }
}

function writeTaskDraft(taskId: string, draft: TaskDraft) {
  if (typeof localStorage === "undefined") return;
  try {
    const empty =
      Object.values(draft.feedback).every((value) => !value) &&
      Object.values(draft.notes).every((notes) => !notes.length);
    if (empty) localStorage.removeItem(draftKey(taskId));
    else localStorage.setItem(draftKey(taskId), JSON.stringify(draft));
  } catch {
    // storage may be unavailable or full; the pane still works in memory
  }
}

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

/**
 * The task card pane: a right-hand drawer (410px) over the dimmed board, laid
 * out like mock 7.2 — the orchestrator's task list when it leads several
 * tasks, the stage chip with its moves, the orchestrator, the approval bar
 * when a human gate waits, chats grouped by flow node, the context folder,
 * the environment and the journal. A press outside or Escape closes it; a
 * task row switches the pane to that task, a chat row opens that chat, "go to
 * chat" opens the task's chat.
 */
export function BoardTaskPeek({
  taskId,
  fallbackTitle,
  fallbackCwd,
  onOpen,
  onClose,
  onTaskChanged,
  onSelectTask,
  initialReportPath,
  onInitialReportOpened,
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
  /** A report link the chat clicked: open this context file once the card loads. */
  initialReportPath?: string | null;
  onInitialReportOpened?: () => void;
}) {
  const t = useT();
  const navigate = useNavigate();
  const selectSession = useAppStore((s) => s.selectSession);
  const [detail, setDetail] = useState<TaskDetailDto | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [movesOpen, setMovesOpen] = useState(false);
  const [viewing, setViewing] = useState<{ name: string; url: string; size: number } | null>(null);
  // Remarks on the report behind each human gate, kept per edge so two gates
  // of the flow never share a draft.
  const [feedback, setFeedback] = useState<Record<string, string>>(
    () => readTaskDraft(taskId).feedback,
  );
  // Inline remarks left in the report text, kept per stage node: the same
  // report answers every gate leaving that stage.
  const [reportNotes, setReportNotes] = useState<Record<string, PlanNote[]>>(
    () => readTaskDraft(taskId).notes,
  );

  useEffect(() => {
    writeTaskDraft(taskId, { feedback, notes: reportNotes });
  }, [taskId, feedback, reportNotes]);

  const draftSyncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftSyncText = useRef<string | null>(null);
  const draftSyncChain = useRef<Promise<void>>(Promise.resolve());
  const draftRestored = useRef(false);

  const draftTextFor = useCallback(
    (nextFeedback: Record<string, string>, nextNotes: Record<string, PlanNote[]>) => {
      if (!detail) return "";
      const stage = detail.task.nodeId ?? "";
      const notes = nextNotes[stage] ?? [];
      const humanEdges = new Set(
        (detail.flow?.body.edges ?? [])
          .filter((edge) => edge.from === detail.task.nodeId && edge.gate === "human")
          .map((edge) => `${edge.from}>${edge.to}`),
      );
      const general = Object.entries(nextFeedback)
        .filter(([edge]) => humanEdges.has(edge))
        .map(([, text]) => text.trim())
        .filter(Boolean)
        .join("\n");
      return formatPlanComments(collectPlanComments({ general, notes }));
    },
    [detail],
  );

  const sendDraftText = useCallback(
    (text: string) => {
      const job = async () => {
        try {
          if (text.trim()) await api.saveTaskFeedback(taskId, text);
          else await api.clearTaskFeedback(taskId);
        } catch (err) {
          setError(String((err as { message?: string })?.message ?? err));
        }
      };
      draftSyncChain.current = draftSyncChain.current.then(job, job);
    },
    [taskId],
  );

  const flushDraftSync = useCallback(() => {
    if (draftSyncTimer.current !== null) {
      clearTimeout(draftSyncTimer.current);
      draftSyncTimer.current = null;
    }
    const pending = draftSyncText.current;
    draftSyncText.current = null;
    if (pending !== null) sendDraftText(pending);
  }, [sendDraftText]);

  const cancelDraftSync = useCallback(() => {
    if (draftSyncTimer.current !== null) {
      clearTimeout(draftSyncTimer.current);
      draftSyncTimer.current = null;
    }
    draftSyncText.current = null;
  }, []);

  // Every remark goes into `reports/<report>.feedback.md` as it is written:
  // the file is the draft's home, and the agent reads it only when the person
  // presses Rework. A short pause keeps a burst of typing to one write.
  const scheduleDraftSync = useCallback(
    (nextFeedback: Record<string, string>, nextNotes: Record<string, PlanNote[]>) => {
      if (!detail) return;
      draftSyncText.current = draftTextFor(nextFeedback, nextNotes);
      if (draftSyncTimer.current !== null) clearTimeout(draftSyncTimer.current);
      draftSyncTimer.current = setTimeout(() => {
        draftSyncTimer.current = null;
        const pending = draftSyncText.current;
        draftSyncText.current = null;
        if (pending !== null) sendDraftText(pending);
      }, 250);
    },
    [detail, draftTextFor, sendDraftText],
  );

  useEffect(() => {
    if (!detail || draftRestored.current) return;
    draftRestored.current = true;
    if (draftTextFor(feedback, reportNotes)) scheduleDraftSync(feedback, reportNotes);
  }, [detail, draftTextFor, feedback, reportNotes, scheduleDraftSync]);

  useEffect(() => () => flushDraftSync(), [flushDraftSync]);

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

  // A report link in the chat opens the viewer straight away; the card pane
  // stays behind it so closing the report leaves the reader at the approval bar.
  useEffect(() => {
    const path = initialReportPath?.trim();
    if (!detail || !path) return;
    const file = detail.context?.find((f) => f.path === path);
    setViewing({
      name: path,
      url: `/api/tasks/${encodeURIComponent(taskId)}/context-file?path=${encodeURIComponent(path)}`,
      size: file?.size ?? 0,
    });
    onInitialReportOpened?.();
  }, [detail, initialReportPath, onInitialReportOpened, taskId]);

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

  // "На доработку": the gate stays shut, and the orchestrator is told why —
  // the chat gets the note as a queued prompt, the way any cross-chat text goes.
  // Written remarks go to the stage's report as `reports/<report>.feedback.md`
  // first: the prompt only names that file, so the agent reads the words whole.
  const rework = async (
    leadId: string,
    fromTitle: string,
    toTitle: string,
    edgeKey: string,
    remarks: string,
  ) => {
    setBusy(true);
    setError(null);
    cancelDraftSync();
    try {
      const stageKey = detail?.task.nodeId ?? "";
      const notes = reportNotes[stageKey] ?? [];
      const batch = collectPlanComments({ general: remarks, notes });
      let note = t("boardWs.paneReworkNote", { from: fromTitle, to: toTitle });
      if (batch.length) {
        const saved = await api.saveTaskFeedback(taskId, formatPlanComments(batch));
        note = t("boardWs.paneReworkNoteFeedback", {
          from: fromTitle,
          to: toTitle,
          path: saved.path,
        });
      }
      await api.prompt(leadId, note, { delivery: "queue" });
      if (batch.length) {
        setFeedback((current) => ({ ...current, [edgeKey]: "" }));
        if (notes.length) {
          setReportNotes((current) => ({ ...current, [stageKey]: [] }));
        }
        await reload();
      }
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

  const nodes = detail?.flow?.body.nodes ?? [];
  const nodeTitle = (id: string | null) =>
    id ? (nodes.find((n) => n.id === id)?.title ?? id) : "—";
  const chats = detail?.chats ?? [];
  const lead = detail?.task.leadSessionId
    ? chats.find((c) => c.id === detail.task.leadSessionId) ?? null
    : null;
  const entries: Array<{ from: string; to: string; gate: string }> = detail?.task.nodeId
    ? (detail?.flow?.body.edges ?? []).filter((e) => e.from === detail?.task.nodeId)
    : nodes.map((n) => ({ from: "", to: n.id, gate: "auto" }));
  const humanEdges = entries.filter((e) => e.gate === "human");
  const stageKey = detail?.task.nodeId ?? "";
  const stageNotes = reportNotes[stageKey] ?? [];
  const stageNode = detail?.task.nodeId
    ? nodes.find((n) => n.id === detail.task.nodeId)
    : null;
  // The stage's own report is the last `reports/*.md` its instruction names —
  // the same file the server writes remarks beside.
  const stageReports = (stageNode?.instructions ?? "").match(/reports\/[A-Za-z0-9_.-]+\.md/g);
  const stageReport = stageReports?.length ? stageReports[stageReports.length - 1]! : null;
  const reviewingReport =
    viewing !== null &&
    humanEdges.length > 0 &&
    stageReport !== null &&
    viewing.name.replace(/\\/g, "/") === stageReport;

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
  const chatMeta = (c: SessionDto) => (c.nodeId && envName ? envName : statusText(t, c.status));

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
            {orchestratorTasks.length > 1 ? (
              <section className={styles.sec}>
                <h4>
                  {t("boardWs.paneTasks")}
                  <span>
                    {t("boardWs.paneTasksCount", { count: orchestratorTasks.length })}
                  </span>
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
            <section className={styles.sec}>
              <h4>
                {t("boardWs.paneOrchestrators")}
                {lead ? null : <span>{t("boardWs.paneNoOrch")}</span>}
              </h4>
              {lead ? (
                <div className={styles.orow}>
                  <span className={styles.nm} title={lead.title}>
                    ◆ {lead.title} <span className={styles.stt}>· {t("boardWs.paneLeads")}</span>
                  </span>
                  <span className={styles.stt}>
                    <span className={styles.dot} data-status={lead.status} />
                    {statusText(t, lead.status)}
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

            {humanEdges.map((e) => {
              const fromTitle = nodeTitle(detail.task.nodeId);
              const toTitle = nodeTitle(e.to);
              const edgeKey = `${e.from}>${e.to}`;
              const remarks = feedback[edgeKey] ?? "";
              return (
                <section key={`appr-${e.to}`} className={styles.sec}>
                  <h4>
                    {t("boardWs.paneApproval")}
                    <span>{t("boardWs.paneApprovalEdge", { from: fromTitle, to: toTitle })}</span>
                  </h4>
                  <div className={styles.approve}>
                    <div className={styles.q}>
                      {t("boardWs.paneApprovalAsk", { from: fromTitle, to: toTitle })}
                    </div>
                    <textarea
                      className={styles.feedback}
                      aria-label={t("boardWs.paneFeedbackLabel")}
                      placeholder={t("boardWs.paneFeedbackPlaceholder")}
                      rows={3}
                      value={remarks}
                      onChange={(event) => {
                        const nextFeedback = { ...feedback, [edgeKey]: event.target.value };
                        setFeedback(nextFeedback);
                        scheduleDraftSync(nextFeedback, reportNotes);
                      }}
                    />
                    {stageNotes.length > 0 ? (
                      <div className={styles.feedbackNotes}>
                        {t("boardWs.paneFeedbackNotes", { count: stageNotes.length })}
                      </div>
                    ) : null}
                    <div className={styles.approveActions}>
                      <button
                        type="button"
                        className={styles.okBtn}
                        disabled={busy}
                        onClick={() => void move(e.to)}
                      >
                        {t("boardWs.paneApprove")}
                      </button>
                      <button
                        type="button"
                        className={styles.warnBtn}
                        disabled={busy || !lead}
                        onClick={() => {
                          if (lead) void rework(lead.id, fromTitle, toTitle, edgeKey, remarks);
                        }}
                      >
                        {t("boardWs.paneRework")}
                      </button>
                    </div>
                  </div>
                </section>
              );
            })}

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
                        <span className={styles.dot} data-status={c.status} />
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
          review={
            reviewingReport
              ? {
                  comments: { general: "", notes: stageNotes },
                  onComments: (next) => {
                    const nextNotes = { ...reportNotes, [stageKey]: next.notes };
                    setReportNotes(nextNotes);
                    scheduleDraftSync(feedback, nextNotes);
                  },
                }
              : undefined
          }
        />
      ) : null}
    </div>,
    document.body,
  );
}
