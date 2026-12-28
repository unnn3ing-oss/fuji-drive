// 測試部署小幫手的核心。測試在「<專案>-test-run」這個小幫手專用的資料夾裡跑
// （git worktree，停在 origin 某個分支的提交），不動使用者自己的資料夾和分支。
// 部署＝合併到 main：這裡只回傳 GitHub 的合併頁面網址，不推送、不碰帳號密鑰。
import { spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { basename, dirname, join, resolve } from "node:path";

const env = () =>
  Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")),
  );

export const projectCommands = {
  prepare: () => [
    ["安裝套件", "npm", ["ci"]],
    [
      "準備測試瀏覽器",
      process.execPath,
      ["node_modules/playwright/cli.js", "install", "chromium"],
    ],
    ["建置", "npm", ["run", "build"]],
  ],
  preview: (dir, port) => [
    process.execPath,
    [
      "node_modules/vite/bin/vite.js",
      "preview",
      "--port",
      String(port),
      "--strictPort",
      "--host",
      "127.0.0.1",
    ],
  ],
  chromium: () => [
    process.execPath,
    ["-p", "require('playwright').chromium.executablePath()"],
  ],
  test: () => ["npm", ["test"]],
};

const freePort = () =>
  new Promise((done, fail) => {
    const s = createServer().on("error", fail);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => done(port));
    });
  });

export function createHelper({ root, commands = projectCommands, grace = 5000 }) {
  root = resolve(root);
  const work = join(dirname(root), `${basename(root)}-test-run`);
  const children = new Set();
  let cancelled = false,
    busy = false,
    running = Promise.resolve();

  // 每個子程序自成一組，取消時整組（含它再開的程序）一起結束
  function start(cmd, args, { cwd = root, onLine, extra } = {}) {
    const child = spawn(cmd, args, {
      cwd,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...env(), GIT_TERMINAL_PROMPT: "0", ...extra },
    });
    children.add(child);
    let out = "",
      text = "",
      rest = "";
    const feed = (chunk) => {
      out += chunk;
      const parts = (rest + chunk).split(/\r?\n|\r/);
      rest = parts.pop();
      for (const p of parts) if (p.trim()) onLine?.(p);
    };
    // text 只收標準輸出，給要解析的指令用；警告訊息不能混進提交編號裡
    child.stdout.setEncoding("utf8").on("data", (c) => (text += c));
    child.stdout.on("data", feed);
    child.stderr.setEncoding("utf8").on("data", feed);
    const done = new Promise((finish) => {
      const end = (code) => {
        children.delete(child);
        if (rest.trim()) onLine?.(rest);
        rest = "";
        finish({ code, out: out.trim(), text: text.trim() });
      };
      child.on("error", (e) => {
        out += e.message;
        end(127);
      });
      child.on("close", (code, signal) => end(signal ? 1 : code));
    });
    return { child, done };
  }
  const kill = (child, signal = "SIGTERM") => {
    try {
      // Windows has no process groups: taskkill ends the whole tree.
      if (process.platform === "win32")
        spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
      else process.kill(-child.pid, signal);
    } catch {
      /* 已結束 */
    }
  };
  const git = (args, cwd) => start("git", args, { cwd }).done;
  const must = async (args, cwd) => {
    const r = await git(args, cwd);
    if (r.code !== 0) throw new Error(`git ${args[0]} 失敗：${r.out}`);
    return r.text;
  };

  const stateFile = async () =>
    join(
      resolve(root, await must(["rev-parse", "--git-common-dir"])),
      "fuji-test-helper.json",
    );
  const readState = async () => {
    try {
      return JSON.parse(readFileSync(await stateFile(), "utf8"));
    } catch {
      return { passed: [] };
    }
  };
  const writeState = async (s) =>
    writeFileSync(await stateFile(), JSON.stringify(s, null, 2));

  // origin 上除了 main 以外的分支，最近有提交的排前面
  const branches = async () =>
    (
      await must([
        "for-each-ref",
        "--sort=-committerdate",
        "--format=%(refname:lstrip=3)",
        "refs/remotes/origin",
      ])
    )
      .split("\n")
      .filter((b) => b && b !== "main" && b !== "HEAD");

  async function status({ branch } = {}) {
    const online = (await git(["fetch", "--quiet", "--prune", "origin"])).code === 0;
    const all = await branches();
    const current = (await git(["branch", "--show-current"])).text;
    if (!all.includes(branch))
      branch = all.includes(current) ? current : all[0];
    const s = { online, branches: all, branch, busy, canDeploy: false };
    if (!branch) return { ...s, deployReason: "遠端沒有可測試的分支" };
    const ref = `origin/${branch}`;
    s.sha = await must(["rev-parse", ref]);
    s.subject = await must(["log", "-1", "--format=%s", ref]);
    try {
      s.version = JSON.parse(await must(["show", `${ref}:package.json`])).version;
    } catch {
      s.version = "?";
    }
    s.ahead = Number(await must(["rev-list", "--count", `origin/main..${ref}`]));
    const hasMain =
      (await git(["merge-base", "--is-ancestor", "origin/main", ref])).code === 0;
    s.passed = (await readState()).passed.includes(s.sha);
    s.deployReason = !online
      ? "連不上 GitHub，無法確認是不是最新版"
      : !s.ahead
        ? "這個分支已經全部在 main 裡，沒有要部署的內容"
        : !hasMain
          ? "main 有這個分支沒有的新內容，要先併進分支再測（請找 Claude 處理）"
          : !s.passed
            ? "這個版本還沒有在這台電腦通過完整測試"
            : "";
    s.canDeploy = !s.deployReason;
    const repo = /github\.com[:/](.+?)(\.git)?$/.exec(
      (await git(["remote", "get-url", "origin"])).text,
    )?.[1];
    s.compareUrl = `https://github.com/${repo ?? "unnn3ing-oss/fuji-drive"}/compare/main...${branch}?expand=1`;
    return s;
  }

  // 準備小幫手專用的資料夾，停在要測的提交
  async function checkout(sha) {
    const state = await readState();
    if (existsSync(work)) {
      if (state.work !== work || !existsSync(join(work, ".git")))
        throw new Error(`${work} 已經存在但不是小幫手建立的，沒有動它。請改名後再試。`);
      await must(["checkout", "--quiet", "--force", "--detach", sha], work);
    } else {
      await git(["worktree", "prune"]);
      // 先記下是自己的資料夾：中途被關掉的話，下次還認得
      await writeState({ ...state, work });
      await must(["worktree", "add", "--quiet", "--detach", work, sha]);
    }
  }

  // 同一個專案同時只能有一個小幫手在測（它們共用測試資料夾）
  async function lock() {
    const file = join(dirname(await stateFile()), "fuji-test-helper.lock");
    for (let again = false; ; again = true) {
      try {
        writeFileSync(file, String(process.pid), { flag: "wx" });
        return () => rmSync(file, { force: true });
      } catch (e) {
        if (e.code !== "EEXIST" || again) throw e;
      }
      try {
        process.kill(Number(readFileSync(file, "utf8")), 0);
      } catch {
        rmSync(file, { force: true }); // 上次沒收好，那個程序已經不在
        continue;
      }
      throw new Error("另一個小幫手視窗正在測試中，請等它跑完或在那邊按取消。");
    }
  }

  function test(log, options) {
    if (busy) return Promise.resolve({ ok: false, message: "已經在測試了。" });
    return (running = runTest(log, options));
  }

  async function runTest(log, { branch }) {
    busy = true;
    cancelled = false;
    let preview, awake, unlock;
    const step = async (label, [cmd, args], extra) => {
      if (cancelled) throw new Error("已取消。");
      log(`▶ ${label}`);
      const r = await start(cmd, args, { cwd: work, onLine: log, extra }).done;
      if (cancelled) throw new Error("已取消。");
      if (r.code !== 0) throw new Error(`「${label}」失敗（結束碼 ${r.code}）。`);
      return r.out;
    };
    try {
      unlock = await lock();
      const s = await status({ branch });
      if (!s.branches.includes(branch))
        return { ok: false, message: `遠端沒有這個分支：${branch}` };
      log(`▶ 測試 ${branch}　v${s.version}　${s.sha.slice(0, 7)}`);
      if (process.platform === "darwin")
        awake = start("caffeinate", ["-i", "-w", String(process.pid)]).child;
      // 重測就先撤掉舊的通過紀錄，這次失敗時不能沿用
      const old = await readState();
      await writeState({ ...old, passed: old.passed.filter((p) => p !== s.sha) });
      if (cancelled) throw new Error("已取消。");
      await checkout(s.sha);
      for (const [label, cmd, args] of commands.prepare(work))
        await step(label, [cmd, args]);
      const port = await freePort();
      const url = `http://127.0.0.1:${port}/`;
      preview = start(...commands.preview(work, port), { cwd: work, onLine: log });
      let exited = false;
      preview.done.then(() => (exited = true));
      for (let i = 0; ; i++) {
        if (cancelled) throw new Error("已取消。");
        if (exited || i > 300) throw new Error("預覽伺服器沒有啟動。");
        try {
          if ((await fetch(url)).ok) break;
        } catch {
          /* 還沒好 */
        }
        await new Promise((d) => setTimeout(d, 100));
      }
      const chromium = (await step("找測試瀏覽器", commands.chromium(work)))
        .split("\n")
        .pop();
      await step("完整測試（約 40 分鐘）", commands.test(work), {
        URL: url,
        CHROMIUM: chromium,
      });
      if ((await must(["rev-parse", "HEAD"], work)) !== s.sha)
        throw new Error("測試資料夾在測試途中被換過版本，這次不算通過，請重測。");
      const state = await readState();
      await writeState({ ...state, passed: [s.sha, ...state.passed].slice(0, 20) });
      return { ok: true, message: `v${s.version}（${s.sha.slice(0, 7)}）完整測試通過。` };
    } catch (e) {
      return { ok: false, message: e.message };
    } finally {
      if (preview) {
        stopChild(preview.child);
        await preview.done;
      }
      if (awake) stopChild(awake);
      unlock?.();
      busy = false;
    }
  }

  // 先請它結束；不理會的話幾秒後強制結束
  function stopChild(child) {
    kill(child);
    const force = setTimeout(() => kill(child, "SIGKILL"), grace);
    child.once("close", () => clearTimeout(force));
  }

  function cancel() {
    cancelled = true;
    for (const child of children) stopChild(child);
  }

  // 取消並等到全部收乾淨
  async function stop() {
    cancel();
    await running;
  }

  return { status, test, cancel, stop, work };
}
