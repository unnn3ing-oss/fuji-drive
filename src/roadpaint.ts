// Japanese road paint (区画線・道路標示) as flat geometry in one mesh. Points are
// [x, z] in metres. Sizes follow the usual forms; "unverified" ones have not
// been checked against the drawings in the ordinance (標識令) or the police
// standard (交通規制基準).
import * as T from "three/webgpu";
import type { Point } from "./rules";
import { JP_ROAD_MARKINGS } from "./roadstandards";
import { roadPoint, type Path } from "./network";
import * as R from "./paintrecord";

type Height = (x: number, z: number) => number;

export const WHITE = 0xf1f0e8;
export const YELLOW = 0xe89a2c;
/** Paint of which only traces are left (estimate). */
export const WORN = 0xa09f98;

export type Style = {
  width: number;
  /** Dash and gap lengths; a line without them is solid. */
  dash?: number;
  gap?: number;
  /** Metres of the dash pattern already used up where the line starts. */
  phase?: number;
  color?: number;
};

type LineStyleId = keyof typeof JP_ROAD_MARKINGS.lineStyles;
export const LINES = Object.fromEntries(
  Object.entries(JP_ROAD_MARKINGS.lineStyles).map(([id, value]) => {
    const style: Style = {
      width: value.widthM,
      color: value.color === "yellow" ? YELLOW : WHITE,
    };
    if ("dashM" in value) {
      style.dash = value.dashM;
      style.gap = value.gapM;
    }
    return [id, style];
  }),
) as Record<LineStyleId, Style>;

/** Local painted intervals inside a segment of a longer line, in metres. */
export function paintedIntervals(
  start: number,
  span: number,
  style: Style,
): [number, number][] {
  if (span <= 1e-6) return [];
  const { dash, gap = dash, phase = 0 } = style;
  if (!dash) return [[0, span]];
  const period = dash + gap!;
  if (dash < 0 || !Number.isFinite(period) || period <= 0 || gap! < 0)
    throw new Error("Invalid dash pattern");
  const out: [number, number][] = [];
  for (
    let d = Math.floor((start + phase) / period) * period - phase - start;
    d < span - 1e-6;
    d += period
  ) {
    const from = Math.max(0, d),
      to = Math.min(span, d + dash);
    if (to - from > 1e-6) out.push([from, to]);
  }
  return out;
}

/** Symmetrically fitted zebra bars, measured between available edges. */
export function crossingBarCenters(
  from: number,
  to: number,
  bar: number,
  gap: number,
) {
  const span = to - from;
  const count = Math.max(0, Math.floor((span + gap) / (bar + gap)));
  const first = from + (span - count * (bar + gap) + gap + bar) / 2;
  return Array.from({ length: count }, (_, i) => first + i * (bar + gap));
}

/** Local road arrow polygons: x across, y forward from the tail. */
export function arrowPolygons(ways: string): Point[][] {
  const straight = ways.includes("S"),
    top = straight ? 3.4 : 2.2;
  const half = JP_ROAD_MARKINGS.arrowDimensions.stemWidthM / 2;
  const shapes: Point[][] = [
    [
      [-half, 0],
      [half, 0],
      [half, top],
      [-half, top],
    ],
  ];
  if (straight)
    shapes.push([
      [-0.4, 3.4],
      [0.4, 3.4],
      [0, JP_ROAD_MARKINGS.arrowDimensions.lengthM],
    ]);
  for (const [letter, s] of [
    ["L", -1],
    ["R", 1],
  ] as const) {
    if (!ways.includes(letter)) continue;
    shapes.push(
      [
        [0, 1.9],
        [0.45 * s, 2.3],
        [0.45 * s, 2.55],
        [0, 2.2],
      ],
      [
        [0.45 * s, 1.95],
        [0.95 * s, 2.55],
        [0.45 * s, 3.05],
      ],
    );
  }
  return shapes;
}

/** A polyline, with the direction each end is cut along (square if none). */
export type Stroke = { points: Point[]; ends?: [Point?, Point?] };

const add = (a: Point, b: Point, k = 1): Point => [
  a[0] + b[0] * k,
  a[1] + b[1] * k,
];
const length = (a: Point) => Math.hypot(a[0], a[1]);
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1];
const unit = (a: Point): Point => add([0, 0], a, 1 / (length(a) || 1));
const way = (a: Point, b: Point) => unit(add(b, a, -1));
/** The driver's right when heading along f. */
const right = (f: Point): Point => [-f[1], f[0]];
const same = (a: Point, b: Point) => length(add(a, b, -1)) < 1e-6;
const tidy = (points: Point[]) =>
  points.filter((p, i) => !i || !same(p, points[i - 1]));

/** The closest point to p on the segment a-b. */
function nearest(p: Point, a: Point, b: Point) {
  const e = add(b, a, -1);
  const t = dot(add(p, a, -1), e) / (dot(e, e) || 1);
  return add(a, e, Math.min(1, Math.max(0, t)));
}

/**
 * Makes lines that nearly meet actually meet. Ends within `tolerance` of each
 * other move to one point, and two ends of `lines` there become one mitred
 * line. An end near the side of a line moves onto it and is cut flush with it.
 * `onto` holds lines drawn elsewhere (another style) that these must reach.
 */
export function snapLines(
  lines: Point[][],
  tolerance = 0.3,
  onto: Point[][] = [],
): Stroke[] {
  const all = [...onto, ...lines].map((l) => tidy(l));
  const fixed = onto.length;
  const ends = all.flatMap((points, line) =>
    [0, 1].map((side) => ({ line, side })),
  );
  const index = (e: (typeof ends)[number]) =>
    e.side ? all[e.line].length - 1 : 0;
  const at = (e: (typeof ends)[number]) => all[e.line][index(e)];
  // Ends meeting ends; lines in `onto` come first, so they stay put.
  const nodes: (typeof ends)[] = [];
  for (const e of ends) {
    const node = nodes.find(
      (n) => length(add(at(n[0]), at(e), -1)) <= tolerance,
    );
    if (node) {
      all[e.line][index(e)] = at(node[0]);
      node.push(e);
    } else nodes.push([e]);
  }
  const strokes: Stroke[] = all.map((points) => ({ points, ends: [] }));
  const away = (e: (typeof ends)[number]) =>
    way(at(e), all[e.line][e.side ? index(e) - 1 : 1]);
  for (const node of nodes) {
    if (node.length === 2) {
      // A corner between two styles: cut both along the bisector.
      const [a, b] = node.map(away),
        cut = add(a, b);
      if (length(cut) > 0.05)
        for (const e of node) strokes[e.line].ends![e.side] = unit(cut);
    }
    if (node.length > 1) continue;
    const e = node[0],
      p = at(e);
    let best = tolerance,
      hit: Point,
      along: Point;
    all.forEach((points, line) => {
      if (line === e.line) return;
      points.slice(1).forEach((b, i) => {
        const q = nearest(p, points[i], b),
          d = length(add(q, p, -1));
        if (d <= best) [best, hit, along] = [d, q, way(points[i], b)];
      });
    });
    if (hit) {
      all[e.line][index(e)] = hit;
      strokes[e.line].ends![e.side] = along;
    }
  }
  // Chain pairs of lines that share an end.
  const out = strokes.slice(fixed);
  for (const node of nodes) {
    const own = node.filter((e) => e.line >= fixed);
    if (node.length !== 2 || own.length !== 2) continue;
    const point = at(node[0]);
    const i = out.findIndex(
      (s) => same(s.points[0], point) || same(s.points.at(-1)!, point),
    );
    const j = out.findIndex(
      (s, k) =>
        k !== i && (same(s.points[0], point) || same(s.points.at(-1)!, point)),
    );
    if (i < 0 || j < 0) continue; // A ring: already meets itself.
    const turn = (s: Stroke): Stroke => ({
      points: [...s.points].reverse(),
      ends: [s.ends![1], s.ends![0]],
    });
    const a = same(out[i].points.at(-1)!, point) ? out[i] : turn(out[i]),
      b = same(out[j].points[0], point) ? out[j] : turn(out[j]);
    out[i] = {
      points: [...a.points, ...b.points.slice(1)],
      ends: [a.ends![0], b.ends![1]],
    };
    out.splice(j, 1);
  }
  return out;
}

/** A smooth path leaving `from` heading `out` and reaching `to` heading `into`. */
export function curve(
  from: Point,
  out: Point,
  to: Point,
  into: Point,
): Point[] {
  const a = unit(out),
    b = unit(into),
    gap = add(to, from, -1),
    chord = length(gap),
    cross = a[0] * b[1] - a[1] * b[0];
  // Handles reach towards where the two headings cross, as for a circle arc.
  let h = (gap[0] * b[1] - gap[1] * b[0]) / cross,
    k = (a[0] * gap[1] - a[1] * gap[0]) / cross;
  const meet = Math.abs(cross) > 0.1 && h > 0 && k > 0;
  h = meet ? h * 0.55 : chord / 3;
  k = meet ? k * 0.55 : chord / 3;
  const p = add(from, a, h),
    q = add(to, b, -k),
    steps = Math.max(4, Math.ceil(chord));
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps,
      s = 1 - t;
    return [0, 1].map(
      (c) =>
        s * s * s * from[c] +
        3 * s * s * t * p[c] +
        3 * s * t * t * q[c] +
        t * t * t * to[c],
    ) as Point;
  });
}

/** The part of a polygon where p·n is at least c. */
function clip(polygon: Point[], n: Point, c: number) {
  const out: Point[] = [];
  polygon.forEach((a, i) => {
    const b = polygon[(i + 1) % polygon.length],
      u = dot(a, n) - c,
      v = dot(b, n) - c;
    if (u >= 0) out.push(a);
    if (u >= 0 !== v >= 0) out.push(add(a, add(b, a, -1), u / (u - v)));
  });
  return out;
}

/** Collects paint; `geometry()` gives one mesh for a vertex-colour material. */
export function roadPaint(height: Height, lift = 0.025) {
  const position: number[] = [],
    color: number[] = [];
  /** Under this name what is painted is taken down (paintrecord.ts). */
  let source: string | undefined, look: R.Look | undefined;
  const tag = (name?: string, as?: string) => {
    source = name;
    look = as ? { look: as } : undefined;
  };
  const surface: Height = (x, z) => height(x, z) + lift;

  /** Claims a line in lengths of LONGEST; true for each segment left out. */
  function claimed(points: Point[], style: Style) {
    const skip: boolean[] = [];
    if (!source || !R.watching()) return skip;
    const { width, color = WHITE, dash, gap = dash, phase = 0 } = style;
    let from = 0,
      before = 0,
      run = 0;
    const pieces: R.BaseLine[] = [];
    for (let i = 1; i < points.length; i++) {
      run += length(add(points[i], points[i - 1], -1));
      const next = points[i + 1];
      if (next && run - before + length(add(next, points[i], -1)) <= R.LONGEST)
        continue;
      const taken = R.claim(
        source,
        R.trailOf(points.slice(from, i + 1), surface),
        {
          width,
          color,
          ...(dash
            ? { dash, gap, phase: (before + phase) % (dash + gap!) }
            : {}),
        },
        height,
        false,
        look,
      );
      pieces.push(R.latest()!);
      for (let k = from; k < i; k++) skip[k] = taken;
      [from, before] = [i, run];
    }
    chain(pieces);
    return skip;
  }

  function triangle(a: Point, b: Point, c: Point, hex: number) {
    const turn = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]);
    if (Math.abs(turn) < 1e-8) return;
    const tint = new T.Color(hex);
    for (const p of turn > 0 ? [a, b, c] : [a, c, b]) {
      position.push(p[0], height(...p) + lift, p[1]);
      color.push(tint.r, tint.g, tint.b);
    }
  }

  function triangleOnRoad(
    a: T.Vector3,
    b: T.Vector3,
    c: T.Vector3,
    hex: number,
  ) {
    const turn = (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z);
    if (Math.abs(turn) < 1e-8) return;
    const tint = new T.Color(hex);
    for (const p of turn > 0 ? [a, b, c] : [a, c, b]) {
      position.push(p.x, p.y + lift, p.z);
      color.push(tint.r, tint.g, tint.b);
    }
  }

  /** A longitudinal line on sampled road rows. Dash phase advances across
   * omitted segments, including junctions and the closing ring segment. */
  function pathLine(
    path: Path,
    offset: (i: number) => number,
    style: Style,
    keep: (i: number) => boolean = () => true,
    part: (i: number) => number = () => 1,
  ) {
    const rows = path.pts.map((_, i) => {
      const w = offset(i),
        half = style.width / 2;
      return {
        center: roadPoint(path, i, w),
        right: roadPoint(path, i, w - half),
        left: roadPoint(path, i, w + half),
      };
    });
    const out = claimedRows(rows, style, keep, part, path);
    let start = 0;
    for (let i = 0; i < rows.length - (path.closed ? 0 : 1); i++) {
      const a = rows[i],
        b = rows[(i + 1) % rows.length];
      const span = Math.hypot(b.center.x - a.center.x, b.center.z - a.center.z);
      if (keep(i) && !out[i])
        for (const [from, to] of paintedIntervals(
          start,
          span * part(i),
          style,
        )) {
          const p = a.right.clone().lerp(b.right, from / span),
            q = a.left.clone().lerp(b.left, from / span);
          const r = a.right.clone().lerp(b.right, to / span),
            s = a.left.clone().lerp(b.left, to / span);
          triangleOnRoad(p, q, s, style.color ?? WHITE);
          triangleOnRoad(p, s, r, style.color ?? WHITE);
        }
      start += span;
    }
  }

  /** Says which piece follows which, round a ring too. */
  function chain(pieces: (R.BaseLine | undefined)[]) {
    const meet = (a: R.BaseLine, b: R.BaseLine) =>
      length(add(a.points.at(-1)!, b.points[0], -1)) < 0.05;
    for (let k = 0; k < pieces.length; k++) {
      const a = pieces[(k || pieces.length) - 1],
        b = pieces[k];
      if (a && b && a !== b && meet(a, b)) b.prev = a.id;
    }
  }

  /** Claims each unbroken run of a path's line, in lengths of LONGEST. */
  function claimedRows(
    rows: { center: T.Vector3 }[],
    style: Style,
    keep: (i: number) => boolean,
    part: (i: number) => number,
    path: Path,
  ) {
    const skip: boolean[] = [];
    if (!source || !R.watching()) return skip;
    const { width, color: hex = WHITE, dash, gap = dash, phase = 0 } = style;
    const segments = rows.length - (path.closed ? 0 : 1);
    let near: ((x: number, z: number) => number | undefined) | undefined;
    const road = (x: number, z: number) => (near ??= R.roadSurface(path))(x, z);
    let trail: R.Spot[] = [],
      mine: number[] = [],
      begun = 0,
      start = 0,
      run = 0;
    const pieces: (R.BaseLine | undefined)[] = [];
    const close = () => {
      if (!mine.length) return;
      const taken = R.claim(
        source!,
        trail,
        {
          width,
          color: hex,
          ...(dash
            ? { dash, gap, phase: (begun + phase) % (dash + gap!) }
            : {}),
        },
        road,
        false,
        look,
      );
      pieces.push(R.latest()!);
      for (const k of mine) skip[k] = taken;
      trail = [];
      mine = [];
      run = 0;
    };
    for (let i = 0; i < segments; i++) {
      const a = rows[i].center,
        b = rows[(i + 1) % rows.length].center;
      const span = Math.hypot(b.x - a.x, b.z - a.z);
      if (keep(i)) {
        const share = part(i),
          end = a.clone().lerp(b, share);
        if (run + span * share > R.LONGEST) close();
        if (!mine.length) {
          begun = start;
          trail.push([a.x, a.y + lift, a.z]);
        }
        trail.push([end.x, end.y + lift, end.z]);
        mine.push(i);
        run += span * share;
        if (share < 1) close();
      } else close();
      start += span;
    }
    close();
    chain(pieces);
    return skip;
  }

  /** A triangle cut up until no side is over 1.2 m, to follow the road. */
  function fine(a: Point, b: Point, c: Point, hex: number) {
    const [ab, bc, ca] = [
      length(add(b, a, -1)),
      length(add(c, b, -1)),
      length(add(a, c, -1)),
    ];
    const most = Math.max(ab, bc, ca);
    if (most < 1.2) return triangle(a, b, c, hex);
    const [p, q, r] =
      most === ab ? [a, b, c] : most === bc ? [b, c, a] : [c, a, b];
    const m: Point = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    fine(p, m, r, hex);
    fine(m, q, r, hex);
  }

  /** A filled polygon, for small shapes, with any holes in it. */
  function polygon(points: Point[], hex = WHITE, holes: Point[][] = []) {
    if (points.length < 3) return;
    if (source) R.shape(source, points, hex);
    const outline = points.map((p) => new T.Vector2(...p)),
      inner = holes.map((hole) => hole.map((p) => new T.Vector2(...p)));
    const flat = [outline, ...inner].flat();
    for (const [a, b, c] of T.ShapeUtils.triangulateShape(outline, inner))
      fine(
        [flat[a].x, flat[a].y],
        [flat[b].x, flat[b].y],
        [flat[c].x, flat[c].y],
        hex,
      );
  }

  /** A solid or broken line with mitred corners. `as`: a bar is taken down as
   * a shape, and one claimed by its caller not at all. */
  function line(
    stroke: Point[] | Stroke,
    style: Style = LINES.edge,
    as: "line" | "bar" | "claimed" = "line",
  ) {
    const { points: raw, ends = [] } = Array.isArray(stroke)
      ? { points: stroke }
      : stroke;
    const points = tidy(raw);
    if (points.length < 2) return;
    const { width, color: hex = WHITE } = style;
    const half = width / 2,
      last = points.length - 1,
      closed = last > 1 && same(points[0], points[last]);
    const dirs = points.slice(1).map((b, i) => way(points[i], b));
    // From a vertex to the left and right edges there.
    const offsets = points.map((_, i): Point => {
      const before = dirs[i - 1] ?? (closed ? dirs[last - 1] : dirs[0]),
        after = dirs[i] ?? (closed ? dirs[0] : dirs[last - 1]);
      const n = right(after),
        cut = i === 0 ? ends[0] : i === last ? ends[1] : undefined;
      if (cut && Math.abs(dot(unit(cut), n)) > 0.25)
        return add([0, 0], unit(cut), half / dot(unit(cut), n));
      const sum = add(right(before), n);
      // Very sharp corners are limited so the point does not run away.
      return add([0, 0], sum, half / Math.max(0.25, dot(sum, n)));
    });
    if (as === "bar" && source) R.bar(source, points, width, hex);
    const out = as === "line" ? claimed(points, style) : [];
    let start = 0;
    dirs.forEach((dir, i) => {
      const a = points[i],
        span = length(add(points[i + 1], a, -1));
      const section = (s: number): [Point, Point] => {
        const p = add(a, dir, s);
        const o =
          s < 1e-6
            ? offsets[i]
            : s > span - 1e-6
              ? offsets[i + 1]
              : add([0, 0], right(dir), half);
        return [add(p, o, -1), add(p, o)];
      };
      const paint = (from: number, to: number) => {
        // Cross sections every 2 m at most, to follow the road surface.
        const steps = Math.ceil((to - from) / 2);
        for (let k = 0; k < steps; k++) {
          const [p, q] = section(from + ((to - from) * k) / steps),
            [r, s] = section(from + ((to - from) * (k + 1)) / steps);
          triangle(p, q, s, hex);
          triangle(p, s, r, hex);
        }
      };
      if (!out[i])
        for (const [from, to] of paintedIntervals(start, span, style))
          paint(from, to);
      start += span;
    });
  }

  /**
   * A hatched zone: 導流帯 (white) or 立入り禁止部分 (pass YELLOW as `color`
   * for its border). Stripes are clipped to the outline and run under the
   * border. `along` is the direction of travel. With `axis`, a point on the
   * centre of the zone, the stripes form chevrons pointing at the traffic.
   */
  function hatch(
    outline: Point[],
    along: Point,
    {
      width = 0.45,
      pitch = 1,
      angle = Math.PI / 4,
      border = 0.15,
      color: edge = WHITE,
      axis = undefined as Point | undefined,
    } = {},
  ) {
    const f = unit(along),
      r = right(f);
    // Clipped triangle by triangle, so notched outlines stay exact.
    const stripes = (area: Point[], turn: number, through: Point) => {
      const dir = add(add([0, 0], f, Math.cos(turn)), r, Math.sin(turn)),
        n = right(dir),
        base = dot(through, n) - width / 2;
      const flat = area.map((p) => new T.Vector2(...p));
      for (const face of T.ShapeUtils.triangulateShape(flat, [])) {
        const part = face.map((i): Point => [flat[i].x, flat[i].y]),
          across = part.map((p) => dot(p, n));
        for (
          let c =
            base + Math.floor((Math.min(...across) - base) / pitch) * pitch;
          c < Math.max(...across);
          c += pitch
        ) {
          const stripe = clip(clip(part, n, c), [-n[0], -n[1]], -c - width);
          if (stripe.length < 3) continue;
          // Cut into 2 m lengths, to follow the road surface.
          const along = stripe.map((p) => dot(p, dir));
          for (let d = Math.min(...along); d < Math.max(...along); d += 2) {
            const piece = clip(
              clip(stripe, dir, d),
              [-dir[0], -dir[1]],
              -d - 2,
            );
            // The piece is convex: a fan fills it.
            for (let i = 2; i < piece.length; i++)
              triangle(piece[0], piece[i - 1], piece[i], WHITE);
          }
        }
      }
    };
    if (axis) {
      stripes(clip(outline, r, dot(axis, r)), angle, axis);
      stripes(clip(outline, [-r[0], -r[1]], -dot(axis, r)), -angle, axis);
    } else stripes(outline, angle, outline[0]);
    if (border) line([...outline, outline[0]], { width: border, color: edge });
  }

  /** 停止線 from a to b; give the road direction to end it flush with lines. */
  function stopLine(
    a: Point,
    b: Point,
    road?: Point,
    width = LINES.stopLine.width,
  ) {
    line({ points: [a, b], ends: [road, road] }, { width });
  }

  /**
   * 横断歩道 without side lines: bars along the road, spaced from kerb `a` to
   * kerb `b`. `road` sets their direction on a skewed crossing.
   */
  function crossing(
    a: Point,
    b: Point,
    {
      road = right(way(a, b)),
      depth = JP_ROAD_MARKINGS.crossingDimensions.depthM,
      bar = JP_ROAD_MARKINGS.crossingDimensions.barWidthM,
      gap = JP_ROAD_MARKINGS.crossingDimensions.gapM,
    } = {},
  ) {
    const u = way(a, b),
      span = length(add(b, a, -1)),
      f = unit(road);
    for (const center of crossingBarCenters(0, span, bar, gap)) {
      const p = add(a, u, center);
      line(
        [add(p, f, -depth / 2), add(p, f, depth / 2)],
        { width: bar },
        "bar",
      );
    }
  }

  /** 横断歩道あり: the 5 m by 1.5 m diamond, centred on `at`. */
  function diamond(at: Point, heading: Point) {
    const f = unit(heading),
      r = right(f);
    const dimensions = JP_ROAD_MARKINGS.diamondDimensions;
    const corners = [
      add(at, f, dimensions.lengthM / 2),
      add(at, r, dimensions.widthM / 2),
      add(at, f, -dimensions.lengthM / 2),
      add(at, r, -dimensions.widthM / 2),
    ];
    line([...corners, corners[0]], { width: dimensions.strokeM }, "bar");
  }

  /**
   * 進行方向別通行区分 arrow, 5 m long (unverified shape), tail at `at`.
   * `ways` is any of L, S and R, as for laneArrow in markings.ts.
   */
  function arrow(at: Point, heading: Point, ways: string) {
    const f = unit(heading),
      r = right(f);
    const to = ([x, y]: number[]) => add(add(at, r, x), f, y);
    for (const shape of arrowPolygons(ways)) polygon(shape.map(to));
  }

  function geometry() {
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(position, 3));
    g.setAttribute("color", new T.Float32BufferAttribute(color, 3));
    g.setAttribute(
      "normal",
      new T.Float32BufferAttribute(
        position.map((_, i) => (i % 3 === 1 ? 1 : 0)),
        3,
      ),
    );
    return g;
  }

  return {
    tag,
    line,
    pathLine,
    hatch,
    stopLine,
    crossing,
    diamond,
    arrow,
    polygon,
    geometry,
  };
}
