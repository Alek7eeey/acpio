/**
 * Markdown feedback journals: one branch per remark or question, shared across
 * review rounds. The journal is a plain `.md` file the agent edits directly;
 * this layer only turns it into inline marks and lists on the page, and sends
 * the person's add/reply/resolve/reopen operations to the server.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { createPortal } from "react-dom";
import type {
  FeedbackActionDto,
  FeedbackJournalDto,
  FeedbackThreadDto,
} from "@acpio/shared";
import { feedbackThreadState } from "@acpio/shared";
import { api } from "../lib/api";
import { useT } from "../lib/i18n";
import { MarkdownContent, type MarkdownAnnotation, type MarkdownImageBase } from "./MarkdownContent";
import { LINE_SELECTOR, flatText, fullQuote, quoteText } from "./MarkdownComments";
import noteStyles from "./MarkdownComments.module.css";
import styles from "./FeedbackReview.module.css";

export type FeedbackSource =
  | { kind: "task"; taskId: string; path: string | null }
  | { kind: "project"; root: string; path: string };

/** A loaded journal plus the one write path; shared by viewers and the card. */
export type FeedbackController = {
  journal: FeedbackJournalDto;
  act: (action: FeedbackActionDto) => Promise<FeedbackJournalDto>;
};

/** Load a journal by its file source. Reloads on source change and when the
 *  window regains focus, so answers the agent wrote directly into the file
 *  appear as soon as the reader comes back to the page. */
export function useFeedbackJournal(source: FeedbackSource | null | undefined): {
  journal: FeedbackJournalDto | null;
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
  act: (action: FeedbackActionDto) => Promise<FeedbackJournalDto>;
} {
  const sourceRef = useRef<FeedbackSource | null>(source ?? null);
  sourceRef.current = source ?? null;
  const sourceKey = !source
    ? ""
    : source.kind === "task"
      ? `task:${source.taskId}:${source.path ?? ""}`
      : `project:${source.root}:${source.path}`;
  const [journal, setJournal] = useState<FeedbackJournalDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const src = sourceRef.current;
    const ticket = ++seq.current;
    if (!src) {
      setJournal(null);
      setLoading(false);
      setError(null);
      return;
    }
    setLoading(true);
    try {
      const next =
        src.kind === "task"
          ? await api.getTaskFeedback(src.taskId, src.path ?? undefined)
          : await api.getProjectFeedback(src.root, src.path);
      if (ticket !== seq.current) return;
      setJournal(next);
      setError(null);
    } catch (err) {
      if (ticket !== seq.current) return;
      setJournal(null);
      setError(String((err as { message?: string })?.message ?? err));
    } finally {
      if (ticket === seq.current) setLoading(false);
    }
  }, [sourceKey]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!sourceKey) return;
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [load, sourceKey]);

  const act = useCallback(async (action: FeedbackActionDto) => {
    const src = sourceRef.current;
    if (!src) throw new Error("feedback source is closed");
    seq.current += 1;
    setLoading(false);
    try {
      const next =
        src.kind === "task"
          ? await api.taskFeedback(src.taskId, src.path, action)
          : await api.projectFeedback(src.root, src.path, action);
      setJournal(next);
      setError(null);
      return next;
    } catch (err) {
      setError(String((err as { message?: string })?.message ?? err));
      throw err;
    }
  }, []);

  return { journal, loading, error, reload: load, act };
}

function errText(err: unknown): string {
  return String((err as { message?: string })?.message ?? err);
}

/** One branch's card: lives in the list under the report, never inside its text. */
export function FeedbackThreadCard({
  thread,
  number,
  act,
  showQuote = false,
  onHighlight,
}: {
  thread: FeedbackThreadDto;
  number?: number;
  act: (action: FeedbackActionDto) => Promise<FeedbackJournalDto>;
  showQuote?: boolean;
  onHighlight?: (on: boolean) => void;
}) {
  const t = useT();
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState("");
  const state = feedbackThreadState(thread);
  const hasAgent = thread.messages.some((m) => m.role === "agent");
  // The server edits the latest human message while no agent has answered yet.
  const editAt = hasAgent
    ? -1
    : thread.messages.reduce((at, message, index) => (message.role === "human" ? index : at), -1);
  const quote = thread.anchor?.quote ?? thread.quote;
  const detached = Boolean(thread.anchor?.detached);

  const run = async (action: FeedbackActionDto) => {
    if (busy) return;
    setBusy(true);
    setLocalError(null);
    try {
      await act(action);
      return true;
    } catch (err) {
      setLocalError(errText(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    const text = reply.trim();
    if (!text) return;
    if (await run({ action: "reply", threadId: thread.id, text })) setReply("");
  };

  const startEdit = () => {
    if (editAt < 0) return;
    setEditText(thread.messages[editAt]!.text);
    setLocalError(null);
    setEditing(true);
  };

  const cancelEdit = () => {
    setEditing(false);
    setLocalError(null);
  };

  const saveEdit = async () => {
    const text = editText.trim();
    if (!text) return;
    if (await run({ action: "edit", threadId: thread.id, text })) setEditing(false);
  };

  const statusLabel =
    state === "resolved"
      ? t("feedback.statusResolved")
      : state === "waiting_human"
        ? t("feedback.statusWaitingHuman")
        : t("feedback.statusWaitingAgent");

  return (
    <span
      className={styles.listCard}
      data-plan-note-ui="true"
      data-feedback-thread={thread.id}
      onMouseEnter={() => onHighlight?.(true)}
      onMouseLeave={() => onHighlight?.(false)}
      onFocus={() => onHighlight?.(true)}
      onBlur={() => onHighlight?.(false)}
      onMouseUp={(event) => event.stopPropagation()}
    >
      <span className={styles.cardHead}>
        {number != null ? <span className={noteStyles.inlineNoteNum}>{number}</span> : null}
        <span className={`${styles.status} ${styles[state]}`}>{statusLabel}</span>
        <span className={styles.cardId}>{thread.id}</span>
        {showQuote && quote ? (
          <span className={styles.quote} title={quote}>
            «{flatText(quote).slice(0, 110)}»
          </span>
        ) : null}
      </span>
      {detached ? <span className={styles.detached}>{t("feedback.detached")}</span> : null}
      <span className={styles.messages}>
        {thread.messages.map((message, index) => (
          <span key={`${thread.id}-${index}`} className={styles.message}>
            <span className={styles.messageHead}>
              <span className={styles.who}>
                {message.role === "human" ? t("feedback.whoHuman") : t("feedback.whoAgent")} ·{" "}
                {t("feedback.round", { round: message.round })}
              </span>
              {!editing && index === editAt ? (
                <button
                  type="button"
                  className={styles.editIcon}
                  disabled={busy}
                  title={t("feedback.editLabel")}
                  aria-label={t("feedback.editLabel")}
                  onClick={startEdit}
                >
                  <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
                    <path
                      d="M11.5 2.5a1.6 1.6 0 0 1 2.3 2.3l-7.6 7.6-3 .7.7-3 7.6-7.6z"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.4"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
              ) : null}
            </span>
            {editing && index === editAt ? (
              <>
                <textarea
                  className={styles.editInput}
                  data-feedback-edit="true"
                  aria-label={t("feedback.editLabel")}
                  value={editText}
                  rows={2}
                  autoFocus
                  onChange={(event) => setEditText(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.preventDefault();
                      event.stopPropagation();
                      cancelEdit();
                    } else if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      void saveEdit();
                    }
                  }}
                />
                <span className={styles.editActions}>
                  <button
                    type="button"
                    className={styles.sendBtn}
                    disabled={busy || !editText.trim()}
                    onClick={() => void saveEdit()}
                  >
                    {t("common.save")}
                  </button>
                  <button
                    type="button"
                    className={styles.cancelBtn}
                    disabled={busy}
                    onClick={cancelEdit}
                  >
                    {t("common.cancel")}
                  </button>
                </span>
              </>
            ) : (
              <span className={styles.messageText}>{message.text}</span>
            )}
          </span>
        ))}
      </span>
      <span className={styles.actions}>
        {state === "waiting_human" ? (
          <button
            type="button"
            className={styles.resolveBtn}
            disabled={busy}
            onClick={() => void run({ action: "resolve", threadId: thread.id })}
          >
            {t("feedback.resolve")}
          </button>
        ) : null}
        {state === "resolved" ? (
          <button
            type="button"
            className={styles.reopenBtn}
            disabled={busy}
            onClick={() => void run({ action: "reopen", threadId: thread.id })}
          >
            {t("feedback.reopen")}
          </button>
        ) : null}
        {!hasAgent ? (
          <button
            type="button"
            className={styles.deleteBtn}
            disabled={busy}
            title={t("feedback.delete")}
            aria-label={t("feedback.delete")}
            onClick={() => void run({ action: "delete", threadId: thread.id })}
          >
            ×
          </button>
        ) : null}
      </span>
      <span className={styles.replyRow}>
        <input
          className={styles.replyInput}
          aria-label={t("feedback.followUp")}
          placeholder={t("feedback.followUp")}
          value={reply}
          onChange={(event) => setReply(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void send();
            }
          }}
        />
        <button
          type="button"
          className={styles.sendBtn}
          disabled={busy || !reply.trim()}
          onClick={() => void send()}
        >
          {t("feedback.send")}
        </button>
      </span>
      {localError ? <span className={styles.error}>{localError}</span> : null}
    </span>
  );
}

function contextAround(surface: HTMLElement, range: Range): { prefix: string; suffix: string } {
  try {
    const before = document.createRange();
    before.selectNodeContents(surface);
    before.setEnd(range.startContainer, range.startOffset);
    const prefix = flatText(quoteText(before.cloneContents())).slice(-64);
    const after = document.createRange();
    after.selectNodeContents(surface);
    after.setStart(range.endContainer, range.endOffset);
    const suffix = flatText(quoteText(after.cloneContents())).slice(0, 64);
    return { prefix, suffix };
  } catch {
    return { prefix: "", suffix: "" };
  }
}

/** The comment layer on one Markdown document. `enabled` is the viewer's
 *  explicit toggle: off means an ordinary read-only Markdown page. */
export function FeedbackReview({
  text,
  controller,
  enabled,
  imageBase = null,
}: {
  text: string;
  controller: FeedbackController;
  enabled: boolean;
  /** The Markdown file's own folder, for the pictures beside it (see `MarkdownContent`). */
  imageBase?: MarkdownImageBase | null;
}) {
  const t = useT();
  const surfaceRef = useRef<HTMLDivElement>(null);
  const { journal, act } = controller;
  const [draft, setDraft] = useState<{
    quote: string;
    prefix: string;
    suffix: string;
    text: string;
    x: number;
    y: number;
  } | null>(null);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [general, setGeneral] = useState("");
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [generalBusy, setGeneralBusy] = useState(false);

  useEffect(() => {
    if (!draft) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setDraft(null);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [draft]);

  const anchored = useMemo(
    () =>
      journal.threads
        .map((thread, index) => ({ thread, number: index + 1 }))
        .filter(({ thread }) => thread.anchor && !thread.anchor.detached && thread.anchor.quote.trim()),
    [journal.threads],
  );
  const loose = useMemo(
    () =>
      journal.threads.filter(
        (thread) => !thread.anchor || thread.anchor.detached || !thread.anchor.quote.trim(),
      ),
    [journal.threads],
  );
  const annotations = useMemo<MarkdownAnnotation[] | undefined>(() => {
    if (!anchored.length) return undefined;
    return anchored.map(({ thread, number }) => ({
      id: thread.id,
      text: flatText(thread.anchor!.quote),
      label: String(number),
      start: thread.anchor!.start,
      prefix: thread.anchor!.prefix,
      suffix: thread.anchor!.suffix,
    }));
  }, [anchored]);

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
    },
    [],
  );

  // The remark sits under the block it quotes, not in a list at the end of the
  // report: the reader saw numbers down the page and had to scroll back and
  // forth to learn what they meant.
  const anchoredRef = useRef({ anchored, act });
  anchoredRef.current = { anchored, act };
  const renderThread = useCallback(
    (id: string) => {
      const { anchored, act } = anchoredRef.current;
      const hit = anchored.find(({ thread }) => thread.id === id);
      if (!hit) return null;
      return (
        <FeedbackThreadCard
          key={id}
          thread={hit.thread}
          number={hit.number}
          act={act}
          onHighlight={(on) => highlightNote(on ? hit.thread.id : null)}
        />
      );
    },
    [highlightNote],
  );

  const onSurfaceMouseUp = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!enabled) return;
    const surface = surfaceRef.current;
    if (!surface) return;
    const target = event.target as Element | null;
    if (target?.closest?.("[data-plan-note-ui]")) return;
    const selection = typeof window.getSelection === "function" ? window.getSelection() : null;
    if (selection && !selection.isCollapsed && selection.anchorNode && surface.contains(selection.anchorNode)) {
      const range = selection.rangeCount ? selection.getRangeAt(0) : null;
      if (!range) return;
      const quote = fullQuote(quoteText(range.cloneContents()));
      if (quote) {
        const { prefix, suffix } = contextAround(surface, range);
        setDraftError(null);
        setDraft({ quote, prefix, suffix, text: "", x: event.clientX, y: event.clientY });
        return;
      }
    }
    const line = target?.closest?.(LINE_SELECTOR) ?? null;
    if (!line || !surface.contains(line)) return;
    const quote = fullQuote(quoteText(line));
    if (!quote) return;
    const range = document.createRange();
    range.selectNodeContents(line);
    const { prefix, suffix } = contextAround(surface, range);
    setDraftError(null);
    setDraft({ quote, prefix, suffix, text: "", x: event.clientX, y: event.clientY });
  };

  const closeDraft = () => {
    setDraft(null);
    setDraftError(null);
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      /* ignore */
    }
  };

  const addGeneral = async () => {
    const text = general.trim();
    if (!text || generalBusy) return;
    setGeneralBusy(true);
    setGeneralError(null);
    try {
      await act({ action: "add", text });
      setGeneral("");
    } catch (err) {
      setGeneralError(errText(err));
    } finally {
      setGeneralBusy(false);
    }
  };

  const saveDraft = async () => {
    if (!draft || saving) return;
    const textValue = draft.text.trim();
    if (!textValue) return;
    setSaving(true);
    setDraftError(null);
    try {
      await act({
        action: "add",
        text: textValue,
        quote: draft.quote,
        prefix: draft.prefix,
        suffix: draft.suffix,
      });
      closeDraft();
    } catch (err) {
      setDraftError(errText(err));
    } finally {
      setSaving(false);
    }
  };

  const viewportWidth = typeof window === "undefined" ? 1024 : window.innerWidth;
  const viewportHeight = typeof window === "undefined" ? 768 : window.innerHeight;
  const composerStyle = draft
    ? {
        left: Math.max(8, Math.min(draft.x, viewportWidth - 308)),
        top: Math.max(8, Math.min(draft.y + 12, viewportHeight - 205)),
      }
    : undefined;

  const composer = draft
    ? createPortal(
        <div
          className={noteStyles.composer}
          data-note-composer="true"
          role="dialog"
          aria-label={t("planPanel.commentTitle")}
          style={composerStyle}
          onMouseUp={(event) => event.stopPropagation()}
        >
          <div className={noteStyles.composerQuote} title={draft.quote}>
            «{draft.quote}»
          </div>
          <textarea
            className={noteStyles.composerInput}
            aria-label={t("planPanel.commentPlaceholder")}
            placeholder={t("planPanel.commentPlaceholder")}
            value={draft.text}
            rows={2}
            autoFocus
            onChange={(event) => setDraft({ ...draft, text: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void saveDraft();
              }
            }}
          />
          {draftError ? <div className={styles.error}>{draftError}</div> : null}
          <div className={noteStyles.composerActions}>
            <button type="button" className={noteStyles.composerCancel} onClick={closeDraft}>
              {t("common.cancel")}
            </button>
            <button
              type="button"
              className={noteStyles.composerSave}
              disabled={saving || !draft.text.trim()}
              onClick={() => void saveDraft()}
            >
              {t("planPanel.commentAdd")}
            </button>
          </div>
        </div>,
        document.body,
      )
    : null;

  return (
    <div
      ref={surfaceRef}
      className={noteStyles.surface}
      data-commenting={enabled ? "true" : undefined}
      onMouseUp={enabled ? onSurfaceMouseUp : undefined}
    >
      <MarkdownContent
        text={text}
        fitWidth
        imageBase={imageBase}
        annotations={enabled ? annotations : undefined}
        renderAnnotation={enabled ? renderThread : undefined}
      />
      {enabled ? (
        <div className={styles.generalBox} data-plan-note-ui="true">
          <input
            className={styles.generalInput}
            aria-label={t("feedback.generalLabel")}
            placeholder={t("feedback.generalPlaceholder")}
            value={general}
            onChange={(event) => setGeneral(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void addGeneral();
              }
            }}
          />
          <button
            type="button"
            className={styles.generalBtn}
            disabled={generalBusy || !general.trim()}
            onClick={() => void addGeneral()}
          >
            {t("feedback.add")}
          </button>
          {generalError ? <span className={styles.error}>{generalError}</span> : null}
        </div>
      ) : null}
      {enabled && loose.length ? (
        <div className={styles.looseList} data-plan-note-ui="true">
          <div className={styles.looseTitle}>{t("feedback.outsideText")}</div>
          {loose.map((thread) => (
            <FeedbackThreadCard
              key={thread.id}
              thread={thread}
              number={journal.threads.indexOf(thread) + 1 || undefined}
              act={act}
              showQuote={Boolean(thread.anchor?.quote ?? thread.quote)}
              onHighlight={(on) => highlightNote(on ? thread.id : null)}
            />
          ))}
        </div>
      ) : null}
      {enabled ? composer : null}
    </div>
  );
}

/** Loaded journal view used by FileViewer and the stage approval panel. */
export function FeedbackThreadList({
  controller,
  threads,
}: {
  controller: FeedbackController;
  threads?: FeedbackThreadDto[];
}) {
  const { journal, act } = controller;
  const list = threads ?? journal.threads;
  if (!list.length) return null;
  return (
    <div className={styles.threadList} data-plan-note-ui="true">
      {list.map((thread) => {
        const at = journal.threads.findIndex((item) => item.id === thread.id);
        return (
          <FeedbackThreadCard
            key={thread.id}
            thread={thread}
            number={at >= 0 ? at + 1 : undefined}
            act={act}
            showQuote={Boolean(thread.anchor?.quote ?? thread.quote)}
          />
        );
      })}
    </div>
  );
}
