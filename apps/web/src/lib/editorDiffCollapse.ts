/**
 * A diff shows the changes, not the whole file: unchanged stretches between two
 * changes are folded into one row whose arrows load the gap a step at a time —
 * from above or from below — the reading a git diff gives, applied to the
 * editor's own diff view.
 *
 * The extension is per editor side: a merge view holds the revision in one state
 * and the working copy in another, and each folds the gaps of its own document.
 * Clicking an arrow reveals the same gap in both halves, or the two columns
 * would drift apart line by line.
 */
import {
  RangeSetBuilder,
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
} from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import { getChunks, mergeViewSiblings } from "@codemirror/merge";

/** Lines of unchanged code kept beside every change, as a diff editor does. */
const MARGIN = 3;
/** A shorter gap is not worth a row of its own. */
const MIN_GAP = 5;
/** Lines one press of an arrow adds to the context. */
const STEP = 20;

/** The words a gap row shows; the caller translates them. */
export type GapLabels = {
  hidden: (lines: number) => string;
  above: (lines: number) => string;
  below: (lines: number) => string;
};

/** The effect a click on an arrow sends: load more lines from that end. */
const revealGap = StateEffect.define<{ index: number; side: "above" | "below" }>();

/** The effect that puts the rows in once the view exists (see `seedFoldRows`). */
const seedRows = StateEffect.define<null>();

/** How many lines the reader has loaded at each end of a gap. */
type Revealed = { above: number; below: number };

/** What the reader loaded; a gap stays that open as the document is read. */
const revealed = StateField.define<ReadonlyMap<number, Revealed>>({
  create: () => new Map(),
  update(value, tr) {
    let next: Map<number, Revealed> | null = null;
    for (const effect of tr.effects) {
      if (!effect.is(revealGap)) continue;
      next ??= new Map(value);
      const current = next.get(effect.value.index) ?? { above: 0, below: 0 };
      next.set(effect.value.index, {
        above: current.above + (effect.value.side === "above" ? STEP : 0),
        below: current.below + (effect.value.side === "below" ? STEP : 0),
      });
    }
    return next ?? value;
  },
});

/** One arrow loads the same gap in both halves of the diff. */
function reveal(view: EditorView, index: number, side: "above" | "below") {
  view.dispatch({ effects: revealGap.of({ index, side }) });
  const siblings = mergeViewSiblings(view);
  const other = siblings === null ? null : siblings.a === view ? siblings.b : siblings.a;
  other?.dispatch({ effects: revealGap.of({ index, side }) });
}

/** Which way a band can be opened: a file edge has only one side. */
type Arrows = "both" | "up" | "down";

const CHEVRON = {
  up: "M3 8 6 5l3 3",
  down: "M3 4 6 7l3-3",
} as const;

class GapRow extends WidgetType {
  constructor(
    private readonly index: number,
    private readonly hidden: number,
    private readonly arrows: Arrows,
    private readonly labels: GapLabels,
  ) {
    super();
  }

  eq(other: GapRow) {
    return other.index === this.index && other.hidden === this.hidden && other.arrows === this.arrows;
  }

  toDOM(view: EditorView) {
    const label = this.labels.hidden(this.hidden);
    const row = document.createElement("div");
    row.className = "cm-diffGap";
    row.dataset.gap = String(this.index);
    row.dataset.arrows = this.arrows;
    row.title = label;
    row.setAttribute("aria-label", label);
    const text = document.createElement("span");
    text.className = "cm-diffGapText";
    text.textContent = label;
    row.append(text);
    const step = Math.min(STEP, this.hidden);
    const arrow = (side: "above" | "below") => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "cm-diffGapBtn";
      button.dataset.gapSide = side;
      const words = side === "above" ? this.labels.above(step) : this.labels.below(step);
      button.title = words;
      button.setAttribute("aria-label", words);
      button.innerHTML =
        `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="${CHEVRON[side === "above" ? "up" : "down"]}" ` +
        'fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        reveal(view, this.index, side);
      });
      return button;
    };
    if (this.arrows !== "down") row.append(arrow("above"));
    if (this.arrows !== "up") row.append(arrow("below"));
    return row;
  }

  get estimatedHeight() {
    return 22;
  }
}

/** The chunks of this state, or nothing when the state is no diff at all. */
function chunksOf(state: EditorState) {
  try {
    return getChunks(state);
  } catch {
    return null;
  }
}

function build(state: EditorState, labels: GapLabels): DecorationSet {
  const diff = chunksOf(state);
  // `side` says which document this state holds: the revision of a merge view,
  // its working copy, or the single document of the inline one.
  if (!diff || diff.side === null || diff.chunks.length === 0) return Decoration.none;
  const { chunks } = diff;
  const side = diff.side;
  const opened = state.field(revealed);
  const lines = state.doc.lines;
  const clampLine = (line: number) => Math.max(1, Math.min(lines, line));
  const builder = new RangeSetBuilder<Decoration>();
  /** First line after the change this side has and the other does not, if any. */
  let afterChange = 1;
  for (let index = 0; index <= chunks.length; index += 1) {
    const chunk = chunks[index] ?? null;
    // The unchanged stretch either before the first change, between two, or
    // after the last one — with MARGIN lines of it left beside each change.
    const fromLine = index === 0 ? 1 : afterChange + MARGIN;
    const toLine = chunk
      ? state.doc.lineAt(side === "a" ? chunk.fromA : chunk.fromB).number - 1 - MARGIN
      : lines;
    const total = toLine - fromLine + 1;
    // The first gap is the top of the file and the last one its end: each
    // points at the side its hidden lines live on.
    const arrows: Arrows = index === 0 ? "up" : chunk === null ? "down" : "both";
    // `below` eats the gap from its top (under the change above), `above` from
    // its bottom (over the change below); the two ends meet in the middle.
    const loaded = opened.get(index) ?? { above: 0, below: 0 };
    const top = Math.min(total, Math.max(0, loaded.below));
    const bottom = Math.min(total - top, Math.max(0, loaded.above));
    const hiddenFrom = fromLine + top;
    const hiddenTo = toLine - bottom;
    const hidden = hiddenTo - hiddenFrom + 1;
    // A band hiding two or three lines is longer than the lines themselves.
    if (hidden >= MIN_GAP) {
      builder.add(
        state.doc.line(clampLine(hiddenFrom)).from,
        state.doc.line(clampLine(hiddenTo)).to,
        Decoration.replace({ block: true, widget: new GapRow(index, hidden, arrows, labels) }),
      );
    }
    if (!chunk) break;
    afterChange = state.doc.lineAt(Math.min(state.doc.length, side === "a" ? chunk.toA : chunk.toB)).number;
  }
  return builder.finish();
}

/**
 * Fold the unchanged stretches of this editor's document, leaving `MARGIN`
 * lines of context beside each change. `labels` are the row's words.
 *
 * The rows are built only once the view is up: the diff between the two
 * documents is computed by the merge view itself, and it is not there yet while
 * `EditorState.create` runs — hence `seedFoldRows` right after construction.
 */
export function collapseUnchangedGaps(labels: GapLabels): Extension {
  const fold: StateField<DecorationSet> = StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update: (value, tr) =>
      tr.docChanged || tr.effects.some((effect) => effect.is(seedRows) || effect.is(revealGap))
        ? build(tr.state, labels)
        : value,
    provide: (field) => EditorView.decorations.from(field),
  });
  return [revealed, fold];
}

/** Ask the editors of a diff to draw their folded stretches. */
export function seedFoldRows(...views: EditorView[]): void {
  for (const view of views) view.dispatch({ effects: seedRows.of(null) });
}
