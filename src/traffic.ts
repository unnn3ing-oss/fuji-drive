import * as T from "three/webgpu";
import { NORTH_STOPS, northShift, southSwing } from "./rules";

export type Lane = { pts: T.Vector3[]; side: T.Vector3[] };
export function signalPhase(t: number, bridge = false) {
  const phase = (t + (bridge ? 16 : 0)) % 32;
  return phase < 12 ? "green" : phase < 15 ? "amber" : "red";
}
export type Detour = {
  from: number;
  to: number;
  direction: number;
  pts: T.Vector3[];
};
export function sampleLane(
  path: Lane,
  index: number,
  direction: number,
  detour?: Detour,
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
  const pos = pts[a]
    .clone()
    .lerp(pts[b], f)
    .addScaledVector(side[a].clone().lerp(side[b], f), 1.62 * direction);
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
// Bridge points from the north node at which the right-turn lane parts.
const SPLIT = 22;
// The bow of the southbound movement through the north junction: metres to the
// hill, between these distances down the bridge approach.
const SWING = { by: 2.2, from: -22, to: 12 };

// `gate` marks a stop line of the bridge junction: a green there also waits
// for the other group's cars to have left it.
type Stop = { s: number; bridge: boolean; gate?: "leg" | "main" };
export type TrafficLane = {
  id: string;
  pts: T.Vector3[];
  at: number[]; // metres along the lane for each point
  stops: Stop[];
  next: TrafficLane[];
  ring?: { start: number; direction: number };
  turn?: number; // degrees from the approach heading, right positive
  // Oncoming movement this one crosses: its approach and the lane it takes.
  yieldTo?: { approach: TrafficLane; movement: TrafficLane };
};
export type Car = {
  model: (typeof MODELS)[number];
  lane: TrafficLane;
  s: number;
  plan: TrafficLane;
  trips: number;
  speed: number;
  halt?: number; // seconds left standing after the player ran into it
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
function locate(l: TrafficLane, s: number) {
  let lo = 0,
    hi = l.at.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (l.at[mid] <= s) lo = mid;
    else hi = mid - 1;
  }
  const a = l.pts[lo],
    b = l.pts[lo + 1];
  const f = Math.min(1, (s - l.at[lo]) / (l.at[lo + 1] - l.at[lo] || 1));
  return { pos: a.clone().lerp(b, f), forward: b.clone().sub(a).normalize() };
}
const length = (l: TrafficLane) => l.at[l.at.length - 1];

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

/** Change of heading through a movement, in degrees, right turns positive. */
function heading(approach: TrafficLane, movement: TrafficLane) {
  const end = (p: T.Vector3[]) => p[p.length - 1].clone().sub(p[p.length - 2]);
  const u = end(approach.pts),
    v = end(movement.pts);
  return T.MathUtils.radToDeg(
    Math.atan2(u.x * v.z - u.z * v.x, u.x * v.x + u.z * v.z),
  );
}

export function trafficModel(
  path: Lane,
  // A ring index, with the metres from it to the stop line for each direction.
  signals: (number | { index: number; setback: number[] })[],
  origin: number,
  detour?: Detour,
  branch?: Branch,
) {
  const n = path.pts.length,
    spacing = 3;
  const wrap = (i: number) => ((i % n) + n) % n;
  const lanes: Record<string, TrafficLane> = {};
  const ringLane = (
    id: string,
    start: number,
    count: number,
    direction: number,
    // null: keep to the ring. (undefined would fall back to the detour.)
    via: Detour | null | undefined = detour,
  ) => {
    const pts = Array.from(
      { length: count + 1 },
      (_, k) =>
        sampleLane(
          path,
          wrap(start + k * direction),
          direction,
          via ?? undefined,
        ).pos,
    );
    const l = lane(id, pts, spacing);
    l.ring = { start, direction };
    return (lanes[id] = l);
  };
  for (const [k, direction] of [1, -1].entries()) {
    const name = direction > 0 ? "F" : "B";
    let main: TrafficLane;
    if (branch && direction > 0) {
      // Southbound: turn off early, or carry on to the junction and the bridge.
      const { fork, join, at } = branch;
      main = ringLane("ringF", join, wrap(fork - join), 1);
      const through = ringLane("throughF", fork, wrap(join - fork), 1);
      const into = ringLane("inF", fork, wrap(at - CUT - fork), 1, null);
      main.next = [through, into];
      // Lanes end CUT points before the node; the stop lines are further back.
      into.stops.push({
        s: length(into) - (NORTH_STOPS.northEast - CUT * 3),
        bridge: false,
        gate: "main",
      });
      through.next = [main];
    } else if (branch) {
      const before = wrap(branch.at + CUT),
        after = wrap(branch.at - CUT);
      main = ringLane("ringB", after, n - 2 * CUT, -1);
      const through = ringLane("throughB", before, 2 * CUT, -1);
      main.next = [through];
      main.stops.push({
        s: length(main) - (NORTH_STOPS.leg - CUT * 3),
        bridge: true,
        gate: "leg",
      });
      through.next = [main];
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
  }
  if (branch) {
    const offset = (p: Lane, i: number, direction: number) =>
      p.pts[i].clone().addScaledVector(p.side[i], 1.62 * direction);
    // Metres from the north node; the southbound lane moves out near it.
    const node = branch.bridge.pts[0];
    const reach = (i: number) => branch.bridge.pts[i].distanceTo(node);
    // South over the bridge and into the stub beyond the south junction.
    const down = [
      ...branch.bridge.pts.slice(CUT).map((_, i) => {
        const k = i + CUT;
        return offset(branch.bridge, k, 1).addScaledVector(
          branch.bridge.side[k],
          northShift(reach(k)),
        );
      }),
      ...branch.stub.pts.slice(2).map((_, i) => offset(branch.stub, i + 2, 1)),
    ].map((p, i, all) => {
      const [before, after] = [all[i - 1] ?? p, all[i + 1] ?? p];
      // To the driver's left.
      const out = after.clone().sub(before).setY(0).normalize();
      return p
        .clone()
        .add(
          new T.Vector3(out.z, 0, -out.x).multiplyScalar(
            southSwing(branch.south, p),
          ),
        );
    });
    const up = [
      ...branch.stub.pts.slice(2).map((_, i) => offset(branch.stub, i + 2, -1)),
    ]
      .reverse()
      .concat(
        branch.bridge.pts
          .slice(SPLIT)
          .map((_, i) => offset(branch.bridge, i + SPLIT, -1))
          .reverse(),
      );
    const south = (lanes.south = lane("south", down)),
      north = (lanes.north = lane("north", up));
    // Short of the junction the approach parts: straight on in the left lane,
    // and a waiting lane for those turning right.
    const tail = branch.bridge.pts
      .slice(CUT, SPLIT + 1)
      .map((_, i) => i + CUT)
      .reverse();
    const northS = (lanes.northS = lane(
      "northS",
      tail.map((i) => offset(branch.bridge, i, -1)),
    ));
    const pocket = lane(
      "pocket",
      tail
        .slice(3, -2)
        .map((i) =>
          offset(branch.bridge, i, 1).addScaledVector(
            branch.bridge.side[i],
            -0.1,
          ),
        ),
    );
    // It waits short of the hatched wedge.
    const northR = (lanes.northR = connector("northR", north, pocket));
    northR.pts = [...northR.pts, ...pocket.pts.slice(1)];
    northR.at = lane("northR", northR.pts).at;
    north.next = [northS, northR];
    for (const [l, end] of [
      [northS, CUT],
      [northR, CUT + 2],
    ] as const)
      l.stops.push({
        s: length(l) - (NORTH_STOPS.bridge - end * 3),
        bridge: false,
        gate: "main",
      });
    south.next = [north];
    // The bridge approach curves through the slip before rejoining the ring.
    const into = lanes.inF,
      onF = (lanes.onF = connector("onF", into, south));
    into.next = [onF];
    // Through the junction it swings towards the hill, leaving room for the
    // hatched wedge beside the northbound lane.
    {
      const node = branch.bridge.pts[0];
      const down = branch.bridge.pts[1].clone().sub(node).setY(0).normalize();
      for (const l of [into, onF]) {
        for (const q of l.pts) {
          // Metres down the bridge approach from the node.
          const d = (q.x - node.x) * down.x + (q.z - node.z) * down.z;
          if (d > SWING.from && d < SWING.to)
            q.addScaledVector(
              branch.bridge.side[0],
              SWING.by *
                Math.sin(
                  (Math.PI * (d - SWING.from)) / (SWING.to - SWING.from),
                ) **
                  2,
            );
        }
      }
      onF.at = lane("onF", onF.pts).at;
      into.at = lane(into.id, into.pts).at;
    }
    // The ramp is a single lane; its last metres ease into the ring lane.
    const ramp = lane(
      "slipF",
      // Joined past the node, so the right turn stays clear of those
      // carrying straight on.
      branch.slip.pts.slice(2, -2).map((p) => p.clone()),
    );
    const bend = (lanes.bendF = connector("bendF", ramp, lanes.ringF));
    ramp.next = [bend];
    lanes.slipF = ramp;
    lanes.offF = connector("offF", northR, ramp);
    const onB = (lanes.onB = connector("onB", lanes.ringB, south));
    lanes.ringB.next.push(onB);
    const offB = (lanes.offB = connector("offB", northS, lanes.ringB));
    northS.next = [offB];
    northR.next = [lanes.offF];
    // Turning right off the bridge gives way to those coming the other way.
    lanes.offF.yieldTo = { approach: into, movement: onF };
    // A right turn gives way to the oncoming movement that goes straight on.
    for (const movement of lanes.ringB.next)
      if (heading(lanes.ringB, movement) > 45)
        movement.yieldTo = { approach: into, movement: onF };
  }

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
    const s = wrap((index - l.ring!.start) * direction) * spacing;
    return { l, s: Math.min(s, length(l) - 1) };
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
        return this.lane.ring?.direction ?? (this.lane.id === "south" ? 1 : -1);
      },
      get index() {
        const { ring } = this.lane;
        return ring
          ? wrap(ring.start + (ring.direction * this.s) / spacing)
          : NaN;
      },
      set index(value) {
        const main = lanes[this.direction > 0 ? "ringF" : "ringB"];
        this.lane = main;
        this.s =
          wrap((value - main.ring!.start) * main.ring!.direction) * spacing;
        this.plan = choose(this, i);
        Object.assign(this, locate(main, this.s));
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
    // Which groups still have a car beyond their stop line in the junction.
    const busy = { leg: false, main: false };
    for (const c of cars) {
      const { id, stops } = c.lane;
      if (id === "throughB" || id === "onB") busy.leg = true;
      if (["onF", "offF", "offB"].includes(id) || (id === "slipF" && c.s < 12))
        busy.main = true;
      for (const o of stops) if (o.gate && c.s >= o.s - 1) busy[o.gate] = true;
    }
    const held = (o: Stop) =>
      !green(o) ||
      (o.gate !== undefined && busy[o.gate === "leg" ? "main" : "leg"]);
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
        // Past the line a car clears the junction.
        if (d > 1 && held(stop)) gap = Math.min(gap, d - 2.5);
      }
      const end = length(car.lane) - car.s;
      if (car.plan.yieldTo && end < 12 && oncoming(car.plan.yieldTo))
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
        if (car.pos.distanceToSquared(p) > 1600) continue;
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
      }
      car.s = s;
      Object.assign(car, locate(car.lane, s));
    });
  }
  return {
    cars,
    lanes,
    advance,
    phase: (bridge = false) => signalPhase(time, bridge),
  };
}
