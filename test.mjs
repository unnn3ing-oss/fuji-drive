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
  await page.waitForSelector("#loading", { state: "detached", timeout: 90000 });
  const press = (k) => page.keyboard.press(k);
  if (query.includes("bench")) {
    await page.waitForSelector("pre button", { timeout: 150000 });
    console.log(await page.locator("pre").innerText());
  } else {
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
    assert.match(await page.locator("header").innerText(), /v0\.3\.11/);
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
    assert.equal(await page.locator("#car").inputValue(), "offroad");
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
