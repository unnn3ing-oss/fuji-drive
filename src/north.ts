// Furniture of the junction at the north end of the bridge (河口湖大橋北) and
// the concrete wall under the hill, after street photos (2024-10) and the GSI
// aerial. Places and sizes are estimates; kerbs and paint are in rules.ts.
import * as T from "three/webgpu";
import { builder, canvas } from "./furniture";
import { pavers } from "./bridgework";
import { inPolygon, type Path } from "./network";
import { roadSign, type Face } from "./markings";
import { NORTH, northAt, northShift } from "./rules";

/** How far up the eastern arm the wall runs from the junction, in metres. */
const REACH = 170;

/** Places just outside the paving on the hill side, from south to north. */
export function hillFoot(
  ring: Path,
  bypass: Path,
  paved: (x: number, z: number, margin: number) => boolean,
) {
  // The bypass hugs the hill; past its fork the eastern arm does.
  const run = bypass.pts.map((p, i) => ({ p, s: bypass.side[i] }));
  if (run[0].p.z < run[run.length - 1].p.z) run.reverse();
  const fork = run[run.length - 1].p;
  let from = 0;
  ring.pts.forEach((p, i) => {
    if (p.distanceTo(fork) < ring.pts[from].distanceTo(fork)) from = i;
  });
  const step = ring.pts[from + 5].z < ring.pts[from].z ? 1 : -1;
  for (let k = 1; k * 3 < REACH; k++) {
    const i = from + k * step;
    run.push({ p: ring.pts[i], s: ring.side[i] });
  }
  return run.map(({ p, s }) => {
    // The hill lies to the south-east.
    const out = s.x + s.z > 0 ? 1 : -1;
    let w = 4.5;
    const at = () => ({ x: p.x + s.x * w * out, z: p.z + s.z * w * out });
    while (w < 12 && paved(at().x, at().z, 1.4)) w += 0.3;
    return {
      ...at(),
      y: p.y,
      out: new T.Vector3(s.x * out, 0, s.z * out),
    };
  });
}

export function northJunction(
  scene: T.Scene,
  ground: (p: T.Vector3) => number,
  paved: (x: number, z: number, margin: number) => boolean,
  foot: ReturnType<typeof hillFoot>,
  drawn: (x: number, z: number) => number,
  ring: T.Vector3[],
) {
  const kit = builder(scene, ground);
  const { props, add, flat, spot, box, beam, block } = kit;
  const concrete = new T.MeshLambertMaterial({
      map: stains(),
      side: T.DoubleSide,
    }),
    brown = flat(0x5a3a2a),
    black = flat(0x1d1a19);

  // Battered concrete wall with a dark fence on top.
  let run = 0;
  for (let i = 1; i < foot.length; i++) {
    const [a, b] = [foot[i - 1], foot[i]];
    const low = (f: typeof a) => new T.Vector3(f.x, f.y - 0.3, f.z);
    const high = (f: typeof a) =>
      new T.Vector3(f.x, f.y + 2.8, f.z).addScaledVector(f.out, 0.9);
    const quad = [low(a), low(b), high(b), high(a)];
    if (quad.some((p) => paved(p.x, p.z, 0.3))) continue;
    const g = new T.BufferGeometry().setFromPoints(
      [0, 1, 2, 0, 2, 3].map((k) => quad[k]),
    );
    const next = run + Math.hypot(b.x - a.x, b.z - a.z) / 6;
    g.setAttribute(
      "uv",
      new T.Float32BufferAttribute(
        [run, 0, next, 0, next, 1, run, 0, next, 1, run, 1],
        2,
      ),
    );
    run = next;
    g.computeVertexNormals();
    add(g, concrete);
    const [p, q] = [high(a), high(b)];
    beam(p, q, -0.05, 0.14, 0.4, concrete);
    for (const y of [0.7, 1.3]) beam(p, q, y, 0.07, 0.06, brown);
    box(p.clone().setY(p.y + 0.75), 0.1, 1.5, 0.1, 0, brown);
    block(spot(a.x, a.z), spot(b.x, b.z));
  }

  /** A sign facing traffic that travels towards `travel`. */
  const sign = (face: Face, x: number, z: number, travel: number[], y = 0) =>
    props.add(
      roadSign(
        face,
        spot(x, z, y),
        new T.Vector3(travel[0], 0, travel[1]).normalize(),
      ),
    );
  // Yellow boards on the islands, and keep-left at the splitter's nose.
  sign("boardRight", 1637.5, 532.7, [-0.3, -1], -0.6);
  sign("boardLeft", 1629.3, 557.7, [-0.6, 0.8], -0.6);
  sign("keepLeft", 1627.8, 568.7, [-0.2, -1]);
  // The sign cluster where the eastern arm forks.
  for (const [face, x, y] of [
    ["noUTurn", 1647.2, 0],
    ["40", 1648, 0],
    ["noStopping", 1647.2, -0.85],
    ["noOvertaking", 1648, -0.85],
  ] as [Face, number, number][])
    sign(face, x, 519.2, [-0.7, 0.7], y);

  // The warning that the road parts, by the lake rail short of the lanes.
  {
    const [x, z] = northAt(78, -4.8),
      [u, v] = northAt(77, -4.8);
    sign("parting", x, z, [u - x, v - z]);
  }

  // The walk along the lake, on from the bridge's to the north-east, with the
  // dark fence on its outer edge.
  {
    const paving = new T.MeshLambertMaterial({
        map: pavers(),
        side: T.DoubleSide,
      }),
      kerb = flat(0xb9b7ae);
    const { outer, inner } = NORTH.walk;
    const top: number[] = [],
      uv: number[] = [];
    let run = 0;
    for (let i = 1; i < outer.length; i++) {
      const length = Math.hypot(
          outer[i][0] - outer[i - 1][0],
          outer[i][1] - outer[i - 1][1],
        ),
        steps = Math.ceil(length / 2);
      const at = (line: typeof outer, k: number, lift: number) => {
        const [a, b] = [line[i - 1], line[i]],
          t = k / steps;
        return spot(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, lift);
      };
      for (let k = 0; k < steps; k++) {
        const quad = [
          at(inner, k, 0.16),
          at(outer, k, 0.16),
          at(outer, k + 1, 0.16),
          at(inner, k + 1, 0.16),
        ];
        const u = (run + (length * k) / steps) / 1.6,
          v = (run + (length * (k + 1)) / steps) / 1.6;
        const corners = [
          [u, 0],
          [u, 1.2],
          [v, 1.2],
          [v, 0],
        ];
        for (const c of [0, 1, 2, 0, 2, 3]) {
          top.push(...quad[c].toArray());
          uv.push(...corners[c]);
        }
        beam(at(inner, k, 0), at(inner, k + 1, 0), -0.1, 0.27, 0.15, kerb);
        const [a, b] = [at(outer, k, 0.16), at(outer, k + 1, 0.16)];
        for (const y of [0.55, 0.85]) beam(a, b, y, 0.08, 0.06, black);
        box(a.clone().setY(a.y + 0.5), 0.13, 1, 0.13, 0, black);
        block(a, b);
      }
      run += length;
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(top, 3));
    g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
    g.computeVertexNormals();
    scene.add(new T.Mesh(g, paving));
  }

  // Gravel on the hill side of the approach, only where there is no road or
  // walk: the ring closes in on the bridge and leaves a narrowing wedge.
  const stones: number[] = [];
  // Clear of the asphalt, and of the ring's walk (its gravel shoulder where
  // that is drawn). Vertices sit on the ground as drawn, in half-metre cells,
  // so grass does not show through and no edge hangs in the air.
  const beside = ring.filter((p) => Math.hypot(p.x - 1570, p.z - 575) < 120);
  const free = (p: T.Vector3) => {
    if (paved(p.x, p.z, 0.02)) return false;
    return beside.every((a, i) => {
      const b = beside[i + 1];
      // As wide as the shoulder strip drawn at this point of the ring.
      const reach = Math.hypot(a.x - 1615.8, a.z - 539.8) > 75 ? 5.6 : 4.6;
      if (!b || Math.hypot(a.x - b.x, a.z - b.z) > 10) return true;
      const u = b.x - a.x,
        v = b.z - a.z;
      const t = Math.min(
        1,
        Math.max(0, ((p.x - a.x) * u + (p.z - a.z) * v) / (u * u + v * v || 1)),
      );
      return Math.hypot(p.x - a.x - u * t, p.z - a.z - v * t) > reach;
    });
  };
  const ROWS = 18;
  for (let d = 34; d < 130; d += 0.5) {
    const inner = (k: number) => 3.76 + northShift(k);
    for (let n = 0; n < ROWS; n++) {
      const [a, b, c, e] = [
        [d, n],
        [d + 0.5, n],
        [d + 0.5, n + 1],
        [d, n + 1],
      ].map(([k, m]) => {
        const [x, z] = northAt(k, inner(k) + ((12.5 - inner(k)) * m) / ROWS);
        return new T.Vector3(x, drawn(x, z) + 0.02, z);
      });
      if (![a, b, c, e].every(free)) continue;
      for (const [p, q, r] of [
        [a, b, c],
        [a, c, e],
      ]) {
        // Wound to face up.
        const up = new T.Triangle(p, q, r).getNormal(new T.Vector3()).y > 0;
        for (const v of up ? [p, q, r] : [p, r, q]) stones.push(v.x, v.y, v.z);
      }
    }
  }
  const gravel = new T.BufferGeometry();
  gravel.setAttribute("position", new T.Float32BufferAttribute(stones, 3));
  gravel.computeVertexNormals();
  scene.add(new T.Mesh(gravel, new T.MeshLambertMaterial({ color: 0x77776f })));

  // The dark fence along the far side of the gravel.
  for (let d = 34; d < 130; d += 2.5) {
    const [a, b] = [d, d + 2.5].map((k) => spot(...northAt(k, 12.4)));
    if (!free(a) || !free(b)) continue;
    for (const y of [0.55, 0.85]) beam(a, b, y, 0.08, 0.06, black);
    box(a.clone().setY(a.y + 0.5), 0.13, 1, 0.13, 0, black);
    block(a, b);
  }

  // Equipment cabinets on the large island.
  for (const [x, z, h] of [
    [1639.5, 529.7, 1.5],
    [1638.2, 531.7, 1.1],
  ])
    box(spot(x, z, h / 2), 0.8, h, 0.55, 0.7, black);

  // Twin-armed curved lamps.
  for (const [x, z] of [
    [1643.5, 525.7],
    [1629.2, 561.7],
  ]) {
    const base = spot(x, z);
    const up = (y: number, far = 0) =>
      new T.Vector3(x - far * 0.7, base.y + y, z - far * 0.7);
    box(up(3.6), 0.18, 7.2, 0.18, 0, brown);
    for (const s of [-1, 1]) {
      const arm = new T.CatmullRomCurve3([
        up(7),
        up(8.1, 0.5 * s),
        up(8.4, 1.8 * s),
      ]);
      add(new T.TubeGeometry(arm, 8, 0.06, 6), brown);
      box(up(8.35, 2 * s), 0.3, 0.14, 0.6, Math.PI / 4, black);
    }
  }

  // The bridge's name over the road, from a pole at the island's tip.
  {
    const travel = new T.Vector3(-0.7, 0, 0.7).normalize(),
      yaw = Math.atan2(-travel.x, -travel.z);
    const reach = new T.Vector3(-0.71, 0, -0.71);
    const base = spot(1645.8, 519.5);
    const up = (y: number, far = 0) =>
      base
        .clone()
        .addScaledVector(reach, far)
        .setY(base.y + y);
    box(up(3.4), 0.24, 6.8, 0.24, yaw, brown);
    beam(up(0), up(0, 6.5), 6.3, 0.16, 0.16, brown);
    const p = up(6, 4.6).addScaledVector(travel, -0.14);
    add(
      new T.PlaneGeometry(3.6, 0.85).rotateY(yaw).translate(p.x, p.y, p.z),
      new T.MeshBasicMaterial({ map: bridgeName() }),
    );
    block(up(0, -0.2), up(0, 0.2));
  }

  // Direction sign on the lake side, facing those who come up the eastern shore.
  {
    let w = 6;
    const at = () => [1616 - 0.71 * w, 540 - 0.71 * w];
    while (w < 20 && paved(at()[0], at()[1], 1.2)) w += 0.3;
    const [x, z] = at();
    const yaw = Math.atan2(0.71, 0.71);
    const across = new T.Vector3(0.71, 0, -0.71);
    for (const s of [-1, 1]) {
      const p = spot(x, z, 2.2).addScaledVector(across, s * 0.9);
      box(p, 0.14, 4.4, 0.14, yaw, brown);
    }
    const p = spot(x, z, 5.4);
    add(
      new T.PlaneGeometry(2.6, 2.6)
        .rotateY(yaw)
        .translate(p.x + 0.08, p.y, p.z + 0.08),
      new T.MeshBasicMaterial({ map: directions() }),
    );
    block(spot(x - 0.7, z + 0.7), spot(x + 0.7, z - 0.7));
  }

  return {
    furniture: kit.finish([concrete]),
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
