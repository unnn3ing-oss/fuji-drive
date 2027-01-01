// The ring on its measured alignment (public/ring-align.json): the road the
// game builds against the measurement it came from, its joins at both ends,
// and the road elsewhere against the road without the alignment.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
// The sources import each other without extensions, as the bundler allows.
registerHooks({
  resolve: (name, context, next) =>
    next(/^\.{1,2}\/[a-z0-9/]+$/.test(name) ? name + ".ts" : name, context),
});
const { roadNetwork, toY } = await import("../src/elevation.ts");
const { roadEdge, roadPoint, sectionAtPoint } =
  await import("../src/network.ts");
const { roadPavement } = await import("../src/roadside.ts");
const { rise } = await import("../src/crossfall.ts");

const read = (name) => JSON.parse(readFileSync(name));
const map = read("public/world.json"),
  profile = read("public/profile.json"),
  book = read("public/ring-survey.json"),
  align = read("public/ring-align.json");
const LINE = 0.3, // metres, for the centre line and the edges
  HEIGHT = 0.1;
const { ring } = roadNetwork(map, profile, book.stretches, align),
  { ring: before } = roadNetwork(map, profile, book.stretches, {
    ...align,
    rows: [],
  });
const n = ring.pts.length;
assert.equal(n, before.pts.length);

// Every row says what it rests on.
const col = (name) => align.columns.indexOf(name);
for (const row of align.rows)
  for (const name of ["centreBasis", "leftBasis", "rightBasis"])
    assert(align.basis[row[col(name)]], "basis of the row at " + row[0]);

// Outside the alignment, and where the survey counts in full, nothing moved.
const digits = (value) =>
  JSON.stringify(value, (_, v) =>
    typeof v === "number" ? Math.round(v * 1e6) / 1e6 : v,
  );
let outside = 0;
for (let i = 0; i < n; i++) {
  if (ring.aligned[i] && !(ring.survey.rows[i]?.k === 1)) continue;
  outside++;
  assert(ring.pts[i].distanceTo(before.pts[i]) < 0.01, "ring point " + i);
  assert.equal(
    digits(sectionAtPoint(ring, i).pavedLeftM),
    digits(sectionAtPoint(before, i).pavedLeftM),
    "width at " + i,
  );
  assert.deepEqual(ring.slopes[i], before.slopes[i], "crossfall at " + i);
}
const aligned = ring.aligned.flatMap((a, i) => (a ? [i] : []));
// The alignment stays on the segment it was measured for.
assert(
  aligned.length > 1200 && aligned[0] >= 2340 && aligned.at(-1) <= 3630,
  "coverage",
);

// The road as built, against the measurement itself: read here from the trace,
// so that a fault in the generator cannot hide itself.
const raw = ["d-west-to-vertex-500"].flatMap((name) => {
  const data = read(`tools/survey-traces/ring/${name}.json`);
  return data.rows.map((row) =>
    Object.fromEntries(data.columns.map((c, k) => [c, row[k]])),
  );
});
const mesh = roadPavement(ring),
  P = mesh.attributes.position;
const vertex = (i, k) => ({
  x: P.getX((i % n) * 9 + k),
  y: P.getY((i % n) * 9 + k),
  z: P.getZ((i % n) * 9 + k),
});
/** Where a line of the drawn paving (0 right, 4 middle, 8 left) crosses the
 * normal at a measured station: its offset and height there. */
function crossing(row, k, near) {
  let best;
  for (const i of near) {
    const a = vertex(i, k),
      b = vertex(i + 1, k);
    const u = b.x - a.x,
      v = b.z - a.z,
      det = u * row.nz - v * row.nx;
    const t = ((row.x - a.x) * row.nz - (row.z - a.z) * row.nx) / det;
    if (t < -1e-6 || t > 1 + 1e-6) continue;
    const x = a.x + u * t,
      z = a.z + v * t,
      w = (x - row.x) * row.nx + (z - row.z) * row.nz;
    if (Math.abs(w) < 25 && !(best && Math.abs(best.w) < Math.abs(w)))
      best = { w, y: a.y + (b.y - a.y) * t };
  }
  return best;
}
// The generator's rows at the raw stations, for which of them are measured.
const rows = new Map(align.rows.map((row) => [row[col("s")], row]));
const from = align.rows[0][col("s")] + align.blendM;
const off = { centre: [], left: [], right: [], height: [] };
// Per cent the built road's crossfall is from the scan's.
const tilt = [];
for (const r of raw) {
  const row = rows.get(r.s);
  if (!row || r.s < from) continue;
  // The points of the ring round this station.
  const cx = row[col("cx")],
    cz = row[col("cz")];
  const i = aligned.reduce((a, b) =>
    Math.hypot(ring.pts[a].x - cx, ring.pts[a].z - cz) <
    Math.hypot(ring.pts[b].x - cx, ring.pts[b].z - cz)
      ? a
      : b,
  );
  const near = [i - 2, i - 1, i, i + 1];
  const [right, middle, left] = [0, 4, 8].map((k) => crossing(r, k, near));
  assert(right && middle && left, "paving at " + r.s);
  const centreBasis = align.basis[row[col("centreBasis")]];
  // The painted centre line, where the trace read it and the edge lines
  // both say the same: one reading alone may be a worn mark beside it.
  const pair = (r.leftLine + r.rightLine) / 2;
  if (
    centreBasis === "lines" &&
    r.centreLine !== null &&
    r.leftLine !== null &&
    r.rightLine !== null &&
    Math.abs(pair - r.centreLine) < 0.2
  )
    off.centre.push([Math.abs(middle.w - r.centreLine), r.s]);
  for (const [side, hit] of [
    ["left", left],
    ["right", right],
  ])
    if (
      align.basis[row[col(side + "Basis")]] === "edges" &&
      r[side + "Q"] === 2
    )
      off[side].push([Math.abs(hit.w - r[side]), r.s]);
  if (centreBasis === "lines")
    for (const [side, w] of [
      ["left", 1],
      ["right", -1],
    ]) {
      if (r[side + "Slope"] === null || r[side + "Q"] !== 2) continue;
      const built =
        100 * w * (rise(ring.slopes[i], 2 * w) - rise(ring.slopes[i], w));
      tilt.push([Math.abs(built - r[side + "Slope"]), r.s]);
    }
  // The height of the scan, at its crown.
  if (centreBasis === "lines" && Math.abs(middle.w - r.crown) < 0.5) {
    const y =
      middle.y +
      ((r.crown > middle.w ? r.leftSlope : r.rightSlope) / 100) *
        (r.crown - middle.w);
    off.height.push([Math.abs(y - toY(r.altitude)), r.s]);
  }
}
const report = {};
for (const [name, list] of Object.entries(off)) {
  list.sort((a, b) => a[0] - b[0]);
  const at = (q) => list[Math.floor((list.length - 1) * q)][0];
  report[name] = {
    places: list.length,
    median: +at(0.5).toFixed(3),
    p98: +at(0.98).toFixed(3),
    worst: +list.at(-1)[0].toFixed(3),
    at: list.at(-1)[1],
  };
}
console.log(report);
tilt.sort((a, b) => a[0] - b[0]);
const high = tilt[Math.floor((tilt.length - 1) * 0.99)][0],
  [most, there] = tilt.at(-1);
console.log("crossfall", {
  places: tilt.length,
  p99: high,
  worst: most,
  there,
});
// The generator smooths the scan's crossfall over about 12 m.
assert(tilt.length > 300, "places compared: crossfall");
assert(high <= 2 && most <= 4, `crossfall: ${most} % at s ${there}`);
for (const name of ["centre", "left", "right", "height"]) {
  assert(report[name].places > 300, "places compared: " + name);
  const limit = name === "height" ? HEIGHT : LINE;
  assert(
    report[name].worst <= limit,
    `${name}: ${report[name].worst} m at s ${report[name].at}`,
  );
}

// The joins at both ends and the road between: no step, kink or jump in width.
const worst = { step: 0, turn: 0, width: 0, grade: 0 };
for (let i = aligned[0] - 10; i < aligned.at(-1) + 20; i++) {
  const [a, b, c] = [ring.pts[i - 1], ring.pts[i], ring.pts[i + 1]];
  const u = Math.hypot(b.x - a.x, b.z - a.z),
    v = Math.hypot(c.x - b.x, c.z - b.z);
  assert(u > 2 && u < 3.6, "spacing at " + i);
  worst.grade = Math.max(worst.grade, Math.abs(b.y - a.y) / u);
  worst.step = Math.max(
    worst.step,
    Math.abs((c.y - b.y) / v - (b.y - a.y) / u),
  );
  const turn = Math.abs(
    Math.atan2(
      (b.x - a.x) * (c.z - b.z) - (b.z - a.z) * (c.x - b.x),
      (b.x - a.x) * (c.x - b.x) + (b.z - a.z) * (c.z - b.z),
    ),
  );
  worst.turn = Math.max(worst.turn, turn / ((u + v) / 2));
  for (const side of [1, -1]) {
    worst.width = Math.max(
      worst.width,
      Math.abs(roadEdge(ring, i, side) - roadEdge(ring, i - 1, side)),
    );
    for (const w of [-1, 1]) {
      const edge = (k) => roadPoint(ring, k, w * 3).y - ring.pts[k].y;
      assert(Math.abs(edge(i) - edge(i - 1)) < 0.06, "crossfall step at " + i);
    }
  }
}
console.log("aligned ok", {
  points: aligned.length,
  from: aligned[0],
  to: aligned.at(-1),
  worst,
});
assert(worst.grade < 0.075, "grade");
assert(worst.step < 0.03, "height kink");
// The road's own painted lines bend to about 20 m radius here, and the game's
// old line to 11 m. What cars can steer is judged lane by lane in check-lanes.
assert(worst.turn < 1 / 15, "kink: a bend under 15 m radius");
assert(worst.width < 0.5, "width jump");
