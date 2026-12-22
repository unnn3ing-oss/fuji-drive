// The land around the lake road: one sheet of triangles, finer near the roads,
// and retaining walls along the cuttings. Geometry only, so Node can test it.
import * as T from "three/webgpu";
import { type GroundModel, type Profile } from "./elevation";
import { WATER_Y, type Path } from "./network";

const TILE = 960, // metres per mesh tile, so hidden ones are culled
  SPARSE = 2400, // walls and their shelves are thin: fewer, wider meshes
  CELL = 2, // cells of the survey across one coarse square, 30 m
  NEAR = 14, // squares this close to a road are the smallest
  WALL = 10; // retaining walls stand this far from the centreline

export type Tile = {
  land: number[];
  uv: number[];
  color: number[];
};

export function groundGeometry(
  model: GroundModel,
  grid: Profile["grid"],
  roads: Path[], // the ring and link roads, which may have walls
  bores: T.Vector3[][],
) {
  // Bore points near each cell, so most of the map is dismissed at once.
  const beside = new Map<number, Set<T.Vector3[]>>();
  for (const points of bores)
    for (const p of points)
      for (let a = -1; a <= 1; a++)
        for (let b = -1; b <= 1; b++) {
          const k =
            (Math.floor(p.x / 30) + a) * 100000 + Math.floor(p.z / 30) + b;
          if (!beside.has(k)) beside.set(k, new Set());
          beside.get(k)!.add(points);
        }
  /** Beside a tunnel bore, where the tunnel draws its own mountain. */
  const bored = (x: number, z: number) =>
    [
      ...(beside.get(Math.floor(x / 30) * 100000 + Math.floor(z / 30)) ?? []),
    ].some((points) => {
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
  const key = (p: T.Vector3, size: number) =>
    Math.floor(p.x / size) + "," + Math.floor(p.z / size);
  function facet(a: T.Vector3, b: T.Vector3, c: T.Vector3, into = tiles) {
    const x = (a.x + b.x + c.x) / 3,
      z = (a.z + b.z + c.z) / 3;
    // The tunnel's own mountain stands here; its floor is under the gravel.
    if (bored(x, z) && (model.nearest(x, z, 40)?.distance ?? 99) > 3) return;
    // The water hides the lake bed.
    if (Math.max(a.y, b.y, c.y) < WATER_Y - 0.5) return;
    normal.crossVectors(u.subVectors(b, a), v.subVectors(c, a)).normalize();
    if (normal.y < 0) normal.negate();
    const id = key(a, into === tiles ? TILE : SPARSE);
    if (!into.has(id)) into.set(id, { land: [], uv: [], color: [] });
    const tile = into.get(id)!;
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
        const near = model.nearest(x, z);
        if (!near || near.distance < 30 || bored(x, z)) continue;
        const y = model.height(x, z);
        if (y - near.y < 4) continue;
        const tall = 4 + random() * 5,
          id = Math.floor(x / TILE) + "," + Math.floor(z / TILE);
        if (!trees.has(id)) trees.set(id, []);
        trees
          .get(id)!
          .push(
            new T.Matrix4()
              .makeScale(tall * 0.4, tall, tall * 0.4)
              .setPosition(x, y + tall * 0.3, z),
          );
      }

  const { walls, caps } = retaining(model, roads, bored);
  // Grass from the top of each wall back to the slope behind it.
  const shelves = new Map<string, Tile>();
  for (const cap of caps)
    for (let i = 0; i < cap.length; i += 3)
      facet(cap[i], cap[i + 1], cap[i + 2], shelves);
  return {
    tiles: [...tiles.values()],
    shelves: [...shelves.values()],
    trees: [...trees.values()],
    walls,
    bored,
  };
}

/**
 * Vertical stone walls where the land climbs steeply beside a road, as runs of
 * quads that rise from and return to the ground at their ends.
 */
function retaining(
  model: GroundModel,
  roads: Path[],
  bored: (x: number, z: number) => boolean,
) {
  const walls = new Map<string, number[]>(),
    caps: T.Vector3[][] = [];
  /** How far the ground stands above p, `across` metres to the side. */
  const standing = (p: T.Vector3, side: T.Vector3, across: number) =>
    model.height(p.x + side.x * across, p.z + side.z * across) - p.y;
  for (const { pts, side, closed } of roads) {
    const n = pts.length;
    for (const sign of [-1, 1]) {
      const foot = pts.map((p, i) =>
        p.clone().addScaledVector(side[i], WALL * sign),
      );
      const height = pts.map((p, i) => {
        const q = foot[i];
        const behind = p.clone().addScaledVector(side[i], (WALL + 7) * sign);
        const rise = model.height(behind.x, behind.z) - p.y;
        // Not where another road passes, nor beside a tunnel.
        const near = model.nearest(q.x, q.z, 40),
          shelf = p.clone().addScaledVector(side[i], (WALL + 4) * sign),
          other = model.nearest(shelf.x, shelf.z, 40);
        return rise > 2 &&
          near &&
          near.distance > WALL - 0.5 &&
          other &&
          other.distance > WALL - 0.5 &&
          !bored(q.x, q.z)
          ? // The shelf behind must reach real ground, or the wall and its
            // cap would hang in the air.
            Math.min(
              3,
              rise,
              standing(p, side[i], sign * (WALL + 7.5)) + 0.2,
              standing(p, side[i], sign * (WALL + 4)) + 1,
            )
          : 0;
      });
      height.forEach((h, i) => {
        if (h < 1) height[i] = 0;
      });
      // Ends step down to the ground a metre at a time.
      const at = (i: number) =>
        closed ? (i + n) % n : Math.min(n - 1, Math.max(0, i));
      for (let pass = 0; pass < 3; pass++)
        height.forEach((h, i) => {
          height[i] = Math.min(h, height[at(i - 1)] + 1, height[at(i + 1)] + 1);
        });
      let run: number[] = [];
      const flush = () => {
        // A short stub of wall would look like a stray slab.
        if (run.length >= 7)
          for (let k = 1; k < run.length; k++) {
            const i = run[k - 1],
              j = run[k],
              a = foot[i],
              b = foot[j];
            const id =
              Math.floor(a.x / SPARSE) + "," + Math.floor(a.z / SPARSE);
            if (!walls.has(id)) walls.set(id, []);
            const low = -0.2;
            walls
              .get(id)!
              .push(
                ...[a.x, pts[i].y + low, a.z],
                ...[b.x, pts[j].y + low, b.z],
                ...[a.x, pts[i].y + height[i], a.z],
                ...[a.x, pts[i].y + height[i], a.z],
                ...[b.x, pts[j].y + low, b.z],
                ...[b.x, pts[j].y + height[j], b.z],
              );
            // The shelf behind: wall top, a point midway, then the slope.
            const [from, to] = [i, j].map((k) => {
              const top = foot[k].clone().setY(pts[k].y + height[k]);
              return [
                top,
                ...[4, 7.5].map((back) => {
                  const p = pts[k]
                    .clone()
                    .addScaledVector(side[k], (WALL + back) * sign);
                  const y = model.height(p.x, p.z);
                  p.y = back < 5 ? Math.max(y, top.y) : y - 0.1;
                  return p;
                }),
              ];
            });
            for (let m = 1; m < 3; m++)
              caps.push([
                from[m - 1],
                to[m - 1],
                from[m],
                from[m],
                to[m - 1],
                to[m],
              ]);
          }
        run = [];
      };
      for (let k = 0; k <= (closed ? n : n - 1); k++) {
        const i = at(k),
          last = run[run.length - 1];
        // On the inside of a tight bend the wall line doubles back.
        const folded =
          last !== undefined &&
          foot[i].clone().sub(foot[last]).dot(pts[i].clone().sub(pts[last])) <=
            0;
        // Each run starts and ends at nothing, so no cap edge is left open.
        if (folded) flush();
        if (height[i]) {
          const before = at(k - 1);
          if (!run.length && (closed || k > 0) && !height[before])
            run.push(before);
          run.push(i);
        } else if (run.length) {
          if (!folded) run.push(i);
          flush();
        }
      }
      flush();
    }
  }
  return { walls: [...walls.values()], caps };
}
