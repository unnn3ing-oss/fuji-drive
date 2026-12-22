// The junction at the south end of the bridge (河口湖大橋南): paint inside it,
// guard fences and stone walls, signal poles, signs and the buildings at its
// corners. Buildings follow OpenStreetMap footprints; the rest is placed after
// street photos (2024-10) and is an estimate. The signals do not run a cycle.
import * as T from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { inPolygon } from "./network";
import { laneArrow, roadSign, type Face } from "./markings";
import { fromSouth, SOUTH, SOUTH_AXES, type Point } from "./rules";

type Barrier = { p: T.Vector3; angle: number; length: number };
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
  const barriers: Barrier[] = [];
  const parts = new Map<T.Material, T.BufferGeometry[]>();
  const add = (g: T.BufferGeometry, m: T.Material) => {
    if (!parts.has(m)) parts.set(m, []);
    parts.get(m)!.push(g.index ? g.toNonIndexed() : g);
  };
  const flat = (color: number) =>
    new T.MeshLambertMaterial({ color, side: T.DoubleSide });
  const height = (x: number, z: number) => ground(new T.Vector3(x, 0, z));
  const spot = (x: number, z: number, y = 0) =>
    new T.Vector3(x, height(x, z) + y, z);
  const at = ([t, w]: Point, y = 0) => spot(...fromSouth(node, [t, w]), y);
  const [ax, az] = SOUTH_AXES.along,
    [cx, cz] = SOUTH_AXES.across;
  const along = new T.Vector3(ax, 0, az),
    across = new T.Vector3(cx, 0, cz);
  /** A box between two places, `tall` high from `lift` above the ground. */
  const beam = (
    a: T.Vector3,
    b: T.Vector3,
    lift: number,
    tall: number,
    thick: number,
    m: T.Material,
  ) => {
    const way = b.clone().sub(a),
      flatLength = Math.hypot(way.x, way.z);
    const g = new T.BoxGeometry(thick, tall, way.length() + 0.02)
      .rotateX(-Math.atan2(way.y, flatLength))
      .rotateY(Math.atan2(way.x, way.z));
    const mid = a.clone().lerp(b, 0.5);
    add(g.translate(mid.x, mid.y + lift + tall / 2, mid.z), m);
    return g;
  };
  const block = (a: T.Vector3, b: T.Vector3) =>
    barriers.push({
      p: a
        .clone()
        .lerp(b, 0.5)
        .setY((a.y + b.y) / 2 + 0.45),
      angle: Math.atan2(b.x - a.x, b.z - a.z),
      length: a.distanceTo(b),
    });

  // Paint inside the junction.
  const white = new T.MeshBasicMaterial({
    color: 0xf1f0e8,
    side: T.DoubleSide,
  });
  const line = (a: Point, b: Point, width: number) => {
    const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2);
    const part = (k: number): Point => [
      a[0] + ((b[0] - a[0]) * k) / steps,
      a[1] + ((b[1] - a[1]) * k) / steps,
    ];
    for (let k = 0; k < steps; k++)
      beam(at(part(k)), at(part(k + 1)), 0.022, 0.006, width, white);
  };
  // Outlined diamonds on the centre line, striped inside.
  for (const [from, to, w, half] of [
    [-13, -3, 0.5, 1.3],
    [4, 15, -0.3, 1.4],
  ]) {
    const mid = (from + to) / 2;
    const corners: Point[] = [
      [from, w],
      [mid, w - half],
      [to, w],
      [mid, w + half],
    ];
    corners.forEach((c, i) => line(c, corners[(i + 1) % 4], 0.18));
    for (const f of [-0.45, 0, 0.45]) {
      const t = mid + (f * (to - from)) / 2,
        reach = half * (1 - Math.abs(f)) - 0.1;
      line([t - 0.5, w - reach], [t + 0.5, w + reach], 0.35);
    }
  }
  // The approach from the bridge: two lanes, with their arrows.
  line([-42, 3.9], [-17, 3.9], 0.15);
  for (const [w, ways] of [
    [2.2, "R"],
    [5.8, "LS"],
  ] as [number, string][])
    for (const t of [-34, -55]) {
      if (t < -45 && w > 3) continue;
      add(
        laneArrow(at([t, w]), along, ways).geometry.applyMatrix4(
          new T.Matrix4().compose(
            at([t, w], 0.035),
            new T.Quaternion().setFromAxisAngle(
              new T.Vector3(0, 1, 0),
              Math.atan2(-along.x, -along.z),
            ),
            new T.Vector3(1, 1, 1),
          ),
        ),
        white,
      );
    }
  // Zebra over the road towards the herb hall: bars along the road, side by
  // side across it.
  const [dx, dz] = [0.54, 0.84];
  for (let k = 0; k < 7; k++) {
    const w = k * 0.95 - 2.85,
      x = 1058.6 + dz * w,
      z = 1311 - dx * w;
    beam(
      spot(x - dx * 2, z - dz * 2),
      spot(x + dx * 2, z + dz * 2),
      0.024,
      0.006,
      0.48,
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
    [-72, 8],
    [-55, 9],
    [-40, 9.5],
    [-28, 13],
    [-20, 15],
  ]);

  // Brown signal poles with their mountain-shaped crest and the name plate.
  const brown = flat(0x5a3a2a),
    black = flat(0x17191a),
    snow = flat(0xf4f4f0);
  const green = new T.MeshBasicMaterial({ color: 0x35e0a8 }),
    red = new T.MeshBasicMaterial({ color: 0xff3b30 });
  const plate = new T.MeshBasicMaterial({
    map: nameplate(),
    side: T.DoubleSide,
  });
  const box = (
    p: T.Vector3,
    x: number,
    y: number,
    z: number,
    yaw: number,
    m: T.Material,
  ) => add(new T.BoxGeometry(x, y, z).rotateY(yaw).translate(p.x, p.y, p.z), m);
  const signal = (
    corner: Point,
    reach: T.Vector3,
    facing: T.Vector3,
    lamp: T.MeshBasicMaterial,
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
    for (const [k, m] of [
      [-0.4, lamp === green ? green : black],
      [0, black],
      [0.4, lamp === red ? red : black],
    ] as [number, T.Material][]) {
      // Green on the driver's left, red on the right.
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
  signal([-19, 13], left, back, green, true);
  signal([28, -7], across, along, green, true);
  signal([22, 13.5], back, across, red, false);

  // Regulation signs on the approach, as in the photos.
  for (const [place, travel, faces] of [
    [[-58, -8.4], back, ["noUTurn", "noStopping"]],
    [[-95, -7.2], back, ["40", "noOvertaking"]],
    [[-60, 9.6], along, ["noUTurn", "noStopping"]],
  ] as [Point, T.Vector3, Face[]][])
    faces.forEach((face, i) => {
      const p = at([place[0] + i * 0.1, place[1]], i * 0.85);
      scene.add(roadSign(face, p, travel));
    });

  // The buildings on the corners.
  const glass = flat(0x394b57),
    trim = flat(0xf1ede2);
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

  for (const [m, list] of parts)
    scene.add(new T.Mesh(mergeGeometries(list), m));
  return {
    barriers,
    inBuilding: (x: number, z: number) =>
      BUILDINGS.some(([o]) => inPolygon(x, z, o)),
  };
}

function canvas(
  w: number,
  h: number,
  draw: (c: CanvasRenderingContext2D) => void,
) {
  const el = document.createElement("canvas");
  el.width = w;
  el.height = h;
  draw(el.getContext("2d")!);
  const t = new T.CanvasTexture(el);
  t.colorSpace = T.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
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

function nameplate() {
  return canvas(400, 120, (c) => {
    c.fillStyle = "#16324f";
    c.fillRect(0, 0, 400, 120);
    c.fillStyle = "#fff";
    c.textAlign = "center";
    c.font = "bold 52px sans-serif";
    c.fillText("河口湖大橋南", 200, 62);
    c.font = "26px Arial";
    c.fillText("Kawaguchikoohashi Bridge S", 200, 100);
  });
}
