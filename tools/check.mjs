import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const { road, lake } = JSON.parse(readFileSync("public/world.json", "utf8"));
const heights = readFileSync("public/dem.bin");
assert.equal(heights.length, 801 * 801 * 2);
let summit = 0;
for (let i = 0; i < heights.length; i += 2)
  summit = Math.max(summit, heights.readUInt16LE(i));
assert(summit > 3700 && summit < 3800);
assert.deepEqual(lake[0], lake.at(-1));
let length = 0;
for (const [i, [x, z]] of road.entries()) {
  const [u, v] = road[(i + 1) % road.length];
  const d = Math.hypot(x - u, z - v);
  assert(d > 0 && d < 250, "unexpected gap at " + i);
  length += d;
}
assert(length > 16500 && length < 17500);
console.log({ length, summit });
