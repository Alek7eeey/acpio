// @vitest-environment jsdom
// The interactive canvas: the toolbar adds a node at a concrete position and
// freezes every other node, double click renames a node in place, right click
// opens its menu, while the same component without `onChange` is a plain
// read-only preview.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DEFAULT_SETTINGS, type FlowBody } from "@acpio/shared";
import { useAppStore } from "../lib/store";
import { I18nProvider } from "../lib/i18n";
import { FlowGraph } from "./FlowGraph";

const body: FlowBody = {
  nodes: [
    { id: "a", title: "Аналитика", kind: "chat", instructions: "" },
    { id: "b", title: "Готово", kind: "decision", instructions: "" },
  ],
  edges: [],
};

function subject(props: {
  body: FlowBody;
  onChange?: (next: FlowBody) => void;
  onSelect?: (sel: unknown) => void;
}) {
  return (
    <I18nProvider>
      <FlowGraph body={props.body} onChange={props.onChange} onSelect={props.onSelect} />
    </I18nProvider>
  );
}

beforeEach(() => {
  useAppStore.setState({ settings: { ...DEFAULT_SETTINGS, locale: "ru" } });
});

afterEach(cleanup);

describe("FlowGraph canvas", () => {
  it("adds a node at a concrete position and freezes the others", async () => {
    const onChange = vi.fn();
    const onSelect = vi.fn();
    render(subject({ body, onChange, onSelect }));

    await userEvent.click(screen.getByRole("button", { name: /Узел/ }));

    expect(onChange).toHaveBeenCalledTimes(1);
    const next = onChange.mock.calls[0][0] as FlowBody;
    expect(next.nodes).toHaveLength(3);
    expect(next.nodes[2]).toMatchObject({ id: "n3", title: "Стадия 3", kind: "chat" });
    expect(Number.isFinite(next.nodes[2].x)).toBe(true);
    expect(Number.isFinite(next.nodes[2].y)).toBe(true);
    expect(Number.isFinite(next.nodes[0].x)).toBe(true);
    expect(onSelect).toHaveBeenCalledWith({ kind: "node", id: "n3" });
  });

  it("renames a node in place on double click", async () => {
    const onChange = vi.fn();
    render(subject({ body, onChange }));

    await userEvent.dblClick(screen.getByText("Аналитика"));
    const input = screen.getByRole("textbox", { name: "Название" }) as HTMLInputElement;
    expect(input.value).toBe("Аналитика");
    await userEvent.clear(input);
    await userEvent.type(input, "Анализ{Enter}");

    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    const next = onChange.mock.calls[0][0] as FlowBody;
    expect(next.nodes[0].title).toBe("Анализ");
  });

  it("opens a node context menu and switches its kind", async () => {
    const onChange = vi.fn();
    render(subject({ body, onChange }));

    fireEvent.contextMenu(screen.getByText("Аналитика"));
    expect(screen.getByRole("menu")).toBeTruthy();
    await userEvent.click(screen.getByRole("menuitem", { name: "Сделать решением" }));

    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    const next = onChange.mock.calls[0][0] as FlowBody;
    expect(next.nodes[0].kind).toBe("decision");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("offers adding a node at the right-clicked empty spot", async () => {
    const onChange = vi.fn();
    const { container } = render(subject({ body, onChange }));
    const canvas = container.querySelector('[tabindex="-1"]')!;

    fireEvent.contextMenu(canvas);
    await userEvent.click(screen.getByRole("menuitem", { name: "Добавить узел здесь" }));

    expect(onChange).toHaveBeenCalledTimes(1);
    const next = onChange.mock.calls[0][0] as FlowBody;
    expect(next.nodes).toHaveLength(3);
    expect(Number.isFinite(next.nodes[2].x)).toBe(true);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("shows an edge condition and edits it on double click", () => {
    const onChange = vi.fn();
    const withEdge: FlowBody = {
      ...body,
      edges: [{ from: "a", to: "b", gate: "human", when: "есть замечания" }],
    };
    const { container } = render(subject({ body: withEdge, onChange }));
    expect(screen.getByText("есть замечания · нужен апрув")).toBeTruthy();

    fireEvent.doubleClick(container.querySelector('[class*="hit"]')!);
    const input = screen.getByRole("textbox", { name: "Условие перехода" }) as HTMLInputElement;
    expect(input.value).toBe("есть замечания");
    fireEvent.change(input, { target: { value: "нет замечаний" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onChange).toHaveBeenCalledTimes(1);
    const next = onChange.mock.calls[0][0] as FlowBody;
    expect(next.edges[0].when).toBe("нет замечаний");
  });

  it("is a plain preview without onChange: no editor controls", () => {
    render(subject({ body }));
    expect(screen.getByText("Аналитика")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Узел/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Разложить" })).toBeNull();
  });
});
