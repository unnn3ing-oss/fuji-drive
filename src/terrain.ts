import * as T from "three/webgpu";

/** Height of the far terrain at vertex (i, j) of the 75 m survey grid. */
function vertex(h: Uint16Array, i: number, j: number) {
  const distance = Math.hypot((i * 75 - 30000) * 0.75, j * 75 - 24700);
  return (
    Math.max(-5, h[j * 801 + i] - 838) *
      Math.min(1, Math.max(0, (distance - 2600) / 950)) -
    4
  );
}
const stride = (col: number, row: number) =>
  (col === 3 || col === 4) && (row === 5 || row === 4) ? 1 : 2;

/** Height of the far terrain's mesh over a place, to seat things on it. */
export function farHeight(h: Uint16Array) {
  return (x: number, z: number) => {
    const u = (x + 30000) / 75,
      v = (z + 24000) / 75;
    if (u < 0 || v < 0 || u >= 800 || v >= 800) return -9;
    const s = stride(Math.floor(u / 100), Math.floor(v / 100)),
      i = Math.floor(u / s) * s,
      j = Math.floor(v / s) * s,
      a = (u - i) / s,
      b = (v - j) / s;
    // The two triangles of a PlaneGeometry cell.
    const p = vertex(h, i + s, j),
      q = vertex(h, i, j + s);
    if (a + b <= 1) {
      const o = vertex(h, i, j);
      return o + (p - o) * a + (q - o) * b;
    }
    const o = vertex(h, i + s, j + s);
    return o + (q - o) * (1 - a) + (p - o) * (1 - b);
  };
}

export function terrain(h: Uint16Array) {
  const group = new T.Group();
  for (let row = 0; row < 8; row++)
    for (let col = 0; col < 8; col++) {
      const step = stride(col, row),
        segments = 100 / step;
      const g = new T.PlaneGeometry(7500, 7500, segments, segments).rotateX(
          -Math.PI / 2,
        ),
        p = g.attributes.position,
        colors = [];
      for (let i = 0; i < p.count; i++) {
        const j =
            (row * 100 + Math.floor(i / (segments + 1)) * step) * 801 +
            col * 100 +
            (i % (segments + 1)) * step,
          x = p.getX(i) + col * 7500 - 26250,
          z = p.getZ(i) + row * 7500 - 20250;
        const gi = col * 100 + (i % (segments + 1)) * step,
          gj = row * 100 + Math.floor(i / (segments + 1)) * step;
        const height = h[j],
          slope = (h[j + 1] || height) - (h[j - 1] || height);
        p.setY(i, vertex(h, gi, gj));
        const c = new T.Color(
          height > 3020 + 140 * Math.sin(x / 110) + slope * 1.4
            ? 0xfafaff
            : height > 2020
              ? 0x596682
              : 0x335857,
        );
        c.multiplyScalar(
          Math.max(
            0.44,
            Math.min(1.35, 0.91 + slope / 170 + Math.sin(j * 89) * 0.09),
          ),
        );
        colors.push(c.r, c.g, c.b);
      }
      g.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
      const m = new T.Mesh(g, new T.MeshBasicMaterial({ vertexColors: true }));
      m.userData.far = true;
      m.position.set(col * 7500 - 26250, 0, row * 7500 - 20250);
      group.add(m);
    }
  return group;
}
