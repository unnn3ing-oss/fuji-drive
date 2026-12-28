// Making and judging the player's AI routes, for the editor and the tests: a
// new route over a stretch of a lane, a point put into its curve, and the first
// time a car in a run of the real traffic goes where it must not. No DOM.
import { fingerprint } from "./airoutes";
import type { Route, RouteAnchor, XZ } from "./airoutesdata";
import { controls, nearest, split } from "./anchor/geometry";
import { buildFlow, type Roads } from "./lanebuild";
import { faultLog, watch, type LanePaint } from "./lanecheck";
import { placeOn, type TrafficLane } from "./traffic";

const mm = (v: number) => Math.round(v * 1000) / 1000;

/** A route over a lane between two places in its metres, its curve lying on
 * the lane as it is: anchors only where the curve needs them. */
export function makeRoute(
  id: string,
  l: TrafficLane,
  a: number,
  b: number,
): Route {
  const count = Math.ceil((b - a) / 0.5);
  const samples = Array.from({ length: count + 1 }, (_, k) => {
    const { pos, forward } = placeOn(l, a + ((b - a) * k) / count);
    const long = Math.hypot(forward.x, forward.z) || 1;
    return {
      p: [mm(pos.x), mm(pos.z)] as XZ,
      way: [forward.x / long, forward.z / long] as XZ,
    };
  });
  const handles = (i: number, j: number) => {
    const reach = ((j - i) * (b - a)) / count / 3;
    const [u, v] = [samples[i].way, samples[j].way];
    return [
      [u[0] * reach, u[1] * reach],
      [-v[0] * reach, -v[1] * reach],
    ] as [XZ, XZ];
  };
  const cuts: number[] = [];
  const fit = (i: number, j: number) => {
    const [out, into] = handles(i, j);
    const c = controls({ p: samples[i].p, out }, { p: samples[j].p, in: into });
    const off = samples
      .slice(i + 1, j)
      .some(({ p }) => nearest(c, p, 0.01).d > 0.1);
    // Not more than 30 m to a segment, so that there is something to drag.
    if ((off && j - i > 16) || j - i > 60) {
      const mid = (i + j) >> 1;
      fit(i, mid);
      fit(mid, j);
    } else cuts.push(j);
  };
  fit(0, count);
  const at = [0, ...cuts];
  const anchors = at.map((i, k): RouteAnchor => ({
    id: `n${k + 1}`,
    p: samples[i].p,
    in: k ? handles(at[k - 1], i)[1] : null,
    out: k < at.length - 1 ? handles(i, at[k + 1])[0] : null,
    mode: "smooth",
  }));
  return {
    id,
    lane: l.id,
    from: samples[0].p,
    to: samples[count].p,
    anchors,
    base: fingerprint(placeOn, l, a, b),
    length: mm(b - a),
  };
}

/** The route with a point put into its curve where it passes nearest to `to`,
 * and that point moved there. */
export function addAnchor(route: Route, to: XZ): Route {
  let best = { d: Infinity, i: 0, t: 0.5 };
  for (let i = 1; i < route.anchors.length; i++) {
    const n = nearest(
      controls(route.anchors[i - 1], route.anchors[i]),
      to,
      0.01,
    );
    if (n.d < best.d) best = { d: n.d, i, t: n.t };
  }
  const [a, b] = [route.anchors[best.i - 1], route.anchors[best.i]];
  const [left, right] = split(
    controls(a, b),
    Math.min(0.9, Math.max(0.1, best.t)),
  );
  const from = (p: XZ, q: XZ): XZ => [q[0] - p[0], q[1] - p[1]];
  let n = 1;
  while (route.anchors.some((x) => x.id === `n${n}`)) n++;
  const anchors = route.anchors.slice();
  anchors.splice(
    best.i - 1,
    2,
    { ...a, out: from(left[0], left[1]) },
    {
      id: `n${n}`,
      p: to,
      in: from(left[3], left[2]),
      out: from(right[0], right[1]),
      mode: "smooth",
    },
    { ...b, in: from(right[3], right[2]) },
  );
  return { ...route, anchors };
}

export type Violation = {
  /** Seconds after the run began. */
  time: number;
  car: number;
  lane: string;
  what: string;
  p: number[];
};
/** A run of the traffic with the routes, rejected ones too, watched for the
 * first car that breaks a rule. */
export function violationRun(roads: Roads, paint: LanePaint, routes: Route[]) {
  const flow = buildFlow(roads, routes, true);
  const { faults, fault } = faultLog(paint);
  let steps = 0,
    found: Violation | undefined;
  const run = watch(
    paint,
    flow,
    (lane, what, p, anywhere, car) => {
      const had = faults.length;
      fault(lane, what, p, anywhere);
      if (faults.length > had)
        found ??= { time: steps / 60, car, lane, what, p };
    },
    { bodies: true },
  );
  return {
    flow,
    get time() {
      return steps / 60;
    },
    /** Runs up to so many sixtieths of a second; stops at the first fault. */
    step(count: number) {
      while (count-- > 0 && !found) {
        steps++;
        run.advance(1 / 60);
      }
      return found;
    },
  };
}
export const firstViolation = (
  roads: Roads,
  paint: LanePaint,
  routes: Route[],
  seconds: number,
) => violationRun(roads, paint, routes).step(seconds * 60);
