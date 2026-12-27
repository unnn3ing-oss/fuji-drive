// Museum, southbound 21 to 137. OSM stations, LP heights corrected to MMS.
// The bore's shape, lining, clearances, lane offsets and wing walls are estimates.
import * as T from "three/webgpu";
import rows from "./road-data/ramp.json" with { type: "json" };
import { toY } from "./elevation";
const line = new T.CatmullRomCurve3(
  rows.map(([, x, z, h]) => new T.Vector3(x, toY(h), z)),
);
export const portals = [112, 148] as const;
export const halfWidth = 3.1,
  clearance = 5;
export function ramp(s: number, w = 0, h = 0) {
  const t = T.MathUtils.clamp(
    (s - rows[0][0]) / (rows.at(-1)![0] - rows[0][0]),
    0,
    1,
  );
  const p = line.getPoint(t),
    v = line.getTangent(t).setY(0).normalize();
  // OSM runs 1.5 m right of the estimated lane centre. Positive offset is left.
  const offset = w + 1.5;
  const fall =
    0.055 *
    T.MathUtils.smoothstep(s, 68, 100) *
    (1 - T.MathUtils.smoothstep(s, 170, 204));
  return p.add(new T.Vector3(v.z * offset, h + fall * offset, -v.x * offset));
}
type Corner = [number, number];
export function boxModel() {
  const group = new T.Group();
  const materials = new Map<number, T.MeshStandardMaterial>();
  function strip(
    start: number,
    end: number,
    a: Corner,
    b: Corner,
    color: number,
    name: string,
  ) {
    const v: number[] = [],
      ids: number[] = [],
      colors: number[] = [];
    for (let s = start; s <= end; s++) {
      const n = v.length / 3;
      for (const [w, h] of [a, b]) {
        const p = ramp(s, w, h);
        v.push(p.x, p.y, p.z);
        const shade =
          name === "roof"
            ? 1
            : 1 -
              0.56 *
                Math.min(
                  T.MathUtils.smoothstep(s, 109, 122),
                  1 - T.MathUtils.smoothstep(s, 138, 151),
                );
        colors.push(shade, shade, shade);
      }
      if (n) ids.push(n - 2, n, n - 1, n - 1, n, n + 1);
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(v, 3));
    g.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
    g.setIndex(ids);
    g.computeVertexNormals();
    if (!materials.has(color))
      materials.set(
        color,
        new T.MeshStandardMaterial({
          color,
          side: T.DoubleSide,
          vertexColors: true,
        }),
      );
    const mesh = new T.Mesh(g, materials.get(color));
    mesh.name = name;
    group.add(mesh);
  }
  const [a, b] = portals,
    W = halfWidth,
    H = clearance,
    concrete = 0xbab9af;
  strip(64, 208, [-W, 0], [W, 0], 0x454644, "ramp");
  for (const side of [-1, 1]) {
    const w = W * side,
      out = w + 0.45 * side;
    strip(
      64,
      208,
      [side * 1.84, 0.013],
      [side * 1.96, 0.013],
      0xfbf9e9,
      "edge",
    );
    strip(64, 208, [w, 0], [w - 0.34 * side, 0.006], 0x81827c, "gutter");
    strip(a, b, [w, 0], [w, H], concrete, "wall");
    strip(a, b, [out, 0], [out, H + 0.46], 0x908f85, "outside");
    strip(a, b, [w, 0], [out, 0], 0x888985, "base");
    strip(a, b, [out, H + 0.46], [w, H + 0.46], concrete, "roof");
    strip(64, a, [out, 3.8], [w, 0], 0x758755, "bank");
    strip(b, 208, [w, 0], [w + side * 6, side < 0 ? 3 : 1.6], 0x758755, "bank");
    if (side < 0) strip(b, 175, [w, 0], [w, 3], 0x999991, "retaining");
  }
  strip(a, b, [-W, H], [W, H], 0xa3a49d, "ceiling");
  strip(a, b, [-W, H + 0.46], [W, H + 0.46], concrete, "roof");
  // End faces follow the crossfall. Nothing spans the open travel lane.
  for (const s of portals) {
    function face(l: number, r: number, low: number, high: number) {
      const g = new T.BufferGeometry().setFromPoints([
        ramp(s, l, low),
        ramp(s, r, low),
        ramp(s, r, high),
        ramp(s, l, high),
      ]);
      g.setIndex([0, 1, 2, 0, 2, 3]);
      g.computeVertexNormals();
      group.add(
        new T.Mesh(
          g,
          new T.MeshStandardMaterial({ color: concrete, side: T.DoubleSide }),
        ),
      );
    }
    face(-W - 0.45, -W, 0, H);
    face(W, W + 0.45, 0, H);
    face(-W - 0.45, W + 0.45, H, H + 0.46);
  }
  return group;
}
