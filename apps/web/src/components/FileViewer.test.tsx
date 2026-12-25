// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { DEFAULT_SETTINGS, type FeedbackActionDto, type FeedbackJournalDto } from "@acpio/shared";
import { useAppStore } from "../lib/store";
import { I18nProvider } from "../lib/i18n";
import { FileViewer, viewerKindOf } from "./FileViewer";

let journal: FeedbackJournalDto = {
  file: "reports/analysis.md",
  journalPath: "reports/analysis.feedback.md",
  round: 1,
  threads: [],
};
const { getTaskFeedback, taskFeedback, getProjectFeedback, projectFeedback } = vi.hoisted(() => ({
  getTaskFeedback: vi.fn(),
  taskFeedback: vi.fn(),
  getProjectFeedback: vi.fn(),
  projectFeedback: vi.fn(),
}));
vi.mock("../lib/api", () => ({
  api: { getTaskFeedback, taskFeedback, getProjectFeedback, projectFeedback },
}));

function applyAction(_id: string, _path: string | null | undefined, action: FeedbackActionDto) {
  if (action.action === "add") {
    const quote = action.quote?.trim() ?? "";
    journal = {
      ...journal,
      threads: [
        ...journal.threads,
        {
          id: `r${journal.threads.length + 1}`,
          resolved: false,
          quote: quote || null,
          anchor: quote
            ? {
                quote,
                prefix: action.prefix ?? "",
                suffix: action.suffix ?? "",
                section: "",
                rev: "test",
                start: 0,
                end: quote.length,
                detached: false,
              }
            : null,
          messages: [{ role: "human", round: journal.round, text: action.text }],
        },
      ],
    };
  }
  return Promise.resolve(journal);
}

beforeEach(() => {
  useAppStore.setState({ settings: { ...DEFAULT_SETTINGS, locale: "ru" as const } });
  journal = {
    file: "reports/analysis.md",
    journalPath: "reports/analysis.feedback.md",
    round: 1,
    threads: [],
  };
  getTaskFeedback.mockReset();
  taskFeedback.mockReset();
  getProjectFeedback.mockReset();
  projectFeedback.mockReset();
  getTaskFeedback.mockImplementation(async () => journal);
  taskFeedback.mockImplementation(applyAction);
  getProjectFeedback.mockImplementation(async () => journal);
  projectFeedback.mockImplementation(applyAction);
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

  // The report's screenshots lie beside it in the task context; the viewer has no
  // chat folder to resolve that against, so the file's own route serves them.
  it("draws a report's own screenshot through the route the report came from", async () => {
    answerWith(new TextEncoder().encode("## Скриншоты\n\n- ![](review-empty.png) — окно\n"));

    render(
      <I18nProvider>
        <FileViewer
          file={{
            name: "reports/review.md",
            url: "/api/tasks/t1/context-file?path=reports%2Freview.md",
            size: 60,
          }}
          feedback={{ kind: "task", taskId: "t1", path: "reports/review.md" }}
          onClose={() => {}}
        />
      </I18nProvider>,
    );

    await screen.findByText(/окно/);
    const img = await waitFor(() => {
      const node = document.querySelector("img");
      expect(node).toBeTruthy();
      return node!;
    });
    expect(img.getAttribute("src")).toBe(
      "/api/tasks/t1/context-file?path=reports%2Freview-empty.png",
    );
  });

  it("hands over a file whose bytes are not text", async () => {
    answerWith(new Uint8Array([0xff, 0xfe, 0x00, 0x01]));

    renderViewer({ name: "dump.bin", url: "/api/x/dump.bin", size: 4 });

    expect(await screen.findByText("Браузер этот формат не показывает")).toBeTruthy();
  });

  it("offers the way out from the bar as well", () => {
    renderViewer({ name: "shot.png", url: "/api/x/shot.png" });

    expect(screen.getByRole("link", { name: "Скачать" }).getAttribute("href")).toBe("/api/x/shot.png");
  });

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

  it("turns remarking on with the toggle and adds a journal thread, Escape dropping only the composer", async () => {
    answerWith(new TextEncoder().encode("# Отчёт\n\nПервый пункт\n"));
    const onClose = vi.fn();
    render(
      <I18nProvider>
        <FileViewer
          file={{ name: "reports/analysis.md", url: "/api/x/analysis.md", size: 40 }}
          feedback={{ kind: "task", taskId: "t1", path: "reports/analysis.md" }}
          onClose={onClose}
        />
      </I18nProvider>,
    );

    await screen.findByText("Первый пункт");
    // Off by default: a click on the text is an ordinary read.
    fireEvent.mouseUp(screen.getByText("Первый пункт"));
    expect(screen.queryByRole("dialog", { name: "Комментарий" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Замечания/ }));
    fireEvent.mouseUp(screen.getByText("Первый пункт"));
    const composer = await screen.findByRole("dialog", { name: "Комментарий" });
    fireEvent.change(within(composer).getByRole("textbox"), { target: { value: "Уточни" } });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Комментарий" })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.mouseUp(screen.getByText("Первый пункт"));
    const again = await screen.findByRole("dialog", { name: "Комментарий" });
    fireEvent.change(within(again).getByRole("textbox"), { target: { value: "Уточни" } });
    fireEvent.click(within(again).getByRole("button", { name: "Добавить" }));

    await waitFor(() =>
      expect(taskFeedback).toHaveBeenCalledWith(
        "t1",
        "reports/analysis.md",
        expect.objectContaining({ action: "add", text: "Уточни", quote: "Первый пункт" }),
      ),
    );
    expect(await screen.findByText("Уточни")).toBeTruthy();
    await waitFor(() =>
      expect(document.querySelector("mark[data-plan-note]")?.textContent).toBe("Первый пункт"),
    );
    expect(screen.getByRole("button", { name: /Замечания · 1/ })).toBeTruthy();
  });

  it("loads a project Markdown file's journal through the project endpoint", async () => {
    answerWith(new TextEncoder().encode("# Док\n\nСтрока\n"));
    render(
      <I18nProvider>
        <FileViewer
          file={{ name: "docs/guide.md", url: "/api/fs/file?path=docs/guide.md", size: 20 }}
          feedback={{ kind: "project", root: "C:/repo", path: "docs/guide.md" }}
          onClose={() => {}}
        />
      </I18nProvider>,
    );
    await screen.findByText("Строка");
    await waitFor(() =>
      expect(getProjectFeedback).toHaveBeenCalledWith("C:/repo", "docs/guide.md"),
    );
    expect(screen.getByRole("button", { name: /Замечания/ })).toBeTruthy();
  });

  it("opens straight into remarks when the file came from a question card", async () => {
    // The card offered the file to be reviewed: the reader is already in the
    // remarks mode, no toggle to find first.
    answerWith(new TextEncoder().encode("# Отчёт\n\nПервый пункт\n"));
    render(
      <I18nProvider>
        <FileViewer
          file={{ name: "reports/analysis.md", url: "/api/x/analysis.md", size: 40 }}
          feedback={{ kind: "task", taskId: "t1", path: "reports/analysis.md" }}
          initialFeedbackOn
          onClose={() => {}}
        />
      </I18nProvider>,
    );

    await screen.findByText("Первый пункт");
    expect(
      screen.getByRole("button", { name: /Замечания/ }).getAttribute("aria-pressed"),
    ).toBe("true");
    fireEvent.mouseUp(screen.getByText("Первый пункт"));
    expect(await screen.findByRole("dialog", { name: "Комментарий" })).toBeTruthy();
  });

  it("answers the question the file was opened from with the options bottom-right", async () => {
    answerWith(new TextEncoder().encode("# Отчёт\n\nПервый пункт\n"));
    const onChoose = vi.fn();
    render(
      <I18nProvider>
        <FileViewer
          file={{ name: "reports/analysis.md", url: "/api/x/analysis.md", size: 40 }}
          onClose={() => {}}
          actions={{
            options: [
              { id: "approve", label: "Апрув, в разработку" },
              { id: "keep", label: "Отправить на доработку" },
            ],
            onChoose,
          }}
        />
      </I18nProvider>,
    );

    await screen.findByText("Первый пункт");
    fireEvent.click(screen.getByRole("button", { name: "Апрув, в разработку" }));
    expect(onChoose).toHaveBeenCalledWith("approve");
    fireEvent.click(screen.getByRole("button", { name: "Отправить на доработку" }));
    expect(onChoose).toHaveBeenLastCalledWith("keep");
  });
});
