// Longitudinal OSM reference only. Keep LP datum for raw scan comparison.
import trace from "./survey-traces/interchange-heights.json" with { type: "json" };
import assert from "node:assert/strict";
const rows = trace.paths.ramp.rows;
function lp(s) {
  const h = rows.find(([station]) => station === s)?.[4];
  assert.ok(Number.isFinite(h), `Missing LP anchor at ${s} m`);
  return h;
}

// Both scans see the upper road inside the bore. Interpolate lower-road
// heights using the portal returns and grades over the open approaches.
const start = 112,
  end = 148;
const span = end - start;
const a = lp(start),
  b = lp(end);
const entry = (a - lp(96)) / 16;
const exit = (lp(164) - b) / 16;
export function estimatedBoreHeight(s) {
  assert.ok(s >= start && s <= end);
  const t = (s - start) / span;
  const u = 1 - t;
  return (
    a + (b - a) * t * t * (3 - 2 * t) + span * t * u * (entry * u - exit * t)
  );
}

export const rampProfile = rows.map(([s, x, z, , h]) => {
  if (s > start && s < end)
    return { s, x, z, height: estimatedBoreHeight(s), source: "estimated" };
  return { s, x, z, height: h, source: h === null ? "missing" : "lp" };
});
