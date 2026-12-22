/**
 * The inline comment layer shared by the plan panel and a report opened from a
 * task card: clicking a line (or selecting a fragment) opens the little
 * composer right there, the note hangs in the text as a numbered comment, and
 * the caller keeps the notes until the approval (or the rework) sends them as
 * one batch.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { MarkdownContent, type MarkdownAnnotation } from "./MarkdownContent";
import { useT } from "../lib/i18n";
import styles from "./MarkdownComments.module.css";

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

/** A quote kept whole (up to a generous cap) so the text can be found again for the mark. */
function fullQuote(text: string) {
  return flatText(text).slice(0, 4000);
}

function flatText(text: string) {
  return text.replace(/\s+/g, " ").trim();
}

/** Blocks a clicked line resolves to inside the rendered Markdown. */
const LINE_SELECTOR = "p,li,h1,h2,h3,h4,h5,h6,td,th,blockquote,pre";

/** Formatting bits added by the review layer — never part of a quote. */
const QUOTE_SKIP_SELECTOR =
  "[data-plan-note-ui], [data-plan-note-badge], [data-plan-note-body]";
const QUOTE_BLOCKS = new Set([
  "P",
  "LI",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "TD",
  "TH",
  "BLOCKQUOTE",
  "DIV",
  "UL",
  "OL",
  "TABLE",
  "TR",
  "THEAD",
  "TBODY",
]);

/** A line's or selection's own words — badges, note cards and the step number stay out. */
function quoteText(node: Node) {
  let out = "";
  const walk = (child: Node) => {
    if (child.nodeType === 3) {
      out += child.nodeValue ?? "";
      return;
    }
    if (child.nodeType !== 1) {
      child.childNodes.forEach(walk);
      return;
    }
    const element = child as Element;
    if (element.getAttribute("aria-hidden") === "true") return;
    if (element.matches(QUOTE_SKIP_SELECTOR)) return;
    const block = QUOTE_BLOCKS.has(element.tagName);
    if (block) out += " ";
    element.childNodes.forEach(walk);
    if (block) out += " ";
  };
  node.childNodes.forEach(walk);
  return flatText(out);
}

function selectionQuote(selection: Selection) {
  if (!selection.rangeCount) return flatText(selection.toString());
  return quoteText(selection.getRangeAt(0).cloneContents());
}

/** The comment itself, hanging in the text right where the reader left it. */
export function InlineNote({
  note,
  number,
  onChange,
  onRemove,
  onHighlight,
}: {
  note: PlanNote;
  number: number;
  onChange: (text: string) => void;
  onRemove: () => void;
  /** Lights up the quoted text while the reader points at or edits this note. */
  onHighlight?: (on: boolean) => void;
}) {
  const t = useT();
  const [text, setText] = useState(note.text);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const active = hovered || focused;
  useEffect(() => {
    onHighlight?.(active);
    return () => {
      if (active) onHighlight?.(false);
    };
  }, [active, onHighlight]);
  return (
    <span
      className={styles.inlineNote}
      data-plan-note-ui="true"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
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

/**
 * State of the inline comments on one surface: the highlighting annotations,
 * the hanging notes, the composer portal, and the Escape that drops a draft
 * without also closing the dialog the surface sits in.
 */
export function useMarkdownComments({
  surfaceRef,
  comments,
  onComments,
}: {
  surfaceRef: RefObject<HTMLDivElement | null>;
  comments?: PlanComments;
  onComments?: (next: PlanComments) => void;
}): {
  canComment: boolean;
  notes: ReadonlyArray<PlanNote>;
  notesKey: string;
  annotations: MarkdownAnnotation[] | undefined;
  renderAnnotation: (id: string) => ReactNode;
  highlightNote: (noteId: string | null) => void;
  onMouseUp: ((event: ReactMouseEvent<HTMLDivElement>) => void) | undefined;
  editNote: (id: string, text: string) => void;
  removeNote: (id: string) => void;
  composer: ReactNode;
} {
  const t = useT();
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
      if (event.key !== "Escape") return;
      // Capture first: the dialog holding the surface (file viewer, task card)
      // must not also close on the Escape that only drops the draft.
      event.stopPropagation();
      setDraft(null);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [draft]);

  const notes = useMemo(() => comments?.notes ?? EMPTY_NOTES, [comments?.notes]);
  // The highlighted text and its number change only when notes are added,
  // removed or re-quoted — editing a note's words must not repaint the document.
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
  const highlightNote = useCallback(
    (noteId: string | null) => {
      const surface = surfaceRef.current;
      if (!surface) return;
      for (const lit of surface.querySelectorAll("[data-plan-note-hover]")) {
        lit.removeAttribute("data-plan-note-hover");
      }
      if (!noteId) return;
      for (const mark of surface.querySelectorAll("mark[data-plan-note]")) {
        const ids = (mark.getAttribute("data-plan-note") ?? "").split(" ");
        if (ids.includes(noteId)) mark.setAttribute("data-plan-note-hover", "true");
      }
      for (const row of surface.querySelectorAll("[data-plan-note-ids]")) {
        const ids = (row.getAttribute("data-plan-note-ids") ?? "").split(" ");
        if (ids.includes(noteId)) row.setAttribute("data-plan-note-hover", "true");
      }
    },
    [surfaceRef],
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
          onHighlight={(on) => highlightNote(on ? id : null)}
        />
      );
    },
    [editNote, removeNote, highlightNote],
  );

  /** A click on a line (nothing selected) or a text selection inside the
   *  document opens the little composer right there; the note stays a draft
   *  until the reader adds it. */
  const onSurfaceMouseUp = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!comments || !onComments) return;
    const surface = surfaceRef.current;
    if (!surface) return;
    const target = event.target as Element | null;
    // Clicks inside a hanging comment edit it, they do not open a new one.
    if (target?.closest?.("[data-plan-note-ui]")) return;
    const selection = typeof window.getSelection === "function" ? window.getSelection() : null;
    if (selection && !selection.isCollapsed && selection.anchorNode && surface.contains(selection.anchorNode)) {
      const quote = fullQuote(selectionQuote(selection));
      if (quote) {
        setDraft({ quote, text: "", x: event.clientX, y: event.clientY });
        return;
      }
    }
    const line = target?.closest?.(LINE_SELECTOR) ?? null;
    if (!line || !surface.contains(line)) return;
    const quote = fullQuote(quoteText(line));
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

  const composer =
    draft && comments && onComments
      ? createPortal(
          <div
            className={styles.composer}
            data-note-composer="true"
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
      : null;

  return {
    canComment,
    notes,
    notesKey,
    annotations: annotationList,
    renderAnnotation,
    highlightNote,
    onMouseUp: canComment ? onSurfaceMouseUp : undefined,
    editNote,
    removeNote,
    composer,
  };
}

/**
 * A Markdown document the reader comments inline (a stage report): the body is
 * drawn by `MarkdownContent`, the notes and their composer come from the
 * shared hook, and the caller owns the comments across the surface's lifetime.
 */
export function MarkdownReview({
  text,
  comments,
  onComments,
}: {
  text: string;
  comments?: PlanComments;
  onComments?: (next: PlanComments) => void;
}) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const review = useMarkdownComments({ surfaceRef, comments, onComments });
  return (
    <div
      ref={surfaceRef}
      className={styles.surface}
      data-commenting={review.canComment ? "true" : undefined}
      onMouseUp={review.onMouseUp}
    >
      <MarkdownContent
        text={text}
        fitWidth
        annotations={review.annotations}
        renderAnnotation={review.renderAnnotation}
      />
      {review.composer}
    </div>
  );
}
