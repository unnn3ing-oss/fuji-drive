// The small map's arithmetic (src/minimap-logic.ts).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  around,
  MODES,
  NEAR_M,
  nextMode,
  north,
  parseMode,
  split,
  view,
} from "../src/minimap-logic.ts";

// Near, whole, hidden and round again; anything else stored means near.
assert.deepEqual([...MODES], ["near", "whole", "hidden"]);
assert.deepEqual(MODES.map(nextMode), ["whole", "hidden", "near"]);
for (const m of MODES) assert.equal(parseMode(m), m);
for (const bad of [null, undefined, "", "far"])
  assert.equal(parseMode(bad), "near");

const close = (a, b, what) =>
  assert.ok(
    a.every((v, i) => Math.abs(v - b[i]) < 1e-6),
    `${what}: ${a} is not ${b}`,
  );
const map = JSON.parse(readFileSync("public/world.json"));
const whole = around([...map.lake, ...map.road]);
const SIZE = 200;
// North is -z, east +x. Whichever way the player faces, that way is up.
for (let k = 0; k < 16; k++) {
  const turn = (k * Math.PI) / 8,
    fx = Math.sin(turn),
    fz = -Math.cos(turn),
    player = { x: 120, z: -340, fx, fz };
  const near = view("near", player, whole, SIZE);
  close(near.at(player.x, player.z), [100, 100], "player in the middle");
  close(
    near.at(player.x + fx * NEAR_M, player.z + fz * NEAR_M),
    [100, 0],
    "ahead is up",
  );
  // The right hand side: (-fz, fx).
  close(
    near.at(player.x - fz * NEAR_M, player.z + fx * NEAR_M),
    [200, 100],
    "right is right",
  );
  // setTransform's six numbers say the same as at().
  const [a, b, c, d, e, f] = near.matrix;
  close([a * 7 + c * 9 + e, b * 7 + d * 9 + f], near.at(7, 9), "matrix");
  // North on the rim is where a point to the north is drawn.
  const [x, y] = near.at(player.x, player.z - NEAR_M);
  close(north(fx, fz), [(x - 100) / 100, (y - 100) / 100], "north mark");
  // The whole view holds the lake and the road however it is turned.
  const all = view("whole", player, whole, SIZE);
  for (const [px, pz] of [...map.lake, ...map.road]) {
    const [u, v] = all.at(px, pz);
    assert.ok(Math.hypot(u - 100, v - 100) < 100, "cut off");
  }
}
close(north(0, -1), [0, -1], "north up when facing north");
close(north(1, 0), [-1, 0], "north to the left when facing east");
close(north(0, 0), [0, -1], "no heading");

// Tunnels: every segment once, in the open or covered, ends shared.
const points = [0, 1, 2, 3, 4, 5, 6, 7];
const cut = split(points, [[2, 4]], false);
assert.deepEqual(cut.covered, [[2, 3, 4]]);
assert.deepEqual(cut.open, [
  [0, 1, 2],
  [4, 5, 6, 7],
]);
const ring = split(points, [[0, 1]], true);
assert.deepEqual(ring.covered, [[0, 1]]);
assert.deepEqual(ring.open, [[1, 2, 3, 4, 5, 6, 7, 0]]);
assert.deepEqual(split(points, [], false), { open: [points], covered: [] });

// Every road and paving the map draws is one the game paves: asphalt within
// 2 m, so nothing is in local coordinates, invented or left in the lake.
const { gameScene, trianglesIn, stack } = await import("./scene.mjs");
const { mapShapes } = await import("../src/minimap.ts");
const { scene, road } = gameScene();
let asphalt;
scene.traverse((o) => {
  if (road.slabs.includes(o.geometry)) asphalt = o.material;
});
assert.ok(asphalt, "no asphalt material");
// The 追坂 bore is floored with concrete rather than asphalt.
const T = await import("three/webgpu");
const { oisaka } = await import("../src/oisaka.ts");
const bore = new T.Scene().add(new T.Mesh(oisaka(() => 0).floor.concrete));
const everywhere = [-1e5, -1e5, 1e5, 1e5];
const paving = stack(
  [
    ...trianglesIn(scene, everywhere, (o) => o.material !== asphalt),
    ...trianglesIn(bore, everywhere),
  ],
  4,
);
const paved = ([x, z]) =>
  [0, 0.5, 1, 2].some((r) =>
    Array.from({ length: 8 }, (_, k) => (k * Math.PI) / 4).some(
      (a) => paving(x + r * Math.cos(a), z + r * Math.sin(a)).length,
    ),
  );
const shapes = mapShapes(road);
const along = (line) =>
  line.slice(1).flatMap(([x, z], i) => {
    const [u, v] = line[i],
      n = Math.ceil(Math.hypot(x - u, z - v) / 3) || 1;
    return Array.from({ length: n + 1 }, (_, k) => [
      u + ((x - u) * k) / n,
      v + ((z - v) * k) / n,
    ]);
  });
for (const [name, points] of [
  ["open road", shapes.open.flatMap(along)],
  ["tunnel", shapes.covered.flatMap(along)],
  ["paving", shapes.triangles.flat()],
  ["pad", shapes.pads.flat()],
]) {
  const off = points.filter((p) => !paved(p));
  assert.equal(
    off.length,
    0,
    `${name}: ${off.length} of ${points.length} off the road, ` +
      JSON.stringify(off.slice(0, 4)),
  );
  assert.ok(points.length > 0, name);
}
// And the south junction's paving is at the south junction.
const node = road.junctions[1];
assert.ok(
  shapes.pads
    .flat()
    .every(([x, z]) => Math.hypot(x - node.x, z - node.z) < 120),
);

console.log("small map ok");
