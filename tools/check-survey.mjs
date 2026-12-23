// The stretches of the ring laid out from the road scan: the game's geometry
// against the traced data, and the road elsewhere against the road without it.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { Vector3 } from "three/webgpu";
// The sources import each other without extensions, as the bundler allows.
registerHooks({
  resolve: (name, context, next) =>
    next(/^\.{1,2}\/[a-z0-9]+$/.test(name) ? name + ".ts" : name, context),
});
const { roadNetwork, toY } = await import("../src/elevation.ts");
const { roadEdge, roadPoint, sectionAtPoint, laneAtPoint, flat } =
  await import("../src/network.ts");
const { roadPavement } = await import("../src/roadside.ts");
const { inSurvey, lengthOf, locate } = await import("../src/survey.ts");

const read = (name) => JSON.parse(readFileSync(name));
const map = read("public/world.json"),
  profile = read("public/profile.json"),
  // Read here as well, so that a fault in survey.ts cannot hide itself.
  book = read("src/road-data/ring-survey.json");
const LINE = 0.3, // metres, for the centre line and the kerbs
  HEIGHT = 0.1;
const { ring } = roadNetwork(map, profile),
  { ring: before } = roadNetwork(map, profile, []);
const n = ring.pts.length;
const SOURCES = new Set(["mms", "lp+ortho", "estimated"]);
for (const stretch of book.stretches) {
  assert(stretch.evidence.length && stretch.unseen, "labelled: " + stretch.id);
  for (const e of stretch.evidence) {
    assert(SOURCES.has(e.source), "source of " + e.field);
    assert(e.source === "estimated" || e.accuracyM > 0, "accuracy " + e.field);
  }
}

// Stations add up differently in the last digits.
const digits = (value) =>
  JSON.stringify(value, (_, v) =>
    typeof v === "number" ? Math.round(v * 1e6) / 1e6 : v,
  );
// Outside the stretches nothing has moved, height or width.
assert.equal(n, before.pts.length);
let outside = 0;
for (let i = 0; i < n; i++) {
  if (ring.survey.rows[i]?.k) continue;
  outside++;
  assert.deepEqual(ring.pts[i], before.pts[i], "ring point " + i);
  const [a, b] = [ring, before].map((path) => {
    const { crownPercent, superelevationPercent, ...rest } = sectionAtPoint(
      path,
      i,
    );
    return digits(rest);
  });
  assert.equal(a, b, "cross section at " + i);
  assert.deepEqual(ring.slopes[i], before.slopes[i], "crossfall at " + i);
}
assert(outside > n - 125, "only the pilot stretch is surveyed");

// The drawn paving: height at a place, from its triangles.
const mesh = roadPavement(ring),
  P = mesh.attributes.position,
  index = mesh.index.array;
const vertex = (row, k) =>
  new Vector3().fromBufferAttribute(P, (row % n) * 9 + k);
/** Where the drawn paving crosses the normal of the traced line at s. */
function crossing(at, normal, k) {
  let best;
  for (let i = 0; i < n; i++) {
    if (!ring.survey.rows[i]) continue;
    const a = vertex(i, k),
      b = vertex(i + 1, k);
    const u = b.x - a.x,
      v = b.z - a.z,
      det = u * normal[1] - v * normal[0];
    const t = ((at[0] - a.x) * normal[1] - (at[1] - a.z) * normal[0]) / det;
    if (t < -1e-9 || t > 1 + 1e-9) continue;
    const p = a.lerp(b, t),
      w = (p.x - at[0]) * normal[0] + (p.z - at[1]) * normal[1];
    if (Math.abs(w) < 8 && !(best && Math.abs(best.w) < Math.abs(w)))
      best = { w, y: p.y };
  }
  return best;
}
const report = {};
for (const stretch of book.stretches) {
  const { rows, columns, exactM } = stretch;
  const get = (row, name) => row[columns.indexOf(name)];
  const worst = { centre: 0, leftKerb: 0, rightKerb: 0, height: 0, kerbY: 0 },
    change = [],
    lanes = [];
  let checked = 0;
  rows.forEach((row, i) => {
    const s = get(row, "s");
    if (s < exactM[0] || s > exactM[1]) return;
    checked++;
    const a = rows[i - 1],
      b = rows[i + 1],
      long = Math.hypot(b[0] - a[0], b[1] - a[1]),
      normal = [(b[1] - a[1]) / long, -(b[0] - a[0]) / long];
    const hit = [0, 4, 8].map((k) => crossing(row, normal, k));
    const off = {
      centre: hit[1].w,
      leftKerb: hit[2].w - get(row, "leftKerb"),
      rightKerb: hit[0].w - get(row, "rightKerb"),
      height: hit[1].y - toY(get(row, "altitude")),
      kerbY: Math.max(
        ...[
          [hit[2], "left"],
          [hit[0], "right"],
        ].map(([h, side]) =>
          Math.abs(
            h.y -
              toY(get(row, "altitude")) -
              (get(row, side + "Slope") * get(row, side + "Kerb")) / 100,
          ),
        ),
      ),
    };
    for (const key of Object.keys(worst))
      worst[key] = Math.max(worst[key], Math.abs(off[key]));
    lanes.push([get(row, "leftLine"), -get(row, "rightLine")]);
    const old = before.pts.reduce((p, q) =>
      Math.hypot(q.x - row[0], q.z - row[1]) <
      Math.hypot(p.x - row[0], p.z - row[1])
        ? q
        : p,
    );
    change.push(old.y - toY(get(row, "altitude")));
  });
  assert(checked > 0.85 * rows.length, "most of the stretch is checked");
  for (const key of ["centre", "leftKerb", "rightKerb"])
    assert(worst[key] < LINE, `${stretch.id}: ${key} off by ${worst[key]}`);
  assert(worst.height < HEIGHT, `${stretch.id}: height off ${worst.height}`);
  assert(worst.kerbY < HEIGHT, `${stretch.id}: edge height ${worst.kerbY}`);
  // Two lanes, each from the centre line to its edge line.
  for (let i = 0; i < n; i++) {
    const at = ring.survey.rows[i];
    if (at?.stretch.id !== stretch.id || at.k < 1) continue;
    const [forward, backward] = sectionAtPoint(ring, i).lanes;
    assert(Math.abs(laneAtPoint(ring, i, 1) - forward.widthM / 2) < 1e-9);
    assert(Math.abs(laneAtPoint(ring, i, -1) + backward.widthM / 2) < 1e-9);
    assert(forward.widthM > 2.75 && forward.widthM < 3.25);
  }
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  report[stretch.id] = {
    ...Object.fromEntries(
      Object.entries(worst).map(([k, v]) => [k, +v.toFixed(3)]),
    ),
    laneLeft: +mean(lanes.map((l) => l[0])).toFixed(2),
    laneRight: +mean(lanes.map((l) => l[1])).toFixed(2),
    oldHeightOff: [Math.min(...change), Math.max(...change)].map(
      (v) => +v.toFixed(2),
    ),
  };
}

// No step in line, width or height along the road, joins included.
for (let i = 0; i < n; i++) {
  if (!ring.survey.rows[i] || !ring.survey.rows[(i + 1) % n]) continue;
  const j = (i + 1) % n;
  const [a, b, c] = [ring.pts[i - 1], ring.pts[i], ring.pts[j]];
  assert(Math.abs(c.y - 2 * b.y + a.y) < 0.03, "kink in height at " + i);
  const bend = (c.x - b.x) * (b.z - a.z) - (c.z - b.z) * (b.x - a.x);
  assert(Math.abs(bend) / 9 < 0.09, "kink in the line at " + i);
  for (const sign of [-1, 1]) {
    const step = roadEdge(ring, j, sign) - roadEdge(ring, i, sign);
    assert(Math.abs(step) < 0.15, `step in the edge at ${i}: ${step}`);
    const e = roadPoint(ring, i, roadEdge(ring, i, sign)),
      f = roadPoint(ring, j, roadEdge(ring, j, sign));
    assert(Math.abs(f.y - e.y) < 0.25, `step in height at ${i}`);
  }
}
console.log("survey ok", report);
