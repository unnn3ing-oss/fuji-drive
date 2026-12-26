// Drives the player's hatchback along a line with the real physics. Shared by
// check-collision.mjs and check-south.mjs, which register the source loader
// before importing it.
import R from "@dimforge/rapier3d-compat";
import { Euler, Quaternion, Vector3 } from "three/webgpu";
const { flat } = await import("../src/network.ts");
const { chassis, dynamics } = await import("../src/dynamics.ts");
const { SPECS, extent } = await import("../src/vehicles.ts");

const DT = 1 / 60;

/**
 * `ground` makes a fresh world with the roads in it. The result drives a line
 * of points at up to `speed`, telling `seen` where the body is at each step.
 */
export function driver(ground) {
  return function drive(pts, speed, seen) {
    const id = "hatch",
      spec = SPECS[id],
      { front, rear } = extent(id);
    const world = ground();
    const heading = (k) =>
      pts[Math.min(k + 2, pts.length - 1)]
        .clone()
        .sub(pts[Math.min(k, pts.length - 3)]);
    const d = heading(0);
    const q = new Quaternion().setFromEuler(
      new Euler(
        Math.atan2(d.y, Math.hypot(d.x, d.z)),
        Math.atan2(-d.x, -d.z),
        0,
        "YXZ",
      ),
    );
    const body = world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setCanSleep(false)
        .setTranslation(pts[0].x, pts[0].y + 0.65, pts[0].z)
        .setRotation(q),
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
    const control = dynamics(body, v, id, spec);
    let i = 0,
      still = 0,
      wander = 0,
      low = 0,
      impact = 0,
      last = 0;
    // Three minutes, or longer where the road takes longer.
    const metres = pts.slice(1).reduce((sum, p, k) => sum + flat(p, pts[k]), 0),
      limit = 60 * Math.max(180, (1.5 * metres) / speed);
    for (let step = 0; step < limit; step++) {
      const pos = new Vector3().copy(body.translation());
      while (
        i < pts.length - 1 &&
        flat(pts[i + 1], pos) <= flat(pts[i], pos) + 0.3
      )
        i++;
      if (i >= pts.length - 3) return { done: true, wander, low, impact };
      let k = i,
        ahead = 0;
      const look = Math.max(5, last * 0.8);
      while (k < pts.length - 1 && ahead < look)
        ahead += flat(pts[k], pts[++k]);
      const local = pts[k]
        .clone()
        .sub(pos)
        .applyQuaternion(new Quaternion().copy(body.rotation()).invert());
      const want = Math.atan(
        (2 * spec.wheelbase * Math.sin(Math.atan2(-local.x, -local.z))) /
          Math.hypot(local.x, local.z),
      );
      const vel = Math.hypot(body.linvel().x, body.linvel().z);
      // Slow for the bends ahead, as a driver would.
      const bend = [3, 6, 9].reduce((most, far) => {
        const m = Math.min(i + far, pts.length - 3);
        return Math.max(most, heading(i).setY(0).angleTo(heading(m).setY(0)));
      }, 0);
      const target = Math.min(speed, bend > 0.5 ? 3.5 : bend > 0.2 ? 6 : speed);
      control.control({
        turn: Math.max(-1, Math.min(1, want * 3)),
        analog: true,
        throttle: vel < target ? 0.6 : 0,
        brake: vel > target + 1.5 ? 0.5 : 0,
        handbrake: false,
        gear: "D",
      });
      v.updateVehicle(DT, R.QueryFilterFlags.ONLY_FIXED);
      control.resist();
      world.step();
      seen?.({ step, at: body.translation(), rise: body.linvel().y });
      const now = Math.hypot(body.linvel().x, body.linvel().z);
      impact = Math.max(impact, last - now);
      last = now;
      wander = Math.max(wander, flat(pts[i], pos) - 1.5);
      low = Math.max(low, Math.abs(pos.y - pts[i].y - 0.6));
      still = step > 180 && now < 0.3 ? still + 1 : 0;
      if (still > 180)
        return { done: false, stuck: [+pos.x.toFixed(1), +pos.z.toFixed(1)] };
    }
    return { done: false };
  };
}
