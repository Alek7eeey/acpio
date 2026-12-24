/**
 * One file, opened for a look: a landed message's attachment, or a chip the
 * composer has staged and not sent yet. The drawing is `FilePreview`'s — the
 * very renderer the git panel's diff uses — so a file reads the same whether the
 * reader met it in a message or in a change.
 */
import { useEffect, useMemo, useState } from "react";
import type { FeedbackActionDto, FeedbackJournalDto } from "@acpio/shared";
import { canOpenInEditor } from "../lib/fileOpen";
import { useT } from "../lib/i18n";
import {
  useFeedbackJournal,
  type FeedbackController,
  type FeedbackSource,
} from "./FeedbackReview";
import { FilePreview, previewKindOf, type FileReview, type PreviewKind } from "./FilePreview";
import styles from "./FileViewer.module.css";

/** The file the reader asked to see, and where its bytes are. */
export type ViewerFile = {
  name: string;
  /** The session's own route, or the blob the composer still holds. */
  url: string;
  size?: number;
  /** What the server calls it, where it said so; the name decides otherwise. */
  mime?: string | null;
};

/**
 * How the viewer draws a file: the media kinds by its own type, and — a file
 * nothing draws — the text, if it is one. Reading the bytes is what tells a log
 * from an archive, so the extension is only the first guess. A Markdown file
 * is drawn as the page it describes rather than as its source.
 */
export function viewerKindOf(file: ViewerFile): PreviewKind {
  const kind = previewKindOf(file.name, file.mime ?? null);
  if (kind !== "file" || !canOpenInEditor(file.name)) return kind;
  return /\.(md|markdown)$/i.test(file.name) ? "markdown" : "text";
}

export function FileViewer({
  file,
  onClose,
  feedback,
  initialFeedbackOn = false,
  onFeedbackChanged,
  actions,
}: {
  file: ViewerFile;
  onClose: () => void;
  /** A task-context or project Markdown file whose feedback journal can be opened. */
  feedback?: FeedbackSource;
  /** Opened straight into the comments mode (from the editor's «Замечания»). */
  initialFeedbackOn?: boolean;
  onFeedbackChanged?: (journal: FeedbackJournalDto) => void;
  /**
   * The question the file was opened from: its options sit bottom-right and
   * answer it in one click — the same answer the chat card's Send sends.
   */
  actions?: { options: Array<{ id: string; label: string }>; onChoose: (optionId: string) => void };
}) {
  const t = useT();
  const markdown = viewerKindOf(file) === "markdown";
  const journal = useFeedbackJournal(feedback && markdown ? feedback : null);
  const [commentsOn, setCommentsOn] = useState(initialFeedbackOn);
  const controller = useMemo<FeedbackController | null>(() => {
    if (!journal.journal) return null;
    const act = async (action: FeedbackActionDto) => {
      const next = await journal.act(action);
      onFeedbackChanged?.(next);
      return next;
    };
    return { journal: journal.journal, act };
  }, [journal.journal, journal.act, onFeedbackChanged]);
  const review = useMemo<FileReview | undefined>(() => {
    if (!controller || !markdown) return undefined;
    return { controller, enabled: commentsOn };
  }, [controller, markdown, commentsOn]);
  const threadCount = journal.journal?.threads.length ?? 0;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // A draft note's or an edited remark's own Escape closes only that field;
      // the viewer stays.
      if (document.querySelector("[data-note-composer], [data-feedback-edit]")) return;
      // The viewer sits above the chat, whose own Escape handlers must not also
      // read this press.
      event.stopPropagation();
      onClose();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return (
    <div
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-label={t("fileViewer.title")}
      onMouseDown={(event) => {
        // The empty space around the panel is the way out, the panel is not.
        if (event.button !== 0) return;
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={styles.panel}>
        <header className={styles.bar}>
          <span className={styles.name} title={file.name}>
            {file.name}
          </span>
          {feedback && markdown ? (
            <button
              type="button"
              className={`${styles.feedbackToggle}${commentsOn ? ` ${styles.feedbackToggleOn}` : ""}`}
              aria-pressed={commentsOn}
              title={t("fileViewer.feedbackHint")}
              onClick={() => setCommentsOn((on) => !on)}
            >
              {t("fileViewer.feedback")}
              {threadCount > 0 ? ` · ${threadCount}` : ""}
            </button>
          ) : null}
          <a className={styles.download} href={file.url} download={file.name}>
            {t("fileViewer.download")}
          </a>
          <button
            type="button"
            className={styles.close}
            title={t("fileViewer.close")}
            aria-label={t("fileViewer.close")}
            onClick={onClose}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
              <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </button>
        </header>
        <div className={styles.body}>
          <FilePreview
            url={file.url}
            path={file.name}
            size={file.size ?? 0}
            kind={viewerKindOf(file)}
            review={viewerKindOf(file) === "markdown" ? review : undefined}
          />
        </div>
        {actions && actions.options.length > 0 ? (
          <footer className={styles.actions}>
            {actions.options.map((opt, index) => (
              <button
                key={opt.id}
                type="button"
                className={index === 0 ? styles.actionPrimary : styles.action}
                onClick={() => actions.onChoose(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </footer>
        ) : null}
      </div>
    </div>
  );
}
