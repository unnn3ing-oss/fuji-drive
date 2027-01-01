// Edits of the built-in markings: with none the world is as it was; every line
// has an id that lasts and a curve that follows it; an edit takes the place of
// its own line only, on the surface that line was on.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const { stack, trianglesIn } = await import("./scene.mjs");
const T = await import("three/webgpu");
const P = await import("../src/paintdata.ts");
const E = await import("../src/paintedits.ts");
const W = await import("../src/paintwork.ts");
const R = await import("../src/paintrecord.ts");
const { fitLine } = await import("../src/paintfit.ts");
const { deviation } = await import("../src/anchor/shape.ts");
const { Controller } = await import("../src/anchor/controller.ts");
const O = await import("../src/anchor/ops.ts");
const M = await import("../src/anchor/model.ts");
const { collectPaint } = await import("../src/paintcollect.ts");
const { build } = await import("../src/world.ts");
const { saveCommit } = await import("./save-commit.mjs");
const { paintHandler } = await import("./paint-save.mjs");

const json = (name) => JSON.parse(readFileSync("public/" + name));
const bytes = (name) => {
  const b = readFileSync("public/" + name);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
};
const world = (taking) => {
  const scene = new T.Scene();
  const road = build(
    scene,
    json("world.json"),
    bytes("dem.bin"),
    json("profile.json"),
    bytes("ground.bin"),
    json("ring-survey.json").stretches,
    json("ring-align.json"),
    undefined,
    taking,
  );
  scene.updateMatrixWorld(true);
  return { scene, road };
};
/** Every mesh, in order, as a digest of all that is drawn of it. */
const digest = ({ scene }) => {
  const out = [];
  scene.traverse((o) => {
    if (!o.isMesh && !o.isLine) return;
    const h = createHash("sha1");
    const add = (a) =>
      h.update(Buffer.from(a.buffer, a.byteOffset, a.byteLength));
    for (const name of Object.keys(o.geometry.attributes).sort())
      add(o.geometry.attributes[name].array);
    if (o.geometry.index) add(o.geometry.index.array);
    if (o.isInstancedMesh) add(o.instanceMatrix.array);
    h.update(String(o.matrixWorld.elements));
    out.push(h.digest("hex"));
  });
  return out;
};

// The project's own edits, whatever the user has saved: sound, and every one
// of them applies. The rest of this check uses edits of its own.
const project = E.fileEdits();
if (Object.keys(project.edits).length) {
  E.usePaintEdits(project);
  const { painted } = world(false).road;
  assert.deepEqual(painted.conflicts, [], "the project's paint-edits.json");
  assert.deepEqual(painted.broken, []);
}

// --- With no edits -----------------------------------------------------------

E.usePaintEdits({ version: 1, edits: {} });
const plain = world(false);
const recorded = world(true);
const { lines, shapes, conflicts } = recorded.road.painted;
assert.deepEqual(
  digest(recorded),
  digest(plain),
  "taking the paint down changes nothing drawn",
);
assert.equal(recorded.scene.getObjectByName("paint-edits"), undefined);
assert.deepEqual(conflicts, []);

// Ids: one each, and the same from the game and from the editor's collection.
const ids = lines.map((l) => l.id);
assert.equal(new Set(ids).size, ids.length, "ids are unique");
assert.ok(ids.every((id) => id.length <= 60));
const collected = collectPaint(
  json("world.json"),
  json("profile.json"),
  json("ring-survey.json").stretches,
  json("ring-align.json"),
);
const forms = (all) => all.map((l) => `${l.id} ${l.fp}`).sort();
assert.deepEqual(forms(collected.lines), forms(lines), "the editor's lines");
assert.equal(collected.shapes.length, shapes.length);
for (const source of [
  "ring/centre",
  "ring/edge-left",
  "ring/edge-right",
  "ring/no-passing",
  "bridge/edge",
  "bridge/centre",
  "survey/centre",
  "survey/line",
  "survey/stop",
  "museum/loop",
  "oisaka/tunnel",
  "ramp/edge",
  "south/hatch",
  "south/line",
  "south/stop",
  "south/ring-stop",
  "south/edge",
])
  assert.ok(
    ids.some((id) => id.startsWith(source + ":")),
    `no line from ${source}`,
  );
// Dashed lines are one line each, not a line to a dash.
{
  const dashed = lines.filter((l) => l.dash);
  const long = dashed.filter((l) => length(l.points) > 3 * l.dash);
  assert.ok(long.length > dashed.length * 0.9, "a line to a dash");
}
assert.ok(lines.some((l) => l.spans?.length > 8));

function length(points) {
  return R.lengthAlong(points);
}

// --- Curves of few anchors ---------------------------------------------------

let anchors = 0,
  points = 0,
  worst = 0;
for (const l of lines) {
  const curve = fitLine(l.points, l.id);
  const off = deviation(l.points, P.sample(curve));
  worst = Math.max(worst, off);
  assert.ok(off <= 0.03, `${l.id}: ${off.toFixed(3)} m off its line`);
  anchors += curve.anchors.length;
  points += l.points.length;
}
assert.ok(anchors < points / 2.5, `${anchors} anchors for ${points} points`);

// --- A run chosen, and taken out ---------------------------------------------

{
  const path = (id, closed, ps) => ({
    id,
    closed,
    anchors: ps.map((p, i) => ({
      id: `${id}${i}`,
      p,
      in: null,
      out: null,
      mode: "corner",
    })),
  });
  const doc = {
    ...M.empty(),
    paths: [
      path(
        "a",
        false,
        [0, 1, 2, 3, 4, 5].map((x) => [x * 10, 0]),
      ),
      path("c", true, [
        [0, 20],
        [10, 20],
        [10, 30],
        [0, 30],
        [-2, 25],
      ]),
      path("b", false, [
        [0, 40],
        [10, 40],
      ]),
    ],
  };
  assert.deepEqual(O.between(doc, "a4", "a1").ids, ["a1", "a2", "a3", "a4"]);
  assert.deepEqual(O.between(doc, "c0", "c3").ids, ["c3", "c4", "c0"]);
  assert.equal(O.between(doc, "a0", "b0"), null);
  const cut = O.cutRun(doc, "a", ["a1", "a2", "a3", "a4"]);
  assert.deepEqual(
    cut.paths.slice(0, 2).map((p) => p.anchors.map((a) => a.id)),
    [
      ["a0", "a1"],
      ["a4", "a5"],
    ],
  );
  const opened = O.cutRun(doc, "c", ["c0", "c1", "c2"]);
  assert.equal(opened.paths[1].closed, false);
  assert.deepEqual(
    opened.paths[1].anchors.map((a) => a.id),
    ["c2", "c3", "c4", "c0"],
  );

  // With the pointer: Shift on a second point of the same line takes the run.
  const c = new Controller(doc);
  c.tool = "direct";
  c.snapOn = false;
  c.view = { cx: 25, cz: 20, scale: 10 };
  const press = (p, shift) => {
    const s = c.screen(p);
    c.down(s, { shift, alt: false });
    c.up(s, { shift, alt: false });
  };
  const chosen = () => [...c.state.anchors].sort();
  c.ranges = () => true;
  press([10, 0]);
  press([40, 0], true);
  assert.deepEqual(chosen(), ["a1", "a2", "a3", "a4"]);
  assert.ok(c.chosenRun());
  press([0, 40], true); // another line: that point is added, as before
  assert.deepEqual(chosen(), ["a1", "a2", "a3", "a4", "b0"]);
  assert.equal(c.chosenRun(), null);
  press([0, 40], true); // and taken out again
  press([10, 0]);
  press([30, 0], true);
  c.remove();
  assert.deepEqual(
    c.state.doc.paths.map((p) => p.anchors.length),
    [2, 3, 5, 2],
  );
  // Without the setting, Shift only adds, as in the road editor.
  c.ranges = undefined;
  press([0, 40]);
  press([10, 40], true);
  assert.deepEqual(chosen(), ["b0", "b1"]);
}

// --- Editing, and what the game then draws -----------------------------------

const pick = (source, test = () => true) =>
  lines.find((l) => l.id.startsWith(source + ":") && test(l));
const mid = (l) => l.points[Math.floor(l.points.length / 2)];
/** Every anchor of an edit moved sideways by `by` metres. */
function moved(base, by) {
  const line = W.pristine(base),
    [a, b] = [base.points[0], base.points.at(-1)],
    l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const d = [(-(b[1] - a[1]) / l) * by, ((b[0] - a[0]) / l) * by];
  for (const anchor of line.curve.anchors)
    anchor.p = [anchor.p[0] + d[0], anchor.p[1] + d[1]];
  return { fp: base.fp, lines: [W.editLine(line)] };
}

// The paint of each kind of place, moved a little: it lies on what it lay on.
const shifted = [
  pick("ring/edge-left", (l) => length(l.points) > 150),
  pick("bridge/centre"),
  pick("survey/line", (l) => length(l.points) > 80),
  pick("museum/loop", (l) => length(l.points) > 60),
  pick("oisaka/tunnel"),
  pick("ramp/edge"),
  pick("south/edge"),
];
const gone = pick("ring/centre", (l) => length(l.points) > 120);
const changed = pick("ring/edge-right", (l) => length(l.points) > 100);
const edits = E.validate({
  version: 1,
  edits: {
    ...Object.fromEntries(shifted.map((l) => [l.id, moved(l, 0.3)])),
    [gone.id]: { fp: gone.fp, lines: [] },
    [changed.id]: { fp: "00000000", lines: [] },
    "ring/centre:0.0,0.0": { fp: "00000000", lines: [] },
  },
});
assert.deepEqual(E.validate(JSON.parse(E.serialise(edits))), edits);
assert.throws(() => E.validate({ version: 2, edits: {} }));
assert.throws(() =>
  E.validate({ version: 1, edits: { x: { fp: "1", lines: [{}] } } }),
);

E.usePaintEdits(edits);
const edited = world(false);
E.usePaintEdits({ version: 1, edits: {} });
const after = edited.road.painted;
assert.ok(
  after.lines.every((l) => ids.includes(l.id)),
  "ids last",
);
assert.deepEqual(
  after.conflicts.sort((a, b) => a.id.localeCompare(b.id)),
  [
    { id: "ring/centre:0.0,0.0", why: "missing" },
    { id: changed.id, why: "changed" },
  ].sort((a, b) => a.id.localeCompare(b.id)),
);
assert.deepEqual(
  [...after.taken.keys()].sort(),
  [gone.id, ...shifted.map((l) => l.id)].sort(),
);

// Only the lines named are gone: every triangle no longer drawn lies on one of
// them, and every new one is in the meshes of the edits.
const flat = ({ scene }, skip) => {
  const all = new Map();
  for (const { t, mesh, color } of trianglesIn(
    scene,
    [-7000, -3100, 4200, 4000],
    skip,
  )) {
    if (
      mesh.material.type !== "MeshBasicMaterial" &&
      mesh.material.type !== "MeshStandardMaterial"
    )
      continue;
    const key = t.flatMap((p) => p.map((v) => v.toFixed(3))).join();
    all.set(key, { t, color });
  }
  return all;
};
const was = flat(plain),
  now = flat(edited, (o) => o.name === "paint-edits");
const off = ([x, z], l) =>
  Math.min(
    ...l.points.slice(1).map((b, i) => {
      const a = l.points[i],
        u = b[0] - a[0],
        v = b[1] - a[1],
        s = Math.max(
          0,
          Math.min(1, ((x - a[0]) * u + (z - a[1]) * v) / (u * u + v * v || 1)),
        );
      return Math.hypot(x - a[0] - u * s, z - a[1] - v * s);
    }),
  );
const named = [gone, ...shifted];
let taken = 0;
for (const [key, { t }] of was) {
  if (now.has(key)) continue;
  taken++;
  const at = [0, 2].map((k) => (t[0][k] + t[1][k] + t[2][k]) / 3);
  assert.ok(
    named.some((l) => off(at, l) <= Math.max(l.width, 0.3)),
    `paint gone at ${at.map((v) => v.toFixed(1))}, off the edited lines`,
  );
}
assert.ok(taken > 100);
for (const key of now.keys()) assert.ok(was.has(key), "new paint elsewhere");

// What is drawn in their place lies just over what one sees there.
const drawn = edited.scene.children.filter((o) => o.name === "paint-edits");
assert.equal(drawn.length, shifted.length);
for (const mesh of drawn) {
  const p = mesh.geometry.getAttribute("position");
  const id = mesh.userData.line;
  const base = shifted.find((l) => l.id === id);
  assert.ok(base, "an edit's mesh names its line");
  const nearY = (x, z) =>
    base.trail.reduce((a, b) =>
      Math.hypot(b[0] - x, b[2] - z) < Math.hypot(a[0] - x, a[2] - z) ? b : a,
    )[1];
  let most = 0;
  for (let i = 0; i < p.count; i += 7) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    // Never onto another deck, and no farther from its old height than the
    // road itself changes across 0.3 m.
    most = Math.max(most, Math.abs(y - nearY(x, z)));
  }
  assert.ok(most < 0.2, `${id}: ${most.toFixed(3)} m above or below its line`);
}
// And over the paving, never under it, on the open road.
{
  const l = shifted[0],
    mesh = drawn.find((m) => m.userData.line === l.id),
    p = mesh.geometry.getAttribute("position");
  const [x, z] = mid(l);
  const under = stack(
    trianglesIn(
      edited.scene,
      [x - 120, z - 120, x + 120, z + 120],
      (o) => o.name === "paint-edits",
    )
      // Not the great sheets of land and water far below.
      .filter(({ t }) =>
        [0, 2].every(
          (k) =>
            Math.max(t[0][k], t[1][k], t[2][k]) -
              Math.min(t[0][k], t[1][k], t[2][k]) <
            40,
        ),
      ),
  );
  let seen = 0;
  for (let i = 0; i < p.count; i += 11) {
    const y = p.getY(i),
      below = under(p.getX(i), p.getZ(i)).filter((h) => h.y < y + 0.3);
    if (!below.length) continue;
    seen++;
    assert.ok(y - below[0].y > -0.01, `sunk ${y - below[0].y} m`);
    assert.ok(y - below[0].y < 0.12, `floating ${y - below[0].y} m`);
  }
  assert.ok(seen > 20);
}

// --- The game and the editor leave out the same paint -------------------------

{
  const all = E.validate({
    version: 1,
    edits: Object.fromEntries(
      lines.map((l) => [l.id, { fp: l.fp, lines: [] }]),
    ),
  });
  E.usePaintEdits(all);
  const game = world(false),
    editor = world(true);
  E.usePaintEdits({ version: 1, edits: {} });
  assert.deepEqual(game.road.painted.conflicts, []);
  assert.deepEqual(
    digest(game),
    digest(editor),
    "the game still paints a line",
  );
  // South hatch outlines are painted from two places: both let go of them.
  assert.ok(lines.some((l) => l.id.startsWith("south/hatch:")));
  assert.ok(flat(game).size < flat(plain).size);
}

// --- Lines dragged off where they were --------------------------------------

// Every line, moved aside and drawn on past both ends: the game still starts.
for (const [aside, past] of [
  [0.8, 2],
  [15, 30],
]) {
  const far = E.validate({
    version: 1,
    edits: Object.fromEntries(
      lines.map((l) => {
        const edit = moved(l, aside),
          points = P.sample(edit.lines[0]),
          on = (a, b) => {
            const d = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1;
            return [
              a[0] + ((a[0] - b[0]) / d) * past,
              a[1] + ((a[1] - b[1]) / d) * past,
            ];
          };
        const anchors = [
          on(points[0], points[1]),
          ...points,
          on(points.at(-1), points.at(-2)),
        ];
        // Few enough to be read back.
        const step = Math.ceil(anchors.length / 100);
        edit.lines[0].closed = false;
        edit.lines[0].anchors = anchors
          .filter((_, i) => !(i % step) || i === anchors.length - 1)
          .map((p, i) => ({
            id: `m${i}`,
            p,
            in: null,
            out: null,
            mode: "corner",
          }));
        return [l.id, edit];
      }),
    ),
  });
  E.usePaintEdits(far);
  const game = world(false);
  E.usePaintEdits({ version: 1, edits: {} });
  assert.deepEqual(game.road.painted.broken, []);
  const meshes = game.scene.children.filter((o) => o.name === "paint-edits");
  assert.ok(meshes.length > lines.length * 0.9);
  for (const mesh of meshes) {
    const p = mesh.geometry.getAttribute("position"),
      base = lines.find((l) => l.id === mesh.userData.line),
      ys = base.trail.map((t) => t[1]);
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      assert.ok(Number.isFinite(y) && Number.isFinite(p.getX(i)), base.id);
      // Never on to another deck.
      assert.ok(
        y > Math.min(...ys) - 4 && y < Math.max(...ys) + 4,
        `${base.id}: ${y} against ${Math.min(...ys)}`,
      );
    }
  }
}

// --- The tunnel's paint keeps its materials ----------------------------------

{
  // The painted meshes of one line, and what lies where it did.
  const tunnel = lines.filter((l) => l.id.startsWith("oisaka/tunnel:")),
    ramp = lines.filter((l) => l.id.startsWith("ramp/edge:"));
  E.usePaintEdits(
    E.validate({
      version: 1,
      edits: Object.fromEntries(
        [...tunnel, ...ramp].map((l) => [l.id, moved(l, 0.05)]),
      ),
    }),
  );
  const game = world(false);
  E.usePaintEdits({ version: 1, edits: {} });
  const meshOf = (id) =>
    game.scene.children.find(
      (o) => o.name === "paint-edits" && o.userData.line === id,
    );
  let glowing = 0,
    unlit = 0;
  for (const l of tunnel) {
    const m = meshOf(l.id).material;
    if (m.userData.glow) {
      glowing++;
      assert.equal(m.color.getHex(), 0xd8d4c8);
    } else unlit++;
  }
  assert.ok(glowing && unlit, "lit inside, plain outside");
  const bridge = lines.find((l) => l.id.startsWith("bridge/centre:"));
  E.usePaintEdits(
    E.validate({ version: 1, edits: { [bridge.id]: moved(bridge, 0.05) } }),
  );
  assert.equal(
    world(false).scene.getObjectByName("paint-edits").material.type,
    "MeshLambertMaterial",
  );
  E.usePaintEdits({ version: 1, edits: {} });
  const inRamp = [];
  plain.scene.traverse((o) => o.name === "edge" && inRamp.push(o));
  const shades = (mesh) => {
    const c = mesh.geometry.getAttribute("color"),
      k = mesh.material.color.r;
    let low = 9,
      high = 0;
    for (let i = 0; i < c.count; i++) {
      low = Math.min(low, c.getX(i) * k);
      high = Math.max(high, c.getX(i) * k);
    }
    return [low, high];
  };
  for (const l of ramp) {
    const mesh = meshOf(l.id);
    assert.equal(mesh.material.type, "MeshStandardMaterial");
    const [low, high] = shades(mesh),
      [was, most] = shades(inRamp[0]);
    assert.ok(Math.abs(low - was) < 0.03, `dark part ${low} for ${was}`);
    assert.ok(Math.abs(high - most) < 0.03);
  }
}

// --- A line split for its length is still one --------------------------------

{
  const joined = lines.filter((l) => l.prev);
  assert.ok(joined.length > 50, "pieces know the piece before them");
  for (const l of joined) {
    const before = lines.find((o) => o.id === l.prev),
      a = before.points.at(-1),
      b = l.points[0];
    assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.05, l.id);
  }
  const path = (id, ps) => ({
    id,
    closed: false,
    anchors: ps.map((p, i) => ({
      id: `${id}${i}`,
      p,
      in: null,
      out: null,
      mode: "corner",
    })),
  });
  const doc = {
    ...M.empty(),
    paths: [
      path("a", [
        [0, 0],
        [10, 0],
        [20, 0],
      ]),
      path("b", [
        [20, 0],
        [30, 0],
        [40, 0],
      ]),
      path("c", [
        [40, 0],
        [50, 0],
        [60, 0],
      ]),
    ],
  };
  const c = new Controller(doc);
  c.tool = "direct";
  c.snapOn = false;
  c.view = { cx: 30, cz: 0, scale: 10 };
  c.ranges = () => true;
  c.joined = () => true;
  const press = (p, shift) => {
    const s = c.screen(p);
    c.down(s, { shift, alt: false });
    c.up(s, { shift, alt: false });
  };
  const drag = (from, to) => {
    const none = { shift: false, alt: false };
    c.down(c.screen(from), none);
    c.move(c.screen(to), none);
    c.up(c.screen(to), none);
  };
  // A joint's two anchors go together.
  drag([20, 0], [20, 3]);
  const at = (id) => M.locate(c.state.doc, id).anchor.p;
  assert.deepEqual(at("a2"), at("b0"));
  assert.ok(Math.abs(at("a2")[1] - 3) < 0.01, "the joint was not moved");
  c.history.now = { ...c.state, doc, anchors: [] };
  press([10, 0]);
  press([50, 0], true);
  assert.deepEqual([...c.state.anchors].sort(), [
    "a1",
    "a2",
    "b0",
    "b1",
    "b2",
    "c0",
    "c1",
  ]);
  c.remove();
  assert.deepEqual(
    c.state.doc.paths.map((p) => p.anchors.map((x) => x.p[0])),
    [
      [0, 10],
      [50, 60],
    ],
  );
}

// --- One anchor taken out at a joint ------------------------------------------

{
  const path = (id, xs) => ({
    id,
    closed: false,
    anchors: xs.map((x, i) => ({
      id: `${id}${i}`,
      p: [x, 0],
      in: null,
      out: null,
      mode: "corner",
    })),
  });
  for (const [a, b] of [
    [
      [0, 10, 20],
      [20, 30, 40],
    ],
    [
      [0, 10, 20],
      [20, 40],
    ],
    [
      [0, 20],
      [20, 30, 40],
    ],
    [
      [0, 20],
      [20, 40],
    ],
  ]) {
    const doc = { ...M.empty(), paths: [path("a", a), path("b", b)] };
    for (const how of ["Delete", "tool"]) {
      const c = new Controller(doc);
      c.tool = how === "Delete" ? "direct" : "remove";
      c.snapOn = false;
      c.view = { cx: 20, cz: 0, scale: 10 };
      c.joined = () => true;
      const none = { shift: false, alt: false };
      c.down(c.screen([20, 0]), none);
      c.up(c.screen([20, 0]), none);
      if (how === "Delete") c.remove();
      const [first, second] = c.state.doc.paths,
        what = `${how} ${a.length}+${b.length}`;
      assert.equal(c.state.doc.paths.length, 2, `${what}: a piece was lost`);
      const end = first.anchors.at(-1).p,
        start = second.anchors[0].p;
      assert.deepEqual(end, start, `${what}: came apart`);
      assert.deepEqual(first.anchors[0].p, [0, 0]);
      assert.deepEqual(second.anchors.at(-1).p, [40, 0]);
      const ids = c.state.doc.paths.flatMap((p) => p.anchors.map((x) => x.id));
      assert.equal(new Set(ids).size, ids.length);
      // One anchor's worth fewer, where one can be spared.
      if (a.length > 2 || b.length > 2)
        assert.equal(ids.length, a.length + b.length - 1, what);
      c.undo();
      assert.deepEqual(c.state.doc, doc);
    }
  }
  // Two anchors in a row, the joint one of them.
  const doc = {
    ...M.empty(),
    paths: [path("a", [0, 10, 20]), path("b", [20, 30, 40, 50])],
  };
  const c = new Controller(doc);
  c.joined = () => true;
  c.deleteAnchors(["a2", "b0", "b1"]);
  const [first, second] = c.state.doc.paths;
  assert.deepEqual(first.anchors.at(-1).p, second.anchors[0].p);
  assert.deepEqual(
    [...first.anchors, ...second.anchors.slice(1)].map((x) => x.p[0]),
    [0, 10, 40, 50],
  );
}

// --- A draft's conflict, over a line the file edits ---------------------------

{
  const { BaseLayer } = await import("../src/baselayer.ts");
  const base = pick("ring/edge-left", (l) => length(l.points) > 150);
  const file = { version: 1, edits: { [base.id]: moved(base, 0.3) } },
    draft = {
      version: 1,
      edits: { [base.id]: { ...moved(base, 0.5), fp: "00000000" } },
    };
  // As the editor opens: the file's edits first, then the draft's.
  const layer = new BaseLayer({ lines, shapes: [] });
  const none = P.validate(
    JSON.parse(readFileSync("src/road-data/north-paint.json")),
  );
  layer.compose(none, file);
  const data = layer.compose(none, draft);
  assert.deepEqual(W.editsOf(data, layer.taken, draft), draft, "draft lost");
  assert.equal(layer.conflicts(draft).length, 1);
  assert.ok(!data.lines.some((l) => l.base === base.id));
  assert.ok(!layer.taken.has(base.id), "not drawn as it stands");
  // The file's again: taken up and applied.
  const back = layer.compose(data, file);
  assert.deepEqual(W.editsOf(back, layer.taken, file), file);
}

// --- The drawing the editor keeps ----------------------------------------------

{
  const base = pick("ring/centre", (l) => l.dash && length(l.points) > 100);
  const file = P.validate(
    JSON.parse(readFileSync("src/road-data/north-paint.json")),
  );
  const line = W.pristine(base),
    held = new Map([[base.id, { line, fp: base.fp }]]),
    empty = { version: 1, edits: {} };
  const data = { ...file, lines: [...file.lines, line] };
  // Taken up and left alone: no edit, and nothing of it in the data file.
  assert.deepEqual(W.editsOf(data, held, empty).edits, {});
  assert.equal(P.serialise(data), P.serialise(file));
  assert.equal(P.validate(data).lines.length, file.lines.length);
  // A run taken out leaves two pieces of the same line, dashes where they were.
  const a = line.curve.anchors;
  assert.ok(a.length >= 4);
  const doc = O.cutRun({ ...M.empty(), paths: P.curvePaths(data) }, base.id, [
    a[1].id,
    a[2].id,
  ]);
  const cut = P.setCurves(data, doc.paths);
  const pieces = cut.lines.filter((l) => l.base === base.id);
  assert.equal(pieces.length, 2);
  assert.ok(pieces.every((l) => !l.added && l.dash === base.dash));
  const start = R.lengthAlong(
    P.sample({ closed: false, anchors: a.slice(0, 3) }),
  );
  const phase = ((base.phase ?? 0) + start) % (base.dash + base.gap);
  assert.ok(Math.abs(pieces[1].phase - phase) < 0.05);
  const two = W.editsOf(cut, held, empty);
  assert.equal(two.edits[base.id].lines.length, 2);
  assert.equal(E.validate(two).edits[base.id].fp, base.fp);
  // Deleted whole; and an edit that could not be applied is kept as it was.
  const none = { ...file, lines: file.lines };
  const stored = {
    version: 1,
    edits: { "ring/x:1,1": { fp: "1", lines: [] } },
  };
  const kept = W.editsOf(none, held, stored).edits;
  assert.deepEqual(kept[base.id], { fp: base.fp, lines: [] });
  assert.deepEqual(kept["ring/x:1,1"], stored.edits["ring/x:1,1"]);
  // So is a new line drawn from one of its points: nothing was cut from it.
  const from = {
    id: "p9",
    closed: false,
    anchors: [a[0].p, [a[0].p[0] + 5, a[0].p[1] + 5]].map((p, i) => ({
      id: `own${i}`,
      p,
      in: null,
      out: null,
      mode: "corner",
    })),
  };
  const drawnOn = P.setCurves(data, [...P.curvePaths(data), from]);
  const own = drawnOn.lines.find((l) => l.id === "p9");
  assert.ok(own.added && !own.base, "taken for a piece of the line under it");
  assert.deepEqual(W.editsOf(drawnOn, held, empty).edits, {});
  // A copy is a line of one's own.
  const copy = P.duplicate(data, [base.id], 1, 1);
  const made = copy.data.lines.find((l) => l.id === copy.ids[0]);
  assert.ok(made.added && !made.base && made.phase === undefined);
}

// --- A line of the data file, held as a curve -----------------------------------

{
  const file = P.validate(
    JSON.parse(readFileSync("src/road-data/north-paint.json")),
  );
  const files = W.holder();
  const lines = file.lines.map((l) => (l.curve ? l : files.hold(l)));
  const data = { ...file, lines };
  for (const l of lines.filter((l) => l.picked))
    assert.ok(
      deviation(file.lines.find((o) => o.id === l.id).points, l.points) <= 0.03,
      l.id,
    );
  assert.equal(P.serialise(files.plain(data)), P.serialise(file));
  P.validate(data); // every one is a sound curve
  // Changed, it is written as a curve, with nothing of the editor's own.
  const one = lines.find((l) => l.picked);
  one.curve.anchors[0].p = [
    one.curve.anchors[0].p[0] + 1,
    one.curve.anchors[0].p[1],
  ];
  let written = files.plain(data).lines.find((l) => l.id === one.id);
  assert.ok(!written.curve && !("picked" in written), "a moved point");
  assert.deepEqual(written.points[0], one.curve.anchors[0].p);
  // Only a handle makes it a curve.
  one.curve.anchors[0].out = [1, 1];
  one.curve.anchors[0].mode = "broken";
  written = files.plain(data).lines.find((l) => l.id === one.id);
  assert.ok(written.curve && !("picked" in written));
}
// Held exactly where it was, whatever passes through the anchor tools.
{
  const file = P.validate(
    JSON.parse(readFileSync("src/road-data/north-paint.json")),
  );
  const files = W.holder();
  const held = {
    ...file,
    lines: file.lines.map((l) => (l.curve ? l : files.hold(l))),
  };
  const c = new Controller({ ...M.empty(), paths: P.curvePaths(held) });
  const through = P.setCurves(held, c.state.doc.paths);
  assert.equal(P.serialise(files.plain(through)), P.serialise(file));
  assert.equal(P.serialise(files.release(through)), P.serialise(file));
  assert.ok(files.release(through).lines.every((l) => !l.picked));
}

// --- AI lanes ----------------------------------------------------------------

{
  const { carsOn, sampleOf } = await import("../src/lanecheck.ts");
  const { buildFlow, buildRoads } = await import("../src/lanebuild.ts");
  const flow = buildFlow(
    buildRoads(
      json("world.json"),
      json("profile.json"),
      json("ring-survey.json").stretches,
      json("ring-align.json"),
    ),
  );
  const lanes = Object.entries(flow.lanes).map(([id, l]) => [id, sampleOf(l)]);
  const base = pick("ring/edge-left", (l) => length(l.points) > 150);
  assert.deepEqual(carsOn(lanes, base.points, base.width, base.points), []);
  // Across the lane, on to the middle of the road.
  const [x, z] = mid(base);
  const across = lanes
    .flatMap(([, pts]) => pts)
    .reduce((a, b) =>
      Math.hypot(b[0] - x, b[1] - z) < Math.hypot(a[0] - x, a[1] - z) ? b : a,
    );
  const line = [
    [x, z],
    [2 * across[0] - x, 2 * across[1] - z],
  ];
  assert.ok(carsOn(lanes, line, 0.15, base.points).length > 0);
}

// --- With the built-in lines not loaded, their draft is left alone ------------

{
  const store = new Map([[E.DRAFT_EDITS, "kept"]]),
    storage = {
      setItem: (k, v) => store.set(k, v),
      removeItem: (k) => store.delete(k),
    };
  E.keepEdits(storage, false, false, { version: 1, edits: {} });
  assert.equal(store.get(E.DRAFT_EDITS), "kept");
  E.keepEdits(storage, true, false, { version: 1, edits: {} });
  assert.equal(store.get(E.DRAFT_EDITS), undefined);
}

// --- Saving, and committing that one file ------------------------------------

{
  const root = mkdtempSync(join(tmpdir(), "paintedits-"));
  try {
    const git = (...args) =>
      execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
    git("init", "-q", "-b", "work");
    git("config", "user.email", "check@example.invalid");
    git("config", "user.name", "check");
    git("commit", "-q", "--allow-empty", "-m", "start");
    mkdirSync(join(root, "src/road-data"), { recursive: true });
    const result = await saveCommit({ root, kind: "edits", data: edits });
    assert.ok(result.committed, result.message);
    assert.equal(
      readFileSync(join(root, "src/road-data/paint-edits.json"), "utf8"),
      E.serialise(edits),
    );
    assert.equal(
      git("show", "--name-only", "--format=", "HEAD").trim(),
      "src/road-data/paint-edits.json",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

// --- The dev server's write-back ----------------------------------------------

{
  const root = mkdtempSync(join(tmpdir(), "paintsave-")),
    changes = join(root, "paint-edits.json"),
    server = createServer(paintHandler(changes, E));
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  try {
    const post = (body) =>
      fetch(`http://127.0.0.1:${server.address().port}/`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      });
    const text = E.serialise(E.validate({ version: 1, edits: {} }));
    assert.equal((await post(text)).status, 200);
    assert.equal(readFileSync(changes, "utf8"), text);
    assert.equal((await post('{"edits":1}')).status, 400);
    assert.equal(readFileSync(changes, "utf8"), text);
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
}

console.log("paint edits ok", {
  lines: lines.length,
  shapes: shapes.length,
  anchors,
  worstMetres: +worst.toFixed(3),
});
