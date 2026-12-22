import { useMemo, useRef } from "react";
import { MarkdownContent } from "./MarkdownContent";
import {
  InlineNote,
  useMarkdownComments,
  type PlanComments,
  type PlanNote,
} from "./MarkdownComments";
import { useT } from "../lib/i18n";
import noteStyles from "./MarkdownComments.module.css";
import styles from "./PlanApprovalBody.module.css";

export {
  emptyPlanComments,
  countPlanComments,
  collectPlanComments,
  formatPlanComments,
  type PlanComment,
  type PlanNote,
  type PlanComments,
} from "./MarkdownComments";

export type PlanTodo = {
  id?: string;
  content?: string;
  status?: string;
};

export type PlanPhase = {
  name?: string;
  todos?: PlanTodo[];
};

export type PlanPayload = {
  name?: string;
  /** What is wrong — drawn above the solution, the way the plan file states it. */
  problem?: string;
  /** The solution in one or two lines: what changes and why exactly that way. */
  overview?: string;
  plan?: string;
  todos?: PlanTodo[];
  phases?: PlanPhase[];
  isProject?: boolean;
  /**
   * The built-in agent's plan is a file (`.acpio/plan.md`): `path` is where the
   * reader finds it, `stage` says whether it is still a draft or already being
   * implemented, `pacing` how the reader wants the steps done.
   */
  path?: string;
  stage?: string;
  pacing?: string;
};

function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M5 12.5l5 5L19 7.5"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function flatText(text: string) {
  return text.replace(/\s+/g, " ").trim();
}

type NoteEntry = { note: PlanNote; number: number };

function TodoList({
  todos,
  notes,
  onEditNote,
  onRemoveNote,
  onHighlightNote,
}: {
  todos: PlanTodo[];
  notes?: Map<string, NoteEntry[]>;
  onEditNote: (id: string, text: string) => void;
  onRemoveNote: (id: string) => void;
  onHighlightNote?: (noteId: string | null) => void;
}) {
  if (!todos.length) return null;
  return (
    <ol className={styles.todoList}>
      {todos.map((todo, i) => {
        const label = String(todo.content ?? todo.id ?? "").trim();
        if (!label) return null;
        const key = todo.id ?? `${label}-${i}`;
        const status = String(todo.status ?? "pending").toLowerCase();
        const done = status === "completed" || status === "complete";
        const marks = notes?.get(flatText(label));
        return (
          <li
            key={key}
            className={`${styles.todoItem}${marks?.length ? ` ${styles.todoMarked}` : ""}`}
            data-status={status}
            data-plan-note={marks?.length ? marks.map((entry) => entry.number).join(" ") : undefined}
            data-plan-note-ids={marks?.length ? marks.map((entry) => entry.note.id).join(" ") : undefined}
          >
            <span className={styles.todoMark} aria-hidden>
              {done ? <CheckIcon /> : i + 1}
            </span>
            <span className={styles.todoText}>
              <span className={styles.todoLabel}>
                {label}
                {marks?.map((entry) => (
                  <sup
                    key={entry.note.id}
                    className={noteStyles.noteBadge}
                    data-plan-note-badge={String(entry.number)}
                  >
                    {entry.number}
                  </sup>
                ))}
              </span>
              {marks?.map((entry) => (
                <InlineNote
                  key={entry.note.id}
                  note={entry.note}
                  number={entry.number}
                  onChange={(text) => onEditNote(entry.note.id, text)}
                  onRemove={() => onRemoveNote(entry.note.id)}
                  onHighlight={(on) => onHighlightNote?.(on ? entry.note.id : null)}
                />
              ))}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function PlanApprovalBody({
  payload,
  fallbackTitle,
  scrollable = true,
  comments,
  onComments,
}: {
  payload: PlanPayload;
  fallbackTitle: string;
  /** Cap height of plan markdown (modals). Side panel scrolls as a whole. */
  scrollable?: boolean;
  /** The reader's pending comments — the panel passes them while the plan is approvable. */
  comments?: PlanComments;
  onComments?: (next: PlanComments) => void;
}) {
  const t = useT();
  const surfaceRef = useRef<HTMLDivElement>(null);
  const {
    canComment,
    notes,
    notesKey,
    annotations: annotationList,
    renderAnnotation,
    highlightNote,
    onMouseUp,
    editNote,
    removeNote,
    composer,
  } = useMarkdownComments({ surfaceRef, comments, onComments });

  const title = String(payload.name ?? "").trim() || fallbackTitle;
  const problem = String(payload.problem ?? "").trim();
  const overview = String(payload.overview ?? "").trim();
  const plan = String(payload.plan ?? "").trim();
  const todos = Array.isArray(payload.todos) ? payload.todos : [];
  const phases = Array.isArray(payload.phases) ? payload.phases : [];
  const done = todos.filter((todo) =>
    /^(completed|complete)$/i.test(String(todo.status ?? "")),
  ).length;
  const stepNotes = useMemo(() => {
    const map = new Map<string, NoteEntry[]>();
    notes.forEach((note, index) => {
      const key = flatText(note.quote);
      const entry = { note, number: index + 1 };
      const list = map.get(key);
      if (list) list.push(entry);
      else map.set(key, [entry]);
    });
    return map;
  }, [notesKey]);

  const body = (
    <div className={styles.planBody}>
      <header className={styles.planHead}>
        <span className={styles.planEyebrow}>{t("question.plan")}</span>
        <h2 className={styles.planTitle}>{title}</h2>
      </header>
      <div
        ref={surfaceRef}
        className={`${styles.surface} ${noteStyles.surface}`}
        data-commenting={canComment ? "true" : undefined}
        onMouseUp={onMouseUp}
      >
        {problem ? (
          <section className={styles.section}>
            <div className={`${styles.sectionLabel} ${styles.problemLabel}`}>
              {t("question.planProblem")}
            </div>
            {/* The same body the steps are drawn in: what is broken is what the
                reader approves, not a caption to it. */}
            <MarkdownContent
              text={problem}
              fitWidth
              annotations={annotationList}
              renderAnnotation={renderAnnotation}
            />
          </section>
        ) : null}
        {overview ? (
          <section className={styles.section}>
            {problem ? (
              <div className={`${styles.sectionLabel} ${styles.solutionLabel}`}>
                {t("question.planSolution")}
              </div>
            ) : null}
            <MarkdownContent
              text={overview}
              fitWidth
              annotations={annotationList}
              renderAnnotation={renderAnnotation}
            />
          </section>
        ) : null}
        {todos.length > 0 ? (
          <section className={styles.section}>
            <div className={styles.stepsHead}>
              <span className={styles.sectionLabel}>{t("question.todos")}</span>
              <span className={styles.stepsCount}>
                {done}/{todos.length}
              </span>
            </div>
            <div className={styles.stepsBar} aria-hidden>
              <span
                style={{ width: `${todos.length ? Math.round((done / todos.length) * 100) : 0}%` }}
              />
            </div>
            <TodoList
              todos={todos}
              notes={stepNotes}
              onEditNote={editNote}
              onRemoveNote={removeNote}
              onHighlightNote={highlightNote}
            />
          </section>
        ) : null}
        {plan ? (
          <section className={`${styles.section} ${styles.planDoc}`}>
            <div className={styles.sectionLabel}>{t("question.plan")}</div>
            <MarkdownContent
              text={plan}
              fitWidth
              annotations={annotationList}
              renderAnnotation={renderAnnotation}
            />
          </section>
        ) : null}
        {phases.map((phase, i) => {
          const phaseTodos = Array.isArray(phase.todos) ? phase.todos : [];
          const phaseName = String(phase.name ?? "").trim() || `Phase ${i + 1}`;
          if (!phaseTodos.length) return null;
          return (
            <section key={`${phaseName}-${i}`} className={styles.section}>
              <div className={styles.sectionLabel}>{phaseName}</div>
              <TodoList
                todos={phaseTodos}
                notes={stepNotes}
                onEditNote={editNote}
                onRemoveNote={removeNote}
                onHighlightNote={highlightNote}
              />
            </section>
          );
        })}
      </div>
      {composer}
    </div>
  );
  return scrollable ? <div className={styles.scroll}>{body}</div> : body;
}

export function isPlanPayload(
  payload: Record<string, unknown>,
): payload is PlanPayload & Record<string, unknown> {
  const plan = typeof payload.plan === "string" && payload.plan.trim().length > 0;
  const name = typeof payload.name === "string" && payload.name.trim().length > 0;
  const todos = Array.isArray(payload.todos) && payload.todos.length > 0;
  const phases = Array.isArray(payload.phases) && payload.phases.length > 0;
  const entries = Array.isArray(payload.entries) && payload.entries.length > 0;
  return plan || todos || phases || entries || (name && typeof payload.overview === "string");
}

/** Coerce ACP plan updates (entries[]) into the create_plan-shaped payload. */
export function coercePlanPayload(raw: Record<string, unknown>): PlanPayload | null {
  if (!isPlanPayload(raw)) return null;
  const name = String(raw.name ?? raw.title ?? "").trim();
  const problem = String(raw.problem ?? "").trim();
  const overview = String(raw.overview ?? "").trim();
  const plan = String(raw.plan ?? raw.content ?? "").trim();
  let todos: PlanTodo[] = Array.isArray(raw.todos) ? (raw.todos as PlanTodo[]) : [];
  if (!todos.length && Array.isArray(raw.entries)) {
    todos = raw.entries.map((item, i) => {
      const row = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
      return {
        id: String(row.id ?? `entry-${i}`),
        content: String(row.content ?? row.title ?? "").trim(),
        status: String(row.status ?? "pending"),
      };
    });
  }
  todos = todos.filter((t) => String(t.content ?? t.id ?? "").trim());
  const phases = Array.isArray(raw.phases) ? (raw.phases as PlanPhase[]) : undefined;
  if (!plan && !todos.length && !phases?.length && !name) return null;
  const path = String(raw.path ?? "").trim();
  const stage = String(raw.stage ?? "").trim();
  const pacing = String(raw.pacing ?? "").trim();
  return {
    name: name || undefined,
    problem: problem || undefined,
    overview: overview || undefined,
    plan: plan || undefined,
    todos: todos.length ? todos : undefined,
    phases,
    isProject: Boolean(raw.isProject),
    path: path || undefined,
    stage: stage || undefined,
    pacing: pacing || undefined,
  };
}
