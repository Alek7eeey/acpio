// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { DEFAULT_SETTINGS } from "@acpio/shared";
import { useAppStore } from "../lib/store";
import { I18nProvider } from "../lib/i18n";
import { FileViewer, viewerKindOf } from "./FileViewer";

beforeEach(() => {
  useAppStore.setState({ settings: { ...DEFAULT_SETTINGS, locale: "ru" as const } });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderViewer(file: Parameters<typeof FileViewer>[0]["file"]) {
  return render(
    <I18nProvider>
      <FileViewer file={file} onClose={() => {}} />
    </I18nProvider>,
  );
}

/** The bytes the viewer's own fetch gets back for a text file. */
function answerWith(bytes: Uint8Array, ok = true) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok,
      statusText: ok ? "OK" : "Not found",
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    })),
  );
}

describe("viewerKindOf", () => {
  it("reads the media kinds off the file's own name", () => {
    expect(viewerKindOf({ name: "shot.png", url: "" })).toBe("image");
    expect(viewerKindOf({ name: "clip.mp4", url: "" })).toBe("video");
    expect(viewerKindOf({ name: "voice.ogg", url: "" })).toBe("audio");
    expect(viewerKindOf({ name: "report.pdf", url: "" })).toBe("pdf");
    expect(viewerKindOf({ name: "spec.docx", url: "" })).toBe("docx");
  });

  // Anything a text editor would take is read as text: the extension only says
  // where to start, and the bytes decide in the end (see the test below).
  it("takes what the editor would take as text, and the rest as a card", () => {
    expect(viewerKindOf({ name: "build.log", url: "" })).toBe("text");
    expect(viewerKindOf({ name: "notes.md", url: "" })).toBe("markdown");
    expect(viewerKindOf({ name: "bundle.zip", url: "" })).toBe("file");
  });
});

describe("FileViewer", () => {
  it("draws a picture as a picture", () => {
    const { container } = renderViewer({ name: "shot.png", url: "/api/x/shot.png", size: 1200 });

    const img = container.querySelector<HTMLImageElement>("img");
    expect(img?.getAttribute("src")).toBe("/api/x/shot.png");
    expect(screen.getByRole("dialog").getAttribute("aria-label")).toBe("Просмотр файла");
  });

  it("gives a video its player", () => {
    const { container } = renderViewer({ name: "clip.mp4", url: "/api/x/clip.mp4", size: 5000 });

    expect(container.querySelector("video")?.getAttribute("src")).toBe("/api/x/clip.mp4");
  });

  it("hands a PDF to the browser's own viewer", () => {
    const { container } = renderViewer({ name: "report.pdf", url: "/api/x/report.pdf", size: 900 });

    const frame = container.querySelector("iframe");
    expect(frame?.getAttribute("src")).toBe("/api/x/report.pdf");
    expect(frame?.getAttribute("title")).toBe("report.pdf");
  });

  it("reads a text file as its own text", async () => {
    answerWith(new TextEncoder().encode("первая строка\nвторая"));

    const { container } = renderViewer({ name: "build.log", url: "/api/x/build.log", size: 40 });

    await waitFor(() => expect(container.querySelector("pre")?.textContent).toContain("первая строка"));
  });

  // A report is read as the page it describes: the viewer draws Markdown the
  // way the chat does, not as a wall of source text.
  it("draws a Markdown document as formatted text", async () => {
    answerWith(new TextEncoder().encode("# Отчёт\n\n- первый пункт\n"));

    const { container } = renderViewer({
      name: "reports/analysis.md",
      url: "/api/tasks/t1/context-file?path=reports%2Fanalysis.md",
      size: 40,
    });

    expect(await screen.findByRole("heading", { name: "Отчёт" })).toBeTruthy();
    expect(screen.getByText("первый пункт")).toBeTruthy();
    expect(container.querySelector("pre")).toBeNull();
  });

  // The name is a guess; the bytes are not. A binary file called `.log` (or a
  // file with no extension at all) is handed over, not drawn as mojibake.
  it("hands over a file whose bytes are not text", async () => {
    answerWith(new Uint8Array([0xff, 0xfe, 0x00, 0x41]));

    renderViewer({ name: "dump.log", url: "/api/x/dump.log", size: 40 });

    expect(await screen.findByText("Браузер этот формат не показывает")).toBeTruthy();
    // Two ways to the same bytes: the card's own, and the bar's.
    const downloads = screen.getAllByRole("link", { name: "Скачать" });
    expect(downloads.some((link) => link.getAttribute("href") === "/api/x/dump.log")).toBe(true);
  });

  it("offers the way out from the bar as well", () => {
    renderViewer({ name: "report.pdf", url: "/api/x/report.pdf", size: 900 });

    const download = screen.getByRole("link", { name: "Скачать" });
    expect(download.getAttribute("href")).toBe("/api/x/report.pdf");
    expect(download.getAttribute("download")).toBe("report.pdf");
    expect(screen.getByLabelText("Закрыть")).toBeTruthy();
  });

  // The empty space around the panel is the way out; a press on the panel
  // itself — on the document it shows — is not.
  it("closes on a press on the surface, not on the panel", () => {
    const onClose = vi.fn();
    render(
      <I18nProvider>
        <FileViewer file={{ name: "shot.png", url: "/api/x/shot.png" }} onClose={onClose} />
      </I18nProvider>,
    );
    const surface = screen.getByRole("dialog");

    fireEvent.mouseDown(surface.firstElementChild!);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.mouseDown(surface);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on Escape", () => {
    const onClose = vi.fn();
    render(
      <I18nProvider>
        <FileViewer file={{ name: "shot.png", url: "/api/x/shot.png" }} onClose={onClose} />
      </I18nProvider>,
    );

    fireEvent.keyDown(document, { key: "Escape" });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // A report the pane hands over with `review` can be annotated inline: a click
  // on a line opens the composer, the note joins the batch, and Escape drops
  // the composer without closing the viewer itself.
  it("adds an inline note to a reviewed report and keeps Escape for the composer", async () => {
    answerWith(new TextEncoder().encode("# Отчёт\n\nПервый пункт\n"));
    const onClose = vi.fn();
    const onComments = vi.fn();
    const file = { name: "reports/analysis.md", url: "/api/x/analysis.md", size: 40 };
    const view = (comments: { general: string; notes: Array<{ id: string; quote: string; text: string }> }) => (
      <I18nProvider>
        <FileViewer
          file={file}
          onClose={onClose}
          review={{ comments, onComments }}
        />
      </I18nProvider>
    );
    const { rerender } = render(view({ general: "", notes: [] }));

    fireEvent.mouseUp(await screen.findByText("Первый пункт"));
    const composer = await screen.findByRole("dialog", { name: "Комментарий" });
    fireEvent.change(within(composer).getByRole("textbox"), { target: { value: "Уточни" } });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Комментарий" })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.mouseUp(screen.getByText("Первый пункт"));
    const again = await screen.findByRole("dialog", { name: "Комментарий" });
    fireEvent.change(within(again).getByRole("textbox"), { target: { value: "Уточни" } });
    fireEvent.click(within(again).getByRole("button", { name: "Добавить" }));

    expect(onComments).toHaveBeenCalledTimes(1);
    const next = onComments.mock.calls[0]![0] as {
      general: string;
      notes: Array<{ id: string; quote: string; text: string }>;
    };
    expect(next.general).toBe("");
    expect(next.notes).toHaveLength(1);
    expect(next.notes[0]).toMatchObject({ quote: "Первый пункт", text: "Уточни" });

    rerender(view(next));
    await waitFor(() =>
      expect(document.querySelector("mark[data-plan-note]")?.textContent).toBe("Первый пункт"),
    );
    expect(screen.getByDisplayValue("Уточни")).toBeTruthy();
  });

  it("quotes a whole line without the badges and note cards already on it", async () => {
    answerWith(new TextEncoder().encode("# Отчёт\n\nПервый пункт\n"));
    const onComments = vi.fn();
    const file = { name: "reports/analysis.md", url: "/api/x/analysis.md", size: 40 };
    type Comments = { general: string; notes: Array<{ id: string; quote: string; text: string }> };
    const view = (comments: Comments) => (
      <I18nProvider>
        <FileViewer file={file} onClose={() => {}} review={{ comments, onComments }} />
      </I18nProvider>
    );
    const { container, rerender } = render(
      view({
        general: "",
        notes: [{ id: "n1", quote: "Первый", text: "Уточни" }],
      }),
    );
    await waitFor(() => expect(container.querySelector("p mark")).toBeTruthy());
    fireEvent.mouseUp(container.querySelector("p")!);

    const composer = await screen.findByRole("dialog", { name: "Комментарий" });
    expect(composer.textContent).toContain("«Первый пункт»");
    fireEvent.change(within(composer).getByRole("textbox"), { target: { value: "На всю строку" } });
    fireEvent.click(within(composer).getByRole("button", { name: "Добавить" }));

    const next = onComments.mock.calls[0]![0] as Comments;
    expect(next.notes).toHaveLength(2);
    expect(next.notes[1]).toMatchObject({ quote: "Первый пункт", text: "На всю строку" });

    rerender(view(next));
    await waitFor(() =>
      expect(
        Array.from(document.querySelectorAll("mark[data-plan-note]"))
          .map((el) => el.textContent)
          .join(""),
      ).toBe("Первый пункт"),
    );
    expect(
      Array.from(document.querySelectorAll("sup[data-plan-note-badge]")).map(
        (el) => el.textContent,
      ),
    ).toEqual(["1", "2"]);
    expect(screen.getByDisplayValue("На всю строку")).toBeTruthy();
  });

  it("keeps a note selected across two paragraphs in both of them", async () => {
    answerWith(new TextEncoder().encode("# Отчёт\n\nПервая строка\n\nВторая строка\n"));
    const onComments = vi.fn();
    const file = { name: "reports/analysis.md", url: "/api/x/analysis.md", size: 40 };
    type Comments = { general: string; notes: Array<{ id: string; quote: string; text: string }> };
    const view = (comments: Comments) => (
      <I18nProvider>
        <FileViewer file={file} onClose={() => {}} review={{ comments, onComments }} />
      </I18nProvider>
    );
    const { rerender } = render(view({ general: "", notes: [] }));
    await waitFor(() => expect(document.querySelectorAll("p")).toHaveLength(2));
    const [first, second] = Array.from(document.querySelectorAll("p"));
    const range = document.createRange();
    range.setStart(first!.firstChild!, 7);
    range.setEnd(second!.firstChild!, 6);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    fireEvent.mouseUp(first!);

    const composer = await screen.findByRole("dialog", { name: "Комментарий" });
    expect(composer.textContent).toContain("«строка Вторая»");
    fireEvent.change(within(composer).getByRole("textbox"), { target: { value: "Свяжи строки" } });
    fireEvent.click(within(composer).getByRole("button", { name: "Добавить" }));

    const next = onComments.mock.calls[0]![0] as Comments;
    expect(next.notes[0]).toMatchObject({ quote: "строка Вторая", text: "Свяжи строки" });
    selection.removeAllRanges();
    rerender(view(next));
    await waitFor(() =>
      expect(
        Array.from(document.querySelectorAll("mark[data-plan-note]")).map(
          (el) => el.textContent,
        ),
      ).toEqual(["строка", "Вторая"]),
    );
    expect(
      Array.from(document.querySelectorAll("sup[data-plan-note-badge]")).map(
        (el) => el.textContent,
      ),
    ).toEqual(["1"]);
    expect(screen.getByDisplayValue("Свяжи строки")).toBeTruthy();
  });

  it("lights up the quoted text while the pointer rests on the note", async () => {
    answerWith(new TextEncoder().encode("# Отчёт\n\nПервый пункт\n"));
    const file = { name: "reports/analysis.md", url: "/api/x/analysis.md", size: 40 };
    const comments = {
      general: "",
      notes: [
        { id: "n1", quote: "Первый", text: "Коротко" },
        { id: "n2", quote: "Первый пункт", text: "Целиком" },
      ],
    };
    const { container } = render(
      <I18nProvider>
        <FileViewer file={file} onClose={() => {}} review={{ comments, onComments: () => {} }} />
      </I18nProvider>,
    );
    await waitFor(() => expect(container.querySelectorAll("mark[data-plan-note]")).toHaveLength(2));
    const cards = Array.from(container.querySelectorAll<HTMLElement>("[data-plan-note-ui]"));
    expect(cards).toHaveLength(2);

    fireEvent.mouseOver(cards[1]!);
    await waitFor(() =>
      expect(
        Array.from(container.querySelectorAll("mark[data-plan-note-hover]"))
          .map((el) => el.textContent)
          .join(""),
      ).toBe("Первый пункт"),
    );

    fireEvent.mouseOut(cards[1]!, { relatedTarget: document.body });
    await waitFor(() =>
      expect(container.querySelectorAll("mark[data-plan-note-hover]")).toHaveLength(0),
    );

    fireEvent.mouseOver(cards[0]!);
    await waitFor(() =>
      expect(
        Array.from(container.querySelectorAll("mark[data-plan-note-hover]"))
          .map((el) => el.textContent)
          .join(""),
      ).toBe("Первый"),
    );
  });
});
