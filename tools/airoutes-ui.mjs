// The editor page's tabs and the AI route editor in the browser: a stretch
// chosen and redrawn with the mouse, undone, kept over a reload and a change of
// tab, refused when it cannot be driven, and driven by the game as a draft.
// `window.__airoutes` is read, and places the view.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

export async function airoutesTest(browser, url, shot) {
  const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      acceptDownloads: true,
    }),
    page = await context.newPage(),
    errors = [],
    asked = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => {
    asked.push(d.type());
    d.accept();
  });
  const ready = (hook) =>
    page.waitForFunction((h) => window[h], hook, { timeout: 120000 });
  // A tab goes to the plain address: wait for something the page shows.
  const tab = async (name, shown) => {
    await page.locator("#ed-tabs a", { hasText: name }).click();
    await page.locator(shown).first().waitFor({ timeout: 120000 });
    assert.equal(
      await page.locator('#ed-tabs a[aria-current="page"]').textContent(),
      name,
    );
    // The tabs stand above the editor, and the drawing fills what is left.
    const bar = await page.locator("#ed-tabs").boundingBox(),
      header = await page.locator("#ed header").boundingBox(),
      drawing = await page.locator("#ed canvas").boundingBox();
    assert(header.y >= bar.y + bar.height - 0.5, "the tabs cover the header");
    assert(drawing.y >= header.y + header.height - 0.5);
    assert(drawing.height > 500 && drawing.y + drawing.height <= 800.5);
  };
  const air = (f, ...args) =>
    page.evaluate(([f, args]) => window.__airoutes[f](...args), [f, args]);
  const routes = async () => (await air("data")).routes;
  const at = (p) => air("screen", p);

  // The old addresses lead to the same page, tab by tab.
  await page.goto(url + "?edit&check");
  await ready("__editor");
  await page.goto(url + "?editor=roads&check");
  await ready("__anchor");
  await page.goto(url + "?editor=ai&check");
  await ready("__airoutes");
  if (shot) await page.screenshot({ path: `${shot}/ai-tab.png` });
  assert.deepEqual(await air("problems"), []);
  assert.match(await page.locator("#ai-source").textContent(), /專案檔/);
  // The trial starts from no routes, whatever the project has saved.
  if ((await routes()).length)
    await page.locator("#ai-import").setInputFiles({
      name: "empty.json",
      mimeType: "application/json",
      buffer: Buffer.from('{"version":1,"routes":[]}'),
    });
  await page.waitForFunction(() => !window.__airoutes.data().routes.length);
  assert.equal(await page.locator("#ai-commit").count(), 0);

  // Running, pausing and single steps.
  await page.locator("#ai-step").click();
  assert(Math.abs((await air("clock")) - 0.1) < 1e-9);
  await page.locator("#ai-play").click();
  await page.waitForFunction(() => window.__airoutes.clock() > 0.5);
  await page.locator("#ai-play").click();
  const paused = await air("clock");
  await page.waitForTimeout(300);
  assert.equal(await air("clock"), paused);
  // A car says where it is.
  const [car] = (await air("cars"))
    .filter((c) => c.lane === "ramp21")
    .concat(await air("cars"));
  await air("view", car.p[0], car.p[1], 10);
  await page.mouse.click(...(await at(car.p)));
  assert.match(
    await page.locator("#ai-car").textContent(),
    /車道 \S+，里程 [\d.]+ 公尺，下一段 \S+，時速 \d+/,
  );
  await page.locator("#ai-reset").click();
  assert.equal(await air("clock"), 0);

  // A stretch of the ramp's lane by the museum: two clicks.
  const a = await air("lane", "ramp21", 80),
    b = await air("lane", "ramp21", 150);
  await air("view", (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 7);
  await page.locator("#ai-lane").selectOption("ramp21");
  await page.locator("#ai-stretch").click();
  await page.mouse.click(...(await at(a)));
  await page.mouse.click(...(await at(b)));
  let [route] = await routes();
  assert.equal(route.lane, "ramp21");
  assert.deepEqual(await air("problems"), []);
  // A middle anchor dragged half a metre aside.
  const inner = route.anchors.slice(1, -1);
  assert(inner.length, "nothing to drag");
  const grip = inner[inner.length >> 1];
  const [x, y] = await at(grip.p);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 4, y, { steps: 4 });
  await page.mouse.up();
  const dragged = await routes();
  assert.notDeepEqual(dragged[0].anchors, route.anchors);
  assert.deepEqual(await air("problems"), []);
  assert.equal((await air("applied")).length, 1);
  if (shot) await page.screenshot({ path: `${shot}/ai-editing.png` });
  // Undone and redone, from the button and the keys.
  await page.locator("#ai-undo").click();
  assert.deepEqual((await routes())[0].anchors, route.anchors);
  await page.locator("#ai-redo").click();
  assert.deepEqual(await routes(), dragged);
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+Shift+z");
  assert.deepEqual(await routes(), dragged);
  // The ends stay: dragging one is refused.
  const [ex, ey] = await at(dragged[0].from);
  await page.mouse.move(ex, ey);
  await page.mouse.down();
  await page.mouse.move(ex + 30, ey + 10, { steps: 4 });
  await page.mouse.up();
  assert.deepEqual(await routes(), dragged);
  assert.match(await page.locator("#ai-message").textContent(), /起訖點固定/);

  // Kept over a reload, and over a change of tabs, with nothing to ask.
  await page.reload();
  await ready("__airoutes");
  assert.deepEqual(await routes(), dragged);
  assert.match(await page.locator("#ai-source").textContent(), /草稿/);
  await tab("標線", "#ed-faults li");
  await tab("道路錨點", "#rd-under-note:not(:text('載入中'))");
  if (shot) await page.screenshot({ path: `${shot}/roads-tab.png` });
  await tab("AI 路線", "#ai-routes li");
  assert.match(await page.locator("#ai-routes").textContent(), /ramp21/);
  assert.deepEqual(asked, []);
  // The marking editor still asks before unsaved work is lost.
  await tab("標線", "#ed-faults li");
  await page.locator('[data-tool="line"]').click();
  const box = await page.locator("#ed-map").boundingBox();
  await page.mouse.click(box.x + 300, box.y + 300);
  await page.mouse.click(box.x + 360, box.y + 300);
  await page.keyboard.press("Enter");
  await tab("AI 路線", "#ai-routes li");
  assert.deepEqual(asked, ["beforeunload"]);
  await page.goto(url + "?editor=ai&check");
  await ready("__airoutes");
  assert.deepEqual(await routes(), dragged);

  // The export is the draft.
  const file = page.waitForEvent("download");
  await page.locator("#ai-export").click();
  const text = readFileSync(await (await file).path(), "utf8");
  assert.deepEqual(JSON.parse(text).routes, dragged);

  // Pulled far aside it is refused, said why, and can be restored.
  await page.locator("#ai-routes button", { hasText: "編輯" }).click();
  await air("view", grip.p[0], grip.p[1], 7);
  const now = dragged[0].anchors.find((n) => n.id === grip.id);
  const [u, v] = await at(now.p);
  await page.mouse.move(u, v);
  await page.mouse.down();
  await page.mouse.move(u + 70, v, { steps: 4 });
  await page.mouse.up();
  assert((await air("problems")).some((p) => p.kind === "reject"));
  assert.match(await page.locator("#ai-routes").textContent(), /未通過檢查/);
  await page.locator("#ai-routes button", { hasText: "還原此段" }).click();
  assert.deepEqual(await routes(), []);
  await page.locator("#ai-undo").click();
  await page.locator("#ai-undo").click();
  assert.deepEqual(await routes(), dragged);

  // A lane that has changed: said, not applied, and the data kept.
  const stale = JSON.parse(text);
  stale.routes[0].base[3][0] += 2;
  await page.locator("#ai-import").setInputFiles({
    name: "ai-routes.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(stale)),
  });
  await page.waitForFunction(() =>
    window.__airoutes.problems().some((p) => p.kind === "conflict"),
  );
  assert.equal((await air("applied")).length, 0);
  assert.deepEqual(await routes(), stale.routes);
  await page.locator("#ai-undo").click();
  assert.deepEqual(await routes(), dragged);

  // The first violation: with a sound route, none soon; the run goes on.
  await page.locator("#ai-first").click();
  await page.waitForFunction(() => window.__airoutes.clock() >= 20, null, {
    timeout: 120000,
  });
  await page.locator("#ai-reset").click();

  // The game drives the draft, and says so.
  assert.equal(
    await page.locator("#ai-drive").getAttribute("href"),
    "./?airoutes=draft",
  );
  await page.goto(url + "?gl&check&autostart&airoutes=draft");
  await page.waitForFunction(() => window.__check, null, { timeout: 180000 });
  const points = () =>
    page.evaluate(() =>
      window.__check.road.flow.lanes.ramp21.pts.map((p) => [p.x, p.z]),
    );
  assert.match(
    await page.locator("#ai-draft").textContent(),
    /草稿（僅此裝置）/,
  );
  const drafted = await points();
  await page.goto(url + "?gl&check&autostart");
  await page.waitForFunction(() => window.__check, null, { timeout: 180000 });
  assert.equal(await page.locator("#ai-draft").count(), 0);
  assert.notDeepEqual(await points(), drafted);
  assert.deepEqual(errors, []);
  await context.close();
  console.log("editor tabs and AI routes ok");
}

// Run on its own: node tools/airoutes-ui.mjs http://localhost:4173/ [shots]
if (process.argv[1]?.endsWith("airoutes-ui.mjs")) {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
    args: ["--no-sandbox", "--enable-unsafe-swiftshader"],
  });
  try {
    await airoutesTest(
      browser,
      process.argv[2] || "http://localhost:4173/",
      process.argv[3],
    );
  } finally {
    await browser.close();
  }
}
