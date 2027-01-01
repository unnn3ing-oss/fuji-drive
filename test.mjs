import { chromium } from "playwright";
import assert from "node:assert/strict";
import { sweep } from "./tools/sweep.mjs";
import { editorTest } from "./tools/editor-ui.mjs";
import { paintEditsTest } from "./tools/paintedits-ui.mjs";
import { anchorTest } from "./tools/anchor-ui.mjs";
import { commitTest } from "./tools/commit-ui.mjs";
import { airoutesTest } from "./tools/airoutes-ui.mjs";
import { beamOnWall, lampsInLoop, signsInBeam } from "./tools/night.mjs";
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
  // Back on the road: steering earlier left the car stopped off it.
  await page.evaluate(() => window.__check.v.reset(900));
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
// What the small map must keep clear of: the named elements and, from the
// driver's seat, the mirrors where the camera draws them.
const layout = (selectors) => {
  const { v, camera, T } = window.__check;
  const boxes = {};
  for (const s of selectors)
    document.querySelectorAll(s).forEach((e, i) => {
      const r = e.getBoundingClientRect();
      if (r.width && r.height)
        boxes[`${s} ${i}`] = [r.left, r.top, r.right, r.bottom];
    });
  const p = new T.Vector3();
  if (v.cabin.visible)
    for (const { mount, s } of v.rearViews) {
      let [a, b, c, d] = [Infinity, Infinity, -Infinity, -Infinity];
      mount.updateWorldMatrix(true, true);
      mount.traverse((mesh) => {
        const at = mesh.geometry?.attributes.position;
        for (let i = 0; i < (at?.count ?? 0); i++) {
          p.fromBufferAttribute(at, i)
            .applyMatrix4(mesh.matrixWorld)
            .project(camera);
          const x = ((p.x + 1) / 2) * innerWidth,
            y = ((1 - p.y) / 2) * innerHeight;
          [a, b] = [Math.min(a, x), Math.min(b, y)];
          [c, d] = [Math.max(c, x), Math.max(d, y)];
        }
      });
      boxes[["mirror left", "mirror", "mirror right"][s + 1]] = [a, b, c, d];
    }
  return boxes;
};
const overlapping = (box, boxes) =>
  Object.entries(boxes)
    .filter(
      ([, b]) =>
        box[0] < b[2] && b[0] < box[2] && box[1] < b[3] && b[1] < box[3],
    )
    .map(([name]) => name);
const mapBox = async (page, selector = "#minimap canvas") => {
  const r = await page.locator(selector).boundingBox();
  return [r.x, r.y, r.x + r.width, r.y + r.height];
};
// Two frames of the game, however slow they are here.
const frames = (page) =>
  page.evaluate(async () => {
    for (let k = 0; k < 3; k++)
      await new Promise((resolve) => requestAnimationFrame(resolve));
  });
const mapState = (page) => page.evaluate(() => window.__check.minimap.state());
/** The canvas's middle pixel, where the player is in the near view. */
const middle = (page) =>
  page.evaluate(() => {
    const c = document.querySelector("#minimap canvas");
    return [
      ...c.getContext("2d").getImageData(c.width / 2, c.height / 2, 1, 1).data,
    ];
  });
const URL_ = process.env.URL || "http://localhost:5173/";

async function mapDesktopTest() {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage(),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(URL_ + "?gl&check");
  // Not on the start screen.
  await page.locator("#start:enabled").waitFor({ timeout: 90000 });
  assert.equal(await page.locator("#minimap").count(), 0);
  await page.locator("#m-spot").selectOption("0");
  await page.locator("#start").click();
  await page.waitForSelector("#loading", { state: "detached", timeout: 90000 });
  await page.locator("#minimap canvas").waitFor();
  const clear = [
    "header",
    "#settings",
    "#place",
    "#spots button",
    "#dash",
    "#hint",
    "footer",
  ];
  for (const [width, height] of [
    [1440, 900],
    [1920, 800],
    [1280, 600],
    [960, 540],
    [800, 600],
    [1280, 400],
    [800, 450],
    [390, 700],
  ]) {
    await page.setViewportSize({ width, height });
    // The seat view has the mirrors, the outside view the speed readout.
    for (const view of ["seat", "outside"]) {
      await frames(page);
      await page.waitForTimeout(500);
      const box = await mapBox(page),
        at = `${width}x${height} ${view}`;
      const boxes = await page.evaluate(layout, clear);
      assert.equal("mirror left" in boxes, view === "seat");
      assert.deepEqual(overlapping(box, boxes), [], at);
      if (view === "outside")
        for (const [name, b] of Object.entries(boxes))
          if (name.startsWith("#spots"))
            assert.deepEqual(
              overlapping(b, { dash: boxes["#dash 0"] }),
              [],
              at,
            );
      // Lower left, and about 200 px where the window is tall enough.
      assert.ok(box[0] < width * 0.05 && box[3] > height * 0.8, at);
      const size = box[2] - box[0];
      assert.ok(size >= 80 && size <= 200.5, `${at}: ${size} px`);
      if (height >= 800 && width > 900) assert.ok(size > 199, at);
      assert.ok(boxes["#place 0"][0] >= box[2], at + ": place not moved");
      // Nor does the moved name, or a spot, run into anything.
      const { "#place 0": block, ...rest } = boxes;
      const pieces = await page.evaluate(layout, [
        "#place label",
        "#place h1",
        "#spots button",
      ]);
      const others = Object.fromEntries(
        Object.entries(rest).filter(([name]) => !name.startsWith("#spots")),
      );
      for (const [name, b] of Object.entries(pieces))
        if (!name.startsWith("mirror"))
          assert.deepEqual(overlapping(b, others), [], `${at}: ${name}`);
      await page.keyboard.press("v");
    }
  }
  await page.setViewportSize({ width: 960, height: 540 });
  // The player's arrow is in the middle, and it redraws at about 10 Hz.
  assert.equal((await mapState(page)).mode, "near");
  const [red, green, blue] = await middle(page);
  assert.ok(red > 180 && red > green + 50 && green > blue, "no player arrow");
  const before = (await mapState(page)).draws;
  await page.waitForTimeout(2000);
  const drawn = (await mapState(page)).draws - before;
  assert.ok(drawn > 0 && drawn <= 22, `${drawn} draws in two seconds`);
  // M: near, whole lake, hidden, and it is remembered.
  const stored = () => page.evaluate(() => localStorage.getItem("fuji-map"));
  const picture = () =>
    page.evaluate(() => document.querySelector("#minimap canvas").toDataURL());
  const near = await picture();
  await page.keyboard.press("m");
  await frames(page);
  assert.equal((await mapState(page)).mode, "whole");
  assert.equal(await stored(), "whole");
  await page.waitForTimeout(300);
  assert.notEqual(await picture(), near);
  await page.keyboard.press("m");
  await frames(page);
  assert.equal(await stored(), "hidden");
  assert.equal(await page.locator("#minimap canvas").isVisible(), false);
  assert.equal(await page.locator("#minimap button").isVisible(), false);
  // With the map away, the place name goes back to the edge.
  assert.ok((await page.locator("#place").boundingBox()).x < 40);
  await page.reload();
  await page.locator("#start").click({ timeout: 90000 });
  await page.waitForSelector("#loading", { state: "detached", timeout: 90000 });
  assert.equal((await mapState(page)).mode, "hidden");
  await page.keyboard.press("m");
  await page.locator("#minimap canvas").waitFor();
  assert.equal(await stored(), "near");
  // A dialog over the game takes the key.
  await page.locator("#help").click();
  assert.match(await page.locator("article").innerText(), /M 小地圖/);
  await page.keyboard.press("m");
  assert.equal(await stored(), "near");
  await page.locator("#close").click();
  // On foot the map follows the walker.
  await page.keyboard.press("p");
  await page.keyboard.press("e");
  await page.waitForFunction(() =>
    document.querySelector("#dash").textContent.includes("步行"),
  );
  const start = (await mapState(page)).followed;
  await page.keyboard.down("s");
  await page.waitForFunction(
    ([x, z]) => {
      const [u, v] = window.__check.minimap.state().followed;
      return Math.hypot(u - x, v - z) > 1.5;
    },
    start,
    { timeout: 60000 },
  );
  await page.keyboard.up("s");
  await page.waitForTimeout(500);
  const apart = await page.evaluate(() => {
    const { camera, minimap } = window.__check,
      [x, z] = minimap.state().followed;
    return Math.hypot(camera.position.x - x, camera.position.z - z);
  });
  assert.ok(apart < 0.5, `the map is ${apart} m from the walker`);
  // None while taking pictures, and M does nothing there.
  await page.keyboard.press("c");
  await page.waitForSelector("main.photo");
  assert.equal(await page.locator("#minimap").isVisible(), false);
  await page.keyboard.press("m");
  assert.equal(await stored(), "near");
  const file = page.waitForEvent("download", { timeout: 90000 });
  await page.keyboard.press("Enter");
  await file;
  assert.equal(await page.locator("#minimap").isVisible(), false);
  await page.keyboard.press("c");
  await page.locator("#minimap canvas").waitFor();
  // At night it is dimmed.
  await page.locator("#time").fill("1320");
  await page.locator("#minimap.night").waitFor({ timeout: 60000 });
  // The editors have no map.
  for (const query of ["?edit", "?editor=roads"]) {
    await page.goto(URL_ + query);
    await page.waitForSelector("#loading", {
      state: "detached",
      timeout: 90000,
    });
    assert.equal(await page.locator("#minimap").count(), 0, query);
  }
  assert.deepEqual(errors, []);
  await context.close();
  console.log("small map on a desktop ok");
}

async function mapTouchTest() {
  const context = await browser.newContext({
    viewport: { width: 844, height: 390 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage(),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(URL_ + "?gl&check&autostart");
  await page.waitForSelector("#loading", { state: "detached", timeout: 90000 });
  await page.locator("#minimap canvas").waitFor();
  const clear = ["#touch button", "#t-steer", "#t-stick", "#place h1", "#dash"];
  const sizes = [
    [844, 390],
    [932, 430],
    [667, 375],
    [640, 360],
    [568, 320],
    [1024, 768],
    [621, 320],
  ];
  async function around(selector, when) {
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      await frames(page);
      await page.waitForTimeout(500);
      const box = await mapBox(page, selector),
        at = `${width}x${height} ${when}`;
      assert.deepEqual(
        overlapping(box, await page.evaluate(layout, clear)),
        [],
        at,
      );
      assert.ok(box[1] < height * 0.35 && box[2] > width * 0.45, at);
      assert.ok(box[2] <= width && box[2] - box[0] <= 110.5, at);
    }
    await page.setViewportSize({ width: 844, height: 390 });
    await frames(page);
  }
  await around("#minimap canvas", "in the seat");
  await page.locator('#touch [data-key="v"]').tap();
  await around("#minimap canvas", "outside");
  await page.locator('#touch [data-key="v"]').tap();
  // A tap changes the view; a button brings a hidden map back.
  const mode = async () => (await mapState(page)).mode;
  await page.locator("#minimap").tap();
  assert.equal(await mode(), "whole");
  await page.locator("#minimap").tap();
  assert.equal(await mode(), "hidden");
  await page.locator("#minimap button").waitFor();
  await around("#minimap button", "hidden");
  // With the map away the speed readout is back at the right edge.
  await page.locator('#touch [data-key="v"]').tap();
  await around("#minimap button", "hidden, outside");
  const readout = await page.locator("#dash").boundingBox();
  assert.ok(844 - readout.x - readout.width < 13, "readout not at the edge");
  await page.locator('#touch [data-key="v"]').tap();
  await page.locator("#minimap button").tap();
  assert.equal(await mode(), "near");
  // The menu's panel covers the game, map included.
  await page.locator("#t-menu").tap();
  assert.equal(await page.locator("#minimap").isVisible(), false);
  await page.locator("#t-menu").tap();
  await page.locator('#touch [data-key="p"]').tap();
  await page.locator('#t-extras [data-key="e"]:not(.off)').tap();
  await page.locator('#touch[data-mode="walk"]').waitFor({ state: "attached" });
  await around("#minimap canvas", "on foot");
  await page.locator('#t-walk [data-key="c"]').tap();
  await page
    .locator('#touch[data-mode="photo"]')
    .waitFor({ state: "attached" });
  await frames(page);
  assert.equal(await page.locator("#minimap").isVisible(), false);
  // Held upright, the notice to turn the phone covers everything.
  await page.locator('#t-shoot [data-key="c"]').tap();
  await page.locator("#minimap canvas").waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("#rotate").waitFor({ state: "visible" });
  const [x0, y0, x1, y1] = await mapBox(page);
  assert.ok(
    await page.evaluate(
      ([x, y]) => !!document.elementFromPoint(x, y).closest("#rotate"),
      [(x0 + x1) / 2, (y0 + y1) / 2],
    ),
  );
  assert.deepEqual(errors, []);
  await context.close();
  console.log("small map on a phone ok");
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
    // The low beam: a cut-off that rises a little on the left, on walls and cars alike.
    const beam = await page.evaluate(beamOnWall);
    console.log("low beam", beam);
    assert.ok(beam.right.ratio >= 5, "no cut-off on the right");
    assert.ok(beam.left.ratio >= 5, "no cut-off on the left");
    assert.ok(Math.abs(beam.right.height + 0.3) < 0.1, "right cut-off height");
    assert.ok(beam.left.height - beam.right.height > 0.5, "no climb");
    assert.ok(beam.above > 0.05, "no stray light above the cut-off");
    // The raised part on the left levels off: tree crowns are not lit, and
    // the brightest light stays low instead of climbing with it.
    assert.ok(beam.highLeft < 0.12, "lit high up on the left");
    assert.ok(beam.farLeft.height < 1.1, "the left cut-off keeps climbing");
    assert.ok(beam.wedge < 0.9, "brightest along the raised cut-off");
    // White paint in the beam is bright, not burnt out.
    assert.ok(beam.below > 0.5 && beam.below < 1.3, "white wall overexposed");
    assert.ok(beam.car.ratio >= 5, "no cut-off on the oncoming car");
    assert.equal(beam.sheltered, 0, "lamps outside light the cabin");
    assert.equal(beam.cabin, true, "a cabin material is not sheltered");
    // Sign faces send the light of the lamps back, also from above the
    // cut-off; nothing glows without a lamp on it.
    const signs = await page.evaluate(signsInBeam);
    console.log("signs in the beam", JSON.stringify(signs));
    assert.ok(signs.high.added[0] > 0.25, "sign dark above the cut-off");
    assert.ok(signs.traffic.added[0] > 0.25, "sign dark in traffic's lamps");
    assert.ok(signs.far.added[0] > 0.1, "sign dark at 60 m");
    assert.ok(signs.card.added[0] < 0.1, "plain card lit like a sign");
    assert.deepEqual(signs.away.added, [0, 0, 0], "sign glows by itself");
    assert.ok(signs.aside.added[0] < 0.1, "bright from well aside");
    // Not washed out: yellow stays yellow, and no face burns.
    assert.ok(signs.near.added[0] > 4 * signs.near.added[2], "colour lost");
    assert.ok(signs.faces >= 20, "a sign face is not retroreflective");
    for (const f of signs.all) {
      assert.ok(f.most > 0.25 && f.most < 1.2, "sign " + JSON.stringify(f));
      assert.ok(f.close < 1.2, "washed out " + JSON.stringify(f));
      assert.ok(!(f.back > 0.1), "back of a sign shines " + JSON.stringify(f));
    }
    // The same lamps where the game's own loop puts them.
    const loop = await page.evaluate(lampsInLoop);
    console.log("lamps in the loop", JSON.stringify(loop));
    assert.deepEqual(loop.wrong, []);
    assert.match(await page.locator("header").innerText(), /v0\.5\.18/);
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
    // The bridge's centre line lies on the deck everywhere, never under it.
    const sunk = await page.evaluate(() => {
      const { scene, road, T } = window.__check;
      const mesh = scene.getObjectByName("centre-line"),
        deck = road.paths[1].pts;
      const m = new T.Matrix4(),
        p = new T.Vector3();
      const out = [];
      for (let k = 0; k < mesh.count; k++) {
        mesh.getMatrixAt(k, m);
        p.setFromMatrixPosition(m);
        let best = 1e9,
          y = 0;
        for (let i = 1; i < deck.length; i++) {
          const a = deck[i - 1],
            b = deck[i];
          const u = b.x - a.x,
            v = b.z - a.z;
          const t = Math.max(
            0,
            Math.min(1, ((p.x - a.x) * u + (p.z - a.z) * v) / (u * u + v * v)),
          );
          const d = Math.hypot(p.x - a.x - u * t, p.z - a.z - v * t);
          if (d < best) [best, y] = [d, a.y + (b.y - a.y) * t];
        }
        const lift = p.y - y;
        if (lift < 0.01 || lift > 0.05) out.push([k, +lift.toFixed(3)]);
      }
      return { count: mesh.count, out: out.slice(0, 5), n: out.length };
    });
    assert.ok(sunk.count > 100);
    assert.equal(
      sunk.n,
      0,
      `centre line off the deck: ${JSON.stringify(sunk)}`,
    );
    // Stop lines and the lake rail follow the banked road surface.
    const banked = await page.evaluate(() => {
      const { scene, road, T } = window.__check;
      const surface = (x, z) => {
        let best = 1e9,
          y = 0;
        for (const { pts, closed, slopes } of road.paths)
          for (let i = 0; i < pts.length - (closed ? 0 : 1); i++) {
            const j = (i + 1) % pts.length,
              a = pts[i],
              b = pts[j],
              u = b.x - a.x,
              v = b.z - a.z;
            const t = Math.max(
              0,
              Math.min(1, ((x - a.x) * u + (z - a.z) * v) / (u * u + v * v)),
            );
            const d = Math.hypot(x - a.x - u * t, z - a.z - v * t);
            if (d >= best) continue;
            const w = ((x - a.x) * v - (z - a.z) * u) / Math.hypot(u, v);
            const rise = (s) =>
              s
                ? (s.superelevationPercent * w - s.crownPercent * Math.abs(w)) /
                  100
                : 0;
            const from = a.y + rise(slopes?.[i]);
            [best, y] = [d, from + (b.y + rise(slopes?.[j]) - from) * t];
          }
        return y;
      };
      const p = new T.Vector3(),
        m = new T.Matrix4();
      const lines = [],
        rails = [];
      scene.updateMatrixWorld(true);
      scene.traverse((o) => {
        if (o.name === "stop-line" && o.visible) {
          const at = o.geometry.attributes.position;
          let worst = 0;
          for (let k = 0; k < at.count; k++) {
            p.fromBufferAttribute(at, k).applyMatrix4(o.matrixWorld);
            // The box's centre is 35 mm over the road, 6 mm either side.
            worst = Math.max(worst, Math.abs(p.y - surface(p.x, p.z) - 0.035));
          }
          lines.push(+worst.toFixed(3));
        }
        if (o.name === "lake-rail")
          for (let k = 0; k < o.count; k++) {
            o.getMatrixAt(k, m);
            p.setFromMatrixPosition(m);
            rails.push(Math.abs(p.y - surface(p.x, p.z) - 0.56));
          }
      });
      return {
        lines,
        rails: rails.length,
        rail: +Math.max(...rails).toFixed(3),
      };
    });
    assert.ok(banked.lines.length > 0 && banked.rails > 0);
    assert.ok(
      Math.max(...banked.lines) < 0.025 && banked.rail < 0.04,
      `off the banked road: ${JSON.stringify(banked)}`,
    );
    // The furniture of the junctions goes when the car is far from them, and is
    // back beside them. Their paving is always drawn.
    const drawn = (x, z) =>
      page.evaluate(
        async ([x, z]) => {
          const { scene, road, v, T } = window.__check;
          v.reset(road.closest(new T.Vector3(x, 0, z)));
          for (let k = 0; k < 3; k++)
            await new Promise((resolve) => requestAnimationFrame(resolve));
          const shown = [],
            paving = [];
          scene.traverse((o) => {
            if (o.name === "junction-furniture") shown.push(o.visible);
            if (road.slabs.includes(o.geometry)) {
              let all = true;
              for (let q = o; q; q = q.parent) all &&= q.visible;
              paving.push(all);
            }
          });
          return { shown, paving };
        },
        [x, z],
      );
    const [north, south] = await page.evaluate(() =>
      window.__check.road.junctions.map((p) => [p.x, p.z]),
    );
    const far = await drawn(-1870, 2020);
    assert.ok(far.shown.length >= 3 && !far.shown.some(Boolean));
    assert.ok(far.paving.length > 0 && far.paving.every(Boolean));
    for (const junction of [north, south])
      assert.ok((await drawn(...junction)).shown.every(Boolean));
    // Driving off the road stops the car there: it is never carried back.
    const off = await page.evaluate(() => {
      const { v, road } = window.__check;
      for (const car of road.flow.cars) car.pos.y = -500;
      const at = v.car.position,
        prev = at.clone();
      let jump = 0;
      v.reset(900);
      prev.copy(at);
      for (let i = 0; i < 960; i++) {
        v.step(new Set(i > 60 && i < 100 ? ["w", "a"] : ["w"]), "D");
        jump = Math.max(jump, prev.distanceTo(at));
        prev.copy(at);
      }
      const stopped = at.clone();
      for (let i = 0; i < 300; i++) v.step(new Set(["w"]), "D");
      const crept = stopped.distanceTo(at);
      for (let i = 0; i < 60; i++) v.step(new Set(["s"]), "R");
      for (let i = 0; i < 300; i++) v.step(new Set(["w"]), "R");
      return { jump, crept, backed: stopped.distanceTo(at) };
    });
    // Back a metre or two from the edge, never away to the road.
    assert.ok(off.jump < 2.5, `the car jumped ${off.jump} m`);
    assert.ok(off.crept < 1, `the car went on ${off.crept} m`);
    assert.ok(off.backed > 3, "the car could not back out");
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
    await mapDesktopTest();
    await mapTouchTest();
    await editorTest(browser, process.env.URL || "http://localhost:5173/");
    await paintEditsTest(
      browser,
      process.env.URL || "http://localhost:5173/",
      process.env.SHOTS,
    );
    await anchorTest(browser, process.env.URL || "http://localhost:5173/");
    await commitTest(browser, process.env.URL || "http://localhost:5173/");
    await airoutesTest(browser, process.env.URL || "http://localhost:5173/");
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
