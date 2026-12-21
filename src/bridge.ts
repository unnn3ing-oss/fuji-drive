import * as T from "three/webgpu";
import { pavement } from "./roadside";
import { trafficModel } from "./traffic";
const up = new T.Vector3(0, 1, 0);
export function bridgeRoad(
  scene: T.Scene,
  coords: number[][],
  material: T.Material,
) {
  const curve = new T.CatmullRomCurve3(
    coords.map(([x, z]) => new T.Vector3(x, 0.012, z)),
  );
  const pts = curve.getSpacedPoints(Math.ceil(curve.getLength() / 3));
  const side = pts.map((p, i) =>
    curve.getTangentAt(i / (pts.length - 1)).applyAxisAngle(up, Math.PI / 2),
  );
  const group = new T.Group();
  scene.add(group);
  group.add(new T.Mesh(pavement(pts, side, false), material));
  const beams = [],
    paint = [],
    posts = [],
    barriers = [];
  function beam(a, b, y, w, h, list) {
    const mid = a.clone().lerp(b, 0.5).setY(y),
      angle = Math.atan2(b.x - a.x, b.z - a.z),
      length = a.distanceTo(b) + 0.02;
    list.push(
      new T.Matrix4()
        .makeRotationY(angle)
        .scale(new T.Vector3(w, h, length))
        .setPosition(mid),
    );
    if (list === beams) barriers.push({ p: mid, angle, length });
  }
  for (let i = 4; i < pts.length - 5; i++) {
    beam(pts[i], pts[i + 1], -0.195, 7.39, 0.4, posts);
    if (i % 3 === 0) beam(pts[i], pts[i + 1], 0.035, 0.13, 0.01, paint);
    for (const s of [-1, 1]) {
      const offset = (j, w) => pts[j].clone().addScaledVector(side[j], w * s);
      beam(offset(i, 3.25), offset(i + 1, 3.25), 0.034, 0.12, 0.01, paint);
      if (i < 50 || i > pts.length - 40) continue;
      const a = offset(i, 3.61),
        b = offset(i + 1, 3.61);
      beam(a, b, 0.78, 0.15, 0.14, beams);
      posts.push(
        new T.Matrix4().makeScale(0.12, 1.14, 0.12).setPosition(a.setY(0.24)),
      );
    }
  }
  for (const list of [beams, paint, posts]) {
    const mesh = new T.InstancedMesh(
      new T.BoxGeometry(),
      new T.MeshLambertMaterial({
        color: list === paint ? 0xf9f4dc : 0x9cabad,
      }),
      list.length,
    );
    list.forEach((m, i) => mesh.setMatrixAt(i, m));
    group.add(mesh);
  }
  return { pts, side, group, barriers };
}

export function installTraffic(scene, road, origin) {
  const bridge = road.bridge;
  const junctions = [
    road.closest(bridge.pts[0]),
    road.closest(bridge.pts.at(-1)),
  ];
  const flow = trafficModel(road, junctions, origin);
  const lamps = [];
  const signalGroup = new T.Group();
  scene.add(signalGroup);
  const dark = new T.MeshLambertMaterial({ color: 0x27313b });
  function signal(path, i, dir, onBridge) {
    const root = new T.Group();
    root.position.copy(path.pts[i]);
    const d = path.pts[i + dir].clone().sub(path.pts[i]);
    root.rotation.y = Math.atan2(-d.x, -d.z);
    const pole = new T.Mesh(new T.CylinderGeometry(0.065, 0.08, 5.3, 8), dark);
    pole.position.set(-3.85, 2.2, 0);
    const arm = new T.Mesh(new T.BoxGeometry(2.48, 0.08, 0.08), dark);
    arm.position.set(-2.65, 4.74, 0);
    const back = new T.Mesh(new T.BoxGeometry(1.28, 0.48, 0.18), dark);
    back.position.set(-1.65, 4.57, 0);
    root.add(pole, arm, back);
    for (const [j, phase] of ["green", "amber", "red"].entries()) {
      const lamp = new T.Mesh(
        new T.CircleGeometry(0.157, 16),
        new T.MeshBasicMaterial({ toneMapped: false }),
      );
      lamp.position.set(-2.05 + j * 0.4, 4.57, 0.098);
      root.add(lamp);
      lamps.push({
        lamp,
        phase,
        onBridge,
        color: [0x31ff94, 0xffbe20, 0xff3933][j],
      });
    }
    const stopLine = new T.Mesh(
      new T.BoxGeometry(3.1, 0.012, 0.3),
      new T.MeshBasicMaterial({ color: 0xffffff }),
    );
    stopLine.position.set(-1.65, 0.047, 0);
    root.add(stopLine);
    signalGroup.add(root);
  }
  for (const j of junctions)
    for (const dir of [1, -1]) signal(road, j - dir * 3, dir, false);
  signal(bridge, 3, -1, true);
  signal(bridge, bridge.pts.length - 4, 1, true);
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
