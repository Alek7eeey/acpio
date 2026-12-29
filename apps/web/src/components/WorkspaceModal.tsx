import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { applyFlowPatch } from "@acpio/shared";
import type {
  AgentProvider,
  FlowBody,
  FlowDraftDto,
  FlowTemplateDto,
  FlowVersionDto,
  ModelOption,
  WorkspaceDto,
  WorkspaceEnvItemDto,
} from "@acpio/shared";
import { api } from "../lib/api";
import { isAgentUsable } from "../lib/harness";
import { useT } from "../lib/i18n";
import { hotkeyMatches } from "../lib/hotkeyBindings";
import { useAppStore } from "../lib/store";
import {
  flowProblems,
  FlowGraph,
  materializeFlow,
  nextNode,
  type FlowSelection,
} from "./FlowGraph";
import { OptionPicker } from "./OptionPicker";
import styles from "./WorkspaceModal.module.css";

type Tab = "general" | "flow" | "envs";

/**
 * The workspace of a board folder: its own text (`.acpio/workspace.md` — repo
 * links, how to bring the env up, agreements), the orchestrator switches, the
 * limits and the port range the server hands out, and the flow (versions, an
 * editor, the orchestrator's drafts). A folder that is not a workspace yet is
 * offered to become one.
 */
export function WorkspaceModal({
  cwd,
  onClose,
  onChanged,
}: {
  cwd: string;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const t = useT();
  const [ws, setWs] = useState<WorkspaceDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>("general");
  const [fullscreen, setFullscreen] = useState(false);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const resizeDrag = useRef<{ x: number; y: number; w: number; h: number } | null>(null);

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const dlg = e.currentTarget.parentElement;
    if (!dlg) return;
    const rect = dlg.getBoundingClientRect();
    resizeDrag.current = { x: e.clientX, y: e.clientY, w: rect.width, h: rect.height };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const moveResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = resizeDrag.current;
    if (!start) return;
    setSize({
      w: Math.min(Math.max(start.w + e.clientX - start.x, 420), window.innerWidth - 24),
      h: Math.min(Math.max(start.h + e.clientY - start.y, 380), window.innerHeight - 24),
    });
  };
  const endResize = () => {
    resizeDrag.current = null;
  };

  const load = useCallback(async () => {
    try {
      setWs(await api.getWorkspace(cwd));
    } catch {
      setWs(null);
    } finally {
      setLoading(false);
    }
  }, [cwd]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const makeWorkspace = async () => {
    setWs(await api.createWorkspace(cwd));
    onChanged?.();
  };

  const reload = async () => {
    await load();
    onChanged?.();
  };

  return createPortal(
    // A click outside does not close the dialog: it holds a long description and
    // a half-edited flow, and a stray click used to throw that away.
    <div className={`${styles.overlay} ${fullscreen ? styles.overlayFull : ""}`}>
      <div
        className={styles.modal}
        data-tab={tab}
        data-fullscreen={fullscreen || undefined}
        role="dialog"
        aria-label={cwd}
        style={!fullscreen && size ? { width: size.w, height: size.h, maxHeight: size.h } : undefined}
      >
        <div className={styles.head}>
          <span className={styles.headMark} data-off={ws && !ws.enabled ? "" : undefined} aria-hidden>
            ◈
          </span>
          <span className={styles.headText}>
            <span className={styles.title} title={cwd}>
              {cwd.split(/[\\/]/).filter(Boolean).pop() || cwd}
            </span>
            <span className={styles.subtitle} title={cwd}>
              {t("boardWs.workspace")} · {cwd}
            </span>
          </span>
          <button
            type="button"
            className={styles.headBtn}
            title={fullscreen ? t("boardWs.flowCollapse") : t("boardWs.flowExpand")}
            aria-label={fullscreen ? t("boardWs.flowCollapse") : t("boardWs.flowExpand")}
            aria-pressed={fullscreen}
            onClick={() => setFullscreen((v) => !v)}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              aria-hidden
            >
              {fullscreen ? <path d="M6 2v4H2M10 14v-4h4" /> : <path d="M10 2h4v4M6 14H2v-4M14 2l-5 5M2 14l5-5" />}
            </svg>
          </button>
          <button type="button" className={styles.close} onClick={onClose} aria-label={t("common.close")}>
            ×
          </button>
        </div>
        {loading ? (
          <div className={styles.body}>
            <p className={styles.note}>{t("common.loading")}</p>
          </div>
        ) : !ws ? (
          <div className={styles.body}>
            <p className={styles.note}>{cwd}</p>
            <button type="button" className={styles.primary} onClick={() => void makeWorkspace()}>
              {t("boardWs.makeWorkspace")}
            </button>
          </div>
        ) : (
          <>
            <div className={styles.tabs} role="tablist">
              {(["general", "flow", "envs"] as Tab[]).map((id) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={tab === id}
                  className={`${styles.tab} ${tab === id ? styles.tabActive : ""}`}
                  onClick={() => setTab(id)}
                >
                  {t(`boardWs.tabs.${id}`)}
                </button>
              ))}
            </div>
            <div className={styles.body}>
              {tab === "general" && <GeneralTab ws={ws} onSaved={reload} />}
              {tab === "flow" && <FlowTab cwd={cwd} />}
              {tab === "envs" && <EnvsTab cwd={cwd} />}
            </div>
          </>
        )}
        {!fullscreen && (
          <div
            className={styles.resizeGrip}
            role="separator"
            aria-orientation="horizontal"
            aria-label={t("boardWs.flowResize")}
            onPointerDown={startResize}
            onPointerMove={moveResize}
            onPointerUp={endResize}
            onPointerCancel={endResize}
          >
            <svg width="11" height="11" viewBox="0 0 11 11" fill="none" aria-hidden>
              <path
                d="M10.5 1v9.5H1M10.5 5.5V10H6M10.5 8.5V10H9"
                stroke="currentColor"
                strokeWidth="1.2"
                strokeLinecap="round"
              />
            </svg>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

function GeneralTab({ ws, onSaved }: { ws: WorkspaceDto; onSaved: () => Promise<void> | void }) {
  const t = useT();
  const [enabled, setEnabled] = useState(ws.enabled);
  const [description, setDescription] = useState(ws.description);
  const [canCreate, setCanCreate] = useState(ws.canCreateTasks);
  const [maxTasks, setMaxTasks] = useState(ws.maxActiveTasks == null ? "" : String(ws.maxActiveTasks));
  const [maxChats, setMaxChats] = useState(ws.maxChildChats == null ? "" : String(ws.maxChildChats));
  const [portFrom, setPortFrom] = useState(String(ws.portFrom));
  const [portTo, setPortTo] = useState(String(ws.portTo));
  const [portsPerTask, setPortsPerTask] = useState(String(ws.portsPerTask));
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setError(null);
    const num = (v: string) => (v.trim() ? Math.max(1, Number(v) || 1) : null);
    try {
      await api.updateWorkspace(ws.cwd, {
        description,
        enabled,
        canCreateTasks: canCreate,
        maxActiveTasks: num(maxTasks),
        maxChildChats: num(maxChats),
        portFrom: Number(portFrom) || ws.portFrom,
        portTo: Number(portTo) || ws.portTo,
        portsPerTask: Math.max(1, Number(portsPerTask) || 1),
      });
      setSaved(true);
      await onSaved();
    } catch (err) {
      setError(String((err as { message?: string })?.message ?? err));
    }
  };

  const dirty =
    enabled !== ws.enabled ||
    description !== ws.description ||
    canCreate !== ws.canCreateTasks ||
    maxTasks !== (ws.maxActiveTasks == null ? "" : String(ws.maxActiveTasks)) ||
    maxChats !== (ws.maxChildChats == null ? "" : String(ws.maxChildChats)) ||
    portFrom !== String(ws.portFrom) ||
    portTo !== String(ws.portTo) ||
    portsPerTask !== String(ws.portsPerTask);

  return (
    <div className={styles.col}>
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        className={styles.enableCard}
        data-on={enabled || undefined}
        onClick={() => setEnabled((v) => !v)}
      >
        <span className={styles.enableBody}>
          <span className={styles.enableTitle}>
            {t(enabled ? "boardWs.enabled" : "boardWs.workspaceOff")}
          </span>
          <span className={styles.enableHint}>{t("boardWs.enabledHint")}</span>
        </span>
        <span className={styles.enableTrack} aria-hidden>
          <span className={styles.enableKnob} />
        </span>
      </button>

      <section className={styles.panel}>
        <div className={styles.panelHead}>
          <span className={styles.panelTitle}>{t("boardWs.description")}</span>
          <span className={styles.filePill}>.acpio/workspace.md</span>
        </div>
        <textarea
          className={styles.desc}
          rows={9}
          aria-label={t("boardWs.description")}
          placeholder={t("boardWs.descriptionHint")}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
        <p className={styles.panelHint}>{t("boardWs.descriptionFile")}</p>
      </section>

      <section className={styles.panel}>
        <div className={styles.panelHead}>
          <span className={styles.panelTitle}>{t("boardWs.limits")}</span>
        </div>
        <label className={styles.field}>
          <span>{t("boardWs.portsRange")}</span>
          <span className={styles.portsRow}>
            <input value={portFrom} inputMode="numeric" onChange={(e) => setPortFrom(e.target.value)} />
            <span>–</span>
            <input value={portTo} inputMode="numeric" onChange={(e) => setPortTo(e.target.value)} />
            <span>{t("boardWs.portsPerTask")}</span>
            <input value={portsPerTask} inputMode="numeric" onChange={(e) => setPortsPerTask(e.target.value)} />
          </span>
        </label>
        <label className={styles.check}>
          <input type="checkbox" checked={canCreate} onChange={(e) => setCanCreate(e.target.checked)} />
          {t("boardWs.canCreateTasks")}
        </label>
        <div className={styles.numRow}>
          <label className={styles.field}>
            <span>{t("boardWs.maxActiveTasks")}</span>
            <input
              className={styles.num}
              value={maxTasks}
              inputMode="numeric"
              onChange={(e) => setMaxTasks(e.target.value)}
            />
          </label>
          <label className={styles.field}>
            <span>{t("boardWs.maxChildChats")}</span>
            <input
              className={styles.num}
              value={maxChats}
              inputMode="numeric"
              onChange={(e) => setMaxChats(e.target.value)}
            />
          </label>
        </div>
      </section>

      <div className={styles.saveBar}>
        {error ? (
          <span className={styles.saveError}>{error}</span>
        ) : dirty ? (
          <span className={styles.saveNote}>{t("boardWs.unsaved")}</span>
        ) : saved ? (
          <span className={styles.saveNote}>{t("boardWs.saved")}</span>
        ) : null}
        <button type="button" className={styles.primary} onClick={() => void save()}>
          {t("common.save")}
        </button>
      </div>
    </div>
  );
}

function FlowTab({ cwd }: { cwd: string }) {
  const t = useT();
  const [versions, setVersions] = useState<FlowVersionDto[]>([]);
  const [drafts, setDrafts] = useState<FlowDraftDto[]>([]);
  const [fallback, setFallback] = useState<FlowBody>({ nodes: [], edges: [] });
  const [body, setBody] = useState<FlowBody>({ nodes: [], edges: [] });
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [selected, setSelected] = useState<FlowSelection>(null);
  const [templates, setTemplates] = useState<FlowTemplateDto[]>([]);
  const [pickedTemplate, setPickedTemplate] = useState<string | null>(null);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [templateName, setTemplateName] = useState("");
  const [nodesOpen, setNodesOpen] = useState(false);
  /** Bumped when the flow is replaced from outside (first load, a template, an
   *  accepted draft): the canvas remounts and fits the new graph. */
  const [epoch, setEpoch] = useState(0);
  const loadedRef = useRef(false);
  /** The reason the last picked template filled in, so picking another one
   *  replaces it while a reason the human typed stays theirs. */
  const autoReasonRef = useRef<string | null>(null);
  const adapters = useAppStore((s) => s.adapters);
  const agentAvailability = useAppStore((s) => s.agentAvailability);
  const defaultProvider = useAppStore((s) => s.settings.defaultProvider ?? null);
  const [models, setModels] = useState<ModelOption[]>([]);
  const selNodeId = selected?.kind === "node" ? selected.id : null;
  const selAgent = selNodeId ? (body.nodes.find((n) => n.id === selNodeId)?.agent ?? "") : "";
  const modelProvider = selAgent || defaultProvider || adapters[0]?.id || "";

  // Models of the agent the picked node stands on (its own, else the default).
  const needModels = Boolean(selNodeId && modelProvider);
  useEffect(() => {
    if (!needModels) {
      setModels([]);
      return;
    }
    let live = true;
    void api
      .listModels(modelProvider as AgentProvider)
      .then((res) => {
        if (live) setModels(res.models ?? []);
      })
      .catch(() => {
        if (live) setModels([]);
      });
    return () => {
      live = false;
    };
  }, [needModels, modelProvider]);

  // Undo/redo: snapshots of the flow body. A burst of edits to one node field
  // (typing in the inspector) lands as one step instead of a letter each.
  const bodyRef = useRef(body);
  bodyRef.current = body;
  const pastRef = useRef<FlowBody[]>([]);
  const futureRef = useRef<FlowBody[]>([]);
  const lastCommitRef = useRef<{ key: string; at: number } | null>(null);
  const [, bump] = useState(0);
  const rerender = () => bump((n) => n + 1);

  const resetHistory = useCallback(() => {
    pastRef.current = [];
    futureRef.current = [];
    lastCommitRef.current = null;
    rerender();
  }, []);

  const commit = (next: FlowBody, coalesce?: string) => {
    if (next === bodyRef.current) return;
    const now = Date.now();
    const last = lastCommitRef.current;
    if (!(coalesce && last && last.key === coalesce && now - last.at < 900)) {
      pastRef.current.push(bodyRef.current);
      if (pastRef.current.length > 100) pastRef.current.shift();
    }
    lastCommitRef.current = coalesce ? { key: coalesce, at: now } : null;
    futureRef.current = [];
    bodyRef.current = next;
    setBody(next);
    rerender();
  };

  const undo = useCallback(() => {
    const prev = pastRef.current.pop();
    if (!prev) return;
    futureRef.current.push(bodyRef.current);
    lastCommitRef.current = null;
    bodyRef.current = prev;
    setBody(prev);
    setSelected(null);
    bump((n) => n + 1);
  }, []);

  const redo = useCallback(() => {
    const next = futureRef.current.pop();
    if (!next) return;
    pastRef.current.push(bodyRef.current);
    lastCommitRef.current = null;
    bodyRef.current = next;
    setBody(next);
    setSelected(null);
    bump((n) => n + 1);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      // Text fields keep their own undo.
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (hotkeyMatches(e, "undo")) {
        e.preventDefault();
        undo();
      } else if (hotkeyMatches(e, "redo")) {
        e.preventDefault();
        redo();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [undo, redo]);

  const load = useCallback(async () => {
    const g = await api.getFlow(cwd);
    setVersions(g.versions);
    setDrafts(g.drafts);
    setFallback(g.default);
    const next = g.latest?.body ?? g.default;
    bodyRef.current = next;
    setBody(next);
    if (!loadedRef.current) {
      loadedRef.current = true;
      resetHistory();
      setEpoch((e) => e + 1);
    }
  }, [cwd, resetHistory]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void api.listFlowTemplates().then(setTemplates).catch(() => undefined);
  }, []);

  /** "human" or the session id of the agent that wrote the version. */
  const authorLabel = (author: string) =>
    author === "human" ? t("boardWs.flowAuthorHuman") : t("boardWs.flowAuthorAgent");
  const when = (iso: string) =>
    new Date(iso).toLocaleString(undefined, {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  /** The body a draft's patch lands on: its base version (0 = the starter). */
  const baseBodyFor = (version: number): FlowBody =>
    version === 0 ? fallback : (versions.find((v) => v.version === version)?.body ?? fallback);

  const reject = async (id: string) => {
    setMessage(null);
    try {
      await api.rejectFlowDraft(id);
    } catch (err) {
      setMessage(String((err as { message?: string })?.message ?? err));
    }
    await load();
  };

  const pickTemplate = (id: string) => {
    const tpl = templates.find((x) => x.id === id);
    if (!tpl) return;
    setPickedTemplate(id);
    bodyRef.current = tpl.body;
    setBody(tpl.body);
    resetHistory();
    setSelected(null);
    setEpoch((e) => e + 1);
    const nextReason = t("boardWs.flowTemplateReason", { name: tpl.name });
    if (!reason.trim() || reason === autoReasonRef.current) {
      autoReasonRef.current = nextReason;
      setReason(nextReason);
    }
    setMessage(t("boardWs.flowTemplateLoaded", { name: tpl.name }));
  };

  const saveTemplate = async () => {
    const name = templateName.trim();
    if (!name) return;
    setMessage(null);
    try {
      await api.saveFlowTemplate({ name, body });
      setTemplates(await api.listFlowTemplates());
      setTemplateName("");
      setSavingTemplate(false);
      setMessage(t("boardWs.flowTemplateSaved", { name }));
    } catch (err) {
      setMessage(String((err as { message?: string })?.message ?? err));
    }
  };

  const removeTemplate = async (id: string) => {
    setMessage(null);
    try {
      await api.deleteFlowTemplate(id);
      setPickedTemplate((cur) => (cur === id ? null : cur));
      setTemplates(await api.listFlowTemplates());
      setMessage(t("boardWs.flowTemplateDeleted"));
    } catch (err) {
      setMessage(String((err as { message?: string })?.message ?? err));
    }
  };

  const patchNode = (id: string, patch: Partial<FlowBody["nodes"][number]>) => {
    const cur = bodyRef.current;
    commit(
      { ...cur, nodes: cur.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) },
      `${id}:${Object.keys(patch).join(",")}`,
    );
  };
  // Positions are frozen before the graph changes: a node that still lived on
  // the auto layout must not jump to another layer because an edge is gone.
  const edit = (fn: (base: FlowBody) => FlowBody, coalesce?: string) =>
    commit(fn(materializeFlow(bodyRef.current)), coalesce);
  const removeNode = (id: string) => {
    edit((base) => ({
      ...base,
      nodes: base.nodes.filter((n) => n.id !== id),
      edges: base.edges.filter((e) => e.from !== id && e.to !== id),
    }));
    setSelected((cur) =>
      cur && ((cur.kind === "node" && cur.id === id) || (cur.kind === "edge" && (cur.from === id || cur.to === id)))
        ? null
        : cur,
    );
  };
  const addNode = () => {
    const { id, n } = nextNode(body);
    edit((base) => ({
      ...base,
      nodes: [...base.nodes, { id, title: t("boardWs.flowNewNode", { n }), kind: "chat", instructions: "" }],
    }));
    setSelected({ kind: "node", id });
  };
  const patchEdge = (from: string, to: string, patch: Partial<FlowBody["edges"][number]>, coalesce?: string) =>
    edit(
      (base) => ({
        ...base,
        edges: base.edges.map((e) => (e.from === from && e.to === to ? { ...e, ...patch } : e)),
      }),
      coalesce,
    );
  const removeEdge = (from: string, to: string) => {
    edit((base) => ({ ...base, edges: base.edges.filter((e) => !(e.from === from && e.to === to)) }));
    setSelected((cur) => (cur?.kind === "edge" && cur.from === from && cur.to === to ? null : cur));
  };
  const addEdge = (from: string) => {
    edit((base) => {
      const idx = base.nodes.findIndex((n) => n.id === from);
      if (idx < 0) return base;
      // The next node in the list first: pointing a fresh edge at the first
      // node closed a loop at once and the flow lost its start.
      const order = [...base.nodes.slice(idx + 1), ...base.nodes.slice(0, idx)];
      const to = order.find(
        (n) => n.id !== from && !base.edges.some((e) => e.from === from && e.to === n.id),
      )?.id;
      if (!to) return base;
      return { ...base, edges: [...base.edges, { from, to, gate: "auto" }] };
    });
  };

  const save = async () => {
    setMessage(null);
    try {
      await api.saveFlow(cwd, body, reason.trim());
      setReason("");
      setMessage(t("boardWs.saved"));
      await load();
    } catch (err) {
      setMessage(String((err as { message?: string })?.message ?? err));
    }
  };

  const accept = async (id: string) => {
    setMessage(null);
    try {
      await api.acceptFlowDraft(id);
      await load();
      resetHistory();
      setEpoch((e) => e + 1);
    } catch (err) {
      setMessage(String((err as { message?: string })?.message ?? err));
      await load();
    }
  };

  const sel = selected?.kind === "node" ? (body.nodes.find((n) => n.id === selected.id) ?? null) : null;
  const selEdge =
    selected?.kind === "edge"
      ? (body.edges.find((e) => e.from === selected.from && e.to === selected.to) ?? null)
      : null;
  const problems = flowProblems(body);
  const blocking = problems.nodes === 0 || problems.missing.length > 0 || problems.dups.length > 0;
  const checks: string[] = [];
  if (problems.nodes === 0) checks.push(t("boardWs.flowCheckNoNodes"));
  if (problems.missing.length) checks.push(t("boardWs.flowCheckMissing", { list: problems.missing.join(", ") }));
  if (problems.dups.length) checks.push(t("boardWs.flowCheckDupEdge", { list: problems.dups.join(", ") }));
  if (problems.selfLoops.length) checks.push(t("boardWs.flowCheckSelfLoop", { list: problems.selfLoops.join(", ") }));
  if (problems.nodes > 0 && !problems.start) checks.push(t("boardWs.flowCheckNoStart"));
  else if (problems.unreachable.length) checks.push(t("boardWs.flowCheckUnreachable", { list: problems.unreachable.join(", ") }));
  const okText = t("boardWs.flowCheckOk", {
    nodes: problems.nodes,
    edges: problems.edges,
    gates: problems.gates,
  });
  const last = versions[versions.length - 1] ?? null;
  const pendingDrafts = drafts.filter((d) => d.status === "draft");
  const incoming = sel
    ? body.edges
        .filter((e) => e.to === sel.id)
        .map((e) => body.nodes.find((n) => n.id === e.from)?.title || e.from)
    : [];
  const outEdges = sel ? body.edges.filter((e) => e.from === sel.id) : [];
  const titleOf = (id: string) => body.nodes.find((n) => n.id === id)?.title || id;
  const edgeRow = (e: FlowBody["edges"][number]) => (
    <div key={`${e.from}-${e.to}`} className={styles.erow}>
      <span>→</span>
      <select
        aria-label={t("boardWs.flowEdge")}
        value={e.to}
        onChange={(ev) => {
          const to = ev.target.value;
          patchEdge(e.from, e.to, { to });
          setSelected((cur) =>
            cur?.kind === "edge" && cur.from === e.from && cur.to === e.to
              ? { kind: "edge", from: e.from, to }
              : cur,
          );
        }}
      >
        {body.nodes
          .filter((n) => n.id !== e.from)
          .map((n) => (
            <option key={n.id} value={n.id}>
              {n.title || n.id}
            </option>
          ))}
      </select>
      <select
        aria-label={t("boardWs.flowGate")}
        value={e.gate}
        onChange={(ev) => patchEdge(e.from, e.to, { gate: ev.target.value as "auto" | "human" })}
      >
        <option value="auto">{t("boardWs.flowGateAuto")}</option>
        <option value="human">{t("boardWs.flowGateHuman")}</option>
      </select>
      <button
        type="button"
        className={styles.linkBtn}
        title={t("common.delete")}
        onClick={() => removeEdge(e.from, e.to)}
      >
        ×
      </button>
    </div>
  );

  return (
    <div className={styles.flow}>
      <div className={styles.flowTop}>
      <div className={styles.flowBar}>
        <span className={styles.flowVer}>{t("boardWs.flowVersion", { n: last?.version ?? 0 })}</span>
        {last ? (
          <span className={styles.flowSub}>
            {authorLabel(last.author)} · {new Date(last.createdAt).toLocaleDateString()}
          </span>
        ) : null}
      </div>
      {versions.length > 0 && (
        <details className={styles.hist}>
          <summary>
            {t("boardWs.flowHistory")} <span className={styles.histCount}>{versions.length}</span>
          </summary>
          <ul className={styles.histList}>
            {[...versions].reverse().map((v, i) => (
              <li key={v.version} className={styles.histRow} data-current={i === 0 || undefined}>
                <span className={styles.histVer}>v{v.version}</span>
                <span className={styles.histBody}>
                  <span className={styles.histReason}>{v.reason || t("boardWs.flowNoReason")}</span>
                  <span className={styles.histMeta}>
                    {authorLabel(v.author)} · {when(v.createdAt)}
                  </span>
                </span>
                {i === 0 && <span className={styles.histTag}>{t("boardWs.flowCurrentVersion")}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className={styles.tplRow}>
        <TemplatePicker
          templates={templates}
          picked={pickedTemplate}
          onPick={pickTemplate}
          onDelete={(id) => void removeTemplate(id)}
        />
        <button
          type="button"
          className={styles.linkBtn}
          disabled={blocking}
          onClick={() => setSavingTemplate(true)}
        >
          {t("boardWs.flowTemplateSave")}
        </button>
        {savingTemplate && (
          <span className={styles.row}>
            <input
              placeholder={t("boardWs.flowTemplateName")}
              value={templateName}
              onChange={(e) => setTemplateName(e.target.value)}
            />
            <button
              type="button"
              className={styles.primary}
              disabled={!templateName.trim() || blocking}
              onClick={() => void saveTemplate()}
            >
              {t("common.save")}
            </button>
            <button
              type="button"
              className={styles.linkBtn}
              onClick={() => {
                setSavingTemplate(false);
                setTemplateName("");
              }}
            >
              {t("common.cancel")}
            </button>
          </span>
        )}
      </div>
      {pendingDrafts.length > 0 && (
        <div className={styles.col}>
          <b>{t("boardWs.flowDrafts")}</b>
          {pendingDrafts.map((d) => (
            <div key={d.id} className={styles.draftCard}>
              <div className={styles.draftHead}>
                <span className={styles.draftText}>
                  v{d.baseVersion} → v{d.baseVersion + 1} · {d.reason || authorLabel(d.author)}
                </span>
                <button type="button" className={styles.linkBtn} onClick={() => void accept(d.id)}>
                  {t("boardWs.flowAccept")}
                </button>
                <button type="button" className={styles.linkBtn} onClick={() => void reject(d.id)}>
                  {t("boardWs.flowReject")}
                </button>
              </div>
              <span className={styles.flowSub}>{t("boardWs.flowDraftPreview", { n: d.baseVersion + 1 })}</span>
              <div className={styles.draftGraph}>
                <FlowGraph
                  body={applyFlowPatch(baseBodyFor(d.baseVersion), d.patch)}
                  selected={null}
                  onSelect={() => undefined}
                />
              </div>
            </div>
          ))}
        </div>
      )}
      </div>
      <div className={styles.graph}>
        <aside className={styles.glist} data-open={nodesOpen ? "true" : undefined}>
          <div className={styles.lh}>
            <span>{t("boardWs.flowNodesTitle")}</span>
            <button type="button" className={styles.linkBtn} onClick={addNode}>
              {t("boardWs.flowAddNodeShort")}
            </button>
            <button
              type="button"
              className={styles.panelClose}
              onClick={() => setNodesOpen(false)}
              aria-label={t("common.close")}
            >
              ×
            </button>
          </div>
          {body.nodes.map((n) => (
            <div
              key={n.id}
              className={styles.gitem}
              data-sel={(selected?.kind === "node" && selected.id === n.id) || undefined}
            >
              <button
                type="button"
                className={styles.gitemBtn}
                title={n.title || n.id}
                onClick={() => {
                  setSelected({ kind: "node", id: n.id });
                  setNodesOpen(false);
                }}
              >
                <span className={styles.gitemName}>{n.title || n.id}</span>
                <span className={styles.gk}>
                  {n.kind === "decision" ? t("boardWs.flowKindDecision") : t("boardWs.flowKindChat")}
                </span>
              </button>
              <button
                type="button"
                className={styles.gitemDel}
                title={t("common.delete")}
                aria-label={t("common.delete")}
                onClick={() => removeNode(n.id)}
              >
                ×
              </button>
            </div>
          ))}
        </aside>
        <button
          type="button"
          className={styles.nodesToggle}
          aria-pressed={nodesOpen}
          onClick={() => setNodesOpen((v) => !v)}
        >
          {t("boardWs.flowNodesTitle")}
        </button>
        <FlowGraph
          key={epoch}
          body={body}
          selected={selected}
          onSelect={setSelected}
          onChange={(next) => commit(next)}
          canUndo={pastRef.current.length > 0}
          canRedo={futureRef.current.length > 0}
          onUndo={undo}
          onRedo={redo}
        />
        <aside className={styles.ginsp} data-open={selected ? "true" : undefined}>
          {sel ? (
            <>
              <div className={styles.ih}>
                <span>{t("boardWs.flowNodeInspector", { title: sel.title || sel.id })}</span>
                <button
                  type="button"
                  className={styles.panelClose}
                  onClick={() => setSelected(null)}
                  aria-label={t("common.close")}
                >
                  ×
                </button>
              </div>
              <label className={styles.field}>
                {t("boardWs.flowNodeTitle")}
                <input value={sel.title} onChange={(e) => patchNode(sel.id, { title: e.target.value })} />
              </label>
              <div className={styles.field}>
                <span>{t("boardWs.flowKind")}</span>
                <span className={styles.seg}>
                  <button
                    type="button"
                    data-on={sel.kind === "chat" || undefined}
                    onClick={() => patchNode(sel.id, { kind: "chat" })}
                  >
                    {t("boardWs.flowKindChat")}
                  </button>
                  <button
                    type="button"
                    data-on={sel.kind === "decision" || undefined}
                    onClick={() => patchNode(sel.id, { kind: "decision" })}
                  >
                    {t("boardWs.flowKindDecision")}
                  </button>
                </span>
              </div>
              <div className={styles.field}>
                <span>{t("boardWs.flowAgent")}</span>
                <OptionPicker
                  variant="block"
                  menuTitle={t("boardWs.flowAgent")}
                  value={sel.agent ?? ""}
                  options={[
                    { value: "", label: t("boardWs.flowAgentDefault") },
                    ...adapters.map((a) => ({
                      value: a.id,
                      label: a.label,
                      hint: isAgentUsable(agentAvailability, adapters, a.id)
                        ? undefined
                        : t("boardWs.flowAgentOffline"),
                    })),
                  ]}
                  onChange={(value) => patchNode(sel.id, { agent: value || undefined, model: undefined })}
                />
              </div>
              <div className={styles.field}>
                <span>{t("boardWs.flowModel")}</span>
                <OptionPicker
                  variant="block"
                  menuTitle={t("boardWs.flowModel")}
                  value={sel.model ?? ""}
                  placeholder={t("boardWs.flowModelDefault")}
                  options={[
                    { value: "", label: t("boardWs.flowModelDefault") },
                    ...models.map((m) => ({ value: m.value, label: m.name || m.value })),
                  ]}
                  onChange={(value) => patchNode(sel.id, { model: value || undefined })}
                />
              </div>
              <label className={styles.field}>
                {t("boardWs.flowInstructions")}
                <textarea
                  rows={4}
                  value={sel.instructions}
                  onChange={(e) => patchNode(sel.id, { instructions: e.target.value })}
                />
              </label>
              <div className={styles.ih}>
                <span>{t("boardWs.flowEdgesOut")}</span>
                <button type="button" className={styles.linkBtn} onClick={() => addEdge(sel.id)}>
                  {t("boardWs.flowAddEdgeShort")}
                </button>
              </div>
              {outEdges.map((e) => edgeRow(e))}
              {incoming.length > 0 && (
                <p className={styles.note}>{t("boardWs.flowIncoming", { list: incoming.join(" · ") })}</p>
              )}
            </>
          ) : selEdge ? (
            <>
              <div className={styles.ih}>
                <span>{t("boardWs.flowEdge")}</span>
                <button
                  type="button"
                  className={styles.panelClose}
                  onClick={() => setSelected(null)}
                  aria-label={t("common.close")}
                >
                  ×
                </button>
              </div>
              <p className={styles.note}>{titleOf(selEdge.from)}</p>
              {edgeRow(selEdge)}
              <label className={styles.field}>
                {t("boardWs.flowEdgeWhen")}
                <input
                  value={selEdge.when ?? ""}
                  maxLength={200}
                  placeholder={t("boardWs.flowEdgeWhenHint")}
                  onChange={(ev) =>
                    patchEdge(
                      selEdge.from,
                      selEdge.to,
                      { when: ev.target.value || undefined },
                      `edge:${selEdge.from}→${selEdge.to}:when`,
                    )
                  }
                />
              </label>
            </>
          ) : (
            <p className={styles.note}>{t("boardWs.flowPickNode")}</p>
          )}
        </aside>
      </div>
      <div className={styles.gfoot}>
        <span className={blocking || checks.length ? styles.err : styles.ok}>
          {checks.length ? checks.join(" · ") : `✓ ${okText}`}
        </span>
        <input
          className={styles.wide}
          placeholder={t("boardWs.flowReason")}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <button type="button" className={styles.primary} disabled={blocking} onClick={() => void save()}>
          {t("boardWs.flowSave")}
        </button>
      </div>
      {message && <p className={styles.note}>{message}</p>}
    </div>
  );
}

/**
 * The flow template dropdown: standard and the reader's own templates in
 * sections, with a delete button on each own template (the built-in ones ship
 * in code and cannot be removed). The menu portals to the body: the flow top
 * scrolls and would clip a menu opened inside it.
 */
function TemplatePicker({
  templates,
  picked,
  onPick,
  onDelete,
}: {
  templates: FlowTemplateDto[];
  picked: string | null;
  onPick: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number; width: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const place = () => {
    const el = btnRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const width = Math.min(380, window.innerWidth - 24);
    const left = Math.max(12, Math.min(r.left, window.innerWidth - 12 - width));
    setPos({ left, top: r.bottom + 6, width });
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (btnRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
    };
    const onScroll = () => setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open]);

  const builtin = templates.filter((tpl) => tpl.builtin);
  const mine = templates.filter((tpl) => !tpl.builtin);

  return (
    <div className={styles.tplPick}>
      <button
        ref={btnRef}
        type="button"
        className={styles.tplBtn}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          if (open) {
            setOpen(false);
            return;
          }
          place();
          setOpen(true);
        }}
      >
        <span>{t("boardWs.flowTemplatePick")}</span>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
          <path
            d="M6 9l6 6 6-6"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            className={styles.tplMenu}
            role="menu"
            aria-label={t("boardWs.flowTemplate")}
            style={{
              left: pos?.left,
              top: pos?.top,
              width: pos?.width,
              visibility: pos ? "visible" : "hidden",
            }}
          >
            <div className={styles.tplGroupLabel}>{t("boardWs.flowTemplateBuiltin")}</div>
            {builtin.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                role="menuitem"
                className={styles.tplOption}
                data-on={picked === tpl.id || undefined}
                title={tpl.description || tpl.name}
                onClick={() => {
                  setOpen(false);
                  onPick(tpl.id);
                }}
              >
                <span className={styles.tplOptionName}>{tpl.name}</span>
                {tpl.description ? (
                  <span className={styles.tplOptionDesc}>{tpl.description}</span>
                ) : null}
              </button>
            ))}
            <div className={styles.tplGroupLabel}>{t("boardWs.flowTemplateUser")}</div>
            {mine.length === 0 ? (
              <span className={styles.tplEmpty}>{t("boardWs.flowTemplateEmpty")}</span>
            ) : (
              mine.map((tpl) => (
                <div
                  key={tpl.id}
                  className={styles.tplOptionRow}
                  data-on={picked === tpl.id || undefined}
                >
                  <button
                    type="button"
                    role="menuitem"
                    className={styles.tplOption}
                    onClick={() => {
                      setOpen(false);
                      onPick(tpl.id);
                    }}
                  >
                    <span className={styles.tplOptionName}>{tpl.name}</span>
                  </button>
                  <button
                    type="button"
                    className={styles.tplDelete}
                    title={`${t("boardWs.flowTemplateDelete")} «${tpl.name}»`}
                    aria-label={`${t("boardWs.flowTemplateDelete")} «${tpl.name}»`}
                    onClick={() => onDelete(tpl.id)}
                  >
                    ×
                  </button>
                </div>
              ))
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}

/**
 * The sub-workspaces of a workspace: every env folder with its state, who
 * holds it and its ports. A free env can be deleted with its folder; a busy
 * one first goes back to the pool.
 */
function EnvsTab({ cwd }: { cwd: string }) {
  const t = useT();
  const [envs, setEnvs] = useState<WorkspaceEnvItemDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // Inline yes/no instead of a browser confirm: the button turns into the pair.
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setEnvs(await api.listWorkspaceEnvs(cwd));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setEnvs([]);
    }
  }, [cwd]);

  useEffect(() => {
    void load();
  }, [load]);

  const release = async (id: string) => {
    setBusy(id);
    try {
      await api.releaseWorkspaceEnv(id, "used");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (env: WorkspaceEnvItemDto) => {
    setConfirmId(null);
    setBusy(env.id);
    try {
      await api.deleteWorkspaceEnv(env.id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  if (!envs) return <p className={styles.note}>{t("common.loading")}</p>;
  return (
    <div className={styles.col}>
      {envs.length === 0 ? <p className={styles.note}>{t("boardWs.envsEmpty")}</p> : null}
      {envs.map((env) => {
        const name = env.path.split(/[\\/]/).filter(Boolean).pop() ?? env.id;
        const stateText = env.taskId
          ? `${t("boardWs.envsBusy")}${env.taskTitle ? ` · ${env.taskTitle}` : ""}`
          : env.state === "ready"
            ? t("boardWs.envsReady")
            : env.state === "new"
              ? t("boardWs.envsNew")
              : env.state === "unknown"
                ? t("boardWs.envsUnknown")
                : t("boardWs.envsFree");
        return (
          <div key={env.id} className={styles.item} data-env-id={env.id}>
            <div className={styles.itemMain}>
              <div className={styles.row}>
                <b className={styles.code} title={env.path}>
                  {name}
                </b>
                <span className={styles.envMeta} data-state={env.taskId ? "busy" : "free"}>
                  {stateText}
                </span>
              </div>
              <div className={styles.envSub}>
                {env.ports.length ? <span>{t("boardWs.envsPorts", { ports: env.ports.join(", ") })}</span> : null}
                {!env.exists ? <span>{t("boardWs.envsNoFolder")}</span> : null}
                <span>{new Date(env.updatedAt).toLocaleDateString()}</span>
              </div>
            </div>
            {env.taskId ? (
              <button
                type="button"
                className={styles.linkBtn}
                disabled={busy === env.id}
                onClick={() => void release(env.id)}
              >
                {t("boardWs.envsRelease")}
              </button>
            ) : confirmId === env.id ? (
              <span className={styles.row}>
                <button
                  type="button"
                  className={styles.linkBtn + " " + styles.linkDanger}
                  disabled={busy === env.id}
                  onClick={() => void remove(env)}
                >
                  {t("boardWs.envsDeleteYes")}
                </button>
                <button type="button" className={styles.linkBtn} onClick={() => setConfirmId(null)}>
                  {t("boardWs.envsDeleteNo")}
                </button>
              </span>
            ) : (
              <button
                type="button"
                className={styles.linkBtn}
                disabled={busy === env.id}
                onClick={() => setConfirmId(env.id)}
              >
                {t("boardWs.envsDelete")}
              </button>
            )}
          </div>
        );
      })}
      {error ? <p className={styles.err}>{error}</p> : null}
    </div>
  );
}
