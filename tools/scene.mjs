// The world as the game builds it, without a browser: canvases are blank, every
// mesh and collider is real. For checks that must look at what is drawn.
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
registerHooks({
  resolve: (name, context, next) =>
    next(/^\.{1,2}\/[a-z0-9/-]+$/.test(name) ? name + ".ts" : name, context),
});
const canvas = new Proxy(
  {},
  {
    get: (kept, key) =>
      key in kept
        ? kept[key]
        : key === "createImageData" || key === "getImageData"
          ? () => ({ data: new Uint8Array(4 * 1024 * 1024) })
          : key === "measureText"
            ? () => ({ width: 10 })
            : String(key).startsWith("create")
              ? () => ({ addColorStop() {} })
              : () => {},
    set: (kept, key, value) => ((kept[key] = value), true),
  },
);
globalThis.document = {
  createElement: () => ({ getContext: () => canvas, style: {} }),
  createElementNS: () => ({ addEventListener() {}, removeEventListener() {} }),
};
const T = await import("three/webgpu");
const { build } = await import("../src/world.ts");
const { installTraffic } = await import("../src/bridge.ts");
const { LampField } = await import("../src/lamps.ts");

const json = (name) => JSON.parse(readFileSync("public/" + name));
const bytes = (name) => {
  const b = readFileSync("public/" + name);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
};

export function gameScene() {
  const scene = new T.Scene();
  const map = json("world.json");
  const road = build(
    scene,
    map,
    bytes("dem.bin"),
    json("profile.json"),
    bytes("ground.bin"),
    json("ring-survey.json").stretches,
    json("ring-align.json"),
  );
  const fixed = [...scene.children];
  const traffic = installTraffic(scene, road, 0, new LampField());
  return { scene, road, map, fixed, flow: traffic.flow };
}

/** Every triangle drawn inside a map box, with what drew it. */
export function trianglesIn(scene, [x0, z0, x1, z1], skip = () => false) {
  scene.updateMatrixWorld(true);
  const out = [];
  const v = [0, 1, 2].map(() => new T.Vector3()),
    m = new T.Matrix4();
  scene.traverse((o) => {
    if (!o.isMesh || !o.visible || skip(o)) return;
    const p = o.geometry.getAttribute("position"),
      index = o.geometry.index?.array,
      tint = o.geometry.getAttribute("color");
    const n = index ? index.length : p.count;
    for (let k = 0; k < (o.isInstancedMesh ? o.count : 1); k++) {
      m.copy(o.matrixWorld);
      if (o.isInstancedMesh) {
        const own = new T.Matrix4();
        o.getMatrixAt(k, own);
        m.multiply(own);
        const e = m.elements;
        if (
          e[12] < x0 - 20 ||
          e[12] > x1 + 20 ||
          e[14] < z0 - 20 ||
          e[14] > z1 + 20
        )
          continue;
      }
      for (let i = 0; i < n; i += 3) {
        const ids = [0, 1, 2].map((c) => (index ? index[i + c] : i + c));
        ids.forEach((id, c) => v[c].fromBufferAttribute(p, id).applyMatrix4(m));
        const xs = v.map((q) => q.x),
          zs = v.map((q) => q.z);
        if (
          Math.max(...xs) < x0 ||
          Math.min(...xs) > x1 ||
          Math.max(...zs) < z0 ||
          Math.min(...zs) > z1
        )
          continue;
        out.push({
          t: v.map((q) => [q.x, q.y, q.z]),
          mesh: o,
          color:
            tint && o.material.vertexColors
              ? new T.Color(
                  tint.getX(ids[0]),
                  tint.getY(ids[0]),
                  tint.getZ(ids[0]),
                )
              : o.material.color,
        });
      }
    }
  });
  return out;
}

/** Triangles by map square, and the heights of those over a place. */
export function stack(triangles, size = 1) {
  const cells = new Map();
  for (const tri of triangles) {
    const xs = tri.t.map((q) => q[0]),
      zs = tri.t.map((q) => q[2]);
    for (
      let i = Math.floor(Math.min(...xs) / size);
      i <= Math.floor(Math.max(...xs) / size);
      i++
    )
      for (
        let j = Math.floor(Math.min(...zs) / size);
        j <= Math.floor(Math.max(...zs) / size);
        j++
      ) {
        const key = i * 100000 + j;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(tri);
      }
  }
  return (x, z) => {
    const out = [];
    for (const tri of cells.get(
      Math.floor(x / size) * 100000 + Math.floor(z / size),
    ) ?? []) {
      const [a, b, c] = tri.t;
      const d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
      if (Math.abs(d) < 1e-9) continue;
      const u = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / d,
        w = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / d,
        s = 1 - u - w;
      if (u < -1e-6 || w < -1e-6 || s < -1e-6) continue;
      out.push({ y: u * a[1] + w * b[1] + s * c[1], tri });
    }
    return out.sort((p, q) => q.y - p.y);
  };
}
