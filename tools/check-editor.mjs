// The road marking editor without a browser: its data file, its edits, undo,
// the picture alignment, the warnings, the device draft and the dev server's
// write-back.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, request } from "node:http";
import { registerHooks } from "node:module";
registerHooks({
  resolve: (name, context, next) =>
    next(/^\.{1,2}\/[a-z0-9/]+$/.test(name) ? name + ".ts" : name, context),
});
const P = await import("../src/paintdata.ts");
const { paintFaults } = await import("../src/paintfaults.ts");
const { paintHandler } = await import("./paint-save.mjs");
const { buildPaint } = await import("../src/paintdraw.ts");

const text = readFileSync("src/road-data/north-paint.json", "utf8");
const file = P.validate(JSON.parse(text));
const near = (a, b, by = 1e-6) => assert(Math.abs(a - b) < by, `${a} != ${b}`);
const clone = (v) => JSON.parse(JSON.stringify(v));

// The data file is valid, and writing it out again changes nothing.
assert(file.lines.length > 10 && file.shapes.length > 100);
assert(file.texts.length > 0);
assert.equal(P.serialise(file), text, "the data file is in the editor's form");
const ids = P.itemsOf(file).map((i) => i.id);
assert.equal(new Set(ids).size, ids.length, "ids are unique");

// Anything that is not such a file is refused.
for (const [why, spoil] of [
  ["no version", (d) => delete d.version],
  ["lines not a list", (d) => (d.lines = {})],
  ["one point", (d) => (d.lines[0].points = [[1600, 540]])],
  ["not a number", (d) => (d.lines[0].points[0] = [null, 540])],
  ["far away", (d) => (d.lines[0].points[0] = [-9000, 0])],
  ["colour", (d) => (d.lines[0].color = "red")],
  ["width", (d) => (d.lines[0].width = 40)],
  ["two ids", (d) => (d.shapes[0].id = d.lines[0].id)],
  ["long char", (d) => (d.texts[0].char = "富士")],
  [
    "flat shape",
    (d) =>
      (d.shapes[0].outline = [
        [1600, 540],
        [1601, 540],
      ]),
  ],
  ["too many", (d) => (d.lines[0].points = Array(20001).fill([1600, 540]))],
  ["endless dashes", (d) => Object.assign(d.lines[0], { dash: 0.001, gap: 0 })],
]) {
  const d = clone(file);
  spoil(d);
  assert.throws(() => P.validate(d), undefined, why);
}
// Unknown keys are dropped.
assert.equal(P.validate({ ...clone(file), path: "../x" }).path, undefined);

// Edits make a new drawing and leave the old one.
const line = file.lines[0],
  first = line.points[0];
let d = P.movePoint(file, line.id, 0, 0, [first[0] + 1, first[1]]);
near(P.find(d, line.id).points[0][0], first[0] + 1);
near(line.points[0][0], first[0]);
d = P.insertPoint(file, line.id, 0, 0, [1600, 540]);
assert.equal(P.find(d, line.id).points.length, line.points.length + 1);
assert.deepEqual(P.find(d, line.id).points[1], [1600, 540]);
d = P.deletePoint(d, line.id, 0, 1);
assert.deepEqual(P.find(d, line.id).points, line.points);
const two = file.lines.find((l) => l.points.length === 2);
assert.equal(P.deletePoint(file, two.id, 0, 0), file, "a line keeps two ends");
// A closed line stays closed. zone-1 is open in the owner's drawing (decided
// 2026-12-26), so it is closed here first; open, its far end stays put.
const zone = file.lines.find((l) => l.role === "zone");
d = P.movePoint(file, zone.id, 0, 0, [1600, 540]);
assert.deepEqual(P.find(d, zone.id).points.at(-1), zone.points.at(-1));
const closed = structuredClone(file),
  ring = closed.lines.find((l) => l.id === zone.id);
ring.points.push([...ring.points[0]]);
d = P.movePoint(closed, zone.id, 0, 0, [1600, 540]);
assert.deepEqual(P.find(d, zone.id).points.at(-1), [1600, 540]);

d = P.translate(file, [line.id, file.shapes[0].id, file.texts[0].id], 2, -1);
near(P.find(d, line.id).points[0][1], first[1] - 1);
near(P.find(d, file.texts[0].id).at[0], file.texts[0].at[0] + 2);
near(
  P.find(d, file.shapes[0].id).outline[0][0],
  file.shapes[0].outline[0][0] + 2,
);
// A quarter turn clockwise, seen from above with north up: east goes south.
const sheet = file.texts[0];
d = P.rotate(file, [sheet.id], Math.PI / 2, [sheet.at[0] - 1, sheet.at[1]]);
near(P.find(d, sheet.id).at[0], sheet.at[0] - 1, 1e-3);
near(P.find(d, sheet.id).at[1], sheet.at[1] + 1, 1e-3);
near(P.find(d, sheet.id).angle, sheet.angle - Math.PI / 2, 1e-4);
d = P.remove(file, [sheet.id, line.id]);
assert.equal(P.find(d, sheet.id), undefined);
assert.equal(d.lines.length, file.lines.length - 1);

// Templates: every kind can be placed, and what comes out is valid.
for (const t of P.TEMPLATES) {
  const { data, ids } = P.place(file, t.id, [1610, 545], 0.3, "止まれ");
  assert(ids.length > 0, t.id);
  const again = P.validate(clone(data));
  for (const id of ids) assert(P.find(again, id), `${t.id}: ${id}`);
}
assert.equal(P.place(file, "text", [1610, 545], 0, "止まれ").ids.length, 3);

// Undo and redo.
let h = P.history(file);
h = P.commit(h, P.remove(h.now, [line.id]));
h = P.commit(h, P.remove(h.now, [sheet.id]));
h = P.undo(h);
assert(!P.find(h.now, line.id) && P.find(h.now, sheet.id));
h = P.undo(P.undo(h));
assert.equal(h.now, file);
h = P.redo(h);
assert(!P.find(h.now, line.id));
h = P.commit(h, P.remove(h.now, [two.id]));
assert.equal(P.redo(h), h, "a new edit ends what could be redone");

// Two point pairs place a picture: turned, scaled and moved, not mirrored.
const to = P.align([0, 0], [100, 0], [10, 20], [10, 30]);
const at = P.apply(to, [50, 10]);
near(at[0], 9);
near(at[1], 25);
assert.equal(P.align([1, 1], [1, 1], [0, 0], [5, 5]), undefined);

// The device draft.
const store = new Map();
const storage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => store.set(k, v),
  removeItem: (k) => store.delete(k),
};
assert.equal(P.loadDraft(storage), undefined);
P.saveDraft(storage, P.remove(file, [line.id]));
assert.equal(P.loadDraft(storage).lines.length, file.lines.length - 1);
store.set(P.DRAFT, "{ broken");
assert.equal(P.loadDraft(storage), undefined, "a broken draft is not used");
P.clearDraft(storage);
assert.equal(store.size, 0);
const barred = () => {
  throw new Error("barred");
};
assert.equal(P.loadDraft({ getItem: barred }), undefined);

// The warnings of check-visual.mjs section 7: none as the file is.
assert.deepEqual(paintFaults(file), []);
const orange = file.lines.filter((l) => l.color === "orange");
const kinds = (data) => [...new Set(paintFaults(data).map((f) => f.kind))];
// A bar laid on the orange line.
const mid = orange[0].points[Math.floor(orange[0].points.length / 2)];
// Orange is on top: that is no fault, the paint under it being cut away
// (check-overpaint.mjs).
assert.deepEqual(kinds(P.place(file, "bar", mid, 0).data), []);
// An orange line cut in two, the far piece 5 cm aside, then 3 cm short.
const straight = (from, to, z) => ({
  id: `t${from}`,
  color: "orange",
  width: 0.15,
  points: [
    [from, z],
    [(from + to) / 2, z],
    [to, z],
  ],
});
const only = (...lines) => ({
  ...file,
  lines,
  shapes: [],
  texts: [],
  hatches: [],
  outside: [],
});
assert.deepEqual(
  kinds(only(straight(1600, 1610, 540), straight(1610, 1620, 540))),
  [],
);
assert.deepEqual(
  kinds(only(straight(1600, 1610, 540), straight(1610, 1620, 540.05))),
  ["step"],
);
assert.deepEqual(
  kinds(only(straight(1600, 1610, 540), straight(1610.03, 1620, 540))),
  ["crack"],
);
assert.deepEqual(
  kinds(only(straight(1600, 1610, 540), straight(1610.2, 1620, 540))),
  ["gap"],
);

// A line of no length cannot be drawn: it is refused, never made by an edit,
// and passed over by the drawing should it get there.
const A = [1660, 560],
  B = [1668, 560];
const draft = (points, color = "white") => ({
  ...only({ id: "t", color, width: 0.15, points }),
});
for (const color of ["white", "orange"])
  for (const points of [
    [A, A],
    [A, A, A],
    [A, [1660.002, 560]],
  ]) {
    assert.throws(() => P.validate(draft(points, color)), undefined, color);
    assert.doesNotThrow(() => buildPaint(draft(points, color), () => 0));
  }
// Lines with a point twice over, out and back, or shorter than the reach of
// the joining are drawn without trouble.
for (const color of ["white", "orange"])
  for (const points of [
    [A, A, B],
    [A, B, B],
    [A, B, A],
    [A, [1660.02, 560]],
    [A, [1660.2, 560]],
    [A, [1660.2, 560], A],
  ]) {
    const made = buildPaint(P.validate(draft(points, color)), () => 0);
    for (const g of Object.values(made))
      assert(g.getAttribute("position").array.every(Number.isFinite));
  }
const back = draft([A, B, A]);
assert.equal(P.deletePoint(back, "t", 0, 1), back, "no line of no length");

// A stored draft that cannot be read or drawn is told apart from none.
const build = (data) => buildPaint(data, () => 0);
assert.deepEqual(P.readDraft(storage, build), {});
for (const stored of ["{ broken", JSON.stringify(draft([A, A]))]) {
  store.set(P.DRAFT, stored);
  assert.deepEqual(P.readDraft(storage, build), { broken: true });
}
P.saveDraft(storage, file);
assert.equal(P.readDraft(storage, build).data.lines.length, file.lines.length);
assert.deepEqual(
  P.readDraft(storage, () => {
    throw new Error("cannot draw");
  }),
  { broken: true },
);
P.clearDraft(storage);

// The dev server writes one file, for requests from this machine only.
const dir = mkdtempSync(join(tmpdir(), "paint-"));
const target = join(dir, "north-paint.json");
writeFileSync(target, "old");
const server = createServer(paintHandler(target));
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const { port } = server.address();
const post = (body, headers = {}, method = "POST") =>
  new Promise((done, fail) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        method,
        path: "/?path=../../elsewhere",
        headers: { "content-type": "application/json", ...headers },
      },
      (res) => {
        res.resume();
        res.on("end", () => done(res.statusCode));
      },
    );
    req.on("error", fail);
    req.end(body);
  });
const good = P.serialise(P.remove(file, [line.id]));
assert.equal(await post(good, {}, "GET"), 405);
assert.equal(await post(good, { "content-type": "text/plain" }), 415);
assert.equal(await post(good, { origin: "http://evil.example" }), 403);
assert.equal(await post(good, { host: "evil.example" }), 403);
assert.equal(await post("{}"), 400);
assert.equal(await post(JSON.stringify(draft([A, A]))), 400);
assert.equal(await post("not json"), 400);
assert.equal(await post(" ".repeat(2e6)), 413);
assert.equal(readFileSync(target, "utf8"), "old");
assert.equal(await post(good, { origin: `http://127.0.0.1:${port}` }), 200);
assert.equal(readFileSync(target, "utf8"), good);
server.close();
rmSync(dir, { recursive: true });
// --- Curves, the whole map, added items and copies -------------------------
{
  // Far from the north junction is now as good a place as any.
  const curve = {
    closed: false,
    anchors: [
      { id: "n1", p: [-2000, 100], in: null, out: [10, 0], mode: "smooth" },
      { id: "n2", p: [-1970, 130], in: [0, -10], out: null, mode: "smooth" },
    ],
  };
  const bent = {
    id: "line-new-1",
    color: "white",
    width: 0.15,
    added: true,
    curve,
    points: [
      [0, 0],
      [1, 1],
    ],
  };
  const made = P.validate(only(bent));
  const [line] = made.lines;
  // The points are the curve's, whatever was given with it.
  assert.deepEqual(line.points[0], [-2000, 100]);
  assert.deepEqual(line.points.at(-1), [-1970, 130]);
  assert(line.points.length > 8 && line.points.length <= 2000);
  assert.equal(line.added, true);
  assert.deepEqual(P.validate(JSON.parse(P.serialise(made))), made);
  assert.throws(() => P.validate(only({ ...bent, curve: { closed: false } })));
  assert.throws(() => P.validate(only({ ...bent, width: 9 })));
  // Moved and turned, the curve goes with its points.
  const moved = P.translate(made, ["line-new-1"], 5, -3).lines[0];
  assert.deepEqual(moved.curve.anchors[0].p, [-1995, 97]);
  assert.deepEqual(moved.curve.anchors[0].out, [10, 0]);
  assert.deepEqual(moved.points[0], [-1995, 97]);
  const turned = P.rotate(made, ["line-new-1"], Math.PI / 2, [-2000, 100]);
  const t = turned.lines[0];
  near(t.curve.anchors[0].out[0], 0, 1e-3);
  near(t.curve.anchors[0].out[1], 10, 1e-3);
  near(t.points.at(-1)[0], -2030, 1e-3);
  assert.deepEqual(P.validate(turned).lines[0].points, t.points);
  // Its samples are not points to be pulled about one by one.
  assert.equal(P.movePoint(made, "line-new-1", 0, 2, [-1990, 90]), made);
  assert.equal(P.insertPoint(made, "line-new-1", 0, 0, [-1999, 100]), made);
  assert.equal(P.deletePoint(made, "line-new-1", 0, 1), made);
  // Curves taken from the anchor tools replace and remove the file's.
  const next = P.setCurves(
    made,
    [{ id: "p2", closed: false, anchors: curve.anchors }],
    { color: "orange", width: 0.2, dash: 3, gap: 2 },
  );
  assert.equal(next.lines.length, 1);
  assert.equal(next.lines[0].color, "orange");
  assert.equal(next.lines[0].dash, 3);
  assert.equal(next.lines[0].added, true);
  assert.equal(P.setCurves(made, P.curvePaths(made)), made, "no change");
  // A straight line becomes a curve of corners, its points kept.
  const flat = only(straight(1600, 1620, 540));
  const curved = P.toCurve(flat, ["t1600"]).lines[0];
  assert.equal(curved.curve.anchors.length, 3);
  assert.equal(curved.curve.anchors[1].mode, "corner");

  // Copies are their own: new ids, a group of their own, marked as added.
  const word = file.texts.find((t) => t.group);
  const group = P.itemsOf(file).filter((i) => i.group === word.group);
  const copy = P.duplicate(
    file,
    [...group.map((i) => i.id), file.lines[0].id],
    20,
    10,
  );
  assert.equal(copy.ids.length, group.length + 1);
  const copies = copy.ids.map((id) => P.find(copy.data, id));
  assert(copies.every((i) => i.added && !ids.includes(i.id)));
  const groups = new Set(copies.map((i) => i.group).filter(Boolean));
  assert.equal(groups.size, file.lines[0].group ? 2 : 1);
  assert(!groups.has(word.group));
  P.validate(copy.data);
  near(copies.find((c) => c.char === word.char).at[0], word.at[0] + 20, 1e-3);
  assert.equal(P.itemsOf(copy.data).length, ids.length + copy.ids.length);
}

// --- Found by review -------------------------------------------------------
{
  // A smooth anchor's handles stay in line however the line is moved.
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let k = 0; k < 200; k++) {
    const a = random() * 6.3,
      size = 0.3 + random() * 8,
      h = [Math.cos(a) * size, Math.sin(a) * size];
    const made = P.validate(
      only({
        id: "c",
        color: "white",
        width: 0.15,
        added: true,
        points: [],
        curve: {
          closed: false,
          anchors: [
            { id: "n1", p: [0, 0], in: null, out: [3, 1], mode: "broken" },
            {
              id: "n2",
              p: [20, 5],
              in: [-h[0], -h[1]],
              out: h,
              mode: "symmetric",
            },
            { id: "n3", p: [40, 0], in: [-2, 2], out: null, mode: "broken" },
          ],
        },
      }),
    );
    P.validate(P.translate(made, ["c"], random() * 50, random() * 50));
    P.validate(P.rotate(made, ["c"], random() * 6, [3, 3]));
    P.validate(P.duplicate(made, ["c"], 1.2345, 6.789).data);
  }
  // An item of the file's that is taken out of the old area is drawn with the
  // new ones: the junction's height means nothing out there.
  const out = P.translate(file, [file.lines[0].id], -2000, -700);
  assert(P.drawnApart(P.find(out, file.lines[0].id)));
  // Lines the owner has drawn in the editor (`added`) are drawn apart by design.
  assert(
    !P.itemsOf(file).some((item) => !item.added && P.drawnApart(item)),
    "the file's own stay where they were",
  );
}

console.log("editor ok", {
  lines: file.lines.length,
  shapes: file.shapes.length,
  texts: file.texts.length,
});
