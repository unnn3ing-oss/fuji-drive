import { roadRoll } from "./crossfall";
import { retro } from "./lamps";
import { inSurvey, onSurvey, placeAt, sideNodes } from "./survey";
// Japanese road markings and signs. Shapes are drawn from the standard forms;
// positions come from rules.ts.
import * as T from "three/webgpu";
import { CROSSINGS, LIMITS, SIGNALS, span } from "./rules";
import { JP_ROAD_MARKINGS } from "./roadstandards";
import {
  roadEdge,
  roadPoint,
  laneAtPoint,
  widening,
  type Path,
} from "./network";
import { arrowPolygons, crossingBarCenters } from "./roadpaint";
import * as R from "./paintrecord";

const Y = 0.028;

function texture(w: number, h: number, draw: (c) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext("2d")!);
  const t = new T.CanvasTexture(canvas);
  t.colorSpace = T.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Painted speed numeral, stretched so it reads from the driver's seat. */
export function numeral(limit: number) {
  const map = texture(128, 256, (c) => {
    c.fillStyle = "#e89a2c";
    c.font = "bold 92px Arial";
    c.textAlign = "center";
    c.setTransform(1, 0, 0, 3.4, 64, 236);
    c.fillText(String(limit), 0, 0);
  });
  return new T.MeshBasicMaterial({
    map,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
}

function circle(c, r: number, color: string) {
  c.fillStyle = color;
  c.beginPath();
  c.arc(128, 128, r, 0, Math.PI * 2);
  c.fill();
}
const FACES = {
  // 323 maximum speed
  40: (c) => limitFace(c, "40"),
  50: (c) => limitFace(c, "50"),
  // 407-A pedestrian crossing: blue pentagon, white triangle, walker
  crossing(c) {
    const shape = (points, color) => {
      c.fillStyle = color;
      c.beginPath();
      points.forEach(([x, y], i) => c[i ? "lineTo" : "moveTo"](x, y));
      c.fill();
    };
    shape(
      [
        [128, 4],
        [252, 96],
        [252, 252],
        [4, 252],
        [4, 96],
      ],
      "#fff",
    );
    shape(
      [
        [128, 14],
        [243, 100],
        [243, 243],
        [13, 243],
        [13, 100],
      ],
      "#1757a6",
    );
    shape(
      [
        [128, 40],
        [232, 222],
        [24, 222],
      ],
      "#fff",
    );
    c.strokeStyle = c.fillStyle = "#1757a6";
    c.lineWidth = 15;
    c.lineCap = "round";
    c.beginPath();
    c.arc(132, 102, 13, 0, Math.PI * 2);
    c.fill();
    for (const line of [
      [128, 124, 122, 160],
      [122, 160, 100, 196],
      [122, 160, 148, 195],
      [126, 130, 102, 152],
      [128, 132, 154, 150],
    ]) {
      c.beginPath();
      c.moveTo(line[0], line[1]);
      c.lineTo(line[2], line[3]);
      c.stroke();
    }
  },
  // A road parts ahead: the yellow diamond.
  parting(c) {
    c.fillStyle = "#14161a";
    for (const [r, color] of [
      [126, "#14161a"],
      [118, "#f2c531"],
    ] as const) {
      c.fillStyle = color;
      c.beginPath();
      c.moveTo(128, 128 - r);
      c.lineTo(128 + r, 128);
      c.lineTo(128, 128 + r);
      c.lineTo(128 - r, 128);
      c.fill();
    }
    c.strokeStyle = "#14161a";
    c.lineWidth = 16;
    c.beginPath();
    c.moveTo(116, 204);
    c.lineTo(116, 56);
    c.moveTo(116, 146);
    c.lineTo(166, 92);
    c.stroke();
  },
  // Keep left of the island; the yellow boards that point round a corner.
  keepLeft(c) {
    circle(c, 126, "#fff");
    circle(c, 118, "#1757a6");
    c.strokeStyle = c.fillStyle = "#fff";
    c.lineWidth = 28;
    c.beginPath();
    c.moveTo(170, 66);
    c.lineTo(104, 146);
    c.stroke();
    c.beginPath();
    c.moveTo(62, 196);
    c.lineTo(78, 118);
    c.lineTo(140, 170);
    c.fill();
  },
  boardRight: (c) => board(c, 1),
  boardLeft: (c) => board(c, -1),
  // No U-turn, no parking or stopping, no overtaking.
  noUTurn(c) {
    ban(c, () => {
      c.beginPath();
      c.moveTo(154, 196);
      c.lineTo(154, 108);
      c.arc(128, 108, 26, 0, Math.PI, true);
      c.lineTo(102, 164);
      c.stroke();
      c.beginPath();
      c.moveTo(78, 150);
      c.lineTo(102, 190);
      c.lineTo(126, 150);
      c.fill();
    });
  },
  noStopping(c) {
    circle(c, 126, "#fff");
    circle(c, 120, "#cb302d");
    circle(c, 96, "#1757a6");
    c.strokeStyle = "#cb302d";
    c.lineWidth = 22;
    for (const [a, b] of [
      [60, 196],
      [196, 60],
    ]) {
      c.beginPath();
      c.moveTo(a, 60);
      c.lineTo(b, 196);
      c.stroke();
    }
  },
  noOvertaking(c) {
    ban(c, () => {
      for (const x of [98, 158]) {
        c.beginPath();
        c.moveTo(x, 194);
        c.lineTo(x, x === 98 ? 96 : 130);
        if (x === 158) c.lineTo(112, 92);
        c.stroke();
      }
      c.beginPath();
      c.moveTo(72, 108);
      c.lineTo(98, 62);
      c.lineTo(124, 108);
      c.fill();
    });
  },
  // 303 no entry
  noEntry(c) {
    circle(c, 126, "#fff");
    circle(c, 120, "#d32f2f");
    c.fillStyle = "#fff";
    c.fillRect(48, 108, 160, 40);
  },
  // 326-B one way, straight ahead
  oneWay(c) {
    c.fillStyle = "#fff";
    c.fillRect(58, 4, 140, 248);
    c.fillStyle = "#1a3a8f";
    c.fillRect(66, 12, 124, 232);
    c.fillStyle = "#fff";
    c.fillRect(112, 92, 32, 130);
    c.beginPath();
    c.moveTo(128, 28);
    c.lineTo(174, 100);
    c.lineTo(82, 100);
    c.fill();
  },
};
function board(c, way: 1 | -1) {
  c.fillStyle = "#f2c531";
  c.fillRect(0, 48, 256, 160);
  c.fillStyle = "#14161a";
  c.save();
  c.translate(128, 128);
  c.scale(way, 1);
  c.fillRect(-100, -20, 130, 40);
  c.beginPath();
  c.moveTo(20, -60);
  c.lineTo(104, 0);
  c.lineTo(20, 60);
  c.fill();
  c.restore();
}

/** A red-ringed prohibition: blue symbol, then the slash over it. */
function ban(c, symbol: () => void) {
  circle(c, 126, "#fff");
  circle(c, 120, "#cb302d");
  circle(c, 96, "#fff");
  c.strokeStyle = c.fillStyle = "#1757a6";
  c.lineWidth = 16;
  symbol();
  c.strokeStyle = "#cb302d";
  c.lineWidth = 18;
  c.beginPath();
  c.moveTo(62, 62);
  c.lineTo(194, 194);
  c.stroke();
}
function limitFace(c, text: string) {
  circle(c, 126, "#fff");
  circle(c, 120, "#cb302d");
  circle(c, 96, "#fff");
  c.fillStyle = "#1c3956";
  c.font = "bold 128px Arial";
  c.textAlign = "center";
  c.fillText(text, 128, 172);
}
export type Face = keyof typeof FACES;

const pole = new T.CylinderGeometry(0.05, 0.06, 2.9, 8),
  plate = new T.PlaneGeometry(0.8, 0.8),
  steel = new T.MeshLambertMaterial({ color: 0xc9ced1 }),
  back = new T.MeshLambertMaterial({ color: 0x91979a, side: T.BackSide }),
  faces = new Map<Face, T.Material>();

/** A post with a plate facing traffic that travels towards `travel`. */
export function roadSign(face: Face, p: T.Vector3, travel: T.Vector3) {
  let material = faces.get(face);
  if (!material) {
    material = retro(
      new T.MeshBasicMaterial({
        map: texture(256, 256, FACES[face]),
        alphaTest: 0.5,
      }),
    );
    faces.set(face, material);
  }
  const sign = new T.Group();
  sign.position.copy(p);
  sign.rotation.y = Math.atan2(-travel.x, -travel.z);
  const post = new T.Mesh(pole, steel),
    front = new T.Mesh(plate, material),
    rear = new T.Mesh(plate, back);
  post.position.y = 1.35;
  front.position.set(0, 2.5, 0.075);
  rear.position.set(0, 2.5, 0.07);
  sign.add(post, front, rear);
  return sign;
}

/** A lane arrow; `ways` holds any of L (left), S (straight), R (right). */
export function laneArrow(p: T.Vector3, way: T.Vector3, ways: string) {
  const shapes = arrowPolygons(ways).map(
    (points) => new T.Shape(points.map(([x, y]) => new T.Vector2(x, y))),
  );
  const mesh = new T.Mesh(
    new T.ShapeGeometry(shapes).rotateX(-Math.PI / 2),
    new T.MeshBasicMaterial({ color: 0xf1f0e8, side: T.DoubleSide }),
  );
  mesh.position.set(p.x, p.y + 0.035, p.z);
  mesh.rotation.order = "YXZ";
  mesh.rotation.y = Math.atan2(-way.x, -way.z);
  mesh.rotation.x = Math.atan2(way.y, Math.hypot(way.x, way.z));
  return mesh;
}

/**
 * Crosswalks, diamond warnings, speed numerals and signs along the ring.
 * Returns the ring indices of the crossings and a visibility update.
 */
export function markings(
  scene: T.Scene,
  path: Path,
  closest: (p: T.Vector3) => number,
) {
  const { pts } = path;
  const n = pts.length,
    wrap = (i: number) => ((i % n) + n) % n;
  const index = ([x, z]) => closest(new T.Vector3(x, 0, z));
  // Two mapped nodes can fall on one painted crossing.
  const crossings = CROSSINGS.map(index).filter(
    (c, k, all) => all.findIndex((d) => Math.abs(d - c) < 3) === k,
  );
  const signals = SIGNALS.map(index);
  const paint: T.Matrix4[] = [],
    signs: T.Object3D[] = [],
    numbers = new Map<number, [T.Vector3, T.Vector3, number][]>();
  const forward = (i: number, direction: number) =>
    pts[wrap(i + direction)].clone().sub(pts[wrap(i)]).normalize();
  // Left-hand traffic: direction +1 drives on the +side half.
  const at = (i: number, direction: number, w: number) =>
    roadPoint(path, wrap(i), w * direction);
  const lanePoint = (i: number, direction: number) =>
    roadPoint(path, wrap(i), laneAtPoint(path, wrap(i), direction) ?? 0);
  // Warning marks are placed at a plan-distance station, not at a multiple
  // of the centreline's approximate 3 m sampling interval.
  const location = (s: number, direction: number) => {
    const station = ((s % path.lengthM) + path.lengthM) % path.lengthM;
    let lo = 0,
      hi = n;
    while (lo + 1 < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (path.stations[mid] <= station) lo = mid;
      else hi = mid;
    }
    const next = wrap(lo + 1),
      end = next === 0 ? path.lengthM : path.stations[next];
    const f = (station - path.stations[lo]) / (end - path.stations[lo]);
    return {
      centre: lanePoint(lo, direction).lerp(lanePoint(next, direction), f),
      way: lanePoint(lo, direction)
        .sub(lanePoint(next, direction))
        .normalize()
        .multiplyScalar(-direction),
      roll: roadRoll(
        path.slopes?.[lo],
        laneAtPoint(path, lo, direction) ?? 0,
        direction,
      ),
    };
  };
  const crossingDimensions = JP_ROAD_MARKINGS.crossingDimensions;
  const diamondDimensions = JP_ROAD_MARKINGS.diamondDimensions;
  /** A painted bar at p, lying along `way` on the grade. */
  function bar(p: T.Vector3, way: T.Vector3, w: number, l: number) {
    const tilt = new T.Euler(
      -Math.atan2(way.y, Math.hypot(way.x, way.z)),
      Math.atan2(way.x, way.z),
      0,
      "YXZ",
    );
    const flat = Math.hypot(way.x, way.z) || 1,
      u = way.x / flat,
      v = way.z / flat;
    R.bar(
      "ring/mark",
      [
        [p.x - (u * l) / 2, p.z - (v * l) / 2],
        [p.x + (u * l) / 2, p.z + (v * l) / 2],
      ],
      w,
      0xf1f0e8,
    );
    paint.push(
      new T.Matrix4().compose(
        new T.Vector3(p.x, p.y + Y, p.z),
        new T.Quaternion().setFromEuler(tilt),
        new T.Vector3(w, 0.008, l),
      ),
    );
  }
  function post(face: Face, i: number, direction: number) {
    // Keep clear of the utility poles, which stand every twelfth point of the
    // line as it was first paced.
    const beat = path.beat?.[wrap(i)] ?? wrap(i);
    if (Math.min(beat % 12, 12 - (beat % 12)) < 2) i += 3 * direction;
    const row = path.survey?.rows[wrap(i)];
    let p = at(i, direction, 4.45 + widening(path, wrap(i), direction));
    if (row && inSurvey(path, i)) {
      // On the surveyed walk, behind the kerb wherever that swings out.
      const place = placeAt(path, row.stretch, row.s),
        nodes = sideNodes(path, place, direction > 0 ? "left" : "right");
      p = onSurvey(path, place, nodes.kerb[0] + 0.4 * direction);
    }
    signs.push(roadSign(face, p, forward(i, direction)));
  }

  for (const c of crossings) {
    const d = forward(c, 1);
    // A surveyed crossing is painted with the rest of its stretch.
    for (const w of inSurvey(path, c)
      ? []
      : crossingBarCenters(
          roadEdge(path, c, -1) + 0.4,
          roadEdge(path, c, 1) - 0.4,
          crossingDimensions.barWidthM,
          crossingDimensions.gapM,
        ))
      bar(
        roadPoint(path, c, w),
        d,
        crossingDimensions.barWidthM,
        crossingDimensions.depthM,
      );
    const signalled = signals.some(
      (s) => Math.min(wrap(s - c), wrap(c - s)) * 3 < 30,
    );
    for (const direction of [1, -1]) {
      post("crossing", c - direction, direction);
      if (signalled) continue;
      // Diamonds 30 m and 50 m before a crossing without signals.
      for (const metres of [30, 50]) {
        const { centre, way, roll } = location(
          path.stations[c] - direction * metres,
          direction,
        );
        const across = new T.Vector3(
          way.z,
          -Math.tan(roll),
          -way.x,
        ).normalize();
        const tip = [
          way.clone().multiplyScalar(diamondDimensions.lengthM / 2),
          across.clone().multiplyScalar(diamondDimensions.widthM / 2),
          way.clone().multiplyScalar(-diamondDimensions.lengthM / 2),
          across.clone().multiplyScalar(-diamondDimensions.widthM / 2),
        ];
        tip.forEach((a, k) => {
          const b = tip[(k + 1) % 4],
            e = b.clone().sub(a);
          bar(
            centre.clone().add(a).addScaledVector(e, 0.5),
            e,
            diamondDimensions.strokeM,
            e.length(),
          );
        });
      }
    }
  }

  for (const [from, to, limit] of LIMITS) {
    const run = span(index(from), index(to), n);
    for (const direction of [1, -1]) {
      const way = direction > 0 ? run : [...run].reverse();
      // A sign where the limit starts, then a painted number every 600 m.
      for (let k = 4; k < way.length - 4; k += 200) {
        post(limit as Face, way[k], direction);
        const i = way[Math.min(k + 12, way.length - 1)];
        // The scan shows no numerals in the surveyed stretches.
        if (inSurvey(path, i)) continue;
        if (!numbers.has(limit)) numbers.set(limit, []);
        numbers
          .get(limit)!
          .push([
            lanePoint(i, direction),
            forward(i, direction),
            roadRoll(
              path.slopes?.[i],
              laneAtPoint(path, i, direction) ?? 0,
              direction,
            ),
          ]);
      }
    }
  }

  const group = new T.Group();
  scene.add(group);
  const white = new T.InstancedMesh(
    new T.BoxGeometry(),
    new T.MeshBasicMaterial({ color: 0xf1f0e8 }),
    paint.length,
  );
  paint.forEach((m, i) => white.setMatrixAt(i, m));
  group.add(white);
  const quad = new T.PlaneGeometry(2.1, 5).rotateX(-Math.PI / 2);
  const near: T.Object3D[] = [];
  for (const [limit, list] of numbers) {
    const material = numeral(limit);
    for (const [p, way, roll] of list) {
      const mark = new T.Mesh(quad, material);
      mark.position.set(p.x, p.y + 0.035, p.z);
      mark.rotation.order = "YXZ";
      mark.rotation.y = Math.atan2(-way.x, -way.z);
      mark.rotation.x = Math.atan2(way.y, Math.hypot(way.x, way.z));
      mark.rotation.z = roll;
      mark.updateMatrix();
      R.shape(
        "ring/numeral",
        [
          [-1.05, -2.5],
          [1.05, -2.5],
          [1.05, 2.5],
          [-1.05, 2.5],
        ].map(([x, z]): [number, number] => {
          const q = new T.Vector3(x, 0, z).applyMatrix4(mark.matrix);
          return [q.x, q.z];
        }),
        0xe89a2c,
        String(limit),
      );
      near.push(mark);
    }
  }
  near.push(...signs);
  group.add(...near);
  function update(view: T.Vector3) {
    for (const o of near)
      o.visible = view.distanceToSquared(o.position) < 400 ** 2;
  }
  return { crossings, signals, update };
}
