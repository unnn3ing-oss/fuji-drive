import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import {
  BoxGeometry,
  CatmullRomCurve3,
  Group,
  Mesh,
  Vector3,
} from "three/webgpu";
import { registerHooks } from "node:module";
// The sources import each other without extensions, as the bundler allows.
registerHooks({
  resolve: (name, context, next) =>
    next(/^\.{1,2}\/[a-z0-9/]+$/.test(name) ? name + ".ts" : name, context),
});
const {
  makePath,
  crossSectionAt,
  laneAtOffset,
  laneAtPoint,
  laneDividerAt,
  roadPoint,
  northDistance,
  raiseDeck,
  nearestRoad,
  tolerance,
  deckAt,
  railSegments,
  girderDepth,
  signalSite,
  roadway,
  signalApproaches,
  offLine,
  inPolygon,
  clearOfRoads,
  STOP_LINE,
  flat,
  LAKE,
} = await import("../src/network.ts");
const { lift } = await import("../src/elevation.ts");
const { trafficModel, sampleLane } = await import("../src/traffic.ts");
const { SIGNALS, CROSSINGS, NORTH, NORTH_STOPS, SOUTH, setback } =
  await import("../src/rules.ts");

const world = JSON.parse(readFileSync("public/world.json", "utf8"));
const V = ([x, z]) => new Vector3(x, 0, z);
const sample = (coords, closed, spacing = 3) => {
  const curve = new CatmullRomCurve3(coords.map(V), closed);
  curve.arcLengthDivisions = 16000;
  const n = closed
    ? Math.round(curve.getLength() / spacing)
    : Math.ceil(curve.getLength() / spacing);
  const pts = curve.getSpacedPoints(n);
  if (closed) pts.pop();
  return { pts, length: curve.getLength() };
};
const near = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.2;

// Network data
const [north, south, slipEnd] = world.nodes;
assert(near(world.bridge[0], [north.x, north.z]));
assert(near(world.bridge.at(-1), [south.x, south.z]));
assert(
  world.road.some((p) => near(p, [north.x, north.z])),
  "ring meets signal",
);
const ringData = sample(world.road, true),
  bridgeData = sample(world.bridge, false);
assert(bridgeData.length > 920 && bridgeData.length < 960);
const radius = (p, i) => {
  const a = p[i]
      .clone()
      .sub(p[i - 1])
      .setY(0),
    b = p[i + 1].clone().sub(p[i]).setY(0);
  return 3 / Math.max(a.angleTo(b), 1e-6);
};
for (let i = 1; i < bridgeData.pts.length - 1; i++)
  assert(radius(bridgeData.pts, i) >= 8, "bridge turn at " + i);

// Junction surfaces are far from most of what asks about them. A place outside
// an outline's bounds is turned down without reading the outline, and the
// answer is the one the outline itself gives, up to and on its edges.
{
  let reads = 0;
  const counted = (outline) =>
    outline.map((p) => ({
      0: p[0],
      1: p[1],
      *[Symbol.iterator]() {
        reads++;
        yield* p;
      },
    }));
  const { junctionAreas } = await import("../src/junction.ts");
  const outlines = junctionAreas(south);
  const on = roadway([], outlines.map(counted));
  const plain = (x, z, margin) =>
    outlines.some(
      (o) =>
        inPolygon(x, z, o) ||
        (margin > 0 &&
          o.some(([a, b], i) => {
            const [c, d] = o[(i + 1) % o.length],
              u = c - a,
              v = d - b;
            const t = Math.min(
              1,
              Math.max(0, ((x - a) * u + (z - b) * v) / (u * u + v * v || 1)),
            );
            return Math.hypot(x - a - u * t, z - b - v * t) < margin;
          })),
    );
  reads = 0;
  assert.equal(on(north.x - 2000, north.z, 5), false);
  assert.equal(reads, 0, "a far place reads the outlines");
  let inside = 0,
    asked = 0;
  const same = (x, z, margin) => {
    const want = plain(x, z, margin);
    assert.equal(on(x, z, margin), want, `paving at ${x}, ${z}, ${margin}`);
    asked++;
    inside += +want;
  };
  for (const o of outlines) {
    const xs = o.map((p) => p[0]),
      zs = o.map((p) => p[1]);
    const [x0, x1, z0, z1] = [
      Math.min(...xs),
      Math.max(...xs),
      Math.min(...zs),
      Math.max(...zs),
    ];
    for (const margin of [-0.5, 0, 0.6, 4]) {
      for (let i = -4; i <= 44; i++)
        for (let j = -4; j <= 44; j++)
          same(x0 + ((x1 - x0) * i) / 40, z0 + ((z1 - z0) * j) / 40, margin);
      // Just inside and just outside the margin round every corner.
      for (const [x, z] of o)
        for (const d of [-1.001, -0.999, 0, 0.999, 1.001])
          for (const [u, v] of [
            [d, 0],
            [0, d],
          ])
            same(x + u * margin, z + v * margin, margin);
    }
  }
  assert(inside > 1000 && asked - inside > 1000);
}

// Junction furniture goes only when all of it is out of range, whichever way
// the view (or a mirror) faces, and a long lens keeps it in sight for longer.
{
  const { distant } = await import("../src/furniture.ts");
  const post = (x) => {
    const mesh = new Mesh(new BoxGeometry(0.2, 6, 0.2));
    mesh.position.set(x, 3, 0);
    return mesh;
  };
  const wide = new Group().add(post(0), post(300)),
    small = new Group().add(post(5000)),
    houses = new Group().add(post(0));
  houses.userData.reach = 2;
  const update = distant([wide, small, houses]);
  const seen = (x, range, fov) => {
    update(new Vector3(x, 1.3, 0), range, fov);
    return [wide.visible, small.visible];
  };
  // Larger things stay for twice as far.
  seen(1999, 1000);
  assert.equal(houses.visible, true);
  seen(2001, 1000);
  assert.equal(houses.visible, false);
  assert.deepEqual(seen(150, 1000), [true, false]);
  // Measured from the nearest post, not from the middle.
  assert.deepEqual(seen(1299, 1000), [true, false]);
  assert.deepEqual(seen(-999, 1000), [true, false]);
  assert.deepEqual(seen(1301, 1000), [false, false]);
  assert.deepEqual(seen(4500, 1000), [false, true]);
  assert.deepEqual(seen(1301, 1000, 84), [false, false]);
  // A 200 mm lens reaches some twelve times as far.
  assert.deepEqual(seen(5000 - 9000, 1000, 6), [true, true]);
  assert.deepEqual(seen(1301, 1000), [false, false]);
}

// Stops keep their distance to the road
const stops = [
  [-384, -321, 89.63],
  [684, -382, 0.5],
  [1836, 69, 114.65],
  [1650, 1770, 21.0],
  [537, 1027, 5.83],
  [-1870, 2020, 2.7],
];
for (const [x, z, d] of stops) {
  const now = Math.min(...ringData.pts.map((p) => flat(p, V([x, z]))));
  assert(Math.abs(now - d) < 1, `stop ${x},${z}: ${now}`);
}

// Deck heights: the abutments and the crest as the road scan has them
// (tools/survey-traces/south-heights.json); check-south.mjs has every point.
const ABUTMENTS = [837.74, 840.85],
  CREST = 845.86;
const profile = JSON.parse(readFileSync("public/profile.json", "utf8"));
const bridge = makePath("bridge", bridgeData.pts);
lift(bridge.pts, profile.paths.bridge);
const { s, at } = raiseDeck(bridge.pts, world.abutments);
const top = (h) => h - LAKE - 0.36 + 0.012;
for (const [p, h] of [
  [bridge.pts[0], profile.paths.bridge[0]],
  [bridge.pts.at(-1), profile.south],
])
  assert(Math.abs(p.y - top(h)) < 0.006);
world.abutments.forEach((a, k) => {
  const i = s.indexOf(at[k]);
  assert(Math.abs(bridge.pts[i].y - top(ABUTMENTS[k])) < 0.1);
});
for (let i = 1; i < bridge.pts.length; i++)
  assert(
    Math.abs(bridge.pts[i].y - bridge.pts[i - 1].y) /
      flat(bridge.pts[i], bridge.pts[i - 1]) <
      0.075,
    "grade at " + i,
  );
const mid = bridge.pts[Math.floor(bridge.pts.length / 2)];
assert(deckAt(mid, bridge) > 6.5);
assert.equal(deckAt(V([0, 0]), bridge), undefined);

// Arched girder: deep over the piers, shallow between them and at the ends
const supports = [0, 1, 2, 3, 4, 5].map(
  (k) => at[0] + ((at[1] - at[0]) * k) / 5,
);
for (let k = 1; k <= 4; k++) assert(girderDepth(supports[k], supports) > 3.5);
for (let k = 0; k < 5; k++)
  assert(girderDepth((supports[k] + supports[k + 1]) / 2, supports) < 1.6);
assert(
  girderDepth(at[0], supports) < 1.8 && girderDepth(at[1], supports) < 1.8,
);
assert(mid.y > top((ABUTMENTS[0] + ABUTMENTS[1]) / 2) + 1, "deck crests");
const crest = Math.max(...bridge.pts.map((p) => p.y));
assert(Math.abs(crest - top(CREST)) < 0.1, "deck crest at " + crest);

// Reset tolerance
const ring = makePath("ring", ringData.pts, true);
const slip = makePath("slip", sample(world.edges[0].pts, false).pts);
const stub = makePath("stub", sample(world.edges[1].pts, false).pts);
const paths = [ring, bridge, slip, stub];
const junctions = world.nodes.map((n) => V([n.x, n.z]));
const off = (p) => nearestRoad(p, paths).distance > tolerance(p, junctions);
for (const path of paths)
  for (const [i, p] of path.pts.entries()) {
    const at = p.clone().setY(p.y + 0.65);
    assert(!off(at), `${path.id} ${i}`);
    assert(!off(at.addScaledVector(path.side[i], 5)), `shoulder ${path.id}`);
  }
for (let a = 0; a < 16; a++) {
  const p = junctions[0].clone();
  p.x += Math.cos((a * Math.PI) / 8) * 12;
  p.z += Math.sin((a * Math.PI) / 8) * 12;
  assert(!off(p.setY(0.65)), "junction corner " + a);
}
assert(off(V([0, 0])));

// Rails leave every other road open
for (const offset of [-5.6, 5.6])
  for (const [a, b] of railSegments(
    bridge,
    offset,
    [ring, slip, stub],
    junctions,
  ))
    for (const p of [a, b]) {
      assert(junctions.every((j) => flat(j, p) >= 16));
      if (p.y < 1)
        for (const o of [ring, slip, stub])
          assert(o.pts.every((q) => flat(q, p) >= 4));
    }

const closestTo = (path, p) =>
  path.pts.reduce((b, q, i) => (flat(q, p) < flat(path.pts[b], p) ? i : b), 0);

// Signals: stop line before the junction, head across it over the left lane
for (const from of [
  ring.pts[closestTo(ring, junctions[0]) - STOP_LINE / 3],
  ring.pts[closestTo(ring, junctions[0]) + STOP_LINE / 3],
  bridge.pts[STOP_LINE / 3],
]) {
  const site = signalSite(from, junctions[0], paths);
  const along = (p) => p.clone().sub(junctions[0]).setY(0).dot(site.dir);
  assert(along(site.stop) < -8, "stop line before the junction");
  assert(along(site.head) >= 3.9, "signal on the far side");
  assert(
    paths.some((path) => path.pts.some((p) => flat(p, site.head) < 4.5)),
    "lamp head over the road, not the verge",
  );
  assert(site.arm < 14, "pole found clear of the roads");
  assert(
    paths.every((path) => path.pts.every((p) => flat(p, site.pole) >= 4.3)),
  );
}

// Every signal as the game places it: the stop line square to its road, the
// pole never within 4.3 m of a centreline that carries a lane.
{
  const bypass = makePath("bypass", sample(world.edges[2].pts, false).pts);
  const roads = [ring, bridge, slip, stub, bypass];
  const nearestIndex = (p) =>
    ring.pts.reduce(
      (b, q, i) => (flat(q, p) < flat(ring.pts[b], p) ? i : b),
      0,
    );
  const index = ([x, z]) => nearestIndex(V([x, z]));
  const crossings = CROSSINGS.map(index).filter(
    (c, k, all) => all.findIndex((d) => Math.abs(d - c) < 3) === k,
  );
  const signals = SIGNALS.map(index).map((i) => ({
    index: i,
    setback: setback(i, crossings, ring.pts.length),
  }));
  const approaches = signalApproaches(
    ring,
    bridge,
    junctions[0],
    nearestIndex(junctions[0]),
    NORTH_STOPS,
    signals,
  );
  assert.equal(approaches.length, 3 + 2 * SIGNALS.length);
  for (const [k, a] of approaches.entries()) {
    const paved = roadway(roads, [NORTH.paving]);
    const site = signalSite(a.from, a.node, roads, a.heading, (x, z) =>
      paved(x, z, 0.6),
    );
    assert(!paved(site.pole.x, site.pole.z, 0.5), `pole ${k} on the junction`);
    for (const road of roads)
      assert(offLine(site.pole, road) >= 4.3, `pole ${k} on ${road.id}`);
    const near = roads.reduce((x, y) =>
      offLine(a.from, x) < offLine(a.from, y) ? x : y,
    );
    const i = near.pts.reduce(
      (b, q, j) => (flat(q, a.from) < flat(near.pts[b], a.from) ? j : b),
      0,
    );
    const along = near.pts[Math.min(i + 1, near.pts.length - 1)]
      .clone()
      .sub(near.pts[Math.max(i - 1, 0)])
      .setY(0)
      .normalize();
    assert(Math.abs(along.dot(site.dir)) > 0.999, "skewed stop line " + k);
  }
  // The north junction's stop lines stand at the mouths of its outline.
  for (const a of approaches.slice(0, 3)) {
    const back = a.from.clone().addScaledVector(a.heading, -1.5);
    assert(
      !inPolygon(back.x, back.z, NORTH.pad),
      "stop line inside " + a.from.x + " " + a.from.z,
    );
    const ahead = a.from.clone().addScaledVector(a.heading, 4);
    assert(inPolygon(ahead.x, ahead.z, NORTH.pad), "stop line far off");
  }
  // Islands keep off every lane.
  for (const [k, island] of NORTH.islands.entries())
    for (const road of [ring, bridge, bypass])
      for (const p of road.pts)
        assert(!inPolygon(p.x, p.z, island), `island ${k} on ${road.id}`);
}

assert(!clearOfRoads(bridge.pts[10], paths));
assert(clearOfRoads(V([0, 0]), paths));

// Southbound traffic uses the slip road and never jumps
const closest = (p) =>
  ring.pts.reduce((b, q, i) => (flat(q, p) < flat(ring.pts[b], p) ? i : b), 0);
const detour = {
  from: closest(junctions[0]),
  to: closest(junctions[2]),
  direction: 1,
  pts: slip.pts,
};
assert(detour.from < detour.to);
const middle = sampleLane(ring, (detour.from + detour.to) / 2, 1, detour).pos;
assert(Math.min(...slip.pts.map((q) => flat(q, middle))) < 1.6);
const flow = trafficModel(ring, [detour.from], 0, detour);
let red = 0;
for (let t = 0; t < 60 * 600; t++) {
  const before = flow.cars.map((c) => c.pos);
  const gaps = flow.cars.map(
    (c) =>
      ((detour.from - c.index) * c.direction + ring.pts.length) %
      ring.pts.length,
  );
  flow.advance(1 / 60, []);
  red = flow.phase() === "red" ? red + 1 : 0;
  flow.cars.forEach((c, i) => {
    assert(c.pos.distanceTo(before[i]) < 0.6, `car ${i} jumped at ${t}`);
    const crossed =
      gaps[i] < 1 &&
      ((detour.from - c.index) * c.direction + ring.pts.length) %
        ring.pts.length >
        ring.pts.length - 1;
    assert(!(crossed && red > 180), "ran the red at " + t);
  });
}
// Lane graph: cars turn onto the bridge and back, obey it, and never lock up.
const bypass = makePath("bypass", sample(world.edges[2].pts, false).pts);
const fork = closest(bypass.pts[0]),
  join = detour.to;
ring.northStation = ring.stations[detour.from];
const full = trafficModel(
  ring,
  [],
  0,
  { from: fork, to: join, direction: 1, pts: bypass.pts },
  {
    at: detour.from,
    bridge,
    stub,
    south: { x: world.nodes[1].x, z: world.nodes[1].z },
    fork,
    join,
    slip,
  },
);
// The road widens on the hill side only. Distances increase against traffic.
const sectionAtNorth = (d) => crossSectionAt(ring, ring.northStation - d);
for (const [d, width, count] of [
  [111, 3.7, 2],
  [112, 6.9, 3],
  [262, 6.9, 3],
  [277, 5.3, 2],
  [292, 3.7, 2],
]) {
  const row = sectionAtNorth(d);
  assert.ok(Math.abs(row.pavedLeftM - width) < 1e-8);
  assert.equal(row.pavedRightM, 3.7);
  assert.equal(row.lanes.length, count);
  assert.equal(laneAtOffset(row, -1.62).id, "backward");
  assert.equal(laneAtOffset(row, 1.64).id, "forward");
  assert.equal(
    laneAtOffset(row, 4.89)?.id,
    count === 3 ? "fujiyoshida" : undefined,
  );
  assert.equal(laneAtOffset(row, width - 0.1), undefined);
}
const { throughF, inF, ringF, ramp21 } = full.lanes;
// The ring lane gives way to the ramp by the museum, which leads to both.
assert.deepEqual(ringF.next, [ramp21]);
assert.ok(ramp21.pts[0].distanceTo(ringF.pts.at(-1)) < 1e-6);
for (const approach of [throughF, inF]) {
  assert.ok(approach.pts[0].distanceTo(ramp21.pts.at(-1)) < 1e-6);
}
const offSegment = (p, [a, b], [c, d]) => {
  const u = c - a,
    v = d - b;
  const t = Math.min(
    1,
    Math.max(0, ((p.x - a) * u + (p.z - b) * v) / (u * u + v * v)),
  );
  return Math.hypot(p.x - a - u * t, p.z - b - v * t);
};
let divided = 0;
for (let k = 1; k < inF.pts.length; k++) {
  const i = (inF.ring.start + k) % ring.pts.length;
  const d = northDistance(ring, ring.stations[i]);
  if (d < 126) break;
  for (const approach of [throughF, inF]) {
    const point = approach.pts[k];
    assert.ok(
      point.distanceTo(approach.pts[k - 1]) < 3.6,
      "abrupt change of lane",
    );
    const w = point.clone().sub(ring.pts[i]).dot(ring.side[i]);
    assert.ok(w + 0.95 < sectionAtNorth(d).pavedLeftM);
  }
  if (d > 262) continue;
  divided++;
  assert.ok(Math.abs(laneDividerAt(ring, i)) < 1e-8);
  assert.ok(Math.abs(laneAtPoint(ring, i, -1) + 1.62) < 1e-8);
  for (const [approach, id] of [
    [throughF, "fujiyoshida"],
    [inF, "forward"],
  ]) {
    const point = approach.pts[k];
    assert.equal(nearestRoad(point, [...paths, bypass]).lane.id, id);
    // Up to d 147 the scan shows the lanes themselves, and they lie up to 1 m
    // off the estimated section; the cars keep to the painted ones.
    const traced = NORTH.lanes[id === "forward" ? "toBridge" : "bypass"];
    assert.ok(
      point.distanceTo(roadPoint(ring, i, laneAtPoint(ring, i, 1, id))) < 0.8 ||
        (d < 148 &&
          traced.some(
            (q, j) => j && offSegment(point, traced[j - 1], q) < 0.3,
          )),
    );
  }
}
assert.ok(divided >= 44, "both destinations use the entire marked stretch");
const turns = ["inF", "ringB"].flatMap((id) => full.lanes[id].next);
assert.equal(turns.filter((m) => m.yieldTo).length, 1, "one yielding turn");
assert(full.lanes.offF.yieldTo, "the right turn off the bridge gives way");
// The ring leg from the slip end to the junction is one way north.
{
  const leg = ring.pts.slice(detour.from + 3, detour.to - 2);
  for (const lane of Object.values(full.lanes))
    lane.pts.slice(1).forEach((p, i) => {
      const way = p.clone().sub(lane.pts[i]).setY(0).normalize();
      leg.forEach((q, k) => {
        if (k + 1 >= leg.length || flat(q, p) > 2.5) return;
        const south = leg[k + 1].clone().sub(q).setY(0).normalize();
        assert(way.dot(south) < 0.7, "wrong way on the ring leg: " + lane.id);
      });
    });
}
const seen = new Set(),
  still = full.cars.map(() => 0);
let held = 0;
for (let step = 0; step < 60 * 900; step++) {
  const before = full.cars.map((c) => [c.pos, c.lane, c.s]);
  full.advance(1 / 60, []);
  held = full.phase() === "red" ? held + 1 : 0;
  // No two cars in the north junction drive through one another.
  if (step % 6 === 0) {
    const near = full.cars.filter(
      (c) => flat(c.pos, ring.pts[detour.from]) < 30,
    );
    near.forEach((a, i) =>
      near.slice(i + 1).forEach((b) => {
        if (a.lane !== b.lane)
          assert(
            flat(a.pos, b.pos) > 1.4,
            `cars overlap: ${a.lane.id} and ${b.lane.id}`,
          );
      }),
    );
  }
  full.cars.forEach((c, i) => {
    const [pos, was, s] = before[i];
    seen.add(c.lane.id);
    if (was.id !== "south" || c.lane.id !== "north")
      assert(c.pos.distanceTo(pos) < 0.6, `car ${i} jumped on ${c.lane.id}`);
    still[i] = c.speed < 0.05 ? still[i] + 1 : 0;
    assert(still[i] < 60 * 90, `car ${i} stuck on ${c.lane.id} at ${c.s}`);
    if (held > 180 && /^north[SR]$/.test(was.id) && c.lane !== was)
      assert(was.at.at(-1) - s <= 1.5, "bridge car ran the red");
  });
}
for (const id of [
  ...["onF", "onB", "offF", "offB", "slipF", "throughF", "inF"],
  ...["northS", "northR", "ramp21"],
])
  assert(seen.has(id), "unused lane " + id);

console.log("network ok", {
  bridge: Math.round(bridgeData.length),
  deck: +mid.y.toFixed(2),
});
