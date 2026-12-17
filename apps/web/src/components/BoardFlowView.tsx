import { useCallback, useEffect, useState } from "react";
import type { FlowDraftDto, FlowVersionDto, SessionDto, WorkspaceDto } from "@acpio/shared";
import { api } from "../lib/api";
import { useT } from "../lib/i18n";
import styles from "./BoardFlowView.module.css";

type FlowState = { latest: FlowVersionDto | null; drafts: FlowDraftDto[] };

/**
 * The flow view of a board: the same cards, grouped by the stage their task
 * stands on rather than by the chat's life. One column per node of the
 * workspace flow, the edges with their gates under the node, and the
 * orchestrator's drafts waiting for a person to accept or reject them.
 */
export function BoardFlowView({
  cwds,
  workspaces,
  tasks,
  onOpenTask,
  onChanged,
}: {
  cwds: string[];
  workspaces: WorkspaceDto[];
  tasks: SessionDto[];
  onOpenTask: (task: SessionDto) => void;
  onChanged: () => void;
}) {
  const t = useT();
  const [flows, setFlows] = useState<Record<string, FlowState>>({});

  const load = useCallback(async (cwd: string) => {
    try {
      const g = await api.getFlow(cwd);
      setFlows((prev) => ({ ...prev, [cwd]: { latest: g.latest, drafts: g.drafts } }));
    } catch {
      /* a folder without a flow keeps its cards out of this view */
    }
  }, []);

  useEffect(() => {
    for (const cwd of cwds) {
      if (workspaces.some((w) => sameCwd(w.cwd, cwd))) void load(cwd);
    }
  }, [cwds, workspaces, load]);

  const wsCwds = cwds.filter((cwd) => workspaces.some((w) => sameCwd(w.cwd, cwd)));

  if (wsCwds.length === 0) {
    return <p className={styles.note}>{t("boardWs.workspace")}: {t("boardWs.flowAddNode")}</p>;
  }

  const accept = async (id: string, cwd: string) => {
    try {
      await api.acceptFlowDraft(id);
    } catch {
      /* a stale draft — the reload shows its new status */
    }
    await load(cwd);
    onChanged();
  };
  const reject = async (id: string, cwd: string) => {
    await api.rejectFlowDraft(id).catch(() => undefined);
    await load(cwd);
  };

  return (
    <div className={styles.root}>
      {wsCwds.map((cwd) => {
        const flow = flows[cwd]?.latest ?? null;
        const drafts = (flows[cwd]?.drafts ?? []).filter((d) => d.status === "draft");
        const folderTasks = tasks.filter((task) => sameCwd(task.cwd, cwd));
        const nodes = flow?.body.nodes ?? [];
        const stageIds = new Set(nodes.map((n) => n.id));
        const loose = folderTasks.filter((task) => !task.stage || !stageIds.has(task.stage.id));
        return (
          <section key={cwd} className={styles.folder}>
            <header className={styles.folderHead}>
              <span className={styles.folderName}>{cwd.split(/[\\/]/).filter(Boolean).pop()}</span>
              <span className={styles.version}>{t("boardWs.flowVersion", { n: flow?.version ?? 0 })}</span>
            </header>
            {drafts.length > 0 && (
              <div className={styles.drafts}>
                {drafts.map((d) => (
                  <div key={d.id} className={styles.draft}>
                    <span className={styles.draftText}>
                      {t("boardWs.flowDrafts")}: {d.reason || d.author.slice(0, 8)} (v{d.baseVersion})
                    </span>
                    <button type="button" className={styles.draftBtn} onClick={() => void accept(d.id, cwd)}>
                      {t("boardWs.flowAccept")}
                    </button>
                    <button type="button" className={styles.draftBtn} onClick={() => void reject(d.id, cwd)}>
                      {t("boardWs.flowReject")}
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className={styles.stages}>
              {nodes.map((node) => {
                const edges = (flow?.body.edges ?? []).filter((e) => e.from === node.id);
                const cards = folderTasks.filter((task) => task.stage?.id === node.id);
                return (
                  <div key={node.id} className={styles.stage}>
                    <div className={styles.stageHead}>
                      <span className={styles.stageTitle}>{node.title}</span>
                      <span className={styles.kind}>{node.kind === "decision" ? t("boardWs.flowKindDecision") : t("boardWs.flowKindChat")}</span>
                    </div>
                    {edges.length > 0 && (
                      <div className={styles.edges}>
                        {edges.map((e) => {
                          const to = nodes.find((n) => n.id === e.to);
                          return (
                            <span key={`${e.from}-${e.to}`} className={styles.edge} data-gate={e.gate}>
                              → {to?.title ?? e.to}
                              {e.gate === "human" ? " · 👤" : ""}
                            </span>
                          );
                        })}
                      </div>
                    )}
                    <div className={styles.cards}>
                      {cards.map((task) => (
                        <button
                          key={task.id}
                          type="button"
                          className={styles.card}
                          data-lead={task.leadSessionId && task.leadSessionId !== task.id ? "1" : undefined}
                          onClick={() => onOpenTask(task)}
                        >
                          <span className={styles.cardTitle}>{task.title}</span>
                          <span className={styles.cardMeta}>{task.status}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
              {loose.length > 0 && (
                <div className={styles.stage}>
                  <div className={styles.stageHead}>
                    <span className={styles.stageTitle}>{t("boardWs.taskStage")} —</span>
                  </div>
                  <div className={styles.cards}>
                    {loose.map((task) => (
                      <button key={task.id} type="button" className={styles.card} onClick={() => onOpenTask(task)}>
                        <span className={styles.cardTitle}>{task.title}</span>
                        <span className={styles.cardMeta}>{task.status}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function sameCwd(a: string, b: string): boolean {
  return a.replace(/[\\/]+$/, "").toLowerCase() === b.replace(/[\\/]+$/, "").toLowerCase();
}
