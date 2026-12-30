import { useState } from "react";
import { useT } from "../lib/i18n";
import styles from "./CheckList.module.css";

export type CheckListRow = {
  id: string;
  label: string;
  checked: boolean;
  /** Order controls for the lists whose order is seen in the app. */
  move?: { up: boolean; down: boolean };
};

/**
 * A list of switches — what is on and what is off. A list whose order shows
 * in the app carries a drag handle on the left (on phones the arrow pair
 * stays, since a finger cannot start an HTML drag); a drop puts the dragged
 * row where it was dropped, the keyboard does the same with ↑/↓ on the handle.
 */
export function CheckList({
  rows,
  onToggle,
  onMove,
  onReorder,
}: {
  rows: CheckListRow[];
  onToggle: (id: string) => void;
  onMove?: (id: string, direction: -1 | 1) => void;
  onReorder?: (id: string, overId: string) => void;
}) {
  const t = useT();
  const reorderable = Boolean(onMove);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const clearDrag = () => {
    setDragId(null);
    setOverId(null);
  };
  return (
    <div className={styles.list}>
      {rows.map((row) => {
        const canDrag = reorderable && Boolean(row.move) && Boolean(onReorder);
        return (
          <div
            key={row.id}
            className={`${styles.row}${dragId === row.id ? ` ${styles.rowDragging}` : ""}${
              dragId && overId === row.id && dragId !== row.id ? ` ${styles.rowOver}` : ""
            }`}
            onDragOver={(e) => {
              if (!dragId || dragId === row.id) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              if (overId !== row.id) setOverId(row.id);
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (dragId && dragId !== row.id) onReorder?.(dragId, row.id);
              clearDrag();
            }}
          >
            {canDrag ? (
              <button
                type="button"
                className={styles.grip}
                draggable
                aria-label={t("settings.reorderHandle")}
                title={t("settings.reorderHandle")}
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", row.id);
                  // The whole row travels under the cursor, not the 20px grip.
                  const rowEl = e.currentTarget.parentElement;
                  if (rowEl) e.dataTransfer.setDragImage(rowEl, 12, 14);
                  setDragId(row.id);
                }}
                onDragEnd={clearDrag}
                onKeyDown={(e) => {
                  if (e.key === "ArrowUp") {
                    e.preventDefault();
                    onMove?.(row.id, -1);
                  } else if (e.key === "ArrowDown") {
                    e.preventDefault();
                    onMove?.(row.id, 1);
                  }
                }}
              >
                <svg width="10" height="14" viewBox="0 0 10 14" fill="currentColor" aria-hidden>
                  <circle cx="3" cy="3" r="1.1" />
                  <circle cx="7" cy="3" r="1.1" />
                  <circle cx="3" cy="7" r="1.1" />
                  <circle cx="7" cy="7" r="1.1" />
                  <circle cx="3" cy="11" r="1.1" />
                  <circle cx="7" cy="11" r="1.1" />
                </svg>
              </button>
            ) : reorderable ? (
              <span className={styles.gripGap} aria-hidden />
            ) : null}
            <label className={styles.pick}>
              <span className={styles.label}>{row.label}</span>
              <span className={styles.switch}>
                <input
                  type="checkbox"
                  className={styles.control}
                  checked={row.checked}
                  onChange={() => onToggle(row.id)}
                />
                <span className={styles.track} aria-hidden />
              </span>
            </label>
            {row.move && onMove ? (
              <span className={styles.move}>
                <button
                  type="button"
                  className={styles.moveBtn}
                  disabled={!row.move.up}
                  aria-label={t("settings.moveUp")}
                  title={t("settings.moveUp")}
                  onClick={() => onMove(row.id, -1)}
                >
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden>
                    <path
                      d="M6 14.5 12 8.5l6 6"
                      stroke="currentColor"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
                <button
                  type="button"
                  className={styles.moveBtn}
                  disabled={!row.move.down}
                  aria-label={t("settings.moveDown")}
                  title={t("settings.moveDown")}
                  onClick={() => onMove(row.id, 1)}
                >
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden>
                    <path
                      d="M6 9.5 12 15.5l6-6"
                      stroke="currentColor"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
              </span>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
