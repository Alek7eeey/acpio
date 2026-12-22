import { useId } from "react";
import type { FlowBody } from "@acpio/shared";
import { useT } from "../lib/i18n";
import styles from "./FlowGraph.module.css";

/** One node of the laid-out graph: its box, its layer and its role. */
export interface FlowLayoutNode {
  id: string;
  title: string;
  kind: "chat" | "decision";
  x: number;
  y: number;
  depth: number;
  /** No incoming edge — where a task enters the flow. */
  start: boolean;
  /** No outgoing edge — the flow's end. */
  end: boolean;
}

export interface FlowLayoutEdge {
  key: string;
  from: string;
  to: string;
  gate: "auto" | "human";
  d: string;
  /** A loop or a step back: drawn dashed, below the boxes. */
  back: boolean;
  loop: boolean;
  labelX: number;
  labelY: number;
}

export interface FlowLayout {
  width: number;
  height: number;
  nodes: FlowLayoutNode[];
  edges: FlowLayoutEdge[];
}

/** What the flow editor says before saving: blocking faults and soft notes. */
export interface FlowProblems {
  nodes: number;
  edges: number;
  gates: number;
  start: string | null;
  /** Nodes the start cannot reach along the edges. */
  unreachable: string[];
  selfLoops: string[];
  dups: string[];
  /** Edges that name a node the flow no longer has. */
  missing: string[];
}

// Four nodes of the starter flow fit the dialog's canvas without a scroll:
// 4×104 + 3×72 + 2×10 = 652 — the width the canvas has beside the list and
// the inspector (653px). A longer flow scrolls sideways.
const NODE_W = 104;
const NODE_H = 54;
const COL_GAP = 72;
const ROW_GAP = 18;
const PAD = 10;
// Room between a box and the end of an arrow: the head sat right on the border
// and a back edge left the box at its corner.
const EDGE_GAP = 9;

function knownEdges(body: FlowBody) {
  const ids = new Set(body.nodes.map((n) => n.id));
  return body.edges.filter((e) => ids.has(e.from) && ids.has(e.to));
}

/** Depth of every node from the start (the first node without incoming
 *  edges); nodes the start cannot reach get one layer after the last.
 *  With no node free of incoming edges (a cycle) there is no start and
 *  `flowProblems` says so; the editor's layout passes `allowCycleRoot` to still
 *  get columns instead of one heap of boxes. */
function layersOf(
  body: FlowBody,
  allowCycleRoot = false,
): { start: string | null; depth: Map<string, number>; reachable: Set<string> } {
  const edges = knownEdges(body);
  const incoming = new Map<string, number>();
  for (const n of body.nodes) incoming.set(n.id, 0);
  for (const e of edges) if (e.from !== e.to) incoming.set(e.to, (incoming.get(e.to) ?? 0) + 1);
  const naturalStart = body.nodes.find((n) => (incoming.get(n.id) ?? 0) === 0)?.id ?? null;
  // Closing a loop back into the first node left the graph with no start: every
  // box fell into depth 0 and every edge turned into a dashed back edge.
  const start = naturalStart ?? (allowCycleRoot ? (body.nodes[0]?.id ?? null) : null);
  const depth = new Map<string, number>();
  const reachable = new Set<string>();
  if (start) {
    depth.set(start, 0);
    reachable.add(start);
    const queue = [start];
    while (queue.length) {
      const cur = queue.shift()!;
      for (const e of edges) {
        if (e.from !== cur || e.to === cur || depth.has(e.to)) continue;
        depth.set(e.to, (depth.get(cur) ?? 0) + 1);
        reachable.add(e.to);
        queue.push(e.to);
      }
    }
  }
  let tail = 0;
  for (const d of depth.values()) tail = Math.max(tail, d);
  for (const n of body.nodes) if (!depth.has(n.id)) depth.set(n.id, start ? tail + 1 : 0);
  return { start, depth, reachable };
}

/** Auto-layout: columns by depth from the start, rows by the order in the body. */
export function layoutFlow(body: FlowBody): FlowLayout {
  const naturalStart = layersOf(body).start;
  const { depth } = layersOf(body, true);
  const layers = new Map<number, string[]>();
  for (const n of body.nodes) {
    const d = depth.get(n.id)!;
    const list = layers.get(d) ?? [];
    list.push(n.id);
    layers.set(d, list);
  }
  const pos = new Map<string, { x: number; y: number }>();
  let maxLayer = 0;
  let maxRows = 1;
  for (const [d, list] of layers) {
    maxLayer = Math.max(maxLayer, d);
    maxRows = Math.max(maxRows, list.length);
    list.forEach((id, row) => {
      pos.set(id, { x: PAD + d * (NODE_W + COL_GAP), y: PAD + row * (NODE_H + ROW_GAP) });
    });
  }
  const width = PAD * 2 + (maxLayer + 1) * NODE_W + maxLayer * COL_GAP;
  let height = Math.max(PAD * 2 + NODE_H, PAD * 2 + maxRows * NODE_H + (maxRows - 1) * ROW_GAP);

  const out = new Map<string, number>();
  for (const e of knownEdges(body)) out.set(e.from, (out.get(e.from) ?? 0) + 1);
  const nodes: FlowLayoutNode[] = body.nodes.map((n) => {
    const p = pos.get(n.id)!;
    return {
      id: n.id,
      title: n.title,
      kind: n.kind,
      x: p.x,
      y: p.y,
      depth: depth.get(n.id)!,
      start: n.id === naturalStart,
      end: (out.get(n.id) ?? 0) === 0,
    };
  });

  const edges: FlowLayoutEdge[] = knownEdges(body).map((e) => {
    const a = pos.get(e.from)!;
    const b = pos.get(e.to)!;
    const key = `${e.from}→${e.to}`;
    if (e.from === e.to) {
      // A loop onto itself: an arc over the box.
      const x1 = a.x + NODE_W * 0.3;
      const x2 = a.x + NODE_W * 0.7;
      const y = a.y - EDGE_GAP;
      return {
        key,
        from: e.from,
        to: e.to,
        gate: e.gate,
        d: `M ${x1} ${y} C ${x1} ${y - 38}, ${x2} ${y - 38}, ${x2} ${y}`,
        back: true,
        loop: true,
        labelX: (x1 + x2) / 2,
        labelY: y - 30,
      };
    }
    const back = (depth.get(e.to) ?? 0) <= (depth.get(e.from) ?? 0);
    const x1 = a.x + NODE_W + EDGE_GAP;
    const y1 = a.y + NODE_H / 2;
    const x2 = back ? b.x + NODE_W + EDGE_GAP : b.x - EDGE_GAP;
    const y2 = b.y + NODE_H / 2;
    const c1x = back ? x1 + 52 : x1 + COL_GAP * 0.5;
    const c2x = back ? x2 + 52 : x2 - COL_GAP * 0.5;
    // A wider loop: the back arc used to hug the boxes' lower edge (7px under
    // them), so its `auto` sat right on the box border.
    const bendY = Math.max(y1, y2) + 92;
    const c1y = back ? bendY : y1;
    const c2y = back ? bendY : y2;
    return {
      key,
      from: e.from,
      to: e.to,
      gate: e.gate,
      d: `M ${x1} ${y1} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${x2} ${y2}`,
      back,
      loop: false,
      // A forward edge carries its gate above the line: centred on it, the
      // «нужен апрув» plate swallowed the arrow head.
      labelX: back ? (x1 + 3 * c1x + 3 * c2x + x2) / 8 : (x1 + x2) / 2,
      labelY: back ? (y1 + 3 * c1y + 3 * c2y + y2) / 8 : (y1 + y2) / 2 - 10,
    };
  });

  // The SVG clips at its own height: a back loop drops below the boxes and its
  // `auto` label sat under the cut, showing only the two stubs of the arc.
  for (const e of edges) height = Math.max(height, e.labelY + 14);

  return { width, height, nodes, edges };
}

/** The graph checked the way the editor shows it before saving. */
export function flowProblems(body: FlowBody): FlowProblems {
  const ids = new Set(body.nodes.map((n) => n.id));
  const { start, reachable } = layersOf(body);
  const edges = knownEdges(body);
  const selfLoops: string[] = [];
  const dups: string[] = [];
  const missing: string[] = [];
  const seen = new Set<string>();
  for (const e of body.edges) {
    if (!ids.has(e.from) || !ids.has(e.to)) {
      missing.push(`${e.from}→${e.to}`);
      continue;
    }
    const key = `${e.from}→${e.to}`;
    if (seen.has(key)) dups.push(key);
    seen.add(key);
    if (e.from === e.to) selfLoops.push(e.from);
  }
  return {
    nodes: body.nodes.length,
    edges: body.edges.length,
    gates: body.edges.filter((e) => e.gate === "human").length,
    start,
    unreachable: body.nodes.filter((n) => !reachable.has(n.id)).map((n) => n.id),
    selfLoops,
    dups,
    missing,
  };
}

/**
 * The flow template drawn as a graph: boxes laid out by layers from the start,
 * arrows with the gate on them, loops dashed below. No drag-and-drop — the
 * graph is a preview; the inspector beside it edits the picked node.
 */
export function FlowGraph({
  body,
  selected,
  onSelect,
}: {
  body: FlowBody;
  selected: string | null;
  onSelect: (id: string | null) => void;
}) {
  const t = useT();
  const layout = layoutFlow(body);
  // The workspace dialog draws the current flow and the draft's preview on one
  // page: a shared marker id would point both arrowheads at the first svg.
  const markerId = `flow-arrow-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <div
      className={styles.canvas}
      onClick={(e) => {
        if (e.target === e.currentTarget) onSelect(null);
      }}
    >
      <div className={styles.inner} style={{ width: layout.width, height: layout.height }}>
        <svg className={styles.edges} width={layout.width} height={layout.height} aria-hidden>
          <defs>
            <marker
              id={markerId}
              viewBox="0 0 8 8"
              refX="7"
              refY="4"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M0 0 L8 4 L0 8 z" fill="currentColor" />
            </marker>
          </defs>
          {layout.edges.map((e) => (
            <path
              key={e.key}
              d={e.d}
              fill="none"
              stroke="currentColor"
              strokeWidth={1.4}
              strokeDasharray={e.back ? "4 3" : undefined}
              markerEnd={`url(#${markerId})`}
              data-gate={e.gate}
            />
          ))}
        </svg>
        {layout.edges.map((e) => (
          <span
            key={e.key}
            className={styles.edgeLabel}
            data-gate={e.gate}
            style={{ left: e.labelX, top: e.labelY }}
          >
            {e.gate === "human" ? t("boardWs.flowNeedApproval") : "auto"}
          </span>
        ))}
        {layout.nodes.map((n) => (
          <button
            key={n.id}
            type="button"
            className={styles.node}
            data-selected={selected === n.id || undefined}
            style={{ left: n.x, top: n.y, width: NODE_W, height: NODE_H }}
            title={n.title || n.id}
            onClick={() => onSelect(n.id)}
          >
            <span className={styles.nodeTitle}>{n.title || n.id}</span>
            <span className={styles.nodeMeta}>
              <span className={styles.kind}>
                {n.kind === "decision" ? t("boardWs.flowKindDecision") : t("boardWs.flowKindChat")}
              </span>
              {n.start ? <span className={styles.tag}>{t("boardWs.flowStart")}</span> : null}
              {n.end ? <span className={styles.tag}>{t("boardWs.flowEnd")}</span> : null}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
