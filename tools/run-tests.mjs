// The whole test run in one command, for test-windows.bat (works on any system):
// install, build, serve the build on a free port, `npm test`, stop the server.
// Everything shown is also written to test-log.txt.
import { execFileSync, spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(root);
const windows = process.platform === "win32";
const log = createWriteStream(join(root, "test-log.txt"));
const show = (text) => {
  process.stdout.write(text);
  log.write(text);
};
const say = (line) => show(`${line}\n`);

const run = (label, cmd, args, env) =>
  new Promise((done, fail) => {
    say(`\n▶ ${label}`);
    // npm is npm.cmd on Windows and only a shell can start it.
    const shell = windows && cmd === "npm";
    const child = spawn(shell ? [cmd, ...args].join(" ") : cmd, shell ? [] : args, {
      shell,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", show);
    child.stderr.on("data", show);
    child.on("error", fail);
    child.on("close", (code) =>
      code === 0 ? done() : fail(new Error(`「${label}」失敗（結束碼 ${code}）`)),
    );
  });

const freePort = () =>
  new Promise((done, fail) => {
    const s = createServer().on("error", fail);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => done(port));
    });
  });

let preview;
const stop = () => preview?.kill();
process.on("exit", stop);
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
  process.on(signal, () => process.exit(1));

try {
  if (Number(process.versions.node.split(".")[0]) < 24)
    throw new Error(`Node ${process.versions.node} 太舊，請安裝 Node 24 LTS。`);
  let eol;
  try {
    eol = execFileSync("git", ["ls-files", "--eol", "src", "tools"], { encoding: "utf8" });
  } catch {
    throw new Error("找不到 git，或這個資料夾不是用 git clone 下載的（請安裝 Git for Windows 後重新 clone）。");
  }
  if (/\bw\/crlf\b/.test(eol))
    throw new Error(
      "這份檔案的換行是 Windows 格式（CRLF），部分測試會失敗。請在另一個新資料夾重新 git clone 後，再執行一次（您目前的資料夾不用動）。",
    );
  say(`提交 ${execFileSync("git", ["log", "-1", "--oneline"], { encoding: "utf8" }).trim()}`);
  await run("安裝套件（請先關掉 npm run dev）", "npm", ["ci"]);
  await run("安裝測試用瀏覽器", process.execPath, [
    "node_modules/playwright/cli.js",
    "install",
    "chromium",
  ]);
  await run("建置", "npm", ["run", "build"]);

  const port = await freePort(),
    url = `http://127.0.0.1:${port}/`;
  preview = spawn(
    process.execPath,
    ["node_modules/vite/bin/vite.js", "preview", "--port", String(port), "--strictPort", "--host", "127.0.0.1"],
    { stdio: "ignore" },
  );
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(url)).ok) break;
    } catch {
      /* not listening yet */
    }
    if (preview.exitCode !== null || i > 300) throw new Error("預覽伺服器沒有啟動。");
    await new Promise((d) => setTimeout(d, 100));
  }
  const { chromium } = await import("playwright");
  await run("完整測試（約 40 分鐘）", "npm", ["test"], {
    URL: url,
    CHROMIUM: chromium.executablePath(),
  });
  say("\n✅ 完整測試通過。");
} catch (error) {
  say(`\n❌ ${error.message}`);
  say("完整訊息在專案資料夾的 test-log.txt。");
  process.exitCode = 1;
} finally {
  stop();
}
