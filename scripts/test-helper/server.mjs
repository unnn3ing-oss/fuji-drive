#!/usr/bin/env node
// 測試部署小幫手：只聽 127.0.0.1 的本機網頁。做法同小編工具箱的部署小幫手。
// Mac 雙擊 test-helper.command，或 node scripts/test-helper/server.mjs。
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createHelper } from "./core.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, "..", "..");

export function createApp({
  helper = createHelper({ root: ROOT }),
  onQuit = () => {},
} = {}) {
  const token = randomBytes(16).toString("hex");
  // 啟動時讀進記憶體：之後資料夾裡的檔案可能被換掉
  const html = readFileSync(join(here, "ui.html"), "utf8").replace("__TOKEN__", token);
  let job = null,
    port = 0;

  const send = (res, code, body, type = "application/json; charset=utf-8") => {
    res.writeHead(code, {
      "content-type": type,
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "content-security-policy":
        "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
    });
    res.end(typeof body === "string" ? body : JSON.stringify(body));
  };
  const body = async (req) => {
    let text = "";
    for await (const chunk of req)
      if ((text += chunk).length > 4096) throw new Error("too large");
    return text ? JSON.parse(text) : {};
  };

  const handler = async (req, res) => {
    try {
      const host = req.headers.host;
      if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`)
        return send(res, 403, { error: "bad_host" });
      const url = new URL(req.url, "http://127.0.0.1");
      if (req.method === "GET" && url.pathname === "/")
        return url.searchParams.get("t") === token
          ? send(res, 200, html, "text/html; charset=utf-8")
          : send(res, 403, "連結不正確，請從啟動檔重新開啟。", "text/plain; charset=utf-8");
      if (req.headers["x-token"] !== token)
        return send(res, 403, { error: "bad_token" });
      const route = `${req.method} ${url.pathname}`;
      if (route === "GET /api/status")
        return send(res, 200, await helper.status({ branch: url.searchParams.get("branch") }));
      if (route === "GET /api/job") {
        const from = Number(url.searchParams.get("from")) || 0;
        return send(res, 200, job
          ? { ...job, lines: job.lines.slice(from - job.dropped), next: job.dropped + job.lines.length }
          : { lines: [], next: 0, done: true, ok: null });
      }
      if (route === "POST /api/test") {
        if (job && !job.done) return send(res, 409, { message: "已經在測試了。" });
        const { branch } = await body(req);
        const j = (job = { lines: [], dropped: 0, done: false, ok: null, message: "", started: Date.now(), ended: 0 });
        helper
          .test((line) => {
            j.lines.push(String(line).slice(0, 2000));
            if (j.lines.length > 3000) j.dropped += j.lines.splice(0, 500).length;
          }, { branch: String(branch) })
          .then((r) => Object.assign(j, r, { done: true, ended: Date.now() }));
        return send(res, 200, { started: true });
      }
      if (route === "POST /api/cancel") {
        helper.cancel();
        return send(res, 200, {});
      }
      if (route === "POST /api/quit") {
        helper.cancel();
        send(res, 200, { bye: true });
        setTimeout(onQuit, 500);
        return;
      }
      send(res, 404, { error: "not_found" });
    } catch (e) {
      send(res, 500, { message: String(e?.message ?? e) });
    }
  };

  const server = createServer(handler);
  return {
    server,
    helper,
    listen: (p = 0) =>
      new Promise((done) =>
        server.listen(p, "127.0.0.1", () => done((port = server.address().port))),
      ),
    url: () => `http://127.0.0.1:${port}/?t=${token}`,
  };
}

async function main() {
  if (Number(process.versions.node.split(".")[0]) < 22) {
    console.error("Node 版本太舊（專案使用 24），請到 https://nodejs.org 安裝新版。");
    process.exit(1);
  }
  const app = createApp({ onQuit: () => process.exit(0) });
  // 關掉視窗或按 Control+C 時，一起結束測試和預覽伺服器
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
    process.on(signal, () => {
      app.helper.cancel();
      setTimeout(() => process.exit(0), 500);
    });
  await app.listen(0);
  console.log("測試部署小幫手已啟動（只有這台電腦連得到）。");
  console.log("如果瀏覽器沒有自動開啟，請打開這個網址：\n" + app.url() + "\n");
  console.log("用完請在網頁按「結束小幫手」，或關掉這個視窗。");
  if (!process.argv.includes("--no-open"))
    spawn(process.platform === "darwin" ? "open" : "xdg-open", [app.url()], { stdio: "ignore", detached: true })
      .on("error", () => {})
      .unref();
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
