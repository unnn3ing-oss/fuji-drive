// The junction at the south end of the bridge (河口湖大橋南): paint inside it,
// guard fences and stone walls, signal poles, signs and the buildings at its
// corners. Buildings follow OpenStreetMap footprints; the rest is placed after
// street photos (2024-10) and is an estimate. The signals do not run a cycle.
import * as T from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { builder, canvas, nameplate } from "./furniture";
import { inPolygon } from "./network";
import { laneArrow, roadSign, type Face } from "./markings";
import * as R from "./paintrecord";
import { fromSouth, SOUTH, SOUTH_AXES, type Point } from "./rules";

type Roof = { wall: number; roof: number; eaves: number; rise: number };

// Footprints (OpenStreetMap), with walls and roofs as the photos show them.
const BUILDINGS: [Point[], Roof][] = [
  // Red-roofed restaurant on the north-west corner.
  [
    [
      [999, 1272],
      [1037, 1275],
      [1036, 1288],
      [998, 1285],
    ],
    { wall: 0xe9dfc4, roof: 0x8d2f2b, eaves: 5, rise: 3.4 },
  ],
  // Thatched house on the east corner.
  [
    [
      [1083, 1306],
      [1090, 1297],
      [1078, 1287],
      [1070, 1295],
    ],
    { wall: 0x6e5440, roof: 0x6f6250, eaves: 2.8, rise: 5 },
  ],
  [
    [
      [1036, 1331],
      [1056, 1325],
      [1060, 1335],
      [1039, 1343],
    ],
    { wall: 0xcdbfa8, roof: 0x6b463d, eaves: 4.5, rise: 2.2 },
  ],
  [
    [
      [1039, 1358],
      [1062, 1342],
      [1068, 1351],
      [1045, 1367],
    ],
    { wall: 0xd7dbd8, roof: 0x5f9c98, eaves: 4, rise: 1.6 },
  ],
  [
    [
      [978, 1311],
      [1008, 1311],
      [1008, 1334],
      [978, 1334],
    ],
    { wall: 0xd9d9d4, roof: 0x9a9d9e, eaves: 6, rise: 0.8 },
  ],
  [
    [
      [1019, 1242],
      [1043, 1242],
      [1043, 1262],
      [1019, 1262],
    ],
    { wall: 0xd8d0bd, roof: 0x45474b, eaves: 5, rise: 2.4 },
  ],
  [
    [
      [1106, 1244],
      [1124, 1244],
      [1127, 1275],
      [1105, 1275],
    ],
    { wall: 0xe4d6bd, roof: 0xb9683f, eaves: 4.5, rise: 3 },
  ],
];

/** Where trees, poles and scattered houses give way to what stands here. */
export function southCovered(x: number, z: number) {
  return BUILDINGS.some(([o]) => {
    const cx = o.reduce((s, p) => s + p[0], 0) / o.length,
      cz = o.reduce((s, p) => s + p[1], 0) / o.length;
    const r = Math.max(...o.map((p) => Math.hypot(p[0] - cx, p[1] - cz)));
    return Math.hypot(x - cx, z - cz) < r + 4;
  });
}

export function southJunction(
  scene: T.Scene,
  node: { x: number; z: number },
  ground: (p: T.Vector3) => number,
  paved: (x: number, z: number, margin: number) => boolean,
) {
  const kit = builder(scene, ground);
  const { props, add, flat, height, spot, box, beam, block } = kit;
  const at = ([t, w]: Point, y = 0) => spot(...fromSouth(node, [t, w]), y);
  const [ax, az] = SOUTH_AXES.along,
    [cx, cz] = SOUTH_AXES.across;
  const along = new T.Vector3(ax, 0, az),
    across = new T.Vector3(cx, 0, cz);
  // Paint inside the junction.
  const white = new T.MeshBasicMaterial({
    color: 0xf1f0e8,
    side: T.DoubleSide,
  });
  /** Whether an edit takes the place of this line. `at` as below. */
  const claim = (
    points: Point[],
    width: number,
    color = 0xf1f0e8,
    follow = false,
  ) => {
    if (!R.watching()) return false;
    const map = points.map((p) => fromSouth(node, p));
    const up = (x: number, z: number) => height(x, z) + 0.022;
    return R.claim(
      "south/line",
      R.trailOf(map, up),
      { width, color },
      height,
      follow,
    );
  };
  const line = (a: Point, b: Point, width: number) => {
    const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2);
    const part = (k: number): Point => [
      a[0] + ((b[0] - a[0]) * k) / steps,
      a[1] + ((b[1] - a[1]) * k) / steps,
    ];
    for (let k = 0; k < steps; k++)
      beam(at(part(k)), at(part(k + 1)), 0.022, 0.006, width, white);
  };
  // Paint traced from the road scan (SOUTH in rules.ts).
  // Part of it is painted by junction.ts too: that goes the same way.
  const edge = (points: Point[], width = 0.15) => {
    if (claim(points, width, 0xf1f0e8, true)) return;
    points.slice(1).forEach((p, i) => line(points[i], p, width));
  };
  const closed = (points: Point[]) => edge([...points, points[0]], 0.18);
  // Curved chains are drawn as short straight pieces.
  const [nw, corner, se, ...islands] = SOUTH.hatches;
  edge(nw.outline.slice(0, nw.inner), 0.18);
  edge(se.outline.slice(0, se.inner), 0.18);
  for (const h of [corner, ...islands]) closed(h.outline);
  // The lanes' own edges run into the zones from the bridge's lines.
  edge([[-72, -0.25], nw.outline[0]]);
  edge([[-72, 6.25], se.outline[0]]);
  const amber = new T.MeshBasicMaterial({ color: 0xe89a2c });
  const centre = SOUTH.curve(SOUTH.centre);
  if (!claim(centre, 0.3, 0xe89a2c))
    for (let i = 1; i < centre.length; i++) {
      const [a, b] = [centre[i - 1], centre[i]];
      beam(at(a), at(b), 0.045, 0.006, 0.3, amber);
    }
  // Left-turn lane: solid near the stop line, broken farther up. No line parts
  // the straight-on and right-turn traffic.
  const turnLane: [Point, Point] = [
    [-46, SOUTH.left],
    [SOUTH.stopLine, SOUTH.left],
  ];
  if (!claim(turnLane, 0.15)) line(...turnLane, 0.15);
  const dashes: [Point, Point][] = [];
  for (let t = -66; t < -48; t += 10)
    dashes.push([
      [t, 6.3],
      [t + 6, 6.3],
    ]);
  const gone = R.claimPieces(
    "south/dash",
    dashes.map((d) => ({
      points: d.map((p) => fromSouth(node, p)),
      width: 0.15,
      color: 0xf1f0e8,
    })),
    (x, z) => height(x, z) + 0.022,
  );
  dashes.forEach((d, i) => {
    if (!gone[i]) line(...d, 0.15);
  });
  const yaw = new T.Quaternion().setFromAxisAngle(
    new T.Vector3(0, 1, 0),
    Math.atan2(-along.x, -along.z),
  );
  // Each arrow's tail.
  for (const [t, w, ways] of [
    [-24, 7.6, "L"],
    [-24, 4.3, "S"],
    [-24, 2.4, "R"],
    [-35, 4.3, "S"],
    [-35, 2.5, "R"],
    [-46.5, 7.8, "L"],
    [-46.5, 4.5, "SR"],
  ] as [number, number, string][]) {
    const g = laneArrow(at([t, w]), along, ways).geometry.applyMatrix4(
      new T.Matrix4().compose(at([t, w], 0.035), yaw, new T.Vector3(1, 1, 1)),
    );
    R.mesh(
      "south/arrow",
      g.getAttribute("position").array,
      g.index?.array ?? null,
      0xf1f0e8,
    );
    add(g, white);
  }
  // Flexible posts along both of the long hatched zones: paint and posts only,
  // nothing to hit.
  const posts: T.BufferGeometry[] = [],
    bands: T.BufferGeometry[] = [];
  for (const row of SOUTH.posts)
    row.slice(1).forEach((b, i) => {
      const a = row[i];
      const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 3.5);
      for (let k = 0; k < n; k++) {
        const f = k / n;
        const p = at([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
        const block = (list: T.BufferGeometry[], w: number, h: number, y) =>
          list.push(new T.BoxGeometry(w, h, w).translate(p.x, p.y + y, p.z));
        block(posts, 0.1, 0.75, 0.38);
        for (const y of [0.6, 0.7]) block(bands, 0.11, 0.045, y);
      }
    });
  for (const [list, color] of [
    [posts, 0x2b2f33],
    [bands, 0xf4f4f4],
  ] as [T.BufferGeometry[], number][]) {
    const mesh = new T.Mesh(mergeGeometries(list), flat(color));
    mesh.name = "flex-posts";
    props.add(mesh);
  }
  // Zebra over the side road at the south-east corner (road scan): bars
  // slant across it from the junction's edge to the far kerb.
  for (let t = 10; t <= 18.5; t += 1.15) {
    R.bar(
      "south/zebra",
      [fromSouth(node, [t, 15.3]), fromSouth(node, [t - 1.7, 12.1])],
      0.5,
      0xf1f0e8,
    );
    beam(
      at([t, 15.3], 0.02),
      at([t - 1.7, 12.1], 0.02),
      0.024,
      0.006,
      0.5,
      white,
    );
  }
  // Dark guard fences along both kerbs.
  const dark = flat(0x3a2f2b);
  const fence = (path: Point[]) => {
    for (let i = 1; i < path.length; i++) {
      const [a, b] = [path[i - 1], path[i]];
      const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2);
      for (let k = 0; k < steps; k++) {
        const [p, q] = [k, k + 1].map((j) =>
          at([
            a[0] + ((b[0] - a[0]) * j) / steps,
            a[1] + ((b[1] - a[1]) * j) / steps,
          ]),
        );
        if ([p, q, p.clone().lerp(q, 0.5)].some((v) => paved(v.x, v.z, 0.3)))
          continue;
        for (const y of [0.42, 0.66, 0.9]) beam(p, q, y, 0.06, 0.05, dark);
        beam(
          p,
          p.clone().addScaledVector(q.clone().sub(p), 0.06),
          0,
          1,
          0.1,
          dark,
        );
        block(p, q);
      }
    }
  };
  const out = (side: number): Point[] => {
    const edge =
      side < 0
        ? SOUTH.pad.slice(1, SOUTH.northWest)
        : SOUTH.pad.slice(SOUTH.northWest, -1).reverse();
    return edge.map(([t, w]) => [t, w + side * 0.8]);
  };
  for (const side of [-1, 1]) fence([...out(side), [46, side * 4.8]]);

  // Low stone walls behind the walks, from the bridge end to the corners.
  const stone = new T.MeshLambertMaterial({ map: masonry() });
  const wall = (path: Point[]) => {
    for (let i = 1; i < path.length; i++) {
      const [a, b] = [path[i - 1], path[i]];
      const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 3);
      for (let k = 0; k < steps; k++) {
        const [p, q] = [k, k + 1].map((j) =>
          at([
            a[0] + ((b[0] - a[0]) * j) / steps,
            a[1] + ((b[1] - a[1]) * j) / steps,
          ]),
        );
        if ([p, q].some((v) => paved(v.x, v.z, 1.2))) continue;
        const g = beam(p, q, -0.3, 1.3, 0.45, stone);
        // Courses run on from block to block.
        const pos = g.attributes.position,
          uv = g.attributes.uv;
        for (let v = 0; v < pos.count; v++)
          uv.setXY(
            v,
            (pos.getX(v) * ax + pos.getZ(v) * az) / 2,
            pos.getY(v) / 2,
          );
        block(p, q);
      }
    }
  };
  wall([
    [-108, -9.5],
    [-72, -8],
    [-55, -10.5],
    [-36, -13],
    [-22, -13.5],
  ]);
  wall([
    [-108, 9.5],
    [-80, 10],
    [-64, 11],
    [-55, 13],
    [-46, 15],
    [-36, 15.4],
    [-20, 16],
  ]);

  // Brown signal poles with their mountain-shaped crest and the name plate.
  const brown = flat(0x5a3a2a),
    black = flat(0x17191a),
    snow = flat(0xf4f4f0);
  // The lamps change with the cars' own cycle: the bridge's direction, then the
  // ring's (estimate: the real phases were not looked up).
  const lamps = [false, true].flatMap((onBridge) =>
    (
      [
        ["green", 0x35e0a8],
        ["amber", 0xffc020],
        ["red", 0xff3b30],
      ] as const
    ).map(([phase, color]) => {
      const material = new T.MeshBasicMaterial({ color });
      material.userData.glow = true;
      return { lamp: { material }, phase, onBridge, color };
    }),
  );
  const plate = nameplate("河口湖大橋南", "Kawaguchikoohashi Bridge S");
  const signal = (
    corner: Point,
    reach: T.Vector3,
    facing: T.Vector3,
    onBridge: boolean,
    named: boolean,
  ) => {
    const base = at(corner),
      up = (y: number, far = 0) =>
        base
          .clone()
          .addScaledVector(reach, far)
          .setY(base.y + y);
    const yaw = Math.atan2(facing.x, facing.z);
    box(up(3.3), 0.26, 6.6, 0.26, yaw, brown);
    beam(up(0, 0), up(0, 6), 5.6, 0.16, 0.16, brown);
    const head = up(5.25, 6);
    box(head, 1.25, 0.42, 0.22, yaw, black);
    const right = new T.Vector3(facing.z, 0, -facing.x);
    const lit = lamps.filter((l) => l.onBridge === onBridge);
    for (const [i, { lamp }] of lit.entries()) {
      // Green on the driver's left, red on the right.
      const k = -0.4 + i * 0.4,
        m = lamp.material;
      const p = head
        .clone()
        .addScaledVector(right, k)
        .addScaledVector(facing, 0.13);
      add(
        new T.CircleGeometry(0.15, 12).rotateY(yaw).translate(p.x, p.y, p.z),
        m,
      );
    }
    for (const [size, m, lift] of [
      [0.75, brown, 0],
      [0.27, snow, 0.34],
    ] as [number, T.Material, number][]) {
      const crest = new T.Shape(
        [
          [-size, 0],
          [size, 0],
          [size * 0.3, size * 0.7],
          [-size * 0.3, size * 0.7],
        ].map(([x, y]) => new T.Vector2(x, y)),
      );
      const p = up(5.75 + lift, 2.6).addScaledVector(facing, lift ? 0.02 : 0);
      add(new T.ShapeGeometry(crest).rotateY(yaw).translate(p.x, p.y, p.z), m);
    }
    if (named) {
      const p = up(5, 1.4).addScaledVector(facing, 0.12);
      add(
        new T.PlaneGeometry(2, 0.6).rotateY(yaw).translate(p.x, p.y, p.z),
        plate,
      );
    }
    block(up(0, -0.2), up(0, 0.2));
  };
  const back = along.clone().negate(),
    left = across.clone().negate();
  signal([-19, 13], left, back, false, true);
  signal([28, -7], across, along, false, true);
  signal([22, 13.5], back, across, true, false);

  // Regulation signs on the approach, as in the photos.
  for (const [place, travel, faces] of [
    [[-58, -8.4], back, ["noUTurn", "noStopping"]],
    [[-95, -7.2], back, ["40", "noOvertaking"]],
    [[-60, 11], along, ["noUTurn", "noStopping"]],
  ] as [Point, T.Vector3, Face[]][])
    faces.forEach((face, i) => {
      const p = at([place[0] + i * 0.1, place[1]], i * 0.85);
      props.add(roadSign(face, p, travel));
    });

  // The buildings on the corners.
  const glass = flat(0x394b57),
    trim = flat(0xf1ede2),
    houses: T.Material[] = [];
  for (const [outline, look] of BUILDINGS) {
    const [a, b, , d] = outline.map(([x, z]) => new T.Vector3(x, 0, z));
    const u = b.clone().sub(a),
      v = d.clone().sub(a);
    const centre = a.clone().addScaledVector(u, 0.5).addScaledVector(v, 0.5);
    const long = u.length(),
      wide = v.length(),
      yaw = Math.atan2(-u.z, u.x);
    const floor = Math.min(...outline.map(([x, z]) => height(x, z)));
    const local = (x: number, y: number, z: number) =>
      new T.Vector3(x, y, z)
        .applyAxisAngle(new T.Vector3(0, 1, 0), yaw)
        .add(centre.clone().setY(floor));
    const paint = flat(look.wall),
      tiles = flat(look.roof);
    houses.push(paint, tiles);
    box(
      local(0, look.eaves / 2 - 0.3, 0),
      long,
      look.eaves + 0.6,
      wide,
      yaw,
      paint,
    );
    for (let y = 1.6; y < look.eaves - 0.8; y += 2.5)
      for (let x = -long / 2 + 2; x < long / 2 - 1; x += 3.4)
        for (const s of [-1, 1]) {
          box(local(x, y, (s * wide) / 2), 1.7, 1.2, 0.06, yaw, trim);
          box(local(x, y, s * (wide / 2 + 0.03)), 1.5, 1, 0.04, yaw, glass);
        }
    // A gable roof along the longer side of the footprint, with eaves.
    const x = long / 2 + 0.7,
      z = wide / 2 + 0.9,
      top = look.eaves + look.rise;
    const corner = [
      local(-x, look.eaves, -z),
      local(x, look.eaves, -z),
      local(x, look.eaves, z),
      local(-x, look.eaves, z),
      local(-x, top, 0),
      local(x, top, 0),
    ];
    const surface = (order: number[], m: T.Material) => {
      const g = new T.BufferGeometry().setFromPoints(
        order.map((i) => corner[i]),
      );
      g.computeVertexNormals();
      g.setAttribute(
        "uv",
        new T.Float32BufferAttribute(new Float32Array(order.length * 2), 2),
      );
      add(g, m);
    };
    surface([0, 4, 5, 0, 5, 1, 2, 5, 4, 2, 4, 3], tiles);
    surface([0, 3, 4, 1, 5, 2], paint);
    outline.forEach((p, i) => {
      const q = outline[(i + 1) % outline.length];
      block(spot(p[0], p[1]), spot(q[0], q[1]));
    });
  }

  return {
    furniture: kit.finish([], [glass, trim, ...houses]),
    lamps,
    barriers: kit.barriers,
    inBuilding: (x: number, z: number) =>
      BUILDINGS.some(([o]) => inPolygon(x, z, o)),
  };
}

/** The diamond-laid stone facing of the walls, 2 m to a tile. */
function masonry() {
  const t = canvas(128, 128, (c) => {
    c.fillStyle = "#8d8d85";
    c.fillRect(0, 0, 128, 128);
    c.strokeStyle = "#55564f";
    c.lineWidth = 3;
    for (let k = -128; k <= 256; k += 32)
      for (const s of [1, -1]) {
        c.beginPath();
        c.moveTo(k, 0);
        c.lineTo(k + s * 128, 128);
        c.stroke();
      }
  });
  t.wrapS = t.wrapT = T.RepeatWrapping;
  return t;
}
