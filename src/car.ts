import { roadRoll } from "./crossfall";
import {
  inPolygon,
  nearestRoad,
  tolerance,
  laneAtPoint,
  roadPoint,
} from "./network";
import { fromSouth, SOUTH } from "./rules";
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
import {
  buildExterior,
  extent,
  HEADLAMPS,
  SPECS,
  type ModelId,
} from "./vehicles";
import { mount, shelter, type LampField } from "./lamps";
import { chassis, dynamics } from "./dynamics";
// Distance from the body origin down to the road, beyond the wheel radius.
const RIDE = 0.3;
export async function vehicle(scene, road, id: ModelId, field: LampField) {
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
  shelter(cabin);
  const headlight = field.install({
    pattern: "lowBeam",
    group: "own",
    spread: HEADLAMPS[id].x,
  });
  const lampSeat = vec(
    0,
    HEADLAMPS[id].y - (spec.wheelRadius + RIDE),
    front - 0.05,
  );
  /** Bring the beam along after the car has moved. */
  const aimLamps = () => mount(headlight, car, lampSeat);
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
  const southPad = SOUTH.pad.map((p) => fromSouth(road.junctions[1], p));
  // Where the car was lately while standing squarely on the ground, oldest
  // first: it is put back a couple of metres when it leaves that ground.
  type Pose = { p: T.Vector3; q: T.Quaternion };
  let trail: Pose[] = [],
    ticks = 0,
    lost = 0;
  // Wedged: frames of throttle in each gear that have not moved it from here.
  const wedged = { at: new T.Vector3(), D: 0, R: 0 };
  const stop = () => {
    body.setLinvel(vec(), true);
    body.setAngvel(vec(), true);
  };
  function resetTo(path, i) {
    const n = path.pts.length;
    if (!path.closed) i = Math.min(i, n - 3);
    // Slip and stub roads are single lane or short: rejoin on the centreline.
    const lane =
      path.id === "ring" || path.id === "bridge"
        ? (laneAtPoint(path, i, 1) ?? 0)
        : 0;
    const pos = (j) => roadPoint(path, path.closed ? j % n : j, lane);
    const p = pos(i);
    p.y += 0.65;
    const d = pos(i + 2)
      .clone()
      .sub(pos(i));
    // Align at spawn only. Suspension and tyre forces own roll thereafter.
    const q = new T.Quaternion().setFromEuler(
      new T.Euler(
        Math.atan2(d.y, Math.hypot(d.x, d.z)),
        Math.atan2(-d.x, -d.z),
        roadRoll(path.slopes?.[i], lane, 1),
        "YXZ",
      ),
    );
    body.setTranslation(p, true);
    body.setRotation(q, true);
    body.setLinvel(vec(), true);
    body.setAngvel(vec(), true);
    car.position.copy(p);
    car.quaternion.copy(q);
    trail = [{ p: p.clone(), q: q.clone() }];
    lost = 0;
    drive.reset();
    // A traffic car that stands where the player is put is passed through
    // until the two are apart, or the contact would throw or lock the car.
    movers.forEach(({ shape }, i) => {
      if (road.flow.cars[i].pos.distanceTo(p) < 7) shape.setEnabled(false);
    });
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
    headlight.on = lights;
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
    const throttle = keys.has("w")
      ? 1
      : Math.max(touch?.throttle ?? 0, pad?.buttons[7]?.value ?? 0);
    const slid = touch?.steer ?? null,
      analog = slid ?? (stick ? axis : null);
    drive.control({
      turn: keys.has("a") ? 1 : keys.has("d") ? -1 : -(analog ?? 0),
      analog: !keys.has("a") && !keys.has("d") && analog !== null,
      throttle,
      brake: keys.has("s")
        ? 1
        : Math.max(touch?.brake ?? 0, pad?.buttons[6]?.value ?? 0),
      handbrake: keys.has(" "),
      gear,
    });
    // A steering ratio of about 15 : 1.
    wheel.rotation.z = drive.steer * 15;
    movers.forEach(({ actor }, i) => {
      const { pos, forward, roll } = road.flow.cars[i];
      actor.setNextKinematicTranslation(vec(pos.x, pos.y + 0.6, pos.z));
      actor.setNextKinematicRotation(
        new T.Quaternion().setFromEuler(
          new T.Euler(
            Math.atan2(forward.y, Math.hypot(forward.x, forward.z)),
            Math.atan2(-forward.x, -forward.z),
            roll,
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
      if (!shape.isEnabled()) {
        if (road.flow.cars[i].pos.distanceTo(car.position) > 7)
          shape.setEnabled(true);
        return;
      }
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
    // Off the ground round the roads (past its edge, tipped over, or with the
    // wheels hanging) the car is put back where it just was, for the driver to
    // back out. It is never carried somewhere else.
    let wheels = 0;
    for (let i = 0; i < 4; i++) if (v.wheelIsInContact(i)) wheels++;
    const up = vec(0, 1, 0).applyQuaternion(car.quaternion).y,
      // The south junction's paving reaches farther from a centreline.
      reach = inPolygon(car.position.x, car.position.z, southPad)
        ? 18
        : tolerance(car.position, road.junctions);
    // Three wheels off and it is falling: that is not waited out.
    lost =
      up < 0.5 || (wheels < 3 && speed() < 0.5)
        ? lost + 1
        : wheels
          ? 0
          : lost + 3;
    if (car.position.distanceTo(wedged.at) > 0.3) {
      wedged.at.copy(car.position);
      wedged.D = wedged.R = 0;
    } else if (throttle > 0.5 && (gear === "D" || gear === "R")) wedged[gear]++;
    // It will go neither way.
    const stuck = wedged.D > 90 && wedged.R > 90;
    if (
      near.distance > reach ||
      car.position.y < near.path.pts[near.index].y - 6 ||
      lost > 60 ||
      // Falling: no grade here drops a car faster than about 1.5 m/s.
      body.linvel().y < -3 ||
      stuck
    ) {
      let k = trail.length - 1;
      while (k > 0 && trail[k].p.distanceTo(car.position) < (stuck ? 2 : 1))
        k--;
      const { p, q } = trail[k];
      // Falling again from there starts further back.
      trail.length = k + 1;
      lost = wedged.D = wedged.R = 0;
      body.setTranslation(p, true);
      body.setRotation(q, true);
      stop();
      car.position.copy(p);
      car.quaternion.copy(q);
    } else if (
      ++ticks % 6 === 0 &&
      wheels === 4 &&
      up > 0.95 &&
      near.distance < reach - 0.5 &&
      speed() > 0.5
    ) {
      trail.push({ p: car.position.clone(), q: car.quaternion.clone() });
      if (trail.length > 40) trail.shift();
    }
  }
  return {
    ...{ rearViews, accessories, aimLamps, car, shell, cabin },
    ...{ step, speed, reset },
  };
}
