// The road marking editor in the browser: it opens, places, warns, undoes,
// keeps a draft the game then draws with, and the game alone never loads it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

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

  // A bar laid on an orange line is shown as a fault, and undone.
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
  await faults(1);
  await page.locator("#ed-faults li", { hasText: "壓在橘線上" }).waitFor();
  if (shot) await page.screenshot({ path: `${shot}/editor-fault.png` });
  // Drag it away with the mouse.
  const [x, y] = await screen(orange);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 40, y - 40, { steps: 5 });
  await page.mouse.up();
  await faults(0);
  await page.locator("#ed-undo").click();
  await faults(1);
  await page.locator("#ed-undo").click();
  await faults(0);
  assert.equal(await count(), start);
  await page.locator("#ed-redo").click();
  assert.equal(await count(), start + 1);
  await page.keyboard.press("Control+z");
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
  console.log("road marking editor ok");
}
