import * as T from "three/webgpu";

export type Lane = { pts: T.Vector3[]; side: T.Vector3[] };
export function signalPhase(t: number, bridge = false) {
  const phase = (t + (bridge ? 16 : 0)) % 32;
  return phase < 12 ? "green" : phase < 15 ? "amber" : "red";
}
export function sampleLane(path: Lane, index: number, direction: number) {
  const { pts, side } = path,
    n = pts.length;
  const a = ((Math.floor(index) % n) + n) % n,
    b = (a + 1) % n;
  const f = index - Math.floor(index);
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
export function trafficModel(path: Lane, junctions: number[], origin: number) {
  const n = path.pts.length,
    spacing = 3;
  const cars = Array.from({ length: 48 }, (_, i) => {
    const direction = i % 2 ? 1 : -1;
    const index =
      (origin + (direction < 0 ? 26 : 68) + (Math.floor(i / 2) * n) / 24) % n;
    return {
      index,
      direction,
      speed: 7,
      ...sampleLane(path, index, direction),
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
          const ahead = distance(j);
          if (ahead > 7) gap = Math.min(gap, ahead - 11);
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
      Object.assign(car, sampleLane(path, car.index, car.direction));
    });
  }
  return {
    cars,
    advance,
    phase: (bridge = false) => signalPhase(time, bridge),
  };
}
