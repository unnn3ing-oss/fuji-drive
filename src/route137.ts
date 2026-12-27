import { rise, type Crossfall } from "./crossfall";
// National Route 137 along the lake, north-east of the 河口湖大橋北 junction, up
// to where the ring turns off towards the north shore. After street photos sent
// by the owner and the GSI aerial (seamlessphoto, zoom 18). Positions along the
// road are read from the photos and the aerial and are estimates to 10-20 m;
// every size and height here is an estimate. Its paint follows the photos over
// the 2024-01 road scan: one orange centre line, a white broken lane line, no
// chevrons.
//
// Places are given as `d` metres along the ring north-east of the junction node
// and `w` metres across it: positive towards the hill, negative to the lake.
// Left-hand traffic: north-east bound on the lake half, south-west bound on the
// hill half.
import * as T from "three/webgpu";
import { retro } from "./lamps";
import { builder, canvas } from "./furniture";
import { roadHeight, southHeight } from "./junction";
import { roadPaintData } from "./northpaint";
import { LINES, roadPaint } from "./roadpaint";
import { orangeCover } from "./paintdraw";
import { roadSign, type Face } from "./markings";
import { flat, inPolygon, roadEdge, type Path } from "./network";
import { WALK_TOP } from "./northdata";
import { NORTH, type Point } from "./rules";
import { edgeLineAt, lengthOf, onSurvey, placeAt, sideNodes } from "./survey";

import { route137Section, ROUTE137_NORTH } from "./crosssection";

const {
  wideFromM: WIDE_FROM,
  wideToM: WIDE_TO,
  taperM: TAPER,
  wideEdgeM: OUTER,
} = ROUTE137_NORTH;
/**
 * The stretch this file furnishes and paints. Where the road is surveyed its
 * paving, walk and paint come from there, and only what stands beside it is
 * from here.
 */
const FROM = 140,
  TO = 312;
/**
 * Stone retaining walls under the hill: from, to, height and foot. The feet
 * stand about on the hill-side road edge of the GSI vector map.
 */
const WALLS: [number, number, number, number][] = [
  [146, 205, 4.5, OUTER + 1.5],
  [266, 300, 3, 9.5],
];
/** Where the junction's own walk and lines, traced from the scan, end. */
const JOIN = 165;
/** The lake-side railing. */
const RAIL = -6.2;
/** The produce stall's gravel lot. */
const LOT = { from: 208, to: 244, far: 17 };
/** Overhead truss sign. */
const GANTRY = 255;

const { lerp } = T.MathUtils;
const ease = (t: number) => {
  const u = Math.min(1, Math.max(0, t));
  return u * u * (3 - 2 * u);
};

/** Geometry of the stretch, needed before trees and poles are planted. */
export function route137Layout(ring: Path, junction: T.Vector3) {
  const { pts, side } = ring,
    n = pts.length;
  let node = 0;
  pts.forEach((p, i) => {
    if (flat(p, junction) < flat(pts[node], junction)) node = i;
  });
  // The ring runs south-west through the node, so north-east is backwards.
  const run: { p: T.Vector3; s: T.Vector3; d: number; slope?: Crossfall }[] =
    [];
  for (let k = 0, d = 0; d < TO + 40; k++) {
    const i = (node - k + n) % n;
    if (k) d += flat(pts[i], pts[(i + 1) % n]);
    run.push({ p: pts[i], s: side[i], d, slope: ring.slopes?.[i] });
  }
  // From where the survey counts, if it reaches this far.
  const first = run.findIndex((_, k) => {
    const row = ring.survey?.rows[(node - k + n) % n];
    return !!row && row.s <= lengthOf(row.stretch);
  });
  const measured = first < 0 ? Infinity : run[first].d;
  const outer = (d: number) => {
    if (d < measured) return route137Section(d).pavedLeftM;
    let k = first;
    while (k < run.length - 1 && run[k].d < d) k++;
    return roadEdge(ring, (node - k + n) % n, 1);
  };
  /** The outer edge of the surveyed walk along the lake. */
  function lakeEdge(d: number) {
    if (d < measured) return;
    let k = first;
    while (k < run.length - 1 && run[k].d < d) k++;
    const row = ring.survey!.rows[(node - k + n) % n]!;
    const place = placeAt(
      ring,
      row.stretch,
      row.s + (run[k].d - d), // stations run the other way
    );
    const [w] = sideNodes(ring, place, "right").outer;
    return { w, p: onSurvey(ring, place, w + 0.12) };
  }
  /** The road at d: centre, hill-ward side and the way north-east. */
  function frame(d: number) {
    let i = 1;
    while (i < run.length - 1 && run[i].d < d) i++;
    const a = run[i - 1],
      b = run[i],
      t = (d - a.d) / (b.d - a.d);
    return {
      p: a.p.clone().lerp(b.p, t),
      lift: (w: number) =>
        T.MathUtils.lerp(rise(a.slope, w), rise(b.slope, w), t),
      s: a.s.clone().lerp(b.s, t).normalize(),
      way: b.p.clone().sub(a.p).setY(0).normalize(),
    };
  }
  const place = (d: number, w: number) => {
    const { p, s, lift } = frame(d);
    p.y += lift(T.MathUtils.clamp(w, -3.7, outer(d)));
    return p.addScaledVector(s, w);
  };
  const point = (d: number, w: number): Point => {
    const p = place(d, w);
    return [p.x, p.z];
  };
  /** d and w of a map place, or nothing when it is well away from here. */
  function locate(x: number, z: number) {
    let best = run[0],
      near = Infinity;
    for (const q of run) {
      const away = (q.p.x - x) ** 2 + (q.p.z - z) ** 2;
      if (away < near) {
        near = away;
        best = q;
      }
    }
    if (near > 45 * 45) return;
    const dx = x - best.p.x,
      dz = z - best.p.z;
    // The tangent north-east is the side vector turned a quarter.
    return {
      d: best.d + dx * -best.s.z + dz * best.s.x,
      w: dx * best.s.x + dz * best.s.z,
    };
  }
  const steps: number[] = [];
  const end = Math.min(WIDE_TO + TAPER, measured);
  for (let d = WIDE_FROM; d < end; d += 3) steps.push(d);
  steps.push(end);
  /** Extra paving on the hill side for the second lane. */
  const outline: Point[] = [
    ...steps.map((d) => point(d, route137Section(d).slabInnerM)),
    ...[...steps].reverse().map((d) => point(d, outer(d))),
  ];
  /** The same paving as a strip two cells wide, for drawing and collision. */
  function slab() {
    const position: number[] = [],
      uv: number[] = [],
      color: number[] = [],
      index: number[] = [];
    steps.forEach((d, i) => {
      const { slabInnerM: inner, pavedLeftM: edge } = route137Section(d);
      for (const w of [inner, (inner + edge) / 2, edge]) {
        const p = place(d, w);
        position.push(p.x, p.y - 0.006, p.z);
        uv.push(p.x / 3, p.z / 3);
        color.push(0.93, 0.93, 0.93);
      }
      if (i)
        for (let k = 0; k < 2; k++) {
          const a = (i - 1) * 3 + k,
            b = i * 3 + k;
          // Wound to face up.
          index.push(a, a + 1, b, b, a + 1, b + 1);
        }
    });
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(position, 3));
    g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
    g.setAttribute("color", new T.Float32BufferAttribute(color, 3));
    g.setIndex(index);
    g.computeVertexNormals();
    return g;
  }
  return {
    outline,
    slab,
    measured,
    /** The lake-side edge line across the ring's last step into the survey,
     * which neither the survey's lines nor the ring's cover. */
    lakeJoin(): Point[] {
      if (first < 1 || !Number.isFinite(measured)) return [];
      const n = pts.length;
      const [a, b] = [first, first - 1].map((k) => (node - k + n) % n);
      const row = ring.survey!.rows[a]!;
      const end = measured - (lengthOf(row.stretch) - row.s),
        from = run[first - 1].d;
      return [0, 1, 2, 3, 4].map((k) => {
        const d = lerp(end, from, k / 4);
        const t = Math.max(0, (end - d) / (end - from));
        return point(
          d,
          lerp(edgeLineAt(ring, a, -1), edgeLineAt(ring, b, -1), t),
        );
      });
    },
    outer,
    lakeEdge,
    /** Where the surveyed lake walk begins: its d, and how far out its kerb
     * and outer edge stand there. */
    walkEnd() {
      if (first < 1 || !Number.isFinite(measured)) return;
      const n = pts.length;
      const row = ring.survey!.rows[(node - first + n) % n]!;
      const total = lengthOf(row.stretch);
      const seam = placeAt(ring, row.stretch, total);
      const nodes = sideNodes(ring, seam, "right");
      return {
        d: measured - (total - row.s),
        kerb: nodes.kerb[0],
        lip: onSurvey(ring, seam, nodes.foot[0] + 0.5),
        // Same vertices as sidewalkGeometry, including its transverse slope.
        edge: [nodes.kerb, nodes.inner, nodes.back, nodes.outer].map(([w, y]) =>
          onSurvey(ring, seam, w, y),
        ),
        outer: nodes.outer[0],
      };
    },
    frame,
    place,
    point,
    /** The first ring point past the widened stretch: from there the ring's
     * own edge line is drawn, so this file's must run up to it. */
    resume: run.find((q) => q.d >= WIDE_TO + TAPER)!.d,
    /** Ring points that have no centre line of the ring's own (northpaint.ts
     * paints it). */
    owns(p: T.Vector3) {
      const at = locate(p.x, p.z);
      return (
        !!at &&
        Math.abs(at.w) < 2 &&
        at.d > JOIN - 5 &&
        at.d < Math.min(TO + 6, measured)
      );
    },
    /** The hill foot this file walls itself, in place of north.ts's wall. */
    walled(x: number, z: number) {
      const at = locate(x, z);
      return !!at && at.d > WALLS[0][0] - 3 && at.d < TO + 20;
    },
    /** Ground kept free of the random trees, houses, posts and poles. */
    keepClear(x: number, z: number, margin = 0) {
      const at = locate(x, z);
      if (!at || at.d > TO + margin) return false;
      // Short of the stretch only the walk's strip along the lake.
      if (at.d < FROM - margin)
        return at.d > 0 && at.w < -3 && at.w > -8 - margin;
      const lot = at.d > LOT.from - margin && at.d < LOT.to + margin;
      const hill = lot ? LOT.far + 2 : 11.5;
      return at.w > -13 - margin && at.w < hill + margin;
    },
  };
}

export function route137(
  scene: T.Scene,
  ground: (p: T.Vector3) => number,
  paved: (x: number, z: number, margin: number) => boolean,
  layout: ReturnType<typeof route137Layout>,
  asphalt: T.Material,
  ring: Path,
) {
  const { frame, place, point, resume, measured, outer, lakeEdge } = layout;
  const kit = builder(scene, ground);
  const { props, add, flat, box, beam, block } = kit;
  const height = roadHeight([ring]);

  // The widening, also handed back as a collision slab.
  const slab = layout.slab();
  scene.add(new T.Mesh(slab, asphalt));

  const railing = flat(0x3a2a24),
    steel = flat(0xb9bfc2),
    pole = flat(0x5c5348),
    rust = flat(0x6e382a),
    concrete = flat(0xa7a59c),
    walk = flat(0x8d7b6d),
    white = flat(0xe8e8e2),
    gravel = flat(0x8f8a7c),
    wood = flat(0x8a6a45),
    blue = flat(0x2d68b0),
    crate = flat(0x2f7a4a),
    carton = flat(0xb0804c),
    black = flat(0x20201f),
    leaves = flat(0x7d9448),
    hutRoof = flat(0x6e382a);
  const earth = new T.MeshLambertMaterial({
      color: 0x42602f,
      side: T.DoubleSide,
    }),
    stone = new T.MeshLambertMaterial({ map: masonry(), side: T.DoubleSide });

  /** A place on the ground (or the road's verge) at d, w. */
  const at = (d: number, w: number, y = 0) => {
    const p = place(d, w);
    p.y = ground(p) + y;
    return p;
  };
  const free = (p: T.Vector3, margin = 0.3) => !paved(p.x, p.z, margin);
  const yawAt = (d: number) => {
    const { way } = frame(d);
    return Math.atan2(way.x, way.z);
  };
  const quad = (
    [a, b, c, e]: T.Vector3[],
    m: T.Material,
    u0 = 0,
    u1 = 1,
    v = 1,
  ) => {
    const g = new T.BufferGeometry().setFromPoints([a, b, c, a, c, e]);
    g.setAttribute(
      "uv",
      new T.Float32BufferAttribute(
        [u0, 0, u1, 0, u1, v, u0, 0, u1, v, u0, v],
        2,
      ),
    );
    g.computeVertexNormals();
    add(g, m);
  };

  // Lake side: kerbed footway and a dark railing, on from the junction's walk.
  walk.userData.footway = true;
  const footway = (
    [a, b]: T.Vector3[], // the kerb's top edge
    [e, f]: T.Vector3[], // the walk's far edge
  ) => {
    beam(a, b, -0.11, 0.22, 0.2, concrete);
    // Carry the surveyed cross section through the final panel. Off
    // the survey, use the road datum only (ground can include the kerb).
    if (meet && b === meet.edge[0]) {
      const fractions = meet.edge.map(
        (p) =>
          Math.hypot(p.x - b.x, p.z - b.z) / Math.hypot(f.x - b.x, f.z - b.z),
      );
      const row = fractions.map((t) => a.clone().lerp(e, t));
      for (let i = 1; i < 4; i++)
        quad([row[i - 1], meet.edge[i - 1], meet.edge[i], row[i]], walk);
    } else quad([a, b, f, e], walk);
  };
  const rail = (p: T.Vector3, q: T.Vector3, yaw: number) => {
    beam(p, q, -0.1, 0.35, 0.3, concrete);
    for (const y of [0.55, 1.15]) beam(p, q, y, 0.08, 0.07, railing);
    box(p.clone().setY(p.y + 0.72), 0.11, 1.1, 0.11, yaw, railing);
    for (let k = 1; k < 5; k++) {
      const r = p.clone().lerp(q, k / 5);
      box(r.setY(r.y + 0.65), 0.035, 0.95, 0.035, yaw, railing);
    }
    block(p, q);
  };
  // The first pieces start from the ends of the junction's walk and rail.
  const end = (line: number[][], out: number, up: number) => {
    const [x, z] = line[line.length - 1],
      p = new T.Vector3(x, 0, z).addScaledVector(frame(JOIN).s, -out);
    p.y = height(...NORTH.walk.inner.at(-1)!) + up;
    return p;
  };
  let kerb: T.Vector3 | undefined = end(NORTH.walk.inner, 0, WALK_TOP),
    far = end(NORTH.walk.outer, 0, WALK_TOP),
    post: T.Vector3 | undefined = end(NORTH.walk.outer, 0.15, 0);
  const paving = (d: number, e: number, to: (d: number) => number) => {
    const [a, b, c, f] = [
      place(d, -3.6),
      place(e, -3.6),
      place(e, to(e)),
      place(d, to(d)),
    ];
    for (const p of [a, b, c, f]) p.y += 0.004;
    const g = new T.BufferGeometry().setFromPoints([a, b, c, a, c, f]);
    const uv = [a, b, c, a, c, f].flatMap((v) => [v.x / 3, v.z / 3]);
    g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
    g.setAttribute(
      "color",
      new T.Float32BufferAttribute(new Array(18).fill(0.93), 3),
    );
    g.computeVertexNormals();
    add(g, asphalt);
  };
  // Towards the survey the walk swings out over 16 m to meet the surveyed one,
  // which stands where the road really runs.
  const meet = layout.walkEnd();
  const out = (d: number, here: number, there: number) =>
    meet ? lerp(here, there, ease((d - (meet.d - 16)) / 16)) : here;
  const kerbAt = (d: number) => out(d, -3.9, meet?.kerb ?? 0);
  const farAt = (d: number) => out(d, RAIL + 0.1, meet?.outer ?? 0);
  const railAt = (d: number) => out(d, RAIL, meet?.outer ?? 0);
  const stop = Math.min(TO, meet?.d ?? TO);
  function transition(d: number, outer: boolean) {
    const p = place(d, outer ? farAt(d) : kerbAt(d));
    const end = meet?.edge[outer ? 3 : 0];
    if (meet && end && d === meet.d) return end;
    p.y += 0.16;
    if (meet && end)
      p.y +=
        ease((d - meet.d + 12) / 12) *
        (end.y - place(meet.d, meet.kerb).y - 0.16);
    return p;
  }
  function railBase(d: number) {
    const p = place(d, railAt(d));
    if (meet)
      p.y +=
        ease((d - stop + 12) / 12) *
        (lakeEdge(measured)!.p.y - place(stop, railAt(stop)).y);
    return p;
  }
  // Continue the concrete drain, narrowing it as the shoulder tapers.
  function drain(d: number) {
    const width = 0.7 * ease((d - stop + 12) / 12);
    const p = place(d, kerbAt(d));
    const lip =
      meet && d === stop ? meet.lip.clone() : place(d, kerbAt(d) + width);
    p.y += 0.012;
    lip.y += 0.012;
    return [p, lip];
  }
  for (let d = JOIN; d < stop; d += 2) {
    const e = Math.min(stop, d + 2);
    const [a, b] = [transition(d, false), transition(e, false)],
      [g, h] = [transition(d, true), transition(e, true)];
    if (free(a, 0.1) && free(b, 0.1)) {
      if (kerb) footway([kerb, a], [far, g]);
      kerb = undefined;
      footway([a, b], [g, h]);
      // The paving follows the kerb out.
      if (kerbAt(e) < -3.95) paving(d, e, kerbAt);
      if (meet && e > stop - 12) {
        const [u, v] = drain(d),
          [r, s] = drain(e);
        quad([u, r, s, v], concrete);
      }
    }
    const [p, q] = [railBase(d), railBase(e)];
    if (!free(p) || !free(q)) continue;
    if (post) rail(post, p, yawAt(d));
    post = undefined;
    rail(p, q, yawAt(d));
  }
  // Beyond, the railing runs along the surveyed walk, on from this one's end.
  if (meet) {
    const [p, q] = [railBase(stop), lakeEdge(measured)!.p];
    if (free(p) && free(q)) rail(p, q, yawAt(stop));
  }
  for (let d = stop; d < TO; d += 2) {
    const e = Math.min(TO, d + 2);
    const [p, q] = [d, e].map((v) => lakeEdge(Math.max(v, measured))!.p);
    if (!free(p) || !free(q) || p.distanceTo(q) > 3) continue;
    rail(p, q, yawAt(d));
  }

  // Mossy stone retaining walls with the hill filled in behind them.
  for (const [from, to, tall, w] of WALLS) {
    let along = 0;
    for (let d = from; d < to; d += 3) {
      const e = Math.min(to, d + 3);
      const rise = (s: number) => tall * (0.25 + 0.75 * ease((s - from) / 9));
      const fall = (s: number) => rise(s) * (0.25 + 0.75 * ease((to - s) / 9));
      const low = (s: number) => at(s, Math.max(w, outer(s) + 1.5), -0.3);
      const top = (s: number) => {
        const p = at(s, Math.max(w, outer(s) + 1.5), fall(s));
        return p.addScaledVector(frame(s).s, fall(s) * 0.28);
      };
      const [a, b] = [low(d), low(e)];
      if (!free(a) || !free(b)) continue;
      const next = along + (e - d) / 4;
      quad([a, b, top(e), top(d)], stone, along, next, tall / 3);
      along = next;
      beam(top(d), top(e), -0.05, 0.18, 0.45, concrete);
      block(a, b);
      // Up to a crest, then down to the land behind.
      const crest = (s: number) => {
        const p = at(s, 19);
        p.y = Math.max(p.y, top(s).y + 1.5);
        return p;
      };
      quad([top(d), top(e), crest(e), crest(d)], earth);
      quad([crest(d), crest(e), at(e, 30, -0.3), at(d, 30, -0.3)], earth);
    }
    // Close both ends.
    for (const d of [from, to]) {
      const foot = at(d, w, -0.3);
      const lip = at(d, w, tall * 0.25).addScaledVector(
        frame(d).s,
        tall * 0.07,
      );
      const crest = at(d, 19);
      crest.y = Math.max(crest.y, lip.y + 1.5);
      quad([foot, lip, crest, at(d, 30, -0.3)], earth);
    }
  }

  // The produce stall: gravel lot, tarpaulin roof, crates, a kei truck.
  for (let d = LOT.from; d < LOT.to; d += 3) {
    const e = Math.min(LOT.to, d + 3);
    quad(
      [
        at(d, OUTER, 0.02),
        at(e, OUTER, 0.02),
        at(e, LOT.far, 0.02),
        at(d, LOT.far, 0.02),
      ],
      gravel,
    );
  }
  {
    const yaw = yawAt(226);
    for (const d of [218, 226, 234])
      for (const w of [12, 15.6]) {
        const p = at(d, w);
        box(p.clone().setY(p.y + 1.25), 0.09, 2.5, 0.09, yaw, steel);
      }
    // Roof pitched up towards the back.
    quad(
      [at(217, 11.4, 2.4), at(235, 11.4, 2.4), at(235, 16, 3), at(217, 16, 3)],
      blue,
    );
    for (let d = 219; d <= 233; d += 2.4) {
      const t = at(d, 12.6);
      box(t.clone().setY(t.y + 0.72), 1, 0.1, 1.9, yaw, wood);
      box(t.clone().setY(t.y + 0.36), 0.9, 0.7, 0.1, yaw, wood);
      for (let k = 0; k < 3; k++)
        box(
          at(d, 12.2 + (k % 2) * 0.5, 0.95 + (k === 2 ? 0.34 : 0)),
          0.55,
          0.34,
          0.75,
          yaw,
          (Math.round(d) + k) % 2 ? crate : carton,
        );
    }
    block(at(217.5, 11.6), at(234.5, 11.6));
    // Kei truck loaded with crates, parked along the road.
    const part = (
      d: number,
      y: number,
      x: number,
      h: number,
      l: number,
      m: T.Material,
      w = 9.3,
    ) => box(at(d, w, y), x, h, l, yaw, m);
    part(220.2, 0.72, 1.45, 0.16, 2.1, white);
    part(222, 1.15, 1.45, 1.35, 1.2, white);
    part(222.62, 1.45, 1.3, 0.5, 0.03, black);
    for (const d of [219.6, 222.2])
      for (const w of [8.65, 9.95]) part(d, 0.3, 0.2, 0.58, 0.58, black, w);
    for (let k = 0; k < 6; k++)
      part(
        219.5 + (k % 3) * 0.65,
        1 + (k > 2 ? 0.36 : 0),
        1.2,
        0.34,
        0.55,
        k % 2 ? crate : carton,
      );
    block(at(219, 9.3), at(222.7, 9.3));
  }

  // Banners and boards along the front of the lot.
  const banners: [number, number, string, string][] = [
    [210, 8.2, "激安", "#b9382f"],
    [213, 8.4, "野菜・果物", "#c99a24"],
    [216, 8.4, "ぶどう", "#7b4a9c"],
    [232, 8.6, "朝採り", "#2f8a4c"],
    [229, 8.6, "とうもろこし", "#2f8a4c"],
  ];
  for (const [d, w, text, color] of banners) {
    const p = at(d, w),
      way = frame(d).way;
    box(p.clone().setY(p.y + 1.7), 0.05, 3.4, 0.05, 0, steel);
    sheet(banner(text, color), 0.6, 2.4, at(d, w + 0.33, 2.1), way);
    block(at(d - 0.1, w), at(d + 0.1, w));
  }
  {
    // 青空市場, long and low, facing the road.
    const d = 241,
      face = frame(d).s;
    sheet(market(), 4.6, 1.15, at(d, 12.5, 1.6), face);
    for (const k of [-2, 2])
      box(at(d + k, 12.55, 0.55), 0.09, 1.1, 0.09, 0, steel);
    block(at(d - 2.3, 12.5), at(d + 2.3, 12.5));
  }

  // Lake side by the gantry: a hut and the brown finger signpost.
  {
    const d = 230,
      yaw = yawAt(d),
      p = at(d, -10.5);
    box(p.clone().setY(p.y + 1.1), 2.8, 2.4, 5, yaw, white);
    box(p.clone().setY(p.y + 2.4), 3.4, 0.18, 5.6, yaw, hutRoof);
    block(at(d - 2.5, -9.1), at(d + 2.5, -9.1));
    const q = at(222, -7.3);
    box(q.clone().setY(q.y + 2), 0.18, 4, 0.18, yaw, rust);
    for (const s of [-1, 1])
      sheet(
        fingers(s),
        1.5,
        1.5,
        at(222, -7.3 + s * 0.85, 3.2),
        frame(222).way,
      );
    block(at(221.8, -7.3), at(222.2, -7.3));
  }

  // 河口湖漕艇場, on a rusty post reaching over the north-east lane.
  {
    const d = 192,
      { way } = frame(d),
      foot = at(d, -5.2);
    if (free(foot)) {
      box(foot.clone().setY(foot.y + 2.95), 0.22, 5.9, 0.22, 0, rust);
      beam(foot.clone(), place(d, -1.3).setY(foot.y), 5.35, 0.14, 0.14, rust);
      const c = place(d, -2.9)
        .setY(foot.y + 5.45)
        .addScaledVector(way, -0.12);
      sheet(boathouse(), 2.9, 0.8, c, way);
      block(at(d - 0.2, -5.2), at(d + 0.2, -5.2));
    }
  }

  // The overhead truss: braced legs, boards and the green guide sign.
  {
    const d = GANTRY,
      { way } = frame(d),
      yaw = yawAt(d);
    const legs: [number, number][] = [
      [-4.7, -5.7],
      [7.7, 8.4],
    ];
    const base = at(d, 0).y;
    const up = (w: number, y: number, ahead = 0) =>
      place(d, w)
        .addScaledVector(way, ahead)
        .setY(base + y);
    const rod = (a: T.Vector3, b: T.Vector3, thick = 0.09) => {
      const g = new T.BoxGeometry(thick, thick, a.distanceTo(b));
      g.lookAt(b.clone().sub(a));
      const m = a.clone().lerp(b, 0.5);
      add(g.translate(m.x, m.y, m.z), steel);
    };
    for (const pair of legs) {
      for (const w of pair) {
        rod(up(w, -0.2), up(w, 6.7), 0.2);
        if (free(up(w, 0))) block(at(d - 0.2, w), at(d + 0.2, w));
      }
      for (let y = 0.4; y < 6; y += 1.2)
        rod(up(pair[0], y), up(pair[1], y + 1.2), 0.07);
    }
    const [left, right] = [-5.7, 8.4];
    for (const ahead of [-0.35, 0.35]) {
      for (const y of [5.4, 6.55])
        rod(up(left, y, ahead), up(right, y, ahead), 0.11);
      for (let w = left, k = 0; w < right - 0.1; w += 1.175, k++) {
        rod(up(w, 5.4, ahead), up(w, 6.55, ahead));
        rod(
          up(w, k % 2 ? 6.55 : 5.4, ahead),
          up(w + 1.175, k % 2 ? 5.4 : 6.55, ahead),
          0.07,
        );
      }
    }
    for (let w = left; w <= right; w += 2.35)
      rod(up(w, 6.55, -0.35), up(w, 6.55, 0.35));
    // The blank board on top, seen from both ways.
    const top = up(1, 7.35);
    box(top, 8.4, 1.05, 0.14, yaw, white);
    sheet(oishi(), 4.3, 1.25, up(-2.2, 6, -0.45), way, true);
    // Cabinet and railing at the hill end.
    box(up(7.2, 7, 0), 0.5, 0.7, 0.4, yaw, white);
    // 40, no overtaking across the line, no parking or stopping.
    (["40", "noOvertaking", "noStopping"] as Face[]).forEach((face, i) => {
      const source = roadSign(face, new T.Vector3(), way).children[1] as T.Mesh;
      const p = up(-4.7, 4.3 - i * 0.82, -0.14);
      add(
        new T.PlaneGeometry(0.75, 0.75)
          .rotateY(Math.atan2(-way.x, -way.z))
          .translate(p.x, p.y, p.z),
        source.material as T.Material,
      );
    });
    // White guard beam before the hill-side leg.
    for (let s = d - 9; s < d + 3; s += 2) {
      const [p, q] = [at(s, 7.25), at(s + 2, 7.25)];
      if (!free(p)) continue;
      beam(p, q, 0.45, 0.35, 0.07, white);
      box(p.clone().setY(p.y + 0.4), 0.12, 0.8, 0.12, yawAt(s), white);
      block(p, q);
    }
  }

  // The fork's direction signs, on a post on the lake side.
  {
    const d = 296,
      { way } = frame(d),
      post = Math.min(-5, (lakeEdge(d)?.w ?? -5) - 0.3),
      foot = at(d, post);
    if (free(foot)) {
      const up = (w: number, y: number, ahead = 0) =>
        place(d, w + post + 5)
          .addScaledVector(way, ahead)
          .setY(foot.y + y);
      box(up(-5, 3.9), 0.26, 7.8, 0.26, 0, black);
      for (const y of [5.6, 7.2])
        beam(up(-5, 0), up(-3, 0), y, 0.14, 0.14, black);
      sheet(directions(), 3.2, 2.9, up(-2.6, 6.4, -0.2), way, true);
      sheet(villages(), 2.5, 0.55, up(-6.1, 6.9, -0.2), way, true);
      sheet(northShore(), 0.85, 3.4, up(-5, 4, -0.2), way, true);
      block(at(d - 0.2, post), at(d + 0.2, post));
    }
  }

  // Utility poles behind the walls and the stall, with three wires.
  {
    let last: T.Vector3[] | undefined;
    const wires: number[] = [];
    for (let d = 150; d <= 300; d += 30) {
      const inLot = d > LOT.from && d < LOT.to;
      const foot = at(d, inLot ? 17.5 : 10.8);
      const wall = WALLS.find(([a, b]) => d >= a && d <= b);
      if (wall) foot.y = at(d, OUTER).y + wall[2] * 0.7;
      box(foot.clone().setY(foot.y + 5.5), 0.26, 11, 0.26, 0, pole);
      const s = frame(d).s,
        yaw = Math.atan2(-s.z, s.x);
      const tops = [-0.8, 0, 0.8].map((k) =>
        foot
          .clone()
          .addScaledVector(s, k)
          .setY(foot.y + 10.75),
      );
      box(foot.clone().setY(foot.y + 10.6), 2, 0.12, 0.12, yaw, pole);
      block(
        at(d - 0.15, inLot ? 17.5 : 10.8),
        at(d + 0.15, inLot ? 17.5 : 10.8),
      );
      if (last)
        tops.forEach((b, i) => {
          const a = last![i];
          for (let k = 0; k < 8; k++)
            for (const t of [k / 8, (k + 1) / 8])
              wires.push(
                ...a
                  .clone()
                  .lerp(b, t)
                  .add(new T.Vector3(0, -2.8 * t * (1 - t), 0))
                  .toArray(),
              );
        });
      last = tops;
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(wires, 3));
    // Always drawn, as the ring's wires are: a line is a pixel wide however far.
    scene.add(
      new T.LineSegments(g, new T.LineBasicMaterial({ color: 0x262933 })),
    );
  }

  // Willows on the lake bank.
  {
    for (const [d, w] of [
      [154, -10],
      [166, -12],
      [177, -9.5],
      [186, -11],
      [201, -10],
      [268, -10],
      [281, -11.5],
    ]) {
      const base = at(d, w);
      box(base.clone().setY(base.y + 1.8), 0.4, 3.6, 0.4, d, pole);
      for (let k = 0; k < 9; k++) {
        const a = k * 2.4,
          r = k ? 1.2 + (k % 3) * 0.55 : 0;
        add(
          new T.IcosahedronGeometry(1.25, 1)
            .scale(1, 1.7 + (k % 2) * 0.5, 1)
            .translate(
              base.x + Math.cos(a) * r,
              base.y + 4.9 - r * 0.7,
              base.z + Math.sin(a) * r,
            ),
          leaves,
        );
      }
    }
  }

  // The lake-side edge line across the ring's last step into the survey. The
  // rest of this stretch's paint is in the data file (northpaint.ts).
  const lake = layout.lakeJoin();
  if (lake.length) {
    const lines = roadPaint(height);
    lines.line(lake, LINES.edge);
    scene.add(
      new T.Mesh(
        lines.geometry(),
        new T.MeshBasicMaterial({ vertexColors: true }),
      ),
    );
  }

  // Road lettering, all characters from one sheet, placed by the data file
  // (northpaint.ts). The owner's photos show lettering in the two lanes
  // towards the bridge but it cannot be read there: words, places and sizes
  // are estimates.
  const { texts } = roadPaintData(ring);
  const chars = [...new Set(texts.map((t) => t.char))];
  if (chars.length) {
    const paintedText = new T.MeshBasicMaterial({
      map: glyphs(chars),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    const surface = southHeight([ring], { x: 0, z: 0 }),
      covered = orangeCover(roadPaintData(ring));
    for (const { char, at, angle, width, length } of texts) {
      const g = new T.PlaneGeometry(width, length);
      const uv = g.getAttribute("uv");
      for (let i = 0; i < uv.count; i++)
        uv.setX(i, (chars.indexOf(char) + uv.getX(i)) / chars.length);
      g.rotateX(-Math.PI / 2)
        .rotateY(angle)
        .translate(at[0], 0, at[1]);
      const vertices = g.getAttribute("position");
      for (let i = 0; i < vertices.count; i++)
        vertices.setY(i, surface(vertices.getX(i), vertices.getZ(i)) + 0.035);
      add(covered(g), paintedText);
    }
  }

  // The banks, walls, walk and lot are part of the land.
  const furniture = kit.finish(
    [earth, stone, concrete, walk, gravel],
    [leaves, pole, white, steel, hutRoof, blue],
  );
  return { furniture, barriers: kit.barriers, slabs: [slab] };

  /** A flat board at p, read by those travelling `travel`. */
  function sheet(
    map: T.Texture,
    w: number,
    h: number,
    p: T.Vector3,
    travel: T.Vector3,
    /** A road sign, of reflective sheeting; not a shop's own board. */
    road = false,
  ) {
    const yaw = Math.atan2(-travel.x, -travel.z);
    const face = new T.MeshBasicMaterial({ map });
    const front = new T.Mesh(
      new T.PlaneGeometry(w, h),
      road ? retro(face) : face,
    );
    front.position.copy(p);
    front.rotation.y = yaw;
    props.add(front);
    const rear = new T.PlaneGeometry(w, h)
      .rotateY(yaw + Math.PI)
      .translate(p.x + travel.x * 0.02, p.y, p.z + travel.z * 0.02);
    add(rear, steel);
  }
}

/** Old stone blocks under moss, about four metres by three to a tile. */
function masonry() {
  const t = canvas(256, 192, (c) => {
    c.fillStyle = "#4d4e47";
    c.fillRect(0, 0, 256, 192);
    for (let row = 0; row < 8; row++)
      for (let k = -1; k < 8; k++) {
        const tone = 88 + ((row * 31 + k * 17 + 200) % 34);
        c.fillStyle = `rgb(${tone},${tone + 2},${tone - 8})`;
        c.fillRect(k * 34 + (row % 2) * 17, row * 24, 31, 21);
      }
    for (let i = 0; i < 230; i++) {
      c.fillStyle = i % 4 ? "rgba(78,104,38,.45)" : "rgba(126,132,52,.4)";
      const x = (i * 97) % 256,
        y = (i * 59) % 192;
      c.beginPath();
      c.ellipse(x, y, 2 + (i % 9), 2 + (i % 5), i, 0, Math.PI * 2);
      c.fill();
    }
  });
  t.wrapS = t.wrapT = T.RepeatWrapping;
  return t;
}

/** White characters for the road, tall so they read from the driver's seat. */
export function glyphs(chars: string[]) {
  return canvas(128 * chars.length, 256, (c) => {
    c.fillStyle = "#f1f0e8";
    c.font = "bold 116px sans-serif";
    c.textAlign = "center";
    c.textBaseline = "middle";
    chars.forEach((ch, i) => {
      c.setTransform(1, 0, 0, 2.1, 64 + i * 128, 128);
      c.fillText(ch, 0, 0);
    });
  });
}

function banner(text: string, color: string) {
  return canvas(96, 384, (c) => {
    c.fillStyle = color;
    c.fillRect(0, 0, 96, 384);
    c.fillStyle = "#fff";
    c.textAlign = "center";
    c.textBaseline = "middle";
    const size = Math.min(72, 360 / text.length);
    c.font = `bold ${size}px sans-serif`;
    [...text].forEach((ch, i) =>
      c.fillText(ch, 48, 192 + (i - (text.length - 1) / 2) * size),
    );
  });
}

function market() {
  return canvas(512, 128, (c) => {
    c.fillStyle = "#f2f2ec";
    c.fillRect(0, 0, 512, 128);
    c.fillStyle = "#1f4f9c";
    c.font = "bold 90px sans-serif";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText("青空市場", 256, 68);
  });
}

/** A stack of brown finger boards; the lettering is not legible in the photo. */
function fingers(way: number) {
  return canvas(128, 128, (c) => {
    c.fillStyle = "#5b4030";
    for (let i = 0; i < 4; i++) c.fillRect(0, i * 32 + 2, 128, 27);
    c.fillStyle = "#e9e2d0";
    for (let i = 0; i < 4; i++) {
      c.fillRect(way < 0 ? 8 : 108, i * 32 + 13, 12, 5);
      c.fillRect(30, i * 32 + 9, 66, 5);
      c.fillRect(30, i * 32 + 19, 48, 3);
    }
  });
}

function boathouse() {
  return canvas(512, 144, (c) => {
    c.fillStyle = "#eef0ec";
    c.fillRect(0, 0, 512, 144);
    c.fillStyle = "#1c5aa8";
    c.font = "bold 62px sans-serif";
    c.textAlign = "center";
    c.fillText("河口湖漕艇場", 272, 72);
    c.fillStyle = "#c9372c";
    c.fillRect(150, 98, 270, 18);
    c.beginPath();
    c.moveTo(70, 108);
    c.lineTo(160, 84);
    c.lineTo(160, 132);
    c.fill();
  });
}

/** 大石公園 and the art museum, to the left at the fork. */
function oishi() {
  return canvas(512, 148, (c) => {
    c.fillStyle = "#1d6b45";
    c.fillRect(0, 0, 512, 148);
    c.strokeStyle = c.fillStyle = "#fff";
    c.lineWidth = 4;
    c.strokeRect(4, 4, 504, 140);
    c.textAlign = "center";
    c.font = "bold 36px sans-serif";
    c.fillText("大石公園", 150, 45);
    c.fillText("河口湖美術館", 150, 112);
    c.font = "17px Arial";
    c.fillText("Ohishi Park", 150, 68);
    c.fillText("Kawaguchiko Museum of Art", 150, 135);
    c.fillRect(302, 14, 34, 120);
    c.lineWidth = 11;
    c.beginPath();
    c.moveTo(460, 132);
    c.lineTo(460, 48);
    c.moveTo(460, 90);
    c.lineTo(378, 90);
    c.stroke();
    c.beginPath();
    c.moveTo(356, 90);
    c.lineTo(390, 66);
    c.lineTo(390, 114);
    c.fill();
    shield(c, "137", 460, 34);
    c.fillStyle = "#1d3f2c";
    c.font = "bold 22px sans-serif";
    [..."次信号左折"].forEach((ch, i) => c.fillText(ch, 319, 36 + i * 23));
  });
}

/** A route number: the national road's rounded triangle. */
function shield(
  c: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
) {
  c.fillStyle = "#1f4f9c";
  c.strokeStyle = "#fff";
  c.lineWidth = 3;
  c.beginPath();
  c.moveTo(x - 27, y - 18);
  c.quadraticCurveTo(x, y - 30, x + 27, y - 18);
  c.quadraticCurveTo(x + 22, y + 12, x, y + 26);
  c.quadraticCurveTo(x - 22, y + 12, x - 27, y - 18);
  c.fill();
  c.stroke();
  c.fillStyle = "#fff";
  c.textAlign = "center";
  c.font = "bold 22px Arial";
  c.fillText(text, x, y + 6);
}

/** 甲府・笛吹 straight on along 137, 西湖 to the left by 21. */
function directions() {
  return canvas(320, 290, (c) => {
    c.fillStyle = "#1d5fbf";
    c.fillRect(0, 0, 320, 290);
    c.strokeStyle = c.fillStyle = "#fff";
    c.lineWidth = 4;
    c.strokeRect(5, 5, 310, 280);
    c.textAlign = "center";
    c.font = "bold 38px sans-serif";
    c.fillText("甲府", 138, 48);
    c.fillText("笛吹", 255, 48);
    c.fillText("西湖", 70, 130);
    c.font = "18px Arial";
    c.fillText("Kofu", 138, 72);
    c.fillText("Fuefuki", 255, 72);
    c.fillText("Lake Saiko", 70, 156);
    c.lineWidth = 15;
    c.beginPath();
    c.moveTo(232, 272);
    c.lineTo(232, 105);
    c.moveTo(232, 242);
    c.lineTo(72, 184);
    c.stroke();
    for (const [x, y, a] of [
      [232, 84, 0],
      [46, 174, -1.22],
    ]) {
      c.save();
      c.translate(x, y);
      c.rotate(a);
      c.beginPath();
      c.moveTo(0, -4);
      c.lineTo(22, 28);
      c.lineTo(-22, 28);
      c.fill();
      c.restore();
    }
    shield(c, "137", 232, 150);
    // A prefectural road's hexagon.
    c.fillStyle = "#1f4f9c";
    c.lineWidth = 3;
    c.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      c[i ? "lineTo" : "moveTo"](
        140 + Math.cos(a) * 30,
        209 + Math.sin(a) * 24,
      );
    }
    c.closePath();
    c.fill();
    c.stroke();
    c.fillStyle = "#fff";
    c.font = "bold 26px Arial";
    c.fillText("21", 140, 219);
  });
}

function villages() {
  return canvas(320, 72, (c) => {
    c.fillStyle = "#4e382c";
    c.fillRect(0, 0, 320, 72);
    c.fillStyle = "#fff";
    c.textAlign = "center";
    c.font = "bold 30px sans-serif";
    c.fillText("← 河口・大石・長浜", 160, 38);
    c.font = "15px Arial";
    c.fillText("Kawaguchi  Oishi  Nagahama", 172, 62);
  });
}

function northShore() {
  return canvas(128, 512, (c) => {
    c.fillStyle = "#f4f4ef";
    c.fillRect(0, 0, 128, 512);
    c.fillStyle = "#1f55a8";
    c.textAlign = "center";
    c.font = "bold 90px sans-serif";
    c.fillText("←", 64, 80);
    c.font = "bold 66px sans-serif";
    [..."河口湖北岸"].forEach((ch, i) => c.fillText(ch, 64, 180 + i * 74));
  });
}
