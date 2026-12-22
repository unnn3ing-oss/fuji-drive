import * as T from "three/webgpu";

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
export function trafficModel(
  path: Lane,
  // A ring index, with the metres from it to the stop line for each direction.
  junctions: (number | { index: number; setback: number[] })[],
  origin: number,
  detour?: Detour,
) {
  const n = path.pts.length,
    spacing = 3;
  const cars = Array.from({ length: 48 }, (_, i) => {
    const direction = i % 2 ? 1 : -1;
    const index =
      (origin + (direction < 0 ? 26 : 68) + (Math.floor(i / 2) * n) / 24) % n;
    return {
      model: MODELS[i % MODELS.length],
      index,
      direction,
      speed: 7,
      ...sampleLane(path, index, direction, detour),
    };
  });
  let time = 0;
  function advance(dt: number, obstacles: T.Vector3[]) {
    time += dt;
    const speeds = cars.map((car, i) => {
      const { index, direction, pos, forward } = car;
      const distance = (j: number) =>
        (((j - index) * direction + n) % n) * spacing;
      let gap = Infinity;
      if (signalPhase(time) !== "green")
        for (const j of junctions) {
          const plain = typeof j === "number";
          const ahead = distance(plain ? j : j.index),
            back = plain ? 12 : j.setback[direction > 0 ? 0 : 1];
          // Past the stop line a car clears the junction.
          if (ahead > back + 1) gap = Math.min(gap, ahead - back - 2.5);
        }
      for (const other of cars)
        if (other !== car && other.direction === direction)
          gap = Math.min(gap, distance(other.index) - 7);
      for (const p of obstacles) {
        if (pos.distanceToSquared(p) > 1600) continue;
        const diff = p.clone().sub(pos);
        const ahead = diff.dot(forward);
        if (
          ahead > 0 &&
          Math.abs(diff.x * forward.z - diff.z * forward.x) < 2.1
        )
          gap = Math.min(gap, ahead - 6);
      }
      const turn = forward.dot(
        sampleLane(path, index + direction * 4, direction).forward,
      );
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
      car.index =
        (car.index + (car.direction * car.speed * dt) / spacing + n) % n;
      Object.assign(car, sampleLane(path, car.index, car.direction, detour));
    });
  }
  return {
    cars,
    advance,
    phase: (bridge = false) => signalPhase(time, bridge),
  };
}
