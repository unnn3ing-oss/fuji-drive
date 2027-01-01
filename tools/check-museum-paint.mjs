// The paint round the museum of art: hatching stays inside its outlines and
// reaches them, no line is painted twice, hatching keeps off the crossings and
// the gutter, nothing lies under the walk, and the lines are smooth, unbroken
// and on the paint the road scan shows.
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
  read("public/ring-align.json"),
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
// The painted-over area and the raw scan readings, see tools/museum_trace.py.
const AREA = read("tools/survey-traces/museum-paint.json").area;
const scan = read("tools/survey-traces/museum-paint-traced.json");
// Bars are the lines of 0.33 m and wider; 0.3 is the broken bar across a mouth.
const BAR = 0.33;
const all = [
  ...paint.lines.map((l) => ({
    name: "survey",
    from: l.from,
    points: fine(l.points).map(at),
  })),
  ...museum.paint.lines
    .filter((l) => l.widthM < BAR)
    .map((l) => ({ name: "interchange", from: l.from, points: l.points })),
];
const lines = all.filter((l) => l.points.some((p) => within(p, BOX)));
const interchangeBars = museum.paint.lines.filter((l) => l.widthM >= BAR);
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
    bars: interchangeBars.map((l) => l.points),
  },
];
// The museum's hatched zones, whichever of the two files holds a bar.
const HATCHES = zones.filter(
  (z) => z.id.startsWith("museum-") || z.id === "interchange",
);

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

for (const { id, bars } of HATCHES)
  for (const bar of bars) {
    const a = bar[0],
      b = bar.at(-1),
      long = Math.hypot(b[0] - a[0], b[1] - a[1]);
    // A chevron's tip is small; elsewhere a bar this short is a leftover.
    if (long < 0.5 && !id.includes("chevron"))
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
    // Hanging in the air: both ends of every bar reach an outline.
    const off = Math.max(nearest(a), nearest(b));
    if (off > 0.35)
      faults.push(`${id}: ${off.toFixed(2)} short of its line at ${where(a)}`);
  }

// Painted twice: two lines side by side within a hand's breadth. At the nose
// of a hatched zone its two outlines do run into one another.
const NOSES = [
  [1885.1, 335.0], // the median's, at its west end
  [1945.8, 299.8], // and at its east end
  [1900.7, 323.4], // the island chevrons'
  [1922.7, 266.1], // the loop's, at its upper end
  [1983.9, 269.5], // the east hatching's
];
const strokes = [
  ...lines,
  ...interchangeBars.map(({ points }) => ({ name: "bar", points })),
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
for (const { id, bars } of HATCHES)
  for (const bar of bars)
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
for (const { stations } of HATCHES.filter((z) => z.stations))
  for (const bar of stations)
    for (const [s, w] of bar) {
      const side = w > 0 ? "left" : "right";
      const foot = sideNodes(ring, placeAt(ring, stretch, s), side).foot[0];
      const over = Math.abs(w) - (Math.abs(foot) - 0.5);
      if (over > 0.05)
        faults.push(
          `${over.toFixed(2)} into the gutter at ${where(at([s, w]))}`,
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

const inArea = ([x, z]) =>
  AREA.reduce((odd, [ax, az], i) => {
    const [bx, bz] = AREA[(i + 1) % AREA.length];
    return az > z !== bz > z && x < ax + ((z - az) / (bz - az)) * (bx - ax)
      ? !odd
      : odd;
  }, false);
const gap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const length = (points) =>
  points.reduce((sum, p, i) => (i ? sum + gap(p, points[i - 1]) : 0), 0);
/** The place s metres along a polyline. */
function along(points, s) {
  for (let i = 1; i < points.length; i++) {
    const d = gap(points[i - 1], points[i]);
    if (s <= d || i === points.length - 1)
      return points[i - 1].map(
        (v, c) => v + (points[i][c] - v) * Math.min(1, s / (d || 1)),
      );
    s -= d;
  }
}
const heading = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]);
const turned = (a, b) =>
  Math.abs(((((b - a) * 180) / Math.PI + 540) % 360) - 180);

// One source: what lies in the area was all laid from the scan.
for (const l of all)
  if (!l.from && l.points.some((p, i) => i && inArea(along(l.points, 0.5))))
    if (inArea(l.points[l.points.length >> 1]))
      faults.push(`${l.name}: another source at ${where(l.points[0])}`);

// Smooth: no line turns more than 8 degrees between one metre and the next,
// but for the painted corners of the side street and the point where the
// loop's gore runs into the lane line.
const TURN = 8;
const CORNERS = [
  [1847.5, 343.6],
  [1855.7, 338.7],
  [1949.9, 289.2],
];
const drawn = lines.filter((l) => l.points.some(inArea));
for (const { name, points } of drawn) {
  const total = length(points);
  let worst = 0,
    there;
  for (let s = 1; s <= total - 1; s += 0.25) {
    const [a, b, c] = [s - 1, s, s + 1].map((d) => along(points, d));
    if (!inArea(b) || CORNERS.some((p) => gap(p, b) < 3)) continue;
    const t = turned(heading(a, b), heading(b, c));
    if (t > worst) [worst, there] = [t, b];
  }
  if (worst > TURN)
    faults.push(`${name}: turns ${worst.toFixed(0)} deg/m at ${where(there)}`);
}

// Continuous: where one line stops and another goes on the same way, they
// meet, and meet straight. Dashes are meant to be apart.
const ends = drawn
  .filter((l) => length(l.points) > 7)
  .flatMap(({ points }, line) =>
    [points, [...points].reverse()].map((p) => ({
      line,
      p: p[0],
      // Pointing out of the line, past its end.
      out: heading(along(p, Math.min(2, length(p))), p[0]),
    })),
  );
for (const a of ends)
  for (const b of ends) {
    if (a.line >= b.line || !inArea(a.p)) continue;
    const d = gap(a.p, b.p);
    if (d > 4) continue;
    const bend = turned(a.out + Math.PI, b.out);
    if (d <= 0.15) {
      if (bend > TURN && bend < 35 && !CORNERS.some((p) => gap(p, a.p) < 1))
        faults.push(`a kink of ${bend.toFixed(0)} deg at ${where(a.p)}`);
    } else {
      const off = turned(a.out, heading(a.p, b.p));
      if (bend < 12 && d * Math.sin((off * Math.PI) / 180) < 0.5 && off < 90)
        faults.push(`a gap of ${d.toFixed(2)} at ${where(a.p)}`);
    }
  }

// On the paint: the raw readings of the scan lie on the lines.
const spread = [];
for (const [id, samples] of Object.entries(scan.samples)) {
  const offs = samples
    .filter(inArea)
    .map((p) => Math.min(...drawn.map((l) => away(p, l.points))))
    .sort((a, b) => a - b);
  if (offs.length < 4) continue;
  spread.push(...offs);
  const most = offs[Math.floor(offs.length * 0.9)];
  if (most > 0.1)
    faults.push(`${id}: a tenth of the scan lies over ${most.toFixed(2)} off`);
}
spread.sort((a, b) => a - b);

// Bar by bar too: the middle of each bar's paint, as the scan shows it, lies
// within 0.08 m of a bar.
const bars = HATCHES.flatMap((z) => z.bars);
const barSpread = [];
for (const [id, samples] of Object.entries(scan.barSamples)) {
  const offs = samples
    .map((p) => Math.min(...bars.map((bar) => away(p, bar))))
    .sort((a, b) => a - b);
  barSpread.push(...offs);
  const most = offs[Math.floor(offs.length * 0.9)];
  if (!offs.length) faults.push(`${id}: no bar was read off the scan`);
  else if (most > 0.08)
    faults.push(
      `${id}: a tenth of the bar readings lie over ${most.toFixed(2)} off`,
    );
}
barSpread.sort((a, b) => a - b);

assert(!faults.length, `${faults.length} faults\n` + faults.join("\n"));
console.log(
  "museum paint ok, scan to line median",
  spread[spread.length >> 1].toFixed(3),
  "95%",
  spread[Math.floor(spread.length * 0.95)].toFixed(3),
  "bars",
  barSpread[barSpread.length >> 1].toFixed(3),
  barSpread[Math.floor(barSpread.length * 0.95)].toFixed(3),
  "of",
  barSpread.length,
);
