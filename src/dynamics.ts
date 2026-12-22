// Longitudinal and lateral dynamics of the player car. Rapier still does the
// suspension, ground contact and the drive and brake impulses; its own side
// friction (effectively unlimited grip) is off and replaced by the tyre model
// here. No three.js, so tools/check-driving.mjs can run it headlessly.
//
// Values are typical published figures for Japanese kei and compact cars, not
// measurements of a particular vehicle.
import type R from "@dimforge/rapier3d-compat";
import type { ModelId, Spec } from "./vehicles";

const G = 9.81,
  DT = 1 / 60,
  DEG = Math.PI / 180;
export const TUNING: Record<
  ModelId,
  {
    mass: number; // Kerb mass of the class plus a 75 kg driver, kg
    turnRadius: number; // Catalogue minimum turning radius (outer front), m
    power: number; // Engine output times about 0.8 driveline efficiency, W
    cdA: number; // Drag coefficient times frontal area, m2 (estimate)
    frontWeight: number; // Share of weight on the front axle (estimate)
  }
> = {
  tallwagon: {
    mass: 985,
    turnRadius: 4.5,
    power: 33000,
    cdA: 0.85,
    frontWeight: 0.6,
  },
  hatch: {
    mass: 1075,
    turnRadius: 4.8,
    power: 48000,
    cdA: 0.7,
    frontWeight: 0.6,
  },
  offroad: {
    mass: 1115,
    turnRadius: 4.8,
    power: 33000,
    cdA: 1.1,
    frontWeight: 0.54,
  },
  crossover: {
    mass: 905,
    turnRadius: 4.6,
    power: 31000,
    cdA: 0.8,
    frontWeight: 0.6,
  },
};

const ROLLING = 0.012, // Passenger tyres on asphalt, 0.010-0.015
  AIR = 1.2,
  ENGINE_BRAKE = 0.3, // m/s2 extra in D or R, CVT/AT with throttle closed
  CREEP = 0.7, // m/s2 at standstill
  CREEP_END = 2.2, // m/s at which creep torque is gone
  LAUNCH = 2.8, // m/s2 at full throttle from rest
  BRAKE = 0.85 * G, // Full pedal, dry asphalt
  // Space while moving: an electric parking brake, which brakes all four
  // wheels under stability control rather than locking the rears.
  HANDBRAKE = 0.3 * G,
  GRIP = { front: 0.8, rear: 0.86 }, // Tyre friction coefficient
  // Cornering stiffness per unit load, 1/rad. Front softer (tyres plus steering
  // compliance) gives about 2.4 deg/g of understeer.
  STIFFNESS = { front: 10, rear: 17 },
  UNDERSTEER = 1 / STIFFNESS.front - 1 / STIFFNESS.rear, // rad per g
  // A held key asks for the angle that would give this on linear tyres; the
  // saturating tyres deliver about 0.7 g.
  KEY_LATERAL = 1.1 * G;

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const toward = (x: number, goal: number, step: number) =>
  x + clamp(goal - x, -step, step);

/** Road wheel angle of the equivalent single front wheel at full lock. */
export function fullLock(id: ModelId, spec: Spec) {
  const radius = TUNING[id].turnRadius;
  const rear = Math.sqrt(radius ** 2 - spec.wheelbase ** 2) - spec.track / 2;
  return Math.atan(spec.wheelbase / rear);
}

/** Mass, centre of mass and inertia of the chassis box collider. */
export function chassis(
  desc: R.ColliderDesc,
  id: ModelId,
  spec: Spec,
  centreZ: number,
) {
  const { mass, frontWeight } = TUNING[id];
  const { width: w, length: l } = spec,
    h = 0.64;
  // The centre of mass is given relative to the collider, which sits at centreZ.
  const z = -(frontWeight - 0.5) * spec.wheelbase - centreZ;
  return desc.setMassProperties(
    mass,
    { x: 0, y: 0, z },
    {
      x: (mass * (l * l + h * h)) / 12,
      y: (mass * (w * w + l * l)) / 12,
      z: (mass * (w * w + h * h)) / 12,
    },
    { x: 0, y: 0, z: 0, w: 1 },
  );
}

export type Input = {
  turn: number; // -1 right to 1 left
  analog?: boolean; // A stick holds its position; released keys self-centre
  throttle: number;
  brake: number;
  handbrake: boolean;
  gear: string;
};

type Vec = { x: number; y: number; z: number };
const dot = (a: Vec, b: Vec) => a.x * b.x + a.y * b.y + a.z * b.z;
function rotate(v: Vec, q: R.Rotation): Vec {
  const tx = 2 * (q.y * v.z - q.z * v.y),
    ty = 2 * (q.z * v.x - q.x * v.z),
    tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + q.y * tz - q.z * ty,
    y: v.y + q.w * ty + q.z * tx - q.x * tz,
    z: v.z + q.w * tz + q.x * ty - q.y * tx,
  };
}
// Remove the part of v along the ground normal and normalise.
function onPlane(v: Vec, n: Vec): Vec {
  const d = dot(v, n),
    x = v.x - n.x * d,
    y = v.y - n.y * d,
    z = v.z - n.z * d,
    l = Math.hypot(x, y, z) || 1;
  return { x: x / l, y: y / l, z: z / l };
}

export function dynamics(
  body: R.RigidBody,
  v: R.DynamicRayCastVehicleController,
  id: ModelId,
  spec: Spec,
) {
  const tune = TUNING[id],
    lock = fullLock(id, spec),
    L = spec.wheelbase;
  body.setLinearDamping(0);
  body.setAngularDamping(0);
  for (let i = 0; i < 4; i++) {
    v.setWheelSideFrictionStiffness(i, 0);
    // Rapier counts only half the forward impulse against this limit, so this
    // caps drive and braking at about 0.9 g.
    v.setWheelFrictionSlip(i, 0.45);
  }
  /** Front left and right angles (Ackermann), then the two fixed rears. */
  const angles = [0, 0, 0, 0];
  const sideForce = [0, 0, 0, 0];
  let steer = 0,
    throttle = 0,
    brake = 0,
    held = true;

  function steering(input: Input, speed: number) {
    const limit = Math.min(
      lock,
      (L * KEY_LATERAL) / Math.max(speed * speed, 0.01) +
        (UNDERSTEER * KEY_LATERAL) / G,
    );
    let goal = input.turn * limit,
      rate: number;
    if (input.turn || input.analog) {
      // Hands on the wheel: slower in angle at speed, quicker to unwind.
      rate = clamp(limit / 0.35, 6 * DEG, 35 * DEG);
      if (goal * steer < 0 || Math.abs(steer) > limit) rate = 50 * DEG;
    } else {
      // Self-aligning torque: none at rest, stronger with road speed.
      rate =
        clamp(Math.abs(steer) / 0.3, 5 * DEG, 40 * DEG) *
        Math.min(1, speed / 6);
    }
    steer = toward(steer, goal, rate * DT);
    const t = Math.tan(steer);
    angles[0] = Math.atan((L * t) / (L - (spec.track / 2) * t));
    angles[1] = Math.atan((L * t) / (L + (spec.track / 2) * t));
  }

  /** Call before updateVehicle. */
  function control(input: Input) {
    const q = body.rotation(),
      forward = dot(body.linvel(), rotate({ x: 0, y: 0, z: -1 }, q));
    steering(input, Math.abs(forward));
    // Keys are on/off; a foot is not.
    throttle = toward(throttle, input.throttle, DT / 0.3);
    brake = toward(
      brake,
      input.brake,
      DT / (input.brake > brake ? 0.45 : 0.12),
    );
    // Brake hold after being placed on the road, until a pedal is touched.
    if (input.throttle > 0.05 || input.brake > 0.05) held = false;
    const m = tune.mass,
      direction = input.gear === "D" ? 1 : input.gear === "R" ? -1 : 0,
      along = forward * direction; // Speed in the selected direction
    const park = input.gear === "P" || held,
      braking = park || input.handbrake || brake > 0.02;
    const overrun =
      direction * m * ENGINE_BRAKE * clamp((along - 2.5) / 3, 0, 1);
    let drive = 0; // Positive drives the car forward
    if (direction) {
      const creep = m * CREEP * clamp(1 - along / CREEP_END, 0, 1);
      const limit = input.gear === "D" ? 26 : 8;
      const pedal =
        along < limit
          ? throttle *
            Math.min(
              m * (direction > 0 ? LAUNCH : 2),
              tune.power / Math.max(along, 1),
            )
          : 0;
      drive = direction * Math.max(creep, pedal) - overrun * (1 - throttle);
    }
    const service =
      Math.max(brake * BRAKE, input.handbrake ? HANDBRAKE : 0) * m +
      Math.abs(overrun);
    const loads = [0, 1, 2, 3].map((i) =>
        v.wheelIsInContact(i) ? (v.wheelSuspensionForce(i) ?? 0) : 0,
      ),
      weight = loads[0] + loads[1] + loads[2] + loads[3] || 1;
    // ABS, EBD and stability control, which cars of this class carry: brake in
    // proportion to each wheel's load, and only with the grip cornering leaves.
    function braked(i: number) {
      const grip = (i < 2 ? GRIP.front : GRIP.rear) * loads[i],
        spare = Math.sqrt(
          Math.max(grip * grip - sideForce[i] ** 2, 0.09 * grip * grip),
        );
      return Math.min(
        (service * loads[i]) / weight,
        i < 2 ? spare : 0.8 * spare,
      );
    }
    for (let i = 0; i < 4; i++) {
      const front = i < 2;
      v.setWheelSteering(i, angles[i]);
      // Rapier applies a wheel's brake only while its engine force is zero.
      v.setWheelEngineForce(i, !braking && front ? -drive / 2 : 0);
      v.setWheelBrake(i, !braking ? 0 : park ? 500 : braked(i) * DT);
    }
  }

  /** Tyre side forces, rolling resistance and drag. Call after updateVehicle. */
  function resist() {
    const q = body.rotation(),
      up = rotate({ x: 0, y: 1, z: 0 }, q),
      velocity = body.linvel(),
      speed = Math.hypot(velocity.x, velocity.y, velocity.z),
      slow = clamp(1 - speed, 0, 1);
    let load = 0;
    for (let i = 0; i < 4; i++) {
      sideForce[i] = 0;
      if (!v.wheelIsInContact(i)) continue;
      const n = v.wheelContactNormal(i)!,
        contact = v.wheelContactPoint(i)!,
        N = v.wheelSuspensionForce(i) ?? 0;
      if (N <= 0) continue;
      load += N;
      const a = angles[i];
      const f = onPlane(
          rotate({ x: -Math.sin(a), y: 0, z: -Math.cos(a) }, q),
          n,
        ),
        s = onPlane(rotate({ x: Math.cos(a), y: 0, z: -Math.sin(a) }, q), n);
      const at = body.velocityAtPoint(contact),
        side = dot(at, s),
        slip = Math.atan2(side, Math.max(Math.abs(dot(at, f)), 1));
      const axle = i < 2 ? "front" : "rear",
        most = GRIP[axle] * N;
      let impulse =
        -most * Math.tanh((STIFFNESS[axle] * slip) / GRIP[axle]) * DT;
      // Near rest never push past zero slip, which would oscillate.
      const stop = (Math.abs(side) * N * 0.6) / G;
      impulse = clamp(impulse, -stop, stop);
      // At a crawl, also hold against gravity across a slope.
      impulse = clamp(impulse + slow * N * s.y * DT, -most * DT, most * DT);
      sideForce[i] = Math.abs(impulse) / DT;
      // Act a little above the road, near the roll centre.
      body.applyImpulseAtPoint(
        { x: s.x * impulse, y: s.y * impulse, z: s.z * impulse },
        {
          x: contact.x + up.x * 0.25,
          y: contact.y + up.y * 0.25,
          z: contact.z + up.z * 0.25,
        },
        true,
      );
    }
    if (speed > 0) {
      const force =
        (load > 0 ? ROLLING * load : 0) + 0.5 * AIR * tune.cdA * speed * speed;
      const k = -Math.min(force * DT, body.mass() * speed) / speed;
      body.applyImpulse(
        { x: velocity.x * k, y: velocity.y * k, z: velocity.z * k },
        true,
      );
    }
  }

  function reset() {
    steer = throttle = brake = 0;
    angles.fill(0);
    sideForce.fill(0);
    held = true;
  }

  return {
    control,
    resist,
    reset,
    angles,
    get steer() {
      return steer;
    },
    get braking() {
      return brake > 0.02;
    },
  };
}
