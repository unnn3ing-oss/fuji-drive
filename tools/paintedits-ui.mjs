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
  const end = all.at(-1).p,
    before = all.at(-2).p,
    beyond = [2 * end[0] - before[0], 2 * end[1] - before[1]];
  await view(end, 7);
  await page.keyboard.press("p");
  await click(end);
  await click(beyond);
  await page.keyboard.press("Enter");
  assert.equal(await count(), all.length + 1, "the line was not drawn on");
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
  await page.evaluate(() => localStorage.clear());
  assert.deepEqual(errors, []);
  await context.close();
}
