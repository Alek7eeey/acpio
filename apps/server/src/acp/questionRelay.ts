/**
 * A child chat's question reaches its orchestrator: the note that tells it what
 * was asked, and the reverse mapping — the orchestrator's `chat_send` words back
 * into the answers the question card expects (see `answerOpenQuestion` in
 * `sessionManager`).
 *
 * A card is the payload of a pending `question` part: a form elicitation
 * (`ask`, `ask_human`) and an agent's `ask_question` write the same
 * `{ title, questions }` shape — the fields read below are the ones both fill.
 */

export interface RelayedQuestionOption {
  id: string;
  label: string;
}

export interface RelayedQuestion {
  id: string;
  prompt: string;
  description?: string;
  options: RelayedQuestionOption[];
  /** A checkbox group: several options may be picked. */
  allowMultiple?: boolean;
  /** A yes/no card with no options of its own. */
  booleanChoice?: boolean;
  /** A question with options that also takes the answer in the reader's own words. */
  freeTextField?: string;
  textInput?: boolean;
}

function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** The questions a `question` part payload carries, in card order. */
export function readRelayedQuestions(payload: Record<string, unknown>): RelayedQuestion[] {
  const rows = Array.isArray(payload.questions) ? payload.questions : [];
  const questions: RelayedQuestion[] = [];
  for (const raw of rows) {
    const row = (raw ?? {}) as Record<string, unknown>;
    const id = asText(row.id);
    const prompt = asText(row.prompt) || asText(row.question);
    if (!id || !prompt) continue;
    const options: RelayedQuestionOption[] = [];
    for (const entry of Array.isArray(row.options) ? row.options : []) {
      const opt = (entry ?? {}) as Record<string, unknown>;
      const label = asText(opt.label) || asText(opt.id);
      if (!label) continue;
      options.push({ id: asText(opt.id) || label, label });
    }
    const description = asText(row.description);
    const freeTextField = asText(row.freeTextField);
    questions.push({
      id,
      prompt,
      ...(description ? { description } : {}),
      options,
      ...(row.allowMultiple === true || row.multiple === true ? { allowMultiple: true } : {}),
      ...(row.booleanChoice === true ? { booleanChoice: true } : {}),
      ...(freeTextField ? { freeTextField } : {}),
      ...(row.textInput === true ? { textInput: true } : {}),
    });
  }
  return questions;
}

function describeQuestion(q: RelayedQuestion, index: number, ru: boolean): string {
  const lines = [`${index > 0 ? `${index}. ` : ""}${q.prompt}`];
  if (q.description) lines.push(`   ${q.description}`);
  if (q.options.length) {
    lines.push(`   ${ru ? "Варианты" : "Options"}: ${q.options.map((o) => o.label).join(" / ")}`);
  } else if (q.booleanChoice) {
    lines.push(`   ${ru ? "Варианты" : "Options"}: ${ru ? "да / нет" : "yes / no"}`);
  }
  return lines.join("\n");
}

/**
 * The note the owner (orchestrator) wakes on: the question as the card shows
 * it, and the one way to answer — `chat_send`, whose message becomes the answer
 * instead of a turn queued behind a question nobody answers.
 */
export function formatQuestionNote(opts: {
  locale: string;
  chatName: string;
  chatId: string;
  payload: Record<string, unknown>;
}): string {
  const ru = opts.locale === "ru";
  const { chatName, chatId, payload } = opts;
  const questions = readRelayedQuestions(payload);
  const title = asText(payload.title);
  const head = ru
    ? `[Чат] «${chatName}» (id ${chatId}) спрашивает и ждёт ответа:`
    : `[Chat] "${chatName}" (id ${chatId}) asks and waits for an answer:`;
  const body: string[] = [];
  if (questions.length > 1) {
    if (title) body.push(title);
    questions.forEach((q, i) => body.push(describeQuestion(q, i + 1, ru)));
  } else if (questions.length === 1) {
    // The single question's prompt and the card's message are usually the same
    // line — repeating it would say nothing.
    const q = questions[0]!;
    if (title && title.toLowerCase() !== q.prompt.toLowerCase()) body.push(title);
    body.push(describeQuestion(q, 0, ru));
  } else if (title) {
    body.push(title);
  }
  const how = ru
    ? `Ответить — chat_send(chatId: "${chatId}", text: "…"): сообщение станет ответом на вопрос, и чат продолжит ход.` +
      (questions.length > 1
        ? ` Вопросов ${questions.length} — напиши по строке на каждый, в порядке карточки.`
        : "") +
      ` Если решать должен человек — спроси его сам через ask_human и передай сюда его ответ.`
    : `Answer with chat_send(chatId: "${chatId}", text: "…"): the message is delivered as the answer and the chat continues its turn.` +
      (questions.length > 1
        ? ` The card asks ${questions.length} questions — write one per line, in the card's order.`
        : "") +
      ` If the decision is the human's, ask them yourself with ask_human and pass their answer on.`;
  return [head, ...body, "", how].join("\n");
}

type AnswerRow = { questionId: string; selectedOptionIds: string[]; freeText?: string };

function normalize(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function pickOption(options: RelayedQuestionOption[], value: string): RelayedQuestionOption | undefined {
  const v = normalize(value);
  if (!v) return undefined;
  return options.find((o) => normalize(o.id) === v) ?? options.find((o) => normalize(o.label) === v);
}

/**
 * One answer as the card's UI sends it: the option named by its label or id is
 * picked, the words answer the question themselves when the card takes free
 * text (its own field, or a text question). A card that allows neither refuses
 * with the options it offers, so the orchestrator can name one instead of the
 * answer silently vanishing.
 */
function answerRowFor(q: RelayedQuestion, text: string): AnswerRow {
  const value = text.trim();
  const v = normalize(value);
  if (q.booleanChoice) {
    if (["да", "yes", "true", "1", "верно"].includes(v)) return { questionId: q.id, selectedOptionIds: ["true"] };
    if (["нет", "no", "false", "0", "не"].includes(v)) return { questionId: q.id, selectedOptionIds: ["false"] };
    throw new Error(`«${q.prompt}» — вопрос да/нет: ответь «да» или «нет».`);
  }
  const options = q.options;
  if (!options.length) return { questionId: q.id, selectedOptionIds: [], freeText: value };
  if (q.allowMultiple) {
    // Several choices are named apart: «Postgres, Redis».
    const parts = value.split(/\s*[,;]\s*|\r?\n/).map((p) => p.trim()).filter(Boolean);
    if (parts.length > 1) {
      const picked = parts.map((p) => pickOption(options, p));
      if (picked.every((o): o is RelayedQuestionOption => o !== undefined)) {
        return { questionId: q.id, selectedOptionIds: picked.map((o) => o.id) };
      }
    }
  }
  const exact = pickOption(options, value);
  if (exact) return { questionId: q.id, selectedOptionIds: [exact.id] };
  // A sentence around one option's wording names that option; two options in
  // one sentence are a choice the orchestrator has to make itself.
  const mentioned = options.filter((o) => normalize(o.label).length > 0 && v.includes(normalize(o.label)));
  if (mentioned.length === 1) return { questionId: q.id, selectedOptionIds: [mentioned[0]!.id] };
  if (mentioned.length > 1) {
    throw new Error(
      `ответ подходит к нескольким вариантам (${mentioned.map((o) => o.label).join(" / ")}) — назови один.`,
    );
  }
  if (q.freeTextField) return { questionId: q.id, selectedOptionIds: [], freeText: value };
  throw new Error(
    `ответ не совпал ни с одним вариантом (${options.map((o) => o.label).join(" / ")}) — назови вариант его формулировкой.`,
  );
}

/**
 * The message text as the UI outcome the question card's answer is: one row per
 * question. A card with several questions takes one line per question, in the
 * card's order — a single line cannot say which question it answered.
 */
export function answerOutcomeFromText(
  payload: Record<string, unknown>,
  text: string,
): Record<string, unknown> {
  const questions = readRelayedQuestions(payload);
  if (!questions.length) throw new Error("в карточке нет вопросов — отвечать не на что.");
  let texts: string[];
  if (questions.length === 1) {
    texts = [text.trim()];
  } else {
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length !== questions.length) {
      throw new Error(
        `в карточке ${questions.length} вопроса — ответь по строке на каждый, в порядке карточки ` +
          `(строк в ответе: ${lines.length}).`,
      );
    }
    texts = lines;
  }
  const answers = questions.map((q, i) => answerRowFor(q, texts[i] ?? ""));
  return { outcome: { outcome: "answered", answers } };
}
