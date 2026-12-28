// AI routes that leave the ring's own points: for now the way south past the
// museum of art. The old route 21 curve there is one way north, so southbound
// cars take the ramp under Route 137 and join it going south-west. And the
// stretches the player has redrawn (airoutesdata.ts), laid over the built
// lanes: the one function for that, used by the game, the editor and tests.
import * as T from "three/webgpu";
import { controls, pointAt } from "./anchor/geometry";
import type { Route, XZ } from "./airoutesdata";
import { INTERCHANGE } from "./interchange";
import type { Path } from "./network";
import { onSurvey, placeAt } from "./survey";
import type { TrafficLane } from "./traffic";
import { deck, locateRamp } from "./rampway";
import { halfWidth } from "./underpass";

// Where the ring lane is left (it still lies on the ramp's lane there), and a
// place between it and the first surveyed point of the deck.
const FORK = [1990.5, 146.5],
  MIDWAY = [1996, 161];
// The deck's data, in metres along the ramp. The lane stays on it past the
// chevron gore and only then eases right, into Route 137.
const FIRST = 40,
  LAST = 284,
  GORE = 290;

/** Parts a southbound ring lane at the fork: what stays of it, and the lane by
 * the ramp, which ends where the ring lane did. Nothing on other roads. */
export function rampRoute(pts: T.Vector3[]) {
  const gap = (p: T.Vector3) => Math.hypot(p.x - FORK[0], p.z - FORK[1]);
  const fork = pts.reduce((b, p, i) => (gap(p) < gap(pts[b]) ? i : b), 0);
  if (gap(pts[fork]) > 3) return;
  const way = pts.slice(fork, fork + 4).map((p) => p.clone());
  const from = way.at(-1)!,
    onto = deck(FIRST),
    mid = new T.Vector3(MIDWAY[0], 0, MIDWAY[1]);
  const near = Math.hypot(mid.x - from.x, mid.z - from.z),
    far = Math.hypot(onto.x - mid.x, onto.z - mid.z);
  mid.y = T.MathUtils.lerp(from.y, onto.y, near / (near + far));
  way.push(mid);
  for (let s = FIRST; s <= LAST; s += 4) way.push(deck(s));
  // On a little beyond the data, then in one curve to the ring lane's end.
  const last = deck(LAST),
    ahead = last.clone().sub(deck(LAST - 4)),
    heading = ahead.clone().setY(0).normalize();
  const gore = last.clone().addScaledVector(heading, GORE - LAST);
  const end = pts.at(-1)!,
    final = end.clone().sub(pts.at(-2)!),
    arrival = final.clone().setY(0).normalize();
  const span = Math.hypot(end.x - gore.x, end.z - gore.z);
  // It turns off the ramp's heading in good time: the left edge line of the
  // merged road begins just beyond.
  const curve = new T.CubicBezierCurve3(
    gore,
    gore.clone().addScaledVector(heading, 0.2 * span),
    end.clone().addScaledVector(arrival, -0.4 * span),
    end.clone(),
  );
  const closing = [
    last,
    ...curve.getSpacedPoints(Math.ceil(curve.getLength() / 3)),
  ];
  // Heights run on with the deck's grade into the ring lane's.
  const run = [0];
  for (let i = 1; i < closing.length; i++)
    run.push(
      run[i - 1] +
        Math.hypot(
          closing[i].x - closing[i - 1].x,
          closing[i].z - closing[i - 1].z,
        ),
    );
  const length = run.at(-1)!,
    grade = (v: T.Vector3) => (v.y / Math.hypot(v.x, v.z)) * length;
  const m0 = grade(ahead),
    m1 = grade(final);
  closing.forEach((p, i) => {
    const t = run[i] / length,
      u = 1 - t;
    p.y =
      last.y * u * u * (1 + 2 * t) +
      end.y * t * t * (3 - 2 * t) +
      m0 * t * u * u -
      m1 * t * t * u;
  });
  way.push(...closing.slice(1));
  return { before: pts.slice(0, fork + 1), ramp: way };
}

/** How a car on the ramp's lane leans with the deck; nothing off it. */
export function rampRoll(p: T.Vector3) {
  const q = locateRamp(p.x, p.z, true);
  if (!q || q.s < FIRST || Math.abs(q.w) > 2) return;
  // Positive w is left, and the cars run with s.
  return Math.atan((deck(q.s, q.w - 0.75).y - deck(q.s, q.w + 0.75).y) / 1.5);
}

// --- Stretches redrawn by the player ----------------------------------------

/** Where `s` metres along a lane is (traffic.ts placeOn). */
type Place = (
  l: TrafficLane,
  s: number,
) => { pos: T.Vector3; forward: T.Vector3; roll: number };

/** The arrows painted on the road, read off the scan, tail then head. */
export function paintedArrows(ring: Pick<Path, "survey" | "pts">) {
  const arrows: XZ[][] = [];
  for (const { stretch } of ring.survey?.runs ?? [])
    for (const { at: a, to: b } of stretch.paint.arrows ?? [])
      arrows.push(
        [a, b].map(([s, w]): XZ => {
          const p = onSurvey(
            ring as Path,
            placeAt(ring as Path, stretch, s),
            w,
            0,
          );
          return [p.x, p.z];
        }),
      );
  for (const { at: a, to: b } of INTERCHANGE.paint.arrows)
    arrows.push([a as XZ, b as XZ]);
  return arrows;
}

/** Calls `hit` for each arrow a line of places runs against. */
export function againstArrows(
  arrows: XZ[][],
  pts: XZ[],
  hit: (at: XZ) => void,
) {
  for (const [a, b] of arrows) {
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]),
      way = [(b[0] - a[0]) / long, (b[1] - a[1]) / long];
    for (let i = 1; i < pts.length; i++) {
      const [p, q] = [pts[i - 1], pts[i]];
      if (Math.hypot(p[0] - a[0], p[1] - a[1]) > 1.2) continue;
      const run = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      if (((q[0] - p[0]) * way[0] + (q[1] - p[1]) * way[1]) / run < -0.7)
        hit(a);
    }
  }
}

// The old route 21 S-curve by the museum is one way north (places along it,
// read off the ring).
export const SCURVE: XZ[] = [
  [2001.4, 196.7],
  [1944.5, 240.1],
  [1922.0, 269.2],
  [1919.0, 299.2],
];
// Southbound along the ring at each of them, found once for each road.
const ringWays = new WeakMap<object, XZ[]>();
function scurveWays(ring: Pick<Path, "pts">) {
  let ways = ringWays.get(ring);
  if (!ways) {
    ways = SCURVE.map(([x, z]): XZ => {
      const gap = (p: T.Vector3) => Math.hypot(p.x - x, p.z - z);
      const k = ring.pts.reduce(
        (best, p, i) => (gap(p) < gap(ring.pts[best]) ? i : best),
        0,
      );
      const [a, b] = [ring.pts[k], ring.pts[k + 1]];
      const l = Math.hypot(b.x - a.x, b.z - a.z);
      return [(b.x - a.x) / l, (b.z - a.z) / l];
    });
    ringWays.set(ring, ways);
  }
  return ways;
}
/** How a line of places passes each place of the S-curve: calls `hit` where it
 * runs south there, and gives how many places pass northbound at each. */
export function onScurve(
  ring: Pick<Path, "pts">,
  pts: XZ[],
  hit: (at: XZ) => void,
) {
  const ways = scurveWays(ring);
  return SCURVE.map(([x, z], n) => {
    const way = ways[n];
    let northbound = 0;
    for (let i = 1; i < pts.length; i++) {
      const [p, q] = [pts[i - 1], pts[i]];
      if (Math.hypot(p[0] - x, p[1] - z) > 5) continue;
      const run = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      const along = ((q[0] - p[0]) * way[0] + (q[1] - p[1]) * way[1]) / run;
      if (along > 0.5) hit(p);
      if (along < -0.5) northbound++;
    }
    return northbound;
  });
}

/** The lane's own metres at the place on it nearest to a map point, and how
 * far off that is. */
export function nearestOn(place: Place, l: TrafficLane, [x, z]: XZ) {
  const end = l.at[l.at.length - 1];
  const gap = (s: number) => {
    const { pos } = place(l, s);
    return Math.hypot(pos.x - x, pos.z - z);
  };
  let best = 0,
    least = Infinity;
  const look = (from: number, to: number, step: number) => {
    for (let s = Math.max(0, from); s <= Math.min(end, to); s += step) {
      const d = gap(s);
      if (d < least) [best, least] = [s, d];
    }
  };
  look(0, end, 1);
  look(best - 1, best + 1, 0.05);
  look(best - 0.05, best + 0.05, 0.002);
  return { s: best, gap: least };
}

/** A route needs so many metres of the lane left before and after it, and to
 * be at least so long itself: the lane's ends stay as they were. */
export const MARGIN = 6;
/** The fingerprint of a lane between two places in its metres. */
export function fingerprint(
  place: Place,
  l: TrafficLane,
  a: number,
  b: number,
  count = Math.max(1, Math.ceil((b - a) / 2)),
) {
  return Array.from({ length: count + 1 }, (_, k): XZ => {
    const { pos } = place(l, a + ((b - a) * k) / count);
    return [+pos.x.toFixed(3), +pos.z.toFixed(3)];
  });
}
/** The edited curve as places about every 2 m. */
export function curvePlaces(anchors: Route["anchors"]) {
  const fine: XZ[] = [anchors[0].p];
  for (let i = 1; i < anchors.length; i++) {
    const c = controls(anchors[i - 1], anchors[i]);
    for (let k = 1; k <= 200; k++) fine.push(pointAt(c, k / 200));
  }
  const run = [0];
  for (let i = 1; i < fine.length; i++)
    run.push(
      run[i - 1] +
        Math.hypot(fine[i][0] - fine[i - 1][0], fine[i][1] - fine[i - 1][1]),
    );
  const long = run[run.length - 1],
    count = Math.max(2, Math.round(long / 2));
  let i = 1;
  const places = Array.from({ length: count + 1 }, (_, k): XZ => {
    const s = (long * k) / count;
    while (i < run.length - 1 && run[i] < s) i++;
    const t = (s - run[i - 1]) / (run[i] - run[i - 1] || 1);
    return [
      fine[i - 1][0] + (fine[i][0] - fine[i - 1][0]) * t,
      fine[i - 1][1] + (fine[i][1] - fine[i - 1][1]) * t,
    ];
  });
  return { places, run: places.map((_, k) => (long * k) / count), long };
}

export type Problem = {
  id: string;
  /** conflict: the lane changed, nothing is applied. reject: not to be driven
   * or saved to the project. */
  kind: "conflict" | "reject";
  reason: string;
  at?: XZ;
};
/** Where a route lies on its lane as built, in that lane's metres. */
export function seat(place: Place, l: TrafficLane | undefined, route: Route) {
  if (!l) return { error: `找不到車道 ${route.lane}` };
  const a = nearestOn(place, l, route.from),
    b = nearestOn(place, l, route.to),
    end = l.at[l.at.length - 1];
  if (a.gap > 0.3 || b.gap > 0.3)
    return { error: "起訖點已不在車道上（底圖或車道已變更）" };
  if (
    a.s < MARGIN - 0.1 ||
    b.s > end - MARGIN + 0.1 ||
    b.s - a.s < MARGIN - 0.1
  )
    return { error: "起訖點順序不對，或太靠近車道端點" };
  const now = fingerprint(place, l, a.s, b.s, route.base.length - 1);
  if (
    Math.abs(b.s - a.s - route.length) > 0.3 ||
    now.some(
      (p, i) =>
        Math.hypot(p[0] - route.base[i][0], p[1] - route.base[i][1]) > 0.15,
    )
  )
    return { error: "原路線已變更，和建立覆寫時不同" };
  return { a: a.s, b: b.s };
}

const degrees = (u: T.Vector3 | XZ, v: T.Vector3 | XZ) => {
  const [a, b] = Array.isArray(u) ? u : [u.x, u.z],
    [c, d] = Array.isArray(v) ? v : [v.x, v.z];
  return (Math.abs(Math.atan2(a * d - b * c, a * c + b * d)) * 180) / Math.PI;
};
/** Degrees a metre, and degrees at a join: the limits of tools/check-lanes. */
export const MOST_TURN = 15,
  JOINT = 4;

/** The points of a lane with one stretch replaced, its heights and lean kept by
 * how far along the stretch each point is, and how old metres become new. */
function spliced(
  place: Place,
  l: TrafficLane,
  route: Route,
  a: number,
  b: number,
) {
  const { places, run, long } = curvePlaces(route.anchors);
  // A ring lane counts ring points, so its metres outside stay what they were;
  // elsewhere they are measured along the road.
  const span = l.ring ? b - a : long,
    delta = span - (b - a);
  const pts: T.Vector3[] = [],
    at: number[] = [],
    rolls: number[] = [];
  const keep = (i: number, shift: number) => {
    pts.push(l.pts[i]);
    at.push(l.at[i] + shift);
    if (l.rolls) rolls.push(l.rolls[i]);
  };
  l.pts.forEach((_, i) => l.at[i] < a - 0.5 && keep(i, 0));
  places.forEach(([x, z], k) => {
    const f = run[k] / long,
      was = place(l, a + f * (b - a));
    // The two ends are the lane's own places.
    const end = k === 0 || k === places.length - 1;
    pts.push(
      new T.Vector3(end ? was.pos.x : x, was.pos.y, end ? was.pos.z : z),
    );
    at.push(a + f * span);
    if (l.rolls) rolls.push(was.roll);
  });
  l.pts.forEach((_, i) => l.at[i] > b + 0.5 && keep(i, delta));
  return { pts, at, rolls, span, delta, long };
}

/**
 * Lays the routes over the built lanes. Lane ids, ends and links stay; stop
 * lines, signals, junction boxes and give-way places are set anew on the new
 * line. A route whose lane has changed since is left out. One that no car
 * should drive is left out too, unless `force` (the editor, to show it).
 */
export function applyRoutes(
  lanes: Record<string, TrafficLane>,
  routes: Route[],
  place: Place,
  ring: Pick<Path, "survey" | "pts">,
  force = false,
) {
  const arrows = paintedArrows(ring);
  const problems: Problem[] = [],
    applied: { id: string; lane: string; from: number; to: number }[] = [];
  // All are found on the lanes as built, then laid from the far end back, so
  // that one does not move another.
  const found = routes.flatMap((route) => {
    const l = Object.hasOwn(lanes, route.lane) ? lanes[route.lane] : undefined;
    const at = seat(place, l, route);
    if ("error" in at) {
      problems.push({ id: route.id, kind: "conflict", reason: at.error! });
      return [];
    }
    return [{ route, a: at.a!, b: at.b! }];
  });
  const taken: typeof found = [];
  for (const each of found) {
    if (
      taken.some(
        (o) =>
          o.route.lane === each.route.lane &&
          each.a < o.b + 2 &&
          o.a < each.b + 2,
      )
    )
      problems.push({
        id: each.route.id,
        kind: "conflict",
        reason: "和同一車道的另一段覆寫重疊",
      });
    else taken.push(each);
  }
  for (const { route, a, b } of taken.sort((p, q) => q.a - p.a)) {
    const l = Object.hasOwn(lanes, route.lane) ? lanes[route.lane] : undefined;
    const made = spliced(place, l, route, a, b);
    const next: TrafficLane = {
      ...l,
      pts: made.pts,
      at: made.at,
      rolls: l.rolls && made.rolls,
    };
    const reasons: { reason: string; at?: XZ }[] = [];
    const stop = a + made.span;
    const xz = (p: T.Vector3): XZ => [p.x, p.z];
    // A kink where the new curve leaves or rejoins the lane.
    const handle = (i: number, side: "out" | "in"): XZ => {
      const c = controls(route.anchors[i], route.anchors[i + 1]);
      const [p, q] = side === "out" ? [c[0], c[1]] : [c[2], c[3]];
      const far = Math.hypot(q[0] - p[0], q[1] - p[1]) > 0.01;
      const [u, v] = far ? [p, q] : [c[0], c[3]];
      return [v[0] - u[0], v[1] - u[1]];
    };
    for (const [s, way, what] of [
      [a, handle(0, "out"), "起點"],
      [b, handle(route.anchors.length - 2, "in"), "終點"],
    ] as const) {
      const was = place(l, s);
      const bend = degrees(was.forward, way);
      if (bend > JOINT)
        reasons.push({
          reason: `${what}接合處折了 ${bend.toFixed(0)}°（上限 ${JOINT}°）`,
          at: xz(was.pos),
        });
    }
    // No bend a car cannot steer round.
    let last = place(next, Math.max(0, a - 4));
    for (let s = a - 3.75; s <= stop + 4; s += 0.25) {
      const now = place(next, s);
      const moved = Math.hypot(now.pos.x - last.pos.x, now.pos.z - last.pos.z);
      const turn = degrees(last.forward, now.forward) / Math.max(moved, 0.1);
      if (turn > MOST_TURN) {
        reasons.push({ reason: "轉彎太急，車輛轉不過來", at: xz(now.pos) });
        break;
      }
      last = now;
    }
    const line: XZ[] = [];
    for (let s = Math.max(0, a - 4); s <= stop + 4; s += 0.5)
      line.push(xz(place(next, s).pos));
    let against: XZ | undefined;
    againstArrows(arrows, line, (p) => (against ??= p));
    if (against) reasons.push({ reason: "逆著地面箭頭行駛", at: against });
    let south: XZ | undefined;
    onScurve(ring, line, (p) => (south ??= p));
    if (south)
      reasons.push({ reason: "在單向的舊 21 號 S 彎往南逆向", at: south });
    // The walls of the box under Route 137 (1.9 m: a car's half width).
    if (route.lane === "ramp21") {
      const hit = line.find(([x, z]) => {
        const q = locateRamp(x, z);
        return q && q.s >= 76 && q.s <= 244 && Math.abs(q.w) > halfWidth - 0.95;
      });
      if (hit) reasons.push({ reason: "車身會撞到匝道或箱涵的牆", at: hit });
    }
    // A ring lane's metres are places on the ring: too long a way round would
    // make its cars race over it.
    if (l.ring) {
      let was = 0;
      for (let s = a; s + 0.5 <= b; s += 0.5)
        was += place(l, s).pos.distanceTo(place(l, s + 0.5).pos);
      if (Math.abs(made.long - was) > 0.25 * was)
        reasons.push({ reason: "環線車道的改線長度和原本相差超過 25%" });
    }
    for (const r of reasons)
      problems.push({ id: route.id, kind: "reject", ...r });
    if (reasons.length && !force) continue;

    /** An old place in the lane's metres, on the new line. */
    const moved = (s: number) => {
      if (!Number.isFinite(s) || s <= a) return s;
      if (s >= b) return s + made.delta;
      return nearestOn(place, next, xz(place(l, s).pos)).s;
    };
    next.stops = l.stops.map((o) => ({ ...o, s: moved(o.s) }));
    next.box = l.box && {
      ...l.box,
      from: moved(l.box.from),
      to: moved(l.box.to),
    };
    next.signals = l.signals?.map((o) => ({
      ...o,
      from: moved(o.from),
      to: moved(o.to),
    }));
    next.yieldAt = l.yieldAt === undefined ? undefined : moved(l.yieldAt);
    // The same object: other lanes refer to it.
    Object.assign(l, next);
    applied.push({ id: route.id, lane: route.lane, from: a, to: stop });
  }
  return { problems, applied };
}
