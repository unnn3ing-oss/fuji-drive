import { deck, start as rampStart, finish } from "./rampway";
import { portals } from "./underpass";
// The small map: a 2D canvas over the game, drawn about ten times a second.
// Only what the game itself has: the lake, the roads it builds (with the
// interchange, the 追坂 tunnel and the road under the bridge, which are not in
// road.paths), the spots, the cars and the player. It is never part of a saved
// picture, which is taken from the game's own canvas.
import * as T from "three/webgpu";
import { INTERCHANGE } from "./interchange";
import { recall, remember } from "./menu";
import {
  around,
  NEAR_M,
  nextMode,
  north,
  parseMode,
  split,
  view,
} from "./minimap-logic";
import { OISAKA, PAINT, place } from "./oisaka";
import { fromSouth, LAKESIDE, SOUTH } from "./rules";
import { TUNNELS } from "./tunnels";

type Point = [number, number];
type Spot = { name: string; x: number; z: number };
export type MapState = {
  /** Who is followed: the car, or the driver on foot, and where they face. */
  x: number;
  z: number;
  fx: number;
  fz: number;
  /** The parked car, while on foot. */
  parked: { x: number; z: number } | null;
  dark: boolean;
};

const KEY = "fuji-map";
const xz = (p: { x: number; z: number }): Point => [p.x, p.z];

function lines(pieces: Point[][]) {
  const path = new Path2D();
  for (const piece of pieces)
    piece.forEach(([x, z], i) => (i ? path.lineTo(x, z) : path.moveTo(x, z)));
  return path;
}
function polygon(points: readonly (readonly number[])[]) {
  const path = new Path2D();
  points.forEach(([x, z], i) =>
    i ? path.lineTo(x!, z!) : path.moveTo(x!, z!),
  );
  path.closePath();
  return path;
}

/**
 * Everything that does not move, in world metres: road centre lines in the
 * open and in tunnels, and paving given by its outline or its triangles.
 */
export function mapShapes(road: any) {
  const open: Point[][] = [],
    covered: Point[][] = [];
  for (const path of road.paths) {
    const tunnels =
      path.id === "ring"
        ? TUNNELS.map(
            (portals) =>
              portals
                .map(([x, z]) => road.closest(new T.Vector3(x, 0, z)))
                .sort((a, b) => a - b) as Point,
          )
        : [];
    const cut = split<Point>(path.pts.map(xz), tunnels, path.closed);
    open.push(...cut.open);
    covered.push(...cut.covered);
  }
  open.push(
    new T.CatmullRomCurve3(LAKESIDE.map(([x, z]) => new T.Vector3(x, 0, z)))
      .getSpacedPoints(120)
      .map(xz),
  );
  const rampLine = (a: number, b: number) =>
    Array.from({ length: b - a + 1 }, (_, i) => xz(deck(a + i)));
  open.push(rampLine(rampStart, portals[0]), rampLine(portals[1], finish));
  covered.push(rampLine(...portals));
  // 追坂: the bore from the museum end, then the open road past its far end.
  const middle = PAINT[1]!.w,
    [start, end] = OISAKA.bore as Point;
  covered.push([xz(place(start, middle)), xz(place(end, middle))]);
  open.push([xz(place(end, middle)), xz(place(OISAKA.far, middle))]);
  const { vertices, triangles } = INTERCHANGE.paving;
  return {
    open,
    covered,
    triangles: triangles.map((t) =>
      t.map((i): Point => [vertices[i]![0]!, vertices[i]![2]!]),
    ),
    // Traced in metres along and across from the south junction's node.
    pads: [SOUTH.pad.map((p) => fromSouth(road.junctions[1], p))],
  };
}

/** The shapes as paths, built once. */
function drawing(road: any, lake: Point[]) {
  const { open, covered, triangles, pads } = mapShapes(road);
  const paving = new Path2D();
  for (const [a, b, c] of triangles) {
    paving.moveTo(...a!);
    paving.lineTo(...b!);
    paving.lineTo(...c!);
    paving.closePath();
  }
  for (const pad of pads) paving.addPath(polygon(pad));
  return {
    water: polygon(lake),
    open: lines(open),
    covered: lines(covered),
    paving,
    whole: around([...lake, ...open.flat(), ...covered.flat()]),
  };
}

export function miniMap(
  road: any,
  lake: Point[],
  spots: Spot[],
  touch: boolean,
) {
  const fixed = drawing(road, lake);
  const box = document.createElement("div");
  box.id = "minimap";
  box.hidden = true;
  const canvas = document.createElement("canvas");
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "小地圖");
  box.append(canvas);
  // A finger has no M key: tap the map to change it, and this to bring it back.
  const restore = document.createElement("button");
  restore.textContent = "地圖";
  box.append(restore);
  // After the game's canvas, which others find as the first one.
  document.body.append(box);
  const g = canvas.getContext("2d")!;
  let mode = parseMode(recall(KEY)),
    drawn = -Infinity,
    draws = 0,
    followed: Point = [0, 0],
    hidden = true;
  function cycle() {
    mode = nextMode(mode);
    remember(KEY, mode);
    drawn = -Infinity;
  }
  if (touch) {
    box.addEventListener("pointerdown", cycle);
    box.addEventListener("touchstart", (e) => e.preventDefault(), {
      passive: false,
    });
    box.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  function draw(s: MapState) {
    if (mode === "hidden") return;
    const size = canvas.clientWidth,
      ratio = Math.min(devicePixelRatio || 1, 2),
      pixels = Math.round(size * ratio);
    if (!size) return;
    if (canvas.width !== pixels) canvas.width = canvas.height = pixels;
    const v = view(mode, s, fixed.whole, size),
      near = mode === "near",
      r = size / 2;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, size, size);
    g.save();
    g.beginPath();
    g.arc(r, r, r - 1, 0, Math.PI * 2);
    g.clip();
    g.fillStyle = s.dark ? "#0b1823d8" : "#1b3040d8";
    g.fillRect(0, 0, size, size);
    // World units from here: widths are given in pixels over the scale.
    g.save();
    g.transform(...v.matrix);
    const px = 1 / v.scale;
    g.lineCap = g.lineJoin = "round";
    g.fillStyle = s.dark ? "#1c4258" : "#35708f";
    g.fill(fixed.water);
    const paint = s.dark ? "#8b959b" : "#e3e8ea",
      width = Math.max(near ? 7 : 0, (near ? 3 : 1.6) * px);
    g.fillStyle = g.strokeStyle = paint;
    g.fill(fixed.paving);
    g.lineWidth = width;
    g.stroke(fixed.open);
    g.lineCap = "butt";
    g.setLineDash(near ? [5 * px, 4 * px] : [2.5 * px, 2 * px]);
    g.stroke(fixed.covered);
    g.restore();

    const dot = (x: number, y: number, radius: number, color: string) => {
      g.beginPath();
      g.arc(x, y, radius, 0, Math.PI * 2);
      g.fillStyle = color;
      g.fill();
    };
    const small = size < 140;
    g.font = `${small ? 9 : 11}px system-ui`;
    g.textAlign = "center";
    g.textBaseline = "top";
    for (const spot of spots) {
      const [x, y] = v.at(spot.x, spot.z),
        d = small ? 3 : 4;
      g.beginPath();
      g.moveTo(x, y - d);
      g.lineTo(x + d, y);
      g.lineTo(x, y + d);
      g.lineTo(x - d, y);
      g.closePath();
      g.fillStyle = s.dark ? "#b79a45" : "#ffd45a";
      g.fill();
      if (near) {
        g.fillStyle = s.dark ? "#a8b0b4" : "#fff";
        g.fillText(spot.name, x, y + d + 1);
      }
    }
    for (const car of road.flow.cars) {
      const [x, y] = v.at(car.pos.x, car.pos.z);
      dot(x, y, near ? 3 : 1, s.dark ? "#4f9f8d" : "#5fe0c0");
    }
    if (s.parked) {
      const [x, y] = v.at(s.parked.x, s.parked.z);
      g.fillStyle = "#ff8659";
      g.fillRect(x - 3.5, y - 3.5, 7, 7);
    }
    // The player, always facing up.
    const [x, y] = v.at(s.x, s.z),
      k = small ? 0.8 : 1;
    g.beginPath();
    g.moveTo(x, y - 8 * k);
    g.lineTo(x + 6 * k, y + 7 * k);
    g.lineTo(x, y + 3.5 * k);
    g.lineTo(x - 6 * k, y + 7 * k);
    g.closePath();
    g.fillStyle = s.dark ? "#d9734c" : "#ff8659";
    g.strokeStyle = s.dark ? "#c8cdd0" : "#fff";
    g.lineWidth = 1.2;
    g.fill();
    g.stroke();
    g.restore();

    // The rim, and north on it.
    g.beginPath();
    g.arc(r, r, r - 1, 0, Math.PI * 2);
    g.strokeStyle = "#ffffff50";
    g.lineWidth = 1;
    g.stroke();
    const [nx, ny] = north(s.fx, s.fz),
      mark = small ? 7 : 9,
      at: Point = [r + nx * (r - mark - 1), r + ny * (r - mark - 1)];
    dot(...at, mark, "#102435");
    g.fillStyle = s.dark ? "#d9734c" : "#ff8659";
    g.textBaseline = "middle";
    g.font = `bold ${small ? 9 : 11}px system-ui`;
    g.fillText("北", at[0], at[1] + 0.5);
  }

  /**
   * Called each frame with the time in milliseconds; `null` puts the map away,
   * as for taking pictures.
   */
  function update(t: number, state: () => MapState | null) {
    const due = t - drawn >= 100,
      s = state();
    hidden = !s;
    box.hidden = hidden;
    box.classList.toggle("away", mode === "hidden");
    box.classList.toggle("night", !!s?.dark);
    document.body.classList.toggle("map-on", !hidden && mode !== "hidden");
    if (!s || !due) return;
    drawn = t;
    draws++;
    followed = [s.x, s.z];
    draw(s);
  }
  return {
    update,
    cycle,
    /** For the browser test. */
    state: () => ({ mode, hidden, draws, followed, near: NEAR_M }),
  };
}
