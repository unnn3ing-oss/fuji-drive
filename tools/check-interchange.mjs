// The museum interchange, as the car meets it: a continuous surface with no
// holes or steps along every way through it and across each way's width, the
// survey's edge met without a step, nothing else paved on top of it, the ground
// under it, its paint on it and not doubling the survey's, the tunnel mouth
// shut.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { Vector3 } from "three/webgpu";
registerHooks({
  resolve: (name, context, next) =>
    next(/^\.{1,2}\/[a-z0-9]+$/.test(name) ? name + ".ts" : name, context),
});
const { roadNetwork, roadColliders, groundModel } =
  await import("../src/elevation.ts");
const { groundGeometry, drawnHeight } = await import("../src/ground.ts");
const { inPolygon } = await import("../src/network.ts");
const { interchange, pavingHeight, drape } =
  await import("../src/interchange.ts");
const { sidewalkGeometry, surveyPaint } = await import("../src/sidewalks.ts");

const read = (name) => JSON.parse(readFileSync("public/" + name));
const map = read("world.json"),
  profile = read("profile.json"),
  book = read("ring-survey.json");
const { ring, links, centers } = roadNetwork(map, profile, book.stretches);
const museum = interchange(),
  walks = sidewalkGeometry(ring);
for (const g of Object.values(walks)) drape(g, -0.015);
drape(walks.asphalt, -0.02);
const surface = roadColliders([ring, ...links], centers, [
  walks.bed,
  museum.paving,
  museum.verge,
  museum.walk,
]);

/** The highest triangle of a mesh over a place. */
function over(vertices, triangles) {
  const land = [];
  for (let i = 0; i < triangles.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => triangles[i + k] * 3);
    const area =
      (vertices[b] - vertices[a]) * (vertices[c + 2] - vertices[a + 2]) -
      (vertices[c] - vertices[a]) * (vertices[b + 2] - vertices[a + 2]);
    // Walls and slivers cover no ground, and divide by nothing.
    if (Math.abs(area) > 1e-6)
      for (const j of [a, b, c])
        land.push(vertices[j], vertices[j + 1], vertices[j + 2]);
  }
  return drawnHeight([{ land }]);
}
const solid = over(surface.vertices, [...surface.triangles]);

// Every way through, in map metres: the 137 to the tunnel, the small loop from
// old route 21 and back to it, and the link up from the south-west lane.
const WAYS = {
  "137 to the tunnel": [
    [1872, 346],
    [1890, 336],
    [1921, 316],
    [1946, 299],
    [1975, 278],
    [1993, 265],
    [2010, 252],
    [2021, 243],
  ],
  "137 south-west lane": [
    [2022, 244],
    [1995, 268],
    [1960, 292],
    [1925, 317],
    [1890, 340],
    [1872, 348],
  ],
  "loop off old 21": [
    [1921, 279],
    [1928, 284],
    [1938, 289],
    [1948, 290],
    [1965, 283],
    [1985, 269],
  ],
  "link to old 21": [
    [1945, 298],
    [1936, 297],
    [1929, 291],
    [1924, 283],
    [1922, 278],
  ],
};
const HALF = 1.1; // half a car
let samples = 0;
for (const [name, way] of Object.entries(WAYS))
  for (let i = 1; i < way.length; i++) {
    const [ax, az] = way[i - 1],
      [bx, bz] = way[i],
      long = Math.hypot(bx - ax, bz - az);
    let before;
    for (let d = 0; d <= long; d += 0.5) {
      const heights = [-HALF, 0, HALF].map((w) => {
        const x = ax + ((bx - ax) * d) / long - ((bz - az) / long) * w,
          z = az + ((bz - az) * d) / long + ((bx - ax) / long) * w,
          y = solid(x, z);
        assert(
          y !== undefined,
          `hole on ${name} at ${x.toFixed(1)},${z.toFixed(1)}`,
        );
        const paved = pavingHeight(x, z);
        if (paved !== undefined)
          assert(
            Math.abs(y - paved) < 0.08,
            `${name}: ${(y - paved).toFixed(2)} m off the paving at ${x.toFixed(1)},${z.toFixed(1)}`,
          );
        samples++;
        return y;
      });
      if (before)
        heights.forEach((y, k) =>
          assert(
            Math.abs(y - before[k]) < 0.09,
            `${name}: step of ${(y - before[k]).toFixed(2)} m near ${ax},${az}`,
          ),
        );
      before = heights;
    }
  }

// Inside the outline: paved without holes, nothing of the side roads drawn over
// it, and the ground below.
const model = groundModel(
  profile.grid,
  new Uint16Array(readFileSync("public/ground.bin").buffer),
  [ring, ...links],
  undefined,
  centers,
  map.lake,
);
const ground = drawnHeight(groundGeometry(model, profile.grid, []).tiles);
const all = (g) =>
  g.index
    ? [...g.index.array]
    : [...Array(g.getAttribute("position").count).keys()];
const sideRoads = over(
  walks.asphalt.getAttribute("position").array,
  all(walks.asphalt),
);
const outline = museum.areas[0];
const rimGap = (x, z) =>
  Math.min(
    ...outline.map(([ax, az], i) => {
      const [bx, bz] = outline[(i + 1) % outline.length],
        u = bx - ax,
        v = bz - az;
      const t = Math.min(
        1,
        Math.max(0, ((x - ax) * u + (z - az) * v) / (u * u + v * v)),
      );
      return Math.hypot(x - ax - u * t, z - az - v * t);
    }),
  );
let inside = 0;
for (let x = 1865; x < 2030; x += 0.5)
  for (let z = 235; z < 355; z += 0.5) {
    if (!inPolygon(x, z, outline) || rimGap(x, z) < 0.3) continue;
    const y = pavingHeight(x, z);
    assert(y !== undefined, `paving missing at ${x},${z}`);
    const land = ground(x, z);
    assert(
      land === undefined || land < y - 0.03,
      `ground through the paving at ${x},${z}: ${(land - y).toFixed(2)}`,
    );
    const other = sideRoads(x, z);
    assert(
      other === undefined || other < y - 0.004 || rimGap(x, z) < 0.5,
      `a side road drawn over the paving at ${x},${z}: ${(other - y).toFixed(2)}`,
    );
    inside++;
  }
assert(inside > 8000, "paved squares " + inside);

// The survey's edge, where the two meet.
const DATA = (await import("../src/interchange.ts")).INTERCHANGE;
let joins = 0;
for (const [from, to] of DATA.joined)
  for (let i = from; i < to; i++) {
    const [ax, az] = DATA.outline[i],
      [bx, bz] = DATA.outline[(i + 1) % DATA.outline.length],
      x = (ax + bx) / 2,
      z = (az + bz) / 2,
      long = Math.hypot(bx - ax, bz - az) || 1;
    // A hand's breadth either side of the join.
    const [a, b] = [-0.15, 0.15].map((w) =>
      solid(x - ((bz - az) / long) * w, z + ((bx - ax) / long) * w),
    );
    assert(
      a !== undefined && b !== undefined && Math.abs(a - b) < 0.08,
      `join at ${x.toFixed(1)},${z.toFixed(1)}: ${a} ${b}`,
    );
    joins++;
  }
assert(joins > 20);

// Paint: on the paving (or its rim), and never beside the survey's own line.
const survey = Object.values(surveyPaint(ring)).map(drape);
const painted = survey.map((g) =>
  over(g.getAttribute("position").array, all(g)),
);
for (const { points } of DATA.paint.lines)
  for (let i = 1; i < points.length; i++) {
    const [ax, az] = points[i - 1],
      [bx, bz] = points[i],
      x = (ax + bx) / 2,
      z = (az + bz) / 2;
    assert(
      inPolygon(x, z, outline) || rimGap(x, z) < 0.4,
      `paint off the paving at ${x.toFixed(1)},${z.toFixed(1)}`,
    );
    const long = Math.hypot(bx - ax, bz - az);
    for (const w of [-0.45, -0.3, 0.3, 0.45])
      assert(
        !painted.some(
          (p) =>
            p(x - ((bz - az) / long) * w, z + ((bx - ax) / long) * w) !==
            undefined,
        ) || long < 1.5,
        `painted twice at ${x.toFixed(1)},${z.toFixed(1)}`,
      );
  }

// The tunnel mouth is shut across the whole road.
const [shut] = museum.portal.barriers;
assert(
  shut.length >= 10 && Math.hypot(shut.p.x - 2023, shut.p.z - 241.5) < 3,
  "barrier at the mouth",
);

console.log({ samples, inside, joins });
console.log("interchange ok");
