import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { FlowBody, FlowDraftDto, FlowVersionDto, WorkspaceDto } from "@acpio/shared";
import { api } from "../lib/api";
import { useT } from "../lib/i18n";
import styles from "./WorkspaceModal.module.css";

type Tab = "general" | "repos" | "resources" | "envs" | "flow";

const DRAFT_STATUS_KEY: Record<string, string> = {
  draft: "boardWs.flowDraft",
  accepted: "boardWs.flowAccepted",
  rejected: "boardWs.flowRejected",
  stale: "boardWs.flowStale",
};

/**
 * The workspace of a board folder: its orchestrator switches and limits, the
 * repos tasks are cloned from, the resources the server hands out, the env
 * pool, and the flow (versions, an editor, the orchestrator's drafts). A folder
 * that is not a workspace yet is offered to become one.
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
    <div className={styles.overlay} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={styles.modal} role="dialog" aria-label={cwd}>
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
              {(["general", "repos", "resources", "envs", "flow"] as Tab[]).map((id) => (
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
              {tab === "repos" && <ReposTab ws={ws} onChanged={reload} />}
              {tab === "resources" && <ResourcesTab ws={ws} onChanged={reload} />}
              {tab === "envs" && <EnvsTab ws={ws} onChanged={reload} />}
              {tab === "flow" && <FlowTab cwd={cwd} />}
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
  const [canCreate, setCanCreate] = useState(ws.canCreateTasks);
  const [maxTasks, setMaxTasks] = useState(ws.maxActiveTasks == null ? "" : String(ws.maxActiveTasks));
  const [maxChats, setMaxChats] = useState(ws.maxChildChats == null ? "" : String(ws.maxChildChats));
  const [saved, setSaved] = useState(false);

  const save = async () => {
    const num = (v: string) => (v.trim() ? Math.max(1, Number(v) || 1) : null);
    await api.updateWorkspace(ws.cwd, {
      canCreateTasks: canCreate,
      maxActiveTasks: num(maxTasks),
      maxChildChats: num(maxChats),
    });
    setSaved(true);
    await onSaved();
  };

  return (
    <div className={styles.col}>
      <label className={styles.check}>
        <input type="checkbox" checked={canCreate} onChange={(e) => setCanCreate(e.target.checked)} />
        {t("boardWs.canCreateTasks")}
      </label>
      <label className={styles.field}>
        <span>{t("boardWs.maxActiveTasks")}</span>
        <input value={maxTasks} inputMode="numeric" onChange={(e) => setMaxTasks(e.target.value)} />
      </label>
      <label className={styles.field}>
        <span>{t("boardWs.maxChildChats")}</span>
        <input value={maxChats} inputMode="numeric" onChange={(e) => setMaxChats(e.target.value)} />
      </label>
      <div className={styles.row}>
        <button type="button" className={styles.primary} onClick={() => void save()}>
          {t("common.save")}
        </button>
        {saved && <span className={styles.note}>{t("boardWs.saved")}</span>}
      </div>
    </div>
  );
}

function ReposTab({ ws, onChanged }: { ws: WorkspaceDto; onChanged: () => Promise<void> | void }) {
  const t = useT();
  const [path, setPath] = useState("");
  const [name, setName] = useState("");
  const [branch, setBranch] = useState("");
  const [role, setRole] = useState("");

  const add = async () => {
    if (!path.trim()) return;
    await api.addWorkspaceRepo(ws.cwd, { path: path.trim(), name: name.trim() || undefined, branch, role });
    setPath("");
    setName("");
    setBranch("");
    setRole("");
    await onChanged();
  };

  return (
    <div className={styles.col}>
      {ws.repos.length === 0 && <p className={styles.note}>{t("boardWs.repoPath")}</p>}
      {ws.repos.map((r) => (
        <div key={r.id} className={styles.item}>
          <span className={styles.itemMain}>
            {r.name} · <code className={styles.code}>{r.path}</code>
            {r.branch ? ` · ${r.branch}` : ""}
            {r.role ? ` · ${r.role}` : ""}
          </span>
          <button
            type="button"
            className={styles.linkBtn}
            onClick={() => void api.deleteWorkspaceRepo(r.id).then(onChanged)}
          >
            {t("common.delete")}
          </button>
        </div>
      ))}
      <div className={styles.formGrid}>
        <input
          placeholder={t("boardWs.repoPath")}
          value={path}
          onChange={(e) => setPath(e.target.value)}
        />
        <input placeholder={t("boardWs.repoName")} value={name} onChange={(e) => setName(e.target.value)} />
        <input placeholder={t("boardWs.repoBranch")} value={branch} onChange={(e) => setBranch(e.target.value)} />
        <input placeholder={t("boardWs.repoRole")} value={role} onChange={(e) => setRole(e.target.value)} />
      </div>
      <div className={styles.row}>
        <button type="button" className={styles.primary} onClick={() => void add()}>
          {t("common.add")}
        </button>
      </div>
    </div>
  );
}

function ResourcesTab({ ws, onChanged }: { ws: WorkspaceDto; onChanged: () => Promise<void> | void }) {
  const t = useT();
  const [kind, setKind] = useState("");
  const [template, setTemplate] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [perTask, setPerTask] = useState("1");

  const add = async () => {
    if (!kind.trim()) return;
    const isPort = from.trim() !== "" && to.trim() !== "";
    await api.addWorkspaceResource(ws.cwd, {
      kind: kind.trim(),
      template: isPort ? undefined : template.trim() || undefined,
      rangeFrom: isPort ? Number(from) : null,
      rangeTo: isPort ? Number(to) : null,
      perTask: Math.max(1, Number(perTask) || 1),
    });
    setKind("");
    setTemplate("");
    setFrom("");
    setTo("");
    setPerTask("1");
    await onChanged();
  };

  return (
    <div className={styles.col}>
      {ws.resources.map((r) => (
        <div key={r.id} className={styles.item}>
          <span className={styles.itemMain}>
            <b>{r.kind}</b> · {r.rangeFrom != null ? `${r.rangeFrom}–${r.rangeTo}` : r.template || "—"} · ×
            {r.perTask}
          </span>
          <button
            type="button"
            className={styles.linkBtn}
            onClick={() => void api.deleteWorkspaceResource(r.id).then(onChanged)}
          >
            {t("common.delete")}
          </button>
        </div>
      ))}
      <div className={styles.formGrid}>
        <input placeholder={t("boardWs.resourceKind")} value={kind} onChange={(e) => setKind(e.target.value)} />
        <input placeholder={t("boardWs.resourceRange")} value={from} onChange={(e) => setFrom(e.target.value)} />
        <input placeholder="—" value={to} onChange={(e) => setTo(e.target.value)} />
        <input
          placeholder={t("boardWs.resourceTemplate")}
          value={template}
          onChange={(e) => setTemplate(e.target.value)}
        />
        <input
          placeholder={t("boardWs.perTask")}
          value={perTask}
          inputMode="numeric"
          onChange={(e) => setPerTask(e.target.value)}
        />
      </div>
      <div className={styles.row}>
        <button type="button" className={styles.primary} onClick={() => void add()}>
          {t("common.add")}
        </button>
      </div>
    </div>
  );
}

function EnvsTab({ ws, onChanged }: { ws: WorkspaceDto; onChanged: () => Promise<void> | void }) {
  const t = useT();
  if (ws.envs.length === 0) return <p className={styles.note}>{t("boardWs.noEnv")}</p>;
  return (
    <div className={styles.col}>
      {ws.envs.map((env) => (
        <div key={env.id} className={styles.item}>
          <span className={styles.itemMain}>
            <code className={styles.code}>{env.path}</code> · {env.state} ·{" "}
            {env.taskId ? t("boardWs.envHeldBy", { task: env.taskId.slice(0, 8) }) : t("boardWs.envFree")}
          </span>
          {env.taskId && (
            <button
              type="button"
              className={styles.linkBtn}
              onClick={() => void api.releaseWorkspaceEnv(env.id, "used").then(onChanged)}
            >
              {t("boardWs.envRelease")}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

function FlowTab({ cwd }: { cwd: string }) {
  const t = useT();
  const [versions, setVersions] = useState<FlowVersionDto[]>([]);
  const [drafts, setDrafts] = useState<FlowDraftDto[]>([]);
  const [body, setBody] = useState<FlowBody>({ nodes: [], edges: [] });
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    const g = await api.getFlow(cwd);
    setVersions(g.versions);
    setDrafts(g.drafts);
    setBody(g.latest?.body ?? g.default);
  }, [cwd]);

  useEffect(() => {
    void load();
  }, [load]);

  const patchNode = (i: number, patch: Partial<FlowBody["nodes"][number]>) =>
    setBody((b) => ({ ...b, nodes: b.nodes.map((n, idx) => (idx === i ? { ...n, ...patch } : n)) }));
  const removeNode = (i: number) =>
    setBody((b) => {
      const id = b.nodes[i]?.id;
      return {
        nodes: b.nodes.filter((_, idx) => idx !== i),
        edges: b.edges.filter((e) => e.from !== id && e.to !== id),
      };
    });
  const addNode = () =>
    setBody((b) => {
      let n = b.nodes.length + 1;
      while (b.nodes.some((x) => x.id === `n${n}`)) n++;
      return { ...b, nodes: [...b.nodes, { id: `n${n}`, title: `Стадия ${n}`, kind: "chat", instructions: "" }] };
    });
  const patchEdge = (i: number, patch: Partial<FlowBody["edges"][number]>) =>
    setBody((b) => ({ ...b, edges: b.edges.map((e, idx) => (idx === i ? { ...e, ...patch } : e)) }));
  const removeEdge = (i: number) =>
    setBody((b) => ({ ...b, edges: b.edges.filter((_, idx) => idx !== i) }));
  const addEdge = () =>
    setBody((b) => {
      const from = b.nodes[0]?.id ?? "";
      const to = b.nodes[1]?.id ?? b.nodes[0]?.id ?? "";
      return { ...b, edges: [...b.edges, { from, to, gate: "auto" }] };
    });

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

  return (
    <div className={styles.col}>
      <p className={styles.note}>
        {t("boardWs.flowVersion", { n: versions[versions.length - 1]?.version ?? 0 })}
      </p>
      {drafts.filter((d) => d.status === "draft").length > 0 && (
        <div className={styles.col}>
          <b>{t("boardWs.flowDrafts")}</b>
          {drafts.map((d) => (
            <div key={d.id} className={styles.item}>
              <span className={styles.itemMain}>
                v{d.baseVersion} → {d.reason || d.author} · {t(DRAFT_STATUS_KEY[d.status] ?? "boardWs.flowDraft")}
              </span>
              {d.status === "draft" && (
                <>
                  <button type="button" className={styles.linkBtn} onClick={() => void accept(d.id)}>
                    {t("boardWs.flowAccept")}
                  </button>
                  <button
                    type="button"
                    className={styles.linkBtn}
                    onClick={() => void api.rejectFlowDraft(d.id).then(load)}
                  >
                    {t("boardWs.flowReject")}
                  </button>
                </>
              )}
            </div>
          ))}
        </div>
      )}
      <b>{t("boardWs.flowNode")}</b>
      {body.nodes.map((n, i) => (
        <div key={i} className={styles.nodeRow}>
          <input className={styles.small} value={n.id} onChange={(e) => patchNode(i, { id: e.target.value })} />
          <input value={n.title} onChange={(e) => patchNode(i, { title: e.target.value })} />
          <select value={n.kind} onChange={(e) => patchNode(i, { kind: e.target.value as "chat" | "decision" })}>
            <option value="chat">{t("boardWs.flowKindChat")}</option>
            <option value="decision">{t("boardWs.flowKindDecision")}</option>
          </select>
          <input
            className={styles.wide}
            placeholder={t("boardWs.flowInstructions")}
            value={n.instructions}
            onChange={(e) => patchNode(i, { instructions: e.target.value })}
          />
          <button type="button" className={styles.linkBtn} onClick={() => removeNode(i)} title={t("common.delete")}>
            ×
          </button>
        </div>
      ))}
      <div className={styles.row}>
        <button type="button" className={styles.linkBtn} onClick={addNode}>
          + {t("boardWs.flowAddNode")}
        </button>
      </div>
      <b>{t("boardWs.flowEdge")}</b>
      {body.edges.map((e, i) => (
        <div key={i} className={styles.nodeRow}>
          <select value={e.from} onChange={(ev) => patchEdge(i, { from: ev.target.value })}>
            {body.nodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.id}
              </option>
            ))}
          </select>
          <span>→</span>
          <select value={e.to} onChange={(ev) => patchEdge(i, { to: ev.target.value })}>
            {body.nodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.id}
              </option>
            ))}
          </select>
          <select value={e.gate} onChange={(ev) => patchEdge(i, { gate: ev.target.value as "auto" | "human" })}>
            <option value="auto">{t("boardWs.flowGateAuto")}</option>
            <option value="human">{t("boardWs.flowGateHuman")}</option>
          </select>
          <button type="button" className={styles.linkBtn} onClick={() => removeEdge(i)} title={t("common.delete")}>
            ×
          </button>
        </div>
      ))}
      <div className={styles.row}>
        <button type="button" className={styles.linkBtn} onClick={addEdge}>
          + {t("boardWs.flowAddEdge")}
        </button>
      </div>
      <div className={styles.row}>
        <input
          className={styles.wide}
          placeholder={t("boardWs.flowReason")}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <button type="button" className={styles.primary} onClick={() => void save()}>
          {t("boardWs.flowSave")}
        </button>
      </div>
      {message && <p className={styles.note}>{message}</p>}
    </div>
  );
}
