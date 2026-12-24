// Lamps: which ones are lit, where they sit, and the traffic's turn signals.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
registerHooks({
  resolve: (name, context, next) =>
    next(/^\.{1,2}\/[a-z0-9]+$/.test(name) ? name + ".ts" : name, context),
});
const { CatmullRomCurve3, Vector3 } = await import("three/webgpu");
const { roadNetwork, lift } = await import("../src/elevation.ts");
const { makePath, raiseDeck, flat } = await import("../src/network.ts");
const { trafficModel } = await import("../src/traffic.ts");
const read = (name) => JSON.parse(readFileSync("public/" + name));
const map = read("world.json"),
  profile = read("profile.json");
const { ring, links, centers } = roadNetwork(map, profile);
const span = new CatmullRomCurve3(
  map.bridge.map(([x, z]) => new Vector3(x, 0, z)),
);
const bridge = makePath(
  "bridge",
  span.getSpacedPoints(Math.ceil(span.getLength() / 3)),
);
lift(bridge.pts, profile.paths.bridge);
raiseDeck(bridge.pts, map.abutments, true);
const [slip, stub, bypass] = links;
const nearest = (p) =>
  ring.pts.reduce((b, q, i) => (flat(q, p) < flat(ring.pts[b], p) ? i : b), 0);
const fork = nearest(bypass.pts[0]),
  join = nearest(slip.pts.at(-1));
const flow = trafficModel(
  ring,
  [],
  0,
  { from: fork, to: join, direction: 1, pts: bypass.pts },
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
for (const [lane, plan, side] of [
  [L.ringB, L.onB, -1], // Left onto the bridge
  [L.ringB, L.throughB, 1], // Right along the ring
  [L.north, L.northR, 1], // Into the right-turn lane
  [L.northR, L.offF, 1],
  [L.ringF, L.throughF, -1], // Out to the left-hand lane
  [L.ringF, L.inF, 0],
  [L.inF, L.onF, 0],
  [L.north, L.northS, 0],
  [L.northS, L.offB, 0],
  [L.south, L.north, 0],
]) {
  const end = span_of(lane),
    name = `${lane.id} to ${plan.id}`;
  assert.equal(signal(lane, plan, end - 25), side, name);
  if (lane !== L.northR)
    assert.equal(signal(lane, plan, Math.max(0, end - 35)), 0, name);
}
for (const [lane, side] of [
  [L.onB, -1],
  [L.throughB, 1],
  [L.offF, 1],
  [L.bendF, -1], // Joining from the right
])
  assert.equal(signal(lane, lane.next[0], span_of(lane) / 2), side, lane.id);
for (const id of ["ringF", "ringB", "south", "onF", "offB"])
  assert.equal(signal(L[id], L[id].next[0], 20), 0, id + " is straight");
// Leaving by the slip road: signal again before the fork, and off beyond it.
const forked =
  ((fork - L.throughF.ring.start + ring.pts.length) % ring.pts.length) * 3;
assert.equal(signal(L.throughF, L.ringF, forked - 20), -1);
assert.equal(signal(L.throughF, L.ringF, forked - 60), 0);
assert.equal(signal(L.throughF, L.ringF, forked + 30), 0);
const used = { "-1": 0, 0: 0, 1: 0 };
for (let i = 0; i < 60 * 300; i++) {
  flow.advance(1 / 60, []);
  for (const car of flow.cars) used[turnSignal(car)]++;
}
assert(used[-1] > 0 && used[1] > 0 && used[0] > used[1] + used[-1]);
console.log("lamps ok", used);
