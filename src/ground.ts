import { locateRamp } from "./rampway";
// The land around the lake road: one sheet of triangles, finer near the roads.
// Cuttings are grass banks: no retaining wall along this route has been
// surveyed, and walls generated from the terrain broke into ragged slabs.
// Geometry only, so Node can test it.
import * as T from "three/webgpu";
import { type GroundModel, type Profile } from "./elevation";
import { WATER_Y } from "./network";

const TILE = 960, // metres per mesh tile, so hidden ones are culled
  CELL = 2, // cells of the survey across one coarse square, 30 m
  NEAR = 14; // squares this close to a road are the smallest

export type Tile = {
  land: number[];
  uv: number[];
  color: number[];
};

/** Height of the drawn ground over a place, undefined where there is none. */
export function drawnHeight(tiles: Pick<Tile,"land">[]) {
  const cells = new Map<number, [number[], number][]>();
  for (const { land } of tiles)
    for (let k = 0; k < land.length; k += 9) {
      const xs = [land[k], land[k + 3], land[k + 6]],
        zs = [land[k + 2], land[k + 5], land[k + 8]];
      for (
        let i = Math.floor(Math.min(...xs) / 16);
        i * 16 <= Math.max(...xs);
        i++
      )
        for (
          let j = Math.floor(Math.min(...zs) / 16);
          j * 16 <= Math.max(...zs);
          j++
        ) {
          const key = i * 100000 + j;
          if (!cells.has(key)) cells.set(key, []);
          cells.get(key)!.push([land, k]);
        }
    }
  return (x: number, z: number) => {
    let top: number | undefined;
    for (const [v, k] of cells.get(
      Math.floor(x / 16) * 100000 + Math.floor(z / 16),
    ) ?? []) {
      const d =
        (v[k + 5] - v[k + 8]) * (v[k] - v[k + 6]) +
        (v[k + 6] - v[k + 3]) * (v[k + 2] - v[k + 8]);
      const a =
          ((v[k + 5] - v[k + 8]) * (x - v[k + 6]) +
            (v[k + 6] - v[k + 3]) * (z - v[k + 8])) /
          d,
        b =
          ((v[k + 8] - v[k + 2]) * (x - v[k + 6]) +
            (v[k] - v[k + 6]) * (z - v[k + 8])) /
          d,
        c = 1 - a - b;
      if (!d || a < -1e-6 || b < -1e-6 || c < -1e-6) continue;
      const y = a * v[k + 1] + b * v[k + 4] + c * v[k + 7];
      if (top === undefined || y > top) top = y;
    }
    return top;
  };
}

/**
 * The places for a tree that the measure below now judges otherwise than when
 * the woods were grown (v0.5.6), since the ring was realigned by the museum:
 * cell number times 3 plus the try. tools/check-visual.mjs holds the woods.
 */
const REJUDGED = new Set([
  22879, 31654, 32326, 32327, 33662, 35063, 35064, 35682, 35740, 36356, 36411,
  36414, 37033, 37091, 38371, 59129, 61828, 65870, 76228, 82210,
  // And since the ring was laid on its measured alignment from 大石公園 to
  // index 500 (v0.5.18).
  12677, 12678, 16481, 17152, 18499, 19175, 19849, 19853, 19858, 20534, 20539,
  20554, 25419, 25421, 27267, 29287, 30637, 31314, 31989, 32660, 38089,
]);
export function groundGeometry(
  model: GroundModel,
  grid: Profile["grid"],
  bores: T.Vector3[][],
  // A bore off the ring: the land is left open for it, and only its own trees
  // go. Those elsewhere are drawn by chance in turn, and must not move.
  apart: T.Vector3[] = [],
) {
  // Bore points near each cell, so most of the map is dismissed at once.
  const beside = new Map<number, Set<T.Vector3[]>>();
  for (const points of [...bores, apart])
    for (const p of points)
      for (let a = -1; a <= 1; a++)
        for (let b = -1; b <= 1; b++) {
          const k =
            (Math.floor(p.x / 30) + a) * 100000 + Math.floor(p.z / 30) + b;
          if (!beside.has(k)) beside.set(k, new Set());
          beside.get(k)!.add(points);
        }
  /** Beside a tunnel bore, where the tunnel draws its own mountain. */
  const bored = (x: number, z: number, but?: T.Vector3[]) =>
    [
      ...(beside.get(Math.floor(x / 30) * 100000 + Math.floor(z / 30)) ?? []),
    ].some((points) => {
      if (points === but) return false;
      let best = 0;
      points.forEach((p, i) => {
        const b = points[best];
        if (Math.hypot(p.x - x, p.z - z) < Math.hypot(b.x - x, b.z - z))
          best = i;
      });
      const p = points[best];
      if (Math.hypot(p.x - x, p.z - z) >= 22) return false;
      const end = best === 0 ? 1 : best === points.length - 1 ? -1 : 0;
      if (!end) return true;
      // Not in front of a portal.
      const inward = points[best + end].clone().sub(p).setY(0).normalize();
      return (x - p.x) * inward.x + (z - p.z) * inward.z > -1;
    });

  const tiles = new Map<string, Tile>();
  const sun = new T.Vector3(-1, 1, 0.5).normalize();
  const u = new T.Vector3(),
    v = new T.Vector3(),
    normal = new T.Vector3();
  const key = (p: T.Vector3) =>
    Math.floor(p.x / TILE) + "," + Math.floor(p.z / TILE);
  function facet(a: T.Vector3, b: T.Vector3, c: T.Vector3) {
    const x = (a.x + b.x + c.x) / 3,
      z = (a.z + b.z + c.z) / 3;
    // The tunnel's own mountain stands here; its floor is under the gravel.
    if (bored(x, z) && (model.nearest(x, z, 40)?.distance ?? 99) > 3) return;
    // The water hides the lake bed.
    if (Math.max(a.y, b.y, c.y) < WATER_Y - 0.5) return;
    normal.crossVectors(u.subVectors(b, a), v.subVectors(c, a)).normalize();
    if (normal.y < 0) normal.negate();
    const id = key(a);
    if (!tiles.has(id)) tiles.set(id, { land: [], uv: [], color: [] });
    const tile = tiles.get(id)!;
    // Flat ground keeps the texture's colour; slopes are shaded and darker.
    const light = T.MathUtils.clamp(
      1 + 0.45 * (normal.dot(sun) - sun.y),
      0.55,
      1.15,
    );
    const steep = T.MathUtils.clamp((1 - normal.y) * 4, 0, 1);
    for (const p of [a, b, c]) {
      tile.land.push(p.x, p.y, p.z);
      tile.uv.push(p.x / 14.47, p.z / 14.47);
      tile.color.push(
        light * (1 - 0.3 * steep),
        light * (1 - 0.18 * steep),
        light * (1 - 0.25 * steep),
      );
    }
  }

  // A quadtree over the survey: 30 m squares, quartered beside the roads and
  // along the water down to under 4 m. Positions are counted in the smallest
  // square, so neighbours share their corners exactly.
  const UNITS = 8, // smallest squares along one coarse cell
    size = CELL * grid.step,
    unit = size / UNITS,
    nx = Math.floor((grid.nx - 1) / CELL),
    nz = Math.floor((grid.nz - 1) / CELL);
  const at = (i: number, j: number) => j * (nx * UNITS + 1) + i;
  const corners = new Set<number>(),
    leaves: [number, number, number][] = [],
    heights = new Map<number, T.Vector3>();
  function point(i: number, j: number) {
    let p = heights.get(at(i, j));
    if (!p) {
      const x = grid.west + i * unit,
        z = grid.north + j * unit;
      heights.set(at(i, j), (p = new T.Vector3(x, model.height(x, z), z)));
    }
    return p;
  }
  function split(i: number, j: number, units: number) {
    const s = units * unit,
      x = grid.west + i * unit + s / 2,
      z = grid.north + j * unit + s / 2;
    if (units === 1) return false;
    if (locateRamp(x, z)) return true;
    if (model.laid.distance(x, z) - s * 0.71 < 6) return true;
    if (model.tunnel.outside(x, z) - s * 0.71 < 6) return true;
    const near = model.nearest(x, z, 80 + s);
    if (near) {
      // How close the square comes to the road.
      const gap = near.distance - s * 0.71;
      if (gap < NEAR || (s > 20 && gap < 80)) return true;
    }
    if (s < 8) return false;
    const wet = [0, 0.5, 1].flatMap((a) =>
      [0, 0.5, 1].map((b) => point(i + a * units, j + b * units).y < WATER_Y),
    );
    return wet.includes(true) && wet.includes(false);
  }
  function divide(i: number, j: number, units: number) {
    if (split(i, j, units)) {
      const h = units / 2;
      for (const [a, b] of [
        [0, 0],
        [h, 0],
        [0, h],
        [h, h],
      ])
        divide(i + a, j + b, h);
      return;
    }
    leaves.push([i, j, units]);
    for (const [a, b] of [
      [0, 0],
      [units, 0],
      [0, units],
      [units, units],
    ])
      corners.add(at(i + a, j + b));
  }
  // The base plane covers the far land.
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++)
      if (
        [0, 1].some((a) =>
          [0, 1].some((b) =>
            model.nearest(
              grid.west + (i + a) * size,
              grid.north + (j + b) * size,
            ),
          ),
        )
      )
        divide(i * UNITS, j * UNITS, UNITS);
  for (const [i, j, units] of leaves) {
    // Round the square, taking in the corners of finer neighbours.
    const edge: T.Vector3[] = [];
    for (const [a, b, da, db] of [
      [0, 0, 0, 1],
      [0, 1, 1, 0],
      [1, 1, 0, -1],
      [1, 0, -1, 0],
    ])
      for (let k = 0; k < units; k++) {
        const u = i + a * units + da * k,
          w = j + b * units + db * k;
        if (!k || corners.has(at(u, w))) edge.push(point(u, w));
      }
    if (edge.length === 4) {
      facet(edge[0], edge[1], edge[3]);
      facet(edge[3], edge[1], edge[2]);
    } else {
      const centre = point(i + units / 2, j + units / 2);
      edge.forEach((p, k) => facet(centre, p, edge[(k + 1) % edge.length]));
    }
  }

  let seed = 41;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const trees = new Map<string, T.Matrix4[]>();
  // Woods on ground that stands well above the road.
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++)
      for (let k = 0; k < 3; k++) {
        const x = grid.west + (i + random()) * size,
          z = grid.north + (j + random()) * size;
        if (random() > 0.35) continue;
        const near = model.nearest(x, z),
          wooded =
            !!near &&
            near.distance >= 30 &&
            !bored(x, z, apart) &&
            model.height(x, z, true) - near.y >= 4;
        // Each tree takes the next of one run of chance, so one place judged
        // differently would move every tree after it.
        if (wooded === REJUDGED.has((j * nx + i) * 3 + k)) continue;
        const y = model.height(x, z);
        const tall = 4 + random() * 5,
          id = Math.floor(x / TILE) + "," + Math.floor(z / TILE);
        // None on the interchange or in the tunnel; drawn first, so no other
        // moves.
        if (
          Math.abs(locateRamp(x, z)?.w ?? Infinity) < 11 ||
          bored(x, z) ||
          model.laid.distance(x, z) < 3 ||
          model.tunnel.outside(x, z) < 6
        )
          continue;
        if (!trees.has(id)) trees.set(id, []);
        trees
          .get(id)!
          .push(
            new T.Matrix4()
              .makeScale(tall * 0.4, tall, tall * 0.4)
              .setPosition(x, y + tall * 0.3, z),
          );
      }

  return {
    tiles: [...tiles.values()],
    trees: [...trees.values()],
    bored,
  };
}
