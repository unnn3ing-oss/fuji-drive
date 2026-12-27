import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { Vector3 } from "three/webgpu";

registerHooks({
  resolve: (name, context, next) =>
    next(/^\.{1,2}\/[a-z0-9/]+$/.test(name) ? name + ".ts" : name, context),
});
const {
  makePath,
  roadPoint,
  half,
  crossSectionAt,
  laneAtPoint,
  roadEdge,
  roadway,
} = await import("../src/network.ts");
const { standardCrossSection, sectionAt, route137Section } =
  await import("../src/crosssection.ts");
const {
  widthStandard,
  alignmentStandard,
  JP_ROAD_MARKINGS,
  JP_TRAFFIC_CONTROL,
} = await import("../src/roadstandards.ts");
const { roadPavement } = await import("../src/roadside.ts");
const { deckCollider, roadColliders } = await import("../src/elevation.ts");
const { sampleLane } = await import("../src/traffic.ts");

// Route 137 retains the legacy pavement and paint through the taper.
assert.equal(route137Section(112).slabInnerM, 3.2);
assert.equal(route137Section(118).edgeLineM, 6.92);
assert.equal(route137Section(126).edgeLineM, 6.5);
for (const [d, width] of [
  [262, 6.9],
  [277, 5.3],
  [292, 3.7],
  [312, 3.7],
]) {
  const section = route137Section(d);
  assert.ok(Math.abs(section.pavedLeftM - width) < 1e-9);
  assert.ok(Math.abs(section.edgeLineM - (width - 0.4)) < 1e-9);
}
for (let d = 263; d <= 292; d++) {
  assert.ok(route137Section(d).pavedLeftM < route137Section(d - 1).pavedLeftM);
}

const { crossfalls, rise, roadRoll } = await import("../src/crossfall.ts");
const crown = { crownPercent: 2, superelevationPercent: 0 };
for (const sign of [-1, 1]) {
  assert.equal(rise(crown, sign * 3), -0.06);
  assert.ok(roadRoll(crown, sign * 1.62, sign) > 0);
  // A circle of radius 60 m must bank inward in either travel direction.
  const circle = makePath(
    "ring",
    Array.from({ length: 126 }, (_, i) => {
      const a = (sign * i * 2 * Math.PI) / 126;
      return new Vector3(60 * Math.cos(a), 0, 60 * Math.sin(a));
    }),
    true,
  );
  circle.slopes = crossfalls(circle);
  for (const [i, slope] of circle.slopes.entries()) {
    assert.ok(Math.abs(slope.superelevationPercent - 4 * sign) < 1e-8);
    const inside = roadPoint(circle, i, -sign * 3);
    assert.ok(Math.hypot(inside.x, inside.z) < 60 && inside.y < -0.11);
    assert.ok(roadRoll(slope, 1.62, 1) * sign < 0);
    assert.ok(roadRoll(slope, -1.62, -1) * sign > 0);
  }
}

const points = [
  new Vector3(0, 0, 0),
  new Vector3(10, 3, 0),
  new Vector3(10, 4, 10),
];
for (const [id, expected] of Object.entries({
  ring: 3.7,
  bridge: 3.7,
  "slip-south": 2.75,
  "stub-south": 3.7,
  bypass: 3.7,
  lakeside: 2.5,
  other: 3.7,
})) {
  const path = makePath(id, points);
  assert.deepEqual(path.stations, [0, 10, 20]);
  assert.equal(path.lengthM, 20);
  assert.equal(half(path), expected);
  assert.equal(crossSectionAt(path, 20).pavedLeftM, expected);
  assert.equal(crossSectionAt(path, 20).pavedRightM, expected);
  assert.equal(crossSectionAt(path, 20).crownPercent, 0);
  assert.equal(crossSectionAt(path, 21), undefined);
  assert.equal(crossSectionAt(path, -1), undefined);
  assert.equal(path.sections[0].roadProfileId, undefined);
  const geometry = roadPavement(path);
  const pos = geometry.getAttribute("position");
  assert(Math.abs(Math.abs(pos.getZ(0)) - expected) < 1e-6);
  geometry.dispose();
}
const ring = makePath("ring", points, true);
assert.equal(ring.lengthM, 20 + Math.sqrt(200));
assert.equal(crossSectionAt(ring, ring.lengthM), crossSectionAt(ring, 0));
assert.equal(crossSectionAt(ring, -1), crossSectionAt(ring, ring.lengthM - 1));

const straight = makePath("ring", points.slice(0, 2));
const lanes = crossSectionAt(straight, 0).lanes;
assert.equal(lanes[0].widthM / 2, 1.62);
assert.equal(sampleLane(straight, 0, 1).pos.distanceTo(straight.pts[0]), 1.62);
assert.equal(sampleLane(straight, 0, -1).pos.distanceTo(straight.pts[0]), 1.62);

const section = straight.sections[0];
const split = [
  { ...section, id: "first", endS: 4 },
  { ...section, id: "second", startS: 4 },
];
assert.equal(sectionAt(split, 4).id, "second");
assert.equal(sectionAt(split, 10).id, "second");
assert.equal(sectionAt(split, 10, true).id, "first");
assert.equal(sectionAt(split, NaN), undefined);

const rural = standardCrossSection("type3-class3");
assert.equal(rural.pavedLeftM + rural.pavedRightM, 7.5);
assert.equal(rural.lanes.length, 2);
assert.equal(rural.crownPercent, 2);
const narrow = standardCrossSection("type3-class5");
assert.equal(narrow.lanes[0].type, "shared");
assert.equal(narrow.lanes[0].widthM, 4);
assert.equal(narrow.pavedLeftM + narrow.pavedRightM, 5);
assert.equal(widthStandard("type3-class3").exceptionLeftShoulderWidthM, 0.5);
assert.equal(alignmentStandard(40).minCurveRadiusM, 60);
assert.equal(alignmentStandard(40).exceptionCurveRadiusM, 50);
assert.equal(JP_ROAD_MARKINGS.markings.noLaneChange.color, "yellow");
assert.equal(JP_TRAFFIC_CONTROL.stopLineBeforeCrossing.maxM, 5);

// A synthetic asymmetric section changes both edges and lane centres. It
// must affect the normal rendering and collision/AI entry points without
// changing the legacy world data.
const variable = makePath("bridge", [
  new Vector3(0, 0, 0),
  new Vector3(10, 0, 0),
  new Vector3(20, 0, 0),
]);
const original = variable.sections[0];
const changed = {
  ...rural,
  pavedLeftM: 4,
  pavedRightM: 2.5,
  leftSide: [
    { type: "shoulder", widthM: 0.5 },
    { type: "sidewalk", widthM: 1 },
  ],
  rightSide: [{ type: "sidewalk", widthM: 1.5 }],
  crownPercent: 0,
};
variable.sections = [
  { ...original, endS: 10 },
  { ...original, id: "widened", startS: 10, crossSection: changed },
];
const mesh = roadPavement(variable);
const vertices = mesh.getAttribute("position");
assert.equal(vertices.getZ(9), 2.5);
assert.equal(vertices.getZ(17), -4);
assert.equal(roadEdge(variable, 1, -1, true), -4);
assert.equal(roadEdge(variable, 1, 1, true), 5);
const deck = deckCollider(variable);
assert.equal(deck.vertices[11 * 3 + 2], 4);
assert.equal(deck.vertices[21 * 3 + 2], -5);
// The nine rendered pavement vertices in every row match the collision mesh.
for (let i = 0; i < 3; i++) {
  for (let j = 0; j < 9; j++) {
    const k = (i * 11 + 1 + j) * 3;
    assert.deepEqual(Array.from(deck.vertices.slice(k, k + 3)), [
      vertices.getX(i * 9 + j),
      vertices.getY(i * 9 + j),
      vertices.getZ(i * 9 + j),
    ]);
  }
}
assert.equal(laneAtPoint(variable, 1, 1), 2);
assert.equal(laneAtPoint(variable, 1, -1), -1);
assert.equal(sampleLane(variable, 1, 1).pos.z, -2);
assert.equal(sampleLane(variable, 1, -1).pos.z, 1);
const paved = roadway([variable]);
assert.equal(paved(15, -3.9), true);
assert.equal(paved(15, 2.6), false);
const ground = roadColliders([variable], []);
for (let i = 0; i < 3; i++) {
  for (let j = 0; j < 9; j++) {
    const k = (i * 11 + 1 + j) * 3;
    assert.deepEqual(Array.from(ground.vertices.slice(k, k + 3)), [
      vertices.getX(i * 9 + j),
      vertices.getY(i * 9 + j),
      vertices.getZ(i * 9 + j),
    ]);
  }
}
mesh.dispose();
console.log("Road standards and legacy cross-section compatibility verified.");
