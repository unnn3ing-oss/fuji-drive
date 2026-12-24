// What the car rides on must match the road that is drawn, in every lane of
// every road, and the junction turns must be drivable with the real physics.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import R from "@dimforge/rapier3d-compat";
import {
  CatmullRomCurve3,
  Quaternion,
  Euler,
  Triangle,
  Vector3,
} from "three/webgpu";
// The sources import each other without extensions, as the bundler allows.
registerHooks({
  resolve: (name, context, next) =>
    next(/^\.{1,2}\/[a-z]+$/.test(name) ? name + ".ts" : name, context),
});
const { lift, roadNetwork, roadColliders, deckCollider, cornerSlab } =
  await import("../src/elevation.ts");
const { makePath, raiseDeck, half, flat, inPolygon } =
  await import("../src/network.ts");
const { junctionSurfaces, southHeight, roadHeight } =
  await import("../src/junction.ts");
const { NORTH, northAt, northShift } = await import("../src/rules.ts");
const { roadPavement } = await import("../src/roadside.ts");
const { surveyed } = await import("../src/survey.ts");
const { trafficModel } = await import("../src/traffic.ts");
const { chassis, dynamics } = await import("../src/dynamics.ts");
const { SPECS, extent } = await import("../src/vehicles.ts");

const read = (name) => JSON.parse(readFileSync("public/" + name));
const map = read("world.json"),
  profile = read("profile.json");
const { ring, links, centers } = roadNetwork(
  map,
  profile,
  read("ring-survey.json").stretches,
);
const span = new CatmullRomCurve3(
  map.bridge.map(([x, z]) => new Vector3(x, 0, z)),
);
const bridge = makePath(
  "bridge",
  span.getSpacedPoints(Math.ceil(span.getLength() / 3)),
);
lift(bridge.pts, profile.paths.bridge);
raiseDeck(bridge.pts, map.abutments, true);
const paths = [ring, bridge, ...links];
const [slip, stub, bypass] = links;
const { route137Layout } = await import("../src/route137.ts");
const slabs = [
  ...junctionSurfaces(
    centers[1],
    roadHeight(paths),
    southHeight(paths, centers[1]),
  ),
  // The second lane of Route 137 past the north junction.
  route137Layout(ring, centers[0]).slab(),
];

// The drawn road: triangles in 8 m cells.
const cells = new Map();
function drawn(geometry, lower = 0) {
  const p = geometry.attributes.position,
    index = geometry.index.array;
  for (let k = 0; k < index.length; k += 3) {
    const t = [0, 1, 2].map((c) => {
      const i = index[k + c];
      return [p.getX(i), p.getY(i) + lower, p.getZ(i)];
    });
    const xs = t.map((v) => v[0]),
      zs = t.map((v) => v[2]);
    for (let i = Math.floor(Math.min(...xs) / 8); i * 8 <= Math.max(...xs); i++)
      for (
        let j = Math.floor(Math.min(...zs) / 8);
        j * 8 <= Math.max(...zs);
        j++
      ) {
        const key = i * 100000 + j;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(t);
      }
  }
}
drawn(roadPavement(ring));
drawn(roadPavement(bridge));
for (const link of links) drawn(roadPavement(link), -0.003);
slabs.forEach((s) => drawn(s));
/** Height of the highest drawn road over a place, near the height `y`. */
function visible(x, z, y) {
  let top;
  for (const [a, b, c] of cells.get(
    Math.floor(x / 8) * 100000 + Math.floor(z / 8),
  ) ?? []) {
    const d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
    if (!d) continue;
    const u = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / d,
      w = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / d,
      s = 1 - u - w;
    if (u < -1e-6 || w < -1e-6 || s < -1e-6) continue;
    const h = u * a[1] + w * b[1] + s * c[1];
    if (Math.abs(h - y) < 2 && !(top > h)) top = h;
  }
  return top;
}

await R.init();
const colliders = [
  roadColliders(
    [ring, ...links],
    centers,
    [...slabs, cornerSlab(bridge.pts, ring.pts)],
    [bridge],
  ),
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

const flow = trafficModel(
  ring,
  [],
  0,
  {
    from: nearest(ring, bypass.pts[0]),
    to: nearest(ring, slip.pts.at(-1)),
    direction: 1,
    pts: bypass.pts,
  },
  {
    at: nearest(ring, centers[0]),
    bridge,
    stub,
    fork: nearest(ring, bypass.pts[0]),
    south: { x: map.nodes[1].x, z: map.nodes[1].z },
    join: nearest(ring, slip.pts.at(-1)),
    slip,
  },
);
function nearest(path, p) {
  return path.pts.reduce(
    (b, q, i) => (flat(q, p) < flat(path.pts[b], p) ? i : b),
    0,
  );
}

// AI pose follows the same transverse slope as the physical wheel tracks.
for (const id of ["ringF", "ringB", "throughF", "inF", "north", "south"]) {
  const l = flow.lanes[id];
  assert.equal(l.rolls.length, l.pts.length);
  l.rolls.forEach((r, i) => {
    // Measured crossfall may be steeper than the estimate's 4 per cent; there
    // the car leans as the road beneath it does.
    const k = nearest(ring, l.pts[i]),
      row = flat(ring.pts[k], l.pts[i]) < 4 && ring.survey.rows[k];
    let most = 0.041;
    if (row?.k) {
      const { leftSlope, rightSlope } = surveyed(row.stretch, row.s);
      const steepest = Math.max(Math.abs(leftSlope), Math.abs(rightSlope));
      most = Math.max(most, Math.atan(steepest / 100) + 0.005);
    }
    assert.ok(Number.isFinite(r) && Math.abs(r) <= most, `${id} ${i}: ${r}`);
  });
  assert.ok(
    l.rolls.some((r) => Math.abs(r) > 0.01),
    id + " never leans",
  );
}
for (const car of flow.cars) assert.ok(Number.isFinite(car.roll));

// Rays along every lane.
const bad = [];
let rays = 0;
function probe(name, x, z, y) {
  const top = visible(x, z, y);
  // The very end of the stub has nothing beyond it.
  if (top === undefined || flat({ x, z }, stub.pts.at(-1)) < 3) return;
  rays++;
  const cast = (nudge) =>
    world.castRay(
      new R.Ray(
        { x: x + nudge, y: top + 1.5, z: z + nudge * 1.3 },
        { x: 0, y: -1, z: 0 },
      ),
      6,
      true,
    );
  // A ray along a shared edge can slip between two triangles.
  const hit = cast(0) ?? cast(0.003);
  const off = hit ? 1.5 - hit.timeOfImpact : -9;
  if (Math.abs(off) > 0.13) bad.push([name, +x.toFixed(1), +z.toFixed(1), off]);
}
function along(name, pts, closed, offsets) {
  for (let i = 0; i < pts.length - (closed ? 0 : 1); i++) {
    const a = pts[i],
      b = pts[(i + 1) % pts.length],
      length = flat(a, b);
    if (!length) continue;
    const sx = (b.z - a.z) / length,
      sz = -(b.x - a.x) / length;
    for (let d = 0; d < length; d += 1) {
      const t = d / length;
      for (const w of offsets)
        probe(
          name,
          a.x + (b.x - a.x) * t + sx * w,
          a.z + (b.z - a.z) * t + sz * w,
          a.y + (b.y - a.y) * t,
        );
    }
  }
}
for (const path of paths) {
  const edge = half(path) - 0.4;
  along(path.id, path.pts, path.closed, [-edge, -1.6, -0.8, 0, 0.8, 1.6, edge]);
}
for (const [id, l] of Object.entries(flow.lanes))
  along("lane " + id, l.pts, false, [-0.75, 0, 0.75]);
// Something to drive on all across the corner beside the north approach.
const gaps = [];
for (let d = 24; d <= 94; d += 2)
  for (let w = 3 + northShift(d); w <= 11.5; w += 0.5) {
    const [x, z] = northAt(d, w);
    const hit = world.castRay(
      new R.Ray({ x, y: 30, z }, { x: 0, y: -1, z: 0 }),
      60,
      true,
    );
    if (!hit) gaps.push([d, +w.toFixed(1), Math.round(x), Math.round(z)]);
  }
assert.deepEqual(gaps, [], "no ground beside the north approach");
// And no lip where the corner's ramp stops.
const under = (d, w) => {
  const [x, z] = northAt(d, w);
  const hit = world.castRay(
    new R.Ray({ x, y: 30, z }, { x: 0, y: -1, z: 0 }),
    60,
    true,
  );
  return hit ? 30 - hit.timeOfImpact : undefined;
};
for (let w = 4; w <= 8; w += 0.25) {
  const lip = Math.abs(under(95.8, w) - under(96.2, w));
  assert(
    lip < 0.06,
    `a lip of ${lip.toFixed(2)} m at w ${w} where the ramp ends`,
  );
}
// And the whole of each junction surface.
for (const [k, slab] of slabs.entries()) {
  const p = slab.attributes.position,
    index = slab.index.array;
  for (let i = 0; i < index.length; i += 3) {
    const t = [0, 1, 2].map((c) =>
      new Vector3().fromBufferAttribute(p, index[i + c]),
    );
    // Slivers along the outline have no inside to aim at.
    if (new Triangle(...t).getArea() < 0.05) continue;
    const m = t[0].clone().add(t[1]).add(t[2]).divideScalar(3);
    probe("junction " + k, m.x, m.z, m.y);
  }
}
const worst = [...bad].sort((a, b) => Math.abs(b[3]) - Math.abs(a[3]));
const by = {};
for (const [name] of bad) by[name] = (by[name] ?? 0) + 1;

// No holes in the paving: every patch of ground shut in by road at either
// bridge junction is one of the raised islands.
const holes = [];
for (const [x0, z0, x1, z1, y] of [
  [1570, 460, 1700, 620, centers[0].y],
  [990, 1180, 1130, 1350, centers[1].y],
]) {
  const S = 0.25,
    W = Math.round((x1 - x0) / S),
    H = Math.round((z1 - z0) / S);
  const open = new Uint8Array(W * H);
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const x = x0 + (i + 0.5) * S,
        z = z0 + (j + 0.5) * S;
      open[j * W + i] =
        visible(x, z, y) === undefined &&
        !NORTH.islands.some((o) => inPolygon(x, z, o));
    }
  for (let start = 0; start < W * H; start++) {
    if (!open[start]) continue;
    const stack = [start];
    let size = 0,
      border = false;
    open[start] = 0;
    while (stack.length) {
      const k = stack.pop(),
        i = k % W,
        j = (k - i) / W;
      size++;
      if (!i || !j || i === W - 1 || j === H - 1) border = true;
      for (const n of [
        i > 0 ? k - 1 : -1,
        i < W - 1 ? k + 1 : -1,
        j > 0 ? k - W : -1,
        j < H - 1 ? k + W : -1,
      ])
        if (n >= 0 && open[n]) {
          open[n] = 0;
          stack.push(n);
        }
    }
    // A single sample on a seam is not a hole.
    if (!border && size > 1)
      holes.push([
        +(x0 + (start % W) * S).toFixed(1),
        +(z0 + Math.floor(start / W) * S).toFixed(1),
        size * S * S,
      ]);
  }
}

// Drive the junction turns, both lanes of the bridge and the ring past it.
const DT = 1 / 60;
function route(...parts) {
  const out = [];
  for (const part of parts)
    for (const p of part)
      if (!out.length || out.at(-1).distanceTo(p) > 0.5) out.push(p);
  return out;
}
const L = flow.lanes;
// The stretch of a lane running into or out of the junction.
const into = (lane, points) => lane.pts.slice(-points);
const from = (lane, points) => lane.pts.slice(0, points);
const N = centers[0];
const routes = {
  "ring south onto bridge": route(
    into(L.inF, 30),
    L.onF.pts,
    from(L.south, 60),
  ),
  "ring north leg onto bridge": route(
    into(L.ringB, 30),
    L.onB.pts,
    from(L.south, 60),
  ),
  "bridge to slip": route(
    into(L.north, 30),
    L.northR.pts,
    L.offF.pts,
    L.slipF.pts,
    L.bendF.pts,
    from(L.ringF, 40),
  ),
  "bridge to ring north": route(
    into(L.north, 30),
    L.northS.pts,
    L.offB.pts,
    from(L.ringB, 30),
  ),
  "ring northbound past the junction": route(
    into(L.ringB, 30),
    L.throughB.pts,
    from(L.ringB, 30),
  ),
  "ring southbound bypass": route(into(L.throughF, 40), from(L.ringF, 40)),
  // Where Route 137 parts into two lanes south-west, at the survey's end.
  "ring south to the bridge lane": route(into(L.ringF, 30), from(L.inF, 45)),
  "ring south to the bypass lane": route(
    into(L.ringF, 30),
    from(L.throughF, 45),
  ),
  // Through the surveyed stretches in both lanes, joins included.
  ...Object.fromEntries(
    ring.survey.runs.flatMap(({ stretch, from: a, to: b }) =>
      ["ringF", "ringB"].map((name) => {
        const near = (p) =>
          ring.pts.slice(a - 8, b + 9).some((q) => flat(p, q) < 5);
        const pts = L[name].pts.filter(near);
        assert(pts.length > 100, name + " through " + stretch.id);
        return [`${name} through ${stretch.id}`, pts];
      }),
    ),
  ),
};
function drive(pts, speed) {
  const id = "hatch",
    spec = SPECS[id],
    { front, rear } = extent(id);
  const world = ground();
  const heading = (k) =>
    pts[Math.min(k + 2, pts.length - 1)]
      .clone()
      .sub(pts[Math.min(k, pts.length - 3)]);
  const d = heading(0);
  const q = new Quaternion().setFromEuler(
    new Euler(
      Math.atan2(d.y, Math.hypot(d.x, d.z)),
      Math.atan2(-d.x, -d.z),
      0,
      "YXZ",
    ),
  );
  const body = world.createRigidBody(
    R.RigidBodyDesc.dynamic()
      .setCanSleep(false)
      .setTranslation(pts[0].x, pts[0].y + 0.65, pts[0].z)
      .setRotation(q),
  );
  const centre = (front + rear) / 2;
  world.createCollider(
    chassis(
      R.ColliderDesc.cuboid(
        spec.width / 2,
        0.32,
        spec.length / 2,
      ).setTranslation(0, 0, centre),
      id,
      spec,
      centre,
    ),
    body,
  );
  const v = world.createVehicleController(body);
  v.indexUpAxis = 1;
  v.setIndexForwardAxis = 2;
  // Same wheels as src/car.ts.
  for (let i = 0; i < 4; i++) {
    v.addWheel(
      {
        x: ((i % 2 ? 1 : -1) * spec.track) / 2,
        y: 0,
        z: ((i < 2 ? -1 : 1) * spec.wheelbase) / 2,
      },
      { x: 0, y: -1, z: 0 },
      { x: -1, y: 0, z: 0 },
      0.35,
      spec.wheelRadius,
    );
    v.setWheelSuspensionStiffness(i, 38);
    v.setWheelSuspensionCompression(i, 4);
    v.setWheelSuspensionRelaxation(i, 5);
  }
  const control = dynamics(body, v, id, spec);
  let i = 0,
    still = 0,
    wander = 0,
    low = 0,
    impact = 0,
    last = 0;
  // Three minutes, or longer where the road takes longer.
  const metres = pts.slice(1).reduce((sum, p, k) => sum + flat(p, pts[k]), 0),
    limit = 60 * Math.max(180, (1.5 * metres) / speed);
  for (let step = 0; step < limit; step++) {
    const pos = new Vector3().copy(body.translation());
    while (
      i < pts.length - 1 &&
      flat(pts[i + 1], pos) <= flat(pts[i], pos) + 0.3
    )
      i++;
    if (i >= pts.length - 3) return { done: true, wander, low, impact };
    let k = i,
      ahead = 0;
    const look = Math.max(5, last * 0.8);
    while (k < pts.length - 1 && ahead < look) ahead += flat(pts[k], pts[++k]);
    const local = pts[k]
      .clone()
      .sub(pos)
      .applyQuaternion(new Quaternion().copy(body.rotation()).invert());
    const want = Math.atan(
      (2 * spec.wheelbase * Math.sin(Math.atan2(-local.x, -local.z))) /
        Math.hypot(local.x, local.z),
    );
    const vel = Math.hypot(body.linvel().x, body.linvel().z);
    // Slow for the bends ahead, as a driver would.
    const bend = [3, 6, 9].reduce((most, far) => {
      const m = Math.min(i + far, pts.length - 3);
      return Math.max(most, heading(i).setY(0).angleTo(heading(m).setY(0)));
    }, 0);
    const target = Math.min(speed, bend > 0.5 ? 3.5 : bend > 0.2 ? 6 : speed);
    control.control({
      turn: Math.max(-1, Math.min(1, want * 3)),
      analog: true,
      throttle: vel < target ? 0.6 : 0,
      brake: vel > target + 1.5 ? 0.5 : 0,
      handbrake: false,
      gear: "D",
    });
    v.updateVehicle(DT, R.QueryFilterFlags.ONLY_FIXED);
    control.resist();
    world.step();
    const now = Math.hypot(body.linvel().x, body.linvel().z);
    impact = Math.max(impact, last - now);
    last = now;
    wander = Math.max(wander, flat(pts[i], pos) - 1.5);
    low = Math.max(low, Math.abs(pos.y - pts[i].y - 0.6));
    still = step > 180 && now < 0.3 ? still + 1 : 0;
    if (still > 180)
      return { done: false, stuck: [+pos.x.toFixed(1), +pos.z.toFixed(1)] };
  }
  return { done: false };
}
const drives = [];
for (const [name, pts] of Object.entries(routes))
  for (const speed of [3, 8, 12])
    drives.push({ name, speed, ...drive(pts, speed) });

console.log({ rays, mismatched: bad.length, by, worst: worst.slice(0, 8) });
console.table(drives);
assert.equal(bad.length, 0, "collision differs from the drawn road");
assert.deepEqual(holes, [], "holes in the paving at a junction");
for (const d of drives) {
  assert(d.done, `${d.name} at ${d.speed} m/s: stuck at ${d.stuck}`);
  assert(d.impact < 0.6, `${d.name} at ${d.speed} m/s: jolt ${d.impact}`);
  assert(d.wander < 2, `${d.name} at ${d.speed} m/s: off line ${d.wander}`);
  assert(d.low < 0.5, `${d.name} at ${d.speed} m/s: height ${d.low}`);
}
console.log("collision ok");
