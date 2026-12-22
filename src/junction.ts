// Surfaces and paint where the bridge meets the lakeshore roads. Layout read
// from GSI aerial photos: hatched medians, and no zebra crossings.
import * as T from "three/webgpu";
import { flat, type Path } from "./network";
import { pavement } from "./roadside";

const half = 3.7;

/** Fills the corners between the roads that meet at a junction. */
export function junctionPad(center: T.Vector3, paths: Path[], radius: number) {
  const edge: T.Vector3[] = [];
  for (const path of paths)
    path.pts.forEach((p, i) => {
      if (Math.abs(flat(p, center) - radius) > 1.6) return;
      for (const w of [-half, half]) {
        const q = p.clone().addScaledVector(path.side[i], w);
        // A corner inside another road's surface would notch the outline.
        const buried = paths.some(
          (other) => other !== path && other.pts.some((o) => flat(o, q) < 3.4),
        );
        if (!buried) edge.push(q);
      }
    });
  edge.sort(
    (a, b) =>
      Math.atan2(a.z - center.z, a.x - center.x) -
      Math.atan2(b.z - center.z, b.x - center.x),
  );
  const all = [center, ...edge],
    position = [],
    uv = [],
    color = [],
    index = [];
  for (const p of all) {
    position.push(p.x, p.y - 0.006, p.z);
    uv.push(p.x / 3, p.z / 3);
    color.push(0.93, 0.93, 0.93);
  }
  for (let i = 0; i < edge.length; i++)
    index.push(0, ((i + 1) % edge.length) + 1, i + 1);
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(position, 3));
  g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  g.setAttribute("color", new T.Float32BufferAttribute(color, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

export const HATCH = [16, 46]; // metres from the junction node

/** A narrow hatched median between two solid lines; lanes stay clear. */
export function hatching(path: Path, center: T.Vector3) {
  const out: T.Matrix4[] = [];
  const mark = (p: T.Vector3, yaw: number, w: number, l: number) =>
    out.push(
      new T.Matrix4().compose(
        new T.Vector3(p.x, p.y + 0.025, p.z),
        new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), yaw),
        new T.Vector3(w, 0.008, l),
      ),
    );
  for (let i = 0; i < path.pts.length - 1; i++) {
    const p = path.pts[i],
      next = path.pts[i + 1];
    const d = flat(p, center);
    if (d < HATCH[0] || d > HATCH[1]) continue;
    const yaw = Math.atan2(-path.side[i].z, path.side[i].x);
    for (const t of [0, 0.5])
      mark(p.clone().lerp(next, t), yaw + 0.75, 1.2, 0.2);
    for (const w of [-0.5, 0.5]) {
      const a = p.clone().addScaledVector(path.side[i], w),
        b = next.clone().addScaledVector(path.side[i + 1], w);
      mark(
        a.clone().lerp(b, 0.5),
        Math.atan2(b.x - a.x, b.z - a.z),
        0.12,
        a.distanceTo(b),
      );
    }
  }
  return out;
}

/**
 * Dashed guide lines carrying each centre line through the north junction, and
 * the hatched wedge between them on the bridge side, as in the aerial photo.
 */
export function guides(ring: Path, bridge: Path, center: T.Vector3) {
  const out: T.Matrix4[] = [];
  const n = ring.pts.length;
  let node = 0;
  ring.pts.forEach((p, i) => {
    if (flat(p, center) < flat(ring.pts[node], center)) node = i;
  });
  const deck = bridge.pts[4];
  const arm = (k: number) => ring.pts[(node + k + n) % n];
  // The arm most nearly opposite the bridge is the straight road.
  const bend = (p: T.Vector3) =>
    p.clone().sub(center).normalize().dot(deck.clone().sub(center).normalize());
  const [straight, turn] =
    bend(arm(4)) < bend(arm(-4)) ? [arm(4), arm(-4)] : [arm(-4), arm(4)];
  const curve = (end: T.Vector3) =>
    new T.QuadraticBezierCurve3(deck, center, end);
  const main = curve(straight),
    branch = curve(turn);
  const bar = (a: T.Vector3, b: T.Vector3, width: number) => {
    const middle = a.clone().lerp(b, 0.5);
    middle.y += 0.026;
    out.push(
      new T.Matrix4().compose(
        middle,
        new T.Quaternion().setFromAxisAngle(
          new T.Vector3(0, 1, 0),
          Math.atan2(b.x - a.x, b.z - a.z),
        ),
        new T.Vector3(width, 0.008, a.distanceTo(b)),
      ),
    );
  };
  for (const c of [main, branch]) {
    const steps = Math.round(c.getLength() / 1.5);
    for (let i = 0; i < steps; i += 2)
      bar(c.getPointAt(i / steps), c.getPointAt((i + 1) / steps), 0.12);
  }
  for (let t = 0.04; t < 0.6; t += 0.05) {
    const a = main.getPoint(t),
      b = branch.getPoint(t + 0.04),
      gap = a.distanceTo(b);
    if (gap < 0.7 || gap > 4) continue;
    bar(a.clone().lerp(b, 0.1), a.clone().lerp(b, 0.9), 0.3);
  }
  return out;
}

export function junctions(
  scene: T.Scene,
  material: T.Material,
  paths: Path[],
  centers: T.Vector3[],
) {
  const [ring, bridge, slip, stub, bypass] = paths;
  for (const center of centers.slice(0, 2))
    scene.add(new T.Mesh(junctionPad(center, paths, 13), material));
  for (const path of [slip, stub, bypass]) {
    const mesh = new T.Mesh(pavement(path.pts, path.side, false), material);
    mesh.position.y = -0.003;
    scene.add(mesh);
  }
  const paint = [
    ...guides(ring, bridge, centers[0]),
    ...hatching(bridge, centers[0]),
    ...hatching(bridge, centers[1]),
    ...hatching(stub, centers[1]),
  ];
  const mesh = new T.InstancedMesh(
    new T.BoxGeometry(),
    new T.MeshBasicMaterial({ color: 0xf9f4dc }),
    paint.length,
  );
  paint.forEach((m, i) => mesh.setMatrixAt(i, m));
  scene.add(mesh);
}
