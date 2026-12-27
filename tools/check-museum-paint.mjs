// The paint round the museum of art: hatching stays inside its outlines and
// reaches them, no line is painted twice, hatching keeps off the crossings and
// the gutter, and nothing lies under the walk.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
registerHooks({
  resolve: (name, context, next) =>
    next(/^\.{1,2}\/[a-z0-9/]+$/.test(name) ? name + ".ts" : name, context),
});
const { roadNetwork } = await import("../src/elevation.ts");
const { onSurveyCurve, placeAt, sideNodes } = await import("../src/survey.ts");
const read = (name) => JSON.parse(readFileSync(name));
const { ring } = roadNetwork(
  read("public/world.json"),
  read("public/profile.json"),
  read("public/ring-survey.json").stretches,
);
const museum = read("src/road-data/interchange.json");
const { stretch } = ring.survey.runs[0];
const at = ([s, w]) => {
  const { x, z } = onSurveyCurve(ring, placeAt(ring, stretch, s), w);
  return [x, z];
};
/** As the game draws them: a point at least every metre. */
const fine = (points) =>
  points.flatMap((a, i) => {
    if (!i) return [a];
    const b = points[i - 1],
      n = Math.max(1, Math.ceil(Math.hypot(a[0] - b[0], a[1] - b[1])));
    return Array.from({ length: n }, (_, k) =>
      a.map((v, c) => b[c] + ((v - b[c]) * (k + 1)) / n),
    );
  });
const within = ([x, z], [x0, z0, x1, z1]) =>
  x > x0 && x < x1 && z > z0 && z < z1;
const BOX = [1840, 110, 2040, 360];

const paint = stretch.paint;
const lines = [
  ...paint.lines.map((l) => ({
    name: "survey",
    points: fine(l.points).map(at),
  })),
  ...museum.paint.lines
    .filter((l) => l.widthM < 0.3)
    .map((l) => ({ name: "interchange", points: l.points })),
].filter((l) => l.points.some((p) => within(p, BOX)));
const zones = [
  ...paint.zebras.map((z) => ({
    id: z.id,
    width: z.barM,
    bars: z.bars.map((b) => fine(b).map(at)),
    stations: z.bars,
  })),
  {
    id: "interchange",
    width: 0.45,
    bars: museum.paint.lines
      .filter((l) => l.widthM >= 0.3)
      .map((l) => l.points),
  },
];
const zone = (id) => zones.find((z) => z.id === id);
const HATCHES = [
  "hatch-gore",
  "hatch-r137",
  "chevron-r137-a",
  "chevron-r137-b",
  "chevron-merge-a",
  "chevron-merge-b",
  "hatch-south-left",
  "hatch-north-left",
  "hatch-north-right",
  "interchange",
];

/** Metres from a place to a polyline. */
function away([x, z], points) {
  let best = Infinity;
  for (let i = 1; i < points.length; i++) {
    const [ax, az] = points[i - 1],
      u = points[i][0] - ax,
      v = points[i][1] - az;
    const t = Math.max(
      0,
      Math.min(1, ((x - ax) * u + (z - az) * v) / (u * u + v * v || 1)),
    );
    best = Math.min(best, Math.hypot(x - ax - u * t, z - az - v * t));
  }
  return best;
}
const nearest = (p) => Math.min(...lines.map((l) => away(p, l.points)));
/** Where two segments cross, as metres along the first. */
function cross(a, b, c, d) {
  const u = [b[0] - a[0], b[1] - a[1]],
    v = [d[0] - c[0], d[1] - c[1]],
    det = u[0] * v[1] - u[1] * v[0];
  if (Math.abs(det) < 1e-9) return;
  const t = ((c[0] - a[0]) * v[1] - (c[1] - a[1]) * v[0]) / det,
    s = ((c[0] - a[0]) * u[1] - (c[1] - a[1]) * u[0]) / det;
  if (t >= 0 && t <= 1 && s >= 0 && s <= 1) return t * Math.hypot(...u);
}
const faults = [];
const where = ([x, z]) => `${x.toFixed(1)},${z.toFixed(1)}`;

for (const id of HATCHES)
  for (const bar of zone(id).bars) {
    const a = bar[0],
      b = bar.at(-1),
      long = Math.hypot(b[0] - a[0], b[1] - a[1]);
    // A chevron's tip is small; elsewhere a bar this short is a leftover.
    if (long < 0.5 && !id.startsWith("chevron"))
      faults.push(`${id}: a stub ${long.toFixed(2)} at ${where(a)}`);
    // Sticking out past an outline.
    for (const line of lines)
      for (let i = 1; i < line.points.length; i++) {
        const t = cross(a, b, line.points[i - 1], line.points[i]);
        if (t === undefined) continue;
        const past = Math.min(t, long - t);
        if (past > 0.15)
          faults.push(`${id}: ${past.toFixed(2)} past a line at ${where(a)}`);
      }
    // Hanging in the air. The two-sided hatching reaches both outlines.
    if (id === "interchange") continue;
    const ends = [nearest(a), nearest(b)];
    const off =
      id === "hatch-gore" || id === "hatch-r137"
        ? Math.max(...ends)
        : Math.min(...ends);
    if (off > 0.35)
      faults.push(`${id}: ${off.toFixed(2)} short of its line at ${where(a)}`);
  }

// Painted twice: two lines side by side within a hand's breadth. At the nose
// of a hatched zone its two outlines do run into one another.
const NOSES = [
  [1923.2, 263.7], // the loop's, at its upper end
  [2010.2, 252.2], // the one beside the tunnel
];
const strokes = [
  ...lines,
  ...zone("interchange").bars.map((points) => ({ name: "bar", points })),
];
for (let i = 0; i < strokes.length; i++)
  for (let j = i + 1; j < strokes.length; j++) {
    let run = 0,
      from;
    const other = strokes[j].points;
    const points = strokes[i].points;
    for (let k = 1; k < points.length; k++) {
      const [a, b] = [points[k - 1], points[k]],
        long = Math.hypot(b[0] - a[0], b[1] - a[1]),
        n = Math.ceil(long / 0.1);
      for (let m = 0; m < n; m++) {
        const p = [0, 1].map((c) => a[c] + ((b[c] - a[c]) * (m + 0.5)) / n);
        // Ends meeting end to end are one line, not two.
        const ends = [other[0], other.at(-1)].map((e) =>
          Math.hypot(p[0] - e[0], p[1] - e[1]),
        );
        if (
          within(p, BOX) &&
          Math.min(...ends) > 0.1 &&
          away(p, other) < 0.15
        ) {
          run += long / n;
          from ??= p;
        }
      }
    }
    if (
      run > 1.2 &&
      !NOSES.some(([x, z]) => Math.hypot(from[0] - x, from[1] - z) < 1)
    )
      faults.push(
        `painted twice: ${strokes[i].name}/${strokes[j].name} ${run.toFixed(1)} m at ${where(from)}`,
      );
  }

// Hatching keeps off the crossings.
const covers = (bar, width, p) => away(p, bar) < width / 2;
for (const id of HATCHES)
  for (const bar of zone(id).bars)
    for (const z of zones.filter((z) => z.id.startsWith("zebra")))
      for (const stripe of z.bars) {
        if (
          bar
            .slice(1)
            .some((b, i) =>
              stripe
                .slice(1)
                .some((d, j) => cross(bar[i], b, stripe[j], d) !== undefined),
            ) ||
          [bar[0], bar.at(-1)].some((p) => covers(stripe, z.width, p))
        )
          faults.push(`${id} over ${z.id} at ${where(bar[0])}`);
      }
// Nor does a line run onto one.
for (const line of lines)
  for (const z of zones.filter((z) => z.id === "zebra-museum"))
    for (const stripe of z.bars)
      if (
        line.points
          .slice(1)
          .some((b, i) =>
            stripe
              .slice(1)
              .some(
                (d, j) => cross(line.points[i], b, stripe[j], d) !== undefined,
              ),
          )
      )
        faults.push(`line over ${z.id} at ${where(stripe[0])}`);

// Beside a kerb the hatching stops at the gutter.
for (const id of ["hatch-south-left", "hatch-north-left", "hatch-north-right"])
  for (const bar of zone(id).stations)
    for (const [s, w] of bar) {
      const side = w > 0 ? "left" : "right";
      const foot = sideNodes(ring, placeAt(ring, stretch, s), side).foot[0];
      const over = Math.abs(w) - (Math.abs(foot) - 0.5);
      if (over > 0.05)
        faults.push(
          `${id}: ${over.toFixed(2)} into the gutter at ${where(at([s, w]))}`,
        );
    }

// Nothing under the walk, which stands above the road.
const walk = [...museum.kerb, ...[...museum.back].reverse()];
const inside = ([x, z]) =>
  walk.reduce((odd, [ax, az], i) => {
    const [bx, bz] = walk[(i + 1) % walk.length];
    return az > z !== bz > z && x < ax + ((z - az) / (bz - az)) * (bx - ax)
      ? !odd
      : odd;
  }, false);
for (const { points } of museum.paint.lines)
  for (let k = 1; k < points.length; k++) {
    const [a, b] = [points[k - 1], points[k]],
      n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.5);
    for (let m = 0; m <= n; m++) {
      const p = [0, 1].map((c) => a[c] + ((b[c] - a[c]) * m) / n);
      if (inside(p) && away(p, museum.kerb) > 0.02)
        faults.push(`paint under the walk at ${where(p)}`);
      else if (within(p, [1934, 260, 1980, 290]) && away(p, museum.kerb) < 0.12)
        faults.push(`paint on the kerb at ${where(p)}`);
    }
  }

assert(!faults.length, `${faults.length} faults\n` + faults.join("\n"));
console.log("museum paint ok");
