import { nearestRoad, tolerance } from "./network";
import type { TouchInput } from "./touch";
import {
  frame,
  instruments,
  steeringWheel,
  wipers,
  mirrors,
  setPaint,
} from "./cockpit";
import R from "@dimforge/rapier3d-compat";
import * as T from "three/webgpu";
import { vec } from "./world";
import { buildExterior, extent, SPECS, type ModelId } from "./vehicles";
import { chassis, dynamics } from "./dynamics";
// Distance from the body origin down to the road, beyond the wheel radius.
const RIDE = 0.3;
export async function vehicle(scene, road, id: ModelId) {
  const spec = SPECS[id],
    { front, rear } = extent(id);
  await R.init();
  const world = new R.World(vec(0, -9.81, 0));
  for (const { p, q, angle, length } of road.barriers) {
    // Bridge rails carry their own slope; the others are level.
    world.createCollider(
      R.ColliderDesc.cuboid(0.065, 0.42, length / 2)
        .setTranslation(p.x, q ? p.y - 0.38 : p.y, p.z)
        .setRotation(
          q ?? new T.Quaternion().setFromAxisAngle(vec(0, 1, 0), angle),
        ),
    );
  }
  for (const { vertices, triangles } of [road.surface, road.bridge.collider])
    world.createCollider(R.ColliderDesc.trimesh(vertices, triangles));
  const body = world.createRigidBody(
    R.RigidBodyDesc.dynamic().setCanSleep(false),
  );
  const box = R.ColliderDesc.cuboid(
    spec.width / 2,
    0.32,
    spec.length / 2,
  ).setTranslation(0, 0, (front + rear) / 2);
  const hull = world.createCollider(
    chassis(box, id, spec, (front + rear) / 2),
    body,
  );
  const v = world.createVehicleController(body);
  v.indexUpAxis = 1;
  v.setIndexForwardAxis = 2;
  const car = new T.Group(),
    shell = new T.Group();
  car.name = "vehicle";
  scene.add(car);
  car.add(shell);
  const exterior = buildExterior(id);
  exterior.group.position.y = -(spec.wheelRadius + RIDE);
  shell.add(exterior.group);
  for (let i = 0; i < 4; i++) {
    const x = ((i % 2 ? 1 : -1) * spec.track) / 2,
      z = ((i < 2 ? -1 : 1) * spec.wheelbase) / 2;
    v.addWheel(
      vec(x, 0, z),
      vec(0, -1, 0),
      vec(-1, 0, 0),
      0.35,
      spec.wheelRadius,
    );
    v.setWheelSuspensionStiffness(i, 38);
    v.setWheelSuspensionCompression(i, 4);
    v.setWheelSuspensionRelaxation(i, 5);
  }
  const drive = dynamics(body, v, id, spec);
  const cabin = new T.Group();
  car.add(cabin);
  setPaint(spec.paint);
  frame(cabin);
  // The cabin was drawn for a 1.7 m body; kei cars are 1.475 m wide.
  const narrow = Math.min(1, spec.width / 1.695);
  cabin.scale.x = narrow;
  const gauges = instruments(cabin, narrow),
    wipe = wipers(cabin),
    rearViews = mirrors(cabin);
  const wheel = steeringWheel(cabin);
  // The wheel keeps its real, round size.
  const column = new T.Group();
  column.position.copy(wheel.position);
  column.scale.x = 1 / narrow;
  wheel.position.set(0, 0, 0);
  cabin.add(column);
  column.add(wheel);
  const headlight = new T.SpotLight(0xfff2d6, 0, 48, 0.5, 0.55, 1.3);
  headlight.position.set(0, 0.2, front - 0.1);
  headlight.target.position.set(0, -0.65, -12);
  car.add(headlight, headlight.target);
  const movers = road.flow.cars.map((ai) => {
    const actor = world.createRigidBody(
      R.RigidBodyDesc.kinematicPositionBased().setTranslation(
        ai.pos.x,
        ai.pos.y + 0.6,
        ai.pos.z,
      ),
    );
    const size = SPECS[ai.model];
    const shape = world.createCollider(
      R.ColliderDesc.cuboid(size.width / 2, 0.5, size.length / 2),
      actor,
    );
    return { actor, shape };
  });
  // Where the car last stood on or beside a road.
  const safe = { p: new T.Vector3(), q: new T.Quaternion() };
  const stop = () => {
    body.setLinvel(vec(), true);
    body.setAngvel(vec(), true);
  };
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
    // Nose up or down with the grade, so the springs start level on it.
    const q = new T.Quaternion().setFromEuler(
      new T.Euler(
        Math.atan2(d.y, Math.hypot(d.x, d.z)),
        Math.atan2(-d.x, -d.z),
        0,
        "YXZ",
      ),
    );
    body.setTranslation(p, true);
    body.setRotation(q, true);
    body.setLinvel(vec(), true);
    body.setAngvel(vec(), true);
    car.position.copy(p);
    car.quaternion.copy(q);
    safe.p.copy(p);
    safe.q.copy(q);
    drive.reset();
  }
  const reset = (i, onBridge = false) =>
    resetTo(road.paths[onBridge ? 1 : 0], i);
  function speed() {
    const a = body.linvel();
    return Math.hypot(a.x, a.z);
  }
  function accessories(t, indicator, lights, wiper, dt, gear, rpm, minutes) {
    wipe(dt, wiper);
    gauges(
      gear,
      Math.round(speed() * 3.6),
      rpm,
      t % 900 < 450 ? indicator : 0,
      lights,
      minutes,
    );
    headlight.intensity = lights ? 95 : 0;
    const blink = t % 900 < 450;
    exterior.indicatorLeft.emissive.set(indicator < 0 && blink ? 0xff8000 : 0);
    exterior.indicatorRight.emissive.set(indicator > 0 && blink ? 0xff8000 : 0);
    exterior.rearLamps.emissive.set(
      drive.braking ? 0xff1a10 : lights ? 0x550000 : 0,
    );
    exterior.headlamps?.emissive.set(lights ? 0xfff2c0 : 0);
    const forward = vec(0, 0, -1).applyQuaternion(car.quaternion);
    const travelled = forward.dot(vec().copy(body.linvel())) * dt;
    exterior.wheels.forEach((hub, i) => {
      hub.rotation.x -= travelled / spec.wheelRadius;
      if (i < 2) hub.rotation.y = drive.angles[i];
    });
  }
  function step(keys, gear, pad?: Gamepad, touch?: TouchInput) {
    const axis = pad?.axes[0] ?? 0;
    const stick = Math.abs(axis) > 0.12;
    // Keys win, then a finger on the slider, then the gamepad stick.
    const slid = touch?.steer ?? null,
      analog = slid ?? (stick ? axis : null);
    drive.control({
      turn: keys.has("a") ? 1 : keys.has("d") ? -1 : -(analog ?? 0),
      analog: !keys.has("a") && !keys.has("d") && analog !== null,
      throttle: keys.has("w")
        ? 1
        : Math.max(touch?.throttle ?? 0, pad?.buttons[7]?.value ?? 0),
      brake: keys.has("s")
        ? 1
        : Math.max(touch?.brake ?? 0, pad?.buttons[6]?.value ?? 0),
      handbrake: keys.has(" "),
      gear,
    });
    // A steering ratio of about 15 : 1.
    wheel.rotation.z = drive.steer * 15;
    movers.forEach(({ actor }, i) => {
      const { pos, forward } = road.flow.cars[i];
      actor.setNextKinematicTranslation(vec(pos.x, pos.y + 0.6, pos.z));
      actor.setNextKinematicRotation(
        new T.Quaternion().setFromEuler(
          new T.Euler(
            Math.atan2(forward.y, Math.hypot(forward.x, forward.z)),
            Math.atan2(-forward.x, -forward.z),
            0,
            "YXZ",
          ),
        ),
      );
    });
    v.updateVehicle(1 / 60, R.QueryFilterFlags.ONLY_FIXED);
    drive.resist();
    world.step();
    // Running into another car stops both where they are, as a crash does:
    // the other one does not drive on and shove.
    movers.forEach(({ shape }, i) => {
      let touching = false;
      world.contactPair(hull, shape, (m) => {
        for (let k = 0; k < m.numContacts(); k++)
          if (m.contactDist(k) < 0.05) touching = true;
      });
      if (!touching) return;
      const other = road.flow.cars[i];
      if (!(other.halt! > 0)) stop();
      other.halt = 1.5;
      other.speed = 0;
    });
    car.position.copy(body.translation());
    car.quaternion.copy(body.rotation());
    const near = nearestRoad(car.position, road.paths);
    // Past the edge of the ground round the roads the car stops where it was,
    // for the driver to back out. It is never carried somewhere else.
    if (
      near.distance > tolerance(car.position, road.junctions) ||
      car.position.y < near.path.pts[near.index].y - 6
    ) {
      body.setTranslation(safe.p, true);
      body.setRotation(safe.q, true);
      stop();
      car.position.copy(safe.p);
      car.quaternion.copy(safe.q);
    } else if (
      near.distance < tolerance(car.position, road.junctions) - 0.2 &&
      Math.abs(body.linvel().y) < 1
    ) {
      safe.p.copy(car.position);
      safe.q.copy(car.quaternion);
    }
  }
  return { rearViews, accessories, car, shell, cabin, step, speed, reset };
}
