import { nearestRoad, tolerance } from "./network";
import { frame, instruments, wipers, mirrors } from "./cockpit";
import R from "@dimforge/rapier3d-compat";
import * as T from "three/webgpu";
import { vec, box } from "./world";
export async function vehicle(scene, road) {
  await R.init();
  const world = new R.World(vec(0, -9.81, 0));
  world.createCollider(
    R.ColliderDesc.cuboid(6500, 0.2, 5000).setTranslation(0, -0.2, 0),
  );
  for (const { p, q, angle, length } of road.barriers) {
    // Bridge rails carry their own height and slope; shore rails are flat.
    world.createCollider(
      R.ColliderDesc.cuboid(0.065, 0.42, length / 2)
        .setTranslation(p.x, q ? p.y - 0.38 : 0.42, p.z)
        .setRotation(
          q ?? new T.Quaternion().setFromAxisAngle(vec(0, 1, 0), angle),
        ),
    );
  }
  const { vertices, triangles } = road.bridge.collider;
  world.createCollider(R.ColliderDesc.trimesh(vertices, triangles));
  const body = world.createRigidBody(
    R.RigidBodyDesc.dynamic()
      .setLinearDamping(0.13)
      .setAngularDamping(1)
      .setCanSleep(false),
  );
  world.createCollider(
    R.ColliderDesc.cuboid(0.86, 0.32, 2).setMass(1250),
    body,
  );
  const v = world.createVehicleController(body);
  v.indexUpAxis = 1;
  v.setIndexForwardAxis = 2;
  const car = new T.Group(),
    shell = new T.Group();
  scene.add(car);
  car.add(shell);
  box(shell, 1.76, 0.68, 1.06, 0, 0, -1.55, 0xe26a3c);
  box(shell, 1.76, 0.68, 0.52, 0, 0, 1.82, 0xe26a3c);
  for (let x of [-0.62, 0.62]) {
    box(shell, 0.42, 0.14, 0.04, x, 0.14, 2.08, 0xb91c11);
    box(shell, 0.4, 0.16, 0.04, x, 0.14, -2.08, 0xfff4c0);
  }
  for (let i = 0; i < 4; i++) {
    let x = i % 2 ? 0.79 : -0.79,
      z = i < 2 ? -1.3 : 1.3;
    v.addWheel(vec(x, 0, z), vec(0, -1, 0), vec(-1, 0, 0), 0.35, 0.31);
    v.setWheelSuspensionStiffness(i, 38);
    v.setWheelSuspensionCompression(i, 4);
    v.setWheelSuspensionRelaxation(i, 5);
    const tire = new T.Mesh(
      new T.CylinderGeometry(0.31, 0.31, 0.23, 16),
      new T.MeshLambertMaterial({ color: 0x17191b }),
    );
    tire.rotation.z = Math.PI / 2;
    tire.position.set(x, -0.29, z);
    shell.add(tire);
  }
  const cabin = new T.Group();
  car.add(cabin);
  box(cabin, 1.61, 0.4, 0.53, 0, 0.15, -0.78, 0x1d2530);
  box(cabin, 1.72, 0.05, 0.96, 0, 0.23, -1.55, 0xe36d41);
  frame(cabin);
  const gauges = instruments(cabin),
    wipe = wipers(cabin),
    rearViews = mirrors(cabin);
  const wheel = new T.Mesh(
    new T.TorusGeometry(0.18, 0.023, 8, 32),
    new T.MeshLambertMaterial({ color: 0x101722 }),
  );
  wheel.position.set(0.37, 0.229, -0.478);
  wheel.rotation.x = -0.16;
  cabin.add(wheel);
  box(wheel, 0.34, 0.05, 0.04, 0, 0, 0, 0x303743);
  box(wheel, 0.14, 0.1, 0.05, 0, 0, 0.02, 0x15191f);
  box(cabin, 1.57, 0.025, 0.05, 0, 0.32, -0.51, 0x959595);
  for (let i = 0; i < 6; i++)
    box(cabin, 0.32, 0.008, 0.04, -0.24, 0.28 - i * 0.017, -0.5, 0x0a1118);
  const lamps = [-1, 1].map((s) => {
    const lens = box(shell, 0.1, 0.13, 0.05, s * 0.77, 0.14, 2.1, 0xff8a15);
    return lens.material;
  });
  const headlight = new T.SpotLight(0xfff2d6, 0, 48, 0.5, 0.55, 1.3);
  headlight.position.set(0, 0.2, -2.15);
  headlight.target.position.set(0, -0.65, -12);
  car.add(headlight, headlight.target);
  const movers = road.flow.cars.map((ai) => {
    const actor = world.createRigidBody(
      R.RigidBodyDesc.kinematicPositionBased().setTranslation(
        ai.pos.x,
        0.61,
        ai.pos.z,
      ),
    );
    world.createCollider(R.ColliderDesc.cuboid(0.83, 0.5, 2), actor);
    return actor;
  });
  let steer = 0;
  function resetTo(path, i) {
    const n = path.pts.length;
    if (!path.closed) i = Math.min(i, n - 3);
    const pos = (j) => path.pts[path.closed ? j % n : j];
    // Slip and stub roads are single lane or short: rejoin on the centreline.
    const lane = path.id === "ring" || path.id === "bridge" ? 1.62 : 0;
    const p = pos(i).clone().addScaledVector(path.side[i], lane);
    p.y += 0.65;
    const d = pos(i + 2)
      .clone()
      .sub(pos(i));
    const q = new T.Quaternion().setFromAxisAngle(
      vec(0, 1, 0),
      Math.atan2(-d.x, -d.z),
    );
    body.setTranslation(p, true);
    body.setRotation(q, true);
    body.setLinvel(vec(), true);
    body.setAngvel(vec(), true);
    car.position.copy(p);
    car.quaternion.copy(q);
    steer = 0;
  }
  const reset = (i, onBridge = false) =>
    resetTo(road.paths[onBridge ? 1 : 0], i);
  function speed() {
    const a = body.linvel();
    return Math.hypot(a.x, a.z);
  }
  function accessories(t, indicator, lights, wiper, dt, gear, rpm) {
    wipe(dt, wiper);
    gauges(
      gear,
      Math.round(speed() * 3.6),
      rpm,
      t % 900 < 450 ? indicator : 0,
      lights,
    );
    headlight.intensity = lights ? 95 : 0;
    lamps.forEach((m, i) =>
      m.emissive.set(indicator === i * 2 - 1 && t % 900 < 450 ? 0xff8000 : 0),
    );
  }
  function step(keys, gear, pad?: Gamepad) {
    const axis = pad?.axes[0] ?? 0;
    const turn = keys.has("a")
      ? 1
      : keys.has("d")
        ? -1
        : Math.abs(axis) > 0.12
          ? -axis
          : 0;
    const throttle = keys.has("w") ? 1 : (pad?.buttons[7]?.value ?? 0);
    const brake = keys.has("s") ? 1 : (pad?.buttons[6]?.value ?? 0);
    const velocity = speed();
    steer += ((turn * 0.58) / (1 + velocity * 0.14) - steer) * 0.12;
    wheel.rotation.z = steer * 3;
    for (let i = 0; i < 4; i++) {
      if (i < 2) {
        v.setWheelSteering(i, steer);
        v.setWheelEngineForce(
          i,
          !brake && velocity < 26
            ? gear === "D"
              ? -2800 * throttle
              : gear === "R"
                ? 1500 * throttle
                : 0
            : 0,
        );
      }
      v.setWheelBrake(i, gear === "P" || keys.has(" ") ? 500 : 65 * brake);
    }
    movers.forEach((actor, i) => {
      const { pos, forward } = road.flow.cars[i];
      actor.setNextKinematicTranslation(vec(pos.x, 0.61, pos.z));
      actor.setNextKinematicRotation(
        new T.Quaternion().setFromAxisAngle(
          vec(0, 1, 0),
          Math.atan2(-forward.x, -forward.z),
        ),
      );
    });
    v.updateVehicle(1 / 60, R.QueryFilterFlags.ONLY_FIXED);
    world.step();
    car.position.copy(body.translation());
    car.quaternion.copy(body.rotation());
    const near = nearestRoad(car.position, road.paths);
    if (near.distance > tolerance(car.position, road.junctions))
      resetTo(near.path, near.index);
  }
  return { rearViews, accessories, car, shell, cabin, step, speed, reset };
}
