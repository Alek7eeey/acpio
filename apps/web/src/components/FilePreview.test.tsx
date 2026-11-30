// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { DEFAULT_SETTINGS } from "@acpio/shared";
import { useAppStore } from "../lib/store";
import { I18nProvider } from "../lib/i18n";
import { FilePreview, previewKindOf } from "./FilePreview";

beforeEach(() => {
  useAppStore.setState({ settings: { ...DEFAULT_SETTINGS, locale: "ru" as const } });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderPreview(props: Partial<Parameters<typeof FilePreview>[0]> = {}) {
  return render(
    <I18nProvider>
      <FilePreview url="/api/x/report.zip" path="report.zip" size={40_960} kind="file" {...props} />
    </I18nProvider>,
  );
}

describe("previewKindOf", () => {
  // A name in the chat carries no mime, so the extension decides — and a mime
  // is only ever the second answer, the one the git pane has and a chip does not.
  it("reads the kind off the file's own name", () => {
    expect(previewKindOf("docs/spec.docx", null)).toBe("docx");
    expect(previewKindOf("deck/kickoff.pptx", null)).toBe("pptx");
    expect(previewKindOf("assets/logo.png", null)).toBe("image");
    expect(previewKindOf("shot.mp4", null)).toBe("video");
    expect(previewKindOf("voice.m4a", null)).toBe("audio");
    expect(previewKindOf("K:/reports/report.pdf", null)).toBe("pdf");
    expect(previewKindOf("C:\\reports\\report.pdf", null)).toBe("pdf");
  });

  it("falls back to the server's type where the name says nothing", () => {
    expect(previewKindOf("BLOB", "image/png")).toBe("image");
    expect(previewKindOf("BLOB", "video/mp4")).toBe("video");
    expect(previewKindOf("BLOB", "audio/ogg")).toBe("audio");
    expect(previewKindOf("BLOB", "application/pdf")).toBe("pdf");
    expect(previewKindOf("BLOB", "text/plain")).toBe("file");
  });
});

describe("FilePreview", () => {
  it("draws a PDF in the browser's own viewer", () => {
    const { container } = renderPreview({ path: "report.pdf", kind: "pdf" });

    const frame = container.querySelector("iframe");
    expect(frame?.getAttribute("src")).toBe("/api/x/report.zip");
    expect(frame?.getAttribute("title")).toBe("report.pdf");
  });

  it("gives an audio track its player", () => {
    const { container } = renderPreview({ path: "voice.ogg", kind: "audio" });

    const audio = container.querySelector("audio");
    expect(audio?.getAttribute("src")).toBe("/api/x/report.zip");
    expect(audio?.hasAttribute("controls")).toBe(true);
  });

  // The one thing every pane has to do for a format it cannot draw: say what
  // the file is, how big it is, and hand it over — nothing is downloaded behind
  // the reader's back.
  it("hands over a format nothing draws, as a card", () => {
    renderPreview();

    expect(screen.getByText("Браузер этот формат не показывает")).toBeTruthy();
    const download = screen.getByRole("link", { name: "Скачать" });
    expect(download.getAttribute("href")).toBe("/api/x/report.zip");
    expect(download.getAttribute("download")).toBe("report.zip");
    expect(screen.getByText("40 KB")).toBeTruthy();
  });

  // The git pane's own card carries one more way out — the file on disk — and it
  // is passed in rather than drawn here: the chat has no such button.
  it("draws the action its caller offers beside the download", () => {
    renderPreview({ action: <button type="button">Открыть файл</button> });

    expect(screen.getByRole("button", { name: "Открыть файл" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Скачать" })).toBeTruthy();
  });

  it("reads a text file as its own text", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        statusText: "OK",
        arrayBuffer: async () => new TextEncoder().encode("строка один\nстрока два").buffer,
      })),
    );

    const { container } = renderPreview({ path: "build.log", kind: "text", size: 40 });

    await waitFor(() => expect(container.querySelector("pre")?.textContent).toContain("строка два"));
  });

  // A 4 MB log is not drawn in a <pre>, and it is not fetched either: the viewer
  // says why and offers the file.
  it("neither fetches nor draws text past the size it can show", () => {
    const fetchMock = vi.fn(async () => ({ ok: true, statusText: "OK" }));
    vi.stubGlobal("fetch", fetchMock);

    renderPreview({ path: "huge.log", kind: "text", size: 5 * 1024 * 1024 });

    expect(screen.getByText(/слишком большой/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Скачать" })).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("hands the file over when its bytes cannot be read at all", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, statusText: "Not found" })));

    renderPreview({ path: "build.log", kind: "text", size: 40 });

    expect(await screen.findByText("Браузер этот формат не показывает")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Скачать" })).toBeTruthy();
  });
});
