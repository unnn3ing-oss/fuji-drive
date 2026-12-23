// Headless driving checks on a flat plane and a 10 % slope.
import assert from "node:assert/strict";
import R from "@dimforge/rapier3d-compat";
import { Quaternion, Vector3 } from "three/webgpu";
import { chassis, dynamics, fullLock, TUNING } from "../src/dynamics.ts";
import { SPECS, extent } from "../src/vehicles.ts";

await R.init();
const DT = 1 / 60,
  Y = new Vector3(0, 1, 0),
  X = new Vector3(1, 0, 0);
// pitch tilts the ground up toward -Z (the car's forward), roll up toward +X.
function make(id, { pitch = 0, roll = 0, startLevel = false } = {}) {
  const spec = SPECS[id],
    { front, rear } = extent(id);
  const world = new R.World({ x: 0, y: -9.81, z: 0 });
  const tilt = new Quaternion()
    .setFromAxisAngle(X, pitch)
    .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), roll));
  const up = Y.clone().applyQuaternion(tilt);
  world.createCollider(
    R.ColliderDesc.cuboid(3000, 0.2, 3000)
      .setRotation(tilt)
      .setTranslation(-0.2 * up.x, -0.2 * up.y, -0.2 * up.z),
  );
  const p = up.clone().multiplyScalar(spec.wheelRadius + 0.3);
  const body = world.createRigidBody(
    R.RigidBodyDesc.dynamic()
      .setCanSleep(false)
      .setTranslation(p.x, p.y, p.z)
      .setRotation(startLevel ? new Quaternion() : tilt),
  );
  const centre = (front + rear) / 2;
  world.createCollider(
    chassis(
      R.ColliderDesc.cuboid(
        spec.width / 2,
        0.32,
        spec.length / 2,
      ).setTranslation(0, 0, centre),
      id,
      spec,
      centre,
    ),
    body,
  );
  const v = world.createVehicleController(body);
  v.indexUpAxis = 1;
  v.setIndexForwardAxis = 2;
  // Same wheels as src/car.ts.
  for (let i = 0; i < 4; i++) {
    v.addWheel(
      {
        x: ((i % 2 ? 1 : -1) * spec.track) / 2,
        y: 0,
        z: ((i < 2 ? -1 : 1) * spec.wheelbase) / 2,
      },
      { x: 0, y: -1, z: 0 },
      { x: -1, y: 0, z: 0 },
      0.35,
      spec.wheelRadius,
    );
    v.setWheelSuspensionStiffness(i, 38);
    v.setWheelSuspensionCompression(i, 4);
    v.setWheelSuspensionRelaxation(i, 5);
  }
  const drive = dynamics(body, v, id, spec);
  const car = {
    spec,
    body,
    drive,
    step(input = {}) {
      drive.control({
        turn: 0,
        throttle: 0,
        brake: 0,
        handbrake: false,
        gear: "D",
        ...input,
      });
      v.updateVehicle(DT, R.QueryFilterFlags.ONLY_FIXED);
      drive.resist();
      world.step();
    },
    run(seconds, input) {
      for (let i = 0; i < seconds / DT; i++) car.step(input);
    },
    forward: () =>
      new Vector3(0, 0, -1).applyQuaternion(
        new Quaternion().copy(body.rotation()),
      ),
    // Signed speed along the car, km/h.
    kmh: () => car.forward().dot(new Vector3().copy(body.linvel())) * 3.6,
    position: () => new Vector3().copy(body.translation()),
    // Slip angle of the rear axle in degrees: large means the tail is sliding.
    slip() {
      const axle = car
        .position()
        .add(car.forward().multiplyScalar(-spec.wheelbase / 2));
      const u = new Vector3().copy(body.velocityAtPoint(axle));
      return u.angleTo(car.forward()) * (180 / Math.PI);
    },
    // Settle, then set it rolling.
    launch(kmh) {
      car.run(2, { brake: 1 });
      car.step();
      body.setLinvel(car.forward().multiplyScalar(kmh / 3.6), true);
      return car;
    },
  };
  return car;
}

function inRange(value, [low, high], what) {
  assert(
    value >= low && value <= high,
    `${what}: ${value.toFixed(3)} outside ${low}..${high}`,
  );
  return +value.toFixed(2);
}

for (const id of Object.keys(SPECS)) {
  const out = {};
  // Coasting: rolling resistance and drag, plus engine braking in D.
  for (const from of [60, 40])
    for (const gear of ["D", "N"]) {
      const car = make(id).launch(from);
      car.run(5, { gear });
      const lost = (from - car.kmh()) / 3.6 / 5;
      const range =
        gear === "N"
          ? from === 60
            ? [0.2, 0.36]
            : [0.14, 0.27]
          : from === 60
            ? [0.48, 0.7]
            : [0.42, 0.62];
      out[`coast ${from} ${gear} m/s2`] = inRange(lost, range, id + " coast");
    }
  // Idle creep in D and R, none in N, and a hold until a pedal is touched.
  {
    const car = make(id);
    car.run(5);
    inRange(Math.abs(car.kmh()), [0, 0.1], id + " hold when placed");
    car.run(0.2, { brake: 1 });
    car.run(10);
    out["creep km/h"] = inRange(car.kmh(), [5, 8], id + " creep");
    car.run(4, { brake: 1 });
    inRange(Math.abs(car.kmh()), [0, 0.1], id + " stop on the brake");
    car.run(8, { gear: "R" });
    inRange(-car.kmh(), [5, 8], id + " reverse creep");
    const neutral = make(id);
    neutral.run(0.2, { brake: 1, gear: "N" });
    neutral.run(5, { gear: "N" });
    inRange(Math.abs(neutral.kmh()), [0, 0.1], id + " neutral");
  }
  {
    const car = make(id);
    car.run(2);
    let t = 0;
    while (car.kmh() < 60 && t < 30) (car.step({ throttle: 1 }), (t += DT));
    out["0-60 s"] = inRange(t, [5.5, 13], id + " acceleration");
  }
  // Braking from 60 km/h, including the 0.45 s it takes to press the pedal.
  {
    const car = make(id).launch(60),
      start = car.position();
    for (let i = 0; i < 600 && car.kmh() > 0.3; i++) car.step({ brake: 1 });
    out["brake 60 m"] = inRange(
      car.position().distanceTo(start),
      [17, 26],
      id + " braking",
    );
  }
  // Full lock at creeping speed: radius of the outer front wheel's path.
  for (const turn of [1, -1]) {
    const car = make(id);
    car.run(0.2, { brake: 1 });
    car.run(8, { turn });
    const xs = [],
      zs = [];
    const offset = new Vector3(
      (turn * car.spec.track) / 2,
      0,
      -car.spec.wheelbase / 2,
    );
    for (let i = 0; i < 2400; i++) {
      car.step({ turn });
      const wheel = offset
        .clone()
        .applyQuaternion(new Quaternion().copy(car.body.rotation()))
        .add(car.position());
      xs.push(wheel.x);
      zs.push(wheel.z);
    }
    const span = (a) => Math.max(...a) - Math.min(...a);
    const target = TUNING[id].turnRadius;
    out[`radius ${turn > 0 ? "left" : "right"} m`] = inRange(
      (span(xs) + span(zs)) / 4,
      [target - 0.2, target + 0.35],
      id + " turning radius",
    );
    // Ackermann: the inner wheel turns further.
    const [left, right] = car.drive.angles;
    assert(
      Math.abs(turn > 0 ? left : right) > Math.abs(turn > 0 ? right : left),
    );
  }
  // A key held at speed: grip limit, understeer, no spin.
  for (const kmh of [20, 40, 60, 80]) {
    const car = make(id).launch(kmh);
    let peak = 0,
      sideslip = 0,
      lat = 0,
      yaw = 0,
      speed = 0,
      rise;
    const history = [];
    for (let i = 0; i < 360; i++) {
      car.step({ turn: 1, throttle: car.kmh() < kmh ? 0.6 : 0 });
      const w = car.body.angvel().y,
        u = new Vector3().copy(car.body.linvel());
      history.push(w);
      peak = Math.max(peak, w);
      sideslip = Math.max(sideslip, car.slip());
      if (i >= 240) {
        yaw += w / 120;
        speed += u.length() / 120;
      }
    }
    lat = (yaw * speed) / 9.81;
    rise = history.findIndex((w) => w >= 0.9 * yaw) * DT;
    if (kmh >= 40) inRange(lat, [0.65, 0.85], `${id} lateral g at ${kmh}`);
    inRange(sideslip, [0, 6], `${id} rear slip at ${kmh}`);
    inRange(peak / yaw, [0.9, 1.3], `${id} yaw overshoot at ${kmh}`);
    inRange(rise, [0.2, 1.3], `${id} yaw rise at ${kmh}`);
    // Understeer: the path is wider than the wheels alone would give.
    if (kmh >= 40) {
      const neutral = car.spec.wheelbase / Math.tan(car.drive.steer);
      inRange(speed / yaw / neutral, [1.1, 3.5], `${id} understeer at ${kmh}`);
    }
    out[`turn ${kmh}`] =
      `${lat.toFixed(2)} g, R ${(speed / yaw).toFixed(1)} m, rise ${rise.toFixed(2)} s`;
    // Released, the wheel comes back and the car stops turning.
    let t = 0;
    while (Math.abs(car.drive.steer) > 0.0087 && t < 5)
      (car.step({ throttle: 0.3 }), (t += DT));
    out[`turn ${kmh}`] +=
      `, centred ${inRange(t, [0.2, 1.8], id + " centring").toFixed(2)} s`;
    car.run(1.5, { throttle: 0.3 });
    inRange(Math.abs(car.body.angvel().y), [0, 0.03], id + " settles");
  }
  // Hands off at a standstill the wheel stays where it is.
  {
    const car = make(id);
    car.run(2, { turn: 1 });
    car.run(2);
    inRange(
      car.drive.steer,
      [fullLock(id, car.spec) - 0.01, 1],
      id + " parked",
    );
  }
  // Short taps at speed must not unsettle the car.
  {
    const car = make(id).launch(80);
    let sideslip = 0;
    for (let i = 0; i < 480; i++) {
      const turn = i % 60 < 12 ? (i % 120 < 60 ? 1 : -1) : 0;
      car.step({ turn, throttle: 0.6 });
      sideslip = Math.max(sideslip, car.slip());
    }
    inRange(sideslip, [0, 4], id + " taps");
  }
  // Braking or space held in a full-lock turn must not spin the car.
  for (const [name, pedal] of [
    ["brake", { brake: 1 }],
    ["half brake", { brake: 0.5 }],
    ["handbrake", { handbrake: true }],
  ])
    for (const kmh of [30, 40, 60, 80]) {
      const car = make(id).launch(kmh);
      car.run(1, { turn: 1, throttle: 0.3 });
      let slip = 0;
      for (let i = 0; i < 900 && car.kmh() > 10; i++) {
        car.step({ turn: 1, ...pedal });
        slip = Math.max(slip, car.slip());
      }
      inRange(slip, [0, 10], `${id} ${name} in a turn at ${kmh}`);
      inRange(car.kmh(), [-1, 10], `${id} ${name} in a turn slows`);
    }
  // Let the suspension settle on both signs of bank without a visual tilt.
  for (const grade of [-0.04, 0.02, 0.04]) {
    const car = make(id, { roll: Math.atan(grade), startLevel: true });
    car.run(3, { gear: "P" });
    const right = new Vector3(1, 0, 0).applyQuaternion(
      new Quaternion().copy(car.body.rotation()),
    );
    inRange(
      right.y,
      [grade - 0.009, grade + 0.009],
      id + " body roll on " + grade,
    );
  }
  // Slopes: gravity acts, the brake and P hold, N rolls away.
  const grade = Math.atan(0.1);
  for (const [name, tilt] of [
    ["uphill", { pitch: grade }],
    ["downhill", { pitch: -grade }],
    ["cross", { roll: grade }],
  ]) {
    for (const input of [{ gear: "P" }, { brake: 1 }]) {
      const car = make(id, tilt);
      car.run(3, input);
      const from = car.position();
      car.run(10, input);
      inRange(car.position().distanceTo(from), [0, 0.25], `${id} hold ${name}`);
    }
  }
  {
    const down = make(id, { pitch: -grade });
    down.run(0.2, { brake: 1, gear: "N" });
    down.run(5, { gear: "N" });
    // About g (sin 5.7 deg - rolling) = 0.86 m/s2.
    out["downhill N km/h after 5 s"] = inRange(
      down.kmh(),
      [12, 18],
      id + " roll",
    );
    // Creep helps at first; at road speed the engine holds the car back.
    const speedAfter = (gear) => {
      const car = make(id, { pitch: -grade }).launch(40);
      car.run(5, { gear });
      return car.kmh();
    };
    inRange(speedAfter("N") - speedAfter("D"), [3, 8], id + " engine braking");
    const up = make(id, { pitch: grade });
    up.run(5, { throttle: 0.5 });
    inRange(up.kmh(), [4, 60], id + " climbs");
  }
  console.log(id, out);
}
console.log("Driving OK");
