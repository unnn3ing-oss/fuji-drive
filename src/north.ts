// What stands at the junction at the north end of the bridge (河口湖大橋北): the
// lake walk with its rail, the raised corner, the walls under the hill, lamps
// and signs. Places and heights are read from the road scan (northdata.ts); the
// faces of the signs follow street photos (2024-10). Post spacing, sections of
// steel and all colours are estimates.
import * as T from "three/webgpu";
import { retro } from "./lamps";
import { builder, canvas } from "./furniture";
import { pavers } from "./bridgework";
import { southHeight } from "./junction";
import { inPolygon, type Path } from "./network";
import { fairApproach, UPSTAND_TOP, WALK_TOP } from "./northdata";
import { NORTH, type Point } from "./rules";

/** Points every `step` metres along a line, with its last. */
function along(line: Point[], step: number): Point[] {
  const out: Point[] = [];
  let left = 0;
  line.slice(1).forEach(([x, z], i) => {
    const [a, b] = line[i],
      length = Math.hypot(x - a, z - b);
    for (; left < length; left += step)
      out.push([a + ((x - a) * left) / length, b + ((z - b) * left) / length]);
    left -= length;
  });
  const end = line[line.length - 1],
    last = out[out.length - 1];
  if (Math.hypot(end[0] - last[0], end[1] - last[1]) < step / 2) out.pop();
  return [...out, end];
}

/** The nearest place to p on a line. */
function beside(line: Point[], [x, z]: Point): Point {
  let best = Infinity,
    found = line[0];
  line.slice(1).forEach(([c, d], i) => {
    const [a, b] = line[i],
      u = c - a,
      v = d - b;
    const t = T.MathUtils.clamp(
      ((x - a) * u + (z - b) * v) / (u * u + v * v || 1),
      0,
      1,
    );
    const q: Point = [a + u * t, b + v * t],
      gap = Math.hypot(x - q[0], z - q[1]);
    if (gap < best) [best, found] = [gap, q];
  });
  return found;
}

type Foot = { x: number; y: number; z: number; out: T.Vector3 };

/**
 * Places every 3 m along the foot of the hill: at its two walls, and past the
 * paved apron up the north-east arm, where the scan shows trees but no wall,
 * and on along the road for as far again as v0.5.3 planted it.
 */
export function hillFoot(paths: Path[]): Foot[] {
  const height = southHeight(paths, { x: 0, z: 0 });
  const corner = NORTH.hill.findIndex(([, z]) => z > NORTH.foot[0][1]);
  const apron: Point[] = [[1717, 420], ...NORTH.hill.slice(0, corner)];
  // The rest of the arm, about where v0.5.3 had the foot. It comes last: each
  // tree is placed by chance, so those of the lines before it stay put.
  const arm: Point[] = [
    [1841, 354],
    [1800, 371],
    [1770, 382],
    [1748, 394],
    [1730, 409],
    apron[0],
  ];
  return [apron, NORTH.foot, NORTH.wall, arm].flatMap((line) =>
    footOf(line, height),
  );
}

function footOf(
  line: Point[],
  height: (x: number, z: number) => number,
): Foot[] {
  const pts = along(line, 3);
  return pts.map(([x, z], i) => {
    const [a, b] = pts[Math.max(0, i - 1)],
      [c, d] = pts[Math.min(pts.length - 1, i + 1)],
      length = Math.hypot(c - a, d - b);
    // The hill lies to the south-east.
    const sign = d - b - (c - a) > 0 ? 1 : -1;
    const out = new T.Vector3(
      ((d - b) / length) * sign,
      0,
      (-(c - a) / length) * sign,
    );
    return { x, z, y: height(x, z), out };
  });
}

export function northJunction(
  scene: T.Scene,
  ground: (p: T.Vector3) => number,
  paths: Path[],
) {
  const kit = builder(scene, ground);
  const { add, flat, spot, box, beam, block } = kit;
  const road = southHeight(paths, { x: 0, z: 0 });
  const concrete = new T.MeshLambertMaterial({
      map: stains(),
      side: T.DoubleSide,
    }),
    kerbstone = flat(0xb9b7ae),
    brown = flat(0x5a3a2a),
    black = flat(0x2a2522),
    trunk = flat(0x5a3a2a),
    grey = flat(0x8f918c);
  const face = (quad: T.Vector3[], uv: number[][], m: T.Material) => {
    const g = new T.BufferGeometry().setFromPoints(
      [0, 1, 2, 0, 2, 3].map((k) => quad[k]),
    );
    g.setAttribute(
      "uv",
      new T.Float32BufferAttribute(
        [0, 1, 2, 0, 2, 3].flatMap((k) => uv[k]),
        2,
      ),
    );
    g.computeVertexNormals();
    add(g, m);
  };

  // Walls under the hill. By the island the scan has a battered one of 1.6 m
  // with a fence on it; along the bypass it rises past 8 m, how far beyond
  // cannot be seen.
  for (const [line, tall, batter] of [
    [NORTH.foot, 1.6, 0.5],
    [NORTH.wall, 8, 3.2],
  ] as [Point[], number, number][]) {
    const foot = footOf(line, road);
    // The ends slope down to the ground.
    const rise = (i: number) =>
      tall * Math.min(1, (Math.min(i, foot.length - 1 - i) + 0.6) / 3);
    foot.slice(1).forEach((b, k) => {
      const a = foot[k];
      const low = (f: Foot) => new T.Vector3(f.x, f.y - 0.6, f.z);
      const high = (f: Foot, i: number) =>
        new T.Vector3(f.x, f.y + rise(i), f.z).addScaledVector(
          f.out,
          (batter * rise(i)) / tall,
        );
      const [p, q] = [high(a, k), high(b, k + 1)];
      face(
        [low(a), low(b), q, p],
        [
          [k / 2, 0],
          [(k + 1) / 2, 0],
          [(k + 1) / 2, rise(k + 1) / 2.8],
          [k / 2, rise(k) / 2.8],
        ],
        concrete,
      );
      beam(p, q, -0.05, 0.14, 0.4, concrete);
      for (const y of [0.7, 1.3]) beam(p, q, y, 0.07, 0.06, brown);
      box(p.clone().setY(p.y + 0.75), 0.1, 1.5, 0.1, 0, brown);
      block(new T.Vector3(a.x, a.y, a.z), new T.Vector3(b.x, b.y, b.z));
    });
  }

  // The walk along the lake, one piece from the bridge deck to Route 137's: a
  // kerb, the paving, and an upstand that carries the only rail.
  const paving = new T.MeshLambertMaterial({
    map: pavers(),
    side: T.DoubleSide,
  });
  paving.userData.footway = true;
  const walk = (inner: Point[], outer: Point[], railed: boolean) => {
    const stations = along(inner, 1);
    const heights = stations.map((p) => road(...p));
    const level = railed ? fairApproach(heights) : heights;
    const row = stations.map((p, i) => {
      const q = beside(outer, p),
        y = level[i],
        width = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      const u = (q[0] - p[0]) / width,
        v = (q[1] - p[1]) / width;
      // A place `w` metres out from the kerb, `lift` above the road there.
      const at = (w: number, lift: number) =>
        new T.Vector3(p[0] + u * w, y + lift, p[1] + v * w);
      return { at, width };
    });
    let run = 0;
    row.slice(1).forEach((b, i) => {
      const a = row[i],
        length = a.at(0, 0).distanceTo(b.at(0, 0));
      const strip = (
        from: [(r: typeof a) => number, number],
        to: [(r: typeof a) => number, number],
        m: T.Material,
      ) =>
        face(
          [
            a.at(from[0](a), from[1]),
            b.at(from[0](b), from[1]),
            b.at(to[0](b), to[1]),
            a.at(to[0](a), to[1]),
          ],
          [
            [run / 1.6, 0],
            [(run + length) / 1.6, 0],
            [(run + length) / 1.6, b.width / 1.6],
            [run / 1.6, a.width / 1.6],
          ],
          m,
        );
      const edge = (w: number) => () => w;
      const out = (w: number) => (r: typeof a) => r.width + w;
      strip([edge(0), -0.12], [edge(0), WALK_TOP], kerbstone);
      strip([edge(0), WALK_TOP], [edge(0.15), WALK_TOP], kerbstone);
      strip([edge(0.15), WALK_TOP], [out(0), WALK_TOP], paving);
      if (!railed) {
        strip([out(0), WALK_TOP], [out(0), -0.6], kerbstone);
        run += length;
        return;
      }
      strip([out(0), WALK_TOP], [out(0), UPSTAND_TOP], kerbstone);
      strip([out(0), UPSTAND_TOP], [out(0.3), UPSTAND_TOP], kerbstone);
      strip([out(0.3), UPSTAND_TOP], [out(0.3), -1.1], kerbstone);
      const [p, q] = [a.at(a.width + 0.15, 0), b.at(b.width + 0.15, 0)];
      // Rails at the heights the scan's returns gather at.
      for (const y of [0.55, 1.2, 1.38]) beam(p, q, y, 0.05, 0.05, black);
      beam(p, q, 1.52, 0.08, 0.08, black);
      if (i % 2 === 0)
        box(
          p.clone().setY(p.y + UPSTAND_TOP + 0.56),
          0.08,
          1.12,
          0.08,
          0,
          black,
        );
      block(p, q);
      run += length;
    });
  };
  walk(NORTH.walk.inner, NORTH.walk.outer, true);
  walk(NORTH.hillWalk.inner, NORTH.hillWalk.outer, false);

  // The low railing on the ring side of the corner.
  {
    const line = along(NORTH.guard, 2).map(([x, z]) => spot(x, z));
    line.slice(1).forEach((b, i) => {
      const a = line[i];
      for (const y of [0.25, 0.5, 0.7]) beam(a, b, y, 0.05, 0.05, black);
      box(a.clone().setY(a.y + 0.38), 0.08, 0.76, 0.08, 0, black);
      block(a, b);
    });
  }
  // Young trees in its beds, at their scanned heights; kinds unknown.
  const leaves = flat(0x4c6b39),
    shrub = flat(0x55703c);
  for (const [x, z, tall] of NORTH.trees) {
    const base = spot(x, z);
    box(
      base.clone().setY(base.y + tall * 0.25),
      0.12,
      tall * 0.5,
      0.12,
      0,
      trunk,
    );
    for (const [dy, r, dx] of [
      [0.5, 0.2, 0.12],
      [0.68, 0.24, -0.1],
      [0.86, 0.16, 0.04],
    ])
      add(
        new T.IcosahedronGeometry(tall * r, 1).translate(
          x + dx * tall,
          base.y + tall * dy,
          z - dx * tall * 0.6,
        ),
        leaves,
      );
  }
  // Low ground cover, scattered at regular steps (estimate).
  for (const bed of Object.values(NORTH.beds))
    for (const [i, [x, z]] of along([...bed, bed[0]], 1.7).entries()) {
      const [cx, cz] = [0, 1].map(
        (k) => bed.reduce((sum, p) => sum + p[k], 0) / bed.length,
      );
      const t = 0.18 + (i % 3) * 0.16;
      const p = spot(x + (cx - x) * t, z + (cz - z) * t);
      add(
        new T.IcosahedronGeometry(0.42 + (i % 4) * 0.07, 1)
          .scale(1, 0.55, 1)
          .translate(p.x, p.y + 0.12, p.z),
        shrub,
      );
    }

  // The two cabinets the scan shows, both on the corner; sizes are estimates.
  for (const { what, at } of NORTH.standing)
    if (what === "cabinet") box(spot(...at, 0.55), 0.7, 1.1, 0.45, 0.75, grey);

  // Lamp masts at their scanned places and heights. The arms are as in the
  // photos.
  for (const [x, z, tall] of [
    [1631.9, 532.7, 9],
    [1642.7, 539, 7],
  ]) {
    const base = spot(x, z);
    const up = (y: number, far = 0) =>
      new T.Vector3(x - far * 0.7, base.y + y, z - far * 0.7);
    box(up((tall - 1.2) / 2), 0.18, tall - 1.2, 0.18, 0, brown);
    for (const s of [-1, 1]) {
      const arm = new T.CatmullRomCurve3([
        up(tall - 1.4),
        up(tall - 0.3, 0.5 * s),
        up(tall, 1.8 * s),
      ]);
      add(new T.TubeGeometry(arm, 8, 0.06, 6), brown);
      box(up(tall - 0.05, 2 * s), 0.3, 0.14, 0.6, Math.PI / 4, black);
    }
  }

  // The bridge's name over the road, from its mast on the large island.
  {
    const travel = new T.Vector3(-0.7, 0, 0.7).normalize(),
      yaw = Math.atan2(-travel.x, -travel.z);
    const reach = new T.Vector3(-0.71, 0, -0.71);
    const base = spot(1641.5, 522.2);
    const up = (y: number, far = 0) =>
      base
        .clone()
        .addScaledVector(reach, far)
        .setY(base.y + y);
    box(up(3.4), 0.24, 6.8, 0.24, yaw, brown);
    beam(up(0), up(0, 5.6), 6.3, 0.16, 0.16, brown);
    const p = up(6, 3.8).addScaledVector(travel, -0.14);
    add(
      new T.PlaneGeometry(3.6, 0.85).rotateY(yaw).translate(p.x, p.y, p.z),
      retro(new T.MeshBasicMaterial({ map: bridgeName() })),
    );
    block(up(0, -0.2), up(0, 0.2));
  }

  // The direction board of the photos, facing those who come up the eastern
  // shore. The scan has no post of its own for it by the lake, so it hangs on
  // the signal mast there (estimate).
  {
    const [x, z] = NORTH.signals[1],
      yaw = Math.atan2(0.71, 0.71),
      p = spot(x - 0.6, z - 0.6, 6.3);
    add(
      new T.PlaneGeometry(2.2, 2.2)
        .rotateY(yaw)
        .translate(p.x + 0.15, p.y, p.z + 0.15),
      retro(new T.MeshBasicMaterial({ map: directions() })),
    );
  }

  return {
    // The walk and the walls are part of the land.
    furniture: kit.finish([concrete, kerbstone, paving], [trunk, leaves]),
    barriers: kit.barriers,
    onIsland: (x: number, z: number) =>
      NORTH.islands.some((o) => inPolygon(x, z, o)),
  };
}

/** Weathered concrete, a few metres to a tile. */
function stains() {
  const t = canvas(256, 128, (c) => {
    c.fillStyle = "#9a988f";
    c.fillRect(0, 0, 256, 128);
    for (let i = 0; i < 260; i++) {
      const x = (i * 97) % 256,
        y = (i * 53) % 128;
      c.fillStyle = i % 3 ? "rgba(60,66,44,.10)" : "rgba(235,232,220,.12)";
      c.fillRect(x, y, 3 + (i % 7), 6 + (i % 23));
    }
    c.fillStyle = "rgba(50,50,46,.35)";
    c.fillRect(0, 0, 2, 128);
  });
  t.wrapS = T.RepeatWrapping;
  return t;
}

function bridgeName() {
  return canvas(512, 120, (c) => {
    c.fillStyle = "#e9ebe6";
    c.fillRect(0, 0, 512, 120);
    c.fillStyle = "#173c63";
    c.font = "bold 58px sans-serif";
    c.fillText("河口湖大橋", 18, 66);
    c.font = "28px Arial";
    c.fillText("Kawaguchiko-ohashi Brg.", 18, 102);
    c.strokeStyle = "#5d6b78";
    c.lineWidth = 5;
    c.beginPath();
    c.moveTo(350, 76);
    c.quadraticCurveTo(425, 20, 500, 66);
    c.moveTo(350, 84);
    c.lineTo(500, 74);
    c.stroke();
  });
}

/** 国道139号・河口湖大橋 to the left, 甲府・笛吹 to the right. */
function directions() {
  return canvas(256, 256, (c) => {
    c.fillStyle = "#1d5fbf";
    c.fillRect(0, 0, 256, 256);
    c.strokeStyle = c.fillStyle = "#fff";
    c.lineWidth = 4;
    c.strokeRect(5, 5, 246, 246);
    c.textAlign = "center";
    c.font = "bold 25px sans-serif";
    c.fillText("国道139号", 70, 42);
    c.fillText("河口湖大橋", 70, 112);
    c.fillText("甲府", 190, 42);
    c.fillText("笛吹", 190, 112);
    c.font = "17px Arial";
    c.fillText("ROUTE139", 70, 64);
    c.fillText("Kawaguchi-ohashi", 70, 133);
    c.fillText("Kofu", 190, 64);
    c.fillText("Fuefuki", 190, 133);
    c.lineWidth = 10;
    c.beginPath();
    c.moveTo(128, 236);
    c.lineTo(128, 180);
    c.moveTo(44, 180);
    c.lineTo(212, 180);
    c.stroke();
    for (const s of [-1, 1]) {
      c.beginPath();
      c.moveTo(128 + s * 108, 180);
      c.lineTo(128 + s * 78, 162);
      c.lineTo(128 + s * 78, 198);
      c.fill();
    }
  });
}
