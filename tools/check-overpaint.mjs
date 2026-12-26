// Coordinates are 32-bit floats of about 0.1 mm here, hence the tolerances.
// Orange is always on top: whatever white or worn paint an orange line covers
// is cut away when the paint is built. The data is not touched.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { PlaneGeometry } from "three/webgpu";
registerHooks({
  resolve: (name, context, next) =>
    next(/^\.{1,2}\/[a-z0-9/]+$/.test(name) ? name + ".ts" : name, context),
});
const P = await import("../src/paintdata.ts");
const { buildPaint, orangeCover } = await import("../src/paintdraw.ts");

const file = P.validate(
  JSON.parse(readFileSync("src/road-data/north-paint.json", "utf8")),
);
const only = (lines, more = {}) => ({
  ...file,
  lines,
  shapes: [],
  texts: [],
  hatches: [],
  outside: [],
  guides: [],
  ...more,
});
const line = (id, color, points, more = {}) => ({
  id,
  color,
  width: 0.15,
  points,
  ...more,
});

/** Triangles of the built paint as {p: [[x, z] x3], orange}. */
function triangles(data) {
  const made = buildPaint(data, () => 0);
  return [made.traced, made.faded, made.edge].flatMap((g) => {
    const p = g.getAttribute("position"),
      c = g.getAttribute("color");
    return Array.from({ length: p.count / 3 }, (_, n) => ({
      p: [0, 1, 2].map((k) => [p.getX(n * 3 + k), p.getZ(n * 3 + k)]),
      y: p.getY(n * 3),
      orange: c.getZ(n * 3) < 0.15 && c.getX(n * 3) > 0.6,
    }));
  });
}
const area = ([a, b, c]) =>
  Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
const total = (list) => list.reduce((sum, t) => sum + area(t.p), 0);
const white = (data) => triangles(data).filter((t) => !t.orange);
const inside = ([x, z], [a, b, c]) => {
  // Metres from each side, signed.
  const side = (p, q) =>
    ((q[0] - p[0]) * (z - p[1]) - (q[1] - p[1]) * (x - p[0])) /
    Math.hypot(q[0] - p[0], q[1] - p[1]);
  const s = [side(a, b), side(b, c), side(c, a)];
  // Strictly inside, by more than a millimetre.
  return s.every((v) => v > 1e-3) || s.every((v) => v < -1e-3);
};
/** No white or worn paint left where the orange is, and no two faces there. */
function clipped(data, what) {
  const all = triangles(data),
    orange = all.filter((t) => t.orange);
  for (const t of all.filter((t) => !t.orange))
    for (let i = 0; i <= 12; i++)
      for (let j = 0; i + j <= 12; j++) {
        const at = [0, 1].map(
          (k) =>
            t.p[0][k] +
            ((t.p[1][k] - t.p[0][k]) * i) / 12 +
            ((t.p[2][k] - t.p[0][k]) * j) / 12,
        );
        assert(
          !orange.some((o) => inside(at, o.p)),
          `${what}: white on orange at ${at.map((v) => v.toFixed(3))}`,
        );
      }
}

// A white line across an orange one loses just the crossing.
const orange = line("o", "orange", [
  [1600, 540],
  [1610, 540],
]);
for (const color of ["white", "worn"]) {
  const across = line("w", color, [
    [1605, 538],
    [1605, 542],
  ]);
  const data = only([orange, across]),
    before = JSON.stringify(data);
  clipped(data, color);
  assert(
    Math.abs(total(white(data)) - (4 - 0.15) * 0.15) < 2e-3,
    `${color}: ${total(white(data))}`,
  );
  assert.equal(JSON.stringify(data), before, "the data is left as it was");
  // The orange moved away: the white is whole again, triangle for triangle.
  const away = only([P.translate(data, ["o"], 0, 20).lines[0], across]);
  assert.deepEqual(
    white(away).map((t) => t.p),
    white(only([across])).map((t) => t.p),
  );
}
// Of a dashed orange line only the dashes cover.
{
  const dashed = line(
    "o",
    "orange",
    [
      [1600, 540],
      [1610, 540],
    ],
    { dash: 2, gap: 2 },
  );
  const along = line("w", "white", [
    [1600, 540],
    [1610, 540],
  ]);
  const data = only([dashed, along]);
  clipped(data, "dashed");
  assert(Math.abs(total(white(data)) - 4 * 0.15) < 2e-3);
}
// Shapes and hatching, with what stands outside the area too.
{
  let data = only([orange]);
  data = P.place(data, "bar", [1605, 540], 0).data;
  data = P.place(data, "hatch", [1602, 540], Math.PI / 2).data;
  data.outside = [
    {
      color: "orange",
      width: 0.15,
      points: [
        [1600, 541],
        [1610, 541],
      ],
    },
  ];
  clipped(data, "shapes");
  const bar = P.place(only([]), "bar", [1605, 540], 0).data;
  // 0.45 m wide, over two orange lines of 0.15 m, one of them outside.
  const whole = total(white(bar));
  assert(Math.abs(whole - 3 * 0.45) < 2e-3);
  const cut = total(white({ ...bar, lines: [orange], outside: data.outside }));
  assert(Math.abs(whole - cut - 2 * 0.15 * 0.45) < 2e-3, `${whole - cut}`);
}
// A sheet of lettering is cut as well, its picture staying where it was.
{
  const sheet = new PlaneGeometry(1, 2).rotateX(-Math.PI / 2);
  sheet.translate(1605, 7, 540);
  const out = orangeCover(only([orange]))(sheet);
  const p = out.getAttribute("position"),
    uv = out.getAttribute("uv");
  let sum = 0;
  for (let i = 0; i < p.count; i += 3)
    sum += area([0, 1, 2].map((k) => [p.getX(i + k), p.getZ(i + k)]));
  assert(Math.abs(sum - (2 - 0.15)) < 2e-3, `${sum}`);
  for (let i = 0; i < p.count; i++) {
    assert.equal(p.getY(i), 7);
    assert(Math.abs(uv.getX(i) - (p.getX(i) - 1604.5)) < 2e-3);
    assert(Math.abs(uv.getY(i) - (541 - p.getZ(i)) / 2) < 2e-3);
  }
}
// The game's own drawing.
clipped(file, "the data file");
console.log("orange on top ok");
