// Lamps: which ones are lit, where they sit, and the traffic's turn signals.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
registerHooks({
  resolve: (name, context, next) =>
    next(/^\.{1,2}\/[a-z0-9/]+$/.test(name) ? name + ".ts" : name, context),
});
const { CatmullRomCurve3, Vector3 } = await import("three/webgpu");
const { roadNetwork, lift } = await import("../src/elevation.ts");
const { makePath, raiseDeck, flat } = await import("../src/network.ts");
const { trafficModel } = await import("../src/traffic.ts");
const read = (name) => JSON.parse(readFileSync("public/" + name));
const map = read("world.json"),
  profile = read("profile.json");
const { ring, links, centers } = roadNetwork(
  map,
  profile,
  JSON.parse(readFileSync("public/ring-survey.json")).stretches,
  JSON.parse(readFileSync("public/ring-align.json")),
);
const span = new CatmullRomCurve3(
  map.bridge.map(([x, z]) => new Vector3(x, 0, z)),
);
const bridge = makePath(
  "bridge",
  span.getSpacedPoints(Math.ceil(span.getLength() / 3)),
);
lift(bridge.pts, profile.paths.bridge);
raiseDeck(bridge.pts, map.abutments);
const [slip, stub, bypass] = links;
const nearest = (p) =>
  ring.pts.reduce((b, q, i) => (flat(q, p) < flat(ring.pts[b], p) ? i : b), 0);
const fork = nearest(bypass.pts[0]),
  join = nearest(slip.pts.at(-1));
const flow = trafficModel(
  ring,
  [],
  0,
  { from: fork, to: join, direction: 1, pts: bypass.pts, road: bypass },
  {
    at: nearest(centers[0]),
    bridge,
    stub,
    fork,
    join,
    slip,
    south: { x: map.nodes[1].x, z: map.nodes[1].z },
  },
);

// The nearest lamps of each group are lit, and none switches on or off at once.
const { LampField, BUDGETS } = await import("../src/lamps.ts");
{
  const field = new LampField();
  const at = (x, group = "traffic") =>
    field.install({
      pattern: "lowBeam",
      group,
      position: new Vector3(x, 0, 0),
    });
  const cars = [10, 40, 80, 120, 160, 200].map((x) => at(x));
  const own = at(0, "own");
  const view = new Vector3();
  const lit = () => new Map(field.choose(view).map((c) => [c.lamp, c.weight]));
  assert.equal(lit().size, BUDGETS.traffic + 1);
  assert.equal(lit().get(own), 1);
  assert.equal(lit().get(cars[0]), 1);
  assert(!lit().has(cars[4]), "only the nearest");
  cars[0].on = false;
  assert(!lit().has(cars[0]) && lit().has(cars[4]), "a dark lamp gives way");
  cars[0].on = true;
  // The last two change places without a jump in brightness.
  let last = lit();
  for (let x = 160; x > 80; x -= 0.25) {
    cars[4].position.x = x;
    const now = lit();
    for (const lamp of cars) {
      const change = Math.abs((now.get(lamp) ?? 0) - (last.get(lamp) ?? 0));
      assert(change < 0.1, `a lamp jumped by ${change} at ${x}`);
    }
    last = now;
  }
  assert(last.has(cars[4]) && !last.has(cars[3]));
  field.budgets.traffic = 2;
  assert.equal(lit().size, 3);
  // A lamp out of a street lamp's kind needs nothing but a place.
  const street = field.install({
    pattern: "downlight",
    group: "fixed",
    position: new Vector3(0, 8, 5),
  });
  field.update(view);
  assert(lit().has(street));
  assert.equal(field.active.value, 4);
  for (const lamp of [...field.lamps]) lamp.on = false;
  field.update(view);
  assert.equal(field.active.value, 0, "no lamps, no work");
}

// Headlamps sit on the lamp surfaces of each model.
const { SPECS, HEADLAMPS, headlampFaces, extent } =
  await import("../src/vehicles.ts");
for (const id of Object.keys(SPECS)) {
  const p = headlampFaces(id).attributes.position,
    { x, y } = HEADLAMPS[id];
  let near = Infinity;
  assert(p.count > 0 && p.count < 600, `${id}: ${p.count} lamp vertices`);
  for (let i = 0; i < p.count; i++) {
    near = Math.min(near, Math.hypot(p.getX(i) - x, p.getY(i) - y));
    assert(p.getZ(i) < extent(id).front + 0.6, `${id}: lamp faces ahead`);
  }
  assert(near < 0.12, `${id}: headlamp ${near.toFixed(2)} m off its lens`);
}

// Turn signals: on about 30 m before, off after; right is positive.
const { turnSignal } = await import("../src/traffic.ts");
const { lanes } = flow;
const span_of = (l) => l.at.at(-1);
const signal = (lane, plan, s) => turnSignal({ lane, plan, s });
const L = lanes;
/** Degrees a lane turns from `from` metres on, right positive. */
const turned = (l, from = 0) => {
  let sum = 0,
    last;
  for (let i = 1; i < l.pts.length; i++) {
    if (l.at[i] <= from) continue;
    const u = l.pts[i].x - l.pts[i - 1].x,
      v = l.pts[i].z - l.pts[i - 1].z;
    if (last)
      sum += Math.atan2(last[0] * v - last[1] * u, last[0] * u + last[1] * v);
    last = [u, v];
  }
  return (sum * 180) / Math.PI;
};
const line = (l) => l.stops[0].s;
// Each way off the ring leg: on from 30 m short of its stop line, to the side
// that it turns to beyond the line.
for (const [plan, side] of [
  [L.onB, -1], // Left onto the bridge
  [L.throughB, 1], // Right, on round the lake
]) {
  assert(side * turned(plan, line(plan)) > 20, plan.id + " turns that way");
  assert.equal(signal(L.ringB, plan, span_of(L.ringB) - 5), 0, plan.id);
  assert.equal(signal(plan, plan.next[0], line(plan) - 35), 0, plan.id);
  for (const back of [28, 14, -5])
    assert.equal(signal(plan, plan.next[0], line(plan) - back), side, plan.id);
}
// The right turn off the bridge, by the waiting lane.
assert(turned(L.offF) > 45, "offF turns right");
assert.equal(signal(L.north, L.northR, span_of(L.north) - 25), 1);
assert.equal(signal(L.north, L.northR, span_of(L.north) - 35), 0);
assert.equal(signal(L.northR, L.offF, span_of(L.northR) - 25), 1);
assert.equal(signal(L.offF, L.slipF, span_of(L.offF) / 2), 1);
// On down the slip road, then over to the left while it waits to join.
assert.equal(signal(L.slipF, L.bendF, 1), 1);
assert.equal(signal(L.slipF, L.bendF, line(L.slipF) - 2.5), -1);
assert.equal(signal(L.slipF, L.bendF, span_of(L.slipF) - 20), -1);
assert.equal(signal(L.bendF, L.ringF, span_of(L.bendF) / 2), 0, "joined");
for (const [lane, plan] of [
  [L.ringF, L.inF],
  [L.inF, L.onF],
  [L.onF, L.south],
  [L.north, L.northS],
  [L.northS, L.offB],
  [L.offB, L.ringB],
  [L.south, L.north], // Straight through the south junction and back
  [L.ringB, L.onB],
])
  for (const back of [25, 5])
    assert.equal(
      signal(lane, plan, span_of(lane) - back),
      0,
      `${lane.id} to ${plan.id} is straight`,
    );
// Out to the left-hand lane where the road widens.
assert.equal(signal(L.ramp21, L.throughF, span_of(L.ramp21) - 25), -1);
assert.equal(signal(L.ramp21, L.throughF, span_of(L.ramp21) - 35), 0);
// Leaving by the slip road: signal again before the roads part, off beyond.
const apart = L.throughF.at.find(
  (s, k) => s > 60 && L.inF.pts.every((p) => flat(p, L.throughF.pts[k]) > 5.5),
);
assert.equal(signal(L.throughF, L.ringF, apart - 25), -1);
assert.equal(signal(L.throughF, L.ringF, apart - 60), 0);
assert.equal(signal(L.throughF, L.ringF, apart + 35), 0);
const used = { "-1": 0, 0: 0, 1: 0 };
for (let i = 0; i < 60 * 300; i++) {
  flow.advance(1 / 60, []);
  for (const car of flow.cars) used[turnSignal(car)]++;
}
assert(used[-1] > 0 && used[1] > 0 && used[0] > used[1] + used[-1]);
console.log("lamps ok", used);
