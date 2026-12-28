// @vitest-environment jsdom
// The git panel reads a change with the code pane's own diff: both sides come
// from the server (the revision git holds, the file as it is on disk), and the
// layout is the reader's own — the same preference the editor's diff tab uses.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nProvider } from "../lib/i18n";
import { useAppStore } from "../lib/store";

const apiMock = vi.hoisted(() => ({ gitFileText: vi.fn() }));
vi.mock("../lib/api", () => ({ api: apiMock }));

const fileMock = vi.hoisted(() => vi.fn());
vi.mock("../lib/editorApi", () => ({ editorApi: { file: fileMock } }));

import { EditorDiff, forgetDiffs } from "./EditorDiff";

const PATH = "src/a.ts";

beforeEach(() => {
  useAppStore.setState((s) => ({ settings: { ...s.settings, locale: "ru", editorTheme: "dark" } }));
  localStorage.clear();
  // Two columns unless a test says otherwise: the default is one page, and the
  // tests below are about what the columns carry.
  localStorage.setItem("acpio.diffMode.v1", "split");
  // The component remembers what it read; every test starts with an empty one.
  forgetDiffs();
  apiMock.gitFileText.mockResolvedValue({ text: "const a = 1;\n", exists: true });
  fileMock.mockResolvedValue({ path: PATH, text: "const a = 2;\n" });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function renderDiff(props: Partial<Parameters<typeof EditorDiff>[0]> = {}) {
  return render(
    <I18nProvider>
      <EditorDiff sessionId="s1" root="C:/repo" path={PATH} {...props} />
    </I18nProvider>,
  );
}

describe("EditorDiff", () => {
  it("reads both sides and shows them in the editor's diff", async () => {
    const { container } = renderDiff();

    await waitFor(() => expect(apiMock.gitFileText).toHaveBeenCalledWith("s1", PATH, "HEAD"));
    expect(fileMock).toHaveBeenCalledWith("C:/repo", PATH);
    // The two sides are the revision and the working copy, in one merge view.
    await waitFor(() => expect(container.querySelector(".cm-mergeView")).toBeTruthy());
    const text = container.textContent ?? "";
    expect(text).toContain("const a = 1;");
    expect(text).toContain("const a = 2;");
  });

  it("opens a change on one page by default, and keeps the reader's choice", async () => {
    // Nothing stored yet: the reader has never picked a layout.
    localStorage.removeItem("acpio.diffMode.v1");
    const user = userEvent.setup();
    const first = renderDiff();

    // One column: no merge view, and both sides inside the one document.
    await waitFor(() => expect(first.container.querySelector(".cm-editor")).toBeTruthy());
    expect(first.container.querySelector(".cm-mergeView")).toBeNull();
    expect(first.container.textContent).toContain("const a = 2;");

    await user.click(
      within(first.container).getByRole("button", { name: "Две колонки — было и стало" }),
    );
    await waitFor(() => expect(first.container.querySelector(".cm-mergeView")).toBeTruthy());
    expect(localStorage.getItem("acpio.diffMode.v1")).toBe("split");
    first.unmount();

    // The next diff opens the way the reader left the last one.
    const second = renderDiff();
    await waitFor(() => expect(second.container.querySelector(".cm-mergeView")).toBeTruthy());
  });

  it("reads a deleted file as one column of what it was", async () => {
    fileMock.mockRejectedValue(new Error("ENOENT"));
    const { container } = renderDiff({ deleted: true });

    // Nothing on the disk to put beside the revision: one column, not a frame
    // around the emptiness.
    await waitFor(() => expect(apiMock.gitFileText).toHaveBeenCalled());
    await waitFor(() => expect(container.querySelector(".cm-editor")).toBeTruthy());
    expect(container.querySelector(".cm-mergeView")).toBeNull();
    expect(container.textContent).toContain("const a = 1;");
  });

  it("says so when the file cannot be read", async () => {
    fileMock.mockRejectedValue(new Error("ENOENT"));

    renderDiff();

    expect(await screen.findByText("Не удалось загрузить diff")).toBeTruthy();
  });

  it("reads a file once, however often the reader comes back to it", async () => {
    const first = renderDiff();
    await waitFor(() => expect(document.querySelector(".cm-mergeView")).toBeTruthy());
    first.unmount();

    // Looking at another file and coming back is the normal way of reading a
    // changeset: neither side is fetched again for the same numbers.
    const second = renderDiff();
    await waitFor(() => expect(document.querySelector(".cm-mergeView")).toBeTruthy());
    expect(apiMock.gitFileText).toHaveBeenCalledTimes(1);
    expect(fileMock).toHaveBeenCalledTimes(1);
    second.unmount();

    // The file changed (new line counts in git): read it again.
    renderDiff({ signature: "MM:9:1:0" });
    await waitFor(() => expect(apiMock.gitFileText).toHaveBeenCalledTimes(2));
  });

  it("folds the unchanged stretch into a band that loads it a step at a time", async () => {
    const long = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`).join("\n");
    apiMock.gitFileText.mockResolvedValue({ text: long, exists: true });
    fileMock.mockResolvedValue({ path: PATH, text: long.replace("line 3", "line three") });
    const user = userEvent.setup();
    const { container } = renderDiff();

    // One change near the top, 57 unchanged lines under it: a diff shows the
    // change and its context, not the whole file.
    const band = await waitFor(() => {
      const node = container.querySelector<HTMLElement>(".cm-diffGap");
      expect(node).toBeTruthy();
      return node!;
    });
    const hiddenAtStart = Number((band.getAttribute("aria-label") ?? "").split(": ")[1]);
    expect(hiddenAtStart).toBeGreaterThan(40);
    // The change is near the top and the band runs to the end of the file: the
    // hidden lines are all below it, so it points down alone.
    expect(band.querySelector("svg")).toBeTruthy();
    expect(band.dataset.arrows).toBe("down");

    // Both columns carry the band; one click loads the lines right under the
    // change in both — the gap gets shorter instead of opening at once.
    await user.click(screen.getAllByRole("button", { name: /Показать ещё \d+ строк ниже/ })[0]!);
    await waitFor(() => {
      const smaller = container.querySelector<HTMLElement>(".cm-diffGap");
      expect(smaller).toBeTruthy();
      expect(Number((smaller!.getAttribute("aria-label") ?? "").split(": ")[1])).toBe(
        hiddenAtStart - 20,
      );
    });

    // Pressing on loads the rest; the band goes once too few lines remain.
    while (container.querySelector(".cm-diffGap")) {
      await user.click(screen.getAllByRole("button", { name: /Показать ещё \d+ строк ниже/ })[0]!);
    }
    expect(container.textContent).toContain("line 60");
  });

  it("points the band one way at a file edge and both ways in between", async () => {
    const lines = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`);
    const text = [...lines];
    text[9] = "line ten";
    text[24] = "line twenty-five";
    apiMock.gitFileText.mockResolvedValue({ text: lines.join("\n"), exists: true });
    fileMock.mockResolvedValue({ path: PATH, text: text.join("\n") });
    const { container } = renderDiff();

    const arrows = await waitFor(() => {
      const bands = [...container.querySelectorAll<HTMLElement>(".cm-diffGap")];
      expect(bands.length).toBeGreaterThanOrEqual(3);
      return bands.map((band) => band.dataset.arrows);
    });
    // Top of the file, between the two changes, end of the file.
    expect(arrows.slice(0, 3)).toEqual(["up", "both", "down"]);
  });

  it("loads the lines above and below a change separately", async () => {
    const lines = Array.from({ length: 80 }, (_, i) => `row ${i + 1}`);
    const text = [...lines];
    text[19] = "row twenty";
    text[59] = "row sixty";
    apiMock.gitFileText.mockResolvedValue({ text: lines.join("\n"), exists: true });
    fileMock.mockResolvedValue({ path: PATH, text: text.join("\n") });
    const user = userEvent.setup();
    const { container } = renderDiff();

    // Between the changes there is a long unchanged stretch, and a band with
    // both arrows.
    const middle = await waitFor(() => {
      const band = [...container.querySelectorAll<HTMLElement>(".cm-diffGap")].find(
        (node) => node.dataset.arrows === "both",
      );
      expect(band).toBeTruthy();
      return band!;
    });
    expect(middle).toBeTruthy();
    const countOf = (band: HTMLElement) =>
      Number((band.getAttribute("aria-label") ?? "").split(": ")[1]);
    const before = countOf(middle);
    expect(before).toBeGreaterThan(25);

    // Up loads the lines just over the change below (the bottom of the gap).
    await user.click(
      middle.querySelector<HTMLButtonElement>(".cm-diffGapBtn[data-gap-side='above']")!,
    );
    await waitFor(() => {
      const band = container.querySelector<HTMLElement>(".cm-diffGap[data-arrows='both']");
      expect(band).toBeTruthy();
      expect(countOf(band!)).toBe(before - 20);
    });

    // Down loads the lines under the change above (the top of the gap) until
    // the two ends meet and the band goes.
    await user.click(
      container.querySelector<HTMLButtonElement>(
        ".cm-diffGap[data-arrows='both'] .cm-diffGapBtn[data-gap-side='below']",
      )!,
    );
    await waitFor(() =>
      expect(container.querySelector(".cm-diffGap[data-arrows='both']")).toBeNull(),
    );
  });

  it("gives the two columns a divider, and none in one column", async () => {
    const split = renderDiff();
    await waitFor(() => expect(split.container.querySelector(".cm-mergeView")).toBeTruthy());
    expect(split.container.querySelector("[data-diff-splitter]")).toBeTruthy();
    split.unmount();

    const user = userEvent.setup();
    const inline = render(
      <I18nProvider>
        <EditorDiff sessionId="s2" root="C:/repo" path={PATH} />
      </I18nProvider>,
    );
    await waitFor(() => expect(inline.container.querySelector(".cm-mergeView")).toBeTruthy());
    await user.click(within(inline.container).getByRole("button", { name: "Одна колонка — изменения внутри текста" }));
    await waitFor(() => expect(inline.container.querySelector(".cm-mergeView")).toBeNull());
    expect(inline.container.querySelector("[data-diff-splitter]")).toBeNull();
  });

  it("reads a new file as one column even when the reader prefers two", async () => {
    // A file git has never seen has no other side: the second column would hold
    // nothing but the frame, which is what the reader asked to stop seeing.
    apiMock.gitFileText.mockResolvedValue({ text: "", exists: false });
    fileMock.mockResolvedValue({ path: PATH, text: "const added = true;\n" });

    const { container } = renderDiff();

    await waitFor(() => expect(container.querySelector(".cm-editor")).toBeTruthy());
    expect(container.querySelector(".cm-mergeView")).toBeNull();
    expect(container.querySelector("[data-diff-splitter]")).toBeNull();
    // The layout switch would be two buttons showing the same column.
    expect(screen.queryByRole("button", { name: "Две колонки — было и стало" })).toBeNull();
    // ...and the reader's own preference is still split, for the next file.
    expect(localStorage.getItem("acpio.diffMode.v1")).toBe("split");
    expect(container.textContent).toContain("const added = true;");
  });

  it("shows a picture as a picture and never reads it as text", async () => {
    // The byte route is what a picture needs; the text one would send UTF-8
    // garbage and the editor pane refuses it anyway.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ exists: true, size: 2048, mime: "image/png" }),
      })),
    );

    const { container } = renderDiff({ path: "assets/logo.png" });

    await waitFor(() => expect(container.querySelectorAll("img")).toHaveLength(2));
    expect(container.querySelector("[data-media-diff]")).toBeTruthy();
    expect(screen.queryByText("Не удалось загрузить diff")).toBeNull();
    expect(apiMock.gitFileText).not.toHaveBeenCalled();
    expect(fileMock).not.toHaveBeenCalled();
  });

  it("names the pane's size limit instead of a plain failure", async () => {
    fileMock.mockRejectedValue(new Error("file too large"));

    renderDiff();

    expect(await screen.findByText("Файл слишком велик для diff")).toBeTruthy();
  });
});
