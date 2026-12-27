// Lays the outlines and hatching round the museum of art again from
// tools/survey-traces/museum.json, and writes only those into
// public/ring-survey.json. Needs no scan. Run it after survey_photo.py:
//
//   node tools/museum_paint.mjs
//
// survey_photo.py cut paint off where the drawn sides end, at whole points, so
// that outlines stopped metres short of their hatching. Here a line is cut
// exactly at that limit, and not at all where the interchange paves beyond it.
// The hatching also stops at the gutter and short of the crossings.
import { readFileSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
registerHooks({
  resolve: (name, context, next) =>
    next(/^\.{1,2}\/[a-z0-9/]+$/.test(name) ? name + ".ts" : name, context),
});
const { roadNetwork } = await import("../src/elevation.ts");
const { onSurveyCurve, placeAt, sideNodes, lengthOf } =
  await import("../src/survey.ts");
const { inPolygon } = await import("../src/network.ts");
const read = (name) => JSON.parse(readFileSync(name));
const FILE = "public/ring-survey.json";
const world = read("public/world.json"),
  book = read(FILE),
  trace = read("tools/survey-traces/museum.json"),
  museum = read("src/road-data/interchange.json");
const { ring } = roadNetwork(
  world,
  read("public/profile.json"),
  book.stretches,
);
const { stretch } = ring.survey.runs[0],
  data = book.stretches[0],
  total = lengthOf(stretch);
const EDGE = 10.4 - 0.25; // as survey_photo.py
const GUTTER = 0.5;
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const length = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

// --- the strip the trace was read off, as tools/survey_strip.py lays it ------
function strip() {
  const [first, last] = [527, 578],
    MARGIN = 45;
  const p = world.road.slice(first - 6, last + 7),
    dense = [];
  for (let s = 1; s < p.length - 2; s++) {
    const [p0, p1, p2, p3] = p.slice(s - 1, s + 3);
    const [d0, d1, d2] = [
      [p0, p1],
      [p1, p2],
      [p2, p3],
    ].map(([a, b]) => ((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2) ** 0.25);
    const [t1, t2] = [0, 1].map((end) =>
      [0, 1].map((k) =>
        end
          ? ((p2[k] - p1[k]) / d1 -
              (p3[k] - p1[k]) / (d1 + d2) +
              (p3[k] - p2[k]) / d2) *
            d1
          : ((p1[k] - p0[k]) / d0 -
              (p2[k] - p0[k]) / (d0 + d1) +
              (p2[k] - p1[k]) / d1) *
            d1,
      ),
    );
    for (let i = 0; i < 200; i++) {
      const t = i / 200;
      dense.push(
        [0, 1].map(
          (k) =>
            p1[k] +
            t1[k] * t +
            (-3 * p1[k] + 3 * p2[k] - 2 * t1[k] - t2[k]) * t * t +
            (2 * p1[k] - 2 * p2[k] + t1[k] + t2[k]) * t * t * t,
        ),
      );
    }
  }
  dense.push(p.at(-2));
  const run = [0];
  for (let i = 1; i < dense.length; i++)
    run.push(run[i - 1] + length(dense[i - 1], dense[i]));
  const at = (v) => {
    let best = 0;
    dense.forEach((q, i) => {
      if (length(q, world.road[v]) < length(dense[best], world.road[v]))
        best = i;
    });
    return run[best];
  };
  const line = [];
  for (let s = at(first) - MARGIN, i = 0; s < at(last) + MARGIN; s += 0.5) {
    while (i < run.length - 2 && run[i + 1] < s) i++;
    const t = Math.max(0, Math.min(1, (s - run[i]) / (run[i + 1] - run[i])));
    line.push(mix(dense[i], dense[i + 1], t));
  }
  const normal = line.map((_, i) => {
    const a = line[Math.max(0, i - 1)],
      b = line[Math.min(line.length - 1, i + 1)];
    const long = length(a, b);
    return [(b[1] - a[1]) / long, -(b[0] - a[0]) / long];
  });
  return ([s, w]) => {
    const u = Math.max(0, Math.min((s + MARGIN) / 0.5, line.length - 1.001)),
      i = Math.floor(u);
    const q = mix(line[i], line[i + 1], u - i),
      n = mix(normal[i], normal[i + 1], u - i);
    return [q[0] + n[0] * w, q[1] + n[1] * w];
  };
}
const toMap = strip();

// --- the game's own frame ----------------------------------------------------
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
  );
  let w = 0;
  for (let i = 0; i < 60; i++) {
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
    s += (0.7 * (x * d - b * z)) / det;
    w += (0.7 * (a * z - c * x)) / det;
  }
  if (length(map([s, w]), q) > 0.05) throw new Error("no station for " + q);
  return [s, w];
}

/** Whether paint may lie here: on the drawn sides, or on the interchange. */
const paved = (p) =>
  p[0] < total - 0.4 &&
  (Math.abs(p[1]) < EDGE || inPolygon(...map(p), museum.outline));
/** The run of a dense line that may be painted, cut exactly at its ends. */
function cut(points) {
  const from = points.findIndex(paved);
  if (from < 0) return [];
  const edge = (inside, outside) => {
    for (let i = 0; i < 20; i++) {
      const m = mix(inside, outside, 0.5);
      if (paved(m)) inside = m;
      else outside = m;
    }
    return inside;
  };
  let to = from;
  while (to + 1 < points.length && paved(points[to + 1])) to++;
  return [
    ...(from ? [edge(points[from], points[from - 1])] : []),
    ...points.slice(from, to + 1),
    ...(to + 1 < points.length ? [edge(points[to], points[to + 1])] : []),
  ];
}
/** Fewer points for the same line, and never more than 4 m apart. */
function thin(p) {
  if (p.length < 3) return p;
  const a = p[0],
    b = p.at(-1),
    e = [b[0] - a[0], b[1] - a[1]];
  let k = 0,
    most = -1;
  p.forEach((q, i) => {
    const d =
      Math.abs(e[0] * (q[1] - a[1]) - e[1] * (q[0] - a[0])) /
      (Math.hypot(...e) || 1);
    if (d > most) [most, k] = [d, i];
  });
  if (most < 0.02) {
    if (length(a, b) <= 4) return [a, b];
    k = p.length >> 1;
  }
  return [...thin(p.slice(0, k + 1)).slice(0, -1), ...thin(p.slice(k))];
}
const round = (p) => p.map((v) => Math.round(v * 100) / 100);
/** Points a metre apart along a traced polyline, its corners kept. */
const dense = (points) =>
  points.flatMap((a, i) => {
    if (!i) return [a];
    const b = points[i - 1],
      n = Math.max(1, Math.ceil(length(a, b)));
    return Array.from({ length: n }, (_, k) => mix(b, a, (k + 1) / n));
  });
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

// --- the outlines ------------------------------------------------------------
const OUTLINES = [
  "rampMergeRight",
  "goreLeft",
  "goreRight",
  "loopLeft",
  "loopIsland",
  "r137NorthLeft",
  "r137MedianLeft",
];
const lines = data.paint.lines;
const changed = [];
for (const name of OUTLINES) {
  const q = trace.lines.find((l) => l.name === name);
  const along = dense(q.points).map(toMap);
  const share = lines.map((l) => {
    const on = dense(l.points).map(map);
    return on.filter((p) => away(p, along) < 0.5).length / on.length;
  });
  const i = share.indexOf(Math.max(...share));
  if (share[i] < 0.6) throw new Error("no line for " + name);
  const points = thin(cut(along.map(station))).map(round);
  lines[i] = { ...lines[i], points };
  changed.push(i);
}
// Two more end where the hatching of the crossing's corner does.
const zebra = data.paint.zebras;
const stripes = zebra
  .filter((z) => z.id.startsWith("zebra"))
  .flatMap((z) => z.bars.map((b) => ({ half: z.barM / 2, on: b.map(map) })));
const clearOf = (p, half) =>
  stripes.every((s) => away(p, s.on) > s.half + half);
/** The longest part of a dense line that keeps off the crossings. */
function offCrossings(points, half) {
  let best = [],
    run = [];
  for (const p of points) {
    if (clearOf(map(p), half)) run.push(p);
    else run = [];
    if (run.length > best.length) best = run;
  }
  return best;
}
const fineRun = (points) =>
  points.flatMap((a, i) => {
    if (!i) return [a];
    const b = points[i - 1],
      n = Math.max(1, Math.ceil(length(a, b) / 0.05));
    return Array.from({ length: n }, (_, k) => mix(b, a, (k + 1) / n));
  });
lines.forEach((l, i) => {
  if (!dense(l.points).some((p) => !clearOf(map(p), 0.1))) return;
  const on = dense(l.points).map(map);
  if (!on.some(([x, z]) => z > 125 && z < 145)) return; // the museum's crossing
  const points = thin(offCrossings(fineRun(l.points), 0.1)).map(round);
  lines[i] = { ...l, points };
  changed.push(i);
});

// --- hatching, from one border towards the other ------------------------------
function bars(q) {
  const along = q.dir.map((v) => v / Math.hypot(...q.dir));
  const u = [0];
  for (let i = 1; i < q.from.length; i++)
    u.push(u[i - 1] + length(q.from[i - 1], q.from[i]));
  const out = [];
  for (let d = q.start ?? 0.6; d < u.at(-1); d += q.pitchM) {
    const i = Math.max(
      1,
      u.findIndex((v) => v >= d),
    );
    const p = mix(q.from[i - 1], q.from[i], (d - u[i - 1]) / (u[i] - u[i - 1]));
    let best;
    for (let j = 1; j < q.to.length; j++) {
      const m = q.to[j - 1],
        e = [q.to[j][0] - m[0], q.to[j][1] - m[1]],
        det = along[0] * -e[1] + along[1] * e[0];
      if (Math.abs(det) < 1e-9) continue;
      const t = ((m[0] - p[0]) * -e[1] + (m[1] - p[1]) * e[0]) / det,
        v = (along[0] * (m[1] - p[1]) - along[1] * (m[0] - p[0])) / det;
      if (t > 0.15 && v >= 0 && v <= 1 && (best === undefined || t < best))
        best = t;
    }
    if (best === undefined) continue;
    const bar = cut(
      Array.from({ length: 41 }, (_, k) =>
        station(
          toMap([
            p[0] + (along[0] * best * k) / 40,
            p[1] + (along[1] * best * k) / 40,
          ]),
        ),
      ),
    );
    if (bar.length > 1) out.push([bar[0], bar.at(-1)]);
  }
  return out;
}
const long = ([a, b]) => length(map(a), map(b));
const middle = ([a, b]) => map(mix(a, b, 0.5));
// Where the interchange's own hatching takes over, the survey's stops.
const theirs = museum.paint.lines
  .filter((l) => l.widthM >= 0.3)
  .map((l) => l.points);
for (const [id, clear] of [
  ["hatch-gore", 0.9],
  ["hatch-r137", 1.3],
  ["chevron-merge-b", 0.9],
]) {
  const i = zebra.findIndex((z) => z.id === id);
  zebra[i] = {
    ...zebra[i],
    bars: bars(trace.hatches.find((h) => h.id === id))
      .filter(
        (b) =>
          (id.startsWith("chevron") || long(b) >= 0.5) &&
          theirs.every((t) => away(middle(b), t) > clear),
      )
      .map((b) => b.map(round)),
  };
}

// Beside the kerb and at the crossings.
const drawn = lines.map((l) => dense(l.points).map(map));
for (const id of [
  "hatch-south-left",
  "hatch-north-left",
  "hatch-north-right",
]) {
  const i = zebra.findIndex((z) => z.id === id);
  const half = zebra[i].barM / 2;
  const kept = zebra[i].bars.flatMap((bar) => {
    let points = fineRun(bar).filter(([s, w]) => {
      const side = w > 0 ? "left" : "right";
      const foot = sideNodes(ring, placeAt(ring, stretch, s), side).foot[0];
      return Math.abs(w) <= Math.abs(foot) - GUTTER + 0.01;
    });
    points = offCrossings(points, half);
    if (points.length < 2) return [];
    const out = [points[0], points.at(-1)].map(round);
    const touches = out.some((p) => drawn.some((l) => away(map(p), l) <= 0.33));
    return long(out) >= 0.5 && touches ? [out] : [];
  });
  zebra[i] = { ...zebra[i], bars: kept };
}

// --- written in place, the rest of the file byte for byte ---------------------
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
const splice = ([a, b], value) => {
  const out = python(value).replaceAll("],[", "],\n[");
  const same = JSON.stringify(JSON.parse(text.slice(a, b)));
  if (same !== JSON.stringify(value))
    text = text.slice(0, a) + out + text.slice(b);
};
for (const z of zebra) {
  const at = text.indexOf(`"id":${JSON.stringify(z.id)}`);
  splice(array(text, text.indexOf('"bars":', at) + 7), z.bars);
}
const paint = text.indexOf('"paint":');
for (const i of [...new Set(changed)]) {
  let at = text.indexOf('"lines":', paint);
  for (let k = 0; k <= i; k++) at = text.indexOf('"points":', at + 1);
  splice(array(text, at + 9), lines[i].points);
}
writeFileSync(FILE, text);
console.log("laid", new Set(changed).size, "lines");
