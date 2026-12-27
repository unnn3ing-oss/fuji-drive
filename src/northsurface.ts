// Keep the walking camera on the visible triangles at the north junction
// and the transition to the surveyed walk by the market.
import * as T from "three/webgpu";
import { drawnHeight } from "./ground";
import { inPolygon } from "./network";
import { NORTH } from "./rules";

export function northSurface(
  scene: T.Scene,
  asphalt: T.Material,
  fallback: (p: T.Vector3) => number,
) {
  const inside = (x: number, z: number) =>
    x > 1460 && x < 1850 && z > 260 && z < 720;
  const land: number[] = [];
  const v = new T.Vector3();
  scene.traverse((obj) => {
    if (!(obj instanceof T.Mesh) || obj instanceof T.InstancedMesh) return;
    const mat = obj.material;
    if (mat !== asphalt && !mat.userData?.footway) return;
    obj.updateWorldMatrix(true, false);
    const g = obj.geometry,
      pos = g.getAttribute("position"),
      ids = g.index;
    for (let k = 0; k < (ids?.count ?? pos.count); k += 3) {
      v.fromBufferAttribute(pos, ids ? ids.getX(k) : k).applyMatrix4(
        obj.matrixWorld,
      );
      if (!inside(v.x, v.z)) continue;
      land.push(v.x, v.y, v.z);
      for (let j = 1; j < 3; j++) {
        v.fromBufferAttribute(pos, ids ? ids.getX(k + j) : k + j).applyMatrix4(
          obj.matrixWorld,
        );
        land.push(v.x, v.y, v.z);
      }
    }
  });
  const surface = drawnHeight([{ land }]);
  const raised = [...NORTH.islands, NORTH.gravel];
  return (p: T.Vector3) => {
    if (inside(p.x, p.z) && !raised.some((poly) => inPolygon(p.x, p.z, poly))) {
      const y = surface(p.x, p.z);
      if (y !== undefined) return y;
    }
    return fallback(p);
  };
}
