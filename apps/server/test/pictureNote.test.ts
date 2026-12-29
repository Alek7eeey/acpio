// A picture in an answer is a path, and the chat draws it through its own file
// route (see `/api/sessions/:id/file`): a path with no file behind it, a folder,
// or a file that is not a picture ends as a caption instead of a picture. The
// model used to learn that only when the reader typed the complaint — this note
// carries the failure into the next turn's tail instead, so the reader never has
// to say it.
//
// The assertions run through the door the chat uses (POST /api/sessions/:id/prompt)
// against the deterministic fake agent, whose answer echoes the text it was
// handed: what the model read is what the test reads.

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import type { SessionDetailDto, SessionDto } from "@acpio/shared";
import { buildApp, useResetDb } from "./test-utils.js";
import { db } from "../src/db/client.js";
import { sessions as sessionsTable } from "../src/db/schema.js";
import { disposeRuntime, setAgentAvailable } from "../src/acp/sessionManager.js";
import { brokenPictures } from "../src/services/messageSnapshots.js";
import { pictureNoteText } from "../src/services/pictureNote.js";

const FAKE_AGENT = fileURLToPath(new URL("./fake-agent.mjs", import.meta.url));

let app: FastifyInstance;
const sessionIds: string[] = [];
const tempDirs: string[] = [];

/** A folder of its own per test — a path the chat's route reads from disk. */
async function tempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "acpio-picture-"));
  tempDirs.push(dir);
  return dir;
}

/** Point the omp adapter at the deterministic fake agent. */
async function connectAgent() {
  setAgentAvailable("omp", true);
  await app.inject({
    method: "PUT",
    url: "/api/settings",
    payload: {
      // The note is written in the reader's UI language.
      locale: "ru",
      connectedProvider: "omp",
      defaultProvider: "omp",
      ompCommand: process.execPath,
      ompArgs: [FAKE_AGENT],
    },
  });
}

async function newChat(cwd: string): Promise<string> {
  const res = await app.inject({ method: "POST", url: "/api/sessions", payload: { cwd } });
  expect(res.statusCode).toBe(200);
  const session = res.json() as SessionDto;
  sessionIds.push(session.id);
  return session.id;
}

/** The text parts of the messages of one role, joined. */
function textOf(detail: SessionDetailDto, role: "user" | "assistant"): string {
  return detail.messages
    .filter((m) => m.role === role)
    .flatMap((m) => m.parts)
    .map((p) => (p.type === "text" ? String(p.payload.text ?? "") : ""))
    .join("\n");
}

/**
 * What the agent answered last — the fake agent echoes the text it was handed.
 * The newest answer only: an echoed note stays in the transcript it was written
 * into, and a later turn's silence has to be read from its own answer.
 */
function echoed(detail: SessionDetailDto): string {
  const last = detail.messages.filter((m) => m.role === "assistant").at(-1);
  return (last?.parts ?? [])
    .map((p) => (p.type === "text" ? String(p.payload.text ?? "") : ""))
    .join("\n");
}

/** What the chat's transcript says in the reader's own messages. */
function said(detail: SessionDetailDto): string {
  return textOf(detail, "user");
}

/**
 * Ask, and wait for the whole turn to settle.
 *
 * `idle` is part of the wait on purpose: the picture's note is written while the
 * answer is finalized, just before the status leaves "running", so a prompt sent
 * any earlier would be the one turn that did not see it. `marker` is the word
 * this turn's answer must carry — not the text itself, because a picture that was
 * kept for the message leaves the answer pointing at the copy.
 */
async function ask(
  sessionId: string,
  text: string,
  marker = text,
): Promise<SessionDetailDto> {
  const res = await app.inject({
    method: "POST",
    url: `/api/sessions/${sessionId}/prompt`,
    payload: { text },
  });
  expect(res.statusCode).toBe(200);
  return waitForDetail(
    sessionId,
    (detail) => detail.status === "idle" && echoed(detail).includes(marker),
  );
}

async function waitForDetail(
  sessionId: string,
  check: (detail: SessionDetailDto) => boolean,
  timeoutMs = 8000,
): Promise<SessionDetailDto> {
  const deadline = Date.now() + timeoutMs;
  let last: SessionDetailDto | null = null;
  while (Date.now() < deadline) {
    const res = await app.inject({ method: "GET", url: `/api/sessions/${sessionId}` });
    expect(res.statusCode).toBe(200);
    last = res.json() as SessionDetailDto;
    if (check(last)) return last;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error(`session never reached the expected state: ${JSON.stringify(last?.messages)}`);
}

beforeEach(async () => {
  app = await buildApp();
  await db.delete(sessionsTable);
});

afterEach(async () => {
  for (const id of sessionIds.splice(0)) disposeRuntime(id);
  // Best effort: the fake agent's cwd is one of these folders and Windows can
  // still hold it for a moment after the process was asked to go.
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
  await app.close();
});

useResetDb();

describe("brokenPictures", () => {
  it("names a path no file stands behind, and a file that is not a picture", async () => {
    const cwd = await tempDir();
    await writeFile(path.join(cwd, "notes.md"), "# план\n");
    const text = "вот ![раздел](nope/shot.png) и ещё ![план](notes.md) — то же ![раздел](nope/shot.png)";
    expect(await brokenPictures(text, cwd)).toEqual([
      { path: "nope/shot.png", reason: "missing" },
      { path: "notes.md", reason: "notImage" },
    ]);
  });

  it("names a folder a picture points at as nothing to show", async () => {
    const cwd = await tempDir();
    await mkdir(path.join(cwd, "shots"));
    expect(await brokenPictures("![папка](shots)", cwd)).toEqual([
      { path: "shots", reason: "missing" },
    ]);
  });

  // Closing a task drops the lead chat's `.acpio/tasks/<id>` link while the
  // context folder stays; an answer written right after the close still names
  // the link (chat 954404ab), and its picture is found there.
  it("follows a closed task's .acpio/tasks link into its context folder", async () => {
    const cwd = await tempDir();
    const prevRoot = process.env.ACPIO_TASK_CONTEXT_DIR;
    process.env.ACPIO_TASK_CONTEXT_DIR = path.join(await tempDir(), "task-context");
    try {
      const taskId = "954404ab-c7d0-4a00-a88a-3e8391ca0297";
      const reports = path.join(process.env.ACPIO_TASK_CONTEXT_DIR, taskId, "reports");
      await mkdir(reports, { recursive: true });
      await writeFile(path.join(reports, "shot.png"), "пиксели");
      expect(
        await brokenPictures(`![снимок](.acpio/tasks/${taskId}/reports/shot.png)`, cwd),
      ).toEqual([]);
    } finally {
      if (prevRoot === undefined) delete process.env.ACPIO_TASK_CONTEXT_DIR;
      else process.env.ACPIO_TASK_CONTEXT_DIR = prevRoot;
    }
  });

  it("says nothing about markdown the answer only talks about", async () => {
    const cwd = await tempDir();
    // A fenced example and an inline span: the reader sees code, not a caption.
    const text = [
      "так вставляется картинка:",
      "```md",
      "![снимок](nope/shot.png)",
      "```",
      "в строке: `![снимок](nope/other.png)` — тоже код",
    ].join("\n");
    expect(await brokenPictures(text, cwd)).toEqual([]);
  });

  it("says nothing about a picture the route serves, an absolute path, or a URL", async () => {
    const cwd = await tempDir();
    await mkdir(path.join(cwd, "shots"));
    await writeFile(path.join(cwd, "shots", "shot.png"), "пиксели");
    const absolute = path.join(cwd, "shots", "shot.png");
    expect(
      await brokenPictures(
        [
          "![относительный](shots/shot.png)",
          `![абсолютный](${absolute})`,
          "![с пробелом](<shots/shot.png>)",
          "![внешний](https://example.com/shot.png)",
          "![встроенный](data:image/png;base64,AAAA)",
        ].join(" "),
        cwd,
      ),
    ).toEqual([]);
  });
});

describe("pictureNoteText", () => {
  it("keeps the model's own path, names the reason and what to do about it", () => {
    const note = pictureNoteText(
      [
        { path: "nope/shot.png", reason: "missing" },
        { path: "notes.md", reason: "notImage" },
        { path: "nope/shot.png", reason: "missing" },
      ],
      "C:/work/chat",
      "ru",
    );
    expect(note).toContain("[Картинки в предыдущем ответе]");
    expect(note).toContain("- `nope/shot.png` — файла нет по этому пути");
    expect(note).toContain("- `notes.md` — это не картинка");
    expect(note).toContain("C:/work/chat");
    // The same dead path twice is told once.
    expect(note.match(/nope\/shot\.png/g)).toHaveLength(1);
  });

  it("is nothing at all when every picture shows", () => {
    expect(pictureNoteText([], "C:/work/chat", "ru")).toBe("");
  });
});

describe("a broken picture and the next turn", () => {
  it("tells the model in the tail, once, and keeps the reader's own words", async () => {
    await connectAgent();
    const cwd = await tempDir();
    const id = await newChat(cwd);

    const first = await ask(id, "вот ![раздел](nope/shot.png) — тут всё");
    // The turn that wrote the link is already over: its note cannot ride it.
    expect(echoed(first)).not.toContain("[Картинки");

    const second = await ask(id, "дальше");
    // The model reads the failure behind the reader's words, with its own path.
    const model = echoed(second);
    expect(model).toContain("[Картинки в предыдущем ответе]");
    expect(model).toContain("- `nope/shot.png` — файла нет по этому пути");
    expect(model.indexOf("echo: дальше")).toBeLessThan(
      model.indexOf("[Картинки в предыдущем ответе]"),
    );
    // The transcript keeps what the reader typed: nobody wrote the note here.
    expect(said(second)).not.toContain("[Картинки");
    expect(said(second)).toContain("дальше");

    // One unanswered picture is not re-billed on every later turn.
    const third = await ask(id, "и ещё раз");
    expect(echoed(third)).not.toContain("[Картинки");
  });

  it("says nothing about a picture the reader can see", async () => {
    await connectAgent();
    const cwd = await tempDir();
    await writeFile(path.join(cwd, "shot.png"), "пиксели");
    const id = await newChat(cwd);

    const first = await ask(id, "вот ![снимок](shot.png) — смотри", "смотри");
    // The picture the answer meant was kept as a copy of this message (see
    // `snapshotMessageImages`) — the reader sees it, so there is nothing to say.
    expect(echoed(first)).toContain(".acpio-attachments");
    expect(echoed(await ask(id, "дальше"))).not.toContain("[Картинки");
  });
});

/**
 * A picture's failure the disk cannot prove — the bytes are not the picture
 * their name claims — is reported by the chat's own browser (`MarkdownImage`'s
 * `onError` → `reportBrokenPicture` → this route). What the server can still
 * decide is *why*, so the model reads a diagnosis and not a guess.
 */
describe("a picture the reader's browser could not draw", () => {
  /** The newest answer's id — the message a report is judged against. */
  function lastAnswerId(detail: SessionDetailDto): string {
    return detail.messages.filter((m) => m.role === "assistant").at(-1)!.id;
  }

  async function report(id: string, src: string, messageId?: string) {
    const res = await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/picture-failed`,
      payload: messageId ? { src, messageId } : { src },
    });
    expect(res.statusCode).toBe(200);
    return res.json() as { ok: boolean; noted: boolean };
  }

  it("reaches the next turn once, told apart from a path with no file", async () => {
    await connectAgent();
    const cwd = await tempDir();
    await writeFile(path.join(cwd, "shot.png"), "<html>404 Not Found</html>");
    const id = await newChat(cwd);
    const messageId = lastAnswerId(await ask(id, "готово"));

    // The file is there and named like a picture: the disk says nothing, the
    // browser said everything.
    expect(await report(id, "shot.png", messageId)).toEqual({ ok: true, noted: true });
    // A second report of the same picture is the same picture.
    await report(id, "shot.png", messageId);

    const model = echoed(await ask(id, "дальше"));
    expect(model).toContain("[Картинки в предыдущем ответе]");
    expect(model).toContain(
      "- `shot.png` — браузер читателя не смог её открыть — файл есть, но это не рабочая картинка",
    );
    expect(model.match(/`shot\.png`/g)).toHaveLength(1);
  });

  it("names a URL the chat fetched itself as it was written", async () => {
    await connectAgent();
    const cwd = await tempDir();
    const id = await newChat(cwd);
    const messageId = lastAnswerId(await ask(id, "готово"));

    await report(id, "https://example.com/shot.png", messageId);

    const model = echoed(await ask(id, "дальше"));
    expect(model).toContain("- `https://example.com/shot.png` — браузер читателя не смог её открыть");
  });

  it("says nothing about a picture of an answer the reader scrolled back to", async () => {
    await connectAgent();
    const cwd = await tempDir();
    const id = await newChat(cwd);
    const older = lastAnswerId(await ask(id, "первый"));
    lastAnswerId(await ask(id, "второй"));

    expect(await report(id, "shot.png", older)).toEqual({ ok: true, noted: false });
    expect(echoed(await ask(id, "третий"))).not.toContain("[Картинки");
  });
});
