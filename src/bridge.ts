import { nameplate } from "./furniture";
import * as T from "three/webgpu";
import { lift, deckCollider } from "./elevation";
import { roadPavement } from "./roadside";
import { furnish } from "./bridgework";
import { junctionAreas, roadHeight } from "./junction";
import {
  signalSite,
  roadway,
  signalApproaches,
  makePath,
  raiseDeck,
  flat,
  laneAtPoint,
  roadPoint,
  type Path,
} from "./network";
import { inSurvey, surveyedStop } from "./survey";
import { trafficModel, turnSignal } from "./traffic";
import { mount, type LampField } from "./lamps";
import {
  buildExterior,
  extent,
  HEADLAMPS,
  headlampFaces,
  SPECS,
  type ModelId,
} from "./vehicles";
import { roadSign, laneArrow } from "./markings";
import { LINES } from "./roadpaint";
import {
  setback,
  fromSouth,
  NORTH,
  NORTH_STOPS,
  SOUTH,
  SOUTH_AXES,
} from "./rules";
const up = new T.Vector3(0, 1, 0),
  forward = new T.Vector3(0, 0, 1);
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
  group.add(new T.Mesh(roadPavement(path), material));
  const barriers = furnish(group, path, {
    s,
    at,
    others,
    junctions,
    inLake,
    floor,
  });
  const collider = deckCollider(path);
  return { pts, side, path, group, barriers, collider };
}

export function installTraffic(scene, road, origin, field: LampField) {
  const bridge = road.bridge;
  // Only the north junction has a signal; see the OSM control tags.
  const [north, , slipEnd] = road.junctions;
  const at = road.closest(north),
    n = road.pts.length;
  const ringSignals = road.paint.signals.map((index) => ({
    index,
    setback: setback(index, road.paint.crossings, n).map(
      (metres, k) => surveyedStop(road.paths[0], index, k ? -1 : 1) ?? metres,
    ),
  }));
  const ramp = road.paths[2],
    bypass = road.paths[4];
  const fork = road.closest(bypass.pts[0]),
    join = road.closest(slipEnd);
  // Posts keep off the junction surfaces as well as the carriageways.
  const paved = roadway(road.paths, [
    ...junctionAreas(road.junctions[1]),
    ...NORTH.fill,
  ]);
  const flow = trafficModel(
    road.paths[0],
    ringSignals,
    origin,
    { from: fork, to: join, direction: 1, pts: bypass.pts },
    {
      at,
      bridge: bridge.path,
      stub: road.paths[3],
      south: road.junctions[1],
      fork,
      join,
      slip: ramp,
    },
  );
  const surface = roadHeight(road.paths);
  const lamps = [];
  const signalGroup = new T.Group();
  scene.add(signalGroup);
  const steel = new T.MeshLambertMaterial({ color: 0x8b9296 }),
    casing = new T.MeshLambertMaterial({ color: 0x565d63 });
  const lens = new T.CircleGeometry(0.15, 16);
  // The posts at the bridge junction are painted brown, as in street photos.
  const brown = new T.MeshLambertMaterial({ color: 0x6b4535 });
  const crest = new T.ShapeGeometry(
    new T.Shape(
      [
        [-0.75, 0],
        [0.75, 0],
        [0.2, 0.5],
        [-0.2, 0.5],
      ].map(([x, y]) => new T.Vector2(x, y)),
    ),
  );
  const plate = new T.PlaneGeometry(1.7, 0.5),
    named = nameplate("河口湖大橋北", "Kawaguchiko-ohashi Bridge N");
  function signal(approach) {
    const { from, node, heading, width, across, onBridge } = approach;
    const post = node === north ? brown : steel;
    const { dir, stop, head, arm } = signalSite(
      from,
      node,
      road.paths,
      heading,
      (x, z) => paved(x, z, 0.6),
    );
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
    part(
      new T.BoxGeometry(Math.abs(arm), 0.1, 0.1),
      post,
      -arm / 2,
      5.45,
      -0.12,
    );
    part(new T.BoxGeometry(1.25, 0.45, 0.16), casing, 0, 5.15, 0);
    if (post === brown) {
      // The bridge junction's poles: a spike, a crest on the arm and the name.
      part(new T.ConeGeometry(0.12, 0.9, 8), post, -arm, 6.45, -0.12);
      part(crest, post, -arm * 0.6, 5.5, -0.12);
      part(plate, named, -arm * 0.78, 4.85, -0.02);
    }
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
      // Cut into short pieces so it can follow the crown and banking.
      new T.BoxGeometry(
        width,
        0.012,
        LINES.stopLine.width,
        Math.max(1, Math.ceil(width / 0.4)),
      ),
      new T.MeshBasicMaterial({ color: 0xf4f4ee }),
    );
    // across is measured towards the driver's left from the centreline.
    line.position.set(
      stop.x + dir.z * (across - 1.62),
      stop.y + 0.035,
      stop.z - dir.x * (across - 1.62),
    );
    line.rotation.order = "YXZ";
    line.rotation.y = yaw;
    line.name = "stop-line";
    line.updateMatrix();
    const corners = line.geometry.attributes.position,
      corner = new T.Vector3();
    for (let k = 0; k < corners.count; k++) {
      const local = corners.getY(k);
      corner.fromBufferAttribute(corners, k).applyMatrix4(line.matrix);
      corners.setY(k, local + surface(corner.x, corner.z) - stop.y);
    }
    const pair = new T.Group();
    // Nothing is painted where the street photos show no stop line.
    line.visible = width > 0;
    pair.position.copy(node);
    for (const o of [root, line]) o.position.sub(node);
    pair.add(root, line);
    signalGroup.add(pair);
  }
  for (const approach of signalApproaches(
    road.paths[0],
    road.paths[1],
    north,
    at,
    NORTH_STOPS,
    ringSignals,
  )) {
    const row = road.paths[0].pts.indexOf(approach.from);
    // A surveyed line is painted with the rest of its stretch.
    if (row >= 0 && inSurvey(road.paths[0], row)) approach.width = 0;
    signal(approach);
  }
  // Lane arrows on the approaches: ring index, travel direction, movements.
  // The ring leg is one way north with two lanes: an arrow in each.
  for (const [index, direction, ways, across] of [
    [at - 10, 1, "S", 1.62],
    [at + 9, -1, "L", 1.62],
    [at + 9, -1, "R", -1.62],
    [fork - 7, 1, "S", 1.62],
    [fork - 7, 1, "L", 1.62],
  ] as const) {
    const p = road.at(index),
      way = road
        .at(index + direction)
        .clone()
        .sub(p)
        .normalize();
    const row = ((index % n) + n) % n;
    const sectionOffset = laneAtPoint(
      road.paths[0],
      row,
      direction * Math.sign(across),
      index === fork - 7 && ways === "S" ? "forward" : undefined,
    );
    scene.add(
      laneArrow(
        roadPoint(road.paths[0], row, sectionOffset ?? across * direction),
        way,
        ways,
      ),
    );
  }
  // Bridge approach heading north-east: one lane, straight on or right, until
  // it parts into a lane for each.
  for (const [index, w, ways] of [
    [34, -1.62, "SR"],
    [20, -1.62, "S"],
    [20, 1.5, "R"],
    [12, -1.62, "S"],
    [12, 1.5, "R"],
  ] as const) {
    const p = bridge.pts[index],
      way = bridge.pts[index - 1].clone().sub(p).normalize();
    const to = new T.Vector3(way.z, 0, -way.x).setY(0).normalize();
    // Keep the photo-based right-turn pocket inset from the opposing lane.
    const center = laneAtPoint(bridge.path, index, w < 0 ? -1 : 1);
    const across = center === undefined ? w : center - (w > 0 ? 0.12 : 0);
    scene.add(laneArrow(p.clone().addScaledVector(to, -across), way, ways));
  }
  // Signs stand near the junctions and are hidden far from them.
  const signs = new T.Group();
  scene.add(signs);
  // Signs on the island noses at the mouths of the two one-way roads.
  for (const [face, [x, z], [u, v]] of NORTH.signs) {
    const y = road.ground(new T.Vector3(x, 0, z));
    signs.add(
      roadSign(
        face,
        new T.Vector3(x, y, z),
        new T.Vector3(u, 0, v).normalize(),
      ),
    );
  }
  // Crossing signs at the zebra south of the bridge.
  const [, south] = road.junctions;
  for (const way of [1, -1]) {
    // Each stands on the left of the traffic it faces, at the nearest place
    // before the zebra that is clear of the paving.
    const spots = [3, 5, 7, 9, 12, 15, 18].flatMap((back) =>
      Array.from({ length: 80 }, (_, k) =>
        fromSouth(south, [SOUTH.crossing - way * back, way * (4.5 + k * 0.2)]),
      ),
    );
    const spot = spots.find(([x, z]) => !paved(x, z, 0.6));
    if (!spot) continue;
    const [x, z] = spot;
    const [u, v] = SOUTH_AXES.along;
    signs.add(
      roadSign(
        "crossing",
        new T.Vector3(x, road.ground(new T.Vector3(x, 0, z)), z),
        new T.Vector3(u * way, 0, v * way),
      ),
    );
  }
  const cars = flow.cars.map((car, i) => {
    const { group, rearLamps, indicatorLeft, indicatorRight } = buildExterior(
      car.model,
      {
        detail: "low",
        paint: [undefined, 0xf0eada, 0x2b3036, 0x8d9296, 0x7d2b22][i % 5],
      },
    );
    group.name = "vehicle";
    group.rotation.order = "YXZ";
    scene.add(group);
    const { x, y } = HEADLAMPS[car.model];
    return {
      mesh: group,
      rearLamps,
      indicatorLeft,
      indicatorRight,
      car,
      beam: field.install({ pattern: "lowBeam", group: "traffic", spread: x }),
      seat: new T.Vector3(0, y, extent(car.model).front - 0.05),
    };
  });
  // Lit headlamp faces, one mesh for all cars of a model.
  const lit = new T.Group();
  lit.name = "vehicle";
  scene.add(lit);
  const glass = new T.MeshBasicMaterial({
    color: new T.Color(0xfff2d6).multiplyScalar(1.3),
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const headlamps = new Map(
    (Object.keys(SPECS) as ModelId[]).map((id) => {
      const mesh = new T.InstancedMesh(headlampFaces(id), glass, cars.length);
      mesh.frustumCulled = false;
      mesh.visible = false;
      lit.add(mesh);
      return [id, mesh] as const;
    }),
  );
  /** `t` in milliseconds, for the turn signals; `dark` lights the lamps. */
  function update(view, t = 0, dark = false) {
    bridge.group.visible =
      view.distanceToSquared(bridge.pts[Math.floor(bridge.pts.length / 2)]) <
      2500 ** 2;
    for (const pair of signalGroup.children)
      pair.visible = view.distanceToSquared(pair.position) < 500 ** 2;
    road.paint.update(view);
    for (const sign of signs.children)
      sign.visible = view.distanceToSquared(sign.position) < 400 ** 2;
    for (const { lamp, phase, onBridge, color } of lamps)
      lamp.material.color.set(
        flow.phase(onBridge) === phase ? color : 0x252e33,
      );
    for (const mesh of headlamps.values()) mesh.count = 0;
    // Lit lamps must outshine the lens and body in the player's headlights.
    const bright = dark ? 3 : 1;
    for (const [i, each] of cars.entries()) {
      const { mesh, rearLamps, car, beam } = each;
      mesh.visible = view.distanceToSquared(car.pos) < 380 ** 2;
      beam.on = mesh.visible && dark;
      if (!mesh.visible) continue;
      mesh.position.copy(car.pos);
      const f = car.forward;
      mesh.rotation.y = Math.atan2(-f.x, -f.z);
      mesh.rotation.x = Math.atan2(f.y, Math.hypot(f.x, f.z));
      mesh.rotation.z = car.roll;
      const braking = car.speed < 4;
      rearLamps.emissive.set(braking ? 0xff1a10 : dark ? 0xa00000 : 0x330000);
      rearLamps.emissiveIntensity = braking ? bright : 1;
      // Each car blinks in its own time.
      const side = (t + i * 173) % 900 < 450 ? turnSignal(car) : 0;
      each.indicatorLeft.emissive.set(side < 0 ? 0xff8000 : 0);
      each.indicatorRight.emissive.set(side > 0 ? 0xff8000 : 0);
      each.indicatorLeft.emissiveIntensity = bright;
      each.indicatorRight.emissiveIntensity = bright;
      if (!dark) continue;
      mount(beam, mesh, each.seat);
      const faces = headlamps.get(car.model)!;
      faces.setMatrixAt(faces.count++, mesh.matrixWorld);
    }
    for (const mesh of headlamps.values()) {
      mesh.visible = mesh.count > 0;
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
  return { flow, update, cars };
}
