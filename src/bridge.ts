import * as T from "three/webgpu";
import { lift } from "./elevation";
import { pavement } from "./roadside";
import { furnish } from "./bridgework";
import {
  signalSite,
  STOP_LINE,
  makePath,
  raiseDeck,
  flat,
  type Path,
} from "./network";
import { trafficModel } from "./traffic";
import { buildExterior } from "./vehicles";
import { roadSign, laneArrow } from "./markings";
import { setback } from "./rules";
const up = new T.Vector3(0, 1, 0),
  forward = new T.Vector3(0, 0, 1);
// 7.4 m of road with a 2 m sidewalk on each side, after street photos.
const EDGE = 5.7;
export function bridgeRoad(
  scene: T.Scene,
  coords: number[][],
  material: T.Material,
  {
    abutments,
    others,
    junctions,
    inLake,
    heights,
    floor,
  }: {
    heights: number[]; // surveyed altitudes along the bridge
    floor: (x: number, z: number) => number;
    abutments: number[][];
    inLake: (x: number, z: number) => boolean;
    others: Path[];
    junctions: T.Vector3[];
  },
) {
  const curve = new T.CatmullRomCurve3(
    coords.map(([x, z]) => new T.Vector3(x, 0, z)),
  );
  const path = makePath(
    "bridge",
    curve.getSpacedPoints(Math.ceil(curve.getLength() / 3)),
  );
  const { pts, side } = path;
  lift(pts, heights);
  const { s, at } = raiseDeck(pts, abutments, true);
  const group = new T.Group();
  scene.add(group);
  group.add(new T.Mesh(pavement(pts, side, false), material));
  const barriers = furnish(group, path, {
    s,
    at,
    others,
    junctions,
    inLake,
    floor,
  });
  // Physics surface: road and both sidewalks in one ribbon.
  const vertices = [],
    triangles = [];
  pts.forEach((p, i) => {
    for (const w of [-EDGE, EDGE])
      vertices.push(...p.clone().addScaledVector(side[i], w).toArray());
    if (i) {
      const k = i * 2;
      triangles.push(k - 2, k, k - 1, k - 1, k, k + 1);
    }
  });
  const collider = {
    vertices: new Float32Array(vertices),
    triangles: new Uint32Array(triangles),
  };
  return { pts, side, path, group, barriers, collider };
}

export function installTraffic(scene, road, origin) {
  const bridge = road.bridge;
  // Only the north junction has a signal; see the OSM control tags.
  const [north, , slipEnd] = road.junctions;
  const at = road.closest(north),
    n = road.pts.length;
  const ringSignals = road.paint.signals.map((index) => ({
    index,
    setback: setback(index, road.paint.crossings, n),
  }));
  const ramp = road.paths[2],
    bypass = road.paths[4];
  const fork = road.closest(bypass.pts[0]),
    join = road.closest(slipEnd);
  const flow = trafficModel(
    road,
    ringSignals,
    origin,
    { from: fork, to: join, direction: 1, pts: bypass.pts },
    { at, bridge, stub: road.paths[3], fork, join, slip: ramp },
  );
  const lamps = [];
  const signalGroup = new T.Group();
  scene.add(signalGroup);
  const steel = new T.MeshLambertMaterial({ color: 0x8b9296 }),
    casing = new T.MeshLambertMaterial({ color: 0x565d63 });
  const lens = new T.CircleGeometry(0.15, 16);
  // The posts at the bridge junction are painted brown, as in street photos.
  const brown = new T.MeshLambertMaterial({ color: 0x6b4535 });
  function signal(from: T.Vector3, node: T.Vector3, onBridge: boolean) {
    const post = node === north ? brown : steel;
    const { dir, stop, head, arm } = signalSite(from, node, road.paths);
    const yaw = Math.atan2(-dir.x, -dir.z);
    // Local +Z faces the driver and local -X is the driver's left.
    const root = new T.Group();
    root.position.copy(head);
    root.rotation.y = yaw;
    const part = (geometry, material, x, y, z) => {
      const mesh = new T.Mesh(geometry, material);
      mesh.position.set(x, y, z);
      root.add(mesh);
      return mesh;
    };
    part(new T.CylinderGeometry(0.11, 0.14, 6, 10), post, -arm, 3, -0.12);
    part(new T.BoxGeometry(arm, 0.1, 0.1), post, -arm / 2, 5.45, -0.12);
    part(new T.BoxGeometry(1.25, 0.45, 0.16), casing, 0, 5.15, 0);
    // Japanese horizontal heads: green left, amber centre, red right.
    for (const [j, phase] of ["green", "amber", "red"].entries()) {
      const x = -0.4 + j * 0.4;
      const lamp = part(
        lens,
        new T.MeshBasicMaterial({ toneMapped: false, fog: false }),
        x,
        5.15,
        0.085,
      );
      part(new T.BoxGeometry(0.34, 0.035, 0.16), casing, x, 5.33, 0.14);
      lamps.push({
        lamp,
        phase,
        onBridge,
        color: [0x1fe8a8, 0xffc020, 0xff2a20][j],
      });
    }
    const line = new T.Mesh(
      new T.BoxGeometry(3.1, 0.012, 0.45),
      new T.MeshBasicMaterial({ color: 0xf4f4ee }),
    );
    line.position.set(stop.x, stop.y + 0.035, stop.z);
    line.rotation.order = "YXZ";
    line.rotation.y = yaw;
    line.rotation.x = Math.atan2(node.y - from.y, STOP_LINE);
    const pair = new T.Group();
    pair.position.copy(node);
    for (const o of [root, line]) o.position.sub(node);
    pair.add(root, line);
    signalGroup.add(pair);
  }
  const back = Math.round(STOP_LINE / 3);
  signal(road.at(at - back), north, false);
  signal(road.at(at + back), north, false);
  signal(bridge.pts[back], north, true);
  for (const { index, setback } of ringSignals)
    for (const [k, direction] of [1, -1].entries())
      signal(
        road.at(index - direction * Math.round(setback[k] / 3)),
        road.at(index),
        false,
      );
  // Lane arrows on the approaches: ring index, travel direction, movements.
  for (const [index, direction, ways] of [
    [at - 9, 1, "S"],
    [at + 9, -1, "LR"],
    [fork - 7, 1, "LS"],
  ] as const) {
    const p = road.at(index),
      way = road
        .at(index + direction)
        .clone()
        .sub(p)
        .normalize();
    const lane = new T.Vector3(way.z, 0, -way.x);
    scene.add(laneArrow(p.clone().addScaledVector(lane, 1.62), way, ways));
  }
  {
    // Bridge approach heading north-east: straight on, or right to the south.
    const p = bridge.pts[9],
      way = bridge.pts[8].clone().sub(p).normalize();
    const lane = new T.Vector3(way.z, 0, -way.x).setY(0).normalize();
    scene.add(laneArrow(p.clone().addScaledVector(lane, 1.62), way, "SR"));
  }
  // Wrong-way warning where the one-way slip leaves and rejoins the ring.
  const slip = road.paths[2].pts,
    travel = slip[1].clone().sub(slip[0]).normalize(),
    exit = slip.length - 4,
    out = slip[exit + 1].clone().sub(slip[exit]).normalize();
  const kerb = (p, way, w) =>
    p.clone().add(new T.Vector3(way.z, 0, -way.x).multiplyScalar(w));
  scene.add(
    roadSign("oneWay", kerb(slip[3], travel, 3.6), travel),
    // Faces drivers who would turn into the slip from its far end.
    roadSign("noEntry", kerb(slip[exit], out, 3.6), out.clone().negate()),
  );
  const cars = flow.cars.map((car, i) => {
    const { group, rearLamps } = buildExterior(car.model, {
      detail: "low",
      paint: [undefined, 0xf0eada, 0x2b3036, 0x8d9296, 0x7d2b22][i % 5],
    });
    scene.add(group);
    return { mesh: group, rearLamps, car };
  });
  function update(view) {
    bridge.group.visible =
      view.distanceToSquared(bridge.pts[Math.floor(bridge.pts.length / 2)]) <
      2500 ** 2;
    for (const pair of signalGroup.children)
      pair.visible = view.distanceToSquared(pair.position) < 500 ** 2;
    road.paint.update(view);
    for (const { lamp, phase, onBridge, color } of lamps)
      lamp.material.color.set(
        flow.phase(onBridge) === phase ? color : 0x252e33,
      );
    for (const { mesh, rearLamps, car } of cars) {
      mesh.visible = view.distanceToSquared(car.pos) < 380 ** 2;
      if (!mesh.visible) continue;
      mesh.position.copy(car.pos);
      const f = car.forward;
      mesh.rotation.order = "YXZ";
      mesh.rotation.y = Math.atan2(-f.x, -f.z);
      mesh.rotation.x = Math.atan2(f.y, Math.hypot(f.x, f.z));
      rearLamps.emissive.set(car.speed < 4 ? 0xff1a10 : 0x330000);
    }
  }
  return { flow, update };
}
