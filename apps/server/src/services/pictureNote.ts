import { eq } from "drizzle-orm";
import type { AppLocale } from "@acpio/shared";
import { t } from "@acpio/i18n";
import { db } from "../db/client.js";
import { sessions } from "../db/schema.js";
import type { BrokenPicture } from "./messageSnapshots.js";

/** Pictures one note names. An answer pointing at a folder's worth of files
 *  needs a rule, not a list — the cap keeps the tail of a later turn cheap. */
const MAX_LISTED = 8;

/** Failures the mailbox keeps between the answer and the next turn: the list
 *  above plus what a report from the chat adds (see `addBrokenPictures`). */
const MAX_STORED = 32;

/** How each failure reads to the model. */
const REASON_KEY = {
  missing: "agent.pictureNoteMissing",
  notImage: "agent.pictureNoteNotImage",
  unreadable: "agent.pictureNoteUnreadable",
} as const;

/**
 * What a turn says about the pictures the previous answer pointed at and the
 * reader could not see (see `brokenPictures` and `POST /picture-failed`).
 *
 * It rides the reader's next turn, after their own words, and never the head:
 * the head is the bytes the provider caches (AGENTS.md), and a dead path is
 * known only after the answer that wrote it was finished — merging it in would
 * bill the whole history again. The transcript keeps the reader's own text, the
 * way the column note does (`TurnOpts.columnNote`), because nobody typed this.
 *
 * The words are the model's own way back: the failure is named with the path it
 * wrote, and with what to do about it — re-save the picture and point at that
 * file, or say the file is gone. When every picture showed, the note is the
 * empty string and costs nothing.
 */
export function pictureNoteText(
  broken: readonly BrokenPicture[],
  cwd: string,
  locale: AppLocale,
): string {
  // The same dead path may be written twice — in two parts of one answer, or in
  // two pictures of the same file. The model needs it once.
  const unique = broken.filter(
    (ref, index) =>
      broken.findIndex((other) => other.path === ref.path && other.reason === ref.reason) === index,
  );
  if (!unique.length) return "";
  const shown = unique
    .slice(0, MAX_LISTED)
    .map((ref) => `- \`${ref.path}\` — ${t(locale, REASON_KEY[ref.reason])}`);
  const rest = unique.length - shown.length;
  return [
    t(locale, "agent.pictureNote"),
    ...shown,
    ...(rest > 0 ? [t(locale, "agent.pictureNoteMore", { count: rest })] : []),
    "",
    t(locale, "agent.pictureNoteHint", { cwd }),
  ].join("\n");
}

/** The failures waiting for this chat's next turn — `[]` when nothing broke. */
async function storedPictures(sessionId: string): Promise<BrokenPicture[]> {
  const rows = await db
    .select({ note: sessions.pictureNote })
    .from(sessions)
    .where(eq(sessions.id, sessionId))
    .limit(1);
  const raw = (rows[0]?.note ?? "").trim();
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (ref): ref is BrokenPicture =>
        !!ref &&
        typeof ref === "object" &&
        typeof (ref as BrokenPicture).path === "string" &&
        typeof (ref as BrokenPicture).reason === "string" &&
        (ref as BrokenPicture).reason in REASON_KEY,
    );
  } catch {
    // A row written by something else is nothing this note can read.
    return [];
  }
}

/**
 * Add what this answer's pictures did to the note the next turn carries.
 *
 * Two doors lead here: the answer's own final pass, which can prove a dead path
 * or a file the route will only download (`brokenPictures`), and the chat page,
 * which reports the one failure the disk cannot show — a file that looks like a
 * picture and that the browser still could not draw. Both land in one list,
 * deduplicated, so a picture is named once however many ways it failed.
 */
export async function addBrokenPictures(
  sessionId: string,
  refs: readonly BrokenPicture[],
): Promise<void> {
  if (!refs.length) return;
  const merged = [...(await storedPictures(sessionId))];
  for (const ref of refs) {
    if (merged.some((seen) => seen.path === ref.path && seen.reason === ref.reason)) continue;
    merged.push({ path: ref.path, reason: ref.reason });
  }
  await db
    .update(sessions)
    .set({ pictureNote: JSON.stringify(merged.slice(0, MAX_STORED)) })
    .where(eq(sessions.id, sessionId));
}

/**
 * The note this chat's next turn should carry, claimed by reading it.
 *
 * Claimed before the turn reaches the agent, like the column's instructions
 * (`boardColumnNoteOnce`): a prompt that dies on its way there loses its note —
 * the reader's next words still describe the same broken picture — while a
 * claim written after would let two quick prompts repeat it. The words are
 * written here rather than where the failure was found, so they arrive in the
 * language the reader uses now.
 */
export async function takePictureNote(
  sessionId: string,
  cwd: string,
  locale: AppLocale,
): Promise<string | null> {
  const kept = await storedPictures(sessionId);
  if (!kept.length) return null;
  await db.update(sessions).set({ pictureNote: "" }).where(eq(sessions.id, sessionId));
  return pictureNoteText(kept, cwd, locale) || null;
}
