// The road profile and the ground built around it, without a browser.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { CatmullRomCurve3, Raycaster, Scene, Vector3 } from "three/webgpu";
// The sources import each other without extensions, as the bundler allows.
registerHooks({
  resolve: (name, context, next) =>
    next(/^\.{1,2}\/[a-z0-9/]+$/.test(name) ? name + ".ts" : name, context),
});
const { groundModel, lift, roadNetwork, steepest, toY } =
  await import("../src/elevation.ts");
const { measuredFall } = await import("../src/crossfall.ts");
const { surveyed } = await import("../src/survey.ts");
const { groundGeometry } = await import("../src/ground.ts");
const { makePath, raiseDeck, flat, WATER_Y, roadPoint, crossSectionAt } =
  await import("../src/network.ts");
const { TUNNELS } = await import("../src/tunnels.ts");

const read = (name) => readFileSync("public/" + name);
const map = JSON.parse(read("world.json"));
const profile = JSON.parse(read("profile.json"));
const bin = read("ground.bin");
const { grid } = profile;
assert.equal(bin.length, grid.nx * grid.nz * 2);
const heights = new Uint16Array(bin.buffer, bin.byteOffset, bin.length / 2);

const { ring, links, centers } = roadNetwork(
    map,
    profile,
    JSON.parse(read("ring-survey.json")).stretches,
    JSON.parse(read("ring-align.json")),
  ),
  { ring: estimate } = roadNetwork(
    map,
    profile,
    [],
    JSON.parse(read("ring-align.json")),
  );
const span = new CatmullRomCurve3(
  map.bridge.map(([x, z]) => new Vector3(x, 0, z)),
);
const bridge = makePath(
  "bridge",
  span.getSpacedPoints(Math.ceil(span.getLength() / 3)),
);
lift(bridge.pts, profile.paths.bridge);
raiseDeck(bridge.pts, map.abutments);
const paths = [ring, bridge, ...links];

// The signed bank changes gradually, including over the closed seam.
// The heights the road scan gives at both ends of the bridge: at a road point,
// the rise from the middle to `w` metres left of it. The middle one of three
// neighbouring readings, as a car or a post may stand in one.
const readings = ["north", "south"].map((end) =>
  JSON.parse(readFileSync(`tools/survey-traces/${end}-heights.json`, "utf8")),
);
const SEEN = [-3, -1.5, 1.5, 3];
const scannedRise = (path, i, w) => {
  for (const { offsets, paths: places } of readings) {
    const rows = places[path.id] ?? [],
      k = rows.findIndex(
        ({ at }) => flat(path.pts[i], { x: at[0], z: at[1] }) < 0.8,
      );
    if (k < 0) continue;
    const rises = [k - 1, k, k + 1]
      .map((n) => rows[n]?.cm)
      .map((cm) => [cm?.[offsets.indexOf(w)], cm?.[offsets.indexOf(0)]])
      .filter(([side, middle]) => side != null && middle != null)
      .map(([side, middle]) => (side - middle) / 100)
      .sort((a, b) => a - b);
    if (rises.length === 3) return rises[1];
  }
};
for (const path of [ring, bridge]) {
  let compared = 0,
    furthest = 0;
  let maxStep = 0,
    maxSurveyed = 0;
  // Around the bridge's ends the road scan gives the tilt.
  const scanned = measuredFall(path);
  const scanAt = (i) => scanned?.(path.pts[i])?.weight > 0;
  for (const [i, slope] of path.slopes.entries()) {
    const j = (i + 1) % path.pts.length;
    const section = crossSectionAt(path, path.stations[i]);
    assert.equal(section.crownPercent, slope.crownPercent);
    assert.equal(section.superelevationPercent, slope.superelevationPercent);
    // Where the road was surveyed its measured halves count, not the estimate.
    const row = path.survey?.rows[i],
      measured = row?.k ? surveyed(row.stretch, row.s) : undefined;
    if (measured) {
      const base = estimate.slopes[i];
      const crown = (measured.rightSlope - measured.leftSlope) / 2,
        lean = (measured.leftSlope + measured.rightSlope) / 2;
      const mix = (a, b) => a + (b - a) * row.k;
      assert.ok(
        Math.abs(slope.crownPercent - mix(base.crownPercent, crown)) < 1e-9 &&
          Math.abs(
            slope.superelevationPercent - mix(base.superelevationPercent, lean),
          ) < 1e-9,
        "crossfall as surveyed at " + i,
      );
      // No ordinary road leans more than this: a fault in the data.
      assert.ok(Math.abs(measured.leftSlope) < 8);
      assert.ok(Math.abs(measured.rightSlope) < 8);
    } else if (scanAt(i)) {
      // Each half as measured, with the same bound as above.
      const { crownPercent: crown, superelevationPercent: lean } = slope;
      assert.ok(Math.max(Math.abs(lean - crown), Math.abs(lean + crown)) < 8);
      for (const w of SEEN) {
        const seen = scannedRise(path, i, w);
        if (seen === undefined || scanned(path.pts[i]).weight < 1) continue;
        const off = Math.abs(
          roadPoint(path, i, w).y - roadPoint(path, i, 0).y - seen,
        );
        compared++;
        furthest = Math.max(furthest, off);
        assert.ok(off < 0.07, `${path.id} ${i} at ${w}: ${off} m off the scan`);
      }
    } else if (path.aligned?.[i]) {
      // On its measured alignment the road leans as the scan does: often one
      // way right across, and more steeply than the estimate.
      const { crownPercent: crown, superelevationPercent: lean } = slope;
      assert.ok(crown >= -1 && crown <= 2, `crown at ${i}: ${crown}`);
      assert.ok(Math.abs(lean) + Math.abs(crown) < 6.8, "crossfall at " + i);
    } else assert.ok(slope.crownPercent >= 0 && slope.crownPercent <= 2);
    // The two ends of the bridge are no neighbours.
    if (!path.closed && !j) continue;
    for (const w of [-3.7, 3.7]) {
      const delta = (k) => roadPoint(path, k, w).y - path.pts[k].y;
      // Where the scan rules, its own heights are compared above.
      const eased = scanAt(i) ? scanned(path.pts[i]).weight : 0;
      if (!measured && eased < 1)
        assert.ok(
          Math.abs(delta(i)) <=
            (path.aligned?.[i] ? 0.25 : 0.148001 + eased * 0.13),
          `edge rise from crossfall at ${i}: ${delta(i)}`,
        );
      const step = Math.abs(delta(i) - delta(j));
      // The scan itself turns by up to 0.035 m in 3 m, and at the joins it
      // meets a crowned estimate.
      if (measured || path.survey?.rows[j]?.k)
        maxSurveyed = Math.max(maxSurveyed, step);
      else maxStep = Math.max(maxStep, step);
    }
  }
  assert.ok(maxStep < 0.04, path.id + " sudden crossfall " + maxStep);
  assert.ok(maxSurveyed < 0.05, path.id + " surveyed step " + maxSurveyed);
  assert.ok(compared > 100, `${path.id}: ${compared} places compared`);
  console.log(path.id, { compared, furthest });
  console.log(path.id, "max edge change from crossfall (m)", maxStep);
}
const banks = ring.slopes.map((s) => s.superelevationPercent);
assert.ok(Math.min(...banks) < -2 && Math.max(...banks) > 2);
assert.equal(crossSectionAt(ring, ring.northStation).crownPercent, 0);
assert.equal(crossSectionAt(bridge, bridge.lengthM / 2).crownPercent, 2);

// The road: real relief, no steps, dry, and continuous where paths meet.
const ys = ring.pts.map((p) => p.y);
const relief = Math.max(...ys) - Math.min(...ys);
assert(relief > 5 && relief < 30, "relief " + relief);
for (const path of paths) {
  // The ring leaves the south junction at 7.8 % by the road scan, over 0.234 m
  // between readings 3 m apart. Everywhere else the estimate keeps to 7 %.
  const scanned = (p) => path === ring && flat(p, centers[1]) < 60;
  path.pts.forEach((p, i) => {
    if (!i && !path.closed) return;
    const q = path.pts.at(i - 1);
    assert(
      Math.abs(p.y - q.y) / (flat(p, q) || 1) < (scanned(p) ? 0.082 : 0.075),
      `grade on ${path.id} at ${i}`,
    );
  });
  assert(
    path.pts.every((p) => p.y > WATER_Y + 0.8),
    "under water: " + path.id,
  );
}
assert(Math.abs(bridge.pts[0].y - centers[0].y) < 0.05, "bridge north tie-in");
assert(Math.abs(bridge.pts.at(-1).y - links[1].pts[0].y) < 0.1, "south end");
for (const link of links)
  for (const p of link.pts) {
    const q = ring.pts.reduce((a, b) => (flat(b, p) < flat(a, p) ? b : a));
    if (flat(p, q) < 7)
      assert(
        Math.abs(p.y - q.y) < 0.25,
        `step between ${link.id} and ring at ${p.x},${p.z}: ${p.y - q.y}`,
      );
  }
const closest = ([x, z]) => {
  const p = new Vector3(x, 0, z);
  let best = 0;
  ring.pts.forEach((q, i) => {
    if (flat(q, p) < flat(ring.pts[best], p)) best = i;
  });
  return best;
};
const bores = TUNNELS.map((portals) => {
  const [a, b] = portals.map(closest).sort((m, n) => m - n);
  return ring.pts.slice(a, b + 1);
});
// A bore on the measured alignment has the floor the scan shows, which need not
// run straight from one portal to the other: held to the scan itself.
const trace = JSON.parse(
  readFileSync("tools/survey-traces/ring/d-west-to-vertex-500.json", "utf8"),
);
const column = Object.fromEntries(trace.columns.map((c, k) => [c, k]));
const scanHeights = trace.rows.map((r) => ({
  x: r[column.x] + r[column.nx] * r[column.crown],
  z: r[column.z] + r[column.nz] * r[column.crown],
  y: toY(r[column.altitude]),
}));
let onScan = 0;
for (const bore of bores) {
  if (bore.every((p) => ring.aligned[ring.pts.indexOf(p)]?.k === 1)) {
    onScan++;
    for (const p of bore) {
      const seen = scanHeights.reduce((a, b) =>
        flat(b, p) < flat(a, p) ? b : a,
      );
      assert(
        Math.abs(p.y - seen.y) < 0.06,
        `tunnel floor ${p.y - seen.y} m off the scan at ${p.x},${p.z}`,
      );
    }
    continue;
  }
  const a = bore[0].y,
    b = bore.at(-1).y;
  bore.forEach((p, i) =>
    assert(
      Math.abs(p.y - a - ((b - a) * i) / (bore.length - 1)) < 0.25,
      "tunnel floor follows the portals",
    ),
  );
}
// The Nagasaki tunnel, and no other so far.
assert.equal(onScan, 1, "bores held to the scan");

const raw = read("roadside.bin");
const roadside = new Int16Array(raw.buffer, raw.byteOffset, raw.length / 2);
const base = groundModel(grid, heights, paths, bridge, centers, map.lake);
const model = groundModel(
  grid,
  heights,
  paths,
  bridge,
  centers,
  map.lake,
  [],
  roadside,
);
let changed = 0;
for (let k = 0; k < roadside.length; k += 80) {
  const x = roadside[k] * 2,
    z = roadside[k + 1] * 2;
  const diff = Math.abs(model.height(x, z) - base.height(x, z));
  assert(Number.isFinite(diff));
  if (diff > 0.1) changed++;
}
assert(changed > 100, "roadside survey missing");
for (const { x, z } of ring.pts)
  assert.equal(model.height(x, z), base.height(x, z));
const { tiles, bored } = groundGeometry(model, grid, bores);

// The ground is one sheet. Its triangles, with a grid to find those over a
// point.
const triangles = tiles.flatMap((tile) =>
  Array.from({ length: tile.land.length / 9 }, (_, k) =>
    [0, 3, 6].map((c) => tile.land.slice(k * 9 + c, k * 9 + c + 3)),
  ),
);
const cells = new Map(),
  edges = new Map();
const key = (v) => v[0].toFixed(2) + "," + v[2].toFixed(2);
for (const t of triangles) {
  const xs = t.map((v) => v[0]),
    zs = t.map((v) => v[2]);
  for (
    let i = Math.floor(Math.min(...xs) / 16);
    i <= Math.floor(Math.max(...xs) / 16);
    i++
  )
    for (
      let j = Math.floor(Math.min(...zs) / 16);
      j <= Math.floor(Math.max(...zs) / 16);
      j++
    ) {
      if (!cells.has(i + "," + j)) cells.set(i + "," + j, []);
      cells.get(i + "," + j).push(t);
    }
  for (let k = 0; k < 3; k++) {
    const id = [key(t[k]), key(t[(k + 1) % 3])].sort().join(" ");
    edges.set(id, (edges.get(id) ?? 0) + 1);
  }
}
/** Heights of the ground triangles over a map position. */
function over(x, z) {
  const out = [];
  for (const [a, b, c] of cells.get(
    Math.floor(x / 16) + "," + Math.floor(z / 16),
  ) ?? []) {
    const d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
    const u = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / d,
      w = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / d,
      s = 1 - u - w;
    if (u < -1e-6 || w < -1e-6 || s < -1e-6) continue;
    out.push(u * a[1] + w * b[1] + s * c[1]);
  }
  return out;
}

// No stretched, sliver, floating or isolated pieces.
let longest = 0;
for (const t of triangles) {
  const edge = [0, 1, 2].map((k) => {
    const a = t[k],
      b = t[(k + 1) % 3];
    return Math.hypot(a[0] - b[0], a[2] - b[2]);
  });
  const size = Math.max(...edge);
  longest = Math.max(longest, size);
  assert(size < 43, "stretched triangle at " + t[0]);
  const [a, b, c] = t,
    area = Math.abs(
      (b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0]),
    );
  assert(area / size > size * 0.1, "sliver at " + t[0]);
  for (const v of t)
    assert(
      Math.abs(v[1] - model.height(v[0], v[2])) < 0.01,
      "vertex off the ground at " + v,
    );
  assert(
    [0, 1, 2].some(
      (k) => edges.get([key(t[k]), key(t[(k + 1) % 3])].sort().join(" ")) > 1,
    ),
    "isolated triangle at " + t[0],
  );
}
assert(
  [...edges.values()].every((n) => n <= 2),
  "sheets overlap",
);
// No cracks: beside the roads every edge of dry ground joins two triangles.
for (const t of triangles)
  for (let k = 0; k < 3; k++) {
    const a = t[k],
      b = t[(k + 1) % 3];
    if (edges.get([key(a), key(b)].sort().join(" ")) > 1) continue;
    const x = (a[0] + b[0]) / 2,
      z = (a[2] + b[2]) / 2;
    if (Math.max(a[1], b[1]) < WATER_Y || bored(x, z)) continue;
    // A tunnel's opening is ringed by its own mountain.
    if (
      bores.some((bore) => bore.some((o) => Math.hypot(o.x - x, o.z - z) < 55))
    )
      continue;
    const near = model.nearest(x, z, 100);
    assert(!near, "crack or open edge at " + [x, a[1], z]);
  }
// Nothing over the asphalt, and no holes beside the road.
let worst = -Infinity,
  where = "",
  holes = [],
  samples = 0;
for (const path of paths)
  path.pts.forEach((p, i) => {
    const onDeck = path === bridge && p.y - model.natural(p.x, p.z) > 1.5;
    for (let w = -3.6; w <= 3.6; w += 0.9) {
      const q = roadPoint(path, i, w);
      for (const y of over(q.x, q.z)) {
        // Another road may cross here at its own height.
        const near = model.nearest(q.x, q.z, 40);
        const rise = y - Math.max(q.y, near?.y ?? q.y);
        if (rise > worst) where = `${path.id} ${i} ${w} (${q.x}, ${q.z})`;
        worst = Math.max(worst, rise);
      }
    }
    if (onDeck || i % 2) return;
    for (const s of [-1, 1])
      for (let w = 6; w <= 34; w += 4) {
        const q = p.clone().addScaledVector(path.side[i], w * s);
        // Tunnel mountains are drawn elsewhere; other roads cover themselves.
        if (bores.some((b) => b.some((o) => flat(o, q) < 36))) continue;
        if (model.nearest(q.x, q.z, 40)?.distance < 6) continue;
        // A spit narrower than a facet may be left under the water.
        if (model.height(q.x, q.z) < WATER_Y + 0.2) continue;
        samples++;
        if (!over(q.x, q.z).length) holes.push([path.id, i, w * s]);
      }
  });
assert(worst < -0.005, "ground over the asphalt: " + worst + " at " + where);
assert(
  holes.length === 0,
  `${holes.length} of ${samples} holes, e.g. ${JSON.stringify(holes.slice(0, 20))}`,
);

// The road off the south end of the bridge passes under it, not through fill.
const { LAKESIDE } = await import("../src/rules.ts");
const cut = groundModel(
  grid,
  heights,
  paths,
  bridge,
  centers,
  map.lake,
  LAKESIDE,
  roadside,
);
const [ux, uz] = [1162, 1137];
const deck = bridge.pts.reduce((a, b) =>
  Math.hypot(b.x - ux, b.z - uz) < Math.hypot(a.x - ux, a.z - uz) ? b : a,
);
assert(deck.y - cut.height(ux, uz) > 4, "headroom under the south span");

// Portals and linings meet the banked road: nothing stands in the opening, and
// no daylight shows under a wall. The scenery itself is built, textures aside.
globalThis.document = {
  createElement: () => ({
    getContext: () => ({
      createImageData: (w, h) => ({ data: new Uint8Array(w * h * 4) }),
      putImageData() {},
    }),
  }),
};
const { scenery } = await import("../src/scenery.ts");
const { group } = scenery(
  new Scene(),
  paths,
  (p) => closest([p.x, p.z]),
  () => false,
  model,
  grid,
);
group.updateMatrixWorld(true);
const solid = group.children.filter((o) => !o.isInstancedMesh);
/** Distance to the first surface along a level ray, if within reach. */
function hit(from, towards, reach) {
  const ray = new Raycaster(from, towards.clone().normalize(), 0, reach);
  const meshes = solid.flatMap((o) => (o.isMesh ? [o] : o.children));
  return ray.intersectObjects(
    meshes.filter((o) => o.isMesh && !o.isInstancedMesh),
    false,
  )[0]?.distance;
}
const faults = [];
TUNNELS.forEach((portals, t) => {
  const [a, b] = portals.map(closest).sort((m, n) => m - n);
  for (const [i, inward] of [
    [a, 1],
    [b, -1],
  ]) {
    const way = ring.side[i].clone().cross(new Vector3(0, 1, 0));
    if (way.dot(ring.pts[i + inward].clone().sub(ring.pts[i])) < 0)
      way.negate();
    const across = (w, y) =>
      ring.pts[i]
        .clone()
        .addScaledVector(ring.side[i], w)
        .setY(y)
        .addScaledVector(way, -0.5);
    for (let w = -4.6; w <= 4.61; w += 0.2)
      for (const up of [0.01, 0.1, 1, 2]) {
        const y = roadPoint(ring, i, w).y + up;
        if (hit(across(w, y), way, 1) !== undefined)
          faults.push(`tunnel ${t} row ${i}: blocked at ${w.toFixed(1)}`);
      }
    for (const s of [-1, 1])
      for (let w = 4.8; w <= 8.4; w += 0.4) {
        const q = across(s * w, 0);
        const y =
          w < 5.5
            ? roadPoint(ring, i, s * w).y - 0.03
            : model.height(q.x, q.z) + 0.01;
        const d = hit(q.setY(y), way, 0.51);
        if (d === undefined)
          faults.push(`tunnel ${t} row ${i}: gap under wall at ${s * w}`);
      }
  }
  for (let i = a; i <= b; i++)
    for (const s of [-1, 1]) {
      // Off the row itself, where a ray could slip along a seam.
      const from = roadPoint(ring, i, s * 4.4)
        .lerp(roadPoint(ring, i === b ? i - 1 : i + 1, s * 4.4), 0.1)
        .add(new Vector3(0, -0.03, 0));
      if (hit(from, ring.side[i].clone().multiplyScalar(s), 0.6) === undefined)
        faults.push(`tunnel ${t} row ${i}: gap under lining, side ${s}`);
    }
});
assert.equal(
  faults.length,
  0,
  `${faults.length} portal faults in ${new Set(faults.map((f) => f.split(":")[0])).size} rows, e.g. ` +
    faults.filter((_, k) => k % 40 === 0).join("; "),
);

console.log("profile ok", {
  relief: +relief.toFixed(1),
  grade: +(steepest(ring.pts, true) * 100).toFixed(1) + "%",
  triangles: triangles.length,
  longest: +longest.toFixed(1),
});
