import { rampFloor } from "./rampway";
// When the car has left the ground it may drive on, and is to be put back.
// Apart from car.ts, so that Node can hold the routes to the game's own rule.
import * as T from "three/webgpu";
import { inPolygon, nearestRoad, tolerance, type Path } from "./network";
import type { GroundModel } from "./elevation";

/** Metres from a centreline that the lanes and their edge lines take up. */
const CARRIAGEWAY = 3.5;

export type Roads = {
  paths: Path[];
  junctions: T.Vector3[];
  model: GroundModel;
};

/**
 * `off`: beyond the ground round the roads, or below it. `safe`: well enough
 * inside to be somewhere to put the car back to. `aside`: away from the lanes
 * of any road, where a kerb or a bank may hold a car that pushes only one way.
 */
export function strayed(p: T.Vector3, road: Roads, southPad: number[][]) {
  const lower = rampFloor(p, true);
  if (lower !== undefined)
    return { off: p.y < lower - 2, safe: p.y >= lower - 0.2, aside: false };
  // The interchange and the tunnel are no path: their own ground decides.
  const floor =
    road.model.laid.beside(p.x, p.z) ?? road.model.tunnel.on(p.x, p.z);
  const near = nearestRoad(p, road.paths),
    aside = near.distance > CARRIAGEWAY;
  if (floor !== undefined) return { off: p.y < floor - 6, safe: true, aside };
  // The south junction's paving reaches farther from a centreline.
  const reach = inPolygon(p.x, p.z, southPad)
    ? 18
    : tolerance(p, road.junctions);
  return {
    off: near.distance > reach || p.y < near.path.pts[near.index].y - 6,
    safe: near.distance < reach - 0.5,
    aside,
  };
}
