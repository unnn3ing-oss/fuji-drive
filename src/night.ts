/**
 * Surfaces that were painted unlit keep that exact look by day, and fade into
 * lit surfaces as the sun goes down, so lamps can pick them out at night.
 * The far landscape, which no lamp reaches, only dims.
 */
import * as T from "three/webgpu";
import { diffuseColor, mix, uniform, vec3 } from "three/tsl";
import { retro } from "./lamps";

/** 1 by day, 0 once the sun is well down. */
export const daylight = uniform(1);

class Surface extends T.MeshLambertNodeMaterial {
  setupLighting(builder: any): any {
    const lit = (super.setupLighting as any)(builder);
    return mix(lit, diffuseColor.rgb, daylight);
  }
}
class Far extends T.MeshBasicNodeMaterial {
  setupLighting(builder: any): any {
    const flat = (super.setupLighting as any)(builder);
    return flat.mul(mix(vec3(0.05, 0.065, 0.11), vec3(1), daylight));
  }
}

const KEPT = [
  "name",
  "map",
  "vertexColors",
  "transparent",
  "opacity",
  "alphaTest",
  "side",
  "toneMapped",
  "fog",
  "depthWrite",
  "polygonOffset",
  "polygonOffsetFactor",
  "polygonOffsetUnits",
] as const;

/**
 * Swap every unlit material under root, except lamps and screens (userData.glow
 * or toneMapped off). Meshes marked userData.far only dim.
 */
export function nightfall(root: T.Object3D) {
  const made = new Map<T.Material, T.Material>();
  root.traverse((o) => {
    const mesh = o as T.Mesh;
    const old = mesh.material as T.MeshBasicMaterial | undefined;
    if (!old || Array.isArray(old)) return;
    if (old.type !== "MeshBasicMaterial") return;
    if (old.userData.glow || !old.toneMapped) return;
    let next = made.get(old);
    if (!next) {
      const material = mesh.userData.far ? new Far() : new Surface();
      for (const key of KEPT) (material as any)[key] = old[key];
      material.color.copy(old.color);
      if (old.userData.retro) retro(material);
      made.set(old, (next = material));
    }
    mesh.material = next;
  });
}
