// All the built-in markings, without the world round them: for the editor. It
// runs the game's own painting, with no ground under it, so what it gives has
// the ids and forms the game's does (tools/check-paintedits.mjs holds it to
// that); heights are not to be used.
import * as T from "three/webgpu";
import { bridgeRoad } from "./bridge";
import { roadNetwork, type Profile } from "./elevation";
import { museumAreas, museumPaint } from "./interchange";
import { junctionAreas, junctions } from "./junction";
import { markings } from "./markings";
import { corridor, oisaka } from "./oisaka";
import { beginPaint, endPaint } from "./paintrecord";
import { buildRamp } from "./rampway";
import { ringPaint } from "./ringpaint";
import { route137Layout } from "./route137";
import { southJunction } from "./south";
import { surveyLetters, surveyPaint } from "./sidewalks";
import type { Stretch } from "./survey";
import type { Align } from "./ringalign";

export function collectPaint(
  map: any,
  profile: Profile,
  stretches: Stretch[],
  align: Align,
) {
  beginPaint([], true);
  const scene = new T.Scene(),
    plain = new T.MeshBasicMaterial();
  const { ring, links, centers } = roadNetwork(map, profile, stretches, align);
  // As world.ts finds it, heights and all.
  const closest = (p: T.Vector3Like) => {
    let best = Infinity,
      id = 0;
    ring.pts.forEach((v, i) => {
      const d = v.distanceToSquared(p as T.Vector3);
      if (d < best) [best, id] = [d, i];
    });
    return id;
  };
  const bridge = bridgeRoad(scene, map.bridge, plain, {
    heights: profile.paths.bridge,
    floor: () => 0,
    abutments: map.abutments,
    inLake: () => false,
    others: [ring, ...links],
    junctions: centers,
  });
  const paths = [ring, bridge.path, ...links];
  junctions(scene, plain, plain, paths, centers);
  museumPaint();
  surveyPaint(ring);
  surveyLetters(ring);
  const { crossings } = markings(scene, ring, closest);
  const r137 = route137Layout(ring, centers[0]);
  ringPaint({
    ring,
    paths,
    centers,
    areas: [
      ...junctionAreas(centers[1]),
      r137.outline,
      ...museumAreas(),
      corridor(),
    ],
    r137,
    crossings,
    closest,
  });
  oisaka(() => 0);
  buildRamp(plain);
  southJunction(
    scene,
    centers[1],
    () => 0,
    () => false,
  );
  return endPaint();
}
