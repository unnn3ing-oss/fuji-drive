// Faults a player sees at the north junction that no lane or collision check
// measures: paint buried under kerbs, surfaces lying on one another, two rails
// where there is one, a walk that breaks off, lines that zigzag, and things
// standing on the islands that nothing accounts for.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as T from "three/webgpu";
import { createHash } from "node:crypto";
import { Matrix4 } from "three/webgpu";
import { gameScene, stack, trianglesIn } from "./scene.mjs";
const { NORTH } = await import("../src/rules.ts");
const { WORN } = await import("../src/roadpaint.ts");

const BOX = [1500, 420, 1720, 670];
const { scene, road, fixed } = gameScene();
// The woods away from the museum bend, the interchange and the tunnel stand
// exactly where v0.5.6 (357ac9d) grew them: the digest is of its cones.
{
  const places = [],
    m = new Matrix4();
  for (const group of fixed)
    group.traverse((o) => {
      if (!o.isInstancedMesh || o.geometry.type !== "ConeGeometry") return;
      for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, m);
        const x = m.elements[12],
          z = m.elements[14];
        if (!(x > 1550 && x < 2350 && z > -450 && z < 420))
          places.push(x.toFixed(1) + " " + z.toFixed(1));
      }
    });
  const digest = createHash("sha256")
    .update(places.sort().join("\n"))
    .digest("hex");
  if (places.length !== 8448 || !digest.startsWith("f3a9d88e95db16f1"))
    throw new Error(`the distant woods moved: ${places.length} cones`);
}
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

// 4b2. Nothing lies over the orange line.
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
      Math.min(Math.abs(turns[i]), Math.abs(turns[i - 1])) > 0.2 &&
      // The end of solid-9 as the owner drew it (decided 2026-12-26).
      Math.hypot(points[i + 1][0] - 1637.5, points[i + 1][1] - 559.2) > 0.3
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

// 6. Over the whole map: no dash lies under an orange line, peeking out from
// beside it, and no orange line has a kink.
{
  const level = trianglesIn(
    scene,
    [-1e5, -1e5, 1e5, 1e5],
    (o) =>
      o.userData.far ||
      !(
        o.name === "centre-line" ||
        (o.material.isMeshBasicMaterial && !o.material.map)
      ),
  ).filter((tri) => flatness(tri) > 0.9);
  const isOrange = ({ color: c }) =>
    c.r > 0.6 && c.g > 0.2 && c.g < 0.55 && c.b < 0.15;
  const orange = level.filter(isOrange);
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

  // A dash is a short, narrow piece of white or worn paint on its own.
  const over = stack(orange);
  const pieces = new Map(),
    parent = [];
  const root = (i) => (parent[i] === i ? i : (parent[i] = root(parent[i])));
  const white = level.filter((tri) => isPaint(tri) && !isOrange(tri));
  const at = new Map();
  white.forEach((tri, i) => {
    parent[i] = i;
    for (const q of tri.t) {
      const key = `${tri.mesh.id} ${q[0].toFixed(3)} ${q[2].toFixed(3)}`;
      if (at.has(key)) parent[root(i)] = root(at.get(key));
      else at.set(key, i);
    }
  });
  white.forEach((tri, i) => {
    if (!pieces.has(root(i))) pieces.set(root(i), []);
    pieces.get(root(i)).push(tri);
  });
  let dashes = 0;
  for (const piece of pieces.values()) {
    const points = piece.flatMap((tri) => tri.t.map((q) => [q[0], q[2]]));
    const [x, z] = [0, 1].map(
      (c) => points.reduce((a, p) => a + p[c], 0) / points.length,
    );
    let [xx, xz, zz] = [0, 0, 0];
    for (const [a, b] of points) {
      xx += (a - x) ** 2;
      xz += (a - x) * (b - z);
      zz += (b - z) ** 2;
    }
    const turn = Math.atan2(2 * xz, xx - zz) / 2,
      [u, v] = [Math.cos(turn), Math.sin(turn)];
    const span = (values) => Math.max(...values) - Math.min(...values);
    const length = span(points.map(([a, b]) => a * u + b * v)),
      width = span(points.map(([a, b]) => b * u - a * v));
    if (length < 0.5 || length > 9 || width > 0.35) continue;
    dashes++;
    // Also along its sides, 3 mm or less in: no sliver of it under the line.
    const hidden = piece.some(({ t }) =>
      [
        [1 / 3, 1 / 3],
        [0.98, 0.01],
        [0.01, 0.98],
        [0.01, 0.01],
        [0.495, 0.495],
        [0.495, 0.01],
        [0.01, 0.495],
      ].some(([a, b]) => {
        const [px, pz] = [0, 2].map(
          (k) => t[0][k] * (1 - a - b) + t[1][k] * a + t[2][k] * b,
        );
        return over(px, pz).length > 0;
      }),
    );
    if (hidden) fault("dash under an orange line", [x, z]);
  }
  if (dashes < 200) fault("dashes not looked at", [0, 0], `${dashes}`);

  // Each quad of a line gives the segment along its middle; the segments are
  // then chained into lines.
  const segments = [];
  for (let i = 0; i + 1 < orange.length; i++) {
    const [a, b] = [orange[i], orange[i + 1]];
    const corners = [];
    for (const q of [...a.t, ...b.t])
      if (!corners.some((p) => d(p, [q[0], q[2]]) < 1e-4))
        corners.push([q[0], q[2]]);
    if (a.mesh !== b.mesh || corners.length !== 4) continue;
    i++;
    // The two shortest opposite sides are its ends.
    const [ends] = [
      [0, 1, 2, 3],
      [0, 2, 1, 3],
      [0, 3, 1, 2],
    ]
      .map((k) => k.map((n) => corners[n]))
      .map(([p, q, r, s]) => ({
        wide: (d(p, q) + d(r, s)) / 2,
        line: [
          [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2],
          [(r[0] + s[0]) / 2, (r[1] + s[1]) / 2],
        ],
      }))
      .sort((p, q) => p.wide - q.wide);
    if (ends.wide < 0.45 && d(...ends.line) > 0.4) segments.push(ends.line);
  }
  const used = new Set(),
    lines = [];
  /** An unused segment going on from the end of `line`: its far end. */
  const next = (line) => {
    const [a, b] = line.slice(-2),
      l = d(a, b),
      way = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    let best;
    segments.forEach((s, j) => {
      if (used.has(j)) return;
      for (const k of [0, 1]) {
        const gap = d(b, s[k]),
          far = s[1 - k];
        if (gap > 0.45 || (best && gap >= best.gap)) continue;
        const ahead =
          ((far[0] - s[k][0]) * way[0] + (far[1] - s[k][1]) * way[1]) /
          d(far, s[k]);
        if (ahead > 0.85) best = { j, gap, far };
      }
    });
    return best;
  };
  segments.forEach((segment, i) => {
    if (used.has(i)) return;
    used.add(i);
    const line = [...segment];
    for (let end = 0; end < 2; end++) {
      for (let on = next(line); on; on = next(line)) {
        used.add(on.j);
        const [a, b] = line.slice(-2);
        if (
          d(b, on.far) > 0.05 &&
          (on.far[0] - b[0]) * (b[0] - a[0]) +
            (on.far[1] - b[1]) * (b[1] - a[1]) >
            0
        )
          line.push(on.far);
      }
      line.reverse();
    }
    lines.push(line);
  });
  // A kink: a point off the smooth curve (a parabola) that best fits the line
  // REACH metres each way. Where the road itself turns a corner (its points,
  // from OSM, bend over 10 degrees), the line has to turn with it.
  const STEP = 0.25,
    REACH = 4,
    W = REACH / STEP;
  // Traced paint is held tighter than lines laid along the road's points.
  const most = ([x, z]) => (inside([x, z]) ? 0.015 : 0.03);
  const corners = road.pts.filter((p, i, all) => {
    const [a, b] = [all.at(i - 1), all[(i + 1) % all.length]];
    const turn =
      Math.atan2(b.z - p.z, b.x - p.x) - Math.atan2(p.z - a.z, p.x - a.x);
    return Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) > Math.PI / 18;
  });
  let looked = 0;
  for (const line of lines) {
    const even = [line[0]];
    let carry = STEP;
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1], line[i]],
        l = d(a, b);
      for (; carry <= l; carry += STEP)
        even.push([0, 1].map((c) => a[c] + ((b[c] - a[c]) * carry) / l));
      carry -= l;
    }
    for (let i = W; i < even.length - W; i++) {
      const [a, b] = [even[i - W], even[i + W]],
        l = d(a, b),
        u = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
      const local = even
        .slice(i - W, i + W + 1)
        .map((p) => [
          (p[0] - even[i][0]) * u[0] + (p[1] - even[i][1]) * u[1],
          (p[1] - even[i][1]) * u[0] - (p[0] - even[i][0]) * u[1],
        ]);
      // Least squares y = c0 + c1 x + c2 x2; the point itself is at (0, 0).
      const S = [0, 0, 0, 0, 0],
        Y = [0, 0, 0];
      for (const [x, y] of local)
        for (let k = 0; k < 5; k++) {
          S[k] += x ** k;
          if (k < 3) Y[k] += x ** k * y;
        }
      const M = [0, 1, 2].map((r) => [S[r], S[r + 1], S[r + 2], Y[r]]);
      for (let k = 0; k < 3; k++)
        for (let r = 0; r < 3; r++)
          if (r !== k) {
            const f = M[r][k] / M[k][k];
            for (let q = k; q < 4; q++) M[r][q] -= f * M[k][q];
          }
      const off = Math.abs(M[0][3] / M[0][0]);
      looked++;
      // line-new-4 as the owner drew it (decided 2026-12-26): 0.017 m here.
      const owners =
        Math.hypot(even[i][0] - 1709.7, even[i][1] - 423.5) < 1 && off < 0.018;
      if (
        off > most(even[i]) &&
        !owners &&
        !corners.some((p) => Math.hypot(p.x - even[i][0], p.z - even[i][1]) < 8)
      )
        fault("kink in an orange line", even[i], `${off.toFixed(3)} m`);
    }
  }
  if (looked < 8000) fault("orange lines not looked at", [0, 0], `${looked}`);
}

// 7. Over the whole map: no chevron, letter, bar, arrow or dash lies on an
// orange line, and no orange line jumps sideways or changes width where one
// piece of it takes over from another.
{
  const level = trianglesIn(
    scene,
    [-1e5, -1e5, 1e5, 1e5],
    (o) =>
      o.userData.far ||
      !(o.name === "centre-line" || o.material.isMeshBasicMaterial),
  ).filter((tri) => flatness(tri) > 0.9);
  const isOrange = ({ mesh, color: c }) =>
    !mesh.material.map && c.r > 0.6 && c.g > 0.2 && c.g < 0.55 && c.b < 0.15;
  const orange = level.filter(isOrange);
  // Road lettering may be drawn as a sheet with the characters on it.
  const white = level.filter(
    (tri) => !isOrange(tri) && (isPaint(tri) || tri.mesh.material.transparent),
  );
  // The orange "40"s painted in a lane are lettering, not lines.
  const { inPolygon } = await import("../src/network.ts");
  const { NORTH } = await import("../src/northdata.ts");
  const figures = NORTH.shapes
    .filter((parts) => parts.some((p) => p.orange))
    .map((parts) => parts[0]);
  const figure = (x, z) =>
    figures.some(
      (o) =>
        Math.hypot(o[0][0] - x, o[0][1] - z) < 8 &&
        [-0.03, 0, 0.03].some((u) =>
          [-0.03, 0, 0.03].some((v) => inPolygon(x + u, z + v, o)),
        ),
    );
  // The ends of every piece: sides as wide as a line that only one triangle has.
  const key = (p) => `${p[0].toFixed(3)} ${p[2].toFixed(3)}`;
  const sides = new Map();
  for (const { t } of orange)
    for (let i = 0; i < 3; i++) {
      const [a, b, c] = [t[i], t[(i + 1) % 3], t[(i + 2) % 3]];
      const name = [key(a), key(b)].sort().join();
      const side = sides.get(name) ?? { a, b, c, count: 0 };
      side.count++;
      sides.set(name, side);
    }
  const ink = stack(orange);
  // Where an orange line really stops: a side as wide as a line with no orange
  // beyond it.
  const tips = [...sides.values()].flatMap(({ a, b, c }) => {
    const wide = Math.hypot(b[0] - a[0], b[2] - a[2]);
    if (wide < 0.1 || wide > 0.34) return [];
    const m = [(a[0] + b[0]) / 2, (a[2] + b[2]) / 2];
    let t = [-(b[2] - a[2]) / wide, (b[0] - a[0]) / wide];
    if ((c[0] - m[0]) * t[0] + (c[2] - m[1]) * t[1] > 0) t = [-t[0], -t[1]];
    return ink(m[0] + t[0] * 0.05, m[1] + t[1] * 0.05).length ? [] : [m];
  });
  /** At an orange line's middle: paint may abut one (the trace is good to
   * about 6 cm), never reach its middle. */
  const under = (x, z) =>
    [-0.05, 0.05].every((u) => ink(x + u, z).length && ink(x, z + u).length);
  let tried = 0;
  const hits = new Map();
  for (const { t, mesh } of white) {
    const long = Math.max(
      ...[0, 1, 2].map((i) =>
        Math.hypot(t[(i + 1) % 3][0] - t[i][0], t[(i + 1) % 3][2] - t[i][2]),
      ),
    );
    const n = Math.min(80, Math.ceil(long / 0.05));
    for (let i = 0; i < n; i++)
      for (let j = 0; i + j < n; j++) {
        const [x, z] = [0, 2].map(
          (k) =>
            t[0][k] +
            ((t[1][k] - t[0][k]) * (i + 1 / 3) +
              (t[2][k] - t[0][k]) * (j + 1 / 3)) /
              n,
        );
        tried++;
        if (!under(x, z) || figure(x, z)) continue;
        // A stop line may close the end of the line it is drawn to.
        if (
          mesh.isInstancedMesh &&
          tips.some((p) => Math.hypot(p[0] - x, p[1] - z) < 0.5)
        )
          continue;
        const key = `${Math.round(x / 3)} ${Math.round(z / 3)}`;
        const hit = hits.get(key) ?? { p: [x, z], count: 0 };
        hit.count++;
        hits.set(key, hit);
      }
  }
  for (const { p, count } of hits.values())
    if (count > 3) fault("paint on an orange line", p, `${count}`);
  if (tried < 1e5) fault("paint not looked at", [0, 0], `${tried}`);

  /** The orange across a place, as runs of metres along `n`. */
  const across = ([x, z], [u, v]) => {
    const runs = [];
    for (let w = -0.4; w <= 0.4; w += 0.002) {
      if (!ink(x + u * w, z + v * w).length) continue;
      const last = runs.at(-1);
      if (last && w - last[1] < 0.003) last[1] = w;
      else runs.push([w, w]);
    }
    return runs;
  };
  let ends = 0;
  for (const { a, b, c, count } of sides.values()) {
    const wide = Math.hypot(b[0] - a[0], b[2] - a[2]);
    if (count > 1 || wide < 0.1 || wide > 0.34) continue;
    const m = [(a[0] + b[0]) / 2, (a[2] + b[2]) / 2];
    const n = [(b[0] - a[0]) / wide, (b[2] - a[2]) / wide];
    let t = [-n[1], n[0]];
    if ((c[0] - m[0]) * t[0] + (c[2] - m[1]) * t[1] > 0) t = [-t[0], -t[1]];
    // The third corner of a long thin triangle lies well along the line.
    if (Math.abs((c[0] - m[0]) * t[0] + (c[2] - m[1]) * t[1]) < 0.02) continue;
    if (figure(...m)) continue;
    ends++;
    const own = (runs) => runs.find(([p, q]) => p < 0.02 && q > -0.02);
    const on = (s) => across([m[0] + t[0] * s, m[1] + t[1] * s], n);
    const before = own(on(-0.02));
    if (!before) continue;
    const middle = ([p, q]) => (p + q) / 2;
    // Another piece goes on from here, at once or within a short gap.
    for (const gap of [0.02, 0.3]) {
      const after = on(gap);
      if (!after.length) continue;
      const same = own(after);
      if (!same || Math.abs(middle(same) - middle(before)) > 0.02)
        fault(
          "step in an orange line",
          m,
          [before, ...after].map((r) => r.map((w) => w.toFixed(3))).join(" "),
        );
    }
    // Nor is there a crack across it.
    if (on(0.06).length && [0.004, 0.012].some((s) => !own(on(s))))
      fault("crack in an orange line", m);
  }
  if (ends < 20) fault("orange ends not looked at", [0, 0], `${ends}`);
  console.log("orange", { samples: tried, ends });
}

// 7. Where Route 137 runs into the road survey, the lake-side edge line and the
// orange centre line carry on without a break.
{
  const { ring } = road.paths ? { ring: road.paths[0] } : road;
  const rows = ring.survey.rows;
  const run = ring.survey.runs[0].stretch,
    total = run.rows.at(-1)[run.columns?.indexOf("s") ?? 9];
  const end = rows.findIndex(
    (row, i) => row && row.s < total && rows[i + 1]?.s >= total,
  );
  const p = ring.pts[end];
  const near = stack(
    trianglesIn(scene, [p.x - 40, p.z - 40, p.x + 40, p.z + 40]).filter(
      (tri) => flatness(tri) > 0.9 && isPaint(tri),
    ),
  );
  const t = (total - rows[end].s) / (rows[end + 1].s - rows[end].s);
  for (const [name, w, reach] of [
    ["lake edge line", [-3.55, -3.15], 14],
    ["orange line", [-0.2, 0.2], 14],
  ])
    for (let d = -reach; d <= reach; d += 0.25) {
      const k = t + d / 3,
        i = end + Math.floor(k),
        f = k - Math.floor(k);
      const at = (o) =>
        ring.pts[i]
          .clone()
          .addScaledVector(ring.side[i], o)
          .lerp(
            ring.pts[i + 1].clone().addScaledVector(ring.side[i + 1], o),
            f,
          );
      let found = false;
      for (let o = w[0]; o <= w[1] && !found; o += 0.04) {
        const q = at(o);
        found = near(q.x, q.z).length > 0;
      }
      const q = at((w[0] + w[1]) / 2);
      if (!found) fault(`gap in the ${name} at the survey`, [q.x, q.z]);
    }
}

const count = Object.fromEntries(
  Object.entries(faults).map(([k, v]) => [k, v.length]),
);
for (const [kind, list] of Object.entries(faults))
  console.log(kind, JSON.stringify(list.slice(0, 40)));
assert.deepEqual(count, {}, "visible faults at the north junction");
console.log("visual ok", { samples, rails: rails.length });
