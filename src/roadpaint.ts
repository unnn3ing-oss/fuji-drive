// Japanese road paint (区画線・道路標示) as flat geometry in one mesh. Points are
// [x, z] in metres. Sizes follow the usual forms; "unverified" ones have not
// been checked against the drawings in the ordinance (標識令) or the police
// standard (交通規制基準).
import * as T from "three/webgpu";
import type { Point } from "./rules";

type Height = (x: number, z: number) => number;

export const WHITE = 0xf1f0e8;
export const YELLOW = 0xe89a2c;

export type Style = {
  width: number;
  /** Dash and gap lengths; a line without them is solid. */
  dash?: number;
  gap?: number;
  /** Metres of the dash pattern already used up where the line starts. */
  phase?: number;
  color?: number;
};

export const LINES = {
  /** 車道中央線, broken: 5 m dashes and gaps. */
  centre: { width: 0.15, dash: 5, gap: 5 },
  /** 車道中央線, solid white (carriageway halves of 6 m or more). */
  centreSolid: { width: 0.15 },
  /** 追越しのための右側部分はみ出し通行禁止 */
  noPassing: { width: 0.15, color: YELLOW },
  /** 車道境界線: 3-10 m dashes, gaps 1-2 dashes long. */
  lane: { width: 0.15, dash: 5, gap: 5 },
  /** 進路変更禁止 */
  noLaneChange: { width: 0.15, color: YELLOW },
  /** 車道外側線 */
  edge: { width: 0.15 },
  /** ドットライン: an edge line carried across a junction. */
  dots: { width: 0.15, dash: 1, gap: 1 },
  /** 交差点内の導流線; dash and gap unverified. */
  guide: { width: 0.15, dash: 1, gap: 1 },
} satisfies Record<string, Style>;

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

  function triangle(a: Point, b: Point, c: Point, hex: number) {
    const turn = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]);
    if (Math.abs(turn) < 1e-8) return;
    const tint = new T.Color(hex);
    for (const p of turn > 0 ? [a, b, c] : [a, c, b]) {
      position.push(p[0], height(...p) + lift, p[1]);
      color.push(tint.r, tint.g, tint.b);
    }
  }

  /** A filled polygon, for small shapes. */
  function polygon(points: Point[], hex = WHITE) {
    if (points.length < 3) return;
    const flat = points.map((p) => new T.Vector2(...p));
    for (const [a, b, c] of T.ShapeUtils.triangulateShape(flat, []))
      triangle(
        [flat[a].x, flat[a].y],
        [flat[b].x, flat[b].y],
        [flat[c].x, flat[c].y],
        hex,
      );
  }

  /** A solid or broken line with mitred corners. */
  function line(stroke: Point[] | Stroke, style: Style = LINES.edge) {
    const { points: raw, ends = [] } = Array.isArray(stroke)
      ? { points: stroke }
      : stroke;
    const points = tidy(raw);
    if (points.length < 2) return;
    const { width, dash, gap = dash, phase = 0, color: hex = WHITE } = style;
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
      if (!dash) paint(0, span);
      else {
        const period = dash + gap!;
        for (
          let d = Math.floor((start + phase) / period) * period - phase - start;
          d < span - 1e-6;
          d += period
        ) {
          const from = Math.max(0, d),
            to = Math.min(span, d + dash);
          if (to - from > 1e-6) paint(from, to);
        }
      }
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
  function stopLine(a: Point, b: Point, road?: Point, width = 0.45) {
    line({ points: [a, b], ends: [road, road] }, { width });
  }

  /**
   * 横断歩道 without side lines: bars along the road, spaced from kerb `a` to
   * kerb `b`. `road` sets their direction on a skewed crossing.
   */
  function crossing(
    a: Point,
    b: Point,
    { road = right(way(a, b)), depth = 4, bar = 0.45, gap = 0.45 } = {},
  ) {
    const u = way(a, b),
      span = length(add(b, a, -1)),
      f = unit(road),
      count = Math.floor((span + gap) / (bar + gap));
    const first = (span - count * (bar + gap) + gap + bar) / 2;
    for (let i = 0; i < count; i++) {
      const p = add(a, u, first + i * (bar + gap));
      line([add(p, f, -depth / 2), add(p, f, depth / 2)], { width: bar });
    }
  }

  /** 横断歩道あり: the 5 m by 1.5 m diamond, centred on `at`. */
  function diamond(at: Point, heading: Point) {
    const f = unit(heading),
      r = right(f);
    const corners = [
      add(at, f, 2.5),
      add(at, r, 0.75),
      add(at, f, -2.5),
      add(at, r, -0.75),
    ];
    line([...corners, corners[0]], { width: 0.2 });
  }

  /**
   * 進行方向別通行区分 arrow, 5 m long (unverified shape), tail at `at`.
   * `ways` is any of L, S and R, as for laneArrow in markings.ts.
   */
  function arrow(at: Point, heading: Point, ways: string) {
    const f = unit(heading),
      r = right(f);
    const to = ([x, y]: number[]) => add(add(at, r, x), f, y);
    const straight = ways.includes("S");
    line([at, to([0, straight ? 3.4 : 2.2])], { width: 0.18 });
    if (straight)
      polygon(
        [
          [-0.4, 3.4],
          [0.4, 3.4],
          [0, 5],
        ].map(to),
      );
    for (const [letter, s] of [
      ["L", -1],
      ["R", 1],
    ] as const) {
      if (!ways.includes(letter)) continue;
      polygon(
        [
          [0, 1.9],
          [0.45 * s, 2.3],
          [0.45 * s, 2.55],
          [0, 2.2],
        ].map(to),
      );
      polygon(
        [
          [0.45 * s, 1.95],
          [0.95 * s, 2.55],
          [0.45 * s, 3.05],
        ].map(to),
      );
    }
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
    line,
    hatch,
    stopLine,
    crossing,
    diamond,
    arrow,
    polygon,
    geometry,
  };
}
