// Mountains along the lake road, from the elevation tiles. The terrain module
// levels everything near the lake, so the slopes are rebuilt here. The road
// itself stays level, and nothing rises on its lake side.
import * as T from "three/webgpu";

const STEP = 15, // grid spacing in metres
  TILE = 64, // cells per mesh tile, so hidden ones are culled
  CLEAR = 9, // level verge between a road and the foot of a slope
  REACH = 600; // slopes fade out this far from the road

/** Points in square cells, for the distance to the nearest one. */
function nearby(points: { x: number; z: number }[], size: number) {
  const key = (i: number, j: number) => i * 100000 + j;
  const cells = new Map<number, { x: number; z: number }[]>();
  for (const p of points) {
    const k = key(Math.floor(p.x / size), Math.floor(p.z / size));
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k)!.push(p);
  }
  return (x: number, z: number, rings: number) => {
    let best = rings * size,
      found: { x: number; z: number } | undefined;
    const i = Math.floor(x / size),
      j = Math.floor(z / size);
    const look = (a: number, b: number) => {
      for (const p of cells.get(key(a, b)) ?? []) {
        const d = Math.hypot(p.x - x, p.z - z);
        if (d < best) {
          best = d;
          found = p;
        }
      }
    };
    // Outwards ring by ring, until nothing further out can be closer.
    look(i, j);
    for (let r = 1; r <= rings && best > (r - 1) * size; r++) {
      for (let a = i - r; a <= i + r; a++) {
        look(a, j - r);
        look(a, j + r);
      }
      for (let b = j - r + 1; b < j + r; b++) {
        look(i - r, b);
        look(i + r, b);
      }
    }
    return { distance: best, point: found };
  };
}

/** Point in polygon, testing only the edges that cross that 20 m band. */
function inside(ring: number[][]) {
  const bands = new Map<number, number[][]>();
  ring.forEach(([x, z], i) => {
    const [u, v] = ring[(i + 1) % ring.length];
    for (
      let b = Math.floor(Math.min(z, v) / 20);
      b <= Math.floor(Math.max(z, v) / 20);
      b++
    ) {
      if (!bands.has(b)) bands.set(b, []);
      bands.get(b)!.push([x, z, u, v]);
    }
  });
  return (x: number, z: number) => {
    let odd = false;
    for (const [a, b, c, d] of bands.get(Math.floor(z / 20)) ?? [])
      if (b > z !== d > z && x < ((c - a) * (z - b)) / (d - b) + a) odd = !odd;
    return odd;
  };
}

export function hillside(
  dem: Uint16Array,
  roads: T.Vector3[],
  lake: number[][],
  bores: T.Vector3[][],
) {
  const sample = (i: number, j: number) => dem[j * 801 + i] - 830.5;
  function ground(x: number, z: number) {
    const u = (x + 30000) / 75,
      v = (z + 24000) / 75;
    const i = Math.floor(u),
      j = Math.floor(v),
      a = u - i,
      b = v - j;
    return (
      (1 - b) * ((1 - a) * sample(i, j) + a * sample(i + 1, j)) +
      b * ((1 - a) * sample(i, j + 1) + a * sample(i + 1, j + 1))
    );
  }
  const shore = lake.flatMap(([x, z], i) => {
    const [u, v] = lake[(i + 1) % lake.length];
    const n = Math.ceil(Math.hypot(u - x, v - z) / 10) || 1;
    return Array.from({ length: n }, (_, k) => ({
      x: x + ((u - x) * k) / n,
      z: z + ((v - z) * k) / n,
    }));
  });
  const road = nearby(roads, 60),
    water = nearby(shore, 60),
    inLake = inside(lake);
  /** Beside a tunnel bore, where the tunnel draws its own mountain. */
  const bored = (x: number, z: number) =>
    bores.some((points) => {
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
      const inward = points[best + end].clone().sub(p).normalize();
      return (x - p.x) * inward.x + (z - p.z) * inward.z > -1;
    });
  /** The natural slope at p, ignoring the road cut. */
  function natural(x: number, z: number) {
    const above = ground(x, z) - 3;
    if (above <= 0 || inLake(x, z)) return 0;
    const near = road(x, z, Math.ceil(REACH / 60));
    if (!near.point) return 0;
    // Closer to the water than the road is means the lake side of the road.
    if (
      near.distance < 150 &&
      water(x, z, 4).distance <
        water(near.point.x, near.point.z, 4).distance - 4
    )
      return 0;
    const fade = Math.min(1, (REACH - near.distance) / 200);
    return Math.max(0, above * fade);
  }
  const off = (x: number, z: number) => road(x, z, 2).distance;
  /** Height of the visible slope: a wall at the verge, then the hill. */
  function height(x: number, z: number) {
    const cut = 3 + Math.max(0, off(x, z) - CLEAR) * 0.8;
    return Math.min(natural(x, z), cut);
  }
  const raised = (x: number, z: number) =>
    off(x, z) >= CLEAR - 1 && height(x, z) > 0.5;

  const xs = roads.map((p) => p.x),
    zs = roads.map((p) => p.z);
  const west = Math.min(...xs) - REACH,
    north = Math.min(...zs) - REACH;
  const nx = Math.ceil((Math.max(...xs) + REACH - west) / STEP),
    nz = Math.ceil((Math.max(...zs) + REACH - north) / STEP);
  // Grid vertices. One on a road moves to the verge on the uphill side, so
  // that no strip of the slope is lost between the road and the next vertex.
  type Corner = { x: number; y: number; z: number; d: number };
  const vertices: Corner[] = [];
  const order = new Map(roads.map((p, i) => [p as { x: number }, i]));
  for (let j = 0; j <= nz; j++)
    for (let i = 0; i <= nx; i++) {
      let x = west + i * STEP,
        z = north + j * STEP;
      const near = road(x, z, 2);
      if (near.point && near.distance < CLEAR) {
        const k = order.get(near.point)!,
          before = roads[Math.max(0, k - 1)],
          after = roads[Math.min(roads.length - 1, k + 1)];
        const length = Math.hypot(after.x - before.x, after.z - before.z) || 1,
          u = (after.z - before.z) / length,
          v = -(after.x - before.x) / length;
        const { x: px, z: pz } = near.point;
        const uphill =
          natural(px + u * 30, pz + v * 30) >= natural(px - u * 30, pz - v * 30)
            ? 1
            : -1;
        const move = uphill * CLEAR - ((x - px) * u + (z - pz) * v);
        x += u * move;
        z += v * move;
      }
      vertices.push({ x, z, y: height(x, z), d: off(x, z) });
    }
  // Sample points across a triangle, as weights of its corners.
  const probes: number[][] = [];
  for (let a = 0; a <= 6; a++)
    for (let b = 0; a + b <= 6; b++) probes.push([a, b, 6 - a - b]);
  /** Triangles over a road or a tunnel are left open. */
  function open(c: Corner[]) {
    const longest = Math.max(
      ...c.map((p, i) => Math.hypot(p.x - c[2 - i].x, p.z - c[2 - i].z)),
      Math.hypot(c[0].x - c[1].x, c[0].z - c[1].z),
    );
    if (
      c.every((p) => p.d > longest + CLEAR) &&
      !c.some((p) => bored(p.x, p.z))
    )
      return false;
    return probes.some((w) => {
      const x = (w[0] * c[0].x + w[1] * c[1].x + w[2] * c[2].x) / 6,
        z = (w[0] * c[0].z + w[1] * c[1].z + w[2] * c[2].z) / 6;
      return off(x, z) < CLEAR - 2 || bored(x, z);
    });
  }

  const group = new T.Group();
  const soil = new T.MeshLambertMaterial({
      color: 0x55753f,
      side: T.DoubleSide,
    }),
    stone = new T.MeshLambertMaterial({ color: 0x8f9088, side: T.DoubleSide }),
    needles = new T.MeshLambertMaterial({ color: 0x31502c });
  const cone = new T.ConeGeometry(1, 1, 6);
  let seed = 41;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let tz = 0; tz < nz; tz += TILE)
    for (let tx = 0; tx < nx; tx += TILE) {
      const position: number[] = [],
        walls: number[] = [],
        trees: T.Matrix4[] = [];
      for (let j = tz; j < Math.min(tz + TILE, nz); j++)
        for (let i = tx; i < Math.min(tx + TILE, nx); i++) {
          const corner = [
            [i, j],
            [i, j + 1],
            [i + 1, j + 1],
            [i + 1, j],
          ].map(([a, b]) => vertices[b * (nx + 1) + a]);
          if (corner.every((c) => c.y < 0.3)) continue;
          for (const half of [
            [corner[0], corner[1], corner[3]],
            [corner[3], corner[1], corner[2]],
          ]) {
            if (open(half)) continue;
            for (const c of half) position.push(c.x, c.y || -1, c.z);
            // A retaining wall wherever the hill comes down to a road.
            for (let k = 0; k < 3; k++) {
              const a = half[k],
                b = half[(k + 1) % 3];
              if ([a, b].every((c) => c.y > 1 && c.d < CLEAR + 0.5))
                walls.push(
                  ...[a.x, 0, a.z, b.x, 0, b.z, a.x, a.y, a.z],
                  ...[a.x, a.y, a.z, b.x, 0, b.z, b.x, b.y, b.z],
                );
            }
          }
          if (random() < 0.3 && corner.every((c) => c.y > 4 && c.d > 14)) {
            const t = random(),
              size = 4 + random() * 5;
            const x = corner[0].x + (corner[2].x - corner[0].x) * t,
              z = corner[0].z + (corner[2].z - corner[0].z) * t;
            const y = corner[0].y + (corner[2].y - corner[0].y) * t;
            trees.push(
              new T.Matrix4()
                .makeScale(size * 0.4, size, size * 0.4)
                .setPosition(x, y + size * 0.3, z),
            );
          }
        }
      for (const [data, material] of [
        [position, soil],
        [walls, stone],
      ] as const) {
        if (!data.length) continue;
        const g = new T.BufferGeometry();
        g.setAttribute("position", new T.Float32BufferAttribute(data, 3));
        g.computeVertexNormals();
        group.add(new T.Mesh(g, material));
      }
      if (trees.length) {
        const mesh = new T.InstancedMesh(cone, needles, trees.length);
        trees.forEach((m, i) => mesh.setMatrixAt(i, m));
        group.add(mesh);
      }
    }
  return { group, raised, natural };
}
