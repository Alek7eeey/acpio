import { describe, expect, it } from "vitest";
import { applyFlowPatch, type FlowBody } from "@acpio/shared";
import {
  arrangeFlow,
  flowProblems,
  layoutFlow,
  materializeFlow,
  nextNode,
  nodeRects,
  routeEdge,
} from "./FlowGraph";

const body: FlowBody = {
  nodes: [
    { id: "ana", title: "Аналитика", kind: "chat", instructions: "" },
    { id: "dev", title: "Разработка", kind: "chat", instructions: "" },
    { id: "rev", title: "Ревью", kind: "chat", instructions: "" },
    { id: "done", title: "Готово", kind: "decision", instructions: "" },
  ],
  edges: [
    { from: "ana", to: "dev", gate: "auto" },
    { from: "dev", to: "rev", gate: "auto" },
    { from: "rev", to: "done", gate: "human" },
    { from: "rev", to: "dev", gate: "auto" },
  ],
};

describe("layoutFlow", () => {
  it("lays the nodes out by their distance from the start", () => {
    const layout = layoutFlow(body);
    const at = (id: string) => layout.nodes.find((n) => n.id === id)!;
    expect([at("ana").depth, at("dev").depth, at("rev").depth, at("done").depth]).toEqual([0, 1, 2, 3]);
    expect(at("ana").x).toBeLessThan(at("dev").x);
    expect(at("ana").start).toBe(true);
    expect(at("done").end).toBe(true);
    expect(at("ana").end).toBe(false);
  });

  it("draws a step back as a dashed back edge", () => {
    const layout = layoutFlow(body);
    expect(layout.edges.find((e) => e.from === "rev" && e.to === "dev")!.back).toBe(true);
    expect(layout.edges.find((e) => e.from === "dev" && e.to === "rev")!.back).toBe(false);
  });

  it("keeps the columns when a loop back to the first node leaves no start", () => {
    const cycle: FlowBody = {
      nodes: body.nodes,
      edges: [...body.edges, { from: "done", to: "ana", gate: "auto" }],
    };
    const layout = layoutFlow(cycle);
    const at = (id: string) => layout.nodes.find((n) => n.id === id)!;
    expect([at("ana").depth, at("dev").depth, at("rev").depth, at("done").depth]).toEqual([0, 1, 2, 3]);
    expect(at("ana").start).toBe(false);
    expect(layout.edges.find((e) => e.from === "done" && e.to === "ana")!.back).toBe(true);
    expect(flowProblems(cycle).start).toBeNull();
  });
});

describe("flowProblems", () => {  it("reports a whole, reachable flow as clean", () => {
    const p = flowProblems(body);
    expect(p.start).toBe("ana");
    expect(p.unreachable).toEqual([]);
    expect(p.gates).toBe(1);
    expect(p.dups).toEqual([]);
    expect(p.selfLoops).toEqual([]);
  });

  it("names a duplicate edge, a self loop and an unreachable node", () => {
    const bad: FlowBody = {
      nodes: [...body.nodes, { id: "orphan", title: "Сирота", kind: "chat", instructions: "" }],
      edges: [
        ...body.edges,
        { from: "dev", to: "rev", gate: "auto" },
        { from: "ana", to: "ana", gate: "auto" },
      ],
    };
    const p = flowProblems(bad);
    expect(p.dups).toEqual(["dev→rev"]);
    expect(p.selfLoops).toEqual(["ana"]);
    expect(p.unreachable).toEqual(["orphan"]);
  });
});

describe("canvas positions", () => {
  it("keeps a saved position and puts an auto node beside it, not on top", () => {
    const b: FlowBody = {
      nodes: [
        { ...body.nodes[0], x: 500, y: 40 },
        body.nodes[1],
      ],
      edges: [{ from: "ana", to: "dev", gate: "auto" }],
    };
    const rects = nodeRects(b);
    expect(rects.get("ana")).toMatchObject({ x: 500, y: 40 });
    const a = rects.get("ana")!;
    const d = rects.get("dev")!;
    expect(a.x < d.x + d.w && d.x < a.x + a.w && a.y < d.y + d.h && d.y < a.y + a.h).toBe(false);
  });

  it("freezes every position so a later edge cannot move a node", () => {
    const frozen = materializeFlow(body);
    expect(frozen.nodes.every((n) => typeof n.x === "number" && typeof n.y === "number")).toBe(true);
    const before = nodeRects(frozen);
    const withEdge: FlowBody = {
      ...frozen,
      edges: [...frozen.edges, { from: "ana", to: "rev", gate: "auto" }],
    };
    const after = nodeRects(withEdge);
    for (const n of frozen.nodes) expect(after.get(n.id)).toEqual(before.get(n.id));
  });

  it("arrangeFlow writes the column layout back", () => {
    const arranged = arrangeFlow({
      nodes: body.nodes.map((n) => ({ ...n, x: 999, y: 999 })),
      edges: body.edges,
    });
    const at = (id: string) => arranged.nodes.find((n) => n.id === id)!;
    expect(at("ana").x).toBeLessThan(at("dev").x!);
    expect(at("dev").x).toBeLessThan(at("rev").x!);
  });

  it("numbers a new node past the taken ids", () => {
    const b: FlowBody = {
      nodes: [...body.nodes, { id: "n5", title: "", kind: "chat", instructions: "" }],
      edges: [],
    };
    expect(nextNode(b)).toEqual({ id: "n6", n: 6 });
  });

  it("anchors an edge to facing sides and keeps the label on the curve", () => {
    const a = { x: 0, y: 0, w: 100, h: 40 };
    const b = { x: 300, y: 100, w: 100, h: 40 };
    const g = routeEdge(a, b);
    expect(g.d.startsWith("M 100 20")).toBe(true);
    expect(g.d.endsWith("300 120")).toBe(true);
    // The midpoint of the cubic is between the boxes, not on a box border.
    expect(g.labelX).toBeGreaterThan(100);
    expect(g.labelX).toBeLessThan(300);
    expect(g.labelY).toBeGreaterThan(20);
    expect(g.labelY).toBeLessThan(120);
  });

  it("keeps node positions when a draft patch replaces nodes without coordinates", () => {
    const base: FlowBody = {
      nodes: body.nodes.map((n) => ({ ...n, x: 40, y: 60 })),
      edges: body.edges,
    };
    const merged = applyFlowPatch(base, {
      nodes: [{ id: "ana", title: "Аналитика 2", kind: "chat", instructions: "" }],
    });
    expect(merged.nodes[0]).toMatchObject({ x: 40, y: 60, title: "Аналитика 2" });
  });

  it("keeps an edge condition when a draft patch replaces edges", () => {
    const base: FlowBody = {
      nodes: body.nodes,
      edges: [{ from: "ana", to: "dev", gate: "human", when: "есть замечания" }],
    };
    const merged = applyFlowPatch(base, { edges: [{ from: "ana", to: "dev", gate: "auto" }] });
    expect(merged.edges[0]).toMatchObject({ gate: "auto", when: "есть замечания" });
  });
});
