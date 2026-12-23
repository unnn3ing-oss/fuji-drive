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
const { roadNetwork, toY, groundModel, roadColliders } =
  await import("../src/elevation.ts");
const { roadEdge, roadPoint, sectionAtPoint, laneAtPoint } =
  await import("../src/network.ts");
const { roadPavement } = await import("../src/roadside.ts");
const { onSurvey, placeAt } = await import("../src/survey.ts");
const { sidewalkGeometry, surveyPaint } = await import("../src/sidewalks.ts");
const { groundGeometry } = await import("../src/ground.ts");

const read = (name) => JSON.parse(readFileSync(name));
const map = read("public/world.json"),
  profile = read("public/profile.json"),
  // Read here as well, so that a fault in survey.ts cannot hide itself.
  book = read("src/road-data/ring-survey.json");
const LINE = 0.3, // metres, for the centre line and the kerbs
  HEIGHT = 0.1;
const { ring, links, centers } = roadNetwork(map, profile),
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
const drawn = overhead([
  ...near(soup(mesh)),
  ...Object.entries(walks).flatMap(([, g]) => soup(g)),
]);
const paint = overhead(soup(surveyPaint(ring)));
const surface = roadColliders([ring, ...links], centers, [walks.bed]);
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
  const total = stretch.rows.at(-1).at(-1),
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
      apart = Math.max(apart, Math.abs((solid(x, z) ?? -9) - top));
      if (last !== undefined) step = Math.max(step, Math.abs(top - last));
      last = top;
      // The walker's feet, except on the beds, which stand above the walk.
      assert(top - y < 0.45 && y - top < 0.06, `surface at ${s}, ${w}`);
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
  for (let s = from; s < to; s += 0.1) {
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
console.log("survey ok", JSON.stringify(report, null, 1));
