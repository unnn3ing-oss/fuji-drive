import { cutLand, locateRamp } from "./rampway";
// The 追坂 tunnel on Route 137, from the Kawaguchiko end by the museum of art
// to a short stretch past its far end, after road-data/oisaka.json (measured
// by tools/oisaka.py). Distances s run along the bore, offsets w to the left of
// travel away from the museum (north-west), heights y over the road.
// Geometry only, so Node can test it; the name plates need a browser.
// tools/elevation.py needs no entry: these heights come from the scan.
import * as T from "three/webgpu";
import DATA from "./road-data/oisaka.json" with { type: "json" };
import { roadPaint, WHITE, YELLOW } from "./roadpaint";

export const OISAKA = DATA;
const [START, END] = DATA.bore,
  FAR = DATA.far,
  R = DATA.radius,
  CENTRE = DATA.centre,
  [OX, OZ] = DATA.origin,
  [DX, DZ] = DATA.direction;

/** Cross-section read off the scan: the carriageway and the walks. */
export const CROSS = {
  inside: { right: -4.4, left: 3.14, walk: 5.5, kerb: -5.53 },
  outside: { right: -5.5, left: 3.4, walk: 6.4 },
  walkY: 0.26,
  kerbY: 0.23,
};
/** Paint lines: offsets measured in the scan, colour from the owner's photos. */
export const PAINT = [
  { w: -3.85, color: WHITE },
  { w: -0.65, color: YELLOW },
  { w: 2.53, color: WHITE },
];
/** Portal face: half width, where its chamfer starts, top and half top. */
const FACE = { half: 8, shoulder: 4.8, top: 9, roof: 4.3 };
const NOISE = { w: -6.1, tall: 3.1 },
  FENCE = { w: 6.5, tall: 1.25 };

export const road = (s: number) =>
  DATA.road.y0 + ((DATA.road.y100 - DATA.road.y0) * s) / 100;
export const place = (s: number, w: number, y = 0) =>
  new T.Vector3(OX + DX * s + DZ * w, road(s) + y, OZ + DZ * s - DX * w);
export function local(x: number, z: number) {
  const u = x - OX,
    v = z - OZ;
  return { s: u * DX + v * DZ, w: u * DZ - v * DX };
}

/** What the car or a walker stands on along the tunnel, undefined off it. */
export function top(x: number, z: number) {
  const { s, w } = local(x, z);
  if (s < START || s > FAR) return undefined;
  const c = s <= END ? CROSS.inside : CROSS.outside;
  if (w > c.walk || w < (s <= END ? CROSS.inside.kerb : CROSS.outside.right))
    return undefined;
  if (w > c.left) return road(s) + CROSS.walkY;
  if (s <= END && w < c.right) return road(s) + CROSS.kerbY;
  return road(s);
}

/** The road's height between the tunnel's walls and fences, else undefined. */
export function on(x: number, z: number) {
  const { s, w } = local(x, z);
  if (s < START - 1 || s > FAR + 1) return undefined;
  const [right, left] =
    s <= END ? [CROSS.inside.kerb, CROSS.inside.walk] : [NOISE.w, FENCE.w];
  return w >= right && w <= left ? road(s) : undefined;
}

// Just inside a portal too: a square of land reaching from there must not
// slope up across the opening. What lies wholly in the bore is not drawn.
const MOUTH = 5;
/**
 * Metres to where the land must keep low: the road past the far end and the
 * two mouths. 0 on it.
 */
export function outside(x: number, z: number) {
  const { s, w } = local(x, z);
  const beside = Math.max(0, NOISE.w - w, w - FENCE.w);
  const off = (a: number, b: number) => Math.max(0, a - s, s - b);
  return Math.min(
    Math.hypot(off(END - MOUTH, FAR + 8), beside),
    Math.hypot(off(START, START + MOUTH), beside * 24),
  );
}
/** The heights the ground may take there. */
export function range(x: number, z: number): [number, number] | undefined {
  const { s } = local(x, z);
  if (s < START || (s > START + MOUTH && s < END - MOUTH) || s > FAR + 8)
    return undefined;
  const d = outside(x, z);
  if (d >= (s < START + MOUTH + 1 ? 0.5 : 12)) return undefined;
  const h = road(s) - 0.3;
  // Level for a ground square beyond the road, then banked.
  return [h - 0.3 - d * 0.6, h + Math.max(0, d - 3) * 1.2];
}

/** The bore's centre line, for the ground to leave open. */
export const boreLine = () =>
  Array.from({ length: 24 }, (_, i) => place((END * i) / 23, 0));
/** Where no tree or house may stand. */
export const corridor = () =>
  [
    [START - 1, -9],
    [FAR + 3, -9],
    [FAR + 3, 9],
    [START - 1, 9],
  ].map(([s, w]) => {
    const p = place(s, w);
    return [p.x, p.z];
  });

type Vertex = [T.Vector3, number[]?];
/** A surface through rows of equal length, with a colour at every corner. */
function sheet(rows: Vertex[][], tile = 14.47) {
  const position: number[] = [],
    uv: number[] = [],
    color: number[] = [],
    index: number[] = [];
  const m = rows[0].length;
  rows.forEach((row) =>
    row.forEach(([p, c = [1, 1, 1]]) => {
      position.push(p.x, p.y, p.z);
      // The land's own tiling, so its grass runs on across these.
      uv.push(p.x / tile, (p.z + p.y) / tile);
      color.push(...c);
    }),
  );
  for (let i = 1; i < rows.length; i++)
    for (let k = 1; k < m; k++) {
      const a = (i - 1) * m + k - 1,
        b = i * m + k - 1;
      index.push(a, b, a + 1, a + 1, b, b + 1);
    }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(position, 3));
  g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  g.setAttribute("color", new T.Float32BufferAttribute(color, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}
const steps = (a: number, b: number, every: number) => {
  const n = Math.ceil((b - a) / every);
  return Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
};
/** A strip along the road between two offsets, or two heights at one. */
const strip = (
  a: number,
  b: number,
  w: [number, number],
  y: [number, number],
  every = 4,
) =>
  sheet(
    steps(a, b, every).map((s) => [
      [place(s, w[0], y[0])],
      [place(s, w[1], y[1])],
    ]),
  );

const lamps = [
  ...DATA.lamps.left.map(([s, angle]) => ({ s, angle })),
  ...DATA.lamps.right.map(([s, angle]) => ({ s, angle })),
];
/** On the circle of the bore, `deg` from the left springing over the crown. */
const onArc = (s: number, deg: number, radius: number) => {
  const a = (deg * Math.PI) / 180;
  return place(s, radius * Math.cos(a), CENTRE + radius * Math.sin(a));
};
/**
 * The lining's light, baked: the lamps are always lit, day and night, and take
 * nothing from the game's lamp budget.
 */
function lit(s: number, deg: number) {
  const p = onArc(s, deg, R);
  let sum = 0;
  for (const lamp of lamps)
    if (Math.abs(lamp.s - s) < 16)
      sum +=
        1 / (1 + onArc(lamp.s, lamp.angle, R - 0.4).distanceToSquared(p) / 9);
  // Daylight reaches a few metres in at each end.
  const day = Math.max(0, 1 - Math.min(s - START, END - s) / 14);
  const v = 0.34 + 0.55 * Math.min(1.2, sum) + 0.45 * day;
  return [v, v * (0.93 + 0.07 * day), v * (0.84 + 0.16 * day)];
}

function lining() {
  const angles = steps(-8, 188, 7);
  const bore = sheet(
    steps(START, END, 1.3).map((s) =>
      angles.map((a): Vertex => [onArc(s, a, R), lit(s, a)]),
    ),
  );
  // Ring joints, about every 10.5 m as in the photo (spacing estimated).
  const joints = steps(START + 10.5, END - 6, 10.5).map((s) =>
    sheet(
      [s, s + 0.09].map((at) =>
        angles.map((a): Vertex => [onArc(at, a, R - 0.012)]),
      ),
    ),
  );
  const trays = [61, 119].map((deg) =>
    sheet(
      steps(START, END, 4).map((s) =>
        [-0.8, 0.8].map((d): Vertex => [onArc(s, deg + d, R - 0.07)]),
      ),
    ),
  );
  const fittings = lamps.map(({ s, angle }) =>
    sheet(
      [s - 0.35, s + 0.35].map((at) =>
        [-2.6, 2.6].map((d): Vertex => [onArc(at, angle + d, R - 0.22)]),
      ),
    ),
  );
  return { bore, joints, trays, fittings };
}

/** The floor of the bore in the same baked light as the lining. */
function aglow(g: T.BufferGeometry) {
  const p = g.getAttribute("position"),
    color = g.getAttribute("color");
  for (let i = 0; i < p.count; i++)
    color.setXYZ(
      i,
      ...(lit(local(p.getX(i), p.getZ(i)).s, -10) as [number, number, number]),
    );
  return g;
}

function floor() {
  const c = CROSS.inside,
    o = CROSS.outside;
  const { walkY, kerbY } = CROSS;
  return {
    // Concrete in the bore, asphalt again outside it.
    concrete: aglow(strip(START, END, [c.left, c.right], [0, 0], 2)),
    // Wound to face up: its material shows one side.
    asphalt: strip(END, FAR, [o.right, o.left], [0, 0], 2),
    walks: [
      aglow(strip(START, END, [c.walk, c.left], [walkY, walkY], 2)),
      aglow(strip(START, END, [c.right, c.kerb], [kerbY, kerbY], 2)),
      strip(END, FAR, [o.walk, o.left], [walkY, walkY], 2),
    ],
    faces: [
      aglow(strip(START, END, [c.left, c.left], [walkY, -0.05], 2)),
      aglow(strip(START, END, [c.right, c.right], [-0.05, kerbY], 2)),
      strip(END, FAR, [o.left, o.left], [walkY, -0.05], 2),
    ],
    verges: [
      strip(END, FAR + 3, [FENCE.w + 0.4, o.walk], [0.1, walkY - 0.02], 2),
      strip(END, FAR + 3, [o.right, NOISE.w - 0.4], [-0.01, -0.1], 2),
    ],
  };
}

/** `lit`: inside the tunnel, drawn by its lamps. */
function paint(from: number, to: number, lit = false) {
  const flat = roadPaint((x, z) => road(local(x, z).s), 0.02);
  flat.tag("oisaka/tunnel", lit ? "lit" : undefined);
  for (const { w, color } of PAINT) {
    const points = steps(from, to, 3).map((s): [number, number] => {
      const p = place(s, w);
      return [p.x, p.z];
    });
    flat.line(points, { width: 0.15, color });
  }
  return flat.geometry();
}

/** Height of the face's top over an offset. */
const faceTop = (w: number) => {
  const a = Math.abs(w);
  if (a <= FACE.roof) return FACE.top;
  return (
    FACE.top -
    ((a - FACE.roof) / (FACE.half - FACE.roof)) * (FACE.top - FACE.shoulder)
  );
};
/** A portal's stone face, standing at s and looking towards `out`. */
function face(s: number, out: number) {
  const points: number[][] = [
    [FACE.half, -1],
    [FACE.half, FACE.shoulder],
    [FACE.roof, FACE.top],
    [-FACE.roof, FACE.top],
    [-FACE.half, FACE.shoulder],
    [-FACE.half, -1],
  ];
  const half = R * Math.cos(Math.asin((-0.05 - CENTRE) / R));
  // Round the arch, from the right foot over the crown to the left.
  points.push([-half, -1]);
  for (const deg of steps(-6, 186, 8).reverse()) {
    const a = (deg * Math.PI) / 180;
    points.push([R * Math.cos(a), CENTRE + R * Math.sin(a)]);
  }
  points.push([half, -1]);
  const shape = new T.Shape(points.map(([x, y]) => new T.Vector2(x, y)));
  const g = new T.ShapeGeometry(shape),
    p = g.getAttribute("position"),
    uv = g.getAttribute("uv");
  for (let i = 0; i < p.count; i++) {
    const w = p.getX(i),
      y = p.getY(i);
    uv.setXY(i, w / 4, y / 4);
    const at = place(s + out * 0.05, w, y);
    p.setXYZ(i, at.x, at.y, at.z);
  }
  g.computeVertexNormals();
  // Its thickness, seen along the top and the chamfers.
  const rim = sheet(
    [s + out * 0.05, s - out * 0.7].map((at) =>
      points.slice(0, 6).map(([w, y]): Vertex => [place(at, w, y)]),
    ),
  );
  // Where the name is, raised off the stones.
  const plate = sheet(
    [8.1, 7.55].map((y) =>
      [1.5, -1.5].map((w): Vertex => [place(s + out * 0.1, -w * out, y)]),
    ),
  );
  const at = plate.getAttribute("uv");
  [
    [0, 1],
    [1, 1],
    [0, 0],
    [1, 0],
  ].forEach(([u, v], i) => at.setXY(i, u, v));
  return { stone: g, rim, plate };
}

/**
 * The hill over the bore, from the airborne survey, and the slopes that close
 * it round the two faces. `ground` is the land as drawn around it.
 */
function mound(ground: (p: T.Vector3) => number) {
  const { across, rows } = DATA.mound;
  const height = (s: number, w: number, measured: number) => {
    const p = place(s, w);
    // Its outer edges tuck under the ground drawn there.
    if (Math.abs(w) >= 26) return ground(p) - road(s) - 0.5;
    // Never into the bore or its portals.
    if (Math.abs(w) <= 8) return Math.max(measured, faceTop(w) - 0.3);
    return measured;
  };
  const profile = (rows as [number, number[]][]).map(
    ([s, row]) =>
      [s, row.map((y, k) => height(s, across[k], y))] as [number, number[]],
  );
  const hill = sheet(
    profile.map(([s, row]) =>
      row.map((y, k): Vertex => [place(s, across[k], y)]),
    ),
  );
  const ends = [profile[0], profile.at(-1)!].map(([s, row]) => {
    const at = (w: number) => {
      const k = Math.max(
        1,
        across.findIndex((a) => a >= w),
      );
      const t = (w - across[k - 1]) / (across[k] - across[k - 1]);
      return row[k - 1] + (row[k] - row[k - 1]) * t;
    };
    const offsets = [
      ...new Set([...across, -FACE.half, -FACE.roof, FACE.roof, FACE.half]),
    ].sort((a, b) => a - b);
    return [
      offsets.filter((w) => w <= -FACE.half),
      offsets.filter((w) => Math.abs(w) <= FACE.half),
      offsets.filter((w) => w >= FACE.half),
    ].map((list, part) =>
      sheet(
        [0, 1].map((edge) =>
          list.map((w): Vertex => {
            const low =
              part === 1 ? faceTop(w) - 0.05 : Math.min(-1, at(w)) - 0.5;
            return [place(s, w, edge ? Math.max(low, at(w)) : low)];
          }),
        ),
      ),
    );
  });
  // The western skirt of the Oisaka mountain crosses the approach.
  for (const g of [hill, ...ends.flat()]) {
    const v = g.getAttribute("position");
    for (let i = 0; i < v.count; i++) {
      const x = v.getX(i),
        z = v.getZ(i),
        q = locateRamp(x, z);
      // Long triangles at the skirt need more room than the terrain grid.
      // Keep the Oisaka portal itself above its carriageway.
      if (!q || (q.s > 104 && q.w > 6)) continue;
      v.setY(
        i,
        q.s < 104 && Math.abs(q.w) < 11.5
          ? Math.min(v.getY(i), q.y - 0.6)
          : cutLand(x, z, v.getY(i)),
      );
    }
    g.computeVertexNormals();
  }
  return { hill, ends: ends.flat() };
}

/** The painted noise wall and the fence past the far end. */
function sides() {
  const wall = [
    strip(END + 1, FAR + 3, [NOISE.w, NOISE.w], [-0.2, NOISE.tall]),
    strip(END + 1, FAR + 3, [NOISE.w - 0.2, NOISE.w], [NOISE.tall, NOISE.tall]),
  ];
  const seams: T.BufferGeometry[] = [],
    trunks: T.BufferGeometry[] = [],
    leaves: T.BufferGeometry[] = [];
  for (let s = END + 2, i = 0; s < FAR + 1; s += 2, i++) {
    const w = NOISE.w + 0.012;
    seams.push(strip(s, s + 0.05, [w, w], [0, NOISE.tall]));
    const mid = s + 1,
      tall = 2 + ((i * 7) % 3) * 0.25;
    trunks.push(strip(mid - 0.03, mid + 0.03, [w, w], [0.15, 0.8]));
    leaves.push(
      sheet(
        steps(0, 1, 0.125).map((t) => {
          const half =
              0.32 * Math.sin(Math.PI * Math.min(0.97, t * 0.9 + 0.08)),
            y = 0.6 + (tall - 0.6) * t;
          return [-half, half].map((d): Vertex => [
            place(mid + d, w + 0.004, y),
          ]);
        }),
      ),
    );
  }
  const fence = [0.55, 1.15].map((y) =>
    strip(END + 1, FAR, [FENCE.w, FENCE.w], [y, y + 0.08]),
  );
  for (let s = END + 1; s <= FAR; s += 2)
    fence.push(strip(s, s + 0.08, [FENCE.w, FENCE.w], [0, FENCE.tall]));
  return { wall, seams, trunks, leaves, fence };
}

/** Walls the car may not pass, and the stop at the end of what is built. */
function barriers() {
  const out: { p: T.Vector3; angle: number; length: number }[] = [];
  const run = (a: T.Vector3, b: T.Vector3) =>
    out.push({
      p: a
        .clone()
        .lerp(b, 0.5)
        .add(new T.Vector3(0, 0.45, 0)),
      angle: Math.atan2(b.x - a.x, b.z - a.z),
      length: a.distanceTo(b) + 0.05,
    });
  const along = (a: number, b: number, w: number) => {
    const at = steps(a, b, 4);
    at.slice(1).forEach((s, i) => run(place(at[i], w), place(s, w)));
  };
  along(START, END, CROSS.inside.walk - 0.05);
  along(START, END, CROSS.inside.kerb + 0.05);
  along(END, FAR, FENCE.w - 0.1);
  along(END, FAR, NOISE.w + 0.1);
  run(place(FAR, NOISE.w), place(FAR, FENCE.w));
  const bars = { red: [], white: [] } as Record<
    "red" | "white",
    T.BufferGeometry[]
  >;
  const n = 10,
    wide = (FENCE.w - NOISE.w) / n;
  for (let i = 0; i < n; i++)
    bars[i % 2 ? "white" : "red"].push(
      sheet(
        [0.65, 0.95].map((y) =>
          [0, 1].map((k): Vertex => [place(FAR, NOISE.w + wide * (i + k), y)]),
        ),
      ),
    );
  return { list: out, ...bars };
}

export function oisaka(ground: (p: T.Vector3) => number) {
  return {
    ...lining(),
    floor: floor(),
    // In the bore it is lit by the lamps, day and night.
    paint: [paint(START, END, true), paint(END, FAR)],
    // White by the museum, grey at the far end, as in the owner's photos.
    portals: [face(START, -1), face(END, 1)],
    mound: mound(ground),
    sides: sides(),
    barriers: barriers(),
  };
}
