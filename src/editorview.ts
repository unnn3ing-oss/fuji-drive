// What the two top-view editors share: the view from above (north up) and the
// road as the game builds it. No DOM.
import { roadNetwork } from "./elevation";
import type { Align } from "./ringalign";
import { roadEdge, roadPoint } from "./network";
import type { Stretch } from "./survey";

export type XZ = [number, number];
/** The map point in the middle of the canvas, and pixels to a metre. */
export type View = { cx: number; cz: number; scale: number };

export const toScreen = (view: View, w: number, h: number, [x, z]: XZ): XZ => [
  w / 2 + (x - view.cx) * view.scale,
  h / 2 + (z - view.cz) * view.scale,
];
export const toWorld = (view: View, w: number, h: number, [x, y]: XZ): XZ => [
  view.cx + (x - w / 2) / view.scale,
  view.cz + (y - h / 2) / view.scale,
];
/** Zooms by `factor`, what lies under `at` staying there. */
export function zoomAt(
  view: View,
  w: number,
  h: number,
  at: XZ,
  factor: number,
  least: number,
  most: number,
) {
  const was = toWorld(view, w, h, at);
  view.scale = Math.min(most, Math.max(least, view.scale * factor));
  view.cx = was[0] - (at[0] - w / 2) / view.scale;
  view.cz = was[1] - (at[1] - h / 2) / view.scale;
}

/** The pavement of the ring and link roads as quads, from the game's own
 * geometry. */
export function roadSurface(
  map: any,
  profile: any,
  stretches: Stretch[],
  align: Align,
) {
  const network = roadNetwork(map, profile, stretches, align);
  const quads: XZ[][] = [];
  for (const path of [network.ring, ...network.links]) {
    const edge = (side: number) =>
      path.pts.map((_, i): XZ => {
        const p = roadPoint(path, i, roadEdge(path, i, side));
        return [p.x, p.z];
      });
    const left = edge(1),
      right = edge(-1);
    for (let i = 0; i + (path.closed ? 0 : 1) < left.length; i++) {
      const j = (i + 1) % left.length;
      quads.push([left[i], left[j], right[j], right[i]]);
    }
  }
  return { ...network, quads };
}

export async function loadRoad() {
  const [map, profile, survey, align] = await Promise.all(
    ["world.json", "profile.json", "ring-survey.json", "ring-align.json"].map(
      async (name) => {
        const res = await fetch(new URL(name, location.href));
        if (!res.ok) throw new Error(`${name}：HTTP ${res.status}`);
        return res.json();
      },
    ),
  );
  const stretches: Stretch[] = survey.stretches;
  return {
    map,
    profile,
    stretches,
    align: align as Align,
    ...roadSurface(map, profile, stretches, align),
  };
}
