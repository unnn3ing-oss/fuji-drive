import { rise, type Crossfall } from "./crossfall";
// Surfaces and paint where the bridge meets the lakeshore roads. Outlines are
// in rules.ts.
import * as T from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { flat, inPolygon, type Path } from "./network";
import {
  LINES,
  roadPaint,
  snapLines,
  paintedIntervals,
} from "./roadpaint";
import { northPaint } from "./northpaint";
import { roadPavement } from "./roadside";
import { fromSouth, NORTH, northAt, SOUTH, type Point } from "./rules";

type Height = (x: number, z: number) => number;

/** Height of the nearest road surface. */
export function roadHeight(paths: Path[]): Height {
  const nearest = abreast(paths);
  return (x, z) => {
    let best = Infinity,
      y = 0;
    nearest(x, z, (d, h) => {
      if (d >= best) return;
      best = d;
      y = h;
    });
    return y;
  };
}

/** Visits every piece of road near a place: how far off, and how high there. */
function abreast(paths: Path[]) {
  // Segments by 40 m cell, so a search looks only at its neighbours.
  const cells = new Map<
    number,
    [T.Vector3, T.Vector3, number, Crossfall?, Crossfall?][]
  >();
  for (const [k, { pts, closed, slopes }] of paths.entries())
    for (let i = 0; i < pts.length - (closed ? 0 : 1); i++) {
      const a = pts[i],
        key = Math.floor(a.x / 40) * 100000 + Math.floor(a.z / 40);
      if (!cells.has(key)) cells.set(key, []);
      const next = (i + 1) % pts.length;
      cells.get(key)!.push([a, pts[next], k, slopes?.[i], slopes?.[next]]);
    }
  return (
    x: number,
    z: number,
    visit: (distance: number, height: number, path: number) => void,
    widest = Infinity, // how far to the side a road's tilt carries on
  ) => {
    const i = Math.floor(x / 40),
      j = Math.floor(z / 40);
    for (let u = i - 1; u <= i + 1; u++)
      for (let v = j - 1; v <= j + 1; v++)
        for (const [a, b, k, from, to] of cells.get(u * 100000 + v) ?? []) {
          const p = b.x - a.x,
            q = b.z - a.z;
          const t = Math.min(
            1,
            Math.max(0, ((x - a.x) * p + (z - a.z) * q) / (p * p + q * q || 1)),
          );
          const d = Math.hypot(x - a.x - p * t, z - a.z - q * t);
          const w = T.MathUtils.clamp(
            ((x - a.x) * q - (z - a.z) * p) / (Math.hypot(p, q) || 1),
            -widest,
            widest,
          );
          const h = T.MathUtils.lerp(a.y + rise(from, w), b.y + rise(to, w), t);
          visit(d, h, k);
        }
  };
}

/** The outlines of both junctions as map polygons. */
export function junctionAreas(south: { x: number; z: number }) {
  return [
    NORTH.pad,
    NORTH.gore,
    SOUTH.pad.map((p) => fromSouth(south, p)),
    NORTH.widen,
  ];
}

/** The paved surfaces of both junctions, with what lies under the islands. */
/**
 * Height for the south junction's paving and paint. The roads slope through it,
 * so the paving runs smoothly from one to the next, and over any road's own
 * ribbon. At the north-west corner a higher road is farther off.
 */
export function southHeight(
  paths: Path[],
  south: { x: number; z: number },
): Height {
  const visit = abreast(paths),
    [cx, cz] = fromSouth(south, [-20, -5]);
  return (x, z) => {
    const roads: { d: number; h: number }[] = [];
    visit(
      x,
      z,
      (d, h, k) => {
        if (!(roads[k]?.d <= d)) roads[k] = { d, h };
      },
      6,
    );
    const reach = Math.hypot(x - cx, z - cz) < 9 ? 6 : 4.2;
    let sum = 0,
      weights = 0,
      top = -Infinity;
    // Skips the holes left by roads out of sight.
    roads.forEach(({ d, h }) => {
      const weight = 1 / (d ** 4 + 0.01);
      sum += h * weight;
      weights += weight;
      if (d < reach) top = Math.max(top, h);
    });
    return Math.max(sum / weights, top);
  };
}

export function junctionSurfaces(
  south: { x: number; z: number },
  height: Height,
  over = height, // for the south junction, where another road runs higher
) {
  const areas = junctionAreas(south);
  return [...areas, ...NORTH.fill].map((outline, i) =>
    area(outline, i === 2 ? over : height, i < areas.length ? -0.006 : -0.009),
  );
}

/** A flat area following the road heights, with its edge every 3 m. */
export function area(outline: Point[], height: Height, lift = -0.006) {
  const edge: T.Vector2[] = [];
  outline.forEach(([x, z], i) => {
    const [u, v] = outline[(i + 1) % outline.length];
    const steps = Math.ceil(Math.hypot(u - x, v - z) / 3);
    for (let k = 0; k < steps; k++)
      edge.push(
        new T.Vector2(x + ((u - x) * k) / steps, z + ((v - z) * k) / steps),
      );
  });
  let triangles = T.ShapeUtils.triangulateShape(edge, []).map(([a, b, c]) => {
    const p = edge[a],
      q = edge[b],
      r = edge[c];
    // Wind every triangle to face up.
    return (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x) > 0
      ? [p, r, q]
      : [p, q, r];
  });
  // Halve long edges until the surface can follow the roads under it. Both
  // triangles on an edge split it alike, so no seam opens; a long thin outline
  // does not get its short edges split along with its long ones.
  const long = (p: T.Vector2, q: T.Vector2) => p.distanceTo(q) > 5;
  const mid = (p: T.Vector2, q: T.Vector2) => p.clone().lerp(q, 0.5);
  for (let split = true; split;) {
    split = false;
    triangles = triangles.flatMap((t) => {
      const cut = t.map((p, i) => long(p, t[(i + 1) % 3]));
      const cuts = cut.filter(Boolean).length;
      if (!cuts) return [t];
      split = true;
      // Turned so that a cut edge comes first, and an uncut one last.
      let k = 0;
      while (!cut[k] || (cuts === 2 && cut[(k + 2) % 3])) k++;
      const [a, b, c] = [0, 1, 2].map((i) => t[(k + i) % 3]);
      const ab = mid(a, b),
        bc = mid(b, c),
        ca = mid(c, a);
      if (cuts === 1)
        return [
          [a, ab, c],
          [ab, b, c],
        ];
      if (cuts === 2)
        return [
          [ab, b, bc],
          ...(a.distanceTo(bc) < ab.distanceTo(c)
            ? [
                [a, ab, bc],
                [a, bc, c],
              ]
            : [
                [a, ab, c],
                [ab, bc, c],
              ]),
        ];
      return [
        [a, ab, ca],
        [ab, b, bc],
        [ca, bc, c],
        [ab, bc, ca],
      ];
    });
  }
  const position: number[] = [],
    uv: number[] = [],
    color: number[] = [],
    index: number[] = [],
    seen = new Map<string, number>();
  for (const p of triangles.flat()) {
    const key = p.x.toFixed(3) + "," + p.y.toFixed(3);
    if (!seen.has(key)) {
      seen.set(key, position.length / 3);
      position.push(p.x, height(p.x, p.y) + lift, p.y);
      uv.push(p.x / 3, p.y / 3);
      color.push(0.93, 0.93, 0.93);
    }
    index.push(seen.get(key)!);
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(position, 3));
  g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  g.setAttribute("color", new T.Float32BufferAttribute(color, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** White paint as unit boxes, gathered into one instanced mesh. */
export function painter(height: Height, lift = 0.025) {
  const out: T.Matrix4[] = [];
  function bar(a: Point, b: Point, width: number) {
    // Laid in short pieces, so a long stripe does not cut under a crown.
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]),
      steps = Math.ceil(length / 2);
    const at = (k: number): Point => [
      a[0] + ((b[0] - a[0]) * k) / steps,
      a[1] + ((b[1] - a[1]) * k) / steps,
    ];
    for (let k = 0; k < steps; k++) piece(at(k), at(k + 1), width);
  }
  function piece(a: Point, b: Point, width: number) {
    const p = new T.Vector3(a[0], height(...a) + lift, a[1]),
      q = new T.Vector3(b[0], height(...b) + lift, b[1]);
    const way = q.clone().sub(p),
      length = way.length();
    if (length < 0.05) return;
    out.push(
      new T.Matrix4().compose(
        p.lerp(q, 0.5),
        new T.Quaternion().setFromUnitVectors(
          new T.Vector3(0, 0, 1),
          way.normalize(),
        ),
        new T.Vector3(width, 0.008, length),
      ),
    );
  }
  /** A line through the points, broken into dashes when `dash` is given. */
  function line(points: Point[], width = 0.14, dash = 0) {
    let along = 0;
    points.slice(1).forEach((b, i) => {
      const a = points[i],
        length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const at = (s: number): Point => [
        a[0] + ((b[0] - a[0]) * s) / length,
        a[1] + ((b[1] - a[1]) * s) / length,
      ];
      for (const [from, to] of paintedIntervals(along, length, {
        width,
        dash,
      })) {
        const steps = Math.ceil((to - from) / 3);
        for (let k = 0; k < steps; k++)
          bar(
            at(from + ((to - from) * k) / steps),
            at(from + ((to - from) * (k + 1)) / steps),
            width,
          );
      }
      along += length;
    });
  }
  /** The parts of the segment a-b that lie inside the outline. */
  function clipped(
    a: Point,
    b: Point,
    outline: Point[],
    width: number,
    least = 0,
  ) {
    const u = b[0] - a[0],
      v = b[1] - a[1],
      cuts = [0, 1];
    outline.forEach(([x, z], i) => {
      const [p, q] = outline[(i + 1) % outline.length],
        e = p - x,
        f = q - z,
        d = u * f - v * e;
      if (Math.abs(d) < 1e-9) return;
      const t = ((x - a[0]) * f - (z - a[1]) * e) / d,
        s = ((x - a[0]) * v - (z - a[1]) * u) / d;
      if (t > 0 && t < 1 && s >= 0 && s <= 1) cuts.push(t);
    });
    cuts.sort((m, n) => m - n);
    // Square bar ends would stick out past a slanting outline.
    const inset = width / 2 / Math.hypot(u, v);
    for (let i = 1; i < cuts.length; i++) {
      const t = (cuts[i - 1] + cuts[i]) / 2;
      // Only ends cut by the outline are pulled in.
      const from = cuts[i - 1] + (i > 1 ? inset : 0),
        to = cuts[i] - (i < cuts.length - 1 ? inset : 0);
      if (
        (to - from) * Math.hypot(u, v) > least &&
        inPolygon(a[0] + u * t, a[1] + v * t, outline)
      )
        bar(
          [a[0] + u * from, a[1] + v * from],
          [a[0] + u * to, a[1] + v * to],
          width,
        );
    }
  }
  const close = (outline: Point[], width = 0.15) =>
    line([...outline, outline[0]], width);
  /** A hatched zone (導流帯): solid outline, parallel diagonal stripes. */
  function hatch(outline: Point[], angle: number, gap = 1.3, width = 0.45) {
    const u = Math.sin(angle),
      v = Math.cos(angle);
    const offsets = outline.map(([x, z]) => x * v - z * u);
    const x0 = outline[0][0],
      z0 = outline[0][1];
    for (
      let c = Math.min(...offsets) + gap;
      c < Math.max(...offsets);
      c += gap
    ) {
      const k = c - (x0 * v - z0 * u),
        middle: Point = [x0 + k * v, z0 - k * u];
      clipped(
        [middle[0] - u * 80, middle[1] - v * 80],
        [middle[0] + u * 80, middle[1] + v * 80],
        outline,
        width,
      );
    }
    close(outline);
  }
  /** Chevrons with their points towards the approaching traffic. */
  function chevrons(outline: Point[], tip: Point, way: Point, gap = 2) {
    const heading = Math.atan2(way[0], way[1]);
    for (let d = 1.5; d < 40; d += gap) {
      const a: Point = [tip[0] + way[0] * d, tip[1] + way[1] * d];
      for (const turn of [-0.8, 0.8])
        clipped(
          a,
          [
            a[0] + Math.sin(heading + turn) * 14,
            a[1] + Math.cos(heading + turn) * 14,
          ],
          outline,
          0.45,
          0.8,
        );
    }
  }
  return { out, bar, line, hatch, chevrons };
}

export function junctions(
  scene: T.Scene,
  material: T.Material,
  grass: T.Material,
  paths: Path[],
  centers: T.Vector3[],
  open137: Point[][] = [], // paving elsewhere that no link's edge line crosses
) {
  const [ring, , , , bypass] = paths;
  const height = roadHeight(paths);
  const south = { x: centers[1].x, z: centers[1].z };
  const areas = junctionAreas(south);
  const over = southHeight(paths, south);
  const slabs = junctionSurfaces(south, height, over);
  scene.add(new T.Mesh(mergeGeometries(slabs), material));
  for (const path of paths.slice(2)) {
    const mesh = new T.Mesh(roadPavement(path), material);
    mesh.position.y = -0.003;
    scene.add(mesh);
  }
  const paint = painter(height);

  // Solid lines are gathered first, so that ends meeting each other or the
  // side of another line are joined.
  const north = northPaint(paths, centers[0], open137);
  const solid: Point[][] = [...north.solid];
  const dashes = roadPaint(height);
  for (const guide of north.guides) dashes.line(guide, LINES.northGuide);
  for (const bar of north.bars) dashes.line(bar, { width: 0.45 });
  // The road edge lines on both sides frame the gore; only its base is drawn.
  paint.chevrons(NORTH.gore, NORTH.gore[0], [-0.55, 0.835]);
  // The long hatched strip on the right of the bypass, pointed at both ends.
  const run = bypass.pts
    .map((p, i) => ({ p, s: bypass.side[i] }))
    .filter(({ p }) => p.z > NORTH.strip[0] && p.z < NORTH.strip[1]);
  const offset = (k: number): Point[] =>
    run.map(({ p, s }, i) => {
      const w = -2.6 + k * 0.8 * Math.min(1, i / 2, (run.length - 1 - i) / 2);
      return [p.x + s.x * w, p.z + s.z * w];
    });
  paint.hatch(
    [...offset(-1), ...offset(1).reverse().slice(1, -1)],
    Math.atan2(-0.34, 0.94) - 0.8,
    1.4,
    0.35,
  );

  // South junction: hatched zones, stop line and zebra crossing.
  const at = (t: number, w: number) => fromSouth(south, [t, w]);
  const southPaint = painter(over, 0.045);
  for (const { outline, lean } of SOUTH.hatches)
    southPaint.hatch(
      outline.map((p) => fromSouth(south, p)),
      Math.atan2(-0.565, 0.825) + lean,
      1.4,
      0.45,
    );
  const outline = SOUTH.pad.map((p) => fromSouth(south, p));
  // Outer edges only: the two ends are the mouths of the road.
  solid.push(outline.slice(0, SOUTH.northWest));
  // The south-east edge breaks where the side road's zebra meets it.
  const se = SOUTH.pad.slice(SOUTH.northWest);
  for (const part of [se.filter(([t]) => t > 19), se.filter(([t]) => t < 7)])
    solid.push(part.map((p) => fromSouth(south, p)));
  southPaint.bar(at(SOUTH.stopLine, 1.2), at(SOUTH.stopLine, 8.9), 0.45);
  southPaint.bar(at(SOUTH.northStop, -3.4), at(SOUTH.northStop, 1.3), 0.45);
  // The ring crosses here and gives way: a stop line on each of its arms.
  let node = 0;
  ring.pts.forEach((p, i) => {
    if (flat(p, centers[1]) < flat(ring.pts[node], centers[1])) node = i;
  });
  for (const k of SOUTH.sideStop) {
    const i = node + Math.round(k / 3),
      p = ring.pts[i],
      s = ring.side[i],
      // The left half for traffic heading to the node.
      left = k < 0 ? 1 : -1;
    paint.bar(
      [p.x + s.x * 0.15 * left, p.z + s.z * 0.15 * left],
      [p.x + s.x * 3.3 * left, p.z + s.z * 3.3 * left],
      LINES.stopLine.width,
    );
  }
  // Zebra, from kerb to kerb; the bars shorten at the south-east corner.
  for (let w = -5.3; w <= 10.6; w += 0.9)
    southPaint.bar(
      at(SOUTH.crossing - 2.2, w),
      at(SOUTH.crossing + Math.min(2.2, (10.9 - w) * 1.6 - 2.2), w),
      0.45,
    );

  paint.out.push(...southPaint.out);

  for (const { outline, along } of north.zones)
    dashes.hatch(outline, along, { pitch: 1.4 });
  for (const stroke of snapLines(solid, 0.6)) dashes.line(stroke, LINES.edge);
  scene.add(
    new T.Mesh(
      dashes.geometry(),
      new T.MeshBasicMaterial({ vertexColors: true }),
    ),
  );

  const mesh = new T.InstancedMesh(
    new T.BoxGeometry(),
    new T.MeshBasicMaterial({ color: 0xf9f4dc }),
    paint.out.length,
  );
  paint.out.forEach((m, i) => mesh.setMatrixAt(i, m));
  scene.add(mesh);
  islands(scene, grass, height);
  // The gravel corner: a grass bed in the middle of crushed stone.
  const stone = new T.MeshLambertMaterial({ color: 0x77776f });
  scene.add(new T.Mesh(area(NORTH.gravel, height, 0.14), stone));
  const bed = Array.from({ length: 16 }, (_, i): Point => {
    const [x, z] = northAt(27, 11),
      a = (i / 16) * Math.PI * 2;
    return [x + Math.cos(a) * 3.2, z + Math.sin(a) * 2.4];
  });
  scene.add(new T.Mesh(area(bed, height, 0.165), grass));
  kerbRing(scene, NORTH.gravel, height);
  // Unseen ground just past the south junction's kerbs, so a wheel that
  // strays over one still has something under it before the fence.
  const shoulder = area(
    SOUTH.pad.map(([t, w], i) =>
      fromSouth(south, [t, w + (i < SOUTH.northWest ? -1.5 : 1.5)]),
    ),
    over,
    -0.03,
  );
  // For the colliders only: nothing counts it as paving.
  shoulder.userData.unseen = true;
  slabs.push(shoulder);
  return slabs;
}

/** A kerb stone face round an outline. */
function kerbRing(scene: T.Scene, outline: Point[], height: Height) {
  const kerbs: number[] = [];
  outline.forEach(([x, z], i) => {
    const [u, v] = outline[(i + 1) % outline.length];
    const a = height(x, z),
      b = height(u, v);
    kerbs.push(
      ...[x, a - 0.1, z, u, b - 0.1, v, x, a + 0.19, z],
      ...[x, a + 0.19, z, u, b - 0.1, v, u, b + 0.19, v],
    );
  });
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(kerbs, 3));
  g.computeVertexNormals();
  scene.add(
    new T.Mesh(
      g,
      new T.MeshLambertMaterial({ color: 0xb9b7ae, side: T.DoubleSide }),
    ),
  );
}

/** Raised islands: a pale kerb round a grass top. */
function islands(scene: T.Scene, grass: T.Material, height: Height) {
  const kerbs: number[] = [],
    tops: T.BufferGeometry[] = [];
  for (const outline of NORTH.islands) {
    const top = area(outline, height, 0.16);
    const uv = top.getAttribute("uv");
    for (let i = 0; i < uv.count; i++)
      uv.setXY(i, (uv.getX(i) * 3) / 14.47, (uv.getY(i) * 3) / 14.47);
    tops.push(top);
    outline.forEach(([x, z], i) => {
      const [u, v] = outline[(i + 1) % outline.length];
      const a = height(x, z),
        b = height(u, v);
      kerbs.push(
        ...[x, a - 0.1, z, u, b - 0.1, v, x, a + 0.19, z],
        ...[x, a + 0.19, z, u, b - 0.1, v, u, b + 0.19, v],
      );
    });
  }
  scene.add(new T.Mesh(mergeGeometries(tops), grass));
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(kerbs, 3));
  g.computeVertexNormals();
  scene.add(
    new T.Mesh(
      g,
      new T.MeshLambertMaterial({ color: 0xb9b7ae, side: T.DoubleSide }),
    ),
  );
}
