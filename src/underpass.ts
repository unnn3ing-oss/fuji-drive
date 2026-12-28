// Museum, southbound 21 to 137. OSM stations, LP heights corrected to MMS.
// The bore's shape, lining, clearances, lane offsets and wing walls are estimates.
import * as T from "three/webgpu";
import { claim, watching, type Spot } from "./paintrecord";
import rows from "./road-data/ramp.json" with { type: "json" };
import { LAKE, WATER_Y } from "./network";
const line = new T.CatmullRomCurve3(
  rows.map(([, x, z, h]) => new T.Vector3(x, h - LAKE + WATER_Y, z)),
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
/** The light left on the descent at s, of 1. */
const shadeAt = (s: number) =>
  1 -
  (0.57 - 0.2 * Math.cos(((s - 115) * Math.PI) / 3)) *
    Math.min(
      T.MathUtils.smoothstep(s, 109, 122),
      1 - T.MathUtils.smoothstep(s, 138, 151),
    );
export function boxModel(at = ramp) {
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
        const p = at(s, w, h);
        if (name === "bank" || name === "retaining") {
          const rise =
            T.MathUtils.smoothstep(s, 72, 110) *
            (1 - T.MathUtils.smoothstep(s, 155, 242));
          if (h > 0) {
            const wing =
              T.MathUtils.smoothstep(s, 96, 112) *
              (1 - T.MathUtils.smoothstep(s, 148, 166));
            p.y = at(s, w).y + T.MathUtils.lerp(h * rise, 5.46, wing);
          }
        }
        v.push(p.x, p.y, p.z);
        const shade = name === "roof" ? 1 : shadeAt(s);
        colors.push(shade, shade, shade);
      }
      if (n) ids.push(n - 2, n, n - 1, n - 1, n, n + 1);
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(v, 3));
    g.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
    g.setIndex(ids);
    if (name === "ramp") {
      const uv = [];
      for (let i = 0; i < v.length; i += 3) uv.push(v[i] / 3, v[i + 2] / 3);
      g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
    }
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
  strip(50, 272, [-W, 0], [W, 0], 0x454644, "ramp");
  // Red destination lane from the surveyed fork, extended into the descent.
  strip(54, 78, [-1.82, 0.014], [1.82, 0.014], 0x8d6058, "red");
  for (const side of [-1, 1]) {
    const w = W * side,
      out = w + 0.45 * side;
    const taken =
      watching() &&
      claim(
        "ramp/edge",
        Array.from({ length: 105 }, (_, k): Spot => {
          const p = at(56 + k * 2, side * 1.9, 0.013);
          return [p.x, p.y, p.z];
        }),
        { width: 0.12, color: 0xfbf9e9 },
        undefined,
        false,
        {
          look: "ramp",
          shades: Array.from({ length: 105 }, (_, k) => shadeAt(56 + k * 2)),
        },
      );
    if (!taken)
      strip(
        56,
        264,
        [side * 1.84, 0.013],
        [side * 1.96, 0.013],
        0xfbf9e9,
        "edge",
      );
    strip(68, 260, [w, 0], [w - 0.34 * side, 0.006], 0x81827c, "gutter");
    strip(a, b, [w, 0], [w, H], concrete, "wall");
    strip(a, b, [out, 0], [out, H + 0.46], 0x908f85, "outside");
    strip(a, b, [w, 0], [out, 0], 0x888985, "base");
    strip(a, b, [out, H + 0.46], [w, H + 0.46], concrete, "roof");
    // Short wing walls taper into the grassy approaches.
    for (const [lo, hi] of [
      [70, a],
      [b, 252],
    ]) {
      const wall = side < 0 ? 3 : 1.5;
      strip(lo, hi, [w, 0], [w, wall], concrete, "retaining");
      strip(lo, hi, [w, wall], [w + side * 7, -0.65], 0x718550, "bank");
      strip(lo, hi, [w, 0], [w, -0.65], 0x898574, "base");
    }
  }
  // Close the sides between the top slab and the excavated earth.
  for (const side of [-1, 1]) {
    strip(
      a,
      b,
      [side * W, H + 0.46],
      [side * (W + 7), -0.65],
      0x718550,
      "bank-cover",
    );
  }
  strip(a, b, [-W, H], [W, H], 0xa3a49d, "ceiling");
  strip(a, b, [-W, H + 0.46], [W, H + 0.46], concrete, "roof");
  // End faces follow the crossfall. Nothing spans the open travel lane.
  for (const s of portals) {
    function face(l: number, r: number, low: number, high: number) {
      const g = new T.BufferGeometry().setFromPoints([
        at(s, l, low),
        at(s, r, low),
        at(s, r, high),
        at(s, l, high),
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
  // Estimated spacing. Baked pools of light keep the lamp budget free.
  const light = new T.MeshBasicMaterial({ color: 0xffefcb });
  light.userData.glow = true;
  const fixture = new T.BoxGeometry(0.24, 0.09, 1.65);
  for (let s = a + 3; s < b; s += 6)
    for (const w of [-2.35, 2.35]) {
      const lamp = new T.Mesh(fixture, light);
      lamp.name = "box-light";
      lamp.position.copy(at(s, w, H - 0.1));
      lamp.lookAt(at(s + 1, w, H - 0.1));
      group.add(lamp);
    }
  return group;
}
