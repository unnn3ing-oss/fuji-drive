// Drives the game's own car off the road by the museum, where the ring was
// realigned, then only backs: it must come away, or the game put it back.
// Arguments: first and last ring point and the step between, for a long sweep.
import { gameScene } from "./scene.mjs";
const { vehicle } = await import("../src/car.ts");
const { LampField } = await import("../src/lamps.ts");
const { nearestRoad } = await import("../src/network.ts");
const { Vector3 } = await import("three/webgpu");
const { default: assert } = await import("node:assert/strict");

const { scene, road } = gameScene();
road.flow = { cars: [] }; // nothing to run into
const v = await vehicle(scene, road, "hatch", new LampField());
const ring = road.paths[0],
  car = v.car;

/**
 * From 3.5 m to one `side` of ring point `i`, head outwards at `yaw` to the
 * square at up to `pace` for `seconds`, stop, and back. Where it hung, if so.
 */
function leave(i, side, yaw, [pace, seconds]) {
  const out = ring.side[i].clone().multiplyScalar(side),
    way = out.clone().applyAxisAngle(new Vector3(0, 1, 0), yaw),
    from = ring.pts[i].clone().addScaledVector(out, 3.5);
  // A car is not set down astride a guard rail.
  if (road.barriers.some(({ p }) => Math.hypot(p.x - from.x, p.z - from.z) < 2.5))
    return;
  const pts = Array.from({ length: 4 }, (_, k) => {
    const p = from.clone().addScaledVector(way, k);
    return p.setY(road.model.surface(p.clone().setY(900)));
  });
  // The game's own reset puts the car there.
  road.paths[0] = { id: "probe", pts, side: pts.map(() => new Vector3()) };
  v.reset(0);
  road.paths[0] = ring;
  const last = car.position.clone();
  let put = false;
  const run = (frames, keys, gear, done) => {
    for (let t = 0; t < frames && !put && !done?.(); t++) {
      v.step(new Set(keys()), gear);
      put = car.position.distanceTo(last) > 0.6;
      last.copy(car.position);
    }
  };
  run(40, () => [], "D");
  run(seconds * 60, () => (v.speed() < pace ? ["w"] : []), "D");
  run(180, () => ["s"], "D");
  const at = car.position.clone();
  const away = () => Math.hypot(car.position.x - at.x, car.position.z - at.z) > 2;
  run(720, () => (v.speed() < 4 ? ["w"] : []), "R", away);
  if (put || away()) return;
  return {
    i,
    side,
    yaw,
    pace,
    seconds,
    at: [+at.x.toFixed(1), +at.y.toFixed(2), +at.z.toFixed(1)],
    off: +nearestRoad(at, road.paths).distance.toFixed(1),
  };
}

const args = process.argv.slice(2).map(Number);
const [from, to, every] = args.length ? args : [3897, 3921, 3];
const hung = [];
let tried = 0;
for (let i = from; i <= to; i += every)
  for (const side of [-1, 1])
    for (const yaw of [-0.6, 0, 0.6])
      for (const how of [
        [0.8, 6],
        [2, 2],
        [2, 4],
        [4, 1.5],
      ]) {
        tried++;
        const h = leave(i, side, yaw, how);
        if (h) hung.push(h);
      }
console.log(`${hung.length} of ${tried} hung`);
for (const h of hung.slice(0, 30)) console.log(JSON.stringify(h));
assert.equal(hung.length, 0, "the car hangs off the road");
console.log("offroad ok");
