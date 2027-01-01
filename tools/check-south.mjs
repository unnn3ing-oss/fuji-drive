// The south end of the bridge against the road scan: heights, grades and how
// the car rides over it.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import R from "@dimforge/rapier3d-compat";
import { CatmullRomCurve3, Vector3 } from "three/webgpu";
// The sources import each other without extensions, as the bundler allows.
registerHooks({
  resolve: (name, context, next) =>
    next(/^\.{1,2}\/[a-z0-9/]+$/.test(name) ? name + ".ts" : name, context),
});
const { lift, roadNetwork, roadColliders, deckCollider, toY } =
  await import("../src/elevation.ts");
const { makePath, raiseDeck, flat, roadPoint, laneAtPoint } =
  await import("../src/network.ts");
const { junctionSurfaces, southHeight, roadHeight } =
  await import("../src/junction.ts");
const { route137Layout } = await import("../src/route137.ts");
const { driver } = await import("./drive.mjs");

const read = (name) => JSON.parse(readFileSync(name));
const map = read("public/world.json"),
  profile = read("public/profile.json"),
  scan = read("tools/survey-traces/south-heights.json");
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
const paths = [ring, bridge, ...links],
  stub = links[1],
  south = centers[1];
const problems = [];

await R.init();
const slabs = [
  ...junctionSurfaces(south, roadHeight(paths), southHeight(paths, south)),
  route137Layout(ring, centers[0]).slab(),
];
const colliders = [
  roadColliders([ring, ...links], centers, slabs, [bridge]),
  deckCollider(bridge),
];
function ground() {
  const world = new R.World({ x: 0, y: -9.81, z: 0 });
  for (const { vertices, triangles } of colliders)
    world.createCollider(R.ColliderDesc.trimesh(vertices, triangles));
  return world;
}
const world = ground();
world.step();
/** Height of what the car rides on. */
function ridden(x, z) {
  // A ray along a shared edge can slip between two triangles.
  for (const nudge of [0, 0.003]) {
    const hit = world.castRay(
      new R.Ray({ x: x + nudge, y: 40, z: z + nudge }, { x: 0, y: -1, z: 0 }),
      60,
      true,
    );
    if (hit) return 40 - hit.timeOfImpact;
  }
}

// Every road lies where the scan has it. The first part of the bridge's list,
// beside the north junction, is only recorded: the ring runs alongside there.
const NORTH_PART = 45; // metres of it, up to where the measured heights rule
for (const [id, places] of Object.entries(scan.paths)) {
  let off = 0,
    aside = 0,
    count = 0,
    where;
  const start = new Vector3(places[0].at[0], 0, places[0].at[1]);
  for (const { at, left, w = 0, cm } of places) {
    if (id === "bridge" && flat(start, { x: at[0], z: at[1] }) < NORTH_PART)
      continue;
    cm.forEach((reading, k) => {
      const across = scan.offsets[k];
      if (reading === null || Math.abs(across - w) > 1.6) return;
      const y = ridden(at[0] + left[0] * across, at[1] + left[1] * across);
      // Nothing lies beyond the last row of the stub.
      if (y === undefined && flat({ x: at[0], z: at[1] }, stub.pts.at(-1)) < 1)
        return;
      // A hole is a failure of its own; NaN would let a later reading hide it.
      if (y === undefined) return problems.push(`${id} no road at ${at}`);
      const error = Math.abs(y - toY(scan.base + reading / 100));
      if (across !== w) return (aside = Math.max(aside, error));
      count++;
      if (error > off) [off, where] = [error, at];
    });
  }
  console.log(id, { places: count, off, aside, where });
  if (!(off < 0.1)) problems.push(`${id} ${off.toFixed(2)} m off at ${where}`);
  if (!(aside < 0.1)) problems.push(`${id} ${aside.toFixed(2)} m off beside`);
}

// The junction's paving carries its paint, laid 0.045 m over the height asked
// at each place, and hides the ring's gravel, 0.04 m under the ring's level.
{
  const height = southHeight(paths, south),
    paving = slabs[1],
    p = paving.attributes.position,
    index = paving.index.array;
  let buried = -Infinity;
  for (let k = 0; k < index.length; k += 3) {
    const corners = [0, 1, 2].map((c) =>
      new Vector3().fromBufferAttribute(p, index[k + c]),
    );
    for (const mix of [
      [1 / 3, 1 / 3, 1 / 3],
      [0.5, 0.5, 0],
      [0, 0.5, 0.5],
      [0.5, 0, 0.5],
    ]) {
      const m = new Vector3();
      mix.forEach((f, c) => m.addScaledVector(corners[c], f));
      buried = Math.max(buried, m.y - height(m.x, m.z));
    }
  }
  if (buried > 0.04)
    problems.push(
      `paint buried ${(buried - 0.045).toFixed(3)} m in the paving`,
    );
  const alone = new R.World({ x: 0, y: 0, z: 0 });
  alone.createCollider(
    R.ColliderDesc.trimesh(
      new Float32Array(p.array),
      new Uint32Array(paving.index.array),
    ),
  );
  alone.step();
  let gravel = -Infinity;
  ring.pts.forEach((q, i) => {
    if (flat(q, south) > 60) return;
    for (const w of [-5.5, -4.6, 4.6, 5.5]) {
      const g = roadPoint(ring, i, w);
      const hit = alone.castRay(
        new R.Ray({ x: g.x, y: 40, z: g.z }, { x: 0, y: -1, z: 0 }),
        60,
        true,
      );
      if (hit) gravel = Math.max(gravel, g.y - 0.04 - 40 + hit.timeOfImpact);
    }
  });
  if (gravel > 0)
    problems.push(`gravel ${gravel.toFixed(3)} m over the paving`);
  console.log("paving", { buried, gravel });
}

// No sudden change of grade between one 3 m piece of road and the next.
for (const [path, near] of [
  [ring, 160],
  [bridge, Infinity],
  [stub, 160],
]) {
  const { pts } = path;
  let most = 0,
    where = 0;
  const grade = (i) => (pts[i + 1].y - pts[i].y) / flat(pts[i], pts[i + 1]);
  for (let i = 1; i < pts.length - 1; i++) {
    if (flat(pts[i], south) > near) continue;
    const turn = Math.abs(grade(i) - grade(i - 1));
    if (turn > most) [most, where] = [turn, i];
  }
  const { x, z } = pts[where];
  console.log(
    path.id,
    "sharpest change of grade",
    most,
    [x, z].map(Math.round),
  );
  if (most > 0.018)
    problems.push(`${path.id} grade breaks by ${most.toFixed(3)} at ${where}`);
}

// And the car does not bounce on it.
const drive = driver(ground);
const lane = (path, way) => {
  const pts = path.pts.map((_, i) =>
    roadPoint(path, i, laneAtPoint(path, i, way) ?? 0),
  );
  return way > 0 ? pts : pts.reverse();
};
const near = (pts, reach) => pts.filter((p) => flat(p, south) < reach);
const routes = {
  "ring clockwise": near(lane(ring, 1), 170),
  "ring anticlockwise": near(lane(ring, -1), 170),
  "off the bridge": near(lane(bridge, 1), 420),
  "onto the bridge": near(lane(bridge, -1), 420),
};
const rides = [];
for (const [name, pts] of Object.entries(routes))
  for (const speed of [8, 14]) {
    const rises = [],
      places = [];
    const { done, stuck } = drive(pts, speed, ({ at, rise }) => {
      rises.push(rise);
      places.push(at);
    });
    // Vertical acceleration averaged over a tenth of a second, once settled.
    let peak = 0,
      sum = 0,
      count = 0,
      where;
    for (let i = 120; i + 6 < rises.length; i++) {
      const a = (rises[i + 6] - rises[i]) * 10;
      sum += a * a;
      count++;
      if (Math.abs(a) > peak) [peak, where] = [Math.abs(a), places[i]];
    }
    rides.push({
      name,
      speed,
      done,
      peak: +peak.toFixed(2),
      rms: +Math.sqrt(sum / count).toFixed(3),
      at: where && [where.x, where.z].map(Math.round).join(),
    });
    if (!done) problems.push(`${name} at ${speed} m/s: stuck at ${stuck}`);
    if (peak > 1.5)
      problems.push(`${name} at ${speed} m/s: ${peak.toFixed(1)} m/s2`);
  }
console.table(rides);
assert.deepEqual(problems, [], "the south end of the bridge");
console.log("south end ok");
