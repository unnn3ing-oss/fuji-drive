// Snapping: what a point being placed or moved is drawn to. No DOM.
import {
  controls,
  dist,
  halfway,
  intersections,
  near,
  nearest,
  pointAt,
  segmentDistance,
  sub,
  unit,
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
  "parallel",
  "square",
  "extension",
  "equal",
  "tangent",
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
  parallel: "平行",
  square: "垂直於線段",
  extension: "延伸",
  equal: "等距",
  tangent: "切線",
};
type Guided = "parallel" | "square" | "extension" | "equal" | "tangent";

type Ref =
  | { k: "point" }
  | { k: "path"; cubic: Cubic }
  | { k: "align"; x: Vec | null; z: Vec | null }
  /** A line from `a` along `u`, taken no nearer `a` than `least`. */
  | {
      k: "line";
      kind: Guided;
      a: Vec;
      u: Vec;
      least: number;
      show: [Vec, Vec][];
    }
  | { k: "circle"; a: Vec; r: number; show: [Vec, Vec][] };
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
  /** Offer the parallel, perpendicular, extension, equal and tangent lines. */
  guides?: boolean;
  /** Points a new or moved segment runs from, and whether it will be
   * straight. */
  from?: { p: Vec; straight: boolean }[];
};
/** Straight runs near the pointer, or near the point drawn from, also serve
 * as references: how many, and how far off in CSS px. */
/** Extensions and tangents from points not being drawn from are offered only
 * this near them, in CSS px: further off they are more noise than help. */
const SOURCE_REACH = 400;
const NEARBY = 3,
  NEARBY_REACH = 200;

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
  const made = (
    kind: Exclude<Kind, "align" | Guided>,
    p: Vec,
    ref: Ref,
  ): Snap => ({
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

  /** The place on a guiding line or circle nearest the pointer, or where the
   * ray meets it. */
  const guided = (
    ref: Extract<Ref, { k: "line" | "circle" }>,
  ): Snap | null => {
    let p: Vec;
    if (ref.k === "line") {
      const { a, u } = ref;
      let t: number;
      if (!o.origin) t = (at[0] - a[0]) * u[0] + (at[1] - a[1]) * u[1];
      else {
        if (along < 1e-9) return null;
        const turn = u[0] * dir![1] - u[1] * dir![0];
        if (Math.abs(turn) < 1e-9 * along) return null;
        t =
          ((o.origin[0] - a[0]) * dir![1] - (o.origin[1] - a[1]) * dir![0]) /
          turn;
      }
      if (t < ref.least) return null;
      p = [a[0] + u[0] * t, a[1] + u[1] * t];
    } else {
      const { a, r } = ref;
      if (!o.origin) {
        const out = unit(sub(at, a));
        if (!out) return null;
        p = [a[0] + out[0] * r, a[1] + out[1] * r];
      } else {
        const v = unit(dir!);
        if (!v) return null;
        const w = sub(o.origin, a),
          b = w[0] * v[0] + w[1] * v[1],
          q = b * b - (w[0] * w[0] + w[1] * w[1] - r * r);
        if (q < 0) return null;
        const t = [-b - Math.sqrt(q), -b + Math.sqrt(q)]
          .filter((x) => x >= 0)
          .sort((x, y) => Math.abs(x - along) - Math.abs(y - along))[0];
        if (t === undefined) return null;
        p = [o.origin[0] + v[0] * t, o.origin[1] + v[1] * t];
      }
    }
    const kind: Guided = ref.k === "line" ? ref.kind : "equal";
    return {
      kind,
      p,
      label: `${LABEL[kind]} ${dist(p, ref.a).toFixed(2)} m`,
      guides: [[ref.a, p], ...ref.show],
      ref,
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
  if (o.guides) {
    const runs: { a: Vec; b: Vec; u: Vec; off: number }[] = [];
    const line = (
      kind: Guided,
      a: Vec,
      u: Vec,
      least: number,
      show: [Vec, Vec][] = [],
    ) => offer(guided({ k: "line", kind, a, u, least, show }));
    for (const path of doc.paths)
      for (let seg = 0; seg < segments(path); seg++) {
        const [a, b] = ends(path, seg);
        if (o.moving.has(a.id) || o.moving.has(b.id)) continue;
        const straight = !a.out && !b.in,
          c = controls(a, b);
        const u = straight ? unit(sub(b.p, a.p)) : null;
        if (u)
          runs.push({
            a: a.p,
            b: b.p,
            u,
            // Near the pointer, or near a point being drawn from.
            off: Math.min(
              ...[at, ...(o.from ?? []).map((f) => f.p)].map((q) =>
                segmentDistance(q, a.p, b.p),
              ),
            ),
          });
        // Past an open end, or past a point being drawn from, the line goes
        // on the way it was going. Nearer than the hold lasts it says nothing.
        for (const [p, mode, open, way] of [
          [
            a.p,
            a.mode,
            !path.closed && seg === 0,
            unit(sub(c[0], c[1])) ?? unit(sub(c[0], c[2])),
          ],
          [
            b.p,
            b.mode,
            !path.closed && seg === segments(path) - 1,
            unit(sub(c[3], c[2])) ?? unit(sub(c[3], c[1])),
          ],
        ] as const) {
          const drawn = o.from?.some((f) => dist(f.p, p) < 1e-9);
          // An automatic point being drawn from is about to turn, unless it
          // is an end and the new point lies the way it is already heading.
          if (
            way &&
            (open || drawn) &&
            !(drawn && mode === "auto" && !open) &&
            (drawn || dist(p, at) <= SOURCE_REACH / o.scale)
          )
            line(straight ? "extension" : "tangent", p, way, keep);
        }
      }
    runs.sort((a, b) => a.off - b.off);
    for (const f of o.from ?? []) {
      const touching = runs.filter(
        (r) => dist(r.a, f.p) < 1e-9 || dist(r.b, f.p) < 1e-9,
      );
      for (const r of touching)
        offer(
          guided({
            k: "circle",
            a: f.p,
            r: dist(r.a, r.b),
            show: [[r.a, r.b]],
          }),
        );
      if (!f.straight) continue;
      const near3 = runs
        .filter((r) => r.off <= NEARBY_REACH / o.scale)
        .slice(0, NEARBY);
      for (const r of new Set([...touching, ...near3])) {
        const show: [Vec, Vec][] = [[r.a, r.b]],
          across: Vec = [-r.u[1], r.u[0]];
        for (const way of [1, -1]) {
          // Along a run that touches the point is its extension, not a
          // parallel to it.
          if (!touching.includes(r))
            line(
              "parallel",
              f.p,
              [r.u[0] * way, r.u[1] * way],
              keep,
              show,
            );
          line(
            "square",
            f.p,
            [across[0] * way, across[1] * way],
            keep,
            show,
          );
        }
      }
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
  /** A line drawn from a point holds only while that point is still it. */
  const stale = (r: Ref) =>
    (r.k === "circle" || r.k === "line") &&
    !(r.k === "line" && (r.kind === "extension" || r.kind === "tangent")) &&
    !o.from?.some(
      (f) => dist(f.p, r.a) < 1e-9 && (r.k === "circle" || f.straight),
    );
  if (
    o.held &&
    !stale(o.held.ref) &&
    (o.grid || o.held.kind !== "grid") &&
    (o.guides || (o.held.ref.k !== "line" && o.held.ref.k !== "circle"))
  ) {
    const r = o.held.ref;
    held =
      r.k === "line" || r.k === "circle"
        ? guided(r)
        : r.k === "path"
        ? { ...o.held, p: nearest(r.cubic, at, tolerance).p }
        : r.k === "align"
          ? align(r.x, r.z, at)
          : o.held;
    if (held && (!onRay(held.p) || dist(held.p, at) > keep)) held = null;
  }
  if (held && (!best || rank(best) >= rank(held))) return held;
  return best;
}
