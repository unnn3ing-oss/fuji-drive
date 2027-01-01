// The stretches of the ring laid out from the road scan: the game's geometry
// against the traced data, and the road elsewhere against the road without it.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { Vector3 } from "three/webgpu";
// The sources import each other without extensions, as the bundler allows.
registerHooks({
  resolve: (name, context, next) =>
    next(/^\.{1,2}\/[a-z0-9/]+$/.test(name) ? name + ".ts" : name, context),
});
const { roadNetwork, toY, groundModel, roadColliders } =
  await import("../src/elevation.ts");
const { roadEdge, roadPoint, sectionAtPoint, laneAtPoint } =
  await import("../src/network.ts");
const { roadPavement } = await import("../src/roadside.ts");
const { onSurvey, placeAt, sideNodes } = await import("../src/survey.ts");
const { sidewalkGeometry, surveyPaint } = await import("../src/sidewalks.ts");
const { route137Layout } = await import("../src/route137.ts");
const { drape, interchange, pavingHeight } =
  await import("../src/interchange.ts");
const { groundGeometry } = await import("../src/ground.ts");

const read = (name) => JSON.parse(readFileSync(name));
const map = read("public/world.json"),
  profile = read("public/profile.json"),
  // Read here as well, so that a fault in survey.ts cannot hide itself.
  book = read("public/ring-survey.json"),
  align = read("public/ring-align.json");
const LINE = 0.3, // metres, for the centre line and the kerbs
  HEIGHT = 0.1;
const { ring, links, centers } = roadNetwork(
    map,
    profile,
    book.stretches,
    align,
  ),
  { ring: before } = roadNetwork(map, profile, [], align);
const n = ring.pts.length;
// The stretches hold just these vertices of `road`, and no more.
assert.deepEqual(
  book.stretches.map((s) => s.vertices),
  [[500, 577]],
);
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
const covered = book.stretches.reduce((sum, s) => sum + s.rows.at(-1)[9], 0);
assert(outside > n - covered / 3 - 11, "only the stretches are surveyed");
/** The first piece of a stretch was traced to a painted centre line. */
const pilot = (stretch, s) => s <= stretch.pieces[0].s[1];
/** Values of a stretch's rows at s. */
function row(stretch, s) {
  const { rows, columns } = stretch;
  const i = Math.max(
      1,
      rows.findIndex((r) => r[9] >= s),
    ),
    [a, b] = [rows[i - 1], rows[i]],
    t = (s - a[9]) / (b[9] - a[9]);
  return Object.fromEntries(
    columns.map((name, k) => [name, a[k] + (b[k] - a[k]) * t]),
  );
}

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
    // Traffic keeps to the middle of the traced through lanes.
    const v = row(stretch, at.s);
    for (const [direction, name] of [
      [1, "left"],
      [-1, "right"],
    ]) {
      const middle = (v[name + "In"] + v[name + "Out"]) / 2,
        wide = Math.abs(v[name + "Out"] - v[name + "In"]);
      const lane = laneAtPoint(
        ring,
        i,
        direction,
        direction > 0 ? "forward" : "backward",
      );
      assert(Math.abs(lane - middle) < 0.01, `lane at ${at.s}: ${lane}`);
      const rough = stretch.provisional.some(
        ({ s }) => at.s > s[0] - 1 && at.s < s[1] + 1,
      );
      assert(wide > (rough ? 1.9 : 2.2), `lane ${wide} wide at ${at.s}`);
    }
    if (!pilot(stretch, at.s)) continue;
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
  const bend = (c.x - b.x) * (b.z - a.z) - (c.z - b.z) * (b.x - a.x);
  // A bend as traced is no kink: compare them per metre of road.
  const { stretch, s, k } = ring.survey.rows[i];
  const measured = k === 1 && !pilot(stretch, s);
  const around = [-3, 0, 3].map((d) => row(stretch, s + d));
  const crest = c.y - 2 * b.y + a.y,
    [p, q, r] = around.map((v) => v.altitude);
  assert(
    Math.abs(crest) < 0.03 ||
      (measured &&
        Math.abs(crest) < 0.045 &&
        Math.abs(crest - p + 2 * q - r) < 0.01),
    `kink in height at ${i}: ${crest}, measured ${p - 2 * q + r}`,
  );
  const curved = ([p, q, r]) => {
    const [u, v] = [
      Math.hypot(q.x - p.x, q.z - p.z),
      Math.hypot(r.x - q.x, r.z - q.z),
    ];
    const turn = (r.x - q.x) * (q.z - p.z) - (r.z - q.z) * (q.x - p.x);
    return (2 * turn) / (u * v * (u + v));
  };
  const traced = measured ? curved(around) : 0;
  assert(
    Math.abs(bend) / 9 < 0.09 ||
      (traced && Math.abs(curved([a, b, c]) - traced) < 0.006),
    `kink in the line at ${i}: ${curved([a, b, c])}, traced ${traced}`,
  );
  for (const sign of [-1, 1]) {
    const step = roadEdge(ring, j, sign) - roadEdge(ring, i, sign);
    // Where the road widens as traced the edge follows it.
    const name = sign > 0 ? "leftKerb" : "rightKerb",
      next = ring.survey.rows[j];
    const widened =
      k === 1 && next.k === 1 && !pilot(stretch, s)
        ? row(stretch, next.s)[name] - row(stretch, s)[name]
        : 0;
    assert(
      Math.abs(step) < 0.15 ||
        (Math.abs(step) < 0.65 && Math.abs(step - widened) < 0.02),
      `step in the edge at ${i}: ${step}, traced ${widened}`,
    );
    const e = roadPoint(ring, i, roadEdge(ring, i, sign)),
      f = roadPoint(ring, j, roadEdge(ring, j, sign));
    assert(Math.abs(f.y - e.y) < 0.25, `step in height at ${i}`);
  }
}

/** Heights of the triangles over a map place, in cells of 4 m. */
function overhead(positions) {
  const cells = new Map();
  for (let i = 0; i < positions.length; i += 9) {
    const t = positions.slice(i, i + 9),
      xs = [t[0], t[3], t[6]].map((v) => Math.floor(v / 4)),
      zs = [t[2], t[5], t[8]].map((v) => Math.floor(v / 4));
    for (let a = Math.min(...xs); a <= Math.max(...xs); a++)
      for (let b = Math.min(...zs); b <= Math.max(...zs); b++) {
        if (!cells.has(a + "," + b)) cells.set(a + "," + b, []);
        cells.get(a + "," + b).push(t);
      }
  }
  return (x, z) => {
    let top;
    for (const [ax, ay, az, bx, by, bz, cx, cy, cz] of cells.get(
      Math.floor(x / 4) + "," + Math.floor(z / 4),
    ) ?? []) {
      const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(d) < 1e-7) continue;
      const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d,
        w = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d;
      if (u < -1e-4 || w < -1e-4 || u + w > 1 + 1e-4) continue;
      const y = u * ay + w * by + (1 - u - w) * cy;
      if (top === undefined || y > top) top = y;
    }
    return top;
  };
}
const soup = (g) => {
  const p = g.attributes.position;
  return (g.index?.array ?? [...Array(p.count).keys()]).reduce((out, i) => {
    out.push(p.getX(i), p.getY(i), p.getZ(i));
    return out;
  }, []);
};
const near = (positions) => {
  // Only triangles round the stretches: the rest is checked elsewhere.
  const [a, b] = [0, 2].map((k) =>
    book.stretches.flatMap((s) => s.rows.map((r) => r[k ? 1 : 0])),
  );
  const box = [a, b].map((v) => [Math.min(...v) - 30, Math.max(...v) + 30]);
  const out = [];
  for (let i = 0; i < positions.length; i += 9)
    if (
      positions[i] > box[0][0] &&
      positions[i] < box[0][1] &&
      positions[i + 2] > box[1][0] &&
      positions[i + 2] < box[1][1]
    )
      for (let k = 0; k < 9; k++) out.push(positions[i + k]);
  return out;
};
const walks = sidewalkGeometry(ring);
for (const [name, g] of Object.entries(walks))
  assert(
    g.attributes.position.array.every(Number.isFinite),
    "not a number in " + name,
  );
// The interchange paves some of what were the mouths of side roads; what the
// survey draws under it lies just below, as in the game.
const museum = interchange();
for (const g of Object.values(walks)) drape(g, -0.015);
drape(walks.asphalt, -0.02);
// Route 137's second lane takes over where the survey ends.
const wider = route137Layout(ring, centers[0]).slab();
const drawn = overhead([
  ...near(soup(mesh)),
  ...near(soup(wider)),
  ...near(soup(museum.paving)),
  ...Object.entries(walks).flatMap(([, g]) => soup(g)),
]);
const paint = overhead(soup(surveyPaint(ring).paint));
const surface = roadColliders([ring, ...links], centers, [
  walks.bed,
  wider,
  museum.paving,
]);
const solid = overhead(
  near(
    [...surface.triangles].flatMap((i) => [
      ...surface.vertices.slice(i * 3, i * 3 + 3),
    ]),
  ),
);
const bytes = readFileSync("public/ground.bin");
const model = groundModel(
  profile.grid,
  new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2),
  [ring, ...links],
  undefined,
  centers,
  map.lake,
);
const { tiles } = groundGeometry(model, profile.grid, []);
const land = overhead(near(tiles.flatMap((t) => t.land)));

for (const stretch of book.stretches) {
  const total = stretch.rows.at(-1)[stretch.columns.indexOf("s")],
    [from, to] = stretch.exactM;
  let holes = 0,
    buried = -Infinity,
    apart = 0,
    step = 0;
  for (let s = 0.5; s < total; s += 0.7) {
    const place = placeAt(ring, stretch, s);
    let last;
    for (let w = -10.2; w <= 10.2; w += 0.17) {
      const { x, z, y } = onSurvey(ring, place, w);
      // Beside a seam, as two edges of different steps meet to the millimetre.
      const top = drawn(x, z) ?? drawn(x + 0.01, z) ?? drawn(x, z + 0.01);
      if (top === undefined) {
        holes++;
        continue;
      }
      buried = Math.max(buried, (land(x, z) ?? -9) - top);
      const under = solid(x, z) ?? solid(x + 0.01, z) ?? solid(x, z + 0.01);
      apart = Math.max(apart, Math.abs((under ?? -9) - top));
      if (last !== undefined) step = Math.max(step, Math.abs(top - last));
      last = top;
      // The walker's feet, except on the beds, which stand above the walk.
      // Round a corner a kerb's face runs askew between two metres, and may be
      // met a hand's breadth earlier or later.
      const fits = [0, -0.1, 0.1, -0.4, 0.4].some((d) => {
        const { y } =
          Math.abs(d) > 0.1
            ? onSurvey(ring, placeAt(ring, stretch, s + d), w)
            : onSurvey(ring, place, w + d);
        return top - y < 0.45 && y - top < 0.06;
      });
      // Past the survey's measured cross-section (never on the pilot
      // stretch), the interchange's paving
      // stands where a side road's mouth was drawn at an extrapolated height:
      // there the scan under the paving decides.
      const measured = sideNodes(ring, place, w > 0 ? "left" : "right").outer;
      const paved =
        !pilot(stretch, s) && Math.abs(w + place.shift) > Math.abs(measured[0])
          ? pavingHeight(x, z)
          : undefined;
      assert(
        fits || (paved !== undefined && Math.abs(top - paved) < 0.02),
        `surface at ${s}, ${w}: ${top - y}`,
      );
    }
  }
  assert.equal(holes, 0, stretch.id + ": holes beside the road");
  assert(buried < -0.01, `${stretch.id}: ground over a walk by ${buried}`);
  assert(apart < 0.06, `${stretch.id}: collider off by ${apart}`);
  assert(step < 0.45, `${stretch.id}: a step of ${step}`);

  // The kerb, the walk's edge and its height, side by side with the data.
  let kerb = 0,
    walk = 0,
    rise = 0;
  const widths = {};
  for (const [name, side] of Object.entries(stretch.sides)) {
    const sign = name === "left" ? 1 : -1,
      col = (row, key) => row[side.columns.indexOf(key)];
    widths[name] = [];
    side.rows.forEach((row, s) => {
      if (s < from || s > to) return;
      if (!side.walks.some(([a, b]) => s >= a && s <= b)) return;
      const place = placeAt(ring, stretch, s);
      const at = (w) => {
        const { x, z, y } = onSurvey(ring, place, w);
        return { top: drawn(x, z), centre: y };
      };
      const centre = at(0).top;
      const back = at(col(row, "back")).top - centre;
      const bed = stretch.verges.some((v) => {
        const across = v.map((p) => p[1]),
          long = v.map((p) => p[0]);
        return (
          s > Math.min(...long) - 1 &&
          s < Math.max(...long) + 1 &&
          col(row, "back") > Math.min(...across) - 0.3 &&
          col(row, "back") < Math.max(...across) + 0.3
        );
      });
      if (!bed) rise = Math.max(rise, Math.abs(back - col(row, "backHeight")));
      const lip = at(col(row, "kerb") + sign * 0.1).top - centre;
      const face = Math.abs(col(row, "kerb"));
      if (face < 3.75) kerb = Math.max(kerb, Math.abs(lip - col(row, "top")));
      const outer = at(col(row, "outer") - sign * 0.02).top - centre;
      walk = Math.max(walk, Math.abs(outer - col(row, "outerHeight")));
      widths[name].push(Math.abs(col(row, "outer")) - face);
    });
  }
  assert(kerb < HEIGHT, `${stretch.id}: kerb top off by ${kerb}`);
  assert(walk < HEIGHT, `${stretch.id}: walk edge off by ${walk}`);
  assert(rise < HEIGHT, `${stretch.id}: walk off by ${rise}`);

  // The centre line's dashes lie where the scan has them.
  let wrong = 0;
  for (let s = from; s < stretch.pieces[0].s[1] - 18; s += 0.1) {
    const { x, z } = onSurvey(ring, placeAt(ring, stretch, s), 0);
    const spans = stretch.paint.centre;
    if (spans.some((e) => e.some((v) => Math.abs(v - s) < 0.1))) continue;
    // A bar of the end zebra straddles the line.
    const zebra = stretch.paint.zebras.some(({ bars }) =>
      bars.some((b) => s > b[0][0] - 0.3 && s < b[1][0] + 0.3),
    );
    const painted = paint(x, z) !== undefined;
    if (!zebra && painted !== spans.some(([a, b]) => s > a && s < b)) wrong++;
  }
  assert.equal(wrong, 0, stretch.id + ": dashes out of place");
  // Every other traced line is painted all along, and so are the bars.
  const shown = ([s, w]) => {
    const { x, z } = onSurvey(ring, placeAt(ring, stretch, s), w);
    return paint(x, z) !== undefined;
  };
  let painted = 0;
  const strokes = [
    ...stretch.paint.lines.map((l) => l.points),
    ...stretch.paint.zebras.flatMap((z) => z.bars),
    ...stretch.paint.stopLines,
  ];
  for (const points of strokes)
    points.slice(1).forEach((b, i) => {
      const a = points[i];
      if (Math.max(a[0], b[0]) > to) return;
      for (const t of [0.25, 0.5, 0.75]) {
        painted++;
        const p = [0, 1].map((k) => a[k] + (b[k] - a[k]) * t);
        assert(shown(p), `${stretch.id}: no paint at ${p}`);
      }
    });
  // Between the dashes of the centre line there is none.
  const dashes = stretch.paint.lines
    .filter((l) => l.points.every(([, w]) => Math.abs(w) < 0.3))
    .map(({ points }) => [points[0][0], points.at(-1)[0]])
    .sort((a, b) => a[0] - b[0]);
  let gaps = 0;
  dashes.slice(1).forEach(([next], i) => {
    const [, end] = dashes[i];
    if (next - end < 3 || next - end > 7) return;
    // Nor is a gap for a zebra one between dashes.
    const zebra = stretch.paint.zebras.some(({ bars }) =>
      bars.some((b) => b[0][0] < next && b[1][0] > end),
    );
    if (zebra) return;
    gaps++;
    for (let s = end + 0.15; s < next - 0.15; s += 0.2)
      for (const w of [-0.1, 0, 0.1])
        assert(!shown([s, w]), `${stretch.id}: paint in the gap at ${s}`);
  });
  assert(gaps > 12, `${stretch.id}: ${gaps} gaps between dashes`);
  Object.assign(report[stretch.id], {
    kerbTop: +kerb.toFixed(3),
    walkHeight: +Math.max(walk, rise).toFixed(3),
    ground: +buried.toFixed(3),
    collider: +apart.toFixed(3),
    walkWidth: Object.fromEntries(
      Object.entries(widths).map(([k, v]) => [
        k,
        [Math.min(...v), Math.max(...v)].map((x) => +x.toFixed(1)),
      ]),
    ),
  });
}
// Cross sections read from the scan on their own (tools/survey_sections.py),
// so that a wrong trace is caught too. Heights are above the road's centre.
const scan = {
  sections: ["old-r21-sections", "museum-kerbs"].flatMap(
    (name) => read(`tools/survey-traces/${name}.json`).sections,
  ),
};
const kerbSoup = overhead(soup(walks.kerb));
const faults = [];
const against = { altitude: 0, profile: 0, face: 0, lift: 0, groove: 0 };
const say = (key, value, most, text) => {
  against[key] = Math.max(against[key], value);
  if (!(value <= most)) faults.push(`${text}: ${value.toFixed(3)}`);
};
for (const { s, at, left, kerbs, shrubs, open, base, cm } of scan.sections) {
  const game = (w) => drawn(at[0] + left[0] * w, at[1] + left[1] * w);
  const real = (w) => cm[Math.round((w + 12) * 10 - 0.5)]; // at bin centres
  const middle = game(0.001),
    level = toY(base + real(0.05) / 100);
  const height = (w) => game(w) - middle;
  // Beyond exactM the road fades into the estimate, and takes the heights of
  // its edges along; only the kerbs' places and faces count there.
  const joined = s > book.stretches[0].exactM[1];
  if (!joined)
    say("altitude", Math.abs(middle - level), 0.1, `road's altitude at ${s}`);
  for (const [w, lift] of kerbs) {
    // Heights 0.05 m apart: the face is the steepest 0.1 m near the reading.
    if (Math.abs(w) > 10.2) continue; // the profile ends
    let best = { rise: 0 };
    const sign = Math.sign(w);
    for (let d = -0.6; d <= 0.6; d += 0.02) {
      const rise =
        height(w + sign * (d + 0.06)) - height(w + sign * (d - 0.06));
      if (rise > best.rise) best = { rise, d };
    }
    // Round a corner the kerb runs askew; what counts is the distance to it.
    const next = scan.sections
      .filter((o) => o.s !== s && Math.abs(o.s - s) <= 2)
      .flatMap((o) =>
        o.kerbs
          .filter(([v]) => Math.sign(v) === sign)
          .map(([v]) => (v - w) / (o.s - s)),
      );
    const askew = Math.hypot(1, Math.max(0, ...next.map(Math.abs)));
    say(
      "face",
      Math.abs(best.d ?? 9) / askew,
      0.25,
      `kerb's place at ${s}, ${w}`,
    );
    if (lift === null) {
      // Under shrubs: a kerb like the ones in the open.
      if (best.rise < 0.1 || best.rise > 0.215)
        faults.push(`kerb in the shrubs at ${s}: ${best.rise.toFixed(3)}`);
    } else
      say(
        "lift",
        Math.abs(best.rise - lift),
        0.05,
        `kerb's face at ${s}, ${w}`,
      );
  }
  for (let w = -10.15; w < 10.2; w += 0.1) {
    const side = w > 0 ? "left" : "right";
    if (open === "both" || open === side) {
      // The kerb read ends the open part, if there is one on this side.
      const end = kerbs.find((k) => Math.sign(k[0]) === Math.sign(w));
      if (!end || Math.abs(w) < Math.abs(end[0]) - 0.4) {
        const step = Math.abs(height(w + 0.1) - height(w));
        if (step > 0.03)
          faults.push(`step on open road at ${s}, ${w.toFixed(2)}`);
      }
    }
    // The bare carriageway, clear of the faces and of what stands on it.
    if (joined || Math.abs(w) > 3.2) continue;
    const seen = real(w);
    if (seen === null) continue;
    const y = toY(base + seen / 100) - level;
    if (Math.abs(y) < 0.3)
      say(
        "profile",
        Math.abs(height(w) - y),
        0.05,
        `road at ${s}, ${w.toFixed(2)}`,
      );
  }
  // Nor is a kerb drawn across it, out to where the drawn sides end.
  for (let w = 3.6; open && w < 12.6; w += 0.05)
    for (const sign of open === "both" ? [-1, 1] : [1]) {
      const [x, z] = [0, 1].map((k) => at[k] + left[k] * w * sign);
      if (kerbSoup(x, z) > (drawn(x, z) ?? -9) - 1e-4)
        faults.push(`kerb across open road at ${s}, ${(w * sign).toFixed(2)}`);
    }
  if (shrubs) continue;
  // From the gutter to behind the kerb, where nothing hides the ground.
  for (const [w] of kerbs) {
    if (joined || Math.abs(w) > 9) continue;
    const sign = Math.sign(w);
    for (const d of [-0.35, -0.25, -0.15, 0.55, 0.65]) {
      const v = w + sign * d,
        seen = real(v);
      if (seen === null) continue;
      const y = toY(base + seen / 100) - level;
      if (Math.abs(y) < 0.3)
        say(
          "profile",
          Math.abs(height(v) - y),
          0.06,
          `kerb at ${s}, ${v.toFixed(2)}`,
        );
    }
  }
}
// The same where only the airborne scan and the aerial photo show the road
// (tools/survey_sections_air.py). Its points lie further apart and scatter more.
const air = read("tools/survey-traces/museum-sections.json");
const stroke = overhead(soup(surveyPaint(ring).paint));
// Where the road by the museum was rebuilt, the paint on its paving is kept in
// src/road-data/interchange.json.
const beside = read("src/road-data/interchange.json").paint.lines;
const onBeside = ([x, z]) =>
  beside.some(({ points, widthM }) =>
    points.slice(1).some(([bx, bz], i) => {
      const [ax, az] = points[i],
        u = bx - ax,
        v = bz - az;
      const t = Math.max(
        0,
        Math.min(1, ((x - ax) * u + (z - az) * v) / (u * u + v * v || 1)),
      );
      return Math.hypot(x - ax - u * t, z - az - v * t) <= widthM / 2;
    }),
  );
const line = (x, z) => stroke(x, z) ?? (onBeside([x, z]) ? 0 : undefined);
Object.assign(against, { airLevel: 0, airShape: 0, airLine: 0 });
const offsets = [];
for (const { s, at, left, lines, base, cm } of air.sections) {
  const place = (w) => [at[0] + left[0] * w, at[1] + left[1] * w];
  const off = [];
  for (let k = 0; k < cm.length; k++) {
    const w = (k + 0.5) / 2 - 12;
    if (Math.abs(w) > 2.6 || cm[k] === null) continue;
    off.push(drawn(...place(w)) - toY(base + cm[k] / 100));
  }
  assert(off.length > 6, `too few airborne points at ${s}`);
  const level = off.reduce((a, b) => a + b) / off.length;
  offsets.push(level);
  for (const o of off)
    say("airShape", Math.abs(o - level), 0.08, `road's shape at ${s}`);
  // Not the reading at 910, 1.95, taken by eye off the aerial photo: the road
  // scan puts that line 0.24 m away, and the user agreed the scan decides.
  for (const w of lines.filter((w) => !(s === 910 && w === 1.95))) {
    let best = 9;
    for (let d = 0; d < 0.6 && best === 9; d += 0.02)
      for (const sign of [-1, 1])
        if (line(...place(w + sign * d)) !== undefined) best = d;
    // Half a line's width is within it.
    say("airLine", best, 0.15, `line at ${s}, ${w}`);
  }
}
// The airborne heights lie a few centimetres above the road scan's all along.
const usual = offsets.toSorted((a, b) => a - b)[offsets.length >> 1];
assert(Math.abs(usual) < 0.06, "airborne heights off by " + usual);
offsets.forEach((o, k) =>
  say(
    "airLevel",
    Math.abs(o - usual),
    0.06,
    `road's altitude at ${air.sections[k].s}`,
  ),
);
for (const stretch of book.stretches) {
  // The planting comes right up to the back of the kerb, as in the scan.
  const beds = overhead(soup(walks.bed));
  for (const outline of stretch.verges) {
    const middle = outline.reduce((sum, [, w]) => sum + w, 0) / outline.length;
    const front = outline
      .filter(([s, w]) => (pilot(stretch, s) ? w > -4 : w > middle))
      .map((p) => p[0]);
    for (let s = Math.min(...front) + 0.5; s < Math.max(...front); s += 0.5) {
      const place = placeAt(ring, stretch, s),
        [kerb] = sideNodes(ring, place, "right").kerb;
      const { x, z } = onSurvey(ring, place, kerb - 0.03);
      if (beds(x, z) === undefined)
        faults.push(`bare strip beside the bed at ${s.toFixed(1)}`);
    }
  }
  // No ditch between a kerb and its planted bed: the scan has none.
  for (const outline of stretch.verges) {
    const long = outline.map((p) => p[0]);
    for (let s = Math.min(...long) + 1; s < Math.max(...long) - 1; s += 0.5) {
      const place = placeAt(ring, stretch, s),
        near = pilot(stretch, s)
          ? 3.3
          : 0.1 - sideNodes(ring, place, "right").foot[0];
      const heights = [];
      for (let w = near; w < near + (near === 3.3 ? 1.9 : 1.3); w += 0.03) {
        const { x, z } = onSurvey(ring, place, -w);
        heights.push(drawn(x, z));
      }
      heights.forEach((y, i) => {
        const dip =
          Math.min(
            Math.max(...heights.slice(0, i + 1)),
            Math.max(...heights.slice(i)),
          ) - y;
        say("groove", dip, 0.05, `groove at ${s.toFixed(1)}`);
      });
    }
  }
  for (const side of Object.values(stretch.sides))
    side.rows.forEach(([, gutter, top], s) => {
      if (top - gutter > 0.215)
        faults.push(`kerb ${top - gutter} high at ${s}`);
    });
}

// Where the level strips beside the road hand over to the surveyed sides, no
// place that carried the car before is without ground.
const plain = roadNetwork(map, profile, [], align);
const old = overhead(
  near(
    ((c) =>
      [...c.triangles].flatMap((i) => [...c.vertices.slice(i * 3, i * 3 + 3)]))(
      roadColliders([plain.ring, ...plain.links], plain.centers),
    ),
  ),
);
let bare = 0;
for (const { from, to } of ring.survey.runs)
  for (const [a, b] of [
    [from - 2, from + 5],
    [to - 5, to + 2],
  ])
    for (let i = a; i < b; i++)
      for (let t = 0; t < 1; t += 0.1)
        for (let w = -9.9; w <= 9.9; w += 0.15) {
          const p = roadPoint(ring, i, w).lerp(roadPoint(ring, i + 1, w), t);
          if (old(p.x, p.z) !== undefined && solid(p.x, p.z) === undefined)
            bare++;
        }
if (bare) faults.push(`${bare} places without ground at the ends`);
assert.equal(faults.length, 0, "against the scan:\n" + faults.join("\n"));
report.scan = Object.fromEntries(
  Object.entries(against).map(([k, v]) => [k, +v.toFixed(3)]),
);
console.log("survey ok", JSON.stringify(report, null, 1));
