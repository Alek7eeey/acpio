import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { applyFlowPatch } from "@acpio/shared";
import type { FlowBody, FlowDraftDto, FlowTemplateDto, FlowVersionDto, WorkspaceDto, WorkspaceEnvItemDto } from "@acpio/shared";
import { api } from "../lib/api";
import { useT } from "../lib/i18n";
import { flowProblems, FlowGraph } from "./FlowGraph";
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
    <div className={styles.overlay}>
      <div className={styles.modal} data-tab={tab} role="dialog" aria-label={cwd}>
        <div className={styles.head}>
          <span className={styles.title} title={cwd}>
            {t("boardWs.workspace")} · {cwd.split(/[\\/]/).filter(Boolean).pop()}
          </span>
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
      </div>
    </div>,
    document.body,
  );
}

function GeneralTab({ ws, onSaved }: { ws: WorkspaceDto; onSaved: () => Promise<void> | void }) {
  const t = useT();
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

  return (
    <div className={styles.col}>
      <label className={styles.field}>
        <span>{t("boardWs.description")}</span>
        <textarea
          className={styles.desc}
          rows={12}
          placeholder={t("boardWs.descriptionHint")}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </label>
      <p className={styles.note}>{t("boardWs.descriptionFile")}</p>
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
      <div className={styles.row}>
        <button type="button" className={styles.primary} onClick={() => void save()}>
          {t("common.save")}
        </button>
        {saved && <span className={styles.note}>{t("boardWs.saved")}</span>}
        {error && <span className={styles.note}>{error}</span>}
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
  const [selected, setSelected] = useState<string | null>(null);
  const [templates, setTemplates] = useState<FlowTemplateDto[]>([]);
  const [pickedTemplate, setPickedTemplate] = useState<string | null>(null);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [templateName, setTemplateName] = useState("");
  /** The reason the last picked template filled in, so picking another one
   *  replaces it while a reason the human typed stays theirs. */
  const autoReasonRef = useRef<string | null>(null);

  const load = useCallback(async () => {
    const g = await api.getFlow(cwd);
    setVersions(g.versions);
    setDrafts(g.drafts);
    setFallback(g.default);
    setBody(g.latest?.body ?? g.default);
  }, [cwd]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void api.listFlowTemplates().then(setTemplates).catch(() => undefined);
  }, []);

  /** "human" or the session id of the agent that wrote the version. */
  const authorLabel = (author: string) =>
    author === "human" ? t("boardWs.flowAuthorHuman") : t("boardWs.flowAuthorAgent");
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
    setBody(tpl.body);
    setSelected(null);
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
      setPickedTemplate(null);
      setTemplates(await api.listFlowTemplates());
      setMessage(t("boardWs.flowTemplateDeleted"));
    } catch (err) {
      setMessage(String((err as { message?: string })?.message ?? err));
    }
  };

  const patchNode = (id: string, patch: Partial<FlowBody["nodes"][number]>) =>
    setBody((b) => ({ ...b, nodes: b.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) }));
  const removeNode = (id: string) => {
    setBody((b) => ({
      nodes: b.nodes.filter((n) => n.id !== id),
      edges: b.edges.filter((e) => e.from !== id && e.to !== id),
    }));
    setSelected((cur) => (cur === id ? null : cur));
  };
  const addNode = () => {
    let n = body.nodes.length + 1;
    while (body.nodes.some((x) => x.id === `n${n}`)) n++;
    const id = `n${n}`;
    setBody((b) => ({
      ...b,
      nodes: [...b.nodes, { id, title: `Стадия ${n}`, kind: "chat", instructions: "" }],
    }));
    setSelected(id);
  };
  const patchEdge = (from: string, to: string, patch: Partial<FlowBody["edges"][number]>) =>
    setBody((b) => ({
      ...b,
      edges: b.edges.map((e) => (e.from === from && e.to === to ? { ...e, ...patch } : e)),
    }));
  const removeEdge = (from: string, to: string) =>
    setBody((b) => ({ ...b, edges: b.edges.filter((e) => !(e.from === from && e.to === to)) }));
  const addEdge = (from: string) => {
    setBody((b) => {
      const idx = b.nodes.findIndex((n) => n.id === from);
      if (idx < 0) return b;
      // The next node in the list first: pointing a fresh edge at the first
      // node closed a loop at once and the flow lost its start.
      const order = [...b.nodes.slice(idx + 1), ...b.nodes.slice(0, idx)];
      const to = order.find(
        (n) => n.id !== from && !b.edges.some((e) => e.from === from && e.to === n.id),
      )?.id;
      if (!to) return b;
      return { ...b, edges: [...b.edges, { from, to, gate: "auto" }] };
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
    } catch (err) {
      setMessage(String((err as { message?: string })?.message ?? err));
      await load();
    }
  };

  const sel = body.nodes.find((n) => n.id === selected) ?? null;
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
  const picked = templates.find((x) => x.id === pickedTemplate) ?? null;
  const incoming = sel
    ? body.edges
        .filter((e) => e.to === sel.id)
        .map((e) => body.nodes.find((n) => n.id === e.from)?.title || e.from)
    : [];
  const outEdges = sel ? body.edges.filter((e) => e.from === sel.id) : [];

  return (
    <div className={styles.col}>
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
          <summary>{t("boardWs.flowHistory")}</summary>
          <ul className={styles.histList}>
            {[...versions].reverse().map((v) => (
              <li key={v.version}>
                <b>v{v.version}</b> · {authorLabel(v.author)} · {new Date(v.createdAt).toLocaleString()}
                {v.reason ? ` · ${v.reason}` : ""}
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className={styles.tplRow}>
        <select aria-label={t("boardWs.flowTemplate")} value="" onChange={(e) => pickTemplate(e.target.value)}>
          <option value="">{t("boardWs.flowTemplatePick")}</option>
          <optgroup label={t("boardWs.flowTemplateBuiltin")}>
            {templates
              .filter((tpl) => tpl.builtin)
              .map((tpl) => (
                <option key={tpl.id} value={tpl.id} title={tpl.description}>
                  {tpl.name}
                </option>
              ))}
          </optgroup>
          {templates.some((tpl) => !tpl.builtin) && (
            <optgroup label={t("boardWs.flowTemplateUser")}>
              {templates
                .filter((tpl) => !tpl.builtin)
                .map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.name}
                  </option>
                ))}
            </optgroup>
          )}
        </select>
        <button
          type="button"
          className={styles.linkBtn}
          disabled={blocking}
          onClick={() => setSavingTemplate(true)}
        >
          {t("boardWs.flowTemplateSave")}
        </button>
        {picked && !picked.builtin && (
          <button
            type="button"
            className={styles.linkBtn + " " + styles.linkDanger}
            onClick={() => void removeTemplate(picked.id)}
          >
            {t("boardWs.flowTemplateDelete")}
          </button>
        )}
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
      <div className={styles.graph}>
        <aside className={styles.glist}>
          <div className={styles.lh}>
            <span>{t("boardWs.flowNodesTitle")}</span>
            <button type="button" className={styles.linkBtn} onClick={addNode}>
              {t("boardWs.flowAddNodeShort")}
            </button>
          </div>
          {body.nodes.map((n) => (
            <div key={n.id} className={styles.gitem} data-sel={selected === n.id || undefined}>
              <button type="button" className={styles.gitemBtn} onClick={() => setSelected(n.id)}>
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
        <FlowGraph body={body} selected={selected} onSelect={setSelected} />
        <aside className={styles.ginsp}>
          {sel ? (
            <>
              <div className={styles.ih}>{t("boardWs.flowNodeInspector", { title: sel.title || sel.id })}</div>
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
              <label className={styles.field}>
                {t("boardWs.flowAgent")}
                <input
                  value={sel.agent ?? ""}
                  onChange={(e) => patchNode(sel.id, { agent: e.target.value || undefined })}
                />
              </label>
              <label className={styles.field}>
                {t("boardWs.flowModel")}
                <input
                  value={sel.model ?? ""}
                  onChange={(e) => patchNode(sel.id, { model: e.target.value || undefined })}
                />
              </label>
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
              {outEdges.map((e) => (
                <div key={`${e.from}-${e.to}`} className={styles.erow}>
                  <span>→</span>
                  <select value={e.to} onChange={(ev) => patchEdge(e.from, e.to, { to: ev.target.value })}>
                    {body.nodes
                      .filter((n) => n.id !== e.from)
                      .map((n) => (
                        <option key={n.id} value={n.id}>
                          {n.title || n.id}
                        </option>
                      ))}
                  </select>
                  <select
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
              ))}
              {incoming.length > 0 && (
                <p className={styles.note}>{t("boardWs.flowIncoming", { list: incoming.join(" · ") })}</p>
              )}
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
