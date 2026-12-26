// The road anchor editor in the browser, worked with a real mouse and keyboard
// (I01-I06, D01, D02). `window.__anchor` is only read, and places the view.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const MOD = "Control";

export async function openEditor(browser, url, options = {}) {
  const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      acceptDownloads: true,
      ...options,
    }),
    page = await context.newPage(),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  await page.goto(url + "?editor=roads&check");
  await ready(page);
  return { context, page, errors, ...tools(page) };
}
export const ready = (page) =>
  page.waitForFunction(() => window.__anchor?.underlay(), null, {
    timeout: 90000,
  });

export function tools(page) {
  const t = {
    doc: () => page.evaluate(() => window.__anchor.committed()),
    shown: () => page.evaluate(() => window.__anchor.doc()),
    state: () => page.evaluate(() => window.__anchor.state()),
    steps: () => page.evaluate(() => window.__anchor.steps()),
    snap: () => page.evaluate(() => window.__anchor.snap()),
    view: () => page.evaluate(() => window.__anchor.view()),
    at: (p) => page.evaluate((p) => window.__anchor.screen(p), p),
    look: async (x, z, percent) => {
      await page.evaluate(
        ([x, z, p]) => window.__anchor.look(x, z, p),
        [x, z, percent],
      );
      await t.frame();
    },
    frame: () =>
      page.evaluate(
        () =>
          new Promise((done) =>
            requestAnimationFrame(() => requestAnimationFrame(done)),
          ),
      ),
    /** The pointer to a map place, shifted by pixels. */
    move: async (p, dx = 0, dy = 0, options) => {
      const [x, y] = await t.at(p);
      await page.mouse.move(x + dx, y + dy, options);
    },
    click: async (p, dx = 0, dy = 0) => {
      await t.move(p, dx, dy);
      await page.mouse.down();
      await page.mouse.up();
      await t.frame();
    },
    drag: async (from, to, steps = 6, fromOffset = [0, 0]) => {
      await t.move(from, ...fromOffset);
      await page.mouse.down();
      await t.move(to, ...fromOffset, { steps });
      await page.mouse.up();
    },
    key: async (k) => {
      await page.keyboard.press(k);
      await t.frame();
    },
    tool: (id) => page.locator(`#rd-tools [data-tool="${id}"]`).click(),
    import: async (doc) => {
      await page.locator("#rd-import").setInputFiles({
        name: "draft.json",
        mimeType: "application/json",
        buffer: Buffer.from(
          typeof doc === "string" ? doc : JSON.stringify(doc),
        ),
      });
      await t.frame();
    },
  };
  return t;
}

export const draft = (anchors, closed = false) => ({
  schemaVersion: 1,
  units: "m",
  plane: "XZ",
  paths: [
    {
      id: "t",
      closed,
      anchors: anchors.map((p, i) => ({
        id: `q${i}`,
        p,
        in: null,
        out: null,
        mode: "corner",
      })),
    },
  ],
});
const near = (a, b, by) =>
  assert(Math.hypot(a[0] - b[0], a[1] - b[1]) <= by, `${a} != ${b}`);

/** Shift while choosing adds and takes away, in both selection tools. */
export async function multiSelectTests(browser, url) {
  const e = await openEditor(browser, url),
    { page } = e;
  await e.key(`${MOD}+u`);
  const two = draft([
    [0, 0],
    [10, 0],
  ]);
  two.paths.push({
    ...two.paths[0],
    id: "u",
    anchors: two.paths[0].anchors.map((a, i) => ({
      ...a,
      id: `r${i}`,
      p: [a.p[0], 10],
    })),
  });
  await e.import(two);
  await e.look(5, 5, 250);
  const chosen = async () => (await e.state()).anchors.slice().sort(),
    paths = async () => (await e.state()).paths.slice().sort();
  const shift = async (act) => {
    await page.keyboard.down("Shift");
    await act();
    await page.keyboard.up("Shift");
    await e.frame();
  };

  // Direct select: points of different paths, one by one and by box.
  await e.key("a");
  await e.click([0, 0]);
  await shift(() => e.click([10, 10]));
  assert.deepEqual(await chosen(), ["q0", "r1"]);
  await shift(() => e.click([10, 10]));
  assert.deepEqual(await chosen(), ["q0"]);
  await shift(() => e.drag([7, 7], [13, 13]));
  assert.deepEqual(await chosen(), ["q0", "r1"]);
  // A segment clicked with Shift adds its ends, or takes them away.
  await shift(() => e.click([5, 10]));
  assert.deepEqual(await chosen(), ["q0", "r0", "r1"]);
  await shift(() => e.click([5, 10]));
  assert.deepEqual(await chosen(), ["q0"]);

  // Path selection: whole paths.
  await e.key("v");
  await e.click([5, 0]);
  await shift(() => e.click([5, 10]));
  assert.deepEqual(await paths(), ["t", "u"]);
  assert.match(await page.locator("#rd-props").textContent(), /已選 2 條路徑/);
  await shift(() => e.click([5, 0]));
  assert.deepEqual(await paths(), ["u"]);
  // Shift on nothing keeps what is chosen.
  await shift(() => e.click([5, 5]));
  assert.deepEqual(await paths(), ["u"]);
  // A box adds the paths that lie wholly in it.
  await shift(() => e.drag([-3, -3], [6, 3]));
  assert.deepEqual(await paths(), ["u"]);
  await shift(() => e.drag([-3, -3], [13, 3]));
  assert.deepEqual(await paths(), ["t", "u"]);

  // All of them move together, Shift still holding the way to 45 degrees,
  let steps = await e.steps();
  await shift(() => e.drag([3, 0], [9, 1]));
  let doc = await e.doc();
  for (const path of doc.paths) {
    near(
      path.anchors[1].p,
      [path.anchors[0].p[0] + 10, path.anchors[0].p[1]],
      0.01,
    );
    assert(path.anchors[0].p[0] > 5, "moved");
  }
  near(doc.paths[0].anchors[0].p, [doc.paths[1].anchors[0].p[0], 0], 0.01);
  assert.equal(await e.steps(), steps + 1);
  assert.deepEqual(await paths(), ["t", "u"]);
  await e.key(`${MOD}+z`);
  // and are deleted and restored together.
  steps = await e.steps();
  await e.key("Delete");
  assert.equal((await e.doc()).paths.length, 0);
  assert.equal(await e.steps(), steps + 1);
  await e.key(`${MOD}+z`);
  assert.equal((await e.doc()).paths.length, 2);
  assert.deepEqual(e.errors, []);
  await e.context.close();
}

/** M4a: scissors, reverse, join and locked anchors, by pointer and keys. */
export async function cutTests(browser, url) {
  const e = await openEditor(browser, url),
    { page } = e;
  await e.key(`${MOD}+u`);
  await e.import(
    draft([
      [0, 0],
      [10, 0],
      [20, 0],
    ]),
  );
  await e.look(10, 0, 250);
  const paths = async () => (await e.doc()).paths,
    bar = page.locator("#rd-pending");
  let steps = await e.steps();

  // The preview outlives the click; Esc drops it, Enter makes one step.
  await e.key("c");
  await e.click([10, 0]);
  assert(await bar.isVisible());
  assert.equal((await e.shown()).paths.length, 2);
  assert.equal((await paths()).length, 1);
  assert.equal(await e.steps(), steps);
  await e.key("Escape");
  assert(!(await bar.isVisible()));
  assert.equal((await e.shown()).paths.length, 1);
  await e.click([5, 0]);
  await e.key("Enter");
  assert.equal((await paths()).length, 2);
  assert.equal(await e.steps(), ++steps);

  // Join the two cut ends again: the touching points become one.
  await e.key("a");
  await e.click([5, 0]);
  assert.equal((await e.state()).anchors.length, 1, "the twins lie together");
  await e.drag([4, -1], [6, 1]);
  assert.equal((await e.state()).anchors.length, 2);
  await e.key(`${MOD}+j`);
  assert(await bar.isVisible());
  await page.locator("#rd-apply").click();
  await e.frame();
  assert.equal((await paths()).length, 1);
  assert.equal((await paths())[0].anchors.length, 4);
  assert.equal(await e.steps(), ++steps);

  // Reverse, shown first, from the button.
  const first = (await paths())[0].anchors[0].id;
  await e.click([0, 0]);
  await page.locator("#rd-reverse").click();
  await e.frame();
  assert.equal((await paths())[0].anchors[0].id, first);
  // No field can be typed into while the preview shows.
  assert.equal(await page.locator("#rd-props input").count(), 0);
  await e.key("Enter");
  assert.equal((await paths())[0].anchors.at(-1).id, first);
  assert.equal(await e.steps(), ++steps);

  // A locked point is neither dragged nor deleted.
  await e.click([20, 0]);
  await page.locator('#rd-props [data-field="鎖定"]').check();
  await e.frame();
  assert.equal(await e.steps(), ++steps);
  const held = await e.doc();
  await e.drag([20, 0], [20, 5]);
  await e.key("Delete");
  await e.key("ArrowUp");
  assert.deepEqual(await e.doc(), held);
  assert.equal(await e.steps(), steps);
  assert.match(await page.locator("#rd-message").textContent(), /鎖定/);

  assert.deepEqual(e.errors, []);
  await e.context.close();
}

/** M4b: the numbered operations, their field and their preview. */
export async function shapeTests(browser, url) {
  const e = await openEditor(browser, url),
    { page } = e;
  await e.key(`${MOD}+u`);
  await e.import(
    draft([
      [0, 0],
      [10, 0],
      [10, 10],
    ]),
  );
  await e.look(5, 5, 250);
  const anchors = async () => (await e.doc()).paths[0].anchors,
    shown = async () => (await e.shown()).paths[0].anchors,
    value = page.locator("#rd-value"),
    op = (kind) => page.locator(`#ed [data-kind="${kind}"]`);
  let steps = await e.steps();
  assert(await op("fillet").isDisabled());

  // Asked for with the usual radius, changed in the field, then taken up.
  await e.key("a");
  await e.click([10, 0]);
  await op("fillet").click();
  await e.frame();
  assert.equal(await value.inputValue(), "2");
  near((await shown())[1].p, [8, 0], 1e-6);
  await value.fill("4");
  await value.press("Enter");
  await e.frame();
  near((await shown())[1].p, [6, 0], 1e-6);
  assert.equal(await e.steps(), steps, "the first Enter only shows it");
  // Too large: said so, nothing to take up.
  await value.fill("40");
  await value.press("Enter");
  await e.frame();
  assert(await page.locator("#rd-apply").isDisabled());
  assert.match(await page.locator("#rd-message").textContent(), /上限/);
  await e.key("Enter");
  assert.equal(await e.steps(), steps);
  await op("fillet").click();
  await value.fill("3");
  // Pressed straight from the field: the number typed is the one used.
  await page.locator("#rd-apply").click();
  await e.frame();
  near((await anchors())[1].p, [7, 0], 1e-6);
  assert.equal(await e.steps(), ++steps);
  await e.key(`${MOD}+z`);
  steps--;

  // Offset: a new path, the old one left alone.
  await e.key("v");
  await e.click([5, 0]);
  await op("offset").click();
  await e.frame();
  assert.equal((await e.shown()).paths.length, 2);
  await e.key("Escape");
  assert.equal((await e.shown()).paths.length, 1);
  await op("offset").click();
  await e.key("Enter");
  assert.equal((await e.doc()).paths.length, 2);
  near((await e.doc()).paths[1].anchors[0].p, [0, -3], 1e-6);
  assert.equal(await e.steps(), ++steps);

  // Simplify a line with points it does not need.
  await e.import(
    draft([
      [0, 0],
      [3, 0],
      [6, 0],
      [10, 0],
    ]),
  );
  await e.key("v");
  await e.click([1, 0]);
  await op("simplify").click();
  await e.frame();
  assert.match(
    await page.locator("#rd-pending-words").textContent(),
    /移除 2 點/,
  );
  await e.key("Enter");
  assert.equal((await anchors()).length, 2);

  assert.deepEqual(e.errors, []);
  await e.context.close();
}

/** M4c: the guiding lines, with the pen and while dragging a point. */
export async function guideTests(browser, url) {
  const e = await openEditor(browser, url),
    { page } = e;
  await e.import(
    draft([
      [30, 0],
      [36, 3],
    ]),
  );
  await e.page.locator("#rd-grid").uncheck();
  await e.look(40, 8, 250);
  await e.key("p");
  // Draw on from the last point, square to a run that lies at a slant.
  const k = 9.5 / Math.hypot(6, 3),
    corner = [36 - 3 * k, 3 + 6 * k];
  await e.click([36, 3]);
  await e.move(corner, 3, 0);
  await e.frame();
  let got = await e.snap();
  assert.equal(got?.kind, "square", JSON.stringify(got));
  assert.match(got.label, /^垂直於線段 9\.[3-6]\d m$/);
  assert(got.guides.length >= 2, "the reference is shown");
  await page.keyboard.down("s");
  await e.frame();
  assert.equal(await e.snap(), null);
  await page.keyboard.up("s");
  await page.locator("#rd-guides").uncheck();
  await e.move(corner, 4, 0);
  await e.frame();
  assert.equal(await e.snap(), null);
  await page.locator("#rd-guides").check();
  // Laid where it was shown.
  await e.click(corner, 3, 0);
  near((await e.doc()).paths[0].anchors[2].p, corner, 0.15);
  // As long as the run before it.
    const long = 9.5,
    a = 0.6;
  await e.move(
    [corner[0] + long * Math.cos(a), corner[1] + long * Math.sin(a)],
    3,
    0,
  );
  await e.frame();
  got = await e.snap();
  assert.equal(got?.kind, "equal", JSON.stringify(got));
  // With the pointer still, Shift and a pause let go show before the press.
  await page.locator("#rd-grid").check();
  await e.move([41.8, 12.15], 0, 0);
  const still = await e.snap();
  await page.keyboard.down("Shift");
  await e.frame();
  const held = await e.snap();
  assert(still, "something to snap to");
  assert.notDeepEqual(held?.p, still.p, "Shift is not seen");
  await page.keyboard.up("Shift");
  await e.frame();
  assert.deepEqual((await e.snap())?.p, still?.p);
  await page.keyboard.down("s");
  await e.frame();
  assert.equal(await e.snap(), null);
  await page.keyboard.up("s");
  await e.frame();
  assert.deepEqual((await e.snap())?.p, still?.p, "the pause is not seen off");
  await e.key("Enter");
  assert.deepEqual(e.errors, []);
  await e.context.close();
}

/** M2: the tools and what the pointer and the keys do (I01-I04, I06). */
export async function toolTests(browser, url) {
  const e = await openEditor(browser, url),
    { page } = e;
  // The point tests place by the pixel: no snapping.
  await e.key(`${MOD}+u`);
  assert.match(await page.locator("#rd-snap").textContent(), /關/);
  const anchors = async (i = 0) => (await e.doc()).paths[i].anchors;
  const at = (a, p) => near(a.p, p, 0.05);

  // I01: the pen. A corner, a smooth point pulled out, a corner, Enter.
  await e.look(6, 6, 250);
  await e.click([0, 0]);
  assert.equal((await e.doc()).paths.length, 0, "one point is not a path");
  assert.equal(await e.steps(), 0);
  await e.drag([10, 0], [13, 4]);
  await e.click([20, 0]);
  await e.key("Enter");
  let doc = await e.doc();
  assert.equal(doc.paths.length, 1);
  assert.equal(doc.paths[0].closed, false);
  assert.equal(doc.paths[0].anchors.length, 3);
  assert.equal(await e.steps(), 2, "the first two points are one step");
  const mid = (await anchors())[1];
  assert.equal(mid.mode, "symmetric");
  near(mid.out, [3, 4], 0.11);
  near(mid.in, [-3, -4], 0.11);
  // After Enter the next click starts afresh; Escape drops a lone point.
  await e.click([0, 15]);
  await e.key("Escape");
  assert.equal((await e.doc()).paths.length, 1);
  assert.equal(await e.steps(), 2);
  // A closed path by clicking the first point again, which is not repeated.
  for (const p of [
    [0, 10],
    [10, 10],
    [10, 18],
    [0, 10],
  ])
    await e.click(p);
  doc = await e.doc();
  assert.equal(doc.paths.length, 2);
  assert.equal(doc.paths[1].closed, true);
  assert.equal(doc.paths[1].anchors.length, 3);
  // Going on from the start keeps the direction of the path.
  const first = (await anchors())[0].id,
    last = (await anchors())[2].id;
  await e.click([0, 0]);
  await e.click([-8, 0]);
  await e.key("Escape");
  let now = await anchors();
  assert.equal(now.length, 4);
  at(now[0], [-8, 0]);
  assert.deepEqual([now[1].id, now[3].id], [first, last]);
  // The pen on a line inserts; on an ordinary point only chooses it.
  let steps = await e.steps();
  await e.click([-4, 0]);
  now = await anchors();
  assert.equal(now.length, 5);
  at(now[1], [-4, 0]);
  await e.click([0, 0]);
  assert.equal((await anchors()).length, 5);
  assert.equal(await e.steps(), steps + 1);
  assert.deepEqual((await e.state()).anchors, [first]);
  // Plus inserts only, minus deletes only, nothing elsewhere.
  await e.key("+");
  steps = await e.steps();
  await e.click([-2, -6]);
  assert.equal(await e.steps(), steps);
  await e.click([-6, 0]);
  assert.equal((await anchors()).length, 6);
  await e.key("-");
  await e.click([-2, -6]);
  await e.click([-6, 0]);
  assert.equal((await anchors()).length, 5);
  await e.key("NumpadAdd");
  assert.equal(await page.evaluate(() => window.__anchor.tool()), "insert");
  await e.key("NumpadSubtract");
  assert.equal(await page.evaluate(() => window.__anchor.tool()), "remove");
  // Too few points: nothing happens, and the reason is shown.
  await e.import(
    draft([
      [0, 0],
      [10, 0],
    ]),
  );
  steps = await e.steps();
  await e.key("-");
  await e.click([0, 0]);
  assert.equal((await anchors()).length, 2);
  assert.equal(await e.steps(), steps);
  assert.match(await page.locator("#rd-message").textContent(), /至少要 2 點/);

  // Shift+C: a click makes a corner, a drag pulls symmetric handles.
  await e.import(
    draft([
      [0, 0],
      [10, 0],
      [20, 0],
    ]),
  );
  await e.key("Shift+C");
  steps = await e.steps();
  await e.drag([10, 0], [14, 3]);
  let b = (await anchors())[1];
  assert.equal(b.mode, "symmetric");
  near(b.out, [4, 3], 0.11);
  near(b.in, [-4, -3], 0.11);
  // Option on a handle moves that side alone.
  await page.keyboard.down("Alt");
  await e.drag([14, 3], [14, 8]);
  await page.keyboard.up("Alt");
  b = (await anchors())[1];
  assert.equal(b.mode, "broken");
  near(b.out, [4, 8], 0.11);
  near(b.in, [-4, -3], 0.11);
  // A bare click (with a tremor) clears both.
  await e.move([10, 0]);
  await page.mouse.down();
  await e.move([10, 0], 2, 1);
  await page.mouse.up();
  b = (await anchors())[1];
  assert.deepEqual([b.mode, b.in, b.out], ["corner", null, null]);
  at(b, [10, 0]);
  assert.equal(await e.steps(), steps + 3);

  // A drags the curve: its point under the pointer goes with it.
  await e.import({
    schemaVersion: 1,
    units: "m",
    plane: "XZ",
    paths: [
      {
        id: "bend",
        closed: false,
        anchors: [
          { id: "a", p: [0, 0], in: null, out: [0, 10], mode: "broken" },
          { id: "b", p: [10, 0], in: [0, 10], out: null, mode: "broken" },
        ],
      },
    ],
  });
  await e.key("a");
  await e.drag([5, 7.5], [7, 10.5]);
  now = await anchors();
  near(now[0].p, [0, 0], 0);
  near(now[1].p, [10, 0], 0);
  near(now[0].out, [8 / 3, 14], 0.1);
  near(now[1].in, [8 / 3, 14], 0.1);
  // Close to an end it is refused.
  steps = await e.steps();
  await e.key(`${MOD}+z`);
  await e.drag([0.03, 0.57], [3, 3]);
  assert.match(await page.locator("#rd-message").textContent(), /拖端點/);
  assert.equal(await e.steps(), steps - 1);

  // I02: a hundred moves are one step; undo and redo give back exactly.
  await e.import(
    draft([
      [0, 0],
      [10, 0],
      [20, 5],
    ]),
  );
  await e.key("a");
  const before = await e.doc();
  steps = await e.steps();
  await e.drag([10, 0], [12, 7], 100);
  const moved = await e.doc();
  assert.equal(await e.steps(), steps + 1);
  at(moved.paths[0].anchors[1], [12, 7]);
  await e.key(`${MOD}+z`);
  assert.deepEqual(await e.doc(), before);
  await e.key(`Shift+${MOD}+Z`);
  assert.deepEqual(await e.doc(), moved);
  await e.key(`${MOD}+z`);
  // Escape, loss of focus, a cancelled pointer and a lost capture: nothing.
  const abandon = {
    Escape: () => e.key("Escape"),
    blur: () => page.evaluate(() => window.dispatchEvent(new Event("blur"))),
    pointercancel: () =>
      page.evaluate(() =>
        document.querySelector("#rd-map").dispatchEvent(
          new PointerEvent("pointercancel", {
            pointerId: 1,
            isPrimary: true,
          }),
        ),
      ),
    lostpointercapture: () =>
      page.evaluate(() =>
        document.querySelector("#rd-map").releasePointerCapture(1),
      ),
    tool: () => e.key("p"),
    undo: () => e.key(`${MOD}+z`),
  };
  for (const [name, go] of Object.entries(abandon)) {
    await e.key("a");
    steps = await e.steps();
    await e.move([10, 0]);
    await page.mouse.down();
    await e.move([15, 9], 0, 0, { steps: 4 });
    assert.notDeepEqual(await e.shown(), before, `${name}: no preview`);
    await go();
    await e.move([16, 10], 0, 0, { steps: 2 });
    await page.mouse.up();
    assert.deepEqual(await e.doc(), before, name);
    assert.deepEqual(await e.shown(), before, name);
    assert.equal(await e.steps(), steps, name);
  }
  // Let go outside the canvas: taken, once.
  await e.key("a");
  await e.move([10, 0]);
  await page.mouse.down();
  await page.mouse.move(640, 5, { steps: 5 });
  await page.mouse.up();
  assert.equal(await e.steps(), steps + 1);
  await e.key(`${MOD}+z`);
  // Choosing, and a drag that ends where it began, add nothing.
  await e.click([0, 0]);
  await e.drag([10, 0], [10, 0]);
  assert.equal(await e.steps(), steps);

  // I03: three points chosen with Shift move together, snapped by one.
  await e.import(
    draft([
      [0, 0],
      [5, 0],
      [9, 2],
      [20, 9],
    ]),
  );
  await e.key("a");
  await e.key(`${MOD}+u`);
  await e.click([0, 0]);
  await page.keyboard.down("Shift");
  await e.click([5, 0]);
  await e.click([9, 2]);
  await page.keyboard.up("Shift");
  assert.equal((await e.state()).anchors.length, 3);
  const spacing = (l) => [
    l[1].p[0] - l[0].p[0],
    l[1].p[1] - l[0].p[1],
    l[2].p[0] - l[1].p[0],
    l[2].p[1] - l[1].p[1],
  ];
  const was = await anchors();
  await e.drag([5, 0], [8.1, 6.1], 8);
  now = await anchors();
  assert.deepEqual(now[1].p, [8, 6], "the point pressed lands on the grid");
  spacing(now).forEach((v, i) =>
    assert(Math.abs(v - spacing(was)[i]) < 1e-9, "spacing changed"),
  );
  assert.deepEqual(now[3].p, [20, 9]);
  await e.key(`${MOD}+u`);
  // A box chooses by the points' centres; Shift adds.
  await e.drag([-3, -3], [6, 9]);
  assert.deepEqual((await e.state()).anchors.sort(), ["q0"]);
  await page.keyboard.down("Shift");
  await e.drag([18, 6], [23, 12]);
  await page.keyboard.up("Shift");
  assert.deepEqual((await e.state()).anchors.sort(), ["q0", "q3"]);
  // A held arrow is one step; with Shift a metre.
  steps = await e.steps();
  const x0 = (await anchors())[0].p[0];
  for (let i = 0; i < 8; i++) await page.keyboard.down("ArrowRight");
  await page.keyboard.up("ArrowRight");
  assert.equal(await e.steps(), steps + 1);
  assert(Math.abs((await anchors())[0].p[0] - x0 - 0.8) < 1e-9);
  await e.key("Shift+ArrowDown");
  assert.equal(await e.steps(), steps + 2);
  await e.key(`${MOD}+z`);
  await e.key(`${MOD}+z`);
  assert.equal((await anchors())[0].p[0], x0);
  // V takes the whole path; Option drags out a copy; undo leaves no trace.
  await e.key("v");
  const whole = await e.doc();
  steps = await e.steps();
  await page.keyboard.down("Alt");
  await e.drag(whole.paths[0].anchors[1].p, [8, 18]);
  await page.keyboard.up("Alt");
  doc = await e.doc();
  assert.equal(doc.paths.length, 2);
  assert.deepEqual(doc.paths[0], whole.paths[0]);
  const ids = doc.paths.flatMap((p) => p.anchors.map((a) => a.id));
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual((await e.state()).paths, [doc.paths[1].id]);
  assert.equal(await e.steps(), steps + 1);
  await e.key(`${MOD}+z`);
  assert.deepEqual(await e.doc(), whole);
  // A plain drag moves it; Delete removes it, and undo brings it back.
  await e.drag(whole.paths[0].anchors[1].p, [8, 12]);
  assert.equal((await e.doc()).paths.length, 1);
  const held = (await e.state()).paths;
  await e.key("Delete");
  assert.equal((await e.doc()).paths.length, 0);
  await e.key(`${MOD}+z`);
  assert.equal((await e.doc()).paths.length, 1);
  assert.deepEqual((await e.state()).paths, held, "undo restores the choice");

  // Space drags the view; the wheel keeps what is under the pointer.
  const view = await e.view();
  await page.keyboard.down("Space");
  await page.mouse.move(600, 400);
  await page.mouse.down();
  await page.mouse.move(650, 430, { steps: 3 });
  await page.mouse.up();
  await page.keyboard.up("Space");
  const panned = await e.view();
  assert(Math.abs(view.cx - panned.cx - 50 / view.scale) < 1e-9);
  assert(Math.abs(view.cz - panned.cz - 30 / view.scale) < 1e-9);

  // I06: keys in a field stay in the field.
  await e.import(
    draft([
      [0, 0],
      [10, 0],
      [20, 0],
    ]),
  );
  await e.key("a");
  await e.look(10, 0, 300);
  await e.click([10, 0]);
  const X = page.locator('#rd-props [data-field="X (m)"]');
  const kept = await e.doc();
  steps = await e.steps();
  await X.click();
  for (const k of ["p", "Delete", "Backspace", `${MOD}+z`, "v", "Home"])
    await e.key(k);
  const cdp = await e.context.newCDPSession(page);
  await cdp.send("Input.imeSetComposition", {
    text: "ㄓㄨ",
    selectionStart: 2,
    selectionEnd: 2,
  });
  await cdp.send("Input.insertText", { text: "注" });
  assert.deepEqual(await e.doc(), kept);
  assert.equal(await e.steps(), steps);
  assert.equal(await page.evaluate(() => window.__anchor.tool()), "direct");
  await X.press("Escape");
  assert.equal(await X.inputValue(), "10.00");
  // Enter commits once, and leaving the field afterwards adds nothing.
  await X.fill("12.5");
  await X.press("Enter");
  await page.locator("#rd-status").click();
  assert.equal(await e.steps(), steps + 1);
  assert.equal((await anchors())[1].p[0], 12.5);
  // Leaving commits once; the next press on the canvas acts on the result.
  await X.fill("13");
  await e.click([20, 0]);
  assert.equal(await e.steps(), steps + 2);
  assert.equal((await anchors())[1].p[0], 13);
  assert.equal((await anchors())[2].p[0], 20);
  // Blank, endless and negative values are refused and nothing changes.
  await e.click([13, 0]);
  for (const [name, value, why] of [
    ["X (m)", "", /不可空白/],
    ["X (m)", "Infinity", /有限/],
    ["Z (m)", "abc", /有限/],
    ["出長度 (m)", "-2", /不可為負/],
    ["出角度 (°)", "30", /請先輸入長度/],
  ]) {
    const f = page.locator(`#rd-props [data-field="${name}"]`);
    await f.fill(value);
    await f.press("Enter");
    await e.frame();
    assert.match(await page.locator("#rd-message").textContent(), why, name);
    assert.equal(await f.getAttribute("aria-invalid"), "true", name);
    await f.press("Escape");
  }
  assert.equal(await e.steps(), steps + 2);
  const out = page.locator('#rd-props [data-field="出長度 (m)"]');
  await out.fill("4");
  await out.press("Enter");
  const angle = page.locator('#rd-props [data-field="出角度 (°)"]');
  await angle.fill("90");
  await angle.press("Enter");
  near((await anchors())[1].out, [0, 4], 1e-9);
  await page.locator('#rd-props [data-field="模式"]').selectOption("symmetric");
  near((await anchors())[1].in, [0, -4], 1e-9);
  // Several chosen: one mode and a move for all.
  await page.keyboard.down("Shift");
  await e.click([0, 0]);
  await page.keyboard.up("Shift");
  const dz = page.locator('#rd-props [data-field="ΔZ (m)"]');
  await dz.fill("2");
  await dz.press("Enter");
  now = await anchors();
  assert.deepEqual([now[0].p[1], now[1].p[1], now[2].p[1]], [2, 2, 0]);
  assert.equal(await dz.inputValue(), "0.00");
  assert.equal(await page.locator('#rd-props [data-field="X (m)"]').count(), 0);
  assert.deepEqual(e.errors, []);
  await e.context.close();

  // I04: reach is in screen pixels, whatever the zoom and pixel ratio.
  for (const deviceScaleFactor of [1, 2]) {
    const d = await openEditor(browser, url, { deviceScaleFactor });
    await d.import(
      draft([
        [0, 0],
        [200, 0],
      ]),
    );
    await d.key("a");
    for (const percent of [25, 100, 400]) {
      const label = `DPR ${deviceScaleFactor} at ${percent}%`;
      await d.look(0, 0, percent);
      await d.click([0, 0], 0, 7);
      assert.deepEqual((await d.state()).anchors, ["q0"], `${label}: 7 px`);
      await d.click([0, 0], 0, 40);
      // Away from the line, or the line would take it.
      await d.click([0, 0], 0, 9);
      assert.deepEqual((await d.state()).anchors, [], `${label}: 9 px`);
      // The wheel zooms about the pointer.
      const under = async () => {
        const v = await d.view(),
          box = await d.page.locator("#rd-map").boundingBox();
        return [
          v.cx + (900 - box.x - box.width / 2) / v.scale,
          v.cz + (300 - box.y - box.height / 2) / v.scale,
          v.scale,
        ];
      };
      await d.page.mouse.move(900, 300);
      const [x, z] = await under();
      for (const turn of [-240, -240, 120]) {
        await d.page.mouse.wheel(0, turn);
        await d.frame();
        const [u, w, scale] = await under();
        assert(
          Math.hypot(u - x, w - z) * scale <= 0.5,
          `${label}: the wheel drifted`,
        );
      }
    }
    assert.deepEqual(d.errors, []);
    await d.context.close();
  }
}

/** The pen bends a segment that is dragged, as direct selection does. */
export async function penBendTests(browser, url) {
  const e = await openEditor(browser, url),
    { page } = e;
  await e.key(`${MOD}+u`);
  const bend = {
    schemaVersion: 1,
    units: "m",
    plane: "XZ",
    paths: [
      {
        id: "bend",
        closed: false,
        anchors: [
          { id: "a", p: [0, 0], in: null, out: [0, 10], mode: "broken" },
          { id: "b", p: [10, 0], in: [0, 10], out: null, mode: "broken" },
        ],
      },
    ],
  };
  const cursor = async () => {
    await e.frame();
    return page.locator("#rd-map").evaluate((c) => c.style.cursor);
  };
  const message = () => page.locator("#rd-message").textContent();
  await e.look(6, 8, 300);
  // What direct selection makes of the drag.
  await e.import(bend);
  await e.key("a");
  await e.drag([5, 7.5], [7, 10.5]);
  const direct = await e.doc();
  await e.key(`${MOD}+z`);
  await e.key("p");
  assert.match(await page.locator("#rd-hint").textContent(), /拖曲線/);
  assert.match(await page.locator("#ed aside").textContent(), /鋼筆.*拖曲線/);
  // The curve says it can be taken hold of.
  await e.move([-4, 4]);
  assert.equal(await cursor(), "crosshair");
  await e.move([5, 7.5]);
  assert.equal(await cursor(), "move");
  let steps = await e.steps();
  await e.drag([5, 7.5], [7, 10.5]);
  assert.deepEqual(await e.doc(), direct, "not as direct selection does");
  assert.equal(await e.steps(), steps + 1);
  assert.deepEqual((await e.state()).anchors, []);
  await e.key(`${MOD}+z`);
  assert.deepEqual(await e.doc(), bend);
  await e.key(`Shift+${MOD}+Z`);
  assert.deepEqual(await e.doc(), direct);
  await e.key(`${MOD}+z`);
  // Given up under way: nothing, and no point put in.
  await e.move([5, 7.5]);
  await page.mouse.down();
  await e.move([7, 10.5], 0, 0, { steps: 4 });
  assert.equal(await cursor(), "move");
  await e.key("Escape");
  await page.mouse.up();
  assert.deepEqual(await e.doc(), bend);
  // A click, or a tremor short of 3 px, still puts a point in.
  steps = await e.steps();
  await e.move([5, 7.5]);
  await page.mouse.down();
  await e.move([5, 7.5], 2, 1);
  await page.mouse.up();
  assert.equal((await e.doc()).paths[0].anchors.length, 3);
  assert.equal(await e.steps(), steps + 1);
  near((await e.doc()).paths[0].anchors[1].p, [5, 7.5], 0.1);

  // Too near an end it is refused, as for direct selection.
  const long = draft([
    [0, 0],
    [100, 0],
  ]);
  await e.import(long);
  await e.look(20, 0, 100);
  await e.move([3, 0]);
  assert.equal(await cursor(), "crosshair", "cannot be bent there");
  steps = await e.steps();
  await e.drag([3, 0], [6, 8]);
  await e.frame();
  assert.match(await message(), /拖端點/);
  assert.deepEqual(await e.doc(), long);
  assert.equal(await e.steps(), steps);

  // While a path is being drawn: it is not ended, nor its waiting handle lost.
  await e.import(
    draft([
      [-30, -20],
      [-20, -20],
    ]),
  );
  await e.look(0, 0, 100);
  await e.click([0, 0]);
  await e.drag([20, 0], [24, 0]);
  const pen = (await e.state()).pen;
  steps = await e.steps();
  await e.drag([10, 0], [10, 6]);
  let doc = await e.doc();
  assert.equal(doc.paths[1].anchors.length, 2);
  assert(doc.paths[1].anchors[0].out[1] > 1, "not bent");
  assert.deepEqual((await e.state()).pen, pen);
  assert.equal(await e.steps(), steps + 1);
  const bent = doc.paths[1].anchors;
  await e.click([40, 0]);
  doc = await e.doc();
  assert.equal(doc.paths[1].anchors.length, 3);
  assert.deepEqual(doc.paths[1].anchors[0], bent[0]);
  assert.deepEqual(doc.paths[1].anchors[1].in, bent[1].in);
  near(doc.paths[1].anchors[1].out, [4, 0], 0.2);
  await e.key("Enter");
  // With only the first point down, another line is bent and the point waits.
  await e.click([-30, 20]);
  await e.drag([-25, -20], [-25, -14]);
  await e.click([-10, 20]);
  doc = await e.doc();
  assert.equal(doc.paths.length, 3);
  near(doc.paths[2].anchors[0].p, [-30, 20], 0.1);
  assert(doc.paths[0].anchors[0].out);
  await e.key("Enter");

  // From empty canvas a drag still lays a point and pulls its handles; from
  // an end it still pulls the handle waiting there, and moves nothing.
  await e.click([0, 30]);
  await e.drag([10, 30], [13, 30]);
  doc = await e.doc();
  assert.equal(doc.paths[3].anchors[1].mode, "symmetric");
  await e.key("Escape");
  await e.drag([10, 30], [10, 36]);
  assert.deepEqual(await e.doc(), doc);
  near((await e.state()).pen.pending, [0, 6], 0.2);
  // From a handle's tip, which lies on the curve here, the pen acts as before.
  const handle = (await e.doc()).paths[3].anchors[1].in;
  steps = await e.steps();
  const tip = [10 + handle[0], 30 + handle[1]];
  await e.drag(tip, [tip[0], tip[1] + 5]);
  assert.equal((await e.doc()).paths[3].anchors.length, 3, "bent by a handle");
  assert.deepEqual(e.errors, []);
  await e.context.close();
}

/** M3: snapping, the file and the draft kept on the device (I05, D01, D02). */
export async function keepTests(browser, url) {
  const e = await openEditor(browser, url),
    { page } = e;
  const two = draft([
    [-10, -7],
    [0, 0],
  ]);
  two.paths.push({
    ...draft([
      [20, 13],
      [30, 20],
    ]).paths[0],
    id: "u",
  });
  two.paths[1].anchors.forEach((a, i) => (a.id = `u${i}`));
  await e.import(two);
  await e.key("a");
  await e.look(5, 3, 100);
  // Only the points themselves are under test here: no grid, no guides.
  await page.locator("#rd-grid").uncheck();
  await page.locator("#rd-guides").uncheck();
  const moving = async () => (await e.shown()).paths[1].anchors[0].p;
  const d = (px) => px / Math.SQRT2;
  const to = (px) => e.move([0, 0], d(px), d(px), { steps: 2 });
  const start = async () => {
    await e.move([20, 13]);
    await page.mouse.down();
  };
  await start();
  await to(13);
  assert.equal(await e.snap(), null, "13 px: not yet");
  await to(10);
  assert.equal(await e.snap(), null, "10 px on the way in: not yet");
  await to(7);
  assert.equal((await e.snap())?.kind, "end", "7 px: in");
  assert.deepEqual(await moving(), [0, 0]);
  await to(10);
  assert.equal((await e.snap())?.kind, "end", "10 px: held");
  assert.deepEqual(await moving(), [0, 0]);
  await to(13);
  assert.equal(await e.snap(), null, "13 px: let go");
  assert.notDeepEqual(await moving(), [0, 0]);
  // S pauses at once, and lets it back when released.
  await to(5);
  assert.equal((await e.snap())?.kind, "end");
  await page.keyboard.down("s");
  assert.equal(await e.snap(), null);
  assert.notDeepEqual(await moving(), [0, 0]);
  await e.frame();
  assert.match(await page.locator("#rd-snap").textContent(), /暫停/);
  await page.keyboard.up("s");
  assert.equal((await e.snap())?.kind, "end");
  // Shift against snapping: the move stays on its 45° ray; pressed and let go
  // while the mouse is still.
  await page.keyboard.down("Shift");
  let p = await moving();
  const angle = (Math.atan2(p[1] - 13, p[0] - 20) * 180) / Math.PI;
  assert(Math.abs(angle / 45 - Math.round(angle / 45)) < 1e-6, `${angle}°`);
  assert.notDeepEqual(p, [0, 0]);
  assert.notEqual((await e.snap())?.kind, "end");
  await page.keyboard.up("Shift");
  assert.deepEqual(await moving(), [0, 0]);
  await page.mouse.up();
  assert.deepEqual((await e.doc()).paths[1].anchors[0].p, [0, 0]);
  // Lying together joins nothing.
  assert.equal((await e.doc()).paths.length, 2);
  await e.key(`${MOD}+z`);
  // Cmd/Ctrl+U switches it off.
  await e.key(`${MOD}+u`);
  await start();
  await to(3);
  assert.equal(await e.snap(), null);
  await e.key("Escape");
  await page.mouse.up();
  await e.key(`${MOD}+u`);
  // The pen lays its point where the preview showed it.
  await e.key("p");
  await to(7);
  await e.frame();
  assert.equal((await e.snap())?.kind, "end");
  await e.move([0, 0], d(10), d(10));
  assert.equal((await e.snap())?.kind, "end");
  await page.mouse.down();
  await page.mouse.up();
  await e.key("Escape");

  // D01: out to a file and back.
  const status = () => page.locator("#rd-status").textContent();
  await e.key("a");
  await e.import({ ...two, note: "kept" });
  await e.look(5, 3, 100);
  await e.drag([30, 20], [33, 24]);
  await e.frame();
  assert.match(await status(), /未匯出/);
  const before = await e.doc();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.locator("#rd-export").click(),
  ]);
  const text = readFileSync(await download.path(), "utf8");
  assert.deepEqual(JSON.parse(text), before);
  await e.frame();
  assert.match(await status(), /已匯出/);
  // Only what lasts is written: no view, choice or history.
  assert.deepEqual(Object.keys(JSON.parse(text)).sort(), [
    "note",
    "paths",
    "plane",
    "schemaVersion",
    "units",
  ]);
  // Changed, the note returns; undone back to the file's state, it goes.
  await e.drag([33, 24], [35, 20]);
  await e.frame();
  assert.match(await status(), /未匯出/);
  await e.key(`${MOD}+z`);
  await e.frame();
  assert.match(await status(), /已匯出/);
  await page.locator("#rd-new").click();
  assert.equal((await e.doc()).paths.length, 0);
  await e.import(text);
  assert.deepEqual(await e.doc(), before);
  await e.key(`${MOD}+z`);
  assert.equal((await e.doc()).paths.length, 0, "an import can be undone");
  await e.key(`Shift+${MOD}+Z`);
  // A bad file says where, and leaves the work and its history alone.
  const steps = await e.steps();
  const spoil = (f) => {
    const x = JSON.parse(text);
    f(x);
    return x;
  };
  for (const [file, where] of [
    ["{ broken", /JSON 格式錯誤/],
    [spoil((x) => (x.schemaVersion = 9)), /版本 9/],
    [
      spoil((x) => (x.paths[1].anchors[0].id = "q0")),
      /paths\[1\]\.anchors\[0\]\.id：重複/,
    ],
    [
      spoil((x) => (x.paths[0].anchors[1].p = [1, "2"])),
      /paths\[0\]\.anchors\[1\]\.p/,
    ],
    [
      spoil((x) => (x.paths[0].anchors[1].out = [1])),
      /paths\[0\]\.anchors\[1\]\.out/,
    ],
  ]) {
    await e.import(file);
    assert.match(await page.locator("#rd-message").textContent(), where);
    assert.deepEqual(await e.doc(), before);
    assert.equal(await e.steps(), steps);
  }
  // Replacing unexported work asks first.
  await e.key("a");
  await e.drag([33, 24], [34, 26]);
  await e.frame();
  const work = await e.doc();
  page.removeAllListeners("dialog");
  let asked = 0;
  page.once("dialog", (q) => (asked++, q.dismiss()));
  await page.locator("#rd-sample").click();
  assert.equal(asked, 1);
  assert.deepEqual(await e.doc(), work);
  page.once("dialog", (q) => (asked++, q.accept()));
  await page.locator("#rd-sample").click();
  assert.equal(asked, 2);
  assert.equal((await e.doc()).paths[0].id, "bend");
  page.on("dialog", (q) => q.accept());

  // D02: the draft. Written half a second after a change, never mid drag.
  const stored = () =>
    page.evaluate(() => {
      const t = localStorage.getItem("fuji-drive:road-anchors:v1:world-ring");
      return t && JSON.parse(t).doc;
    });
  await e.frame();
  await page.locator("#rd-status", { hasText: "本機已暫存" }).waitFor();
  const committed = await e.doc();
  assert.deepEqual(await stored(), committed);
  await e.move([10, 0]);
  await page.mouse.down();
  await e.move([14, 4], 0, 0, { steps: 4 });
  await page.waitForTimeout(900);
  assert.deepEqual(await stored(), committed, "written during a drag");
  // Reloaded in mid drag: the last commit, and only when asked for.
  await page.reload();
  await ready(page);
  await page.mouse.up();
  await page.locator("#rd-restore").waitFor();
  assert.equal((await e.doc()).paths.length, 0, "restored unasked");
  await page.waitForTimeout(900);
  assert.deepEqual(await stored(), committed, "overwritten unasked");
  await page.locator("#rd-resume").click();
  assert.deepEqual(await e.doc(), committed);
  // Passed over, it is set aside and not destroyed, however often.
  const lay = async (x, z) => {
    await e.key("p");
    await e.click([x, z]);
    await e.click([x + 30, z + 40]);
    await e.key("Enter");
    await page.locator("#rd-status", { hasText: "本機已暫存" }).waitFor();
  };
  await page.reload();
  await ready(page);
  await e.frame();
  // Until answered, the page says why nothing can be done.
  const reason = /恢復.*略過/;
  assert.match(await page.locator("#rd-message").textContent(), reason);
  for (const sel of [
    "#rd-new",
    "#rd-sample",
    "#rd-export",
    "#rd-import",
    "#rd-undo",
    '#rd-tools [data-tool="pen"]',
  ])
    assert.equal(await page.locator(sel).isDisabled(), true, sel);
  await e.key("p");
  await e.click([1620, 530]);
  assert.match(await page.locator("#rd-message").textContent(), reason);
  assert.equal((await e.doc()).paths.length, 0);
  await page.locator("#rd-skip").click();
  await e.frame();
  assert.equal(await page.locator("#rd-new").isDisabled(), false);
  await lay(1620, 530);
  const second = await e.doc();
  assert.equal((await stored()).paths[0].id, "p1");
  await page.reload();
  await ready(page);
  await page.locator("#rd-skip").click();
  await lay(1600, 510);
  const third = await e.doc();
  // Both are still to be had.
  const kept = page.locator("#rd-kept li");
  assert.equal(await kept.count(), 2);
  await kept.nth(1).getByRole("button", { name: "恢復" }).click();
  await e.frame();
  assert.deepEqual(await e.doc(), committed, "the first draft was lost");
  // The one in hand was set aside as that was taken up, the newest of three.
  assert.equal(await kept.count(), 3);
  await kept.nth(1).getByRole("button", { name: "恢復" }).click();
  await e.frame();
  assert.deepEqual(await e.doc(), second);
  await kept.nth(0).getByRole("button", { name: "恢復" }).click();
  await e.frame();
  assert.deepEqual(await e.doc(), third);
  assert.equal(await kept.count(), 3, "nothing kept twice");
  // A refused value does not stick to the next one typed.
  await e.import(committed);
  await e.key("a");
  await e.look(5, 3, 100);
  await e.click([0, 0]);
  const X = page.locator('#rd-props [data-field="X (m)"]');
  await X.fill("10"); // onto its neighbour
  await X.press("Enter");
  await e.frame();
  assert.equal(await X.getAttribute("aria-invalid"), "true");
  await X.fill("-3");
  await X.press("Enter");
  await e.frame();
  assert.equal(await X.getAttribute("aria-invalid"), null);
  assert.equal(await page.locator("#rd-message").textContent(), "");
  assert.equal((await e.doc()).paths[0].anchors[0].p[0], -3);
  // Set aside with no room: nothing is passed over, so nothing is overwritten.
  await page.locator("#rd-status", { hasText: "本機已暫存" }).waitFor();
  await e.frame();
  const last = await e.doc();
  await page.waitForTimeout(700);
  await page.reload();
  await ready(page);
  await page.evaluate(() => {
    window.__set = Storage.prototype.setItem;
    Storage.prototype.setItem = () => {
      throw new Error("QuotaExceededError");
    };
  });
  await page.locator("#rd-skip").click();
  await e.frame();
  assert.equal(await page.locator("#rd-restore").isVisible(), true);
  assert.match(await page.locator("#rd-message").textContent(), /下載/);
  assert.deepEqual(await stored(), last);
  const [aside] = await Promise.all([
    page.waitForEvent("download"),
    page.locator("#rd-restore-download").click(),
  ]);
  assert.deepEqual(
    JSON.parse(readFileSync(await aside.path(), "utf8")).doc,
    last,
  );
  await page.evaluate(() => (Storage.prototype.setItem = window.__set));
  await page.locator("#rd-resume").click();
  assert.deepEqual(await e.doc(), last);
  // Storage that refuses: said so, and the file can still be had.
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new Error("QuotaExceededError");
    };
  });
  await e.key("a");
  await e.look(5, 5, 400);
  await e.drag([10, 0], [12, 2]);
  await page.locator("#rd-download:visible").waitFor();
  assert.match(await page.locator("#rd-message").textContent(), /下載 JSON/);
  const [saved] = await Promise.all([
    page.waitForEvent("download"),
    page.locator("#rd-download").click(),
  ]);
  assert.deepEqual(
    JSON.parse(readFileSync(await saved.path(), "utf8")),
    await e.doc(),
  );
  // A draft that cannot be read is not loaded, and is said.
  assert.deepEqual(e.errors, []);
  await e.context.close();
  const b = await openEditor(browser, url);
  await b.page.evaluate(() =>
    localStorage.setItem("fuji-drive:road-anchors:v1:world-ring", "{ broken"),
  );
  await b.page.reload();
  await ready(b.page);
  await b.frame();
  assert.match(await b.page.locator("#rd-message").textContent(), /無法使用/);
  assert.equal((await b.doc()).paths.length, 0);
  // It can be had as it is, and drawing on does not destroy it.
  const raw = async () => {
    const [file] = await Promise.all([
      b.page.waitForEvent("download"),
      b.page
        .locator("#rd-kept li", { hasText: "無法讀取" })
        .getByRole("button", { name: "下載" })
        .click(),
    ]);
    return readFileSync(await file.path(), "utf8");
  };
  assert.equal(await raw(), "{ broken");
  await b.click([1620, 530]);
  await b.click([1650, 560]);
  await b.page.locator("#rd-status", { hasText: "本機已暫存" }).waitFor();
  await b.page.reload();
  await ready(b.page);
  assert.equal(await raw(), "{ broken");
  // With no room to set it aside, it is not written over until downloaded.
  await b.page.addInitScript(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (k.includes(":unreadable")) throw new Error("QuotaExceededError");
      return set.call(this, k, v);
    };
  });
  await b.page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem("fuji-drive:road-anchors:v1:world-ring", "{ worse");
  });
  await b.page.reload();
  await ready(b.page);
  const main = () =>
    b.page.evaluate(() =>
      localStorage.getItem("fuji-drive:road-anchors:v1:world-ring"),
    );
  await b.click([1620, 530]);
  await b.click([1650, 560]);
  await b.page.waitForTimeout(900);
  assert.equal(await main(), "{ worse");
  assert.match(await b.page.locator("#rd-status").textContent(), /暫停暫存/);
  assert.equal(await raw(), "{ worse");
  await b.page.locator("#rd-status", { hasText: "本機已暫存" }).waitFor();
  assert.deepEqual(b.errors, []);
  await b.context.close();
  // Without the road, the tools still work and the reason is shown.
  const context = await browser.newContext(),
    page2 = await context.newPage();
  await page2.route("**/world.json", (r) => r.abort());
  await page2.goto(url + "?editor=roads&check");
  await page2.locator("#rd-under-note", { hasText: "載入失敗" }).waitFor();
  await context.close();
}

/** After leaving, the game drives and takes a picture as ever; on its own it
 * has nothing of the editor (I06, D02). */
export async function gameTest(browser, url) {
  const e = await openEditor(browser, url),
    { page } = e;
  await e.click([1600, 520]);
  await e.click([1650, 560]);
  await page.locator("#rd-leave").click();
  await page.locator("#start:enabled").waitFor({ timeout: 90000 });
  await assertNoEditor(page);
  await page.goto(url + "?gl&check&autostart");
  await page.waitForSelector("#loading", { state: "detached", timeout: 90000 });
  await assertNoEditor(page);
  const speed = () => page.evaluate(() => window.__check.v.speed());
  const dash = (pattern) =>
    page.waitForFunction(
      (p) => new RegExp(p).test(document.querySelector("#dash").textContent),
      pattern,
      { timeout: 90000 },
    );
  await page.keyboard.press("Shift+D");
  await dash("^D");
  await page.keyboard.down("w");
  await page.waitForFunction(() => window.__check.v.speed() > 2, null, {
    timeout: 90000,
  });
  await page.keyboard.up("w");
  await page.keyboard.down("s");
  await page.waitForFunction(() => window.__check.v.speed() < 0.2, null, {
    timeout: 90000,
  });
  await page.keyboard.press("p");
  await dash("^P");
  await page.keyboard.up("s");
  assert((await speed()) < 0.4);
  await page.keyboard.press("e");
  await page.keyboard.press("c");
  const [file] = await Promise.all([
    page.waitForEvent("download", { timeout: 90000 }),
    page.keyboard.press("Enter"),
  ]);
  assert.match(file.suggestedFilename(), /\.png$/);
  const loaded = await page.evaluate(() =>
    performance.getEntriesByType("resource").map((r) => r.name),
  );
  assert(loaded.length > 0);
  assert.deepEqual(
    loaded.filter((name) => /\/mode-|anchor|editor/.test(name)),
    [],
    "the game asked for the editor",
  );
  assert.deepEqual(e.errors, []);
  await e.context.close();
}
async function assertNoEditor(page) {
  assert.equal(await page.locator("#ed, #rd-tools, #rd-map").count(), 0);
  assert.equal(await page.evaluate(() => "__anchor" in window), false);
}

export async function anchorTest(browser, url) {
  await toolTests(browser, url);
  await penBendTests(browser, url);
  await multiSelectTests(browser, url);
  await keepTests(browser, url);
  await cutTests(browser, url);
  await shapeTests(browser, url);
  await guideTests(browser, url);
  await gameTest(browser, url);
  console.log("road anchor editor ok");
}

// Run on its own: node tools/anchor-ui.mjs http://localhost:4173/
if (process.argv[1]?.endsWith("anchor-ui.mjs")) {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
    args: ["--no-sandbox", "--enable-unsafe-swiftshader"],
  });
  try {
    await anchorTest(browser, process.argv[2] || "http://localhost:4173/");
  } finally {
    await browser.close();
  }
}
