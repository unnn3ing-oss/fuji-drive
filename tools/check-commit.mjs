// "存檔加本機 commit": the dev server's handler against throwaway
// repositories. Nothing here writes to or commits in this repository.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, request } from "node:http";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
registerHooks({
  resolve: (name, context, next) =>
    next(/^\.{1,2}\/[a-z0-9/]+$/i.test(name) ? name + ".ts" : name, context),
});
const { saveHandler, saveCommit, FILES } = await import("./save-commit.mjs");
const P = await import("../src/paintdata.ts");
const M = await import("../src/anchor/model.ts");
const R = await import("../src/airoutesdata.ts");

// The suite must not leave a mark on the repository it runs in.
const here = () => {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { stdio: "pipe" }) + "";
  } catch {
    return "";
  }
};
const headHere = here();

const PAINT = "src/road-data/north-paint.json",
  ANCHORS = "src/road-data/road-anchors.json";
assert.deepEqual(
  { paint: FILES.paint, anchors: FILES.anchors },
  { paint: PAINT, anchors: ANCHORS },
);
const paint = P.validate(JSON.parse(readFileSync(PAINT, "utf8")));
const changed = P.remove(paint, [paint.lines[0].id]);

const clean = { ...process.env };
for (const k of Object.keys(clean)) if (k.startsWith("GIT_")) delete clean[k];
const made = [];
function repo(branch = "work") {
  const root = mkdtempSync(join(tmpdir(), "save-"));
  made.push(root);
  const git = (...args) =>
    execFileSync("git", ["-C", root, ...args], {
      env: clean,
      stdio: "pipe",
    }).toString();
  git("init", "-q", "-b", branch);
  git("config", "user.name", "Test");
  git("config", "user.email", "test@localhost");
  git("config", "commit.gpgsign", "false");
  const put = (file, text) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  put(PAINT, P.serialise(paint));
  put("staged.txt", "one");
  put("edited.txt", "one");
  git("add", ".");
  git("commit", "-qm", "start");
  // The owner's own work in hand.
  put("staged.txt", "two");
  git("add", "staged.txt");
  put("edited.txt", "two");
  put("new.txt", "mine");
  const read = (file) => readFileSync(join(root, file), "utf8");
  const status = () =>
    git("status", "--porcelain", "--untracked-files=all")
      .split("\n")
      .filter(Boolean)
      .sort();
  const commits = () => Number(git("rev-list", "--count", "HEAD"));
  return { root, git, put, read, status, commits };
}
const MINE = [" M edited.txt", "?? new.txt", "M  staged.txt"];
const save = (r, data = changed, more = {}) =>
  saveCommit({ root: r.root, kind: "paint", data, ...more });

// Only the editor's own file is committed; the owner's work stays as it was.
{
  const r = repo();
  const out = await save(r, changed, { message: "-m 測試\n第二行" });
  assert.equal(out.saved, true);
  assert.equal(out.committed, true, out.message);
  assert.equal(out.hash, r.git("rev-parse", "--short", "HEAD").trim());
  assert.equal(r.git("show", "--name-only", "--format=", "HEAD").trim(), PAINT);
  assert.match(r.git("log", "-1", "--format=%B"), /^-m 測試\n第二行/);
  assert.deepEqual(r.status(), MINE);
  assert.equal(r.read(PAINT), P.serialise(changed));
  // The same again: nothing to commit, and no empty commit.
  const again = await save(r);
  assert.deepEqual([again.saved, again.committed], [true, false]);
  assert.match(again.message, /沒有變更/);
  assert.equal(r.commits(), 2);
  // A file that was never committed yet.
  const first = await saveCommit({
    root: r.root,
    kind: "anchors",
    data: M.sample(),
  });
  assert.equal(first.committed, true, first.message);
  assert.equal(
    r.git("show", "--name-only", "--format=", "HEAD").trim(),
    ANCHORS,
  );
  assert.deepEqual(r.status(), MINE);
  assert.equal(r.read(ANCHORS), M.serialise(M.sample()));
}
// The AI routes: their own file alone is written and committed, checked first.
{
  const ROUTES = "src/road-data/ai-routes.json";
  assert.equal(FILES.routes, ROUTES);
  const r = repo();
  const route = {
    id: "r1",
    lane: "ramp21",
    from: [0, 0],
    to: [10, 0],
    anchors: [
      { id: "a", p: [0, 0], in: null, out: [3, 0], mode: "smooth" },
      { id: "b", p: [10, 0], in: [-3, 0], out: null, mode: "smooth" },
    ],
    base: [
      [0, 0],
      [10, 0],
    ],
    length: 10,
  };
  const data = { version: 1, routes: [route] };
  const commit = (d) => saveCommit({ root: r.root, kind: "routes", data: d });
  for (const bad of [
    M.sample(),
    { version: 1, routes: [{ ...route, to: [11, 0] }] },
    { version: 1, routes: [{ ...route, base: [] }] },
  ])
    await assert.rejects(commit(bad));
  assert(!existsSync(join(r.root, ROUTES)));
  const out = await commit(data);
  assert.equal(out.committed, true, out.message);
  assert.equal(
    r.git("show", "--name-only", "--format=", "HEAD").trim(),
    ROUTES,
  );
  assert.equal(r.read(ROUTES), R.serialise(data));
  assert.equal(r.read(PAINT), P.serialise(paint));
  assert.deepEqual(r.status(), MINE);
  assert.match((await commit(data)).message, /沒有變更/);
}
// Saved but not committed, with the reason.
const refused = async (r, reason, options = {}) => {
  const before = r.commits();
  const out = await save(r, changed, options);
  assert.deepEqual([out.saved, out.committed], [true, false], out.message);
  assert.match(out.message, reason);
  assert.match(out.message, /已存檔/);
  assert.equal(r.read(PAINT), P.serialise(changed), "not saved");
  assert.equal(r.commits(), before);
};
await refused(repo("main"), /main/);
{
  const r = repo();
  r.git("checkout", "-q", "--detach");
  await refused(r, /detached HEAD/);
}
for (const mark of ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD"]) {
  const r = repo();
  writeFileSync(join(r.root, ".git", mark), r.git("rev-parse", "HEAD"));
  await refused(r, /進行中/);
}
for (const mark of ["rebase-merge", "rebase-apply"]) {
  const r = repo();
  mkdirSync(join(r.root, ".git", mark));
  await refused(r, /進行中/);
}
await refused(repo(), /git 無法使用/, { git: "no-such-git-here" });
{
  const r = repo();
  r.put(".git/hooks/pre-commit", "#!/bin/sh\necho 擋下 >&2\nexit 1\n");
  chmodSync(join(r.root, ".git/hooks/pre-commit"), 0o755);
  await refused(r, /commit 失敗.*擋下/s);
}
// The branch changed between the question and the answer.
await refused(repo(), /分支已改變/, { branch: "other" });

// Content that does not pass the import checks is never written.
{
  const r = repo();
  for (const [kind, data] of [
    ["paint", { version: 1 }],
    ["anchors", { schemaVersion: 2 }],
    ["other", M.sample()],
  ])
    await assert.rejects(saveCommit({ root: r.root, kind, data }));
  assert.equal(r.read(PAINT), P.serialise(paint));
  assert(!existsSync(join(r.root, ANCHORS)));
}

// Over HTTP: this machine and this page only.
{
  const r = repo();
  const server = createServer(saveHandler({ root: r.root }));
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address(),
    origin = `http://127.0.0.1:${port}`;
  const send = (path, { method = "POST", headers = {}, body } = {}) =>
    new Promise((done, fail) => {
      const req = request(
        { host: "127.0.0.1", port, path, method, headers },
        (res) => {
          let text = "";
          res.on("data", (c) => (text += c));
          res.on("end", () =>
            done({ status: res.statusCode, ...JSON.parse(text) }),
          );
        },
      );
      req.on("error", fail);
      req.end(body);
    });
  const good = {
    "content-type": "application/json",
    "x-fuji-editor": "1",
    origin,
  };
  const body = JSON.stringify({ kind: "paint", data: changed });
  for (const [headers, status] of [
    [{ ...good, origin: "http://evil.example" }, 403],
    [{ ...good, origin: "http://localhost:1" }, 403],
    [{ ...good, origin: undefined }, 403],
    [{ ...good, host: "evil.example" }, 403],
    [{ ...good, "x-fuji-editor": undefined }, 403],
    [{ ...good, "sec-fetch-site": "cross-site" }, 403],
    [{ ...good, "content-type": "text/plain" }, 415],
  ]) {
    const h = Object.fromEntries(
      Object.entries(headers).filter(([, v]) => v !== undefined),
    );
    assert.equal(
      (await send("/commit", { headers: h, body })).status,
      status,
      JSON.stringify(headers),
    );
  }
  assert.equal(
    (await send("/commit", { method: "GET", headers: good })).status,
    405,
  );
  assert.equal(
    (await send("/commit", { headers: good, body: "no" })).status,
    400,
  );
  assert.equal(
    (await send("/commit", { headers: good, body: " ".repeat(6e6) })).status,
    413,
  );
  assert.equal(r.read(PAINT), P.serialise(paint));
  assert.equal(r.commits(), 1);
  // What the question before saving shows.
  const asked = await send("/preview", { headers: good, body });
  assert.equal(asked.status, 200);
  assert.deepEqual([asked.branch, asked.file], ["work", PAINT]);
  assert.match(asked.summary, /刪除 1/);
  assert.equal(asked.refuse, null);
  assert.equal(r.read(PAINT), P.serialise(paint), "asking wrote");
  r.put(PAINT, P.serialise(paint) + " ");
  assert.equal(
    (await send("/preview", { headers: good, body })).dirty,
    true,
    "an edit on disk is warned of",
  );
  const done = await send("/commit", { headers: good, body });
  assert.equal(done.committed, true, done.message);
  assert.deepEqual(r.status(), MINE);
  // The saved anchors file, as the editor reads it on opening.
  const load = () =>
    send("/load", {
      method: "GET",
      headers: { "x-fuji-editor": "1" },
    });
  assert.equal((await load()).text, null);
  r.put(ANCHORS, M.serialise(M.sample()));
  const got = await load();
  assert.equal(got.text, M.serialise(M.sample()));
  assert(got.modified > 0);
  assert.equal((await send("/load", { method: "GET" })).status, 403);
  server.close();
}
for (const root of made) rmSync(root, { recursive: true, force: true });
assert.equal(here(), headHere, "this repository was committed to");
console.log("save and commit ok");
