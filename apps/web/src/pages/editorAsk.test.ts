// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { EditorState } from "@codemirror/state";

const { askTargetOf, askRef } = await import("./EditorPage");

/** "a\nb\nc\nd": line 1 is 0–1, line 2 is 2–3, line 3 is 4–5, line 4 is 6–7. */
const doc = "a\nb\nc\nd";

const stateAt = (from: number, to = from) =>
  EditorState.create({ doc, selection: { anchor: from, head: to } });

describe("ask target: the caret's line, or the selected lines", () => {
  it("asks about one line when nothing is selected", () => {
    expect(askTargetOf(stateAt(3))).toEqual({ pos: 3, from: 2, to: 2 });
  });

  it("asks about every selected line", () => {
    expect(askTargetOf(stateAt(0, 5))).toEqual({ pos: 5, from: 1, to: 3 });
  });

  it("does not take the next line when the selection stops at its start", () => {
    expect(askTargetOf(stateAt(0, 6))).toEqual({ pos: 5, from: 1, to: 3 });
  });
});

describe("ask reference", () => {
  it("writes one line as a number and a range as two", () => {
    expect(askRef({ pos: 0, from: 12, to: 12 })).toBe("12");
    expect(askRef({ pos: 0, from: 12, to: 18 })).toBe("12-18");
  });
});
