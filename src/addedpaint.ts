// Markings drawn anew with the editor, anywhere on the map. They are a layer of
// their own, over the built-in paint: the road survey does not move them, and
// their height is that of whatever road, paving or ground lies under them.
import type { BufferGeometry } from "three/webgpu";
import * as T from "three/webgpu";
import { junctionAreas, nearRoad, southHeight } from "./junction";
import { inPolygon, type Path } from "./network";
import { buildPaint, orangeCover } from "./paintdraw";
import { drawnApart, type PaintData, type Text } from "./paintdata";
import { pavingHeight } from "./interchange";
import { top } from "./oisaka";

type Height = (x: number, z: number) => number;
/** How far beside a road's centre line its height still counts. */
const BESIDE = 9;
/** Over every layer the built-in paint has. */
const RAISE = 0.025;

/** The height of what a car would stand on. `under` is the road below the
 * bridge: where they cross, paint goes on the bridge. `south` is the south
 * junction's node and `paved` any further paving laid with the junctions. */
export function paintHeight(
  paths: Path[],
  under: Path,
  ground: Height,
  south: { x: number; z: number },
  paved: number[][][] = [],
): Height {
  // The junctions' paving runs smoothly from one road to the next.
  const areas = [...junctionAreas(south), ...paved],
    over = southHeight(paths, south);
  const main = nearRoad(paths),
    below = nearRoad([under]);
  return (x, z) => {
    const special = top(x, z) ?? pavingHeight(x, z);
    if (special !== undefined) return special;
    if (areas.some((a) => inPolygon(x, z, a))) {
      const y = over(x, z);
      if (Number.isFinite(y)) return y;
    }
    for (const look of [main, below]) {
      const road = look(x, z);
      if (road && road.d <= BESIDE) return road.h;
    }
    return ground(x, z);
  };
}

/** The added items alone, as the file has them. */
export const added = (data: PaintData): PaintData => ({
  ...data,
  lines: data.lines.filter(drawnApart),
  shapes: data.shapes.filter(drawnApart),
  texts: data.texts.filter(drawnApart),
  hatches: data.hatches.filter(drawnApart),
});

/** The lines, shapes and hatching as one geometry, and each character as a
 * sheet cut up finely enough to lie on a slope. */
export function addedGeometry(data: PaintData, height: Height) {
  const mine = added(data);
  const raised: Height = (x, z) => height(x, z) + RAISE;
  const built = buildPaint({ ...mine, outside: [] }, raised);
  const covered = orangeCover(data);
  const texts = mine.texts.map((text: Text) => {
    const { at, angle, width, length, char } = text;
    const g = new T.PlaneGeometry(width, length, 2, Math.ceil(length))
      .rotateX(-Math.PI / 2)
      .rotateY(angle)
      .translate(at[0], 0, at[1]);
    const p = g.getAttribute("position");
    for (let i = 0; i < p.count; i++)
      p.setY(i, raised(p.getX(i), p.getZ(i)) + 0.04);
    return { char, geometry: covered(g) as BufferGeometry };
  });
  // The file's orange lines lie over these too, as the editor shows.
  return {
    paint: [built.faded, built.traced, built.edge].map(covered),
    texts,
  };
}
