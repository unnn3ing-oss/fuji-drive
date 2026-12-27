import assert from "node:assert/strict";
import { estimatedBoreHeight, rampProfile } from "./ramp-profile.mjs";
import trace from "./survey-traces/interchange-heights.json" with { type: "json" };

assert.equal(rampProfile.length, 95);
assert.deepEqual(
  rampProfile.filter((p) => p.height === null).map((p) => p.s),
  [0, 4, 8, 12, 16],
);
assert.equal(estimatedBoreHeight(112), 835.69);
assert.equal(estimatedBoreHeight(148), 835.05);
for (const [i, { s, height, source }] of rampProfile.entries()) {
  assert.equal(s, 4 * i);
  const [, , , mms, lp] = trace.paths.ramp.rows[i];
  if (s > 112 && s < 148) {
    assert.equal(source, "estimated");
    for (const upper of [mms, lp])
      assert.ok(upper - height > 6 && upper - height < 7);
  } else assert.equal(height, lp);
}
const bore = Array.from({ length: 361 }, (_, i) =>
  estimatedBoreHeight(112 + i / 10),
);
const low = Math.min(...bore);
const station = 112 + bore.indexOf(low) / 10;
assert.ok(station >= 130 && station <= 140 && Math.abs(low - 834.9) < 0.15);
console.log("Estimated low point (LP datum)", station, low);
