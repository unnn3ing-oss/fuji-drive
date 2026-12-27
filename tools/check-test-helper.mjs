// The test helper (scripts/test-helper): real git in a temporary folder, with the
// slow commands (npm, preview, tests) replaced by small node programs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHelper } from "../scripts/test-helper/core.mjs";
import { createApp } from "../scripts/test-helper/server.mjs";

const temp = mkdtempSync(join(tmpdir(), "test-helper-"));
const clean = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")),
);
const git = (cwd, ...args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    env: clean,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

// origin, the person's folder, and another person pushing to origin
const origin = join(temp, "origin.git"),
  other = join(temp, "other"),
  root = join(temp, "mine");
execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
git(temp, "clone", "-q", origin, other);
const commit = (version, name) => {
  writeFileSync(join(other, "package.json"), JSON.stringify({ version }));
  writeFileSync(join(other, name), version);
  git(other, "add", "-A");
  git(other, "commit", "-qm", `${version} ${name}`);
};
commit("1.0.0", "a.txt");
git(other, "push", "-q", "origin", "HEAD:main");
git(other, "checkout", "-qb", "work");
commit("1.0.1", "b.txt");
git(other, "push", "-q", "origin", "work");
git(temp, "clone", "-q", origin, root);
writeFileSync(join(root, "a.txt"), "my own edit");

const node = (code) => [process.execPath, ["-e", code]];
const preview = (dir, port) =>
  node(
    `require('http').createServer((q,r)=>r.end('ok')).listen(${port},'127.0.0.1')`,
  );
const commands = (test) => ({
  prepare: () => [["prepare", ...node("console.log('prepared')")]],
  preview,
  chromium: () => node("console.log('/fake/chromium')"),
  test: () => node(test),
});
const run = async (helper, branch = "work") => {
  const lines = [];
  const result = await helper.test((l) => lines.push(l), { branch });
  return { ...result, lines };
};
const running = join(temp, "preview.url");
const passing = `
  const fs=require('fs');
  console.log('chromium',process.env.CHROMIUM,'file',fs.readFileSync('b.txt','utf8'));
  fs.writeFileSync(${JSON.stringify(running)},process.env.URL);
  fetch(process.env.URL).then(r=>r.text()).then(t=>{if(t!=='ok')process.exit(2)})`;

// status: the branch, its version, and nothing may be deployed untested
let helper = createHelper({ root, commands: commands(passing) });
let s = await helper.status({ branch: "work" });
assert.equal(s.branch, "work");
assert.equal(s.version, "1.0.1");
assert.ok(s.branches.includes("work") && !s.branches.includes("main"));
assert.equal(s.canDeploy, false);

// a passing run uses the branch's files, leaves the person's folder alone,
// and stops the preview it started
let r = await run(helper);
assert.equal(r.ok, true, r.lines.join("\n") + r.message);
assert.ok(r.lines.some((l) => l.includes("chromium /fake/chromium file 1.0.1")));
assert.equal(readFileSync(join(root, "a.txt"), "utf8"), "my own edit");
assert.equal(git(root, "branch", "--show-current"), "main");
await assert.rejects(fetch(readFileSync(running, "utf8")));
s = await helper.status({ branch: "work" });
assert.equal(s.canDeploy, true, s.deployReason);
assert.match(s.compareUrl, /compare\/main\.\.\.work/);

// a new commit on the branch voids the pass
commit("1.0.2", "b.txt");
git(other, "push", "-q", "origin", "work");
s = await helper.status({ branch: "work" });
assert.equal(s.version, "1.0.2");
assert.equal(s.canDeploy, false);

// a failing run is reported as such and records no pass
helper = createHelper({ root, commands: commands("process.exit(3)") });
r = await run(helper);
assert.equal(r.ok, false);
assert.match(r.message, /3/);
assert.equal((await helper.status({ branch: "work" })).canDeploy, false);

// a branch behind main may not be deployed even when it passes
git(other, "checkout", "-qb", "newer", "origin/main");
commit("1.1.0", "c.txt");
git(other, "push", "-q", "origin", "newer:main");
helper = createHelper({ root, commands: commands("") });
assert.equal((await run(helper)).ok, true);
s = await helper.status({ branch: "work" });
assert.equal(s.canDeploy, false);
assert.match(s.deployReason, /main/);

// cancelling stops the test and the preview
helper = createHelper({
  root,
  commands: commands(
    `require('fs').writeFileSync(${JSON.stringify(running)},process.env.URL);
     setInterval(()=>{},1000)`,
  ),
});
rmSync(running);
const pending = run(helper);
while (!existsSync(running)) await new Promise((d) => setTimeout(d, 50));
helper.cancel();
r = await pending;
assert.equal(r.ok, false);
assert.match(r.message, /取消/);
await assert.rejects(fetch(readFileSync(running, "utf8")));

// only branches that origin has; a folder that is not the helper's is not touched
r = await run(helper, "--detach");
assert.equal(r.ok, false);
const elsewhere = join(temp, "second");
git(temp, "clone", "-q", origin, elsewhere);
mkdirSync(`${elsewhere}-test-run`);
writeFileSync(join(`${elsewhere}-test-run`, "keep"), "1");
r = await run(createHelper({ root: elsewhere, commands: commands("") }));
assert.equal(r.ok, false);
assert.ok(existsSync(join(`${elsewhere}-test-run`, "keep")));

// a pass is withdrawn when the same commit later fails
helper = createHelper({ root, commands: commands("") });
assert.equal((await run(helper)).ok, true);
const passed = async () => (await helper.status({ branch: "work" })).passed;
assert.equal(await passed(), true);
helper = createHelper({ root, commands: commands("process.exit(1)") });
await run(helper);
assert.equal(await passed(), false);

// a second helper on the same project may not test while one is testing
rmSync(running);
const slow = createHelper({
  root,
  commands: commands(
    `require('fs').writeFileSync(${JSON.stringify(running)},'x');
     process.on('SIGTERM',()=>{});setInterval(()=>{},1000)`,
  ),
  grace: 500,
});
const first = run(slow);
while (!existsSync(running)) await new Promise((d) => setTimeout(d, 50));
r = await run(createHelper({ root, commands: commands("") }));
assert.equal(r.ok, false);
assert.match(r.message, /另一個/);

// a test that ignores being asked to stop is killed, and stop() waits for it
await new Promise((d) => setTimeout(d, 300));
await slow.stop();
assert.equal((await first).ok, false);
assert.equal((await run(createHelper({ root, commands: commands("") }))).ok, true);

// cancelled while still fetching: the folder is never set up
const third = join(temp, "third");
git(temp, "clone", "-q", origin, third);
helper = createHelper({ root: third, commands: commands("") });
const early = run(helper);
helper.cancel();
assert.equal((await early).ok, false);
assert.equal(existsSync(helper.work), false);
assert.equal((await run(helper)).ok, true);

// the page's server: wrong token and wrong host are refused
const app = createApp({ helper });
await app.listen(0);
const url = new URL(app.url());
assert.equal((await fetch(app.url())).status, 200);
assert.equal((await fetch(url.origin + "/?t=no")).status, 403);
assert.equal((await fetch(url.origin + "/api/status")).status, 403);
app.server.close();

rmSync(temp, { recursive: true, force: true });
console.log("test helper ok");
