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
      for (const w of [-half, half])
        edge.push(p.clone().addScaledVector(path.side[i], w));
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
    position.push(p.x, -0.006, p.z);
    uv.push(p.x / 3, p.z / 3);
    color.push(0.73, 0.8, 0.91);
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

/** Diagonal stripes on the centre of a road between two distances. */
export function hatching(path: Path, center: T.Vector3, from = 16, to = 46) {
  const out: T.Matrix4[] = [];
  path.pts.forEach((p, i) => {
    const d = flat(p, center);
    if (d < from || d > to) return;
    const yaw = Math.atan2(-path.side[i].z, path.side[i].x);
    const next = path.pts[i + 1] ?? p;
    for (const t of [0, 0.5]) {
      const q = p.clone().lerp(next, t);
      out.push(
        new T.Matrix4()
          .makeRotationY(yaw + 0.75)
          .scale(new T.Vector3(2.1, 0.008, 0.38))
          .setPosition(q.x, q.y + 0.025, q.z),
      );
    }
  });
  return out;
}

export function junctions(
  scene: T.Scene,
  material: T.Material,
  paths: Path[],
  centers: T.Vector3[],
) {
  const [, bridge, slip, stub] = paths;
  for (const center of centers.slice(0, 2))
    scene.add(new T.Mesh(junctionPad(center, paths, 13), material));
  for (const path of [slip, stub]) {
    const mesh = new T.Mesh(pavement(path.pts, path.side, false), material);
    mesh.position.y = -0.003;
    scene.add(mesh);
  }
  const paint = [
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
