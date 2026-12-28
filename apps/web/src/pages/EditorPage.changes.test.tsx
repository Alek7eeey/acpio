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
  apiMock.gitFileText.mockClear();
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

  it("on a phone the change list is a sheet and folds away when a file opens", async () => {
    const file: GitChangedFileDto = {
      ...archive,
      path: "src/a.ts",
      index: "M",
      worktree: "M",
    };
    apiMock.gitStatus.mockResolvedValue({ repo: true, root: "E:/repo", files: [file] });
    editorMock.file.mockResolvedValueOnce({ path: "src/a.ts", text: "new\n" });
    const width = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
    try {
      render(
        <I18nProvider>
          <EditorPage root="E:/repo" sessionId="s1" active />
        </I18nProvider>,
      );
      // No tab is open: the sheet opens on the list by itself.
      expect(await screen.findByRole("button", { name: "Закрыть список файлов" })).toBeTruthy();
      fireEvent.click(await screen.findByRole("button", { name: /Изменения \(1\)/ }));
      fireEvent.click(await screen.findByTitle("src/a.ts"));
      // The file takes the full pane: the sheet closes and the diff fills it.
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: "Закрыть список файлов" })).toBeNull(),
      );
      expect(screen.getByRole("tab").textContent).toContain("±");
      // Split would put two unreadable columns in a phone width; it is not offered.
      expect(screen.queryByTitle("Две колонки — было и стало")).toBeNull();
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    }
  });

  it("remembers folded folders in the changes tree across reloads", async () => {
    const first: GitChangedFileDto = {
      ...archive,
      path: "src/a.ts",
      index: "M",
      worktree: "M",
    };
    const second: GitChangedFileDto = {
      ...archive,
      path: "src/nested/b.ts",
      index: "M",
      worktree: "M",
    };
    apiMock.gitStatus.mockResolvedValue({ repo: true, root: "E:/repo", files: [first, second] });

    const view = () =>
      render(
        <I18nProvider>
          <EditorPage root="E:/repo" sessionId="s1" />
        </I18nProvider>,
      );

    const before = view();
    fireEvent.click(await screen.findByRole("button", { name: /Изменения/ }));
    expect(await screen.findByTitle("src/a.ts")).toBeTruthy();
    fireEvent.click(screen.getByTitle("src"));
    expect(screen.queryByTitle("src/a.ts")).toBeNull();
    before.unmount();

    view();
    fireEvent.click(await screen.findByRole("button", { name: /Изменения/ }));
    expect(await screen.findByTitle("src")).toBeTruthy();
    expect(screen.queryByTitle("src/a.ts")).toBeNull();

    fireEvent.click(screen.getByTitle("src"));
    expect(await screen.findByTitle("src/a.ts")).toBeTruthy();
  });

  it("steps to the next changed file from the compact diff toolbar", async () => {
    const first: GitChangedFileDto = {
      ...archive,
      path: "src/a.ts",
      index: "M",
      worktree: "M",
    };
    const second: GitChangedFileDto = {
      ...archive,
      path: "src/b.ts",
      index: "M",
      worktree: "M",
    };
    apiMock.gitStatus.mockResolvedValue({
      repo: true,
      root: "E:/repo",
      files: [first, second],
    });
    editorMock.file
      .mockResolvedValueOnce({ path: "src/a.ts", text: "a\n" })
      .mockResolvedValueOnce({ path: "src/b.ts", text: "b\n" });
    const width = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
    try {
      render(
        <I18nProvider>
          <EditorPage root="E:/repo" sessionId="s1" active />
        </I18nProvider>,
      );
      expect(await screen.findByRole("button", { name: "Закрыть список файлов" })).toBeTruthy();
      fireEvent.click(await screen.findByRole("button", { name: /Изменения \(2\)/ }));
      fireEvent.click(await screen.findByTitle("src/a.ts"));
      await waitFor(() => expect(apiMock.gitFileText).toHaveBeenCalledWith("s1", "src/a.ts"));
      fireEvent.click(await screen.findByRole("button", { name: "Следующий файл" }));
      await waitFor(() => expect(apiMock.gitFileText).toHaveBeenCalledWith("s1", "src/b.ts"));
      expect(screen.getAllByRole("tab")).toHaveLength(2);
      fireEvent.click(screen.getByRole("button", { name: "Предыдущий файл" }));
      await waitFor(() =>
        expect(apiMock.gitFileText).toHaveBeenLastCalledWith("s1", "src/a.ts"),
      );
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    }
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
