// The dev server's "存檔加本機 commit" for the three editors: writes one fixed
// data file of the editor that asks and commits that file alone. Nothing is
// ever pushed, staged beside it, checked out, reset or stashed. It is not part
// of the built game.
import { execFile } from "node:child_process";
import {
  access,
  mkdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as paint from "../src/paintdata.ts";
import * as edits from "../src/paintedits.ts";
import * as anchors from "../src/anchor/model.ts";
import * as routes from "../src/airoutesdata.ts";

export const FILES = {
  paint: "src/road-data/north-paint.json",
  edits: "src/road-data/paint-edits.json",
  anchors: "src/road-data/road-anchors.json",
  routes: "src/road-data/ai-routes.json",
};
const MESSAGES = {
  paint: "Save the road markings from the editor",
  edits: "Save the edits of built-in markings from the editor",
  anchors: "Save the road anchors from the editor",
  routes: "Save the AI routes from the editor",
};
const MOST = 5e6; // bytes
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
const IN_PROGRESS = [
  "MERGE_HEAD",
  "CHERRY_PICK_HEAD",
  "REVERT_HEAD",
  "rebase-merge",
  "rebase-apply",
];

/** The text a kind is saved as, checked as its import is; throws otherwise. */
function textOf(kind, data) {
  if (kind === "paint") return paint.serialise(paint.validate(data));
  if (kind === "edits") return edits.serialise(edits.validate(data));
  if (kind === "anchors") return anchors.serialise(anchors.validate(data));
  if (kind === "routes") return routes.serialise(routes.validate(data));
  throw new Error("不認得的資料種類");
}

/** git in `root`, by argument list; never through a shell. */
function runner(root, git) {
  // What a surrounding git says must not decide which repository this is.
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
  for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete env[k];
  return (...args) =>
    new Promise((done, fail) =>
      execFile(
        git,
        ["-C", root, ...args],
        { env, timeout: 30000, maxBuffer: 2e7 },
        (error, stdout, stderr) => {
          if (!error) return done(stdout.trim());
          error.output = `${stderr}\n${stdout}`.trim() || error.message;
          fail(error);
        },
      ),
    );
}

/** The branch, and why nothing may be committed to it now, if so. */
async function state(root, run) {
  try {
    await run("rev-parse", "--is-inside-work-tree");
  } catch {
    return { branch: null, refuse: "git 無法使用，或這裡不是 git 工作目錄" };
  }
  let branch = null;
  try {
    branch = await run("symbolic-ref", "--quiet", "--short", "HEAD");
  } catch {
    return { branch, refuse: "目前不在任何分支上（detached HEAD）" };
  }
  if (branch === "main")
    return { branch, refuse: "目前在 main 分支，請先切到其他分支" };
  for (const mark of IN_PROGRESS) {
    const path = resolve(root, await run("rev-parse", "--git-path", mark));
    try {
      await access(path);
      return { branch, refuse: "有合併、rebase 或 cherry-pick 正在進行中" };
    } catch {}
  }
  return { branch, refuse: null };
}

const committed = async (run, file) => {
  try {
    return await run("show", `HEAD:./${file}`);
  } catch {
    return null;
  }
};
const items = (kind, data) =>
  kind === "paint"
    ? [...data.lines, ...data.shapes, ...data.texts, ...data.hatches]
    : kind === "edits"
      ? Object.entries(data.edits).map(([id, edit]) => ({ id, ...edit }))
      : kind === "routes"
        ? data.routes
        : data.paths;
/** A few words on how the text differs from what was last committed. */
function summary(kind, before, after) {
  const now = JSON.parse(after);
  let was = [];
  try {
    was = before === null ? [] : items(kind, JSON.parse(before));
  } catch {}
  const old = new Map(was.map((i) => [i.id, JSON.stringify(i)]));
  let added = 0,
    altered = 0;
  for (const item of items(kind, now)) {
    if (!old.has(item.id)) added++;
    else if (old.get(item.id) !== JSON.stringify(item)) altered++;
    old.delete(item.id);
  }
  const total =
    kind === "paint"
      ? `物件 ${items(kind, now).length} 個`
      : kind === "edits"
        ? `修改原有標線 ${items(kind, now).length} 筆`
        : kind === "routes"
          ? `改線區段 ${now.routes.length} 段`
          : `路徑 ${now.paths.length} 條、錨點 ${now.paths.reduce((n, p) => n + p.anchors.length, 0)} 個`;
  return `${before === null ? "新檔案。" : ""}${total}（新增 ${added}、修改 ${altered}、刪除 ${old.size}）`;
}

async function write(target, text) {
  const spare = `${target}.${process.pid}.tmp`;
  await mkdir(dirname(target), { recursive: true });
  try {
    await writeFile(spare, text);
    await rename(spare, target);
  } finally {
    await rm(spare, { force: true });
  }
}

/** What would be saved and committed, without doing either. */
export async function preview({ root, kind, data, git = "git" }) {
  const text = textOf(kind, data),
    file = FILES[kind],
    run = runner(root, git),
    { branch, refuse } = await state(root, run);
  const before = await committed(run, file);
  let disk = null;
  try {
    disk = await readFile(join(root, file), "utf8");
  } catch {}
  // Edits on disk that were never committed are about to be replaced.
  let dirty = false;
  if (disk !== null && disk !== text)
    try {
      dirty =
        (await run("hash-object", "--", file)) !==
        (await run("rev-parse", `HEAD:./${file}`));
    } catch {
      dirty = true;
    }
  return {
    branch,
    file,
    refuse,
    summary: summary(kind, before, text),
    dirty,
  };
}

/** Saves, then commits that one file if the repository may be committed to.
 * `branch`, when given, is the one that was agreed to. */
export async function saveCommit({
  root,
  kind,
  data,
  message,
  branch,
  git = "git",
}) {
  const text = textOf(kind, data),
    file = FILES[kind],
    run = runner(root, git);
  await write(join(root, file), text);
  const now = await state(root, run);
  const kept = (why) => ({
    saved: true,
    committed: false,
    branch: now.branch,
    file,
    message: `已存檔，但未 commit：${why}`,
  });
  if (now.refuse) return kept(now.refuse);
  if (branch !== undefined && branch !== now.branch)
    return kept(`分支已改變（現在是 ${now.branch}）`);
  try {
    let head = null;
    try {
      head = await run("rev-parse", `HEAD:./${file}`);
    } catch {}
    if (head === (await run("hash-object", "--", file)))
      return kept("沒有變更，內容與上次 commit 相同");
    try {
      await run("ls-files", "--error-unmatch", "--", file);
    } catch {
      // git commits only paths it has heard of.
      await run("add", "--intent-to-add", "--", file);
    }
    const words =
      String(message ?? "")
        .replaceAll("\0", "")
        .trim()
        .slice(0, 2000) || MESSAGES[kind];
    await run("commit", "--only", "-m", words, "--", file);
    const hash = await run("rev-parse", "--short", "HEAD");
    return {
      saved: true,
      committed: true,
      branch: now.branch,
      file,
      hash,
      message: `已存檔並 commit ${hash}（分支 ${now.branch}，未推送）`,
    };
  } catch (e) {
    return kept(`git commit 失敗：${(e.output ?? e.message).slice(0, 500)}`);
  }
}

/** Serves /preview, /commit and /load to this machine's own page. */
export function saveHandler({ root, git = "git" }) {
  // One at a time: two commits at once would trip over git's lock.
  let queue = Promise.resolve();
  return (req, res) => {
    const end = (status, body) => {
      res.writeHead(status, {
        "content-type": "application/json",
        "cache-control": "no-store",
        connection: "close",
      });
      res.end(JSON.stringify({ ok: status === 200, ...body }));
    };
    const route = req.url.split("?")[0],
      { host = "", origin } = req.headers,
      site = req.headers["sec-fetch-site"],
      reading = route === "/load";
    if (
      !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
        req.socket.remoteAddress,
      ) ||
      !LOCAL.test(host) ||
      (origin && origin !== `http://${host}` && origin !== `https://${host}`) ||
      (!origin && !reading) ||
      (site && site !== "same-origin") ||
      // A header of its own cannot be sent across origins without asking.
      req.headers["x-fuji-editor"] !== "1"
    )
      return end(403);
    if (!["/preview", "/commit", "/load"].includes(route)) return end(404);
    if (req.method !== (reading ? "GET" : "POST")) return end(405);
    if (reading)
      return void (async () => {
        const target = join(root, FILES.anchors);
        try {
          const [text, info] = await Promise.all([
            readFile(target, "utf8"),
            stat(target),
          ]);
          end(200, { text, modified: info.mtimeMs, file: FILES.anchors });
        } catch (e) {
          if (e.code === "ENOENT") end(200, { text: null });
          else end(500, { message: e.message });
        }
      })();
    if (!/^application\/json\b/.test(req.headers["content-type"] ?? ""))
      return end(415);
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size <= MOST) chunks.push(chunk);
    });
    req.on("end", () => {
      if (size > MOST) return end(413);
      let asked;
      try {
        asked = JSON.parse(Buffer.concat(chunks));
        textOf(asked.kind, asked.data);
      } catch (e) {
        return end(400, { message: e.message });
      }
      const { kind, data, message, branch } = asked,
        act = route === "/preview" ? preview : saveCommit;
      queue = queue.then(async () => {
        try {
          end(200, await act({ root, git, kind, data, message, branch }));
        } catch (e) {
          end(500, { message: e.message });
        }
      });
    });
  };
}

export function saveCommitPlugin() {
  const root = fileURLToPath(new URL("..", import.meta.url));
  return {
    name: "save-commit",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__save", saveHandler({ root }));
    },
    // The game reads the AI routes: saving them must not reload the editor
    // under its feet. The next load reads the new file.
    handleHotUpdate({ file, server, modules }) {
      if (resolve(file) !== resolve(root, FILES.routes)) return;
      for (const module of modules) server.moduleGraph.invalidateModule(module);
      return [];
    },
  };
}
