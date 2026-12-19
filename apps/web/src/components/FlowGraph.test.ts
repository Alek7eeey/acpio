import { describe, expect, it } from "vitest";
import type { FlowBody } from "@acpio/shared";
import { flowProblems, layoutFlow } from "./FlowGraph";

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

describe("flowProblems", () => {
  it("reports a whole, reachable flow as clean", () => {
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
