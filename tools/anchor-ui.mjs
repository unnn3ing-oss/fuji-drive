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
    key: (k) => page.keyboard.press(k),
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
        document
          .querySelector("#rd-map")
          .dispatchEvent(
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
  await e.key("Delete");
  assert.equal((await e.doc()).paths.length, 0);
  await e.key(`${MOD}+z`);
  assert.equal((await e.doc()).paths.length, 1);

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
