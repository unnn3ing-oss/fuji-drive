// Compare the rendered paving with the player's feet. Include the market
// transition, outside the original junction test rectangle.
import assert from "node:assert/strict";
import * as T from "three/webgpu";
import { gameScene, stack, trianglesIn } from "./scene.mjs";
const { route137Layout } = await import("../src/route137.ts");
// The first 80 m at the deck are a gentle curve. Check both metre-
// sampled traces for the short angular kinks seen from the footway.
const { NORTH } = await import("../src/northdata.ts");
for (const line of [NORTH.walk.inner, NORTH.walk.outer]) {
  for (let i = 1; i < 80; i++) {
    const [a, b] = line[i - 1],
      [x, z] = line[i],
      [c, d] = line[i + 1];
    const u = new T.Vector2(x - a, z - b),
      v = new T.Vector2(c - x, d - z);
    assert(
      Math.abs(u.length() - 1) < 0.02 &&
        u.angleTo(v) < T.MathUtils.degToRad(0.6),
      "kink near " + [x, z],
    );
  }
}
const { scene, road, flow } = gameScene();
const layout = route137Layout(road.paths[0], road.junctions[0]);
const top = stack(
  trianglesIn(
    scene,
    [1480, 275, 1840, 690],
    (o) => o.userData.far || o.isInstancedMesh,
  ).filter(
    ({ mesh }) =>
      mesh.material.userData?.footway || mesh.material.isMeshStandardMaterial,
  ),
);
function check(x, z, walk) {
  const hit = top(x, z)[0];
  assert(
    hit && !!hit.tri.mesh.material.userData.footway === walk,
    "missing surface " + [x, z],
  );
  assert(
    Math.abs(road.ground(new T.Vector3(x, 0, z)) - hit.y) < 0.01,
    "footing " + [x, z],
  );
  return hit.y;
}
check(1499.285, 677.155, true);
check(1539, 623.75, false);
const seam = layout.walkEnd();
for (const t of [0.15, 0.5, 0.85]) {
  let prev;
  for (let d = seam.d - 3; d <= seam.d + 3; d += 0.05) {
    const p = layout.place(d, T.MathUtils.lerp(seam.kerb, seam.outer, t));
    const y = check(p.x, p.z, true);
    if (prev !== undefined)
      assert(Math.abs(prev - y) < 0.025, "step " + [d, t, prev, y]);
    prev = y;
  }
}
for (let d = 260; d < 305; d += 0.25) {
  const { p } = layout.lakeEdge(d);
  const { p: q } = layout.lakeEdge(d + 0.25);
  assert(Math.abs(q.y - p.y) < 0.025, "rail step " + d);
}
console.log("North bridge and market walk ok");

const { checkRamp, driveRamp } = await import("./check-ramp.mjs");
checkRamp(scene, road, flow);
await driveRamp(scene, road);
