import { applyRoutes, rampRoll, rampRoute } from "./airoutes";
import type { Route } from "./airoutesdata";
import { roadRoll } from "./crossfall";
import * as T from "three/webgpu";
import { surveyed } from "./survey";
import {
  LEGACY_LANE_OFFSET,
  ROUTE137_NORTH,
  route137Section,
} from "./crosssection";
import {
  flat,
  laneAtPoint,
  makePath,
  northDistance,
  roadPoint,
  type Path,
} from "./network";
import { southHeight } from "./junction";
import {
  fromSouth,
  NORTH,
  NORTH_STOPS,
  SOUTH,
  inSouthLane,
  type Point,
} from "./rules";

export type Lane = Pick<Path, "pts" | "side"> & Partial<Path>;
export function signalPhase(t: number, bridge = false) {
  const phase = (t + (bridge ? 16 : 0)) % 32;
  return phase < 12 ? "green" : phase < 15 ? "amber" : "red";
}
export type Detour = {
  from: number;
  to: number;
  direction: number;
  pts: T.Vector3[];
  road?: Path; // the same road, for its crossfall
};
/** Where a surveyed lane is as narrow as a car, keep its side off the line:
 * the car gives way towards the middle of the road. */
function inside(path: Pick<Path, "survey">, i: number, w: number) {
  const row = path.survey?.rows[i];
  if (!row?.k) return w;
  const v = surveyed(row.stretch, row.s);
  const line = Math.abs(w > 0 ? v.leftOut : v.rightOut);
  // The widest car's half width, half a line and a finger between.
  return line > 1.8
    ? Math.sign(w) * Math.min(Math.abs(w), Math.max(0.94, line - 1.035))
    : w;
}

export function sampleLane(
  path: Lane,
  index: number,
  direction: number,
  detour?: Detour,
  laneId?: string,
) {
  const { pts, side } = path,
    n = pts.length;
  const a = ((Math.floor(index) % n) + n) % n,
    b = (a + 1) % n;
  const f = index - Math.floor(index);
  if (
    detour &&
    direction === detour.direction &&
    index >= detour.from &&
    index <= detour.to
  )
    return sampleDetour(path, index, direction, detour);
  const forward = pts[b]
    .clone()
    .sub(pts[a])
    .normalize()
    .multiplyScalar(direction);
  const offsetA =
    laneAtPoint(path, a, direction, laneId) ?? LEGACY_LANE_OFFSET * direction;
  const offsetB =
    laneAtPoint(path, b, direction, laneId) ?? LEGACY_LANE_OFFSET * direction;
  const pos = roadPoint(path, a, inside(path, a, offsetA)).lerp(
    roadPoint(path, b, inside(path, b, offsetB)),
    f,
  );
  return { pos, forward };
}
// A one-way slip road replaces the ring for one direction. Positions blend
// from the ring lane to the slip centreline so cars do not jump at either end.
function sampleDetour(
  path: Lane,
  index: number,
  direction: number,
  { from, to, pts }: Detour,
) {
  const lengths = [0];
  for (let i = 1; i < pts.length; i++)
    lengths.push(lengths[i - 1] + pts[i].distanceTo(pts[i - 1]));
  const u = ((index - from) / (to - from)) * lengths[lengths.length - 1];
  let i = 1;
  while (i < pts.length - 1 && lengths[i] < u) i++;
  const slip = pts[i - 1]
    .clone()
    .lerp(pts[i], (u - lengths[i - 1]) / (lengths[i] - lengths[i - 1]));
  const forward = pts[i]
    .clone()
    .sub(pts[i - 1])
    .normalize()
    .multiplyScalar(direction);
  const ring = sampleLane(path, index, direction);
  const w = Math.min(1, Math.min(index - from, to - index) / 4);
  return {
    pos: ring.pos.lerp(slip, w),
    forward: ring.forward.lerp(forward, w).normalize(),
  };
}
const MODELS = ["tallwagon", "hatch", "offroad", "crossover"] as const;
const UP = new T.Vector3(0, 1, 0);
// Lanes split this many ring points (3 m each) before the branch junction.
const CUT = 4;
// Road points over which a lane traced from the scan eases into the estimated
// one beyond it.
const EASE = 8;
// Points up the north-east arm at which both ways into it have become one: past
// the hatched wedge and the median's nose.
const MERGE = 9;
// Radians a lane turns in a metre at most, a circle of about 8 m. The ring's
// points are 3 m apart, so it is held to a little less.
const SHARPEST = 0.13,
  RING_SHARPEST = 0.12;

// `gate` names the group a stop line at a bridge junction belongs to: a green
// there also waits for the cars of the group it crosses to have left. A `sign`
// has no signal: cars halt at it, then give way to those on `into`.
type Gate = "leg" | "main" | "southRing" | "southBridge";
const CROSSES: Record<Gate, Gate> = {
  leg: "main",
  main: "leg",
  southRing: "southBridge",
  southBridge: "southRing",
};
type Stop = { s: number; bridge: boolean; gate?: Gate; sign?: TrafficLane[] };
export type TrafficLane = {
  id: string;
  pts: T.Vector3[];
  at: number[]; // metres along the lane for each point
  rolls?: number[];
  // The directions in which it leaves and reaches its neighbours.
  start?: T.Vector3;
  finish?: T.Vector3;
  stops: Stop[];
  next: TrafficLane[];
  ring?: { start: number; direction: number };
  // Turn signals, -1 left and 1 right, between two places in metres along the
  // lane. One before the start is shown on the lane that leads here.
  signals?: { from: number; to: number; side: -1 | 1 }[];
  // Metres of the lane that lie inside a junction, by group.
  box?: { gate: Gate; from: number; to: number };
  // Oncoming movement this one crosses: its approach and the lane it takes.
  yieldTo?: { approach: TrafficLane; movement: TrafficLane };
  // It gives way there, if not where the lane begins.
  yieldAt?: number;
};
export type Car = {
  model: (typeof MODELS)[number];
  lane: TrafficLane;
  s: number;
  plan: TrafficLane;
  trips: number;
  speed: number;
  obeyed?: Stop; // the stop sign it last halted at
  halt?: number; // seconds left standing after the player ran into it
  roll: number;
  pos: T.Vector3;
  forward: T.Vector3;
  index: number; // ring point, while on a ring lane
  direction: number;
};
export type Branch = {
  at: number; // ring index of the junction
  bridge: Lane;
  stub: Lane;
  south: { x: number; z: number }; // the node south of the bridge
  // Southbound, in ring order: where the left-turn slip leaves, where traffic
  // is back on the ring, and the curve from the junction to that point.
  fork: number;
  join: number;
  slip: Lane;
};

function lane(id: string, pts: T.Vector3[], unit?: number): TrafficLane {
  const at = [0];
  for (let i = 1; i < pts.length; i++)
    at.push(at[i - 1] + (unit ?? pts[i].distanceTo(pts[i - 1])));
  return { id, pts, at, stops: [], next: [] };
}
const gapOf = (a: T.Vector3, b: T.Vector3) =>
  Math.hypot(b.x - a.x, b.z - a.z) || 1e-6;
function locate(l: TrafficLane, s: number) {
  let lo = 0,
    hi = l.at.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (l.at[mid] <= s) lo = mid;
    else hi = mid - 1;
  }
  const { pts, at } = l;
  const [z, a, b, c] = [-1, 0, 1, 2].map((k) => pts[lo + k]);
  const span = at[lo + 1] - at[lo] || 1;
  // At a join it goes on in the direction shared with the neighbouring lane.
  const chord = gapOf(a, b);
  const joint = (way?: T.Vector3) => way?.clone().multiplyScalar(chord);
  const first = z ? undefined : joint(l.start),
    final = c ? undefined : joint(l.finish);
  const f = Math.min(1, (s - at[lo]) / span);
  const roll = l.rolls ? T.MathUtils.lerp(l.rolls[lo], l.rolls[lo + 1], f) : 0;
  // A smooth curve through the points on the map; straight between heights.
  const g = 1 - f,
    pos = a.clone().lerp(b, f),
    forward = b.clone().sub(a);
  for (const k of ["x", "z"] as const) {
    const own = b[k] - a[k];
    const u = z
        ? ((b[k] - z[k]) * chord) / (gapOf(z, a) + chord)
        : (first?.[k] ?? own),
      v = c
        ? ((c[k] - a[k]) * chord) / (chord + gapOf(b, c))
        : (final?.[k] ?? own);
    pos[k] =
      a[k] * g * g * (1 + 2 * f) +
      u * f * g * g +
      b[k] * f * f * (3 - 2 * f) -
      v * f * f * g;
    forward[k] = 6 * f * g * own + u * g * (1 - 3 * f) + v * f * (3 * f - 2);
  }
  return { pos, forward: forward.normalize(), roll };
}
/** Where a car `s` metres along a lane is, and which way it faces. */
export const placeOn = locate;
/** Eases bends no car could steer round, such as the corners of OSM's line. */
function relax({ pts, ring }: TrafficLane) {
  const most = ring ? RING_SHARPEST : SHARPEST;
  for (let round = 0; round < 400; round++) {
    let sharp = false;
    for (let i = 1; i < pts.length - 1; i++) {
      const [a, p, b] = [pts[i - 1], pts[i], pts[i + 1]];
      const [u, v, x, y] = [p.x - a.x, p.z - a.z, b.x - p.x, b.z - p.z];
      const turn = Math.abs(Math.atan2(u * y - v * x, u * x + v * y));
      if (turn <= (most * (Math.hypot(u, v) + Math.hypot(x, y))) / 2) continue;
      sharp = true;
      p.x += ((a.x + b.x) / 2 - p.x) * 0.2;
      p.z += ((a.z + b.z) / 2 - p.z) * 0.2;
    }
    if (!sharp) break;
  }
}

/** Metres from p to the nearest place on a lane. */
const metresOff = (l: TrafficLane, p: T.Vector3) =>
  flat(locate(l, metresTo(l, p)).pos, p);

/** Metres along a lane to the place on it nearest to p. */
function metresTo({ pts, at }: TrafficLane, p: T.Vector3) {
  let best = Infinity,
    s = 0;
  pts.slice(1).forEach((b, i) => {
    const a = pts[i],
      [u, v] = [b.x - a.x, b.z - a.z];
    const t = T.MathUtils.clamp(
      ((p.x - a.x) * u + (p.z - a.z) * v) / (u * u + v * v || 1),
      0,
      1,
    );
    const d = Math.hypot(p.x - a.x - u * t, p.z - a.z - v * t);
    if (d < best) [best, s] = [d, at[i] + (at[i + 1] - at[i]) * t];
  });
  return s;
}

/** Gives lanes that meet one direction where they do. */
function join(lanes: TrafficLane[]) {
  const meet = (a: TrafficLane, b: TrafficLane) =>
    flat(a.pts[a.pts.length - 1], b.pts[0]) < 0.5;
  for (const first of lanes) {
    // Every lane that ends or starts at this one's end.
    const outs = first.next.filter((l) => meet(first, l));
    if (!outs.length || first.finish) continue;
    const ins = lanes.filter((l) =>
      l.next.some((m) => outs.includes(m) && meet(l, m)),
    );
    const way = new T.Vector3();
    const add = (a: T.Vector3, b: T.Vector3, share: number) =>
      way.addScaledVector(b.clone().sub(a).setY(0).normalize(), share);
    for (const { pts } of ins)
      add(pts[pts.length - 2], pts[pts.length - 1], 1 / ins.length);
    for (const { pts } of outs) add(pts[0], pts[1], 1 / outs.length);
    way.normalize();
    for (const l of ins) l.finish = way;
    for (const l of outs) l.start = way;
  }
}
const length = (l: TrafficLane) => l.at[l.at.length - 1];

// Metres before a turn or a change of lane at which drivers signal.
const NOTICE = 30;
/** The turn signal a car shows: -1 left, 1 right, 0 none. */
export function turnSignal({
  lane,
  plan,
  s,
}: Pick<Car, "lane" | "plan" | "s">) {
  const shown = (l: TrafficLane, at: number) =>
    l.signals?.find(({ from, to }) => at >= from && at <= to)?.side;
  return shown(lane, s) ?? shown(plan, s - length(lane)) ?? 0;
}

/** A curve from the end of one lane into another, tangent to both. */
function connector(id: string, from: TrafficLane, to: TrafficLane) {
  const a = from.pts[from.pts.length - 1],
    b = to.pts[0];
  const u = a
      .clone()
      .sub(from.pts[from.pts.length - 2])
      .normalize(),
    v = to.pts[1].clone().sub(b).normalize();
  const reach = a.distanceTo(b) * 0.4;
  const curve = new T.CubicBezierCurve3(
    a,
    a.clone().addScaledVector(u, reach),
    b.clone().addScaledVector(v, -reach),
    b,
  );
  const l = lane(id, curve.getSpacedPoints(16));
  l.next = [to];
  return l;
}

/** Offset from road point i at which a line [x, z] passes abreast of it. */
function abreastOf(line: Point[], { pts, side }: Lane, i: number) {
  const p = pts[i],
    s = side[i];
  let best: number | undefined;
  line.slice(1).forEach((b, k) => {
    const a = line[k];
    // Metres ahead of the road point, and to its left.
    const ahead = ([x, z]: Point) => (x - p.x) * -s.z + (z - p.z) * s.x,
      left = ([x, z]: Point) => (x - p.x) * s.x + (z - p.z) * s.z;
    const [u, v] = [ahead(a), ahead(b)];
    if (u * v > 0 || u === v) return;
    const w = left(a) + ((left(b) - left(a)) * u) / (u - v);
    if (Math.abs(w) < Math.abs(best ?? 20)) best = w;
  });
  return best;
}

/** Points every 2 m along a line, from and to places near two others. */
function stretchOf(line: Point[], from?: T.Vector3, to?: T.Vector3) {
  const curve = new T.CatmullRomCurve3(
    line.map(([x, z]) => new T.Vector3(x, 0, z)),
    false,
    "centripetal",
  );
  const fine = curve.getSpacedPoints(Math.ceil(curve.getLength() / 0.25));
  const nearest = (p: T.Vector3) =>
    fine.reduce((b, q, i) => (flat(q, p) < flat(fine[b], p) ? i : b), 0);
  const a = from ? nearest(from) : 0,
    b = to ? nearest(to) : fine.length - 1;
  const count = Math.max(1, Math.round((b - a) / 8));
  return Array.from({ length: count + 1 }, (_, k) =>
    fine[Math.round(a + ((b - a) * k) / count)].clone(),
  );
}

/** A line with a straight piece of so many metres added at its end. */
function extended(line: Point[], metres: number): Point[] {
  const [[a, b], [c, d]] = line.slice(-2),
    more = metres / Math.hypot(c - a, d - b);
  return [...line, [c + (c - a) * more, d + (d - b) * more]];
}

/** Metres along a lane at which it crosses a painted stroke. */
function crossingOf(l: TrafficLane, [a, b]: Point[]) {
  const u = b[0] - a[0],
    v = b[1] - a[1];
  const beyond = (p: T.Vector3) => (p.x - a[0]) * v - (p.z - a[1]) * u,
    along = (p: T.Vector3) =>
      ((p.x - a[0]) * u + (p.z - a[1]) * v) / (u * u + v * v);
  for (let i = 1; i < l.pts.length; i++) {
    const [p, q] = [l.pts[i - 1], l.pts[i]],
      [d, e] = [beyond(p), beyond(q)];
    if (d * e > 0 || d === e) continue;
    const t = d / (d - e),
      at = along(p.clone().lerp(q, t));
    if (at > -0.4 && at < 1.4) return l.at[i - 1] + (l.at[i] - l.at[i - 1]) * t;
  }
  throw new Error(`lane ${l.id} misses its stop line`);
}

export function trafficModel(
  path: Lane,
  // A ring index, with the metres from it to the stop line for each direction.
  signals: (number | { index: number; setback: number[] })[],
  origin: number,
  detour?: Detour,
  branch?: Branch,
  // The player's redrawn stretches; `force` drives rejected ones too.
  routes: Route[] = [],
  force = false,
) {
  const n = path.pts.length,
    spacing = 3;
  const wrap = (i: number) => ((i % n) + n) % n;
  const lanes: Record<string, TrafficLane> = {};
  // Around the north junction the cars follow the lanes traced between the
  // painted lines (NORTH.lanes), at the height of its paving.
  const paving = branch
    ? southHeight(
        [
          path,
          branch.bridge,
          branch.slip,
          ...(detour ? [detour.road ?? makePath("bypass", detour.pts)] : []),
        ] as Path[],
        { x: 0, z: 0 },
      )
    : undefined;
  const laid = (pts: T.Vector3[]) => {
    for (const p of pts) p.y = paving!(p.x, p.z);
    return pts;
  };
  const shaped = (id: string, pts: T.Vector3[]) =>
    (lanes[id] = lane(
      id,
      pts.filter((p, i) => !i || p.distanceTo(pts[i - 1]) > 0.3),
    ));
  const closestTo = ([x, z]: Point) => {
    const p = new T.Vector3(x, 0, z);
    return path.pts.reduce(
      (b, q, i) => (flat(q, p) < flat(path.pts[b], p) ? i : b),
      0,
    );
  };
  const ringLane = (
    id: string,
    start: number,
    count: number,
    direction: number,
    // null: keep to the ring. (undefined would fall back to the detour.)
    via: Detour | null | undefined = detour,
    laneId?: string,
  ) => {
    const pts = Array.from(
      { length: count + 1 },
      (_, k) =>
        sampleLane(
          path,
          wrap(start + k * direction),
          direction,
          via ?? undefined,
          laneId,
        ).pos,
    );
    const l = lane(id, pts, spacing);
    l.ring = { start, direction };
    return (lanes[id] = l);
  };
  /** Sets ring lane points on a traced line, easing on and off it. */
  const trace = (
    pts: T.Vector3[],
    line: Point[],
    index: (k: number) => number,
    ease: number,
    level = laid,
  ) => {
    const offsets = pts.map((_, k) => abreastOf(line, path, index(k)));
    /** Points to where the traced run ends; there is none past the lane's. */
    const left = (k: number, step: number) => {
      for (let m = 1; m <= ease; m++) {
        if (!pts[k + m * step]) return ease;
        if (offsets[k + m * step] === undefined) return m - 1;
      }
      return ease;
    };
    const weights = pts.map((_, k) =>
      offsets[k] === undefined
        ? 0
        : T.MathUtils.smoothstep(Math.min(left(k, 1), left(k, -1)), 0, ease),
    );
    pts.forEach((p, k) => {
      if (weights[k])
        p.lerp(
          level([roadPoint(path as Path, index(k), offsets[k]!)])[0],
          weights[k],
        );
    });
  };
  for (const [k, direction] of [1, -1].entries()) {
    const name = direction > 0 ? "F" : "B";
    let main: TrafficLane;
    if (branch && direction > 0) {
      // Southbound: turn off early, or carry on to the junction and the bridge.
      const { fork, join, at } = branch;
      const profile = ROUTE137_NORTH;
      const distance = (i: number) =>
        northDistance(path as Path, path.stations![i]);
      // Choose the destination before the taper. The mapped bypass starts
      // on the ring centreline, well inside the already divided approach.
      let split = fork;
      if (path.northStation !== undefined && detour)
        while (
          split !== join &&
          distance(split) < profile.wideToM + profile.taperM
        )
          split = wrap(split - 1);
      // It keeps to the inner lane where a second one was surveyed.
      main = ringLane(
        "ringF",
        join,
        wrap(split - join),
        1,
        detour,
        path.sections && "forward",
      );
      const through = ringLane("throughF", split, wrap(join - split), 1);
      const into = ringLane("inF", split, wrap(at - CUT - split), 1, null);
      if (split !== fork) {
        for (let k = 0; k < into.pts.length; k++) {
          const i = wrap(split + k);
          const d = distance(i);
          const inner = laneAtPoint(path, i, 1, "forward")!,
            outer =
              laneAtPoint(path, i, 1, "fujiyoshida") ??
              laneAtPoint(path, fork, 1, "fujiyoshida")!;
          into.pts[k] = roadPoint(path, i, inner);
          // Ease onto the surveyed bypass after it leaves the reference
          // line. Never follow its centreline back across the divider.
          const joinWeight = T.MathUtils.smoothstep(
            distance(fork) - d,
            0,
            profile.taperM,
          );
          if (joinWeight >= 1) break;
          const offset = T.MathUtils.lerp(
            inner,
            outer,
            route137Section(d).expansion,
          );
          through.pts[k] = roadPoint(path, i, offset).lerp(
            through.pts[k],
            joinWeight,
          );
        }
      }
      // On along the traced lanes from where the road divides.
      const { toBridge, bypass } = NORTH.lanes;
      const carry = (l: TrafficLane, line: Point[], to?: T.Vector3) => {
        let k = wrap(fork - split);
        const start = l.pts[k + EASE];
        trace(l.pts, line, (j) => wrap(split + j), 3);
        while (k < l.pts.length && k < wrap(fork - split) + EASE) k++;
        l.pts = [...l.pts.slice(0, k), ...laid(stretchOf(line, start, to))];
        l.at = lane(l.id, l.pts).at;
      };
      trace(main.pts.slice(0, 80), bypass, (k) => wrap(join + k), 3);
      carry(through, bypass, main.pts[0]);
      through.pts[through.pts.length - 1].copy(main.pts[0]);
      // Just past the stop line, where the traced lane ends.
      carry(into, extended(toBridge, 2));
      main.next = [through, into];
      into.stops.push({
        s: crossingOf(into, NORTH.stops.northEast),
        bridge: false,
        gate: "main",
      });
      into.box = { gate: "main", from: into.stops[0].s, to: Infinity };
      through.next = [main];
    } else if (branch) {
      // Northbound the ring leg is one lane, then two to choose from.
      const { leg, legLeft, legRight, legToNorthEast, toNorthEast } =
        NORTH.lanes;
      const after = wrap(branch.at - MERGE);
      const before = closestTo(leg[leg.length - 1]);
      main = ringLane("ringB", after, wrap(after - before), -1);
      const at = (k: number) => wrap(after - k);
      // Each at its own end: the bridge's lanes run close to the leg.
      trace(main.pts.slice(0, 80), toNorthEast, at, 3);
      const tail = main.pts.length - 80;
      trace(main.pts.slice(tail), leg, (k) => at(tail + k), 3);
      const end = main.pts[main.pts.length - 1];
      const left = shaped("onB", [
        end.clone(),
        ...laid(stretchOf(extended(legLeft, 4))).slice(1),
      ]);
      const right = shaped("throughB", [
        end.clone(),
        // Short of the ring lane's start, which the traced line runs past.
        ...laid(
          stretchOf(
            [...legRight, ...legToNorthEast.slice(1)],
            undefined,
            main.pts[0],
          ),
        ).slice(1, -4),
      ]);
      const across = connector("throughB", right, main);
      right.pts.push(...laid(across.pts.slice(1, -1)), across.pts[16]);
      right.at = lane("throughB", right.pts).at;
      main.next = [right, left];
      for (const l of main.next) {
        const s = crossingOf(l, NORTH.stops.leg);
        l.stops.push({ s, bridge: true, gate: "leg" });
        l.box = { gate: "leg", from: s, to: Infinity };
      }
      right.next = [main];
    } else {
      main = ringLane("ring" + name, 0, n, direction);
      main.next = [main];
    }
    for (const j of signals) {
      const plain = typeof j === "number";
      const index = plain ? j : j.index,
        back = plain ? 12 : j.setback[k];
      const s = wrap((index - main.ring!.start) * direction) * spacing - back;
      if (s > 0 && s <= length(main)) main.stops.push({ s, bridge: false });
    }
    if (branch) {
      // Between the painted lozenges of the bridge's south junction, from the
      // stop line painted on this arm.
      const node = closestTo([branch.south.x, branch.south.z]),
        back = Math.abs(SOUTH.sideStop[k]),
        there = wrap((node - main.ring!.start) * direction);
      trace(
        main.pts.slice(there - 12, there + 12),
        SOUTH.ringLanes[k].map((p) => fromSouth(branch.south, p)),
        (j) => wrap(main.ring!.start + (there - 12 + j) * direction),
        3,
        (pts) => pts,
      );
      const s = there * spacing - back;
      main.stops.push({ s, bridge: true, gate: "southRing" });
      main.box = { gate: "southRing", from: s, to: s + back + 14 };
    }
  }
  if (branch) {
    // Southbound past the museum the ring is one way north: by the ramp.
    const { ringF } = lanes,
      way = rampRoute(ringF.pts);
    if (way) {
      ringF.pts = way.before;
      ringF.at = ringF.at.slice(0, way.before.length);
      shaped("ramp21", way.ramp).next = ringF.next;
      ringF.next = [lanes.ramp21];
    }
    const offset = (p: Lane, i: number, direction: number) =>
      roadPoint(
        p,
        i,
        laneAtPoint(p, i, direction) ?? LEGACY_LANE_OFFSET * direction,
      );
    const { bridge: deck, stub } = branch,
      node = deck.pts[0];
    const { ontoBridge, toNorthEast, pocket, slip } = NORTH.lanes;
    /** The deck's lane from where a traced line leaves off. */
    const onward = (line: Point[], end: Point, direction: number) => {
      const [x, z] = end;
      const p = new T.Vector3(x, 0, z);
      const from = deck.pts.reduce(
        (b, q, i) => (flat(q, p) < flat(deck.pts[b], p) ? i : b),
        0,
      );
      let known = from;
      while (abreastOf(line, deck, known) === undefined) known--;
      const start = abreastOf(line, deck, known)!;
      return deck.pts.slice(from + 1).map((_, k) => {
        const i = from + 1 + k;
        const w =
          laneAtPoint(deck, i, direction) ?? LEGACY_LANE_OFFSET * direction;
        const t = T.MathUtils.smoothstep(i, from, from + EASE);
        return roadPoint(deck, i, T.MathUtils.lerp(start, w, t));
      });
    };
    // South over the bridge and into the stub beyond the south junction.
    const down = [
      ...laid(stretchOf(ontoBridge)),
      ...onward(ontoBridge, ontoBridge[ontoBridge.length - 1], 1),
      ...stub.pts.slice(2).map((_, i) => offset(stub, i + 2, 1)),
    ].map((p) => inSouthLane(branch.south, p, 1));
    const south = shaped("south", down);
    // North again. Short of the junction the approach parts: straight on, and
    // a pocket for those turning right, who wait beside the wedge.
    // The pocket is wide enough for a car from its seventh point on.
    const room = pocket.slice(7);
    const begins = new T.Vector3(room[0][0], 0, room[0][1]);
    const main = laid(stretchOf(toNorthEast));
    const parts =
      main.reduce(
        (b, q, i) => (flat(q, begins) < flat(main[b], begins) ? i : b),
        0,
      ) - 6;
    const north = shaped("north", [
      ...stub.pts
        .slice(2)
        .map((_, i) => inSouthLane(branch.south, offset(stub, i + 2, -1), -1))
        .reverse(),
      ...onward(toNorthEast, toNorthEast[0], -1)
        .map((p) => inSouthLane(branch.south, p, -1))
        .reverse(),
      ...main.slice(0, parts + 1),
    ]);
    const mouth = lanes.ringB.pts[0];
    const rest = laid(stretchOf(toNorthEast, main[parts], mouth));
    // Metres to the north node at which the straight lane ends.
    const last = rest.findIndex((p) => flat(p, node) < NORTH_STOPS.bridge - 3);
    const northS = shaped("northS", rest.slice(0, last + 1));
    const offB = shaped("offB", [...rest.slice(last, -1), mouth.clone()]);
    const wait = lane("pocket", laid(stretchOf(room)));
    const northR = connector("northR", north, wait);
    lanes.northR = northR;
    northR.pts = [...laid(northR.pts), ...wait.pts.slice(1)];
    northR.at = lane("northR", northR.pts).at;
    north.next = [northS, northR];
    for (const l of [northS, northR]) {
      const k = l.pts.findIndex((p) => flat(p, node) < NORTH_STOPS.bridge);
      const [a, b] = [l.pts[k - 1], l.pts[k]].map((p) => flat(p, node));
      const s =
        l.at[k - 1] +
        ((l.at[k] - l.at[k - 1]) * (a - NORTH_STOPS.bridge)) / (a - b);
      l.stops.push({ s, bridge: false, gate: "main" });
      l.box = { gate: "main", from: s, to: Infinity };
    }
    offB.box = { gate: "main", from: 0, to: Infinity };
    northS.next = [offB];
    offB.next = [lanes.ringB];
    south.next = [north];
    // The stop lines of the south junction.
    for (const [l, t, from, to] of [
      [south, SOUTH.stopLine, 1.2, 8.9],
      [north, SOUTH.northStop, -3.4, 1.3],
    ] as const) {
      const s = crossingOf(
        l,
        [from, to].map((w) => fromSouth(branch.south, [t, w])),
      );
      l.stops.push({ s, bridge: false, gate: "southBridge" });
      l.box = { gate: "southBridge", from: s, to: s + 38 };
    }
    const into = lanes.inF,
      onF = (lanes.onF = connector("onF", into, south));
    laid(onF.pts);
    into.next = [onF];
    onF.box = { gate: "main", from: 0, to: Infinity };
    // Left off the ring leg, on to the bridge.
    const onB = lanes.onB,
      turn = connector("onB", onB, south);
    onB.pts.push(...laid(turn.pts.slice(1, -1)), turn.pts[16]);
    onB.at = lane("onB", onB.pts).at;
    onB.next = [south];
    // Right off the bridge into the slip road, which ends at a stop line.
    const slipEnd = slip[slip.length - 1];
    const { bypass } = NORTH.lanes;
    // It joins the bypass's lane about 10 m past the slip lane's traced end.
    const joins = bypass.findIndex(
      ([x, z]) =>
        z > slipEnd[1] && Math.hypot(x - slipEnd[0], z - slipEnd[1]) > 9,
    );
    const whole = laid(
      stretchOf(
        [...slip, ...bypass.slice(joins)],
        undefined,
        lanes.ringF.pts[0],
      ),
    );
    const ramp = shaped("slipF", whole.slice(0, -4));
    const bend = shaped("bendF", [
      ...whole.slice(-5, -1),
      lanes.ringF.pts[0].clone(),
    ]);
    bend.next = [lanes.ringF];
    ramp.next = [bend];
    ramp.box = { gate: "main", from: 0, to: 8 };
    ramp.stops.push({
      s: crossingOf(ramp, NORTH.stops.slip),
      bridge: false,
      sign: [lanes.throughF, lanes.ringF],
    });
    const offF = shaped("offF", laid(stretchOf(NORTH.lanes.turnRight)));
    offF.pts[0].copy(northR.pts[northR.pts.length - 1]);
    offF.pts[offF.pts.length - 1].copy(ramp.pts[0]);
    offF.next = [ramp];
    offF.box = { gate: "main", from: 0, to: Infinity };
    northR.next = [offF];
    // Turning right off the bridge gives way to those coming the other way.
    offF.yieldTo = { approach: into, movement: onF };
    // So does the right turn off the ring leg, though its signal already keeps
    // the two apart.
    lanes.throughB.yieldTo = { approach: into, movement: onF };
    lanes.throughB.yieldAt = lanes.throughB.stops[0].s;
  }

  for (const l of Object.values(lanes)) {
    // Its stop lines stay where they are painted.
    const lines = l.stops.map(({ s }) => locate(l, s).pos);
    relax(l);
    if (l.ring) continue;
    l.at = lane(l.id, l.pts).at;
    l.stops.forEach((stop, i) => {
      const s = metresTo(l, lines[i]);
      if (l.box?.from === stop.s) l.box.from = s;
      if (l.yieldAt === stop.s) l.yieldAt = s;
      stop.s = s;
    });
  }
  join(Object.values(lanes));
  if (branch) signalTurns();

  /** Turn signals at the north junction, on the lanes as the cars drive them.
   *  Both ways through the south junction go straight on. */
  function signalTurns() {
    const { onB, throughB, northR, offF, throughF, inF } = lanes;
    const slip = lanes.slipF;
    // Left or right off the ring leg, from short of its stop line.
    for (const [l, side, over] of [
      [onB, -1, 0],
      [throughB, 1, 8],
    ] as const)
      l.signals = [{ from: l.stops[0].s - NOTICE, to: length(l) - over, side }];
    // Into the waiting lane for the right turn, and on until it is made.
    for (const l of [northR, offF])
      l.signals = [{ from: -NOTICE, to: length(l), side: 1 }];
    // The turn goes on down the slip road; from its stop line the car moves
    // over to the left into the lane it joins, and is done once in it.
    const halt = slip.stops[0].s - 4,
      merged = slip.at.find(
        (s, k) => s > halt && metresOff(throughF, slip.pts[k]) < 0.5,
      )!;
    slip.signals = [
      { from: 0, to: halt, side: 1 },
      { from: halt, to: merged + 6, side: -1 },
    ];
    // Out to the left-hand lane, then off the ring by the slip road, which is
    // where the two lanes come more than a lane apart.
    const leave = throughF.at.find(
      (s, k) => s > 60 && metresOff(inF, throughF.pts[k]) > 4.5,
    )!;
    throughF.signals = [
      { from: -NOTICE, to: ROUTE137_NORTH.taperM, side: -1 },
      { from: leave - NOTICE, to: leave + 12, side: -1 },
    ];
  }

  // Cars lean as the road under them does.
  if (path.slopes) {
    const roads = [path, ...(branch ? [branch.bridge] : [])];
    const bankAt = (p: T.Vector3, way: T.Vector3, last: number[]) => {
      if (branch && flat(p, branch.bridge.pts[0]) < 175) {
        const [x, z] = [way.z * 0.75, -way.x * 0.75];
        return Math.atan(
          (paving!(p.x - x, p.z - z) - paving!(p.x + x, p.z + z)) / 1.5,
        );
      }
      let best = 12,
        roll = 0;
      roads.forEach(({ pts, side, slopes }, r) => {
        // Points of a lane follow one another, so look near the last find.
        const from = last[r] === undefined ? 0 : last[r] - 12,
          to = last[r] === undefined ? pts.length : last[r] + 13;
        let near = Infinity;
        for (let j = from; j < to; j++) {
          const i = r ? j : wrap(j);
          if (!pts[i] || flat(pts[i], p) >= near) continue;
          near = flat(pts[i], p);
          last[r] = i;
        }
        if (near >= best) return;
        best = near;
        const i = last[r];
        // The road's direction lies to the right of its left side.
        const direction = Math.sign(way.z * side[i].x - way.x * side[i].z);
        const w = p.clone().sub(pts[i]).dot(side[i]);
        roll = roadRoll(slopes?.[i], w, direction || 1);
      });
      return roll;
    };
    for (const l of Object.values(lanes)) {
      const last: number[] = [];
      l.rolls = l.pts.map(
        (p, k) =>
          (l.id === "ramp21" ? rampRoll(p) : undefined) ??
          bankAt(
            p,
            (l.pts[k + 1] ?? p)
              .clone()
              .sub(l.pts[k + 1] ? p : l.pts[k - 1])
              .setY(0)
              .normalize(),
            last,
          ),
      );
    }
  }

  const overrides = applyRoutes(lanes, routes, locate, path as Path, force);

  /** A place so far along a ring lane; past the end of the southbound one it
   *  is on the ramp it leads to. */
  const onMain = (main: TrafficLane, s: number) => {
    const l = main === lanes.ringF && s > length(main) && lanes.ramp21;
    if (l) s -= length(main);
    return { l: l || main, s: Math.min(s, length(l || main) - 1) };
  };
  const spawn = (i: number) => {
    const direction = i % 2 ? 1 : -1;
    // The last eight start on the bridge.
    if (branch && i >= 40) {
      const l = lanes[direction > 0 ? "south" : "north"];
      return { l, s: (length(l) * (Math.floor((i - 40) / 2) + 0.5)) / 4.5 };
    }
    const index = wrap(
      origin + (direction < 0 ? 26 : 68) + (Math.floor(i / 2) * n) / 24,
    );
    const l = lanes[direction > 0 ? "ringF" : "ringB"];
    return onMain(l, wrap((index - l.ring!.start) * direction) * spacing);
  };
  // Where a car goes when its lane ends. Bridge traffic is a share of the ring.
  const choose = (car: { lane: TrafficLane; trips: number }, i: number) => {
    const { next } = car.lane;
    if (next.length < 2) return next[0];
    // Count this junction visit so a car does not repeat one choice forever.
    const turn = car.trips++ + (i >> 1);
    if (car.lane.id === "north") return next[turn % 2];
    return next[turn % 4 === 0 ? 1 : 0];
  };

  const cars = Array.from({ length: 48 }, (_, i) => {
    const { l, s } = spawn(i);
    const car = {
      model: MODELS[i % MODELS.length],
      lane: l,
      s,
      trips: 0,
      speed: 7,
      ...locate(l, s),
      get direction() {
        const { ring, id } = this.lane;
        return ring?.direction ?? (id === "south" || id === "ramp21" ? 1 : -1);
      },
      get index() {
        const { ring } = this.lane;
        return ring
          ? wrap(ring.start + (ring.direction * this.s) / spacing)
          : NaN;
      },
      set index(value) {
        const main = lanes[this.direction > 0 ? "ringF" : "ringB"];
        const at = onMain(
          main,
          wrap((value - main.ring!.start) * main.ring!.direction) * spacing,
        );
        this.lane = at.l;
        this.s = at.s;
        this.plan = choose(this, i);
        Object.assign(this, locate(this.lane, this.s));
      },
    } as Car;
    car.plan = choose(car, i);
    return car;
  });

  let time = 0;
  const green = (stop: Stop) => signalPhase(time, stop.bridge) === "green";
  /** Points every 2 m along the path a car intends to take. */
  function ahead(car: Car) {
    const out: T.Vector3[] = [];
    let l = car.lane,
      s = car.s,
      plan = car.plan;
    for (let d = 2; d <= 40; d += 2) {
      let u = s + 2;
      while (u > length(l)) {
        u -= length(l);
        l = plan;
        plan = l.next[0];
      }
      s = u;
      out.push(locate(l, s).pos);
    }
    return out;
  }
  // A car that will reach the junction before a right turn could clear it.
  const oncoming = ({
    approach,
    movement,
  }: NonNullable<TrafficLane["yieldTo"]>) =>
    cars.some(
      (c) =>
        (c.lane === approach &&
          c.plan === movement &&
          length(approach) - c.s < 35 &&
          approach.stops.every((o) => o.s - c.s <= 1 || green(o))) ||
        c.lane === movement,
    );
  function advance(dt: number, obstacles: T.Vector3[]) {
    time += dt;
    const routes = cars.map(ahead);
    // Which groups still have a car beyond their stop line in a junction.
    const busy = new Set<Gate>();
    for (const { lane, s } of cars)
      if (lane.box && s >= lane.box.from - 1 && s <= lane.box.to)
        busy.add(lane.box.gate);
    const held = (o: Stop) =>
      !green(o) || (o.gate !== undefined && busy.has(CROSSES[o.gate]));
    /** Whether cars on the road a stop sign faces leave room to join it. */
    const open = ([road, on]: TrafficLane[]) =>
      cars.every(
        (c) =>
          (c.lane !== road || length(road) - c.s > 45) &&
          (c.lane !== on || c.s > 12),
      );
    /** Metres along car i's path to car j, or Infinity if it is not in it. */
    const sees = (i: number, j: number) => {
      const a = cars[i],
        b = cars[j];
      if (
        a.pos.distanceToSquared(b.pos) > 42 ** 2 ||
        a.forward.dot(b.forward) < 0.2
      )
        return Infinity;
      const k = routes[i].findIndex((p) => p.distanceToSquared(b.pos) < 3.6);
      return k < 0 ? Infinity : (k + 1) * 2;
    };
    const speeds = cars.map((car, i) => {
      // A car in a collision stops where it is.
      if (car.halt! > 0) {
        car.halt! -= dt;
        return 0;
      }
      let gap = Infinity;
      for (const stop of car.lane.stops) {
        const d = stop.s - car.s;
        if (stop.sign) {
          if (d < 3 && car.speed < 0.05 && open(stop.sign)) car.obeyed = stop;
          if (d > 1 && car.obeyed !== stop) gap = Math.min(gap, d - 2.5);
          continue;
        }
        // Past the line a car clears the junction.
        if (d > 1 && held(stop)) gap = Math.min(gap, d - 2.5);
      }
      const { yieldTo, yieldAt } = car.lane;
      const line = (yieldAt ?? -1) - car.s;
      if (yieldTo && line > 1 && line < 12 && oncoming(yieldTo))
        gap = Math.min(gap, line - 2.5);
      const end = length(car.lane) - car.s;
      if (
        car.plan.yieldTo &&
        car.plan.yieldAt === undefined &&
        end < 12 &&
        oncoming(car.plan.yieldTo)
      )
        gap = Math.min(gap, end - 1);
      cars.forEach((other, j) => {
        if (i === j) return;
        const d = sees(i, j);
        if (d === Infinity) return;
        // Two cars merging side by side: only the later one gives way.
        if (i < j && d < 5 && sees(j, i) < 5) return;
        gap = Math.min(gap, d - 6.5);
      });
      for (const p of obstacles) {
        // Nor what is on the deck above, or below.
        if (car.pos.distanceToSquared(p) > 1600) continue;
        if (Math.abs(p.y - car.pos.y) > 3.5) continue;
        const diff = p.clone().sub(car.pos);
        const d = diff.dot(car.forward);
        if (
          d > 0 &&
          Math.abs(diff.x * car.forward.z - diff.z * car.forward.x) < 2.1
        )
          gap = Math.min(gap, d - 6);
      }
      const turn = car.forward
        .clone()
        .setY(0)
        .normalize()
        .dot(routes[i][6].clone().sub(routes[i][5]).setY(0).normalize());
      const target = Math.min(
        turn < 0.92 ? 4 : 8 + (i % 4),
        Math.sqrt(7 * Math.max(0, gap)),
      );
      return Math.min(
        Math.max(0, gap / dt),
        car.speed + T.MathUtils.clamp(target - car.speed, -5 * dt, 1.8 * dt),
      );
    });
    cars.forEach((car, i) => {
      car.speed = speeds[i];
      let s = car.s + car.speed * dt;
      while (s > length(car.lane)) {
        // The road beyond the stub is not modelled: cars leave and return.
        if (car.lane.id === "south") {
          const start = car.plan.pts[0];
          if (
            cars.some((c) => c !== car && c.pos.distanceTo(start) < 8) ||
            obstacles.some((p) => p.distanceTo(start) < 12)
          ) {
            s = length(car.lane);
            car.speed = 0;
            break;
          }
        }
        s -= length(car.lane);
        car.lane = car.plan;
        car.plan = choose(car, i);
        car.obeyed = undefined;
      }
      car.s = s;
      Object.assign(car, locate(car.lane, s));
    });
  }
  return {
    cars,
    lanes,
    advance,
    ...overrides,
    phase: (bridge = false) => signalPhase(time, bridge),
  };
}
