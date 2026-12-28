// AI lanes and cars against the paint: the rules of tools/check-lanes.mjs, held
// here so that the AI route editor judges by the very same ones. No DOM.
import { Vector3 } from "three/webgpu";
import {
  againstArrows,
  JOINT,
  MOST_TURN,
  onScurve,
  paintedArrows,
  SCURVE,
} from "./airoutes";
import { route137Section, ROUTE137_NORTH } from "./crosssection";
import type { Roads } from "./lanebuild";
import {
  flat,
  inPolygon,
  northDistance,
  onOtherRoad,
  roadPoint,
} from "./network";
import { TRACED } from "./northdata";
import { northPaint, ringCovered, ringSpans } from "./northpaint";
import {
  CROSSINGS,
  fromSouth,
  NO_PASSING,
  NORTH,
  setback,
  SIGNALS,
  SOUTH,
  span,
} from "./rules";
import {
  edgeLineAt,
  inSurvey,
  lengthOf,
  locate,
  onSurvey,
  placeAt,
  surveyedStop,
} from "./survey";
import { placeOn, type TrafficLane } from "./traffic";
import { extent, SPECS, type ModelId } from "./vehicles";

type P = number[];
type Solid = [P, P, number, string];
export type Fault = { lane: string; what: string; p: number[] };

const HALF = Math.max(...Object.values(SPECS).map((s) => s.width)) / 2;
const bodies = Object.keys(SPECS).map((id) => extent(id as ModelId));
const LONG = Math.max(...bodies.map((b) => (b.rear - b.front) / 2));
/** Whether a segment passes within `half` of a car's outline. */
function meets([a, b, half]: Solid, [x, z]: P, [u, v]: P) {
  // Along the car and across it.
  const own = ([p, q]: P) => [
    (p - x) * u + (q - z) * v,
    (p - x) * v - (q - z) * u,
  ];
  const [p, q] = [own(a), own(b)];
  let from = 0,
    to = 1;
  for (const [k, size] of [
    [0, LONG + half],
    [1, HALF + half],
  ]) {
    const d = q[k] - p[k];
    if (Math.abs(d) < 1e-9) {
      if (Math.abs(p[k]) > size) return false;
      continue;
    }
    const s = (-size - p[k]) / d,
      t = (size - p[k]) / d;
    from = Math.max(from, Math.min(s, t));
    to = Math.min(to, Math.max(s, t));
  }
  return from < to;
}

/** Where cars on these lanes would be on a line of this width: one place a
 * lane, leaving out those already on `before` thereabouts. */
export function carsOn(
  lanes: [string, number[][]][],
  line: number[][],
  width: number,
  before: number[][] = [],
) {
  const solid = (points: number[][]) =>
    points
      .slice(1)
      .map((b, i) => [points[i], b, width / 2, ""] as unknown as Solid);
  const now = solid(line),
    was = solid(before);
  const xs = line.map((p) => p[0]),
    zs = line.map((p) => p[1]);
  const [x0, x1, z0, z1] = [
    Math.min(...xs) - 8,
    Math.max(...xs) + 8,
    Math.min(...zs) - 8,
    Math.max(...zs) + 8,
  ];
  const found: { lane: string; p: number[] }[] = [];
  for (const [lane, pts] of lanes)
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]];
      if (a[0] < x0 || a[0] > x1 || a[1] < z0 || a[1] > z1) continue;
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1,
        way = [(b[0] - a[0]) / l, (b[1] - a[1]) / l] as P;
      if (
        now.some((s) => meets(s, a as P, way)) &&
        !was.some((s) => meets(s, a as P, way))
      ) {
        found.push({ lane, p: a });
        break;
      }
    }
  return found;
}

export function lanePaint({ ring, bridge, links, centers, paths }: Roads) {
  const n = ring.pts.length;
  const closest = (p: any) =>
    ring.pts.reduce(
      (b, q, i) => (flat(q, p) < flat(ring.pts[b], p) ? i : b),
      0,
    );
  const at = ([x, z]: P) => closest({ x, z });
  const node = closest(centers[0]),
    southNode = closest(centers[1]);
  const onRing = (i: number, w: number): P => {
    const p = roadPoint(ring, ((i % n) + n) % n, w);
    return [p.x, p.z];
  };

  // The solid paint, as [from, to, half its width, what it is].
  const solid: Solid[] = [];
  const line = (points: any[], half: number, what: string) =>
    points.slice(1).forEach((b, i) => solid.push([points[i], b, half, what]));
  const banned = new Set(NO_PASSING.flatMap(([a, b]) => span(at(a), at(b), n)));
  const spans = ringSpans(ring);
  const zones: [string, any][] = Object.entries(NORTH.zones).map(([k, o]) => [
    "zone " + k,
    o,
  ]);
  for (const [k, o] of SOUTH.hatches.entries())
    zones.push([
      "south zone " + k,
      o.outline.map((p) => fromSouth(centers[1], p)),
    ]);
  for (const [k, o] of [...NORTH.islands, NORTH.gravel].entries())
    zones.push(["island " + k, o]);
  const pads = [NORTH.paving, SOUTH.pad.map((p) => fromSouth(centers[1], p))];
  const inPads = ([x, z]: P) => pads.some((o) => inPolygon(x, z, o));
  for (let i = 0; i < n; i++) {
    if (ringCovered(spans, 0, i)) continue;
    const j = (i + 1) % n,
      d = northDistance(ring, ring.stations[i]);
    const wide = d < ROUTE137_NORTH.wideToM + ROUTE137_NORTH.taperM;
    for (const s of [-1, 1]) {
      // Route 137's second lane has its edge line farther out.
      const edge = (k: number) =>
        wide && s > 0
          ? route137Section(northDistance(ring, ring.stations[k])).edgeLineM
          : edgeLineAt(ring, k, s);
      const [a, b] = [onRing(i, edge(i)), onRing(j, edge(j))];
      if (
        [a, b].some(
          (p) =>
            inPads(p) ||
            onOtherRoad({ x: p[0], z: p[1] } as Vector3, ring, paths),
        )
      )
        continue;
      // Past the museum's forks the survey paints no line at this place.
      const row = !wide && ring.survey.rows[i];
      const painted =
        !row?.k ||
        row.stretch.paint[s > 0 ? "left" : "right"].some(
          ([from, to]) => row.s >= from && row.s <= to,
        );
      line([a, b], 0.075, painted ? "ring edge" : "unpainted ring edge");
    }
    if (inPads(onRing(i, 0)) || inPads(onRing(j, 0))) continue;
    if (banned.has(i) && !inSurvey(ring, i))
      line([onRing(i, 0), onRing(j, 0)], 0.075, "ring centre");
    if (wide && d < ROUTE137_NORTH.wideToM)
      line(
        [
          onRing(i, ROUTE137_NORTH.dividerM),
          onRing(j, ROUTE137_NORTH.dividerM),
        ],
        0.075,
        "route 137 lane line",
      );
  }
  for (const { stretch } of ring.survey.runs)
    for (const [a, b] of stretch.paint.centre) {
      if (b - a < 8) continue; // a dash
      const count = Math.ceil(b - a);
      line(
        Array.from({ length: count + 1 }, (_, k) => {
          const s = Math.min(a + ((b - a) * k) / count, lengthOf(stretch));
          const p = onSurvey(ring, placeAt(ring, stretch, s), 0, 0);
          return [p.x, p.z];
        }),
        0.075,
        "surveyed centre",
      );
    }
  for (let i = TRACED.bridge.eased; i < bridge.pts.length - 1; i++) {
    if (flat(bridge.pts[i], centers[1]) < 72) continue;
    for (const [w, half] of [
      [-3.25, 0.075],
      [0, 0.15],
      [3.25, 0.075],
    ])
      line(
        [i, i + 1].map((k) => {
          const p = roadPoint(bridge, k, w);
          return [p.x, p.z];
        }),
        half,
        "bridge line",
      );
  }
  const south = (points: any[]) => points.map((p) => fromSouth(centers[1], p));
  line(south(SOUTH.curve(SOUTH.centre)), 0.15, "south centre");
  line(
    south([
      [-46, SOUTH.left],
      [SOUTH.stopLine, SOUTH.left],
    ]),
    0.075,
    "south left-turn line",
  );
  const paint = northPaint(paths, centers[0]);
  // Where the road is surveyed its paint is the survey's alone: the junction's
  // long lines up Route 137 must not run on over it.
  const doubled = [...paint.orange, ...paint.dashed, ...paint.solid]
    .flat()
    .filter(([x, z]) => {
      const i = closest({ x, z });
      const row = ring.survey.rows[i];
      // Within its length, but for the last two metres, where the lines meet.
      return (
        flat({ x, z } as Vector3, ring.pts[i]) < 9 &&
        !!row &&
        locate(row.stretch, x, z).s < lengthOf(row.stretch) - 2
      );
    });
  for (const l of paint.solid) line(l, 0.075, "north line");
  for (const [a, b] of paint.orange) line([a, b], 0.15, "north orange");
  for (const l of paint.dashed) line(l, 0.075, "north lane line");

  // What the survey does paint along the museum, where the ramp's lane leaves
  // the ring and comes back: its solid lines, however they run.
  for (const { stretch } of ring.survey.runs) {
    if (stretch.id !== "old-r21-500-577") continue;
    const { lines, curve, hatch } = stretch.paint;
    const at = ([s, w]: any) => {
      const p = onSurvey(ring, placeAt(ring, stretch, s), w, 0);
      return [p.x, p.z];
    };
    for (const points of [...lines.map((l) => l.points), curve]) {
      const run = points
        .slice(1)
        .reduce(
          (d, [a, b], k) => d + Math.hypot(a - points[k][0], b - points[k][1]),
          0,
        );
      if (run >= 8) line(points.map(at), 0.075, "museum line");
    }
    for (const shape of hatch)
      line([...shape, shape[0]].map(at), 0, "museum hatching");
  }

  const CELL = 8,
    cells = new Map<number, Solid[]>();
  const cell = (x: number, z: number) =>
    Math.floor(x / CELL) * 100000 + Math.floor(z / CELL);
  for (const s of solid) {
    const [[a, b], [c, d]] = s as any as [number[], number[]];
    const steps = Math.ceil(Math.hypot(c - a, d - b) / 4) || 1;
    const keys = new Set<number>();
    for (let k = 0; k <= steps; k++)
      keys.add(cell(a + ((c - a) * k) / steps, b + ((d - b) * k) / steps));
    for (const key of keys) {
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key)!.push(s);
    }
  }
  // OSM draws a few corners of the ring as bends of 3 to 6 m radius, tighter than
  // any car can steer (about 4.5 m to its outer wheel). What a car overhangs
  // there says nothing about its lane; within 15 m of them, where the lane is
  // eased round, its paint is listed, not judged. How it turns is judged anywhere.
  const heading = (i: number) => {
    const [a, b] = [
      ring.pts[((i % n) + n) % n],
      ring.pts[(((i + 1) % n) + n) % n],
    ];
    return Math.atan2(b.z - a.z, b.x - a.x);
  };
  const SHARP = 28; // degrees in 3 m
  const corners = ring.pts.filter((_, i) => {
    if (ringCovered(spans, 0, i) || flat(ring.pts[i], centers[1]) < 40)
      return false;
    const turn = Math.abs(heading(i) - heading(i - 1)) % (2 * Math.PI);
    return (Math.min(turn, 2 * Math.PI - turn) * 180) / Math.PI > SHARP;
  });
  // The arrows painted on the road.
  const arrows = paintedArrows(ring);

  /** Judges a car at p heading along `way` on lane `id`, and reports what it is
   * on. `hint` is kept from place to place along one lane or for one car. */
  function judge(
    id: string,
    p: P,
    way: P,
    hint: Record<string, number>,
    report: (what: string) => void,
  ) {
    const near = new Set<Solid>();
    for (const i of [-4, 4])
      for (const j of [-4, 4])
        for (const o of cells.get(cell(p[0] + i, p[1] + j)) ?? []) near.add(o);
    // The ramp's lane is judged by what is painted where it forks and merges;
    // the other lanes keep to the lines the sections give, as before.
    const skip = id === "ramp21" ? "unpainted ring edge" : "museum";
    for (const o of near)
      if (!o[3].startsWith(skip) && meets(o, p, way))
        report("on " + o[3].replace("unpainted ", ""));
    for (const [what, outline] of zones) {
      if (Math.hypot(outline[0][0] - p[0], outline[0][1] - p[1]) > 260)
        continue;
      for (const f of [-1, 0, 1])
        for (const g of [-1, 1]) {
          const q = [
            p[0] + way[0] * LONG * f + way[1] * HALF * g,
            p[1] + way[1] * LONG * f - way[0] * HALF * g,
          ];
          if (inPolygon(q[0], q[1], outline)) report("on " + what);
        }
    }
    // Keep left: along a two-way road the car stays on its own side.
    if (inPads(p)) return;
    const [x, z] = p;
    const search = (path: typeof ring, from?: number): [number, number] => {
      let best = from ?? 0,
        gap = Infinity;
      const [lo, hi] =
        from === undefined ? [0, path.pts.length] : [from - 8, from + 9];
      for (let k = lo; k < hi; k++) {
        const m = ((k % path.pts.length) + path.pts.length) % path.pts.length;
        const d = flat(path.pts[m], { x, z } as Vector3);
        if (d < gap) [best, gap] = [m, d];
      }
      return [best, gap];
    };
    for (const road of [ring, bridge]) {
      // Found far off, it cannot be near again until so much has been driven.
      const { id: name } = road;
      if (
        Math.hypot(x - hint[name + "x"], z - hint[name + "z"]) <
        hint[name + "far"]
      )
        continue;
      let [k, gap] = search(road, hint[name]);
      if (gap > 20) [k, gap] = search(road);
      if (gap > 20)
        Object.assign(hint, {
          [name + "x"]: x,
          [name + "z"]: z,
          [name + "far"]: gap - 8,
        });
      hint[road.id] = k;
      if (gap > 5.5 || (road === ring && ringCovered(spans, 0, k))) continue;
      const side = road.side[k];
      const along = way[1] * side.x - way[0] * side.z;
      if (Math.abs(along) < 0.9) continue;
      const w = (x - road.pts[k].x) * side.x + (z - road.pts[k].z) * side.z;
      if (w * Math.sign(along) < HALF)
        report("over the middle of the " + road.id);
    }
  }

  return {
    ring,
    solid,
    zones,
    corners,
    arrows,
    doubled,
    judge,
    onRing,
    at,
    south,
    southNode,
    oneWay: SCURVE as number[][],
    closest,
  };
}
export type LanePaint = ReturnType<typeof lanePaint>;

/** Gathers faults, one of a kind per lane every 12 m; near the ring's tight
 * corners the paint is listed as excused, not judged. */
export function faultLog({ corners }: Pick<LanePaint, "corners">) {
  const excused: number[][] = [],
    faults: Fault[] = [];
  const fault = (lane: string, what: string, p: P, anywhere?: boolean) => {
    if (
      !anywhere &&
      corners.some((c) => Math.hypot(c.x - p[0], c.z - p[1]) < 15)
    ) {
      if (!excused.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 25))
        excused.push(p.map(Math.round));
      return;
    }
    if (
      !faults.some(
        (f) =>
          f.lane === lane &&
          f.what === what &&
          Math.hypot(f.p[0] - p[0], f.p[1] - p[1]) < 12,
      )
    )
      faults.push({ lane, what, p: p.map((v) => +v.toFixed(1)) });
  };
  return { faults, excused, fault };
}
type Report = ReturnType<typeof faultLog>["fault"];
type Lanes = [string, number[][]][];

/** A lane as the cars drive it, a place every 0.5 m, between two of its
 * metres. */
export const sampleOf = (l: TrafficLane, from = 0, to = l.at.at(-1)!) =>
  Array.from({ length: Math.ceil((to - from) / 0.5) }, (_, k) => {
    const { pos } = placeOn(l, from + k / 2);
    return [pos.x, pos.z];
  });

/** A car's body along each lane, a place every 0.75 m; how many places. */
export function paintAlong(paint: LanePaint, lanes: Lanes, fault: Report) {
  let places = 0;
  for (const [id, pts] of lanes) {
    const run = [0];
    for (let i = 1; i < pts.length; i++)
      run.push(
        run[i - 1] +
          Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]),
      );
    const hint: Record<string, number> = {};
    for (let s = 0, i = 1; s < run.at(-1)!; s += 0.75) {
      while (run[i] < s) i++;
      const t = (s - run[i - 1]) / (run[i] - run[i - 1] || 1);
      const [a, b] = [pts[i - 1], pts[i]];
      const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1,
        way = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
      places++;
      paint.judge(id, p, way, hint, (what) => fault(id, what, p));
    }
  }
  return places;
}

/** One way means one way: no lane runs against a painted arrow, nor south on
 * the S-curve. Gives how many northbound places pass each of its points. */
export function oneWay(paint: LanePaint, lanes: Lanes, fault: Report) {
  const { ring, arrows } = paint;
  for (const [id, pts] of lanes)
    againstArrows(arrows, pts as [number, number][], (a) =>
      fault(id, "against a painted arrow", a, true),
    );
  const northbound = paint.oneWay.map(() => 0);
  for (const [id, pts] of lanes)
    onScurve(ring, pts as [number, number][], (p) =>
      fault(id, "southbound on the one-way S-curve", p, true),
    ).forEach((n, i) => i < northbound.length && (northbound[i] += n));
  return northbound;
}

// No lane turns harder than a car can steer (about 3.8 m to its middle), and
// one goes on where and as the last one ended: a car never flips or jumps.
export const degrees = ([a, b]: P, [c, d]: P) =>
  (Math.abs(Math.atan2(a * d - b * c, a * c + b * d)) * 180) / Math.PI;
export function shapes(lanes: TrafficLane[], fault: Report) {
  const facing = (l: TrafficLane, s: number) => {
    const { pos, forward } = placeOn(l, s);
    return { p: [pos.x, pos.z], way: [forward.x, forward.z] };
  };
  for (const l of lanes) {
    const end = l.at.at(-1)!;
    let last = facing(l, 0);
    for (let s = 0.25; s <= end; s += 0.25) {
      const now = facing(l, s);
      const moved = Math.hypot(now.p[0] - last.p[0], now.p[1] - last.p[1]);
      const turn = degrees(last.way, now.way) / Math.max(moved, 0.1);
      if (turn > MOST_TURN) fault(l.id, "turns too sharply", now.p, true);
      last = now;
    }
    last = facing(l, end);
    for (const next of l.next) {
      // Off the map's edge south of the bridge cars vanish and come back.
      if (l.id === "south" && next.id === "north") continue;
      const now = facing(next, 0);
      const turn = degrees(last.way, now.way),
        jump = Math.hypot(now.p[0] - last.p[0], now.p[1] - last.p[1]);
      if (turn > JOINT || jump > 0.1)
        fault(`${l.id} to ${next.id}`, "joins with a jerk", now.p, true);
    }
  }
}

/** The painted stop lines: a name, the stroke, and which signal it obeys
 * (undefined: a stop sign). */
export function stopStrokes({
  onRing,
  at,
  south,
  southNode,
  ring,
  closest,
}: LanePaint) {
  const n = ring.pts.length;

  const strokes: any[] = [
    ["north-east arm", NORTH.stops.northEast, false],
    ["ring leg", NORTH.stops.leg, true],
    ["slip road", NORTH.stops.slip, undefined],
    [
      "south, off the bridge",
      south([
        [SOUTH.stopLine, 1.2],
        [SOUTH.stopLine, 8.9],
      ]),
      false,
    ],
    [
      "south, towards the bridge",
      south([
        [SOUTH.northStop, -3.4],
        [SOUTH.northStop, 1.3],
      ]),
      false,
    ],
    ...SOUTH.sideStop.map((k, i) => {
      const j = southNode + Math.round(k / 3),
        left = i ? -1 : 1;
      return [
        "south ring arm " + i,
        [onRing(j, 0.15 * left), onRing(j, 3.3 * left)],
        true,
      ];
    }),
    ...SIGNALS.flatMap((p) => {
      const index = at(p);
      return setback(index, CROSSINGS.map(at), n).map((metres, k) => {
        const direction = k ? -1 : 1;
        const surveyed = surveyedStop(ring, index, direction),
          back = surveyed ?? metres;
        const j =
          index - direction * (surveyed ? back / 3 : Math.round(back / 3));
        /** Between road points, for a line measured in metres. */
        const on = (w: number) => {
          const [a, b] = [Math.floor(j), Math.floor(j) + 1].map((i) =>
            onRing(i, w),
          );
          return a.map((v, i) => v + (b[i] - v) * (j - Math.floor(j)));
        };
        return [
          `signal ${p} way ${direction}`,
          [on(0.1 * direction), on(3.2 * direction)],
          false,
        ];
      });
    }),
  ];
  return strokes;
}
/** Metres along a lane at which a stroke lies across it. */
function crossing(l: TrafficLane, [a, b]: P[]) {
  const u = b[0] - a[0],
    v = b[1] - a[1];
  const beyond = (p: Vector3) => (p.x - a[0]) * v - (p.z - a[1]) * u;
  const inside = (p: Vector3) =>
    ((p.x - a[0]) * u + (p.z - a[1]) * v) / (u * u + v * v);
  for (let i = 1; i < l.pts.length; i++) {
    const [p, q] = [l.pts[i - 1], l.pts[i]],
      [d, e] = [beyond(p), beyond(q)];
    if (d * e > 0 || d === e) continue;
    const t = d / (d - e),
      m = inside(p.clone().lerp(q, t));
    if (m > -0.1 && m < 1.1) return l.at[i - 1] + (l.at[i] - l.at[i - 1]) * t;
  }
}

type Flow = {
  cars: any[];
  lanes: Record<string, TrafficLane>;
  advance(dt: number, obstacles: Vector3[]): void;
  phase(bridge?: boolean): string;
};
export type Watch = {
  halt?(what: string, short: number): void;
  crossed?(what: string): void;
  left?(from: string, to: string): void;
  /** Also judge every car's body and way where it is, every 0.5 m driven. */
  bodies?: boolean;
};
/** Runs the traffic a step at a time and reports a car that swings round, runs
 * a stop line or a red, and on request one that is where it must not be. The
 * faults are reported with the number of the car. */
export function watch(
  paint: LanePaint,
  flow: Flow,
  fault: (
    lane: string,
    what: string,
    p: P,
    anywhere: boolean,
    car: number,
  ) => void,
  hooks: Watch = {},
) {
  const lines = new Map<TrafficLane, any[]>(
    Object.values(flow.lanes).map((l) => [l, []]),
  );
  const strokes = stopStrokes(paint);
  for (const [what, stroke, phase] of strokes) {
    let seen = 0;
    for (const [l, list] of lines) {
      const s = crossing(l, stroke as P[]);
      if (s === undefined) continue;
      // Its own way only: the line lies on the left of those it stops.
      list.push({ what, s, phase });
      seen++;
    }
    if (!seen) throw new Error("no lane meets the stop line: " + what);
  }
  const slowest = flow.cars.map(() => Infinity);
  const reach = flow.cars.map((c) => {
    const { front, rear } = extent(c.model as ModelId);
    return (rear - front) / 2;
  });
  const judged: { p: P; hint: Record<string, number>; lane?: TrafficLane }[] =
    flow.cars.map(() => ({ p: [Infinity, Infinity], hint: {} }));
  let step = 0;
  const advance = (dt: number) => {
    const before = flow.cars.map(
      (c) =>
        [
          c.lane as TrafficLane,
          c.s as number,
          [c.pos.x, c.pos.z],
          [c.forward.x, c.forward.z],
        ] as [TrafficLane, number, number[], number[]],
    );
    flow.advance(dt, []);
    flow.cars.forEach((c, i) => {
      const [l, s, [x, z], way] = before[i];
      const moved = Math.hypot(c.pos.x - x, c.pos.z - z);
      if (
        step &&
        moved < 2 &&
        degrees(way, [c.forward.x, c.forward.z]) > MOST_TURN * moved + JOINT
      )
        fault(c.lane.id, "a car swings round", [x, z], true, i);
      const j = judged[i];
      if (
        hooks.bodies &&
        Math.hypot(c.pos.x - j.p[0], c.pos.z - j.p[1]) >= 0.5
      ) {
        if (j.lane !== c.lane) j.hint = {};
        j.lane = c.lane;
        j.p = [c.pos.x, c.pos.z];
        const long = Math.hypot(c.forward.x, c.forward.z) || 1,
          ahead = [c.forward.x / long, c.forward.z / long];
        const p = j.p,
          id = c.lane.id;
        paint.judge(id, p, ahead, j.hint, (what) => {
          // As along the lanes: the ramp's lane answers for its own paint.
          fault(id, what, p, false, i);
        });
        againstArrows(
          paint.arrows,
          [
            [p[0], p[1]],
            [p[0] + ahead[0], p[1] + ahead[1]],
          ],
          () => fault(id, "against a painted arrow", p, true, i),
        );
        if (paint.oneWay.length)
          onScurve(
            paint.ring,
            [
              [p[0], p[1]],
              [p[0] + ahead[0], p[1] + ahead[1]],
            ],
            () => fault(id, "southbound on the one-way S-curve", p, true, i),
          );
      }
      if (c.lane !== l) {
        hooks.left?.(l.id, c.lane.id);
        slowest[i] = Infinity;
        return;
      }
      for (const o of lines.get(l)!) {
        const [d, e] = [o.s - s - reach[i], o.s - c.s - reach[i]];
        if (e < 4 && e > -0.2) slowest[i] = Math.min(slowest[i], c.speed);
        if (c.speed < 0.1 && e < 1.6 && e > -reach[i] * 2)
          hooks.halt?.(o.what, e);
        if (!(d > 0 && e <= 0)) continue;
        hooks.crossed?.(o.what);
        if (o.phase === undefined) {
          if (slowest[i] > 0.2)
            fault(
              l.id,
              "ran the stop line: " + o.what,
              [c.pos.x, c.pos.z],
              false,
              i,
            );
        } else if (flow.phase(o.phase) === "red")
          fault(l.id, "ran the red: " + o.what, [c.pos.x, c.pos.z], false, i);
        slowest[i] = Infinity;
      }
    });
    step++;
  };
  return { advance, strokes };
}
