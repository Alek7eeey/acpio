import { isStepCount, streamText, type ModelMessage, type ToolSet } from "ai";
import { isContextDriftStop } from "./wireLog.js";

/** Model instance accepted by `streamText` — derived, never re-declared. */
export type TurnModel = Parameters<typeof streamText>[0]["model"];

export type TurnStopReason = "end_turn" | "stop_sequence" | "max_tokens" | "refusal";

export interface TurnOptions {
  model: TurnModel;
  system: string;
  /** Already pruned for the context window — see {@link pruneMessages}. */
  messages: ModelMessage[];
  tools: ToolSet;
  abortSignal: AbortSignal;
  /** One ACP `session/update` payload, session-scoped by the caller. */
  emit: (update: Record<string, unknown>) => void;
  /** Context window of the active model, for the usage chip. */
  contextWindow: number;
  /** Step ceiling for this turn, for the caller's wrap-up flow — see
   * {@link runTurn}'s `stepBudgetHit`. Defaults to {@link MAX_TOOL_STEPS}. */
  maxSteps?: number;
  /** Cap on one step's answer, tokens. 0 = the provider default; unset =
   * {@link MAX_OUTPUT_TOKENS}. */
  maxOutputTokens?: number;
  /**
   * Per-step cap on private reasoning, characters (0/unset = off). Crossing
   * it aborts the model call mid-think: the reasoning already streamed rides
   * into the history as the step's partial thinking, and the caller's
   * continuation carries the turn on with a reminder. The fuse stands down
   * once the step starts acting — a half-streamed tool call or answer is
   * never torn apart by a thinking cap.
   */
  reasoningLimitChars?: number;
  /**
   * Drain messages the host asked for mid-turn (`session/steer`). The loop
   * calls it before every model call and folds whatever comes back into that
   * call — acking each once it really joined a prompt.
   */
  takeSteer?: () => Array<{ message: ModelMessage; ack: () => void }>;
  /**
   * The host's own compaction between steps of this turn. The loop hands it the
   * view the next step would send and what the provider billed for the last
   * one, and uses whatever comes back — a digest written by the model, the same
   * pass a turn boundary runs. `undefined` (or the view itself) leaves the step
   * untouched; the loop never rewrites the history on its own.
   */
  compactBetweenSteps?: (view: ModelMessage[], billed: number) => Promise<ModelMessage[] | undefined>;
  /**
   * How often to tick `session/update: heartbeat` while a tool runs — the
   * host's idle ceiling counts silence, so a tool quiet for minutes must
   * still prove the agent is alive. Unset = {@link HEARTBEAT_MS}; tests
   * shrink it.
   */
  heartbeatMs?: number;
  /**
   * Pictures a tool handed back this turn, keyed by the call that returned them.
   * {@link attachToolImages} puts each one into a user message right after its
   * tool result — both for the calls the SDK makes next (the turn reads its own
   * render) and for the response the caller stores.
   */
  toolImages?: Map<string, ToolImagePart[]>;
  /**
   * Store this much of the turn, now. Called after every step with the messages
   * that step produced (folded with the steers that landed in front of it), so a
   * turn that has already acted is on disk before it ends.
   *
   * A turn settles its history only at the end — and the end may never come: the
   * process dies, the server restarts, or the agent parks on a question for
   * minutes and the transport is rebuilt under it. Everything the turn did then
   * leaves the history it resumes from, and the work is gone from the model's
   * memory while its files sit on disk (chat 0be3205c: a 484-message request
   * followed by a 479-message one built from a transcript that never saw the
   * three tool calls, the file it wrote or the job it started).
   */
  storeStep?: (messages: ModelMessage[]) => void;
}

export interface TurnOutcome {
  /** Messages this turn produced — append them to the stored history. */
  response: ModelMessage[];
  stopReason: TurnStopReason;
  /** Model-call failure: output is already produced and must be persisted. */
  failure?: Error;
  /**
   * The turn's step was cut off before it answered: the model stopped on
   * reasoning alone, or the harness's own output cap cut it mid-answer. The
   * chain is broken, not finished — the caller continues it instead of ending
   * the turn on a step the user cannot act on.
   */
  truncated?: boolean;
  /** The turn ended on the caller's step ceiling, not the model stopping —
   * the work is still in flight. See {@link WRAP_UP_STEPS}. */
  stepBudgetHit?: boolean;
  /** Model calls this turn made. A caller that hands the turn a fixed budget
   * across several runs (a child's continuation) subtracts this from it —
   * otherwise every run gets the full budget and the announced number lies. */
  steps?: number;
  /** The step's reasoning crossed {@link TurnOptions.reasoningLimitChars}:
   * the model call was cut mid-think and `response` ends with the partial
   * reasoning. Not an answer — the caller continues the turn with a reminder
   * instead of ending it on a step the model never acted on. */
  reasoningLimitHit?: boolean;
  /** Mid-turn messages folded into the stream, each with the history index it
   * belongs at — splice them into `response` to keep a truthful transcript. */
  injected?: Array<{ at: number; message: ModelMessage }>;
  /** How many of the turn's messages `storeStep` already took, counted from the
   * head of the folded response. The caller appends only what is left — a turn
   * stored as it ran must not be stored again at the end. */
  stored?: number;
  /** The caller cancelled the turn. `response` still carries every step the
   * provider already answered — those messages are the head of the next
   * request, so the caller must store them before ending the turn. */
  cancelled?: boolean;
}

/**
 * Keep only the newest messages that fit. Whole user-turn groups are dropped so
 * history never starts mid-tool-call — the SDK rejects a tool message whose
 * assistant call is missing, and a model misreads a truncated thread.
 * Estimation is chars/4 with a 20% safety margin: rough but one-directional.
 * `thresholdPercent` is where the caller wants the view to land — 80 by default,
 * the same line the compaction trigger uses.
 */
export function pruneMessages(
  messages: ModelMessage[],
  contextWindow: number,
  thresholdPercent = 80,
): ModelMessage[] {
  if (!(contextWindow > 0)) return messages;
  return keepNewestWithin(messages, contextWindow * (thresholdPercent / 100));
}

/**
 * The newest slice that fits `budget` estimated tokens, cut only at user-message
 * boundaries: a view may not start with a tool result, and a turn boundary is
 * where the history is rewritten anyway.
 */
export function keepNewestWithin(messages: ModelMessage[], budget: number): ModelMessage[] {
  if (!(budget > 0)) return messages;
  if (estimateTokens(messages) <= budget) return messages;

  const cuts: number[] = [];
  for (let i = 1; i < messages.length; i++) {
    if (isCutBoundary(messages[i])) cuts.push(i);
  }
  // Newest-first would always land on the smallest slice; walk oldest cut
  // first so the largest window that still fits is the one kept.
  for (let c = 0; c < cuts.length; c++) {
    const slice = messages.slice(cuts[c]);
    if (estimateTokens(slice) <= budget) return slice;
  }
  return cuts.length ? messages.slice(cuts[cuts.length - 1]) : messages;
}

/** chars/4 is a deliberate overestimate of the token count — see {@link pruneMessages}. */
/**
 * Flat cost of one attachment, image or not. A provider bills an image by its
 * pixels — a screenshot is a couple of thousand tokens — while its base64 is
 * megabyte-sized: counting the base64 fires the pass on a history that fits and
 * makes the compaction row report a window the model never had.
 */
const IMAGE_TOKEN_ESTIMATE = 1_500;

/** A part carrying image bytes, in either shape the SDK sends them. */
function carriesImage(part: unknown): boolean {
  const candidate = part as { type?: unknown; mediaType?: unknown } | null;
  if (!candidate) return false;
  if (candidate.type === "image") return true;
  return candidate.type === "file" && String(candidate.mediaType ?? "").startsWith("image/");
}

export function estimateTokens(messages: ModelMessage[]): number {
  let chars = 0;
  for (const message of messages) {
    chars += JSON.stringify(message).length;
    if (!Array.isArray(message.content)) continue;
    for (const part of message.content) {
      if (carriesImage(part)) chars -= JSON.stringify(part).length - IMAGE_TOKEN_ESTIMATE * 4;
    }
  }
  return Math.ceil(chars / 4);
}

function partText(part: unknown): string {
  if (!part || typeof part !== "object") return "";
  const row = part as Record<string, unknown>;
  switch (row.type) {
    case "text":
      return typeof row.text === "string" ? row.text : "";
    case "reasoning":
      return typeof row.text === "string" ? `(thinking) ${row.text}` : "";
    case "tool-call":
      return `(call ${String(row.toolName ?? "")}) ${JSON.stringify(row.input ?? {})}`;
    case "tool-result":
      return `(result ${String(row.toolName ?? "")}) ${JSON.stringify(row.output ?? "")}`;
    case "image":
    case "file":
      return "[attachment]";
    default:
      return "";
  }
}

function messageText(message: ModelMessage): string {
  if (!("content" in message)) return "";
  const content: unknown = message.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map(partText).filter(Boolean).join("\n");
}

/** Flatten stored messages into text a summary prompt can read. */
export function renderTranscript(messages: ModelMessage[]): string {
  const lines: string[] = [];
  for (const message of messages) {
    const text = messageText(message);
    if (text) lines.push(`${message.role}: ${text}`);
  }
  return lines.join("\n\n");
}

const COMPACT_MARKER = "[Compacted earlier conversation — summary of the turns dropped to fit the context window]";

/** Tools whose output the model can simply produce again — a re-readable result. */
const RE_READABLE_TOOLS: Record<string, true> = { read: true, grep: true, glob: true };

/** What a masked result leaves behind: a note, not content the model may trust. */
export const MASKED_RESULT_NOTE = "[output dropped to free room — call the tool again if you need it]";

/** A picture a tool returned: bytes plus media type, never a placeholder. */
export interface ToolImagePart {
  data: string;
  mimeType: string;
}

/** What the user message carrying tool pictures says above them. */
export const TOOL_IMAGES_NOTE = "Attached image(s) from the tool result(s) above:";

/**
 * True for the picture note {@link attachToolImages} puts into the view.
 *
 * It is the one message of a request that is not in the stored transcript, so a
 * count taken over a view that carries one is not a count over the history — the
 * caller that reads a view index as a stored index has to check this first
 * (see the mid-turn digest in `agent.ts`).
 */
export function isToolImagesNote(message: ModelMessage | undefined): boolean {
  if (!message || message.role !== "user" || !Array.isArray(message.content)) return false;
  const [note] = message.content as unknown as Array<Record<string, unknown>>;
  return note?.type === "text" && note.text === TOOL_IMAGES_NOTE;
}

/**
 * True for a message the history may be cut in front of.
 *
 * A picture note is a `user` message that belongs to the tool result before it,
 * not to a turn: cutting there puts the result under the digest and leaves the
 * picture standing at the head of the tail. The next pass then sees a cut point
 * one message further on, folds the note too, and the boundary moves — chat
 * 30a885f3 sent 329 messages and then 337 with `cached` 120 576 → 11 904, all
 * within one turn (prefixSame 2 of 329).
 */
function isCutBoundary(message: ModelMessage | undefined): boolean {
  return message?.role === "user" && !isToolImagesNote(message);
}

/**
 * Where a compaction pass may start the verbatim tail. Unlike a bare prune, a
 * pass puts a digest — a user message — in front of the tail, so the tail may
 * also begin at a step's assistant message: the cut lands before its tool
 * calls, keeping every call with its results. Without this a turn that runs
 * for an hour has no boundary after its opening prompt and the view rides past
 * the line untouched (chat f04e8e54: 604 284 tokens against a 200 000 line).
 */
function isDigestBoundary(message: ModelMessage | undefined): boolean {
  return isCutBoundary(message) || message?.role === "assistant";
}

/**
 * Tool pictures → one user message per tool result that carried them.
 *
 * The wire cannot hold an image inside a tool result — an OpenAI-compatible
 * endpoint only accepts a string there — so the picture rides beside it, right
 * after the call it belongs to. Same shape omp (`Attached image(s) from tool
 * result:`) and opencode (a `role:"user"` flush of the collected attachments)
 * arrived at independently.
 *
 * Matched by `toolCallId`, so a step with several calls keeps each picture next
 * to its own result. Nothing is consumed: every step builds its own request from
 * the same result messages, and each of them needs the picture present.
 *
 * Nothing is added twice either, which is what keeps the head of the request
 * still: the SDK hands the view of a step back as `prepareStep` left it, so the
 * same result shows up again with its picture already beside it. A second copy
 * would land in the middle of a history already on the wire and push every
 * message after it — the provider matches the cache from the first message, so
 * the whole tail is billed at full price (chat 5f5199a9: cached stuck at 64k of
 * a 90k prompt, 99 % → 74 % as the tail grew).
 */
export function attachToolImages(
  response: ModelMessage[],
  images: Map<string, ToolImagePart[]> | undefined,
): ModelMessage[] {
  if (!images?.size) return response;
  /** True when `message` is the picture note a previous step already put here. */
  const carriesPictures = (message: ModelMessage | undefined, files: ToolImagePart[]): boolean => {
    if (!message || message.role !== "user" || !Array.isArray(message.content)) return false;
    const [note, ...parts] = message.content as unknown as Array<Record<string, unknown>>;
    if (note?.type !== "text" || note.text !== TOOL_IMAGES_NOTE) return false;
    if (parts.length !== files.length) return false;
    return parts.every((part, i) => part.type === "file" && part.data === files[i]?.data);
  };
  const out: ModelMessage[] = [];
  for (const [index, message] of response.entries()) {
    out.push(message);
    if (message.role !== "tool" || !Array.isArray(message.content)) continue;
    const taken = message.content.flatMap((part) =>
      part.type === "tool-result" ? (images.get(part.toolCallId) ?? []) : [],
    );
    if (!taken.length) continue;
    if (carriesPictures(response[index + 1], taken)) continue;
    out.push({
      role: "user",
      content: [
        { type: "text", text: TOOL_IMAGES_NOTE },
        ...taken.map((image) => ({ type: "file" as const, mediaType: image.mimeType, data: image.data })),
      ],
    } as ModelMessage);
  }
  return out;
}

/** How much of the model's own reasoning the view keeps. */
export type ReasoningPolicy = "keep" | "before-last-message" | "drop";

/**
 * True when the history carries any assistant reasoning. A thinking model reads
 * its own traces, so masking its observations costs it accuracy — the caller
 * checks this before pruning them (arXiv 2508.21433).
 */
export function hasReasoning(messages: ModelMessage[]): boolean {
  return messages.some(
    (message) => Array.isArray(message.content) && message.content.some((part) => part.type === "reasoning"),
  );
}

/**
 * Two independent squeezes of an already-built prompt view, both free — no
 * model call:
 *
 * - Tool results older than the newest `keepLast` messages lose their bytes if
 *   the tool can be called again (`read`, `grep`, `glob`). The call that
 *   produced them stays, so the model can re-run it.
 * - Reasoning parts follow `policy`: `keep` leaves them, `before-last-message`
 *   keeps only the newest answer's, `drop` clears them all.
 *
 * Deterministic in the message alone: the same view masks to the same bytes on
 * every turn, so a cached prompt prefix survives.
 */
export function maskToolResults(
  messages: ModelMessage[],
  keepLast: number,
  policy: ReasoningPolicy = "keep",
): ModelMessage[] {
  const boundary = Math.max(0, messages.length - Math.max(0, keepLast));
  const lastIndex = messages.length - 1;
  let changed = false;
  const out: ModelMessage[] = messages.map((message, index): ModelMessage => {
    let content = Array.isArray(message.content) ? message.content : undefined;

    if (message.role === "tool" && index < boundary && content) {
      let touched = false;
      const masked = content.map((part) => {
        if (part.type !== "tool-result" || !RE_READABLE_TOOLS[part.toolName]) return part;
        const current = part.output as { value?: unknown } | undefined;
        if (current?.value === MASKED_RESULT_NOTE) return part;
        touched = true;
        return { ...part, output: { type: "text" as const, value: MASKED_RESULT_NOTE } };
      });
      if (touched) {
        changed = true;
        return { ...message, content: masked } as ModelMessage;
      }
    }

    const dropReasoning =
      message.role === "assistant" &&
      content?.some((part) => part.type === "reasoning") &&
      (policy === "drop" || (policy === "before-last-message" && index < lastIndex));
    if (dropReasoning && content) {
      changed = true;
      return { ...message, content: content.filter((part) => part.type !== "reasoning") } as ModelMessage;
    }

    return message;
  });
  return changed ? out : messages;
}

/** True for an assistant message that called at least one tool. */
function callsTools(message: ModelMessage | undefined): boolean {
  return (
    !!message &&
    message.role === "assistant" &&
    Array.isArray(message.content) &&
    message.content.some((part) => part.type === "tool-call")
  );
}

/**
 * Fold mid-turn messages into the response they were taken from, at the place
 * the model read them — but never between a call and the result answering it.
 *
 * `at` is counted from the step list the SDK had built when the message was
 * taken, and a result that had not joined that list yet makes the index land one
 * message early: the stored history then answers a tool call a message too late,
 * and every later turn of the session dies on the provider's own validation —
 * `Tool result is missing for tool call <id>` — while the transcript looks fine.
 * An index inside such a pair is moved past it instead.
 *
 * `injected` is applied newest-first, so an inserted message never shifts the
 * recorded index of the next one.
 */
export function foldInjected(
  response: ModelMessage[],
  injected: ReadonlyArray<{ at: number; message: ModelMessage }> | undefined,
): ModelMessage[] {
  const out = [...response];
  if (!injected?.length) return out;
  /** Does a message at `index` land in front of the results answering a call? */
  const splitsAPair = (index: number): boolean => {
    if (index <= 0 || index >= out.length || out[index].role !== "tool") return false;
    // A step may answer several calls at once: the pair starts at the first of
    // the run, not at the one before `index`.
    let start = index;
    while (start > 0 && out[start - 1].role === "tool") start -= 1;
    return callsTools(out[start - 1]);
  };
  // Newest first: an inserted message would shift the index of every later one.
  for (const { at, message } of [...injected].reverse()) {
    let index = Math.max(0, Math.min(at, out.length));
    while (splitsAPair(index)) index += 1;
    out.splice(index, 0, message);
  }
  return out;
}

/**
 * A stored history a fold split before this guard existed: pull each host
 * message back out of the call/result pair it landed in, so reopening the chat
 * heals it instead of resending a request the provider rejects.
 */
export function repairToolPairs(messages: ModelMessage[]): ModelMessage[] {
  let out: ModelMessage[] | null = null;
  for (let i = 1; i < messages.length; i++) {
    if (messages[i].role !== "user" || !callsTools(messages[i - 1])) continue;
    let end = i + 1;
    while (end < messages.length && messages[end].role === "tool") end += 1;
    // Nothing answering the call: this is a message that arrived after it, not
    // one wedged into a pair.
    if (end === i + 1) continue;
    out ??= [...messages];
    const [moved] = out.splice(i, 1);
    out.splice(end - 1, 0, moved!);
  }
  return out ?? messages;
}

/** Digest of an already-covered prefix of the stored history — outlives a turn. */
export interface CompactionState {
  /** The summary the previous pass wrote for `messages[0..covered)`. */
  summary: string;
  /** Stored-message count the digest stands in for. */
  covered: number;
}

/**
 * The digest as the model receives it: one user message carrying the summary.
 * Exported because the summariser rebuilds the same bytes: a rolling pass
 * re-sends the previous digest as the head of its own request, so that request
 * stays a prefix of the one the previous turn already sent (and paid for).
 */
export function digestMessage(summary: string): ModelMessage {
  return { role: "user", content: `${COMPACT_MARKER}\n\n${summary.trim()}` };
}

/**
 * The summary a digest message carries, or `undefined` for any other message.
 *
 * A view that starts with a digest is not indexed like the stored transcript:
 * its head stands for many messages at once, so a pass that folds it has to
 * count its `covered` from the digest — otherwise it declares the prefix
 * unfolded, folds it a second time and rewrites bytes the provider has cached.
 */
export function digestSummaryOf(message: ModelMessage | undefined): string | undefined {
  const text = typeof message?.content === "string" ? message.content : undefined;
  if (!text?.startsWith(COMPACT_MARKER)) return undefined;
  return text.slice(COMPACT_MARKER.length).trim();
}

/**
 * The view the model actually gets: the digest standing in for the covered
 * prefix, then the verbatim tail. The covered prefix is spoken for — storage
 * promises it is never sent verbatim again — so every size judgement (the
 * trigger line, the reported "before") is made here. Reading the raw
 * transcript instead would count bytes no request carries: a session with a
 * bulky folded prefix looks over the line forever, and the row reports a
 * window the model never had.
 */
export function promptView(messages: ModelMessage[], state?: CompactionState): ModelMessage[] {
  if (!state || !(state.covered > 0)) return messages;
  return [digestMessage(state.summary), ...messages.slice(state.covered)];
}

export interface CompactOptions {
  messages: ModelMessage[];
  contextWindow: number;
  /** Summarises the turns that no longer fit; may throw. */
  summarize: (dropped: ModelMessage[]) => Promise<string>;
}

export interface CompactHistoryOptions {
  messages: ModelMessage[];
  contextWindow: number;
  /** Fire the pass once the view passes this percent of the window. */
  thresholdPercent: number;
  /**
   * Line the produced view must sit under. A digest that leaves the view above
   * it is a retelling, not a condensation, and pruning is strictly better.
   * Defaults to `thresholdPercent` — the pass is then judged against the line
   * that fired it.
   */
  fitPercent?: number;
  /** Percent of the window kept verbatim at the newest end. */
  keepRecentPercent?: number;
  /** Digest of the prefix covered by an earlier pass, if any. */
  state?: CompactionState;
  /**
   * What the provider itself counted for the request these messages went out
   * in — the truth the trigger is judged by when there is one.
   * `estimateTokens` reads JSON chars / 4 and ran 20% low on a Russian,
   * tool-heavy history (chat 9590a5eb: billed 258 133 against an estimate of
   * 200 135), so a 20% line fired at 26% of the window and the reader saw a
   * context far past the percent they set.
   */
  measuredTokens?: number;
  /** First-time digest of the dropped turns. */
  summarize: (dropped: ModelMessage[]) => Promise<string>;
  /**
   * Rolling digest: the turns covered by `previous` plus the newly dropped
   * delta. Without it a second pass re-summarises the whole head.
   */
  update?: (delta: ModelMessage[], previous: string) => Promise<string>;
}

/** Weight of the verbatim tail when the caller does not name one. */
const DEFAULT_KEEP_RECENT_PERCENT = 60;

/**
 * Prefer a summary over amnesia: past `thresholdPercent` of the window the
 * oldest turns are replaced by one model-written digest, keeping
 * `keepRecentPercent` of the window verbatim at the newest end. Storage is
 * untouched — the caller keeps the full history and only this turn's view is
 * compacted. A rolling `state`/`update` pair digests only the new delta.
 *
 * Any failure — the summariser throws, comes back empty, or hands back a
 * digest that leaves the view above the fit line — falls back to
 * {@link pruneMessages}, so a broken summariser never breaks a chat. That
 * fallback only shortens a view the *window* cannot hold: a cut made to reach
 * the reader's own threshold throws away the provider's cached prefix for a few
 * thousand tokens, and the chat pays for its whole history again.
 */
export async function compactHistory(
  opts: CompactHistoryOptions,
): Promise<{ messages: ModelMessage[]; state?: CompactionState }> {
  const { messages, contextWindow, state } = opts;
  const line = contextWindow * (opts.thresholdPercent / 100);
  const keepState = state ? { state } : {};
  // The line is read on the view the pass would leave behind: the digest
  // already stands in for the covered prefix, which no request sees again.
  const entered = promptView(messages, state);
  // The estimate is a floor, not a verdict: the provider's own count outvotes
  // it whenever a request carrying this history has been billed.
  const viewTokens = estimateTokens(entered);
  const filled = Math.max(viewTokens, opts.measuredTokens ?? 0);
  if (!(contextWindow > 0) || filled <= line) {
    return { messages: entered, ...keepState };
  }

  const covered = state?.covered ?? 0;
  const tailBudget = contextWindow * ((opts.keepRecentPercent ?? DEFAULT_KEEP_RECENT_PERCENT) / 100);
  const fit = contextWindow * ((opts.fitPercent ?? opts.thresholdPercent) / 100);
  // Newest-first turn boundary that leaves a tail no bigger than the budget.
  // Never cut inside the already-covered prefix: its messages are spoken for.
  let cut = 0;
  for (let i = Math.max(1, covered); i < messages.length; i++) {
    if (!isDigestBoundary(messages[i])) continue;
    if (estimateTokens(messages.slice(i)) <= tailBudget) {
      cut = i;
      break;
    }
  }
  if (cut <= covered) {
    // No boundary meets the tail budget: the newest turn on its own is bigger
    // than it. Fold at the newest boundary anyway, so the pass always *starts* a
    // digest — giving up here used to send it straight into `pruneFallback`,
    // which cut the head without a digest request ever going out (chat 5d7ab80d:
    // 4 messages off the chat's opening turn, 190 498 tokens re-read at full
    // price, nothing on the wire that asked for a summary). A finished turn
    // keeps its opening prompt verbatim; a turn that has not ended has no turn
    // boundary after its opening prompt, so a step's assistant message starts
    // the tail instead.
    for (let i = messages.length - 1; i > covered; i--) {
      if (!isCutBoundary(messages[i])) continue;
      cut = i;
      break;
    }
    if (cut <= covered) {
      for (let i = messages.length - 1; i > covered; i--) {
        if (!isDigestBoundary(messages[i])) continue;
        cut = i;
        break;
      }
    }
  }
  // A digest that cannot land under the fit line is not asked for: the tail past
  // the newest boundary is the least the fold could leave behind, so a tail
  // already above the line never gets under it at any digest size. Asking anyway
  // buys a digest on every turn and leaves the same view — and cutting the head
  // instead is worse: the request re-reads everything at full price with the
  // cached prefix gone.
  if (
    cut > covered &&
    viewTokens <= contextWindow &&
    estimateTokens(messages.slice(cut)) > fit
  ) {
    return { messages: entered, ...keepState };
  }
  const pruneFallback = (): ModelMessage[] => {
    // The digest a previous pass paid for is worth keeping: prune the verbatim
    // tail under it instead of sending the covered prefix back whole.
    if (state) {
      const digest = digestMessage(state.summary);
      const room = Math.max(1, contextWindow - estimateTokens([digest]));
      return [digest, ...pruneMessages(messages.slice(state.covered), room, 100)];
    }
    // Cutting to the *trigger* line here is what made a soft line a break: the
    // head moved, the provider's cache died with it, and the chat paid for its
    // whole history again to free a few thousand tokens. The fallback exists to
    // keep the request sendable, so only the window itself may cut.
    return pruneMessages(messages, contextWindow, 100);
  };
  if (cut <= covered) return { messages: pruneFallback(), ...keepState };

  try {
    const summary =
      state && opts.update
        ? await opts.update(messages.slice(covered, cut), state.summary)
        : await opts.summarize(messages.slice(0, cut));
    const trimmed = summary.trim();
    if (!trimmed) return { messages: pruneFallback(), ...keepState };
    const view: ModelMessage[] = [digestMessage(trimmed), ...messages.slice(cut)];
    // A view above the fit line re-reads nearly everything anyway while still
    // destroying the cached prefix (observed on the 2026-10-05 long run: two
    // compactions bought 25149 -> 24235 wire tokens each): the summariser
    // retold instead of condensed, and pruning keeps more verbatim for the
    // same size.
    if (estimateTokens(view) > fit) return { messages: pruneFallback(), ...keepState };
    return { messages: view, state: { summary: trimmed, covered: cut } };
  } catch {
    return { messages: pruneFallback(), ...keepState };
  }
}

/**
 * The plain form: one pass at the default line, no state carried between
 * turns. {@link compactHistory} is the shape the agent uses.
 */
export async function compactMessages(opts: CompactOptions): Promise<ModelMessage[]> {
  const { messages, contextWindow, summarize } = opts;
  const result = await compactHistory({
    messages,
    contextWindow,
    thresholdPercent: 80,
    summarize,
  });
  return result.messages;
}

function toolTitle(toolName: string, input: Record<string, unknown>): string {
  const subject =
    typeof input.path === "string"
      ? input.path
      : typeof input.command === "string"
        ? input.command
        : "";
  // Kept whole, on one line: the transcript is data (an export of it must show
  // the command the agent really ran), and the card header ellipsizes visually.
  const oneLine = subject.replace(/\s+/g, " ").trim();
  if (!oneLine) return toolName;
  return `${toolName} ${oneLine}`;
}

/**
 * What a finished tool handed back, as prose. The tools here return strings,
 * but a declared or dynamic output arrives as `{ type: "text", value }` or
 * plain JSON — the wire carries one text either way.
 */
function toolResultText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (value === null || value === undefined) return "";
  const row = value as { type?: unknown; value?: unknown };
  if (row.type === "text" && typeof row.value === "string") return row.value.trim();
  if (row.type === "json") return JSON.stringify(row.value ?? null, null, 2);
  if (typeof value === "object") {
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

/**
 * ACP tool-call output: the harness stores it as the row's body, so without it
 * the row can only restate its own truncated title and expanding shows nothing.
 */
function toolOutputPatch(text: string): { content?: Array<Record<string, unknown>> } {
  return text.trim() ? { content: [{ type: "content", content: { type: "text", text } }] } : {};
}

function toError(value: unknown): Error {
  if (value instanceof Error) return value;
  if (typeof value === "string") return new Error(value);
  try {
    return new Error(JSON.stringify(value));
  } catch {
    return new Error(String(value));
  }
}

/**
 * The streamed `error` part is the only carrier of the real cause: when no
 * step completed, the SDK rejects every result promise with its generic
 * "No output generated" error. Shape a message the user can act on — provider
 * text, HTTP status, endpoint and a response-body excerpt, since a bad header
 * or key often shows only in one of them. Retried calls hand us a RetryError
 * whose `errors` array holds the actual provider error.
 */
function describeStreamError(value: unknown): Error {
  const error = toError(value);
  const source = value as {
    statusCode?: unknown;
    url?: unknown;
    responseBody?: unknown;
    errors?: unknown[];
  };
  const detail = (source.errors?.length
    ? source.errors[source.errors.length - 1]
    : value) as typeof source;

  const status = Number(detail?.statusCode);
  const url = typeof detail?.url === "string" ? detail.url : "";
  const body = typeof detail?.responseBody === "string" ? detail.responseBody.trim() : "";

  const head: string[] = [];
  if (Number.isFinite(status) && status > 0) head.push(`HTTP ${status}`);
  if (url) head.push(url);
  const prefix = head.length
    ? `Модель ответила ошибкой (${head.join(", ")})`
    : "Модель ответила ошибкой";
  let message = `${prefix}: ${error.message || "без описания"}`;
  if (body && !message.includes(body)) {
    message += `\nОтвет сервера: ${body.length > 500 ? `${body.slice(0, 500)}…` : body}`;
  }
  return new Error(message, { cause: error });
}

/**
 * Whether a step ended without an answer. A step that stops on reasoning alone
 * never wrote anything the turn (or the reader) can act on, and one the provider
 * cut at the harness's own output cap stopped mid-word — both are a broken
 * chain. Ending the turn there is what leaves a chat silent with the work
 * unfinished and makes the user type "продолжай" to get an answer.
 *
 * A turn that ends on its own tool results is the same broken chain, not a turn
 * that "goes on": the model acted and then the step never wrote the answer it
 * was acting for — an empty completion, or a stream the provider closed right
 * after the tool round. The SDK continues a tool round by itself, so a `tool`
 * message at the tail means there was no further step at all; the turn sits
 * idle with everything done and nothing said, and only a new message from the
 * user gets the answer. The step that called the tools is not flagged here:
 * continuing it would put a message after an unanswered tool call, which the
 * provider rejects. A response with no messages at all is the same silence —
 * the provider closed the step having said nothing.
 */
function cutBeforeAnswer(response: ModelMessage[], stopReason: TurnStopReason): boolean {
  if (stopReason === "max_tokens") return true;
  const last = response[response.length - 1];
  if (!last) return true;
  if (last.role === "tool") return true;
  if (last.role !== "assistant" || !Array.isArray(last.content)) return false;
  // An empty text part is not an answer either: the step streamed a container
  // and no letters, which reads in the chat exactly like a silent turn.
  return !last.content.some(
    (part) =>
      part.type === "tool-call" || (part.type === "text" && part.text.trim().length > 0),
  );
}

function toStopReason(finishReason: string): TurnStopReason {
  if (finishReason === "length") return "max_tokens";
  if (finishReason === "content-filter" || finishReason === "tool-approval-required") return "stop_sequence";
  if (finishReason === "refusal") return "refusal";
  return "end_turn";
}

/**
 * Safety valve for the tool loop: `isLoopFinished()` never stops, so a model
 * that keeps calling tools would run until the user kills the chat. Natural
 * termination (a step with no tool calls) still wins well below this.
 */
// A turn ends when the model stops calling tools. The ceiling below is not a
// working limit — it only catches a runaway loop; the user-facing bound is the
// Stop button / session cancel, and the token cost is bounded by the context
// window plus the provider bill.
const MAX_TOOL_STEPS = 10_000;

/**
 * Soft step budget for callers that hand the turn a wrap-up continuation: at
 * this many steps the turn ends with `stepBudgetHit`, the caller tells the
 * model to finish, and one short continuation turn completes the work. A
 * real rollout dies at an external wall-clock kill with the work unfinished —
 * this converts that death into a final answer. Calibrated against that
 * death: the observed kill case made 98 calls in 44 minutes, so 120 would
 * fire too late; 80 lands ~30 minutes in. Median tasks run 30–60 steps.
 */
export const WRAP_UP_STEPS = 80;
/** Steps the wrap-up continuation itself gets. */
export const WRAP_UP_EXTRA_STEPS = 40;

/**
 * Output cap, pi's and omp's number: a step that writes a 60KB file still fits,
 * but a runaway completion (or a reasoning stream that never lands) stops here
 * instead of burning the window. Uncapped output is the one token leak the
 * model itself cannot cause without the harness signing off on it.
 */
const MAX_OUTPUT_TOKENS = 16_384;

/**
 * Liveness tick during a long tool run: the host's ACP request timeout reads
 * silence as a hang, and a tool (a `[js]` model eval, a build) can hold the
 * wire quiet for many minutes. One `heartbeat` update per interval while a
 * tool is in flight keeps that wait extended without inventing content.
 */
export const HEARTBEAT_MS = 60_000;

/** One assistant turn: stream text/thinking into ACP updates and run tools. */
export async function runTurn(opts: TurnOptions): Promise<TurnOutcome> {
  const maxSteps = opts.maxSteps ?? MAX_TOOL_STEPS;
  const outputCap = opts.maxOutputTokens ?? MAX_OUTPUT_TOKENS;
  const reasoningLimit = opts.reasoningLimitChars ?? 0;
  const injected: Array<{ at: number; batch: number; message: ModelMessage }> = [];
  // The reasoning fuse owns the controller the SDK listens to: a cut kills
  // THIS model call mid-think, not the turn — the caller's cancel signal is
  // forwarded through and still kills everything.
  const cut = new AbortController();
  const forwardAbort = () => cut.abort(opts.abortSignal.reason);
  if (opts.abortSignal.aborted) forwardAbort();
  else opts.abortSignal.addEventListener("abort", forwardAbort, { once: true });
  // Reasoning streamed by the step being cut — kept so the aborted step's
  // thinking reaches the history instead of vanishing with the call.
  let stepReasoning = "";
  /** Steps the SDK has finished so far, in the message shape it sends back. */
  const finished: ModelMessage[] = [];
  /** Step messages already handed to `storeStep` — the ones `at` is measured against. */
  let stepsStored = 0;
  /** Everything handed over so far, the steers in front of the steps included. */
  let stored = 0;
  /** Steers already handed over: `injected` is ordered by `at`. */
  let injectedStored = 0;
  /**
   * The batch of steers each `prepareStep` took, and the steps that landed.
   *
   * A batch is one pause: everything the host had ready when the loop asked,
   * and all of it rides out with the call that follows. `at` numbers its
   * entries from that state (`at`, `at + 1`, …), so of a batch of two only the
   * first one is where the finished step's message count is — a flush keyed to
   * that count stored the second note *behind* the step the model read it in
   * front of. The next turn rebuilds its request from the stored transcript,
   * moves it one message back, and the provider's cached prefix ends there
   * (chat 52e86ce0: two background jobs landed together, "совпало 884 из 895",
   * the last 11 messages billed again).
   */
  let takes = 0;
  let landed = 0;
  // Once the step starts acting (text or a tool call) the fuse stands down:
  // a half-streamed answer or call is never torn apart by a thinking cap.
  let stepActed = false;
  let reasoningCut = false;
  const result = streamText({
    model: opts.model,
    system: opts.system,
    messages: opts.messages,
    tools: opts.tools,
    abortSignal: cut.signal,
    // A stopped turn must not open another model call. The tool it was waiting
    // for still finishes on its own — the bash child is killed through the same
    // signal, but the step lands either way — and the SDK's step loop would take
    // that result and ask the model again. That request belongs to a turn the
    // reader already stopped, and it lands after the next prompt's first one:
    // chat 8294560b ran two such histories under one session for 90 minutes,
    // each evicting the other's cached prefix (24 %, 19 %, 0 % of the prompt
    // read from cache). Refusing here is what keeps one loop per session.
    stopWhen: (step) => opts.abortSignal.aborted || isStepCount(maxSteps)(step),
    // Each step as it lands, in the SDK's own message shape. A cancelled turn
    // resolves none of the result promises below — not even the steps it
    // already finished — and those messages are the head of the next request:
    // dropping them made chat 8294560b read "совпало 3 из 6 сообщений, сейчас 4"
    // and pay for its own history again. This is the one record of them.
    onStepFinish: (step) => {
      finished.push(...step.response.messages);
      if (!opts.storeStep) return;
      // A steer lands on a step boundary, so it rides out in front of the step
      // that follows it — the same place `foldInjected` would put it in the
      // finished response. One batch is one boundary: every entry of it belongs
      // in front of that step, whatever index it carries within the batch.
      landed += 1;
      const delta: ModelMessage[] = [];
      while (injectedStored < injected.length && injected[injectedStored]!.batch <= landed) {
        delta.push(injected[injectedStored]!.message);
        injectedStored += 1;
      }
      delta.push(...attachToolImages(step.response.messages, opts.toolImages));
      stepsStored += step.response.messages.length;
      stored += delta.length;
      opts.storeStep(delta);
    },
    // 0 = the provider's own ceiling: the key must not go out at all.
    ...(outputCap > 0 ? { maxOutputTokens: outputCap } : {}),
    maxRetries: 2,
    // The SDK answers a failed call with a full error object in the console by
    // default. The turn reports that same failure into the chat, and the agent
    // names it in its own log line, so the dump is a second copy of one error.
    onError: () => {},
    // Between steps two things join the next call: a message the host sent
    // mid-turn, and a tool's pictures, which cannot sit inside the tool result
    // (an OpenAI-compatible endpoint takes a string there). `responseMessages`
    // counts what the turn has produced so far, so `at` is exactly where a
    // folded message belongs in history.
    prepareStep: async (step: {
      messages: ModelMessage[];
      responseMessages: readonly unknown[];
      /** Absent on the very first step, and on hosts that only hand over messages. */
      steps?: ReadonlyArray<{ usage?: { inputTokens?: number | undefined } } | undefined>;
    }) => {
      const taken = opts.takeSteer?.() ?? [];
      const at = step.responseMessages.length;
      const batch = ++takes;
      taken.forEach((entry, i) => {
        injected.push({ at: at + i, batch, message: entry.message });
        entry.ack();
      });
      const withSteers = taken.length
        ? [...step.messages, ...taken.map((entry) => entry.message)]
        : step.messages;
      // The view only ever grows here, and only the host's own compaction
      // rewrites it: a cut made up here would move the head of every call after
      // it, and a prefix cache matches from the first message — chat c24d5224
      // paid full price nine times for cuts that freed a few hundred tokens.
      const view = attachToolImages(withSteers, opts.toolImages);
      const steps = step.steps ?? [];
      const billed = steps[steps.length - 1]?.usage?.inputTokens ?? 0;
      const compacted = await opts.compactBetweenSteps?.(view, billed);
      const messages = compacted ?? view;
      return messages === step.messages ? {} : { messages };
    },
  });

  let failure: Error | undefined;
  // Billing this turn already put on the wire through its `finish-step` reports
  // — one per call as it lands. The closing report adds only what is left of
  // the turn's bill, so a harness that stores the latest update instead of
  // summing them never sees the same call charged twice, and a turn's totals
  // never come out below the steps already shown.
  let steppedInput = 0;
  let steppedOutput = 0;
  let steppedCached = 0;
  // Heartbeat while tools run: the SDK executes tools between the `tool-call`
  // and `tool-result` parts, so no other frame crosses the wire in that span.
  // The interval lives only between those parts and is always cleared — a
  // leak would keep ticking after the turn is over.
  const inFlightTools = new Set<string>();
  const heartbeatMs = opts.heartbeatMs ?? HEARTBEAT_MS;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  const stopHeartbeat = () => {
    if (heartbeat != null) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
  };
  const syncHeartbeat = () => {
    if (inFlightTools.size === 0) {
      stopHeartbeat();
      return;
    }
    if (heartbeat != null) return;
    heartbeat = setInterval(() => {
      opts.emit({ sessionUpdate: "heartbeat" });
    }, heartbeatMs);
  };
  try {
    for await (const part of result.fullStream) {
      switch (part.type) {
        case "start-step":
          // A fresh model call: the fuse re-arms with an empty budget.
          stepReasoning = "";
          stepActed = false;
          break;
        case "text-delta":
          stepActed = true;
          if (part.text) {
            opts.emit({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: part.text } });
          }
          break;
        case "reasoning-delta":
          if (part.text) {
            opts.emit({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: part.text } });
            if (reasoningLimit > 0 && !reasoningCut && !stepActed) {
              stepReasoning += part.text;
              if (stepReasoning.length > reasoningLimit) {
                // The fuse fires: this call is cut mid-think. What it thought
                // stays in `stepReasoning` and goes into the history below.
                reasoningCut = true;
                opts.emit({
                  sessionUpdate: "agent_thought_chunk",
                  content: {
                    type: "text",
                    text: `\n[размышления обрезаны по лимиту ${reasoningLimit} символов — действуй по тому, что уже понял]`,
                  },
                });
                cut.abort(new Error(`reasoning limit ${reasoningLimit} chars exceeded`));
              }
            }
          }
          break;
        case "tool-call": {
          stepActed = true;
          const input = (part.input ?? {}) as Record<string, unknown>;
          opts.emit({
            sessionUpdate: "tool_call",
            toolCallId: part.toolCallId,
            toolName: part.toolName,
            title: toolTitle(part.toolName, input),
            status: "in_progress",
            rawInput: input,
          });
          inFlightTools.add(part.toolCallId);
          syncHeartbeat();
          break;
        }
        case "tool-result":
          opts.emit({
            sessionUpdate: "tool_call_update",
            toolCallId: part.toolCallId,
            status: "completed",
            ...toolOutputPatch(toolResultText(part.output)),
          });
          inFlightTools.delete(part.toolCallId);
          syncHeartbeat();
          break;
        case "tool-error":
          // A failing tool is information for the model, not a failed turn.
          opts.emit({
            sessionUpdate: "tool_call_update",
            toolCallId: part.toolCallId,
            status: "failed",
            ...toolOutputPatch(
              part.error instanceof Error ? part.error.message : toolResultText(part.error),
            ),
          });
          inFlightTools.delete(part.toolCallId);
          syncHeartbeat();
          break;
        case "finish-step": {
          // A finished call already knows the window it filled. Reporting it here
          // — not only in the turn's own report below — is what keeps the context
          // chip alive while the agent works: a chat that thinks and runs tools
          // for minutes would otherwise show no context at all until the turn is
          // over. Same measure as the final report: this call's prompt + output,
          // never the turn-wide sum.
          const usage = part.usage;
          const used = Number(usage?.totalTokens ?? 0) || 0;
          if (used > 0 && opts.contextWindow > 0) {
            const input = Number(usage?.inputTokens ?? 0) || 0;
            const output = Number(usage?.outputTokens ?? 0) || 0;
            const cached = Number(usage?.inputTokenDetails?.cacheReadTokens ?? 0) || 0;
            steppedInput += input;
            steppedOutput += output;
            steppedCached += cached;
            opts.emit({
              sessionUpdate: "usage_update",
              used,
              size: opts.contextWindow,
              inputTokens: input,
              outputTokens: output,
              cachedInputTokens: cached,
            });
          }
          break;
        }
        case "error":
          // After the fuse fired, the stream dies on our own abort — reading
          // that as a provider failure would retry the turn instead of
          // continuing it with the reminder.
          if (!reasoningCut) failure ??= describeStreamError(part.error);
          break;
        default:
          break;
      }
    }
  } catch (err) {
    // The fuse's own abort tears the stream down with the SDK's "Failed to
    // process successful response" APICallError (the cause is our abort
    // reason) — that is the cut, not a provider failure: the partial thinking
    // is folded below and the turn carries on through the continuation. Any
    // other stream error keeps the old shape and propagates.
    //
    // A turn the reader cancelled is no dead stream either: the steps the
    // provider already answered are the head of the next request, and dropping
    // them rewrote that head — chat 8294560b typed its next prompt into
    // "совпало 3 из 6 сообщений, сейчас 4" and paid the whole history again.
    // The promises below keep what the SDK recorded.
    if (!reasoningCut && !opts.abortSignal.aborted) throw err;
  } finally {
    // Turn over (or stream died): no heartbeat may outlive it.
    stopHeartbeat();
    inFlightTools.clear();
  }

  let response: ModelMessage[] = [];
  let finishReason = "stop";
  let stepCount = 0;
  let totalTokens = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let cachedInputTokens = 0;
  let contextTokens = 0;
  if (opts.abortSignal.aborted) {
    // A cancelled turn resolves nothing — the client already knows it cancelled,
    // and the result promises may stay pending for good (a tool still in
    // flight). What the SDK did finish is in `finished`, and the caller stores
    // it so the next request keeps the head the provider already has. The
    // promises are drained anyway: they reject with the abort, and an unread
    // rejection is a process-level fault the turn must not leave behind.
    void Promise.allSettled([result.responseMessages, result.finishReason, result.usage, result.steps]);
    response = finished;
  } else {
    try {
      const [produced, reason, usage, steps] = await Promise.all([
        result.responseMessages,
        result.finishReason,
        result.usage,
        result.steps,
      ]);
      response = produced;
      finishReason = String(reason ?? "stop");
      // Older SDK shapes (and mocks) may not carry the steps array.
      stepCount = Array.isArray(steps) ? steps.length : 0;
      // Since ai@7 `usage` is the sum over every step of the turn (`totalUsage`
      // is its deprecated alias) — the right shape for the billing fields.
      totalTokens = Number(usage?.totalTokens ?? 0) || 0;
      inputTokens = Number(usage?.inputTokens ?? 0) || 0;
      outputTokens = Number(usage?.outputTokens ?? 0) || 0;
      // Prompt-cache hits are the cheap part of the input: reported separately so
      // the chip and the bench can show what the provider actually had to read.
      cachedInputTokens = Number(usage?.inputTokenDetails?.cacheReadTokens ?? 0) || 0;
      // The context chip is about the live window, so it takes the last call's
      // prompt + output — the sum in `usage` would grow by a whole context
      // re-read with every tool step of the turn.
      const lastStep = Array.isArray(steps) ? steps[steps.length - 1] : undefined;
      contextTokens = Number(lastStep?.usage?.totalTokens ?? 0) || 0;
    } catch (err) {
      // The reasoning fuse's own abort is not a cancellation: the step's partial
      // thinking is kept below and the turn carries on through the continuation.
      // Otherwise the SDK's generic "No output generated" rejection hides the
      // real cause: the streamed error part captured above reaches the user.
      if (!reasoningCut) throw failure ?? err;
    }
  }

  // A tool that returned pictures: each rides as its own user message after the
  // call it answers, since the wire allows nothing but text in a tool result.
  response = attachToolImages(response, opts.toolImages);

  if (reasoningCut && stepReasoning.trim()) {
    // The cut step never reached a recorded message — its thinking lives only
    // in the stream we buffered. Fold it in as the step's own assistant
    // message: the continuation's request sends it back as `reasoning_content`
    // (the provider requires that anyway) and the model resumes from what it
    // had already worked out instead of thinking from scratch.
    response = [
      ...response,
      { role: "assistant", content: [{ type: "reasoning", text: stepReasoning }] },
    ];
  }

  if (totalTokens > 0 && opts.contextWindow > 0) {
    // What the step reports did not already carry — and never less than zero:
    // a provider whose turn sum falls under its own step reports must not turn
    // the report into a give-back. `used` still names the live window.
    const left = (whole: number, reported: number) => Math.max(0, whole - reported);
    opts.emit({
      sessionUpdate: "usage_update",
      used: contextTokens || totalTokens,
      size: opts.contextWindow,
      inputTokens: left(inputTokens, steppedInput),
      outputTokens: left(outputTokens, steppedOutput),
      cachedInputTokens: left(cachedInputTokens, steppedCached),
    });
  }

  const stopReason = toStopReason(finishReason);
  return {
    response,
    stopReason,
    ...(reasoningCut ? { reasoningLimitHit: true } : {}),
    steps: stepCount,
    ...(stepCount >= maxSteps && !opts.abortSignal.aborted ? { stepBudgetHit: true } : {}),
    // A reasoning cut always ends on a reasoning-only tail, but its remedy is
    // the reminder-continuation, not the generic "continue" — no double flag.
    ...(cutBeforeAnswer(response, stopReason) && !opts.abortSignal.aborted && !reasoningCut
      ? { truncated: true }
      : {}),
    ...(failure && !opts.abortSignal.aborted ? { failure } : {}),
    // The batch is the loop's own bookkeeping: a host reads `at`.
    ...(injected.length ? { injected: injected.map(({ at, message }) => ({ at, message })) } : {}),
    // What `storeStep` already took: the caller appends the rest of the turn
    // instead of storing it a second time.
    ...(stored ? { stored } : {}),
    ...(opts.abortSignal.aborted ? { cancelled: true } : {}),
  };
}

/** Attempts per turn: the original plus reruns after a dead stream. */
export const MAX_TURN_ATTEMPTS = 5;

/**
 * Continuations per turn: a step the model never finished is re-driven this
 * many times before the turn is given up on. Small on purpose — a model stuck
 * in a degenerate loop would otherwise spin the harness forever, and the step
 * after each continuation reads the same history plus the nudge.
 */
export const MAX_TURN_CONTINUATIONS = 2;

/**
 * Backoff between turn retries — a gateway blip passes in seconds, a dead
 * upstream needs longer, so the wait grows: 2s, 6s, 10s, 20s. The list is
 * indexed by attempt and clamped, so a raised attempts cap keeps waiting the
 * last (longest) step.
 */
const RETRY_PAUSE_MS = [2_000, 6_000, 10_000, 20_000];

/**
 * Rerun a turn whose stream died mid-flight, and carry on one whose step ended
 * without an answer. `runTurn` throws before any response message exists, so the
 * caller's history is still exact and the same turn can simply run again.
 * Without this, one dropped stream from a flaky endpoint ends the whole session
 * on a harness error with the work lost — a real SWE-bench rollout died 64
 * seconds in with an empty patch — and a step the model stopped on reasoning
 * alone ends the chat with the user typing "продолжай" to get an answer.
 */
export async function runTurnWithRetry(
  run: () => Promise<TurnOutcome>,
  opts: {
    signal: AbortSignal;
    attempts: number;
    note: (message: string) => void;
    /**
     * Handed every attempt that still produced messages — a failed stream and a
     * cut step alike — so the caller can fold them before the rerun, and keep
     * the last attempt's when all of them end that way.
     */
    keepPartial?: (outcome: TurnOutcome) => void;
    /**
     * Called after a cut step was folded, so the caller can put the nudge that
     * tells the model to carry on into its own history — the history belongs to
     * the caller, and the rerun reads it. Without the nudge the model reads its
     * own cut-off output as the answer and stops again.
     */
    continueAfter?: (outcome: TurnOutcome) => void;
    /** Continuations a cut turn gets. Defaults to {@link MAX_TURN_CONTINUATIONS}. */
    continuations?: number;
  },
): Promise<TurnOutcome> {
  const maxContinuations = opts.continuations ?? MAX_TURN_CONTINUATIONS;
  let continuations = 0;
  for (let attempt = 1; ; attempt += 1) {
    let outcome: TurnOutcome;
    try {
      outcome = await run();
    } catch (err) {
      // The reader stopped the turn at the drift card: a decision, not a dead
      // endpoint — a rerun would send the very request they refused.
      if (isContextDriftStop(err)) throw err;
      if (attempt >= opts.attempts || opts.signal.aborted) throw err;
      opts.note(
        `Ход прерван ошибкой провайдера (${firstLineError(err)}); повторяю ход ` +
          `(${attempt + 1} из ${opts.attempts}).`,
      );
      await pause(RETRY_PAUSE_MS[Math.min(attempt - 1, RETRY_PAUSE_MS.length - 1)], opts.signal);
      if (opts.signal.aborted) throw err;
      continue;
    }
    // A stream that died after producing messages does not throw: the outcome
    // carries `failure`, and the work it already produced must reach the caller
    // before the rerun continues from it. A step the model never finished is the
    // same shape — messages already produced, nothing to catch — and the work it
    // did produce is kept the same way. A reasoning cut is that shape too: the
    // step's thinking is folded in and the turn carries on with a reminder.
    if (!outcome.failure && !outcome.truncated && !outcome.reasoningLimitHit) return outcome;
    opts.keepPartial?.(outcome);
    if (outcome.failure) {
      if (attempt >= opts.attempts || opts.signal.aborted) return outcome;
      opts.note(
        `Ход прерван ошибкой провайдера (${firstLineError(outcome.failure)}); повторяю ход ` +
          `(${attempt + 1} из ${opts.attempts}).`,
      );
      await pause(RETRY_PAUSE_MS[Math.min(attempt - 1, RETRY_PAUSE_MS.length - 1)], opts.signal);
      if (opts.signal.aborted) return outcome;
      continue;
    }
    // Nothing failed — the model simply stopped before answering. The same turn
    // runs on from what it produced, told where it stopped, and no pause is
    // needed: there is no failing endpoint to wait out.
    continuations += 1;
    if (continuations > maxContinuations || opts.signal.aborted) return outcome;
    opts.continueAfter?.(outcome);
    opts.note(
      `Ход оборвался, не дойдя до ответа; продолжаю с того места, где остановилась модель ` +
        `(${continuations} из ${maxContinuations}).`,
    );
  }
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
  });
}

/** One line, for the retry note — a stream error can carry a response body. */
function firstLineError(err: unknown): string {
  const message = (err instanceof Error ? err.message : String(err)).split("\n", 1)[0] ?? "";
  return message.length > 160 ? `${message.slice(0, 160)}…` : message;
}

/**
 * Every string a failed call carries: the message `describeStreamError` shaped
 * for it, the raw `responseBody`, and the per-attempt errors a retried call
 * hides in `errors[]`. Which of them holds the provider's own words depends on
 * where the call died, so the refusal is read out of all of them.
 */
function failureText(value: unknown, depth = 0): string {
  if (depth > 4 || value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  if (typeof value !== "object" && !(value instanceof Error)) return String(value);
  const row = value as {
    message?: unknown;
    responseBody?: unknown;
    cause?: unknown;
    errors?: unknown;
  };
  const parts: string[] = [];
  if (typeof row.message === "string") parts.push(row.message);
  if (typeof row.responseBody === "string") parts.push(row.responseBody);
  if (Array.isArray(row.errors)) {
    for (const error of row.errors) parts.push(failureText(error, depth + 1));
  }
  if (row.cause) parts.push(failureText(row.cause, depth + 1));
  return parts.join("\n");
}

/**
 * Does this failure ask for the reasoning echo?
 *
 * The echo decision may be taken again only on this failure (see
 * `echoReasoning`): the rerun that fills it adds `reasoning_content` to
 * messages that already crossed the wire, and the provider's cache ends at the
 * first of them. A refusal about anything else — an image the upstream cannot
 * read cost chats `0d9f0e26` and `fd2cec73` 46 and 14 messages on 2026-11-30 —
 * must leave the decision, and with it the prefix, alone.
 */
export function demandsReasoningEcho(value: unknown): boolean {
  return /reasoning[_ -]?content|reasoning (?:is )?(?:required|missing)/i.test(failureText(value));
}

/**
 * Whether a failed attempt may take the echo decision back.
 *
 * Both halves have to hold: the answer was refused or never came (an accepted
 * one was read and cached whatever its stream did next, chat 74e07024), and it
 * was refused *for the echo* — see `demandsReasoningEcho`.
 */
export function retakesEcho(status: number | undefined, err: unknown): boolean {
  if (status !== undefined && status < 400) return false;
  return demandsReasoningEcho(err);
}
