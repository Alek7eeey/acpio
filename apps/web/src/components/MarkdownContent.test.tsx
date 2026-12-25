// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { I18nProvider } from "../lib/i18n";
import { useAppStore } from "../lib/store";
import { MarkdownContent } from "./MarkdownContent";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useAppStore.setState({ activeSession: null, taskPaneId: null, reportView: null });
});

function renderMarkdown(text: string, sessionId: string | null = "s1") {
  return render(
    <I18nProvider>
      <MarkdownContent text={text} sessionId={sessionId} />
    </I18nProvider>,
  );
}

function imageSrcs(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll("img")).map((img) => img.getAttribute("src") ?? "");
}

function fileUrl(path: string): string {
  return `/api/sessions/s1/file?path=${encodeURIComponent(path)}&inline=1`;
}

// A picture the agent made is a file on this machine, so the markdown source is
// a path — the shape the default URL transform drops before a renderer sees it.
describe("a picture in agent markdown", () => {
  it("serves a path relative to the chat folder through the session file route", () => {
    const { container } = renderMarkdown("Смотри: ![shot](shots/screen.png)");

    expect(imageSrcs(container)).toEqual([fileUrl("shots/screen.png")]);
  });

  it("serves a Windows path a drive letter cannot make look like a URL scheme", () => {
    const { container } = renderMarkdown("![shot](C:\\Users\\me\\shot.png)");

    expect(imageSrcs(container)).toEqual([fileUrl("C:\\Users\\me\\shot.png")]);
  });

  it("turns a file:// link into the same served path", () => {
    const { container } = renderMarkdown("![shot](file:///C:/tmp/shot.png)");

    expect(imageSrcs(container)).toEqual([fileUrl("C:/tmp/shot.png")]);
  });

  // A destination with spaces or brackets is no destination at all in markdown,
  // and a test screenshot's name carries both.
  it("serves a path whose name has spaces and square brackets", () => {
    const path =
      "C:/MyFolder/ips/shots/Точки доступа_подбор значения и объявляет select__[point_2cafb74da675.004.png";
    const { container } = renderMarkdown(`![select 4](${path})`);

    expect(imageSrcs(container)).toEqual([fileUrl(path)]);
  });

  it("keeps a remote image and an inline data image as they are", () => {
    const data = "data:image/png;base64,iVBORw0KGgo=";
    const { container } = renderMarkdown(`![a](https://example.com/a.png)\n\n![b](${data})`);

    expect(imageSrcs(container)).toEqual(["https://example.com/a.png", data]);
  });

  // A report read in the viewer has no chat folder to ask: its pictures sit
  // beside the file itself, in the folder the file's own route names.
  it("resolves a picture of a Markdown file against the file's own folder", () => {
    const { container } = render(
      <I18nProvider>
        <MarkdownContent
          text="![](review-empty.png) и ![](../shots/a.png)"
          imageBase={{
            dir: "reports",
            url: (path) => `/api/tasks/t1/context-file?path=${encodeURIComponent(path)}`,
          }}
        />
      </I18nProvider>,
    );

    expect(imageSrcs(container)).toEqual([
      "/api/tasks/t1/context-file?path=reports%2Freview-empty.png",
      "/api/tasks/t1/context-file?path=shots%2Fa.png",
    ]);
  });

  // The source is chosen by the chat, never by the text: a scheme that is not an
  // image the browser may fetch shows its caption instead of becoming an element.
  it("renders no image for a source that is not a picture", () => {
    const { container } = renderMarkdown("![boo](javascript:alert(1))");

    expect(imageSrcs(container)).toEqual([]);
    expect(container.textContent).toContain("boo");
  });

  it("falls back to the caption when there is no chat to resolve a path against", () => {
    const { container } = renderMarkdown("![shot](shots/screen.png)", null);

    expect(imageSrcs(container)).toEqual([]);
    expect(container.textContent).toContain("shot");
  });

  // A caption the text did not give is the picture's path, and a path is not a
  // caption: the reader gets the file's name, the path stays in the tooltip.
  it("captions a picture it cannot show with the file's name", () => {
    const { container } = renderMarkdown("![](C:\\tmp\\shot.png)", null);

    expect(container.textContent).toBe("shot.png");
  });

  it("keeps the whole path in the picture's own tooltip", () => {
    const { container } = renderMarkdown("![C:\\tmp\\shot.png](C:\\tmp\\shot.png)");

    const img = container.querySelector("img");
    expect(img?.getAttribute("alt")).toBe("shot.png");
    expect(img?.getAttribute("title")).toBe("C:\\tmp\\shot.png");
  });
});

// Whoever made the file writes its link with the path the file has, so the text
// of a link is that path — a name the reader cannot find in a sentence. The
// name is what the link says; the path it came from is its tooltip.
describe("a link to a file in agent markdown", () => {
  it("says the file's name instead of the whole path", () => {
    const { container } = renderMarkdown(
      "[C:\\work\\shots\\screen.png](C:\\work\\shots\\screen.png)",
    );

    const link = container.querySelector("a");
    expect(link?.textContent).toBe("screen.png");
    expect(link?.getAttribute("title")).toBe("C:\\work\\shots\\screen.png");
  });

  it("says the file's name for a path relative to the chat folder too", () => {
    const { container } = renderMarkdown("[docs/usage-ru.md](docs/usage-ru.md)");

    expect(container.querySelector("a")?.textContent).toBe("usage-ru.md");
  });

  it("leaves a link that already names its file alone", () => {
    const { container } = renderMarkdown("[shot.png](shots/screen.png)");

    const link = container.querySelector("a");
    expect(link?.textContent).toBe("shot.png");
    expect(link?.getAttribute("title")).toBeNull();
  });

  it("leaves a web address as its own text", () => {
    const { container } = renderMarkdown("[https://example.com/a/b](https://example.com/a/b)");

    expect(container.querySelector("a")?.textContent).toBe("https://example.com/a/b");
  });

  it("opens a stage report link in the task's report viewer, not a browser tab", () => {
    useAppStore.setState({
      activeSession: { id: "s1", cwd: "/w", taskId: "t1", messages: [] } as never,
    });
    const { container } = renderMarkdown("[reports/analysis.md](reports/analysis.md)");
    const link = container.querySelector("a")!;

    const allowed = fireEvent.click(link);

    expect(allowed).toBe(false);
    expect(useAppStore.getState().reportView).toEqual({
      taskId: "t1",
      path: "reports/analysis.md",
      answer: null,
    });
    // A report link opens over the chat, not in the card pane.
    expect(useAppStore.getState().taskPaneId).toBeNull();
  });

  it("resolves a context-folder link to the report in reports/", () => {
    useAppStore.setState({
      activeSession: { id: "s1", cwd: "/w", taskId: "t1", messages: [] } as never,
    });
    const { container } = renderMarkdown(
      "[Открыть отчёт](.acpio/context/reports/dev.md)",
    );
    const link = container.querySelector("a")!;

    fireEvent.click(link);

    expect(useAppStore.getState().reportView).toEqual({
      taskId: "t1",
      path: "reports/dev.md",
      answer: null,
    });
  });
});

// A picture with a file behind it can still be no picture at all — the bytes are
// a saved error page, not pixels — and that is the one failure no check on the
// server can see. The element says it, and the chat tells the server, so the
// model learns what its own link did without the reader typing the complaint.
describe("a picture the browser could not draw", () => {
  const messageId = "11111111-1111-4111-8111-111111111111";

  function renderInMessage(text: string, id: string = messageId) {
    return render(
      <I18nProvider>
        <MarkdownContent text={text} sessionId="s1" messageId={id} />
      </I18nProvider>,
    );
  }

  it("is reported once, with the path and the message it belongs to", async () => {
    const fetchMock = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);

    // Two mounts of the same picture: a re-render asks nothing twice.
    for (const _ of [0, 1]) {
      const { container } = renderInMessage("вот ![shot](broken/shot.png)");
      fireEvent.error(container.querySelector("img")!);
    }

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/sessions/s1/picture-failed");
    expect(JSON.parse(String(init.body))).toEqual({ src: "broken/shot.png", messageId });
  });

  it("keeps the caption in the text after the report", async () => {
    const fetchMock = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);

    const { container } = renderInMessage("вот ![снимок](broken/other.png)");
    fireEvent.error(container.querySelector("img")!);

    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("снимок");
  });
});

describe("annotations", () => {
  it("highlights the quoted text and puts the badge right after it", () => {
    const { container } = render(
      <I18nProvider>
        <MarkdownContent
          text="The panel freezes on a long row."
          annotations={[{ id: "n1", text: "panel freezes", label: "1" }]}
        />
      </I18nProvider>,
    );
    const mark = container.querySelector("[data-plan-note]");
    expect(mark?.textContent).toBe("panel freezes");
    const badge = container.querySelector("[data-plan-note-badge]");
    expect(badge?.textContent).toBe("1");
    expect(badge?.previousElementSibling).toBe(mark);
  });

  it("follows a quote across inline code and emphasis", () => {
    const { container } = render(
      <I18nProvider>
        <MarkdownContent
          text="Run `npm test` **now** please."
          annotations={[{ id: "n1", text: "Run npm test now please.", label: "2" }]}
        />
      </I18nProvider>,
    );
    const marks = Array.from(container.querySelectorAll("[data-plan-note]")).map(
      (el) => el.textContent,
    );
    expect(marks.join("")).toBe("Run npm test now please.");
    expect(container.querySelector("[data-plan-note-badge]")?.textContent).toBe("2");
  });

  it("leaves text the quote no longer matches alone", () => {
    const { container } = render(
      <I18nProvider>
        <MarkdownContent
          text="The panel freezes."
          annotations={[{ id: "n1", text: "the plan is gone", label: "1" }]}
        />
      </I18nProvider>,
    );
    expect(container.querySelector("[data-plan-note]")).toBeNull();
    expect(container.textContent).toContain("The panel freezes.");
  });

  it("marks a quote that spans two blocks in each block", () => {
    const { container } = render(
      <I18nProvider>
        <MarkdownContent
          text={"First line.\n\nSecond line."}
          annotations={[{ id: "n1", text: "line. Second", label: "1" }]}
          renderAnnotation={(id) => <span data-body={id}>comment {id}</span>}
        />
      </I18nProvider>,
    );
    const blocks = Array.from(container.querySelectorAll("p"));
    expect(
      Array.from(container.querySelectorAll("[data-plan-note]")).map((el) => el.textContent),
    ).toEqual(["line.", "Second"]);
    expect(container.querySelector("[data-plan-note-badge]")?.textContent).toBe("1");
    expect(blocks[0]?.querySelector("[data-body]")).toBeNull();
    expect(blocks[1]?.querySelector("[data-body]")?.textContent).toBe("comment n1");
  });

  it("keeps a note left over already annotated text visible", () => {
    const { container } = render(
      <I18nProvider>
        <MarkdownContent
          text="Карточка задачи не показывает отчёт стадии: ссылка открывает сырой Markdown."
          annotations={[
            { id: "n1", text: "Карточка задачи не показывает отчёт стадии: ссылка открывает", label: "1" },
            { id: "n2", text: "показывает отчёт стадии", label: "2" },
          ]}
          renderAnnotation={(id) => <span data-body={id}>comment {id}</span>}
        />
      </I18nProvider>,
    );
    const marked = Array.from(container.querySelectorAll("[data-plan-note]"))
      .map((el) => el.textContent)
      .join("");
    expect(marked).toBe("Карточка задачи не показывает отчёт стадии: ссылка открывает");
    expect(container.querySelector('[data-plan-note="n1 n2"]')?.textContent).toBe(
      "показывает отчёт стадии",
    );
    expect(
      Array.from(container.querySelectorAll("[data-plan-note-badge]")).map((el) => el.textContent),
    ).toEqual(["2", "1"]);
    expect(container.querySelector('[data-body="n1"]')?.textContent).toBe("comment n1");
    expect(container.querySelector('[data-body="n2"]')?.textContent).toBe("comment n2");
  });

  it("hands each annotation's id to the hanging body renderer after its block", () => {
    const { container } = render(
      <I18nProvider>
        <MarkdownContent
          text={"First line.\n\nSecond line."}
          annotations={[{ id: "n1", text: "Second line.", label: "1" }]}
          renderAnnotation={(id) => <span data-body={id}>comment {id}</span>}
        />
      </I18nProvider>,
    );
    const blocks = Array.from(container.querySelectorAll("p"));
    const body = blocks[1]?.querySelector("[data-body]");
    expect(body?.textContent).toBe("comment n1");
    expect(blocks[0]?.querySelector("[data-body]")).toBeNull();
  });
});
