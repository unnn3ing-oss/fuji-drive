import { registerHooks } from "node:module";
import assert from "node:assert/strict";
import { rampProfile } from "./ramp-profile.mjs";
registerHooks({
  resolve: (n, c, next) =>
    next(/^\.{1,2}\/[a-z0-9/]+$/.test(n) ? n + ".ts" : n, c),
});
const { boxModel, ramp, clearance } = await import("../src/underpass.ts");
const { pavingHeight } = await import("../src/interchange.ts");
const { toY } = await import("../src/elevation.ts");
const model = boxModel();
assert.equal(model.getObjectsByProperty("name", "wall").length, 2);
for (const { s, height } of rampProfile.filter((p) => p.s >= 64 && p.s <= 208))
  assert(Math.abs(ramp(s, -1.5).y - toY(height - 0.03)) < 0.001);
let gap = Infinity,
  hits = 0;
for (let s = 112; s <= 148; s += 0.25)
  for (let w = -3.5; w <= 3.5; w += 0.25) {
    const p = ramp(s, w);
    const y = pavingHeight(p.x, p.z);
    if (y !== undefined) {
      hits++;
      gap = Math.min(gap, y - p.y - clearance - 0.46);
    }
  }
console.log({ hits, gap });
assert(hits > 500 && gap > 0);
