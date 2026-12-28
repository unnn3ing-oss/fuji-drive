// The built-in markings in the editor: a point chosen with direct select, a run
// chosen with Shift, moved, taken out, undone, kept in the browser and drawn by
// the game from there.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

export async function paintEditsTest(browser, url, shot) {
  const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      acceptDownloads: true,
    }),
    page = await context.newPage(),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const open = async () => {
    await page.goto(url + "?edit&check");
    await page.waitForFunction(() => window.__editor, null, {
      timeout: 120000,
    });
    await page.locator("#ed-faults li").first().waitFor();
  };
  // The test's own edits, none to begin with, whatever the project's file has.
  const noEdits = () =>
    page.evaluate(() => {
      localStorage.clear();
      localStorage.setItem(
        "fuji-paint-edits-draft",
        '{"version":1,"edits":{}}',
      );
    });
  await page.goto(url + "?edit");
  await noEdits();
  const started = Date.now();
  await open();
  const loaded = Date.now() - started;
  const data = () => page.evaluate(() => window.__editor.data()),
    edits = () => page.evaluate(() => window.__editor.edits().edits),
    steps = () => page.evaluate(() => window.__editor.steps()),
    anchors = () => page.evaluate(() => window.__editor.pen().anchors.sort()),
    screen = (at) => page.evaluate((p) => window.__editor.screen(p), at),
    view = (at, scale) =>
      page.evaluate(
        ([x, z, s]) => window.__editor.view(x, z, s),
        [...at, scale],
      ),
    click = async (at) => page.mouse.click(...(await screen(at))),
    shiftClick = async (at) => {
      await page.keyboard.down("Shift");
      await click(at);
      await page.keyboard.up("Shift");
    };
  assert.deepEqual(await edits(), {});

  // The whole lake, and what a frame of it and of a place costs.
  const go = page.locator("#ed-go");
  await go.selectOption({ label: "環湖全覽" });
  await page.waitForTimeout(300);
  const far = await page.evaluate(() => window.__editor.timing());
  if (shot) await page.screenshot({ path: `${shot}/paint-whole-lake.png` });

  // A long edge line of the ring.
  const base = await page.evaluate(() =>
    window.__editor
      .base()
      .filter((l) => l.id.startsWith("ring/edge-left:"))
      .sort((a, b) => b.points.length - a.points.length)
      .map(({ id, points }) => ({ id, points }))
      .at(0),
  );
  const middle = base.points[Math.floor(base.points.length / 2)];
  await view(middle, 9);
  await page.waitForTimeout(300);
  const near = await page.evaluate(() => window.__editor.timing());
  console.log("marking editor", {
    loadMs: loaded,
    collectMs: Math.round(far.collected),
    frameWholeLakeMs: +far.frame.toFixed(1),
    frameCloseMs: +near.frame.toFixed(1),
  });

  // Direct select: a press on the line shows its points, and changes nothing.
  await page.keyboard.press("a");
  await click(middle);
  const line = async () =>
    (await data()).lines.filter((l) => l.base === base.id);
  const [was] = await line();
  assert.ok(was, "the built-in line was not taken up");
  assert.deepEqual(await edits(), {});
  assert.equal(await steps(), 0);
  const all = was.curve.anchors;
  let k = all.reduce(
    (best, a, i) =>
      Math.hypot(a.p[0] - middle[0], a.p[1] - middle[1]) <
      Math.hypot(all[best].p[0] - middle[0], all[best].p[1] - middle[1])
        ? i
        : best,
    0,
  );
  k = Math.max(1, Math.min(all.length - 5, k - 1));
  const [a, b] = [all[k], all[k + 3]],
    run = all
      .slice(k, k + 4)
      .map((x) => x.id)
      .sort();
  await view([(a.p[0] + b.p[0]) / 2, (a.p[1] + b.p[1]) / 2], 7);
  // One point.
  await click(a.p);
  assert.deepEqual(await anchors(), [a.id]);
  if (shot) await page.screenshot({ path: `${shot}/paint-anchors.png` });
  // Shift on another point of the line: the whole run between.
  await shiftClick(b.p);
  assert.deepEqual(await anchors(), run);
  if (shot) await page.screenshot({ path: `${shot}/paint-shift-run.png` });

  // Dragged, they go together, and the others stay.
  const at = async () =>
    new Map((await line())[0].curve.anchors.map((x) => [x.id, x.p]));
  const [x, y] = await screen(all[k + 1].p);
  await page.locator("#ed-snap").uncheck();
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 20, y + 14, { steps: 5 });
  await page.mouse.up();
  const now = await at();
  const by = (i) => [
    now.get(all[i].id)[0] - all[i].p[0],
    now.get(all[i].id)[1] - all[i].p[1],
  ];
  for (let i = k; i < k + 4; i++) {
    assert.ok(Math.hypot(...by(i)) > 2, `point ${i} did not move`);
    assert.ok(Math.abs(by(i)[0] - by(k)[0]) < 0.01);
  }
  assert.deepEqual(by(k - 1), [0, 0]);
  assert.deepEqual(by(k + 4), [0, 0]);
  assert.deepEqual(Object.keys(await edits()), [base.id]);
  assert.equal(await steps(), 1);
  await page.keyboard.press("Control+z");
  assert.deepEqual(await edits(), {});
  await page.keyboard.press("Control+y");
  assert.equal(Object.keys(await edits()).length, 1);
  await page.keyboard.press("Control+z");

  // Delete takes the run's paint away: two pieces of the line are left.
  await page.keyboard.press("Escape");
  await page.keyboard.press("a");
  await click(a.p);
  await shiftClick(b.p);
  assert.deepEqual(await anchors(), run);
  await page.keyboard.press("Delete");
  assert.equal((await line()).length, 2);
  assert.equal((await edits())[base.id].lines.length, 2);
  await page.locator("#ed-undo").click();
  assert.equal((await line()).length, 1);
  assert.deepEqual(await edits(), {});
  await page.locator("#ed-redo").click();
  assert.equal((await line()).length, 2);

  await page.locator("#ed-undo").click();
  await page.keyboard.press("Escape");

  // The pen and its kin: a point added, taken away, the line drawn on.
  const count = async () => (await line())[0].curve.anchors.length;
  // The place on the painted line nearest the middle of a segment.
  const onCurve = async (i) => {
    const p = [
      (all[i].p[0] + all[i + 1].p[0]) / 2,
      (all[i].p[1] + all[i + 1].p[1]) / 2,
    ];
    const points = (await line())[0].points;
    let best;
    for (let j = 1; j < points.length; j++) {
      const [a, b] = [points[j - 1], points[j]];
      const d = [b[0] - a[0], b[1] - a[1]];
      const t = Math.max(
        0,
        Math.min(
          1,
          ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) /
            (d[0] ** 2 + d[1] ** 2 || 1),
        ),
      );
      const q = [a[0] + d[0] * t, a[1] + d[1] * t];
      const far = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (!best || far < best.far) best = { q, far };
    }
    return best.q;
  };
  await page.keyboard.press("+");
  await click(await onCurve(k + 1));
  assert.equal(await count(), all.length + 1);
  await page.keyboard.press("Control+z");
  await page.keyboard.press("-");
  await click(all[k + 1].p);
  assert.equal(await count(), all.length - 1);
  await page.keyboard.press("Control+z");
  // A line that goes on into no other, so that its end is free.
  const free = await page.evaluate(() => {
    const all = window.__editor.base(),
      joined = new Set(all.flatMap((l) => (l.prev ? [l.id, l.prev] : [])));
    const l = all.find(
      (l) => l.id.startsWith("survey/line:") && !joined.has(l.id) && !l.spans,
    );
    return { id: l.id, points: l.points };
  });
  const drawnOn = async () =>
    (await data()).lines.find((l) => l.base === free.id).curve.anchors;
  const [last, before] = [free.points.at(-1), free.points.at(-2)];
  const d = Math.hypot(last[0] - before[0], last[1] - before[1]);
  const beyond = [
    last[0] + ((last[0] - before[0]) / d) * 6,
    last[1] + ((last[1] - before[1]) / d) * 6,
  ];
  await view(last, 12);
  await page.locator("#ed-snap").uncheck();
  // Chosen first: the pen draws past a line that is not.
  await page.keyboard.press("a");
  await click(last);
  const had = (await drawnOn()).length;
  await page.keyboard.press("p");
  await click(last);
  await click(beyond);
  await page.keyboard.press("Enter");
  assert.equal((await drawnOn()).length, had + 1, "the line was not drawn on");
  await page.keyboard.press("Control+z");
  assert.deepEqual(await edits(), {});

  // Deleted whole with the select tool.
  await view(middle, 9);
  await page.locator('[data-tool="select"]').click();
  await page.keyboard.press("Escape");
  await click(middle);
  await page.keyboard.press("Delete");
  assert.deepEqual((await edits())[base.id].lines, []);
  await page.keyboard.press("Control+z");
  assert.deepEqual(await edits(), {});

  // A run taken out again, to be kept.
  await view([(a.p[0] + b.p[0]) / 2, (a.p[1] + b.p[1]) / 2], 7);
  await page.keyboard.press("a");
  await page.keyboard.press("Escape");
  await page.keyboard.press("a");
  await click(a.p);
  await shiftClick(b.p);
  await page.keyboard.press("Delete");
  assert.equal((await line()).length, 2);

  // Kept in the browser, and there again; the data file has no draft of it.
  await page.locator("#ed-save").click();
  await page.locator("#ed-source", { hasText: "瀏覽器暫存" }).waitFor();
  const stored = () =>
    page.evaluate(() => [
      localStorage.getItem("fuji-paint-edits-draft") !== null,
      localStorage.getItem("fuji-paint-draft") !== null,
    ]);
  assert.deepEqual(await stored(), [true, false]);
  const kept = await edits();
  await open();
  assert.deepEqual(await edits(), kept);
  assert.equal((await line()).length, 2);

  // Out as a file, and back in.
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.locator("#ed-export-edits").click(),
  ]);
  const text = readFileSync(await download.path(), "utf8");
  assert.deepEqual(JSON.parse(text).edits, kept);

  // The game on this device draws with it and says so.
  const game = await context.newPage();
  game.on("pageerror", (e) => errors.push(e.message));
  game.on("console", (m) => {
    if (m.text().includes("標線修改未套用")) errors.push(m.text());
  });
  await game.goto(url + "?gl&check&autostart");
  await game.waitForSelector("#loading", { state: "detached", timeout: 90000 });
  await game.locator("#paint-draft", { hasText: "暫存標線" }).waitFor();
  await game.locator("#paint-draft button").click();
  await game.waitForSelector("#loading", { state: "detached", timeout: 90000 });
  assert.equal(await game.locator("#paint-draft").count(), 0);
  await game.close();

  await noEdits();
  await open();
  assert.deepEqual(await edits(), {});
  await page.locator("#ed-import").setInputFiles({
    name: "paint-edits.json",
    mimeType: "application/json",
    buffer: Buffer.from(text),
  });
  await page.locator("#ed-message", { hasText: "已匯入" }).waitFor();
  assert.deepEqual(await edits(), kept);

  // An edit of a line that has changed since: listed, not applied, and kept.
  const stale = JSON.parse(text);
  stale.edits[base.id].fp = "00000000";
  await page.evaluate(
    (t) => localStorage.setItem("fuji-paint-edits-draft", t),
    JSON.stringify(stale),
  );
  page.once("dialog", (d) => d.accept());
  await open();
  await page.locator("#ed-faults li", { hasText: "衝突" }).waitFor();
  assert.equal((await line()).length, 0);
  assert.deepEqual(await edits(), stale.edits);
  await view(middle, 9);
  await page.keyboard.press("a");
  await click(middle);
  assert.equal((await line()).length, 0, "a conflicted line was taken up");

  // The pen starts a new line on a built-in one, and beside it: the first
  // press does not choose it, the second does not reshape it.
  await noEdits();
  await open();
  const added = async () => (await data()).lines.filter((l) => l.added);
  await view(middle, 9);
  await page.locator("#ed-snap").uncheck();
  for (const off of [0, 0.4]) {
    // Afresh each time: a curve drawn here is there for the pen, as ever.
    await noEdits();
    await open();
    await view(middle, 9);
    await page.locator("#ed-snap").uncheck();
    await page.keyboard.press("p");
    await click([middle[0], middle[1] + off]);
    await click([middle[0] + 6, middle[1] + off]);
    await page.keyboard.press("Enter");
    assert.equal((await added()).length, 1, `no new line ${off} m off`);
    assert.equal((await added())[0].curve.anchors.length, 2);
    assert.deepEqual(await edits(), {});
  }

  // A line of the data file: chosen with direct select, it is still a straight
  // line to the other tools and in what is saved.
  await noEdits();
  await open();
  const file = async (id) => (await data()).lines.find((l) => l.id === id);
  const straight = (await data()).lines
    .filter((l) => !l.curve && !l.base && !l.added)
    .sort((a, b) => b.points.length - a.points.length)[0];
  const node = straight.points[Math.floor(straight.points.length / 2)];
  await view(node, 30);
  await page.keyboard.press("a");
  await click(node);
  await click(node);
  assert.equal((await anchors()).length, 1, "no point was chosen");
  await page.locator('[data-tool="select"]').click();
  assert.deepEqual(await file(straight.id), straight);
  await page.locator("#ed-save").click();
  // Whether or not a draft of the data file was called for, none differs.
  const north = await page.evaluate(() =>
    localStorage.getItem("fuji-paint-draft"),
  );
  if (north)
    assert.deepEqual(
      JSON.parse(north).lines.find((l) => l.id === straight.id),
      straight,
      "saved as something else",
    );
  // Its point moved with the anchors: a straight line still.
  await page.keyboard.press("a");
  await click(node);
  await page.keyboard.press("ArrowRight");
  await page.locator('[data-tool="select"]').click();
  const nudged = await file(straight.id);
  assert.ok(!nudged.curve && nudged.points.length === straight.points.length);
  assert.notDeepEqual(nudged.points, straight.points);

  // Shift across the pieces of a long line, and a joint dragged.
  await noEdits();
  await open();
  const pieces = await page.evaluate(() => {
    const all = window.__editor.base(),
      by = new Map(all.map((l) => [l.id, l]));
    const b = all.find(
      (l) =>
        l.id.startsWith("ring/edge-left:") &&
        by.get(l.prev)?.prev &&
        l.points.length > 3,
    );
    const m = by.get(b.prev),
      a = by.get(m.prev);
    return [a, m, b].map(({ id, points }) => ({ id, points }));
  });
  const [first, mid2, third] = pieces;
  const on = async (id) => (await data()).lines.find((l) => l.base === id);
  const choose = async (piece) => {
    const at = piece.points[Math.floor(piece.points.length / 2)];
    await view(at, 9);
    await click(at);
    const { anchors } = (await on(piece.id)).curve;
    return anchors[Math.floor(anchors.length / 2)];
  };
  await page.keyboard.press("a");
  const from = await choose(first);
  await view(from.p, 9);
  await click(from.p);
  assert.deepEqual(await anchors(), [from.id]);
  // The third piece is not taken up yet: Shift on its line brings it.
  const far3 = third.points[Math.floor(third.points.length / 2)];
  await view(far3, 9);
  await shiftClick(far3);
  const to = (await on(third.id)).curve.anchors;
  const target = to[Math.floor(to.length / 2)];
  await view(target.p, 9);
  if (!(await anchors()).includes(target.id)) await shiftClick(target.p);
  const whole = await anchors();
  for (const a of (await on(mid2.id)).curve.anchors)
    assert.ok(whole.includes(a.id), "the piece between is not in the run");
  assert.ok(whole.includes(from.id) && whole.includes(target.id));
  await page.keyboard.press("Escape");
  await page.keyboard.press("a");
  const joint = first.points.at(-1);
  await view(joint, 12);
  const [jx, jy] = await screen(joint);
  await page.mouse.move(jx, jy);
  await page.mouse.down();
  await page.mouse.move(jx + 24, jy + 18, { steps: 5 });
  await page.mouse.up();
  const end1 = (await on(first.id)).curve.anchors.at(-1).p,
    start2 = (await on(mid2.id)).curve.anchors[0].p;
  assert.ok(Math.hypot(end1[0] - joint[0], end1[1] - joint[1]) > 1);
  assert.deepEqual(end1, start2, "the joint came apart");
  assert.deepEqual(
    Object.keys(await edits()).sort(),
    [first.id, mid2.id].sort(),
  );

  // One anchor taken out at the joint, with the key and with the tool: the
  // pieces stay joined.
  const ends = async () => [
    (await on(first.id)).curve.anchors.at(-1),
    (await on(mid2.id)).curve.anchors[0],
  ];
  const total = async () =>
    (await on(first.id)).curve.anchors.length +
    (await on(mid2.id)).curve.anchors.length;
  for (const how of ["Delete", "-"]) {
    await page.keyboard.press("Escape");
    await page.keyboard.press("a");
    const [end] = await ends(),
      had = await total();
    await view(end.p, 12);
    if (how === "-") await page.keyboard.press("-");
    await click(end.p);
    if (how === "Delete") await page.keyboard.press("Delete");
    const [one, two] = await ends();
    assert.deepEqual(one.p, two.p, `${how}: a gap at the joint`);
    assert.equal(await total(), had - 1);
    await page.keyboard.press("Control+z");
    assert.deepEqual((await ends())[0].p, end.p);
  }

  // The built-in markings fail to load: their draft is not touched.
  const draft = JSON.stringify({
    version: 1,
    edits: { "ring/centre:0.0,0.0": { fp: "1", lines: [] } },
  });
  await page.evaluate(
    (t) => localStorage.setItem("fuji-paint-edits-draft", t),
    draft,
  );
  await page.addInitScript(() => (window.__failPaint = true));
  await open();
  await page.locator("#ed-save").click();
  assert.equal(
    await page.evaluate(() => localStorage.getItem("fuji-paint-edits-draft")),
    draft,
  );
  await page.evaluate(() => localStorage.clear());
  assert.deepEqual(errors, []);
  await context.close();
}
