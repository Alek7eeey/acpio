// @vitest-environment jsdom
// The board's column editor: the four stage homes are always listed and never
// deletable, a lane of the reader's own is added and deleted here — every edit
// going through the same store action the page uses. A column is a place, never
// a condition: the editor offers no stage or rule to claim cards by.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  DEFAULT_SETTINGS,
  defaultBoardColumns,
  type BoardColumnDto,
  type BoardDto,
} from "@acpio/shared";
import { useAppStore } from "../lib/store";
import { I18nProvider } from "../lib/i18n";
import { BoardColumnsDialog, forgetBoardColumnPick } from "./BoardColumnsDialog";

const review: BoardColumnDto = {
  id: "col-review",
  title: "Review",
  color: "",
  kind: "manual",
  anchor: null,
  home: false,
  sortOrder: 4,
  sortMode: "manual",
  acceptsPrompt: true,
  instructions: "",
  keepOnRun: false,
  acceptsNewTasks: false,
};

const board: BoardDto = {
  id: "b1",
  name: "Delivery",
  folders: ["/projects/app"],
  folderTags: {},
  folderAutoRun: {},
  folderWaitQueue: {},
  columns: [...defaultBoardColumns(), review],
  sortOrder: 0,
  createdAt: "2026-09-20T10:00:00.000Z",
};

const apiMock = vi.hoisted(() => ({
  addBoardColumn: vi.fn(async (id: string, body: Record<string, unknown>) => ({
    id,
    columns: [],
    ...body,
  })),
  updateBoardColumn: vi.fn(async (id: string, columnId: string, patch: Record<string, unknown>) => ({
    id,
    columns: [{ id: "col-review", title: "Review", patch }],
  })),
  deleteBoardColumn: vi.fn(async (id: string) => ({ id, columns: [] })),
  reorderBoardColumns: vi.fn(async (id: string) => ({ id, columns: [] })),
}));
vi.mock("../lib/api", () => ({ api: apiMock }));

beforeEach(() => {
  forgetBoardColumnPick();
  useAppStore.setState({ settings: DEFAULT_SETTINGS, boards: [board] });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderDialog() {
  return render(
    <I18nProvider>
      <BoardColumnsDialog open board={useAppStore.getState().boards[0]!} onClose={() => {}} />
    </I18nProvider>,
  );
}

describe("BoardColumnsDialog", () => {
  it("lists the four stage homes plus the reader's lane, homes marked as stages", () => {
    const { container } = renderDialog();
    const rows = container.querySelectorAll("[data-column-id]");
    expect(rows.length).toBe(5);

    const todo = container.querySelector('[data-column-id="todo"]') as HTMLElement;
    expect(todo.querySelector("[data-column-home]")).toBeTruthy();

    const lane = container.querySelector('[data-column-id="col-review"]') as HTMLElement;
    expect(lane.querySelector("[data-column-home]")).toBeNull();
  });

  // A home is where a stage puts its cards, so the editor never offers to take
  // it away: the delete is refused for it and works for a lane.
  it("deletes a lane of the reader's through the page's action, never a home", async () => {
    const { container } = renderDialog();
    const remove = container.querySelector("[data-column-delete]") as HTMLButtonElement;

    // The editor opens on the first column, a home.
    expect(remove.disabled).toBe(true);
    await userEvent.click(container.querySelector('[data-column-id="wait"]') as HTMLElement);
    expect(remove.disabled).toBe(true);
    expect(apiMock.deleteBoardColumn).not.toHaveBeenCalled();

    await userEvent.click(container.querySelector('[data-column-id="col-review"]') as HTMLElement);
    expect(remove.disabled).toBe(false);
    await userEvent.click(remove);
    expect(apiMock.deleteBoardColumn).toHaveBeenCalledWith("b1", "col-review");
  });

  // The rule the editor lost: a column never claims cards by a condition, so a
  // lane answers only for its title, its order and its behavior.
  it("asks a lane nothing about a stage or a rule", async () => {
    const { container } = renderDialog();
    const settings = () => container.querySelector("[data-column-settings]") as HTMLElement;

    await userEvent.click(container.querySelector('[data-column-id="todo"]') as HTMLElement);
    expect(settings().querySelectorAll("select").length).toBe(1);
    expect(settings().querySelectorAll("input[type='checkbox']").length).toBe(1);

    await userEvent.click(container.querySelector('[data-column-id="col-review"]') as HTMLElement);
    expect(settings().querySelectorAll("select").length).toBe(1);
    expect(settings().querySelectorAll("input[type='checkbox']").length).toBe(3);

    const addBox = container.querySelector("[data-new-column-title]")!.parentElement!;
    expect(addBox.querySelectorAll("select").length).toBe(0);
  });

  // The arrows in the rail move the column the strip has picked, so the pick has
  // to be the one the reader was arranging — not the first column again after
  // the board has been left and come back (the page unmounts on the way).
  it("comes back on the column that was being arranged, not the first", async () => {
    const first = renderDialog();
    await userEvent.click(first.container.querySelector('[data-column-id="col-review"]') as HTMLElement);
    first.unmount();

    const { container } = renderDialog();
    const picked = () =>
      [...container.querySelectorAll("[data-column-id]")]
        .filter((el) => el.getAttribute("aria-pressed") === "true")
        .map((el) => el.getAttribute("data-column-id"));
    expect(picked()).toEqual(["col-review"]);

    // ...and ↑ moves that very column, leaving the first one where it stands.
    await userEvent.click(container.querySelector('[aria-label="Move up"]') as HTMLElement);
    const order = apiMock.reorderBoardColumns.mock.calls[0]![1] as string[];
    expect(order.indexOf("col-review")).toBe(3);
    expect(order[0]).toBe("todo");
    expect(picked()).toEqual(["col-review"]);
  });

  it("renames the picked column through the same action the page uses", async () => {
    const { container } = renderDialog();
    await userEvent.click(container.querySelector('[data-column-id="col-review"]') as HTMLElement);
    const input = container.querySelector("[data-column-settings] input") as HTMLInputElement;
    expect(input.value).toBe("Review");

    fireEvent.change(input, { target: { value: "Deferred" } });
    fireEvent.blur(input);
    expect(apiMock.updateBoardColumn).toHaveBeenCalledWith("b1", "col-review", {
      title: "Deferred",
    });
  });

  // The instructions a column adds to its cards' turns are written here, next
  // to the column's other behavior — a home may carry them as well as a lane.
  it("writes the column's instructions, and takes them away", async () => {
    useAppStore.setState({
      boards: [
        {
          ...board,
          columns: [
            ...defaultBoardColumns(),
            { ...review, instructions: "Проведи ревью изменений" },
          ],
        },
      ],
    });
    const { container } = renderDialog();
    const field = () =>
      container.querySelector("[data-column-instructions]") as HTMLTextAreaElement;
    // The editor opens on Todo, a home whose instructions are empty.
    expect(field().value).toBe("");

    await userEvent.click(container.querySelector('[data-column-id="col-review"]') as HTMLElement);
    expect(field().value).toBe("Проведи ревью изменений");

    fireEvent.change(field(), { target: { value: "  Проверь тесты  " } });
    fireEvent.blur(field());
    expect(apiMock.updateBoardColumn).toHaveBeenCalledWith("b1", "col-review", {
      instructions: "Проверь тесты",
    });

    // An emptied field is a column that adds nothing: the same write, `""`.
    fireEvent.change(field(), { target: { value: "" } });
    fireEvent.blur(field());
    expect(apiMock.updateBoardColumn).toHaveBeenLastCalledWith("b1", "col-review", {
      instructions: "",
    });
  });

  // A lane may be where work is written, the way Todo's project groups are:
  // the switch lives with the lane's other behavior and writes that column.
  it("allows a lane to write new tasks, and takes the allowance back", async () => {
    const { container } = renderDialog();
    const field = () =>
      container.querySelector("[data-new-tasks-field] input") as HTMLInputElement;

    // The editor opens on Todo, a home: no lane's form to offer there.
    expect(container.querySelector("[data-new-tasks-field]")).toBeNull();

    await userEvent.click(container.querySelector('[data-column-id="col-review"]') as HTMLElement);
    expect(field().checked).toBe(false);
    await userEvent.click(field());
    expect(apiMock.updateBoardColumn).toHaveBeenCalledWith("b1", "col-review", {
      acceptsNewTasks: true,
    });

    useAppStore.setState({
      boards: [
        {
          ...board,
          columns: [...defaultBoardColumns(), { ...review, acceptsNewTasks: true }],
        },
      ],
    });
    const allowed = renderDialog();
    await userEvent.click(
      allowed.container.querySelector('[data-column-id="col-review"]') as HTMLElement,
    );
    const on = allowed.container.querySelector("[data-new-tasks-field] input") as HTMLInputElement;
    expect(on.checked).toBe(true);
    await userEvent.click(on);
    expect(apiMock.updateBoardColumn).toHaveBeenLastCalledWith("b1", "col-review", {
      acceptsNewTasks: false,
    });
  });

  it("adds a lane of the reader's own, by its title alone", async () => {
    const { container } = renderDialog();
    const input = container.querySelector("[data-new-column-title]") as HTMLInputElement;
    await userEvent.type(input, "Deferred");
    await userEvent.click(container.querySelector("[data-add-column]") as HTMLElement);

    expect(apiMock.addBoardColumn).toHaveBeenCalledTimes(1);
    const [boardId, body] = apiMock.addBoardColumn.mock.calls[0]!;
    expect(boardId).toBe("b1");
    // A lane is a place: nothing about a stage, a kind or a rule travels with it.
    expect(body).toEqual({ title: "Deferred" });
  });

  // A colour belongs to the column, so every column has one to set — a home
  // included, which is what tells the four stages apart on a wide strip.
  it("colours the picked column, and takes the colour back off", async () => {
    const { container } = renderDialog();
    const pickedColor = () =>
      [...container.querySelectorAll("[data-column-settings] [data-swatch]")].filter(
        (el) => el.getAttribute("aria-pressed") === "true",
      );
    // The editor opens on Todo, a home with no colour of its own.
    expect(pickedColor()).toEqual([]);

    await userEvent.click(container.querySelector("[data-swatch='#0091ff']") as HTMLElement);
    expect(apiMock.updateBoardColumn).toHaveBeenCalledWith("b1", "todo", { color: "#0091ff" });

    const clear = container.querySelector("[data-color-clear]") as HTMLButtonElement;
    expect(clear.disabled).toBe(true);

    // ...and with a colour on it, the same button puts the theme's look back.
    useAppStore.setState({
      boards: [{ ...board, columns: [...defaultBoardColumns()].map((c) => ({ ...c, color: "#0091ff" })) }],
    });
    const coloured = renderDialog();
    const picked = coloured.container.querySelector("[data-color-clear]") as HTMLButtonElement;
    expect(picked.disabled).toBe(false);
    await userEvent.click(picked);
    expect(apiMock.updateBoardColumn).toHaveBeenLastCalledWith("b1", "todo", { color: "" });
  });
});
