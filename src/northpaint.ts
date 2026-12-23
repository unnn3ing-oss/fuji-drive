// Every line and hatched zone of the north junction, as data: junction.ts and
// bridgework.ts draw it, and tools/check-paint.mjs checks it. Places are in
// rules.ts.
import * as T from "three/webgpu";
import {
  flat,
  roadEdge,
  laneDividerAt,
  inPolygon,
  onOtherRoad,
  type Path,
} from "./network";
import { NORTH, northAt, northShift, type Point } from "./rules";

/**
 * Metres from the north node between which a white line and slanted blocks
 * stand beside the bridge's orange centre line (street photos).
 */
export const HATCH = [66, 95];
/** Metres from the node within which the bridge's own lines stop. */
export const MOUTH = 22;
// Where the ring's edge line runs, from its centreline.
const edge = (path: Path, i: number, sign: number) =>
  roadEdge(path, i, sign) - sign * 0.4;

type Span = [number, number];

const xz = (p: T.Vector3): Point => [p.x, p.z];
const offset = (path: Path, i: number, w: number): Point => [
  path.pts[i].x + path.side[i].x * w,
  path.pts[i].z + path.side[i].z * w,
];
const at = ([d, w]: [number, number]) => northAt(d, w);

function nearest(path: Path, [x, z]: Point) {
  const d = (i: number) => Math.hypot(path.pts[i].x - x, path.pts[i].z - z);
  return path.pts.reduce((best, _, i) => (d(i) < d(best) ? i : best), 0);
}

/** A smooth line through the points, a point every metre or so. */
function smooth(points: Point[], closed = false): Point[] {
  const curve = new T.CatmullRomCurve3(
    points.map(([x, z]) => new T.Vector3(x, 0, z)),
    closed,
    "centripetal",
  );
  const out = curve.getSpacedPoints(Math.ceil(curve.getLength())).map(xz);
  out[0] = points[0];
  out[out.length - 1] = points[closed ? 0 : points.length - 1];
  return out;
}

/** The outline moved outwards by `by` metres. */
function grow(outline: Point[], by: number): Point[] {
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
    const e = Math.hypot(x - a, z - b),
      f = Math.hypot(c - x, d - z);
    const u = (x - a) / e + (c - x) / f,
      v = (z - b) / e + (d - z) / f,
      length = Math.hypot(u, v);
    return [x + ((v * turn) / length) * by, z - ((u * turn) / length) * by];
  });
}

/** Solid orange centre line of the bridge, as segments between its points. */
export function centreLine(bridge: Path, node: T.Vector3): Point[][] {
  const out: Point[][] = [];
  const shifted = (i: number) =>
    offset(
      bridge,
      i,
      (laneDividerAt(bridge, i) ?? 0) + northShift(flat(node, bridge.pts[i])),
    );
  for (let i = 0; i < bridge.pts.length - 1; i++)
    if (flat(node, bridge.pts[i]) > MOUTH)
      out.push([shifted(i), shifted(i + 1)]);
  return out;
}

/**
 * Paint in the middle of the widened approach: a solid white line on the lake
 * side of the orange one, parting from it at a point, with slanted blocks
 * between the two that taper away at both ends; then, past the way into the
 * waiting lane, the line parting the two lanes.
 */
export function median(bridge: Path, node: T.Vector3) {
  const d = bridge.pts.map((p) => flat(p, node));
  // The centreline point and hill-ward direction `m` metres from the node.
  const spot = (m: number, w: number): Point => {
    const i = Math.max(
        1,
        d.findIndex((v) => v >= m),
      ),
      t = (m - d[i - 1]) / (d[i] - d[i - 1]);
    const a = offset(bridge, i - 1, w),
      b = offset(bridge, i, w);
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
  const [from, to] = [HATCH[0], HATCH[1] - 2];
  const edge: Point[] = [];
  // Beside the orange line, never on it, where the two come together.
  const side = (m: number) => Math.min(0, northShift(m) - 0.26);
  for (let m = from; m <= to; m += 1) edge.push(spot(m, side(m)));
  const bars: [Point, Point][] = [];
  for (let m = from + 2; m < to; m += 3) {
    // From the white line to just short of the orange one, shortening into
    // the way into the waiting lane.
    let reach = Math.min(northShift(m) - 0.35, (m - from) * 0.25 + 0.3);
    // The orange line has closed in by the outer end of a slanted block.
    while (reach > 0.3 && reach > northShift(m + reach * 0.7) - 0.45)
      reach -= 0.05;
    // Slanted, the outer end away from the junction.
    if (reach > 0.3) bars.push([spot(m, 0.07), spot(m + reach * 0.7, reach)]);
  }
  return {
    edge,
    bars,
    // Open between the two: the way into the waiting lane.
    lane: d
      .map((m, i) => ({ i, m }))
      .filter(({ m }) => m > MOUTH && m <= 52)
      .map(({ i }) => offset(bridge, i, 0)),
  };
}

/** Ring segments whose edge lines are drawn here instead, on each side. */
export function ringSpans(ring: Path) {
  const index = (side: number, p: Point) => {
    const d = (i: number) => {
      const [x, z] = offset(ring, i, edge(ring, i, side));
      return Math.hypot(x - p[0], z - p[1]);
    };
    return ring.pts.reduce((best, _, i) => (d(i) < d(best) ? i : best), 0);
  };
  return {
    // Lake side of the node and on down the leg past the gravel island.
    west: [index(-1, northAt(-23, -5.1)), index(-1, northAt(37, 21.5))] as Span,
    corner: index(-1, northAt(17, 24.8)),
    // Beside the splitter.
    east: [index(1, [1626.5, 549.7]), index(1, [1626.2, 571.7])] as Span,
    // Where the north-east arm's edge line leaves off.
    arm: index(1, northAt(-22, 1.5)),
  };
}

/** Whether the ring's edge line from point i to the next is drawn here. */
export function ringCovered(
  spans: ReturnType<typeof ringSpans>,
  side: number,
  i: number,
) {
  const [a, b] = side < 0 ? spans.west : spans.east;
  return i >= a && i < b;
}

/** Edge lines of the link roads, left open where they run into other roads. */
function linkLines(paths: Path[], areas: Point[][]) {
  const [ring, bridge, slip, stub, bypass] = paths;
  const out: Point[][] = [];
  // The slip's edges belong to the island outlines.
  for (const path of [stub, bypass])
    for (const sign of [-1, 1]) {
      const edge = (i: number) =>
        path.pts[i]
          .clone()
          .addScaledVector(path.side[i], roadEdge(path, i, sign) - sign * 0.4);
      const open = path.pts.map((_, i) => {
        if (!i) return false;
        const m = edge(i - 1).lerp(edge(i), 0.5);
        return (
          !onOtherRoad(m, path, [ring, bridge, slip, stub, bypass]) &&
          !areas.some((o) => inPolygon(m.x, m.z, o))
        );
      });
      let run: Point[] = [];
      for (let i = 1; i <= path.pts.length; i++) {
        // A single piece left between two roads would be a stray stub.
        if (open[i] && (open[i - 1] || open[i + 1])) {
          if (!run.length) run.push(xz(edge(i - 1)));
          run.push(xz(edge(i)));
        } else if (run.length) {
          out.push(run);
          run = [];
        }
      }
    }
  return out;
}

/** The least distance between two bars, sampled along the first. */
function apart([a, b]: [Point, Point], [c, d]: [Point, Point]) {
  const u = d[0] - c[0],
    v = d[1] - c[1];
  return Math.min(
    ...Array.from({ length: 11 }, (_, k) => {
      const x = a[0] + ((b[0] - a[0]) * k) / 10 - c[0],
        z = a[1] + ((b[1] - a[1]) * k) / 10 - c[1];
      const t = Math.min(1, Math.max(0, (x * u + z * v) / (u * u + v * v)));
      return Math.hypot(x - u * t, z - v * t);
    }),
  );
}

/** Slanted bars from the line to the kerb, evenly spaced along the line. */
function bandBars(line: Point[], kerb: Point[], spacing = 1.5) {
  const bars: [Point, Point][] = [];
  // Distance along the ray from p towards (u, v) to the kerb.
  const reach = ([x, z]: Point, u: number, v: number) =>
    kerb.reduce((best, [a, b], i) => {
      const [c, d] = kerb[(i + 1) % kerb.length],
        e = c - a,
        f = d - b,
        det = u * f - v * e;
      const t = ((a - x) * f - (b - z) * e) / det,
        s = ((a - x) * v - (b - z) * u) / det;
      return t > 0 && t < best && s >= 0 && s <= 1 ? t : best;
    }, Infinity);
  let run = 0;
  line.slice(1).forEach((b, i) => {
    const a = line[i],
      length = Math.hypot(b[0] - a[0], b[1] - a[1]),
      u = (b[0] - a[0]) / length,
      v = (b[1] - a[1]) / length;
    for (; run < length; run += spacing) {
      const p: Point = [a[0] + u * run, a[1] + v * run];
      // 50 degrees off the line, towards the island on its right.
      const x = u * 0.64 - v * 0.77,
        z = v * 0.64 + u * 0.77;
      const t = reach(p, x, z) - 0.3;
      if (t < 0.6 || t > 4.2) continue;
      // Where the line bends inwards, a bar that would run into the last one
      // is left out.
      const end: Point = [p[0] + x * t, p[1] + z * t];
      const last = bars[bars.length - 1];
      if (last && apart([p, end], last) < 0.7) continue;
      bars.push([p, end]);
    }
    run -= length;
  });
  return bars;
}

export function northPaint(
  paths: Path[],
  node: T.Vector3,
  open: Point[][] = [], // further paving the link lines stop at
) {
  const [ring, bridge] = paths;
  const spans = ringSpans(ring);
  const mouth = bridge.pts.findIndex((p) => flat(node, p) > MOUTH);
  const bridgeEnd = (w: number) => offset(bridge, mouth, w);
  const links = linkLines(paths, [NORTH.pad, NORTH.gore, NORTH.widen, ...open]);

  const corner = smooth([
    bridgeEnd(3.25 + northShift(flat(node, bridge.pts[mouth]))),
    ...NORTH.corner.map(at),
    offset(ring, spans.corner, edge(ring, spans.corner, -1)),
  ]);
  // Hatching only round the nose, not down the leg.
  const round = corner.slice();
  for (let i = spans.corner + 1; i <= spans.west[1]; i++)
    corner.push(offset(ring, i, edge(ring, i, -1)));

  const lake = smooth([
    bridgeEnd(-3.25),
    ...NORTH.lake.map(at),
    offset(ring, spans.west[0], edge(ring, spans.west[0], -1)),
  ]);

  // One line round the large island, from the arm's edge to the bypass's.
  const [large, splitter] = NORTH.islands;
  const grown = grow(large, 0.35);
  // The south-west side of the island, from its nose to its foot.
  const side = grown
    .slice(
      large.findIndex(([x, z]) => x === 1638 && z === 555.3),
      large.findIndex(([x, z]) => x === 1628 && z === 538.9) + 1,
    )
    .reverse();
  const bypassEnd = links
    .flatMap((l) => [l[0], l[l.length - 1]])
    .reduce((best, p) => {
      const d = ([x, z]: Point) => Math.hypot(x - 1639, z - 556);
      return d(p) < d(best) ? p : best;
    });
  const island = smooth([
    offset(ring, spans.arm, edge(ring, spans.arm, 1)),
    ...NORTH.nose.map(at),
    ...side,
    bypassEnd,
  ]);
  const around = smooth(grow(splitter, 0.3), true);

  const wedge = NORTH.wedge.map(at);
  const middle = median(bridge, node);
  const bend = (a: Point, b: Point, c: Point) =>
    new T.QuadraticBezierCurve(
      new T.Vector2(...a),
      new T.Vector2(...b),
      new T.Vector2(...c),
    )
      .getSpacedPoints(24)
      .map((p): Point => [p.x, p.y]);
  const noseEnd = grown[large.findIndex(([x, z]) => x === 1628 && z === 538.9)];
  const splitterTip = around.reduce((a, b) => (b[1] < a[1] ? b : a));
  const waiting = bridgeEnd(northShift(flat(node, bridge.pts[mouth])));
  return {
    /** White solid lines. */
    solid: [
      ...links,
      corner,
      lake,
      island,
      around,
      NORTH.goreBase,
      middle.lane,
      middle.edge,
    ],
    /** Dashed guides: each starts and ends on a line or a corner of the wedge. */
    guides: [
      // The through lane's right edge, on to the point of the wedge.
      [middle.lane[0], wedge[0]],
      // The two sides of the right turn into the slip.
      bend(wedge[wedge.length - 1], at([-5.2, 2.6]), noseEnd),
      smooth([
        waiting,
        at([12, 3.1]),
        at([5, 3.2]),
        at([0, 4.4]),
        [1622.6, 542.3],
        [1625.3, 545.7],
        splitterTip,
      ]),
    ],
    /** White-bordered hatched zones. */
    zones: [{ outline: wedge, along: [0.72, -0.694] as Point }],
    median: middle,
    /** Bars of the band between the corner line and the gravel kerb. */
    bars: [...bandBars(round, NORTH.gravel), ...middle.bars],
    orange: centreLine(bridge, node),
  };
}
