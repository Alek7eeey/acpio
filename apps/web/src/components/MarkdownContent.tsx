import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import ReactMarkdown, { defaultUrlTransform, type Components, type UrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { useT } from "../lib/i18n";
import { reportBrokenPicture } from "../lib/brokenPictures";
import { lastPathSegment } from "../lib/pathSegments";
import { absoluteFor, isAbsolutePath, openFileInEditor } from "../lib/fileOpen";
import { selectLiveSessionDetail, useAppStore } from "../lib/store";
import { useReportTaskId } from "../lib/taskReport";
import { ImageViewer, type ViewerPicture } from "./ImageViewer";
import { toggleWrapLines, useWrapLines } from "../lib/wrapLines";
import { ChartBlock, parseChartSpec } from "./ChartBlock";
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import go from "highlight.js/lib/languages/go";
import xml from "highlight.js/lib/languages/xml";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import kotlin from "highlight.js/lib/languages/kotlin";
import markdown from "highlight.js/lib/languages/markdown";
import php from "highlight.js/lib/languages/php";
import plaintext from "highlight.js/lib/languages/plaintext";
import powershell from "highlight.js/lib/languages/powershell";
import python from "highlight.js/lib/languages/python";
import ruby from "highlight.js/lib/languages/ruby";
import rust from "highlight.js/lib/languages/rust";
import scss from "highlight.js/lib/languages/scss";
import shell from "highlight.js/lib/languages/shell";
import sql from "highlight.js/lib/languages/sql";
import swift from "highlight.js/lib/languages/swift";
import typescript from "highlight.js/lib/languages/typescript";
import yaml from "highlight.js/lib/languages/yaml";
import styles from "./MarkdownContent.module.css";

/** Marks the <img> of a picture in agent text, so a click can gather the rest
 *  of the message's pictures (see `pictureGroup`). */
const PICTURE_ATTR = "data-md-picture";

hljs.registerLanguage("bash", bash);
hljs.registerLanguage("sh", bash);
hljs.registerLanguage("shell", shell);
hljs.registerLanguage("zsh", bash);
hljs.registerLanguage("c", c);
hljs.registerLanguage("cpp", cpp);
hljs.registerLanguage("c++", cpp);
hljs.registerLanguage("csharp", csharp);
hljs.registerLanguage("cs", csharp);
hljs.registerLanguage("css", css);
hljs.registerLanguage("diff", diff);
hljs.registerLanguage("dockerfile", dockerfile);
hljs.registerLanguage("docker", dockerfile);
hljs.registerLanguage("go", go);
hljs.registerLanguage("golang", go);
hljs.registerLanguage("html", xml);
hljs.registerLanguage("xml", xml);
hljs.registerLanguage("java", java);
hljs.registerLanguage("javascript", javascript);
hljs.registerLanguage("js", javascript);
hljs.registerLanguage("jsx", javascript);
hljs.registerLanguage("json", json);
hljs.registerLanguage("kotlin", kotlin);
hljs.registerLanguage("kt", kotlin);
hljs.registerLanguage("markdown", markdown);
hljs.registerLanguage("md", markdown);
hljs.registerLanguage("php", php);
hljs.registerLanguage("plaintext", plaintext);
hljs.registerLanguage("text", plaintext);
hljs.registerLanguage("powershell", powershell);
hljs.registerLanguage("ps1", powershell);
hljs.registerLanguage("python", python);
hljs.registerLanguage("py", python);
hljs.registerLanguage("ruby", ruby);
hljs.registerLanguage("rb", ruby);
hljs.registerLanguage("rust", rust);
hljs.registerLanguage("rs", rust);
hljs.registerLanguage("scss", scss);
hljs.registerLanguage("sql", sql);
hljs.registerLanguage("swift", swift);
hljs.registerLanguage("typescript", typescript);
hljs.registerLanguage("ts", typescript);
hljs.registerLanguage("tsx", typescript);
hljs.registerLanguage("yaml", yaml);
hljs.registerLanguage("yml", yaml);

const LANG_ALIASES: Record<string, string> = {
  "c#": "csharp",
  "c++": "cpp",
  "f#": "csharp",
};

const LANG_LABELS: Record<string, string> = {
  cs: "C#",
  csharp: "C#",
  fs: "F#",
  fsharp: "F#",
  js: "JavaScript",
  javascript: "JavaScript",
  jsx: "JSX",
  ts: "TypeScript",
  typescript: "TypeScript",
  tsx: "TSX",
  py: "Python",
  python: "Python",
  rb: "Ruby",
  ruby: "Ruby",
  go: "Go",
  golang: "Go",
  rs: "Rust",
  rust: "Rust",
  java: "Java",
  kt: "Kotlin",
  kotlin: "Kotlin",
  swift: "Swift",
  php: "PHP",
  sql: "SQL",
  bash: "Bash",
  sh: "Shell",
  shell: "Shell",
  zsh: "Zsh",
  powershell: "PowerShell",
  ps1: "PowerShell",
  json: "JSON",
  yaml: "YAML",
  yml: "YAML",
  toml: "TOML",
  xml: "XML",
  html: "HTML",
  css: "CSS",
  scss: "SCSS",
  md: "Markdown",
  markdown: "Markdown",
  dockerfile: "Dockerfile",
  docker: "Dockerfile",
  c: "C",
  cpp: "C++",
  "c++": "C++",
  plaintext: "Text",
  text: "Text",
};

function normalizeLang(raw?: string | null) {
  if (!raw) return "";
  const key = raw.trim().toLowerCase();
  return LANG_ALIASES[key] ?? key;
}

function languageLabel(raw?: string | null) {
  if (!raw) return null;
  const key = raw.trim().toLowerCase();
  if (!key) return null;
  return LANG_LABELS[key] ?? raw.trim();
}

function highlightCode(code: string, language?: string) {
  const lang = normalizeLang(language);
  try {
    if (lang && hljs.getLanguage(lang)) {
      return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
    }
    return hljs.highlightAuto(code).value;
  } catch {
    return "";
  }
}

function CopyButton({ text }: { text: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={styles.copyBtn}
      title={copied ? t("common.copied") : t("common.copy")}
      aria-label={copied ? t("common.copied") : t("common.copy")}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1200);
        });
      }}
    >
      {copied ? (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
          <path
            d="M5 13l4 4L19 7"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      ) : (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
          <rect x="8" y="8" width="11" height="11" rx="2" stroke="currentColor" strokeWidth="1.7" />
          <path
            d="M6 16V6a2 2 0 0 1 2-2h10"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
        </svg>
      )}
    </button>
  );
}

function WrapButton() {
  const t = useT();
  const wrap = useWrapLines();
  const label = t("common.wrapLines");
  return (
    <button
      type="button"
      className={`${styles.copyBtn}${wrap ? "" : ` ${styles.copyBtnOff}`}`}
      aria-pressed={wrap}
      title={label}
      aria-label={label}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        toggleWrapLines();
      }}
    >
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
        <path d="M4 6h16" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        {wrap ? (
          <>
            <path
              d="M4 12h11a3 3 0 0 1 0 6H8"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M11 15l-3 3 3 3"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </>
        ) : (
          <>
            <path d="M4 12h16" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            <path
              d="M17 9l3 3-3 3"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path d="M4 18h16" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
          </>
        )}
      </svg>
    </button>
  );
}

function CodeBlock({
  language,
  code,
  forceWrap,
}: {
  language?: string;
  code: string;
  /** Laid out to fit a column whatever the reader's wrap setting says. */
  forceWrap?: boolean;
}) {
  const t = useT();
  const wrapSetting = useWrapLines();
  const wrap = forceWrap ?? wrapSetting;
  const label = languageLabel(language) ?? t("common.code");
  const highlighted = useMemo(() => highlightCode(code, language), [code, language]);

  return (
    <div className={styles.codeBlock}>
      <div className={styles.codeToolbar}>
        <span className={styles.codeLang}>{label}</span>
        <div className={styles.codeActions}>
          {forceWrap ? null : <WrapButton />}
          <CopyButton text={code} />
        </div>
      </div>
      <pre className={`${styles.codePre}${wrap ? "" : ` ${styles.codePreNoWrap}`}`}>
        {highlighted ? (
          <code
            className={`hljs${language ? ` language-${normalizeLang(language)}` : ""}`}
            dangerouslySetInnerHTML={{ __html: highlighted }}
          />
        ) : (
          <code>{code}</code>
        )}
      </pre>
    </div>
  );
}

/** A fragment of Markdown to highlight — and the badge to draw right after it. */
export type MarkdownAnnotation = {
  id: string;
  /** Text to highlight, whitespace-normalized. */
  text: string;
  /** Short badge drawn after the highlighted fragment (a comment number). */
  label: string;
  /** Normalized offset hint from the stored anchor, when one exists. */
  start?: number;
  /** Context around the anchor, used to tell repeated fragments apart. */
  prefix?: string;
  suffix?: string;
};

/**
 * Where a picture path relative to a Markdown *file* is served from: the folder
 * of that file inside the route's root, and the URL that serves a path of the
 * same root. Agent text has no such file — there a relative path is the chat
 * folder's (see `sessionId`) — and a report read in the viewer has no chat.
 */
export type MarkdownImageBase = {
  /** The file's own folder, `/`-separated, relative to the route's root — `reports`. */
  dir: string;
  /** The URL a path of that same root is served from. */
  url: (path: string) => string;
};

type MarkdownContentProps = {
  text: string;
  streaming?: boolean;
  className?: string;
  /** Fragments of this text to highlight (comments anchored to it). */
  annotations?: ReadonlyArray<MarkdownAnnotation>;
  /** The hanging comment body for an annotation, rendered right after its block. */
  renderAnnotation?: (id: string) => ReactNode;
  /** The chat whose folder a local image path is resolved against. */
  sessionId?: string | null;
  /**
   * The Markdown file this text was read from, when it is a file on its own: a
   * picture beside it is the file's folder's, not the chat's. A stage report
   * writes `![](shot.png)` next to itself in the task context, and the viewer
   * that opened it has no chat folder to resolve that against.
   */
  imageBase?: MarkdownImageBase | null;
  /**
   * The message this text is part of — what a failed picture is reported
   * against. Absent outside a message (a plan dialog, a bare render), and then
   * nothing is reported: there is no answer whose link could be wrong.
   */
  messageId?: string | null;
  /**
   * Fit the width the text is given rather than its natural one: code wraps
   * (whatever the reader's wrapping setting says) and a table breaks its cells
   * at their words instead of asking for a sideways scroll — until a table's
   * columns reach their floor, where the table scrolls rather than crushes.
   * A plan is read in a narrow column, so that is where its text lives.
   */
  fitWidth?: boolean;
};

function childrenToPlainText(children: ReactNode): string {
  if (children == null || typeof children === "boolean") return "";
  if (typeof children === "string" || typeof children === "number") return String(children);
  if (Array.isArray(children)) return children.map(childrenToPlainText).join("");
  if (typeof children === "object" && "props" in children) {
    return childrenToPlainText((children as { props?: { children?: ReactNode } }).props?.children);
  }
  return "";
}

/** The Kommersant newspaper is often cited as "Ъ" — expand so it doesn't look like a broken glyph. */
function friendlyLinkLabel(href: string | undefined, children: ReactNode): ReactNode {
  const plain = childrenToPlainText(children).trim();
  if (plain === "Ъ" || plain === "ъ") return "Коммерсантъ";
  if (!plain && href) {
    try {
      const host = new URL(href).hostname.replace(/^www\./, "");
      if (/kommersant/i.test(host)) return "Коммерсантъ";
    } catch {
      // ignore
    }
  }
  return children;
}

/** Text that is nothing but a path on this machine — `C:\work\shot.png`, or one
 *  relative to the chat folder. A web address is not one, however many slashes
 *  it has, and neither is a bare word. */
function isPathText(text: string): boolean {
  // `C:` reads as a scheme and is not one; `https:` is.
  if (/^[a-z][a-z0-9+.-]*:/i.test(text) && !/^[a-z]:[\\/]/i.test(text)) return false;
  return /[\\/]/.test(text);
}

/**
 * The file's own name, when the text is nothing but a path.
 *
 * A link to a file or a picture is written by whoever made that file, so its
 * text is the path the file has: `D:\work\shots\screen.png` in the middle of a
 * sentence is a link the reader cannot find the name in, and the picture beside
 * it is one word wide. The name is what the link says; the path it came from is
 * its tooltip, and stays in the destination.
 */
function pathLabel(text: string): string | null {
  const trimmed = text.trim();
  if (!isPathText(trimmed)) return null;
  const name = lastPathSegment(trimmed);
  return name && name !== trimmed ? name : null;
}

/**
 * The task-context report a link points at, relative to `.acpio/context`, or
 * null. Stage reports live in `reports/`, and the chat folder reaches that
 * folder as `reports/<file>.md`, `.acpio/context/reports/<file>.md` or
 * `.acpio/tasks/<taskId>/reports/<file>.md`. Such a link opens the report in
 * the viewer where the reader leaves remarks for the agent — not the code pane
 * or a browser tab it has no URL for.
 */
function contextReportPath(
  text: string,
  href: string | undefined,
  taskId: string | null,
): string | null {
  if (!taskId) return null;
  const candidates = [isPathText(text) ? text : "", href ?? ""];
  for (const raw of candidates) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    // A web address is not a file link (a Windows drive letter is not a scheme).
    if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^[a-z]:[\\/]/i.test(trimmed)) continue;
    let path = trimmed.replace(/\\/g, "/").split(/[?#]/)[0] ?? "";
    try {
      path = decodeURI(path);
    } catch {
      /* keep the raw spelling */
    }
    path = path.replace(/^\.\//, "");
    const direct = path.match(/^reports\/([^/]+\.(?:md|markdown))$/i);
    if (direct) return `reports/${direct[1]}`;
    const known = path.match(
      /(?:^|\/)\.acpio\/(?:context|tasks\/[^/]+)\/reports\/([^/]+\.(?:md|markdown))$/i,
    );
    if (known) {
      const owner = path.match(/\.acpio\/tasks\/([^/]+)\//i);
      if (owner && owner[1]!.toLowerCase() !== taskId.toLowerCase()) continue;
      return `reports/${known[1]}`;
    }
    // An absolute path straight into the task's context folder.
    if (isAbsolutePath(trimmed) && path.toLowerCase().includes(`/${taskId.toLowerCase()}/`)) {
      const abs = path.replace(/\/{2,}/g, "/").match(/\/reports\/([^/]+\.(?:md|markdown))$/i);
      if (abs) return `reports/${abs[1]}`;
    }
  }
  return null;
}

/** A link in agent text. One that points at a file says the file's name. */
function MarkdownLink({
  href,
  children,
  sessionId,
}: {
  href?: string;
  children?: ReactNode;
  /** The chat whose folder a relative path is resolved against. */
  sessionId?: string | null;
}) {
  const text = childrenToPlainText(children).trim();
  const name = pathLabel(text);
  const cwd = useAppStore((s) =>
    sessionId ? (selectLiveSessionDetail(s, sessionId)?.cwd ?? null) : null,
  );
  const taskId = useReportTaskId(sessionId);
  const openTaskReport = useAppStore((s) => s.openTaskReport);
  /** The path the link names: its own text when that is a path, the destination otherwise. */
  const target = isPathText(text) ? text : (href ?? "");
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={styles.link}
      title={name ? text : undefined}
      onClick={(e) => {
        const report = contextReportPath(text, href, taskId);
        if (report && taskId) {
          e.preventDefault();
          openTaskReport(taskId, report);
          return;
        }
        if (!target) return;
        const abs = isAbsolutePath(target)
          ? target
          : cwd
            ? absoluteFor(cwd, target)
            : "";
        // A file the code pane can show opens there; anything else keeps the
        // link's own behaviour (a new tab, or nothing at all for a path the
        // browser cannot reach).
        if (abs && openFileInEditor({ path: abs, sessionId })) e.preventDefault();
      }}
    >
      {name ?? friendlyLinkLabel(href, children)}
    </a>
  );
}

/** Expand bare (Ъ) citations in plain markdown text. */
function expandSourceCitations(text: string): string {
  return text
    .replace(/\[Ъ\]\((https?:\/\/[^)\s]+)\)/g, "[Коммерсантъ]($1)")
    .replace(/\[ъ\]\((https?:\/\/[^)\s]+)\)/g, "[Коммерсантъ]($1)")
    .replace(/(^|[\s(])Ъ(?=\))/g, "$1Коммерсантъ");
}

/** A picture path markdown cannot read: a bare destination ends at the first
 *  space or `[`, so a screenshot named `Точки доступа_…__[point].png` stayed
 *  text. Angle brackets carry such a path through unchanged. */
function quoteImagePaths(text: string): string {
  return text.replace(/!\[([^\]\n]*)\]\(([^)\n]*)\)/g, (whole, alt: string, dest: string) =>
    /[ \t[\]()]/.test(dest) && !/[<>"']/.test(dest) ? `![${alt}](<${dest}>)` : whole,
  );
}

/**
 * Keep a markdown image's own `src` intact.
 *
 * The agent points at bytes it saved itself, so an image URL is usually a plain
 * path: `C:\work\shot.png`, or one relative to the chat folder. The default
 * transform drops exactly those (a Windows drive reads as an unknown protocol)
 * before any renderer sees them, so `src` passes through and is vetted where it
 * turns into an element. Links keep the default treatment.
 */
const transformUrl: UrlTransform = (url, key) =>
  key === "src" ? url : defaultUrlTransform(url);

/** The markdown pipeline percent-escapes a destination — a Windows path reaches
 *  us as `C:%5Ctmp%5Cshot.png` — and the route wants the plain path. */
function decodePath(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** A path on this machine, as an agent writes one — `file:///C:/shot.png` too. */
function localPath(url: string): string | null {
  const fileUrl = /^file:\/\/(.*)$/i.exec(url);
  if (fileUrl) {
    const rest = decodePath(fileUrl[1] ?? "");
    // `file:///C:/x.png` — the slash before a drive letter is not a path part.
    return /^\/[A-Za-z]:/.test(rest) ? rest.slice(1) : rest;
  }
  // A Windows drive is not a scheme, however much `C:` looks like one.
  if (/^[A-Za-z]:[\\/]/.test(url)) return decodePath(url);
  // Any other scheme (data:, https:, javascript:, …) is not a path.
  return /^[a-z][a-z0-9+.-]+:/i.test(url) ? null : decodePath(url);
}

/** A picture path as its Markdown file wrote it, against that file's folder:
 *  `reports` + `../shots/a.png` → `shots/a.png`. */
function documentPath(dir: string, rel: string): string {
  const parts = dir.replace(/\\/g, "/").split("/").filter(Boolean);
  for (const seg of rel.replace(/\\/g, "/").split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  return parts.join("/");
}

/** Where an image's bytes are: a URL the browser fetches as it stands, or a file
 *  served by this chat's own route (see `/api/sessions/:id/file`) or by the route
 *  the Markdown file itself came from (`imageBase`). */
function imageTarget(
  raw: string,
  sessionId: string | null,
  imageBase: MarkdownImageBase | null,
): string | null {
  const url = raw.trim();
  if (!url) return null;
  if (/^data:image\//i.test(url) || /^https?:\/\//i.test(url)) return url;
  const filePath = localPath(url);
  if (!filePath) return null;
  // A Markdown file's own picture sits beside it, not in the chat folder.
  if (imageBase && !isAbsolutePath(filePath)) {
    return imageBase.url(documentPath(imageBase.dir, filePath));
  }
  if (!sessionId) return null;
  const query = `path=${encodeURIComponent(filePath)}&inline=1`;
  return `/api/sessions/${encodeURIComponent(sessionId)}/file?${query}`;
}

/**
 * The pictures a click started from: the ones the same message already shows,
 * in the order the reader meets them, so ← / → walk that message's pictures
 * instead of the whole chat. A picture outside a message (a plan dialog, a bare
 * render) is its own group of one.
 */
function pictureGroup(node: HTMLImageElement): { pictures: ViewerPicture[]; index: number } {
  const root = node.closest("[data-msg-hotkey]") ?? node.parentElement;
  const nodes = root
    ? Array.from(root.querySelectorAll<HTMLImageElement>(`img[${PICTURE_ATTR}]`))
    : [];
  const list = nodes.length > 0 ? nodes : [node];
  return {
    index: Math.max(0, list.indexOf(node)),
    pictures: list.map((img) => ({
      src: img.getAttribute("src") ?? "",
      alt: img.getAttribute("alt") ?? "",
    })),
  };
}

/**
 * One picture in agent text. A file on this machine is served through the chat's
 * own route; either way the picture is clickable and opens the viewer (see
 * ImageViewer) rather than a bare tab. A source that cannot be shown (no chat
 * around the renderer, a path that 404s) leaves its caption behind instead of a
 * broken box.
 */
export function MarkdownImage({
  src,
  alt,
  sessionId = null,
  messageId = null,
  imageBase = null,
}: {
  src: string;
  alt?: string;
  sessionId?: string | null;
  messageId?: string | null;
  imageBase?: MarkdownImageBase | null;
}) {
  const t = useT();
  const [broken, setBroken] = useState(false);
  const [viewing, setViewing] = useState<{ pictures: ViewerPicture[]; index: number } | null>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const target = imageTarget(src, sessionId ?? null, imageBase);
  // A caption the text did not give is the picture's own path, and a path is not
  // a caption: the reader gets the file's name, the path stays in the tooltip.
  const rawCaption = (alt ?? "").trim() || decodePath(src.trim());
  const shortCaption = pathLabel(rawCaption);
  const caption = shortCaption ?? rawCaption;
  const tooltip = shortCaption ? rawCaption : caption;
  if (!target) {
    return caption ? (
      <span className={styles.imageMissing} title={shortCaption ? rawCaption : undefined}>
        {caption}
      </span>
    ) : null;
  }
  if (broken) {
    return (
      <span className={styles.imageMissing} title={rawCaption}>
        {caption}
      </span>
    );
  }
  return (
    <>
      <button
        type="button"
        className={styles.imageButton}
        title={t("imageViewer.open")}
        aria-label={caption ? `${t("imageViewer.open")}: ${caption}` : t("imageViewer.open")}
        onClick={() => {
          const node = imgRef.current;
          if (node) setViewing(pictureGroup(node));
        }}
      >
        <img
          ref={imgRef}
          // Marks the picture for `pictureGroup`; the value carries nothing.
          data-md-picture=""
          className={styles.image}
          src={target}
          alt={caption}
          title={tooltip}
          loading="lazy"
          onError={() => {
            setBroken(true);
            // The server can prove a dead path or a file it would only serve as
            // a download; the bytes not being the picture they claim is only
            // visible here (see `reportBrokenPicture`).
            reportBrokenPicture(sessionId, messageId, decodePath(src));
          }}
        />
      </button>
      {viewing
        ? createPortal(
            <ImageViewer
              pictures={viewing.pictures}
              startIndex={viewing.index}
              onClose={() => setViewing(null)}
            />,
            document.body,
          )
        : null}
    </>
  );
}

/** Fences this renderer draws itself — anything else stays a code block. */
function matchesChartFence(language?: string | null) {
  const lang = normalizeLang(language);
  return lang === "chart" || lang === "graph";
}

// Stable identity per layout mode — a fresh `components` object every render
// remounts the whole tree.
function makeMarkdownComponents(
  fitWidth: boolean,
  sessionId: string | null,
  messageId: string | null,
): Components {
  return {
    p: ({ children }) => <p className={styles.paragraph}>{children}</p>,
    ul: ({ children }) => <ul className={styles.list}>{children}</ul>,
    ol: ({ children }) => <ol className={styles.list}>{children}</ol>,
    li: ({ children }) => <li className={styles.listItem}>{children}</li>,
    h1: ({ children }) => <h1 className={styles.heading}>{children}</h1>,
    h2: ({ children }) => <h2 className={styles.heading}>{children}</h2>,
    h3: ({ children }) => <h3 className={styles.heading}>{children}</h3>,
    pre: ({ children }) => <>{children}</>,
    code: ({ className: codeClass, children }) => {
      const match = /language-([\w#+-]+)/.exec(codeClass ?? "");
      const value = String(children).replace(/\n$/, "");
      const isBlock = Boolean(match) || value.includes("\n");
      if (!isBlock) {
        return <code className={styles.inlineCode}>{children}</code>;
      }
      // A fence the renderer can draw is drawn; one it cannot read stays code.
      if (matchesChartFence(match?.[1])) {
        const spec = parseChartSpec(value);
        if (spec) return <ChartBlock spec={spec} />;
      }
      return <CodeBlock language={match?.[1]} code={value} forceWrap={fitWidth} />;
    },
    a: ({ href, children }) => (
      <MarkdownLink href={href} sessionId={sessionId}>
        {children}
      </MarkdownLink>
    ),
    blockquote: ({ children }) => (
      <blockquote className={styles.quote}>{children as ReactNode}</blockquote>
    ),
    table: ({ children }) => (
      <div className={styles.tableWrap}>
        <table className={styles.table}>{children}</table>
      </div>
    ),
    thead: ({ children }) => <thead className={styles.thead}>{children}</thead>,
    tbody: ({ children }) => <tbody>{children}</tbody>,
    tr: ({ children }) => <tr className={styles.tr}>{children}</tr>,
    th: ({ children }) => <th className={styles.th}>{children}</th>,
    td: ({ children }) => <td className={styles.td}>{children}</td>,
  };
}

type HastNode = {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
};

const ANNOTATION_BLOCKS = new Set([
  "p",
  "li",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "td",
  "th",
  "blockquote",
]);
const ANNOTATION_CONTAINERS = new Set([
  ...ANNOTATION_BLOCKS,
  "ul",
  "ol",
  "table",
  "thead",
  "tbody",
  "tr",
  "pre",
]);

type BlockTextItem = {
  node: HastNode;
  parent: HastNode;
  value: string;
  segments: Array<{ from: number; to: number; ids: string[]; labels: string[] }>;
};

type AnnotationRange = { start: number; end: number; ids: string[]; labels: string[] };

type AnnotationBlock = {
  node: HastNode;
  items: BlockTextItem[];
  text: string;
  chars: Array<{ item: BlockTextItem; offset: number }>;
  ranges: AnnotationRange[];
  bodies: string[];
};

function collectAnnotationBlock(block: HastNode): AnnotationBlock | null {
  const items: BlockTextItem[] = [];
  const collect = (node: HastNode) => {
    for (const child of node.children ?? []) {
      if (child.type === "text" && typeof child.value === "string") {
        items.push({ node: child, parent: node, value: child.value, segments: [] });
      } else if (child.type === "element" && child.tagName !== "pre") {
        collect(child);
      }
    }
  };
  collect(block);
  if (!items.length) return null;

  let text = "";
  const chars: Array<{ item: BlockTextItem; offset: number }> = [];
  for (const item of items) {
    for (let i = 0; i < item.value.length; i += 1) {
      const ch = item.value[i] ?? "";
      if (/\s/.test(ch)) {
        if (!text || text.endsWith(" ")) continue;
        text += " ";
        chars.push({ item, offset: i });
      } else {
        text += ch;
        chars.push({ item, offset: i });
      }
    }
  }
  while (text.endsWith(" ")) {
    text = text.slice(0, -1);
    chars.pop();
  }
  if (!text) return null;
  return { node: block, items, text, chars, ranges: [], bodies: [] };
}

/**
 * Wrap the block's annotated fragments in `<mark data-plan-note>` plus a
 * `<sup data-plan-note-badge>` after each fragment's last piece — across inline
 * elements (a quote covering `code` or **bold** included), whitespace collapsed
 * the way the reader sees it.
 */
function applyBlockAnnotations(block: AnnotationBlock) {
  if (!block.ranges.length) return;
  // A note left on text that already carries one stays visible: split the
  // text at every range edge, mark each span with all notes covering it, and
  // put every note's badge at its own right edge. Skipping an overlapping
  // quote lost the new note and its hanging body altogether.
  const ranges = block.ranges;
  ranges.sort((a, b) => a.start - b.start || a.end - b.end);
  const bounds = [...new Set(ranges.flatMap((range) => [range.start, range.end]))].sort(
    (a, b) => a - b,
  );
  const spans: Array<{ start: number; end: number; ids: string[]; labels: string[] }> = [];
  for (let i = 0; i + 1 < bounds.length; i += 1) {
    const start = bounds[i]!;
    const end = bounds[i + 1]!;
    if (end <= start) continue;
    const covering = ranges.filter((range) => range.start <= start && range.end >= end);
    if (!covering.length) continue;
    const ids: string[] = [];
    for (const range of covering) {
      for (const id of range.ids) if (!ids.includes(id)) ids.push(id);
    }
    const labels = covering.filter((range) => range.end === end).flatMap((range) => range.labels);
    spans.push({ start, end, ids, labels });
  }
  for (const span of spans) {
    let cursor = span.start;
    while (cursor < span.end) {
      const item = block.chars[cursor]!.item;
      const from = block.chars[cursor]!.offset;
      let to = from;
      while (cursor < span.end && block.chars[cursor]!.item === item) {
        to = block.chars[cursor]!.offset;
        cursor += 1;
      }
      const last = cursor >= span.end;
      item.segments.push({
        from,
        to: to + 1,
        ids: span.ids,
        labels: last ? span.labels : [],
      });
    }
  }

  for (const item of block.items) {
    if (!item.segments.length) continue;
    item.segments.sort((a, b) => a.from - b.from);
    const parent = item.parent;
    const at = parent.children?.indexOf(item.node) ?? -1;
    if (at < 0) continue;
    const out: HastNode[] = [];
    let cursor = 0;
    for (const segment of item.segments) {
      if (segment.from > cursor) {
        out.push({ type: "text", value: item.value.slice(cursor, segment.from) });
      }
      out.push({
        type: "element",
        tagName: "mark",
        properties: { "data-plan-note": segment.ids.join(" ") },
        children: [{ type: "text", value: item.value.slice(segment.from, segment.to) }],
      });
      cursor = segment.to;
      for (const label of segment.labels) {
        out.push({
          type: "element",
          tagName: "sup",
          properties: { "data-plan-note-badge": label },
          children: [{ type: "text", value: label }],
        });
      }
    }
    if (cursor < item.value.length) {
      out.push({ type: "text", value: item.value.slice(cursor) });
    }
    parent.children?.splice(at, 1, ...out);
  }
  // The comment itself hangs in the text right after its last block.
  if (block.bodies.length) {
    const node = block.node;
    node.children = node.children ?? [];
    for (const id of block.bodies) {
      node.children.push({
        type: "element",
        tagName: "span",
        properties: { "data-plan-note-body": id },
        children: [],
      });
    }
  }
}

function annotateMarkdown(tree: HastNode, annotations: ReadonlyArray<MarkdownAnnotation>) {
  if (!annotations.length) return;
  const blocks: AnnotationBlock[] = [];
  const visit = (node: HastNode) => {
    if (node.type === "element" && node.tagName === "pre") return;
    if (
      node.type === "element" &&
      node.tagName &&
      ANNOTATION_BLOCKS.has(node.tagName) &&
      !(node.children ?? []).some(
        (child) =>
          child.type === "element" && child.tagName && ANNOTATION_CONTAINERS.has(child.tagName),
      )
    ) {
      const block = collectAnnotationBlock(node);
      if (block) blocks.push(block);
    }
    for (const child of node.children ?? []) visit(child);
  };
  visit(tree);
  if (!blocks.length) return;

  // A selection can cross paragraph, list and table boundaries: match the
  // quote against the whole document (one space between blocks), then cut the
  // found span back into per-block ranges. Matching inside one block missed
  // every multi-line selection and left its note invisible.
  let doc = "";
  const map: Array<{ block: number; offset: number }> = [];
  blocks.forEach((block, index) => {
    if (doc) {
      doc += " ";
      map.push({ block: -1, offset: -1 });
    }
    for (let offset = 0; offset < block.text.length; offset += 1) {
      doc += block.text[offset]!;
      map.push({ block: index, offset });
    }
  });

  const placed = new Set<string>();
  for (const annotation of annotations) {
    if (placed.has(annotation.id)) continue;
    const quote = annotation.text.replace(/\s+/g, " ").trim();
    if (!quote) continue;
    let start = -1;
    if (
      typeof annotation.start === "number" &&
      annotation.start >= 0 &&
      doc.slice(annotation.start, annotation.start + quote.length) === quote
    ) {
      start = annotation.start;
    }
    if (start < 0) {
      const hits: number[] = [];
      let at = 0;
      while (at <= doc.length - quote.length) {
        const hit = doc.indexOf(quote, at);
        if (hit < 0) break;
        hits.push(hit);
        at = hit + 1;
      }
      if (hits.length === 1) start = hits[0]!;
      else if (hits.length > 1) {
        const prefix = (annotation.prefix ?? "").replace(/\s+/g, " ").trim();
        const suffix = (annotation.suffix ?? "").replace(/\s+/g, " ").trim();
        if (prefix || suffix) {
          const flat = (value: string) => value.replace(/\s+/g, " ").trim();
          const scored = hits.map((pos) => {
            let score = 0;
            if (prefix) {
              const before = flat(doc.slice(Math.max(0, pos - prefix.length - 2), pos));
              if (before === prefix || before.endsWith(prefix)) score += 4;
              else if (prefix.length >= 6 && before.endsWith(prefix.slice(-12))) score += 2;
            }
            if (suffix) {
              const after = flat(
                doc.slice(pos + quote.length, pos + quote.length + suffix.length + 2),
              );
              if (after === suffix || after.startsWith(suffix)) score += 4;
              else if (suffix.length >= 6 && after.startsWith(suffix.slice(0, 12))) score += 2;
            }
            return { pos, score };
          });
          const best = Math.max(...scored.map((s) => s.score));
          const top = scored.filter((s) => s.score === best);
          if (best > 0 && top.length === 1) start = top[0]!.pos;
        } else {
          start = hits[0]!;
        }
      }
    }
    if (start < 0) continue;
    const end = start + quote.length;
    const spans = new Map<number, { start: number; end: number }>();
    let lastBlock = -1;
    for (let at = start; at < end; at += 1) {
      const hit = map[at];
      if (!hit || hit.block < 0) continue;
      const span = spans.get(hit.block);
      if (span) span.end = hit.offset + 1;
      else spans.set(hit.block, { start: hit.offset, end: hit.offset + 1 });
      lastBlock = hit.block;
    }
    if (lastBlock < 0) continue;
    for (const [blockIndex, span] of spans) {
      const block = blocks[blockIndex]!;
      const same = block.ranges.find(
        (range) => range.start === span.start && range.end === span.end,
      );
      const labels = blockIndex === lastBlock ? [annotation.label] : [];
      if (same) {
        same.ids.push(annotation.id);
        same.labels.push(...labels);
      } else {
        block.ranges.push({
          start: span.start,
          end: span.end,
          ids: [annotation.id],
          labels,
        });
      }
    }
    blocks[lastBlock]!.bodies.push(annotation.id);
    placed.add(annotation.id);
  }
  for (const block of blocks) applyBlockAnnotations(block);
}

const remarkPlugins = [remarkGfm];

export const MarkdownContent = memo(function MarkdownContent({
  text,
  streaming = false,
  className,
  sessionId = null,
  messageId = null,
  imageBase = null,
  fitWidth = false,
  annotations,
  renderAnnotation,
}: MarkdownContentProps) {
  // Render the server buffer directly. Each incoming chunk becomes visible
  // immediately; no synthetic typing or delayed catch-up animation.
  const rendered = useMemo(() => quoteImagePaths(expandSourceCitations(text)), [text]);
  // `img` closes over this chat's id, so a path in the text becomes a URL on the
  // chat's own file route. One object per id and layout — a fresh one on every
  // render remounts the whole tree (see the note above the builder).
  const components = useMemo<Components>(() => {
    const base: Components = {
      ...makeMarkdownComponents(fitWidth, sessionId, messageId),
      img: ({ src, alt }) => (
        <MarkdownImage
          src={typeof src === "string" ? src : ""}
          alt={alt}
          sessionId={sessionId}
          messageId={messageId}
          imageBase={imageBase}
        />
      ),
    };
    if (!renderAnnotation) return base;
    return {
      ...base,
      span: ({ node: _node, children, ...props }) => {
        const id = (props as Record<string, unknown>)["data-plan-note-body"];
        if (typeof id === "string" && id) return <>{renderAnnotation(id)}</>;
        return <span {...props}>{children}</span>;
      },
    };
  }, [sessionId, fitWidth, messageId, imageBase, renderAnnotation]);
  const annotationPlugin = useMemo(
    () => () => (tree: unknown) => annotateMarkdown(tree as HastNode, annotations ?? []),
    [annotations],
  );
  if (!text.trim()) return null;

  return (
    <div
      className={`${styles.root}${streaming ? ` ${styles.streaming}` : ""}${fitWidth ? ` ${styles.fitWidth}` : ""}${className ? ` ${className}` : ""}`}
    >
      <div className={styles.body}>
        <ReactMarkdown
          remarkPlugins={remarkPlugins}
          rehypePlugins={annotations?.length ? [annotationPlugin] : undefined}
          urlTransform={transformUrl}
          components={components}
        >
          {rendered}
        </ReactMarkdown>
      </div>
    </div>
  );
});
