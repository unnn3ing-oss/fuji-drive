import { LEGACY_HALF_WIDTH } from "./crosssection";
import { roadPoint, pavementOffsets, type Path } from "./network";
import * as T from "three/webgpu";

// The matrix's local X axis runs across the road. Each insulator and its
// cable end share one point, including on bends and at the closing span.
export function poleFrame(point: T.Vector3, side: T.Vector3) {
  const center = point.clone().addScaledVector(side, 5);
  center.y += 8;
  const arm = new T.Matrix4()
    .makeRotationY(Math.atan2(-side.z, side.x))
    .scale(new T.Vector3(2.2, 0.14, 0.16))
    .setPosition(center);
  const anchors = [-0.86, 0.32, 0.86].map((x) =>
    center
      .clone()
      .addScaledVector(side, x)
      .setY(point.y + 8.25),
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

/** Dark open-graded (drainage) asphalt: fine aggregate and pores, no cracks. */
export function asphaltMaterial() {
  const size = 512; // one tile covers 3 m
  let seed = 9;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const height = new Float32Array(size * size).fill(0.15),
    shade = new Float32Array(size * size).fill(17);
  // Stones about 13 mm across, packed loosely so pores show between them.
  for (let n = 0; n < 34000; n++) {
    const x = random() * size,
      y = random() * size,
      r = 1 + random() * 1.5,
      tone = 34 + random() * 34 + (random() < 0.02 ? 45 : 0);
    for (let dy = -3; dy <= 3; dy++)
      for (let dx = -3; dx <= 3; dx++) {
        const px = Math.floor(x + dx),
          py = Math.floor(y + dy),
          d = Math.hypot(px + 0.5 - x, py + 0.5 - y) / r;
        if (d > 1) continue;
        const k = ((py + size) % size) * size + ((px + size) % size);
        height[k] = 1 - 0.45 * d * d;
        shade[k] = tone;
      }
  }
  const color = new Uint8Array(size * size * 4),
    normal = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const k = y * size + x,
        h = (i: number, j: number) =>
          height[((j + size) % size) * size + ((i + size) % size)];
      const nx = (h(x - 1, y) - h(x + 1, y)) * 0.8,
        ny = (h(x, y - 1) - h(x, y + 1)) * 0.8,
        l = Math.hypot(nx, ny, 1);
      color.set([shade[k], shade[k] + 1, shade[k] + 3, 255], k * 4);
      normal.set(
        [(nx / l) * 127 + 128, (ny / l) * 127 + 128, (1 / l) * 127 + 128, 255],
        k * 4,
      );
    }
  const texture = (data: Uint8Array) => {
    const t = new T.DataTexture(data, size, size);
    t.wrapS = t.wrapT = T.RepeatWrapping;
    t.magFilter = T.LinearFilter;
    t.minFilter = T.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    t.needsUpdate = true;
    return t;
  };
  const map = texture(color);
  map.colorSpace = T.SRGBColorSpace;
  return new T.MeshStandardMaterial({
    map,
    normalMap: texture(normal),
    normalScale: new T.Vector2(0.6, 0.6),
    roughness: 0.96,
    metalness: 0,
    vertexColors: true,
  });
}

export function pavement(
  pts: T.Vector3[],
  side: T.Vector3[],
  closed = true,
  half = LEGACY_HALF_WIDTH,
  path?: Path,
) {
  const positions = [],
    uv = [],
    colors = [],
    indices = [];
  const widths = [-3.7, -2.55, -1.7, -0.85, 0, 0.85, 1.7, 2.55, 3.7].map(
    (w) => (w * half) / 3.7,
  );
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
    const offsets = path ? pavementOffsets(path, k) : widths;
    for (const [j, w] of offsets.entries()) {
      const p = path
        ? roadPoint(path, k, w)
        : pts[k].clone().addScaledVector(side[k], w);
      positions.push(p.x, p.y, p.z);
      uv.push(
        (w * Math.cos(angle)) / 3 + t * across,
        t * along - (w * Math.sin(angle)) / 3,
      );
      // The wheel tracks, by their place in the row where the width changed.
      const tracked = path?.edited?.has(k)
        ? j % 2 === 1
        : Math.abs(w) === 0.85 || Math.abs(w) === 2.55;
      const wear = tracked ? 0.86 : 1;
      const fade =
        wear *
        (0.91 +
          0.07 * Math.sin(0.13 * p.x + 0.09 * p.z) +
          0.05 * Math.sin(0.31 * p.z - 0.42 * p.x));
      colors.push(fade, fade, fade);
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

/** Render the pavement using the cross section of each sampled path row. */
export function roadPavement(path: Path) {
  return pavement(path.pts, path.side, path.closed, LEGACY_HALF_WIDTH, path);
}
