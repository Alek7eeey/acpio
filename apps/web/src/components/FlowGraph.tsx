import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import type { FlowBody, FlowNode } from "@acpio/shared";
import { useT } from "../lib/i18n";
import { hotkeyLabels } from "../lib/hotkeyBindings";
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
  /** A loop or a step back: drawn dashed. */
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

/** What is picked on the canvas: a node, an edge, or nothing. */
export type FlowSelection =
  | { kind: "node"; id: string }
  | { kind: "edge"; from: string; to: string }
  | null;

export interface FlowRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const NODE_W = 190;
export const NODE_H = 72;
const SNAP = 10;
// Dot pitch of the canvas grid, in world pixels.
const GRID = 20;
const PAD = 24;
const COL_GAP = 96;
const ROW_GAP = 22;
// How far a pair of opposite edges bows apart so they do not overlap.
const BEND = 30;
const MIN_K = 0.3;
const MAX_K = 1.8;
// The first view may not shrink below this: a wide flow on a phone opens from
// its start at a readable scale and pans; the Fit button shows it all.
const FIT_MIN_K = 0.55;
const DRAG_SLOP = 4;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const snap = (v: number) => Math.round(v / SNAP) * SNAP;

function knownEdges(body: FlowBody) {
  const ids = new Set(body.nodes.map((n) => n.id));
  return body.edges.filter((e) => ids.has(e.from) && ids.has(e.to));
}

/** Depth of every node from the start (the first node without incoming
 *  edges); nodes the start cannot reach get one layer after the last.
 *  With no node free of incoming edges (a cycle) there is no start and
 *  `flowProblems` says so; the layout passes `allowCycleRoot` to still get
 *  columns instead of one heap of boxes. */
function layersOf(
  body: FlowBody,
  allowCycleRoot = false,
): { start: string | null; depth: Map<string, number>; reachable: Set<string> } {
  const edges = knownEdges(body);
  const incoming = new Map<string, number>();
  for (const n of body.nodes) incoming.set(n.id, 0);
  for (const e of edges) if (e.from !== e.to) incoming.set(e.to, (incoming.get(e.to) ?? 0) + 1);
  const naturalStart = body.nodes.find((n) => (incoming.get(n.id) ?? 0) === 0)?.id ?? null;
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

/** Auto-layout positions: columns by depth from the start, rows by the order in the body. */
export function autoLayout(body: FlowBody): Map<string, { x: number; y: number }> {
  const { depth } = layersOf(body, true);
  const layers = new Map<number, string[]>();
  for (const n of body.nodes) {
    const d = depth.get(n.id) ?? 0;
    const list = layers.get(d) ?? [];
    list.push(n.id);
    layers.set(d, list);
  }
  const pos = new Map<string, { x: number; y: number }>();
  for (const [d, list] of layers) {
    list.forEach((id, row) => {
      pos.set(id, { x: PAD + d * (NODE_W + COL_GAP), y: PAD + row * (NODE_H + ROW_GAP) });
    });
  }
  return pos;
}

function overlaps(a: FlowRect, b: FlowRect) {
  const gap = 16;
  return a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;
}

/** A free slot: the wanted spot, or rows below it until nothing is taken. */
function freeSpot(x: number, y: number, taken: FlowRect[]): FlowRect {
  const r: FlowRect = { x, y, w: NODE_W, h: NODE_H };
  for (let i = 0; i < 60 && taken.some((o) => overlaps(r, o)); i++) r.y += NODE_H + ROW_GAP;
  return r;
}

/** Where every node sits: its saved position, else an auto slot that avoids
 *  the saved boxes — a new node never lands on top of an arranged graph. */
export function nodeRects(body: FlowBody): Map<string, FlowRect> {
  const auto = autoLayout(body);
  const rects = new Map<string, FlowRect>();
  const taken: FlowRect[] = [];
  const pending: FlowNode[] = [];
  for (const n of body.nodes) {
    if (Number.isFinite(n.x) && Number.isFinite(n.y)) {
      const r: FlowRect = { x: n.x as number, y: n.y as number, w: NODE_W, h: NODE_H };
      rects.set(n.id, r);
      taken.push(r);
    } else {
      pending.push(n);
    }
  }
  for (const n of pending) {
    const p = auto.get(n.id) ?? { x: PAD, y: PAD };
    const r = freeSpot(p.x, p.y, taken);
    rects.set(n.id, r);
    taken.push(r);
  }
  return rects;
}

/** Every node's position written onto the body: afterwards the graph cannot
 *  shift when an edge or a node is added. */
export function materializeFlow(body: FlowBody): FlowBody {
  const rects = nodeRects(body);
  return {
    ...body,
    nodes: body.nodes.map((n) => {
      const r = rects.get(n.id)!;
      return n.x === r.x && n.y === r.y ? n : { ...n, x: r.x, y: r.y };
    }),
  };
}

/** Auto-layout written onto the body: columns by depth from the start. */
export function arrangeFlow(body: FlowBody): FlowBody {
  const auto = autoLayout(body);
  return {
    ...body,
    nodes: body.nodes.map((n) => {
      const p = auto.get(n.id) ?? { x: PAD, y: PAD };
      return { ...n, x: p.x, y: p.y };
    }),
  };
}

/** The id and number of the next node the person adds. */
export function nextNode(body: FlowBody): { id: string; n: number } {
  let n = body.nodes.length + 1;
  while (body.nodes.some((x) => x.id === `n${n}`)) n++;
  return { id: `n${n}`, n };
}

export interface EdgeShape {
  d: string;
  labelX: number;
  labelY: number;
  loop: boolean;
}

function selfLoop(a: FlowRect): EdgeShape {
  const sx = a.x + a.w * 0.68;
  const ex = a.x + a.w * 0.32;
  const up = 46;
  return {
    d: `M ${sx} ${a.y} C ${sx} ${a.y - up}, ${ex} ${a.y - up}, ${ex} ${a.y}`,
    labelX: (sx + ex) / 2,
    labelY: a.y - up - 2,
    loop: true,
  };
}

/** An edge between two boxes: anchored to the sides that face each other,
 *  bowed sideways by `bend` (opposite edges of a pair bow apart). */
export function routeEdge(a: FlowRect, b: FlowRect, bend = 0): EdgeShape {
  const acx = a.x + a.w / 2;
  const acy = a.y + a.h / 2;
  const bcx = b.x + b.w / 2;
  const bcy = b.y + b.h / 2;
  const dx = bcx - acx;
  const dy = bcy - acy;
  const gapX = Math.abs(dx) - (a.w + b.w) / 2;
  const gapY = Math.abs(dy) - (a.h + b.h) / 2;
  let p0: [number, number];
  let p1: [number, number];
  let p2: [number, number];
  let p3: [number, number];
  if (gapX >= gapY) {
    const dir = dx >= 0 ? 1 : -1;
    const sx = dir > 0 ? a.x + a.w : a.x;
    const ex = dir > 0 ? b.x : b.x + b.w;
    const k = clamp(Math.abs(ex - sx) * 0.5, 28, 120);
    p0 = [sx, acy];
    p1 = [sx + dir * k, acy + bend];
    p2 = [ex - dir * k, bcy + bend];
    p3 = [ex, bcy];
  } else {
    const dir = dy >= 0 ? 1 : -1;
    const sy = dir > 0 ? a.y + a.h : a.y;
    const ey = dir > 0 ? b.y : b.y + b.h;
    const k = clamp(Math.abs(ey - sy) * 0.5, 28, 120);
    p0 = [acx, sy];
    p1 = [acx + bend, sy + dir * k];
    p2 = [bcx + bend, ey - dir * k];
    p3 = [bcx, ey];
  }
  return {
    d: `M ${p0[0]} ${p0[1]} C ${p1[0]} ${p1[1]}, ${p2[0]} ${p2[1]}, ${p3[0]} ${p3[1]}`,
    // The label sits on the curve itself: the point at t = 0.5 of the cubic.
    labelX: (p0[0] + 3 * p1[0] + 3 * p2[0] + p3[0]) / 8,
    labelY: (p0[1] + 3 * p1[1] + 3 * p2[1] + p3[1]) / 8,
    loop: false,
  };
}

function edgeShape(body: FlowBody, e: FlowBody["edges"][number], a: FlowRect, b: FlowRect): EdgeShape {
  if (e.from === e.to) return selfLoop(a);
  const reverse = body.edges.some((o) => o.from === e.to && o.to === e.from);
  return routeEdge(a, b, reverse ? (e.from < e.to ? -BEND : BEND) : 0);
}

/** Auto-layout of the whole flow with every edge routed — the shapes the
 *  canvas draws, computed without any saved positions. */
export function layoutFlow(body: FlowBody): FlowLayout {
  const naturalStart = layersOf(body).start;
  const { depth } = layersOf(body, true);
  const pos = autoLayout(body);
  const rects = new Map<string, FlowRect>();
  for (const n of body.nodes) {
    const p = pos.get(n.id) ?? { x: PAD, y: PAD };
    rects.set(n.id, { x: p.x, y: p.y, w: NODE_W, h: NODE_H });
  }
  const known = knownEdges(body);
  const out = new Map<string, number>();
  for (const e of known) out.set(e.from, (out.get(e.from) ?? 0) + 1);
  const nodes: FlowLayoutNode[] = body.nodes.map((n) => {
    const r = rects.get(n.id)!;
    return {
      id: n.id,
      title: n.title,
      kind: n.kind,
      x: r.x,
      y: r.y,
      depth: depth.get(n.id) ?? 0,
      start: n.id === naturalStart,
      end: (out.get(n.id) ?? 0) === 0,
    };
  });
  const edges: FlowLayoutEdge[] = known.map((e) => {
    const g = edgeShape(body, e, rects.get(e.from)!, rects.get(e.to)!);
    return {
      key: `${e.from}→${e.to}`,
      from: e.from,
      to: e.to,
      gate: e.gate,
      d: g.d,
      back: (depth.get(e.to) ?? 0) <= (depth.get(e.from) ?? 0),
      loop: g.loop,
      labelX: g.labelX,
      labelY: g.labelY,
    };
  });
  let width = 0;
  let height = 0;
  for (const r of rects.values()) {
    width = Math.max(width, r.x + r.w);
    height = Math.max(height, r.y + r.h);
  }
  for (const e of edges) {
    width = Math.max(width, e.labelX + 40);
    height = Math.max(height, e.labelY + 16);
  }
  return { width: width + PAD, height: height + PAD, nodes, edges };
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

interface View {
  x: number;
  y: number;
  k: number;
}

type MenuTarget =
  | { kind: "node"; id: string }
  | { kind: "edge"; from: string; to: string }
  | { kind: "canvas"; x: number; y: number };

type EditTarget =
  | { kind: "node"; id: string; value: string }
  | { kind: "edge"; from: string; to: string; value: string };

/**
 * The flow as a canvas: nodes sit at saved positions and can be dragged
 * anywhere, an edge is pulled from a node's port to another node (or to empty
 * space, which lands a new node there). Pan and zoom keep the world open, so a
 * box dragged anywhere stays reachable and nothing is clipped. Read-only
 * without `onChange` (the drafts' preview).
 */
export function FlowGraph({
  body,
  selected = null,
  onSelect,
  onChange,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
}: {
  body: FlowBody;
  selected?: FlowSelection;
  onSelect?: (sel: FlowSelection) => void;
  onChange?: (next: FlowBody) => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
}) {
  const t = useT();
  const keys = hotkeyLabels();
  const readOnly = !onChange;
  // The drafts preview draws the same flow beside the editor: a shared marker
  // id would point both arrowheads at the first svg.
  const markerId = `flow-arrow-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const wrapRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const bodyRef = useRef(body);
  bodyRef.current = body;
  const [hover, setHover] = useState<string | null>(null);
  const [live, setLive] = useState<{ id: string; x: number; y: number } | null>(null);
  const liveRef = useRef(live);
  liveRef.current = live;
  const [link, setLink] = useState<{ from: string; x: number; y: number; over: string | null } | null>(null);
  const linkRef = useRef(link);
  linkRef.current = link;
  const [menu, setMenu] = useState<{ x: number; y: number; target: MenuTarget } | null>(null);
  const [editing, setEditing] = useState<EditTarget | null>(null);
  const editingRef = useRef<EditTarget | null>(null);
  // The person panned or zoomed: a container resize must not throw their view away.
  const touched = useRef(false);

  const rects = useMemo(() => nodeRects(body), [body]);
  const rectsRef = useRef(rects);
  rectsRef.current = rects;
  const depth = useMemo(() => layersOf(body, true).depth, [body]);
  const startId = useMemo(() => layersOf(body).start, [body]);
  const outCount = useMemo(() => {
    const out = new Map<string, number>();
    for (const e of knownEdges(body)) out.set(e.from, (out.get(e.from) ?? 0) + 1);
    return out;
  }, [body]);

  const at = (id: string): FlowRect | null => {
    const r = rects.get(id);
    if (!r) return null;
    return live && live.id === id ? { ...r, x: live.x, y: live.y } : r;
  };

  const edges = body.edges.flatMap((e) => {
    const a = at(e.from);
    const b = at(e.to);
    if (!a || !b) return [];
    const g = edgeShape(body, e, a, b);
    return [
      {
        key: `${e.from}→${e.to}`,
        from: e.from,
        to: e.to,
        gate: e.gate,
        when: e.when,
        d: g.d,
        labelX: g.labelX,
        labelY: g.labelY,
        back: g.loop || (depth.get(e.to) ?? 0) <= (depth.get(e.from) ?? 0),
      },
    ];
  });

  // The svg covers the boxes plus room for loops, bends and the draft arrow.
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [id, r] of rects) {
    const rr = live && live.id === id ? { ...r, x: live.x, y: live.y } : r;
    minX = Math.min(minX, rr.x);
    minY = Math.min(minY, rr.y);
    maxX = Math.max(maxX, rr.x + rr.w);
    maxY = Math.max(maxY, rr.y + rr.h);
  }
  if (link) {
    minX = Math.min(minX, link.x);
    minY = Math.min(minY, link.y);
    maxX = Math.max(maxX, link.x);
    maxY = Math.max(maxY, link.y);
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 1;
    maxY = 1;
  }
  const BOX_PAD = 220;
  const svgBox = {
    x: minX - BOX_PAD,
    y: minY - BOX_PAD,
    w: maxX - minX + BOX_PAD * 2,
    h: maxY - minY + BOX_PAD * 2,
  };

  const fit = useCallback((minK = FIT_MIN_K, source?: FlowBody) => {
    const el = wrapRef.current;
    if (!el) return;
    const cw = el.clientWidth;
    const ch = el.clientHeight;
    if (!cw || !ch) return;
    const rs = [...nodeRects(source ?? bodyRef.current).values()];
    if (!rs.length) {
      setView({ x: 0, y: 0, k: 1 });
      return;
    }
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const r of rs) {
      // Room above for a self-loop and its label.
      x0 = Math.min(x0, r.x);
      y0 = Math.min(y0, r.y - 64);
      x1 = Math.max(x1, r.x + r.w);
      y1 = Math.max(y1, r.y + r.h);
    }
    x0 -= 32;
    x1 += 32;
    y1 += 24;
    const bw = Math.max(1, x1 - x0);
    const bh = Math.max(1, y1 - y0);
    const k = clamp(Math.min((cw - 32) / bw, (ch - 32) / bh), Math.max(minK, MIN_K), 1);
    const fitsX = bw * k <= cw - 32;
    const fitsY = bh * k <= ch - 32;
    setView({
      k,
      x: fitsX ? (cw - bw * k) / 2 - x0 * k : 12 - x0 * k,
      y: fitsY ? (ch - bh * k) / 2 - y0 * k : 12 - y0 * k,
    });
  }, []);

  useEffect(() => {
    fit();
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (!touched.current) fit();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit]);

  const toWorld = (clientX: number, clientY: number) => {
    const el = wrapRef.current!;
    const r = el.getBoundingClientRect();
    const v = viewRef.current;
    return { x: (clientX - r.left - v.x) / v.k, y: (clientY - r.top - v.y) / v.k };
  };

  const zoomAt = useCallback((cx: number, cy: number, factor: number) => {
    touched.current = true;
    setView((v) => {
      const k = clamp(v.k * factor, MIN_K, MAX_K);
      const s = k / v.k;
      return { k, x: cx - (cx - v.x) * s, y: cy - (cy - v.y) * s };
    });
  }, []);

  const zoomStep = (factor: number) => {
    const el = wrapRef.current;
    if (!el) return;
    zoomAt(el.clientWidth / 2, el.clientHeight / 2, factor);
  };

  // Wheel pans the canvas, ctrl+wheel (a trackpad pinch too) zooms at the cursor.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el || readOnly) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      setMenu(null);
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) {
        zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015));
      } else {
        touched.current = true;
        setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [readOnly, zoomAt]);

  // The context menu closes on a press outside it and on Escape (captured so
  // the dialog's own Escape does not fire).
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: PointerEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.("[data-flow-menu]")) return;
      setMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setMenu(null);
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [menu]);

  const touches = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ view: View; cx: number; cy: number; dist: number; moved: boolean } | null>(null);

  const rebase = (moved: boolean) => {
    const pts = [...touches.current.values()];
    if (!pts.length) {
      gesture.current = null;
      return;
    }
    const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
    const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
    const dist = pts.length > 1 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 0;
    gesture.current = { view: viewRef.current, cx, cy, dist, moved };
  };

  const onCanvasDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (readOnly) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const el = wrapRef.current!;
    const r = el.getBoundingClientRect();
    touches.current.set(e.pointerId, { x: e.clientX - r.left, y: e.clientY - r.top });
    el.setPointerCapture?.(e.pointerId);
    rebase(gesture.current?.moved ?? false);
  };

  const onCanvasMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!touches.current.has(e.pointerId)) return;
    const el = wrapRef.current!;
    const r = el.getBoundingClientRect();
    touches.current.set(e.pointerId, { x: e.clientX - r.left, y: e.clientY - r.top });
    const g = gesture.current;
    if (!g) return;
    const pts = [...touches.current.values()];
    const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
    const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
    const dist = pts.length > 1 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 0;
    if (!g.moved && Math.hypot(cx - g.cx, cy - g.cy) < DRAG_SLOP && Math.abs(dist - g.dist) < 8) return;
    if (!g.moved) {
      g.moved = true;
      touched.current = true;
    }
    if (g.dist > 0 && dist > 0) {
      const k = clamp((g.view.k * dist) / g.dist, MIN_K, MAX_K);
      const wx = (g.cx - g.view.x) / g.view.k;
      const wy = (g.cy - g.view.y) / g.view.k;
      setView({ k, x: cx - wx * k, y: cy - wy * k });
    } else {
      setView({ ...g.view, x: g.view.x + (cx - g.cx), y: g.view.y + (cy - g.cy) });
    }
  };

  const endTouch = (e: ReactPointerEvent<HTMLDivElement>, click: boolean) => {
    if (!touches.current.has(e.pointerId)) return;
    touches.current.delete(e.pointerId);
    const moved = gesture.current?.moved ?? false;
    if (touches.current.size === 0) {
      gesture.current = null;
      if (click && !moved) {
        setHover(null);
        onSelect?.(null);
      }
    } else {
      rebase(moved);
    }
  };

  const drag = useRef<{ id: string; sx: number; sy: number; nx: number; ny: number; moved: boolean } | null>(null);

  const onNodeDown = (e: ReactPointerEvent<HTMLDivElement>, n: FlowNode) => {
    if (readOnly) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.stopPropagation();
    onSelect?.({ kind: "node", id: n.id });
    const r = rects.get(n.id);
    if (!r) return;
    drag.current = { id: n.id, sx: e.clientX, sy: e.clientY, nx: r.x, ny: r.y, moved: false };
    e.currentTarget.setPointerCapture?.(e.pointerId);
    e.currentTarget.focus({ preventScroll: true });
  };

  const onNodeMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (!d.moved && Math.hypot(dx, dy) < DRAG_SLOP) return;
    d.moved = true;
    const k = viewRef.current.k;
    const pos = { id: d.id, x: snap(d.nx + dx / k), y: snap(d.ny + dy / k) };
    liveRef.current = pos;
    setLive(pos);
  };

  const endNodeDrag = () => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    const pos = liveRef.current;
    if (d.moved && pos && pos.id === d.id) {
      const base = materializeFlow(bodyRef.current);
      onChange?.({
        ...base,
        nodes: base.nodes.map((n) => (n.id === d.id ? { ...n, x: pos.x, y: pos.y } : n)),
      });
    }
    liveRef.current = null;
    setLive(null);
  };

  const linkStart = useRef<{ x: number; y: number } | null>(null);

  const nodeUnder = (w: { x: number; y: number }): string | null => {
    for (const n of bodyRef.current.nodes) {
      const r = rectsRef.current.get(n.id);
      if (r && w.x >= r.x && w.x <= r.x + r.w && w.y >= r.y && w.y <= r.y + r.h) return n.id;
    }
    return null;
  };

  const onPortDown = (e: ReactPointerEvent<HTMLSpanElement>, id: string) => {
    if (readOnly) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const w = toWorld(e.clientX, e.clientY);
    linkStart.current = { x: e.clientX, y: e.clientY };
    const next = { from: id, x: w.x, y: w.y, over: null as string | null };
    linkRef.current = next;
    setLink(next);
    onSelect?.({ kind: "node", id });
  };

  const onPortMove = (e: ReactPointerEvent<HTMLSpanElement>) => {
    const cur = linkRef.current;
    if (!cur) return;
    const w = toWorld(e.clientX, e.clientY);
    const hit = nodeUnder(w);
    const next = { ...cur, x: w.x, y: w.y, over: hit === cur.from ? null : hit };
    linkRef.current = next;
    setLink(next);
  };

  const endLink = (e: ReactPointerEvent<HTMLSpanElement>, drop: boolean) => {
    const cur = linkRef.current;
    const start = linkStart.current;
    linkRef.current = null;
    linkStart.current = null;
    setLink(null);
    if (!cur || !drop || readOnly) return;
    const moved = start ? Math.hypot(e.clientX - start.x, e.clientY - start.y) > 6 : false;
    if (!moved) return;
    const w = toWorld(e.clientX, e.clientY);
    const over = nodeUnder(w);
    // Released on its own node: no link and no stray node on top of it.
    if (over === cur.from) return;
    const bodyNow = bodyRef.current;
    if (over) {
      const existing = bodyNow.edges.find((x) => x.from === cur.from && x.to === over);
      if (existing) {
        onSelect?.({ kind: "edge", from: existing.from, to: existing.to });
        return;
      }
      const base = materializeFlow(bodyNow);
      onChange?.({ ...base, edges: [...base.edges, { from: cur.from, to: over, gate: "auto" }] });
      return;
    }
    // Dropped on empty canvas: a new node lands there, already linked.
    const { id, n } = nextNode(bodyNow);
    const base = materializeFlow(bodyNow);
    onChange?.({
      ...base,
      nodes: [
        ...base.nodes,
        {
          id,
          title: t("boardWs.flowNewNode", { n }),
          kind: "chat",
          instructions: "",
          x: snap(w.x - NODE_W / 2),
          y: snap(w.y - NODE_H / 2),
        },
      ],
      edges: [...base.edges, { from: cur.from, to: id, gate: "auto" }],
    });
    onSelect?.({ kind: "node", id });
  };

  const addAt = (wx: number, wy: number) => {
    const bodyNow = bodyRef.current;
    const { id, n } = nextNode(bodyNow);
    const base = materializeFlow(bodyNow);
    onChange?.({
      ...base,
      nodes: [
        ...base.nodes,
        {
          id,
          title: t("boardWs.flowNewNode", { n }),
          kind: "chat",
          instructions: "",
          x: snap(wx - NODE_W / 2),
          y: snap(wy - NODE_H / 2),
        },
      ],
    });
    onSelect?.({ kind: "node", id });
  };

  const addAtCenter = () => {
    const el = wrapRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const w = toWorld(r.left + el.clientWidth / 2, r.top + el.clientHeight / 2);
    addAt(w.x, w.y);
  };

  const openMenu = (e: ReactMouseEvent, target: MenuTarget) => {
    if (readOnly) return;
    e.preventDefault();
    e.stopPropagation();
    const el = wrapRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    // Kept inside the canvas so a press near the edge does not clip the menu.
    setMenu({
      x: Math.max(0, Math.min(e.clientX - r.left, el.clientWidth - 190)),
      y: Math.max(0, Math.min(e.clientY - r.top, el.clientHeight - 150)),
      target,
    });
  };

  const deleteNode = (id: string) => {
    const base = materializeFlow(bodyRef.current);
    onChange?.({
      ...base,
      nodes: base.nodes.filter((n) => n.id !== id),
      edges: base.edges.filter((e) => e.from !== id && e.to !== id),
    });
    onSelect?.(null);
    setMenu(null);
  };

  const deleteEdge = (from: string, to: string) => {
    const base = materializeFlow(bodyRef.current);
    onChange?.({
      ...base,
      edges: base.edges.filter((e) => !(e.from === from && e.to === to)),
    });
    onSelect?.(null);
    setMenu(null);
  };

  const setNodeKind = (id: string, kind: FlowNode["kind"]) => {
    onChange?.({
      ...bodyRef.current,
      nodes: bodyRef.current.nodes.map((n) => (n.id === id ? { ...n, kind } : n)),
    });
    setMenu(null);
  };

  const setEdgeGate = (from: string, to: string, gate: "auto" | "human") => {
    onChange?.({
      ...bodyRef.current,
      edges: bodyRef.current.edges.map((e) => (e.from === from && e.to === to ? { ...e, gate } : e)),
    });
    setMenu(null);
  };

  const startRename = (id: string) => {
    const node = bodyRef.current.nodes.find((n) => n.id === id);
    if (!node || readOnly) return;
    const next: EditTarget = { kind: "node", id, value: node.title || id };
    editingRef.current = next;
    setEditing(next);
    setMenu(null);
  };

  const startEdgeEdit = (from: string, to: string) => {
    const edge = bodyRef.current.edges.find((e) => e.from === from && e.to === to);
    if (!edge || readOnly) return;
    const next: EditTarget = { kind: "edge", from, to, value: edge.when ?? "" };
    editingRef.current = next;
    setEditing(next);
    setMenu(null);
  };

  const commitEdit = (cancel: boolean) => {
    const ed = editingRef.current;
    editingRef.current = null;
    setEditing(null);
    if (!ed || cancel) return;
    const cur = bodyRef.current;
    if (ed.kind === "node") {
      const node = cur.nodes.find((n) => n.id === ed.id);
      const title = ed.value.trim();
      if (!node || !title || title === node.title) return;
      onChange?.({
        ...cur,
        nodes: cur.nodes.map((n) => (n.id === ed.id ? { ...n, title } : n)),
      });
      return;
    }
    const edge = cur.edges.find((e) => e.from === ed.from && e.to === ed.to);
    const when = ed.value.trim() || undefined;
    if (!edge || (edge.when ?? undefined) === when) return;
    onChange?.({
      ...cur,
      edges: cur.edges.map((e) => {
        if (e.from !== ed.from || e.to !== ed.to) return e;
        const { when: _old, ...rest } = e;
        return when ? { ...rest, when } : rest;
      }),
    });
  };

  const arrangeAndFit = () => {
    const next = arrangeFlow(bodyRef.current);
    onChange?.(next);
    touched.current = false;
    fit(FIT_MIN_K, next);
  };

  const onEdgeDown = (e: ReactPointerEvent<SVGPathElement>, from: string, to: string) => {
    if (readOnly) return;
    e.stopPropagation();
    onSelect?.({ kind: "edge", from, to });
    wrapRef.current?.focus({ preventScroll: true });
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (readOnly) return;
    if (e.key === "Escape") {
      if (menu) {
        e.stopPropagation();
        setMenu(null);
        return;
      }
      if (selected) {
        // Leave the canvas selection first; the next Escape closes the dialog.
        e.stopPropagation();
        onSelect?.(null);
      }
      return;
    }
    if ((e.key !== "Delete" && e.key !== "Backspace") || !selected) return;
    const target = e.target as HTMLElement | null;
    if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
    e.preventDefault();
    if (selected.kind === "node") deleteNode(selected.id);
    else deleteEdge(selected.from, selected.to);
  };

  const selNodeId = selected?.kind === "node" ? selected.id : null;
  const selEdge = selected?.kind === "edge" ? `${selected.from}→${selected.to}` : null;

  let linkD: string | null = null;
  if (link && link.over !== link.from) {
    const a = at(link.from);
    if (a) {
      const b = link.over ? at(link.over) : { x: link.x - 1, y: link.y - 1, w: 2, h: 2 };
      if (b) linkD = routeEdge(a, b, 0).d;
    }
  }

  const renderMenu = () => {
    if (!menu) return null;
    const m = menu;
    const tg = m.target;
    const wrap = (items: ReactNode) => (
      <div
        className={styles.menu}
        data-flow-menu
        role="menu"
        style={{ left: m.x, top: m.y }}
        onPointerDown={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.preventDefault()}
      >
        {items}
      </div>
    );
    if (tg.kind === "node") {
      const node = body.nodes.find((n) => n.id === tg.id);
      if (!node) return null;
      return wrap(
        <>
          <button type="button" role="menuitem" className={styles.menuItem} onClick={() => startRename(node.id)}>
            {t("boardWs.flowCtxRename")}
          </button>
          <button
            type="button"
            role="menuitem"
            className={styles.menuItem}
            onClick={() => setNodeKind(node.id, node.kind === "chat" ? "decision" : "chat")}
          >
            {node.kind === "chat" ? t("boardWs.flowCtxToDecision") : t("boardWs.flowCtxToChat")}
          </button>
          <div className={styles.menuSep} />
          <button
            type="button"
            role="menuitem"
            className={`${styles.menuItem} ${styles.menuDanger}`}
            onClick={() => deleteNode(node.id)}
          >
            {t("common.delete")}
          </button>
        </>,
      );
    }
    if (tg.kind === "edge") {
      const edge = body.edges.find((e) => e.from === tg.from && e.to === tg.to);
      if (!edge) return null;
      return wrap(
        <>
          <div className={styles.menuLabel}>{t("boardWs.flowGate")}</div>
          <button
            type="button"
            role="menuitemradio"
            aria-checked={edge.gate === "auto"}
            className={styles.menuItem}
            data-on={edge.gate === "auto" || undefined}
            onClick={() => setEdgeGate(edge.from, edge.to, "auto")}
          >
            <span className={styles.menuCheck}>{edge.gate === "auto" ? "✓" : ""}</span>
            {t("boardWs.flowGateAuto")}
          </button>
          <button
            type="button"
            role="menuitemradio"
            aria-checked={edge.gate === "human"}
            className={styles.menuItem}
            data-on={edge.gate === "human" || undefined}
            onClick={() => setEdgeGate(edge.from, edge.to, "human")}
          >
            <span className={styles.menuCheck}>{edge.gate === "human" ? "✓" : ""}</span>
            {t("boardWs.flowGateHuman")}
          </button>
          <div className={styles.menuSep} />
          <button
            type="button"
            role="menuitem"
            className={`${styles.menuItem} ${styles.menuDanger}`}
            onClick={() => deleteEdge(edge.from, edge.to)}
          >
            {t("common.delete")}
          </button>
        </>,
      );
    }
    return wrap(
      <>
        <button
          type="button"
          role="menuitem"
          className={styles.menuItem}
          onClick={() => {
            setMenu(null);
            addAt(tg.x, tg.y);
          }}
        >
          {t("boardWs.flowCtxAddHere")}
        </button>
        <div className={styles.menuSep} />
        <button
          type="button"
          role="menuitem"
          className={styles.menuItem}
          onClick={() => {
            setMenu(null);
            arrangeAndFit();
          }}
        >
          {t("boardWs.flowCanvasArrange")}
        </button>
        <button
          type="button"
          role="menuitem"
          className={styles.menuItem}
          onClick={() => {
            setMenu(null);
            touched.current = false;
            fit(MIN_K);
          }}
        >
          {t("boardWs.flowCanvasFit")}
        </button>
      </>,
    );
  };

  return (
    <div
      ref={wrapRef}
      className={styles.canvas}
      data-readonly={readOnly || undefined}
      tabIndex={readOnly ? undefined : -1}
      style={
        {
          "--grid": `${GRID * view.k}px`,
          "--gx": `${view.x}px`,
          "--gy": `${view.y}px`,
        } as CSSProperties
      }
      onPointerDown={onCanvasDown}
      onPointerMove={onCanvasMove}
      onPointerUp={(e) => endTouch(e, true)}
      onPointerCancel={(e) => endTouch(e, false)}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => {
        if (readOnly) return;
        if (e.target !== e.currentTarget) {
          e.preventDefault();
          return;
        }
        const w = toWorld(e.clientX, e.clientY);
        openMenu(e, { kind: "canvas", x: w.x, y: w.y });
      }}
    >
      <div className={styles.world} style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
        <svg
          className={styles.edges}
          style={{ left: svgBox.x, top: svgBox.y }}
          width={svgBox.w}
          height={svgBox.h}
          viewBox={`${svgBox.x} ${svgBox.y} ${svgBox.w} ${svgBox.h}`}
          aria-hidden
        >
          <defs>
            <marker
              id={markerId}
              viewBox="0 0 8 8"
              refX="7"
              refY="4"
              markerWidth="7"
              markerHeight="7"
              orient="auto-start-reverse"
            >
              <path d="M0 0 L8 4 L0 8 z" fill="currentColor" />
            </marker>
          </defs>
          {edges.map((e) => (
            <g key={e.key}>
              {!readOnly && (
                <path
                  className={styles.hit}
                  d={e.d}
                  onPointerDown={(ev) => onEdgeDown(ev, e.from, e.to)}
                  onDoubleClick={(ev) => {
                    ev.stopPropagation();
                    startEdgeEdit(e.from, e.to);
                  }}
                  onContextMenu={(ev) => {
                    onSelect?.({ kind: "edge", from: e.from, to: e.to });
                    openMenu(ev, { kind: "edge", from: e.from, to: e.to });
                  }}
                />
              )}
              <path
                className={styles.edge}
                d={e.d}
                data-gate={e.gate}
                data-back={e.back || undefined}
                data-selected={selEdge === e.key || undefined}
                markerEnd={`url(#${markerId})`}
              />
            </g>
          ))}
          {linkD && <path className={styles.draftEdge} d={linkD} markerEnd={`url(#${markerId})`} />}
        </svg>
        {edges.map((e) => {
          const gateText = e.gate === "human" ? t("boardWs.flowNeedApproval") : "auto";
          const when = e.when?.trim();
          const label = when ? (e.gate === "human" ? `${when} · ${gateText}` : when) : gateText;
          return (
            <span
              key={e.key}
              className={styles.edgeLabel}
              data-gate={e.gate}
              data-selected={selEdge === e.key || undefined}
              style={{ left: e.labelX, top: e.labelY }}
              title={label}
            >
              {label}
            </span>
          );
        })}
        {(() => {
          const ed = editing;
          if (!ed || ed.kind !== "edge") return null;
          const e = edges.find((x) => x.from === ed.from && x.to === ed.to);
          if (!e) return null;
          return (
            <input
              className={styles.edgeInput}
              value={ed.value}
              autoFocus
              maxLength={200}
              placeholder={t("boardWs.flowEdgeWhenHint")}
              aria-label={t("boardWs.flowEdgeWhen")}
              style={{ left: e.labelX, top: e.labelY }}
              onPointerDown={(ev) => ev.stopPropagation()}
              onDoubleClick={(ev) => ev.stopPropagation()}
              onContextMenu={(ev) => ev.stopPropagation()}
              onFocus={(ev) => ev.currentTarget.select()}
              onChange={(ev) => {
                const next: EditTarget = { kind: "edge", from: e.from, to: e.to, value: ev.target.value };
                editingRef.current = next;
                setEditing(next);
              }}
              onBlur={() => commitEdit(false)}
              onKeyDown={(ev) => {
                ev.stopPropagation();
                if (ev.key === "Enter") {
                  ev.preventDefault();
                  commitEdit(false);
                } else if (ev.key === "Escape") {
                  ev.preventDefault();
                  commitEdit(true);
                }
              }}
            />
          );
        })()}
        {body.nodes.map((n) => {
          const r = at(n.id);
          if (!r) return null;
          const showPorts = !readOnly && (hover === n.id || selNodeId === n.id || link?.from === n.id);
          return (
            <div
              key={n.id}
              className={styles.node}
              data-kind={n.kind}
              data-selected={selNodeId === n.id || undefined}
              data-target={link?.over === n.id || undefined}
              data-dragging={live?.id === n.id || undefined}
              role={readOnly ? undefined : "button"}
              tabIndex={readOnly ? undefined : 0}
              style={{ left: r.x, top: r.y, width: NODE_W, height: NODE_H }}
              title={editing?.kind === "node" && editing.id === n.id ? undefined : n.title || n.id}
              onPointerDown={readOnly ? undefined : (e) => onNodeDown(e, n)}
              onPointerMove={readOnly ? undefined : onNodeMove}
              onPointerUp={readOnly ? undefined : endNodeDrag}
              onPointerCancel={readOnly ? undefined : endNodeDrag}
              onPointerEnter={readOnly ? undefined : () => setHover(n.id)}
              onPointerLeave={
                readOnly ? undefined : () => setHover((cur) => (cur === n.id ? null : cur))
              }
              onDoubleClick={
                readOnly
                  ? undefined
                  : (e) => {
                      e.stopPropagation();
                      startRename(n.id);
                    }
              }
              onContextMenu={
                readOnly
                  ? undefined
                  : (e) => {
                      onSelect?.({ kind: "node", id: n.id });
                      openMenu(e, { kind: "node", id: n.id });
                    }
              }
              onKeyDown={
                readOnly
                  ? undefined
                  : (e) => {
                      if (e.key !== "Enter" && e.key !== " ") return;
                      e.preventDefault();
                      onSelect?.({ kind: "node", id: n.id });
                    }
              }
            >
              {(() => {
                const ed = editing;
                if (!ed || ed.kind !== "node" || ed.id !== n.id) {
                  return <span className={styles.nodeTitle}>{n.title || n.id}</span>;
                }
                return (
                  <input
                    className={styles.nodeInput}
                    value={ed.value}
                    autoFocus
                    maxLength={120}
                    aria-label={t("boardWs.flowNodeTitle")}
                    onPointerDown={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                    onContextMenu={(e) => e.stopPropagation()}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(ev) => {
                      const next: EditTarget = { kind: "node", id: n.id, value: ev.target.value };
                      editingRef.current = next;
                      setEditing(next);
                    }}
                    onBlur={() => commitEdit(false)}
                    onKeyDown={(ev) => {
                      ev.stopPropagation();
                      if (ev.key === "Enter") {
                        ev.preventDefault();
                        commitEdit(false);
                      } else if (ev.key === "Escape") {
                        ev.preventDefault();
                        commitEdit(true);
                      }
                    }}
                  />
                );
              })()}
              <span className={styles.nodeMeta}>
                <span className={styles.kind}>
                  {n.kind === "decision" ? `◆ ${t("boardWs.flowKindDecision")}` : t("boardWs.flowKindChat")}
                </span>
                {n.id === startId && <span className={styles.tag}>{t("boardWs.flowStart")}</span>}
                {(outCount.get(n.id) ?? 0) === 0 && (
                  <span className={styles.tag}>{t("boardWs.flowEnd")}</span>
                )}
              </span>
              {showPorts &&
                (["top", "right", "bottom", "left"] as const).map((side) => (
                  <span
                    key={side}
                    className={styles.port}
                    data-side={side}
                    title={t("boardWs.flowConnectHint")}
                    onPointerDown={(e) => onPortDown(e, n.id)}
                    onPointerMove={onPortMove}
                    onPointerUp={(e) => endLink(e, true)}
                    onPointerCancel={(e) => endLink(e, false)}
                  />
                ))}
            </div>
          );
        })}
      </div>
      {!readOnly && (
        <>
          <div
            className={styles.tools}
            onPointerDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
          >
            {onUndo && (
              <button
                type="button"
                onClick={onUndo}
                disabled={!canUndo}
                title={keys.undo ? `${t("boardWs.flowUndo")} (${keys.undo})` : t("boardWs.flowUndo")}
                aria-label={t("boardWs.flowUndo")}
              >
                ↶
              </button>
            )}
            {onRedo && (
              <button
                type="button"
                onClick={onRedo}
                disabled={!canRedo}
                title={keys.redo ? `${t("boardWs.flowRedo")} (${keys.redo})` : t("boardWs.flowRedo")}
                aria-label={t("boardWs.flowRedo")}
              >
                ↷
              </button>
            )}
            {onUndo && <span className={styles.toolSep} />}
            <button type="button" onClick={addAtCenter}>
              + {t("boardWs.flowCanvasAdd")}
            </button>
            <button type="button" onClick={arrangeAndFit}>
              {t("boardWs.flowCanvasArrange")}
            </button>
          </div>
          <div
            className={styles.zoom}
            onPointerDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
          >
            <button type="button" aria-label={t("boardWs.flowZoomOut")} onClick={() => zoomStep(1 / 1.25)}>
              −
            </button>
            <button type="button" className={styles.zoomVal} onClick={() => zoomStep(1 / view.k)}>
              {Math.round(view.k * 100)}%
            </button>
            <button type="button" aria-label={t("boardWs.flowZoomIn")} onClick={() => zoomStep(1.25)}>
              +
            </button>
            <button
              type="button"
              aria-label={t("boardWs.flowCanvasFit")}
              title={t("boardWs.flowCanvasFit")}
              onClick={() => {
                touched.current = false;
                fit(MIN_K);
              }}
            >
              ⤢
            </button>
          </div>
        </>
      )}
      {renderMenu()}
    </div>
  );
}
