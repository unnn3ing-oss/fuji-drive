import { chromium } from "playwright";
import assert from "node:assert/strict";
import { sweep } from "./tools/sweep.mjs";
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  args: [
    "--no-sandbox",
    "--enable-unsafe-swiftshader",
    "--enable-unsafe-webgpu",
  ],
});
// A phone held sideways, driven with several fingers at once.
async function touchTest() {
  const context = await browser.newContext({
    viewport: { width: 844, height: 390 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage(),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto((process.env.URL || "http://localhost:5173/") + "?gl&check");
  await page.locator("#start:enabled").waitFor({ timeout: 90000 });
  await page.locator("#m-spot").selectOption("0");
  await page.locator("#start").tap();
  await page.waitForSelector("#loading", { state: "detached", timeout: 90000 });
  assert.equal(await page.locator("#quality").inputValue(), "Economy");
  assert.equal(await page.locator("#fps").inputValue(), "30 FPS");
  assert.equal(await page.locator("#t-pedals").isVisible(), true);
  assert.equal(await page.locator("#rotate").isVisible(), false);

  const cdp = await context.newCDPSession(page);
  const fingers = new Map();
  const send = (type) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: [...fingers.values()],
    });
  async function down(id, selector, fx = 0.5, fy = 0.5) {
    const r = await page.locator(selector).boundingBox();
    fingers.set(id, { id, x: r.x + r.width * fx, y: r.y + r.height * fy });
    await send("touchStart");
  }
  async function lift() {
    fingers.clear();
    await send("touchEnd");
  }
  const button = (key) => `#touch [data-key="${key}"]:visible`;
  const tap = (key) => page.locator(button(key)).tap();
  const dash = (pattern) =>
    page.waitForFunction(
      (p) => new RegExp(p).test(document.querySelector("#dash").textContent),
      pattern,
      { timeout: 60000 },
    );
  const mode = (name) =>
    page.locator(`#touch[data-mode="${name}"]`).waitFor({ state: "attached" });
  const heading = () =>
    page.evaluate(() => {
      const { x, y, z, w } = window.__check.v.car.quaternion;
      return Math.atan2(2 * (x * z + w * y), 1 - 2 * (x * x + y * y));
    });

  await tap("p");
  await dash("^P");
  await tap("d");
  await dash("^D");
  const before = await heading();
  await down(1, "#t-steer", 0.95);
  await down(2, '[data-hold="throttle"]');
  await dash("[1-9]\\d+ km");
  // A third finger works the indicator while the other two are held.
  await down(3, '#touch [data-key="q"]');
  await page.locator('[data-key="q"].active').waitFor();
  assert.ok(Math.abs((await heading()) - before) > 0.05, "did not steer");
  await lift();
  assert.equal(await page.locator("#touch .down").count(), 0);
  await down(1, '[data-hold="brake"]');
  await dash("\\s0 km");
  await lift();
  // Opening a dialog lets go of whatever is held.
  await down(1, '[data-hold="throttle"]');
  await page.evaluate(() => document.querySelector("#help").click());
  assert.equal(await page.locator("#touch .down").count(), 0);
  await lift();
  await page.locator("#close").tap();
  // D creeps once the brake is let go: shift with the other thumb held down.
  await down(1, '[data-hold="brake"]');
  await dash("\\s0 km");
  await down(2, button("p"));
  await dash("^P");
  await lift();
  await tap("e");
  await mode("walk");
  const where = () =>
    page.evaluate(() => window.__check.camera.position.toArray());
  const start = await where();
  // Back, away from the car beside which the driver stands.
  await down(1, "#t-stick", 0.95, 0.5);
  await page.waitForFunction(
    ([x, , z]) => {
      const p = window.__check.camera.position;
      return Math.hypot(p.x - x, p.z - z) > 0.7;
    },
    start,
    { timeout: 60000 },
  );
  await lift();
  const turned = () => page.evaluate(() => window.__check.camera.quaternion.y);
  const facing = await turned();
  fingers.set(1, { id: 1, x: 560, y: 150 });
  await send("touchStart");
  fingers.set(1, { id: 1, x: 640, y: 150 });
  await send("touchMove");
  await lift();
  await page.waitForFunction(
    (y) => Math.abs(window.__check.camera.quaternion.y - y) > 0.05,
    facing,
  );
  await tap("c");
  await mode("photo");
  const file = page.waitForEvent("download", { timeout: 90000 });
  await tap("enter");
  assert.match((await file).suggestedFilename(), /\.png$/);
  await tap("c");
  await mode("walk");
  await tap("g");
  await page.locator('#t-walk [data-key="e"]:not(.off)').waitFor();
  await tap("e");
  await mode("drive");

  // The menu button shows the spots. A car under way waits while it is open.
  await tap("d");
  await down(1, '[data-hold="throttle"]');
  await dash("[1-9]\\d+ km");
  await lift();
  await page.locator("#t-menu").tap();
  // The speed only: the indicator arrows beside it blink.
  const speed = async () => {
    await page.waitForTimeout(500);
    return (await page.locator("#dash").textContent()).match(/\d+ km/)[0];
  };
  const held = await speed();
  await page.waitForTimeout(1500);
  assert.equal(await speed(), held);
  assert.notEqual(held, "0 km");
  // Choosing a spot closes the panel.
  await page.getByRole("button", { name: "河口湖大橋" }).tap();
  await page.waitForFunction(
    () => document.querySelector("h1").textContent === "河口湖大橋",
  );
  assert.equal(await page.locator("#spots").isVisible(), false);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("#rotate").waitFor({ state: "visible" });
  await page.setViewportSize({ width: 844, height: 390 });
  await page.locator("#rotate").waitFor({ state: "hidden" });
  assert.deepEqual(errors, []);
  await context.close();
  console.log("touch controls ok");
}
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  const errors = [];
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.error(e);
  });
  page.on("console", (m) => {
    if (m.type() === "error") console.log(m.text().slice(0, 300));
  });
  const query = process.argv[2] || "?gl";
  await page.goto(
    (process.env.URL || "http://localhost:5173/") + query + "&check",
  );
  // The benchmark skips the start menu.
  if (!query.includes("bench"))
    await page.locator("#start").click({ timeout: 90000 });
  await page.waitForSelector("#loading", { state: "detached", timeout: 90000 });
  const press = (k) => page.keyboard.press(k);
  if (query.includes("bench")) {
    await page.waitForSelector("pre button", { timeout: 150000 });
    console.log(await page.locator("pre").innerText());
  } else {
    // A desktop gets no touch controls.
    assert.equal(await page.locator("#touch, #rotate").count(), 0);
    await press("F3");
    await page.waitForFunction(() =>
      document.querySelector("pre").textContent.includes("FPS"),
    );
    console.log(await page.locator("pre").innerText());
    await press("F3");
    // Nothing stands on a road or a junction: poles, signals, signs, trees,
    // rails, walls, hills or tunnel linings.
    const blocking = await page.evaluate(sweep);
    assert.deepEqual(
      blocking.slice(0, 40),
      [],
      `${blocking.length} on the road`,
    );
    assert.match(await page.locator("header").innerText(), /v0\.3\.14/);
    await page.screenshot({ path: "/tmp/drive.png" });
    assert.equal(await page.locator("#car option").count(), 4);
    await page.locator("#level").fill("24");
    assert.equal(await page.locator("#percent").textContent(), "24%");
    assert.equal(
      await page.evaluate(() => localStorage.getItem("fuji-volume")),
      "24",
    );
    await page.locator("#sound").click();
    assert.equal(await page.locator("#sound").textContent(), "音效");
    await press("h");
    await press("j");
    await page.waitForFunction(() =>
      document.querySelector("#dash").textContent.includes("☀"),
    );
    assert.match(await page.locator("#dash").textContent(), /rpm/);
    await press("h");
    await press("j");
    await press("p");
    await press("e");
    await press("c");
    await press("l");
    await press("f");
    await page.waitForSelector("main.photo");
    await page.screenshot({ path: "/tmp/photo.png" });
    const file = page.waitForEvent("download", { timeout: 90000 });
    await press("Enter");
    assert.match((await file).suggestedFilename(), /\.png$/);
    await press("g");
    await press("c");
    await press("e");
    await press("Shift+d");
    await page.keyboard.down("w");
    await page.waitForFunction(() =>
      /[1-9]\d* km/.test(document.querySelector("#dash").textContent),
    );
    await page.keyboard.up("w");
    console.log(await page.locator("#dash").textContent());
    await page.getByRole("button", { name: "河口湖大橋" }).click();
    await page.waitForFunction(
      () => document.querySelector("h1").textContent === "河口湖大橋",
    );
    await press("v");
    await page.keyboard.down("w");
    await page.waitForFunction(() =>
      /[1-9]\d* km/.test(document.querySelector("#dash").textContent),
    );
    await page.keyboard.up("w");
    await page.screenshot({ path: "/tmp/bridge.png" });
    await page.selectOption("#car", "offroad");
    await page.waitForURL(/car=offroad/);
    await page.waitForSelector("#loading", {
      state: "detached",
      timeout: 90000,
    });
    // Changing car reloads straight back into the game, not to the menu.
    assert.equal(await page.locator("#car").inputValue(), "offroad");
    // A car chosen in the menu is used without another reload.
    await page.reload();
    await page.locator("#m-car").selectOption("tallwagon", { timeout: 90000 });
    await page.locator("#start").click({ timeout: 90000 });
    await page.waitForSelector("#loading", {
      state: "detached",
      timeout: 90000,
    });
    assert.equal(await page.locator("#car").inputValue(), "tallwagon");
    assert.match(page.url(), /car=tallwagon/);
    await touchTest();
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
