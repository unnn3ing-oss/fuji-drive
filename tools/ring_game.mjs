// The game's ring road as it is today, sampled every half metre, for the ring
// measurement (tools/ring_strip.py, ring_measure.py). Reads only.
//
// Usage: node tools/ring_game.mjs <out.json>
//
// Each row is [s, x, z, nx, nz, altitude, pavedLeft, pavedRight, leftSlope,
// rightSlope, vertex]: s in plan metres along the ring, (nx, nz) the direction
// to the left, slopes in per cent of height gained per metre to the left, and
// `vertex` the place along `road` in public/world.json.
import { readFileSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
registerHooks({
  resolve: (name, context, next) =>
    next(/^\.{1,2}\/[a-z0-9/]+$/.test(name) ? name + ".ts" : name, context),
});
const { roadNetwork } = await import("../src/elevation.ts");
const { sectionAtPoint, northDistance, LAKE, WATER_Y } = await import(
  "../src/network.ts"
);
const { northApproach } = await import("../src/crosssection.ts");

const read = (name) => JSON.parse(readFileSync(name));
const map = read("public/world.json"),
  profile = read("public/profile.json"),
  book = read("public/ring-survey.json");
const { ring, centers } = roadNetwork(map, profile, book.stretches, read("public/ring-align.json"));
const n = ring.pts.length,
  road = map.road;

const section = ring.pts.map((_, i) => {
  const s = sectionAtPoint(ring, i);
  // Route 137's widening is drawn as its own strip over the ring's paving.
  const surveyed = ring.survey.rows[i]?.k;
  return surveyed
    ? s
    : northApproach(s, northDistance(ring, ring.stations[i]));
});
const slope = (i) => {
  const { crownPercent: c, superelevationPercent: e } = ring.slopes[i];
  return [e - c, e + c];
};

// The place along `road`: the nearest of its segments, followed forwards.
let seg = 0;
function vertex(x, z) {
  let best = Infinity,
    found = 0;
  for (let k = 0; k < road.length; k++) {
    const a = road[k],
      b = road[(k + 1) % road.length],
      u = b[0] - a[0],
      v = b[1] - a[1],
      t = Math.max(
        0,
        Math.min(1, ((x - a[0]) * u + (z - a[1]) * v) / (u * u + v * v || 1)),
      ),
      d = Math.hypot(x - a[0] - u * t, z - a[1] - v * t);
    // Of places about as near, the one next along from the last.
    const skip = (k - seg + road.length) % road.length;
    const score = d + (skip > 12 && skip < road.length - 12 ? 4 : 0);
    if (score < best) [best, found, seg] = [score, k + t, k];
  }
  return found;
}

const rows = [];
for (let s = 0; s < ring.lengthM; s += 0.5) {
  let i = 0;
  while (i < n - 1 && ring.stations[i + 1] <= s) i++;
  const j = (i + 1) % n,
    end = i === n - 1 ? ring.lengthM : ring.stations[j],
    t = (s - ring.stations[i]) / (end - ring.stations[i]);
  const lerp = (a, b) => a + (b - a) * t;
  const p = ring.pts[i].clone().lerp(ring.pts[j], t),
    side = ring.side[i].clone().lerp(ring.side[j], t).normalize(),
    a = slope(i),
    b = slope(j);
  rows.push(
    [
      s,
      p.x,
      p.z,
      side.x,
      side.z,
      p.y - WATER_Y + LAKE,
      lerp(section[i].pavedLeftM, section[j].pavedLeftM),
      lerp(section[i].pavedRightM, section[j].pavedRightM),
      lerp(a[0], b[0]),
      lerp(a[1], b[1]),
      vertex(p.x, p.z),
    ].map((v) => +v.toFixed(4)),
  );
}
writeFileSync(
  process.argv[2],
  JSON.stringify({
    length: ring.lengthM,
    surveyed: book.stretches.map((s) => s.vertices),
    nodes: map.nodes.map((v) => [v.x, v.z, v.id]),
    rows,
  }),
);
console.log(rows.length, "rows,", ring.lengthM.toFixed(1), "m");
