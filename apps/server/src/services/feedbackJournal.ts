/**
 * The Markdown feedback journal: a plain, human-readable file the agent can
 * edit with its ordinary file tools. The server parses it tolerantly, keeps
 * stable ids/anchors in HTML comments and serializes it back in one canonical
 * shape; no dedicated agent tool is needed.
 */
import crypto from "node:crypto";
import type {
  FeedbackAnchorDto,
  FeedbackJournalDto,
  FeedbackMessageDto,
  FeedbackThreadDto,
} from "@acpio/shared";

export type FeedbackJournalState = {
  round: number;
  threads: FeedbackThreadDto[];
};

export type AnchorInput = {
  quote: string;
  prefix?: string;
  suffix?: string;
  section?: string;
  start?: number;
};

const CONTEXT_CHARS = 48;
const MAX_TEXT = 20_000;
const THREAD_RE = /^\s*-\s+\[([ xX])\]\s+(r\d+)\b(.*)$/;
const MESSAGE_RE =
  /^\s*-\s+[*_]{0,2}(человек|агент|human|assistant)[*_]{0,2}\s*(?:[·•:-])?\s*(?:круг\s*)?[*_]{0,2}(\d+)[*_]{0,2}\s*:\s*(.*)$/i;
const ANCHOR_RE = /<!--\s*acpio:anchor\s+([A-Za-z0-9_-]+)\s*-->/;
const ROUND_RE = /<!--\s*acpio:feedback\s+round\s*[=:]\s*(\d+)\s*-->/;
const RULES =
  "Правила для агента: отвечай в ветках строками «- агент · круг N: ...». Не меняй чекбоксы [ ]/[x], номера rN и комментарии acpio:anchor.";

export function emptyFeedbackJournal(): FeedbackJournalState {
  return { round: 1, threads: [] };
}

export function flatFeedbackText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function feedbackExcerpt(text: string, max = 140): string {
  const flat = flatFeedbackText(text);
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** The rendered report's text, approximated from its Markdown source: the
 *  same normalization the browser's selection quote goes through. */
export function normalizeReportText(markdown: string): string {
  let text = markdown.replace(/\r\n?/g, "\n");
  text = text.replace(/<!--[\s\S]*?-->/g, " ");
  text = text.replace(/```[^\n]*\n?/g, " ");
  const rows = text.split("\n");
  const kept: string[] = [];
  for (const row of rows) {
    if (/^\s*\|?[\s:|-]+\|?\s*$/.test(row) && row.includes("-")) continue;
    let line = row;
    line = line.replace(/^\s{0,3}#{1,6}\s+/, "");
    line = line.replace(/^\s{0,3}>\s?/, "");
    line = line.replace(/^\s{0,3}(?:[-*+]|\d+[.)])\s+/, "");
    kept.push(line);
  }
  text = kept.join(" ");
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, " ");
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  text = text.replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1");
  text = text.replace(/<[^>]+>/g, " ");
  text = text.replace(/\|/g, " ");
  text = text.replace(/`([^`]+)`/g, "$1");
  text = text.replace(/(\*\*|__|~~|\*)/g, "");
  text = text.replace(/\\([\\`*_{}[\]()#+\-.!])/g, "$1");
  return flatFeedbackText(text);
}

export function reportRevision(text: string): string {
  return crypto.createHash("sha256").update(text).digest("hex").slice(0, 16);
}

function normalizeAffix(value: string | undefined): string {
  return flatFeedbackText(value ?? "");
}

function occurrences(text: string, quote: string): number[] {
  const out: number[] = [];
  if (!quote) return out;
  let at = 0;
  while (at <= text.length - quote.length) {
    const hit = text.indexOf(quote, at);
    if (hit < 0) break;
    out.push(hit);
    at = hit + 1;
  }
  return out;
}

function sectionOf(markdown: string, quote: string): string {
  const flatRaw = markdown.replace(/\r\n?/g, "\n");
  const at = flatRaw.indexOf(quote);
  const before = at >= 0 ? flatRaw.slice(0, at) : flatRaw;
  const headings = Array.from(before.matchAll(/^#{1,6}\s+(.+?)\s*#*\s*$/gm)).map((m) => m[1]!.trim());
  return headings.slice(-3).join(" → ");
}

function prefixAt(plain: string, start: number): string {
  return flatFeedbackText(plain.slice(Math.max(0, start - CONTEXT_CHARS), start));
}

function suffixAt(plain: string, end: number): string {
  return flatFeedbackText(plain.slice(end, end + CONTEXT_CHARS));
}

function scoreCandidate(
  plain: string,
  pos: number,
  quoteLength: number,
  anchor: { prefix?: string; suffix?: string; start?: number },
): number {
  let score = 0;
  const prefix = normalizeAffix(anchor.prefix);
  if (prefix) {
    const before = flatFeedbackText(plain.slice(Math.max(0, pos - prefix.length - 2), pos));
    if (before === prefix || before.endsWith(prefix)) score += 4;
    else if (prefix.length >= 6 && before.endsWith(prefix.slice(-Math.min(12, prefix.length)))) score += 2;
  }
  const suffix = normalizeAffix(anchor.suffix);
  if (suffix) {
    const after = flatFeedbackText(
      plain.slice(pos + quoteLength, pos + quoteLength + suffix.length + 2),
    );
    if (after === suffix || after.startsWith(suffix)) score += 4;
    else if (suffix.length >= 6 && after.startsWith(suffix.slice(0, Math.min(12, suffix.length)))) score += 2;
  }
  if (typeof anchor.start === "number" && anchor.start >= 0) {
    const dist = Math.abs(pos - anchor.start);
    if (dist <= 2) score += 1;
    else if (dist <= 24) score += 0;
  }
  return score;
}

function pickOccurrence(
  plain: string,
  quote: string,
  anchor: { prefix?: string; suffix?: string; start?: number },
  requireContextForDuplicates: boolean,
): number | null {
  const hits = occurrences(plain, quote);
  if (!hits.length) return null;
  if (hits.length === 1) return hits[0]!;
  if (!requireContextForDuplicates) return hits[0]!;
  const scored = hits.map((pos) => ({
    pos,
    score: scoreCandidate(plain, pos, quote.length, anchor),
  }));
  const max = Math.max(...scored.map((s) => s.score));
  if (max <= 0) return null;
  const top = scored.filter((s) => s.score === max);
  if (top.length === 1 && max >= 2) return top[0]!.pos;
  return null;
}

function detachedAnchor(
  quote: string,
  rev: string,
  prefix: string,
  suffix: string,
  section: string,
  start = 0,
  end = 0,
): FeedbackAnchorDto {
  return {
    quote,
    prefix,
    suffix,
    section,
    rev,
    start,
    end,
    detached: true,
  };
}

/** A new selection's anchor in the current report revision. */
export function makeFeedbackAnchor(reportText: string, input: AnchorInput): FeedbackAnchorDto {
  const quote = flatFeedbackText(input.quote).slice(0, 4000);
  const rev = reportRevision(reportText);
  const prefix = normalizeAffix(input.prefix).slice(-CONTEXT_CHARS);
  const suffix = normalizeAffix(input.suffix).slice(0, CONTEXT_CHARS);
  const plain = normalizeReportText(reportText);
  if (!quote) return detachedAnchor("", rev, prefix, suffix, input.section ?? "");
  const pos = pickOccurrence(
    plain,
    quote,
    { prefix, suffix, ...(input.start != null ? { start: input.start } : {}) },
    true,
  );
  if (pos === null) {
    return detachedAnchor(quote, rev, prefix, suffix, input.section ?? "");
  }
  const end = pos + quote.length;
  return {
    quote,
    prefix: prefixAt(plain, pos),
    suffix: suffixAt(plain, end),
    section: input.section?.trim() || sectionOf(reportText, quote),
    rev,
    start: pos,
    end,
    detached: false,
  };
}

/** Re-anchor a stored anchor against a possibly edited report revision. Same
 *  offsets win when they still carry the quote; otherwise context + revision
 *  choose a unique occurrence; ambiguity or removal becomes `detached` — a
 *  remark is never silently attached to another same-looking fragment. */
export function reconcileFeedbackAnchor(
  anchor: FeedbackAnchorDto,
  reportText: string,
): FeedbackAnchorDto {
  const plain = normalizeReportText(reportText);
  const rev = reportRevision(reportText);
  const quote = flatFeedbackText(anchor.quote);
  if (!quote) return { ...anchor, detached: true };
  if (
    !anchor.detached &&
    anchor.rev === rev &&
    anchor.start >= 0 &&
    anchor.end >= anchor.start &&
    plain.slice(anchor.start, anchor.end) === quote
  ) {
    return {
      ...anchor,
      quote,
      rev,
      prefix: prefixAt(plain, anchor.start),
      suffix: suffixAt(plain, anchor.end),
      detached: false,
    };
  }
  const pos = pickOccurrence(
    plain,
    quote,
    { prefix: anchor.prefix, suffix: anchor.suffix, start: anchor.start },
    true,
  );
  if (pos === null) {
    return { ...anchor, quote, detached: true };
  }
  const end = pos + quote.length;
  return {
    quote,
    prefix: prefixAt(plain, pos),
    suffix: suffixAt(plain, end),
    section: sectionOf(reportText, quote) || anchor.section,
    rev,
    start: pos,
    end,
    detached: false,
  };
}

export function reconcileFeedbackJournal(
  journal: FeedbackJournalState,
  reportText: string,
): FeedbackJournalState {
  return {
    round: journal.round,
    threads: journal.threads.map((thread) =>
      thread.anchor
        ? { ...thread, anchor: reconcileFeedbackAnchor(thread.anchor, reportText) }
        : thread,
    ),
  };
}

function encodeAnchor(anchor: FeedbackAnchorDto): string {
  return Buffer.from(JSON.stringify(anchor), "utf8").toString("base64url");
}

function decodeAnchor(raw: string): FeedbackAnchorDto | null {
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as Partial<FeedbackAnchorDto>;
    if (
      typeof parsed.quote !== "string" ||
      typeof parsed.prefix !== "string" ||
      typeof parsed.suffix !== "string" ||
      typeof parsed.rev !== "string" ||
      typeof parsed.start !== "number" ||
      typeof parsed.end !== "number"
    ) {
      return null;
    }
    return {
      quote: parsed.quote,
      prefix: parsed.prefix,
      suffix: parsed.suffix,
      section: typeof parsed.section === "string" ? parsed.section : "",
      rev: parsed.rev,
      start: parsed.start,
      end: parsed.end,
      detached: parsed.detached === true,
    };
  } catch {
    return null;
  }
}

function parseQuoteTitle(rest: string): string | null {
  const match = rest.match(/«([\s\S]*?)»/);
  return match ? flatFeedbackText(match[1] ?? "") : null;
}

/** Parse the canonical journal, while staying tolerant of small agent edits
 *  (reply lines, changed spacing, missing metadata). */
export function parseFeedbackJournal(markdown: string): FeedbackJournalState {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const roundMatch = markdown.match(ROUND_RE);
  let round = roundMatch ? Math.max(1, Number(roundMatch[1])) : 1;
  const threads: FeedbackThreadDto[] = [];
  let current: FeedbackThreadDto | null = null;
  let currentMessage: FeedbackMessageDto | null = null;
  let currentRawLines: string[] = [];

  const flushMessage = () => {
    if (!current || !currentMessage) return;
    const tail = currentRawLines.map((line) => line.trim()).filter(Boolean);
    if (tail.length) {
      currentMessage.text = [currentMessage.text, ...tail].filter(Boolean).join("\n");
    }
    currentRawLines = [];
  };

  for (const line of lines) {
    const header = line.match(THREAD_RE);
    if (header) {
      flushMessage();
      const resolved = header[1]!.toLowerCase() === "x";
      const id = header[2]!;
      const rest = header[3] ?? "";
      const b64 = rest.match(ANCHOR_RE)?.[1];
      const anchor = b64 ? decodeAnchor(b64) : null;
      const quote = anchor?.quote ?? parseQuoteTitle(rest);
      current = { id, resolved, quote, anchor, messages: [] };
      currentMessage = null;
      threads.push(current);
      continue;
    }
    if (!current) continue;
    if (/^\s*<!--/.test(line)) continue;
    const message = line.match(MESSAGE_RE);
    if (message) {
      flushMessage();
      const role = /^(человек|human)$/i.test(message[1]!) ? "human" : "agent";
      const msgRound = Math.max(1, Number(message[2]) || round);
      if (msgRound > round) round = msgRound;
      currentMessage = { role, round: msgRound, text: message[3] ?? "" };
      current.messages.push(currentMessage);
      continue;
    }
    if (!line.trim()) {
      flushMessage();
      currentMessage = null;
      continue;
    }
    if (currentMessage) {
      currentRawLines.push(line);
    }
  }
  flushMessage();

  if (threads.length) {
    const maxRound = threads.flatMap((t) => t.messages.map((m) => m.round));
    if (maxRound.length) round = Math.max(round, ...maxRound);
    return { round, threads };
  }

  // Old snapshots were just bullet lines under a heading. Keep them readable
  // as general remarks instead of losing a person's remarks on upgrade.
  const legacy: FeedbackThreadDto[] = [];
  let seq = 1;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("<!--")) continue;
    if (/^Стадия\s+«/.test(line)) continue;
    const bullet = line.match(/^-\s+(.*)$/);
    const body = bullet ? bullet[1]!.trim() : line;
    if (!body) continue;
    const quoted = body.match(/^«([^»]*)»:\s*(.*)$/);
    legacy.push({
      id: `r${seq++}`,
      resolved: false,
      quote: quoted ? flatFeedbackText(quoted[1]!) : null,
      anchor: null,
      messages: [{ role: "human", round: 1, text: quoted ? quoted[2]! : body }],
    });
  }
  if (legacy.length) return { round: 1, threads: legacy };
  return { round, threads: [] };
}

function indentMessageLines(text: string): string {
  const parts = text.replace(/\r\n?/g, "\n").split("\n");
  const first = parts[0] ?? "";
  const rest = parts.slice(1).map((line) => `    ${line}`);
  return [first, ...rest].join("\n");
}

/** Canonical journal bytes: human-readable checkboxes/messages plus hidden
 *  metadata for ids, rounds and anchors. */
export function renderFeedbackJournal(journal: FeedbackJournalDto): string {
  const lines: string[] = [
    `# Замечания к ${journal.file}`,
    "",
    `<!-- acpio:feedback round=${journal.round} -->`,
    `<!-- acpio:feedback-rules ${RULES} -->`,
    "",
  ];
  for (const thread of journal.threads) {
    const quote = thread.anchor?.quote ?? thread.quote;
    const title = quote ? `«${feedbackExcerpt(quote, 90)}»` : "общее";
    const anchor = thread.anchor ? ` <!-- acpio:anchor ${encodeAnchor(thread.anchor)} -->` : "";
    lines.push(`- [${thread.resolved ? "x" : " "}] ${thread.id} · ${title}${anchor}`);
    for (const message of thread.messages) {
      const who = message.role === "human" ? "человек" : "агент";
      lines.push(`  - ${who} · круг ${message.round}: ${indentMessageLines(message.text)}`);
    }
    lines.push("");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

export function nextFeedbackThreadId(threads: readonly FeedbackThreadDto[]): string {
  let max = 0;
  for (const thread of threads) {
    const match = thread.id.match(/^r(\d+)$/);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `r${max + 1}`;
}

export type JournalOutcome =
  | { ok: true; journal: FeedbackJournalState; thread?: FeedbackThreadDto }
  | { ok: false; error: string };

function cleanRemark(text: string): { ok: true; text: string } | { ok: false; error: string } {
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, error: "пустое замечание" };
  if (trimmed.length > MAX_TEXT) return { ok: false, error: `замечание длиннее ${MAX_TEXT} знаков` };
  return { ok: true, text: trimmed };
}

export function addFeedbackThread(
  journal: FeedbackJournalState,
  reportText: string,
  input: AnchorInput & { text: string },
): JournalOutcome & { thread?: FeedbackThreadDto } {
  const clean = cleanRemark(input.text);
  if (!clean.ok) return clean;
  const quoteInput = flatFeedbackText(input.quote ?? "");
  const anchor = quoteInput
    ? makeFeedbackAnchor(reportText, {
        quote: quoteInput,
        prefix: input.prefix,
        suffix: input.suffix,
        section: input.section,
        start: input.start,
      })
    : null;
  const thread: FeedbackThreadDto = {
    id: nextFeedbackThreadId(journal.threads),
    resolved: false,
    quote: anchor?.quote ?? null,
    anchor,
    messages: [{ role: "human", round: journal.round, text: clean.text }],
  };
  return {
    ok: true,
    thread,
    journal: { round: journal.round, threads: [...journal.threads, thread] },
  };
}

export function editFeedbackThread(
  journal: FeedbackJournalState,
  threadId: string,
  text: string,
): JournalOutcome {
  const clean = cleanRemark(text);
  if (!clean.ok) return clean;
  const thread = journal.threads.find((t) => t.id === threadId);
  if (!thread) return { ok: false, error: `ветки ${threadId} нет` };
  if (thread.messages.some((m) => m.role === "agent")) {
    return { ok: false, error: "агент уже ответил — добавь уточнение" };
  }
  const human = [...thread.messages].reverse().find((m) => m.role === "human");
  if (!human) return { ok: false, error: "в ветке нет замечания человека" };
  human.text = clean.text;
  return { ok: true, journal };
}

export function deleteFeedbackThread(
  journal: FeedbackJournalState,
  threadId: string,
): JournalOutcome {
  const thread = journal.threads.find((t) => t.id === threadId);
  if (!thread) return { ok: false, error: `ветки ${threadId} нет` };
  if (thread.messages.some((m) => m.role === "agent")) {
    return { ok: false, error: "агент уже ответил — ветку нельзя удалить" };
  }
  return {
    ok: true,
    journal: { round: journal.round, threads: journal.threads.filter((t) => t.id !== threadId) },
  };
}

export function replyFeedbackThread(
  journal: FeedbackJournalState,
  threadId: string,
  text: string,
): JournalOutcome {
  const clean = cleanRemark(text);
  if (!clean.ok) return clean;
  const thread = journal.threads.find((t) => t.id === threadId);
  if (!thread) return { ok: false, error: `ветки ${threadId} нет` };
  thread.resolved = false;
  thread.messages.push({ role: "human", round: journal.round, text: clean.text });
  return { ok: true, journal, thread };
}

export function resolveFeedbackThread(
  journal: FeedbackJournalState,
  threadId: string,
): JournalOutcome {
  const thread = journal.threads.find((t) => t.id === threadId);
  if (!thread) return { ok: false, error: `ветки ${threadId} нет` };
  thread.resolved = true;
  return { ok: true, journal, thread };
}

export function reopenFeedbackThread(
  journal: FeedbackJournalState,
  threadId: string,
  text?: string,
): JournalOutcome {
  const thread = journal.threads.find((t) => t.id === threadId);
  if (!thread) return { ok: false, error: `ветки ${threadId} нет` };
  const clean = cleanRemark(text?.trim() ? text : "Вернуть в работу");
  if (!clean.ok) return clean;
  thread.resolved = false;
  thread.messages.push({ role: "human", round: journal.round, text: clean.text });
  return { ok: true, journal, thread };
}

export function incrementFeedbackRound(journal: FeedbackJournalState): FeedbackJournalState {
  return { round: journal.round + 1, threads: journal.threads };
}
