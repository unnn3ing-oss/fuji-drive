// Everything on and under the deck, modelled after street photos of the real
// bridge. Dimensions not visible in a source are estimates.
import * as T from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { HATCH } from "./junction";
import { flat, girderDepth, railSegments, WATER_Y, type Path } from "./network";

const forward = new T.Vector3(0, 0, 1),
  up = new T.Vector3(0, 1, 0);
const KERB = 3.75,
  RAIL = 5.6;

function pixels(
  w: number,
  h: number,
  paint: (x: number, y: number) => number[],
) {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) data.set(paint(x, y), (y * w + x) * 4);
  const t = new T.DataTexture(data, w, h);
  t.wrapS = t.wrapT = T.RepeatWrapping;
  t.colorSpace = T.SRGBColorSpace;
  t.magFilter = T.LinearFilter;
  t.minFilter = T.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

// Interlocking tan pavers, one tile per 1.6 m.
const pavers = () =>
  pixels(64, 64, (x, y) => {
    const row = Math.floor(y / 4),
      col = Math.floor((x + (row % 2) * 4) / 8);
    const gap = y % 4 === 0 || (x + (row % 2) * 4) % 8 === 0;
    const v = ((col * 37 + row * 91) % 17) - 8;
    return gap ? [128, 112, 100, 255] : [182 + v, 152 + v, 132 + v, 255];
  });

/** A ribbon between two lateral offsets; `low` and `high` give heights. */
function ribbon(
  path: Path,
  keep: (i: number) => boolean,
  a: [number, (i: number) => number],
  b: [number, (i: number) => number],
  metresPerTile = 1.6,
) {
  const position = [],
    uv = [],
    index = [];
  let along = 0;
  path.pts.forEach((p, i) => {
    if (i) along += flat(p, path.pts[i - 1]);
    for (const [w, y] of [a, b]) {
      const q = p.clone().addScaledVector(path.side[i], w);
      position.push(q.x, y(i), q.z);
      uv.push(along / metresPerTile, w / metresPerTile);
    }
    if (i && keep(i - 1) && keep(i)) {
      const k = i * 2;
      index.push(k - 2, k, k - 1, k - 1, k, k + 1);
    }
  });
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(position, 3));
  g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

function digits() {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 256;
  const c = canvas.getContext("2d")!;
  c.fillStyle = "#e89a2c";
  c.font = "bold 92px Arial";
  c.textAlign = "center";
  // Road numerals are stretched so they read correctly from the driver's seat.
  c.setTransform(1, 0, 0, 3.4, 64, 236);
  c.fillText("40", 0, 0);
  const t = new T.CanvasTexture(canvas);
  t.colorSpace = T.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function lampGeometry() {
  const arm = new T.CatmullRomCurve3([
    new T.Vector3(0, 6.6, 0),
    new T.Vector3(0.15, 7.6, 0),
    new T.Vector3(0.75, 8.15, 0),
    new T.Vector3(1.7, 8.25, 0),
  ]);
  return mergeGeometries([
    new T.CylinderGeometry(0.08, 0.13, 6.6, 8).translate(0, 3.3, 0),
    new T.TubeGeometry(arm, 10, 0.06, 6),
    new T.BoxGeometry(0.62, 0.14, 0.3).translate(1.95, 8.22, 0),
  ]);
}

export function furnish(
  group: T.Group,
  path: Path,
  {
    s,
    at,
    others,
    junctions,
    inLake,
  }: {
    s: number[];
    at: number[];
    others: Path[];
    junctions: T.Vector3[];
    inLake: (x: number, z: number) => boolean;
  },
) {
  const { pts, side } = path;
  const lambert = (color: number, extra = {}) =>
    new T.MeshLambertMaterial({ color, side: T.DoubleSide, ...extra });
  const piers = [1, 2, 3, 4].map((k) => at[0] + ((at[1] - at[0]) * k) / 5);
  const supports = [at[0], ...piers, at[1]];
  const clear = (i: number) => !junctions.some((j) => flat(j, pts[i]) < 16);
  const raised = (i: number) => clear(i) && pts[i].y > 0.4;
  const wet = (i: number) => inLake(pts[i].x, pts[i].z);
  const top = (dy: number) => (i: number) => pts[i].y + dy;
  const soffit = (i: number) => {
    const depth = wet(i) ? girderDepth(s[i], supports) : pts[i].y + 0.3;
    return pts[i].y - Math.min(depth, pts[i].y + 0.3);
  };
  const add = (geometry: T.BufferGeometry, material: T.Material) =>
    group.add(new T.Mesh(geometry, material));

  // Sidewalks, kerbs and the deck edge.
  const paving = lambert(0xffffff, { map: pavers() }),
    stone = lambert(0xb9b7ae),
    steel = lambert(0xdde5ee);
  for (const sign of [-1, 1]) {
    const w = (v: number) => v * sign;
    add(ribbon(path, clear, [w(KERB), top(0.16)], [w(5.7), top(0.16)]), paving);
    add(ribbon(path, clear, [w(KERB), top(0)], [w(KERB), top(0.16)]), stone);
    add(ribbon(path, raised, [w(5.7), top(0.16)], [w(5.7), top(-0.45)]), stone);
    // Girder web, set back under the slab: abutment walls where on land.
    add(ribbon(path, raised, [w(5.1), top(-0.45)], [w(5.1), soffit]), steel);
    add(
      ribbon(path, raised, [w(5.7), top(-0.45)], [w(5.1), top(-0.45)]),
      stone,
    );
  }
  add(
    ribbon(path, (i) => raised(i) && wet(i), [-5.1, soffit], [5.1, soffit]),
    steel,
  );

  const lists = {
    paint: [] as T.Matrix4[],
    orange: [] as T.Matrix4[],
    rail: [] as T.Matrix4[],
    post: [] as T.Matrix4[],
    band: [] as T.Matrix4[],
    pier: [] as T.Matrix4[],
    web: [] as T.Matrix4[],
  };
  function beam(
    a: T.Vector3,
    b: T.Vector3,
    y: number,
    w: number,
    h: number,
    list: T.Matrix4[],
  ) {
    const dir = b.clone().sub(a),
      length = dir.length();
    const q = new T.Quaternion().setFromUnitVectors(forward, dir.normalize());
    const mid = a.clone().lerp(b, 0.5);
    mid.y += y;
    list.push(
      new T.Matrix4().compose(mid, q, new T.Vector3(w, h, length + 0.02)),
    );
    return { p: mid, q, length };
  }
  const block = (
    list: T.Matrix4[],
    p: T.Vector3,
    i: number,
    w: number,
    h: number,
    d: number,
  ) =>
    list.push(
      new T.Matrix4().compose(
        p,
        new T.Quaternion().setFromAxisAngle(
          up,
          Math.atan2(-side[i].z, side[i].x),
        ),
        new T.Vector3(w, h, d),
      ),
    );
  const offset = (i: number, w: number) =>
    pts[i].clone().addScaledVector(side[i], w);
  const barriers = [];

  for (let i = 0; i < pts.length - 1; i++) {
    if (!clear(i) || !clear(i + 1)) continue;
    const a = pts[i],
      b = pts[i + 1];
    for (const w of [-3.25, 3.25])
      beam(offset(i, w), offset(i + 1, w), 0.022, 0.15, 0.01, lists.paint);
    // Solid orange centre line with flexible posts, outside the hatched ends.
    const hatched = junctions.some((j) => flat(j, a) <= HATCH[1] + 1);
    if (!hatched) {
      beam(a, b, 0.024, 0.3, 0.01, lists.orange);
      if (i % 3 === 0) {
        block(lists.post, a.clone().setY(a.y + 0.38), i, 0.1, 0.75, 0.1);
        for (const y of [0.6, 0.7])
          block(lists.band, a.clone().setY(a.y + y), i, 0.11, 0.045, 0.11);
      }
    }
    // Kerb collision: taller than the visible kerb so the car cannot mount it.
    for (const w of [-KERB, KERB]) {
      const p = offset(i, w),
        q = offset(i + 1, w);
      if (p.y > 1) barriers.push(beam(p, q, 0.45, 0.001, 0.001, []));
    }
    // Girder stiffeners every third segment.
    if (i % 3 === 0 && raised(i) && wet(i))
      for (const w of [-5.13, 5.13]) {
        const low = soffit(i);
        block(
          lists.web,
          offset(i, w).setY((a.y - 0.45 + low) / 2),
          i,
          0.05,
          a.y - 0.45 - low,
          0.14,
        );
      }
  }

  // White railings on the outer edges only.
  const balusters = lambert(0xf1f3f4, {
    map: pixels(16, 4, (x) => [255, 255, 255, x < 4 ? 255 : 0]),
    alphaTest: 0.35,
  });
  const open = new Map<number, Set<number>>();
  for (const sign of [-1, 1]) {
    const kept = new Set<number>();
    for (const [a, b] of railSegments(path, sign * RAIL, others, junctions)) {
      barriers.push(beam(a, b, 0.8, 0.1, 0.1, []));
      beam(a, b, 1.14, 0.12, 0.11, lists.rail);
      beam(a, b, 0.86, 0.07, 0.07, lists.rail);
      beam(a, b, 0.3, 0.07, 0.07, lists.rail);
      beam(
        a,
        a.clone().add(forward.clone().multiplyScalar(0.14)),
        0.62,
        0.13,
        0.98,
        lists.rail,
      );
      let best = 0;
      pts.forEach((_, i) => {
        if (
          flat(offset(i, sign * RAIL), a) < flat(offset(best, sign * RAIL), a)
        )
          best = i;
      });
      kept.add(best);
      kept.add(best + 1);
    }
    open.set(sign, kept);
    add(
      ribbon(
        path,
        (i) => kept.has(i),
        [sign * RAIL, top(0.3)],
        [sign * RAIL, top(0.86)],
        0.22,
      ),
      balusters,
    );
  }

  // Four concrete piers with a wider cap and footing.
  for (const d of piers) {
    const i = s.findIndex((v) => v >= d);
    const bottom = pts[i].y - girderDepth(d, supports);
    const centre = (y: number) => new T.Vector3(pts[i].x, y, pts[i].z);
    block(lists.pier, centre(bottom - 0.3), i, 11, 0.6, 4.6);
    block(
      lists.pier,
      centre((bottom + WATER_Y) / 2 - 1),
      i,
      9.6,
      bottom - WATER_Y + 1.4,
      3.6,
    );
    block(lists.pier, centre(WATER_Y + 0.2), i, 11.4, 0.9, 5.2);
  }

  const colors = {
    paint: 0xf4f4ee,
    orange: 0xe89a2c,
    rail: 0xf1f3f4,
    post: 0x2b2f33,
    band: 0xf4f4f4,
    pier: 0xc3bfb4,
    web: 0xcfd9e4,
  };
  for (const [name, list] of Object.entries(lists)) {
    const mesh = new T.InstancedMesh(
      new T.BoxGeometry(),
      new T.MeshLambertMaterial({ color: colors[name] }),
      list.length,
    );
    list.forEach((m, i) => mesh.setMatrixAt(i, m));
    group.add(mesh);
  }

  // Curved-arm street lamps, alternating sides about every 36 m.
  const lamps: T.Matrix4[] = [];
  for (let i = 8, sign = 1; i < pts.length - 8; i += 12, sign = -sign) {
    if (!clear(i)) continue;
    // The arm reaches from the outer edge towards the road.
    const inward = side[i].clone().multiplyScalar(-sign);
    lamps.push(
      new T.Matrix4().compose(
        offset(i, sign * (RAIL - 0.35)),
        new T.Quaternion().setFromAxisAngle(
          up,
          Math.atan2(-inward.z, inward.x),
        ),
        new T.Vector3(1, 1, 1),
      ),
    );
  }
  const poles = new T.InstancedMesh(
    lampGeometry(),
    new T.MeshLambertMaterial({ color: 0xd5d9dc }),
    lamps.length,
  );
  lamps.forEach((m, i) => poles.setMatrixAt(i, m));
  group.add(poles);

  // Painted speed limit in both directions.
  const numeral = new T.MeshBasicMaterial({
    map: digits(),
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  for (const share of [0.28, 0.68])
    for (const dir of [1, -1]) {
      const i = Math.round(pts.length * (dir > 0 ? share : 1 - share));
      const travel = pts[i + dir].clone().sub(pts[i]);
      const mark = new T.Mesh(
        new T.PlaneGeometry(2.1, 5).rotateX(-Math.PI / 2),
        numeral,
      );
      mark.position.copy(offset(i, 1.62 * dir));
      mark.position.y += 0.035;
      mark.rotation.order = "YXZ";
      mark.rotation.y = Math.atan2(-travel.x, -travel.z);
      mark.rotation.x = Math.atan2(travel.y, Math.hypot(travel.x, travel.z));
      group.add(mark);
    }
  return barriers;
}
