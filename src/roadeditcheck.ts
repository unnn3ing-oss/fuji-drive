// The slower checks of the player's road widths, on the road as the game would
// build it with them: paving that folds, houses and painted marks in the way,
// collision that differs from what is drawn, and AI cars over solid lines. For
// the editor, a draft driven in the game, and tools/check-roadedits.mjs.
import * as T from "three/webgpu";
import { roadColliders, surfaceAt, type Profile } from "./elevation";
import { buildFlow, buildRoads, type Roads } from "./lanebuild";
import { faultLog, lanePaint, paintAlong, sampleOf, shapes } from "./lanecheck";
import {
  flat,
  pavementOffsets,
  roadEdge,
  roadPoint,
  roadway,
  type Path,
} from "./network";
import { paintData } from "./northpaint";
import { emptyEdits, type RoadEdits, type XZ } from "./roadeditsdata";
import { locateEdit, type Problem } from "./roadedits";
import { roadPavement } from "./roadside";
import type { Stretch } from "./survey";

export type World = {
  map: any;
  profile: Profile;
  stretches: Stretch[];
};

const WHERE = (p: { x: number; z: number }): XZ => [
  Math.round(p.x * 10) / 10,
  Math.round(p.z * 10) / 10,
];
const WORDS: Record<string, string> = {
  "on ring edge": "壓到外側線",
  "on ring centre": "壓到中央實線",
  "over the middle of the ring": "越過道路中線",
  "turns too sharply": "轉彎太急",
};

/** Kerbs that run backwards on a tight bend, or reach another part of the
 * ring: either would leave the paving torn or lying on itself. */
function folds(ring: Path, was: Path, a: number, b: number) {
  for (let i = a; i < b; i++) {
    const way = ring.pts[i + 1].clone().sub(ring.pts[i]);
    for (const side of [-1, 1]) {
      const run = (road: Path) =>
        roadPoint(road, i + 1, roadEdge(road, i + 1, side))
          .sub(roadPoint(road, i, roadEdge(road, i, side)))
          .dot(way);
      if (run(ring) <= 0 && run(was) > 0)
        return { why: "彎道太急，路緣會折回、鋪面破損", p: ring.pts[i] };
    }
  }
  const n = ring.pts.length;
  for (let i = a; i <= b; i++) {
    const out = Math.max(roadEdge(ring, i, 1), -roadEdge(ring, i, -1));
    if (out <= 3.7) continue;
    for (let j = 0; j < n; j++) {
      const apart = Math.min(Math.abs(i - j), n - Math.abs(i - j));
      if (apart > 10 && flat(ring.pts[i], ring.pts[j]) < out + 3.7 + 0.5)
        return { why: "加寬後會疊到環線的另一段", p: ring.pts[i] };
    }
  }
}

/** Every place written in the data file of the player's markings. */
function paintedPlaces() {
  const out: XZ[] = [];
  const walk = (v: any) => {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v) && v.length === 2 && v.every(Number.isFinite))
      out.push(v as XZ);
    else Object.values(v).forEach(walk);
  };
  const data: any = paintData();
  for (const key of ["lines", "shapes", "texts", "hatches", "outside"])
    walk(data[key]);
  return out;
}

/** A house (9 × 7 m, as world.ts draws it) or a painted mark that the road
 * did not touch and would now, or would no longer carry. */
function obstacles(ring: Path, was: Path, map: any, near: (p: XZ, m: number) => boolean) {
  const now = roadway([ring]),
    before = roadway([was]);
  for (const [x, z] of map.homes as XZ[]) {
    if (!near([x, z], 16)) continue;
    for (const a of [-4.5, 0, 4.5])
      for (const b of [-3.5, 0, 3.5])
        if (now(x + a, z + b, 0.5) && !before(x + a, z + b, 0.5))
          return { why: "加寬後路面會壓到房屋", p: { x, z } };
  }
  for (const [x, z] of paintedPlaces())
    if (near([x, z], 8) && before(x, z) && !now(x, z))
      return { why: "縮窄後你畫的標線會落在路面外", p: { x, z } };
}

/** The car rides on what is drawn, right to the kerbs and a little beyond. */
function collision(roads: Roads, rows: number[]) {
  const [, , ...links] = roads.paths,
    ring = roads.ring;
  const { vertices, triangles } = roadColliders(
    [ring, ...links],
    roads.centers,
    [],
    [roads.bridge],
  );
  const solid = new T.BufferGeometry();
  solid.setAttribute("position", new T.BufferAttribute(vertices, 3));
  solid.setIndex(new T.BufferAttribute(triangles, 1));
  const ridden = surfaceAt(solid),
    drawn = surfaceAt(roadPavement(ring));
  for (const i of rows) {
    const here = pavementOffsets(ring, i),
      next = pavementOffsets(ring, i + 1);
    for (const t of [0.1, 0.5, 0.9])
      for (let j = 0; j + 1 < here.length; j++) {
        const at = (k: number, w: number[]) =>
          roadPoint(ring, k, (w[j] + w[j + 1]) / 2);
        const p = at(i, here).lerp(at(i + 1, next), t);
        const a = drawn(p.x, p.z),
          b = ridden(p.x, p.z);
        if (a === undefined) return { why: "鋪面有破洞", p };
        if (b === undefined || Math.abs(a - b) > 0.03)
          return { why: "碰撞面與畫出的路面不一致", p };
      }
    for (const side of [-1, 1]) {
      const p = roadPoint(ring, i, roadEdge(ring, i, side) + side * 0.4);
      if (ridden(p.x, p.z) === undefined)
        return { why: "路緣外沒有可行駛的地面", p };
    }
  }
}

const trafficOf = (roads: Roads) => ({
  flow: buildFlow(roads),
  paint: lanePaint(roads),
});
type Traffic = ReturnType<typeof trafficOf>;
const driven = new WeakMap<Roads, Traffic>();

/** What the AI cars break near a place, on the lanes they drive. */
function lanes(
  { flow, paint }: Traffic,
  near: (p: XZ, m: number) => boolean,
) {
  const { faults, fault } = faultLog(paint);
  const ring = Object.values(flow.lanes).filter((l) => l.ring);
  const runs: [string, number[][]][] = [];
  for (const l of ring) {
    let run: number[][] = [];
    for (const p of sampleOf(l)) {
      if (near(p as XZ, 25)) run.push(p);
      else if (run.length) {
        runs.push([l.id, run]);
        run = [];
      }
    }
    if (run.length) runs.push([l.id, run]);
  }
  paintAlong(
    paint,
    runs.filter(([, run]) => run.length > 1),
    fault,
  );
  shapes(ring, (lane, what, p, anywhere) => {
    if (what === "turns too sharply" && near(p as XZ, 25))
      fault(lane, what, p, anywhere);
  });
  return { faults, problems: flow.problems };
}

const built = new WeakMap<object, Roads>();
/** The road as it is without any widths, built once for a map. */
export function baseRoads({ map, profile, stretches }: World) {
  let roads = built.get(map);
  if (!roads)
    built.set(
      map,
      (roads = buildRoads(map, profile, stretches, emptyEdits())),
    );
  return roads;
}

/** Everything wrong with the widths; nothing when they may be saved. */
export function judgeEdits(world: World, data: RoadEdits): Problem[] {
  const roads = buildRoads(world.map, world.profile, world.stretches, data);
  const problems = [...roads.problems];
  if (!roads.ring.edited) return problems;
  const was = baseRoads(world);
  let now: Traffic | undefined;
  const applied = data.edits.flatMap((edit) => {
    if (problems.some((p) => p.id === edit.id)) return [];
    const { a, b } = locateEdit(was.ring, edit) as { a: number; b: number };
    return [{ edit, a, b }];
  });
  for (const { edit, a, b } of applied) {
    const no = (why: string, p: { x: number; z: number }) =>
      problems.push({ id: edit.id, kind: "reject", why, p: WHERE(p) });
    const points = roads.ring.pts.slice(a, b + 1);
    const near = ([x, z]: XZ, m: number) =>
      points.some((q) => Math.hypot(q.x - x, q.z - z) < m);
    const found =
      folds(roads.ring, was.ring, a, b) ??
      obstacles(roads.ring, was.ring, world.map, near);
    if (found) {
      no(found.why, found.p);
      continue;
    }
    const torn = collision(
      roads,
      Array.from({ length: b - a }, (_, k) => a + k),
    );
    if (torn) {
      no(torn.why, torn.p);
      continue;
    }
    // The traffic without any widths is the same every time: keep it.
    if (!driven.has(was)) driven.set(was, trafficOf(was));
    const before = lanes(driven.get(was)!, near),
      after = lanes((now ??= trafficOf(roads)), near);
    const bad = after.faults.find(
      (f) =>
        !before.faults.some(
          (g) =>
            g.lane === f.lane &&
            g.what === f.what &&
            Math.hypot(g.p[0] - f.p[0], g.p[1] - f.p[1]) < 6,
        ),
    );
    if (bad)
      no(`AI 車（車道 ${bad.lane}）會${WORDS[bad.what] ?? bad.what}`, {
        x: bad.p[0],
        z: bad.p[1],
      });
    else if (after.problems.length > before.problems.length)
      no("存檔的 AI 路線覆寫在這裡會衝突", points[0]);
  }
  return problems;
}
