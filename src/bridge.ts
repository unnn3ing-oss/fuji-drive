import * as T from "three/webgpu";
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
  }: {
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
  const { s, at } = raiseDeck(pts, abutments);
  const group = new T.Group();
  scene.add(group);
  group.add(new T.Mesh(pavement(pts, side, false), material));
  const barriers = furnish(group, path, { s, at, others, junctions, inLake });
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
  const junctions = [road.closest(north)];
  const flow = trafficModel(road, junctions, origin, {
    from: junctions[0],
    to: road.closest(slipEnd),
    direction: 1,
    pts: road.paths[2].pts,
  });
  const lamps = [];
  const signalGroup = new T.Group();
  scene.add(signalGroup);
  const steel = new T.MeshLambertMaterial({ color: 0x8b9296 }),
    casing = new T.MeshLambertMaterial({ color: 0x565d63 });
  const lens = new T.CircleGeometry(0.15, 16);
  function signal(from: T.Vector3, onBridge: boolean) {
    const { dir, stop, head, arm } = signalSite(from, north, road.paths);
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
    part(new T.CylinderGeometry(0.11, 0.14, 6, 10), steel, -arm, 3, -0.12);
    part(new T.BoxGeometry(arm, 0.1, 0.1), steel, -arm / 2, 5.45, -0.12);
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
    line.rotation.y = yaw;
    signalGroup.add(root, line);
  }
  const at = junctions[0],
    back = Math.round(STOP_LINE / 3);
  signal(road.at(at - back), false);
  signal(road.at(at + back), false);
  signal(bridge.pts[back], true);
  const cars = flow.cars.map((car, i) => {
    const { group, rearLamps } = buildExterior(car.model, {
      detail: "low",
      paint: [undefined, 0xf0eada, 0x2b3036, 0x8d9296, 0x7d2b22][i % 5],
    });
    scene.add(group);
    return { mesh: group, rearLamps, car };
  });
  function update(view) {
    signalGroup.visible = bridge.group.visible =
      view.distanceToSquared(bridge.pts[Math.floor(bridge.pts.length / 2)]) <
      2500 ** 2;
    for (const { lamp, phase, onBridge, color } of lamps)
      lamp.material.color.set(
        flow.phase(onBridge) === phase ? color : 0x252e33,
      );
    for (const { mesh, rearLamps, car } of cars) {
      mesh.visible = view.distanceToSquared(car.pos) < 380 ** 2;
      if (!mesh.visible) continue;
      mesh.position.copy(car.pos);
      mesh.rotation.y = Math.atan2(-car.forward.x, -car.forward.z);
      rearLamps.emissive.set(car.speed < 4 ? 0xff1a10 : 0x330000);
    }
  }
  return { flow, update };
}
