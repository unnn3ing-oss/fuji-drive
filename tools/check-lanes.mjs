// AI cars against the paint, over the whole map: on every lane they may take, a
// car's body keeps clear of solid lines, hatched zones and raised islands, and
// left of the middle of the road; and in a long run every car waits at the
// painted stop lines and crosses them only on green, or after a full halt where
// there is no signal.
//   node tools/check-lanes.mjs [lanes.json]   check these lanes instead
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { CatmullRomCurve3, Vector3 } from "three/webgpu";
import { registerHooks } from "node:module";
registerHooks({
  resolve: (name, context, next) =>
    next(/^\.{1,2}\/[a-z0-9/]+$/.test(name) ? name + ".ts" : name, context),
});
const { lift, roadNetwork } = await import("../src/elevation.ts");
const { makePath, raiseDeck, flat, inPolygon, onOtherRoad, roadPoint } =
  await import("../src/network.ts");
const { northPaint, ringCovered, ringSpans } =
  await import("../src/northpaint.ts");
const {
  edgeLineAt,
  inSurvey,
  lengthOf,
  locate,
  onSurvey,
  placeAt,
  surveyedStop,
} = await import("../src/survey.ts");
const { route137Section, ROUTE137_NORTH } =
  await import("../src/crosssection.ts");
const { northDistance } = await import("../src/network.ts");
const { TRACED } = await import("../src/northdata.ts");
const { INTERCHANGE } = await import("../src/interchange.ts");
const { SPECS, extent } = await import("../src/vehicles.ts");
const { trafficModel, placeOn } = await import("../src/traffic.ts");
const {
  NORTH,
  SOUTH,
  SIGNALS,
  CROSSINGS,
  NO_PASSING,
  fromSouth,
  setback,
  span,
} = await import("../src/rules.ts");

const read = (name) => JSON.parse(readFileSync("public/" + name));
const map = read("world.json"),
  profile = read("profile.json");
const { ring, links, centers } = roadNetwork(
  map,
  profile,
  JSON.parse(readFileSync("public/ring-survey.json")).stretches,
);
const curve = new CatmullRomCurve3(
  map.bridge.map(([x, z]) => new Vector3(x, 0, z)),
);
const bridge = makePath(
  "bridge",
  curve.getSpacedPoints(Math.ceil(curve.getLength() / 3)),
);
lift(bridge.pts, profile.paths.bridge);
raiseDeck(bridge.pts, map.abutments);
const [slip, stub, bypass] = links,
  paths = [ring, bridge, ...links],
  n = ring.pts.length;
const closest = (p) =>
  ring.pts.reduce((b, q, i) => (flat(q, p) < flat(ring.pts[b], p) ? i : b), 0);
const at = ([x, z]) => closest({ x, z });
const node = closest(centers[0]),
  southNode = closest(centers[1]);
const onRing = (i, w) => {
  const p = roadPoint(ring, ((i % n) + n) % n, w);
  return [p.x, p.z];
};

// The solid paint, as [from, to, half its width, what it is].
const solid = [];
const line = (points, half, what) =>
  points.slice(1).forEach((b, i) => solid.push([points[i], b, half, what]));
const banned = new Set(NO_PASSING.flatMap(([a, b]) => span(at(a), at(b), n)));
const spans = ringSpans(ring);
const zones = Object.entries(NORTH.zones).map(([k, o]) => ["zone " + k, o]);
for (const [k, o] of SOUTH.hatches.entries())
  zones.push([
    "south zone " + k,
    o.outline.map((p) => fromSouth(centers[1], p)),
  ]);
for (const [k, o] of [...NORTH.islands, NORTH.gravel].entries())
  zones.push(["island " + k, o]);
const pads = [NORTH.paving, SOUTH.pad.map((p) => fromSouth(centers[1], p))];
const inPads = ([x, z]) => pads.some((o) => inPolygon(x, z, o));
for (let i = 0; i < n; i++) {
  if (ringCovered(spans, 0, i)) continue;
  const j = (i + 1) % n,
    d = northDistance(ring, ring.stations[i]);
  const wide = d < ROUTE137_NORTH.wideToM + ROUTE137_NORTH.taperM;
  for (const s of [-1, 1]) {
    // Route 137's second lane has its edge line farther out.
    const edge = (k) =>
      wide && s > 0
        ? route137Section(northDistance(ring, ring.stations[k])).edgeLineM
        : edgeLineAt(ring, k, s);
    const [a, b] = [onRing(i, edge(i)), onRing(j, edge(j))];
    if (
      [a, b].some(
        (p) => inPads(p) || onOtherRoad({ x: p[0], z: p[1] }, ring, paths),
      )
    )
      continue;
    // Past the museum's forks the survey paints no line at this place.
    const row = !wide && ring.survey.rows[i];
    const painted =
      !row?.k ||
      row.stretch.paint[s > 0 ? "left" : "right"].some(
        ([from, to]) => row.s >= from && row.s <= to,
      );
    line([a, b], 0.075, painted ? "ring edge" : "unpainted ring edge");
  }
  if (inPads(onRing(i, 0)) || inPads(onRing(j, 0))) continue;
  if (banned.has(i) && !inSurvey(ring, i))
    line([onRing(i, 0), onRing(j, 0)], 0.075, "ring centre");
  if (wide && d < ROUTE137_NORTH.wideToM)
    line(
      [onRing(i, ROUTE137_NORTH.dividerM), onRing(j, ROUTE137_NORTH.dividerM)],
      0.075,
      "route 137 lane line",
    );
}
for (const { stretch } of ring.survey.runs)
  for (const [a, b] of stretch.paint.centre) {
    if (b - a < 8) continue; // a dash
    const count = Math.ceil(b - a);
    line(
      Array.from({ length: count + 1 }, (_, k) => {
        const s = Math.min(a + ((b - a) * k) / count, lengthOf(stretch));
        const p = onSurvey(ring, placeAt(ring, stretch, s), 0, 0);
        return [p.x, p.z];
      }),
      0.075,
      "surveyed centre",
    );
  }
for (let i = TRACED.bridge.eased; i < bridge.pts.length - 1; i++) {
  if (flat(bridge.pts[i], centers[1]) < 72) continue;
  for (const [w, half] of [
    [-3.25, 0.075],
    [0, 0.15],
    [3.25, 0.075],
  ])
    line(
      [i, i + 1].map((k) => {
        const p = roadPoint(bridge, k, w);
        return [p.x, p.z];
      }),
      half,
      "bridge line",
    );
}
const south = (points) => points.map((p) => fromSouth(centers[1], p));
line(south(SOUTH.curve(SOUTH.centre)), 0.15, "south centre");
line(
  south([
    [-46, SOUTH.left],
    [SOUTH.stopLine, SOUTH.left],
  ]),
  0.075,
  "south left-turn line",
);
const paint = northPaint(paths, centers[0]);
// Where the road is surveyed its paint is the survey's alone: the junction's
// long lines up Route 137 must not run on over it.
const doubled = [...paint.orange, ...paint.dashed, ...paint.solid]
  .flat()
  .filter(([x, z]) => {
    const i = closest({ x, z });
    const row = ring.survey.rows[i];
    // Within its length, but for the last two metres, where the lines meet.
    return (
      flat({ x, z }, ring.pts[i]) < 9 &&
      !!row &&
      locate(row.stretch, x, z).s < lengthOf(row.stretch) - 2
    );
  });
assert.deepEqual(doubled.slice(0, 4), [], `${doubled.length} points doubled`);
for (const l of paint.solid) line(l, 0.075, "north line");
for (const [a, b] of paint.orange) line([a, b], 0.15, "north orange");
for (const l of paint.dashed) line(l, 0.075, "north lane line");

// What the survey does paint along the museum, where the ramp's lane leaves
// the ring and comes back: its solid lines, however they run.
for (const { stretch } of ring.survey.runs) {
  if (stretch.id !== "old-r21-500-577") continue;
  const { lines, curve, hatch } = stretch.paint;
  const at = ([s, w]) => {
    const p = onSurvey(ring, placeAt(ring, stretch, s), w, 0);
    return [p.x, p.z];
  };
  for (const points of [...lines.map((l) => l.points), curve]) {
    const run = points
      .slice(1)
      .reduce(
        (d, [a, b], k) => d + Math.hypot(a - points[k][0], b - points[k][1]),
        0,
      );
    if (run >= 8) line(points.map(at), 0.075, "museum line");
  }
  for (const shape of hatch)
    line([...shape, shape[0]].map(at), 0, "museum hatching");
}

// The lanes.
const flow = trafficModel(
  ring,
  SIGNALS.map((p) => {
    const index = at(p);
    const crossings = CROSSINGS.map(at);
    return {
      index,
      setback: setback(index, crossings, n).map(
        (metres, k) =>
          surveyedStop(ring, index, k ? -1 : 1) ?? Math.round(metres / 3) * 3,
      ),
    };
  }),
  closest({ x: -384, z: -321 }),
  {
    from: closest(bypass.pts[0]),
    to: closest(slip.pts.at(-1)),
    direction: 1,
    pts: bypass.pts,
    road: bypass,
  },
  {
    at: node,
    bridge,
    stub,
    fork: closest(bypass.pts[0]),
    south: { x: map.nodes[1].x, z: map.nodes[1].z },
    join: closest(slip.pts.at(-1)),
    slip,
  },
);
const given = process.argv[2] && JSON.parse(readFileSync(process.argv[2]));
const lanes = given
  ? Object.entries(given)
  : Object.entries(flow.lanes).map(([id, l]) => [
      id,
      // As the cars drive them, a place every 0.5 m.
      Array.from({ length: Math.ceil(l.at.at(-1) / 0.5) }, (_, k) => {
        const { pos } = placeOn(l, k / 2);
        return [pos.x, pos.z];
      }),
    ]);

const CELL = 8,
  cells = new Map();
const cell = (x, z) => Math.floor(x / CELL) * 100000 + Math.floor(z / CELL);
for (const s of solid) {
  const [[a, b], [c, d]] = s;
  const steps = Math.ceil(Math.hypot(c - a, d - b) / 4) || 1;
  const keys = new Set();
  for (let k = 0; k <= steps; k++)
    keys.add(cell(a + ((c - a) * k) / steps, b + ((d - b) * k) / steps));
  for (const key of keys) {
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(s);
  }
}
const HALF = Math.max(...Object.values(SPECS).map((s) => s.width)) / 2;
const bodies = Object.keys(SPECS).map((id) => extent(id));
const LONG = Math.max(...bodies.map((b) => (b.rear - b.front) / 2));
/** Whether a segment passes within `half` of a car's outline. */
function meets([a, b, half], [x, z], [u, v]) {
  // Along the car and across it.
  const own = ([p, q]) => [
    (p - x) * u + (q - z) * v,
    (p - x) * v - (q - z) * u,
  ];
  const [p, q] = [own(a), own(b)];
  let from = 0,
    to = 1;
  for (const [k, size] of [
    [0, LONG + half],
    [1, HALF + half],
  ]) {
    const d = q[k] - p[k];
    if (Math.abs(d) < 1e-9) {
      if (Math.abs(p[k]) > size) return false;
      continue;
    }
    const s = (-size - p[k]) / d,
      t = (size - p[k]) / d;
    from = Math.max(from, Math.min(s, t));
    to = Math.min(to, Math.max(s, t));
  }
  return from < to;
}

// OSM draws a few corners of the ring as bends of 3 to 6 m radius, tighter than
// any car can steer (about 4.5 m to its outer wheel). What a car overhangs
// there says nothing about its lane; within 15 m of them, where the lane is
// eased round, its paint is listed, not judged. How it turns is judged anywhere.
const heading = (i) => {
  const [a, b] = [
    ring.pts[((i % n) + n) % n],
    ring.pts[(((i + 1) % n) + n) % n],
  ];
  return Math.atan2(b.z - a.z, b.x - a.x);
};
const SHARP = 28; // degrees in 3 m
const corners = ring.pts.filter((_, i) => {
  if (ringCovered(spans, 0, i) || flat(ring.pts[i], centers[1]) < 40)
    return false;
  const turn = Math.abs(heading(i) - heading(i - 1)) % (2 * Math.PI);
  return (Math.min(turn, 2 * Math.PI - turn) * 180) / Math.PI > SHARP;
});
const excused = [];
const faults = [];
const fault = (lane, what, p, anywhere) => {
  if (
    !anywhere &&
    corners.some((c) => Math.hypot(c.x - p[0], c.z - p[1]) < 15)
  ) {
    if (!excused.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 25))
      excused.push(p.map(Math.round));
    return;
  }
  if (
    !faults.some(
      (f) =>
        f.lane === lane &&
        f.what === what &&
        Math.hypot(f.p[0] - p[0], f.p[1] - p[1]) < 12,
    )
  )
    faults.push({ lane, what, p: p.map((v) => +v.toFixed(1)) });
};
let places = 0;
for (const [id, pts] of lanes) {
  const run = [0];
  for (let i = 1; i < pts.length; i++)
    run.push(
      run[i - 1] +
        Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]),
    );
  let hint;
  for (let s = 0, i = 1; s < run.at(-1); s += 0.75) {
    while (run[i] < s) i++;
    const t = (s - run[i - 1]) / (run[i] - run[i - 1] || 1);
    const [a, b] = [pts[i - 1], pts[i]];
    const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1,
      way = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    places++;
    const near = new Set();
    for (const i of [-4, 4])
      for (const j of [-4, 4])
        for (const o of cells.get(cell(p[0] + i, p[1] + j)) ?? []) near.add(o);
    // The ramp's lane is judged by what is painted where it forks and merges;
    // the other lanes keep to the lines the sections give, as before.
    const skip = id === "ramp21" ? "unpainted ring edge" : "museum";
    for (const o of near)
      if (!o[3].startsWith(skip) && meets(o, p, way))
        fault(id, "on " + o[3].replace("unpainted ", ""), p);
    for (const [what, outline] of zones) {
      if (Math.hypot(outline[0][0] - p[0], outline[0][1] - p[1]) > 260)
        continue;
      for (const f of [-1, 0, 1])
        for (const g of [-1, 1]) {
          const q = [
            p[0] + way[0] * LONG * f + way[1] * HALF * g,
            p[1] + way[1] * LONG * f - way[0] * HALF * g,
          ];
          if (inPolygon(q[0], q[1], outline)) fault(id, "on " + what, p);
        }
    }
    // Keep left: along a two-way road the car stays on its own side.
    if (inPads(p)) continue;
    const [x, z] = p;
    const search = (path, from) => {
      let best = from ?? 0,
        gap = Infinity;
      const [lo, hi] =
        from === undefined ? [0, path.pts.length] : [from - 8, from + 9];
      for (let k = lo; k < hi; k++) {
        const m = ((k % path.pts.length) + path.pts.length) % path.pts.length;
        const d = flat(path.pts[m], { x, z });
        if (d < gap) [best, gap] = [m, d];
      }
      return [best, gap];
    };
    hint ??= {};
    for (const road of [ring, bridge]) {
      let [k, gap] = search(road, hint[road.id]);
      if (gap > 20) [k, gap] = search(road);
      hint[road.id] = k;
      if (gap > 5.5 || (road === ring && ringCovered(spans, 0, k))) continue;
      const side = road.side[k];
      const along = way[1] * side.x - way[0] * side.z;
      if (Math.abs(along) < 0.9) continue;
      const w = (x - road.pts[k].x) * side.x + (z - road.pts[k].z) * side.z;
      if (w * Math.sign(along) < HALF)
        fault(id, "over the middle of the " + road.id, p);
    }
  }
}
// No lane turns harder than a car can steer (about 3.8 m to its middle), and
// one goes on where and as the last one ended: a car never flips or jumps.
const MOST = 15, // degrees per metre
  JOINT = 4; // degrees, from one lane to the next
const degrees = ([a, b], [c, d]) =>
  (Math.abs(Math.atan2(a * d - b * c, a * c + b * d)) * 180) / Math.PI;
if (!given) {
  const facing = (l, s) => {
    const { pos, forward } = placeOn(l, s);
    return { p: [pos.x, pos.z], way: [forward.x, forward.z] };
  };
  for (const l of Object.values(flow.lanes)) {
    const end = l.at.at(-1);
    let last = facing(l, 0);
    for (let s = 0.25; s <= end; s += 0.25) {
      const now = facing(l, s);
      const moved = Math.hypot(now.p[0] - last.p[0], now.p[1] - last.p[1]);
      const turn = degrees(last.way, now.way) / Math.max(moved, 0.1);
      if (turn > MOST) fault(l.id, "turns too sharply", now.p, true);
      last = now;
    }
    last = facing(l, end);
    for (const next of l.next) {
      // Off the map's edge south of the bridge cars vanish and come back.
      if (l.id === "south" && next.id === "north") continue;
      const now = facing(next, 0);
      const turn = degrees(last.way, now.way),
        jump = Math.hypot(now.p[0] - last.p[0], now.p[1] - last.p[1]);
      if (turn > JOINT || jump > 0.1)
        fault(`${l.id} to ${next.id}`, "joins with a jerk", now.p, true);
    }
  }
}
// One way means one way: no lane runs against an arrow painted under it. The
// arrows are those read off the scan, along the ring and the arm by the museum.
const arrows = [];
for (const { stretch } of ring.survey.runs)
  for (const { at: a, to: b } of stretch.paint.arrows ?? [])
    arrows.push(
      [a, b].map(([s, w]) => {
        const p = onSurvey(ring, placeAt(ring, stretch, s), w, 0);
        return [p.x, p.z];
      }),
    );
for (const { at: a, to: b } of INTERCHANGE.paint.arrows) arrows.push([a, b]);
assert(arrows.length >= 14, `only ${arrows.length} painted arrows`);
for (const [a, b] of arrows) {
  const long = Math.hypot(b[0] - a[0], b[1] - a[1]),
    way = [(b[0] - a[0]) / long, (b[1] - a[1]) / long];
  for (const [id, pts] of lanes)
    for (let i = 1; i < pts.length; i++) {
      const [p, q] = [pts[i - 1], pts[i]];
      if (Math.hypot(p[0] - a[0], p[1] - a[1]) > 1.2) continue;
      const run = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      if (((q[0] - p[0]) * way[0] + (q[1] - p[1]) * way[1]) / run < -0.7)
        fault(id, "against a painted arrow", a, true);
    }
}

// The old route 21 S-curve by the museum is one way north (places along it,
// read off the ring): southbound traffic takes the ramp under Route 137.
const SCURVE = [
  [2001.4, 196.7],
  [1944.5, 240.1],
  [1922.0, 269.2],
  [1919.0, 299.2],
];
if (!given)
  for (const [x, z] of SCURVE) {
    const k = closest({ x, z }),
      [a, b] = [ring.pts[k], ring.pts[k + 1]];
    const l = flat(a, b),
      way = [(b.x - a.x) / l, (b.z - a.z) / l]; // southbound
    let northbound = 0;
    for (const [id, pts] of lanes)
      for (let i = 1; i < pts.length; i++) {
        const [p, q] = [pts[i - 1], pts[i]];
        if (Math.hypot(p[0] - x, p[1] - z) > 5) continue;
        const run = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
        const along = ((q[0] - p[0]) * way[0] + (q[1] - p[1]) * way[1]) / run;
        if (along > 0.5)
          fault(id, "southbound on the one-way S-curve", p, true);
        if (along < -0.5) northbound++;
      }
    assert(northbound, `no northbound lane by ${x}, ${z}`);
  }

console.log({
  lanes: lanes.length,
  places,
  solid: solid.length,
  tightCorners: excused,
});
if (given) {
  console.log(faults);
  assert.deepEqual(
    faults,
    [],
    `${faults.length} places where cars leave their lanes`,
  );
  process.exit();
}

// Stop lines, and what a car must see to cross one.
const strokes = [
  ["north-east arm", NORTH.stops.northEast, false],
  ["ring leg", NORTH.stops.leg, true],
  ["slip road", NORTH.stops.slip, undefined],
  [
    "south, off the bridge",
    south([
      [SOUTH.stopLine, 1.2],
      [SOUTH.stopLine, 8.9],
    ]),
    false,
  ],
  [
    "south, towards the bridge",
    south([
      [SOUTH.northStop, -3.4],
      [SOUTH.northStop, 1.3],
    ]),
    false,
  ],
  ...SOUTH.sideStop.map((k, i) => {
    const j = southNode + Math.round(k / 3),
      left = i ? -1 : 1;
    return [
      "south ring arm " + i,
      [onRing(j, 0.15 * left), onRing(j, 3.3 * left)],
      true,
    ];
  }),
  ...SIGNALS.flatMap((p) => {
    const index = at(p);
    return setback(index, CROSSINGS.map(at), n).map((metres, k) => {
      const direction = k ? -1 : 1;
      const surveyed = surveyedStop(ring, index, direction),
        back = surveyed ?? metres;
      const j =
        index - direction * (surveyed ? back / 3 : Math.round(back / 3));
      /** Between road points, for a line measured in metres. */
      const on = (w) => {
        const [a, b] = [Math.floor(j), Math.floor(j) + 1].map((i) =>
          onRing(i, w),
        );
        return a.map((v, i) => v + (b[i] - v) * (j - Math.floor(j)));
      };
      return [
        `signal ${p} way ${direction}`,
        [on(0.1 * direction), on(3.2 * direction)],
        false,
      ];
    });
  }),
];
/** Metres along a lane at which a stroke lies across it. */
function crossing(l, [a, b]) {
  const u = b[0] - a[0],
    v = b[1] - a[1];
  const beyond = (p) => (p.x - a[0]) * v - (p.z - a[1]) * u;
  const inside = (p) => ((p.x - a[0]) * u + (p.z - a[1]) * v) / (u * u + v * v);
  for (let i = 1; i < l.pts.length; i++) {
    const [p, q] = [l.pts[i - 1], l.pts[i]],
      [d, e] = [beyond(p), beyond(q)];
    if (d * e > 0 || d === e) continue;
    const t = d / (d - e),
      m = inside(p.clone().lerp(q, t));
    if (m > -0.1 && m < 1.1) return l.at[i - 1] + (l.at[i] - l.at[i - 1]) * t;
  }
}
const lines = new Map(Object.values(flow.lanes).map((l) => [l, []]));
for (const [what, stroke, phase] of strokes) {
  let seen = 0;
  for (const [l, list] of lines) {
    const s = crossing(l, stroke);
    if (s === undefined) continue;
    // Its own way only: the line lies on the left of those it stops.
    list.push({ what, s, phase });
    seen++;
  }
  assert(seen, "no lane meets the stop line: " + what);
}
const halts = {},
  slowest = flow.cars.map(() => Infinity);
let crossed = 0;
const passed = new Set();
const fromRamp = {}; // where the cars go on from the ramp under Route 137
const reach = flow.cars.map((c) => {
  const { front, rear } = extent(c.model);
  return (rear - front) / 2;
});
for (let step = 0; step < 60 * 900; step++) {
  const before = flow.cars.map((c) => [
    c.lane,
    c.s,
    [c.pos.x, c.pos.z],
    [c.forward.x, c.forward.z],
  ]);
  flow.advance(1 / 60, []);
  flow.cars.forEach((c, i) => {
    const [l, s, [x, z], way] = before[i];
    const moved = Math.hypot(c.pos.x - x, c.pos.z - z);
    if (
      step &&
      moved < 2 &&
      degrees(way, [c.forward.x, c.forward.z]) > MOST * moved + JOINT
    )
      fault(c.lane.id, "a car swings round", [x, z], true);
    if (c.lane !== l) {
      if (l.id === "ramp21")
        fromRamp[c.lane.id] = (fromRamp[c.lane.id] ?? 0) + 1;
      slowest[i] = Infinity;
      return;
    }
    for (const o of lines.get(l)) {
      const [d, e] = [o.s - s - reach[i], o.s - c.s - reach[i]];
      if (e < 4 && e > -0.2) slowest[i] = Math.min(slowest[i], c.speed);
      if (c.speed < 0.1 && e < 1.6 && e > -reach[i] * 2) {
        const h = (halts[o.what] ??= {
          count: 0,
          least: Infinity,
          most: -Infinity,
        });
        h.count++;
        h.least = Math.min(h.least, e);
        h.most = Math.max(h.most, e);
      }
      if (!(d > 0 && e <= 0)) continue;
      crossed++;
      passed.add(o.what);
      if (o.phase === undefined) {
        if (slowest[i] > 0.2)
          fault(l.id, "ran the stop line: " + o.what, [c.pos.x, c.pos.z]);
      } else if (flow.phase(o.phase) === "red")
        fault(l.id, "ran the red: " + o.what, [c.pos.x, c.pos.z]);
      slowest[i] = Infinity;
    }
  });
}
for (const [what] of strokes)
  if (!halts[what] && !passed.has(what))
    faults.push({ what: "nobody came to " + what, p: [0, 0] });
for (const [what, { least, most }] of Object.entries(halts))
  if (least < 0 || most > 1.5)
    faults.push({
      what: `waits ${least.toFixed(2)} to ${most.toFixed(2)} m from ${what}`,
      p: [0, 0],
    });
console.table(
  Object.fromEntries(
    Object.entries(halts).map(([k, h]) => [
      k,
      { least: +h.least.toFixed(2), most: +h.most.toFixed(2) },
    ]),
  ),
);
console.log({ crossed, fromRamp }, faults);
assert.deepEqual(
  faults,
  [],
  `${faults.length} places where cars break the paint`,
);
for (const id of ["throughF", "inF"])
  assert(fromRamp[id] > 0, "no car came down the ramp into " + id);

// The ramp under Route 137 is level with the ring lane at both ends, and what
// stands on the deck above does not stop the cars on it.
{
  const { ramp21 } = flow.lanes;
  const { deck } = await import("../src/rampway.ts");
  const end = ramp21.at.at(-1);
  let steepest = 0;
  for (let s = 0.5; s < end; s += 0.5) {
    const [a, b] = [placeOn(ramp21, s - 0.5).pos, placeOn(ramp21, s).pos];
    steepest = Math.max(steepest, Math.abs(b.y - a.y) / flat(a, b));
  }
  assert(steepest < 0.08, "the ramp lane climbs " + steepest);
  for (const l of [flow.lanes.ringF, ramp21])
    for (const next of l.next) {
      const step = next.pts[0].y - l.pts.at(-1).y;
      assert(Math.abs(step) < 0.02, `a step of ${step} m from ${l.id}`);
    }
  // Under the bore the lane lies where the deck does.
  const under = deck(130);
  let at = 0;
  for (let s = 0; s < end; s += 0.5)
    if (
      flat(placeOn(ramp21, s).pos, under) < flat(placeOn(ramp21, at).pos, under)
    )
      at = s;
  const lane = placeOn(ramp21, at).pos;
  assert(flat(lane, under) < 0.3 && Math.abs(lane.y - under.y) < 0.05);
  const [car, ...rest] = flow.cars;
  const after = (height) => {
    for (const c of rest)
      Object.assign(c, { lane: flow.lanes.ringB, s: 100, speed: 0, halt: 1e9 });
    Object.assign(car, {
      lane: ramp21,
      plan: flow.lanes.throughF,
      s: at - 12,
      speed: 7,
      halt: 0,
      ...placeOn(ramp21, at - 12),
    });
    const there = placeOn(ramp21, at).pos.clone();
    there.y += height;
    for (let i = 0; i < 60 * 8; i++) flow.advance(1 / 60, [there]);
    return { speed: car.speed, past: car.s - at };
  };
  // A car's body and a walker's eyes above the ramp, then above Route 137.
  for (const height of [0.65, 1.7]) {
    const stopped = after(height);
    assert(stopped.speed < 0.1 && stopped.past < -4, "drove into the player");
  }
  for (const height of [6, 7.2])
    assert(after(height).past > 10, "stopped for the deck above");
}
console.log("lanes ok");
