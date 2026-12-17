// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "../lib/i18n";
import {
  PlanApprovalBody,
  coercePlanPayload,
  collectPlanComments,
  countPlanComments,
  emptyPlanComments,
  type PlanComments,
  type PlanPayload,
} from "./PlanApprovalBody";

afterEach(cleanup);

describe("coercePlanPayload", () => {
  it("carries the file plan's stage, pace and path to the panel", () => {
    const payload = coercePlanPayload({
      name: "План как файл",
      overview: "Одна строка.",
      path: ".acpio/plan.md",
      stage: "applying",
      pacing: "step",
      entries: [
        { content: "Read the code", status: "completed" },
        { content: "Fix it", status: "in_progress" },
      ],
    });
    expect(payload).toMatchObject({
      name: "План как файл",
      overview: "Одна строка.",
      path: ".acpio/plan.md",
      stage: "applying",
      pacing: "step",
      todos: [
        { id: "entry-0", content: "Read the code", status: "completed" },
        { id: "entry-1", content: "Fix it", status: "in_progress" },
      ],
    });
  });

  it("leaves them out for a plan published by another agent", () => {
    const payload = coercePlanPayload({ name: "Plan", overview: "Ov" });
    expect(payload?.stage).toBeUndefined();
    expect(payload?.path).toBeUndefined();
    expect(payload?.pacing).toBeUndefined();
  });

  it("carries the problem the plan solves", () => {
    const payload = coercePlanPayload({
      name: "План как файл",
      problem: " Панель не редактируется, пока идёт работа. ",
      overview: "Читать один ряд вместо всей переписки.",
    });
    expect(payload?.problem).toBe("Панель не редактируется, пока идёт работа.");
  });
});

describe("PlanApprovalBody", () => {
  const draw = (payload: Parameters<typeof PlanApprovalBody>[0]["payload"]) =>
    render(
      <I18nProvider>
        <PlanApprovalBody payload={payload} fallbackTitle="Plan" />
      </I18nProvider>,
    );

  it("puts the problem above the solution, both labelled", () => {
    draw({ name: "Plan", problem: "The panel freezes", overview: "Read one row" });
    const problem = screen.getByText("Problem");
    const solution = screen.getByText("Solution");
    expect(problem).toBeTruthy();
    expect(
      problem.compareDocumentPosition(solution) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByText("The panel freezes")).toBeTruthy();
    expect(screen.getByText("Read one row")).toBeTruthy();
  });

  it("draws a plan with no problem as it always did: one plain paragraph", () => {
    draw({ name: "Plan", overview: "Read one row" });
    expect(screen.queryByText("Problem")).toBeNull();
    expect(screen.queryByText("Solution")).toBeNull();
    expect(screen.getByText("Read one row")).toBeTruthy();
  });

  const PLAN: PlanPayload = {
    name: "Plan",
    problem: "The panel freezes",
    overview: "Read one row",
    plan: "## Files\n\n`a.ts`\n\n## Check\n\n`npm test`",
    todos: [
      { id: "e0", content: "Read the code", status: "pending" },
      { id: "e1", content: "Fix it", status: "pending" },
    ],
  };

  function mountComments(onChange: (value: PlanComments) => void) {
    function Harness() {
      const [comments, setComments] = useState<PlanComments>(emptyPlanComments);
      return (
        <PlanApprovalBody
          payload={PLAN}
          fallbackTitle="Plan"
          comments={comments}
          onComments={(next) => {
            setComments(next);
            onChange(next);
          }}
        />
      );
    }
    return render(
      <I18nProvider>
        <Harness />
      </I18nProvider>,
    );
  }

  it("comments on a clicked line, and keeps it batched until the approval", () => {
    let latest: PlanComments = emptyPlanComments();
    const { container } = mountComments((next) => {
      latest = next;
    });
    // No icons on the text: a click on a line opens the composer right there.
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    fireEvent.mouseUp(screen.getByText("Read one row"));
    expect(screen.getByRole("dialog", { name: "Comment" })).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText("What to change here…"), {
      target: { value: "Name the file" },
    });
    fireEvent.click(screen.getByText("Add"));

    // Nothing was sent anywhere — the batch is the reader's until they answer,
    // and the comment hangs in the text itself right after its line.
    expect(screen.queryByRole("dialog", { name: "Comment" })).toBeNull();
    expect(container.querySelector("[data-plan-note]")?.textContent).toBe("Read one row");
    expect(container.querySelector("[data-plan-note-badge]")?.textContent).toBe("1");
    const hanging = screen.getByDisplayValue("Name the file");
    // Clicking the hanging comment edits it, it does not open a second composer.
    fireEvent.mouseUp(hanging);
    expect(screen.queryByRole("dialog", { name: "Comment" })).toBeNull();
    fireEvent.change(hanging, { target: { value: "Name the report" } });
    expect(collectPlanComments(latest)).toEqual([
      { anchor: "«Read one row»", text: "Name the report" },
    ]);
    expect(countPlanComments(latest)).toBe(1);
  });

  it("comments on a selected fragment, not only the whole line", () => {
    let latest: PlanComments = emptyPlanComments();
    const { container } = mountComments((next) => {
      latest = next;
    });
    const line = screen.getByText("The panel freezes");
    const removeAllRanges = vi.fn();
    const spy = vi.spyOn(window, "getSelection").mockReturnValue({
      isCollapsed: false,
      anchorNode: line,
      toString: () => "panel freezes",
      removeAllRanges,
    } as unknown as Selection);
    fireEvent.mouseUp(line);
    expect(screen.getByText("«panel freezes»")).toBeTruthy();
    const box = screen.getByPlaceholderText("What to change here…");
    fireEvent.change(box, { target: { value: "Fix this fragment" } });
    fireEvent.keyDown(box, { key: "Enter" });
    spy.mockRestore();

    expect(removeAllRanges).toHaveBeenCalled();
    expect(container.querySelector("[data-plan-note]")?.textContent).toBe("panel freezes");
    expect(collectPlanComments(latest)).toEqual([
      { anchor: "«panel freezes»", text: "Fix this fragment" },
    ]);
  });
});
