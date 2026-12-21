import * as T from "three/webgpu";
export function terrain(h: Uint16Array) {
  const group = new T.Group();
  for (let row = 0; row < 8; row++)
    for (let col = 0; col < 8; col++) {
      const step = (col === 3 || col === 4) && (row === 5 || row === 4) ? 1 : 2,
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
        const height = h[j],
          slope = (h[j + 1] || height) - (h[j - 1] || height);
        const distance = Math.hypot(x * 0.75, z - 700);
        const y =
          Math.max(-5, height - 838) *
          Math.min(1, Math.max(0, (distance - 2600) / 950));
        p.setY(i, y - 4);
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
      m.position.set(col * 7500 - 26250, 0, row * 7500 - 20250);
      group.add(m);
    }
  return group;
}
