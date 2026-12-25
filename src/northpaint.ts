// The painted markings of the north junction and of Route 137's north-east arm
// are data: road-data/north-paint.json, changed with the editor (?edit) and
// drawn by paintdraw.ts. Here it is read into the shapes the checks look at,
// and the area it covers along the ring is given. It was first baked from the
// road scan (northdata.ts) and, up Route 137, the owner's street photos.
import type * as T from "three/webgpu";
import { flat, type Path } from "./network";
import { validate, type PaintData, type P as Point } from "./paintdata";
import { TRACED, type PaintShape } from "./northdata";
import FILE from "./road-data/north-paint.json" with { type: "json" };

let data = validate(FILE);
/** Draws another drawing in place of the file's: the browser's draft. */
export function usePaint(other: PaintData) {
  data = other;
}
export const paintData = () => data;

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

export function northPaint(_paths?: Path[], _node?: T.Vector3) {
  const lines = (keep: (l: PaintData["lines"][number]) => boolean) =>
    data.lines.filter(keep).map((l) => l.points);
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
    /** The outlined zones between the streams. */
    zones: lines((l) => l.role === "zone").map((points) => ({
      outline: points.slice(0, -1),
    })),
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
