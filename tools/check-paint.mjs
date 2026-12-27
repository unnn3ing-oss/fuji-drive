// Paint of the north junction: no solid lines crossing or doubled, nothing left
// showing under an orange line, nothing solid or hatched in a lane, guides ending on lines.
import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { CatmullRomCurve3, Vector3 } from "three/webgpu";
import { registerHooks } from "node:module";
registerHooks({
  resolve: (name, context, next) =>
    next(/^\.{1,2}\/[a-z0-9/]+$/.test(name) ? name + ".ts" : name, context),
});
const {
  makePath,
  half,
  onOtherRoad,
  inPolygon,
  flat,
  laneDividerAt,
  roadEdge,
} = await import("../src/network.ts");
const { trafficModel } = await import("../src/traffic.ts");
const { northPaint, ringCovered, ringSpans } =
  await import("../src/northpaint.ts");
const {
  snapLines,
  paintedIntervals,
  crossingBarCenters,
  LINES,
  roadPaint,
  arrowPolygons,
} = await import("../src/roadpaint.ts");
const { NORTH } = await import("../src/rules.ts");
const { TRACED } = await import("../src/northdata.ts");

// Check the actual road-marking mesh at uneven sample intervals. A missing
// segment (junction) must clip paint without restarting the 5+5 m pattern.
assert.equal(LINES.centre.width, 0.15);
assert.equal(LINES.lane.dash, 6);
assert.equal(LINES.lane.gap, 9);
assert.deepEqual(paintedIntervals(3, 5, LINES.centre), [[0, 2]]);
assert.deepEqual(paintedIntervals(8, 6, LINES.centre), [[2, 6]]);
assert.deepEqual(paintedIntervals(0, 18, LINES.lane), [
  [0, 6],
  [15, 18],
]);
const straight = makePath(
  "ring",
  [0, 3, 8, 12, 17].map((x) => new Vector3(x, x / 10, 0)),
);
const collect = (keep) => {
  const paint = roadPaint(() => {
    throw new Error("path paint must use road rows");
  }, 0.023);
  paint.pathLine(
    straight,
    (i) => laneDividerAt(straight, i) ?? 0,
    LINES.centre,
    keep,
  );
  const geometry = paint.geometry(),
    p = geometry.getAttribute("position");
  const x = new Set();
  for (let i = 0; i < p.count; i++) {
    x.add(Math.round(p.getX(i) * 1e6) / 1e6 || 0);
    assert(Math.abs(Math.abs(p.getZ(i)) - 0.075) < 1e-6);
    assert(Math.abs(p.getY(i) - (p.getX(i) / 10 + 0.023)) < 1e-6);
  }
  geometry.dispose();
  return [...x].sort((a, b) => a - b);
};
assert.deepEqual(
  collect(() => true),
  [0, 3, 5, 10, 12, 15],
);
assert.deepEqual(
  collect((i) => i !== 1),
  [0, 3, 10, 12, 15],
);
const loop = makePath(
  "ring",
  [
    [0, 0],
    [8, 0],
    [8, 8],
    [0, 8],
  ].map(([x, z]) => new Vector3(x, 0, z)),
  true,
);
const closing = roadPaint(() => 0);
closing.pathLine(
  loop,
  () => 0,
  LINES.centre,
  (i) => i === 3,
);
const closure = closing.geometry().getAttribute("position");
assert(closure.count > 0, "closed ring paints its final segment");
assert(
  Math.min(
    ...Array.from({ length: closure.count }, (_, i) => closure.getZ(i)),
  ) < 0.1,
);
const centres = crossingBarCenters(-3.3, 3.3, 0.45, 0.5);
assert.equal(centres.length, 7);
assert(Math.abs(centres[0] + centres.at(-1)) < 1e-6);
assert.equal(arrowPolygons("LS").length, 4);

// An asymmetric lane must put the separating line and outer line on its
// corresponding cross-section coordinates, not on the old fixed centre.
const section = straight.sections[0].crossSection;
section.pavedLeftM = 4;
section.pavedRightM = 3;
section.leftSide = [{ type: "shoulder", widthM: 0.5 }];
section.rightSide = [{ type: "shoulder", widthM: 0.5 }];
section.lanes[0].widthM = 3;
section.lanes[1].widthM = 3;
assert.equal(laneDividerAt(straight, 0), 0.5);
const variable = roadPaint(() => 0);
variable.pathLine(straight, (i) => roadEdge(straight, i, 1) - 0.4, LINES.edge);
const edgeVertices = variable.geometry().getAttribute("position");
for (let i = 0; i < edgeVertices.count; i++)
  assert(Math.abs(edgeVertices.getZ(i) + 3.6) <= 0.075001);

const world = JSON.parse(readFileSync("public/world.json", "utf8"));
const V = ([x, z]) => new Vector3(x, 0, z);
const sample = (coords, closed) => {
  const curve = new CatmullRomCurve3(coords.map(V), closed);
  curve.arcLengthDivisions = 16000;
  const n = closed
    ? Math.round(curve.getLength() / 3)
    : Math.ceil(curve.getLength() / 3);
  const pts = curve.getSpacedPoints(n);
  if (closed) pts.pop();
  return pts;
};
const ring = makePath("ring", sample(world.road, true), true);
const [bridge, slip, stub, bypass] = [
  ["bridge", world.bridge],
  ["slip", world.edges[0].pts],
  ["stub", world.edges[1].pts],
  ["bypass", world.edges[2].pts],
].map(([id, pts]) => makePath(id, sample(pts, false)));
const paths = [ring, bridge, slip, stub, bypass];
const centers = world.nodes.map((n) => V([n.x, n.z]));
const node = centers[0];
const closest = (p) =>
  ring.pts.reduce((b, q, i) => (flat(q, p) < flat(ring.pts[b], p) ? i : b), 0);
ring.northStation = ring.stations[closest(node)];
const flow = trafficModel(
  ring,
  [],
  0,
  {
    from: closest(bypass.pts[0]),
    to: closest(centers[2]),
    direction: 1,
    pts: bypass.pts,
  },
  {
    at: closest(node),
    bridge,
    stub,
    fork: closest(bypass.pts[0]),
    south: { x: world.nodes[1].x, z: world.nodes[1].z },
    join: closest(centers[2]),
    slip,
  },
);

const paint = northPaint(paths, node);
const gap = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
const near = ([x, z]) => Math.hypot(x - node.x, z - node.z) < 110;
const white = snapLines(paint.solid, 0.6).map((s) => s.points);
// An open zone's missing side is another of the white lines, not a chord here.
paint.zones.forEach(({ outline, closed }) =>
  white.push(closed ? [...outline, outline[0]] : outline),
);
// The ring's and the bridge's own edge lines, as world.ts and bridgework.ts
// lay them, their segments chained into lines.
const run = (segment) => {
  const last = white[white.length - 1];
  if (last && gap(last[last.length - 1], segment[0]) < 0.01)
    last.push(segment[1]);
  else white.push(segment);
};
const spans = ringSpans(ring),
  areas = [NORTH.paving];
for (const s of [-1, 1]) {
  const at = (i) => ring.pts[i].clone().addScaledVector(ring.side[i], s * 3.3);
  const open = ring.pts.map(
    (_, i) =>
      !onOtherRoad(at(i), ring, paths) &&
      !areas.some((o) => inPolygon(at(i).x, at(i).z, o)),
  );
  for (let i = 0; i < ring.pts.length - 1; i++)
    if (open[i] && open[i + 1] && !ringCovered(spans, s, i))
      run([at(i), at(i + 1)].map((p) => [p.x, p.z]));
}
for (const w of [-3.25, 3.25])
  for (let i = 0; i < bridge.pts.length - 1; i++) {
    if (i < TRACED.bridge.eased) continue;
    run(
      [i, i + 1].map((k) => {
        const p = bridge.pts[k].clone().addScaledVector(bridge.side[k], w);
        return [p.x, p.z];
      }),
    );
  }

// Only what is near the junction is looked at.
white.splice(0, white.length, ...white.filter((l) => l.some(near)));

const dist = ([x, z], [a, b], [c, d]) => {
  const u = c - a,
    v = d - b;
  const t = Math.min(
    1,
    Math.max(0, ((x - a) * u + (z - b) * v) / (u * u + v * v || 1)),
  );
  return Math.hypot(x - a - u * t, z - b - v * t);
};
const toLine = (p, line) =>
  Math.min(...line.slice(1).map((b, i) => dist(p, line[i], b)));
/** The nearest place to p on a line. */
const foot = (p, line) => {
  let best = Infinity,
    found;
  line.slice(1).forEach(([c, d], i) => {
    const [a, b] = line[i],
      u = c - a,
      v = d - b;
    const t = Math.min(
      1,
      Math.max(0, ((p[0] - a) * u + (p[1] - b) * v) / (u * u + v * v || 1)),
    );
    const q = [a + u * t, b + v * t];
    if (gap(p, q) < best) [best, found] = [gap(p, q), q];
  });
  return found;
};
/** Points every `step` metres along a line. */
const walk = (line, step = 0.25) =>
  line.slice(1).flatMap((b, i) => {
    const a = line[i],
      n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step) || 1;
    return Array.from({ length: n + 1 }, (_, k) => [
      a[0] + ((b[0] - a[0]) * k) / n,
      a[1] + ((b[1] - a[1]) * k) / n,
    ]);
  });
const ends = (line) => [line[0], line[line.length - 1]];
const faults = [];
const fault = (what, p) => {
  if (!faults.some((f) => f.what === what && gap(f.p, p) < 2))
    faults.push({ what, p: p.map((v) => +v.toFixed(1)) });
};

// Solid white lines neither cross nor run doubled. Lines may meet at an end.
for (let i = 0; i < white.length; i++)
  for (let j = 0; j < white.length; j++) {
    if (i === j) continue;
    for (const p of walk(white[i])) {
      if (!near(p)) continue;
      // Clear of where either line starts or stops.
      if ([...ends(white[i]), ...ends(white[j])].some((e) => gap(e, p) < 1.6))
        continue;
      if (toLine(p, white[j]) < 0.35) fault(`lines ${i} and ${j} touch`, p);
    }
  }
// Orange lies on top: what it covers of the white is cut away, the scan's white
// line along the worn orange one up the north-east arm included.
{
  const { buildPaint } = await import("../src/paintdraw.ts");
  const { paintData } = await import("../src/northpaint.ts");
  const made = buildPaint(paintData(), () => 0);
  const triangles = [made.traced, made.faded, made.edge].flatMap((g) => {
    const p = g.getAttribute("position"),
      c = g.getAttribute("color");
    return Array.from({ length: p.count / 3 }, (_, n) => ({
      t: [0, 1, 2].map((k) => [p.getX(n * 3 + k), p.getZ(n * 3 + k)]),
      orange: c.getZ(n * 3) < 0.15 && c.getX(n * 3) > 0.6,
    }));
  });
  const [amber, others] = [true, false].map((v) =>
    triangles.filter((tri) => tri.orange === v),
  );
  assert(amber.length > 100 && others.length > 1000, "paint not looked at");
  const cells = new Map();
  for (const { t } of amber) {
    const [xs, zs] = [0, 1].map((c) => t.map((q) => Math.floor(q[c])));
    for (let i = Math.min(...xs); i <= Math.max(...xs); i++)
      for (let j = Math.min(...zs); j <= Math.max(...zs); j++) {
        if (!cells.has(`${i} ${j}`)) cells.set(`${i} ${j}`, []);
        cells.get(`${i} ${j}`).push(t);
      }
  }
  /** Inside a triangle by more than a millimetre. */
  const within = (p, t) => {
    const d = [0, 1, 2].map((i) => {
      const a = t[i],
        b = t[(i + 1) % 3];
      return (
        ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) /
        gap(a, b)
      );
    });
    return d.every((v) => v > 1e-3) || d.every((v) => v < -1e-3);
  };
  for (const { t } of others) {
    const n = Math.min(
      40,
      Math.ceil(Math.max(...t.map((q, i) => gap(q, t[(i + 1) % 3]))) / 0.05),
    );
    for (let i = 0; i <= n; i++)
      for (let j = 0; i + j <= n; j++) {
        const p = [0, 1].map(
          (k) =>
            t[0][k] +
            ((t[1][k] - t[0][k]) * i + (t[2][k] - t[0][k]) * j) / (n || 1),
        );
        const found = cells.get(`${Math.floor(p[0])} ${Math.floor(p[1])}`);
        if (found?.some((o) => within(p, o))) fault("white on orange", p);
      }
  }
}
// The lake walk stays off the ring's carriageway, edge line included.
for (const p of walk(NORTH.walk.inner, 0.5))
  if (
    Math.min(...ring.pts.map((q) => Math.hypot(q.x - p[0], q.z - p[1]))) < 3.45
  )
    fault("walk on the ring road", p);
// A guide meets a line at its ends; it does not run along one.
for (const [k, guide] of paint.guides.entries())
  for (const p of walk(guide))
    if (
      ends(guide).every((e) => gap(e, p) > 2) &&
      [...white, ...paint.orange].some((l) => toLine(p, l) < 0.2) &&
      walk(guide, 0.5).filter((q) =>
        [...white, ...paint.orange].some((l) => toLine(q, l) < 0.2),
      ).length > 8
    )
      fault(`guide ${k} runs along a line`, p);
// Nothing solid or hatched within a lane's 1.4 m either side. Where the scan
// shows a narrower lane, paint on both sides, the car keeps to its middle.
const NARROWEST = 2.3; // m between the lines: a car is 1.7 to 1.8 m wide
const lanes = Object.values(flow.lanes).filter((l) =>
  l.pts.some((p) => near([p.x, p.z])),
);
const solid = [
  ...white,
  ...paint.bars,
  ...paint.orange,
  ...paint.dashed,
  ...paint.zones.flatMap(({ outline }) =>
    // The inside of each zone, a point every half metre.
    Array.from({ length: 80 * 80 }, (_, k) => [
      node.x - 20 + (k % 80) / 2,
      node.z - 20 + Math.floor(k / 80) / 2,
    ])
      .filter((p) => inPolygon(...p, outline))
      .map((p) => [p, p]),
  ),
];
let least = Infinity;
for (const lane of lanes) {
  const line = lane.pts.map((p) => [p.x, p.z]);
  for (const stroke of solid)
    for (const p of walk(stroke)) {
      if (!near(p)) continue;
      const d = toLine(p, line);
      least = Math.min(least, d);
      if (d >= 1.38) continue;
      const [x, z] = foot(p, line),
        u = (x - p[0]) / d,
        v = (z - p[1]) / d;
      let across = Infinity;
      for (const other of solid)
        other.slice(1).forEach((b, i) => {
          const a = other[i],
            c = b[0] - a[0],
            e = b[1] - a[1],
            turn = u * e - v * c;
          if (Math.abs(turn) < 1e-9) return;
          const s = ((a[0] - x) * e - (a[1] - z) * c) / turn,
            t = ((a[0] - x) * v - (a[1] - z) * u) / turn;
          if (s > 0 && t >= 0 && t <= 1) across = Math.min(across, s);
        });
      const width = d + across;
      if (width > 2.9 || width < NARROWEST || d < width / 2 - 0.2)
        fault(`paint in lane ${lane.id}`, p);
    }
}
// Guides start and end beside a line or a zone, and keep off hatching. How far
// short of it the outermost dash stops is measured in the scan, end by end.
// The two far ends are as the owner moved the lines beside them (decided
// 2026-12-26): 0.51 m at (1628.8, 541.5) and 1.47 m at (1625.4, 546.8), where
// the scan measures 0.25 and 1.06.
const SHORT = [
  [0.64, 0.51],
  [1.1, 1.47],
];
for (const [k, guide] of paint.guides.entries()) {
  for (const [i, e] of ends(guide).entries()) {
    const short = Math.min(
      ...[...white, ...paint.solid, ...paint.orange].map((l) => toLine(e, l)),
    );
    if (Math.abs(short - SHORT[k][i]) > 0.1)
      fault(`guide ${k} ends ${short.toFixed(2)} m from a line`, e);
  }
  for (const p of walk(guide))
    for (const { outline } of paint.zones)
      if (
        inPolygon(...p, outline) &&
        toLine(p, [...outline, outline[0]]) > 0.15
      )
        fault(`guide ${k} crosses hatching`, p);
}
// Hatch bars stay between their line and the gravel kerb.
for (const bar of paint.bars)
  for (const p of walk(bar))
    if (inPolygon(...p, NORTH.gravel)) fault("bar over the kerb", p);
for (const [i, a] of paint.bars.entries())
  for (const b of paint.bars.slice(i + 1))
    if (Math.min(...walk(a, 0.1).map((p) => dist(p, ...b))) < 0.5)
      fault("bars run together", a[0]);
// Arrows, letters, chevrons, dashes and bars are clean shapes of their real
// size, not outlines of the scan's bright patches: few corners, no ragged
// edges, no splinters. Sizes in metres: [least, most] length and breadth.
const SIZES = {
  arrow: [
    [3.5, 6.2],
    [0.3, 2.4],
  ],
  letter: [
    [0.2, 5],
    [0.1, 1.15],
  ],
  chevron: [
    [2.2, 2.9],
    [2.1, 2.75],
  ],
  dash: [
    [0.7, 1.4],
    [0.12, 0.36],
  ],
  bar: [
    [0.35, 6.5],
    [0.15, 1.1],
  ],
  nose: [
    [0.2, 10],
    [0.1, 5.1],
  ],
  piece: [
    [0.8, 5.5],
    [0.15, 2.6],
  ],
};
const CORNERS = { arrow: 60, letter: 400, chevron: 12, dash: 4, bar: 24 };
const shapes = paint.shapes.map((s) =>
  Array.isArray(s) ? { outline: s[0], holes: [] } : s,
);
const span = (points, u, v) => {
  const at = points.map(([x, z]) => x * u + z * v);
  return Math.max(...at) - Math.min(...at);
};
/** Length and breadth of the narrowest box around the points. */
const extent = (points) => {
  let best = [Infinity, Infinity];
  for (let k = 0; k < 90; k++) {
    const u = Math.cos((k * Math.PI) / 90),
      v = Math.sin((k * Math.PI) / 90);
    const [a, b] = [span(points, u, v), span(points, -v, u)];
    if (a * b < best[0] * best[1]) best = [Math.max(a, b), Math.min(a, b)];
  }
  return best;
};
/** Corners where a short edge turns one way and the next turns back. */
const ragged = (points) => {
  const m = points.length;
  const turn = points.map((p, i) => {
    const a = points[(i + m - 1) % m],
      b = points[(i + 1) % m];
    const [u, v, x, y] = [p[0] - a[0], p[1] - a[1], b[0] - p[0], b[1] - p[1]];
    return {
      by: Math.atan2(u * y - v * x, u * x + v * y),
      edge: Math.hypot(x, y),
    };
  });
  return turn.filter(({ by, edge }, i) => {
    const next = turn[(i + 1) % m];
    return (
      edge < 0.2 &&
      by * next.by < 0 &&
      Math.min(Math.abs(by), Math.abs(next.by)) > 0.12
    );
  }).length;
};
const solidWhite = paint.solid;
for (const { kind, outline } of shapes) {
  const [long, broad] = extent(outline);
  const size = SIZES[kind];
  if (!size) fault("shape of no known kind", outline[0]);
  else if (
    long < size[0][0] ||
    long > size[0][1] ||
    broad < size[1][0] ||
    broad > size[1][1]
  )
    fault(`${kind} of ${long.toFixed(2)} x ${broad.toFixed(2)} m`, outline[0]);
  if (outline.length > (CORNERS[kind] ?? 40))
    fault(`${kind} of ${outline.length} corners`, outline[0]);
  if (kind !== "letter" && ragged(outline) > 2)
    fault(`ragged ${kind}`, outline[0]);
  // A sliver along a line that is drawn already. The slow-down dashes really
  // lie beside the edge lines.
  if (
    kind !== "dash" &&
    solidWhite.some((l) => outline.every((p) => toLine(p, l) < 0.3))
  )
    fault(`${kind} doubles a line`, outline[0]);
}
// No shape lies on another. Chevrons touch the dashes beside them, and the
// dashes of two lanes each other, by up to 0.08 m² in the scan as well.
{
  const STEP = 0.05,
    owner = new Map(),
    shared = new Map();
  shapes.forEach(({ outline, holes }, id) => {
    const [xs, zs] = [0, 1].map((c) => outline.map((p) => p[c]));
    for (
      let i = Math.floor(Math.min(...xs) / STEP);
      i * STEP < Math.max(...xs);
      i++
    )
      for (
        let j = Math.floor(Math.min(...zs) / STEP);
        j * STEP < Math.max(...zs);
        j++
      ) {
        const p = [(i + 0.5) * STEP, (j + 0.5) * STEP];
        if (!inPolygon(...p, outline)) continue;
        if (holes.some((h) => inPolygon(...p, h))) continue;
        const cell = `${i},${j}`,
          other = owner.get(cell);
        if (other === undefined) owner.set(cell, id);
        else {
          const pair = `${other},${id}`,
            seen = shared.get(pair) ?? { p, n: 0 };
          seen.n++;
          shared.set(pair, seen);
        }
      }
  });
  for (const [pair, { p, n }] of shared) {
    const [a, b] = pair.split(",").map((id) => shapes[id].kind);
    if (n * STEP * STEP > ([a, b].includes("dash") ? 0.1 : 0.02))
      fault(`${b} over ${a}`, p);
  }
}
assert(paint.bars.length > 5, "no hatched band");

if (process.argv[2])
  writeFileSync(
    process.argv[2],
    JSON.stringify({
      white,
      orange: paint.orange,
      guides: paint.guides,
      zones: paint.zones,
      bars: paint.bars,
      lanes: lanes.map((l) => l.pts.map((p) => [p.x, p.z])),
      names: lanes.map((l) => l.id),
      kerbs: [NORTH.gravel, ...NORTH.islands],
      faults,
    }),
  );
assert.deepEqual(faults, [], `${faults.length} paint faults`);
console.log("paint ok", {
  lines: white.length,
  bars: paint.bars.length,
  closestToLane: +least.toFixed(2),
});

// The flexible posts south of the bridge stand in the hatched zones, not in a lane.
{
  const { SOUTH } = await import("../src/rules.ts");
  const { inPolygon } = await import("../src/network.ts");
  for (const [t, w] of SOUTH.posts.flat())
    assert.ok(
      SOUTH.hatches.some((h) => inPolygon(t, w, h.outline)),
      `post at t ${t}, w ${w} stands outside the hatched zones`,
    );
}
