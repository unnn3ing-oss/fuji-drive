// The Route 137 arm and the small loop by the museum of art: paving, verge,
// walk, paint and the tunnel mouth, from road-data/interchange.json (map
// coordinates; written by tools/interchange.py, paint may be edited by hand).
// Geometry only, so Node can test it.
import * as T from "three/webgpu";
import DATA from "./road-data/interchange.json" with { type: "json" };
import { roadPaint } from "./roadpaint";

export const INTERCHANGE = DATA;
type Mesh = { vertices: number[][]; triangles: number[][] };

/** How far the verge reaches past the paving. */
export const VERGE_M = 3;

function geometry(positions: number[], index: number[], tile = 7.4) {
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  const uv: number[] = [];
  for (let i = 0; i < positions.length; i += 3)
    uv.push(positions[i] / tile, positions[i + 2] / tile);
  g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}
const mesh = (m: Mesh) => geometry(m.vertices.flat(), m.triangles.flat());

/** Height of a triangle mesh over a place, undefined off it. */
function heightOf({ vertices: v, triangles }: Mesh) {
  const cells = new Map<number, number[][]>();
  for (const t of triangles) {
    const xs = t.map((i) => v[i][0]),
      zs = t.map((i) => v[i][2]);
    for (let a = Math.floor(Math.min(...xs) / 4); a * 4 <= Math.max(...xs); a++)
      for (
        let b = Math.floor(Math.min(...zs) / 4);
        b * 4 <= Math.max(...zs);
        b++
      ) {
        const k = a * 100000 + b;
        if (!cells.has(k)) cells.set(k, []);
        cells.get(k)!.push(t);
      }
  }
  return (x: number, z: number) => {
    for (const t of cells.get(Math.floor(x / 4) * 100000 + Math.floor(z / 4)) ??
      []) {
      const [p, q, r] = t.map((i) => v[i]);
      const d = (q[2] - r[2]) * (p[0] - r[0]) + (r[0] - q[0]) * (p[2] - r[2]);
      const a = ((q[2] - r[2]) * (x - r[0]) + (r[0] - q[0]) * (z - r[2])) / d,
        b = ((r[2] - p[2]) * (x - r[0]) + (p[0] - r[0]) * (z - r[2])) / d;
      if (!(a >= -1e-6 && b >= -1e-6 && a + b <= 1 + 1e-6)) continue;
      return a * p[1] + b * q[1] + (1 - a - b) * r[1];
    }
    return undefined;
  };
}

export const pavingHeight = heightOf(DATA.paving);
const walkHeight = heightOf(DATA.walk);

/** Nearest place on the paving's outline, and the height there. */
function toOutline(x: number, z: number) {
  const o = DATA.outline;
  let best = Infinity,
    bx = 0,
    bz = 0;
  for (let i = 0; i < o.length; i++) {
    const [ax, az] = o[i],
      [cx, cz] = o[(i + 1) % o.length],
      u = cx - ax,
      v = cz - az;
    const t = T.MathUtils.clamp(
      ((x - ax) * u + (z - az) * v) / (u * u + v * v || 1),
      0,
      1,
    );
    const d = Math.hypot(x - ax - u * t, z - az - v * t);
    if (d < best) [best, bx, bz] = [d, ax + u * t, az + v * t];
  }
  return { distance: best, x: bx, z: bz };
}
/** The paving's height at a place on its rim, stepping inwards to find it. */
function rimHeight(x: number, z: number) {
  for (const r of [0, 0.05, 0.3, 1])
    for (let k = 0; k < 8; k++) {
      const y = pavingHeight(
        x + r * Math.cos((k * Math.PI) / 4),
        z + r * Math.sin((k * Math.PI) / 4),
      );
      if (y !== undefined) return y;
      if (!r) break;
    }
  return undefined;
}

const low = DATA.outline.reduce(
    (a, [x, z]) => [Math.min(a[0], x), Math.min(a[1], z)],
    [Infinity, Infinity],
  ),
  high = DATA.outline.reduce(
    (a, [x, z]) => [Math.max(a[0], x), Math.max(a[1], z)],
    [-Infinity, -Infinity],
  );
const REACH = 12;

/** What the ground and a walker need to know about this paving. */
export const laid = {
  /** Metres to the paving (0 on it), Infinity when far. */
  distance(x: number, z: number) {
    if (
      x < low[0] - REACH ||
      z < low[1] - REACH ||
      x > high[0] + REACH ||
      z > high[1] + REACH
    )
      return Infinity;
    return pavingHeight(x, z) !== undefined ? 0 : toOutline(x, z).distance;
  },
  /**
   * The heights the ground may take at a place: below the paving, then banked
   * to the land. Undefined away from it.
   */
  range(x: number, z: number): [number, number] | undefined {
    const d = laid.distance(x, z);
    if (d >= REACH) return undefined;
    const rim = d ? toOutline(x, z) : { x, z };
    const h = rimHeight(rim.x, rim.z);
    if (h === undefined) return undefined;
    const out = Math.max(0, d - VERGE_M);
    return [h - 0.3 - out * 0.6, h - 0.3 + out * 1.2];
  },
  /** What a walker stands on here, undefined off the paving and its walk. */
  top: (x: number, z: number) => walkHeight(x, z) ?? pavingHeight(x, z),
};

/** Whether the outline's edge i runs along the road survey. */
const joined = (i: number) =>
  DATA.joined.some(([a, b]) => i >= a && i < b) ||
  i === DATA.outline.length - 1;

/** A strip of ground beside every free edge, so a wheel over it still holds. */
function verge() {
  const o = DATA.outline,
    n = o.length;
  let area = 0;
  o.forEach(([x, z], i) => {
    const [u, v] = o[(i + 1) % n];
    area += x * v - u * z;
  });
  const turn = Math.sign(area);
  const positions: number[] = [],
    index: number[] = [];
  const out = o.map((_, i) => {
    let nx = 0,
      nz = 0;
    for (const j of [(i + n - 1) % n, i]) {
      const [ax, az] = o[j],
        [bx, bz] = o[(j + 1) % n],
        long = Math.hypot(bx - ax, bz - az) || 1;
      nx += (turn * (bz - az)) / long;
      nz -= (turn * (bx - ax)) / long;
    }
    const long = Math.hypot(nx, nz) || 1;
    return [nx / long, nz / long];
  });
  for (let i = 0; i < n; i++) {
    if (joined(i)) continue;
    const base = positions.length / 3;
    for (const j of [i, (i + 1) % n]) {
      const [x, z] = o[j],
        y = rimHeight(x, z)!;
      positions.push(x, y - 0.012, z);
      positions.push(
        x + out[j][0] * VERGE_M,
        y - 0.16,
        z + out[j][1] * VERGE_M,
      );
    }
    index.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
  }
  // Wound to face up, whichever way the outline runs.
  if (turn < 0)
    for (let i = 0; i < index.length; i += 3)
      [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
  return geometry(positions, index, 14.47);
}

/** The walk's faces: its kerb beside the road and the drop behind it. */
function faces() {
  const positions: number[] = [],
    index: number[] = [];
  for (const [line, foot] of [
    [DATA.kerb, 0],
    [DATA.back, -0.4],
  ] as const)
    for (let i = 1; i < line.length; i++) {
      const base = positions.length / 3;
      for (const [x, z] of [line[i - 1], line[i]]) {
        const top = walkHeight(x, z) ?? walkRim(x, z);
        positions.push(x, top, z, x, top - 0.15 + foot, z);
      }
      index.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
    }
  return geometry(positions, index, 2);
}
function walkRim(x: number, z: number) {
  const v = DATA.walk.vertices;
  return v.reduce((a, b) =>
    Math.hypot(a[0] - x, a[2] - z) < Math.hypot(b[0] - x, b[2] - z) ? a : b,
  )[1];
}

/** Cut long triangles near the paving short, so they can follow its shape. */
function refine(g: T.BufferGeometry) {
  const names = Object.keys(g.attributes);
  const out = names.map((): number[] => []);
  type Corner = number[][]; // one value of each attribute
  const at = (i: number): Corner =>
    names.map((name) => {
      const a = g.getAttribute(name);
      return Array.from({ length: a.itemSize }, (_, k) => a.getComponent(i, k));
    });
  const p = names.indexOf("position");
  const split = (t: Corner[]) => {
    const long = [0, 1, 2].map((i) =>
      Math.hypot(
        t[i][p][0] - t[(i + 1) % 3][p][0],
        t[i][p][2] - t[(i + 1) % 3][p][2],
      ),
    );
    const i = long.indexOf(Math.max(...long));
    const near = t.some((c) => laid.distance(c[p][0], c[p][2]) < long[i]);
    if (long[i] <= 1 || !near) {
      for (const corner of t)
        corner.forEach((value, a) => out[a].push(...value));
      return;
    }
    const [a, b, c] = [t[i], t[(i + 1) % 3], t[(i + 2) % 3]];
    const mid = a.map((v, k) => v.map((x, j) => (x + b[k][j]) / 2));
    split([a, mid, c]);
    split([mid, b, c]);
  };
  for (let i = 0; i < g.getAttribute("position").count; i += 3)
    split([at(i), at(i + 1), at(i + 2)]);
  names.forEach((name, a) =>
    g.setAttribute(
      name,
      new T.Float32BufferAttribute(out[a], g.getAttribute(name).itemSize),
    ),
  );
}

/** Lay paint drawn for another road down on this paving. */
export function drape(g: T.BufferGeometry, lift = 0.023) {
  const indexed = !!g.index;
  if (indexed) {
    const flat = g.toNonIndexed();
    for (const name of Object.keys(g.attributes))
      g.setAttribute(name, flat.getAttribute(name));
    g.setIndex(null);
  }
  refine(g);
  // The colliders expect an index.
  if (indexed) g.setIndex([...Array(g.getAttribute("position").count).keys()]);
  const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      z = p.getZ(i);
    const y = pavingHeight(x, z);
    if (y !== undefined) p.setY(i, y + lift);
  }
  return g;
}

/** A collision mesh with its triangles over the paving brought onto it. */
export function followPaving(vertices: number[], triangles: number[]) {
  const far: number[] = [],
    near: number[] = [];
  for (let i = 0; i < triangles.length; i += 3) {
    const t = triangles.slice(i, i + 3);
    const x = t.reduce((sum, j) => sum + vertices[j * 3], 0) / 3,
      z = t.reduce((sum, j) => sum + vertices[j * 3 + 2], 0) / 3;
    if (
      x > low[0] - 30 &&
      x < high[0] + 30 &&
      z > low[1] - 30 &&
      z < high[1] + 30
    )
      for (const j of t) near.push(...vertices.slice(j * 3, j * 3 + 3));
    else far.push(...t);
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(near, 3));
  const cut = drape(g, -0.01).getAttribute("position").array;
  const base = vertices.length / 3;
  const all = new Float32Array(vertices.length + cut.length);
  all.set(vertices);
  all.set(cut, vertices.length);
  return {
    vertices: all,
    triangles: new Uint32Array([
      ...far,
      ...Array.from({ length: cut.length / 3 }, (_, i) => base + i),
    ]),
  };
}

/** The traced paint, laid on the paving. */
function paintGeometry() {
  const height = (x: number, z: number) =>
    pavingHeight(x, z) ?? rimHeight(...nearest(x, z)) ?? 0;
  const nearest = (x: number, z: number): [number, number] => {
    const p = toOutline(x, z);
    return [p.x, p.z];
  };
  const paint = roadPaint(height, 0.023);
  for (const { points, widthM } of DATA.paint.lines)
    paint.line(points as [number, number][], { width: widthM });
  for (const { at, to } of DATA.paint.arrows)
    paint.arrow(at as [number, number], [to[0] - at[0], to[1] - at[1]], "S");
  return paint.geometry();
}

/** The mouth of the 追坂 tunnel: a concrete face, dark within, and shut. */
function portal() {
  const [a, b] = DATA.portal.map(([x, z]) => new T.Vector3(x, 0, z));
  a.y = rimHeight(a.x + 0.3, a.z + 0.3) ?? rimHeight(a.x, a.z)!;
  b.y = rimHeight(b.x - 0.3, b.z - 0.3) ?? rimHeight(b.x, b.z)!;
  const across = b.clone().sub(a).setY(0),
    width = across.length();
  across.normalize();
  // Into the hill.
  const inward = new T.Vector3(across.z, 0, -across.x);
  if (inward.x < 0) inward.negate();
  const floor = (a.y + b.y) / 2,
    yaw = Math.atan2(-across.z, across.x);
  const box = (
    s: number,
    y: number,
    deep: number,
    wide: number,
    tall: number,
    thick: number,
  ) =>
    new T.BoxGeometry(wide, tall, thick)
      .rotateY(yaw)
      .translate(
        a.x + across.x * s + inward.x * deep,
        floor + y,
        a.z + across.z * s + inward.z * deep,
      );
  const concrete = [
    box(-1.2, 3.2, 0.5, 2.4, 7.4, 1),
    box(width + 1.2, 3.2, 0.5, 2.4, 7.4, 1),
    box(width / 2, 5.9, 0.5, width + 4.8, 2, 1),
  ];
  const dark = [box(width / 2, 2.4, 3, width, 5.2, 0.2)];
  const red: T.BufferGeometry[] = [],
    white: T.BufferGeometry[] = [];
  const n = Math.round(width / 1.2);
  for (let i = 0; i < n; i++)
    (i % 2 ? white : red).push(
      box(((i + 0.5) * width) / n, 0.8, -1.2, width / n, 0.3, 0.12),
    );
  const barriers = [
    {
      p: a
        .clone()
        .lerp(b, 0.5)
        .addScaledVector(inward, -1.2)
        .setY(floor + 0.45),
      angle: Math.atan2(across.x, across.z),
      length: width + 0.4,
    },
  ];
  return { concrete, dark, red, white, barriers };
}

export function interchange() {
  return {
    paving: mesh(DATA.paving),
    verge: verge(),
    walk: mesh(DATA.walk),
    faces: faces(),
    paint: paintGeometry(),
    portal: portal(),
    /** Where trees and houses may not stand. */
    areas: [DATA.outline, [...DATA.kerb, ...[...DATA.back].reverse()]],
  };
}
