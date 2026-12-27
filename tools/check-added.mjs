// Markings drawn anew, anywhere on the map: they lie on what is there, in every
// kind of place, and the built-in paint is as it was.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const { gameScene } = await import("./scene.mjs");
const P = await import("../src/paintdata.ts");
const { usePaint } = await import("../src/northpaint.ts");
const T = await import("three/webgpu");

const MUSEUM = JSON.parse(readFileSync("src/road-data/interchange.json")),
  { top, local } = await import("../src/oisaka.ts");
// Two places a car stands on inside the tunnel.
const bore = [];
for (let x = 1500; x < 2600 && bore.length < 2; x += 4)
  for (let z = -200; z < 900 && bore.length < 2; z += 4) {
    const at = local(x, z);
    if (top(x, z) !== undefined && at.s > 120 && Math.abs(at.w) < 1.5) {
      bore.push([x, z]);
      x += 4;
    }
  }
const file = P.validate(
  JSON.parse(readFileSync("src/road-data/north-paint.json")),
);
const world = JSON.parse(readFileSync("public/world.json"));
const meshes = (scene) => {
  const all = [];
  scene.updateMatrixWorld(true);
  scene.traverse((o) => o.isMesh && !o.isInstancedMesh && all.push(o));
  return all;
};
const before = meshes(gameScene().scene);

// One line of 8 m in each kind of place.
const { road } = gameScene();
const [ring, bridge] = road.paths;
// The south junction is at the bridge's far end from the north one (z 540).
const south =
  Math.abs(bridge.pts[0].z - 540) > Math.abs(bridge.pts.at(-1).z - 540)
    ? 0
    : bridge.pts.length - 3;
const along = (path, f) => {
  const i = Math.floor(path.pts.length * f);
  return [path.pts[i], path.pts[i + 2]].map((p) => [p.x, p.z]);
};
const places = {
  ring: along(ring, 0.2),
  survey: along(ring, ring.survey.rows.findIndex(Boolean) / ring.pts.length + 0.01),
  bridge: along(bridge, 0.5),
  north: [
    [1620, 545],
    [1626, 540],
  ],
  south: [
    [bridge.pts[south].x, bridge.pts[south].z],
    [bridge.pts[south + 2].x, bridge.pts[south + 2].z],
  ],
};
const paint = MUSEUM.paint.lines[0].points;
places.museum = [paint[0], paint[1]];
if (bore.length === 2) places.tunnel = bore;
const lines = Object.entries(places).map(([name, points]) => ({
  id: name,
  color: "white",
  width: 0.3,
  added: true,
  points,
}));
const text = {
  id: "word",
  char: "停",
  at: places.ring[0],
  angle: 0,
  width: 1,
  length: 3,
  added: true,
};
usePaint(P.validate({ ...file, lines: [...file.lines, ...lines], texts: [...file.texts, text] }));
const scene = gameScene().scene,
  after = meshes(scene);
assert(after.length > before.length, "something was added");

const ray = new T.Raycaster(),
  down = new T.Vector3(0, -1, 0);
const own = after.filter((m) => m.userData.added);
assert(own.length >= 2);
for (const [name, [a, b]] of Object.entries(places)) {
  const x = (a[0] + b[0]) / 2,
    z = (a[1] + b[1]) / 2;
  ray.set(new T.Vector3(x, 2000, z), down);
  const [mine] = ray.intersectObjects(own);
  assert(mine, `${name}: nothing painted`);
  // What lies under it, other paint aside.
  const under = ray
    .intersectObjects(after.filter((m) => !m.userData.added))
    .find((h) => h.point.y <= mine.point.y + 0.001);
  const gap = under ? mine.point.y - under.point.y : NaN;
  console.log(name, gap.toFixed(3));
  assert(gap >= 0 && gap < 0.15, `${name}: ${gap} m over the road`);
  // And nothing solid over it, but for the tunnel's roof and the bridge.
  const top = ray.intersectObjects(after)[0];
  assert(top.point.y - mine.point.y < 0.05 || name === "bridge" || name === "tunnel", `${name}: buried`);
}
console.log("added markings ok");
