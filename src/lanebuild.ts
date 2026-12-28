// The traffic model without the game's scene, from the same data and in the
// same way as world.ts and bridge.ts make it: for the AI route editor and the
// lane checks. tools/check-airoutes.mjs holds it to the game's, point for point.
import * as T from "three/webgpu";
import ROUTES from "./road-data/ai-routes.json" with { type: "json" };
import { validate, type Route } from "./airoutesdata";
import type { RoadEdits } from "./roadeditsdata";
import { lift, roadNetwork } from "./elevation";
import { flat, makePath, raiseDeck } from "./network";
import { CROSSINGS, SIGNALS, setback } from "./rules";
import { surveyedStop, type Stretch } from "./survey";
import { trafficModel } from "./traffic";

/** The routes saved in the project. */
export const projectRoutes = () => validate(ROUTES).routes;

export function buildRoads(
  map: any,
  profile: any,
  stretches: Stretch[],
  edits?: RoadEdits, // road widths, if not the ones the game has
) {
  const network = roadNetwork(map, profile, stretches, edits);
  const curve = new T.CatmullRomCurve3(
    map.bridge.map(([x, z]: number[]) => new T.Vector3(x, 0, z)),
  );
  const bridge = makePath(
    "bridge",
    curve.getSpacedPoints(Math.ceil(curve.getLength() / 3)),
  );
  lift(bridge.pts, profile.paths.bridge);
  raiseDeck(bridge.pts, map.abutments);
  const { ring, links, centers, problems } = network;
  const paths = [ring, bridge, ...links];
  return { ring, bridge, links, centers, paths, map, problems };
}
export type Roads = ReturnType<typeof buildRoads>;

export function buildFlow(
  roads: Roads,
  routes: Route[] = projectRoutes(),
  force = false,
) {
  const { ring, bridge, links, centers, map } = roads,
    [slip, stub, bypass] = links,
    n = ring.pts.length;
  const closest = (p: any) =>
    ring.pts.reduce(
      (b, q, i) => (flat(q, p) < flat(ring.pts[b], p) ? i : b),
      0,
    );
  const at = ([x, z]: number[]) => closest({ x, z });
  const node = closest(centers[0]);
  return trafficModel(
    ring,
    SIGNALS.map((p) => {
      const index = at(p);
      const crossings = CROSSINGS.map(at);
      return {
        index,
        setback: setback(index, crossings, n).map(
          (metres, k) =>
            surveyedStop(ring, index, k ? -1 : 1) ?? Math.round(metres / 3) * 3,
        ),
      };
    }),
    closest({ x: -384, z: -321 }),
    {
      from: closest(bypass.pts[0]),
      to: closest(slip.pts.at(-1)!),
      direction: 1,
      pts: bypass.pts,
      road: bypass,
    },
    {
      at: node,
      bridge,
      stub,
      fork: closest(bypass.pts[0]),
      south: { x: map.nodes[1].x, z: map.nodes[1].z },
      join: closest(slip.pts.at(-1)!),
      slip,
    },
    routes,
    force,
  );
}
