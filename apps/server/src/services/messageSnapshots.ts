import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { IMAGE_MIME } from "./imageTypes.js";
import { ATTACH_DIR } from "./attachmentUpload.js";

/** Folder under a chat's attachment dir where the pictures of one message live. */
export const SNAPSHOT_DIR = "snapshots";

/**
 * Ceiling on one kept picture. The bytes are copied into the chat's own folder,
 * so a file that is not really a screenshot must not be dragged along by a
 * mention — a picture above this size keeps its path and its caption.
 */
const MAX_SNAPSHOT_BYTES = 32 * 1024 * 1024;

/** A markdown image, the shape the reader parses: `![alt](dest)`. */
const IMAGE_REF = /!\[([^\]\n]*)\]\(([^)\n]*)\)/g;

/** A picture an answer pointed at that the reader will not see. */
export type BrokenPicture = {
  /** The destination as the answer wrote it — a relative path stays relative. */
  path: string;
  /**
   * No file behind the path; a file the route only downloads; or a file that
   * looks like a picture and that the reader's browser still could not draw
   * (the only one of the three no check here can prove — see the route below).
   */
  reason: "missing" | "notImage" | "unreadable";
};

/**
 * Why this chat cannot draw the file a picture names — null when it can.
 *
 * The judgement is the file route's own (`/api/sessions/:id/file`): it reads a
 * file in place and inlines only the types `IMAGE_MIME` names, the same set a
 * browser draws. A path with nothing behind it is a 404, a folder is not a file,
 * and a foreign extension is served as a download an `<img>` cannot draw.
 */
export async function pictureFailure(
  file: string,
  cwd: string,
): Promise<"missing" | "notImage" | null> {
  const source = path.isAbsolute(file) ? path.resolve(file) : path.resolve(cwd, file);
  // Read from disk before judging the name: a file that is gone is the more
  // exact answer, and `notes.txt` that was never written is both.
  let isFile = true;
  try {
    isFile = (await stat(source)).isFile();
  } catch {
    isFile = false;
  }
  if (!isFile) return "missing";
  return IMAGE_MIME[path.extname(source).slice(1).toLowerCase()] ? null : "notImage";
}

function decodePath(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * The path an image's destination names — `file:///C:/x.png`, a Windows drive,
 * or one relative to the chat folder. The web client resolves a destination the
 * same way; a scheme that is not a file (`data:`, `https:`) is not a path and
 * is left to the browser.
 */
export function localPathOf(dest: string): string | null {
  const trimmed = dest.trim();
  const url =
    trimmed.startsWith("<") && trimmed.endsWith(">") ? trimmed.slice(1, -1).trim() : trimmed;
  if (!url) return null;
  const fileUrl = /^file:\/\/(.*)$/i.exec(url);
  if (fileUrl) {
    const rest = decodePath(fileUrl[1] ?? "");
    // `file:///C:/x.png` — the slash before a drive letter is not a path part.
    return /^\/[A-Za-z]:/.test(rest) ? rest.slice(1) : rest;
  }
  if (/^[A-Za-z]:[\\/]/.test(url)) return decodePath(url);
  return /^[a-z][a-z0-9+.-]+:/i.test(url) ? null : decodePath(url);
}

/**
 * The answer without the markdown it only talks about.
 *
 * A fenced block or a code span holding an image example is prose about markdown,
 * not a picture the reader is shown — and this repository's chats are full of
 * them, because its own answers and docs quote markdown. Reporting one would
 * tell the model about a caption nobody saw.
 */
function shownText(text: string): string {
  return text.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
}

/**
 * The pictures an answer points at that the reader cannot see.
 *
 * Every destination reaches the chat as a URL on this chat's own file route
 * (see `/api/sessions/:id/file`), so the failures `pictureFailure` names are
 * exactly the ones that leave a caption behind. These are the failures the
 * server can prove on its own — a URL the browser fetches itself (`https:`,
 * `data:`) is left alone, because a check here would be a guess. What a browser
 * proves and the disk does not (bytes that are not the picture they claim) is
 * reported from the chat itself, and arrives as `unreadable`.
 */
export async function brokenPictures(text: string, cwd: string): Promise<BrokenPicture[]> {
  const out: BrokenPicture[] = [];
  const seen = new Set<string>();
  for (const ref of shownText(text).matchAll(IMAGE_REF)) {
    const local = localPathOf(ref[2] ?? "");
    if (!local) continue;
    const reason = await pictureFailure(local, cwd);
    if (!reason) continue;
    const key = `${reason}:${local}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ path: local, reason });
  }
  return out;
}

/** A file name for the copy: the original's, stripped of what a path rejects. */
function snapshotName(index: number, sourcePath: string): string {
  const ext = path.extname(sourcePath).slice(1).toLowerCase();
  const stem = path
    .basename(sourcePath, path.extname(sourcePath))
    .replace(/[\\/:*?"<>|\s]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80);
  return `${index}-${stem || "picture"}.${ext}`;
}

/**
 * Keep the pictures an answer shows, so a message reads the same later.
 *
 * A markdown image is a path, and a path is not a version: the agent saves
 * `shot.png` again, or deletes it, and every message that ever pointed at it
 * changes with the file — the reader loses what the answer actually showed, and
 * the same bytes reappear under a message that never produced them. Copying the
 * picture once, into `<cwd>/.acpio-attachments/<session>/snapshots/<message>/`,
 * and pointing the text at the copy makes the message own its picture: the
 * original can be overwritten or deleted and the answer stays what it was.
 *
 * Runs when the answer is final (see `snapshotTurnImages`), so the bytes copied
 * are the ones the agent had just saved. A destination already pointing into
 * the snapshot tree, a scheme the browser fetches itself, a file that is gone,
 * not an image, or too large — all keep their text untouched.
 */
export async function snapshotMessageImages(input: {
  sessionId: string;
  cwd: string;
  messageId: string;
  text: string;
}): Promise<string> {
  const refs = [...input.text.matchAll(IMAGE_REF)];
  if (refs.length === 0) return input.text;

  const cwd = path.resolve(input.cwd);
  const keptRoot = path.join(cwd, ATTACH_DIR, input.sessionId, SNAPSHOT_DIR);
  const dir = path.join(keptRoot, input.messageId);
  let out = input.text;

  // Back to front: a rewrite must not shift the offsets of the matches before it.
  for (let i = refs.length - 1; i >= 0; i--) {
    const ref = refs[i]!;
    const local = localPathOf(ref[2] ?? "");
    if (!local) continue;
    const source = path.isAbsolute(local) ? path.resolve(local) : path.resolve(cwd, local);
    // Already a copy — the second pass over the same answer changes nothing.
    if (source.startsWith(keptRoot + path.sep)) continue;
    const ext = path.extname(source).slice(1).toLowerCase();
    if (!IMAGE_MIME[ext]) continue;

    const name = snapshotName(i + 1, source);
    const kept = path.join(dir, name);
    try {
      const info = await stat(source);
      if (!info.isFile() || info.size === 0 || info.size > MAX_SNAPSHOT_BYTES) continue;
      await mkdir(dir, { recursive: true });
      await writeFile(kept, await readFile(source), { flag: "wx" });
    } catch (err) {
      // A copy that already exists is this message's own earlier pass; every
      // other failure (gone, unreadable, full disk) leaves the text alone.
      if ((err as NodeJS.ErrnoException)?.code !== "EEXIST") continue;
    }
    const rel = path.relative(cwd, kept).split(path.sep).join("/");
    const at = ref.index ?? 0;
    out = `${out.slice(0, at)}![${ref[1] ?? ""}](${rel})${out.slice(at + ref[0].length)}`;
  }
  return out;
}
