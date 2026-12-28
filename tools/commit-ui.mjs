// "存檔加本機 commit" in the browser, with real clicks: a dev server over a
// throwaway copy of the project with its own repository, so that nothing here
// ever commits to this one. And the built game, which has none of it.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { draft, tools } from "./anchor-ui.mjs";

const ANCHORS = "src/road-data/road-anchors.json",
  PAINT = "src/road-data/north-paint.json";

function copy() {
  const root = mkdtempSync(join(tmpdir(), "fuji-commit-"));
  for (const name of ["src", "tools", "index.html", "vite.config.js"])
    cpSync(name, join(root, name), { recursive: true });
  for (const name of ["package.json", "tsconfig.json"])
    cpSync(name, join(root, name));
  // The owner's own saved anchors, if any, are not part of the trial.
  rmSync(join(root, ANCHORS), { force: true });
  writeFileSync(
    join(root, "src/road-data/ai-routes.json"),
    '{"version":1,"routes":[]}\n',
  );
  for (const name of ["public", "node_modules"])
    // A junction on Windows: a plain directory link needs extra rights there.
    symlinkSync(realpathSync(name), join(root, name), "junction");
  writeFileSync(join(root, ".gitignore"), "node_modules\npublic\n.vite\n");
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith("GIT_")) delete env[k];
  const git = (...args) =>
    execFileSync("git", ["-C", root, ...args], { env, stdio: "pipe" })
      .toString()
      .trim();
  git("init", "-q", "-b", "work");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@localhost");
  git("config", "commit.gpgsign", "false");
  git("add", ".");
  git("commit", "-qm", "start");
  writeFileSync(join(root, "staged.txt"), "the owner's");
  git("add", "staged.txt");
  return { root, git };
}

async function devTests(browser) {
  const { root, git } = copy();
  const { createServer } = await import("vite");
  const server = await createServer({
    root,
    configFile: join(root, "vite.config.js"),
    cacheDir: join(root, ".vite"),
    logLevel: "error",
    server: {
      host: "127.0.0.1",
      port: 4590,
      fs: {
        allow: [root, realpathSync("node_modules"), realpathSync("public")],
      },
    },
  });
  await server.listen();
  const url = server.resolvedUrls.local[0];
  const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    }),
    page = await context.newPage(),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  const e = tools(page);
  const open = async () => {
    await page.goto(url + "?editor=roads&check");
    await page.waitForFunction(() => window.__anchor?.underlay(), null, {
      timeout: 180000,
    });
    await page.locator("#rd-commit").waitFor();
    await page
      .locator("#rd-message", { hasText: "載入專案檔…" })
      .waitFor({ state: "detached", timeout: 30000 })
      .catch(() => {});
    await page.waitForFunction(
      () =>
        !document.querySelector("#rd-message").textContent.includes("專案檔…"),
    );
    await e.frame();
  };
  const file = () => JSON.parse(readFileSync(join(root, ANCHORS), "utf8"));
  const head = () => git("show", "--name-only", "--format=%s", "HEAD");
  const count = () => Number(git("rev-list", "--count", "HEAD"));
  const dialog = page.locator("#sc-dialog");
  const lay = async (a, b) => {
    await e.key("p");
    await e.click(a);
    await e.click(b);
    await e.key("Enter");
  };
  const stored = () =>
    page.locator("#rd-status", { hasText: "本機已暫存" }).waitFor();

  await open();
  assert.match(await page.locator("#ed aside").textContent(), /遊戲不會讀/);
  await lay([1600, 520], [1650, 560]);
  const first = await e.doc();
  // The question first: branch, file, what changes. Cancelled, nothing is done.
  await page.locator("#rd-commit").click();
  await page.locator("#sc-ok:enabled").waitFor();
  const asked = await dialog.textContent();
  assert.match(asked, /work/);
  assert.match(asked, /src\/road-data\/road-anchors\.json/);
  assert.match(asked, /新檔案。路徑 1 條、錨點 2 個/);
  assert.match(asked, /遊戲不會讀/);
  await page.locator("#sc-cancel").click();
  await dialog.waitFor({ state: "detached" });
  assert(!existsSync(join(root, ANCHORS)));
  await page.locator("#rd-commit").click();
  await page.locator("#sc-ok:enabled").waitFor();
  await page.locator("#sc-message").fill("描了北端");
  if (process.env.SHOTS)
    await page.screenshot({ path: `${process.env.SHOTS}/6-commit.png` });
  await page.locator("#sc-ok").click();
  await page.locator("#sc-result", { hasText: "未推送" }).waitFor();
  const hash = git("rev-parse", "--short", "HEAD");
  assert((await page.locator("#sc-result").textContent()).includes(hash));
  assert.equal(head(), `描了北端\n\n${ANCHORS}`);
  assert.deepEqual(file(), first);
  assert.equal(git("diff", "--cached", "--name-only"), "staged.txt");
  await page.locator("#sc-cancel").click();
  await e.frame();
  assert.match(await page.locator("#rd-status").textContent(), /專案檔/);
  await stored();

  // A draft that is the same as the file: opened without a question.
  await open();
  assert.equal(await page.locator("#rd-restore").isVisible(), false);
  assert.deepEqual(await e.doc(), first);
  // A newer draft is asked about, and the file can be taken instead.
  await e.look(1625, 540, 100);
  await lay([1600, 500], [1650, 500]);
  const second = await e.doc();
  await stored();
  await open();
  assert.match(
    await page.locator("#rd-restore").textContent(),
    /暫存比專案檔新/,
  );
  await page.locator("#rd-resume").click();
  assert.deepEqual(await e.doc(), second);
  await open();
  await page.getByRole("button", { name: "用專案檔" }).click();
  await e.frame();
  assert.deepEqual(await e.doc(), first);
  assert.equal(await page.locator("#rd-kept li").count(), 1, "draft lost");
  // A file newer than the draft (pulled, say) is taken, the draft kept.
  await e.look(1625, 540, 100);
  await lay([1600, 580], [1650, 580]);
  await stored();
  await page.waitForTimeout(50);
  const pulled = draft([
    [1600, 530],
    [1610, 530],
  ]);
  writeFileSync(join(root, ANCHORS), JSON.stringify(pulled, null, 2) + "\n");
  await open();
  assert.equal(await page.locator("#rd-restore").isVisible(), false);
  assert.deepEqual(await e.doc(), pulled);
  assert.match(await page.locator("#rd-message").textContent(), /專案檔.*新/);
  assert.equal(await page.locator("#rd-kept li").count(), 2);
  // No draft at all: the file.
  await page.evaluate(() => localStorage.clear());
  await open();
  assert.deepEqual(await e.doc(), pulled);

  // On main it is saved and not committed, and said.
  git("checkout", "-q", "-b", "main");
  await e.look(1625, 540, 100);
  await lay([1600, 500], [1650, 500]);
  let before = count();
  await page.locator("#rd-commit").click();
  await page.locator("#sc-ok:enabled").waitFor();
  assert.match(await dialog.textContent(), /main/);
  assert.match(await dialog.textContent(), /只會存檔/);
  await page.locator("#sc-ok").click();
  await page
    .locator("#sc-result", { hasText: "已存檔，但未 commit" })
    .waitFor();
  assert.equal(count(), before);
  assert.deepEqual(file(), await e.doc());
  await page.locator("#sc-cancel").click();
  git("checkout", "-q", "work");

  // The marking editor.
  await page.goto(url + "?edit&check");
  await page.waitForFunction(() => window.__editor, null, { timeout: 180000 });
  await page.locator('[data-tool="line"]').click();
  for (const at of [
    [1660, 560],
    [1668, 560],
  ])
    await page.mouse.click(
      ...(await page.evaluate((p) => window.__editor.screen(p), at)),
    );
  await page.keyboard.press("Enter");
  const lines = () => page.evaluate(() => window.__editor.data().lines.length);
  const drawn = await lines();
  before = count();
  await page.locator("#ed-commit").click();
  await page.locator("#sc-ok:enabled").waitFor();
  assert.match(await dialog.textContent(), /north-paint\.json/);
  assert.match(await dialog.textContent(), /新增 1、修改 0、刪除 0/);
  // Keys meant for the question do not reach the drawing behind it.
  await page.locator("#sc-ok").focus();
  await page.keyboard.press("Delete");
  await page.keyboard.press("Control+z");
  assert.equal(await lines(), drawn);
  await page.locator("#sc-ok").click();
  await page.locator("#sc-result", { hasText: "未推送" }).waitFor();
  assert.equal(count(), before + 1);
  assert.equal(git("show", "--name-only", "--format=", "HEAD"), PAINT);
  assert.equal(git("diff", "--cached", "--name-only"), "staged.txt");
  assert.equal(JSON.parse(readFileSync(join(root, PAINT))).lines.length, drawn);
  await page.locator("#sc-cancel").click();
  assert.match(await page.locator("#ed-source").textContent(), /專案檔/);

  // The AI route editor: its own file, and the page is not reloaded under it.
  await page.goto(url + "?editor=ai&check");
  await page.waitForFunction(() => window.__airoutes, null, {
    timeout: 180000,
  });
  const air = (f, ...args) =>
    page.evaluate(([f, args]) => window.__airoutes[f](...args), [f, args]);
  const a = await air("lane", "ramp21", 80),
    b = await air("lane", "ramp21", 150);
  await air("view", (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 7);
  await page.locator("#ai-stretch").click();
  await page.mouse.click(...(await air("screen", a)));
  await page.mouse.click(...(await air("screen", b)));
  const routes = (await air("data")).routes;
  assert.equal(routes.length, 1);
  before = count();
  await page.locator("#ai-commit").click();
  await page.locator("#sc-ok:enabled").waitFor();
  assert.match(await dialog.textContent(), /ai-routes\.json/);
  assert.match(await dialog.textContent(), /改線區段 1 段/);
  await page.locator("#sc-ok").click();
  await page.locator("#sc-result", { hasText: "未推送" }).waitFor();
  await page.waitForTimeout(1500);
  assert.equal(await dialog.count(), 1, "the page was reloaded");
  assert.equal(count(), before + 1);
  assert.equal(
    git("show", "--name-only", "--format=", "HEAD"),
    "src/road-data/ai-routes.json",
  );
  assert.equal(git("diff", "--cached", "--name-only"), "staged.txt");
  assert.deepEqual(
    JSON.parse(readFileSync(join(root, "src/road-data/ai-routes.json"))).routes,
    routes,
  );
  await page.locator("#sc-cancel").click();
  await page.locator("#ai-source", { hasText: "專案檔" }).waitFor();
  assert.deepEqual(errors, []);
  await context.close();
  await server.close();
  rmSync(root, { recursive: true, force: true });
}

/** The built site has no button, asks nothing and holds none of it. */
async function builtTests(browser, url) {
  const page = await browser.newPage(),
    asked = [];
  page.on("request", (r) => asked.push(r.url()));
  await page.goto(url + "?editor=roads&check");
  await page.waitForFunction(() => window.__anchor?.underlay(), null, {
    timeout: 90000,
  });
  assert.equal(await page.locator("#rd-commit").count(), 0);
  await page.goto(url + "?edit&check");
  await page.waitForFunction(() => window.__editor, null, { timeout: 90000 });
  assert.equal(await page.locator("#ed-commit").count(), 0);
  assert.deepEqual(
    asked.filter((u) => u.includes("__save")),
    [],
  );
  await page.close();
  if (existsSync("dist/assets"))
    for (const name of readdirSync("dist/assets"))
      assert(
        !readFileSync(join("dist/assets", name), "utf8").includes("__save"),
        name,
      );
}

export async function commitTest(browser, url) {
  await builtTests(browser, url);
  await devTests(browser);
  console.log("editor save and commit ok");
}

// Run on its own: node tools/commit-ui.mjs http://localhost:4173/
if (process.argv[1]?.endsWith("commit-ui.mjs")) {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
    args: ["--no-sandbox", "--enable-unsafe-swiftshader"],
  });
  try {
    await commitTest(browser, process.argv[2] || "http://localhost:4173/");
  } finally {
    await browser.close();
  }
}
