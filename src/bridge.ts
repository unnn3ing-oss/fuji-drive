import * as T from "three/webgpu";
import { HATCH } from "./junction";
import { pavement } from "./roadside";
import {
  signalSite,
  STOP_LINE,
  makePath,
  raiseDeck,
  railSegments,
  flat,
  WATER_Y,
  type Path,
} from "./network";
import { trafficModel } from "./traffic";
const up = new T.Vector3(0, 1, 0),
  forward = new T.Vector3(0, 0, 1);
// The deck is 7.4 m of road plus a 2 m sidewalk on the north-west side.
const WALK = -5.7;
export function bridgeRoad(
  scene: T.Scene,
  coords: number[][],
  material: T.Material,
  {
    abutments,
    inLake,
    others,
    junctions,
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
  const surface = pavement(pts, side, false);
  group.add(new T.Mesh(surface, material));
  const lists = {
    concrete: [] as T.Matrix4[],
    steel: [] as T.Matrix4[],
    paint: [] as T.Matrix4[],
  };
  const barriers = [];
  function beam(a, b, y, w, h, list: T.Matrix4[]) {
    const dir = b.clone().sub(a),
      length = dir.length();
    const q = new T.Quaternion().setFromUnitVectors(forward, dir.normalize());
    const mid = a.clone().lerp(b, 0.5);
    mid.y += y;
    list.push(
      new T.Matrix4().compose(mid, q, new T.Vector3(w, h, length + 0.02)),
    );
    return { p: mid, q, length };
  }
  const offset = (i: number, w: number) =>
    pts[i].clone().addScaledVector(side[i], w);
  const open = (p: T.Vector3) => junctions.some((j) => flat(j, p) < 16);
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i],
      b = pts[i + 1];
    if (!open(a) && !open(b)) {
      // Sidewalk slab, girder, and markings.
      beam(
        offset(i, -4.7),
        offset(i + 1, -4.7),
        -0.07,
        2,
        0.14,
        lists.concrete,
      );
      // The centre line stops where the median is hatched.
      const hatched = junctions.some((j) => {
        const d = flat(j, a);
        return d >= HATCH[0] - 2 && d <= HATCH[1] + 1;
      });
      if (i % 3 === 0 && !hatched) beam(a, b, 0.023, 0.13, 0.01, lists.paint);
      for (const w of [-3.25, 3.25])
        beam(offset(i, w), offset(i + 1, w), 0.022, 0.12, 0.01, lists.paint);
    }
    // Girder over water, embankment walls on land. Both sit outside the paved
    // width: a solid box just under the asphalt flickered through it.
    const wet = inLake((a.x + b.x) / 2, (a.z + b.z) / 2),
      deck = (a.y + b.y) / 2,
      depth = wet ? Math.min(1.6, deck) : deck + 0.3;
    if (deck > 0.4) {
      for (const w of [WALK - 0.1, 3.8])
        beam(
          offset(i, w),
          offset(i + 1, w),
          -depth / 2 - 0.01,
          0.2,
          depth,
          lists.concrete,
        );
      if (wet)
        beam(
          offset(i, -1),
          offset(i + 1, -1),
          -depth,
          9.4,
          0.2,
          lists.concrete,
        );
    }
  }
  for (const w of [WALK, -3.65, 3.65])
    for (const [a, b] of railSegments(path, w, others, junctions)) {
      barriers.push(beam(a, b, 0.8, 0.12, 0.14, lists.steel));
      beam(
        a,
        a.clone().add(forward.clone().multiplyScalar(0.11)),
        0.42,
        0.11,
        0.84,
        lists.steel,
      );
    }
  // Four piers, spaced evenly between the abutments.
  for (let k = 1; k <= 4; k++) {
    const d = at[0] + ((at[1] - at[0]) * k) / 5;
    const i = s.findIndex((v) => v >= d);
    const top = pts[i].y - 1.6,
      height = top - WATER_Y + 2;
    lists.concrete.push(
      new T.Matrix4().compose(
        new T.Vector3(pts[i].x, top - height / 2, pts[i].z).addScaledVector(
          side[i],
          -1,
        ),
        new T.Quaternion().setFromAxisAngle(
          up,
          Math.atan2(-side[i].z, side[i].x),
        ),
        new T.Vector3(7, height, 3),
      ),
    );
  }
  for (const [name, list] of Object.entries(lists)) {
    const mesh = new T.InstancedMesh(
      new T.BoxGeometry(),
      new T.MeshLambertMaterial({
        color: { concrete: 0xa9a8a0, steel: 0x9cabad, paint: 0xf9f4dc }[name],
      }),
      list.length,
    );
    list.forEach((m, i) => mesh.setMatrixAt(i, m));
    group.add(mesh);
  }
  // Physics surface: road and sidewalk in one ribbon.
  const vertices = [],
    triangles = [];
  pts.forEach((p, i) => {
    for (const w of [WALK, 3.7]) vertices.push(...offset(i, w).toArray());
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
  const dark = new T.MeshLambertMaterial({ color: 0x27313b }),
    steel = new T.MeshLambertMaterial({ color: 0x8b9296 }),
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
    const mesh = new T.Group();
    const body = new T.MeshLambertMaterial({
      color: [0xc44d32, 0xf0eada, 0x397398, 0x929796, 0x372f39][i % 5],
    });
    function part(x, y, z, w, h, l, m) {
      const p = new T.Mesh(new T.BoxGeometry(w, h, l), m);
      p.position.set(x, y, z);
      mesh.add(p);
      return p;
    }
    part(0, 0.53, 0, 1.73, 0.73, 4.05, body);
    part(0, 1.13, 0.16, 1.53, 0.55, 2.48, dark);
    part(0, 1.44, 0.16, 1.6, 0.1, 2.55, body);
    const rear = new T.MeshBasicMaterial({ color: 0xb62927 });
    for (const s of [-1, 1]) {
      part(s * 0.61, 0.68, 2.04, 0.37, 0.15, 0.05, rear);
      part(
        s * 0.61,
        0.68,
        -2.04,
        0.37,
        0.15,
        0.05,
        new T.MeshBasicMaterial({ color: 0xffefca }),
      );
      for (const z of [-1.28, 1.28]) {
        const wheel = new T.Mesh(
          new T.CylinderGeometry(0.305, 0.305, 0.24, 12),
          dark,
        );
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(s * 0.79, 0.3, z);
        mesh.add(wheel);
      }
    }
    scene.add(mesh);
    return { mesh, rear, car };
  });
  function update(view) {
    signalGroup.visible = bridge.group.visible =
      view.distanceToSquared(bridge.pts[Math.floor(bridge.pts.length / 2)]) <
      2500 ** 2;
    for (const { lamp, phase, onBridge, color } of lamps)
      lamp.material.color.set(
        flow.phase(onBridge) === phase ? color : 0x252e33,
      );
    for (const { mesh, rear, car } of cars) {
      mesh.visible = view.distanceToSquared(car.pos) < 380 ** 2;
      if (!mesh.visible) continue;
      mesh.position.copy(car.pos);
      mesh.rotation.y = Math.atan2(-car.forward.x, -car.forward.z);
      rear.color.set(car.speed < 4 ? 0xff3920 : 0xb62927);
    }
  }
  return { flow, update };
}
