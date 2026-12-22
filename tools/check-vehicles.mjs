import assert from "node:assert/strict";
import { Box3, Vector3 } from "three/webgpu";
import { SPECS, buildExterior, extent } from "../src/vehicles.ts";

const near = (a, b, tolerance, what) =>
  assert(Math.abs(a - b) <= tolerance, `${what}: ${a.toFixed(3)} vs ${b}`);
for (const id of Object.keys(SPECS))
  for (const detail of ["high", "low"]) {
    const spec = SPECS[id],
      car = buildExterior(id, { detail }),
      name = `${id} ${detail}`;
    let calls = 0,
      triangles = 0;
    const body = new Box3(),
      point = new Vector3();
    car.group.updateMatrixWorld(true);
    car.group.traverse((o) => {
      if (!o.isMesh) return;
      const { position, normal } = o.geometry.attributes;
      calls++;
      triangles += position.count / 3;
      for (const v of [position, normal])
        assert(v.array.every(Number.isFinite), `${name}: broken ${o.name}`);
      if (detail === "high" && o !== car.mirrors)
        for (let i = 0; i < position.count; i++)
          body.expandByPoint(
            point.fromBufferAttribute(position, i).applyMatrix4(o.matrixWorld),
          );
    });
    console.log(`${name}: ${calls} draw calls, ${triangles} triangles`);
    assert(calls <= (detail === "high" ? 15 : 4), `${name}: draw calls`);
    if (detail === "low") {
      assert(triangles <= 1500, `${name}: ${triangles} triangles`);
      assert.equal(car.headlamps, null);
    } else {
      const { front, rear } = extent(id);
      near(body.min.z, front, 0.035, `${name} front`);
      near(body.max.z, rear, 0.035, `${name} rear`);
      near(body.min.y, 0, 0.002, `${name} ground`);
      // The aerial and roof bars may stand above the nominal height.
      assert(body.max.y > spec.height - 0.03, `${name} height`);
      assert(body.max.y < spec.height + 0.15, `${name} height`);
      assert.equal(car.wheels.length, 4);
      const [fl, fr, rl] = car.wheels.map((w) => w.position);
      assert(fl.x < 0 && fr.x > 0 && fl.z < 0 && rl.z > 0, `${name}: axes`);
      near(rl.z - fl.z, spec.wheelbase, 1e-6, `${name} wheelbase`);
    }
    // Shared geometry, separate lamps.
    const again = buildExterior(id, { detail });
    const mesh = (c) => c.group.children[0].geometry;
    assert.equal(mesh(again), mesh(car));
    assert.notEqual(again.rearLamps, car.rearLamps);
  }
console.log("Vehicle models OK");
