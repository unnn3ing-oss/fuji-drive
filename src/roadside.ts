import * as T from "three/webgpu";

// The matrix's local X axis runs across the road. Each insulator and its
// cable end share one point, including on bends and at the closing span.
export function poleFrame(point: T.Vector3, side: T.Vector3) {
  const center = point.clone().addScaledVector(side, 5).setY(8);
  const arm = new T.Matrix4()
    .makeRotationY(Math.atan2(-side.z, side.x))
    .scale(new T.Vector3(2.2, 0.14, 0.16))
    .setPosition(center);
  const anchors = [-0.86, 0.32, 0.86].map((x) =>
    center.clone().addScaledVector(side, x).setY(8.25),
  );
  return { center, arm, anchors };
}

export function cableSpan(a: T.Vector3, b: T.Vector3) {
  const sag = Math.min(1.25, a.distanceTo(b) * 0.024);
  return Array.from({ length: 13 }, (_, j) => {
    const t = j / 12;
    return a
      .clone()
      .lerp(b, t)
      .addScaledVector(new T.Vector3(0, -1, 0), 4 * t * (1 - t) * sag);
  });
}

export function asphaltMaterial() {
  const load = (kind: string) => {
    const tex = new T.TextureLoader().load("./asphalt_02_" + kind + "_1k.jpg");
    tex.wrapS = tex.wrapT = T.RepeatWrapping;
    tex.anisotropy = 8;
    return tex;
  };
  const map = load("diff");
  map.colorSpace = T.SRGBColorSpace;
  return new T.MeshStandardMaterial({
    map,
    normalMap: load("nor_gl"),
    normalScale: new T.Vector2(0.48, 0.48),
    roughnessMap: load("arm"),
    vertexColors: true,
  });
}

export function pavement(pts: T.Vector3[], side: T.Vector3[], closed = true) {
  const positions = [],
    uv = [],
    colors = [],
    indices = [];
  const widths = [-3.7, -2.55, -1.7, -0.85, 0, 0.85, 1.7, 2.55, 3.7];
  const length = [0];
  for (let i = 0; i < pts.length - (closed ? 0 : 1); i++)
    length.push(length[i] + pts[i].distanceTo(pts[(i + 1) % pts.length]));
  const total = length[length.length - 1];
  // A slight diagonal keeps the same fissure from tracking along the lane.
  const angle = 0.37;
  const across = Math.round((total * Math.sin(angle)) / 3),
    along = Math.round((total * Math.cos(angle)) / 3);
  for (let i = 0; i < length.length; i++) {
    const k = i % pts.length;
    // A duplicate closing row keeps the last triangles from interpolating
    // backwards through thousands of repeats.
    const t = length[i] / total;
    for (const [j, w] of widths.entries()) {
      const p = pts[k].clone().addScaledVector(side[k], w);
      positions.push(p.x, p.y, p.z);
      uv.push(
        (w * Math.cos(angle)) / 3 + t * across,
        t * along - (w * Math.sin(angle)) / 3,
      );
      const wear = Math.abs(w) === 0.85 || Math.abs(w) === 2.55 ? 0.86 : 1;
      const fade =
        wear *
        (0.91 +
          0.07 * Math.sin(0.13 * p.x + 0.09 * p.z) +
          0.05 * Math.sin(0.31 * p.z - 0.42 * p.x));
      colors.push(fade * 0.8, fade * 0.88, fade);
      if (i && j) {
        const b = i * widths.length + j,
          a = b - widths.length;
        indices.push(a - 1, b - 1, a, a, b - 1, b);
      }
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  g.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}
