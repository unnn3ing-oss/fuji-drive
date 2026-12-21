import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const { road, lake } = JSON.parse(readFileSync("public/world.json", "utf8"));
const heights = readFileSync("public/dem.bin");
assert.equal(heights.length, 801 * 801 * 2);
let summit = 0;
for (let i = 0; i < heights.length; i += 2)
  summit = Math.max(summit, heights.readUInt16LE(i));
assert(summit > 3700 && summit < 3800);
assert.deepEqual(lake[0], lake.at(-1));
let length = 0;
for (const [i, [x, z]] of road.entries()) {
  const [u, v] = road[(i + 1) % road.length];
  const d = Math.hypot(x - u, z - v);
  assert(d > 0 && d < 250, "unexpected gap at " + i);
  length += d;
}
assert(length > 16500 && length < 17500);
console.log({ length, summit });

// Exercise a curved pair of poles and the final closing road segment.
import { Vector3 } from "three/webgpu";
import { poleFrame, cableSpan, pavement } from "../src/roadside.ts";
const points = Array.from(
  { length: 32 },
  (_, i) =>
    new Vector3(
      Math.sin((i * Math.PI) / 16) * 30,
      0,
      Math.cos((i * Math.PI) / 16) * 30,
    ),
);
const sides = points.map((p) => p.clone().normalize().negate());
const poles = points.map((p, i) => poleFrame(p, sides[i]));
for (const [i, frame] of poles.entries()) {
  const axis = new Vector3(1, 0, 0).transformDirection(frame.arm);
  assert(axis.distanceTo(sides[i]) < 1e-6);
  frame.anchors.forEach((a, j) => {
    const next = poles[(i + 1) % poles.length].anchors[j];
    const span = cableSpan(a, next);
    assert(span[0].distanceTo(a) < 1e-6 && span.at(-1).distanceTo(next) < 1e-6);
    assert(span[6].y < a.y);
    assert(Math.abs(a.clone().sub(frame.center).dot(axis)) < 1.1);
  });
}
const mesh = pavement(points, sides);
const { normal, uv } = mesh.attributes;
for (let i = 0; i < normal.count; i++) assert(normal.getY(i) > 0.99);
const row = uv.count / (points.length + 1);
for (let i = row; i < uv.count; i++) assert(uv.getY(i) > uv.getY(i - row));
for (const coord of ["getX", "getY"]) {
  const delta = uv[coord](uv.count - row) - uv[coord](0);
  assert(Math.abs(delta - Math.round(delta)) < 1e-4);
}

import { trafficModel, signalPhase } from "../src/traffic.ts";
import { CatmullRomCurve3 } from "three/webgpu";
const { bridge } = JSON.parse(readFileSync("public/world.json", "utf8"));
const span = new CatmullRomCurve3(bridge.map(([x, z]) => new Vector3(x, 0, z)));
assert(span.getLength() > 960 && span.getLength() < 1020);
for (const p of [bridge[0], bridge.at(-1)])
  assert(road.some(([x, z]) => x === p[0] && z === p[1]));
const path = span.getSpacedPoints(330);
const open = pavement(
  path,
  path.map((p, i) =>
    span
      .getTangentAt(i / 330)
      .applyAxisAngle(new Vector3(0, 1, 0), Math.PI / 2),
  ),
  false,
);
assert.equal(open.attributes.position.count, path.length * row);
assert(
  open.attributes.uv.array.every(Number.isFinite),
  "bridge texture coordinates must be finite",
);
for (let i = 0; i < 64; i++)
  assert(signalPhase(i) !== "green" || signalPhase(i, true) !== "green");
const ring = new CatmullRomCurve3(
  road.map(([x, z]) => new Vector3(x, 0, z)),
  true,
);
ring.arcLengthDivisions = 16000;
const pts = ring.getSpacedPoints(Math.round(ring.getLength() / 3));
pts.pop();
const lane = {
  pts,
  side: pts.map((_, i) =>
    ring
      .getTangentAt(i / pts.length)
      .applyAxisAngle(new Vector3(0, 1, 0), Math.PI / 2),
  ),
};
const flow = trafficModel(lane, [400], 0);
const driver = flow.cars[1];
driver.index = 340;
for (let i = 0; i < 60 * 25; i++) flow.advance(1 / 60, []);
assert(
  driver.index < 400 && driver.index > 395 && driver.speed < 0.1,
  "stop before the red signal",
);
for (let i = 0; i < 60 * 12; i++) flow.advance(1 / 60, []);
assert(driver.index > 400, "depart after green");
