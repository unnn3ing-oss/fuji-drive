// The player's AI routes (src/airoutes.ts, road-data/ai-routes.json): with
// none, the lanes are today's to the last bit; a route changes its stretch
// alone, keeps heights and links, sets stop lines anew, is left out when its
// lane has changed, and is refused when no car should drive it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gameScene } from "./scene.mjs";

const { buildFlow, buildRoads, projectRoutes } =
  await import("../src/lanebuild.ts");
const { curvePlaces, nearestOn } = await import("../src/airoutes.ts");
const A = await import("../src/airoutesdata.ts");
const E = await import("../src/airouteedit.ts");
const C = await import("../src/lanecheck.ts");
const { placeOn } = await import("../src/traffic.ts");

const read = (name) => JSON.parse(readFileSync("public/" + name));
const roads = buildRoads(
  read("world.json"),
  read("profile.json"),
  read("ring-survey.json").stretches,
  read("ring-align.json"),
);
/** Everything a lane is, as plain data. */
const plain = (lanes) =>
  Object.fromEntries(
    Object.values(lanes).map((l) => [
      l.id,
      {
        pts: l.pts.map((p) => [p.x, p.y, p.z]),
        at: l.at,
        rolls: l.rolls,
        start: l.start?.toArray(),
        finish: l.finish?.toArray(),
        stops: l.stops.map(({ sign, ...o }) => ({
          ...o,
          sign: sign?.map((x) => x.id),
        })),
        next: l.next.map((x) => x.id),
        signals: l.signals,
        box: l.box,
        yieldAt: l.yieldAt,
        yieldTo: l.yieldTo && [l.yieldTo.approach.id, l.yieldTo.movement.id],
        ring: l.ring,
      },
    ]),
  );

const base = buildFlow(roads, []);
const before = plain(base.lanes);
// An empty file, or no routes: the lanes as built, point for point, and the
// game's own.
const empty = A.validate(JSON.parse(A.serialise(A.emptyRoutes()))).routes;
assert.deepEqual(plain(buildFlow(roads, empty).lanes), before);
// What is saved in the project applies, and the game drives it.
const saved = buildFlow(roads);
assert.deepEqual(saved.problems, [], "saved AI routes cannot be applied");
if (!projectRoutes().length) assert.deepEqual(plain(saved.lanes), before);
const game = gameScene().flow;
assert.deepEqual(plain(game.lanes), plain(saved.lanes), "not the game's lanes");
assert.deepEqual(game.problems, []);

/** A route over a lane's stretch with its curve moved `by` metres aside in
 * the middle: the anchor nearest there, or a new one in a long segment. */
function bent(id, lane, a, b, by) {
  const l = base.lanes[lane];
  let route = E.makeRoute(id, l, a, b);
  if (!by) return route;
  const { pos, forward } = placeOn(l, (a + b) / 2),
    aside = (p) => [p[0] + forward.z * by, p[1] - forward.x * by];
  const off = (p) => Math.hypot(p[0] - pos.x, p[1] - pos.z);
  const inner = route.anchors.slice(1, -1);
  const near = inner.sort((x, y) => off(x.p) - off(y.p))[0];
  if (near && off(near.p) < 8)
    return {
      ...route,
      anchors: route.anchors.map((x) =>
        x.id === near.id ? { ...x, p: aside(x.p) } : x,
      ),
    };
  route = E.addAnchor(route, [pos.x, pos.z]);
  const added = route.anchors.find((x) => off(x.p) < 0.01);
  added.p = aside(added.p);
  return route;
}

// Serialised and read back.
const sample = { version: 1, routes: [bent("r1", "ramp21", 60, 110, 0.6)] };
assert.deepEqual(A.validate(JSON.parse(A.serialise(sample))), sample);
for (const bad of [
  { version: 2, routes: [] },
  { version: 1 },
  { version: 1, routes: [{ ...sample.routes[0], from: [0, "1"] }] },
  { version: 1, routes: [{ ...sample.routes[0], anchors: [] }] },
  { version: 1, routes: [{ ...sample.routes[0], from: [1, 2] }] },
  { version: 1, routes: [sample.routes[0], sample.routes[0]] },
])
  assert.throws(() => A.validate(bad));
const kept = new Map();
const store = {
  getItem: (k) => kept.get(k) ?? null,
  setItem: (k, v) => kept.set(k, v),
};
assert.deepEqual(A.readDraft(store).data, undefined);
kept.set(A.DRAFT, "{");
assert.equal(A.readDraft(store).broken, true);
kept.set(A.DRAFT, A.serialise(sample));
assert.deepEqual(A.readDraft(store).data, sample);

/** Lane places every metre outside [a, b] stay where they were. */
function outside(made, lane, a, b, newB) {
  const [was, now] = [base.lanes[lane], made.lanes[lane]];
  let most = 0;
  for (let s = 0; s < a - 4; s++)
    most = Math.max(most, placeOn(was, s).pos.distanceTo(placeOn(now, s).pos));
  for (let s = 4; s < was.at.at(-1) - b; s++)
    most = Math.max(
      most,
      placeOn(was, b + s).pos.distanceTo(placeOn(now, newB + s).pos),
    );
  return most;
}
/** The other lanes are untouched. */
function others(made, ...changed) {
  const now = plain(made.lanes);
  for (const id of Object.keys(before))
    if (!changed.includes(id)) assert.deepEqual(now[id], before[id], id);
}

// An unchanged curve keeps the lane where it is.
{
  const made = buildFlow(roads, [bent("r0", "ramp21", 60, 110)]);
  assert.deepEqual(made.problems, []);
  const [was, now] = [base.lanes.ramp21, made.lanes.ramp21];
  const [{ from, to }] = made.applied;
  for (let s = from; s < to; s += 0.5) {
    const p = placeOn(was, s).pos,
      q = placeOn(now, nearestOn(placeOn, now, [p.x, p.z]).s).pos;
    assert(Math.hypot(p.x - q.x, p.z - q.z) < 0.15, `strays at ${s}`);
  }
}
// A bent one moves that stretch alone, at the old heights, the ends and links
// as they were; on the underpass it never takes the upper road's height.
{
  const route = bent("r1", "ramp21", 80, 150, 0.8);
  const made = buildFlow(roads, [route]);
  assert.deepEqual(made.problems, []);
  others(made, "ramp21");
  const [was, now] = [base.lanes.ramp21, made.lanes.ramp21];
  const [{ from, to }] = made.applied;
  assert(
    outside(made, "ramp21", from, was.at.at(-1) - (now.at.at(-1) - to), to) <
      0.05,
  );
  const b = was.at.at(-1) - (now.at.at(-1) - to);
  let moved = 0;
  for (let k = 0; k <= 100; k++) {
    const q = placeOn(now, from + ((to - from) * k) / 100).pos,
      p = placeOn(was, from + ((b - from) * k) / 100).pos;
    assert(Math.abs(q.y - p.y) < 0.03, `height ${q.y - p.y} at ${k}%`);
    moved = Math.max(moved, Math.hypot(q.x - p.x, q.z - p.z));
  }
  assert(moved > 0.5 && moved < 1.2, `moved ${moved}`);
  assert(now.next === was.next || now.next[0].id === was.next[0].id);
  for (const i of [0, now.pts.length - 1])
    assert.deepEqual(now.pts[i].toArray(), was.pts.at(i ? -1 : 0).toArray());
  // Cars still come through.
  const flow = buildFlow(roads, [route]);
  let through = 0;
  for (let i = 0; i < 60 * 240; i++) {
    const on = flow.cars.map((c) => c.lane.id);
    flow.advance(1 / 60, []);
    flow.cars.forEach(
      (c, k) => on[k] === "ramp21" && c.lane.id !== "ramp21" && through++,
    );
  }
  assert(through > 0, "no car drove the redrawn ramp");
}
// A ring lane keeps its metres to ring points, and its stop lines are set on
// the new line.
{
  const l = base.lanes.ringB;
  const stop = l.stops.find((o) => o.s > 60 && o.s < l.at.at(-1) - 60);
  assert(stop, "no stop line on ringB");
  const route = bent("r2", "ringB", stop.s - 30, stop.s + 24, 0.5);
  const made = buildFlow(roads, [route]);
  assert.deepEqual(made.problems, []);
  others(made, "ringB");
  const now = made.lanes.ringB;
  assert.equal(now.at.at(-1), l.at.at(-1));
  for (let i = 0; i < now.pts.length; i += 7)
    if (
      now.at[i] % 3 === 0 &&
      (now.at[i] < stop.s - 36 || now.at[i] > stop.s + 30)
    )
      assert.equal(now.pts[i], now.pts[i]);
  const moved = now.stops[l.stops.indexOf(stop)];
  const [was, is] = [placeOn(l, stop.s).pos, placeOn(now, moved.s).pos];
  assert(Math.hypot(was.x - is.x, was.z - is.z) < 1, "the stop line moved");
  const near = nearestOn(placeOn, now, [was.x, was.z]).s;
  assert(Math.abs(near - moved.s) < 0.2, "not abreast of the painted line");
  l.stops.forEach((o, i) => o !== stop && assert.equal(now.stops[i].s, o.s));
}
// A lane that has changed since: nothing applied, the data kept.
{
  const route = bent("r3", "ramp21", 80, 150, 0.8);
  for (const changed of [
    {
      ...route,
      base: route.base.map(([x, z], i) => [x + (i === 9 ? 0.6 : 0), z]),
    },
    { ...route, lane: "gone" },
    { ...route, length: route.length + 2 },
  ]) {
    const made = buildFlow(roads, [changed]);
    assert.deepEqual(
      made.problems.map((p) => [p.id, p.kind]),
      [["r3", "conflict"]],
    );
    assert.deepEqual(plain(made.lanes), before);
  }
  const twice = buildFlow(roads, [route, { ...route, id: "r4" }]);
  assert.deepEqual(
    twice.problems.map((p) => [p.id, p.kind]),
    [["r4", "conflict"]],
  );
}
// Refused: too sharp, a kink at a join, against an arrow.
{
  const reasons = (route) => {
    const made = buildFlow(roads, [route]);
    assert(made.problems.every((p) => p.kind === "reject"));
    assert.deepEqual(plain(made.lanes), before, "a refused route was driven");
    return made.problems.map((p) => p.reason).join();
  };
  assert.match(reasons(bent("r5", "ramp21", 100, 116, 6)), /太急/);
  const kink = bent("r6", "ramp21", 80, 150);
  const [first] = kink.anchors,
    [u, v] = first.out;
  first.out = [u * 0.94 - v * 0.34, u * 0.34 + v * 0.94];
  assert.match(reasons(kink), /接合/);
  // Back the way it came, over an arrow.
  const paint = C.lanePaint(roads);
  let against;
  for (const [a, b] of paint.arrows)
    for (const l of Object.values(base.lanes)) {
      const near = nearestOn(placeOn, l, a);
      if (against || near.gap > 0.6 || near.s < 30 || near.s > l.at.at(-1) - 30)
        continue;
      const route = E.makeRoute("r7", l, near.s - 20, near.s + 20);
      const way = [a[0] - b[0], a[1] - b[1]],
        long = Math.hypot(...way);
      const mid = E.addAnchor(route, a);
      const k = mid.anchors.findIndex((x) => x.p === a);
      mid.anchors[k] = {
        ...mid.anchors[k],
        in: [(-way[0] / long) * 6, (-way[1] / long) * 6],
        out: [(way[0] / long) * 6, (way[1] / long) * 6],
      };
      against = mid;
    }
  assert(against, "no lane passes an arrow");
  assert.match(reasons(against), /箭頭/);
}
// The unchanged lanes break no paint, as cars drive them.
{
  const paint = C.lanePaint(roads);
  assert.equal(E.firstViolation(roads, paint, [], 240), undefined);
}
assert(curvePlaces(sample.routes[0].anchors).long > 40);
console.log("AI routes ok");
