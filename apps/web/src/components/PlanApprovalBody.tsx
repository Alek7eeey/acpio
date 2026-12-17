import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { createPortal } from "react-dom";
import { MarkdownContent } from "./MarkdownContent";
import { useT } from "../lib/i18n";
import styles from "./PlanApprovalBody.module.css";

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

/** One comment the reader left on the plan: on a line or a selected fragment, or on the whole. */
export type PlanComment = {
  /** The line or fragment the comment points at, as the reader saw it; absent for a general remark. */
  anchor?: string;
  text: string;
};

/** A comment the reader left by clicking a line or selecting a fragment. */
export type PlanNote = {
  id: string;
  /** The clicked line or the selected text — what the suggestion is about. */
  quote: string;
  text: string;
};

/**
 * Comments while the reader is still writing them. Batched here until they
 * decide: nothing reaches the agent while they type — the approval (or the
 * refusal) is the one moment the whole batch goes out.
 */
export type PlanComments = {
  general: string;
  notes: PlanNote[];
};

export const emptyPlanComments = (): PlanComments => ({ general: "", notes: [] });

export function countPlanComments(comments: PlanComments): number {
  return comments.notes.length + (comments.general.trim() ? 1 : 0);
}

function excerpt(text: string, max = 140) {
  const flat = text.replace(/\r?\n/g, " ").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** The comments in the order the reader left them: anchored ones first, then the general remark. */
export function collectPlanComments(comments: PlanComments): PlanComment[] {
  const out: PlanComment[] = [];
  for (const note of comments.notes) {
    const text = note.text.trim();
    if (!text) continue;
    const quote = note.quote.trim();
    out.push({ ...(quote ? { anchor: `«${excerpt(quote)}»` } : {}), text });
  }
  const general = comments.general.trim();
  if (general) out.push({ text: general });
  return out;
}

/** The batch as one block of text — what an approval without a parked tool sends. */
export function formatPlanComments(comments: PlanComment[]): string {
  return comments
    .map((comment) => `- ${comment.anchor ? `${comment.anchor}: ` : ""}${comment.text}`)
    .join("\n");
}

const EMPTY_NOTES: PlanNote[] = [];

/** A quote kept whole (up to a generous cap) so the plan text can be found again for the mark. */
function fullQuote(text: string) {
  return flatText(text).slice(0, 4000);
}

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

/** Blocks a clicked line resolves to inside the rendered plan. */
const LINE_SELECTOR = "p,li,h1,h2,h3,h4,h5,h6,td,th,blockquote,pre";

function flatText(text: string) {
  return text.replace(/\s+/g, " ").trim();
}

/** A line's own words — decorative bits (the step number) stay out of the quote. */
function lineText(node: Element) {
  let out = "";
  const walk = (child: Node) => {
    if (child.nodeType === 3) {
      out += child.nodeValue ?? "";
      return;
    }
    if (child.nodeType !== 1) return;
    const element = child as Element;
    if (element.getAttribute("aria-hidden") === "true") return;
    element.childNodes.forEach(walk);
  };
  node.childNodes.forEach(walk);
  return flatText(out);
}

/** The comment itself, hanging in the text right where the reader left it. */
function InlineNote({
  note,
  number,
  onChange,
  onRemove,
}: {
  note: PlanNote;
  number: number;
  onChange: (text: string) => void;
  onRemove: () => void;
}) {
  const t = useT();
  const [text, setText] = useState(note.text);
  return (
    <span
      className={styles.inlineNote}
      data-plan-note-ui="true"
      onMouseUp={(event) => event.stopPropagation()}
    >
      <span className={styles.inlineNoteNum}>{number}</span>
      <textarea
        className={styles.inlineNoteInput}
        aria-label={t("planPanel.commentPlaceholder")}
        value={text}
        rows={2}
        onChange={(event) => {
          setText(event.target.value);
          onChange(event.target.value);
        }}
      />
      <button
        type="button"
        className={styles.inlineNoteRemove}
        aria-label={t("planPanel.commentRemove")}
        title={t("planPanel.commentRemove")}
        onClick={onRemove}
      >
        ×
      </button>
    </span>
  );
}

type NoteEntry = { note: PlanNote; number: number };

function TodoList({
  todos,
  notes,
  onEditNote,
  onRemoveNote,
}: {
  todos: PlanTodo[];
  notes?: Map<string, NoteEntry[]>;
  onEditNote: (id: string, text: string) => void;
  onRemoveNote: (id: string) => void;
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
                    className={styles.noteBadge}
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
  const [draft, setDraft] = useState<{
    quote: string;
    text: string;
    x: number;
    y: number;
  } | null>(null);
  const canComment = Boolean(comments && onComments);

  useEffect(() => {
    if (!draft) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDraft(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [draft]);

  const title = String(payload.name ?? "").trim() || fallbackTitle;
  const problem = String(payload.problem ?? "").trim();
  const overview = String(payload.overview ?? "").trim();
  const plan = String(payload.plan ?? "").trim();
  const todos = Array.isArray(payload.todos) ? payload.todos : [];
  const phases = Array.isArray(payload.phases) ? payload.phases : [];
  const done = todos.filter((todo) =>
    /^(completed|complete)$/i.test(String(todo.status ?? "")),
  ).length;
  const notes = useMemo(() => comments?.notes ?? EMPTY_NOTES, [comments?.notes]);
  // The highlighted text and its number change only when notes are added,
  // removed or re-quoted — editing a note's words must not repaint the plan.
  const notesKey = notes.map((note) => `${note.id}:${flatText(note.quote)}`).join("\u0001");
  // Every comment is tied to its line/fragment: the text highlights the quote,
  // carries a number badge and the comment itself hangs right there.
  const annotations = useMemo(
    () =>
      notes.map((note, index) => ({
        id: note.id,
        text: flatText(note.quote),
        label: String(index + 1),
      })),
    [notesKey],
  );
  const annotationList = annotations.length ? annotations : undefined;
  const commentsRef = useRef(comments);
  commentsRef.current = comments;
  const notesRef = useRef(notes);
  notesRef.current = notes;
  const editNote = useCallback(
    (noteId: string, text: string) => {
      const current = commentsRef.current;
      if (!current || !onComments) return;
      onComments({
        ...current,
        notes: current.notes.map((note) => (note.id === noteId ? { ...note, text } : note)),
      });
    },
    [onComments],
  );
  const removeNote = useCallback(
    (noteId: string) => {
      const current = commentsRef.current;
      if (!current || !onComments) return;
      onComments({ ...current, notes: current.notes.filter((note) => note.id !== noteId) });
    },
    [onComments],
  );
  const renderAnnotation = useCallback(
    (id: string) => {
      const list = notesRef.current;
      const index = list.findIndex((note) => note.id === id);
      if (index < 0) return null;
      return (
        <InlineNote
          key={id}
          note={list[index]!}
          number={index + 1}
          onChange={(text) => editNote(id, text)}
          onRemove={() => removeNote(id)}
        />
      );
    },
    [editNote, removeNote],
  );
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

  /** A click on a line (nothing selected) or a text selection inside the plan
   *  opens the little composer right there; the comment stays a draft until
   *  the reader approves the plan. */
  const onSurfaceMouseUp = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!comments || !onComments) return;
    const surface = surfaceRef.current;
    if (!surface) return;
    const target = event.target as Element | null;
    // Clicks inside a hanging comment edit it, they do not open a new one.
    if (target?.closest?.("[data-plan-note-ui]")) return;
    const selection = typeof window.getSelection === "function" ? window.getSelection() : null;
    const selected = selection && !selection.isCollapsed ? selection.toString() : "";
    if (selected && selection?.anchorNode && surface.contains(selection.anchorNode)) {
      const quote = fullQuote(selected);
      if (quote) {
        setDraft({ quote, text: "", x: event.clientX, y: event.clientY });
        return;
      }
    }
    const line = target?.closest?.(LINE_SELECTOR) ?? null;
    if (!line || !surface.contains(line)) return;
    const quote = fullQuote(lineText(line));
    if (!quote) return;
    setDraft({ quote, text: "", x: event.clientX, y: event.clientY });
  };

  const closeDraft = () => {
    setDraft(null);
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      /* ignore */
    }
  };

  const saveDraft = () => {
    if (!draft || !comments || !onComments) return;
    const text = draft.text.trim();
    if (!text) return;
    const note: PlanNote = {
      id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      quote: draft.quote,
      text,
    };
    onComments({ ...comments, notes: [...comments.notes, note] });
    closeDraft();
  };

  const viewportWidth = typeof window === "undefined" ? 1024 : window.innerWidth;
  const viewportHeight = typeof window === "undefined" ? 768 : window.innerHeight;
  const composerStyle = draft
    ? {
        left: Math.max(8, Math.min(draft.x, viewportWidth - 308)),
        top: Math.max(8, Math.min(draft.y + 12, viewportHeight - 178)),
      }
    : undefined;

  const body = (
    <div className={styles.planBody}>
      <header className={styles.planHead}>
        <span className={styles.planEyebrow}>{t("question.plan")}</span>
        <h2 className={styles.planTitle}>{title}</h2>
      </header>
      <div
        ref={surfaceRef}
        className={styles.surface}
        data-commenting={canComment ? "true" : undefined}
        onMouseUp={canComment ? onSurfaceMouseUp : undefined}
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
              />
            </section>
          );
        })}
      </div>
      {draft && comments && onComments
        ? createPortal(
            <div
              className={styles.composer}
              role="dialog"
              aria-label={t("planPanel.commentTitle")}
              style={composerStyle}
              onMouseUp={(event) => event.stopPropagation()}
            >
              <div className={styles.composerQuote} title={draft.quote}>
                «{draft.quote}»
              </div>
              <textarea
                className={styles.composerInput}
                aria-label={t("planPanel.commentPlaceholder")}
                placeholder={t("planPanel.commentPlaceholder")}
                value={draft.text}
                rows={2}
                autoFocus
                onChange={(event) => setDraft({ ...draft, text: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    saveDraft();
                  }
                }}
              />
              <div className={styles.composerActions}>
                <button type="button" className={styles.composerCancel} onClick={closeDraft}>
                  {t("common.cancel")}
                </button>
                <button
                  type="button"
                  className={styles.composerSave}
                  disabled={!draft.text.trim()}
                  onClick={saveDraft}
                >
                  {t("planPanel.commentAdd")}
                </button>
              </div>
            </div>,
            document.body,
          )
        : null}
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
