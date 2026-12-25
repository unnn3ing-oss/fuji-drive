// Faults a player sees at the north junction that no lane or collision check
// measures: paint buried under kerbs, surfaces lying on one another, two rails
// where there is one, a walk that breaks off, lines that zigzag, and things
// standing on the islands that nothing accounts for.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as T from "three/webgpu";
import { gameScene, stack, trianglesIn } from "./scene.mjs";
const { NORTH } = await import("../src/rules.ts");
const { WORN } = await import("../src/roadpaint.ts");

const BOX = [1500, 420, 1720, 670];
const { scene, road } = gameScene();
const all = trianglesIn(
  scene,
  BOX,
  (o) => o.userData.far || o.name === "vehicle" || o.parent?.name === "vehicle",
);
const flatness = ({ t: [a, b, c] }) => {
  const u = b.map((v, k) => v - a[k]),
    w = c.map((v, k) => v - a[k]);
  const n = [
    u[1] * w[2] - u[2] * w[1],
    u[2] * w[0] - u[0] * w[2],
    u[0] * w[1] - u[1] * w[0],
  ];
  return Math.abs(n[1]) / (Math.hypot(...n) || 1);
};
// Road paint: unlit, white, worn grey or orange, lying flat.
const isPaint = ({ mesh, color }) =>
  mesh.material.isMeshBasicMaterial &&
  !mesh.material.map &&
  ((color.r > 0.6 && color.g > 0.3) || color.getHex() === WORN);
const level = all.filter((tri) => flatness(tri) > 0.9);
const paint = level.filter(isPaint);
const at = stack(level);
const ground = road.model;
const faults = {};
const fault = (kind, p, note = "") => {
  const list = (faults[kind] ??= []);
  if (!list.some((f) => Math.hypot(f[0] - p[0], f[1] - p[1]) < 3))
    list.push([+p[0].toFixed(1), +p[1].toFixed(1), note]);
};
const inside = ([x, z]) => x > BOX[0] && x < BOX[2] && z > BOX[1] && z < BOX[3];

// 1. Nothing lies on the paint: a kerb, an island or a slab over it.
let samples = 0;
for (const { t } of paint) {
  for (const [u, w] of [
    [1 / 3, 1 / 3],
    [0.8, 0.1],
    [0.1, 0.8],
    [0.1, 0.1],
  ]) {
    const [x, y, z] = [0, 1, 2].map(
      (k) => t[0][k] * (1 - u - w) + t[1][k] * u + t[2][k] * w,
    );
    if (!inside([x, z])) continue;
    samples++;
    for (const { y: h, tri } of at(x, z)) {
      if (h <= y + 0.002 || h > y + 0.6 || isPaint(tri)) continue;
      // A lettering sheet or an arrow is paint too.
      if (tri.mesh.material.transparent) continue;
      fault("something over the paint", [x, z], `${(h - y).toFixed(3)} m`);
    }
  }
}

// 2. No two road or walk surfaces of different kinds within a centimetre: they
// flicker, and their edges show as stray strips.
const surface = level.filter(
  (tri) => !isPaint(tri) && !tri.mesh.material.transparent,
);
const over = stack(surface);
for (let x = BOX[0] + 0.25; x < BOX[2]; x += 0.5)
  for (let z = BOX[1] + 0.25; z < BOX[3]; z += 0.5) {
    if (ground.nearest(x, z)?.distance > 16) continue;
    const [top, next] = over(x, z);
    if (!next) continue;
    if (
      top.y - next.y < 0.01 &&
      top.tri.mesh.material !== next.tri.mesh.material
    )
      fault("two surfaces in one place", [x, z], `${top.y.toFixed(2)}`);
  }

// 3. One rail where there is one: no other within 1.6 m beside it.
const rails = road.barriers
  .map((bar) => {
    const angle =
      bar.angle ??
      Math.atan2(
        2 * (bar.q.w * bar.q.y + bar.q.x * bar.q.z),
        1 - 2 * (bar.q.x ** 2 + bar.q.y ** 2),
      );
    return {
      x: bar.p.x,
      z: bar.p.z,
      u: Math.sin(angle),
      v: Math.cos(angle),
      length: bar.length,
    };
  })
  .filter((bar) => inside([bar.x, bar.z]) && bar.length > 0.5);
rails.forEach((one, i) =>
  rails.slice(i + 1).forEach((two) => {
    if (Math.abs(one.u * two.u + one.v * two.v) < 0.9) return;
    const dx = two.x - one.x,
      dz = two.z - one.z;
    const along = Math.abs(dx * one.u + dz * one.v),
      across = Math.abs(dx * one.v - dz * one.u);
    if (across < 1.6 && along < (one.length + two.length) / 2 - 0.3)
      fault("two rails side by side", [one.x, one.z], `${across.toFixed(2)} m`);
  }),
);

// 4. The walk along the lake is one piece from the bridge deck to Route 137's.
// Its line is the middle of the traced one, halfway from kerb to upstand.
const { walk } = JSON.parse(
  readFileSync(
    new URL("../src/road-data/north-junction.json", import.meta.url),
  ),
);
const WALK = walk.kerb.map((p) => {
  const q = walk.upstand.reduce((a, b) =>
    Math.hypot(b[0] - p[0], b[1] - p[1]) < Math.hypot(a[0] - p[0], a[1] - p[1])
      ? b
      : a,
  );
  return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
});
{
  const asphalt = over(road.pts[4040].x, road.pts[4040].z)[0]?.tri.mesh
    .material;
  const spots = WALK.slice(1).flatMap(([x, z], i) => {
    const [a, c] = WALK[i],
      n = Math.ceil(Math.hypot(x - a, z - c) / 0.5);
    return Array.from({ length: n }, (_, k) => [
      a + ((x - a) * (k + 0.5)) / n,
      c + ((z - c) * (k + 0.5)) / n,
    ]);
  });
  let last;
  for (const [x, z] of spots.filter(inside)) {
    const top = over(x, z).find(({ y }) => y < (last ?? 7) + 0.6);
    const y = top?.y;
    // Grass and ground are unlit; asphalt is the ring's own material.
    const material = top?.tri.mesh.material;
    if (!material?.isMeshLambertMaterial || material === asphalt)
      fault("no walk", [x, z]);
    if (last !== undefined && Math.abs(y - last) > 0.05)
      fault("step in the walk", [x, z], `${(y - last).toFixed(2)} m`);
    last = y;
  }
}

// 4b. One thing is painted in one place: no lettering or arrow of another mesh
// on the shapes the scan shows. Up Route 137 too, as far as they go.
{
  const inked = trianglesIn(scene, [1500, 330, 1860, 670]).filter(
    (tri) =>
      flatness(tri) > 0.9 &&
      tri.mesh.material.isMeshBasicMaterial &&
      (isPaint(tri) || tri.mesh.material.transparent),
  );
  const ink = stack(inked);
  // Lettering drawn as a sheet has the road to itself.
  for (const { t, mesh } of inked) {
    if (!mesh.material.transparent) continue;
    let hits = 0;
    const N = 12;
    for (let i = 0; i <= N; i++)
      for (let j = 0; i + j <= N; j++) {
        const [x, z] = [0, 2].map(
          (k) =>
            t[0][k] + ((t[1][k] - t[0][k]) * i + (t[2][k] - t[0][k]) * j) / N,
        );
        hits += ink(x, z).some(({ tri }) => tri.mesh !== mesh);
      }
    if (hits > 2) fault("paint under lettering", [t[0][0], t[0][2]], `${hits}`);
  }
  const { inPolygon } = await import("../src/network.ts");
  const { northPaint } = await import("../src/northpaint.ts");
  for (const shape of northPaint(road.paths, road.junctions[0]).shapes) {
    const outline = shape.outline ?? shape[0];
    const [xs, zs] = [0, 1].map((c) => outline.map((p) => p[c]));
    const meshes = new Map();
    for (let x = Math.min(...xs); x < Math.max(...xs); x += 0.1)
      for (let z = Math.min(...zs); z < Math.max(...zs); z += 0.1)
        if (inPolygon(x, z, outline))
          for (const { tri } of ink(x, z))
            meshes.set(tri.mesh, (meshes.get(tri.mesh) ?? 0) + 1);
    // Its own mesh, and up to 0.05 m² of a line it stands against. The edge
    // line beyond the scanned one is an estimate up to 0.2 m out: there it may
    // lie on half of a dash beside it.
    const own = Math.max(0, ...meshes.values());
    const more = [...meshes.values()].reduce((a, b) => a + b, 0) - own;
    if (more > (shape.kind === "dash" ? 15 : 5))
      fault("paint over paint", outline[0], `${more}`);
  }
}

// 4b2. What is left of the old dashes lies under the orange line, as in the scan.
{
  const { NORTH } = await import("../src/northdata.ts");
  const hits = stack(
    trianglesIn(scene, [1600, 400, 1720, 540]).filter(
      (tri) =>
        flatness(tri) > 0.9 &&
        tri.mesh.material.isMeshBasicMaterial &&
        isPaint(tri),
    ),
  );
  let looked = 0;
  for (const line of Object.values(NORTH.orange))
    for (let i = 1; i < line.length; i++)
      for (const f of [0.25, 0.5, 0.75]) {
        const [x, z] = [0, 1].map(
          (c) => line[i - 1][c] + (line[i][c] - line[i - 1][c]) * f,
        );
        const found = hits(x, z);
        if (!found.length) continue;
        looked++;
        const top = found.reduce((a, b) => (b.y > a.y ? b : a));
        if (top.tri.color.r < top.tri.color.b * 2)
          fault("paint over the orange line", [x, z]);
      }
  if (looked < 50) fault("orange line not looked at", [0, 0], `${looked}`);
}

// 4c. The walk goes on along Route 137: neither grass nor bare ground in it.
{
  const top = stack(
    trianglesIn(scene, [1695, 380, 1740, 425], (o) => o.userData.far).filter(
      (tri) => flatness(tri) > 0.8,
    ),
  );
  const [a, b] = [NORTH.walk.inner, NORTH.walk.outer].map((l) => l.at(-1));
  const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const road137 = road.pts.reduce((best, p) =>
    Math.hypot(p.x - mid[0], p.z - mid[1]) <
    Math.hypot(best.x - mid[0], best.z - mid[1])
      ? p
      : best,
  );
  const i = road.pts.indexOf(road137);
  // Paces of 0.25 m from 6 m short of the seam to 8 m past it, at the walk's
  // distance from the road.
  const off = Math.hypot(road137.x - mid[0], road137.z - mid[1]);
  for (let k = -24; k <= 32; k++) {
    const m = i - Math.floor(k / 12),
      t = (((k % 12) + 12) % 12) / 12;
    const p = road.pts[m].clone().lerp(road.pts[m - 1], t),
      way = road.pts[m - 1].clone().sub(road.pts[m]).normalize();
    const [x, z] = [p.x + way.z * off, p.z - way.x * off];
    const found = top(x, z).find(({ y }) => y < p.y + 0.6);
    if (!found || found.y < p.y + 0.1) fault("gap in the walk", [x, z]);
  }
}

// 5. Lines bend one way at a time: no saw teeth.
const { northPaint } = await import("../src/northpaint.ts");
const { snapLines } = await import("../src/roadpaint.ts");
const drawn = northPaint(road.paths, road.junctions[0]);
for (const { points } of snapLines(drawn.solid, 0.6)) {
  const turns = points.slice(1, -1).map((p, i) => {
    const [a, c] = [points[i], points[i + 2]];
    const u = [p[0] - a[0], p[1] - a[1]],
      w = [c[0] - p[0], c[1] - p[1]];
    return Math.atan2(u[0] * w[1] - u[1] * w[0], u[0] * w[0] + u[1] * w[1]);
  });
  for (let i = 1; i < turns.length; i++)
    if (
      turns[i] * turns[i - 1] < 0 &&
      Math.min(Math.abs(turns[i]), Math.abs(turns[i - 1])) > 0.2
    )
      fault("zigzag line", points[i + 1]);
  // Nor do they swing out and back within a few metres, as a trace does that
  // slips off its paint.
  const even = points.slice(1).flatMap((b, i) => {
    const a = points[i],
      n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.5));
    return Array.from({ length: n }, (_, k) =>
      [0, 1].map((c) => a[c] + ((b[c] - a[c]) * k) / n),
    );
  });
  const REACH = 6;
  const bow = even.map((p, i) => {
    const [a, b] = [even[i - REACH], even[i + REACH]];
    if (!a || !b) return 0;
    const [u, v] = [b[0] - a[0], b[1] - a[1]];
    return (u * (p[1] - a[1]) - v * (p[0] - a[0])) / (Math.hypot(u, v) || 1);
  });
  bow.forEach((d, i) => {
    const s = Math.sign(d),
      [a, b] = [bow[i - REACH * 1.5], bow[i + REACH * 1.5]];
    if (Math.abs(d) > 0.15 && a * s < -0.05 && b * s < -0.05)
      fault("line swings out", even[i], `${d.toFixed(2)} m`);
  });
}

// 5b. The road beyond the south crossing has the lines the scan shows there.
{
  const inked = stack(
    trianglesIn(scene, [1010, 1300, 1060, 1340]).filter(
      (tri) => flatness(tri) > 0.9 && isPaint(tri),
    ),
  );
  const seen = {
    orange: [
      [1037.8, 1313.4],
      [1034.4, 1318.2],
      [1032.1, 1321.5],
    ],
    white: [
      [1041.9, 1316.4],
      [1037.2, 1320.7],
      [1034.1, 1324.5],
      [1031.6, 1313.8],
      [1027.9, 1319],
    ],
  };
  for (const [colour, places] of Object.entries(seen))
    for (const [x, z] of places) {
      const near = [-2, -1, 0, 1, 2].some((i) =>
        [-2, -1, 0, 1, 2].some((j) =>
          inked(x + i * 0.1, z + j * 0.1).some(
            ({ tri: { color } }) => color.b > 0.5 === (colour === "white"),
          ),
        ),
      );
      if (!near) fault(`no ${colour} line`, [x, z]);
    }
}

// 5c. The paving's edge under the hill has no spurs, notches or sharp corners.
{
  const { hill } = NORTH;
  hill.slice(1, -1).forEach((p, i) => {
    const [a, c] = [hill[i], hill[i + 2]];
    const u = [p[0] - a[0], p[1] - a[1]],
      w = [c[0] - p[0], c[1] - p[1]];
    const turn = Math.abs(
      Math.atan2(u[0] * w[1] - u[1] * w[0], u[0] * w[0] + u[1] * w[1]),
    );
    if (turn > 0.42) fault("corner in the paving's edge", p, turn.toFixed(2));
  });
}

// 5d. Trees elsewhere stay put when the woods at the junction change: three of
// those planted after them, as they stood in v0.5.3.
{
  road.update(road.pts[0].clone().set(-240, 0, 600), 3000);
  scene.updateMatrixWorld(true);
  const matrix = new T.Matrix4(),
    standing = [];
  scene.traverse((o) => {
    if (o.isInstancedMesh && /Cone|Icosa/.test(o.geometry.type))
      for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, matrix);
        standing.push([matrix.elements[12], matrix.elements[14]]);
      }
  });
  for (const [x, z] of [
    [982.7, 1260.5],
    [-66.9, -425.8],
    [-398.7, 975.3],
  ])
    if (!standing.some(([a, b]) => Math.hypot(a - x, b - z) < 0.2))
      fault("tree gone from its place", [x, z]);
  // 5e. The hill beside Route 137 stays wooded: v0.5.3 had 410 crowns here.
  const woods = standing.filter(
    ([x, z]) => x > 1705 && x < 1851 && z > 350 && z < 450,
  ).length;
  if (woods < 410 * 0.85) fault("woods thinned", [1778, 400], `${woods}`);
  const { inPolygon } = await import("../src/network.ts");
  for (const [x, z] of standing)
    if (inPolygon(x, z, NORTH.apron)) fault("tree before the wall", [x, z]);
}

// 6. What stands on the islands is listed with where it was seen.
const { inPolygon } = await import("../src/network.ts");
const solid = stack(all.filter((tri) => !isPaint(tri)));
const known = [
  ...(NORTH.standing ?? []).map(({ at, reach }) => ({ at, reach: reach ?? 1 })),
  ...(NORTH.trees ?? []).map(([x, z]) => ({ at: [x, z], reach: 2.4 })),
  // The railing along the paved corner.
  ...(NORTH.guard ?? []).flatMap((p, i, line) =>
    i
      ? Array.from({ length: 40 }, (_, k) => ({
          at: [0, 1].map((c) => p[c] + ((line[i - 1][c] - p[c]) * k) / 40),
          reach: 0.4,
        }))
      : [],
  ),
];
for (const island of [...NORTH.islands, NORTH.gravel])
  for (let x = BOX[0]; x < BOX[2]; x += 0.4)
    for (let z = BOX[1]; z < BOX[3]; z += 0.4) {
      if (!inPolygon(x, z, island)) continue;
      const base = ground.surface({ x, y: 0, z });
      const thing = solid(x, z).find(({ y }) => y > base + 0.6 && y < base + 2);
      if (
        thing &&
        !known.some(({ at: [a, c], reach }) => Math.hypot(a - x, c - z) < reach)
      )
        fault("unaccounted for on an island", [x, z]);
    }

const count = Object.fromEntries(
  Object.entries(faults).map(([k, v]) => [k, v.length]),
);
for (const [kind, list] of Object.entries(faults))
  console.log(kind, JSON.stringify(list.slice(0, 40)));
assert.deepEqual(count, {}, "visible faults at the north junction");
console.log("visual ok", { samples, rails: rails.length });
