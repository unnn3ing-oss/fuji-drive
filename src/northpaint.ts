// The paint of the north junction, as data: junction.ts draws it, and
// tools/check-paint.mjs checks it. It is read from the road scan
// (northdata.ts); past the scan's end the lines ease into the estimated ones.
// Up the north-east arm (Route 137), past the hatched median, the owner's
// street photos are followed over the 2024-01 scan: one orange centre line, a
// white broken lane line, no chevrons. Its two long lines are drawn here in one
// piece each, on to where Route 137's paint ends.
import type * as T from "three/webgpu";
import { flat, type Path } from "./network";
import { NORTH, type Point } from "./rules";
import { TRACED, type PaintShape, type PaintTag } from "./northdata";
import { ROUTE137_NORTH, route137Section } from "./crosssection";
import { lengthOf, onSurvey, placeAt, type Stretch } from "./survey";

const gap = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const offset = (path: Path, i: number, w: number): Point => [
  path.pts[i].x + path.side[i].x * w,
  path.pts[i].z + path.side[i].z * w,
];

/** Metres up the ring from the node to the far ends of the north-east arm's
 * centre and lane lines (estimates, as route137.ts places the road). */
const CENTRE_TO = 318,
  DIVIDER_TO = ROUTE137_NORTH.wideToM - 1;

/** Ring point nearest the junction node. */
function nodeIndex(ring: Path) {
  const [x, z] = [1615.8, 539.8];
  const d = (i: number) => Math.hypot(ring.pts[i].x - x, ring.pts[i].z - z);
  return ring.pts.reduce((best, _, i) => (d(i) < d(best) ? i : best), 0);
}

/** Ring points between which this file has the lines, tails included. */
export function ringSpans(ring: Path) {
  const node = nodeIndex(ring);
  return {
    node,
    from: node - TRACED.arm.eased,
    to: node + TRACED.leg.eased,
  };
}

/** Whether the ring's lines from point i to the next are drawn here. */
export function ringCovered(
  spans: ReturnType<typeof ringSpans>,
  _side: number,
  i: number,
) {
  return i >= spans.from && i < spans.to;
}

/** On from a traced line's end: points easing over to `w` at road point `to`. */
function tail(path: Path, end: Point, to: number, w: number): Point[] {
  let from = to;
  for (let i = to - 24; i <= to + 24; i++)
    if (
      path.pts[i] &&
      gap(offset(path, i, 0), end) < gap(offset(path, from, 0), end)
    )
      from = i;
  const { side, pts } = path,
    now =
      (end[0] - pts[from].x) * side[from].x +
      (end[1] - pts[from].z) * side[from].z;
  const way = Math.sign(to - from) || 1,
    count = Math.abs(to - from);
  // The first point is left out: the traced end may lie just past it.
  return Array.from({ length: count }, (_, k) => {
    const t = (k + 1) / count,
      u = t * t * (3 - 2 * t);
    return offset(path, from + way * (k + 1), now + (w - now) * u);
  });
}

/** The ring points from just past `from` to the last one within `to` metres
 * of the node, `w` across the road; the farthest first. They stop where the
 * road survey begins, which paints the road itself. */
function upArm(
  ring: Path,
  node: number,
  from: number,
  to: number,
  w: number,
): Point[] {
  const out: Point[] = [];
  let d = 0;
  for (let i = node - 1; ; i--) {
    d += flat(ring.pts[i], ring.pts[i + 1]);
    const row = ring.survey?.rows[i];
    if (row && row.s <= lengthOf(row.stretch)) {
      // To the very start of the survey's paint, placed on the road as it is.
      // A metre in, past where the survey's own lines stop.
      const end = placeAt(ring, row.stretch, lengthOf(row.stretch) - 1);
      const { x, z } = onSurvey(ring, end, w, 0);
      return [...out, [x, z] as Point].reverse();
    }
    if (d > to) return out.reverse();
    if (i < from) out.push(offset(ring, i, w));
  }
}

/** The line rounded off within 7 m of `at`, where a trace meets its tail:
 * the two leave each other a few degrees apart. */
function eased(line: Point[], at: Point): Point[] {
  const fine = [line[0]];
  for (const [a, b] of pieces(line)) {
    const n =
      gap(a, at) < 15 || gap(b, at) < 15 ? Math.ceil(gap(a, b) / 0.5) : 1;
    for (let k = 1; k <= n; k++)
      fine.push([
        a[0] + ((b[0] - a[0]) * k) / n,
        a[1] + ((b[1] - a[1]) * k) / n,
      ]);
  }
  return fine.map((p, i) => {
    const near = 1 - gap(p, at) / 7;
    if (near <= 0 || !i || i === fine.length - 1) return p;
    let [x, z, all] = [0, 0, 0];
    // As many points each side, so that the ends are not drawn in.
    for (let k = -5; k <= 5; k++) {
      const q = fine[i + k];
      if (!q) continue;
      const w = Math.exp(-(k * k) / 12);
      [x, z, all] = [x + q[0] * w, z + q[1] * w, all + w];
    }
    const t = Math.min(1, near * 2);
    return [p[0] + (x / all - p[0]) * t, p[1] + (z / all - p[1]) * t];
  });
}

/** The middle of a painted bar, end to end, or nothing if it is not one. */
export function barOf(outline: Point[]): [Point, Point] | undefined {
  const n = outline.length;
  let area = 0,
    cx = 0,
    cz = 0;
  outline.forEach(([x, z], i) => {
    const [u, v] = outline[(i + 1) % n],
      c =
        (x - outline[0][0]) * (v - outline[0][1]) -
        (u - outline[0][0]) * (z - outline[0][1]);
    area += c / 2;
    cx += (c * (x + u + outline[0][0])) / 6;
    cz += (c * (z + v + outline[0][1])) / 6;
  });
  if (Math.abs(area) < 0.2) return;
  const [x, z] = [cx / area, cz / area];
  let xx = 0,
    xz = 0,
    zz = 0;
  for (const [a, b] of outline) {
    xx += (a - x) ** 2;
    xz += (a - x) * (b - z);
    zz += (b - z) ** 2;
  }
  const turn = Math.atan2(2 * xz, xx - zz) / 2,
    [u, v] = [Math.cos(turn), Math.sin(turn)];
  const along = outline.map(([a, b]) => (a - x) * u + (b - z) * v),
    across = outline.map(([a, b]) => (b - z) * u - (a - x) * v);
  // Where its middle line enters and leaves it: its ends are often slanted.
  const cuts = outline.flatMap((_, i) => {
    const j = (i + 1) % n,
      [p, q] = [across[i], across[j]];
    return p * q < 0 || (p === 0 && q !== 0)
      ? [along[i] + ((along[j] - along[i]) * p) / (p - q)]
      : [];
  });
  const [from, to] = [Math.min(...cuts), Math.max(...cuts)],
    width = Math.max(...across) - Math.min(...across);
  const length = to - from;
  if (length < 1 || width > 0.9 || Math.abs(area) < length * width * 0.6)
    return;
  const half = width / 2;
  return [
    [x + u * (from + half), z + v * (from + half)],
    [x + u * (to - half), z + v * (to - half)],
  ];
}

/** A line cut back at both ends to where it clears the orange ones. */
function cleared(line: Point[], orange: Point[][]) {
  const touches = ([x, z]: Point) =>
    orange.some((o) =>
      pieces(o).some(([[a, b], [c, d]]) => {
        const u = c - a,
          v = d - b;
        const t = Math.max(
          0,
          Math.min(1, ((x - a) * u + (z - b) * v) / (u * u + v * v)),
        );
        return Math.hypot(x - a - u * t, z - b - v * t) < 0.26;
      }),
    );
  const cut = (from: Point[]) => {
    const [first, ...rest] = from;
    let at = first;
    while (rest.length && touches(at)) {
      const left = gap(at, rest[0]);
      if (left <= 0.1) at = rest.shift()!;
      else
        at = [
          at[0] + ((rest[0][0] - at[0]) * 0.1) / left,
          at[1] + ((rest[0][1] - at[1]) * 0.1) / left,
        ];
    }
    return [at, ...rest].reverse();
  };
  return cut(cut(line));
}

const pieces = (line: Point[]) =>
  line.slice(1).map((b, i): [Point, Point] => [line[i], b]);

export function northPaint(paths: Path[], node: T.Vector3) {
  const [ring, bridge] = paths;
  const { from: arm, to: leg } = ringSpans(ring),
    deck = TRACED.bridge.eased;
  const joined = (path: Path, to: number, w: number, line: Point[]) => [
    ...tail(path, line[0], to, w).reverse(),
    ...line,
  ];
  const on = (line: Point[], path: Path, to: number, w: number) =>
    joined(path, to, w, [...line].reverse()).reverse();
  const { lines, orange } = NORTH;
  // The estimated lines beyond: world.ts, route137.ts and bridgework.ts.
  const hillEdge = route137Section(flat(ring.pts[arm], node)).edgeLineM;
  const drawn: Record<string, Point[]> = {
    ...lines,
    // One point past `arm`: that one lies on the junction's paving, so
    // world.ts's own edge line starts at the next.
    lake: on(joined(bridge, deck, -3.25, lines.lake), ring, arm - 1, -3.3),
    corner: on(joined(bridge, deck, 3.25, lines.corner), ring, leg, -3.3),
    bypassHill: on(
      joined(ring, arm, hillEdge, lines.bypassHill),
      ring,
      leg,
      3.3,
    ),
  };
  const { node: at } = ringSpans(ring),
    { dividerM } = ROUTE137_NORTH;
  const coloured = [
    [
      ...upArm(ring, at, arm, CENTRE_TO, 0),
      ...eased(joined(ring, arm, 0, orange.arm), orange.arm[0]),
    ],
    eased(on(orange.leg, ring, leg, 0), orange.leg.at(-1)!),
    eased(on(orange.bridge, bridge, deck, 0), orange.bridge.at(-1)!),
  ];
  const divider = [
    ...upArm(ring, at, arm, DIVIDER_TO, dividerM),
    ...eased(joined(ring, arm, dividerM, NORTH.divider), NORTH.divider[0]),
  ];
  const outline = lines.wedge;
  const shapes = NORTH.shapes.map((parts): PaintShape => {
    const rings = parts.filter(Array.isArray) as Point[][];
    const tag = parts.find((part) => !Array.isArray(part)) as PaintTag;
    return { ...tag, outline: rings[0], holes: rings.slice(1) };
  });
  const bars = shapes.flatMap(({ kind, outline }) => {
    const bar = kind === "bar" ? barOf(outline) : undefined;
    return bar ? [bar] : [];
  });
  return {
    /** White solid lines. */
    solid: Object.entries(drawn)
      .filter(([id]) => id !== "wedge")
      .map(([, line]) => cleared(line, coloured)),
    /** The two dashed lines of the right turn; their dashes are `shapes`. */
    guides: NORTH.guides,
    /** The outlined zone between the two streams. */
    zones: [{ outline }],
    /** The bars of every hatched zone, end to end; drawn as `shapes`. */
    bars,
    /** Broken white lane lines. */
    dashed: [divider],
    /** Solid orange lines, as segments. */
    orange: coloured.flatMap(pieces),
    /** Everything else painted: bars, chevrons, arrows, lettering, dashes. */
    shapes,
  };
}
