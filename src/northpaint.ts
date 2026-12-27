// The painted markings of the north junction and of Route 137's north-east arm
// are data: road-data/north-paint.json, changed with the editor (?edit) and
// drawn by paintdraw.ts. Here it is read into the shapes the checks look at,
// and the area it covers along the ring is given. It was first baked from the
// road scan (northdata.ts) and, up Route 137, the owner's street photos.
import type * as T from "three/webgpu";
import { flat, type Path } from "./network";
import {
  validate,
  type PaintData,
  type P as Point,
  drawnApart,
} from "./paintdata";
import { TRACED, type PaintShape } from "./northdata";
import { lengthOf, onSurvey, onSurveyCurve, placeAt } from "./survey";
import FILE from "./road-data/north-paint.json" with { type: "json" };

let data = validate(FILE);
/** Draws another drawing in place of the file's: the browser's draft. */
export function usePaint(other: PaintData) {
  data = other;
}
export const paintData = () => data;

/**
 * The file's paint as it goes on the road: where the road survey paints, its
 * lines give way to the survey's, which lie where the road really runs, and
 * its lettering, placed on the road before it was realigned there, is carried
 * across with the road. The file, and the editor's view of it, keep them as
 * they are.
 */
export function roadPaintData(ring: Path, all: PaintData = data): PaintData {
  // What was drawn anew goes where it was drawn, in its own layer
  // (addedpaint.ts): none of the moving below is for it.
  const built = <I>(items: I[]) => items.filter((i) => !drawnApart(i));
  const from = {
    ...all,
    lines: built(all.lines),
    shapes: built(all.shapes),
    texts: built(all.texts),
    hatches: built(all.hatches),
  };
  const theirs = ([x, z]: Point) => {
    let best = -1,
      near = 8;
    ring.pts.forEach((p, i) => {
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < near) [best, near] = [i, d];
    });
    const rows = ring.survey?.rows,
      row = rows?.[best];
    if (!rows || !row) return false;
    // The station between ring points: of the two pieces at the nearest one,
    // that on which the place falls.
    let station = row.s;
    for (const j of [best - 1, best + 1]) {
      const a = ring.pts[best],
        b = ring.pts[j],
        other = rows[j];
      if (!b || !other || other.stretch !== row.stretch) continue;
      const u = b.x - a.x,
        v = b.z - a.z,
        t = ((x - a.x) * u + (z - a.z) * v) / (u * u + v * v);
      if (t > 0 && t <= 1) station = row.s + (other.s - row.s) * t;
    }
    // A metre in, past where the survey's own lines stop.
    return station <= lengthOf(row.stretch) - 1;
  };
  /** The place on a to b where the survey's paint begins. */
  const edge = (a: Point, b: Point): Point => {
    let [out, into] = theirs(a) ? [b, a] : [a, b];
    for (let k = 0; k < 12; k++) {
      const mid: Point = [(out[0] + into[0]) / 2, (out[1] + into[1]) / 2];
      if (theirs(mid)) into = mid;
      else out = mid;
    }
    return out;
  };
  const lines = from.lines.flatMap((line) => {
    const inside = line.points.map(theirs);
    if (!inside.includes(true)) return [line];
    const runs: Point[][] = [[]];
    line.points.forEach((p, i) => {
      if (i && inside[i] !== inside[i - 1])
        runs[runs.length - 1].push(edge(line.points[i - 1], p));
      if (!inside[i]) runs[runs.length - 1].push(p);
      else if (runs[runs.length - 1].length) runs.push([]);
    });
    return runs
      .filter((points) => points.length > 1)
      .map((points) =>
        line.color === "orange"
          ? onCentre(ring, points)
          : line.id === "ring-edge-1"
            ? onLakeEdge(ring, points)
            : points,
      )
      .map((points, k) => ({
        ...line,
        id: k ? `${line.id}-${k}` : line.id,
        points,
      }));
  });
  const texts = from.texts.map((text) => {
    if (!ring.before || !theirs(text.at)) return text;
    const was = foot(ring.before, text.at),
      now = foot(ring.pts, was.at);
    const at: Point = [
      text.at[0] + now.at[0] - was.at[0],
      text.at[1] + now.at[1] - was.at[1],
    ];
    return { ...text, at, angle: text.angle + now.turn - was.turn };
  });
  return { ...from, lines, texts };
}

// The built-in edge stroke already crosses the last ring segment. End
// it at the last measured white dash instead of painting a second strip.
function onLakeEdge(ring: Path, points: Point[]): Point[] {
  for (const { stretch } of ring.survey?.runs ?? []) {
    for (const line of stretch.paint.lines) {
      const [s, w] = line.points.at(-1)!;
      if (Math.abs(s - lengthOf(stretch)) > 2 || Math.abs(w + 3.4) > 0.3)
        continue;
      const p = onSurveyCurve(ring, placeAt(ring, stretch, s), w);
      const gap = ([x, z]: Point) => Math.hypot(p.x - x, p.z - z);
      const i = [0, points.length - 1].find((k) => gap(points[k]) < 0.6);
      if (i === undefined) continue;
      const dx = p.x - points[i][0],
        dz = p.z - points[i][1];
      return points.map(([x, z], j) => {
        if (j === i) return [p.x, p.z];
        const t = Math.max(0, 1 - gap([x, z]) / 6);
        return [x + dx * t, z + dz * t];
      });
    }
  }
  return points;
}

/**
 * An orange line that stops at the survey's centre line, its last metres drawn
 * across to meet it: the centimetres between the two roads would show.
 */
function onCentre(ring: Path, points: Point[]): Point[] {
  for (const { stretch } of ring.survey?.runs ?? []) {
    const end = placeAt(ring, stretch, lengthOf(stretch) - 1),
      { x, z } = onSurvey(ring, end, 0, 0);
    const off = (p: Point) => Math.hypot(p[0] - x, p[1] - z);
    const at = [0, points.length - 1].find((i) => off(points[i]) < 0.3);
    if (at === undefined) continue;
    const dx = x - points[at][0],
      dz = z - points[at][1];
    return points.map((p) => {
      const t = Math.max(0, 1 - off(p) / 8);
      return [p[0] + dx * t, p[1] + dz * t];
    });
  }
  return points;
}

/** The place on a line of points nearest to `p`, and the line's heading there. */
function foot(pts: T.Vector3[], [x, z]: Point) {
  let best = { d: Infinity, at: [x, z] as Point, turn: 0 };
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1],
      u = pts[i].x - a.x,
      v = pts[i].z - a.z,
      t = Math.max(
        0,
        Math.min(1, ((x - a.x) * u + (z - a.z) * v) / (u * u + v * v || 1)),
      ),
      d = Math.hypot(x - a.x - u * t, z - a.z - v * t);
    if (d < best.d)
      best = { d, at: [a.x + u * t, a.z + v * t], turn: Math.atan2(u, v) };
  }
  return best;
}

/** Metres up the ring from the node to the far end of the area. */
const AREA_TO = 318;

/** Ring point nearest the junction node. */
function nodeIndex(ring: Path) {
  const [x, z] = [1615.8, 539.8];
  const d = (i: number) => Math.hypot(ring.pts[i].x - x, ring.pts[i].z - z);
  return ring.pts.reduce((best, _, i) => (d(i) < d(best) ? i : best), 0);
}

/** Ring points between which the junction's traced lines lie, tails included,
 * and the first one of the area, up Route 137. */
export function ringSpans(ring: Path) {
  const node = nodeIndex(ring);
  let far = node;
  for (let d = 0; far > 0; far--) {
    d += flat(ring.pts[far - 1], ring.pts[far]);
    if (d > AREA_TO) break;
  }
  return {
    node,
    far,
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

const pieces = (line: Point[]) =>
  line.slice(1).map((b, i): [Point, Point] => [line[i], b]);

export function northPaint(paths: Path[], _node?: T.Vector3) {
  const drawn = roadPaintData(paths[0]);
  const lines = (keep: (l: PaintData["lines"][number]) => boolean) =>
    drawn.lines.filter(keep).map((l) => l.points);
  const shapes = data.shapes.map(
    ({ kind, color, outline, holes = [] }): PaintShape => ({
      kind,
      ...(color === "orange" ? { orange: 1 as const } : {}),
      ...(color === "worn" ? { worn: 1 as const } : {}),
      outline,
      holes,
    }),
  );
  return {
    /** White solid lines. */
    solid: lines((l) => l.color === "white" && !l.dash && !l.role),
    /** The two dashed lines of the right turn; their dashes are `shapes`. */
    guides: data.guides,
    /** The outlined zones between the streams. A closed one's last point is
     * its first again; an open one is closed by another line of the file. */
    zones: lines((l) => l.role === "zone").map((points) => {
      const [a, b] = [points[0], points[points.length - 1]],
        closed = a[0] === b[0] && a[1] === b[1];
      return { outline: closed ? points.slice(0, -1) : points, closed };
    }),
    /** The bars of every hatched zone, end to end; drawn as `shapes`. */
    bars: shapes.flatMap(({ kind, outline }) => {
      const bar = kind === "bar" ? barOf(outline) : undefined;
      return bar ? [bar] : [];
    }),
    /** Broken white lane lines. */
    dashed: lines((l) => l.color === "white" && !!l.dash),
    /** Solid orange lines, as segments. */
    orange: lines((l) => l.color === "orange" && !l.dash).flatMap(pieces),
    /** Everything else painted: bars, chevrons, arrows, lettering, dashes. */
    shapes,
  };
}
