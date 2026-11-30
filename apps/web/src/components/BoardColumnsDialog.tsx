import { useLayoutEffect, useState } from "react";
import {
  BOARD_COLUMN_INSTRUCTIONS_MAX,
  boardColumnsInOrder,
  type BoardColumn,
  type BoardColumnDto,
  type BoardDto,
} from "@acpio/shared";
import { useT } from "../lib/i18n";
import { useAppStore } from "../lib/store";
import { AppDialog } from "./AppDialog";
import styles from "./BoardColumnsDialog.module.css";

const STAGE_TITLE: Record<BoardColumn, string> = {
  todo: "chat.colTodo",
  progress: "chat.colProgress",
  wait: "chat.colWait",
  done: "chat.colDone",
};

const SORT_MODES: BoardColumnDto["sortMode"][] = ["manual", "updated", "done", "created"];

const SORT_TITLE: Record<BoardColumnDto["sortMode"], string> = {
  manual: "chat.boardSortManual",
  updated: "chat.boardSortUpdated",
  done: "chat.boardSortDone",
  created: "chat.boardSortCreated",
};

/** The swatches the editor offers; any other colour comes from the picker. */
const COLUMN_COLORS = [
  "#e5484d",
  "#f76808",
  "#f5d90a",
  "#46a758",
  "#12a594",
  "#0091ff",
  "#8e4ec6",
  "#e93d82",
];

/** What the picker stands on while the column carries no colour of its own. */
const NEUTRAL_COLOR = "#6b7280";

/**
 * The column each board's editor is on, outside the component: the board page
 * unmounts when a task's chat takes the screen, and the editor must come back
 * on the column the reader was arranging — the arrows in the rail move whatever
 * is picked, so a pick that slides back to the first column moves the wrong one.
 */
const picked = new Map<string, string>();

/** Test seam: a pick outlives a test's DOM, so a suite starts from nothing. */
export function forgetBoardColumnPick() {
  picked.clear();
}

/** Name the column the editor opens on: a lane's own menu picks its lane. */
export function pickBoardColumn(boardId: string, columnId: string) {
  picked.set(boardId, columnId);
}

/**
 * The board's columns, edited in one place: the four stage homes (rename,
 * reorder, behavior — never delete) and the lanes the reader adds.
 *
 * The whole strip stays on the left, in its own order, one line a column; the
 * pane beside it answers only for the column the reader picked — the one place
 * a title, an order of cards and a switch live, so a long strip never piles a
 * form under every column. The rail between the panes is what the strip itself
 * can do to that column: up, down, and away.
 *
 * A lane is a place, not a condition. «Отложенные», «Бэклог», «Блок» hold the
 * cards a hand drops in them, and every other card stands where its lifecycle
 * puts it — which is why the editor never asks a lane about a stage or a rule.
 * A column that claimed part of a stage would compete with that stage's home
 * («Wait» takes the finished turns, so what is left in it?), and the reader
 * would have two controls saying which cards arrive while only one can win.
 */
export function BoardColumnsDialog({
  open,
  board,
  onClose,
}: {
  open: boolean;
  board: BoardDto | null;
  onClose: () => void;
}) {
  const t = useT();
  const addBoardColumn = useAppStore((s) => s.addBoardColumn);
  const updateBoardColumn = useAppStore((s) => s.updateBoardColumn);
  const deleteBoardColumn = useAppStore((s) => s.deleteBoardColumn);
  const reorderBoardColumns = useAppStore((s) => s.reorderBoardColumns);

  const [newTitle, setNewTitle] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    board ? (picked.get(board.id) ?? null) : null,
  );

  // The pick is made outside the editor too — a lane's own menu names its
  // column — so opening takes whatever the pick is now. Read in a layout
  // effect: the editor mounts with the board and would otherwise keep the
  // column of the last visit, painting the wrong one before it corrects.
  useLayoutEffect(() => {
    if (open) setSelectedId(board ? (picked.get(board.id) ?? null) : null);
  }, [open, board]);

  if (!open || !board) return null;

  const rows = boardColumnsInOrder(board.columns);
  // What the reader picked answers — the first column until they pick one — and
  // stays answered only while it is still there (it may have just been deleted).
  const selected =
    rows.find((column) => column.id === selectedId) ??
    rows.find((column) => column.id === picked.get(board.id)) ??
    rows[0]!;
  const at = rows.indexOf(selected);

  /** Picking is what the rail acts on, and it outlives this dialog. */
  const pick = (id: string) => {
    picked.set(board.id, id);
    setSelectedId(id);
  };

  /** What the strip prints on the column: the reader's name, or the stage's own. */
  const nameOf = (column: BoardColumnDto) =>
    column.title || (column.anchor ? t(STAGE_TITLE[column.anchor]) : "");

  const move = (id: string, dir: -1 | 1) => {
    const ids = rows.map((column) => column.id);
    const from = ids.indexOf(id);
    const to = from + dir;
    if (from < 0 || to < 0 || to >= ids.length) return;
    [ids[from], ids[to]] = [ids[to], ids[from]];
    // The column that moved is the one the reader is arranging: it stays picked
    // however the board comes back from the write.
    pick(id);
    void reorderBoardColumns(board.id, ids);
  };

  const commitTitle = (column: BoardColumnDto, raw: string) => {
    const title = raw.trim().slice(0, 60);
    if (title === column.title) return;
    // A lane needs a name; a home may fall back to its built-in one.
    if (!title && !column.home) return;
    void updateBoardColumn(board.id, column.id, { title });
  };

  /** A column's instructions: any column may carry them, and `""` takes them away. */
  const commitInstructions = (column: BoardColumnDto, raw: string) => {
    const instructions = raw.trim().slice(0, BOARD_COLUMN_INSTRUCTIONS_MAX);
    if (instructions === column.instructions) return;
    void updateBoardColumn(board.id, column.id, { instructions });
  };

  const submitNew = () => {
    const title = newTitle.trim();
    if (!title) return;
    void addBoardColumn(board.id, { title });
    setNewTitle("");
  };

  return (
    <AppDialog
      wide
      title={t("chat.boardColumns")}
      onClose={onClose}
      actions={
        <button type="button" className={styles.done} onClick={onClose}>
          {t("common.close")}
        </button>
      }
    >
      <div className={styles.body}>
        <div className={styles.pane}>
          <div className={styles.paneHead}>
            <span>{t("chat.boardColumnAll")}</span>
            <span className={styles.count}>{rows.length}</span>
          </div>

          <div className={styles.list}>
            {rows.map((column, index) => (
              <button
                key={column.id}
                type="button"
                className={column.id === selected.id ? styles.rowActive : styles.row}
                data-column-id={column.id}
                aria-pressed={column.id === selected.id}
                onClick={() => pick(column.id)}
              >
                <span className={styles.rowIndex}>{index + 1}</span>
                <span
                  className={styles.rowDot}
                  style={{ background: column.color || "transparent" }}
                  data-column-color-dot={column.color || undefined}
                  aria-hidden
                />
                <span className={styles.rowTitle}>{nameOf(column)}</span>
                {column.home ? (
                  <span
                    className={styles.homeMark}
                    data-column-home=""
                    title={t("chat.boardColumnHomeHint")}
                  >
                    {t("chat.boardColumnKindStage")}
                  </span>
                ) : null}
              </button>
            ))}
          </div>

          <div className={styles.addBox}>
            <input
              className={styles.titleInput}
              data-new-column-title=""
              value={newTitle}
              placeholder={t("chat.boardColumnTitle")}
              aria-label={t("chat.boardColumnTitle")}
              maxLength={60}
              onChange={(e) => setNewTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") submitNew();
              }}
            />
            <button
              type="button"
              className={styles.addBtn}
              data-add-column=""
              title={t("chat.boardColumnAdd")}
              aria-label={t("chat.boardColumnAdd")}
              disabled={!newTitle.trim()}
              onClick={submitNew}
            >
              +
            </button>
          </div>
        </div>

        <div className={styles.rail}>
          <button
            type="button"
            className={styles.iconBtn}
            disabled={at <= 0}
            title={t("chat.moveFolderUp")}
            aria-label={t("chat.moveFolderUp")}
            onClick={() => move(selected.id, -1)}
          >
            ↑
          </button>
          <button
            type="button"
            className={styles.iconBtn}
            disabled={at >= rows.length - 1}
            title={t("chat.moveFolderDown")}
            aria-label={t("chat.moveFolderDown")}
            onClick={() => move(selected.id, 1)}
          >
            ↓
          </button>
          <button
            type="button"
            className={`${styles.iconBtn} ${styles.deleteBtn}`}
            data-column-delete=""
            disabled={selected.home}
            title={selected.home ? t("chat.boardColumnHomeHint") : t("chat.boardColumnDelete")}
            aria-label={t("chat.boardColumnDelete")}
            onClick={() => void deleteBoardColumn(board.id, selected.id)}
          >
            ×
          </button>
        </div>

        <div className={styles.detail}>
          <div className={styles.paneHead}>
            <span>{t("chat.boardColumnSettings")}</span>
            <span className={styles.detailName}>{nameOf(selected)}</span>
          </div>

          <div className={styles.detailBody} data-column-settings="">
            <label className={styles.field}>
              <span>{t("chat.boardColumnTitle")}</span>
              <input
                key={selected.id}
                className={styles.titleInput}
                defaultValue={selected.title}
                placeholder={nameOf(selected)}
                maxLength={60}
                onBlur={(e) => commitTitle(selected, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
              />
            </label>

            <label className={styles.field}>
              <span>{t("chat.boardColumnSort")}</span>
              <select
                value={selected.sortMode}
                onChange={(e) =>
                  void updateBoardColumn(board.id, selected.id, {
                    sortMode: e.target.value as BoardColumnDto["sortMode"],
                  })
                }
              >
                {SORT_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {t(SORT_TITLE[mode])}
                  </option>
                ))}
              </select>
            </label>

            <label className={styles.field} data-instructions-field="">
              <span>{t("chat.boardColumnInstructions")}</span>
              <textarea
                key={`${selected.id}:prompt`}
                className={styles.instructionsInput}
                data-column-instructions=""
                defaultValue={selected.instructions}
                placeholder={t("chat.boardColumnInstructionsPlaceholder")}
                aria-label={t("chat.boardColumnInstructions")}
                maxLength={BOARD_COLUMN_INSTRUCTIONS_MAX}
                rows={4}
                onBlur={(e) => commitInstructions(selected, e.target.value)}
                onKeyDown={(e) => {
                  // Enter writes a line of the instructions; the commit is the
                  // same one leaving the field makes.
                  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) e.currentTarget.blur();
                }}
              />
              <span className={styles.instructionsHint}>
                {t("chat.boardColumnInstructionsHint")}
              </span>
            </label>

            <div className={styles.field} data-color-field="">
              <span>{t("chat.boardColumnColor")}</span>
              <div className={styles.colorRow}>
                {COLUMN_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    className={selected.color === color ? styles.swatchOn : styles.swatch}
                    style={{ background: color }}
                    data-swatch={color}
                    aria-pressed={selected.color === color}
                    aria-label={color}
                    title={color}
                    onClick={() => void updateBoardColumn(board.id, selected.id, { color })}
                  />
                ))}
                <input
                  type="color"
                  className={styles.colorPicker}
                  data-color-picker=""
                  value={selected.color || NEUTRAL_COLOR}
                  aria-label={t("chat.boardColumnColor")}
                  title={t("chat.boardColumnColor")}
                  onChange={(e) =>
                    void updateBoardColumn(board.id, selected.id, { color: e.target.value })
                  }
                />
                <button
                  type="button"
                  className={styles.colorClear}
                  data-color-clear=""
                  disabled={!selected.color}
                  onClick={() => void updateBoardColumn(board.id, selected.id, { color: "" })}
                >
                  {t("chat.boardColumnColorNone")}
                </button>
              </div>
            </div>

            <div className={styles.rowToggles}>
              <label className={styles.toggle}>
                <input
                  type="checkbox"
                  checked={selected.acceptsPrompt}
                  onChange={(e) =>
                    void updateBoardColumn(board.id, selected.id, {
                      acceptsPrompt: e.target.checked,
                    })
                  }
                />
                <span>{t("chat.boardColumnPrompt")}</span>
              </label>
              {selected.home ? null : (
                <>
                  {/* A lane may be where work is written, not only where it is
                      parked: switched on, it offers the same "+" and the same
                      form Todo's project groups do. */}
                  <label className={styles.toggle} data-new-tasks-field="">
                    <input
                      type="checkbox"
                      checked={selected.acceptsNewTasks}
                      onChange={(e) =>
                        void updateBoardColumn(board.id, selected.id, {
                          acceptsNewTasks: e.target.checked,
                        })
                      }
                    />
                    <span>{t("chat.boardColumnNewTasks")}</span>
                  </label>
                  <label className={styles.toggle}>
                    <input
                      type="checkbox"
                      checked={selected.keepOnRun}
                      onChange={(e) =>
                        void updateBoardColumn(board.id, selected.id, {
                          keepOnRun: e.target.checked,
                        })
                      }
                    />
                    <span>{t("chat.boardColumnKeepOnRun")}</span>
                  </label>
                </>
              )}
            </div>

            {selected.home ? <p className={styles.hint}>{t("chat.boardColumnHomeHint")}</p> : null}
          </div>
        </div>
      </div>
    </AppDialog>
  );
}
