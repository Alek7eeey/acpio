/**
 * One file drawn as itself: a picture, a player, the browser's own PDF viewer, a
 * document read by the reader of its format, the bytes of a text file, or — where
 * none of those can — a card that says so and hands the file over.
 *
 * The git panel's diff and the chat's attachment viewer draw through this one
 * component, so a file looks the same wherever the reader meets it.
 */
import { useEffect, useState, type ReactNode } from "react";
import { useT } from "../lib/i18n";
import { isImageFile } from "../lib/pathSegments";
import { MarkdownContent } from "./MarkdownContent";
import { MarkdownReview, type PlanComments } from "./MarkdownComments";
import { OfficePreview, type OfficeKind } from "./OfficePreview";
import styles from "./MediaDiff.module.css";

/** How a file is drawn, by its own type where this build has a reader for it. */
export type PreviewKind = "image" | "video" | "audio" | "pdf" | OfficeKind | "text" | "markdown" | "file";

/** The office formats the readers handle; anything else stays a card. */
const OFFICE_KIND: Record<string, OfficeKind> = {
  docx: "docx",
  pptx: "pptx",
  xlsx: "xlsx",
  odt: "odt",
  // The binary predecessors: their text is read, their layout is not.
  doc: "doc",
  ppt: "ppt",
};

/** The extensions a browser draws with a tag of its own (the server's own list,
 *  see MEDIA_MIME): a path in the chat carries no mime, so its name decides. */
const MEDIA_KIND: Record<string, "video" | "audio" | "pdf"> = {
  mp4: "video",
  m4v: "video",
  webm: "video",
  ogv: "video",
  mov: "video",
  mp3: "audio",
  wav: "audio",
  ogg: "audio",
  flac: "audio",
  m4a: "audio",
  pdf: "pdf",
};

/** Text past this is not drawn: a browser holding tens of megabytes in one
 *  <pre> freezes, and a file that big is a download either way. */
const MAX_TEXT_BYTES = 4 * 1024 * 1024;

/** `1234567` → `1.2 MB`: a file's size, in units every locale reads. */
function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

/**
 * What a file is, going by its own name first and by the type the server
 * answered for it second: the git pane always has both, a chat attachment only
 * ever has the name.
 */
export function previewKindOf(filePath: string, mime: string | null): PreviewKind {
  const ext = filePath.split(".").pop()?.toLowerCase() ?? "";
  const office = OFFICE_KIND[ext];
  if (office) return office;
  const media = MEDIA_KIND[ext];
  if (media) return media;
  if (isImageFile(filePath)) return "image";
  if (mime?.startsWith("image/")) return "image";
  if (mime?.startsWith("video/")) return "video";
  if (mime?.startsWith("audio/")) return "audio";
  if (mime === "application/pdf") return "pdf";
  return "file";
}

/** Name of the file a path ends in — the card's title and the download's name. */
function fileName(filePath: string): string {
  return filePath.split(/[\\/]/).pop() || filePath;
}

/** The comments a reader leaves on a Markdown report, owned by the pane it was opened from. */
export type FileReview = {
  comments: PlanComments;
  onComments: (next: PlanComments) => void;
};

export function FilePreview({
  url,
  path,
  size,
  kind,
  action,
  review,
}: {
  url: string;
  /** The file's name or its path: the card's caption, the download's name. */
  path: string;
  /** What the bytes weigh, for the office readers and the card's size line. */
  size: number;
  kind: PreviewKind;
  /** One more way out, drawn beside the download of a card nothing can draw. */
  action?: ReactNode;
  /** Inline comments on a Markdown report; absent where the reader cannot send them. */
  review?: FileReview;
}) {
  if (kind === "image") {
    return <img className={styles.picture} src={url} alt={path} />;
  }
  if (kind === "video") {
    return <video className={styles.media} src={url} controls preload="metadata" />;
  }
  if (kind === "audio") {
    return (
      <div className={styles.center}>
        <audio className={styles.audio} src={url} controls preload="metadata" />
      </div>
    );
  }
  if (kind === "pdf") {
    return <iframe className={styles.frame} src={url} title={path} />;
  }
  if (kind === "docx" || kind === "pptx" || kind === "xlsx" || kind === "odt" || kind === "doc" || kind === "ppt") {
    // The office readers take the bytes themselves — they lay a document out
    // rather than hand it to a tag.
    return <OfficePreview url={url} bytes={size} kind={kind} />;
  }
  if (kind === "text") return <TextPreview url={url} path={path} size={size} action={action} />;
  if (kind === "markdown") return <MarkdownPreview url={url} path={path} size={size} review={review} />;
  return <FileCard url={url} path={path} size={size} action={action} />;
}

/** A format this build cannot draw: what the file is, and the ways out of it. */
function FileCard({
  url,
  path,
  size,
  action,
  note,
}: {
  url: string;
  path: string;
  size: number;
  action?: ReactNode;
  /** Why nothing is drawn, where "the browser cannot" is not the reason. */
  note?: string;
}) {
  const t = useT();
  const name = fileName(path);
  return (
    <div className={styles.center}>
      <div className={styles.card}>
        <span className={styles.cardName} title={path}>
          {name}
        </span>
        <span className={styles.cardNote}>{note ?? t("git.previewNoView")}</span>
        <div className={styles.cardActions}>
          <a className={styles.action} href={url} download={name}>
            {t("git.previewDownload")}
          </a>
          {action}
        </div>
        {size > 0 ? <span className={styles.cardSize}>{formatSize(size)}</span> : null}
      </div>
    </div>
  );
}

/** Text bytes both the plain and the Markdown drawing read, `null` until they arrive. */
function useTextFile(url: string, size: number) {
  const [loaded, setLoaded] = useState<{ key: string; text?: string; failed?: boolean } | null>(null);
  const key = url;

  useEffect(() => {
    if (size > MAX_TEXT_BYTES) return;
    let alive = true;
    void (async () => {
      try {
        const res = await fetch(url, { credentials: "include" });
        if (!res.ok) throw new Error(res.statusText || "read failed");
        const bytes = await res.arrayBuffer();
        // `fatal` throws on a byte that is not UTF-8: a binary file named
        // `.txt` is a card, not a screenful of replacement characters.
        const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        if (alive) setLoaded({ key, text });
      } catch {
        if (alive) setLoaded({ key, failed: true });
      }
    })();
    return () => {
      alive = false;
    };
  }, [key, size, url]);

  return loaded?.key === key ? loaded : null;
}

/**
 * A text file read as it is. The bytes decide, not the extension: a name that
 * says nothing (`.log`, `.dat`, no extension at all) is still read, and bytes
 * that are not text at all fall back to the card instead of drawing mojibake.
 */
function TextPreview({
  url,
  path,
  size,
  action,
}: {
  url: string;
  path: string;
  size: number;
  action?: ReactNode;
}) {
  const t = useT();
  const ready = useTextFile(url, size);

  if (size > MAX_TEXT_BYTES) {
    return <FileCard url={url} path={path} size={size} action={action} note={t("fileViewer.textTooLarge")} />;
  }
  if (ready?.failed) return <FileCard url={url} path={path} size={size} action={action} />;
  if (ready?.text === undefined) {
    return (
      <div className={styles.note} role="status">
        {t("common.loading")}
      </div>
    );
  }
  return <pre className={styles.text}>{ready.text}</pre>;
}

/**
 * A Markdown document drawn as the page it describes — the chat's own renderer,
 * so a report reads as formatted text instead of its source.
 */
function MarkdownPreview({
  url,
  path,
  size,
  review,
}: {
  url: string;
  path: string;
  size: number;
  review?: FileReview;
}) {
  const t = useT();
  const ready = useTextFile(url, size);

  if (size > MAX_TEXT_BYTES) {
    return <FileCard url={url} path={path} size={size} note={t("fileViewer.textTooLarge")} />;
  }
  if (ready?.failed) return <FileCard url={url} path={path} size={size} />;
  if (ready?.text === undefined) {
    return (
      <div className={styles.note} role="status">
        {t("common.loading")}
      </div>
    );
  }
  return (
    <div className={styles.markdown}>
      {review ? (
        <MarkdownReview
          text={ready.text}
          comments={review.comments}
          onComments={review.onComments}
        />
      ) : (
        <MarkdownContent text={ready.text} fitWidth />
      )}
    </div>
  );
}
