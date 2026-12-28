import { rise, type Crossfall } from "./crossfall";
// Surfaces and paint where the bridge meets the lakeshore roads. Outlines are
// in rules.ts.
import * as T from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { flat, inPolygon, roadway, type Path } from "./network";
import {
  LINES,
  WHITE,
  roadPaint,
  snapLines,
  paintedIntervals,
} from "./roadpaint";
import { roadPaintData } from "./northpaint";
import { buildPaint } from "./paintdraw";
import * as R from "./paintrecord";
import { roadPavement } from "./roadside";
import { ISLAND_TOP, WALK_TOP } from "./northdata";
import { fromSouth, NORTH, SOUTH, type Point } from "./rules";

type Height = (x: number, z: number) => number;

/** The nearest road surface: how far off, and how high there; none within the
 * cells looked at gives nothing. */
export function nearRoad(paths: Path[]) {
  const nearest = abreast(paths);
  return (x: number, z: number) => {
    let found: { d: number; h: number } | undefined;
    nearest(x, z, (d, h) => {
      if (!(found && found.d <= d)) found = { d, h };
    });
    return found;
  };
}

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
// The height of a road's paint beside its centre line, for edited lines.
R.useRoadSurface((path) => {
  const near = nearRoad([path]);
  return (x, z) => near(x, z)?.h;
});

export function junctionAreas(south: { x: number; z: number }) {
  return [
    NORTH.paving,
    ...SOUTH.paving.map((part) => part.map((p) => fromSouth(south, p))),
  ];
}

const FADE = 1.5; // metres over which a road's tilt gives way past its edge
/**
 * Height for the junctions' paving and paint. The roads slope through them,
 * so the paving runs smoothly from one to the next, and over any road's own
 * ribbon. At the south one's north-west corner a higher road is farther off.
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
    // At the north one the scanned roads keep their tilt to their very edges,
    // and past them fade into one surface.
    const away = Math.hypot(x - cx, z - cz);
    const [reach, fade] = away < 9 ? [6, 0] : away < 100 ? [4.2, 0] : [5, FADE];
    let sum = 0,
      weights = 0;
    // Skips the holes left by roads out of sight.
    roads.forEach(({ d, h }) => {
      const weight = 1 / (d ** 4 + 0.01);
      sum += h * weight;
      weights += weight;
    });
    const mean = sum / weights;
    let top = mean;
    roads.forEach(({ d, h }) => {
      const share = fade
        ? 1 - T.MathUtils.smoothstep(d, reach, reach + fade)
        : +(d < reach);
      top = Math.max(top, mean + (h - mean) * share);
    });
    return top;
  };
}

/** The paved surfaces of both junctions, with what lies under the islands. */
export function junctionSurfaces(
  south: { x: number; z: number },
  _nearest: Height,
  over: Height, // southHeight(): the roads tilt, each its own way
) {
  return junctionAreas(south).map((outline, i) =>
    area(outline, over, -0.006, i ? 5 : 3),
  );
}

/**
 * The north junction's ground: `under` is the paving's height wherever it or
 * its walk lies, and 4 m around; `top` that of what one stands on there.
 */
export function northGround(paths: Path[]) {
  const over = southHeight(paths, { x: 0, z: 0 });
  const { inner, outer } = NORTH.walk;
  const walk = [...inner, ...[...outer].reverse()];
  // The walk is level across, at its kerb.
  const kerb = (x: number, z: number) => {
    let best = Infinity,
      at: Point = inner[0];
    inner.slice(1).forEach(([c, d], i) => {
      const [a, b] = inner[i],
        u = c - a,
        v = d - b;
      const t = T.MathUtils.clamp(
        ((x - a) * u + (z - b) * v) / (u * u + v * v),
        0,
        1,
      );
      const gap = Math.hypot(x - a - u * t, z - b - v * t);
      if (gap < best) [best, at] = [gap, [a + u * t, b + v * t]];
    });
    return over(...at);
  };
  const xs = NORTH.paving.map(([x]) => x),
    zs = NORTH.paving.map(([, z]) => z);
  const box = [
    Math.min(...xs) - 6,
    Math.max(...xs) + 6,
    Math.min(...zs) - 6,
    Math.max(...zs) + 6,
  ];
  const far = (x: number, z: number) =>
    x < box[0] || x > box[1] || z < box[2] || z > box[3];
  const near = roadway([], [NORTH.paving, walk]);
  return {
    under: (x: number, z: number) =>
      far(x, z) || !near(x, z, 4) ? undefined : over(x, z),
    top(x: number, z: number) {
      if (far(x, z) || !near(x, z)) return undefined;
      if (inPolygon(x, z, walk)) return kerb(x, z) + WALK_TOP;
      const raised = [...NORTH.islands, NORTH.gravel].some((o) =>
        inPolygon(x, z, o),
      );
      return over(x, z) + (raised ? ISLAND_TOP : 0);
    },
  };
}

/** A flat area following the road heights, with its edge every 3 m. */
export function area(
  outline: Point[],
  height: Height,
  lift = -0.006,
  longest = 5, // metres of an edge inside it
) {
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
  const long = (p: T.Vector2, q: T.Vector2) => p.distanceTo(q) > longest;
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
  /** Under this name what is painted is taken down (paintrecord.ts). */
  let source: string | undefined;
  const tag = (name?: string) => {
    source = name;
  };
  /** Whether an edit takes the place of this line of paint. */
  const claim = (points: Point[], width: number, dash = 0) =>
    !!source &&
    R.watching() &&
    R.claim(
      source,
      R.trailOf(points, (x, z) => height(x, z) + lift),
      { width, color: WHITE, ...(dash ? { dash, gap: dash } : {}) },
      height,
    );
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
    if (claim(points, width, dash)) return;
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
      ) {
        const ends: [Point, Point] = [
          [a[0] + u * from, a[1] + v * from],
          [a[0] + u * to, a[1] + v * to],
        ];
        if (source) R.bar(source, ends, width, WHITE);
        bar(...ends, width);
      }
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
  return { out, bar, line, hatch, tag, claim };
}

export function junctions(
  scene: T.Scene,
  material: T.Material,
  grass: T.Material,
  paths: Path[],
  centers: T.Vector3[],
) {
  const [ring] = paths;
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

  // The north junction's and Route 137's paint, from the data file.
  const north = buildPaint(roadPaintData(paths[0]), over);

  // Solid lines are gathered first, so that ends meeting each other or the
  // side of another line are joined.
  const solid: Point[][] = [];
  const dashes = roadPaint(height);

  // South junction: hatched zones, stop line and zebra crossing.
  const at = (t: number, w: number) => fromSouth(south, [t, w]);
  const southPaint = painter(over, 0.045);
  southPaint.tag("south/hatch");
  for (const { outline, lean } of SOUTH.hatches)
    southPaint.hatch(
      outline.map((p) => fromSouth(south, p)),
      Math.atan2(-0.565, 0.825) + lean,
      1.4,
      0.45,
    );
  const outline = SOUTH.pad.map((p) => fromSouth(south, p));
  // Outer edges only: the two ends are the mouths of the road.
  // Past the crossing the north-west line keeps off the kerb.
  solid.push(
    outline
      .slice(0, SOUTH.northWest)
      .filter((_, i) => SOUTH.pad[i][0] < SOUTH.crossing + 2),
  );
  // The south-east edge breaks where the side road's zebra meets it.
  const se = SOUTH.pad.slice(SOUTH.northWest);
  for (const part of [se.filter(([t]) => t > 19), se.filter(([t]) => t < 7)])
    solid.push(part.map((p) => fromSouth(south, p)));
  const { centre, edge, bars, arrows } = SOUTH.beyond;
  const there = roadPaint(over, 0.03);
  there.tag("south/beyond");
  const place = (p: Point) => fromSouth(south, p);
  there.line(centre.map(place), LINES.noPassing);
  there.line(edge.map(place), LINES.edge);
  for (const bar of bars) there.line(bar.map(place), { width: 0.45 }, "bar");
  for (const { ways, from, to } of arrows) {
    const [a, b] = [place(from), place(to)];
    there.arrow(a, [b[0] - a[0], b[1] - a[1]], ways);
  }
  southPaint.tag("south/stop");
  for (const ends of [
    [at(SOUTH.stopLine, 1.2), at(SOUTH.stopLine, 8.9)],
    [at(SOUTH.northStop, -3.4), at(SOUTH.northStop, 1.3)],
  ] as [Point, Point][])
    if (!southPaint.claim(ends, 0.45)) southPaint.bar(...ends, 0.45);
  paint.tag("south/ring-stop");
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
    const ends: [Point, Point] = [
      [p.x + s.x * 0.15 * left, p.z + s.z * 0.15 * left],
      [p.x + s.x * 3.3 * left, p.z + s.z * 3.3 * left],
    ];
    if (!paint.claim(ends, LINES.stopLine.width))
      paint.bar(...ends, LINES.stopLine.width);
  }
  // Zebra, from kerb to kerb; the bars shorten at the south-east corner.
  for (let w = -5.3; w <= 10.6; w += 0.9) {
    const ends: [Point, Point] = [
      at(SOUTH.crossing - 2.2, w),
      at(SOUTH.crossing + Math.min(2.2, (10.9 - w) * 1.6 - 2.2), w),
    ];
    R.bar("south/zebra", ends, 0.45, WHITE);
    southPaint.bar(...ends, 0.45);
  }

  paint.out.push(...southPaint.out);

  dashes.tag("south/edge");
  for (const stroke of snapLines(solid, 0.6)) dashes.line(stroke, LINES.edge);
  scene.add(
    new T.Mesh(
      mergeGeometries([
        dashes.geometry(),
        north.traced,
        north.faded,
        there.geometry(),
      ]),
      new T.MeshBasicMaterial({ vertexColors: true }),
    ),
  );

  scene.add(
    new T.Mesh(north.edge, new T.MeshBasicMaterial({ vertexColors: true })),
  );

  const mesh = new T.InstancedMesh(
    new T.BoxGeometry(),
    new T.MeshBasicMaterial({ color: 0xf9f4dc }),
    paint.out.length,
  );
  paint.out.forEach((m, i) => mesh.setMatrixAt(i, m));
  scene.add(mesh);
  islands(scene, grass, over);
  slabs.push(...unseenGround(south, over));
  return slabs;
}

/** Ground for the colliders only, past the kerbs: nothing counts it as paving. */
export function unseenGround(south: { x: number; z: number }, over: Height) {
  // Just past the south junction's kerbs, so a wheel that strays over one still
  // has something under it before the fence.
  const shoulder = area(
    SOUTH.pad.map(([t, w], i) =>
      fromSouth(south, [t, w + (i < SOUTH.northWest ? -1.5 : 1.5)]),
    ),
    over,
    -0.03,
  );
  // Likewise under the lake walk, up to its rail, and past the north
  // junction's edge under the hill, where the roads' own verges stop.
  const { inner, outer } = NORTH.walk;
  const bank = area([...inner, ...[...outer].reverse()], over, -0.03);
  const rim = skirt(NORTH.paving, NORTH.hill, 1.6, over, -0.03);
  for (const slab of [shoulder, bank, rim]) slab.userData.unseen = true;
  return [shoulder, bank, rim];
}

/** The outline moved inwards by `by` metres. */
function inset(outline: Point[], by: number): Point[] {
  const n = outline.length;
  const turn = Math.sign(
    outline.reduce((sum, [x, z], i) => {
      const [u, v] = outline[(i + 1) % n];
      return sum + x * v - u * z;
    }, 0),
  );
  return outline.map(([x, z], i) => {
    const [a, b] = outline[(i + n - 1) % n],
      [c, d] = outline[(i + 1) % n];
    const e = Math.hypot(x - a, z - b) || 1,
      f = Math.hypot(c - x, d - z) || 1;
    const u = (x - a) / e + (c - x) / f,
      v = (z - b) / e + (d - z) / f,
      length = Math.hypot(u, v) || 1;
    return [x - ((v * turn) / length) * by, z + ((u * turn) / length) * by];
  });
}

/** A band of ground outside the `part` of an outline, `wide` metres across. */
function skirt(
  outline: Point[],
  part: Point[],
  wide: number,
  height: Height,
  lift: number,
) {
  const outer = inset(outline, -wide),
    n = outline.length;
  const g = new T.BufferGeometry();
  g.setAttribute(
    "position",
    new T.Float32BufferAttribute(
      [...outline, ...outer].flatMap(([x, z], i) => [
        x,
        // Level across, so that it meets the paving's edge.
        height(...outline[i % n]) + lift,
        z,
      ]),
      3,
    ),
  );
  g.setIndex(
    outline.flatMap((_, i) => {
      const j = (i + 1) % n;
      if (!part.includes(outline[i]) || !part.includes(outline[j])) return [];
      return [i, j, n + j, i, n + j, n + i];
    }),
  );
  return g;
}

/**
 * The raised parts of the north junction: a kerb with a stone top round planted
 * islands, and round the paved corner with its two beds.
 */
function islands(scene: T.Scene, grass: T.Material, height: Height) {
  const kerbs: number[] = [],
    planted: T.BufferGeometry[] = [],
    TOP = ISLAND_TOP + 0.035;
  const quad = (a: number[], b: number[], c: number[], d: number[]) =>
    kerbs.push(...a, ...b, ...c, ...a, ...c, ...d);
  const kerb = (outline: Point[], base: number) => {
    const inner = inset(outline, 0.15);
    outline.forEach((p, i) => {
      const j = (i + 1) % outline.length,
        q = outline[j];
      const at = ([x, z]: Point, from: Point, y: number) => [
        x,
        height(...from) + y,
        z,
      ];
      quad(at(p, p, base), at(q, q, base), at(q, q, TOP), at(p, p, TOP));
      quad(
        at(p, p, TOP),
        at(q, q, TOP),
        at(inner[j], q, TOP),
        at(inner[i], p, TOP),
      );
    });
  };
  const bed = (outline: Point[], lift: number) => {
    const top = area(outline, height, lift, 3),
      uv = top.getAttribute("uv");
    for (let i = 0; i < uv.count; i++)
      uv.setXY(i, (uv.getX(i) * 3) / 14.47, (uv.getY(i) * 3) / 14.47);
    planted.push(top);
  };
  for (const outline of NORTH.islands) {
    bed(outline, ISLAND_TOP);
    kerb(outline, -0.1);
  }
  kerb(NORTH.gravel, -0.1);
  // The corner's surface is as grey as the road's in the scan's photographs;
  // what it is made of cannot be told.
  scene.add(
    new T.Mesh(
      area(inset(NORTH.gravel, 0.13), height, ISLAND_TOP, 3),
      new T.MeshLambertMaterial({ color: 0x74736c }),
    ),
  );
  for (const outline of Object.values(NORTH.beds))
    bed(outline, ISLAND_TOP + 0.03);
  scene.add(new T.Mesh(mergeGeometries(planted), grass));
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
