// The tunnel's materials and meshes, for the browser.
import * as T from "three/webgpu";
import { oisaka } from "./oisaka";

/** Irregular stone joints, one tile to 4 m of face. */
function stones() {
  const size = 128,
    data = new Uint8Array(size * size * 4);
  let seed = 3;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const points = Array.from({ length: 70 }, () => [
    random() * size,
    random() * size,
  ]);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const near = points
        .map(([a, b]) =>
          Math.hypot(
            Math.min(Math.abs(x - a), size - Math.abs(x - a)),
            1.4 * Math.min(Math.abs(y - b), size - Math.abs(y - b)),
          ),
        )
        .sort((a, b) => a - b);
      const v = near[1] - near[0] < 1.1 ? 150 : 235 + (random() * 20 - 10);
      data.set([v, v, v, 255], (y * size + x) * 4);
    }
  const map = new T.DataTexture(data, size, size);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.colorSpace = T.SRGBColorSpace;
  map.magFilter = T.LinearFilter;
  map.generateMipmaps = true;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.needsUpdate = true;
  return map;
}

/** The mottling of cast concrete. */
function concrete() {
  const size = 64,
    data = new Uint8Array(size * size * 4);
  let seed = 11;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < size * size; i++) {
    const v = 232 + random() * 23;
    data.set([v, v, v, 255], i * 4);
  }
  const map = new T.DataTexture(data, size, size);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.colorSpace = T.SRGBColorSpace;
  map.magFilter = T.LinearFilter;
  map.minFilter = T.LinearFilter;
  map.needsUpdate = true;
  return map;
}

/** 追坂トンネル on its black plate. */
function name() {
  // Node, where the geometry is checked, draws no writing.
  if (typeof document === "undefined") return undefined;
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 96;
  const g = c.getContext("2d")!;
  g.fillStyle = "#17181a";
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = "#e8e6dc";
  g.font = "bold 62px serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText("追坂トンネル", 256, 52, 470);
  const map = new T.CanvasTexture(c);
  map.colorSpace = T.SRGBColorSpace;
  return map;
}

/** Slopes shaded and darker, as the land around is (see ground.ts). */
function shaded(g: T.BufferGeometry) {
  const n = g.getAttribute("normal"),
    c = g.getAttribute("color");
  const sun = new T.Vector3(-1, 1, 0.5).normalize(),
    v = new T.Vector3();
  for (let i = 0; i < n.count; i++) {
    v.fromBufferAttribute(n, i);
    if (v.y < 0) v.negate();
    const light = T.MathUtils.clamp(
      1 + 0.45 * (v.dot(sun) - sun.y),
      0.55,
      1.15,
    );
    const steep = T.MathUtils.clamp((1 - v.y) * 4, 0, 1);
    c.setXYZ(
      i,
      light * (1 - 0.3 * steep),
      light * (1 - 0.18 * steep),
      light * (1 - 0.25 * steep),
    );
  }
  return g;
}

export function drawOisaka(
  scene: T.Scene,
  parts: ReturnType<typeof oisaka>,
  grass: T.Material,
  asphalt: T.Material,
) {
  const lambert = (color: number, map?: T.Texture) =>
    new T.MeshLambertMaterial({
      color,
      side: T.DoubleSide,
      ...(map && { map }),
    });
  /** Lit by its own lamps: the night does not dim it. */
  const grain = concrete();
  const glow = (color: number, vertexColors = false) => {
    const m = new T.MeshBasicMaterial({
      color,
      vertexColors,
      map: grain,
      side: T.DoubleSide,
    });
    m.userData.glow = true;
    return m;
  };
  const add = (m: T.Material, ...list: T.BufferGeometry[]) => {
    for (const g of list) scene.add(new T.Mesh(g, m));
  };
  add(glow(0x7c7466, true), parts.bore);
  add(glow(0x35312a), ...parts.joints);
  add(glow(0x24221f), ...parts.trays);
  add(glow(0xffb766), ...parts.fittings);
  // Inside, lit by the tunnel's lamps; the walk past the far end by the sky.
  const [walkL, walkR, walkOut] = parts.floor.walks,
    [faceL, faceR, faceOut] = parts.floor.faces;
  add(glow(0x8c887d, true), parts.floor.concrete);
  add(glow(0x9a968b, true), walkL, walkR);
  add(glow(0x6f6c64, true), faceL, faceR);
  add(lambert(0xa9a69d), walkOut);
  add(lambert(0x8d8a82), faceOut);
  add(asphalt, parts.floor.asphalt);
  add(
    grass,
    ...[...parts.floor.verges, parts.mound.hill, ...parts.mound.ends].map(
      shaded,
    ),
  );
  const [inside, outside] = parts.paint,
    lines = new T.MeshBasicMaterial({ vertexColors: true });
  const lit = lines.clone();
  lit.color.set(0xd8d4c8);
  lit.userData.glow = true;
  add(lit, inside);
  add(lines, outside);
  const map = stones(),
    writing = name(),
    plate = new T.MeshBasicMaterial({
      side: T.DoubleSide,
      ...(writing ? { map: writing } : { color: 0x17181a }),
    });
  const [near, far] = parts.portals;
  add(lambert(0xeceae2, map), near.stone, near.rim);
  add(lambert(0xa5a49a, map), far.stone, far.rim);
  add(plate, near.plate, far.plate);
  add(lambert(0xc4c6bf), ...parts.sides.wall);
  add(lambert(0x8f928c), ...parts.sides.seams);
  add(lambert(0x6a6250), ...parts.sides.trunks);
  add(lambert(0x4f7352), ...parts.sides.leaves);
  add(lambert(0x5b5348), ...parts.sides.fence);
  add(lambert(0xc03a30), ...parts.barriers.red);
  add(lambert(0xe8e6de), ...parts.barriers.white);
  // What the paint is drawn with, for lines drawn in its place.
  return { lit, lines };
}
