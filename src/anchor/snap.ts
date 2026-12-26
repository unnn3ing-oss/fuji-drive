// Snapping: what a point being placed or moved is drawn to. No DOM.
import {
  controls,
  dist,
  halfway,
  intersections,
  near,
  nearest,
  pointAt,
  sub,
  type Cubic,
  type Vec,
} from "./geometry";
import { ends, segments, type Doc } from "./model";

/** In CSS px: how close a candidate must be to take hold, and how far the
 * pointer must go before it lets go. */
export const SNAP_IN = 8,
  SNAP_OUT = 12;
export const GRID = 1; // metres

export const KINDS = [
  "end",
  "anchor",
  "cross",
  "middle",
  "path",
  "align",
  "grid",
] as const;
export type Kind = (typeof KINDS)[number];
const LABEL: Record<Exclude<Kind, "align">, string> = {
  end: "端點",
  anchor: "錨點",
  cross: "交點",
  middle: "中點",
  path: "路徑上",
  grid: "格線",
};

type Ref =
  | { k: "point" }
  | { k: "path"; cubic: Cubic }
  | { k: "align"; x: Vec | null; z: Vec | null };
export type Snap = {
  kind: Kind;
  p: Vec;
  label: string;
  /** Lines to draw, in map coordinates. */
  guides: [Vec, Vec][];
  ref: Ref;
};
export type SnapOptions = {
  scale: number;
  grid: boolean;
  /** Anchors being moved: neither they nor their segments are snapped to. */
  moving: Set<string>;
  /** Set while held to 45° from here: only places on that ray count. */
  origin: Vec | null;
  held: Snap | null;
};

export function findSnap(doc: Doc, at: Vec, o: SnapOptions): Snap | null {
  const reach = SNAP_IN / o.scale,
    keep = SNAP_OUT / o.scale;
  const dir = o.origin ? sub(at, o.origin) : null,
    along = dir ? Math.hypot(dir[0], dir[1]) : 0;
  const onRay = (p: Vec) => {
    if (!o.origin) return true;
    if (along < 1e-9) return false;
    const v = sub(p, o.origin);
    return (
      Math.abs(v[0] * dir![1] - v[1] * dir![0]) / along < 1e-6 &&
      v[0] * dir![0] + v[1] * dir![1] >= 0
    );
  };
  const made = (kind: Exclude<Kind, "align">, p: Vec, ref: Ref): Snap => ({
    kind,
    p,
    label: LABEL[kind],
    guides: [],
    ref,
  });
  const align = (x: Vec | null, z: Vec | null, from: Vec): Snap | null => {
    let p: Vec = [x ? x[0] : from[0], z ? z[1] : from[1]];
    // Held to a ray, the aligned place is where the ray meets the guide.
    if (o.origin) {
      const axis = x ? 0 : 1,
        source = x ?? z!;
      if (Math.abs(dir![axis]) < 1e-9) return null;
      const t = (source[axis] - o.origin[axis]) / dir![axis];
      if (t < 0) return null;
      p = [o.origin[0] + dir![0] * t, o.origin[1] + dir![1] * t];
      p[axis] = source[axis];
      if (x && z && Math.abs(p[1] - z[1]) > 1e-6) z = null;
    }
    const guides: [Vec, Vec][] = [];
    if (x) guides.push([x, p]);
    if (z) guides.push([z, p]);
    return {
      kind: "align",
      p,
      label: x && z ? "水平垂直對齊" : x ? "垂直對齊" : "水平對齊",
      guides,
      ref: { k: "align", x, z },
    };
  };

  const found: Snap[] = [];
  const offer = (s: Snap | null) => {
    if (s && onRay(s.p) && dist(s.p, at) <= reach) found.push(s);
  };
  const near8: Cubic[] = [];
  let alignX: Vec | null = null,
    alignZ: Vec | null = null;
  for (const path of doc.paths) {
    path.anchors.forEach((a, i) => {
      if (o.moving.has(a.id)) return;
      const end = !path.closed && (i === 0 || i === path.anchors.length - 1);
      offer(made(end ? "end" : "anchor", a.p, { k: "point" }));
      const dx = Math.abs(a.p[0] - at[0]),
        dz = Math.abs(a.p[1] - at[1]);
      if (dx <= reach && (!alignX || dx < Math.abs(alignX[0] - at[0])))
        alignX = a.p;
      if (dz <= reach && (!alignZ || dz < Math.abs(alignZ[1] - at[1])))
        alignZ = a.p;
    });
    for (let seg = 0; seg < segments(path); seg++) {
      const [a, b] = ends(path, seg);
      if (o.moving.has(a.id) || o.moving.has(b.id)) continue;
      const c = controls(a, b);
      if (near(c, at, reach)) near8.push(c);
    }
  }
  const tolerance = 0.25 / o.scale;
  near8.forEach((c, i) => {
    for (const d of near8.slice(i + 1))
      for (const p of intersections(c, d, tolerance))
        offer(made("cross", p, { k: "point" }));
    offer(made("middle", pointAt(c, halfway(c)), { k: "point" }));
    offer(made("path", nearest(c, at, tolerance).p, { k: "path", cubic: c }));
  });
  if (alignX || alignZ) {
    offer(align(alignX, alignZ, at));
    // Held to a ray, each guide is tried on its own as well.
    if (o.origin && alignX && alignZ) {
      offer(align(alignX, null, at));
      offer(align(null, alignZ, at));
    }
  }
  if (o.grid) {
    const p: Vec = [
      Math.round(at[0] / GRID) * GRID,
      Math.round(at[1] / GRID) * GRID,
    ];
    offer(made("grid", p, { k: "point" }));
  }
  let best: Snap | null = null;
  const rank = (s: Snap) => KINDS.indexOf(s.kind);
  for (const s of found)
    if (
      !best ||
      rank(s) < rank(best) ||
      (rank(s) === rank(best) && dist(s.p, at) < dist(best.p, at))
    )
      best = s;

  // What holds is kept until the pointer is well away, unless something that
  // counts for more comes within reach.
  let held: Snap | null = null;
  if (o.held && (o.grid || o.held.kind !== "grid")) {
    const r = o.held.ref;
    held =
      r.k === "path"
        ? { ...o.held, p: nearest(r.cubic, at, tolerance).p }
        : r.k === "align"
          ? align(r.x, r.z, at)
          : o.held;
    if (held && (!onRay(held.p) || dist(held.p, at) > keep)) held = null;
  }
  if (held && (!best || rank(best) >= rank(held))) return held;
  return best;
}
