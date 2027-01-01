// Lays the paint round the museum of art into the game's two sets of data,
// from tools/survey-traces/museum-paint-traced.json (tools/museum_trace.py).
// Needs no scan:
//
//   node tools/museum_paint.mjs
//
// Inside AREA that file is the only source: whatever else is there in
// public/ring-survey.json and src/road-data/interchange.json is taken out.
// Run it again after survey_photo.py or interchange.py. What lies on the
// interchange's paving goes into its file, in map coordinates; the rest into
// the road survey, in metres along and across.
import { readFileSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
registerHooks({
  resolve: (name, context, next) =>
    next(/^\.{1,2}\/[a-z0-9/]+$/.test(name) ? name + ".ts" : name, context),
});
const { roadNetwork } = await import("../src/elevation.ts");
const { onSurveyCurve, placeAt, lengthOf } = await import("../src/survey.ts");
const { inPolygon } = await import("../src/network.ts");
const read = (name) => JSON.parse(readFileSync(name));
const FILE = "public/ring-survey.json",
  OTHER = "src/road-data/interchange.json";
const book = read(FILE),
  museum = read(OTHER),
  traced = read("tools/survey-traces/museum-paint-traced.json");
const { ring } = roadNetwork(
  read("public/world.json"),
  read("public/profile.json"),
  book.stretches,
  read("public/ring-align.json"),
);
const { stretch } = ring.survey.runs[0],
  total = lengthOf(stretch),
  paint = book.stretches[0].paint;

/** The ground whose paint comes from the trace and from nowhere else. */
const AREA = read("tools/survey-traces/museum-paint.json").area;
const within = ([x, z]) => inPolygon(x, z, AREA);
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const length = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const dense = (points, step = 1) =>
  points.flatMap((a, i) => {
    if (!i) return [a];
    const b = points[i - 1],
      n = Math.max(1, Math.ceil(length(a, b) / step));
    return Array.from({ length: n }, (_, k) => mix(b, a, (k + 1) / n));
  });

// --- the survey's frame ------------------------------------------------------
const map = ([s, w]) => {
  const { x, z } = onSurveyCurve(ring, placeAt(ring, stretch, s), w);
  return [x, z];
};
const coarse = [];
for (let s = 0; s <= total; s++) coarse.push([s, map([s, 0])]);
/** [s, w] of a map place. */
function station(q) {
  let [s] = coarse.reduce((a, b) =>
      length(b[1], q) < length(a[1], q) ? b : a,
    ),
    w = 0;
  for (let i = 0; i < 80; i++) {
    const f = map([s, w]),
      ds = map([s + 0.05, w]),
      dw = map([s, w + 0.05]);
    const [a, c, b, d] = [
      (ds[0] - f[0]) / 0.05,
      (ds[1] - f[1]) / 0.05,
      (dw[0] - f[0]) / 0.05,
      (dw[1] - f[1]) / 0.05,
    ];
    const det = a * d - b * c,
      x = q[0] - f[0],
      z = q[1] - f[1];
    s += (0.6 * (x * d - b * z)) / det;
    w += (0.6 * (a * z - c * x)) / det;
    s = Math.max(0, Math.min(total, s));
  }
  if (!(length(map([s, w]), q) < 0.03)) throw new Error("no station for " + q);
  return [s, w].map((v) => Math.round(v * 1000) / 1000);
}
const round = (p) => p.map((v) => Math.round(v * 1000) / 1000);

// --- take the old paint out --------------------------------------------------
const MINE = "museum"; // marks what this script wrote, to be laid anew
/** The runs of a line that lie outside the area, given its place on the map. */
function outside(points, at) {
  if (!dense(points).some((p) => within(at(p)))) return [points];
  const fine = dense(points, 0.1),
    runs = [];
  let run = [];
  for (const p of fine) {
    if (!within(at(p))) run.push(p);
    else {
      if (run.length) runs.push(run);
      run = [];
    }
  }
  if (run.length) runs.push(run);
  return runs
    .filter((r) => r.length > 5)
    .map((r) => {
      // The line's own points, with the cut ends.
      const a = fine.indexOf(r[0]),
        b = fine.indexOf(r.at(-1));
      const kept = points.filter((p) => {
        const i = fine.findIndex((q) => length(p, q) < 1e-9);
        return i > a && i < b;
      });
      return [r[0], ...kept, r.at(-1)].map(round);
    });
}
const middle = (points, at) => at(points[Math.floor((points.length - 1) / 2)]);
const gone = (points, at) =>
  within(
    points.length === 2
      ? mix(at(points[0]), at(points[1]), 0.5)
      : middle(points, at),
  );

for (const key of ["lines", "arrows"]) {
  paint[key] = paint[key].filter((l) => l.from !== MINE);
  museum.paint[key] = museum.paint[key].filter((l) => l.from !== MINE);
}
paint.zebras = paint.zebras.filter((z) => !z.id.startsWith("museum-"));
paint.lines = paint.lines.flatMap((l) =>
  outside(l.points, map).map((points) => ({ ...l, points })),
);
if (paint.curve.length && paint.curve.some((p) => within(map(p))))
  paint.curve = outside(paint.curve, map)[0] ?? [];
for (const key of ["hatch", "marks"])
  paint[key] = paint[key].filter((shape) => !shape.some((p) => within(map(p))));
paint.zebras = paint.zebras
  .map((z) => ({ ...z, bars: z.bars.filter((b) => !gone(b, map)) }))
  .filter((z) => z.bars.length);
paint.arrows = paint.arrows.filter((a) => !within(map(a.at)));
paint.stopLines = paint.stopLines.filter((l) => !gone(l, map));
paint.diamonds = paint.diamonds.filter((p) => !within(map(p)));
for (const key of ["centre", "blue", "left", "right"])
  for (const [a, b] of paint[key])
    for (let s = Math.max(0, a); s <= Math.min(total, b); s += 1)
      if (within(map([s, 0]))) throw new Error(`a ${key} span in the area`);

const flat = (p) => p;
const theirs = {
  lines: museum.paint.lines.flatMap((l) =>
    outside(l.points, flat).map((points) => ({ ...l, points })),
  ),
  arrows: museum.paint.arrows.filter((a) => !within(a.at)),
};

// --- lay the traced paint ----------------------------------------------------
/** Metres from a place to the area's edge. */
const fromEdge = (p) =>
  Math.min(
    ...AREA.map((a, i) => {
      const b = AREA[(i + 1) % AREA.length],
        u = b[0] - a[0],
        v = b[1] - a[1];
      const t = Math.max(
        0,
        Math.min(1, ((p[0] - a[0]) * u + (p[1] - a[1]) * v) / (u * u + v * v)),
      );
      return Math.hypot(p[0] - a[0] - u * t, p[1] - a[1] - v * t);
    }),
  );
// Where paint that stays was cut off.
const ends = [
  ...paint.lines.flatMap((l) => [l.points[0], l.points.at(-1)].map(map)),
  ...theirs.lines.flatMap((l) => [l.points[0], l.points.at(-1)]),
].filter((p) => fromEdge(p) < 0.3);
/** Whether the interchange paves a place. */
const theirGround = ([x, z]) => inPolygon(x, z, museum.outline);
/** Onto the paint that stays, where a new line meets its cut end. */
function joined(points) {
  for (const i of [0, points.length - 1]) {
    const end = ends.find((e) => length(e, points[i]) < 1.2);
    if (!end) continue;
    const from = points[i],
      d = [end[0] - from[0], end[1] - from[1]];
    let run = 0,
      last = from;
    points = [...points];
    const order = points.map((_, k) => (i ? points.length - 1 - k : k));
    for (const k of order) {
      const p = points[k];
      run += length(last, p);
      last = p;
      const t = Math.max(0, 1 - run / 6);
      points[k] = [p[0] + d[0] * t, p[1] + d[1] * t];
    }
  }
  return points;
}
/** A line cut where it passes onto or off the interchange's paving. */
function parts(points) {
  const fine = dense(points, 0.75);
  const side = fine.map(theirGround);
  // No scraps: a short visit stays with its neighbours.
  for (let i = 1; i < side.length; i++)
    if (side[i] !== side[i - 1]) {
      let j = i;
      while (j < side.length && side[j] === side[i]) j++;
      if (j - i < 5 && j < side.length) side.fill(side[i - 1], i, j);
    }
  const out = [];
  let from = 0;
  for (let i = 1; i <= side.length; i++)
    if (i === side.length || side[i] !== side[from]) {
      // Each part begins where the one before it ends: no gap between them.
      out.push({
        theirs: side[from],
        points: fine.slice(Math.max(0, from - 1), i),
      });
      from = i;
    }
  return out.filter((p) => p.points.length > 1);
}
// The tunnel paints its own from its mouth on.
const bore = read("src/road-data/oisaka.json");
const past = ([x, z]) =>
  (x - bore.origin[0]) * bore.direction[0] +
  (z - bore.origin[1]) * bore.direction[1] -
  bore.bore[0];
function mouth(points) {
  const i = points.findIndex((p) => past(p) > 0);
  if (i < 0) return points;
  if (!i) return [];
  const a = points[i - 1],
    cut = mix(a, points[i], -past(a) / (past(points[i]) - past(a)));
  return [...points.slice(0, i), cut];
}
for (const { widthM, points, dash } of traced.lines)
  for (const part of parts(mouth(dash ? points : joined(points)))) {
    if (part.theirs)
      theirs.lines.push({ widthM, points: part.points.map(round), from: MINE });
    else
      paint.lines.push({
        widthM,
        points: part.points.map(station),
        from: MINE,
      });
  }
const zebras = new Map();
for (const { zone, widthM, points } of traced.bars) {
  if (points.every(theirGround)) {
    theirs.lines.push({ widthM, points: points.map(round), from: MINE });
    continue;
  }
  const id = "museum-" + zone;
  if (!zebras.has(id)) zebras.set(id, { id, barM: widthM, bars: [] });
  zebras.get(id).bars.push(dense(points, 0.5).map(station));
}
paint.zebras = [...paint.zebras, ...zebras.values()];
for (const { at, to, ways } of traced.arrows) {
  if (theirGround(at) && theirGround(to))
    theirs.arrows.push({ at, to, from: MINE });
  else
    paint.arrows.push({ at: station(at), to: station(to), ways, from: MINE });
}

// --- written in place, the rest of the survey byte for byte ------------------
/** As Python writes it: whole numbers keep their ".0". */
const python = (v) =>
  Array.isArray(v)
    ? `[${v.map(python).join(",")}]`
    : v && typeof v === "object"
      ? `{${Object.entries(v)
          .map(([k, x]) => `${JSON.stringify(k)}:${python(x)}`)
          .join(",")}}`
      : typeof v === "number"
        ? Number.isInteger(v)
          ? v + ".0"
          : String(v)
        : JSON.stringify(v);
/** The text of the array that opens at `at`. */
function array(text, at) {
  let depth = 0;
  for (let i = at; i < text.length; i++) {
    if (text[i] === "[") depth++;
    if (text[i] === "]" && !--depth) return [at, i + 1];
  }
}
let text = readFileSync(FILE, "utf8");
const start = text.indexOf('"paint":');
for (const key of [
  "hatch",
  "zebras",
  "stopLines",
  "diamonds",
  "marks",
  "lines",
  "arrows",
  "curve",
]) {
  const found = text.indexOf(`"${key}":[`, start);
  const [a, b] = array(text, found + key.length + 3);
  if (
    JSON.stringify(JSON.parse(text.slice(a, b))) !== JSON.stringify(paint[key])
  )
    text =
      text.slice(0, a) +
      python(paint[key]).replaceAll("],[", "],\n[") +
      text.slice(b);
}
JSON.parse(text);
writeFileSync(FILE, text);
museum.paint = theirs;
writeFileSync(OTHER, JSON.stringify(museum) + "\n");
console.log({
  survey: { lines: paint.lines.length, zebras: paint.zebras.length },
  interchange: { lines: theirs.lines.length, arrows: theirs.arrows.length },
  joins: ends.length,
});
