// Probe both decks in the assembled world, including the terrain and the
// Oisaka portal skirt. Use the same fixed trimesh the car's wheels see.
import assert from "node:assert/strict";
import { stack, trianglesIn } from "./scene.mjs";
import * as T from "three/webgpu";
const { deck, locateRamp } = await import("../src/rampway.ts");
const { strayed } = await import("../src/reset.ts");
const { pavingHeight } = await import("../src/interchange.ts");
const { placeOn } = await import("../src/traffic.ts");
export function checkRamp(scene, road, flow) {
  const bounds = [1870, 145, 2040, 360];
  const draw = stack(
    trianglesIn(scene, bounds, (o) => o.userData.far || o.name === "vehicle"),
    4,
  );
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.BufferAttribute(road.surface.vertices, 3));
  g.setIndex(new T.BufferAttribute(road.surface.triangles, 1));
  const solid = stack(trianglesIn(new T.Scene().add(new T.Mesh(g)), bounds), 4);
  for (const s of [43, 280]) {
    const { x, z } = deck(s);
    assert.equal(locateRamp(x, z), undefined);
  }
  for (const side of [-1, 1]) {
    assert(!road.walkable(deck(130, side * 3.1, 1.62)));
  }
  let upper = 0;
  for (const w of [-1.8, -0.8, 0, 0.8, 1.8]) {
    let last;
    for (let s = 46; s <= 278; s += 0.25) {
      const p = deck(s, w),
        { x, y, z } = p;
      const hits = solid(x, z);
      const floor = hits.find((h) => h.y < y + 1)?.y;
      assert(
        Number.isFinite(floor) && Math.abs(floor - y) < 0.2,
        "missing ramp " + [s, w, floor, y],
      );
      if (last !== undefined)
        assert(Math.abs(floor - last) < 0.085, "step " + [s, w, floor, last]);
      last = floor;
      const driver = p.clone().setY(floor + 0.6);
      assert(!strayed(driver, road, []).off, "reset " + [s, w]);
      if (s < 70 || s > 260) continue;
      const eye = p.clone().setY(y + 1.62);
      assert(
        road.walkable(eye) && Math.abs(road.ground(eye) - floor) < 0.03,
        "walk " + [s, w],
      );
      const section = draw(x, z);
      assert(
        section.some(
          (t) => t.tri.mesh.name === "ramp" && Math.abs(t.y - floor) < 0.02,
        ),
        "deck " + [s, w],
      );
      const obstruction = section.find(
        (t) => t.y > floor + 0.04 && t.y < floor + 4.5,
      );
      assert(
        !obstruction,
        "obstruction " +
          [
            s,
            w,
            obstruction?.y,
            obstruction?.tri.mesh.geometry.attributes.position.count,
          ],
      );
      const top = pavingHeight(x, z);
      if (top === undefined) continue;
      assert(
        top - floor > 5.7 && hits.some((h) => Math.abs(h.y - top) < 0.05),
        "upper collision " + [s, w],
      );
      assert(
        Math.abs(road.ground(eye.setY(top + 1.62)) - top) < 0.05,
        "upper walking " + [s, w],
      );
      upper++;
    }
  }
  // The cars' lane past the museum lies on what the player would drive on.
  {
    const lane = flow.lanes.ramp21,
      surface = stack(
        trianglesIn(new T.Scene().add(new T.Mesh(g)), [1810, 140, 2030, 365]),
        4,
      );
    for (let s = 0; s <= lane.at.at(-1); s++) {
      const { pos } = placeOn(lane, s);
      const gap = Math.min(
        ...surface(pos.x, pos.z).map((h) => Math.abs(h.y - pos.y)),
      );
      assert(gap < 0.15, "a car off the road " + [s, pos.x, pos.z, gap]);
    }
  }
  assert(upper > 100);
  console.log("Ramp and upper road ok", { upper });
}

// Steer a hatchback along the lane with the game's real wheel controller.
// The test only supplies driver inputs after spawning on the existing fork.
export async function driveRamp(scene, road) {
  const { vehicle } = await import("../src/car.ts");
  const { LampField } = await import("../src/lamps.ts");
  const { makePath } = await import("../src/network.ts");
  const route = makePath(
    "probe",
    Array.from({ length: 245 }, (_, i) => deck(40 + i)),
  );
  const ring = road.paths[0],
    flow = road.flow;
  road.flow = { cars: [] };
  try {
    const v = await vehicle(scene, road, "hatch", new LampField());
    road.paths[0] = route;
    v.reset(3);
    road.paths[0] = ring;
    let i = 3;
    const last = v.car.position.clone(),
      keys = new Set();
    for (let tick = 0; tick < 3600; tick++) {
      const pos = v.car.position;
      assert(pos.distanceTo(last) < 0.5, "unexpected reset at " + (40 + i));
      last.copy(pos);
      while (
        i < 238 &&
        route.pts[i + 1].distanceTo(pos) < route.pts[i].distanceTo(pos)
      )
        i++;
      assert(
        Math.abs(pos.y - route.pts[i].y - 0.65) < 0.3,
        "wrong deck at " + (40 + i),
      );
      if (i === 238) {
        console.log("Ramp drive ok", { tick });
        return;
      }
      const goal = route.pts[i + 6]
        .clone()
        .sub(pos)
        .applyQuaternion(v.car.quaternion.clone().invert());
      const steer = T.MathUtils.clamp(goal.x * 0.32, -1, 1);
      v.step(keys, "D", undefined, {
        steer,
        throttle: v.speed() < 7 ? 0.62 : 0,
        brake: v.speed() > 8 ? 0.1 : 0,
      });
    }
    assert.fail("stalled at " + (40 + i));
  } finally {
    road.paths[0] = ring;
    road.flow = flow;
  }
}
