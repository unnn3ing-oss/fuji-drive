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

console.log("small map ok");
