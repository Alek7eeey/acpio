// @vitest-environment jsdom
// The editor's «Изменения» tab opens a changed file that has no text to diff —
// a picture, a PDF, an office document, an archive — in the same media viewer
// the chat's git panel draws, not as UTF-8 bytes in the code pane.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DEFAULT_SETTINGS } from "@acpio/shared";
import type { GitChangedFileDto } from "@acpio/shared";

const editorMock = vi.hoisted(() => ({
  tree: vi.fn(async () => ({ root: "E:/repo", path: "", entries: [] })),
  file: vi.fn(async (_root: string, path: string) => ({ path, text: "" })),
  tools: vi.fn(async () => ({
    tools: {
      typescript: { version: "5.9.0", source: "bundled" },
      oxlint: { version: "1.0.0", source: "bundled" },
      oxfmt: { version: "1.0.0", source: "bundled" },
    },
    project: "acpio",
  })),
  lint: vi.fn(async () => ({ items: [], note: null })),
  imports: vi.fn(async () => [] as string[]),
  format: vi.fn(async () => ({ text: null })),
  save: vi.fn(async () => ({ ok: true })),
}));
vi.mock("../lib/editorApi", () => ({ editorApi: editorMock }));

const apiMock = vi.hoisted(() => ({
  gitStatus: vi.fn(),
  gitStage: vi.fn(),
  gitFileText: vi.fn(async () => ({ text: "", exists: false })),
  openPath: vi.fn(async () => ({ ok: true })),
}));
vi.mock("../lib/api", () => ({ api: apiMock }));

import { I18nProvider } from "../lib/i18n";
import { useAppStore } from "../lib/store";
import { EditorPage } from "./EditorPage";

const archive: GitChangedFileDto = {
  path: "report.zip",
  index: "?",
  worktree: "?",
  staged: false,
  unstaged: true,
  additions: 0,
  deletions: 0,
  stagedAdditions: 0,
  stagedDeletions: 0,
  unstagedAdditions: 0,
  unstagedDeletions: 0,
};

if (!("ResizeObserver" in window)) {
  (window as unknown as Record<string, unknown>).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

beforeEach(() => {
  localStorage.clear();
  editorMock.file.mockClear();
  apiMock.gitStatus.mockResolvedValue({ repo: true, root: "E:/repo", files: [archive] });
  useAppStore.setState({
    settings: { ...DEFAULT_SETTINGS, locale: "ru", editorSplit: "off" },
    activeSessionId: "s1",
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      statusText: "OK",
      json: async () => ({ exists: true, size: 40_960, mime: null }),
    })),
  );
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  apiMock.gitStage.mockReset();
  vi.unstubAllGlobals();
});

describe("EditorPage: changed files without text", () => {
  it("opens an archive in the media viewer instead of reading it as text", async () => {
    render(
      <I18nProvider>
        <EditorPage root="E:/repo" sessionId="s1" />
      </I18nProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: /Изменения/ }));
    fireEvent.click(await screen.findByTitle("report.zip"));

    // Both sides come from the git byte route, drawn by the file viewer's card.
    await waitFor(() =>
      expect(screen.getAllByText("Браузер этот формат не показывает").length).toBeGreaterThan(0),
    );
    expect(screen.getAllByRole("link", { name: "Скачать" }).length).toBeGreaterThan(0);
    // The archive was never read into the code pane's text buffer.
    expect(editorMock.file).not.toHaveBeenCalled();
    expect(apiMock.gitFileText).not.toHaveBeenCalled();
  });

  it("opens a text change as one diff tab, without a second file tab", async () => {
    const file: GitChangedFileDto = {
      ...archive,
      path: "src/a.ts",
      index: "M",
      worktree: "M",
    };
    apiMock.gitStatus.mockResolvedValue({ repo: true, root: "E:/repo", files: [file] });
    editorMock.file.mockResolvedValueOnce({ path: "src/a.ts", text: "new\n" });

    render(
      <I18nProvider>
        <EditorPage root="E:/repo" sessionId="s1" />
      </I18nProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: /Изменения/ }));
    fireEvent.click(await screen.findByTitle("src/a.ts"));

    await waitFor(() => expect(screen.getAllByRole("tab")).toHaveLength(1));
    expect(screen.getByRole("tab").textContent).toContain("±");
    expect(editorMock.file).toHaveBeenCalledTimes(1);
  });

  it("keeps one tree split only by stage and stages a file from its context menu", async () => {
    const file: GitChangedFileDto = {
      ...archive,
      path: "src/a.ts",
      index: "M",
      worktree: "M",
    };
    apiMock.gitStatus.mockResolvedValue({ repo: true, root: "E:/repo", files: [file] });
    apiMock.gitStage.mockImplementation(async (_id: string, _paths: string[], staged: boolean) => ({
      ok: true,
      status: {
        repo: true,
        root: "E:/repo",
        files: [{ ...file, staged, unstaged: !staged }],
      },
    }));

    render(
      <I18nProvider>
        <EditorPage root="E:/repo" sessionId="s1" />
      </I18nProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: /Изменения/ }));
    // The old tracked/untracked split is gone: the only groups are stage halves.
    expect(screen.getByText("Не в stage")).toBeTruthy();
    expect(screen.queryByText("Неотслеживаемые")).toBeNull();
    expect(screen.queryByText("В stage")).toBeNull();

    fireEvent.contextMenu(await screen.findByTitle("src/a.ts"));
    fireEvent.click(screen.getByText("Добавить в stage"));

    await waitFor(() =>
      expect(apiMock.gitStage).toHaveBeenCalledWith("s1", ["src/a.ts"], true),
    );
    await waitFor(() => expect(screen.getByText("В stage")).toBeTruthy());
    expect(screen.queryByText("Не в stage")).toBeNull();

    fireEvent.contextMenu(screen.getByTitle("src/a.ts"));
    fireEvent.click(screen.getByText("Убрать из stage"));
    await waitFor(() =>
      expect(apiMock.gitStage).toHaveBeenLastCalledWith("s1", ["src/a.ts"], false),
    );
  });
});
