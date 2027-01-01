// AI cars against the paint, over the whole map: on every lane they may take, a
// car's body keeps clear of solid lines, hatched zones and raised islands, and
// left of the middle of the road; and in a long run every car waits at the
// painted stop lines and crosses them only on green, or after a full halt where
// there is no signal.
//   node tools/check-lanes.mjs [lanes.json]   check these lanes instead
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
registerHooks({
  resolve: (name, context, next) =>
    next(/^\.{1,2}\/[a-z0-9/]+$/.test(name) ? name + ".ts" : name, context),
});
const { flat } = await import("../src/network.ts");
const { buildFlow, buildRoads } = await import("../src/lanebuild.ts");
const C = await import("../src/lanecheck.ts");
const { placeOn } = await import("../src/traffic.ts");

const read = (name) => JSON.parse(readFileSync("public/" + name));
const roads = buildRoads(
  read("world.json"),
  read("profile.json"),
  read("ring-survey.json").stretches,
  read("ring-align.json"),
);
const paint = C.lanePaint(roads);
const { solid, doubled, arrows } = paint;
assert.deepEqual(doubled.slice(0, 4), [], `${doubled.length} points doubled`);

// The lanes, with the routes saved in the project.
const flow = buildFlow(roads);
assert.deepEqual(flow.problems, [], "saved AI routes that cannot be applied");
const given = process.argv[2] && JSON.parse(readFileSync(process.argv[2]));
const lanes = given
  ? Object.entries(given)
  : Object.entries(flow.lanes).map(([id, l]) => [
      id,
      // As the cars drive them, a place every 0.5 m.
      C.sampleOf(l),
    ]);

const { faults, excused, fault } = C.faultLog(paint);
const places = C.paintAlong(paint, lanes, fault);
if (!given) C.shapes(Object.values(flow.lanes), fault);
assert(arrows.length >= 14, `only ${arrows.length} painted arrows`);
// The S-curve's places are asked of the game's lanes only.
const northbound = C.oneWay(
  given ? { ...paint, oneWay: [] } : paint,
  lanes,
  fault,
);
northbound.forEach((n, i) =>
  assert(n, `no northbound lane by ${paint.oneWay[i].join(", ")}`),
);

console.log({
  lanes: lanes.length,
  places,
  solid: solid.length,
  tightCorners: excused,
});
if (given) {
  console.log(faults);
  assert.deepEqual(
    faults,
    [],
    `${faults.length} places where cars leave their lanes`,
  );
  process.exit();
}

const halts = {};
let crossed = 0;
const passed = new Set();
const fromRamp = {}; // where the cars go on from the ramp under Route 137
const run = C.watch(paint, flow, fault, {
  halt(what, e) {
    const h = (halts[what] ??= { count: 0, least: Infinity, most: -Infinity });
    h.count++;
    h.least = Math.min(h.least, e);
    h.most = Math.max(h.most, e);
  },
  crossed(what) {
    crossed++;
    passed.add(what);
  },
  left(from, to) {
    if (from === "ramp21") fromRamp[to] = (fromRamp[to] ?? 0) + 1;
  },
});
for (let step = 0; step < 60 * 900; step++) run.advance(1 / 60);
for (const [what] of run.strokes)
  if (!halts[what] && !passed.has(what))
    faults.push({ what: "nobody came to " + what, p: [0, 0] });
for (const [what, { least, most }] of Object.entries(halts))
  if (least < 0 || most > 1.5)
    faults.push({
      what: `waits ${least.toFixed(2)} to ${most.toFixed(2)} m from ${what}`,
      p: [0, 0],
    });
console.table(
  Object.fromEntries(
    Object.entries(halts).map(([k, h]) => [
      k,
      { least: +h.least.toFixed(2), most: +h.most.toFixed(2) },
    ]),
  ),
);
console.log({ crossed, fromRamp }, faults);
assert.deepEqual(
  faults,
  [],
  `${faults.length} places where cars break the paint`,
);
for (const id of ["throughF", "inF"])
  assert(fromRamp[id] > 0, "no car came down the ramp into " + id);

// The ramp under Route 137 is level with the ring lane at both ends, and what
// stands on the deck above does not stop the cars on it.
{
  const { ramp21 } = flow.lanes;
  const { deck } = await import("../src/rampway.ts");
  const end = ramp21.at.at(-1);
  let steepest = 0;
  for (let s = 0.5; s < end; s += 0.5) {
    const [a, b] = [placeOn(ramp21, s - 0.5).pos, placeOn(ramp21, s).pos];
    steepest = Math.max(steepest, Math.abs(b.y - a.y) / flat(a, b));
  }
  assert(steepest < 0.08, "the ramp lane climbs " + steepest);
  for (const l of [flow.lanes.ringF, ramp21])
    for (const next of l.next) {
      const step = next.pts[0].y - l.pts.at(-1).y;
      assert(Math.abs(step) < 0.02, `a step of ${step} m from ${l.id}`);
    }
  // Under the bore the lane lies where the deck does.
  const under = deck(130);
  let at = 0;
  for (let s = 0; s < end; s += 0.5)
    if (
      flat(placeOn(ramp21, s).pos, under) < flat(placeOn(ramp21, at).pos, under)
    )
      at = s;
  const lane = placeOn(ramp21, at).pos;
  assert(flat(lane, under) < 0.3 && Math.abs(lane.y - under.y) < 0.05);
  const [car, ...rest] = flow.cars;
  const after = (height) => {
    for (const c of rest)
      Object.assign(c, { lane: flow.lanes.ringB, s: 100, speed: 0, halt: 1e9 });
    Object.assign(car, {
      lane: ramp21,
      plan: flow.lanes.throughF,
      s: at - 12,
      speed: 7,
      halt: 0,
      ...placeOn(ramp21, at - 12),
    });
    const there = placeOn(ramp21, at).pos.clone();
    there.y += height;
    for (let i = 0; i < 60 * 8; i++) flow.advance(1 / 60, [there]);
    return { speed: car.speed, past: car.s - at };
  };
  // A car's body and a walker's eyes above the ramp, then above Route 137.
  for (const height of [0.65, 1.7]) {
    const stopped = after(height);
    assert(stopped.speed < 0.1 && stopped.past < -4, "drove into the player");
  }
  for (const height of [6, 7.2])
    assert(after(height).past > 10, "stopped for the deck above");
}
console.log("lanes ok");
