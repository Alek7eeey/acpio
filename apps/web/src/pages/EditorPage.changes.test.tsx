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
  imports: vi.fn(async () => ({ paths: [] })),
  format: vi.fn(async () => ({ text: null })),
  save: vi.fn(async () => ({ ok: true })),
}));
vi.mock("../lib/editorApi", () => ({ editorApi: editorMock }));

const apiMock = vi.hoisted(() => ({
  gitStatus: vi.fn(),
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
  unstaged: false,
  additions: 0,
  deletions: 0,
  stagedAdditions: 0,
  stagedDeletions: 0,
  unstagedAdditions: 0,
  unstagedDeletions: 0,
};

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
});
