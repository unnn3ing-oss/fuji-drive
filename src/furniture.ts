// Small parts for roadside furniture: boxes and beams merged by material, so a
// whole junction costs a handful of draws.
import * as T from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

export type Barrier = { p: T.Vector3; angle: number; length: number };

export function builder(scene: T.Scene, ground: (p: T.Vector3) => number) {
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
  const box = (
    p: T.Vector3,
    x: number,
    y: number,
    z: number,
    yaw: number,
    m: T.Material,
  ) => add(new T.BoxGeometry(x, y, z).rotateY(yaw).translate(p.x, p.y, p.z), m);
  /** A box between two places, `tall` high from `lift` above them. */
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
  const finish = () => {
    for (const [m, list] of parts)
      scene.add(new T.Mesh(mergeGeometries(list), m));
  };
  return { barriers, add, flat, height, spot, box, beam, block, finish };
}

export function canvas(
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

/** The blue plate with a junction's name, as hung from a signal pole. */
export function nameplate(name: string, english: string) {
  return new T.MeshBasicMaterial({
    map: canvas(400, 120, (c) => {
      c.fillStyle = "#16324f";
      c.fillRect(0, 0, 400, 120);
      c.fillStyle = "#fff";
      c.textAlign = "center";
      c.font = "bold 52px sans-serif";
      c.fillText(name, 200, 62);
      c.font = "26px Arial";
      c.fillText(english, 200, 100);
    }),
  });
}
