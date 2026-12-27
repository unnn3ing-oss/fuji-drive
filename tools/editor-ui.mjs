// The road marking editor in the browser: it opens, places, warns, undoes,
// keeps a draft the game then draws with, and the game alone never loads it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/** Shift while choosing: many things, moved, changed and deleted as one. Leaves
 * the drawing as it was. */
async function multiSelect(page, screen) {
  const data = () => page.evaluate(() => window.__editor.data()),
    chosen = () => page.evaluate(() => window.__editor.chosen());
  const before = await data(),
    steps = () => page.evaluate(() => window.__editor.steps());
  const first = await steps();
  const spot = [
    [1664, 566],
    [1670, 566],
    [1676, 566],
  ];
  await page.locator("#ed-template").selectOption("bar");
  const ids = [];
  for (const at of spot) {
    await page.locator('[data-tool="place"]').click();
    await page.mouse.click(...(await screen(at)));
    ids.push((await chosen())[0]);
  }
  await page.keyboard.press("Escape");
  const sorted = async () => (await chosen()).slice().sort(),
    three = [...ids].sort();
  const shift = async (act) => {
    await page.keyboard.down("Shift");
    await act();
    await page.keyboard.up("Shift");
  };
  const click = async (at) => page.mouse.click(...(await screen(at)));
  const drag = async (from, to) => {
    await page.mouse.move(...(await screen(from)));
    await page.mouse.down();
    await page.mouse.move(...(await screen(to)), { steps: 5 });
    await page.mouse.up();
  };
  const count = page.locator("#ed-props p").first();

  // Shift+click adds and takes away, on a corner of the only one chosen too.
  await click(spot[0]);
  await shift(() => click(spot[1]));
  assert.deepEqual(await sorted(), [ids[0], ids[1]].sort());
  assert.equal(await count.textContent(), "已選 2 個物件");
  await shift(() => click(spot[1]));
  assert.deepEqual(await chosen(), [ids[0]]);
  await shift(() => click([spot[0][0] + 0.2, spot[0][1] + 1.4]));
  assert.deepEqual(await chosen(), []);
  // Shift+drag on nothing adds what lies wholly in the box, and does not pan.
  await click(spot[0]);
  const still = await screen(spot[0]);
  await shift(() => drag([1667, 562], [1679, 570]));
  assert.deepEqual(await sorted(), three);
  assert.deepEqual(await screen(spot[0]), still);
  assert.equal(await count.textContent(), "已選 3 個物件");

  // One drag moves them all, and one undo puts them all back.
  const places = async () =>
    (await data()).shapes
      .filter((s) => ids.includes(s.id))
      .map((s) => s.outline[0]);
  const was = await places();
  let steps0 = await steps();
  await drag(spot[1], [spot[1][0] + 2, spot[1][1] + 3]);
  const now = await places();
  for (const [i, p] of now.entries()) {
    assert(Math.abs(p[0] - was[i][0] - 2) < 0.2, `${p} from ${was[i]}`);
    assert(Math.abs(p[1] - was[i][1] - 3) < 0.2);
  }
  assert.equal(await steps(), steps0 + 1);
  await page.keyboard.press("Control+z");
  assert.deepEqual(await places(), was);
  // A shared setting goes to all of them, in one step.
  const color = page.locator("#ed-props label", { hasText: "顏色" });
  await color.locator("select").selectOption("worn");
  assert.deepEqual(
    (await data()).shapes.filter((s) => ids.includes(s.id)).map((s) => s.color),
    ["worn", "worn", "worn"],
  );
  assert.equal(await steps(), steps0 + 1);
  await page.keyboard.press("Control+z");
  // Deleted together, back together.
  steps0 = await steps();
  await page.keyboard.press("Delete");
  assert.equal((await places()).length, 0);
  assert.equal(await steps(), steps0 + 1);
  await page.keyboard.press("Control+z");
  assert.equal((await places()).length, 3);

  // Where the chosen differ, a field shows nothing; only shared fields show,
  // and none of them speaks for one thing alone.
  await page.keyboard.press("Escape");
  await page.locator('[data-tool="line"]').click();
  const lines = [];
  for (const [z, kind] of [
    [572, "white"],
    [578, "orange"],
  ]) {
    await page.locator("#ed-line").selectOption(kind);
    await page.locator('[data-tool="line"]').click();
    await click([1664, z]);
    await click([1674, z]);
    await page.keyboard.press("Enter");
    lines.push((await chosen())[0]);
  }
  await page.locator('[data-tool="select"]').click();
  const width = () =>
    page.locator("#ed-props label", { hasText: "線寬" }).locator("input");
  await click([1669, 578]);
  await width().fill("0.3");
  await width().press("Tab");
  await shift(() => click([1669, 572]));
  assert.equal(await width().inputValue(), "", "two widths");
  assert.equal(await color.locator("select").inputValue(), "", "two colours");
  const two = async () =>
    (await data()).lines.filter((l) => lines.includes(l.id));
  await width().fill("0.2");
  await width().press("Tab");
  assert.deepEqual(
    (await two()).map((l) => l.width),
    [0.2, 0.2],
  );
  assert.deepEqual(
    (await two()).map((l) => l.color),
    ["white", "orange"],
  );
  // A bar with the lines: only what all of them have.
  await shift(() => click(spot[0]));
  assert.equal(await width().count(), 0);
  assert.equal(await color.count(), 1);

  // Back to where it began.
  await page.keyboard.press("Escape");
  while ((await steps()) > first) await page.keyboard.press("Control+z");
  assert.deepEqual(await data(), before);
}

export async function editorTest(browser, url, shot) {
  const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      acceptDownloads: true,
    }),
    page = await context.newPage(),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(url + "?edit&check");
  await page.waitForFunction(() => window.__editor, null, { timeout: 90000 });
  const count = () =>
    page.evaluate(() => {
      const d = window.__editor.data();
      return d.lines.length + d.shapes.length + d.texts.length;
    });
  const screen = (at) => page.evaluate((p) => window.__editor.screen(p), at);
  const faults = (n) =>
    page.waitForFunction((n) => window.__editor.faults().length === n, n, {
      timeout: 30000,
    });
  await page.locator("#ed-faults li", { hasText: "沒有發現問題" }).waitFor();
  const start = await count();
  // The file is the game's; there is nothing to discard, and the built site
  // cannot write files.
  assert.match(await page.locator("#ed-source").textContent(), /專案檔/);
  assert.equal(await page.locator("#ed-write").count(), 0);
  assert.match(await page.locator("#ed aside").textContent(), /AI 車道/);

  // A bar may be laid on an orange line: the orange stays on top, no warning.
  // The point of an orange line nearest the middle of the first view.
  const orange = await page.evaluate(() => {
    const d = ([x, z]) => Math.hypot(x - 1625, z - 535);
    return window.__editor
      .data()
      .lines.filter((l) => l.color === "orange")
      .flatMap((l) => l.points.slice(10, -10))
      .reduce((a, b) => (d(b) < d(a) ? b : a));
  });
  await page.locator("#ed-template").selectOption("bar");
  await page.mouse.click(...(await screen(orange)));
  assert.equal(await count(), start + 1);
  // The warnings are worked out a moment after the change.
  await page.waitForTimeout(600);
  await faults(0);
  if (shot) await page.screenshot({ path: `${shot}/editor-orange-on-top.png` });
  // Drag it away with the mouse.
  const [x, y] = await screen(orange);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 40, y - 40, { steps: 5 });
  await page.mouse.up();
  await page.locator("#ed-undo").click();
  await page.locator("#ed-undo").click();
  assert.equal(await count(), start);
  await page.locator("#ed-redo").click();
  assert.equal(await count(), start + 1);
  await page.keyboard.press("Control+z");
  assert.equal(await count(), start);

  await multiSelect(page, screen);
  assert.equal(await count(), start);

  // A new line, its point dragged, a point added and taken away, then it all.
  await page.locator('[data-tool="line"]').click();
  for (const at of [
    [1660, 560],
    [1668, 560],
  ])
    await page.mouse.click(...(await screen(at)));
  await page.keyboard.press("Enter");
  assert.equal(await count(), start + 1);
  const last = () =>
    page.evaluate(() => window.__editor.data().lines.at(-1).points);
  await page.locator('[data-tool="select"]').click();
  await page.mouse.dblclick(...(await screen([1664, 560])));
  assert.equal((await last()).length, 3);
  await page.keyboard.press("Delete");
  assert.equal((await last()).length, 2);
  await page.mouse.move(...(await screen([1668, 560])));
  await page.mouse.down();
  await page.mouse.move(...(await screen([1668, 565])), { steps: 4 });
  await page.mouse.up();
  assert.ok(Math.abs((await last())[1][1] - 565) < 0.3);

  // Pressing beside a node and moving a pixel leaves it where it is; a drag
  // carries it by as much as the mouse went.
  const [nx, ny] = await screen([1668, 565]);
  await page.mouse.move(nx + 5, ny);
  await page.mouse.down();
  await page.mouse.move(nx + 6, ny);
  await page.mouse.up();
  assert.deepEqual((await last())[1], [1668, 565], "a tremor moved the node");
  await page.mouse.move(nx + 5, ny);
  await page.mouse.down();
  await page.mouse.move(nx + 5, ny + 35, { steps: 5 });
  await page.mouse.up();
  const dragged = (await last())[1];
  assert.ok(
    Math.abs(dragged[0] - 1668) < 0.05 && Math.abs(dragged[1] - 570) < 0.2,
    `the node jumped to ${dragged}`,
  );

  // A width typed and left for another line goes to the line it was typed for.
  const other = [
    [1660, 575],
    [1668, 575],
  ];
  await page.locator('[data-tool="line"]').click();
  for (const at of other) await page.mouse.click(...(await screen(at)));
  await page.keyboard.press("Enter");
  await page.locator('[data-tool="select"]').click();
  const widths = () =>
    page.evaluate(() =>
      window.__editor
        .data()
        .lines.slice(-2)
        .map((l) => l.width),
    );
  await page.mouse.click(...(await screen([1664, 575])));
  await page.getByLabel("線寬（公尺）").fill("0.4");
  await page.mouse.click(...(await screen([1662, 562.5])));
  assert.deepEqual(await widths(), [0.15, 0.4]);
  assert.equal(await page.getByLabel("線寬（公尺）").inputValue(), "0.15");

  // Out and back, then the far node deleted: the line stays.
  await page.locator('[data-tool="line"]').click();
  for (const at of [
    [1660, 582],
    [1668, 582],
    [1660, 582],
  ])
    await page.mouse.click(...(await screen(at)));
  await page.keyboard.press("Enter");
  await page.locator('[data-tool="select"]').click();
  await page.mouse.click(...(await screen([1668, 582])));
  await page.keyboard.press("Delete");
  assert.equal((await last()).length, 3);
  await page.locator("#ed-undo").click();

  // A picture underneath, aligned by two pairs of points.
  await page.locator("#ed-image").setInputFiles("docs/photo.png");
  await page.locator("#ed-align:enabled").click();
  for (const at of [
    [1600, 520],
    [1600, 520],
    [1650, 550],
    [1650, 550],
  ])
    await page.mouse.click(...(await screen(at)));
  await page.locator("#ed-message", { hasText: "已對齊" }).waitFor();
  await page.locator("#ed-unload").click();

  // Export gives the file's form; import takes it back.
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.locator("#ed-export").click(),
  ]);
  const text = readFileSync(await download.path(), "utf8");
  assert.equal(JSON.parse(text).lines.length > 20, true);
  await page.locator("#ed-import").setInputFiles({
    name: "bad.json",
    mimeType: "application/json",
    buffer: Buffer.from('{"version":1}'),
  });
  await page.locator("#ed-message", { hasText: "匯入失敗" }).waitFor();

  // The draft: the game on this device draws with it and says so.
  await page.locator("#ed-save").click();
  await page.locator("#ed-source", { hasText: "瀏覽器暫存" }).waitFor();
  if (shot) await page.screenshot({ path: `${shot}/editor.png` });
  const game = await context.newPage();
  game.on("pageerror", (e) => errors.push(e.message));
  await game.goto(url + "?gl&check&autostart");
  await game.waitForSelector("#loading", { state: "detached", timeout: 90000 });
  await game.locator("#paint-draft", { hasText: "暫存標線" }).waitFor();
  if (shot) await game.screenshot({ path: `${shot}/game-draft.png` });
  await game.locator("#paint-draft button").click();
  await game.waitForSelector("#loading", { state: "detached", timeout: 90000 });
  assert.equal(await game.locator("#paint-draft").count(), 0);
  // The game alone never asks for the editor.
  const loaded = await game.evaluate(() =>
    performance.getEntriesByType("resource").map((e) => e.name),
  );
  assert.ok(loaded.length > 0);
  assert.deepEqual(
    loaded.filter((name) => /editor|paintfaults/.test(name)),
    [],
  );
  // A stored draft that cannot be used: the game says so and runs on the file.
  await game.evaluate(() =>
    localStorage.setItem("fuji-paint-draft", '{"version":1}'),
  );
  await game.reload();
  await game.waitForSelector("#loading", { state: "detached", timeout: 90000 });
  await game.locator("#paint-draft", { hasText: "無法使用" }).waitFor();
  await game.locator("#paint-draft button").click();
  await game.waitForSelector("#loading", { state: "detached", timeout: 90000 });
  assert.equal(await game.locator("#paint-draft").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
  await curveTests(browser, url, shot);
  console.log("road marking editor ok");
}

/** Curves with the anchor tools, anywhere on the map, and copies of things. */
export async function curveTests(browser, url, shot) {
  const context = await browser.newContext({
      viewport: { width: 1400, height: 850 },
    }),
    page = await context.newPage(),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(url + "?edit&check");
  await page.waitForFunction(() => window.__editor, null, { timeout: 90000 });
  const data = () => page.evaluate(() => window.__editor.data()),
    mine = async () => (await data()).lines.filter((l) => l.added),
    chosen = () => page.evaluate(() => window.__editor.chosen()),
    screen = (p) => page.evaluate((p) => window.__editor.screen(p), p);
  const click = async (p) => page.mouse.click(...(await screen(p)));
  const drag = async (from, to) => {
    await page.mouse.move(...(await screen(from)));
    await page.mouse.down();
    await page.mouse.move(...(await screen(to)), { steps: 6 });
    await page.mouse.up();
  };
  // Far from the north junction, on the lakeside road.
  const [X, Z] = [-384, -321];
  await page.evaluate(([x, z]) => window.__editor.view(x, z, 10), [X, Z]);
  await page.keyboard.press("p");
  await page.locator("#ed-snap").uncheck();
  await click([X, Z]);
  await drag([X + 15, Z + 6], [X + 22, Z + 6]);
  await click([X + 30, Z]);
  await page.keyboard.press("Enter");
  let [line] = await mine();
  assert.equal(line.curve.anchors.length, 3);
  assert.equal(line.curve.anchors[1].mode, "symmetric");
  assert(line.points.length > 10, "sampled along the curve");
  assert(Math.abs(line.points[0][0] - X) < 0.2);

  // Drag an anchor; undo and redo are the editor's.
  await page.keyboard.press("a");
  await drag([X + 30, Z], [X + 30, Z - 8]);
  [line] = await mine();
  assert(Math.abs(line.curve.anchors[2].p[1] - (Z - 8)) < 0.2);
  await page.keyboard.press("Control+z");
  [line] = await mine();
  assert(Math.abs(line.curve.anchors[2].p[1] - Z) < 0.2, "undone");
  await page.keyboard.press("Control+Shift+z");
  [line] = await mine();
  assert(Math.abs(line.curve.anchors[2].p[1] - (Z - 8)) < 0.2, "redone");

  // Shift chooses several points, with the pen too.
  const anchors = () => page.evaluate(() => window.__editor.pen().anchors);
  await click([X, Z]);
  await page.keyboard.down("Shift");
  await click([X + 30, Z - 8]);
  await page.keyboard.up("Shift");
  assert.equal((await anchors()).length, 2);
  await page.keyboard.press("p");
  await page.keyboard.down("Shift");
  await click([X + 15, Z + 6]);
  await page.keyboard.up("Shift");
  assert.equal((await anchors()).length, 3, "Shift in the pen adds");

  // Copy, and paste where the pointer is; duplicate beside it.
  await page.keyboard.press("Control+c");
  await page.mouse.move(...(await screen([X + 10, Z + 30])));
  await page.keyboard.press("Control+v");
  assert.equal((await mine()).length, 2);
  const [first, second] = await mine();
  assert.notEqual(first.id, second.id);
  assert.notEqual(first.curve.anchors[0].id, second.curve.anchors[0].id);
  const middle = (l) =>
    (Math.min(...l.points.map((p) => p[0])) +
      Math.max(...l.points.map((p) => p[0]))) /
    2;
  assert(Math.abs(middle(second) - (X + 10)) < 0.3, "pasted at the pointer");
  await page.keyboard.press("Control+d");
  assert.equal((await mine()).length, 3);
  assert.equal((await chosen()).length, 1, "the copy is what is chosen");
  await page.keyboard.press("Delete");
  assert.equal((await mine()).length, 2);
  if (shot) await page.screenshot({ path: `${shot}/editor-curves.png` });

  // Found by review. A chosen curve is dragged and deleted whole.
  await page.keyboard.press("Escape");
  await page.locator('[data-tool="select"]').click();
  let lines = await mine();
  const on = lines[0].points[0];
  await click(on);
  assert.deepEqual(await chosen(), [lines[0].id]);
  await drag(on, [on[0] - 6, on[1]]);
  assert(Math.abs((await mine())[0].points[0][0] - (on[0] - 6)) < 0.3);
  await page.keyboard.press("Delete");
  assert.equal((await mine()).length, 1);
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  assert.equal((await mine()).length, 2);
  // Points chosen with the anchors are let go with the other tools.
  await page.keyboard.press("a");
  await click((await mine())[0].curve.anchors[0].p);
  await page.locator('[data-tool="select"]').click();
  await click((await mine())[1].points[0]);
  await page.keyboard.press("a");
  assert.equal((await anchors()).length, 0);
  await page.keyboard.press("Delete");
  assert.equal((await mine())[0].curve.anchors.length, 3);
  // Undone while drawing, the pen goes on with the end's own handle.
  const [U, V] = [X - 20, Z - 28];
  await page.keyboard.press("p");
  await drag([U, V], [U, V + 6]);
  await drag([U + 12, V], [U + 12, V - 6]);
  await drag([U + 24, V], [U + 32, V]);
  await page.keyboard.press("Control+z");
  await click([U + 24, V + 10]);
  await page.keyboard.press("Enter");
  const bent = (await mine()).at(-1).curve.anchors;
  assert.equal(bent.length, 3);
  assert(Math.abs(bent[1].out[1] + 6) < 0.3 && Math.abs(bent[1].out[0]) < 0.3,
    JSON.stringify(bent[1]));
  // The scissors cut where they are put.
  const before = (await mine()).length;
  await page.keyboard.press("c");
  await click(bent[1].p);
  assert.equal((await mine()).length, before + 1, "cut at once");
  await page.keyboard.press("Control+z");
  assert.equal((await mine()).length, before);
  // A held arrow is one step; Escape leaves the anchor tools.
  await page.keyboard.press("a");
  await click([U, V]);
  const steps = () => page.evaluate(() => window.__editor.steps());
  const n = await steps();
  for (let i = 0; i < 4; i++) await page.keyboard.down("ArrowRight");
  await page.keyboard.up("ArrowRight");
  assert.equal(await steps(), n + 1);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  assert.equal(
    await page.locator('[data-tool="select"]').getAttribute("class"),
    "on",
  );
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");

  // Saved in the browser, the game opens with them.
  await page.locator("#ed-save").click();
  const stored = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("fuji-paint-draft")),
  );
  assert(stored.lines.filter((l) => l.curve).length >= 2);
  const game = await context.newPage();
  game.on("pageerror", (e) => errors.push(e.message));
  await game.goto(url + "?autostart");
  await game.waitForSelector("#loading", { state: "detached", timeout: 90000 });
  await game.locator("#paint-draft").waitFor();
  assert.equal(await game.locator("#paint-draft", { hasText: "無法使用" }).count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
}
