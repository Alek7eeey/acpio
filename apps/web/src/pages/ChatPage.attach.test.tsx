// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { DEFAULT_SETTINGS, type MessagePartDto, type SessionDetailDto } from "@acpio/shared";
import { useAppStore } from "../lib/store";
import { composerDraftSnapshot, forgetComposerDraft, seedComposerDrafts } from "../lib/composerDrafts";
import { I18nProvider } from "../lib/i18n";
import { ChatPage } from "./ChatPage";
import styles from "./ChatPage.module.css";

const apiMock = vi.hoisted(() => ({
  uploadAttachment: vi.fn(async () => ({
    name: "screenshot.png",
    path: "E:/proj/.acpio-attachments/s1/screenshot.png",
    size: 4,
  })),
  prompt: vi.fn(async () => ({})),
  // A partial save answers with the whole settings object, as the server does:
  // the store takes its settings from this answer, so an empty one leaves every
  // page reading undefined.
  updateSettings: vi.fn(async (patch: Record<string, unknown>) => ({
    ...useAppStore.getState().settings,
    ...patch,
  })),
  // The files a reader copied in the file manager: the browser hides a copied
  // file list, so the server names them (see the paste tests below).
  clipboardFiles: vi.fn(async () => ({
    files: [] as Array<{ name: string; path: string }>,
  })),
}));

vi.mock("../lib/api", () => {
  const target: Record<string, unknown> = {
    uploadAttachment: apiMock.uploadAttachment,
    prompt: apiMock.prompt,
    updateSettings: apiMock.updateSettings,
    clipboardFiles: apiMock.clipboardFiles,
    // A running turn pulls the git chip in; an empty `{}` from the generic
    // proxy would leave `status.files` undefined and crash the chip row.
    gitStatus: vi.fn(async () => ({
      branch: "dev",
      files: [],
      additions: 0,
      deletions: 0,
      dirty: false,
    })),
  };
  return {
    api: new Proxy(target, {
      get: (t, prop: string) => {
        if (prop === "then") return undefined;
        if (!(prop in t)) t[prop] = vi.fn(async () => ({}));
        return t[prop];
      },
    }),
  };
});
vi.mock("../lib/useSessionSocket", () => ({ useSessionSocket: () => {} }));

if (!window.matchMedia) {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as never;
}

if (!("ResizeObserver" in window)) {
  (window as unknown as Record<string, unknown>).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

/** A chat whose agent is mid-turn — the composer shows Stop, not Send. */
function runningSession(): SessionDetailDto {
  return {
    id: "s1",
    title: "Working",
    provider: "omp",
    cwd: "E:/proj",
    mode: "agent",
    status: "running",
    acpSessionId: null,
    themeId: null,
    sortOrder: 0,
    pinned: false,
    archived: false,
    boardId: null,
    taskDescription: null,
    startedAt: "2026-10-01T09:00:00.000Z",
    doneAt: null,
    mcpDisabledIds: [],
    createdAt: "2026-10-01T09:00:00.000Z",
    updatedAt: "2026-10-01T09:00:05.000Z",
    lastMessageAt: "2026-10-01T09:00:05.000Z",
    messages: [
      { id: "u1", sessionId: "s1", role: "user", createdAt: "2026-10-01T09:00:00.000Z", parts: [] },
    ],
  };
}

/** An idle chat holding one user message with text and a landed image part. */
function landedImageSession(): SessionDetailDto {
  const detail = runningSession();
  detail.status = "idle";
  detail.messages = [
    {
      id: "u1",
      sessionId: "s1",
      role: "user",
      createdAt: "2026-10-01T09:00:00.000Z",
      parts: [
        {
          id: "u1-text",
          messageId: "u1",
          type: "text",
          order: 0,
          payload: { text: "что тут" },
          createdAt: "2026-10-01T09:00:00.000Z",
        } satisfies MessagePartDto,
        {
          id: "u1-file-0",
          messageId: "u1",
          type: "file",
          order: 1,
          payload: { name: "shot.png", fileId: "shot.png", size: 1234, mime: "image/png" },
          createdAt: "2026-10-01T09:00:00.000Z",
        } satisfies MessagePartDto,
      ],
    },
  ];
  return detail;
}

/** An idle chat holding one user message with a landed file that is no picture. */
function landedFileSession(name: string, path?: string): SessionDetailDto {
  const detail = landedImageSession();
  detail.messages[0]!.parts = [
    {
      id: "u1-text",
      messageId: "u1",
      type: "text",
      order: 0,
      payload: { text: `вот ${name}` },
      createdAt: "2026-10-01T09:00:00.000Z",
    } satisfies MessagePartDto,
    {
      id: "u1-file-0",
      messageId: "u1",
      type: "file",
      order: 1,
      payload: { name, fileId: name, size: 900, ...(path ? { path } : {}) },
      createdAt: "2026-10-01T09:00:00.000Z",
    } satisfies MessagePartDto,
  ];
  return detail;
}

/** The chip above the composer — the file the text names, by name alone. */
async function stagedChip(container: HTMLElement): Promise<Element> {
  await waitFor(() => expect(container.querySelector(`.${styles.pendingFileChip}`)).toBeTruthy());
  return container.querySelector(`.${styles.pendingFileChip}`)!;
}

function pasteImage(textarea: HTMLElement) {
  const file = new File([new Uint8Array([137, 80, 78, 71])], "screenshot.png", {
    type: "image/png",
  });
  fireEvent.paste(textarea, { clipboardData: { files: [file], items: [] } });
  return file;
}

/** Several files at once — the clipboard of a file manager, not a screenshot. */
function pasteFiles(textarea: HTMLElement, names: string[]) {
  const files = names.map((name) => new File([new Uint8Array([1])], name, { type: "text/plain" }));
  fireEvent.paste(textarea, { clipboardData: { files, items: [] } });
}

beforeEach(() => {
  const detail = runningSession();
  useAppStore.setState({
    settings: { ...DEFAULT_SETTINGS, locale: "ru" as const },
    sessions: [detail],
    activeSessionId: "s1",
    activeSession: detail,
    sessionLoading: false,
    error: null,
    chatPaneIds: ["s1"],
    focusedPaneIndex: 0,
    unseenFinishedTurns: {},
    sessionDetails: { s1: detail },
    // A turn that a previous test started never ends here (no server frames
    // arrive), and a busy chat queues the next prompt instead of sending it.
    inflight: 0,
    inflightBySession: {},
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  localStorage.clear();
  // The draft registry is module state: a draft (and the files it staged) left
  // behind would come back as a chip in the next test's composer.
  for (const key of Object.keys(composerDraftSnapshot())) forgetComposerDraft(key);
});

function renderComposer() {
  return render(
    <MemoryRouter initialEntries={["/chat"]}>
      <I18nProvider>
        <ChatPage />
      </I18nProvider>
    </MemoryRouter>,
  );
}

describe("composer attachments during a running turn", () => {
  // Regression: the paperclip was disabled while the agent worked, so a file
  // could not be staged for the next message — and a pasted screenshot was
  // dropped without a word.
  it("keeps the paperclip live and stages a pasted image", async () => {
    const { container } = renderComposer();
    const textarea = container.querySelector("textarea")!;
    await screen.findByLabelText("Остановить");

    const attach = container.querySelector<HTMLButtonElement>(`.${styles.attachBtn}`)!;
    expect(attach).toBeTruthy();
    expect(attach.disabled).toBe(false);

    pasteImage(textarea);

    expect(await stagedChip(container)).toBeTruthy();
    expect(apiMock.uploadAttachment).toHaveBeenCalledWith("s1", expect.any(File), "screenshot.png");
  });

  // The staged file must wait for the next prompt: while a turn runs the send
  // button is the stop button, so nothing can leave with the running turn.
  it("offers no send button to push a staged file into the running turn", async () => {
    const { container } = renderComposer();
    const textarea = container.querySelector("textarea")!;
    await screen.findByLabelText("Остановить");

    pasteImage(textarea);
    expect(await stagedChip(container)).toBeTruthy();

    expect(screen.queryByLabelText("Отправить")).toBeNull();
    expect(screen.getByLabelText("Остановить")).toBeTruthy();
  });

  // The staged file sits above the composer's meta chips (terminal, tokens,
  // changed files, MCP, path), not squeezed between them and the input.
  it("stacks staged attachments above the composer meta chips", async () => {
    const { container } = renderComposer();
    const textarea = container.querySelector("textarea")!;
    await screen.findByLabelText("Остановить");

    pasteImage(textarea);
    await stagedChip(container);

    const pending = container.querySelector(`.${styles.pendingFiles}`);
    const meta = container.querySelector(`.${styles.composerMetaShell}`);
    expect(pending).toBeTruthy();
    expect(meta).toBeTruthy();
    expect(
      pending!.compareDocumentPosition(meta!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});

// The field is where the reader types, and the path a staged upload has — a
// session UUID and the folder it landed in — names nothing they chose. The
// composer shows the file's name alone; the path is written when the message
// goes out, so the agent reads the same file the chip holds.
describe("the link an attached file writes into the composer", () => {
  /** An idle chat with nothing in it — the composer can send. */
  function idleSession(): SessionDetailDto {
    const detail = runningSession();
    detail.status = "idle";
    detail.messages = [];
    return detail;
  }

  // Every file is named in the text, not only the last one: the message says
  // what the prompt carries, and each name is painted as its own link.
  it("names every attached file", async () => {
    apiMock.uploadAttachment
      .mockResolvedValueOnce({
        name: "notes.txt",
        path: "E:/proj/.acpio-attachments/s1/notes.txt",
        size: 1,
      })
      .mockResolvedValueOnce({
        name: "plan.md",
        path: "E:/proj/.acpio-attachments/s1/plan.md",
        size: 1,
      });
    const { container } = renderComposer();
    const textarea = container.querySelector("textarea")!;
    await screen.findByLabelText("Остановить");
    fireEvent.change(textarea, { target: { value: "" } });

    pasteFiles(textarea, ["notes.txt", "plan.md"]);

    await waitFor(() => expect(textarea.value).toBe("notes.txt plan.md"));
    expect(
      Array.from(container.querySelectorAll(`.${styles.pillLink}`)).map((el) => el.textContent),
    ).toEqual(["notes.txt", "plan.md"]);
  });

  // The caret sits right after the name a paste wrote, so a second paste lands
  // on top of the first: without a space the two names read as one file.
  it("keeps a second paste off the name of the first", async () => {
    const { container } = renderComposer();
    const textarea = container.querySelector<HTMLTextAreaElement>("textarea")!;
    await screen.findByLabelText("Остановить");
    fireEvent.change(textarea, { target: { value: "" } });

    pasteImage(textarea);
    await waitFor(() => expect(textarea.selectionStart).toBe("screenshot.png".length));

    pasteImage(textarea);

    await waitFor(() => expect(textarea.value).toBe("screenshot.png screenshot.png"));
  });

  // The server renames a file whose name is taken, and the text has to follow:
  // a name in the message that no file answers to is a link to nothing.
  it("follows the name the server had to give", async () => {
    apiMock.uploadAttachment.mockResolvedValueOnce({
      name: "screenshot-2.png",
      path: "E:/proj/.acpio-attachments/s1/screenshot-2.png",
      size: 4,
    });
    const { container } = renderComposer();
    const textarea = container.querySelector("textarea")!;
    await screen.findByLabelText("Остановить");
    fireEvent.change(textarea, { target: { value: "" } });

    pasteImage(textarea);

    await waitFor(() => expect(textarea.value).toBe("screenshot-2.png"));
  });

  // Nothing landed, so nothing may be named: the name leaves the text with the
  // file it pointed at.
  it("takes the name back out when the upload fails", async () => {
    apiMock.uploadAttachment.mockRejectedValueOnce(new Error("nope"));
    const { container } = renderComposer();
    const textarea = container.querySelector("textarea")!;
    await screen.findByLabelText("Остановить");
    fireEvent.change(textarea, { target: { value: "посмотри " } });

    pasteImage(textarea);
    await waitFor(() => expect(textarea.value).toBe("посмотри screenshot.png"));

    await waitFor(() => expect(textarea.value).toBe("посмотри"));
  });

  // The field is a textarea, so the link is drawn under it: the same text, the
  // file's name marked. The textarea's own text is transparent.
  it("paints the file's name as the link it is", async () => {
    const { container } = renderComposer();
    const textarea = container.querySelector("textarea")!;
    await screen.findByLabelText("Остановить");
    fireEvent.change(textarea, { target: { value: "" } });

    pasteImage(textarea);
    await waitFor(() => expect(textarea.value).toBe("screenshot.png"));

    const painted = container.querySelector(`.${styles.pillMirror}`)!;
    expect(painted.textContent).toBe("screenshot.png");
    expect(painted.querySelector(`.${styles.pillLink}`)?.textContent).toBe("screenshot.png");
  });

  // Nothing to colour as a link: the field paints its own text, so the glyphs
  // and the caret are one layer. Two layers is where the caret drifts — a
  // textarea and a div need not space every glyph alike.
  it("paints its own text while no file's name is in the draft", async () => {
    const { container } = renderComposer();
    const textarea = container.querySelector("textarea")!;
    await screen.findByLabelText("Остановить");
    fireEvent.change(textarea, { target: { value: "привет" } });
    const pill = textarea.closest(`.${styles.pill}`)!;
    expect(pill.className).not.toContain(styles.pillPainted);

    pasteImage(textarea);
    await waitFor(() => expect(textarea.value).toBe("привет screenshot.png"));
    expect(pill.className).toContain(styles.pillPainted);
  });

  it("names the file alone while the reader types", async () => {
    const { container } = renderComposer();
    const textarea = container.querySelector("textarea")!;
    await screen.findByLabelText("Остановить");
    // A draft outlives the pane that typed it (lib/composerDrafts), so a test
    // starts from whatever the one before it left in the field.
    fireEvent.change(textarea, { target: { value: "" } });

    pasteImage(textarea);

    await waitFor(() => expect(textarea.value).toBe("screenshot.png"));
  });

  // The text leaves as it was typed — the name, no address. The address is
  // written into the agent's own copy of the prompt on the server (see
  // runPrompt), so the message the reader keeps reads like the field did.
  it("sends the text as it was typed", async () => {
    const detail = idleSession();
    useAppStore.setState({ sessions: [detail], activeSession: detail, sessionDetails: { s1: detail } });

    const { container } = renderComposer();
    const textarea = container.querySelector("textarea")!;
    fireEvent.change(textarea, { target: { value: "" } });
    pasteImage(textarea);
    await waitFor(() => expect(textarea.value).toBe("screenshot.png"));

    fireEvent.change(textarea, { target: { value: "посмотри screenshot.png" } });
    fireEvent.click(screen.getByLabelText("Отправить"));

    await waitFor(() => expect(apiMock.prompt).toHaveBeenCalled());
    expect(apiMock.prompt.mock.calls[0]![1]).toBe("посмотри screenshot.png");
  });

  // Copying the chip hands over what the composer shows — the name — not the
  // path form the message is written with.
  it("copies the name from the chip, not the path", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const { container } = renderComposer();
    const textarea = container.querySelector("textarea")!;
    await screen.findByLabelText("Остановить");
    fireEvent.change(textarea, { target: { value: "" } });
    pasteImage(textarea);
    const chip = await stagedChip(container);

    fireEvent.contextMenu(chip);
    fireEvent.click(await screen.findByText("Скопировать ссылку на файл"));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith("screenshot.png"));
  });

  // A reload brings the draft back: the text names the file, and the path it was
  // staged at travelled with the draft, so the chip returns and the link gets
  // its destination at send — nothing to upload again.
  it("brings the chip and the path back with a restored draft", async () => {
    const detail = idleSession();
    useAppStore.setState({ sessions: [detail], activeSession: detail, sessionDetails: { s1: detail } });
    seedComposerDrafts({
      s1: {
        text: "посмотри screenshot.png",
        files: [{ name: "screenshot.png", path: "E:/proj/.acpio-attachments/s1/screenshot.png" }],
      },
    });

    const { container } = renderComposer();
    const textarea = container.querySelector("textarea")!;
    await waitFor(() => expect(textarea.value).toBe("посмотри screenshot.png"));
    expect(await stagedChip(container)).toBeTruthy();

    fireEvent.click(screen.getByLabelText("Отправить"));

    await waitFor(() => expect(apiMock.prompt).toHaveBeenCalled());
    expect(apiMock.prompt.mock.calls[0]![1]).toBe("посмотри screenshot.png");
  });
});

// A chip the reader has not sent yet is still a file they brought: it is worth a
// look without sending it first, and without a round trip through the server
// while the bytes are already in the browser.
describe("a staged chip before it is sent", () => {
  it("opens a picture under the picture viewer", async () => {
    const { container } = renderComposer();
    const textarea = container.querySelector("textarea")!;
    await screen.findByLabelText("Остановить");
    fireEvent.change(textarea, { target: { value: "" } });

    pasteImage(textarea);
    fireEvent.click(await stagedChip(container));

    expect(await screen.findByLabelText("Просмотр картинки")).toBeTruthy();
  });

  it("opens anything else under the file viewer", async () => {
    apiMock.uploadAttachment.mockResolvedValueOnce({
      name: "report.pdf",
      path: "E:/proj/.acpio-attachments/s1/report.pdf",
      size: 900,
    });
    const { container } = renderComposer();
    const textarea = container.querySelector("textarea")!;
    await screen.findByLabelText("Остановить");
    fireEvent.change(textarea, { target: { value: "" } });

    pasteFiles(textarea, ["report.pdf"]);
    await waitFor(() =>
      expect(container.querySelector(`.${styles.pendingFileChip}`)?.getAttribute("data-status")).toBe(
        "ready",
      ),
    );
    fireEvent.click(await stagedChip(container));

    const viewer = await screen.findByLabelText("Просмотр файла");
    expect(viewer.textContent).toContain("report.pdf");
    // The bytes the composer already holds — no upload, no send.
    expect(viewer.querySelector("iframe")?.getAttribute("src")).toMatch(/^blob:/);
    expect(apiMock.prompt).not.toHaveBeenCalled();
  });

  // The blue name in the field is the same door its chip is: a click on it
  // opens the file without sending the prompt first.
  it("opens a staged file from its name in the field", async () => {
    apiMock.uploadAttachment.mockResolvedValueOnce({
      name: "report.pdf",
      path: "E:/proj/.acpio-attachments/s1/report.pdf",
      size: 900,
    });
    const { container } = renderComposer();
    const textarea = container.querySelector("textarea")!;
    await screen.findByLabelText("Остановить");
    fireEvent.change(textarea, { target: { value: "" } });

    pasteFiles(textarea, ["report.pdf"]);
    await waitFor(() =>
      expect(container.querySelector(`.${styles.pillLink}`)?.textContent).toBe("report.pdf"),
    );
    fireEvent.click(container.querySelector(`.${styles.pillLink}`)!);

    const viewer = await screen.findByLabelText("Просмотр файла");
    expect(viewer.textContent).toContain("report.pdf");
  });

  // The chip is a button for the keyboard as well: a reader who tabs to it
  // opens the file with the key they already use everywhere else.
  it("opens from the keyboard", async () => {
    const { container } = renderComposer();
    const textarea = container.querySelector("textarea")!;
    await screen.findByLabelText("Остановить");
    fireEvent.change(textarea, { target: { value: "" } });

    pasteImage(textarea);
    fireEvent.keyDown(await stagedChip(container), { key: "Enter" });

    expect(await screen.findByLabelText("Просмотр картинки")).toBeTruthy();
  });

  // Dropping the file is not a look at it: the chip owns that press, and the X
  // inside it must not hand it over.
  it("does not open the viewer from the remove button", async () => {
    const { container } = renderComposer();
    const textarea = container.querySelector("textarea")!;
    await screen.findByLabelText("Остановить");
    fireEvent.change(textarea, { target: { value: "" } });

    pasteImage(textarea);
    const chip = await stagedChip(container);
    fireEvent.click(chip.querySelector(`.${styles.pendingFileRemove}`)!);

    expect(screen.queryByLabelText("Просмотр картинки")).toBeNull();
    expect(container.querySelector(`.${styles.pendingFileChip}`)).toBeNull();
  });
});

describe("attached image in a landed user message", () => {
  // The message reads like the field that wrote it: the file's name is the
  // link, and the address behind it is this message's own file part.
  it("names the file as a link in the message text", async () => {
    const detail = landedImageSession();
    detail.messages[0]!.parts[0]!.payload = { text: "что тут shot.png" };
    useAppStore.setState({ sessions: [detail], activeSession: detail, sessionDetails: { s1: detail } });

    const { container } = renderComposer();
    const link = container.querySelector<HTMLButtonElement>(`.${styles.userBubble} .${styles.userFileLink}`);
    expect(link?.textContent).toBe("shot.png");
  });

  // The name in the text and the preview above the chip are the reader's own
  // picture: both open it under the viewer the agent's images get, not a tab.
  it("opens the picture under the viewer from the name in the text", async () => {
    const detail = landedImageSession();
    detail.messages[0]!.parts[0]!.payload = { text: "что тут shot.png" };
    useAppStore.setState({ sessions: [detail], activeSession: detail, sessionDetails: { s1: detail } });

    const { container } = renderComposer();
    fireEvent.click(container.querySelector(`.${styles.userBubble} .${styles.userFileLink}`)!);

    expect(await screen.findByLabelText("Просмотр картинки")).toBeTruthy();
    expect(document.body.querySelector<HTMLImageElement>(`img[src*="/attachments/shot.png"]`)).toBeTruthy();
  });

  // Editing a message rewrites its words, not its files: what the message
  // carries shows up in the composer as chips, next to the text it also carries.
  it("brings the message's own files back into the composer for an edit", async () => {
    const detail = landedImageSession();
    useAppStore.setState({ sessions: [detail], activeSession: detail, sessionDetails: { s1: detail } });

    const { container } = renderComposer();
    fireEvent.click(await screen.findByLabelText("Редактировать"));

    const chip = await waitFor(() => {
      const found = container.querySelector(`.${styles.pendingFiles} .${styles.pendingFileChip}`);
      expect(found).toBeTruthy();
      return found!;
    });
    expect(chip.textContent).toContain("shot.png");
    // The text of the message came back with them.
    expect(container.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("что тут");
  });

  // The chip of a picture opens the same viewer its preview does — the name
  // below the thumbnail is not a download either.
  it("opens the picture under the viewer from its chip", async () => {
    const detail = landedImageSession();
    useAppStore.setState({ sessions: [detail], activeSession: detail, sessionDetails: { s1: detail } });

    const { container } = renderComposer();
    fireEvent.click(container.querySelector(`a.${styles.userFileChip}`)!);

    expect(await screen.findByLabelText("Просмотр картинки")).toBeTruthy();
  });

  // A file part with no id has no bytes to show: the chip stays text, and a
  // click on it is not a door to an empty viewer.
  it("leaves a chip with no file id alone", async () => {
    const detail = landedImageSession();
    detail.messages[0]!.parts = [
      {
        id: "u1-file-0",
        messageId: "u1",
        type: "file",
        order: 0,
        payload: { name: "lost.pdf", size: 12 },
        createdAt: "2026-10-01T09:00:00.000Z",
      } satisfies MessagePartDto,
    ];
    useAppStore.setState({ sessions: [detail], activeSession: detail, sessionDetails: { s1: detail } });

    const { container } = renderComposer();
    const chip = container.querySelector(`span.${styles.userFileChip}`);
    expect(chip?.textContent).toContain("lost.pdf");

    fireEvent.click(chip!);
    expect(screen.queryByLabelText("Просмотр файла")).toBeNull();
  });

  it("opens the picture under the viewer from its preview", async () => {
    const detail = landedImageSession();
    useAppStore.setState({ sessions: [detail], activeSession: detail, sessionDetails: { s1: detail } });

    const { container } = renderComposer();
    fireEvent.click(container.querySelector(`.${styles.userFilePreviewWrap}`)!);

    expect(await screen.findByLabelText("Просмотр картинки")).toBeTruthy();
  });

  // Regression: once the server echoed the file part with its fileId, the chip
  // was replaced by the preview alone, so the file name vanished. The image
  // preview belongs above the chip, and the chip (with the name) stays.
  it("keeps the file chip below the image preview", async () => {
    const detail = landedImageSession();
    useAppStore.setState({ sessions: [detail], activeSession: detail, sessionDetails: { s1: detail } });

    const { container } = renderComposer();
    const item = container.querySelector(`.${styles.userFileItem}`);
    expect(item).toBeTruthy();

    const preview = item!.querySelector(`.${styles.userFilePreviewWrap}`);
    const chip = item!.querySelector(`.${styles.userFileChip}`);
    expect(preview).toBeTruthy();
    expect(chip?.textContent).toContain("shot.png");
    // Image first (above), chip second (below).
    expect(item!.firstElementChild).toBe(preview);
  });

  // The file behind a landed attachment can be deleted from the session folder
  // afterwards; its preview then 404s. A bare broken image leaves the reader
  // guessing, so the notice spells out the reason and the dead download link is
  // dropped.
  it("replaces a deleted image preview with a file-not-found notice", async () => {
    const detail = landedImageSession();
    useAppStore.setState({ sessions: [detail], activeSession: detail, sessionDetails: { s1: detail } });

    const { container } = renderComposer();
    const img = container.querySelector<HTMLImageElement>(`.${styles.userFilePreview}`);
    expect(img).toBeTruthy();

    fireEvent.error(img!);

    expect(await screen.findByText("Файл не найден — возможно, он был удалён")).toBeTruthy();
    expect(container.querySelector(`.${styles.userFilePreviewWrap}`)).toBeNull();
    expect(container.querySelector(`a.${styles.userFileChip}`)).toBeNull();
    expect(container.querySelector(`span.${styles.userFileChip}`)?.textContent).toContain("shot.png");
  });
});

// The report: every attachment but a picture left the app as a download on a
// click. The renderer the git tab draws a changed file with is what opens it
// now — the very bytes, in the pane the reader already knows.
describe("a landed file that is not a picture", () => {
  it("opens the file viewer from the chip instead of downloading it", async () => {
    const detail = landedFileSession("report.pdf");
    useAppStore.setState({ sessions: [detail], activeSession: detail, sessionDetails: { s1: detail } });

    const { container } = renderComposer();
    fireEvent.click(container.querySelector(`.${styles.userFileChip}`)!);

    const viewer = await screen.findByLabelText("Просмотр файла");
    expect(viewer.querySelector("iframe")?.getAttribute("src")).toBe(
      "/api/sessions/s1/attachments/report.pdf?inline=1",
    );
  });

  it("shows a text attachment as its own text", async () => {
    const detail = landedFileSession("build.log");
    useAppStore.setState({ sessions: [detail], activeSession: detail, sessionDetails: { s1: detail } });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        statusText: "OK",
        arrayBuffer: async () => new TextEncoder().encode("npm ERR! missing script").buffer,
      })),
    );

    const { container } = renderComposer();
    fireEvent.click(container.querySelector(`.${styles.userFileChip}`)!);

    const viewer = await screen.findByLabelText("Просмотр файла");
    await waitFor(() => expect(viewer.querySelector("pre")?.textContent).toContain("npm ERR!"));
  });

  // The name in the message is the same door as the chip under it: a PDF or a
  // log opens in the viewer, not as a bare browser tab.
  it("opens the file viewer from the name in the text", async () => {
    const detail = landedFileSession("report.pdf");
    useAppStore.setState({ sessions: [detail], activeSession: detail, sessionDetails: { s1: detail } });

    const { container } = renderComposer();
    fireEvent.click(container.querySelector(`.${styles.userBubble} .${styles.userFileLink}`)!);

    const viewer = await screen.findByLabelText("Просмотр файла");
    expect(viewer.querySelector("iframe")?.getAttribute("src")).toBe(
      "/api/sessions/s1/attachments/report.pdf?inline=1",
    );
  });

  // ...and the name follows the reader's own choice as well, not just the chip:
  // a text file the pane can hold opens there, not in the viewer.
  it("keeps the name in the text in the code pane when that is the reader's choice", async () => {
    const detail = landedFileSession("notes.txt", "E:/proj/.acpio-attachments/s1/notes.txt");
    useAppStore.setState({
      settings: { ...DEFAULT_SETTINGS, locale: "ru" as const, fileOpenTarget: "editor", editorSplit: "left" },
      sessions: [detail],
      activeSession: detail,
      sessionDetails: { s1: detail },
      editorReveal: null,
    });

    const { container } = renderComposer();
    fireEvent.click(container.querySelector(`.${styles.userBubble} .${styles.userFileLink}`)!);

    expect(useAppStore.getState().editorReveal?.rel).toBe(".acpio-attachments/s1/notes.txt");
    expect(screen.queryByLabelText("Просмотр файла")).toBeNull();
  });

  // The reader's own choice of where a click sends a file (see lib/fileOpen.ts)
  // still wins: a text file the pane can hold opens there, not in the viewer.
  it("keeps sending a text file to the code pane when that is the reader's choice", async () => {
    const detail = landedFileSession("notes.txt", "E:/proj/.acpio-attachments/s1/notes.txt");
    useAppStore.setState({
      settings: { ...DEFAULT_SETTINGS, locale: "ru" as const, fileOpenTarget: "editor", editorSplit: "left" },
      sessions: [detail],
      activeSession: detail,
      sessionDetails: { s1: detail },
      editorReveal: null,
    });

    const { container } = renderComposer();
    fireEvent.click(container.querySelector(`.${styles.userFileChip}`)!);

    expect(useAppStore.getState().editorReveal?.rel).toBe(".acpio-attachments/s1/notes.txt");
    expect(screen.queryByLabelText("Просмотр файла")).toBeNull();
  });

  // An archive the attach dialog itself calls an archive is never text: a
  // `.xz` the editor would have opened as UTF-8 stays in the viewer's card,
  // even where the reader sends text clicks to the code pane.
  it("opens an archive in the viewer, not the code pane", async () => {
    const detail = landedFileSession("backup.tar.xz", "E:/proj/.acpio-attachments/s1/backup.tar.xz");
    useAppStore.setState({
      settings: { ...DEFAULT_SETTINGS, locale: "ru" as const, fileOpenTarget: "editor", editorSplit: "left" },
      sessions: [detail],
      activeSession: detail,
      sessionDetails: { s1: detail },
      editorReveal: null,
    });

    const { container } = renderComposer();
    fireEvent.click(container.querySelector(`.${styles.userFileChip}`)!);

    const viewer = await screen.findByLabelText("Просмотр файла");
    expect(viewer.textContent).toContain("Браузер этот формат не показывает");
    expect(useAppStore.getState().editorReveal).toBeNull();
  });
});

// The report: a 16 MB log («largeWindows1251_3.txt») was refused in the chat
// with «больше 15 МБ — он пропущен», and the notice then followed the reader
// into every other chat. An attachment rides to the agent as a path, so its
// size is the disk's business; the notice belongs to the chat it was made in.
describe("a file bigger than the old 15 MB cap", () => {
  /** A File whose size is what the test says it is: a real one would have to
   *  sit in memory byte for byte, and the size is the only thing consulted. */
  function sized(name: string, size: number): File {
    const file = new File([new Uint8Array([1, 2, 3])], name, { type: "text/plain" });
    Object.defineProperty(file, "size", { value: size });
    return file;
  }

  it("stages it instead of skipping it", async () => {
    apiMock.uploadAttachment.mockResolvedValueOnce({
      name: "largeWindows1251_3.txt",
      path: "E:/proj/.acpio-attachments/s1/largeWindows1251_3.txt",
      size: 16 * 1024 * 1024,
    });
    const { container } = renderComposer();
    const textarea = container.querySelector("textarea")!;
    await screen.findByLabelText("Остановить");
    fireEvent.change(textarea, { target: { value: "" } });

    const big = sized("largeWindows1251_3.txt", 16 * 1024 * 1024);
    fireEvent.paste(textarea, { clipboardData: { files: [big], items: [] } });

    expect((await stagedChip(container)).textContent).toContain("largeWindows1251_3.txt");
    expect(apiMock.uploadAttachment).toHaveBeenCalledWith("s1", big, "largeWindows1251_3.txt");
    expect(screen.queryByText(/пропущен/)).toBeNull();
  });

  it("keeps the notice in the chat that made it", async () => {
    const detail = runningSession();
    const other = { ...runningSession(), id: "s2", title: "Other" };
    useAppStore.setState({
      sessions: [detail, other],
      sessionDetails: { s1: detail, s2: other },
      chatPaneIds: ["s1"],
    } as never);

    const { container } = renderComposer();
    const textarea = container.querySelector("textarea")!;
    await screen.findByLabelText("Остановить");

    fireEvent.paste(textarea, {
      clipboardData: { files: [sized("huge.log", 2 * 1024 * 1024 * 1024)], items: [] },
    });
    expect(await screen.findByText(/больше 1 ГБ/)).toBeTruthy();

    act(() => {
      useAppStore.setState({ activeSessionId: "s2", activeSession: other } as never);
    });

    await waitFor(() => expect(screen.queryByText(/больше 1 ГБ/)).toBeNull());
  });
});

// The report: right-click → «Вставить» pasted text but never a file copied in
// Explorer. The browser hands a copied file list to no script at all (it reads
// back as one clipboard item with no types), so the server — on the same
// machine — names the paths, and the file rides in as an attachment.
describe("paste from the field's menu", () => {
  it("attaches a file copied in the file manager", async () => {
    apiMock.clipboardFiles.mockResolvedValueOnce({
      files: [{ name: "largeWindows1251_3.txt", path: "E:/logs/largeWindows1251_3.txt" }],
    });
    const { container } = renderComposer();
    const textarea = container.querySelector("textarea")!;
    await screen.findByLabelText("Остановить");
    fireEvent.change(textarea, { target: { value: "" } });

    fireEvent.contextMenu(textarea);
    await userEvent.click(screen.getByRole("menuitem", { name: /^Вставить/ }));

    // Nothing is uploaded: the file is already on this machine, and the agent
    // reads it where it lies.
    expect((await stagedChip(container)).textContent).toContain("largeWindows1251_3.txt");
    await waitFor(() => expect(textarea.value).toBe("largeWindows1251_3.txt"));
    expect(apiMock.uploadAttachment).not.toHaveBeenCalled();
  });

  // A chip with no blob behind it (the file lies on this machine already) is
  // still readable before it is sent: the chat's own route reads any path.
  it("looks at a staged path through the chat's file route", async () => {
    apiMock.clipboardFiles.mockResolvedValueOnce({
      files: [{ name: "plan.pdf", path: "E:/logs/plan.pdf" }],
    });
    const { container } = renderComposer();
    const textarea = container.querySelector("textarea")!;
    await screen.findByLabelText("Остановить");
    fireEvent.change(textarea, { target: { value: "" } });

    fireEvent.contextMenu(textarea);
    await userEvent.click(screen.getByRole("menuitem", { name: /^Вставить/ }));
    fireEvent.click(await stagedChip(container));

    const viewer = await screen.findByLabelText("Просмотр файла");
    expect(viewer.querySelector("iframe")?.getAttribute("src")).toBe(
      `/api/sessions/s1/file?path=${encodeURIComponent("E:/logs/plan.pdf")}&inline=1`,
    );
  });
});

// The report: the pencil on a queued request hands its text to the composer,
// and there Ctrl+V of a copied file did nothing at all — the rewrite was read as
// an edit of a sent message, and an edit rewrites words only. A queued request
// has gone nowhere yet: its field takes files, and Send writes them back into
// the row instead of handing anything to the agent.
describe("a file pasted into a rewritten queued request", () => {
  function idleChat(): SessionDetailDto {
    const detail = runningSession();
    detail.status = "idle";
    return detail;
  }

  it("stages the file and writes it into the row on Send", async () => {
    const detail = idleChat();
    useAppStore.setState({
      sessions: [detail],
      activeSession: detail,
      sessionDetails: { s1: detail },
      promptQueue: [{ id: "q1", text: "вопрос на потом", sessionId: "s1", editMessageId: null }],
    });

    const { container } = renderComposer();
    fireEvent.click(
      container.querySelector('[data-queue-id="q1"] button[aria-label="Редактировать"]')!,
    );
    const textarea = container.querySelector("textarea")!;

    pasteImage(textarea);

    // Staged rather than swallowed: the chip is there and the text names it.
    expect((await stagedChip(container)).textContent).toContain("screenshot.png");
    await waitFor(() => expect(textarea.value).toContain("screenshot.png"));
    await waitFor(() =>
      expect(
        container.querySelector(`.${styles.pendingFileChip}`)?.getAttribute("data-status"),
      ).toBe("ready"),
    );

    fireEvent.click(screen.getByLabelText("Отправить"));

    await waitFor(() => {
      const row = useAppStore.getState().promptQueue.find((q) => q.id === "q1");
      expect(row?.text).toContain("screenshot.png");
      expect(row?.attachments).toEqual([
        { name: "screenshot.png", path: "E:/proj/.acpio-attachments/s1/screenshot.png" },
      ]);
    });
    // The request is still waiting: nothing was sent to the agent.
    expect(apiMock.prompt).not.toHaveBeenCalled();
  });

  // The pencil brings the row's own files back with its text: their names read
  // as the links they are while the request is rewritten, and the chips show
  // what the row carries — the row owns them, so a rewrite never drops them.
  it("brings the row's file links back while the queued request is rewritten", async () => {
    const detail = idleChat();
    const attachment = {
      name: "report.pdf",
      path: "E:/proj/.acpio-attachments/s1/report.pdf",
    };
    useAppStore.setState({
      sessions: [detail],
      activeSession: detail,
      sessionDetails: { s1: detail },
      promptQueue: [
        {
          id: "q1",
          text: "посмотри report.pdf",
          sessionId: "s1",
          editMessageId: null,
          attachments: [attachment],
        },
      ],
    });

    const { container } = renderComposer();
    fireEvent.click(
      container.querySelector('[data-queue-id="q1"] button[aria-label="Редактировать"]')!,
    );
    const textarea = container.querySelector("textarea")!;
    expect(textarea.value).toBe("посмотри report.pdf");

    await waitFor(() =>
      expect(container.querySelector(`.${styles.pillLink}`)?.textContent).toBe("report.pdf"),
    );
    expect((await stagedChip(container)).textContent).toContain("report.pdf");

    // A click on the name in the field opens the very file the row carries.
    fireEvent.click(container.querySelector(`.${styles.pillLink}`)!);
    const viewer = await screen.findByLabelText("Просмотр файла");
    expect(viewer.querySelector("iframe")?.getAttribute("src")).toBe(
      `/api/sessions/s1/file?path=${encodeURIComponent(attachment.path)}&inline=1`,
    );
  });

  // Saving the rewrite keeps the row's own attachments once, however many
  // times the field shows them while the draft is open.
  it("writes a rewritten queued request back with its files once", async () => {
    const detail = idleChat();
    const attachment = {
      name: "report.pdf",
      path: "E:/proj/.acpio-attachments/s1/report.pdf",
    };
    useAppStore.setState({
      sessions: [detail],
      activeSession: detail,
      sessionDetails: { s1: detail },
      promptQueue: [
        {
          id: "q1",
          text: "посмотри report.pdf",
          sessionId: "s1",
          editMessageId: null,
          attachments: [attachment],
        },
      ],
    });

    const { container } = renderComposer();
    fireEvent.click(
      container.querySelector('[data-queue-id="q1"] button[aria-label="Редактировать"]')!,
    );
    const textarea = container.querySelector("textarea")!;
    await waitFor(() => expect(textarea.value).toBe("посмотри report.pdf"));

    fireEvent.change(textarea, { target: { value: "посмотри report.pdf и всё" } });
    fireEvent.click(screen.getByLabelText("Отправить"));

    await waitFor(() => {
      const row = useAppStore.getState().promptQueue.find((q) => q.id === "q1");
      expect(row?.text).toBe("посмотри report.pdf и всё");
      expect(row?.attachments).toEqual([attachment]);
    });
  });

  // The other half of the same rule: an edit of a message the agent already has
  // still names no new file — its chips are the message's own, and a paste there
  // would point the text at a file nothing carries.
  it("takes no new file while a sent message is being rewritten", async () => {
    const detail = landedImageSession();
    useAppStore.setState({
      sessions: [detail],
      activeSession: detail,
      sessionDetails: { s1: detail },
      promptQueue: [],
    });

    const { container } = renderComposer();
    fireEvent.click(await screen.findByLabelText("Редактировать"));
    const textarea = container.querySelector("textarea")!;

    pasteImage(textarea);
    await new Promise((r) => setTimeout(r, 50));

    expect(apiMock.uploadAttachment).not.toHaveBeenCalled();
    expect(textarea.value).not.toContain("screenshot.png");
    // Only the message's own picture is up there.
    expect(container.querySelectorAll(`.${styles.pendingFileChip}`).length).toBe(1);
  });
});
