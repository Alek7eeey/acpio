import { useT } from "../lib/i18n";
import styles from "./CheckList.module.css";

export type CheckListRow = {
  id: string;
  label: string;
  checked: boolean;
  /** Order arrows for the lists whose order is seen in the app. */
  move?: { up: boolean; down: boolean };
};

/**
 * VS Code's compact option list: one dense row per item, a box on the left and
 * the order arrows at the end of a checked row — each press steps it past its
 * neighbour.
 */
export function CheckList({
  rows,
  onToggle,
  onMove,
}: {
  rows: CheckListRow[];
  onToggle: (id: string) => void;
  onMove?: (id: string, direction: -1 | 1) => void;
}) {
  const t = useT();
  return (
    <div className={styles.list}>
      {rows.map((row) => (
        <div key={row.id} className={styles.row}>
          <label className={styles.pick}>
            <input
              type="checkbox"
              className={styles.box}
              checked={row.checked}
              onChange={() => onToggle(row.id)}
            />
            <span className={styles.label}>{row.label}</span>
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
      ))}
    </div>
  );
}
