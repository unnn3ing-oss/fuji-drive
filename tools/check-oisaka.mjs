// The 追坂 tunnel: driven through from the museum's side to the stop past the
// far end on one even floor, nothing of the land inside it, the hill over it,
// its lamps where the scan has them, and the stop shutting the road.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import RAPIER from "@dimforge/rapier3d-compat";
import { registerHooks } from "node:module";
import { Vector3 } from "three/webgpu";
registerHooks({
  resolve: (name, context, next) =>
    next(/^\.{1,2}\/[a-z0-9]+$/.test(name) ? name + ".ts" : name, context),
});
const { roadNetwork, roadColliders, groundModel } =
  await import("../src/elevation.ts");
const { groundGeometry, drawnHeight } = await import("../src/ground.ts");
const { interchange } = await import("../src/interchange.ts");
const { OISAKA, oisaka, place, local, road, boreLine } =
  await import("../src/oisaka.ts");
const { driver } = await import("./drive.mjs");

const read = (name) => JSON.parse(readFileSync("public/" + name));
const map = read("world.json"),
  profile = read("profile.json"),
  book = read("ring-survey.json");
const { ring, links, centers } = roadNetwork(map, profile, book.stretches);
const bytes = readFileSync("public/ground.bin");
const model = groundModel(
  profile.grid,
  new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2),
  [ring, ...links],
  undefined,
  centers,
  map.lake,
);
const parts = oisaka((p) => model.height(p.x, p.z)),
  museum = interchange();
const [start, end] = OISAKA.bore,
  far = OISAKA.far;
assert(Math.abs(end - start - 185) < 2, "length " + (end - start));
assert.equal(parts.fittings.length, 59, "lamps of the scan");

function over(list) {
  const land = [];
  for (const [p, index] of list)
    for (let i = 0; i < index.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => index[i + k] * 3);
      const area =
        (p[b] - p[a]) * (p[c + 2] - p[a + 2]) -
        (p[c] - p[a]) * (p[b + 2] - p[a + 2]);
      if (Math.abs(area) > 1e-6)
        for (const j of [a, b, c]) land.push(p[j], p[j + 1], p[j + 2]);
    }
  return drawnHeight([{ land }]);
}
const mesh = (g) => [g.getAttribute("position").array, [...g.index.array]];
const surface = roadColliders([ring, ...links], centers, [
  museum.paving,
  museum.verge,
  museum.walk,
  parts.floor.concrete,
  parts.floor.asphalt,
  ...parts.floor.walks,
  ...parts.floor.verges,
]);
const solid = over([[surface.vertices, [...surface.triangles]]]);

// One floor from the interchange's paving to the stop, in both lanes.
for (const w of [-3, -2, 0, 1.5]) {
  let last;
  for (let s = -8; s <= far; s += 0.4) {
    const p = place(s, w),
      y = solid(p.x, p.z);
    assert(y !== undefined, `hole at s ${s.toFixed(1)}, w ${w}`);
    if (s > start)
      assert(
        Math.abs(y - road(s)) < 0.06,
        `floor off at ${s.toFixed(1)}, ${w}: ${(y - road(s)).toFixed(3)} mesh ${[parts.floor.concrete, museum.verge, museum.paving, museum.walk, ...parts.floor.verges].map((g) => over([mesh(g)])(p.x, p.z)?.toFixed(3))}`,
      );
    if (last !== undefined)
      assert(
        Math.abs(y - last) < 0.06,
        `step at ${s.toFixed(1)}: ${(y - last).toFixed(2)}`,
      );
    last = y;
  }
}
// The walls run along the sides only; one barrier shuts the road, at the stop.
const across = parts.barriers.list.filter((b) => {
  const u = local(b.p.x, b.p.z),
    way = Math.atan2(OISAKA.direction[0], OISAKA.direction[1]);
  return Math.abs(Math.sin(b.angle - way)) > 0.5 && u.w < 2 && u.w > -4;
});
assert.equal(across.length, 1);
assert(Math.abs(local(across[0].p.x, across[0].p.z).s - far) < 0.5);

// The land: never in the bore, never through the road past it.
const ground = drawnHeight(
  groundGeometry(model, profile.grid, [], boreLine()).tiles,
);
const hill = over([mesh(parts.mound.hill)]);
for (let s = start + 0.5; s <= far - 0.5; s += 1)
  for (let w = -5.2; w <= 5.2; w += 0.65) {
    const p = place(s, w),
      y = ground(p.x, p.z);
    if (s <= end) {
      const crown = OISAKA.centre + Math.sqrt(OISAKA.radius ** 2 - w * w);
      assert(
        y === undefined || y < road(s) - 0.02 || y > road(s) + crown + 0.3,
        `land in the bore at ${s.toFixed(0)}, ${w.toFixed(1)}: ${(y - road(s)).toFixed(2)}`,
      );
      const top = hill(p.x, p.z);
      assert(
        top !== undefined && top > road(s) + crown + 0.5,
        `no hill over ${s.toFixed(0)}, ${w.toFixed(1)}`,
      );
    } else
      assert(
        y === undefined || y < road(s) - 0.02,
        `land over the road at ${s.toFixed(0)}, ${w.toFixed(1)}: ${(y - road(s)).toFixed(2)}`,
      );
  }
// A walker stands on the floor inside, not on the hill over it.
const mid = place(90, -2);
assert(
  Math.abs(model.surface(new Vector3(mid.x, mid.y + 1.7, mid.z)) - road(90)) <
    0.05,
);
// The player's car drives it, each way in its own lane, without a knock.
await RAPIER.init();
const drive = driver(() => {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = 1 / 60;
  for (const { p, angle, length } of parts.barriers.list)
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(0.065, 0.42, length / 2)
        .setTranslation(p.x, p.y, p.z)
        .setRotation({
          x: 0,
          y: Math.sin(angle / 2),
          z: 0,
          w: Math.cos(angle / 2),
        }),
    );
  world.createCollider(
    RAPIER.ColliderDesc.trimesh(surface.vertices, surface.triangles),
  );
  return world;
});
const lane = (w) =>
  Array.from({ length: Math.floor((far + 14) / 2) }, (_, i) =>
    place(-20 + i * 2, w),
  );
for (const [name, way] of [
  ["away", lane(0.95)],
  ["back", lane(-2.25).reverse()],
]) {
  const run = drive(way, 11);
  assert(run.done, `${name}: stuck at ${run.stuck}`);
  assert(
    run.wander < 0.3 && run.impact < 1.5 && run.low < 0.6,
    `${name}: ${JSON.stringify(run)}`,
  );
}
console.log({ length: end - start, lamps: parts.fittings.length });
console.log("oisaka ok");
