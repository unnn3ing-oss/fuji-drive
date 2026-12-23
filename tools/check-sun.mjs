// The sun over the lake: heights and bearings against the almanac.
import assert from "node:assert/strict";
import { sunAt } from "../src/sun.ts";

const near = (value, expected, slack, what) =>
  assert.ok(
    Math.abs(value - expected) <= slack,
    `${what}: ${value.toFixed(2)} expected ${expected}`,
  );
const LAT = 35.517;
/** The highest point of the day and the minute it comes. */
function noon(date) {
  let best = { elevation: -90 };
  for (let m = 600; m <= 840; m++) {
    const s = sunAt(date, m);
    if (s.elevation > best.elevation) best = { ...s, minute: m };
  }
  return best;
}
for (const [date, declination] of [
  ["2026-06-21", 23.44],
  ["2026-12-22", -23.44],
  ["2026-03-20", 0],
]) {
  const top = noon(date);
  near(top.elevation, 90 - LAT + declination, 0.5, `${date} noon height`);
  near(top.azimuth, 180, 2, `${date} noon bearing`);
  // 138.75E is 3.75 degrees east of the 135E clock meridian.
  near(top.minute, 705, 18, `${date} noon time`);
}
function rise(date) {
  let m = 0;
  while (sunAt(date, m).elevation < -0.833) m++;
  return { minute: m, ...sunAt(date, m) };
}
near(rise("2026-06-21").minute, 4 * 60 + 29, 6, "summer sunrise");
near(rise("2026-12-22").minute, 6 * 60 + 49, 6, "winter sunrise");
near(rise("2026-03-20").azimuth, 90, 2, "equinox sunrise bearing");
assert.ok(sunAt("2026-12-22", 0).elevation < -60, "midnight is dark");
console.log("sun ok");
