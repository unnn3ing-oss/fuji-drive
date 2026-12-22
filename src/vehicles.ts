// Exterior bodies for the player car ("high") and traffic ("low"). The four
// cars are original designs in common Japanese size classes. They carry no
// badges or lettering and do not depict any production model.
//
// Coordinates: metres, origin at ground level midway between the axles.
// Front is local -Z, the car's right is +X, Y is up. Wheels touch y = 0, so a
// chassis whose origin rides h above the road should place the group at -h.
//
// Every outer surface is single sided. Seen from inside the cabin the shell,
// roof and window panels are culled, so a cockpit can sit within the group and
// still look out, while the bonnet stays visible.
import * as T from "three/webgpu";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { toCreasedNormals } from "three/addons/utils/BufferGeometryUtils.js";

export type ModelId = "tallwagon" | "hatch" | "offroad" | "crossover";
export type Spec = {
  name: string;
  length: number;
  width: number;
  height: number;
  wheelbase: number;
  track: number;
  wheelRadius: number;
  paint: number;
  roof: number;
};
// Rounded dimensions typical of each class. Width excludes the mirrors.
export const SPECS: Record<ModelId, Spec> = {
  tallwagon: {
    name: "高頂輕旅",
    length: 3.39,
    width: 1.47,
    height: 1.78,
    wheelbase: 2.5,
    track: 1.3,
    wheelRadius: 0.28,
    paint: 0xdfe4e2,
    roof: 0x34393d,
  },
  hatch: {
    name: "掀背小車",
    length: 4,
    width: 1.69,
    height: 1.52,
    wheelbase: 2.55,
    track: 1.48,
    wheelRadius: 0.3,
    paint: 0xe6e8ea,
    roof: 0x24282c,
  },
  offroad: {
    name: "方盒越野",
    length: 3.39,
    width: 1.47,
    height: 1.72,
    wheelbase: 2.3,
    track: 1.27,
    wheelRadius: 0.34,
    paint: 0xd8c99a,
    roof: 0xd8c99a,
  },
  crossover: {
    name: "跨界輕旅",
    length: 3.39,
    width: 1.47,
    height: 1.67,
    wheelbase: 2.45,
    track: 1.29,
    wheelRadius: 0.3,
    paint: 0xc6b68c,
    roof: 0x3f4245,
  },
};
// Distance from the front axle to the front bumper.
const FRONT: Record<ModelId, number> = {
  tallwagon: 0.48,
  hatch: 0.82,
  offroad: 0.52,
  crossover: 0.5,
};

export type Exterior = {
  group: T.Group;
  /** Tail and brake lamps. Set emissive, for example 0x550000 / 0xff1a10. */
  rearLamps: T.MeshPhongMaterial;
  /** Every indicator on one side: front, mirror or wing, and rear. */
  indicatorLeft: T.MeshPhongMaterial;
  indicatorRight: T.MeshPhongMaterial;
  /** Headlamp lenses; null on low models, where they are part of the body. */
  headlamps: T.MeshPhongMaterial | null;
  /** Front left, front right, rear left, rear right. Spin on local X, steer
   * on Y with rotation order YXZ (already set). Empty on low models. */
  wheels: T.Object3D[];
  /** Door mirrors, separate so a cockpit with live mirrors can hide them. */
  mirrors: T.Object3D | null;
};

type P2 = number[]; // [a, b] or [a, b, corner radius]
type V3 = [number, number, number];
type Bucket = { pos: number[]; col: number[] };
type Mat =
  | "paint"
  | "trim"
  | "glass"
  | "metal"
  | "head"
  | "rear"
  | "left"
  | "right"
  | "mirror"
  | "wheel";
type Side = "front" | "rear" | "top" | "right" | "left";
// Indices of the two axes a side is drawn in, then its depth axis
const AXES: Record<Side, V3> = {
  front: [0, 1, 2],
  rear: [0, 1, 2],
  top: [0, 2, 1],
  right: [2, 1, 0],
  left: [2, 1, 0],
};
type PanelOptions = {
  up?: number; // Clearance above the surface
  raise?: number; // Thickness, with side walls
  mirror?: boolean; // Repeat at -x
  cell?: number;
};
type Half = (y: number, z: number) => number;

const BLACK = 0x0b0c0e,
  PLASTIC = 0x26292c,
  WELL = 0x08090a,
  SILVER = 0xb4babe,
  SCREEN = 0x33434a,
  PRIVACY = 0x1c2328,
  CLEAR = 0xe9f1f5,
  RED = 0xa5120f,
  AMBER = 0xe07a12,
  KEI_PLATE = 0xe2b91c,
  WHITE_PLATE = 0xeeeeea;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
function table(rows: P2[], v: number) {
  if (v <= rows[0][0]) return rows[0][1];
  for (let i = 1; i < rows.length; i++)
    if (v <= rows[i][0])
      return lerp(
        rows[i - 1][1],
        rows[i][1],
        (v - rows[i - 1][0]) / (rows[i][0] - rows[i - 1][0]),
      );
  return rows[rows.length - 1][1];
}
// Replace corners that carry a radius by short curves.
function rounded(points: P2[], steps: number, closed = true): P2[] {
  const out: P2[] = [],
    n = points.length;
  points.forEach((p, i) => {
    const r = p[2] ?? 0;
    if (!r || (!closed && (i === 0 || i === n - 1)))
      return void out.push([p[0], p[1]]);
    const toward = (q: P2) => {
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const k = Math.min(r, l * 0.49) / l;
      return [lerp(p[0], q[0], k), lerp(p[1], q[1], k)];
    };
    const a = toward(points[(i + n - 1) % n]),
      b = toward(points[(i + 1) % n]);
    for (let j = 0; j <= steps; j++) {
      const t = j / steps;
      out.push(
        [0, 1].map(
          (k) =>
            (1 - t) * (1 - t) * a[k] + 2 * t * (1 - t) * p[k] + t * t * b[k],
        ),
      );
    }
  });
  return out;
}
const area = (p: P2[]) =>
  p.reduce((s, a, i) => {
    const b = p[(i + 1) % p.length];
    return s + a[0] * b[1] - b[0] * a[1];
  }, 0) / 2;
const clip = (poly: P2[], axis: number, at: number, keep: number) =>
  cut(poly, (p) => (p[axis] - at) * keep);
// Keep the part of a polygon where a linear function is positive.
function cut(poly: P2[], f: (p: P2) => number) {
  const out: P2[] = [];
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length];
    const da = f(a),
      db = f(b);
    if (da >= 0) out.push(a);
    if ((da > 0 && db < 0) || (da < 0 && db > 0))
      out.push([0, 1].map((k) => lerp(a[k], b[k], da / (da - db))));
  });
  return out;
}
function cuts(poly: P2[], axis: number, step: number) {
  const v = poly.map((p) => p[axis]);
  const lo = Math.min(...v),
    hi = Math.max(...v),
    n = Math.max(1, Math.ceil((hi - lo) / step - 0.01));
  return Array.from({ length: n + 1 }, (_, i) => lerp(lo, hi, i / n));
}
// Triangulate a flat outline, split along grid lines so it can be bent.
function tessellate(poly: P2[], us: number[], vs: number[]) {
  const out: P2[][] = [];
  for (let i = 0; i < us.length - 1; i++) {
    const strip = clip(clip(poly, 0, us[i], 1), 0, us[i + 1], -1);
    if (strip.length < 3) continue;
    for (let j = 0; j < vs.length - 1; j++) {
      const cell = clip(clip(strip, 1, vs[j], 1), 1, vs[j + 1], -1);
      const pts = cell
        .filter((p, k) => {
          const q = cell[(k + 1) % cell.length];
          return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6;
        })
        .map((p) => new T.Vector2(p[0], p[1]));
      if (pts.length < 3 || Math.abs(T.ShapeUtils.area(pts)) < 1e-7) continue;
      for (const f of T.ShapeUtils.triangulateShape(pts, []))
        out.push(f.map((k) => [pts[k].x, pts[k].y]));
    }
  }
  return out;
}

type Hull = {
  outline: P2[]; // [z, y, radius], front bottom, over the top, rear bottom
  under?: P2[]; // Rest of the loop from rear to front, with wheel arches
  half: Half;
  // Corner rounding seen from ahead or above: [width, depth] at a point
  edge: (z: number, y: number) => [number, number];
  color: (z: number, y: number) => number;
  rows?: number[]; // Heights at which the flank bends
  columns?: number;
  hubs?: number[]; // Wheel centres along Z
  mat?: Mat;
};
class Builder {
  buckets = new Map<Mat, Bucket>();
  surface: number[] = []; // Triangles that panels are laid on
  hi: boolean;
  paint: number;
  roof: number;
  constructor(hi: boolean, paint: number, roof: number) {
    Object.assign(this, { hi, paint, roof });
  }
  // Winding is chosen so that the face looks towards `out`.
  tri(mat: Mat, a: V3, b: V3, c: V3, out: V3, color: number) {
    const n = [0, 1, 2].map((i) => {
      const j = (i + 1) % 3,
        k = (i + 2) % 3;
      return (b[j] - a[j]) * (c[k] - a[k]) - (b[k] - a[k]) * (c[j] - a[j]);
    });
    if (Math.hypot(...n) < 1e-9) return;
    const back = n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0;
    let bucket = this.buckets.get(mat);
    if (!bucket) this.buckets.set(mat, (bucket = { pos: [], col: [] }));
    const { r, g, b: blue } = new T.Color(color);
    for (const p of back ? [a, c, b] : [a, b, c]) {
      bucket.pos.push(...p);
      bucket.col.push(r, g, blue);
    }
  }
  quad(mat: Mat, a: V3, b: V3, c: V3, d: V3, out: V3, color: number) {
    this.tri(mat, a, b, c, out, color);
    this.tri(mat, a, c, d, out, color);
  }
  add(mat: Mat, geometry: T.BufferGeometry, matrix: T.Matrix4, color: number) {
    const g = (geometry.index ? geometry.toNonIndexed() : geometry).clone();
    const p = g.applyMatrix4(matrix).attributes.position;
    const at = (i: number): V3 => [p.getX(i), p.getY(i), p.getZ(i)];
    for (let i = 0; i < p.count; i += 3) {
      const [a, b, c] = [at(i), at(i + 1), at(i + 2)];
      const u = b.map((v, k) => v - a[k]),
        w = c.map((v, k) => v - a[k]);
      const out: V3 = [
        u[1] * w[2] - u[2] * w[1],
        u[2] * w[0] - u[0] * w[2],
        u[0] * w[1] - u[1] * w[0],
      ];
      this.tri(mat, a, b, c, out, color);
    }
  }
  box(mat: Mat, color: number, size: V3, at: V3, turn?: V3, radius = 0) {
    const g =
      radius && this.hi
        ? new RoundedBoxGeometry(...size, 2, radius)
        : new T.BoxGeometry(...size);
    this.add(mat, g, pose(at, turn), color);
  }
  rod(mat: Mat, color: number, r: number, l: number, at: V3, turn: V3, n = 16) {
    this.add(
      mat,
      new T.CylinderGeometry(r, r, l, this.hi ? n : 6),
      pose(at, turn),
      color,
    );
  }
  // A body lofted from its side profile, with rounded edges to the flanks.
  hull(h: Hull) {
    const { hi } = this,
      mat = h.mat ?? "paint";
    // Traffic cars leave corners tighter than 6 cm sharp.
    const line = rounded(
      hi ? h.outline : h.outline.map(([z, y, r]) => [z, y, r > 0.06 ? r : 0]),
      hi ? 5 : 1,
      !h.under,
    );
    const n = line.length,
      loop = !h.under;
    const turn = Math.sign(area(h.under ? [...line, ...h.under] : line));
    const inward = line.map(([z, y], i) => {
      // Keep the lower edge of the bumpers level round the corner.
      if (h.under && y < 0.45) return [-Math.sign(z), 0];
      const a = line[loop ? (i + n - 1) % n : Math.max(0, i - 1)],
        b = line[loop ? (i + 1) % n : Math.min(n - 1, i + 1)];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return [(-turn * (b[1] - a[1])) / l, (turn * (b[0] - a[0])) / l];
    });
    const angles = (hi ? [0, 18, 36, 54, 72, 90] : [0, 45, 90]).map(
      (a) => (a * Math.PI) / 180,
    );
    const rim: P2[] = [];
    const rings = line.map(([z, y], i) => {
      const [r, d] = h.edge(z, y),
        [nz, ny] = inward[i];
      rim.push([z + nz * d, y + ny * d]);
      const w = h.half(rim[i][1], rim[i][0]);
      const half = angles.map((a): V3 => {
        const s = d * (1 - Math.cos(a));
        return [w - r + r * Math.sin(a), y + ny * s, z + nz * s];
      });
      return [...half.map((p): V3 => [-p[0], p[1], p[2]]).reverse(), ...half];
    });
    const start = this.buckets.get(mat)?.pos.length ?? 0;
    for (let i = 0; i < (loop ? n : n - 1); i++) {
      const j = (i + 1) % n,
        [a, b] = [rings[i], rings[j]];
      const color = h.color(
        (line[i][0] + line[j][0]) / 2,
        (line[i][1] + line[j][1]) / 2,
      );
      for (let k = 0; k < a.length - 1; k++) {
        const out: V3 = [
          a[k][0] * 0.05,
          -inward[i][1] - inward[j][1],
          -inward[i][0] - inward[j][0],
        ];
        this.quad(mat, a[k], b[k], b[k + 1], a[k + 1], out, color);
      }
    }
    const flank = h.under ? [...rim, ...h.under] : rim;
    const ys = flank.map((p) => p[1]);
    const lo = Math.min(...ys),
      hiY = Math.max(...ys);
    const rows = [lo, ...(h.rows ?? []).filter((y) => y > lo && y < hiY), hiY];
    // A cell must not reach across a wheel opening, so split at the hubs too.
    const columns = [...cuts(flank, 0, h.columns ?? 9), ...(h.hubs ?? [])];
    columns.sort((a, b) => a - b);
    for (const f of tessellate(flank, columns, rows)) {
      const y = (f[0][1] + f[1][1] + f[2][1]) / 3,
        z = (f[0][0] + f[1][0] + f[2][0]) / 3;
      for (const s of [-1, 1]) {
        const [a, b, c] = f.map((p): V3 => [
          s * h.half(p[1], p[0]),
          p[1],
          p[0],
        ]);
        this.tri(mat, a, b, c, [s, 0, 0], h.color(z, y));
      }
    }
    for (const v of this.buckets.get(mat).pos.slice(start))
      this.surface.push(v);
  }
  // Outermost point of the hulls at (u, v), looking from one side.
  depth(side: Side, u: number, v: number): number | undefined {
    const [iu, iv, iw] = AXES[side];
    const sign = side === "front" || side === "left" ? -1 : 1;
    let best: number;
    const s = this.surface;
    for (let i = 0; i < s.length; i += 9) {
      const au = s[i + iu] - u,
        av = s[i + iv] - v,
        bu = s[i + 3 + iu] - u,
        bv = s[i + 3 + iv] - v,
        cu = s[i + 6 + iu] - u,
        cv = s[i + 6 + iv] - v;
      const p = bu * cv - bv * cu,
        q = cu * av - cv * au,
        r = au * bv - av * bu,
        sum = p + q + r;
      if (Math.abs(sum) < 1e-10) continue;
      if (Math.min(p / sum, q / sum, r / sum) < -1e-5) continue;
      const w = (p * s[i + iw] + q * s[i + 3 + iw] + r * s[i + 6 + iw]) / sum;
      if (best === undefined || w * sign > best * sign) best = w;
    }
    return best;
  }
  place(side: Side, u: number, v: number, up: number): V3 {
    const flank = side === "left" || side === "right";
    let w = this.depth(side, u, v);
    // Points just past the silhouette take the depth of the nearest edge.
    for (let i = 1; w === undefined && i < 60; i++) {
      const k = i * 0.008,
        x = flank ? u : u * (1 - k),
        step = side === "top" ? 0 : k;
      w = this.depth(side, x, v + step) ?? this.depth(side, x, v - step);
      if (!flank) w ??= this.depth(side, x, v);
    }
    w = (w ?? 0) + (side === "front" || side === "left" ? -up : up);
    return flank ? [w, v, u] : side === "top" ? [u, w, v] : [u, v, w];
  }
  // Coarse bodies have large facets: cut the shape along their edges so that it
  // lies flat on each one.
  drape(
    side: Side,
    mat: Mat,
    color: number,
    poly: P2[],
    m: number,
    up: number,
  ) {
    const [iu, iv, iw] = AXES[side];
    const sign = side === "front" || side === "left" ? -1 : 1;
    const shape = poly.map((p) => [p[0] * m, p[1]]);
    const out: V3 = [0, 0, 0];
    out[iw] = sign;
    const s = this.surface;
    for (let i = 0; i < s.length; i += 9) {
      const t = [0, 3, 6].map((k) => [s[i + k + iu], s[i + k + iv]]);
      const size = area(t) * 2;
      if (Math.abs(size) < 1e-6) continue;
      const w = [0, 3, 6].map((k) => s[i + k + iw]);
      // Depth of the facet's plane at a point, by barycentric weights
      const plane = (p: P2) =>
        t.reduce(
          (sum, _, k) =>
            sum + (w[k] * area([p, t[(k + 1) % 3], t[(k + 2) % 3]]) * 2) / size,
          0,
        );
      let cell = shape;
      for (let k = 0; k < 3 && cell.length > 2; k++) {
        const a = t[k],
          b = t[(k + 1) % 3];
        cell = cut(cell, (p) => area([a, b, p]) * size);
      }
      if (cell.length < 3) continue;
      const pts = cell.map((p) => new T.Vector2(p[0], p[1]));
      for (const f of T.ShapeUtils.triangulateShape(pts, [])) {
        const v = f.map((k) => cell[k]);
        if (Math.abs(area(v)) < 2e-6) continue;
        const mid = [0, 1].map((k) => (v[0][k] + v[1][k] + v[2][k]) / 3);
        const top = this.depth(side, mid[0], mid[1]);
        if (Math.abs(top - plane(mid)) > 0.002) continue;
        const [a, b, c] = v.map((p) => {
          const q: V3 = [0, 0, 0];
          q[iu] = p[0];
          q[iv] = p[1];
          q[iw] = plane(p) + sign * up;
          return q;
        });
        this.tri(mat, a, b, c, out, color);
      }
    }
  }
  // Lay a flat shape on the bodywork. Front and rear shapes use (x, y), the
  // top (x, z) and the flanks (z, y).
  panel(
    side: Side | "sides",
    mat: Mat | ((x: number) => Mat),
    color: number,
    shape: P2[],
    { up = 0.004, raise = 0, mirror, cell }: PanelOptions = {},
  ) {
    const { hi } = this;
    // One coarse mesh has no polygon offset, so its layers sit further apart.
    if (!hi) up = up > 0.0055 ? 0.013 : 0.007;
    const poly = hi
      ? rounded(shape, 5)
      : rounded(
          shape.map(([u, v, r = 0]) => [u, v, r * 0.5]),
          1,
        );
    cell ??= hi ? 0.07 : 0.5;
    const faces = tessellate(poly, cuts(poly, 0, cell), cuts(poly, 1, cell));
    const turn = Math.sign(area(poly));
    const sides: Side[] = side === "sides" ? ["right", "left"] : [side];
    for (const s of sides)
      for (const m of mirror ? [1, -1] : [1]) {
        const out: V3 =
          s === "front"
            ? [0, 0, -1]
            : s === "rear"
              ? [0, 0, 1]
              : s === "top"
                ? [0, 1, 0]
                : [s === "right" ? 1 : -1, 0, 0];
        const name =
          typeof mat === "string" ? mat : mat(out[0] || m * shape[0][0]);
        const put = (p: P2, h: number) => this.place(s, m * p[0], p[1], h);
        if (!hi) {
          this.drape(s, name, color, poly, m, up);
          continue;
        }
        for (const f of faces) {
          const [a, b, c] = f.map((p) => put(p, up + raise));
          this.tri(name, a, b, c, out, color);
        }
        if (!raise) continue;
        poly.forEach((p, i) => {
          const q = poly[(i + 1) % poly.length];
          const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
          if (l < 1e-6) return;
          const eu = (m * turn * (q[1] - p[1])) / l,
            ev = (-turn * (q[0] - p[0])) / l;
          const wall: V3 = out[0]
            ? [0, ev, eu]
            : s === "top"
              ? [eu, 0, ev]
              : [eu, ev, 0];
          const k = Math.max(1, Math.ceil(l / (cell * 1.5)));
          for (let j = 0; j < k; j++) {
            const g = [0, 1].map((n) => lerp(p[n], q[n], j / k)),
              e = [0, 1].map((n) => lerp(p[n], q[n], (j + 1) / k));
            this.quad(
              name,
              put(g, up + raise),
              put(e, up + raise),
              put(e, -0.006),
              put(g, -0.006),
              wall,
              color,
            );
          }
        });
      }
  }
  // Shut line, or any thin strip following the surface.
  line(side: Side | "sides", points: P2[], width = 0.007, color = 0x33363a) {
    const { hi } = this;
    const path = rounded(points, hi ? 4 : 1, false);
    if (!hi) width = 0.014;
    for (let i = 0; i < path.length - 1; i++) {
      const [a, b] = [path[i], path[i + 1]];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const u = ((b[1] - a[1]) / l) * (width / 2),
        v = ((a[0] - b[0]) / l) * (width / 2);
      const shape = [
        [a[0] + u, a[1] + v],
        [b[0] + u, b[1] + v],
        [b[0] - u, b[1] - v],
        [a[0] - u, a[1] - v],
      ];
      this.panel(side, "trim", color, shape, {
        up: 0.002,
        cell: hi ? 0.09 : 2,
      });
    }
  }
  // Dark lining behind a wheel arch, facing the wheel.
  well(opening: P2[], half: Half, depth = 0.27) {
    const cz = (opening[0][0] + opening[opening.length - 1][0]) / 2,
      cy = opening[0][1];
    for (const s of [-1, 1])
      for (let i = 0; i < opening.length - 1; i++) {
        const [a, b] = [opening[i], opening[i + 1]];
        const wa = half(a[1], a[0]),
          wb = half(b[1], b[0]);
        this.quad(
          "trim",
          [s * wa, a[1], a[0]],
          [s * wb, b[1], b[0]],
          [s * (wb - depth), b[1], b[0]],
          [s * (wa - depth), a[1], a[0]],
          [0, cy - (a[1] + b[1]) / 2, cz - (a[0] + b[0]) / 2],
          WELL,
        );
        this.tri(
          "trim",
          [s * (wa - depth), a[1], a[0]],
          [s * (wb - depth), b[1], b[0]],
          [s * (half(cy, cz) - depth), cy, cz],
          [s, 0, 0],
          WELL,
        );
      }
  }
  floor(z0: number, z1: number, y: number, x: number) {
    this.quad(
      "trim",
      [-x, y, z0],
      [x, y, z0],
      [x, y, z1],
      [-x, y, z1],
      [0, -1, 0],
      WELL,
    );
  }
  geometry(mat: Mat) {
    const b = this.buckets.get(mat);
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(b.pos, 3));
    g.setAttribute("color", new T.Float32BufferAttribute(b.col, 3));
    return toCreasedNormals(g, 0.62);
  }
}
const pose = (at: V3, turn: V3 = [0, 0, 0]) =>
  new T.Matrix4().compose(
    new T.Vector3(...at),
    new T.Quaternion().setFromEuler(new T.Euler(...turn)),
    new T.Vector3(1, 1, 1),
  );
const circle = (x: number, y: number, r: number, n = 24): P2[] =>
  Array.from({ length: n }, (_, i) => [
    x + r * Math.cos((i / n) * 2 * Math.PI),
    y + r * Math.sin((i / n) * 2 * Math.PI),
  ]);
const rect = (x0: number, x1: number, y0: number, y1: number, r = 0): P2[] => [
  [x0, y0, r],
  [x1, y0, r],
  [x1, y1, r],
  [x0, y1, r],
];
// Wheel opening from its front foot, over the wheel, to its rear foot.
const arch = (z: number, y: number, r: number, foot: number, n: number) => {
  const a0 = Math.asin((y - foot) / r);
  return Array.from({ length: n + 1 }, (_, i): P2 => {
    const a = lerp(Math.PI + a0, -a0, i / n);
    return [z + r * Math.cos(a), y + r * Math.sin(a)];
  });
};
const flip = (p: P2[]) => p.slice().reverse();
// Indicator material for a lamp at x.
const amber = (x: number): Mat => (x > 0 ? "right" : "left");

function plate(b: Builder, side: Side, color: number, y: number) {
  // Japanese plate size, 330 x 165 mm, left blank.
  const up = b.hi ? 0.022 : 0.03;
  // A plate is flat: it hangs from the surface behind its centre.
  const z = b.place(side, 0, y, up)[2],
    s = side === "front" ? -1 : 1;
  const at = (x: number, v: number): V3 => [x * 0.165, y + v * 0.0825, z];
  if (!b.hi)
    return b.quad(
      "trim",
      at(-1, -1),
      at(1, -1),
      at(1, 1),
      at(-1, 1),
      [0, 0, s],
      color,
    );
  b.box("trim", color, [0.33, 0.165, 0.006], [0, y, z]);
  for (const x of [-0.1, 0.1])
    b.box("trim", 0x777777, [0.016, 0.016, 0.01], [x, y + 0.062, z]);
}
function doorMirrors(b: Builder, at: V3, size: V3, color: number, foot: V3) {
  for (const s of [-1, 1]) {
    const turn: V3 = [0, s * 0.12, 0];
    b.box("mirror", color, size, [s * at[0], at[1], at[2]], turn, 0.03);
    if (!b.hi) continue;
    b.box(
      "mirror",
      PLASTIC,
      [at[0] - foot[0], 0.035, 0.05],
      [(s * (at[0] + foot[0])) / 2, foot[1], foot[2]],
    );
    b.box(
      "mirror",
      0x9fb0b8,
      [size[0] * 0.84, size[1] * 0.76, 0.004],
      [s * at[0], at[1], at[2] + size[2] / 2],
      turn,
    );
    b.box(
      amber(s),
      0xd0c0a4,
      [size[0] * 0.5, 0.012, 0.01],
      [s * (at[0] + 0.02), at[1] - size[1] * 0.2, at[2] - size[2] / 2],
      turn,
    );
  }
}
function wiper(b: Builder, x0: number, x1: number, y0: number, y1: number) {
  if (!b.hi) return;
  const a = new T.Vector3(...b.place("front", x0, y0, 0.02)),
    c = new T.Vector3(...b.place("front", x1, y1, 0.02));
  const m = new T.Matrix4().lookAt(a, c, new T.Vector3(0, 1, 0));
  m.setPosition(a.clone().add(c).multiplyScalar(0.5));
  b.add("trim", new T.BoxGeometry(0.014, 0.016, a.distanceTo(c)), m, BLACK);
}
function handle(b: Builder, z: number, y: number, color: number, l = 0.17) {
  // Painted handles are lost at traffic distance.
  if (!b.hi && color === b.paint) return;
  const shape = rect(z - l / 2, z + l / 2, y - 0.013, y + 0.013, 0.008);
  b.panel("sides", "metal", color, shape, {
    up: 0.006,
    raise: b.hi ? 0.022 : 0,
  });
}

// Tall kei wagon: body-colour pillars, three soft-cornered windows a side,
// upright capsule lamps and a plain nose.
function tallwagon(b: Builder) {
  const { hi, paint, roof } = b;
  const half: Half = (y, z) =>
    table(
      [
        [0.18, 0.71],
        [0.34, 0.735],
        [0.78, 0.735],
        [1.08, 0.724],
        [1.66, 0.658],
        [1.78, 0.64],
      ],
      y,
    ) -
    0.05 * Math.max(0, (-z - 1.15) / 0.59) ** 2 -
    0.03 * Math.max(0, (z - 1.2) / 0.45) ** 2;
  const n = hi ? 20 : 6;
  const front = arch(-1.25, 0.28, 0.35, 0.2, n),
    rear = arch(1.25, 0.28, 0.35, 0.21, n);
  b.hull({
    outline: [
      [-1.68, 0.19],
      [-1.73, 0.25, 0.05],
      [-1.73, 0.5, 0.1],
      [-1.71, 0.82, 0.1],
      [-1.64, 1.03, 0.16],
      [-1.4, 1.12, 0.16],
      [-1.16, 1.165],
      [-0.86, 1.66, 0.1],
      [-0.42, 1.765, 0.25],
      [0, 1.78, 0.2],
      [0.8, 1.775, 0.2],
      [1.42, 1.735, 0.1],
      [1.53, 1.62, 0.08],
      [1.6, 1.15, 0.2],
      [1.62, 0.72],
      [1.66, 0.66, 0.03],
      [1.66, 0.36, 0.08],
      [1.61, 0.24],
    ],
    hubs: [-1.25, 1.25],
    under: [...flip(rear), ...flip(front)],
    half,
    edge: (z, y) =>
      z < -1.55
        ? [0.34, 0.11]
        : z < -1.1
          ? [0.24, 0.06]
          : z < -0.8
            ? [0.15, 0.05]
            : y > 1.7
              ? [0.22, 0.07]
              : [0.16, 0.07],
    color: (z, y) => (y > 1.69 ? roof : paint),
    rows: hi
      ? [0.34, 0.55, 0.78, 0.93, 1.08, 1.3, 1.5, 1.66, 1.69]
      : [0.34, 0.78, 1.08, 1.69],
    columns: hi ? 0.28 : 1.75,
  });
  b.well(front, half);
  b.well(rear, half);
  b.floor(-1.65, 1.6, 0.21, 0.66);

  const cell = hi ? 0.09 : 0.7;
  const windows: [P2[], number][] = [
    [
      [
        [-0.98, 1.17, 0.03],
        [-0.78, 1.17, 0.03],
        [-0.68, 1.5, 0.05],
        [-0.79, 1.5, 0.05],
      ],
      SCREEN,
    ],
    [
      [
        [-0.66, 1.17, 0.07],
        [0.02, 1.17, 0.07],
        [0.02, 1.63, 0.08],
        [-0.5, 1.63, 0.08],
      ],
      SCREEN,
    ],
    [rect(0.24, 0.92, 1.17, 1.63, 0.08), PRIVACY],
    [rect(1.1, 1.4, 1.28, 1.6, 0.08), PRIVACY],
  ];
  for (const [shape, tint] of windows)
    b.panel("sides", "glass", tint, shape, { up: 0.005, cell });
  b.panel(
    "front",
    "glass",
    SCREEN,
    [
      [-0.63, 1.19, 0.09],
      [0.63, 1.19, 0.09],
      [0.565, 1.63, 0.1],
      [-0.565, 1.63, 0.1],
    ],
    { cell },
  );
  wiper(b, 0.42, -0.15, 1.2, 1.225);
  wiper(b, -0.06, -0.5, 1.2, 1.225);

  // Nose: one thin slot, a low rounded intake and upright capsule lamps.
  b.panel("front", "trim", BLACK, rect(-0.36, 0.36, 0.8, 0.832, 0.015), {
    up: 0.005,
  });
  b.panel("front", "trim", BLACK, rect(-0.44, 0.44, 0.27, 0.44, 0.07), {
    up: 0.005,
  });
  if (hi) {
    for (const y of [0.31, 0.355, 0.4])
      b.panel(
        "front",
        "metal",
        0x33373a,
        rect(-0.4, 0.4, y - 0.004, y + 0.004),
        { up: 0.009 },
      );
    b.line(
      "front",
      [
        [-0.55, 0.985],
        [0.55, 0.985],
      ],
      0.005,
    );
  }
  b.panel("front", "trim", 0x30353a, rect(0.49, 0.62, 0.65, 0.95, 0.06), {
    up: 0.004,
    mirror: true,
  });
  b.panel("front", "head", CLEAR, rect(0.51, 0.6, 0.79, 0.93, 0.045), {
    up: 0.009,
    mirror: true,
  });
  b.panel("front", amber, 0xd8b184, rect(0.51, 0.6, 0.67, 0.76, 0.04), {
    up: 0.009,
    mirror: true,
  });
  plate(b, "front", KEI_PLATE, 0.56);

  b.line("sides", [
    [-0.98, 1.1],
    [-0.8, 0.9, 0.2],
    [-0.8, 0.27, 0.06],
    [0.78, 0.27, 0.12],
    [0.92, 0.65, 0.2],
    [1.01, 0.8, 0.05],
    [1.01, 1.66],
  ]);
  b.line("sides", [
    [0.13, 1.67],
    [0.13, 0.27],
  ]);
  b.panel(
    "sides",
    "trim",
    0x5b6266,
    [
      [-0.86, 0.23],
      [0.86, 0.24],
      [0.86, 0.3],
      [-0.86, 0.29],
    ],
    { up: 0.005, cell: hi ? 0.2 : 2 },
  );
  if (hi) {
    b.line(
      "sides",
      [
        [1.02, 0.95],
        [1.52, 0.95],
      ],
      0.012,
      0x8b9293,
    );
    b.line(
      "sides",
      [
        [-0.72, 0.6, 0.05],
        [0.05, 0.6],
      ],
      0.005,
      0xa3a9a8,
    );
    b.line(
      "sides",
      [
        [0.2, 0.6],
        [0.85, 0.6],
      ],
      0.005,
      0xa3a9a8,
    );
    b.line(
      "left",
      [...rounded(rect(1.2, 1.36, 0.99, 1.14, 0.03), 4), [1.2, 1.02]],
      0.005,
      0x7b8386,
    );
  }
  handle(b, -0.02, 1.03, 0x4a4f53, 0.18);
  handle(b, 0.29, 1.03, 0x4a4f53, 0.18);

  // Tail: soft-cornered window and low horizontal lamps.
  b.panel(
    "rear",
    "glass",
    PRIVACY,
    [
      [-0.54, 1.18, 0.1],
      [0.54, 1.18, 0.1],
      [0.5, 1.58, 0.1],
      [-0.5, 1.58, 0.1],
    ],
    { cell },
  );
  b.panel("rear", "trim", 0x24282b, rect(0.36, 0.67, 0.75, 0.9, 0.05), {
    up: 0.004,
    mirror: true,
  });
  b.panel("rear", "rear", RED, rect(0.51, 0.655, 0.765, 0.885, 0.04), {
    up: 0.009,
    mirror: true,
  });
  b.panel("rear", amber, 0xcf9a68, rect(0.375, 0.495, 0.765, 0.885, 0.04), {
    up: 0.009,
    mirror: true,
  });
  b.panel("rear", "rear", RED, rect(-0.12, 0.12, 1.635, 1.655), { up: 0.006 });
  b.panel("rear", "trim", 0x5b6266, rect(-0.56, 0.56, 0.27, 0.38, 0.04), {
    up: 0.005,
  });
  if (hi) {
    b.line("rear", [
      [-0.6, 1.1],
      [-0.6, 0.62, 0.06],
      [0.6, 0.62, 0.06],
      [0.6, 1.1],
    ]);
    b.panel("rear", "paint", paint, rect(-0.2, 0.2, 0.98, 1.02, 0.02), {
      up: 0.002,
      raise: 0.02,
    });
    b.box("trim", BLACK, [0.4, 0.018, 0.02], [-0.1, 1.205, 1.612]);
    b.rod("trim", BLACK, 0.004, 0.16, [0.3, 1.83, 1.15], [0.6, 0, 0], 6);
    for (const x of [0.16, 0.42])
      b.panel("top", "paint", roof, rect(x - 0.05, x + 0.05, -0.3, 1.2, 0.03), {
        up: 0,
        raise: 0.007,
        mirror: true,
        cell: 0.2,
      });
  }
  plate(b, "rear", KEI_PLATE, 0.76);
  doorMirrors(
    b,
    [0.82, 1.2, -0.72],
    [0.17, 0.2, 0.12],
    paint,
    [0.7, 1.15, -0.72],
  );
}

// Compact hatchback: contrasting roof, block lamps low in a closed nose and a
// single light bar across the tail.
function hatch(b: Builder) {
  const { hi, paint, roof } = b;
  const half: Half = (y, z) =>
    table(
      [
        [0.2, 0.8],
        [0.34, 0.83],
        [0.66, 0.845],
        [0.86, 0.83],
        [1.02, 0.79],
        [1.42, 0.62],
        [1.52, 0.57],
      ],
      y,
    ) -
    0.17 * Math.max(0, (-z - 1.0) / 1.1) ** 2.2 -
    0.12 * Math.max(0, (z - 0.9) / 1.05) ** 2;
  const n = hi ? 20 : 6;
  const front = arch(-1.275, 0.3, 0.365, 0.21, n),
    rear = arch(1.275, 0.3, 0.365, 0.23, n);
  b.hull({
    outline: [
      [-2.0, 0.19],
      [-2.08, 0.24, 0.04],
      [-2.095, 0.5, 0.1],
      [-2.07, 0.76, 0.1],
      [-1.97, 0.86, 0.12],
      [-1.6, 0.965, 0.25],
      [-1.02, 1.035],
      [-0.6, 1.29, 0.1],
      [-0.2, 1.46, 0.2],
      [0.15, 1.513, 0.2],
      [0.5, 1.52, 0.25],
      [1.1, 1.485, 0.25],
      [1.45, 1.42, 0.06],
      [1.72, 1.06, 0.08],
      [1.82, 0.93, 0.08],
      [1.85, 0.66, 0.05],
      [1.905, 0.6, 0.04],
      [1.905, 0.4, 0.1],
      [1.85, 0.26],
    ],
    hubs: [-1.275, 1.275],
    under: [...flip(rear), [0.85, 0.2], [-0.85, 0.19], ...flip(front)],
    half,
    edge: (z, y) =>
      z < -1.8
        ? [0.45, 0.2]
        : z < -1.0
          ? [0.3, 0.06]
          : z < -0.2
            ? [0.16, 0.06]
            : y > 1.41
              ? [0.2, 0.05]
              : y > 0.9
                ? [0.24, 0.1]
                : [0.3, 0.14],
    color: (z, y) => (y > (z > 1.2 ? 1.41 : 1.445) ? roof : paint),
    rows: hi
      ? [0.34, 0.5, 0.66, 0.86, 1.02, 1.22, 1.42, 1.445]
      : [0.66, 1.02, 1.445],
    columns: hi ? 0.2 : 2,
  });
  b.well(front, half);
  b.well(rear, half);
  b.floor(-1.95, 1.84, 0.215, 0.74);

  // The roof colour runs down the A-pillar; the tail pillar stays body colour.
  const cell = hi ? 0.08 : 0.5;
  b.panel(
    "sides",
    "trim",
    roof,
    [
      [-0.92, 1.03],
      [0.2, 1.03],
      [0.98, 1.05],
      [1.1, 1.1, 0.05],
      [1.1, 1.445],
      [0.5, 1.462, 0.2],
      [0.05, 1.45, 0.2],
      [-0.33, 1.375, 0.1],
    ],
    { up: 0.003, cell },
  );
  const glass = (shape: P2[], tint: number) =>
    b.panel("sides", "glass", tint, shape, { up: 0.007, cell });
  glass(
    [
      [-0.76, 1.05],
      [0.2, 1.05],
      [0.2, 1.43],
      [0.02, 1.415, 0.1],
      [-0.3, 1.34, 0.1],
    ],
    SCREEN,
  );
  glass(
    [
      [0.3, 1.05],
      [0.94, 1.068, 0.03],
      [1.05, 1.13, 0.05],
      [1.05, 1.405, 0.04],
      [0.5, 1.432, 0.1],
      [0.3, 1.432],
    ],
    PRIVACY,
  );
  b.panel(
    "front",
    "glass",
    SCREEN,
    [
      [-0.68, 1.055, 0.05],
      [0.68, 1.055, 0.05],
      [0.53, 1.425, 0.06],
      [-0.53, 1.425, 0.06],
    ],
    { cell },
  );
  wiper(b, 0.5, -0.1, 1.065, 1.09);
  wiper(b, -0.1, -0.55, 1.065, 1.09);

  // Closed nose; separate block lamps; finned lower intake.
  b.panel("front", "trim", 0x1a1d20, rect(0.4, 0.71, 0.61, 0.745, 0.025), {
    up: 0.005,
    mirror: true,
    cell: hi ? 0.05 : 0.2,
  });
  b.panel("front", "head", CLEAR, rect(0.415, 0.59, 0.632, 0.723, 0.012), {
    up: 0.01,
    mirror: true,
    cell: hi ? 0.05 : 0.2,
  });
  b.panel("front", amber, 0xd8b184, rect(0.605, 0.69, 0.632, 0.723, 0.012), {
    up: 0.01,
    mirror: true,
    cell: hi ? 0.05 : 0.2,
  });
  b.panel(
    "front",
    "trim",
    BLACK,
    [
      [-0.6, 0.25, 0.04],
      [0.6, 0.25, 0.04],
      [0.48, 0.52, 0.05],
      [-0.48, 0.52, 0.05],
    ],
    { up: 0.005 },
  );
  if (hi) {
    for (let i = -5; i <= 5; i++)
      b.panel(
        "front",
        "metal",
        0x3a3f43,
        rect(i * 0.082 - 0.006, i * 0.082 + 0.006, 0.27, 0.5),
        { up: 0.009 },
      );
    b.line(
      "top",
      [
        [-0.55, -1.08],
        [-0.62, -1.5, 0.2],
        [-0.5, -1.93],
        [0.5, -1.93],
        [0.62, -1.5, 0.2],
        [0.55, -1.08],
      ],
      0.005,
      0x6d7073,
    );
    b.line(
      "sides",
      [
        [-0.72, 0.52],
        [0.2, 0.55, 0.3],
        [0.85, 0.62],
      ],
      0.006,
      0xa2a6a9,
    );
    b.line(
      "left",
      [...rounded(rect(1.36, 1.51, 0.84, 0.97, 0.03), 4), [1.36, 0.87]],
      0.005,
      0x85898c,
    );
  }
  plate(b, "front", WHITE_PLATE, 0.38);

  b.line("sides", [
    [-0.72, 1.02],
    [-0.78, 0.8, 0.1],
    [-0.78, 0.36, 0.06],
    [-0.72, 0.3],
    [0.78, 0.31, 0.1],
    [0.86, 0.5],
    [0.98, 0.72, 0.2],
    [1.13, 0.88, 0.05],
    [1.14, 1.42],
  ]);
  b.line("sides", [
    [0.25, 1.03],
    [0.25, 0.305],
  ]);
  b.panel(
    "sides",
    "trim",
    PLASTIC,
    [
      [-0.86, 0.2],
      [0.86, 0.21],
      [0.86, 0.26],
      [-0.86, 0.25],
    ],
    { up: 0.006, cell: hi ? 0.2 : 2 },
  );
  handle(b, 0.11, 0.93, paint, 0.2);
  handle(b, 0.98, 0.95, paint, 0.2);

  b.panel(
    "rear",
    "glass",
    PRIVACY,
    [
      [-0.58, 1.085, 0.05],
      [0.58, 1.085, 0.05],
      [0.5, 1.385, 0.05],
      [-0.5, 1.385, 0.05],
    ],
    { cell },
  );
  b.panel("rear", "trim", 0x1a1d20, rect(-0.7, 0.7, 0.835, 0.925, 0.02), {
    up: 0.005,
    cell: hi ? 0.05 : 0.25,
  });
  b.panel("rear", "rear", RED, rect(-0.54, 0.54, 0.88, 0.912), {
    up: 0.01,
    cell: hi ? 0.07 : 0.4,
  });
  b.panel("rear", "rear", RED, rect(0.55, 0.69, 0.85, 0.912, 0.01), {
    up: 0.01,
    mirror: true,
    cell: hi ? 0.05 : 0.2,
  });
  b.panel("rear", amber, 0xcf9a68, rect(0.4, 0.54, 0.848, 0.872), {
    up: 0.01,
    mirror: true,
    cell: hi ? 0.05 : 9,
  });
  b.panel("rear", "trim", PLASTIC, rect(-0.6, 0.6, 0.28, 0.42, 0.04), {
    up: 0.005,
  });
  plate(b, "rear", WHITE_PLATE, 0.73);
  if (hi) {
    b.line("rear", [
      [-0.62, 1.06],
      [-0.6, 0.62, 0.05],
      [0.6, 0.62, 0.05],
      [0.62, 1.06],
    ]);
    b.box("trim", BLACK, [0.34, 0.016, 0.02], [0, 1.1, 1.735]);
    b.rod("trim", BLACK, 0.004, 0.15, [0, 1.535, 1.18], [0.9, 0, 0], 6);
  }
  // Roof lip, too small to matter on traffic cars
  if (hi)
    b.hull({
      outline: [
        [1.25, 1.44],
        [1.4, 1.445],
        [1.51, 1.41, 0.02],
        [1.5, 1.375],
        [1.42, 1.35],
      ],
      half: () => 0.53,
      edge: () => [0.14, 0.03],
      color: () => roof,
    });
  b.panel("rear", "rear", RED, rect(-0.12, 0.12, 1.383, 1.398), { up: 0.006 });
  doorMirrors(
    b,
    [0.93, 1.08, -0.56],
    [0.2, 0.13, 0.12],
    roof,
    [0.78, 1.04, -0.55],
  );
}

// Dark wheel-arch trim of constant width, standing off the body.
function cladding(
  b: Builder,
  opening: P2[],
  z: number,
  y: number,
  w: number,
  half: Half,
) {
  const grow = (p: P2, by: number) => {
    const k = 1 + by / Math.hypot(p[0] - z, p[1] - y);
    return [z + (p[0] - z) * k, y + (p[1] - y) * k];
  };
  const outer = opening.map((p) => grow(p, w));
  outer[0][1] = outer[outer.length - 1][1] = opening[0][1];
  for (let i = 0; i < opening.length - 1; i++) {
    const [p, q] = [opening[i], opening[i + 1]];
    b.panel("sides", "trim", PLASTIC, [p, q, outer[i + 1], outer[i]], {
      up: 0.012,
      cell: 9,
    });
    // Inner lip, hiding the edge of the painted panel.
    if (b.hi)
      for (const s of [-1, 1]) {
        const at = (v: P2, by: number, x: number): V3 => {
          const [gz, gy] = grow(v, by);
          return [s * (half(v[1], v[0]) + x), gy, gz];
        };
        b.quad(
          "trim",
          at(p, 0, 0.012),
          at(q, 0, 0.012),
          at(q, -0.012, -0.03),
          at(p, -0.012, -0.03),
          [s, y - p[1], z - p[0]],
          PLASTIC,
        );
      }
  }
}

// Small off-roader: short overhangs, horizontal-bar grille, stacked square
// lamps, column tail lamps and a flat ribbed tailgate without a spare wheel.
function offroad(b: Builder) {
  const { hi, paint, roof } = b;
  const half: Half = (y, z) =>
    table(
      [
        [0.3, 0.69],
        [0.6, 0.715],
        [1.1, 0.712],
        [1.18, 0.7],
        [1.62, 0.645],
        [1.72, 0.625],
      ],
      y,
    ) -
    0.02 * Math.max(0, (-z - 0.7) / 0.9);
  const n = hi ? 18 : 6;
  const front = arch(-1.15, 0.35, 0.43, 0.38, n),
    rear = arch(1.15, 0.35, 0.43, 0.38, n);
  b.hull({
    outline: [
      [-1.6, 0.42],
      [-1.62, 0.62],
      [-1.61, 0.98, 0.05],
      [-1.55, 1.05, 0.06],
      [-1.0, 1.12, 0.2],
      [-0.66, 1.15],
      [-0.4, 1.6, 0.06],
      [-0.2, 1.69, 0.12],
      [0.4, 1.72, 0.3],
      [1.1, 1.71, 0.3],
      [1.52, 1.65, 0.1],
      [1.6, 1.42, 0.1],
      [1.655, 0.9],
      [1.66, 0.45],
    ],
    hubs: [-1.15, 1.15],
    under: [...flip(rear), [0.72, 0.36], [-0.72, 0.36], ...flip(front)],
    half,
    edge: (z, y) =>
      z < -1.5
        ? [0.14, 0.06]
        : z < -0.6
          ? [0.12, 0.045]
          : z < -0.3
            ? [0.08, 0.035]
            : [0.12, 0.055],
    color: (z, y) => (y > 1.66 ? roof : paint),
    rows: hi ? [0.6, 0.85, 1.1, 1.18, 1.4, 1.62] : [1.1, 1.62],
    columns: hi ? 0.28 : 1.7,
  });
  b.well(front, half, 0.3);
  b.well(rear, half, 0.3);
  b.floor(-1.55, 1.6, 0.4, 0.62);
  cladding(b, front, -1.15, 0.35, 0.06, half);
  cladding(b, rear, 1.15, 0.35, 0.06, half);

  const cell = hi ? 0.1 : 0.7;
  // Matt panel on the bonnet and grey rubbing strip along the flank.
  b.panel(
    "top",
    "trim",
    0x3a3f40,
    [
      [-0.4, -1.42, 0.05],
      [0.4, -1.42, 0.05],
      [0.48, -0.76, 0.05],
      [-0.48, -0.76, 0.05],
    ],
    { up: 0.005, cell: hi ? 0.1 : 0.4 },
  );
  b.panel("sides", "trim", 0x44494b, rect(-0.66, 0.64, 0.53, 0.66, 0.02), {
    up: 0.004,
    raise: hi ? 0.012 : 0,
    cell: hi ? 0.2 : 2,
  });
  const glass = (shape: P2[], tint: number) =>
    b.panel("sides", "glass", tint, shape, { up: 0.005, cell });
  glass(
    [
      [-0.45, 1.12, 0.04],
      [0.42, 1.12, 0.04],
      [0.42, 1.56, 0.05],
      [-0.2, 1.56, 0.06],
    ],
    SCREEN,
  );
  // The rear window leans forward, leaving a broad body-colour tail pillar.
  glass(
    [
      [0.62, 1.12, 0.04],
      [1.08, 1.12, 0.05],
      [1.26, 1.56, 0.06],
      [0.62, 1.56, 0.04],
    ],
    PRIVACY,
  );
  b.panel(
    "front",
    "glass",
    SCREEN,
    [
      [-0.63, 1.18, 0.06],
      [0.63, 1.18, 0.06],
      [0.59, 1.56, 0.06],
      [-0.59, 1.56, 0.06],
    ],
    { cell },
  );
  wiper(b, 0.45, -0.1, 1.19, 1.22);
  wiper(b, -0.08, -0.52, 1.19, 1.22);

  b.line(
    "sides",
    [
      [-0.36, 1.6],
      [-0.57, 1.18, 0.05],
      [-0.58, 0.48, 0.05],
      [-0.53, 0.42],
      [0.44, 0.42, 0.06],
      [0.52, 0.5],
      [0.52, 1.62],
    ],
    0.008,
    0x4a452f,
  );
  if (hi) {
    b.line(
      "sides",
      [
        [-1.5, 0.99, 0.05],
        [-0.68, 1.02],
        [-0.66, 1.12],
      ],
      0.007,
      0x6d6444,
    );
    b.line(
      "sides",
      [
        [0.6, 1.03],
        [1.6, 1.03],
      ],
      0.007,
      0xa39665,
    );
    b.line(
      "right",
      [...circle(1.42, 0.92, 0.075, 20), [1.495, 0.92]],
      0.005,
      0x8a7d52,
    );
  }
  handle(b, 0.34, 0.99, PLASTIC, 0.17);

  // Body-colour front with a short barred grille.
  b.panel("front", "trim", BLACK, rect(-0.36, 0.36, 0.76, 0.93, 0.035), {
    up: 0.005,
  });
  for (const y of hi ? [0.795, 0.845, 0.895] : [0.845])
    b.panel("front", "metal", paint, rect(-0.34, 0.34, y - 0.011, y + 0.011), {
      up: 0.008,
      raise: hi ? 0.01 : 0,
      cell: hi ? 0.07 : 9,
    });
  for (const [y0, y1] of [
    [0.85, 0.95],
    [0.735, 0.835],
  ]) {
    if (hi)
      b.panel("front", "trim", 0x2a2e31, rect(0.43, 0.63, y0, y1, 0.02), {
        up: 0.004,
        raise: 0.012,
        mirror: true,
      });
    b.panel(
      "front",
      "head",
      CLEAR,
      rect(0.442, 0.618, y0 + 0.012, y1 - 0.012, 0.014),
      { up: 0.02, mirror: true, cell: hi ? 0.07 : 9 },
    );
  }
  b.panel("front", amber, AMBER, rect(0.45, 0.61, 0.69, 0.718, 0.008), {
    up: 0.006,
    mirror: true,
    cell: hi ? 0.07 : 9,
  });

  // Straight beam bumpers in mid grey.
  const GREY = 0x4b5053;
  b.hull({
    outline: [
      [-1.55, 0.4],
      [-1.66, 0.4, 0.03],
      [-1.67, 0.44, 0.02],
      [-1.67, 0.61, 0.03],
      [-1.55, 0.62],
    ],
    half: () => 0.72,
    edge: (z) => (z < -1.6 ? [0.12, 0.05] : [0.02, 0.01]),
    color: () => GREY,
    mat: "trim",
  });
  b.panel("front", "trim", BLACK, rect(0.24, 0.6, 0.47, 0.55, 0.03), {
    up: 0.004,
    mirror: true,
    cell: hi ? 0.07 : 9,
  });
  if (hi)
    b.panel("front", "head", CLEAR, rect(0.48, 0.57, 0.485, 0.535, 0.02), {
      up: 0.008,
      mirror: true,
    });
  plate(b, "front", KEI_PLATE, 0.505);
  b.hull({
    outline: [
      [1.6, 0.4],
      [1.6, 0.6],
      [1.71, 0.59, 0.02],
      [1.72, 0.55, 0.02],
      [1.71, 0.4, 0.02],
    ],
    half: () => 0.72,
    edge: (z) => (z > 1.65 ? [0.1, 0.04] : [0.02, 0.01]),
    color: () => GREY,
    mat: "trim",
  });

  // Tail lamps run up the pillars beside a ribbed tailgate.
  b.panel("rear", "rear", RED, rect(0.585, 0.665, 0.86, 1.08, 0.015), {
    up: 0.006,
    mirror: true,
  });
  b.panel("rear", amber, 0xd98a3a, rect(0.585, 0.665, 0.76, 0.85, 0.015), {
    up: 0.006,
    mirror: true,
  });
  b.panel("rear", "metal", CLEAR, rect(0.585, 0.665, 0.67, 0.75, 0.015), {
    up: 0.006,
    mirror: true,
  });
  b.panel(
    "rear",
    "glass",
    PRIVACY,
    [
      [-0.5, 1.16, 0.05],
      [0.5, 1.16, 0.05],
      [0.47, 1.52, 0.05],
      [-0.47, 1.52, 0.05],
    ],
    { cell },
  );
  b.panel("rear", "rear", RED, rect(-0.1, 0.1, 1.56, 1.582), { up: 0.006 });
  if (hi) {
    b.line(
      "rear",
      [
        [-0.55, 0.64],
        [-0.54, 1.545],
        [0.54, 1.545],
        [0.55, 0.64],
      ],
      0.008,
      0x4a452f,
    );
    for (const x of [-0.4, -0.2, 0, 0.2, 0.4])
      b.panel(
        "rear",
        "paint",
        paint,
        rect(x - 0.06, x + 0.06, 0.9, 1.07, 0.02),
        { up: 0, raise: 0.012 },
      );
    b.panel("rear", "metal", PLASTIC, rect(-0.1, 0.1, 0.835, 0.865, 0.01), {
      up: 0.004,
      raise: 0.02,
    });
    b.rod("trim", BLACK, 0.005, 0.2, [0.5, 1.24, -0.62], [-0.35, 0, 0], 6);
  }
  plate(b, "rear", KEI_PLATE, 0.73);
  // Low roof bars across the car, frame and axles below the sills.
  for (const z of hi ? [0.05, 0.95] : []) {
    b.box("trim", PLASTIC, [1.12, 0.025, 0.05], [0, 1.745, z], undefined, 0.01);
    for (const x of [-0.5, 0.5])
      b.box("trim", PLASTIC, [0.06, 0.05, 0.07], [x, 1.715, z]);
  }
  for (const s of [-1, 1])
    b.box("trim", WELL, [0.09, 0.1, 2.9], [s * 0.42, 0.37, 0]);
  if (hi)
    for (const z of [-1.15, 1.15])
      b.box("trim", WELL, [1.1, 0.08, 0.08], [0, 0.34, z]);
  doorMirrors(
    b,
    [0.83, 1.19, -0.44],
    [0.17, 0.17, 0.1],
    GREY,
    [0.68, 1.13, -0.42],
  );
}

// Kei crossover: slanted lamps either side of a body-colour nose,
// glass tapering to the tail and a contrasting roof with low rails.
function crossover(b: Builder) {
  const { hi, paint, roof } = b;
  const half: Half = (y, z) =>
    table(
      [
        [0.22, 0.7],
        [0.42, 0.728],
        [0.8, 0.728],
        [1.02, 0.71],
        [1.52, 0.635],
        [1.63, 0.615],
      ],
      y,
    ) -
    0.06 * Math.max(0, (-z - 1.1) / 0.62) ** 2 -
    0.05 * Math.max(0, (z - 1.1) / 0.55) ** 2;
  const n = hi ? 20 : 6;
  const front = arch(-1.225, 0.3, 0.37, 0.25, n),
    rear = arch(1.225, 0.3, 0.37, 0.25, n);
  b.hull({
    outline: [
      [-1.64, 0.25],
      [-1.715, 0.36, 0.05],
      [-1.725, 0.6, 0.1],
      [-1.69, 0.86, 0.12],
      [-1.58, 0.97, 0.12],
      [-1.3, 1.02, 0.2],
      [-0.96, 1.06],
      [-0.58, 1.5, 0.1],
      [-0.2, 1.605, 0.25],
      [0.3, 1.63, 0.25],
      [1.0, 1.605, 0.25],
      [1.4, 1.545, 0.08],
      [1.56, 1.12, 0.12],
      [1.6, 0.8],
      [1.65, 0.7, 0.05],
      [1.665, 0.45, 0.1],
      [1.59, 0.27],
    ],
    hubs: [-1.225, 1.225],
    under: [...flip(rear), ...flip(front)],
    half,
    edge: (z, y) =>
      z < -1.55
        ? [0.36, 0.13]
        : z < -0.9
          ? [0.24, 0.06]
          : z < -0.5
            ? [0.14, 0.05]
            : y > 1.53
              ? [0.2, 0.06]
              : [0.2, 0.09],
    color: (z, y) => (y > 1.535 ? roof : paint),
    rows: hi
      ? [0.42, 0.6, 0.8, 0.91, 1.02, 1.27, 1.52, 1.535]
      : [0.8, 1.02, 1.535],
    columns: hi ? 0.25 : 9,
  });
  b.well(front, half);
  b.well(rear, half);
  b.floor(-1.6, 1.58, 0.255, 0.66);
  cladding(b, front, -1.225, 0.3, 0.045, half);
  cladding(b, rear, 1.225, 0.3, 0.045, half);
  b.panel(
    "sides",
    "trim",
    PLASTIC,
    [
      [-0.83, 0.26],
      [0.83, 0.26],
      [0.79, 0.4],
      [-0.79, 0.36],
    ],
    { up: 0.006, cell: hi ? 0.2 : 2 },
  );

  const cell = hi ? 0.09 : 0.6;
  // Glass narrows to a point behind the rear door.
  b.panel(
    "sides",
    "trim",
    BLACK,
    [
      [-0.87, 1.06],
      [0.86, 1.09],
      [1.34, 1.34, 0.05],
      [1.2, 1.49, 0.06],
      [0.2, 1.545],
      [-0.48, 1.53, 0.05],
    ],
    { up: 0.003, cell },
  );
  const glass = (shape: P2[], tint: number) =>
    b.panel("sides", "glass", tint, shape, { up: 0.007, cell });
  glass(
    [
      [-0.7, 1.085, 0.03],
      [0.06, 1.095],
      [0.06, 1.515],
      [-0.41, 1.5, 0.06],
    ],
    SCREEN,
  );
  glass(
    [
      [0.16, 1.1],
      [0.82, 1.112, 0.03],
      [0.9, 1.16],
      [0.9, 1.48],
      [0.16, 1.515],
    ],
    PRIVACY,
  );
  if (hi)
    glass(
      [
        [0.97, 1.195],
        [1.28, 1.345, 0.04],
        [1.17, 1.46, 0.05],
        [0.97, 1.475],
      ],
      PRIVACY,
    );
  b.panel(
    "front",
    "glass",
    SCREEN,
    [
      [-0.63, 1.085, 0.06],
      [0.63, 1.085, 0.06],
      [0.57, 1.48, 0.08],
      [-0.57, 1.48, 0.08],
    ],
    { cell },
  );
  wiper(b, 0.44, -0.12, 1.095, 1.12);
  wiper(b, -0.08, -0.52, 1.095, 1.12);

  const lamp = (
    mat: Mat | typeof amber,
    color: number,
    x: number[],
    up: number,
  ) =>
    b.panel(
      "front",
      mat,
      color,
      [
        [x[0], 0.69 + up, 0.02],
        [x[1], 0.715 + up, 0.02],
        [x[1], 0.845 - up, 0.02],
        [x[2], 0.82 - up, 0.02],
      ],
      { up, mirror: true, cell: hi ? 0.05 : 0.2 },
    );
  lamp("trim", 0x1f2326, [0.35, 0.655, 0.41], 0.005);
  lamp("head", CLEAR, [0.375, 0.53, 0.42], 0.01);
  lamp(amber, 0xd8b184, [0.545, 0.64, 0.545], 0.01);
  // Three short vents replace a full-width grille.
  for (const x of [-0.17, 0, 0.17])
    b.panel(
      "front",
      "trim",
      BLACK,
      [
        [x - 0.07, 0.755, 0.01],
        [x + 0.07, 0.755, 0.01],
        [x + 0.07, 0.785, 0.01],
        [x - 0.07, 0.785, 0.01],
      ],
      { up: 0.005, cell: hi ? 0.07 : 9 },
    );
  b.panel(
    "front",
    "trim",
    PLASTIC,
    [
      [-0.56, 0.3, 0.03],
      [0.56, 0.3, 0.03],
      [0.6, 0.42],
      [0.46, 0.6, 0.05],
      [-0.46, 0.6, 0.05],
      [-0.6, 0.42],
    ],
    { up: 0.005 },
  );
  if (hi)
    b.panel("front", "trim", BLACK, rect(-0.4, 0.4, 0.33, 0.4, 0.03), {
      up: 0.009,
    });
  if (hi) {
    b.panel("front", "head", CLEAR, rect(0.46, 0.55, 0.39, 0.415, 0.01), {
      up: 0.01,
      mirror: true,
    });
    b.line(
      "sides",
      [
        [-0.72, 0.74, 0.1],
        [0.1, 0.7, 0.4],
        [1.0, 0.84, 0.2],
        [1.5, 0.88],
      ],
      0.006,
      0x93865f,
    );
    b.line(
      "front",
      [
        [-0.6, 0.95],
        [0.6, 0.95],
      ],
      0.005,
      0x5b5338,
    );
    b.line(
      "left",
      [...rounded(rect(1.24, 1.38, 0.93, 1.05, 0.03), 4), [1.24, 0.96]],
      0.005,
      0x7f7350,
    );
  }
  plate(b, "front", KEI_PLATE, 0.5);

  b.line(
    "sides",
    [
      [-0.78, 1.05],
      [-0.8, 0.9, 0.05],
      [-0.8, 0.44, 0.05],
      [0.76, 0.44, 0.1],
      [0.86, 0.7, 0.1],
      [0.94, 0.8, 0.05],
      [0.935, 1.13],
    ],
    0.007,
    0x4a4430,
  );
  b.line(
    "sides",
    [
      [0.11, 1.07],
      [0.11, 0.44],
    ],
    0.007,
    0x4a4430,
  );
  handle(b, -0.03, 0.97, paint, 0.19);
  handle(b, 0.79, 0.99, paint, 0.19);

  // Tail: square lamps low on the corners, linked by a dark band.
  b.panel(
    "rear",
    "glass",
    PRIVACY,
    [
      [-0.55, 1.1, 0.06],
      [0.55, 1.1, 0.06],
      [0.49, 1.45, 0.07],
      [-0.49, 1.45, 0.07],
    ],
    { cell },
  );
  b.panel("rear", "trim", 0x1f2326, rect(-0.64, 0.64, 0.86, 0.985, 0.02), {
    up: 0.005,
    cell: hi ? 0.07 : 0.25,
  });
  b.panel("rear", "rear", RED, rect(0.5, 0.62, 0.875, 0.97, 0.012), {
    up: 0.01,
    mirror: true,
    cell: hi ? 0.05 : 9,
  });
  b.panel("rear", amber, 0xcf9a68, rect(0.39, 0.485, 0.875, 0.97, 0.012), {
    up: 0.01,
    mirror: true,
    cell: hi ? 0.05 : 9,
  });
  b.panel("rear", "rear", RED, rect(-0.12, 0.12, 1.485, 1.505), { up: 0.006 });
  b.panel(
    "rear",
    "trim",
    PLASTIC,
    [
      [-0.57, 0.32],
      [0.57, 0.32],
      [0.57, 0.48, 0.03],
      [0.4, 0.56, 0.04],
      [-0.4, 0.56, 0.04],
      [-0.57, 0.48, 0.03],
    ],
    { up: 0.005 },
  );
  plate(b, "rear", KEI_PLATE, 0.755);
  for (const s of [-1, 1]) {
    if (!hi) continue;
    b.box(
      "trim",
      PLASTIC,
      [0.03, 0.025, 1.3],
      [s * 0.53, 1.655, 0.45],
      undefined,
      0.01,
    );
    for (const z of [-0.17, 0.45, 1.06])
      b.box("trim", PLASTIC, [0.03, 0.06, 0.09], [s * 0.53, 1.622, z]);
  }
  if (hi) {
    b.line(
      "rear",
      [
        [-0.6, 1.06],
        [-0.58, 0.63, 0.05],
        [0.58, 0.63, 0.05],
        [0.6, 1.06],
      ],
      0.007,
      0x4a4430,
    );
    b.box("trim", BLACK, [0.34, 0.016, 0.02], [-0.08, 1.12, 1.575]);
    b.rod("trim", BLACK, 0.004, 0.16, [0, 1.65, 1.15], [0.8, 0, 0], 6);
  }
  doorMirrors(
    b,
    [0.81, 1.13, -0.58],
    [0.18, 0.15, 0.12],
    roof,
    [0.68, 1.08, -0.57],
  );
}
const MODELS = { tallwagon, hatch, offroad, crossover };

// Spokes as [angle, tip angle, hub half width, rim half width] per repeat.
const WHEELS: Record<
  ModelId,
  {
    rim: number;
    half: number;
    arms: number;
    spokes: number[][];
    face: number;
    spoke: number;
    lip: number;
  }
> = {
  // Eight plain flat spokes
  tallwagon: {
    rim: 0.19,
    half: 0.0825,
    arms: 8,
    spokes: [[0, 0, 0.012, 0.02]],
    face: 0x202326,
    spoke: SILVER,
    lip: SILVER,
  },
  // Turbine: seven swept blades
  hatch: {
    rim: 0.205,
    half: 0.0925,
    arms: 7,
    spokes: [[0, 0.42, 0.014, 0.024]],
    face: 0x1a1c1f,
    spoke: 0x969da2,
    lip: 0x7e858a,
  },
  // Pressed steel look: six broad webs
  offroad: {
    rim: 0.21,
    half: 0.09,
    arms: 6,
    spokes: [[0, 0, 0.026, 0.056]],
    face: 0x101113,
    spoke: 0x5a6064,
    lip: 0x6c7276,
  },
  // Six arms that fork before the rim
  crossover: {
    rim: 0.2,
    half: 0.0825,
    arms: 6,
    spokes: [
      [-0.05, -0.2, 0.011, 0.011],
      [0.05, 0.2, 0.011, 0.011],
    ],
    face: 0x141619,
    spoke: 0x83898d,
    lip: 0x4a4f53,
  },
};
// Wheel centred on its hub, outer face towards +X.
function wheelInto(b: Builder, id: ModelId, mat: Mat, matrix: T.Matrix4) {
  const { hi } = b,
    R = SPECS[id].wheelRadius,
    { rim, half, arms, spokes, face, spoke, lip } = WHEELS[id];
  const profile = hi
    ? [
        [rim, -half],
        [R - 0.025, -half],
        [R, -half + 0.025],
        [R, half - 0.025],
        [R - 0.012, half - 0.008],
        [R - 0.035, half],
        [rim, half - 0.004],
        [rim - 0.012, half - 0.015],
        [rim - 0.02, half - 0.06],
      ]
    : [
        [R, -half],
        [R, half - 0.02],
        [rim, half],
      ];
  b.add(
    mat,
    new T.LatheGeometry(
      profile.map(([r, y]) => new T.Vector2(r, y)),
      hi ? 36 : 10,
    ),
    matrix.clone().multiply(new T.Matrix4().makeRotationZ(-Math.PI / 2)),
    0x17181a,
  );
  const point = (r: number, a: number, x: number): V3 => {
    const p = new T.Vector3(x, r * Math.cos(a), r * Math.sin(a));
    return p.applyMatrix4(matrix).toArray() as V3;
  };
  const out = new T.Vector3(1, 0, 0).transformDirection(matrix).toArray() as V3;
  if (!hi) {
    const back = out.map((v) => -v) as V3;
    for (let i = 0; i < 10; i++) {
      // In step with the lathe's corners
      const [a, c] = [i, i + 1].map((k) => (k / 5 + 0.5) * Math.PI);
      const color = i % 2 ? face : spoke;
      b.tri(
        mat,
        point(0, 0, half),
        point(rim, a, half),
        point(rim, c, half),
        out,
        color,
      );
      b.tri(
        mat,
        point(0, 0, -half),
        point(R, a, -half),
        point(R, c, -half),
        back,
        WELL,
      );
    }
    return;
  }
  const deep = half - 0.05;
  const disc = (r0: number, r1: number, x: number, color: number, k = 36) => {
    for (let i = 0; i < k; i++) {
      const [a, c] = [i, i + 1].map((j) => (j / k) * 2 * Math.PI);
      b.quad(
        mat,
        point(r0, a, x),
        point(r1, a, x),
        point(r1, c, x),
        point(r0, c, x),
        out,
        color,
      );
    }
  };
  disc(0, rim, deep, face);
  disc(rim - 0.012, rim + 0.002, half - 0.006, lip);
  const r0 = 0.045,
    r1 = rim - 0.01;
  for (let i = 0; i < arms; i++)
    for (const [from, to, w0, w1] of spokes) {
      const a = (i / arms) * 2 * Math.PI + from,
        c = (i / arms) * 2 * Math.PI + to;
      const corner = (x0: number, x1: number) => [
        point(r0, a - w0 / r0, x0),
        point(r1, c - w1 / r1, x1),
        point(r1, c + w1 / r1, x1),
        point(r0, a + w0 / r0, x0),
      ];
      const p = corner(half - 0.012, half - 0.008),
        low = corner(deep, deep);
      b.quad(mat, p[0], p[1], p[2], p[3], out, spoke);
      const mid = point((r0 + r1) / 2, (a + c) / 2, deep);
      for (const [j, k] of [
        [0, 1],
        [2, 3],
      ]) {
        const o = mid.map((v, m) => (p[j][m] + p[k][m]) / 2 - v) as V3;
        b.quad(mat, p[j], p[k], low[k], low[j], o, face);
      }
    }
  disc(0, 0.055, half - 0.007, spoke, 20);
  disc(0, 0.028, half - 0.004, 0x25282b, 16);
}

const phong = (shininess: number, specular: number, bias = 0) =>
  new T.MeshPhongMaterial({
    vertexColors: true,
    shininess,
    specular,
    polygonOffset: bias !== 0,
    polygonOffsetFactor: bias,
    polygonOffsetUnits: bias,
  });
const SHARED: Partial<Record<Mat, T.MeshPhongMaterial>> = {
  paint: phong(90, 0x555555),
  trim: phong(12, 0x141414, -1),
  glass: phong(140, 0x9aa8b0, -1),
  metal: phong(60, 0x888888, -2),
  mirror: phong(60, 0x444444),
  wheel: phong(30, 0x333333),
};
const lens = () => phong(80, 0x777777, -3);

const hubs = (id: ModelId): P2[] =>
  [0, 1, 2, 3].map((i) => [
    (i % 2 ? 1 : -1) * (SPECS[id].track / 2),
    (i < 2 ? -1 : 1) * (SPECS[id].wheelbase / 2),
  ]);
const cache = new Map<string, [Mat, T.BufferGeometry][]>();
function parts(id: ModelId, hi: boolean, paint: number) {
  const key = `${id}/${hi}/${paint}`;
  let list = cache.get(key);
  if (list) return list;
  const spec = SPECS[id];
  const b = new Builder(
    hi,
    paint,
    spec.roof === spec.paint ? paint : spec.roof,
  );
  MODELS[id](b);
  if (hi) wheelInto(b, id, "wheel", new T.Matrix4());
  else {
    for (const [x, z] of hubs(id)) {
      const m = pose([x, spec.wheelRadius, z], [0, x < 0 ? Math.PI : 0, 0]);
      wheelInto(b, id, "trim", m);
    }
    // Traffic cars: one body mesh plus three lamp meshes.
    const body: Bucket = { pos: [], col: [] };
    for (const [mat, from] of [...b.buckets]) {
      if (mat === "rear" || mat === "left" || mat === "right") continue;
      for (const v of from.pos) body.pos.push(v);
      for (const v of from.col) body.col.push(v);
      b.buckets.delete(mat);
    }
    b.buckets.set("paint", body);
  }
  list = [...b.buckets.keys()].map((mat) => [mat, b.geometry(mat)]);
  cache.set(key, list);
  return list;
}

/** Front and rear ends along Z, for colliders and following distances. */
export function extent(id: ModelId) {
  const front = -SPECS[id].wheelbase / 2 - FRONT[id];
  return { front, rear: front + SPECS[id].length };
}
/**
 * Build one car. Geometry and body materials are shared between calls with the
 * same model, detail and paint; lamp materials belong to the instance, so brake
 * lamps and indicators can differ from car to car.
 */
export function buildExterior(
  id: ModelId,
  {
    detail = "high",
    paint = SPECS[id].paint,
  }: { detail?: "high" | "low"; paint?: number } = {},
): Exterior {
  const hi = detail === "high",
    group = new T.Group();
  group.name = SPECS[id].name;
  const rearLamps = lens(),
    indicatorLeft = lens(),
    indicatorRight = lens(),
    headlamps = hi ? lens() : null;
  const materials = {
    ...SHARED,
    rear: rearLamps,
    left: indicatorLeft,
    right: indicatorRight,
    head: headlamps,
  };
  const wheels: T.Object3D[] = [];
  let mirrors: T.Object3D | null = null;
  for (const [mat, geometry] of parts(id, hi, paint)) {
    if (mat === "wheel") {
      hubs(id).forEach(([x, z], i) => {
        const hub = new T.Group(),
          mesh = new T.Mesh(geometry, SHARED.wheel);
        hub.name = ["wheel FL", "wheel FR", "wheel RL", "wheel RR"][i];
        hub.rotation.order = "YXZ";
        hub.position.set(x, SPECS[id].wheelRadius, z);
        if (x < 0) mesh.rotation.y = Math.PI;
        hub.add(mesh);
        group.add(hub);
        wheels.push(hub);
      });
      continue;
    }
    const mesh = new T.Mesh(geometry, materials[mat]);
    mesh.name = mat;
    if (mat === "mirror") mirrors = mesh;
    group.add(mesh);
  }
  return {
    group,
    rearLamps,
    indicatorLeft,
    indicatorRight,
    headlamps,
    wheels,
    mirrors,
  };
}
