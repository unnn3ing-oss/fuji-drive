// The built-in markings, taken down as they are painted. Every place that
// paints a line asks claim() first: it notes the line (for the editor) and says
// whether an edit takes its place (paintedits.ts), in which case nothing is
// painted there. With no edits and no one listening nothing is done at all.
// No DOM, no three.js.

export type P = [number, number];
/** A place on a line with the height of its paint: [x, y, z]. */
export type Spot = [number, number, number];
export type Style = {
  width: number;
  color: number;
  dash?: number;
  gap?: number;
  /** Metres of the dash pattern used up where the line starts. */
  phase?: number;
  /** The dashes as measured, metres from the start: from, to. */
  spans?: [number, number][];
};
/** The height of the surface the line was painted on, if it says. */
export type Surface = (x: number, z: number) => number | undefined;
export type BaseLine = Style & {
  /** Where it is painted and where it starts: the same from load to load. */
  id: string;
  /** Changes when the line does: an edit is for one form of the line. */
  fp: string;
  points: P[];
  trail: Spot[];
  surface?: Surface;
  /** The piece before this one of a line split for its length. */
  prev?: string;
} & Look;
/** How a line is drawn where it is not the usual flat paint. */
export type Look = {
  look?: string;
  /** The light on it at each point of the trail, of 1. */
  shades?: number[];
};
/** Paint that is not a line (bars, arrows, figures): shown, not yet edited. */
export type BaseShape = {
  source: string;
  color: number;
  outline: P[];
  /** A character painted in the outline. */
  char?: string;
};

/** A line longer than this is taken as several. */
export const LONGEST = 200; // m

let recording = false,
  wanted = new Map<string, string>(); // id -> fingerprint of its edit
let lines: BaseLine[] = [],
  shapes: BaseShape[] = [],
  taken = new Map<string, BaseLine>(), // those an edit takes the place of
  seen = new Map<string, string>(), // id -> fingerprint, of every line
  ids = new Map<string, number>();

/** Whether anything is taken down or left out at all. */
export const watching = () => recording || wanted.size > 0;

/** Starts anew: before the world, or its paint alone, is built. */
export function beginPaint(edits: Iterable<[string, string]>, record = false) {
  recording = record;
  wanted = new Map(edits);
  lines = [];
  shapes = [];
  taken = new Map();
  seen = new Map();
  ids = new Map();
}

export type Painted = {
  lines: BaseLine[];
  shapes: BaseShape[];
  /** The lines that were left out for their edits. */
  taken: Map<string, BaseLine>;
  /** Edits that could not be applied: the line has changed, or is gone. */
  conflicts: { id: string; why: "changed" | "missing" }[];
  /** Edits that could not be drawn: their lines are painted as they were. */
  broken: string[];
};
/** What was painted since beginPaint(); taking down ends here. */
export function endPaint(): Painted {
  const conflicts = [...wanted]
    .filter(([id, fp]) => seen.get(id) !== fp)
    .map(([id]) => ({
      id,
      why: seen.has(id) ? ("changed" as const) : ("missing" as const),
    }));
  const out = { lines, shapes, taken, conflicts, broken: [] as string[] };
  recording = false;
  wanted = new Map();
  lines = [];
  shapes = [];
  taken = new Map();
  return out;
}

const far = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const lengthAlong = (points: P[]) =>
  points.reduce((d, p, i) => (i ? d + far(points[i - 1], p) : 0), 0);

function hash(text: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++)
    h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0");
}
/** A line's form: its places to the millimetre and its look. */
export const fingerprint = (points: P[], style: Style) =>
  hash(
    JSON.stringify([
      points.map(([x, z]) => [Math.round(x * 1000), Math.round(z * 1000)]),
      style.width,
      style.color,
      style.dash ?? 0,
      style.gap ?? 0,
      style.spans?.map((s) => s.map((v) => Math.round(v * 1000))) ?? 0,
    ]),
  );

/** How far p is from a line. */
function off(p: P, line: P[]) {
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const [ax, az] = line[i - 1],
      u = line[i][0] - ax,
      v = line[i][1] - az,
      t = Math.max(
        0,
        Math.min(1, ((p[0] - ax) * u + (p[1] - az) * v) / (u * u + v * v || 1)),
      );
    best = Math.min(best, Math.hypot(p[0] - ax - u * t, p[1] - az - v * t));
  }
  return best;
}

/** Points no further apart than `step`. */
export function densify(points: P[], step = 2): P[] {
  const out: P[] = points.length ? [points[0]] : [];
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]],
      n = Math.max(1, Math.ceil(far(a, b) / step));
    for (let k = 1; k <= n; k++)
      out.push([
        a[0] + ((b[0] - a[0]) * k) / n,
        a[1] + ((b[1] - a[1]) * k) / n,
      ]);
  }
  return out;
}

/**
 * A line about to be painted. True: an edit takes its place, do not paint it.
 * `follow`: a second painting of a line already claimed goes the same way.
 */
export function claim(
  source: string,
  trail: Spot[],
  style: Style,
  surface?: Surface,
  follow = false,
  look?: Look,
): boolean {
  if (!watching() || trail.length < 2) return false;
  const points = trail.map(([x, , z]): P => [x, z]);
  if (lengthAlong(points) < 0.01) return false;
  if (follow) {
    const places = densify(points, 1);
    const first = lines.find((l) =>
      places.every((p) => off(p, l.points) < 0.08),
    );
    if (first) return taken.has(first.id);
  }
  const [x, z] = points[0],
    stem = `${source}:${x.toFixed(1)},${z.toFixed(1)}`,
    n = (ids.get(stem) ?? 0) + 1;
  ids.set(stem, n);
  const id = n > 1 ? `${stem}~${n}` : stem,
    fp = fingerprint(points, style);
  seen.set(id, fp);
  const line: BaseLine = {
    ...style,
    ...look,
    id,
    fp,
    points,
    trail,
    surface,
  };
  // Always kept: a second painting of a line looks for it here.
  lines.push(line);
  if (wanted.get(id) !== fp) return false;
  taken.set(id, line);
  return true;
}

/** The line the last claim() was about. */
export const latest = () => lines.at(-1);

export function shape(
  source: string,
  outline: P[],
  color: number,
  char?: string,
) {
  if (recording)
    shapes.push({ source, outline, color, ...(char ? { char } : {}) });
}

/** A stroke that is not a line to edit (a bar), one rectangle to a segment. */
export function bar(source: string, points: P[], width: number, color: number) {
  if (!recording) return;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]],
      l = far(a, b);
    if (l < 1e-6) continue;
    const u = (((a[1] - b[1]) / l) * width) / 2,
      v = (((b[0] - a[0]) / l) * width) / 2;
    shape(
      source,
      [
        [a[0] + u, a[1] + v],
        [b[0] + u, b[1] + v],
        [b[0] - u, b[1] - v],
        [a[0] - u, a[1] - v],
      ],
      color,
    );
  }
}

/** The places of a line with the heights `height` gives, every 2 m at most. */
export const trailOf = (
  points: P[],
  height: (x: number, z: number) => number,
): Spot[] => densify(points).map(([x, z]) => [x, height(x, z), z]);

/**
 * Claims pieces painted one by one. Short ones following on in a row are the
 * dashes of one line, and are claimed as that one. Gives, for each piece,
 * whether to leave it out. `path`, if given, is the line under a whole row.
 */
export function claimPieces(
  source: string,
  pieces: { points: P[]; width: number; color: number }[],
  height: (x: number, z: number) => number,
  path?: (first: number, last: number) => P[],
): boolean[] {
  const skip = pieces.map(() => false);
  if (!watching()) return skip;
  const SHORT = 8,
    APART = 10;
  const heading = (a: P, b: P) => Math.atan2(b[1] - a[1], b[0] - a[0]);
  const turn = (a: number, b: number) =>
    Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  const follows = (i: number) => {
    const [a, b] = [pieces[i - 1], pieces[i]];
    if (a.width !== b.width || a.color !== b.color) return false;
    if (lengthAlong(a.points) > SHORT || lengthAlong(b.points) > SHORT)
      return false;
    const from = a.points.at(-1)!,
      to = b.points[0],
      gap = far(from, to);
    return (
      gap > 0.3 &&
      gap <= APART &&
      turn(heading(a.points[0], from), heading(from, to)) < 0.4 &&
      turn(heading(from, to), heading(to, b.points.at(-1)!)) < 0.4
    );
  };
  for (let i = 0; i < pieces.length;) {
    let j = i + 1;
    while (j < pieces.length && follows(j)) j++;
    const row = pieces.slice(i, j),
      { width, color } = row[0];
    // Bars of hatching lie side by side: wide and short, not a line.
    if (row.length === 1 && width >= 0.3 && lengthAlong(row[0].points) < 6)
      bar(source, row[0].points, width, color);
    else {
      let points = row[0].points;
      const style: Style = { width, color };
      if (row.length > 1) {
        const all = row.flatMap((p) => p.points);
        points = path
          ? path(i, j - 1)
          : all.filter((p, k) => !k || far(p, all[k - 1]) > 1e-6);
        // Where each dash lies, measured along the line that is claimed.
        const dense = densify(points, 0.1),
          run = [0];
        for (let k = 1; k < dense.length; k++)
          run.push(run[k - 1] + far(dense[k - 1], dense[k]));
        const at = (p: P) => {
          let best = 0;
          dense.forEach((q, k) => {
            if (far(p, q) < far(p, dense[best])) best = k;
          });
          return Math.round(run[best] * 100) / 100;
        };
        style.spans = row.map((p) => [at(p.points[0]), at(p.points.at(-1)!)]);
        const mean = (v: number[]) =>
          Math.round((v.reduce((s, x) => s + x, 0) / v.length) * 10) / 10;
        style.dash = Math.max(0.1, mean(style.spans.map(([a, b]) => b - a)));
        style.gap = Math.max(
          0.1,
          mean(style.spans.slice(1).map(([a], k) => a - style.spans![k][1])),
        );
      }
      if (claim(source, trailOf(points, height), style, height))
        skip.fill(true, i, j);
    }
    i = j;
  }
  return skip;
}

/** The road of a path as a surface, built when first asked. */
let surfaceOf: ((path: any) => Surface) | undefined;
export function useRoadSurface(make: (path: any) => Surface) {
  surfaceOf = make;
}
export const roadSurface = (path: any): Surface =>
  surfaceOf?.(path) ?? (() => undefined);

/** The triangles of a flat mesh, as shapes. */
export function mesh(
  source: string,
  position: ArrayLike<number>,
  index: ArrayLike<number> | null,
  color: number,
) {
  if (!recording) return;
  const n = index ? index.length : position.length / 3;
  for (let i = 0; i < n; i += 3)
    shape(
      source,
      [0, 1, 2].map((k): P => {
        const v = index ? index[i + k] : i + k;
        return [position[v * 3], position[v * 3 + 2]];
      }),
      color,
    );
}
