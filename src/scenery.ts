// Tunnels on the lake road, the mountains around them and the walk beside the
// north bridge junction. Positions follow OpenStreetMap; bore sizes and the
// look of portals are estimated from street photos.
import * as T from "three/webgpu";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { groundGeometry } from "./ground";
import { grassTexture } from "./coast";
import { TUNNELS } from "./tunnels";
import type { GroundModel, Profile } from "./elevation";
import type { Path } from "./network";

const INNER = 4.7, // half width of the bore
  WALL = 2.4,
  CROWN = 5.6;

// Weathered concrete cast to look like coursed stone, one tile per 2 m.
function blocks() {
  const size = 64,
    data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const row = y >> 3,
        col = (x + (row % 2) * 8) >> 4;
      const gap = y % 8 === 0 || (x + (row % 2) * 8) % 16 === 0;
      const v = gap ? 105 : 150 + (((col * 31 + row * 17) % 23) - 11);
      data.set([v, v, v - 8, 255], (y * size + x) * 4);
    }
  const t = new T.DataTexture(data, size, size);
  t.wrapS = t.wrapT = T.RepeatWrapping;
  t.repeat.set(0.5, 0.5);
  t.colorSpace = T.SRGBColorSpace;
  t.magFilter = T.LinearFilter;
  t.minFilter = T.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** Arch outline from the right foot over the crown to the left foot. */
function arch(half: number, wall: number, crown: number) {
  const out: [number, number][] = [[half, 0]];
  for (let k = 0; k <= 12; k++) {
    const a = (Math.PI * k) / 12;
    out.push([half * Math.cos(a), wall + (crown - wall) * Math.sin(a)]);
  }
  out.push([-half, 0]);
  return out;
}

/** Join successive cross sections into one surface. */
function loft(rows: T.Vector3[][]) {
  const position: number[] = [],
    index: number[] = [];
  const m = rows[0].length;
  for (const row of rows) for (const p of row) position.push(p.x, p.y, p.z);
  for (let i = 1; i < rows.length; i++)
    for (let k = 1; k < m; k++) {
      const a = (i - 1) * m + k - 1,
        b = i * m + k - 1;
      index.push(a, b, a + 1, a + 1, b, b + 1);
    }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(position, 3));
  // Metres along and up the surface, for the stone courses.
  const uv: number[] = [];
  let along = 0;
  rows.forEach((row, i) => {
    if (i) along += row[0].distanceTo(rows[i - 1][0]);
    for (const p of row) uv.push(along, p.y);
  });
  g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  const flatShaded = g.toNonIndexed();
  flatShaded.computeVertexNormals();
  return flatShaded;
}

/** World-space texture and baked shade, so tunnel mounds match the land. */
function grassed(g: T.BufferGeometry) {
  const p = g.attributes.position,
    n = g.attributes.normal,
    uv: number[] = [],
    color: number[] = [];
  for (let i = 0; i < p.count; i++) {
    const flat = Math.abs(n.getY(i)) > 0.5;
    uv.push(
      (flat ? p.getX(i) : p.getX(i) + p.getZ(i)) / 14.47,
      (flat ? p.getZ(i) : p.getY(i)) / 14.47,
    );
    const steep = Math.min(1, (1 - Math.abs(n.getY(i))) * 2);
    color.push(1 - 0.25 * steep, 1 - 0.15 * steep, 1 - 0.2 * steep);
  }
  g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  g.setAttribute("color", new T.Float32BufferAttribute(color, 3));
  return g;
}

function groundMeshes(
  { tiles, shelves, trees, walls }: ReturnType<typeof groundGeometry>,
  grass: T.Material,
) {
  const group = new T.Group();
  const stone = new T.MeshLambertMaterial({
      color: 0x8f9088,
      side: T.DoubleSide,
    }),
    needles = new T.MeshLambertMaterial({ color: 0x31502c });
  const geometry = (position: number[]) => {
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(position, 3));
    return g;
  };
  for (const tile of [...tiles, ...shelves]) {
    const g = geometry(tile.land);
    g.setAttribute("uv", new T.Float32BufferAttribute(tile.uv, 2));
    g.setAttribute("color", new T.Float32BufferAttribute(tile.color, 3));
    group.add(new T.Mesh(g, grass));
  }
  for (const wall of walls) {
    const g = geometry(wall);
    g.computeVertexNormals();
    group.add(new T.Mesh(g, stone));
  }
  const cone = new T.ConeGeometry(1, 1, 6);
  for (const list of trees) {
    const mesh = new T.InstancedMesh(cone, needles, list.length);
    list.forEach((m, i) => mesh.setMatrixAt(i, m));
    group.add(mesh);
  }
  return group;
}

export function scenery(
  scene: T.Scene,
  paths: Path[], // ring, bridge, then the link roads
  closest: (p: T.Vector3) => number,
  inLake: (x: number, z: number) => boolean,
  model: GroundModel,
  grid: Profile["grid"],
) {
  const [ring, , ...links] = paths,
    { pts, side } = ring;
  const n = pts.length,
    wrap = (i: number) => ((i % n) + n) % n;
  const index = ([x, z]: [number, number]) => closest(new T.Vector3(x, 0, z));
  const group = new T.Group();
  scene.add(group);
  const lambert = (color: number) =>
    new T.MeshLambertMaterial({ color, side: T.DoubleSide });
  const stone = new T.MeshLambertMaterial({
      map: blocks(),
      side: T.DoubleSide,
    }),
    lining = new T.MeshBasicMaterial({ color: 0x4a4c4b, side: T.DoubleSide }),
    green = new T.MeshBasicMaterial({
      map: grassTexture(),
      vertexColors: true,
      side: T.DoubleSide,
    }),
    brown = lambert(0x6b4535),
    paving = lambert(0x9c7f70);
  // Pieces are gathered by material and drawn as one mesh per tunnel.
  const parts = new Map<T.Material, T.BufferGeometry[]>();
  const add = (g: T.BufferGeometry, m: T.Material) => {
    if (!parts.has(m)) parts.set(m, []);
    parts.get(m)!.push(g.index ? g.toNonIndexed() : g);
  };
  function flush() {
    for (const [m, list] of parts) {
      if (m === green) list.forEach(grassed);
      group.add(new T.Mesh(mergeGeometries(list), m));
    }
    parts.clear();
  }
  const barriers: { p: T.Vector3; angle: number; length: number }[] = [];
  const at = (i: number, w: number, y: number) =>
    pts[wrap(i)]
      .clone()
      .addScaledVector(side[wrap(i)], w)
      .setY(pts[wrap(i)].y + y);
  function wall(i: number, w: number) {
    const a = at(i, w, 0.42),
      b = at(i + 1, w, 0.42);
    barriers.push({
      p: a.clone().lerp(b, 0.5),
      angle: Math.atan2(b.x - a.x, b.z - a.z),
      length: a.distanceTo(b) + 0.05,
    });
  }

  const bored = TUNNELS.map((portals) => {
    const [a, b] = portals.map(index).sort((m, n) => m - n);
    return pts.slice(a, b + 1);
  });
  const grass = green;
  group.add(
    groundMeshes(groundGeometry(model, grid, [ring, ...links], bored), grass),
  );
  const bores: number[][] = [];
  // Tunnels: lining, portals and the mountain they run through.
  const joint = new T.MeshBasicMaterial({
      color: 0x343635,
      side: T.DoubleSide,
    }),
    lamp = new T.MeshBasicMaterial({ color: 0xffd9a0 });
  for (const portals of TUNNELS) {
    const ends = portals.map(index).sort((a, b) => a - b);
    const range = Array.from(
      { length: ends[1] - ends[0] + 1 },
      (_, k) => ends[0] + k,
    );
    const section = (i: number, outline: [number, number][]) =>
      outline.map(([w, y]) => at(i, w, y));
    // The mountain over the bore: at least enough rock to cover it, otherwise
    // the natural slope on either side.
    const cover = (i: number) =>
      [-44, -34, -26, -18, -11, -6, 0, 6, 11, 18, 26, 34, 44].map((w) => {
        const p = at(i, w, 0);
        // Its outer edges tuck under the ground drawn there.
        if (Math.abs(w) >= 26)
          return [w, model.height(p.x, p.z) - p.y - 0.5] as [number, number];
        const h = model.natural(p.x, p.z) - p.y;
        const least =
          Math.abs(w) <= 6 ? 11 : Math.abs(w) <= 11 ? 8 : Math.min(-0.5, h);
        return [w, Math.min(14, Math.max(least, h - 0.5))] as [number, number];
      });
    add(loft(range.map((i) => section(i, arch(INNER, WALL, CROWN)))), lining);
    add(loft(range.map((i) => section(i, cover(i)))), green);
    for (const i of [ends[0], ends[1]]) {
      // Concrete face with the arch cut out, then the green end of the spur.
      const face = new T.Shape(
        [
          [8.5, -0.3],
          [8.5, 7],
          [-8.5, 7],
          [-8.5, -0.3],
        ].map(([x, y]) => new T.Vector2(x, y)),
      );
      face.holes.push(
        new T.Path(
          arch(INNER, WALL, CROWN).map(([x, y]) => new T.Vector2(x, y)),
        ),
      );
      const mound = cover(i);
      // Down to below the lowest ground beside the portal.
      const foot = Math.min(-1, ...mound.map(([, y]) => y)) - 0.5;
      const end = new T.Shape(
        [...mound, [44, foot], [-44, foot]].map(
          ([x, y]) => new T.Vector2(x, y),
        ),
      );
      end.holes.push(
        new T.Path(
          [
            [8.4, -0.2],
            [8.4, 6.9],
            [-8.4, 6.9],
            [-8.4, -0.2],
          ].map(([x, y]) => new T.Vector2(x, y)),
        ),
      );
      const turn = new T.Matrix4().makeBasis(
        side[wrap(i)],
        new T.Vector3(0, 1, 0),
        side[wrap(i)].clone().cross(new T.Vector3(0, 1, 0)),
      );
      for (const [shape, material] of [
        [face, stone],
        [end, green],
      ] as const)
        add(
          new T.ShapeGeometry(shape)
            .applyMatrix4(turn)
            .translate(pts[wrap(i)].x, pts[wrap(i)].y, pts[wrap(i)].z),
          material,
        );
    }
    // Joint rings every 6 m give the bore its depth.
    for (const i of range.filter((_, k) => k % 2 === 1)) {
      const ring = arch(INNER - 0.03, WALL, CROWN - 0.03);
      const a = section(i, ring),
        way = pts[wrap(i + 1)].clone().sub(pts[wrap(i)]).setLength(0.18);
      add(loft([a, a.map((p) => p.clone().add(way))]), joint);
    }
    for (const i of range) {
      for (const s of [-1, 1]) if (i < ends[1]) wall(i, s * INNER);
      if (i % 3 === 0) {
        const spot = at(i, 3.4, 4.6);
        add(
          new T.BoxGeometry(0.6, 0.12, 0.25).translate(spot.x, spot.y, spot.z),
          lamp,
        );
      }
    }
    bores.push(range);
    flush();
  }

  // Lakeside walk and brown railing from the junction to the north-east.
  const node = index([1615.8, 539.8]);
  const rails: T.Matrix4[] = [];
  const lakeward =
    inLake(at(node - 30, 40, 0).x, at(node - 30, 40, 0).z) ||
    !inLake(at(node - 30, -40, 0).x, at(node - 30, -40, 0).z)
      ? 1
      : -1;
  const walk: T.Vector3[][] = [];
  for (let i = node - 75; i <= node - 7; i++) {
    walk.push([at(i, lakeward * 3.8, 0.02), at(i, lakeward * 5.8, 0.02)]);
    const a = at(i, lakeward * 5.9, 0),
      b = at(i + 1, lakeward * 5.9, 0);
    const angle = Math.atan2(b.x - a.x, b.z - a.z),
      length = a.distanceTo(b) + 0.05;
    for (const y of [1.05, 0.62])
      rails.push(
        new T.Matrix4()
          .makeRotationY(angle)
          .scale(new T.Vector3(0.09, 0.09, length))
          .setPosition(
            a
              .clone()
              .lerp(b, 0.5)
              .setY(a.y + y),
          ),
      );
    for (const t of [0, 0.5])
      rails.push(
        new T.Matrix4()
          .makeRotationY(angle)
          .scale(new T.Vector3(t ? 0.06 : 0.13, 1.1, t ? 0.06 : 0.13))
          .setPosition(
            a
              .clone()
              .lerp(b, t)
              .setY(a.y + 0.55),
          ),
      );
    wall(i, lakeward * 5.9);
  }
  add(loft(walk), paving);
  flush();
  const posts = new T.InstancedMesh(new T.BoxGeometry(), brown, rails.length);
  rails.forEach((m, i) => posts.setMatrixAt(i, m));
  group.add(posts);

  /** Keep poles, trees and houses out of the hill. */
  const raised = (x: number, z: number) => {
    const near = model.nearest(x, z, 80);
    if (!near || near.distance < 8) return false;
    // In a hill, or hard behind a retaining wall.
    return (
      model.height(x, z) - near.y > 0.5 ||
      (near.distance < 17 && model.natural(x, z) - near.y > 2)
    );
  };
  const covered = (x: number, z: number) =>
    raised(x, z) ||
    bores.some((range) =>
      range.some(
        (i) => Math.hypot(pts[wrap(i)].x - x, pts[wrap(i)].z - z) < 26,
      ),
    );
  return { barriers, covered, group };
}
