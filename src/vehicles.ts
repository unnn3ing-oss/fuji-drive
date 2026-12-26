// Exterior bodies for the player car ("high") and traffic ("low"). The four
// cars follow photographs of their classes in body shape, glass and lamps, and
// carry no badges or lettering. Wheels and grille patterns are our own.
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
// Published dimensions; width excludes the mirrors. Track is the mean of front
// and rear, wheel radius the unloaded radius of the tyre size beside it.
export const SPECS: Record<ModelId, Spec> = {
  tallwagon: {
    name: "高頂輕旅",
    length: 3.395,
    width: 1.475,
    height: 1.79,
    wheelbase: 2.52,
    track: 1.295,
    wheelRadius: 0.281, // 165/55R15
    paint: 0xdde6e8,
    roof: 0x0f1113,
  },
  hatch: {
    name: "掀背小車",
    length: 4.08,
    width: 1.695,
    height: 1.54,
    wheelbase: 2.53,
    track: 1.48,
    wheelRadius: 0.3015, // 185/60R15, assumed
    paint: 0xe6e8ea,
    roof: 0xe6e8ea,
  },
  offroad: {
    name: "方盒越野",
    length: 3.395,
    width: 1.475,
    height: 1.725,
    wheelbase: 2.25,
    track: 1.27,
    wheelRadius: 0.343, // 175/80R16
    paint: 0xdccb92,
    roof: 0x15181a,
  },
  crossover: {
    name: "跨界輕旅",
    length: 3.395,
    width: 1.475,
    height: 1.68,
    wheelbase: 2.46,
    track: 1.29, // Not found in a published source
    wheelRadius: 0.2895, // 165/60R15
    paint: 0xd3c48e,
    roof: 0xd3c48e,
  },
};
// Distance from the front axle to the front bumper, measured on side views.
const FRONT: Record<ModelId, number> = {
  tallwagon: 0.481,
  hatch: 0.865,
  offroad: 0.524,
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
  /** Only the lamp surfaces are wanted: draw those a low model leaves out. */
  lampsOnly = false;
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
  // Lay a shape round a corner of the body, on both sides of the car. Points
  // are (angle, y) about a vertical axis through pivot (x, z); see round().
  wrap(
    mat: Mat | ((x: number) => Mat),
    color: number,
    [px, pz]: P2,
    shape: P2[],
    up: number,
  ) {
    const { hi } = this;
    const poly = hi ? rounded(shape, 5) : shape.map((p) => [p[0], p[1]]);
    const put = ([angle, y]: P2, s: number): V3 => {
      const dx = Math.sin(angle),
        dz = Math.cos(angle) * Math.sign(pz);
      const d = this.reach(px, y, pz, dx, dz) + up;
      return [s * (px + dx * d), y, pz + dz * d];
    };
    if (!hi) {
      // Seen square to the corner the shape is flat enough to drape exactly.
      const yaw = Math.PI / 4,
        [c, q] = [Math.cos(yaw), Math.sin(yaw)];
      const turned = new Builder(false, 0, 0);
      const s = this.surface,
        d = Math.sign(pz);
      for (let i = 0; i < s.length; i += 3)
        turned.surface.push(
          s[i] * c - s[i + 2] * d * q,
          s[i + 1],
          -(s[i] * q + s[i + 2] * d * c),
        );
      const flat = poly.map((p) => {
        const [x, y, z] = put(p, 1);
        return [x * c - z * d * q, y];
      });
      turned.drape(
        "front",
        "paint",
        color,
        flat,
        1,
        up > 0.0065 ? 0.016 : 0.009,
      );
      const { pos } = turned.buckets.get("paint");
      const at = (i: number, m: number): V3 => {
        const [u, y, w] = [pos[i], pos[i + 1], -pos[i + 2]];
        return [m * (u * c + w * q), y, d * (w * c - u * q)];
      };
      for (let i = 0; i < pos.length; i += 9)
        for (const m of [1, -1])
          this.tri(
            typeof mat === "string" ? mat : mat(m),
            at(i, m),
            at(i + 3, m),
            at(i + 6, m),
            [m, 0, d],
            color,
          );
      return;
    }
    const us = cuts(poly, 0, 0.07),
      vs = cuts(poly, 1, 0.045);
    for (const f of tessellate(poly, us, vs)) {
      const angle = (f[0][0] + f[1][0] + f[2][0]) / 3;
      for (const s of [1, -1]) {
        const [a, b, c] = f.map((p) => put(p, s));
        const out: V3 = [
          s * Math.sin(angle),
          0,
          Math.cos(angle) * Math.sign(pz),
        ];
        this.tri(typeof mat === "string" ? mat : mat(s), a, b, c, out, color);
      }
    }
  }
  // Distance from a point inside the body to its skin, level in (dx, dz).
  reach(px: number, y: number, pz: number, dx: number, dz: number) {
    const s = this.surface;
    let best = 0;
    for (let i = 0; i < s.length; i += 9) {
      // Across the ray and up, relative to the ray's origin
      const [a, b, c] = [0, 3, 6].map((k) => [
        (s[i + k] - px) * dz - (s[i + k + 2] - pz) * dx,
        s[i + k + 1] - y,
      ]);
      const p = b[0] * c[1] - b[1] * c[0],
        q = c[0] * a[1] - c[1] * a[0],
        r = a[0] * b[1] - a[1] * b[0],
        sum = p + q + r;
      if (Math.abs(sum) < 1e-10) continue;
      if (Math.min(p / sum, q / sum, r / sum) < -1e-5) continue;
      const along = (k: number) =>
        (s[i + k] - px) * dx + (s[i + k + 2] - pz) * dz;
      best = Math.max(best, (p * along(0) + q * along(3) + r * along(6)) / sum);
    }
    return best;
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

function plate(b: Builder, side: Side, color: number, y: number, x = 0) {
  // Japanese plate size, 330 x 165 mm, left blank.
  const up = b.hi ? 0.022 : 0.03;
  // A plate is flat: it hangs from the surface behind its centre.
  const z = b.place(side, x, y, up)[2],
    s = side === "front" ? -1 : 1;
  const at = (u: number, v: number): V3 => [x + u * 0.165, y + v * 0.0825, z];
  if (!b.hi) {
    const [p, q, r, t] = [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)];
    return b.quad("trim", p, q, r, t, [0, 0, s], color);
  }
  b.box("trim", color, [0.33, 0.165, 0.006], [x, y, z]);
  for (const u of [-0.1, 0.1])
    b.box("trim", 0x777777, [0.016, 0.016, 0.01], [x + u, y + 0.062, z]);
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

// Angle of a point round a corner pivot, 0 straight ahead (or astern) and
// growing towards the flank.
const round = (pivot: P2) => (x: number, z: number) =>
  Math.atan2(x - pivot[0], (z - pivot[1]) * Math.sign(pivot[1]));

// Tall kei wagon: near-vertical body, blacked-out cabin sides under a black
// roof, wide lamps joined by a light bar and full-height tail lamps.
function tallwagon(b: Builder) {
  const { hi, paint, roof } = b;
  const half: Half = (y, z) =>
    table(
      [
        [0.18, 0.712],
        [0.34, 0.7375],
        [0.72, 0.7375],
        [1.06, 0.729],
        [1.19, 0.716],
        [1.65, 0.662],
        [1.79, 0.642],
      ],
      y,
    ) -
    0.05 * Math.max(0, (-z - 1.15) / 0.59) ** 2 -
    0.03 * Math.max(0, (z - 1.2) / 0.45) ** 2;
  const n = hi ? 20 : 6;
  const front = arch(-1.26, 0.281, 0.352, 0.2, n),
    rear = arch(1.26, 0.281, 0.352, 0.21, n);
  b.hull({
    outline: [
      [-1.69, 0.19],
      [-1.735, 0.24, 0.04],
      [-1.741, 0.46],
      [-1.728, 0.74],
      [-1.722, 0.98],
      [-1.69, 1.085, 0.09],
      [-1.52, 1.128, 0.1],
      [-1.225, 1.168],
      [-0.925, 1.685, 0.09],
      [-0.52, 1.772, 0.25],
      [-0.1, 1.79, hi ? 0.2 : 0],
      [0.7, 1.788, hi ? 0.2 : 0],
      [1.4, 1.755, 0.08],
      [1.505, 1.67, 0.05],
      [1.575, 1.3, 0.1],
      [1.598, 0.82],
      [1.648, 0.77, 0.03],
      [1.654, 0.4, 0.06],
      [1.62, 0.25],
    ],
    hubs: [-1.26, 1.26],
    under: [...flip(rear), ...flip(front)],
    half,
    edge: (z, y) =>
      z < -1.6 && y < 1.1
        ? [0.3, 0.085]
        : z < -1.2
          ? [0.22, 0.05]
          : z < -0.9
            ? [0.14, 0.045]
            : y > 1.72
              ? [0.2, 0.06]
              : [0.12, 0.05],
    color: (z, y) => (y > 1.655 || (y > 1.175 && z < -0.3) ? roof : paint),
    rows: hi
      ? [0.34, 0.55, 0.72, 0.9, 1.06, 1.19, 1.42, 1.655]
      : [0.72, 1.19, 1.655],
    columns: hi ? 0.28 : 9,
  });
  b.well(front, half);
  b.well(rear, half);
  b.floor(-1.65, 1.6, 0.21, 0.66);

  const cell = hi ? 0.09 : 0.6;
  // The painted tail pillar sweeps up behind the black cabin side.
  b.panel(
    "sides",
    "paint",
    roof,
    [
      [-1.18, 1.172],
      [0.99, 1.218],
      [1.2, 1.22, 0.05],
      [1.335, 1.37, hi ? 0.14 : 0],
      [1.33, 1.62, 0.04],
      [1.3, 1.7],
      [-0.85, 1.7],
      [-0.93, 1.66],
    ],
    { up: 0.003, cell },
  );
  const glass = (shape: P2[], tint: number) =>
    b.panel("sides", "glass", tint, shape, { up: 0.007, cell });
  glass(
    [
      [-1.13, 1.185],
      [-0.77, 1.187],
      [-0.6, 1.645],
      [-0.83, 1.645],
    ],
    SCREEN,
  );
  glass(
    [
      [-0.7, 1.192],
      [-0.515, 1.685],
      [0.09, 1.685],
      [0.057, 1.2],
    ],
    SCREEN,
  );
  glass(
    [
      [0.275, 1.205],
      [0.29, 1.69],
      [0.86, 1.69],
      [0.86, 1.215],
    ],
    PRIVACY,
  );
  glass(
    [
      [1.03, 1.228],
      [1.02, 1.69],
      [1.24, 1.68, 0.05],
      [1.315, 1.54, 0.06],
      [1.315, 1.36, 0.06],
      [1.21, 1.235, 0.03],
    ],
    PRIVACY,
  );
  if (hi)
    b.line(
      "sides",
      [
        [-0.75, 1.19],
        [-0.565, 1.69],
      ],
      0.055,
      roof,
    );
  b.panel(
    "front",
    "glass",
    SCREEN,
    [
      [-0.665, 1.19, 0.03],
      [0.665, 1.19, 0.03],
      [0.605, 1.635, 0.03],
      [-0.605, 1.635, 0.03],
    ],
    { cell },
  );
  wiper(b, 0.42, -0.2, 1.2, 1.215);
  wiper(b, -0.06, -0.52, 1.2, 1.215);

  // Lamps wrap round the corners and meet in a light bar.
  const pivot = [0.45, -1.45],
    at = round(pivot);
  const inner = at(0.476, -1.72),
    back = at(0.71, -1.43);
  const lamp = (
    mat: Mat | typeof amber,
    color: number,
    shape: P2[],
    up: number,
  ) => b.wrap(mat, color, pivot, shape, up);
  lamp(
    "trim",
    0x1b1e21,
    [
      [inner, 0.79],
      [back - 0.22, 0.797, 0.02],
      [back, 0.86, 0.04],
      [back, 1.0],
      [inner, 0.985],
    ],
    0.004,
  );
  if (hi || b.lampsOnly)
    lamp(
      "head",
      CLEAR,
      [
        [inner + 0.03, 0.915],
        [back - 0.05, 0.925],
        [back - 0.05, 0.952],
        [inner + 0.03, 0.948],
      ],
      0.009,
    );
  lamp(
    amber,
    0xdfe6e8,
    [
      [inner + 0.35, 0.956],
      [back - 0.05, 0.958],
      [back - 0.05, 0.988],
      [inner + 0.5, 0.982],
    ],
    0.009,
  );
  lamp(
    "metal",
    0x6d767c,
    [
      [inner + 0.06, 0.803],
      [back - 0.26, 0.808],
      [back - 0.05, 0.86],
      [back - 0.05, 0.905],
      [inner + 0.06, 0.9],
    ],
    0.007,
  );
  if (hi || b.lampsOnly)
    for (const [x, w] of [
      [0.52, 0.05],
      [0.595, 0.05],
    ])
      for (const y of [0.828, 0.868])
        b.panel(
          "front",
          "head",
          CLEAR,
          rect(x, x + w, y - 0.012, y + 0.012, 0.004),
          { up: 0.012, mirror: true },
        );
  b.panel("front", "metal", 0x8d9296, rect(-0.472, 0.472, 0.905, 0.968), {
    up: 0.005,
    cell: hi ? 0.07 : 9,
  });
  b.panel("front", "head", 0xffffff, rect(-0.465, 0.465, 0.918, 0.95), {
    up: 0.01,
    cell: hi ? 0.07 : 9,
  });
  // Metal-coloured face frame around plain dark openings.
  const frame: P2[] = [
    [-0.645, 0.495],
    [0.645, 0.495],
    [0.475, 0.655],
    [0.475, 0.9],
    [-0.475, 0.9],
    [-0.475, 0.655],
  ];
  b.panel("front", "metal", 0x8f877c, frame, { up: 0.004 });
  b.panel(
    "front",
    "trim",
    BLACK,
    [
      [-0.39, 0.755, 0.02],
      [0.39, 0.755, 0.02],
      [0.43, 0.868],
      [-0.43, 0.868],
    ],
    { up: 0.008 },
  );
  b.panel(
    "front",
    "trim",
    BLACK,
    [
      [-0.36, 0.575, 0.02],
      [0.36, 0.575, 0.02],
      [0.4, 0.668],
      [-0.4, 0.668],
    ],
    { up: 0.008 },
  );
  b.panel(
    "front",
    "trim",
    BLACK,
    [
      [-0.6, 0.285, 0.03],
      [0.6, 0.285, 0.03],
      [0.645, 0.4],
      [0.645, 0.485],
      [-0.645, 0.485],
      [-0.645, 0.4],
    ],
    { up: 0.005 },
  );
  if (hi) {
    for (const y of [0.6, 0.63, 0.79, 0.83])
      b.panel(
        "front",
        "metal",
        0x3a3f43,
        rect(-0.365, 0.365, y - 0.005, y + 0.005),
        { up: 0.011 },
      );
    for (const y of [0.325, 0.365, 0.405, 0.445])
      b.panel(
        "front",
        "metal",
        0x2b2f32,
        rect(-0.59, 0.59, y - 0.005, y + 0.005),
        { up: 0.009 },
      );
    b.panel("front", "head", CLEAR, rect(0.49, 0.6, 0.422, 0.452), {
      up: 0.012,
      mirror: true,
    });
  }
  plate(b, "front", KEI_PLATE, 0.385, 0.19);

  b.line(
    "sides",
    hi
      ? [
          [-0.83, 1.16],
          [-0.832, 0.3, 0.04],
          [-0.79, 0.265],
          [0.79, 0.265, 0.1],
          [0.86, 0.36],
          [0.93, 0.6, 0.2],
          [1.022, 0.72, 0.05],
          [1.022, 1.2],
        ]
      : [
          [-0.83, 1.16],
          [-0.83, 0.268],
          [0.8, 0.268],
          [1.022, 0.74],
          [1.022, 1.2],
        ],
  );
  b.line("sides", [
    [0.152, 1.19],
    [0.152, 0.268],
  ]);
  if (hi)
    b.line(
      "sides",
      [
        [1.02, 0.757],
        [1.57, 0.76],
      ],
      0.02,
      BLACK,
    );
  if (hi) {
    b.panel(
      "sides",
      "metal",
      0xa9adb0,
      [
        [-0.88, 0.235],
        [0.88, 0.25],
        [0.88, 0.262],
        [-0.88, 0.25],
      ],
      { up: 0.005, cell: 0.2 },
    );
    b.line(
      "sides",
      [
        [-1.42, 1.04],
        [-0.84, 1.055],
        [0.98, 1.075, 0.2],
        [1.2, 1.19, 0.1],
        [1.36, 1.36],
      ],
      0.005,
      0x8f979a,
    );
    b.line(
      "sides",
      [
        [1.02, 0.915],
        [1.56, 0.93],
      ],
      0.005,
      0x7b8386,
    );
    b.line(
      "left",
      [...circle(1.373, 1.035, 0.085, 20), [1.458, 1.035]],
      0.005,
      0x7b8386,
    );
  }
  handle(b, -0.05, 1.045, SILVER, 0.25);
  handle(b, 0.3, 1.05, SILVER, 0.23);

  // Tail: full-width glass over a dark band, upright lamps on the corners.
  b.panel(
    "rear",
    "glass",
    PRIVACY,
    [
      [-0.6, 1.19, 0.03],
      [0.6, 1.19, 0.03],
      [0.585, 1.63, 0.03],
      [-0.585, 1.63, 0.03],
    ],
    { cell },
  );
  b.panel("rear", "paint", BLACK, rect(-0.575, 0.575, 1.075, 1.19), {
    up: 0.005,
  });
  b.panel("rear", "metal", 0x8b8378, rect(-0.575, 0.575, 1.14, 1.175), {
    up: 0.009,
    raise: hi ? 0.01 : 0,
  });
  const tail = [0.5, 1.38],
    from = round(tail);
  const t0 = from(0.592, 1.59),
    t1 = from(0.7, 1.5);
  const lampBack = (
    mat: Mat | typeof amber,
    color: number,
    shape: P2[],
    up: number,
  ) => b.wrap(mat, color, tail, shape, up);
  lampBack(
    "trim",
    0x15171a,
    [
      [t0, 0.83, 0.02],
      [t1 - 0.08, 0.825, 0.02],
      [t1, 0.88],
      [t1 - 0.03, 1.29, 0.02],
      [t0 + 0.12, 1.315, 0.03],
      [t0, 1.24],
    ],
    0.005,
  );
  const lens = 0xa7abad;
  // Clear lenses stacked in blocks: red-lit sections, then the indicator.
  const bars: [number, number, Mat | typeof amber, number][] = [
    [0.86, 0.925, "metal", CLEAR],
    [0.935, 1.0, amber, 0xc9c0b2],
    [1.01, 1.09, "rear", lens],
    [1.1, 1.17, "rear", lens],
    [1.18, 1.23, "rear", lens],
    [1.24, 1.275, "rear", lens],
  ];
  for (const [y0, y1, mat, color] of hi
    ? bars
    : [bars[1], [1.01, 1.275, "rear", lens] as (typeof bars)[0]])
    lampBack(
      mat,
      color,
      [
        [t0 + 0.08, y0],
        [t1 - 0.12, y0],
        [t1 - 0.12, y1],
        [t0 + 0.08 + Math.max(0, y1 - 1.2) * 1.2, y1],
      ],
      0.01,
    );
  if (hi)
    lampBack(
      "rear",
      RED,
      [
        [t0 + 0.04, 0.86],
        [t0 + 0.065, 0.86],
        [t0 + 0.065, 1.2],
        [t0 + 0.04, 1.2],
      ],
      0.01,
    );
  b.panel("rear", "paint", RED, rect(0.605, 0.645, 0.5, 0.72, 0.008), {
    up: 0.006,
    mirror: true,
  });
  b.panel("rear", "metal", 0x8b8378, rect(-0.6, 0.6, 0.38, 0.41), {
    up: 0.006,
    raise: hi ? 0.01 : 0,
  });
  if (hi) {
    b.line("rear", [
      [-0.58, 1.07],
      [-0.57, 0.55, 0.06],
      [-0.5, 0.47],
      [0.5, 0.47, 0.06],
      [0.57, 0.55],
      [0.58, 1.07],
    ]);
    b.panel("rear", "paint", paint, rect(-0.26, 0.26, 0.965, 1.02, 0.02), {
      up: 0.002,
      raise: 0.022,
    });
    for (const x of [0.1, 0.25, 0.4])
      b.panel(
        "top",
        "paint",
        roof,
        rect(x - 0.022, x + 0.022, -0.45, 1.25, 0.01),
        { up: 0, raise: 0.006, mirror: true, cell: 0.2 },
      );
    b.box("trim", BLACK, [0.42, 0.018, 0.02], [-0.12, 1.215, 1.608]);
    b.rod("trim", BLACK, 0.004, 0.17, [0.2, 1.845, 1.1], [0.5, 0, 0], 6);
  }
  plate(b, "rear", KEI_PLATE, 0.86);
  b.hull({
    outline: hi
      ? [
          [1.3, 1.755],
          [1.44, 1.76],
          [1.6, 1.74, 0.02],
          [1.618, 1.685, 0.02],
          [1.47, 1.66],
        ]
      : [
          [1.3, 1.755],
          [1.6, 1.745],
          [1.618, 1.685],
          [1.47, 1.66],
        ],
    half: (y, z) => 0.655 - (z - 1.3) * 0.05,
    edge: () => [0.1, 0.02],
    color: () => roof,
  });
  b.panel("rear", "rear", RED, rect(-0.13, 0.13, 1.7, 1.718), {
    up: 0.006,
    cell: hi ? 0.07 : 9,
  });
  doorMirrors(
    b,
    [0.835, 1.265, -0.68],
    [0.2, 0.165, 0.13],
    roof,
    [0.7, 1.2, -0.68],
  );
}

// Compact hatchback: one-motion profile, split front pillar, swept lamps
// either side of a slim grille and a deep black lower face.
function hatch(b: Builder) {
  const { hi, paint, roof } = b;
  const half: Half = (y, z) =>
    table(
      [
        [0.2, 0.8],
        [0.34, 0.832],
        [0.62, 0.8475],
        [0.8, 0.842],
        [0.98, 0.81],
        [1.08, 0.775],
        [1.42, 0.62],
        [1.54, 0.56],
      ],
      y,
    ) -
    0.2 * Math.max(0, (-z - 1.0) / 1.12) ** 2.2 -
    0.13 * Math.max(0, (z - 0.9) / 1.05) ** 2;
  const n = hi ? 20 : 6;
  const front = arch(-1.265, 0.3015, 0.365, 0.21, n),
    rear = arch(1.265, 0.3015, 0.365, 0.23, n);
  b.hull({
    outline: [
      [-2.03, 0.19],
      [-2.1, 0.23, 0.04],
      [-2.13, 0.45, 0.1],
      [-2.1, 0.7, hi ? 0.12 : 0],
      [-2.02, 0.815, hi ? 0.12 : 0],
      [-1.75, 0.925, 0.2],
      [-1.16, 1.045],
      [-0.72, 1.262, 0.1],
      [-0.28, 1.455, 0.2],
      [0.1, 1.527, 0.25],
      [0.42, 1.54, 0.25],
      [1.0, 1.512, 0.25],
      [1.48, 1.455, 0.08],
      [1.79, 1.075, 0.06],
      [1.85, 0.95, 0.1],
      [1.88, 0.72, 0.06],
      [1.945, 0.66, 0.04],
      [1.95, 0.42, 0.1],
      [1.9, 0.26],
    ],
    hubs: [-1.265, 1.265],
    under: [...flip(rear), [0.85, 0.2], [-0.85, 0.19], ...flip(front)],
    half,
    edge: (z, y) =>
      z < -1.75
        ? [0.45, y > 0.65 ? 0.17 : 0.22]
        : z < -1.15
          ? [0.3, 0.07]
          : z < -0.3
            ? [0.16, 0.06]
            : y > 1.44
              ? [0.2, 0.05]
              : y > 0.9
                ? [0.24, 0.11]
                : [0.3, 0.15],
    color: (z, y) =>
      y > 1.47 ? roof : z < -1.95 && y < 0.27 ? PLASTIC : paint,
    rows: hi
      ? [0.34, 0.48, 0.62, 0.8, 0.98, 1.08, 1.25, 1.42]
      : [0.62, 1.02, 1.42],
    columns: hi ? 0.2 : 2,
  });
  b.well(front, half);
  b.well(rear, half);
  b.floor(-1.95, 1.88, 0.215, 0.74);

  const cell = hi ? 0.08 : 0.5;
  b.panel(
    "sides",
    "trim",
    BLACK,
    [
      [-1.03, 1.028],
      [-0.3, 1.035],
      [0.62, 1.07],
      [1.2, 1.115],
      [1.4, 1.16, 0.03],
      [1.3, 1.31, 0.04],
      [1.1, 1.42, 0.08],
      [0.75, 1.46, hi ? 0.2 : 0],
      [0.1, 1.468, hi ? 0.2 : 0],
      [-0.3, 1.41, hi ? 0.1 : 0],
    ],
    { up: 0.003, cell },
  );
  const glass = (shape: P2[], tint: number) =>
    b.panel("sides", "glass", tint, shape, { up: 0.007, cell });
  glass(
    [
      [-0.93, 1.05],
      [-0.62, 1.05],
      [-0.545, 1.255],
      [-0.59, 1.262],
    ],
    SCREEN,
  );
  glass(
    [
      [-0.55, 1.05],
      [0.26, 1.075],
      [0.27, 1.45],
      [-0.02, 1.44, 0.1],
      [-0.28, 1.392, 0.1],
      [-0.46, 1.31],
    ],
    SCREEN,
  );
  glass(
    [
      [0.36, 1.08],
      [1.0, 1.12, 0.02],
      [1.03, 1.4, 0.06],
      [0.75, 1.44, 0.1],
      [0.36, 1.45],
    ],
    PRIVACY,
  );
  if (hi)
    glass(
      [
        [1.07, 1.125],
        [1.355, 1.165, 0.03],
        [1.265, 1.295, 0.03],
        [1.09, 1.385],
      ],
      PRIVACY,
    );
  b.panel(
    "front",
    "glass",
    SCREEN,
    [
      [-0.69, 1.06, 0.05],
      [0.69, 1.06, 0.05],
      [0.54, 1.44, 0.06],
      [-0.54, 1.44, 0.06],
    ],
    { cell },
  );
  wiper(b, 0.5, -0.12, 1.075, 1.095);
  wiper(b, -0.1, -0.55, 1.075, 1.095);

  // Swept lamps: smoked housing running up the wing, a white hook along the
  // lower edge, one round projector.
  const pivot = [0.38, -1.6],
    at = round(pivot);
  const a = at(0.44, -2.07);
  const lamp = (
    mat: Mat | typeof amber,
    color: number,
    shape: P2[],
    up: number,
  ) => b.wrap(mat, color, pivot, shape, up);
  lamp(
    "trim",
    0x202428,
    [
      [a, 0.675],
      [0.35, 0.632, 0.05],
      [0.75, 0.655, 0.06],
      [1.12, 0.765],
      [1.6, 0.86],
      [1.85, 0.905, 0.02],
      [1.45, 0.9],
      [0.85, 0.848],
      [0.35, 0.79],
      [a, 0.765],
    ],
    0.005,
  );
  lamp(
    "head",
    0xffffff,
    hi
      ? [
          [a + 0.08, 0.725],
          [0.33, 0.648, 0.03],
          [0.72, 0.672, 0.04],
          [0.98, 0.76],
          [0.94, 0.775],
          [0.68, 0.697, 0.04],
          [0.36, 0.675, 0.03],
          [a + 0.15, 0.735],
        ]
      : [
          [0.36, 0.66],
          [0.72, 0.672],
          [0.7, 0.72],
          [0.36, 0.72],
        ],
    0.011,
  );
  if (hi) {
    lamp(
      "metal",
      0x7c868c,
      circle(0.5, 0.755, 0.047).map(([u, v]) => [0.5 + (u - 0.5) * 2, v]),
      0.008,
    );
    lamp(
      "head",
      0xc6d3da,
      circle(0.5, 0.755, 0.036).map(([u, v]) => [0.5 + (u - 0.5) * 2, v]),
      0.012,
    );
    lamp(
      "metal",
      0x59636a,
      [
        [0.75, 0.815],
        [1.15, 0.852],
        [1.6, 0.885],
        [1.5, 0.89],
        [0.85, 0.835],
      ],
      0.009,
    );
  }
  lamp(
    amber,
    0xd9c4a4,
    [
      [0.74, 0.765],
      [1.05, 0.79],
      [1.5, 0.855],
      [1.45, 0.865],
      [0.76, 0.795],
    ],
    0.01,
  );
  // Slim opening running into the lamps, and the full-width lower face.
  b.panel(
    "front",
    "trim",
    BLACK,
    [
      [-0.42, 0.665, 0.03],
      [0.42, 0.665, 0.03],
      [0.47, 0.775, 0.02],
      [-0.47, 0.775, 0.02],
    ],
    { up: 0.005 },
  );
  const low = [0.3, -1.65],
    down = round(low);
  const side = down(0.6, -1.92);
  b.wrap(
    "trim",
    PLASTIC,
    low,
    [
      [side - 0.5, 0.245],
      [side + 0.08, 0.245],
      [side + 0.14, 0.29],
      [side - 0.02, 0.52, 0.04],
      [side - 0.5, 0.535],
    ],
    0.007,
  );
  b.panel("front", "trim", PLASTIC, rect(-0.52, 0.52, 0.235, 0.53), {
    up: 0.005,
  });
  b.panel(
    "front",
    "trim",
    BLACK,
    [
      [-0.44, 0.27, 0.03],
      [0.44, 0.27, 0.03],
      [0.5, 0.42],
      [0.46, 0.505, 0.02],
      [-0.46, 0.505, 0.02],
      [-0.5, 0.42],
    ],
    { up: 0.009 },
  );
  if (hi) {
    for (const y of [0.692, 0.72, 0.748])
      b.panel(
        "front",
        "metal",
        0x33373a,
        rect(-0.43, 0.43, y - 0.004, y + 0.004),
        { up: 0.009 },
      );
    for (let i = -5; i <= 5; i++)
      b.panel(
        "front",
        "metal",
        0x34393d,
        rect(i * 0.078 - 0.005, i * 0.078 + 0.005, 0.285, 0.49),
        { up: 0.012 },
      );
    b.line(
      "sides",
      [
        [-0.75, 0.86],
        [0.4, 0.905],
        [1.6, 0.96],
      ],
      0.005,
      0xa5a9ac,
    );
    b.line(
      "sides",
      [
        [-0.72, 0.45],
        [0.2, 0.44, 0.3],
        [0.78, 0.52],
      ],
      0.005,
      0xa5a9ac,
    );
    b.line(
      "front",
      [
        [-0.46, 0.8],
        [0.46, 0.8],
      ],
      0.005,
      0x6d7073,
    );
    b.line(
      "top",
      [
        [0.47, -1.98],
        [0.66, -1.6, 0.1],
        [0.64, -1.16],
      ],
      0.005,
      0x8d9194,
    );
    b.line(
      "top",
      [
        [-0.47, -1.98],
        [-0.66, -1.6, 0.1],
        [-0.64, -1.16],
      ],
      0.005,
      0x8d9194,
    );
    b.line(
      "left",
      [...circle(1.42, 0.86, 0.075, 20), [1.495, 0.86]],
      0.005,
      0x85898c,
    );
  }
  plate(b, "front", WHITE_PLATE, 0.42);

  b.line(
    "sides",
    hi
      ? [
          [-0.74, 1.02],
          [-0.8, 0.8, 0.1],
          [-0.8, 0.36, 0.06],
          [-0.74, 0.3],
          [0.79, 0.31, 0.1],
          [0.84, 0.45],
          [0.98, 0.7, 0.2],
          [1.08, 0.85, 0.05],
          [1.07, 1.1],
        ]
      : [
          [-0.76, 1.02],
          [-0.8, 0.31],
          [0.79, 0.31],
          [1.08, 0.84],
          [1.07, 1.1],
        ],
  );
  b.line("sides", [
    [0.31, 1.06],
    [0.3, 0.305],
  ]);
  if (hi)
    b.panel(
      "sides",
      "trim",
      PLASTIC,
      [
        [-0.86, 0.2],
        [0.86, 0.21],
        [0.86, 0.235],
        [-0.86, 0.225],
      ],
      { up: 0.006, cell: 0.2 },
    );
  handle(b, 0.17, 0.925, paint, 0.2);
  handle(b, 0.93, 0.96, paint, 0.2);

  // Tail (no rear photo): lamps wrapping from the flank onto the tailgate.
  b.panel(
    "rear",
    "glass",
    PRIVACY,
    [
      [-0.56, 1.1, 0.05],
      [0.56, 1.1, 0.05],
      [0.5, 1.415, 0.05],
      [-0.5, 1.415, 0.05],
    ],
    { cell },
  );
  const tail = [0.35, 1.4],
    from = round(tail);
  const t0 = from(0.41, 1.85),
    t1 = from(0.75, 1.6);
  const back = (
    mat: Mat | typeof amber,
    color: number,
    shape: P2[],
    up: number,
  ) => b.wrap(mat, color, tail, shape, up);
  back(
    "rear",
    RED,
    [
      [t0, 0.87, 0.02],
      [0.75, 0.835, 0.03],
      [t1, 0.88, 0.03],
      [t1 + 0.06, 1.04, 0.03],
      [0.8, 1.05, 0.03],
      [t0, 0.955, 0.02],
    ],
    0.005,
  );
  if (hi)
    back(
      "trim",
      0x3b1012,
      [
        [t0 + 0.08, 0.9],
        [0.72, 0.875],
        [t1 - 0.1, 0.905],
        [t1 - 0.06, 1.0],
        [0.8, 1.005],
        [t0 + 0.08, 0.93],
      ],
      0.009,
    );
  back(
    "metal",
    CLEAR,
    [
      [t0 + 0.12, 0.902],
      [0.36, 0.893],
      [0.36, 0.935],
      [t0 + 0.12, 0.925],
    ],
    0.012,
  );
  back(
    amber,
    0xd9a878,
    [
      [0.4, 0.892],
      [0.72, 0.882],
      [0.74, 0.94],
      [0.4, 0.94],
    ],
    0.012,
  );
  b.panel(
    "rear",
    "trim",
    PLASTIC,
    [
      [-0.66, 0.28],
      [0.66, 0.28],
      [0.68, 0.42, 0.03],
      [0.55, 0.46, 0.05],
      [-0.55, 0.46, 0.05],
      [-0.68, 0.42, 0.03],
    ],
    { up: 0.005 },
  );
  b.panel("rear", "paint", RED, rect(0.55, 0.66, 0.475, 0.5, 0.01), {
    up: 0.006,
    mirror: true,
  });
  plate(b, "rear", WHITE_PLATE, 0.8);
  if (hi) {
    b.line("rear", [
      [-0.6, 1.07],
      [-0.56, 0.72, 0.05],
      [-0.5, 0.67],
      [0.5, 0.67, 0.05],
      [0.56, 0.72],
      [0.6, 1.07],
    ]);
    b.box("trim", BLACK, [0.34, 0.016, 0.02], [0.08, 1.12, 1.795]);
    b.panel(
      "top",
      "paint",
      roof,
      [
        [-0.02, 1.25],
        [0, 1.1],
        [0.02, 1.25],
      ],
      { up: 0, raise: 0.05, cell: 0.05 },
    );
    b.hull({
      outline: [
        [1.25, 1.475],
        [1.42, 1.468],
        [1.58, 1.43, 0.02],
        [1.575, 1.4],
        [1.45, 1.38],
      ],
      half: () => 0.54,
      edge: () => [0.14, 0.03],
      color: () => roof,
    });
  }
  b.panel("rear", "rear", RED, rect(-0.12, 0.12, 1.408, 1.422), { up: 0.006 });
  if (hi)
    for (const m of [-1, 1])
      b.box("trim", BLACK, [0.206, 0.055, 0.126], [m * 0.93, 1.05, -0.6]);
  doorMirrors(
    b,
    [0.93, 1.1, -0.6],
    [0.2, 0.14, 0.12],
    paint,
    [0.79, 1.045, -0.58],
  );
}

// Moulding round a wheel opening, standing t proud of the flank. The inner and
// outer edges pair up point by point.
function flare(
  b: Builder,
  mat: Mat,
  color: number,
  inner: P2[],
  outer: P2[],
  half: Half,
  t: number,
) {
  const mid = inner[Math.floor(inner.length / 2)];
  for (const s of [-1, 1]) {
    const at = (p: P2, up: number, shrink = 0): V3 => {
      const z = lerp(p[0], mid[0], shrink),
        y = lerp(p[1], inner[0][1], shrink);
      return [s * (half(p[1], p[0]) + up), y, z];
    };
    for (let i = 0; i < inner.length - 1; i++) {
      const [p, q, u, v] = [inner[i], inner[i + 1], outer[i], outer[i + 1]];
      // At a distance the face itself overlaps the opening's edge.
      const lip = b.hi ? 0 : 0.05;
      b.quad(
        mat,
        at(p, t, lip),
        at(q, t, lip),
        at(v, t),
        at(u, t),
        [s, 0, 0],
        color,
      );
      const out: V3 = [
        0,
        (u[1] + v[1] - p[1] - q[1]) / 2 + 0.01,
        (u[0] + v[0] - p[0] - q[0]) / 2,
      ];
      // Outer edge down to the panel, and a lip hiding the panel's cut edge
      b.quad(mat, at(u, t), at(v, t), at(v, -0.01), at(u, -0.01), out, color);
      if (b.hi)
        b.quad(
          mat,
          at(p, t),
          at(q, t),
          at(q, -0.03, 0.03),
          at(p, -0.03, 0.03),
          [-out[0], -out[1], -out[2]],
          color,
        );
    }
  }
}

// Small ladder-frame off-roader: upright box body, black roof and bumpers,
// round lamps in a black face panel, spare wheel on a side-hinged tail door.
function offroad(b: Builder) {
  const { hi, paint, roof } = b;
  const half: Half = (y, z) =>
    table(
      [
        [0.3, 0.675],
        [0.62, 0.692],
        [1.12, 0.688],
        [1.2, 0.672],
        [1.62, 0.625],
        [1.73, 0.615],
      ],
      y,
    ) -
    0.012 * Math.max(0, (-z - 0.7) / 0.9);
  // Angular wheel openings
  const opening = (z: number): P2[] =>
    [
      [-0.4, 0.4],
      [-0.36, 0.6],
      [-0.235, 0.755],
      [-0.1, 0.78],
      [0.13, 0.78],
      [0.27, 0.74],
      [0.37, 0.6],
      [0.42, 0.4],
    ].map(([u, y]) => [z + u, y]);
  const edge = (z: number): P2[] =>
    [
      [-0.47, 0.4],
      [-0.44, 0.72],
      [-0.33, 0.855],
      [-0.16, 0.89],
      [0.18, 0.89],
      [0.33, 0.845],
      [0.45, 0.65],
      [0.52, 0.4],
    ].map(([u, y]) => [T.MathUtils.clamp(z + u, -1.53, 1.56), y]);
  const front = opening(-1.125),
    rear = opening(1.125);
  b.hull({
    outline: [
      [-1.56, 0.42],
      [-1.578, 0.62],
      [-1.578, 1.0, 0.03],
      [-1.545, 1.075, 0.05],
      [-1.4, 1.128, 0.1],
      [-1.05, 1.17, 0.1],
      [-0.6, 1.212],
      [-0.335, 1.625, 0.05],
      [-0.2, 1.665, 0.08],
      [0.5, 1.68],
      [1.48, 1.665, 0.03],
      [1.525, 1.6, 0.05],
      [1.585, 0.95],
      [1.59, 0.45],
    ],
    hubs: [-1.125, 1.125],
    under: [...flip(rear), [0.7, 0.37], [-0.7, 0.37], ...flip(front)],
    half,
    edge: (z) =>
      z < -1.5
        ? [0.09, 0.05]
        : z < -0.6
          ? [0.08, 0.04]
          : z < -0.3
            ? [0.06, 0.03]
            : [0.07, 0.04],
    color: () => paint,
    rows: hi ? [0.62, 0.87, 1.12, 1.2, 1.4, 1.62] : [1.12, 1.2],
    columns: hi ? 0.28 : 9,
  });
  b.well(front, half, 0.3);
  b.well(rear, half, 0.3);
  b.floor(-1.5, 1.55, 0.4, 0.62);
  // Roof panel with drip rail, standing proud of the body
  b.hull({
    outline: [
      [-0.385, 1.6, 0.01],
      [-0.375, 1.645, 0.03],
      [-0.2, 1.7, 0.08],
      [0.2, 1.718, 0.2],
      [0.9, 1.718, 0.2],
      [1.5, 1.695, 0.05],
      [1.592, 1.655, 0.02],
      [1.585, 1.61, 0.01],
    ],
    half: (y) => 0.655 - Math.max(0, y - 1.64) * 0.5,
    edge: (z, y) => (y > 1.65 ? [0.09, 0.025] : [0.03, 0.01]),
    color: () => roof,
    rows: hi ? [1.64] : [],
  });
  if (hi)
    for (const x of [0.12, 0.36])
      b.panel(
        "top",
        "paint",
        roof,
        rect(x - 0.07, x + 0.07, -0.05, 1.42, 0.03),
        { up: 0, raise: 0.008, mirror: true, cell: 0.2 },
      );
  flare(b, "paint", paint, front, edge(-1.125), half, 0.045);
  flare(b, "paint", paint, rear, edge(1.125), half, 0.045);

  const cell = hi ? 0.1 : 0.7;
  const glass = (shape: P2[], tint: number) =>
    b.panel("sides", "glass", tint, shape, { up: 0.005, cell });
  // The front window steps down towards the mirror.
  glass(
    [
      [-0.345, 1.085, 0.03],
      [-0.13, 1.085, 0.03],
      [-0.05, 1.112, 0.03],
      [0.505, 1.118, 0.04],
      [0.505, 1.522, 0.04],
      [-0.235, 1.518, 0.04],
    ],
    SCREEN,
  );
  glass(rect(0.715, 1.37, 1.13, 1.528, 0.05), PRIVACY);
  b.panel(
    "front",
    "glass",
    SCREEN,
    [
      [-0.615, 1.232, 0.05],
      [0.615, 1.232, 0.05],
      [0.575, 1.59, 0.05],
      [-0.575, 1.59, 0.05],
    ],
    { cell },
  );
  wiper(b, 0.42, 0.06, 1.24, 1.275);
  wiper(b, -0.06, -0.5, 1.24, 1.275);
  b.line(
    "sides",
    hi
      ? [
          [-1.51, 1.05, 0.05],
          [-1.3, 1.055],
          [-0.7, 1.065, 0.03],
          [-0.66, 1.19],
        ]
      : [
          [-1.51, 1.05],
          [-0.7, 1.065],
          [-0.66, 1.19],
        ],
    0.008,
    0x6d6444,
  );
  b.line(
    "sides",
    hi
      ? [
          [-0.32, 1.59],
          [-0.575, 1.18, 0.05],
          [-0.6, 1.0],
          [-0.6, 0.46, 0.05],
          [-0.54, 0.43],
          [0.5, 0.43, 0.08],
          [0.6, 0.66, 0.1],
          [0.61, 0.75],
          [0.61, 1.58],
        ]
      : [
          [-0.32, 1.59],
          [-0.59, 1.16],
          [-0.6, 0.43],
          [0.5, 0.43],
          [0.61, 0.7],
          [0.61, 1.58],
        ],
    0.008,
    0x3f3b2c,
  );
  if (hi) {
    b.line(
      "sides",
      [
        [-0.6, 0.94],
        [0.6, 0.94],
      ],
      0.006,
      0xa89a68,
    );
    b.line(
      "sides",
      [
        [-0.6, 0.545],
        [0.56, 0.545],
      ],
      0.006,
      0xa89a68,
    );
    b.panel("sides", "trim", 0x222222, circle(0.535, 0.905, 0.014, 12));
    for (let i = 0; i < 3; i++)
      b.line(
        "sides",
        [
          [-0.72, 1.1 + i * 0.02],
          [-0.63, 1.1 + i * 0.02],
        ],
        0.006,
        0x6d6444,
      );
    b.line(
      "right",
      [...rounded(rect(0.96, 1.1, 0.95, 1.07, 0.02), 4), [0.96, 0.97]],
      0.005,
      0x8a7d52,
    );
  }
  handle(b, 0.41, 0.94, paint, 0.15);
  for (const [side, mat] of [
    ["right", "right"],
    ["left", "left"],
  ] as [Side, Mat][])
    b.panel(
      side,
      mat,
      AMBER,
      hi ? circle(-0.735, 0.87, 0.024, 12) : rect(-0.76, -0.71, 0.85, 0.89),
      { up: 0.006 },
    );

  // Black face panel holding round lamps and separate amber indicators.
  b.panel(
    "front",
    "trim",
    PLASTIC,
    [
      [-0.6, 0.69, 0.02],
      [0.6, 0.69, 0.02],
      [0.672, 0.745, 0.02],
      [0.672, 0.985, 0.02],
      [0.64, 1.0, 0.02],
      [-0.64, 1.0, 0.02],
      [-0.672, 0.985, 0.02],
      [-0.672, 0.745, 0.02],
    ],
    { up: 0.004, raise: hi ? 0.014 : 0 },
  );
  const face = hi ? 0.02 : 0.009;
  b.panel("front", "trim", 0x050606, rect(-0.35, 0.35, 0.765, 0.945, 0.03), {
    up: face,
  });
  if (hi)
    for (const y of [0.8, 0.855, 0.91])
      b.panel(
        "front",
        "trim",
        0x2c3034,
        rect(-0.34, 0.34, y - 0.012, y + 0.012),
        { up: face, raise: 0.008 },
      );
  roundLamp(b, 0.502, 0.853, 0.104, face);
  b.panel("front", amber, AMBER, circle(0.64, 0.935, 0.032, hi ? 20 : 6), {
    up: face,
    mirror: true,
  });

  // Black bumpers with cut corners
  b.hull({
    outline: [
      [-1.5, 0.35],
      [-1.6, 0.345, 0.03],
      [-1.649, 0.44, 0.02],
      [-1.649, 0.62, 0.02],
      [-1.61, 0.7, 0.03],
      [-1.43, 0.7],
      [-1.49, 0.6],
    ],
    half: () => 0.7375,
    edge: (z) => (z < -1.55 ? [0.22, 0.085] : [0.02, 0.01]),
    color: () => PLASTIC,
    mat: "trim",
  });
  b.panel("front", "trim", 0x060707, rect(-0.36, 0.36, 0.5, 0.62, 0.02), {
    up: 0.004,
  });
  if (hi) {
    for (const y of [0.53, 0.56, 0.59])
      b.panel(
        "front",
        "trim",
        0x24272a,
        rect(-0.35, 0.35, y - 0.004, y + 0.004),
        { up: 0.007 },
      );
    b.panel(
      "front",
      "trim",
      0x2f3337,
      [
        [-0.4, 0.36],
        [0.4, 0.36],
        [0.46, 0.47],
        [-0.46, 0.47],
      ],
      { up: 0.002, raise: 0.012 },
    );
    b.panel("front", "metal", 0x54595e, circle(0.6, 0.555, 0.052), {
      up: 0.005,
      mirror: true,
    });
  }
  b.panel("front", "head", CLEAR, circle(0.6, 0.555, 0.04, hi ? 24 : 6), {
    up: 0.01,
    mirror: true,
  });
  plate(b, "front", KEI_PLATE, 0.45);
  b.hull({
    outline: [
      [1.52, 0.36],
      [1.5, 0.655],
      [1.6, 0.665, 0.02],
      [1.655, 0.64, 0.03],
      [1.655, 0.44, 0.03],
      [1.62, 0.365, 0.02],
    ],
    half: () => 0.7375,
    edge: (z) => (z > 1.6 ? [0.12, 0.05] : [0.02, 0.01]),
    color: () => PLASTIC,
    mat: "trim",
  });
  // Horizontal lamps set in the bumper: red, amber, then clear inboard.
  b.panel(
    "rear",
    "rear",
    RED,
    [
      [0.337, 0.45, 0.02],
      [0.61, 0.45, 0.04],
      [0.68, 0.5, 0.02],
      [0.68, 0.573, 0.02],
      [0.337, 0.573, 0.02],
    ],
    { up: 0.005, mirror: true },
  );
  b.panel(
    "rear",
    amber,
    0xe39a4a,
    rect(0.45, 0.545, 0.475, 0.552, hi ? 0.012 : 0),
    { up: 0.01, mirror: true },
  );
  b.panel(
    "rear",
    "metal",
    CLEAR,
    rect(0.355, 0.447, 0.475, 0.552, hi ? 0.012 : 0),
    { up: 0.01, mirror: true },
  );
  plate(b, "rear", KEI_PLATE, 0.465);

  b.panel("rear", "glass", PRIVACY, rect(-0.54, 0.54, 1.13, 1.515, 0.06), {
    up: 0.005,
    cell,
  });
  b.panel("rear", "rear", RED, rect(-0.07, 0.07, 1.558, 1.585, hi ? 0.01 : 0), {
    up: 0.008,
  });
  if (hi) {
    b.line(
      "rear",
      [
        [-0.6, 0.68],
        [-0.585, 1.56],
        [0.585, 1.56],
        [0.6, 0.68],
      ],
      0.008,
      0x3f3b2c,
    );
    for (const y of [0.79, 1.17])
      b.box("trim", PLASTIC, [0.09, 0.1, 0.05], [0.605, y, 1.6]);
    b.panel("rear", "paint", 0x9d9066, rect(-0.54, -0.4, 0.9, 0.98, 0.02), {
      up: 0.003,
    });
    b.panel("rear", "paint", paint, rect(-0.53, -0.41, 0.945, 0.97, 0.01), {
      up: 0.004,
      raise: 0.014,
    });
    b.rod("trim", BLACK, 0.005, 0.17, [-0.42, 1.775, 1.24], [0.6, 0, 0], 6);
  }
  // Full-size spare
  const rings = hi
    ? [
        [0.24, 0.09],
        [0.3, 0.09],
        [0.335, 0.06],
        [0.343, 0.03],
        [0.343, -0.05],
        [0.33, -0.075],
        [0.24, -0.085],
      ]
    : [
        [0.23, 0.085],
        [0.343, 0.05],
        [0.343, -0.08],
      ];
  const spare = new T.LatheGeometry(
    rings.map(([r, y]) => new T.Vector2(r, y)).reverse(),
    hi ? 36 : 10,
  );
  b.add("trim", spare, pose([0, 0.98, 1.656], [Math.PI / 2, 0, 0]), 0x17181a);
  const cover: P2[] = circle(0, 0.98, 0.243, hi ? 36 : 10);
  for (let i = 0; i < cover.length; i++) {
    const [p, q] = [cover[i], cover[(i + 1) % cover.length]];
    b.tri(
      "trim",
      [0, 0.98, 1.736],
      [p[0], p[1], 1.736],
      [q[0], q[1], 1.736],
      [0, 0, 1],
      0x25282c,
    );
  }
  if (hi) {
    b.box("trim", 0x3c4146, [0.36, 0.035, 0.012], [0, 0.975, 1.738]);
    b.rod(
      "metal",
      0x777777,
      0.018,
      0.01,
      [0, 0.975, 1.744],
      [Math.PI / 2, 0, 0],
      12,
    );
    for (const z of [-1.125, 1.125])
      b.box("trim", WELL, [1.1, 0.08, 0.08], [0, 0.34, z]);
  }
  // Ladder frame below the high sills
  if (hi)
    for (const s of [-1, 1])
      b.box("trim", WELL, [0.09, 0.1, 2.9], [s * 0.42, 0.36, 0]);
  doorMirrors(
    b,
    [0.8, 1.17, -0.4],
    [0.17, 0.2, 0.1],
    PLASTIC,
    [0.66, 1.1, -0.38],
  );
}
// Round headlamp: bright bezel, daylight ring, dark bowl and projector.
function roundLamp(b: Builder, x: number, y: number, r: number, up: number) {
  const { hi } = b;
  const disc = (mat: Mat, color: number, k: number, lift: number, raise = 0) =>
    b.panel("front", mat, color, circle(x, y, r * k, hi ? 32 : 8), {
      up: up + lift,
      raise,
      mirror: true,
    });
  if (hi) disc("metal", 0x9aa0a4, 1, 0, 0.012);
  disc("head", 0xffffff, 0.92, 0.016);
  if (!hi) return;
  disc("trim", 0x596168, 0.7, 0.019);
  disc("head", CLEAR, 0.46, 0.022);
}

// Kei crossover: upright cabin with a separate rear quarter window, round
// lamps joined by a black band, square tail lamps, black arches and rails.
function crossover(b: Builder) {
  const { hi, paint, roof } = b;
  const half: Half = (y, z) =>
    table(
      [
        [0.22, 0.69],
        [0.42, 0.712],
        [0.92, 0.712],
        [1.06, 0.702],
        [1.5, 0.632],
        [1.62, 0.612],
      ],
      y,
    ) -
    0.02 * Math.max(0, (-z - 1.1) / 0.6) ** 2 -
    0.02 * Math.max(0, (z - 1.1) / 0.55) ** 2;
  const n = hi ? 20 : 6;
  const front = arch(-1.23, 0.29, 0.335, 0.25, n),
    rear = arch(1.23, 0.29, 0.335, 0.25, n);
  // Squared-off outer edge of the arch mouldings
  const outside = (opening: P2[], z: number) =>
    opening.map((p, i): P2 => {
      const a = Math.atan2(Math.max(0, p[1] - 0.29), p[0] - z);
      const r =
        (Math.abs(Math.cos(a) / 0.415) ** 3.2 +
          Math.abs(Math.sin(a) / 0.45) ** 3.2) **
        (-1 / 3.2);
      const end = i === 0 || i === opening.length - 1;
      return [z + r * Math.cos(a), end ? p[1] : 0.29 + r * Math.sin(a)];
    });
  b.hull({
    outline: [
      [-1.6, 0.27],
      [-1.66, 0.36],
      [-1.672, 0.72],
      [-1.668, 0.95, 0.05],
      [-1.61, 1.015, 0.07],
      [-1.36, 1.05, 0.15],
      [-0.96, 1.082],
      [-0.665, 1.535, 0.05],
      [-0.5, 1.6, 0.1],
      [0.4, 1.622, hi ? 0.3 : 0],
      [1.3, 1.605, 0.2],
      [1.5, 1.56, 0.07],
      [1.605, 1.05, 0.1],
      [1.62, 0.72],
      [1.61, 0.3],
    ],
    hubs: [-1.23, 1.23],
    under: [...flip(rear), ...flip(front)],
    half,
    edge: (z) =>
      z < -1.5
        ? [0.13, 0.06]
        : z < -0.95
          ? [0.12, 0.045]
          : z < -0.5
            ? [0.09, 0.04]
            : [0.12, 0.05],
    color: (z, y) =>
      y > 1.57 ? roof : Math.abs(z) > 1.55 && y < 0.7 ? PLASTIC : paint,
    rows: hi ? [0.42, 0.65, 0.92, 1.06, 1.28, 1.5] : [0.92, 1.06, 1.5],
    columns: hi ? 0.25 : 9,
  });
  b.well(front, half);
  b.well(rear, half);
  b.floor(-1.6, 1.58, 0.255, 0.66);
  // The moulding ends at the bumpers, above the bottom of the opening.
  const ahead = hi ? front.slice(1) : front,
    behind = hi ? rear.slice(0, -1) : rear;
  flare(
    b,
    "trim",
    PLASTIC,
    ahead,
    outside(ahead, -1.23),
    half,
    hi ? 0.025 : 0.012,
  );
  flare(
    b,
    "trim",
    PLASTIC,
    behind,
    outside(behind, 1.23),
    half,
    hi ? 0.025 : 0.012,
  );
  b.panel(
    "sides",
    "trim",
    PLASTIC,
    [
      [-0.86, 0.2],
      [0.86, 0.2],
      [0.84, 0.285],
      [-0.84, 0.285],
    ],
    { up: 0.006, cell: hi ? 0.2 : 9 },
  );

  const cell = hi ? 0.09 : 0.6;
  const glass = (shape: P2[], tint: number) =>
    b.panel("sides", "glass", tint, shape, { up: 0.005, cell });
  glass(
    [
      [-0.65, 1.068, 0.04],
      [0.14, 1.072, 0.04],
      [0.137, 1.472, 0.04],
      [-0.49, 1.468, 0.05],
    ],
    SCREEN,
  );
  glass(rect(0.34, 1.09, 1.077, 1.475, 0.045), PRIVACY);
  glass(
    [
      [1.262, 1.1, 0.05],
      [1.45, 1.1, 0.05],
      [1.425, 1.475, 0.05],
      [1.235, 1.475, 0.05],
    ],
    PRIVACY,
  );
  b.panel(
    "front",
    "glass",
    SCREEN,
    [
      [-0.635, 1.1, 0.05],
      [0.635, 1.1, 0.05],
      [0.58, 1.5, 0.05],
      [-0.58, 1.5, 0.05],
    ],
    { cell },
  );
  wiper(b, 0.44, -0.12, 1.115, 1.14);
  wiper(b, -0.08, -0.52, 1.115, 1.14);

  // Black band with round lamps; the indicators sit outboard, round the corner.
  b.panel("front", "trim", BLACK, rect(-0.5, 0.5, 0.785, 0.93, 0.02), {
    up: 0.005,
  });
  const pivot = [0.52, -1.5],
    at = round(pivot);
  const i0 = at(0.58, -1.66),
    i1 = at(0.7, -1.52);
  b.wrap(
    "trim",
    BLACK,
    pivot,
    [
      [i0 - 0.25, 0.775],
      [i1, 0.785, 0.02],
      [i1, 0.915, 0.02],
      [i0 - 0.25, 0.925],
    ],
    0.005,
  );
  b.wrap(
    amber,
    0xe6d9c2,
    pivot,
    [
      [i0 + 0.12, 0.795],
      [i1 - 0.09, 0.8],
      [i1 - 0.09, 0.9],
      [i0 + 0.12, 0.905],
    ],
    0.01,
  );
  if (hi)
    b.panel("front", "trim", BLACK, circle(0.485, 0.852, 0.137, 32), {
      up: 0.01,
      raise: 0.012,
      mirror: true,
    });
  roundLamp(b, 0.485, 0.852, 0.115, hi ? 0.022 : 0.006);
  if (hi) {
    for (const y of [0.825, 0.888])
      b.panel(
        "front",
        "trim",
        0x2c3034,
        rect(-0.335, 0.335, y - 0.018, y + 0.018, 0.006),
        { up: 0.005, raise: 0.01 },
      );
    b.panel("front", "trim", BLACK, rect(-0.3, 0.3, 0.745, 0.768, 0.01), {
      up: 0.004,
    });
  }
  // Bumpers with a bright bar and a skid plate
  b.hull({
    outline: [
      [-1.575, 0.29],
      [-1.68, 0.265, 0.02],
      [-1.725, 0.36, 0.03],
      [-1.73, 0.66, 0.03],
      [-1.69, 0.735, 0.02],
      [-1.52, 0.74],
      [-1.56, 0.5],
    ],
    half: () => 0.7375,
    edge: (z) => (z < -1.6 ? [0.2, 0.09] : [0.02, 0.01]),
    color: () => PLASTIC,
    mat: "trim",
  });
  b.panel("front", "metal", SILVER, rect(-0.6, 0.6, 0.625, 0.69, 0.01), {
    up: 0.005,
    raise: hi ? 0.012 : 0,
  });
  b.panel(
    "front",
    "metal",
    0x8e9498,
    [
      [-0.45, 0.285],
      [0.45, 0.285],
      [0.49, 0.345],
      [-0.49, 0.345],
    ],
    { up: 0.005, raise: hi ? 0.012 : 0 },
  );
  b.panel(
    "front",
    "trim",
    0x08090a,
    [
      [-0.32, 0.375, 0.02],
      [0.32, 0.375, 0.02],
      [0.35, 0.575, 0.02],
      [-0.35, 0.575, 0.02],
    ],
    { up: 0.004 },
  );
  if (hi) {
    for (const y of [0.42, 0.475, 0.53])
      b.panel(
        "front",
        "trim",
        0x2c3034,
        rect(-0.33, 0.33, y - 0.006, y + 0.006),
        { up: 0.008 },
      );
    b.panel("front", "trim", 0x131517, rect(0.53, 0.65, 0.475, 0.575, 0.02), {
      up: 0.004,
      mirror: true,
    });
  }
  b.panel("front", "head", CLEAR, circle(0.59, 0.525, 0.03, hi ? 20 : 6), {
    up: 0.009,
    mirror: true,
  });
  plate(b, "front", KEI_PLATE, 0.47, 0.14);
  b.hull({
    outline: [
      [1.585, 0.31],
      [1.53, 0.71],
      [1.63, 0.715, 0.02],
      [1.66, 0.66, 0.03],
      [1.66, 0.42, 0.04],
      [1.61, 0.31, 0.03],
    ],
    half: () => 0.7375,
    edge: (z) => (z > 1.6 ? [0.16, 0.06] : [0.02, 0.01]),
    color: () => PLASTIC,
    mat: "trim",
  });
  b.panel("rear", "metal", 0x9ea4a8, rect(-0.61, 0.61, 0.53, 0.595, 0.01), {
    up: 0.005,
    raise: hi ? 0.01 : 0,
  });
  b.panel(
    "rear",
    "paint",
    RED,
    rect(0.34, 0.52, 0.445, 0.475, hi ? 0.008 : 0),
    {
      up: 0.006,
      mirror: true,
    },
  );
  plate(b, "rear", KEI_PLATE, 0.42);

  b.line(
    "sides",
    hi
      ? [
          [-0.64, 1.53],
          [-0.84, 1.08, 0.05],
          [-0.85, 0.98],
          [-0.8, 0.6, 0.1],
          [-0.79, 0.3],
          [0.79, 0.3],
          [0.84, 0.62, 0.08],
          [0.95, 0.77, 0.08],
          [1.19, 0.8, 0.04],
          [1.19, 1.52],
        ]
      : [
          [-0.64, 1.53],
          [-0.85, 1.04],
          [-0.79, 0.3],
          [0.79, 0.3],
          [0.88, 0.75],
          [1.19, 0.8],
          [1.19, 1.52],
        ],
    0.007,
    0x4a4430,
  );
  b.line(
    "sides",
    [
      [0.24, 1.53],
      [0.24, 0.3],
    ],
    0.007,
    0x4a4430,
  );
  if (hi) {
    b.line(
      "sides",
      [
        [-0.78, 0.655],
        [0.8, 0.655],
      ],
      0.006,
      0x93865f,
    );
    b.line(
      "sides",
      [
        [-0.75, 0.385],
        [0.76, 0.385],
      ],
      0.006,
      0x93865f,
    );
    b.line(
      "sides",
      [
        [-1.6, 0.985],
        [-0.86, 1.0],
      ],
      0.006,
      0x6d6444,
    );
    b.line(
      "left",
      [...rounded(rect(1.25, 1.47, 0.82, 0.98, 0.025), 4), [1.25, 0.845]],
      0.005,
      0x7f7350,
    );
    for (const x of [-0.6, 0.6])
      b.line(
        "top",
        [
          [x, -1.58],
          [x * 0.98, -0.98],
        ],
        0.006,
        0x93865f,
      );
  }
  handle(b, 0.03, 0.925, BLACK, 0.23);
  handle(b, 0.97, 0.94, BLACK, 0.22);

  // Upright rounded-square lamps on the tail corners: indicator, red, reverse.
  b.panel(
    "rear",
    "glass",
    PRIVACY,
    [
      [-0.6, 1.125, 0.05],
      [0.6, 1.125, 0.05],
      [0.56, 1.5, 0.05],
      [-0.56, 1.5, 0.05],
    ],
    { cell },
  );
  const tail = [0.5, 1.45],
    from = round(tail);
  const t0 = from(0.572, 1.61),
    t1 = from(0.7, 1.52);
  b.wrap("trim", 0x15171a, tail, rect(t0, t1, 0.752, 1.045, 0.03), 0.006);
  // One red lens with the indicator and reversing lamp let into it
  b.wrap(
    "rear",
    RED,
    tail,
    rect(t0 + 0.09, t1 - 0.32, 0.773, 1.026, hi ? 0.02 : 0),
    hi ? 0.009 : 0.006,
  );
  const inset = (
    mat: Mat | typeof amber,
    color: number,
    y0: number,
    y1: number,
  ) =>
    b.wrap(
      mat,
      color,
      tail,
      rect(t0 + 0.14, t1 - 0.37, y0, y1, hi ? 0.015 : 0),
      0.017,
    );
  inset(amber, 0xd9b48c, 0.94, 1.012);
  inset("metal", CLEAR, 0.787, 0.86);
  if (hi)
    b.wrap(
      "metal",
      0x7d8488,
      tail,
      rect(t1 - 0.26, t1 - 0.05, 0.885, 0.905),
      0.01,
    );
  b.panel("rear", "rear", RED, rect(-0.07, 0.07, 1.55, 1.575, hi ? 0.01 : 0), {
    up: 0.006,
  });
  if (hi) {
    b.line(
      "rear",
      [
        [-0.6, 1.53],
        [-0.565, 1.04, 0.05],
        [-0.555, 0.72],
      ],
      0.007,
      0x4a4430,
    );
    b.line(
      "rear",
      [
        [0.6, 1.53],
        [0.565, 1.04, 0.05],
        [0.555, 0.72],
      ],
      0.007,
      0x4a4430,
    );
    b.line(
      "rear",
      [...rounded(rect(-0.09, 0.09, 0.82, 0.91, 0.02), 4), [-0.09, 0.84]],
      0.006,
      0x7f7350,
    );
    b.box("trim", BLACK, [0.34, 0.016, 0.02], [-0.12, 1.15, 1.6]);
    b.rod("trim", BLACK, 0.005, 0.2, [0.38, 1.71, 1.12], [0.75, 0, 0], 6);
  }
  // Roof rails, tapering into the roof at each end
  for (const s of [-1, 1]) {
    const rail: P2[] = [
      [-0.5, 1.595],
      [-0.4, 1.66],
      [-0.3, 1.68],
      [1.22, 1.68],
      [1.32, 1.655],
      [1.38, 1.58],
    ];
    for (let i = 0; i < rail.length - 1; i++) {
      const [p, q] = [rail[i], rail[i + 1]];
      const x = [s * 0.535, s * 0.575];
      const low = (v: P2): P2 => [
        v[0],
        Math.min(v[1], hi && v[0] > -0.3 && v[0] < 1.22 ? 1.62 : 1.6),
      ];
      b.quad(
        "trim",
        [x[0], p[1], p[0]],
        [x[1], p[1], p[0]],
        [x[1], q[1], q[0]],
        [x[0], q[1], q[0]],
        [0, 1, 0],
        PLASTIC,
      );
      for (const [k, v] of x.entries())
        b.quad(
          "trim",
          [v, p[1], p[0]],
          [v, q[1], q[0]],
          [v, low(q)[1] - 0.03, q[0]],
          [v, low(p)[1] - 0.03, p[0]],
          [k ? s : -s, 0, 0],
          PLASTIC,
        );
    }
  }
  doorMirrors(
    b,
    [0.81, 1.115, -0.6],
    [0.18, 0.15, 0.12],
    BLACK,
    [0.69, 1.05, -0.6],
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

/** Centre of the right-hand headlamp, read off the high models. */
export const HEADLAMPS: Record<ModelId, { x: number; y: number }> = {
  tallwagon: { x: 0.6, y: 0.87 },
  hatch: { x: 0.62, y: 0.71 },
  offroad: { x: 0.5, y: 0.85 },
  crossover: { x: 0.47, y: 0.85 },
};
const faces = new Map<ModelId, T.BufferGeometry>();
/** The lamp surfaces that a low model has painted into its body, by themselves. */
export function headlampFaces(id: ModelId) {
  let geometry = faces.get(id);
  if (!geometry) {
    const b = new Builder(false, 0, 0);
    b.lampsOnly = true;
    MODELS[id](b);
    faces.set(id, (geometry = b.geometry("head")));
  }
  return geometry;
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
