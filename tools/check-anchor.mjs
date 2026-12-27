// The road anchor draft without a browser: curves, inserting and deleting,
// handle modes, dragging the curve, the JSON form (G01-G05, D01).
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
registerHooks({
  resolve: (name, context, next) =>
    next(/^\.{1,2}\/[a-z0-9/]+$/i.test(name) ? name + ".ts" : name, context),
});
const G = await import("../src/anchor/geometry.ts");
const M = await import("../src/anchor/model.ts");
const O = await import("../src/anchor/ops.ts");
const { findSnap } = await import("../src/anchor/snap.ts");
const { Controller } = await import("../src/anchor/controller.ts");

const near = (a, b, by = 1e-6) => assert(Math.abs(a - b) <= by, `${a} != ${b}`);
const vec = (a, b, by = 1e-6) => {
  assert(a && b, `${a} / ${b}`);
  near(a[0], b[0], by);
  near(a[1], b[1], by);
};
const doc = (anchors, closed = false) => ({
  ...M.empty(),
  paths: [{ id: "p1", closed, anchors }],
});
const A = (id, p, mode = "corner", i = null, o = null) => ({
  id,
  p,
  in: i,
  out: o,
  mode,
});
const at = (d, id) => M.locate(d, id).anchor;
const finite = (d) =>
  assert(
    !/null,null|NaN|Infinity/.test(JSON.stringify(d.paths)) &&
      M.anchorsOf(d).every((a) =>
        [a.p, a.in ?? [0, 0], a.out ?? [0, 0]].flat().every(Number.isFinite),
      ),
  );
const cubic = (d, seg) => G.controls(...M.ends(d.paths[0], seg));

// --- G01: the sample bend split in the middle ------------------------------
const bend = M.sample();
assert.deepEqual(M.validate(bend), bend);
const one = O.insertAt(bend, "bend", 0, 0.5);
{
  const [a, s, b] = one.doc.paths[0].anchors;
  vec(s.p, [5, 7.5]);
  vec(a.out, [0, 5]);
  vec(s.in, [-2.5, 0]);
  vec(s.out, [2.5, 0]);
  vec(b.in, [0, 5]);
  // What the specification writes as B.in=(0,5) after the split.
  assert.equal(a.in, null);
  assert.equal(b.out, null);
}

// --- G02: the two pieces are the old curve --------------------------------
/** Largest distance between segment `seg` of `before` and its two halves. */
function deviation(before, after, seg, t) {
  const c = cubic(before, seg),
    l = cubic(after, seg),
    r = cubic(after, seg + 1);
  let most = 0;
  for (let k = 0; k <= 1000; k++) {
    const u = k / 1000,
      q = u <= t ? G.pointAt(l, u / t) : G.pointAt(r, (u - t) / (1 - t));
    most = Math.max(most, G.dist(G.pointAt(c, u), q));
  }
  return most;
}
const auto = (anchors, closed) => {
  const d = doc(
    anchors.map((p, i) => A(`n${i}`, p, "auto")),
    closed,
  );
  d.paths[0] = M.refit(d.paths[0], new Set(anchors.map((_, i) => `n${i}`)));
  return d;
};
const cases = {
  bend: [bend, 0, "bend"],
  closingSegment: [
    doc(
      [
        A("a", [0, 0], "broken", [-4, 3], [3, -2]),
        A("b", [10, 0], "broken", [-3, -3], [2, 4]),
        A("c", [8, 9], "broken", [5, 1], [-6, 2]),
      ],
      true,
    ),
    2,
    "p1",
  ],
  oneHandle: [
    doc([A("a", [0, 0], "broken", null, [3, 8]), A("b", [10, 0])]),
    0,
    "p1",
  ],
  straight: [doc([A("a", [0, 0]), A("b", [10, 4])]), 0, "p1"],
  auto: [
    auto([
      [0, 0],
      [5, 4],
      [12, 1],
      [20, 8],
      [24, 2],
    ]),
    2,
    "p1",
  ],
  symmetric: [
    doc([
      A("a", [0, 0], "broken", null, [2, 2]),
      A("b", [10, 0], "symmetric", [-3, 2], [3, -2]),
      A("c", [20, 5], "symmetric", [-4, -1], [4, 1]),
      A("d", [28, 0], "broken", [-2, 2], null),
    ]),
    1,
    "p1",
  ],
};
let worst = 0;
for (const [name, [before, seg, path]] of Object.entries(cases)) {
  M.validate(before);
  for (const t of [0.1, 0.37, 0.5, 0.9]) {
    const { doc: after, id } = O.insertAt(before, path, seg, t);
    const d = deviation(before, after, seg, t);
    worst = Math.max(worst, d);
    assert(d <= 1e-6, `${name} at ${t}: ${d}`);
    M.validate(after);
    assert.equal(at(after, id).id, id);
    // Every other segment is as it was.
    const n = M.segments(before.paths[0]);
    for (let k = 0; k < n; k++)
      if (k !== seg)
        assert.deepEqual(
          cubic(after, k < seg ? k : k + 1),
          cubic(before, k),
          `${name}: neighbouring segment ${k}`,
        );
  }
}
// A new point on the closing segment goes to the end of the list.
{
  const [d, seg] = cases.closingSegment;
  const out = O.insertAt(d, "p1", seg, 0.5);
  assert.equal(out.doc.paths[0].anchors.at(-1).id, out.id);
}
// A straight segment stays straight, the new point without handles.
{
  const out = O.insertAt(cases.straight[0], "p1", 0, 0.37);
  assert.deepEqual(
    [at(out.doc, out.id).in, at(out.doc, out.id).mode],
    [null, "corner"],
  );
}

// --- G03: insert then delete ------------------------------------------------
for (const [name, [before, seg, path]] of Object.entries(cases)) {
  const out = O.insertAt(before, path, seg, 0.37),
    born = { [out.id]: out.born };
  const back = O.deleteAnchors(out.doc, [out.id], born);
  assert.deepEqual(back.doc, before, `${name}: exact restore`);
  // Changed since: the general rule.
  const moved = O.moveAnchors(out.doc, [out.id], [1, 1]);
  const general = O.deleteAnchors(moved, [out.id], born);
  assert.equal(general.error, undefined);
  // (A straight segment has no handles to remember: it comes back whole.)
  if (name !== "straight") assert.notDeepEqual(general.doc, before, name);
  assert.equal(M.anchorsOf(general.doc).length, M.anchorsOf(before).length);
  M.validate(general.doc);
  // Without the record (after a reload) also the general rule.
  assert.equal(
    M.anchorsOf(O.deleteAnchors(out.doc, [out.id]).doc).length,
    M.anchorsOf(before).length,
  );
}
for (const d of [bend, cases.closingSegment[0]]) {
  const refused = O.deleteAnchors(d, [d.paths[0].anchors[0].id]);
  assert.equal(refused.doc, d);
  assert(refused.error);
}
{
  // A batch is all or nothing.
  const d = {
    ...M.empty(),
    paths: [...cases.auto[0].paths, { ...bend.paths[0], id: "bend" }],
  };
  const r = O.deleteAnchors(d, ["n1", "a"]);
  assert(r.error && r.doc === d);
  // Survivors keep their outer handles, automatic ones are refitted.
  const gone = O.deleteAnchors(cases.symmetric[0], ["b"]).doc.paths[0];
  assert.deepEqual(gone.anchors[0].out, [2, 2]);
  assert.deepEqual(gone.anchors[1].out, [4, 1]);
  const refit = O.deleteAnchors(cases.auto[0], ["n2"]).doc;
  M.validate(refit);
}

// --- G04: handle modes ------------------------------------------------------
const three = (mode, i = [-3, 0], o = [5, 0]) =>
  doc([A("a", [0, 0]), A("b", [10, 0], mode, i, o), A("c", [20, 0])]);
{
  let d = O.setHandle(three("smooth"), "b", "out", [0, 4]);
  vec(at(d, "b").in, [0, -3]);
  vec(at(d, "b").out, [0, 4]);
  d = O.setHandle(d, "b", "in", [2, 2]);
  near(G.len(at(d, "b").out), 4);
  near(G.len(G.add(G.unit(at(d, "b").in), G.unit(at(d, "b").out))), 0);
  d = O.setHandle(three("symmetric", [-5, 0]), "b", "in", [1, 2]);
  vec(at(d, "b").out, [-1, -2]);
  // Unlinked, the other side stays.
  d = O.setHandle(three("smooth"), "b", "out", [1, 1], true);
  assert.deepEqual([at(d, "b").in, at(d, "b").mode], [[-3, 0], "broken"]);
  // Zero: that side is taken away; both gone is a corner.
  d = O.setHandle(three("smooth"), "b", "out", [0, 0]);
  assert.deepEqual(
    [at(d, "b").out, at(d, "b").in, at(d, "b").mode],
    [null, [-3, 0], "broken"],
  );
  finite(d);
  d = O.setHandle(d, "b", "in", [0, 0]);
  assert.equal(at(d, "b").mode, "corner");
  // Dragging an automatic handle holds it as smooth, or broken if unlinked.
  const fitted = auto([
    [0, 0],
    [10, 5],
    [20, 0],
  ]);
  assert.equal(
    at(O.setHandle(fitted, "n1", "out", [3, 3]), "n1").mode,
    "smooth",
  );
  assert.equal(
    at(O.setHandle(fitted, "n1", "out", [3, 3], true), "n1").mode,
    "broken",
  );
  // Automatic: a third of each chord along the line past the neighbours; a
  // path that folds back, and very short lines, give no NaN.
  vec(at(fitted, "n1").out, [Math.hypot(10, 5) / 3, 0]);
  vec(at(fitted, "n0").out, [10 / 3, 5 / 3]);
  assert.equal(at(fitted, "n0").in, null);
  const fold = auto([
    [0, 0],
    [10, 0],
    [0, 0],
  ]);
  finite(fold);
  vec(at(fold, "n1").out, [-10 / 3, 0]);
  const tiny = auto(
    [
      [0, 0],
      [0.0011, 0],
      [0.0011, 0.0011],
    ],
    true,
  );
  finite(tiny);
  M.validate(tiny);
  // From a corner: smooth takes the automatic values, symmetric the shorter.
  const corner = doc([A("a", [0, 0]), A("b", [10, 0]), A("c", [10, 30])]);
  const s = at(O.setMode(corner, "b", "smooth"), "b");
  near(G.len(s.in), 10 / 3);
  near(G.len(s.out), 10);
  const y = at(O.setMode(corner, "b", "symmetric"), "b");
  near(G.len(y.in), 10 / 3);
  near(G.len(y.out), 10 / 3);
  // The side last worked on keeps its direction, else the out side.
  const mixed = doc([
    A("a", [0, 0]),
    A("b", [10, 0], "broken", [-2, 0], [0, 4]),
    A("c", [20, 0]),
  ]);
  vec(at(O.setMode(mixed, "b", "smooth"), "b").in, [0, -2]);
  vec(at(O.setMode(mixed, "b", "smooth", "in"), "b").out, [4, 0]);
  // An open end only ever has its one side.
  const end = at(O.setMode(corner, "a", "symmetric"), "a");
  assert(!end.in && end.out);
  for (const mode of M.MODES) {
    const made = O.setMode(mixed, "b", mode);
    finite(made);
    M.validate(made);
  }
}

// --- G05: dragging the curve, drawing on from the start --------------------
for (const [name, [before, seg, path]] of Object.entries(cases)) {
  const t = G.halfway(cubic(before, seg)),
    was = G.pointAt(cubic(before, seg), t);
  const after = O.dragSegment(before, path, seg, t, [2, 3]);
  vec(G.pointAt(cubic(after, seg), t), G.add(was, [2, 3]));
  const n = before.paths[0].anchors.length;
  for (const [k, side] of [
    [seg, "in"],
    [(seg + 1) % n, "out"],
  ]) {
    const x = before.paths[0].anchors[k],
      y = after.paths[0].anchors[k];
    assert.deepEqual(y.p, x.p, name);
    assert.deepEqual(y[side], x[side], `${name}: outer side`);
    assert.equal(y.mode, "broken");
  }
  for (let k = 0; k < M.segments(before.paths[0]); k++)
    if (k !== seg) assert.deepEqual(cubic(after, k), cubic(before, k), name);
  M.validate(after);
}
assert.equal(O.dragSegment(bend, "bend", 0, 0.04, [1, 1]), bend);
assert.equal(O.dragSegment(bend, "bend", 0, 0.96, [1, 1]), bend);
{
  let d = O.startPath(
    M.empty(),
    { p: [0, 0], drag: null },
    { p: [10, 0], drag: null },
  );
  const [first, second] = d.doc.paths[0].anchors.map((a) => a.id);
  const added = O.extend(d.doc, d.path, true, null, {
    p: [-10, 0],
    drag: [-2, 0],
  });
  assert.deepEqual(
    added.doc.paths[0].anchors.map((a) => a.id),
    [added.id, first, second],
    "drawing on from the start keeps the direction",
  );
  // The handle pulled that way is the new start's way onward, reversed.
  vec(at(added.doc, added.id).out, [2, 0]);
  M.validate(added.doc);
}

// --- Picking and crossing ---------------------------------------------------
{
  const c = cubic(bend, 0);
  const n = G.nearest(c, [5, 9], 0.01);
  vec(n.p, [5, 7.5], 1e-6);
  near(n.t, 0.5, 1e-6);
  near(G.halfway(c), 0.5, 1e-9);
  const line = G.controls({ p: [5, -5], out: null }, { p: [5, 20], in: null });
  const hit = G.intersections(c, line, 0.01);
  assert.equal(hit.length, 1);
  vec(hit[0], [5, 7.5]);
  assert.equal(G.intersections(line, line, 0.01).length, 0);
  // A segment of no length is measured as a point.
  near(
    G.nearest(G.controls(...[A("a", [1, 1]), A("b", [1, 1])]), [4, 5], 0.01).d,
    5,
  );
}

// --- D01: the JSON form -------------------------------------------------------
{
  const d = {
    ...M.empty(),
    note: "kept",
    paths: [
      ...cases.symmetric[0].paths,
      { ...cases.closingSegment[0].paths[0], id: "loop" },
    ].map((p, i) => ({
      ...p,
      anchors: p.anchors.map((a) => ({ ...a, id: `${i}-${a.id}` })),
    })),
  };
  d.paths[0].anchors[0].tag = 7;
  const back = M.parse(M.serialise(d));
  assert.deepEqual(back, d);
  assert.equal(M.serialise(back), M.serialise(d));
  for (const [where, spoil] of [
    ["schemaVersion", (x) => (x.schemaVersion = 2)],
    ["units", (x) => (x.units = "ft")],
    ["plane", (x) => (x.plane = "XY")],
    ["paths[1].id", (x) => (x.paths[1].id = x.paths[0].id)],
    [
      "paths[1].anchors[0].id",
      (x) => (x.paths[1].anchors[0].id = x.paths[0].anchors[0].id),
    ],
    ["paths[0].anchors[1].p", (x) => (x.paths[0].anchors[1].p = [1])],
    ["paths[0].anchors[1].in", (x) => (x.paths[0].anchors[1].in = [1, null])],
    ["paths[0].anchors[1].out", (x) => (x.paths[0].anchors[1].out = [0, 0])],
    ["paths[0].anchors[0].in", (x) => (x.paths[0].anchors[0].in = [1, 0])],
    ["paths[0].anchors[1].mode", (x) => (x.paths[0].anchors[1].mode = "bent")],
    ["paths[0].anchors[1]", (x) => (x.paths[0].anchors[1].mode = "corner")],
    ["paths[0].anchors[1]", (x) => (x.paths[0].anchors[1].out = [9, 9])],
    ["paths[1].anchors", (x) => x.paths[1].anchors.splice(2)],
    ["paths[0].anchors", (x) => x.paths[0].anchors.splice(1)],
    ["paths[0].anchors[0]", (x) => (x.paths[0].anchors[1].p = [0, 0.0001])],
  ]) {
    const x = structuredClone(d);
    spoil(x);
    assert.throws(
      () => M.validate(x),
      (e) => e.message.startsWith(where + "："),
      where,
    );
  }
  assert.throws(() => M.parse("{ broken"), /JSON 格式錯誤/);

  const store = new Map();
  const storage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  };
  assert.deepEqual(M.readDraft(storage), {});
  M.saveDraft(storage, { doc: d, exported: "x" });
  assert.deepEqual(M.readDraft(storage).saved, { doc: d, exported: "x" });
  store.set(M.DRAFT_KEY, "{ broken");
  assert(M.readDraft(storage).error);
}

// Copies have ids of their own and leave the original alone.
{
  const d = cases.symmetric[0];
  const { doc: two, ids } = O.duplicate(d, ["p1"]);
  assert.equal(two.paths.length, 2);
  assert.equal(two.paths[0], d.paths[0]);
  assert.equal(ids[0], two.paths[1].id);
  M.validate(two);
}

// --- Snapping: the order of what takes hold, and letting go (I05) ------------
{
  const path = (id, anchors) => ({ id, closed: false, anchors });
  const d = {
    ...M.empty(),
    paths: [
      path("h", [A("h0", [-20, 0]), A("h1", [0, 0]), A("h2", [20, 0])]),
      path("v", [A("v0", [6, -7]), A("v1", [6, 7])]),
    ],
  };
  const free = {
    scale: 10,
    grid: true,
    moving: new Set(),
    origin: null,
    held: null,
  };
  const snap = (p, o = {}) => findSnap(d, p, { ...free, ...o });
  const is = (s, kind, p) => {
    assert.equal(s?.kind, kind, JSON.stringify(s));
    vec(s.p, p);
  };
  is(snap([-19.8, 0.3]), "end", [-20, 0]);
  is(snap([0.2, 0.3]), "anchor", [0, 0]);
  is(snap([6.2, 0.3]), "cross", [6, 0]);
  is(snap([-10.2, 0.3]), "middle", [-10, 0]);
  is(snap([-4, 0.3]), "path", [-4, 0]);
  // Level with a point, away from any line.
  is(snap([-19.7, 5.2]), "align", [-20, 5.2]);
  is(snap([13.9, 4.1]), "grid", [14, 4]);
  assert.equal(snap([13.9, 4.1], { grid: false }), null);
  // Nothing of what is being moved, nor its segments.
  const moving = new Set(["h1"]);
  // (Level with the points still there, but no longer "on the path".)
  is(snap([-4, 0.3], { grid: false, moving }), "align", [-4, 0]);
  is(snap([0.2, 0.3], { grid: false, moving }), "align", [0.2, 0]);
  // In at 7 px, held at 10, let go at 13.
  const diagonal = (px) => [-20 - px / 10 / Math.SQRT2, -px / 10 / Math.SQRT2];
  const o = { grid: false };
  const held = snap(diagonal(7), o);
  is(held, "end", [-20, 0]);
  assert.equal(snap(diagonal(10), o), null);
  is(snap(diagonal(10), { ...o, held }), "end", [-20, 0]);
  assert.equal(snap(diagonal(13), { ...o, held }), null);
  // Held to 45°: only places on the ray; alignment meets the ray.
  const origin = [-30, -10];
  const s = snap([-19.9, 0.1], { grid: false, origin });
  assert(s);
  near(s.p[0] - origin[0], s.p[1] - origin[1], 1e-6);
  const off = snap([-19.6, -1.9], { grid: false, origin: [-30, -1.9] });
  is(off, "align", [-20, -1.9]);
}

// --- Nothing may be committed that could not be loaded again -----------------
const none = { shift: false, alt: false };
const controller = (d, tool) => {
  const c = new Controller(d);
  c.view = { cx: 0, cz: 0, scale: 10 };
  c.size = [800, 600];
  c.snapOn = false;
  c.setTool(tool);
  return c;
};
const loads = (c, why) =>
  assert.doesNotThrow(() => M.parse(M.serialise(c.state.doc)), why);
const gesture = (c, from, ...through) => {
  c.down(c.screen(from), none);
  for (const p of through) c.move(c.screen(p), none);
  c.up(c.screen(through.at(-1) ?? from), none);
};
// A handle pulled from an open end leaves what is drawn alone, however it ends.
{
  const drawn = () =>
    doc([
      A("a", [-10, 0], "broken", null, [3, 3]),
      A("b", [0, 0], "symmetric", [-3, 2], null),
    ]);
  const bare = () => doc([A("a", [-10, 0]), A("b", [0, 0])]);
  for (const make of [drawn, bare]) {
    // Out and back to where it began.
    let c = controller(make(), "pen");
    gesture(c, [0, 0], [4, 4], [0, 0]);
    loads(c, "pulled out and back");
    assert.deepEqual(c.state.doc, make());
    assert.equal(c.state.pen.pending, null);
    // Out and let go: it waits for the next point.
    c = controller(make(), "pen");
    gesture(c, [0, 0], [4, 4]);
    loads(c, "pulled out");
    assert.deepEqual(c.state.doc, make(), "the drawn segment changed");
    vec(c.state.pen.pending, [4, 4]);
    gesture(c, [10, -5]);
    loads(c, "drawn on");
    vec(at(c.state.doc, "b").out, [4, 4]);
    assert.deepEqual(at(c.state.doc, "b").in, at(make(), "b").in);
  }
  // From an automatic end the handle pulled is the one used.
  const c = controller(
    auto([
      [-10, 0],
      [0, 0],
    ]),
    "pen",
  );
  const was = at(c.state.doc, "n1").in;
  gesture(c, [0, 0], [0, 4]);
  gesture(c, [10, 5]);
  loads(c, "from an automatic end");
  vec(at(c.state.doc, "n1").out, [0, 4]);
  vec(at(c.state.doc, "n1").in, was);
}
// Taking an inserted point out again obeys the same rules as any deletion.
{
  // Closed after the insertion.
  const c = controller(doc([A("a", [0, 0]), A("b", [10, 0])]), "insert");
  gesture(c, [5, 0]);
  const born = c.state.anchors[0];
  c.setTool("pen");
  gesture(c, [10, 0]);
  gesture(c, [5, 8]);
  gesture(c, [0, 0]);
  assert.equal(c.state.doc.paths[0].closed, true);
  c.setTool("direct");
  c.deleteAnchors([c.state.doc.paths[0].anchors.at(-1).id]);
  assert.equal(c.state.doc.paths[0].anchors.length, 3);
  c.deleteAnchors([born]);
  assert.equal(c.state.doc.paths[0].anchors.length, 3, "two points, closed");
  assert(c.error);
  loads(c, "closed, then the inserted point deleted");
}
{
  const loop = doc([A("a", [0, 0]), A("b", [10, 0]), A("c", [5, 8])], true);
  const out = O.insertAt(loop, "p1", 0, 0.5),
    three = O.deleteAnchors(out.doc, ["c"]).doc;
  const r = O.deleteAnchors(three, [out.id], { [out.id]: out.born });
  assert(r.error && r.doc === three, "a closed path left with two points");
}
// A record gone stale is not used: automatic neighbours that moved since.
{
  const before = auto([
    [0, 0],
    [10, 5],
    [20, 0],
    [30, 8],
  ]);
  const out = O.insertAt(before, "p1", 1, 0.5),
    moved = O.moveAnchors(out.doc, ["n0"], [0, 6]);
  const r = O.deleteAnchors(moved, [out.id], { [out.id]: out.born });
  assert.equal(r.error, undefined);
  M.validate(r.doc);
}
// Whatever makes a change, a draft that would not load is not taken.
{
  const c = controller(doc([A("a", [0, 0]), A("b", [10, 0])]), "direct");
  const good = c.state.doc,
    steps = c.history.past.length;
  assert.equal(c.commit(doc([A("a", [0, 0]), A("b", [10, 0])], true)), false);
  assert.equal(c.state.doc, good);
  assert.equal(c.history.past.length, steps);
  assert(c.error && /paths\[0\]/.test(c.message));
  // A held arrow that walks out of range stops at the edge.
  const edge = controller(
    doc([A("a", [99999.85, 0]), A("b", [99990, 0])]),
    "direct",
  );
  edge.history.now = { ...edge.state, anchors: ["a"] };
  edge.nudge([0.1, 0], false);
  edge.nudge([0.1, 0], true);
  loads(edge, "arrow keys");
  near(at(edge.state.doc, "a").p[0], 99999.95);
  assert(edge.error);
}
// Handles too small to have a direction, and places off any map.
for (const [where, spoil] of [
  ["paths[0].anchors[1].in", (x) => (x.in = [1e-13, 0])],
  ["paths[0].anchors[1].p", (x) => (x.p = [1e7, 0])],
  ["paths[0].anchors[1].out", (x) => (x.out = [0, -3e8])],
]) {
  const d = doc([
    A("a", [0, 0]),
    A("b", [10, 0], "broken", [-1, 0], [1, 0]),
    A("c", [20, 0]),
  ]);
  spoil(d.paths[0].anchors[1]);
  assert.throws(
    () => M.validate(d),
    (e) => e.message.startsWith(where + "："),
    where,
  );
}

// --- M4a: scissors, reverse, join, locked anchors ---------------------------
const X = await import("../src/anchor/cut.ts");
{
  /** Points along every segment of a path. */
  const trace = (path, per = 100) => {
    const out = [];
    for (let i = 0; i < M.segments(path); i++) {
      const c = G.controls(...M.ends(path, i));
      for (let k = 0; k <= per; k++) out.push(G.pointAt(c, k / per));
    }
    return out;
  };
  /** Every point of the first lies on the second. */
  const lies = (on, path) => {
    for (const q of on) {
      let d = Infinity;
      for (let i = 0; i < M.segments(path); i++)
        d = Math.min(d, G.nearest(G.controls(...M.ends(path, i)), q, 1e-4).d);
      assert(d < 1e-6, `${q} is ${d} off`);
    }
  };
  const same = (d, pieces, old) => {
    M.validate(d);
    for (const piece of pieces) lies(trace(piece, 20), old);
  };
  const open = () =>
    doc([
      A("a", [0, 0], "broken", null, [0, 8]),
      A("b", [20, 0], "smooth", [-6, 0], [6, 0]),
      A("c", [40, 0], "broken", [0, 8], null),
    ]);

  // Cutting on the curve: two open paths, the same shape, ids of their own.
  let r = X.cut(open(), { path: "p1", seg: 0, t: 0.4 });
  assert.equal(r.error, undefined);
  assert.equal(r.doc.paths.length, 2);
  assert.equal(r.doc.paths[0].id, "p1");
  const [left, right] = r.doc.paths;
  same(r.doc, [left, right], open().paths[0]);
  vec(left.anchors.at(-1).p, right.anchors[0].p);
  assert.notEqual(left.anchors.at(-1).id, right.anchors[0].id);
  assert.equal(left.anchors.at(-1).out, null);
  assert.equal(right.anchors[0].in, null);
  // Cutting at a point in the middle.
  r = X.cut(open(), { anchor: "b" });
  assert.deepEqual(
    r.doc.paths.map((p) => p.anchors.length),
    [2, 2],
  );
  same(r.doc, r.doc.paths, open().paths[0]);
  // The ends of an open path are not cut.
  const was = open();
  for (const id of ["a", "c"]) {
    r = X.cut(was, { anchor: id });
    assert(r.error && r.doc === was);
  }
  // A closed path is opened where it is cut.
  const loop = () =>
    doc([A("a", [0, 0]), A("b", [10, 0]), A("c", [5, 8])], true);
  r = X.cut(loop(), { anchor: "b" });
  assert.equal(r.doc.paths.length, 1);
  assert.equal(r.doc.paths[0].closed, false);
  assert.deepEqual(
    r.doc.paths[0].anchors.map((a) => a.p),
    [
      [10, 0],
      [5, 8],
      [0, 0],
      [10, 0],
    ],
  );
  M.validate(r.doc);
  // Automatic anchors are held as they stand, so the shape does not move.
  const round = auto(
    [
      [0, 0],
      [10, 4],
      [20, 0],
      [30, 7],
    ],
    false,
  );
  for (const at of [{ anchor: "n1" }, { path: "p1", seg: 1, t: 0.3 }]) {
    r = X.cut(round, at);
    assert.equal(r.error, undefined);
    same(r.doc, r.doc.paths, round.paths[0]);
  }
  r = X.cut(auto([[0, 0], [10, 0], [10, 10], [0, 10]], true), { anchor: "n0" });
  M.validate(r.doc);

  // Reversing: order and sides swap, the vectors are not negated.
  const back = X.reverse(open(), ["p1"]).doc;
  assert.deepEqual(
    back.paths[0].anchors.map((a) => a.id),
    ["c", "b", "a"],
  );
  assert.deepEqual(back.paths[0].anchors[1].in, [6, 0]);
  assert.deepEqual(back.paths[0].anchors[1].out, [-6, 0]);
  M.validate(back);
  assert.deepEqual(X.reverse(back, ["p1"]).doc, open());
  M.validate(X.reverse(round, ["p1"]).doc);
  // Data whose direction cannot be carried over stops it.
  const oneWay = open();
  oneWay.paths[0].oneway = true;
  r = X.reverse(oneWay, ["p1"]);
  assert(r.error && r.doc === oneWay);

  // Joining two open ends.
  const path = (id, anchors) => ({ id, closed: false, anchors });
  const pair = (from, to) => ({
    ...M.empty(),
    paths: [
      path("p1", [
        A("a", [0, 0], "broken", null, [3, 3]),
        A("b", [10, 0], "broken", [-3, 3], null),
      ]),
      path("p2", [
        A("c", from, "broken", null, [3, -3]),
        A("d", to, "broken", [-3, -3], null),
      ]),
    ],
  });
  // Within a millimetre the two points become one, keeping both handles.
  r = X.join(pair([10.0005, 0], [20, 0]), "b", "c");
  assert.equal(r.doc.paths.length, 1);
  assert.equal(r.doc.paths[0].anchors.length, 3);
  assert.deepEqual(r.doc.paths[0].anchors[1].in, [-3, 3]);
  assert.deepEqual(r.doc.paths[0].anchors[1].out, [3, -3]);
  M.validate(r.doc);
  // Apart, a straight line is laid between them.
  r = X.join(pair([14, 0], [20, 0]), "c", "b");
  assert.deepEqual(
    r.doc.paths[0].anchors.map((a) => a.id),
    ["a", "b", "c", "d"],
  );
  assert.equal(r.doc.paths[0].anchors[1].out, null);
  assert.equal(r.doc.paths[0].anchors[2].in, null);
  M.validate(r.doc);
  // Two ends, or two starts, are joined by turning the later path round.
  r = X.join(pair([20, 0], [14, 0]), "b", "d");
  assert.deepEqual(
    r.doc.paths[0].anchors.map((a) => a.id),
    ["a", "b", "d", "c"],
  );
  M.validate(r.doc);
  r = X.join(pair([-14, 0], [-20, 0]), "a", "c");
  assert.deepEqual(
    r.doc.paths[0].anchors.map((a) => a.id),
    ["d", "c", "a", "b"],
  );
  M.validate(r.doc);
  // The two ends of one path close it.
  r = X.join(open(), "c", "a");
  assert.equal(r.doc.paths[0].closed, true);
  assert.equal(r.doc.paths[0].anchors.length, 3);
  M.validate(r.doc);
  for (const [d, x, y] of [
    [open(), "a", "b"],
    [open(), "a", "a"],
    [doc([A("a", [0, 0]), A("b", [10, 0])]), "a", "b"],
  ]) {
    r = X.join(d, x, y);
    assert(r.error && r.doc === d, `${x} ${y}`);
  }

  // Locked anchors: not moved, deleted, reshaped or re-handled.
  assert.throws(
    () => M.validate(doc([{ ...A("a", [0, 0]), locked: 1 }, A("b", [1, 0])])),
    /locked/,
  );
  const held = () => X.setLock(open(), ["b"], true);
  M.validate(held());
  assert.equal(at(held(), "b").locked, true);
  assert.equal("locked" in at(X.setLock(held(), ["b"], false), "b"), false);
  // Locking holds an automatic anchor as it stands, clear of its neighbours.
  const fixed = X.setLock(round, ["n1"], true);
  assert.equal(at(fixed, "n1").mode, "smooth");
  assert.deepEqual(at(fixed, "n1").in, at(round, "n1").in);
  M.validate(O.moveAnchors(fixed, ["n0"], [0, 3]));
  for (const [why, act] of [
    ["moved", (c) => c.shift(["b"], [1, 0])],
    ["moved with others", (c) => c.shift(["a", "b"], [1, 0])],
    ["deleted", (c) => c.deleteAnchors(["b"])],
    ["handle", (c) => c.setHandle("b", "out", [1, 1])],
    ["mode", (c) => c.setMode(["b"], "corner")],
    ["path removed", (c) => c.commit(O.removePaths(c.state.doc, ["p1"]))],
  ]) {
    const c = controller(held(), "direct"),
      d = c.state.doc;
    act(c);
    assert.equal(c.state.doc, d, why);
    assert(c.error && /鎖定/.test(c.message), why);
  }
  // Dragging it shows nothing moving either.
  {
    const c = controller(held(), "direct");
    c.down(c.screen([20, 0]), none);
    c.move(c.screen([22, 3]), none);
    assert.deepEqual(c.doc, held());
    c.up(c.screen([22, 3]), none);
    assert.deepEqual(c.state.doc, held());
    assert.equal(c.history.past.length, 0);
  }
  // A held arrow key does not walk it either.
  {
    const c = controller(held(), "direct");
    c.history.now = { ...c.state, anchors: ["b"] };
    c.nudge([0.1, 0], false);
    c.nudge([0.1, 0], true);
    assert.deepEqual(c.state.doc, held());
  }
  // Splitting beside it keeps the shape, so it is allowed; a copy is free.
  {
    const c = controller(held(), "insert");
    c.down(c.screen(G.pointAt(cubic(held(), 0), 0.5)), none);
    c.up(c.cursor, none);
    assert.equal(c.state.doc.paths[0].anchors.length, 4, c.message);
    assert.equal(at(c.state.doc, "b").locked, true);
    const copy = O.duplicate(held(), ["p1"]).doc.paths[1];
    assert(copy.anchors.every((a) => !a.locked));
  }
  assert.match(X.cut(held(), { anchor: "b" }).error, /鎖定/);

  // A preview changes nothing until it is taken up, and then is one step.
  {
    const c = controller(open(), "direct"),
      d = c.state.doc;
    const ask = () => c.propose(X.reverse(c.state.doc, ["p1"]), "反轉");
    ask();
    assert.equal(c.state.doc, d);
    assert.equal(c.doc.paths[0].anchors[0].id, "c");
    assert.equal(c.history.past.length, 0);
    for (const drop of [
      () => c.escape(),
      () => c.undo(),
      () => c.setTool("pen"),
      () => c.cancel(),
    ]) {
      c.setTool("direct");
      ask();
      drop();
      assert.equal(c.pending, null);
      assert.equal(c.doc, d);
    }
    ask();
    c.finish();
    assert.equal(c.pending, null);
    assert.equal(c.doc.paths[0].anchors[0].id, "c");
    assert.equal(c.history.past.length, 1);
    c.undo();
    assert.deepEqual(c.state.doc, d);
  }
  // The scissors: a press shows the cut, Enter makes it.
  {
    const c = controller(open(), "scissors");
    c.down(c.screen([20, 0]), none);
    c.up(c.cursor, none);
    assert.equal(c.state.doc.paths.length, 1);
    assert.equal(c.doc.paths.length, 2);
    c.finish();
    assert.equal(c.state.doc.paths.length, 2);
    assert.equal(c.history.past.length, 1);
  }
  // Join asks for exactly two chosen points.
  {
    const c = controller(open(), "direct");
    c.join();
    assert(c.error && !c.pending);
    c.history.now = { ...c.state, anchors: ["a", "c"] };
    c.join();
    assert.equal(c.doc.paths[0].closed, true);
    assert.equal(c.state.doc.paths[0].closed, false);
  }
}

// --- Found by review ---------------------------------------------------------
{
  const three = () =>
    doc([
      A("a", [0, 0]),
      { ...A("b", [10, 0], "symmetric", [-4, 0], [4, 0]), locked: true },
      A("c", [20, 0]),
    ]);
  // Handles of a locked anchor may not change places, but turn with the path.
  let c = controller(three(), "direct");
  c.setHandle("b", "out", [-4, 0]);
  assert.deepEqual(c.state.doc, three(), "handles swapped");
  c.history.now = { ...c.state, anchors: ["b"] };
  c.reverse();
  c.finish();
  assert.equal(c.state.doc.paths[0].anchors[0].id, "c", c.message);
  // A preview is dropped by an arrow or Delete, and nothing else happens.
  for (const act of [(c) => c.nudge([1, 0], false), (c) => c.remove()]) {
    c = controller(three(), "direct");
    c.history.now = { ...c.state, anchors: ["a"] };
    c.reverse();
    act(c);
    assert.equal(c.pending, null);
    assert.deepEqual(c.state.doc, three());
  }
  // Reversing with the path tool leaves the path chosen.
  c = controller(three(), "path");
  c.history.now = { ...c.state, paths: ["p1"] };
  c.reverse();
  c.finish();
  assert.deepEqual(c.state.paths, ["p1"]);
  // Merging does not lose data the editor does not know.
  const ring = doc([
    A("a", [0, 0]),
    A("b", [10, 0]),
    A("c", [5, 8]),
    A("d", [0, 0.0005]),
  ]);
  ring.paths[0].anchors[0].tag = "keep";
  const r = X.join(ring, "a", "d");
  assert(r.error ? r.doc === ring : r.doc.paths[0].anchors[0].tag === "keep");
  // A point just inserted beside a locked one can be taken out again.
  const bent = () =>
    doc([
      { ...A("a", [0, 0], "broken", null, [0, 8]), locked: true },
      A("b", [20, 0], "broken", [0, 8], null),
    ]);
  c = controller(bent(), "insert");
  c.down(c.screen(G.pointAt(cubic(bent(), 0), 0.5)), none);
  c.up(c.cursor, none);
  c.setTool("direct");
  c.deleteAnchors(c.state.anchors.slice());
  assert.deepEqual(c.state.doc, bent(), c.message);
  // The pen draws on from a locked end without pulling a handle from it.
  c = controller(three(), "pen");
  c.history.now.doc.paths[0].anchors[2].locked = true;
  gesture(c, [20, 0], [24, 4]);
  gesture(c, [30, -5]);
  assert.equal(c.state.doc.paths[0].anchors.length, 4, c.message);
  // Cutting elsewhere leaves a locked anchor's mode as it was read.
  const skew = doc([
    A("a", [0, 0]),
    { ...A("b", [10, 0], "smooth", [-4, 0], [4, 0.0002]), locked: true },
    A("c", [20, 0]),
    A("d", [30, 0]),
  ]);
  M.validate(skew);
  assert.equal(at(X.cut(skew, { anchor: "c" }).doc, "b").mode, "smooth");
}

// --- M4b: simplify, smooth, fitted removal, fillet, offset -------------------
const S = await import("../src/anchor/shape.ts");
{
  /** Dense points of a path. */
  const points = (path, per = 200) => {
    const out = [];
    for (let i = 0; i < M.segments(path); i++) {
      const c = G.controls(...M.ends(path, i));
      for (let k = 0; k <= per; k++) out.push(G.pointAt(c, k / per));
    }
    return out;
  };
  const toPath = (q, path) => {
    let d = Infinity;
    for (let i = 0; i < M.segments(path); i++)
      d = Math.min(d, G.nearest(G.controls(...M.ends(path, i)), q, 1e-3).d);
    return d;
  };
  /** The larger of the two one-way distances. */
  const apart = (a, b) =>
    Math.max(
      ...points(a, 60).map((q) => toPath(q, b)),
      ...points(b, 60).map((q) => toPath(q, a)),
    );
  const corners = (ps, closed = false) =>
    doc(
      ps.map((p, i) => A(`q${i}`, p)),
      closed,
    );
  const ok = (r) => {
    assert.equal(r.error, undefined);
    M.validate(r.doc);
    return r.doc;
  };

  // Simplify: points on a straight line go, and it stays straight.
  let d = ok(
    S.simplify(
      corners([
        [0, 0],
        [5, 0],
        [10, 0],
        [15, 0],
        [20, 0],
      ]),
      ["p1"],
      0.05,
    ),
  );
  assert.deepEqual(
    d.paths[0].anchors.map((a) => [a.id, a.in, a.out]),
    [
      ["q0", null, null],
      ["q4", null, null],
    ],
  );
  // A curve split into many pieces comes back to few, within the tolerance.
  let split = M.sample();
  for (let k = 0; k < 4; k++)
    for (let seg = M.segments(split.paths[0]) - 1; seg >= 0; seg--)
      split = O.insertAt(split, "bend", seg, 0.5).doc;
  d = ok(S.simplify(split, ["bend"], 0.05));
  assert(d.paths[0].anchors.length <= 3, `${d.paths[0].anchors.length}`);
  assert(apart(d.paths[0], split.paths[0]) <= 0.0501);
  // Corners, locked anchors and foreign data stay.
  const zig = () =>
    corners([
      [0, 0],
      [5, 0],
      [10, 0],
      [10, 5],
      [10, 10],
      [10, 15],
    ]);
  d = ok(S.simplify(zig(), ["p1"], 0.05));
  assert.deepEqual(
    d.paths[0].anchors.map((a) => a.id),
    ["q0", "q2", "q5"],
  );
  const kept = zig();
  kept.paths[0].anchors[1].locked = true;
  kept.paths[0].anchors[3].tag = "survey";
  d = ok(S.simplify(kept, ["p1"], 0.05));
  assert.deepEqual(
    d.paths[0].anchors.map((a) => a.id),
    ["q0", "q1", "q2", "q3", "q5"],
  );
  // A point another path ends on is a junction and stays.
  const tee = zig();
  tee.paths.push({
    id: "p2",
    closed: false,
    anchors: [A("t0", [5, 0]), A("t1", [5, -5])],
  });
  assert(
    ok(S.simplify(tee, ["p1"], 0.05)).paths[0].anchors.some(
      (a) => a.id === "q1",
    ),
  );
  // Nothing to take out is said, not done.
  assert(S.simplify(corners([[0, 0], [10, 0]]), ["p1"], 0.05).error);
  assert(S.simplify(zig(), ["p1"], 0).error);
  // A closed path keeps at least three points.
  const ring = corners(
    [
      [0, 0],
      [5, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ],
    true,
  );
  d = ok(S.simplify(ring, ["p1"], 0.05));
  assert.equal(d.paths[0].anchors.length, 4);

  // Fitted removal: one point, or nothing if the shape cannot be held.
  d = ok(S.removeFitted(one.doc, one.id, 0.05));
  assert(apart(d.paths[0], bend.paths[0]) <= 0.001);
  const was = zig();
  let r = S.removeFitted(was, "q2", 0.05);
  assert(r.error && r.doc === was);
  assert(S.removeFitted(was, "q0", 0.05).error);

  // Smoothing: only inside the selection, its ends and their tangents stay.
  const rough = () =>
    corners([
      [0, 0],
      [10, 1],
      [20, -1],
      [30, 1],
      [40, 0],
    ]);
  d = ok(S.smooth(rough(), ["q1", "q2", "q3"], 2));
  const [a0, a1, a2, a3, a4] = d.paths[0].anchors;
  assert.equal(a2.mode, "smooth");
  // The ends of the selection stay where they are and lead the same way: a
  // handle they gain lies along the line as it ran.
  assert.deepEqual([a0, a4], [0, 4].map((i) => rough().paths[0].anchors[i]));
  vec(a1.p, [10, 1]);
  vec(a3.p, [30, 1]);
  assert.equal(a1.in, null);
  vec(G.unit(a1.out), G.unit([10, -2]));
  assert.equal(a3.out, null);
  vec(G.unit(a3.in), G.unit([-10, -2]));
  assert(apart(d.paths[0], rough().paths[0]) <= 2);
  const before = rough();
  r = S.smooth(before, ["q1", "q2", "q3"], 0.01);
  assert(r.error && r.doc === before && /0\.01/.test(r.error));
  assert(S.smooth(rough(), ["q1", "q2"], 2).error);
  // All of a closed path, across the end of its list.
  d = ok(S.smooth(ring, ["q4", "q0", "q1"], 3));
  assert.equal(d.paths[0].anchors[0].mode, "smooth");

  // Fillet: a right angle with radius 2 touches 2 m from the corner.
  const elbow = () =>
    corners([
      [0, 0],
      [10, 0],
      [10, 10],
    ]);
  d = ok(S.fillet(elbow(), "q1", 2));
  const f = d.paths[0].anchors;
  assert.equal(f.length, 4);
  vec(f[1].p, [8, 0]);
  vec(f[2].p, [10, 2]);
  for (let k = 0; k <= 100; k++)
    near(
      G.dist(G.pointAt(cubic(d, 1), k / 100), [8, 2]),
      2,
      0.001,
    );
  assert.deepEqual(cubic(d, 0)[1], G.lerp([0, 0], [8, 0], 1 / 3));
  // A sharper turn is made of more than one piece.
  d = ok(
    S.fillet(
      corners([
        [0, 0],
        [10, 0],
        [2, 4],
      ]),
      "q1",
      1,
    ),
  );
  assert.equal(d.paths[0].anchors.length, 5);
  const e0 = elbow();
  r = S.fillet(e0, "q1", 11);
  assert(r.error && r.doc === e0 && /9\.99/.test(r.error), r.error);
  for (const [dd, id, radius] of [
    [elbow(), "q0", 2],
    [elbow(), "q1", 0],
    [corners([[0, 0], [5, 0], [10, 0]]), "q1", 2],
    [corners([[0, 0], [5, 0], [1, 0]]), "q1", 2],
    [bend, "a", 2],
    [S.fillet(elbow(), "q1", 2).doc, "q1", 1],
    [X.setLock(elbow(), ["q1"], true), "q1", 2],
  ])
    assert(S.fillet(dd, id, radius).error, `${id} ${radius}`);

  // Offset: left of the way it runs is (dz, -dx). Heading east, left is north.
  const east = corners([
    [0, 0],
    [10, 0],
  ]);
  d = ok(S.offset(east, ["p1"], 3));
  assert.equal(d.paths.length, 2);
  assert.deepEqual(d.paths[0], east.paths[0]);
  assert.deepEqual(
    d.paths[1].anchors.map((a) => a.p),
    [
      [0, -3],
      [10, -3],
    ],
  );
  // Corners meet, inside and out.
  d = ok(S.offset(elbow(), ["p1"], 3));
  assert.deepEqual(
    d.paths[1].anchors.map((a) => a.p),
    [
      [0, -3],
      [13, -3],
      [13, 10],
    ],
  );
  d = ok(S.offset(elbow(), ["p1"], -3));
  vec(d.paths[1].anchors[1].p, [7, 3]);
  // A very sharp corner is cut off rather than run out to a point.
  d = ok(
    S.offset(
      corners([
        [0, 0],
        [20, 0],
        [0, 3],
      ]),
      ["p1"],
      1,
    ),
  );
  assert(d.paths[1].anchors.length >= 4);
  // A curve keeps its distance all along.
  for (const way of [1, -1]) {
    d = ok(S.offset(M.sample(), ["bend"], way * 2));
    for (const q of points(d.paths[1], 100))
      near(toPath(q, d.paths[0]), 2, 0.03);
  }
  // A loop stays a loop.
  d = ok(
    S.offset(
      corners(
        [
          [0, 0],
          [20, 0],
          [20, 20],
          [0, 20],
        ],
        true,
      ),
      ["p1"],
      2,
    ),
  );
  assert.equal(d.paths[1].closed, true);
  assert.equal(d.paths[1].anchors.length, 4);
  // Folding back, crossing itself or a curve tighter than the distance: no.
  for (const [dd, by] of [
    [M.sample(), 12],
    [M.sample(), -12],
    [elbow(), -11],
    [corners([[0, 0], [20, 0], [20, 4], [0, 4]]), -3],
    [corners([[0, 0], [10, 10], [10, 0], [0, 10]]), 1],
    [east, 0],
  ]) {
    const got = S.offset(dd, [dd.paths[0].id], by);
    if (got.error) assert.equal(got.doc, dd);
    else {
      // Only a result that keeps its distance everywhere may pass.
      for (const q of points(got.doc.paths[1], 100))
        assert(toPath(q, got.doc.paths[0]) >= Math.abs(by) - 0.03, `${by}`);
    }
  }
  assert(S.offset(corners([[0, 0], [20, 0], [20, 4], [0, 4]]), ["p1"], -3).error);
  assert(S.offset(corners([[0, 0], [10, 10], [10, 0], [0, 10]]), ["p1"], 1).error);

  // Locked anchors are kept from all of these.
  {
    const c = controller(X.setLock(elbow(), ["q1"], true), "direct");
    c.history.now = { ...c.state, anchors: ["q1"] };
    for (const [kind, value] of [
      ["remove", 20],
      ["fillet", 2],
    ]) {
      c.ask(kind, value);
      assert(!c.pending && c.error, kind);
    }
  }
  // Asked for, changed, refused and asked again: always from what is committed.
  {
    const c = controller(elbow(), "direct");
    c.history.now = { ...c.state, anchors: ["q1"] };
    c.ask("fillet", 2);
    assert.equal(c.doc.paths[0].anchors.length, 4);
    c.ask("fillet", 4);
    vec(c.doc.paths[0].anchors[1].p, [6, 0]);
    c.ask("fillet", 50);
    assert.equal(c.pending, null);
    assert.equal(c.op.kind, "fillet");
    c.finish();
    assert.equal(c.history.past.length, 0);
    assert.equal(c.op, null);
    c.ask("fillet", NaN);
    assert(!c.pending && c.error);
    c.ask("fillet", 2);
    c.finish();
    assert.equal(c.history.past.length, 1);
    assert.equal(c.op, null);
    c.undo();
    assert.deepEqual(c.state.doc, elbow());
    c.escape();
    c.history.now = { ...c.state, anchors: [] };
    c.ask("offset", 3);
    assert(!c.pending && c.error, "offset without a choice");
  }
  // Whatever the shape, what passes is sound and keeps the locked points.
  {
    let seed = 7;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let done = 0;
    for (let n = 0; n < 150; n++) {
      const closed = rand() < 0.3,
        count = 3 + Math.floor(rand() * 6);
      let dd = doc(
        Array.from({ length: count }, (_, i) =>
          closed
            ? A(`r${i}`, [
                30 * Math.cos((i / count) * 6.283) + rand() * 6,
                30 * Math.sin((i / count) * 6.283) + rand() * 6,
              ])
            : A(`r${i}`, [i * 12 + rand() * 4, rand() * 10]),
        ),
        closed,
      );
      for (const a of dd.paths[0].anchors)
        if (rand() < 0.4)
          dd = O.setMode(
            dd,
            a.id,
            ["auto", "smooth", "symmetric"][Math.floor(rand() * 3)],
          );
      const locked = `r${Math.floor(rand() * count)}`;
      if (rand() < 0.5) dd = X.setLock(dd, [locked], true);
      M.validate(dd);
      const ids = dd.paths[0].anchors.map((a) => a.id),
        pick = ids[Math.floor(rand() * ids.length)];
      for (const [name, got, tolerance] of [
        ["simplify", S.simplify(dd, ["p1"], 1), 1],
        ["remove", S.removeFitted(dd, pick, 1), 1],
        ["smooth", S.smooth(dd, ids, 3), 3],
        ["fillet", S.fillet(dd, pick, 1), 0],
        ["offset", S.offset(dd, ["p1"], rand() * 8 - 4), 0],
      ]) {
        if (got.error) {
          assert.equal(got.doc, dd, name);
          continue;
        }
        M.validate(got.doc);
        const lock = X.lockFault(dd, got.doc);
        // What the controller would refuse is refused there.
        if (lock) continue;
        done++;
        if (tolerance && name !== "smooth")
          assert(
            apart(got.doc.paths[0], dd.paths[0]) <= tolerance + 0.01,
            `${name} ${n}`,
          );
      }
    }
    assert(done > 100, `only ${done} went through`);
  }
}

// --- M4b, found by review ----------------------------------------------------
{
  const corners = (ps) =>
    doc(ps.map((p, i) => A(`q${i}`, p)));
  const toPath = (q, path) => {
    let d = Infinity;
    for (let i = 0; i < M.segments(path); i++)
      d = Math.min(d, G.nearest(G.controls(...M.ends(path, i)), q, 1e-3).d);
    return d;
  };
  // Error does not add up: every point first drawn stays within reach.
  for (const ps of [
    [
      [0, -0.04],
      [5, 0.02],
      [10, -0.01],
      [15, -0.07],
    ],
    Array.from({ length: 40 }, (_, i) => [i * 3, 0.00015 * (i - 20) ** 2]),
  ]) {
    const got = S.simplify(corners(ps), ["p1"], 0.05);
    for (const q of ps)
      assert(
        got.error || toPath(q, got.doc.paths[0]) <= 0.0501,
        `${q} is ${toPath(q, got.doc.paths[0])} off`,
      );
  }
  // A very sharp outer corner is rounded, never brought nearer than asked.
  for (const turn of [155, 170, 178]) {
    const a = (turn * Math.PI) / 180,
      sharp = corners([
        [0, 0],
        [50, 0],
        [50 + 50 * Math.cos(a), 50 * Math.sin(a)],
      ]);
    const got = S.offset(sharp, ["p1"], 3);
    assert.equal(got.error, undefined, `${turn}`);
    const made = got.doc.paths[1];
    for (let i = 0; i < M.segments(made); i++)
      for (let k = 0; k <= 100; k++) {
        const q = G.pointAt(G.controls(...M.ends(made, i)), k / 100),
          d = toPath(q, sharp.paths[0]);
        assert(d >= 2.98 && d <= 12.01, `${turn}: ${q} at ${d}`);
      }
  }
  // Smoothing leaves the way out of the selection as it was.
  const bent = () =>
    corners([
      [0, 0],
      [10, 0],
      [20, 0],
      [27, 7],
      [27, 17],
    ]);
  const leaves = (d) => {
    const c = cubic(d, 1);
    return G.unit(G.sub(c[1], c[0])) ?? G.unit(G.sub(c[2], c[0]));
  };
  let got = S.smooth(bent(), ["q1", "q2", "q3"], 5);
  M.validate(got.doc);
  vec(leaves(got.doc), [1, 0]);
  // Beside a locked corner the line is not bent either.
  const fixed = X.setLock(bent(), ["q1"], true);
  got = S.smooth(fixed, ["q1", "q2", "q3"], 5);
  if (!got.error) vec(leaves(got.doc), [1, 0]);
  // A junction is not removed or rounded away.
  const tee = corners([
    [0, 0],
    [10, 0],
    [20, 0],
  ]);
  tee.paths.push({
    id: "p2",
    closed: false,
    anchors: [A("t0", [10, 0]), A("t1", [10, -5])],
  });
  assert(S.removeFitted(tee, "q1", 0.05).error);
  tee.paths[0].anchors[2].p = [10, 10];
  assert(S.fillet(tee, "q1", 2).error);
  // A preview that could not be shown is what Delete and arrows put away.
  for (const act of [(c) => c.remove(), (c) => c.nudge([1, 0], false)]) {
    const c = controller(bent(), "direct");
    c.history.now = { ...c.state, anchors: ["q2"] };
    c.ask("fillet", 400);
    act(c);
    assert.equal(c.op, null);
    assert.deepEqual(c.state.doc, bent());
  }
  // A thousand points are worked through while the user waits, not minutes.
  const road = corners(
    Array.from({ length: 1000 }, (_, i) => [i * 10, 30 * Math.sin(i / 9)]),
  );
  for (const [name, run] of [
    ["offset", () => S.offset(road, ["p1"], 3)],
    ["simplify", () => S.simplify(road, ["p1"], 0.5)],
  ]) {
    const began = performance.now();
    run();
    const took = performance.now() - began;
    assert(took < 5000, `${name} took ${Math.round(took)} ms`);
  }
}

// --- M4c: parallel, perpendicular, extension, equidistant, tangent ----------
{
  const path = (id, anchors) => ({ id, closed: false, anchors });
  // A straight run at 30°, an L to draw from, and a curve leaving (40,40).
  const u = [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)];
  const d = {
    ...M.empty(),
    paths: [
      path("s", [A("s0", [20, 12]), A("s1", [20 + 10 * u[0], 12 + 10 * u[1]])]),
      path("l", [A("l0", [30, 0]), A("l1", [36, 0])]),
      path("c", [
        A("c0", [40, 40], "broken", null, [4, 4]),
        A("c1", [60, 40], "broken", [-4, 4], null),
      ]),
    ],
  };
  const o = {
    scale: 10,
    grid: false,
    moving: new Set(),
    origin: null,
    held: null,
    guides: true,
  };
  const snap = (p, extra = {}) => findSnap(d, p, { ...o, ...extra });
  const along = (from, dir, far, off = 0) => [
    from[0] + dir[0] * far - (dir[1] * off) / 10,
    from[1] + dir[1] * far + (dir[0] * off) / 10,
  ];
  /** In at 7 px, held and sliding at 10, let go at 13. */
  const holds = (kind, on, extra = {}) => {
    const first = snap(on(6, 7), extra);
    assert.equal(first?.kind, kind, JSON.stringify(first));
    vec(first.p, on(6, 0), 1e-6);
    assert.equal(snap(on(6, 10), extra), null, `${kind} takes at 10 px`);
    const slid = snap(on(7, 10), { ...extra, held: first });
    assert.equal(slid?.kind, kind);
    vec(slid.p, on(7, 0), 1e-6);
    assert.equal(snap(on(6, 13), { ...extra, held: first }), null, kind);
    assert(/\d+\.\d\d m/.test(first.label), first.label);
    assert(first.guides.length, "no reference line");
    return first;
  };
  const end = [20 + 10 * u[0], 12 + 10 * u[1]];
  holds("extension", (far, off) => along(end, u, far, off));
  const diagonal = [Math.SQRT1_2, -Math.SQRT1_2];
  // The curve leaves its start toward (1,1): the line goes on the other way.
  holds("tangent", (far, off) =>
    along([40, 40], [-Math.SQRT1_2, -Math.SQRT1_2], far + 30, off),
  );
  // Nearer the end than the hold would last, neither appears.
  assert.equal(snap(along(end, u, 1, 3)), null);

  // From a point: parallel and perpendicular to a straight run, and as long
  // as the run that leads to it.
  const f = [36, 0],
    from = { from: [{ p: f, straight: true }] };
  const beside = holds("parallel", (far, off) => along(f, u, far + 6, off), from);
  assert(
    beside.guides.some(([a, b]) => G.dist(a, [20, 12]) < 1e-9 || G.dist(b, [20, 12]) < 1e-9),
    "the run it is parallel to is shown",
  );
  const across = [-u[1], u[0]];
  holds("square", (far, off) => along(f, across, far + 10, off), from);
  // As long as the six metres that lead to f, at any heading.
  const turned = [Math.cos(1.8), Math.sin(1.8)];
  const even = snap(along(f, turned, 6.3), from);
  assert.equal(even?.kind, "equal", JSON.stringify(even));
  near(G.dist(even.p, f), 6, 1e-9);
  const round = [Math.cos(1.85), Math.sin(1.85)];
  const slid = snap(along(f, round, 6.9), { ...from, held: even });
  near(G.dist(slid.p, f), 6, 1e-9);
  assert.equal(snap(along(f, round, 7.4), { ...from, held: even }), null);
  // Not for a segment that will be curved.
  const curved = { from: [{ p: f, straight: false }] };
  assert.equal(snap(along(f, u, 9, 2), curved), null);
  // Ranked after alignment and before the grid; off with the guides.
  const level = snap([50, 0.3], { grid: true });
  assert.equal(level.kind, "align");
  assert.equal(
    snap(along(end, u, 6, 2), { grid: true }).kind,
    "extension",
  );
  assert.equal(snap(along(end, u, 6, 2), { guides: false }), null);
  // Nothing of what is being moved is a reference.
  assert.equal(snap(along(end, u, 6, 2), { moving: new Set(["s1"]) }), null);
  // Held to 45°, the place is where the ray meets the guide.
  const origin = [end[0] + 6 * u[0], 0];
  const rayed = snap([origin[0], along(end, u, 6)[1] + 0.3], { origin });
  assert.equal(rayed?.kind, "extension", JSON.stringify(rayed));
  vec(rayed.p, [origin[0], along(end, u, 6)[1]], 1e-6);

  // The pen offers them from its last point, a dragged anchor from those
  // beside it.
  const c = controller(d, "pen");
  c.snapOn = true;
  c.grid = false;
  c.history.now = {
    ...c.state,
    pen: { path: "l", atStart: false, pending: null },
  };
  c.move(c.screen(along(f, u, 8, 5)), none);
  assert.equal(c.snap?.kind, "parallel");
  c.history.now = {
    ...c.state,
    pen: { path: "l", atStart: false, pending: [2, 2] },
  };
  c.move(c.screen(along(f, u, 8, 5)), none);
  assert.equal(c.snap, null, "a curve is coming");
  c.setTool("direct");
  c.down(c.screen([36, 0]), none);
  c.move(c.screen(along([30, 0], u, 6, 5)), none);
  assert.equal(c.snap?.kind, "parallel");
  vec(at(c.doc, "l1").p, along([30, 0], u, 6), 1e-6);
  c.cancel();
}

// --- M4c, found by review ----------------------------------------------------
{
  const line = () => doc([A("a", [0, 0]), A("b", [10, 0])]);
  const pen = (d) => {
    const c = controller(d, "pen");
    c.snapOn = true;
    c.grid = false;
    c.history.now = {
      ...c.state,
      pen: { path: "p1", atStart: false, pending: null },
    };
    return c;
  };
  // A held guide goes with the point it came from.
  const click = (c, p) => {
    c.move(c.screen(p), none);
    c.down(c.screen(p), none);
    c.up(c.screen(p), none);
  };
  const c = pen(line());
  click(c, [20, 10]);
  c.move(c.screen([25, 15.3]), none);
  assert.equal(c.snap?.kind, "extension");
  c.undo();
  assert.equal(c.snap, null, "undo keeps the guide");
  for (const act of [(c) => c.remove(), (c) => c.nudge([0, 1], false)]) {
    const d = pen(line());
    click(d, [20, 10]);
    d.move(d.screen([25, 15.3]), none);
    assert.equal(d.snap?.kind, "extension");
    act(d);
    assert.equal(d.snap, null);
  }
  // An arrow held down moves on without a new history step.
  const held = pen(line());
  click(held, [20, 10]);
  held.nudge([0, 0.1], false);
  held.move(held.screen([25, 15.4]), none);
  assert(held.snap, "nothing held to begin with");
  held.nudge([0, 0.1], true);
  assert.equal(held.snap, null, "a repeated arrow keeps the guide");
  // Beside an automatic anchor the line will not be straight: nothing that
  // says so is offered. The same drawing with a smooth or plain point is.
  const u = [Math.cos(0.5), Math.sin(0.5)];
  const ref = () => ({
    id: "s",
    closed: false,
    anchors: [A("s0", [5, 8]), A("s1", [5 + 10 * u[0], 8 + 10 * u[1]])],
  });
  const drawing = (anchors) => ({
    ...M.empty(),
    paths: [ref(), { id: "p1", closed: false, anchors }],
  });
  const guidedDrag = (d, id, to) => {
    const c = controller(d, "direct");
    c.snapOn = true;
    c.grid = false;
    c.down(c.screen(at(d, id).p), none);
    c.move(c.screen(to), none);
    const kind = c.snap?.kind;
    c.cancel();
    return kind;
  };
  const along = [10 + 10 * u[0], 10 * u[1]];
  const three = (b) =>
    drawing([A("a", [0, 0]), b, A("c", [20, 5])]);
  assert.equal(guidedDrag(three(A("b", [10, 0])), "c", along), "parallel");
  const curved = three(A("b", [10, 0], "auto"));
  curved.paths[1] = M.refit(curved.paths[1], new Set(["b"]));
  assert.notEqual(guidedDrag(curved, "c", along), "parallel");
  const hovered = (mode) => {
    const d = drawing([A("a", [0, 0]), A("b", [10, 0], mode)]);
    const c = pen(d);
    c.move(c.screen(along), none);
    return c.snap?.kind;
  };
  assert.equal(hovered("corner"), "parallel");
  assert.notEqual(hovered("auto"), "parallel");
  const tangent = (mode) => {
    const d = {
      ...M.empty(),
      paths: [
        {
          id: "p1",
          closed: false,
          anchors: [
            A("a", [0, 0]),
            A("b", [10, 0], mode),
            A("c", [20, 5]),
            A("e", [30, 30]),
          ],
        },
      ],
    };
    // The same handles whichever the mode says.
    d.paths[0].anchors[1].in = [-3, -0.8];
    d.paths[0].anchors[1].out = [3, 0.8];
    const way = G.unit([3, 0.8]);
    return guidedDrag(d, "c", [10 + 12 * way[0], 12 * way[1]]);
  };
  assert.equal(tangent("smooth"), "tangent");
  assert.notEqual(tangent("auto"), "tangent");
  // An extension is offered from a point in sight, not from one far off.
  const slope = doc([A("a", [0, 0]), A("b", [10, 3])]);
  const way = G.unit([10, 3]);
  const out = (d) =>
    findSnap(slope, [10 + way[0] * d, 3 + way[1] * d], {
      scale: 10,
      grid: false,
      moving: new Set(),
      origin: null,
      held: null,
      guides: true,
    });
  assert.equal(out(20)?.kind, "extension");
  assert.equal(out(60), null);
  // Shift pressed or let go with the pointer still is seen before the press.
  const e = pen(line());
  e.guides = false;
  e.grid = true;
  e.move(e.screen([23.4, 1.2]), none);
  vec(e.snap.p, [23, 1]);
  e.modifiers({ shift: true, alt: false });
  vec(e.snap.p, [23, 0]);
  e.modifiers(none);
  vec(e.snap.p, [23, 1]);
}

// --- M4c, second review ------------------------------------------------------
{
  const way = G.unit([10, 3]);
  const beyond = (d) => [10 + way[0] * d, 3 + way[1] * d];
  const pen = (d) => {
    const c = controller(d, "pen");
    c.snapOn = true;
    c.grid = false;
    c.history.now = {
      ...c.state,
      pen: { path: "p1", atStart: false, pending: null },
    };
    return c;
  };
  // The line being drawn goes on as far as the pointer is taken.
  const c = pen(doc([A("a", [0, 0]), A("b", [10, 3])]));
  c.move(c.screen(beyond(60)), none);
  assert.equal(c.snap?.kind, "extension");
  // An automatic open end keeps its direction for a point laid along it.
  const e = pen(
    auto([
      [0, 0],
      [10, 3],
    ]),
  );
  e.move(e.screen(beyond(12)), none);
  assert.match(String(e.snap?.kind), /tangent|extension/);
  // Off the drawing, a key does not bring the marker back.
  const f = pen(doc([A("a", [0, 0]), A("b", [10, 0])]));
  f.grid = true;
  f.move(f.screen([23.4, 1.2]), none);
  f.leave();
  f.modifiers(none);
  assert.equal(f.snap, null);
  f.resnap(none);
  assert.equal(f.snap, null);
  f.move(f.screen([23.4, 1.2]), none);
  assert(f.snap);
  // Dropping the first point, not yet in history, drops its guides.
  for (const drop of [(c) => c.undo(), (c) => c.remove(), (c) => c.escape()]) {
    const g = controller(doc([A("a", [0, 0]), A("b", [10, 3])]), "pen");
    g.snapOn = true;
    g.down(g.screen([20, 20]), none);
    g.up(g.screen([20, 20]), none);
    assert(g.first);
    g.move(g.screen([30, 20.2]), none);
    assert(g.snap);
    drop(g);
    assert.equal(g.first, null);
    assert.equal(g.snap, null);
  }
}

console.log("road anchors ok", { "largest split deviation (m)": worst });
