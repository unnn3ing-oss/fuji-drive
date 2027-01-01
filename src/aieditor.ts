// The AI route editor (?editor=ai): the lanes the cars drive, seen from above,
// a run of the real traffic model over them, and stretches of them redrawn by
// hand with the anchor tools. Loaded only when asked for. Routes are applied by
// airoutes.ts, the same as in the game, and judged by lanecheck.ts.
import { applyRoutes, MARGIN, nearestOn } from "./airoutes";
import * as A from "./airoutesdata";
import { addAnchor, makeRoute, violationRun } from "./airouteedit";
import { Controller, type Tool } from "./anchor/controller";
import * as M from "./anchor/model";
import { roadSurface, toScreen, toWorld, zoomAt, type XZ } from "./editorview";
import { editorTabs } from "./editortabs";
import { INTERCHANGE } from "./interchange";
import { buildFlow, buildRoads, projectRoutes } from "./lanebuild";
import { faultLog, lanePaint, oneWay, paintAlong, sampleOf } from "./lanecheck";
import { PaintPen } from "./paintpen";
import * as H from "./paintdata";
import { deck } from "./rampway";
import { NORTH } from "./rules";
import { placeOn } from "./traffic";

/** Places to go to; the view opens on the first. */
const PLACES = [
  { name: "美術館一帶", cx: 1975, cz: 255, scale: 4 },
  { name: "大橋北端路口", cx: 1625, cz: 535, scale: 5 },
  { name: "大橋南端路口", cx: 1052, cz: 1290, scale: 5 },
  { name: "全地圖", cx: -400, cz: 450, scale: 0.15 },
];
const HUES = [
  "#45d7ff",
  "#ff9f45",
  "#7dff6b",
  "#ff6bd5",
  "#ffe14d",
  "#b48cff",
  "#ff6b6b",
  "#4dffd2",
];
const FAULTS: Record<string, string> = {
  "a car swings round": "車身急轉",
  "against a painted arrow": "逆著地面箭頭",
  "southbound on the one-way S-curve": "在單向 S 彎往南逆向",
  "turns too sharply": "轉彎太急",
};
/** The words of lanecheck.ts, for the player. */
function words(what: string) {
  if (FAULTS[what]) return FAULTS[what];
  if (what.startsWith("over the middle")) return "越過道路中線";
  if (what.startsWith("ran the red")) return "闖紅燈";
  if (what.startsWith("ran the stop line")) return "未停就越過停止線";
  if (what.startsWith("on zone") || what.startsWith("on south zone"))
    return "壓到槽化線";
  if (what.startsWith("on island")) return "壓到分隔島";
  if (what.includes("hatching")) return "壓到斜紋區";
  if (what.startsWith("on ")) return "壓到實線";
  return what;
}

export async function run() {
  document.title = "AI 路線編輯器 · Fuji Drive";
  document.body.innerHTML = `
<div id="ed" class="ai">
  <header>
    <b>AI 路線編輯器</b><span id="ai-source"></span>
    <span class="group">
      <button id="ai-play">執行</button>
      <button id="ai-step">單步 0.1 秒</button>
      <button id="ai-reset">重新開始</button>
      <select id="ai-speed" aria-label="模擬速度"><option value="1">1×</option><option value="4">4×</option><option value="10">10×</option></select>
      <button id="ai-first">跳到第一次違規</button>
      <span id="ai-clock">0.0 秒</span>
    </span>
    <span class="group">
      <button id="ai-stretch">選取區段</button>
      <button data-curve="direct" title="A">直接選取</button>
      <button data-curve="insert" title="+">新增錨點</button>
      <button data-curve="remove" title="−">刪除錨點</button>
      <button id="ai-undo">復原</button><button id="ai-redo">重做</button>
    </span>
    <select id="ai-go" aria-label="跳到地點">
      <option value="">跳到…</option>${PLACES.map(
        (p, i) => `<option value="${i}">${p.name}</option>`,
      ).join("")}
    </select>
    <a class="drive" id="ai-drive" href="./?airoutes=draft">用草稿試駕</a>
    <a href="./">回到遊戲</a>
  </header>
  <canvas id="ai-map" tabindex="0" aria-label="AI 車道俯視畫布"></canvas>
  <aside>
    <section>
      <h3>車道</h3>
      <select id="ai-lane" aria-label="車道"></select>
      <p id="ai-car">點一下車子查看車道、里程與速度。</p>
    </section>
    <section>
      <h3>改過的區段</h3>
      <ul id="ai-routes"></ul>
    </section>
    <section>
      <h3>檢查 <span id="ai-count"></span></h3>
      <ul id="ai-problems"></ul>
    </section>
    <section>
      <h3>儲存</h3>
      <p>每次修改都會自動暫存在這台裝置的這個瀏覽器。</p>
      ${import.meta.env.DEV ? '<button id="ai-commit" title="寫入 src/road-data/ai-routes.json 並只 commit 這個檔案；不推送">存檔＋本機 commit</button>' : ""}
      <button id="ai-export">匯出 JSON</button>
      <label class="file">匯入 JSON<input id="ai-import" type="file" accept=".json,application/json" /></label>
      <button id="ai-discard">丟棄草稿</button>
      <p id="ai-message" role="status"></p>
    </section>
    <section>
      <h3>操作</h3>
      <p>「選取區段」後在同一車道上點起點與終點（兩端各要距車道端點 ${MARGIN} 公尺以上）。起訖點固定，拖曳中間的錨點或把手改線；Delete 刪除錨點，方向鍵移動 0.1 公尺（Shift 1 公尺），⌘／Ctrl＋Z 復原、加 Shift 重做。</p>
      <p>高度沿用原車道；只能改既有車道的路徑，不能新增車道或改路口連接。</p>
      <p>滾輪縮放，拖曳空白處或按住空白鍵拖曳平移。重疊的車道與車子可再點一次換下一個。</p>
    </section>
  </aside>
  <footer><span id="ai-hint"></span></footer>
</div>`;
  editorTabs("ai");
  const $ = <T extends HTMLElement = HTMLButtonElement>(id: string) =>
    document.getElementById(id) as unknown as T;
  const canvas = $<HTMLCanvasElement>("ai-map"),
    g = canvas.getContext("2d")!;
  const say = (text: string) => ($("ai-message").textContent = text);

  // --- The road, the paint and the draft ------------------------------------

  const [map, profile, survey, align] = await Promise.all(
    ["world.json", "profile.json", "ring-survey.json", "ring-align.json"].map(
      async (name) => {
        const res = await fetch(new URL(name, location.href));
        if (!res.ok) throw new Error(`${name}：HTTP ${res.status}`);
        return res.json();
      },
    ),
  ).catch((e) => {
    say(`道路資料載入失敗：${e.message}`);
    throw e;
  });
  const roads = buildRoads(map, profile, survey.stretches, align);
  const paint = lanePaint(roads);
  /** The lanes as built, without any route: what stretches are chosen on. */
  const base = buildFlow(roads, []);

  let storageFailed = false;
  const read = A.readDraft({ getItem: (k) => localStorage.getItem(k) });
  if (read.broken) {
    // Never written over: it is set aside first.
    try {
      localStorage.setItem(A.ASIDE, read.text ?? "");
      say("瀏覽器裡的草稿無法讀取，已另存備份，改開專案檔。");
    } catch {
      storageFailed = true;
    }
  }
  let saved: A.Routes = { version: 1, routes: projectRoutes() };
  let hasDraft = !!read.data;
  let history = H.history<A.Routes>(read.data ?? saved);
  const data = () => history.now;

  let flow = base,
    lineCache: [string, XZ[]][] = [],
    chosen: string | undefined, // lane id
    active: string | undefined, // route id
    car: number | undefined,
    picking: { lane: string; at: number }[] | undefined,
    playing = false,
    space = false,
    violation: { p: number[]; text: string } | undefined,
    pan: { from: XZ; cx: number; cz: number } | undefined;
  const view = { cx: PLACES[0].cx, cz: PLACES[0].cz, scale: PLACES[0].scale };
  const pen = new PaintPen();
  const tools: Controller = pen.c;
  tools.view = view;
  tools.snapOn = false;
  tools.setTool("direct");
  const route = () => data().routes.find((r) => r.id === active);

  // --- The lanes and the check ----------------------------------------------

  type Entry = {
    kind: "conflict" | "reject" | "warn";
    text: string;
    at?: XZ;
    id?: string;
  };
  let problems: Entry[] = [],
    run = 0;
  const sampled = () =>
    (lineCache = Object.values(flow.lanes).map((l) => [
      l.id,
      sampleOf(l) as XZ[],
    ]));
  /** A new run of the traffic with the draft, and what is wrong with it. */
  function rebuild() {
    run++;
    playing = false;
    violation = undefined;
    car = undefined;
    flow = buildFlow(roads, data().routes, true);
    clock = 0;
    sampled();
    const name = (id: string) => {
      const r = data().routes.find((x) => x.id === id);
      return `${id}（${r?.lane}）`;
    };
    problems = flow.problems.map((p) => ({
      kind: p.kind,
      id: p.id,
      at: p.at,
      text: `${name(p.id)}：${p.reason}`,
    }));
    // What else the redrawn stretches touch: warnings.
    for (const made of flow.applied) {
      const l = flow.lanes[made.lane];
      const pts = sampleOf(
        l,
        Math.max(0, made.from - 4),
        Math.min(l.at.at(-1)!, made.to + 4),
      );
      const { faults, fault } = faultLog(paint);
      paintAlong(paint, [[made.lane, pts]], fault);
      oneWay({ ...paint, oneWay: [] }, [[made.lane, pts]], fault);
      for (const f of faults)
        if (f.what !== "against a painted arrow")
          problems.push({
            kind: "warn",
            id: made.id,
            at: f.p as XZ,
            text: `${name(made.id)}：${words(f.what)}`,
          });
    }
    panels();
    redraw();
  }

  function store() {
    try {
      localStorage.setItem(A.DRAFT, A.serialise(data()));
      hasDraft = true;
      storageFailed = false;
    } catch (e: any) {
      storageFailed = true;
      say(`無法暫存到瀏覽器（${e.message}），請匯出 JSON 保存`);
    }
  }
  /** Takes a new draft into the history and keeps it in the browser. */
  function change(next: A.Routes) {
    try {
      A.validate(next);
    } catch (e: any) {
      say(e.message);
      return syncTools(true);
    }
    history = H.commit(history, next);
    settle();
  }
  function settle() {
    if (!route()) active = undefined;
    store();
    syncTools();
    rebuild();
  }

  // --- The anchor tools on the route being edited ---------------------------

  let held = "";
  function syncTools(force = false) {
    const r = route();
    const text = JSON.stringify(r?.anchors ?? null);
    if (text === held && !force) return;
    held = text;
    const anchors = tools.state.anchors;
    tools.load({
      ...M.empty(),
      paths: r
        ? [{ id: r.id, closed: false, anchors: r.anchors as M.Anchor[] }]
        : [],
    });
    tools.history.now = {
      ...tools.state,
      anchors: anchors.filter((id) => M.locate(tools.state.doc, id)),
    };
  }
  /** Whatever the tools have done goes into the route, if its ends are still
   * where they were. */
  function take() {
    if (tools.pending) tools.finish();
    if (tools.drag) return redraw();
    const r = route();
    if (!r) return redraw();
    const paths = tools.state.doc.paths,
      path = paths[0];
    if (JSON.stringify(path?.anchors) === held) {
      if (tools.message) say(tools.message);
      return redraw();
    }
    const same = (p: number[], q: number[]) =>
      Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-6;
    if (
      paths.length !== 1 ||
      path.closed ||
      !same(path.anchors[0].p, r.from) ||
      !same(path.anchors.at(-1)!.p, r.to)
    ) {
      say("起訖點固定不能移動或刪除");
      syncTools(true);
      return redraw();
    }
    const anchors = path.anchors.map(({ locked, ...a }) => a);
    change({
      version: 1,
      routes: data().routes.map((x) => (x.id === r.id ? { ...x, anchors } : x)),
    });
  }

  // --- Choosing a stretch ---------------------------------------------------

  /** Lanes within 8 pixels of a place on the screen, nearest first. */
  function lanesAt([x, z]: XZ) {
    const reach = 8 / view.scale;
    return lineCache
      .map(([id, pts]) => {
        let d = Infinity;
        for (const p of pts) d = Math.min(d, Math.hypot(p[0] - x, p[1] - z));
        return { id, d };
      })
      .filter((l) => l.d < reach)
      .sort((a, b) => a.d - b.d)
      .map((l) => l.id);
  }
  function pickPoint(at: XZ) {
    const near = lanesAt(at);
    const id = picking!.length
      ? picking![0].lane
      : chosen && near.includes(chosen)
        ? chosen
        : near[0];
    const l = id ? base.lanes[id] : undefined;
    if (!l || !near.includes(id!))
      return say(
        picking!.length ? `終點要在同一車道（${id}）上` : "請點在車道上",
      );
    const { s, gap } = nearestOn(placeOn, l, at);
    if (gap > 12 / view.scale + 1) return say("這裡是改過的線；請點在原車道上");
    if (s < MARGIN || s > l.at.at(-1)! - MARGIN)
      return say(`離車道端點太近（至少 ${MARGIN} 公尺）`);
    chosen = id;
    picking!.push({ lane: id!, at: s });
    if (picking!.length < 2) return (panels(), redraw());
    const [a, b] = picking!.map((p) => p.at).sort((p, q) => p - q);
    picking = [];
    if (b - a < MARGIN)
      return (say(`區段太短（至少 ${MARGIN} 公尺）`), redraw());
    let n = 1;
    while (data().routes.some((r) => r.id === `r${n}`)) n++;
    const made = makeRoute(`r${n}`, l, a, b);
    const probe = applyRoutes(
      { [l.id]: { ...l } },
      [...data().routes.filter((r) => r.lane === l.id), made],
      placeOn,
      roads.ring,
      true,
    );
    if (probe.problems.some((p) => p.id === made.id && p.kind === "conflict"))
      return (say("和同一車道已改過的區段重疊"), redraw());
    picking = undefined;
    active = made.id;
    say("已選取區段，拖曳錨點或把手改線。");
    change({ version: 1, routes: [...data().routes, made] });
  }

  // --- Drawing ---------------------------------------------------------------

  const size = (): XZ => [canvas.clientWidth, canvas.clientHeight];
  const screen = (p: XZ): XZ => toScreen(view, ...size(), p);
  const world = (p: XZ): XZ => toWorld(view, ...size(), p);
  const poly = (path: Path2D, pts: number[][], close = false) => {
    pts.forEach(([x, z], i) => (i ? path.lineTo(x, z) : path.moveTo(x, z)));
    if (close) path.closePath();
  };
  const ground = new Path2D(),
    white = new Path2D(),
    orange = new Path2D(),
    zones = new Path2D(),
    ramp = new Path2D(),
    lake = new Path2D();
  poly(lake, map.lake, true);
  for (const q of roadSurface(map, profile, survey.stretches, align).quads)
    poly(ground, q, true);
  const side = (w: number) =>
    roads.bridge.pts.map((p, i) => [
      p.x + roads.bridge.side[i].x * w,
      p.z + roads.bridge.side[i].z * w,
    ]);
  poly(ground, [...side(4), ...side(-4).reverse()], true);
  poly(ground, NORTH.paving, true);
  poly(ground, INTERCHANGE.outline, true);
  const along = (w: number) =>
    Array.from({ length: 112 }, (_, i) => {
      const p = deck(50 + i * 2, w);
      return [p.x, p.z];
    });
  poly(ramp, [...along(3), ...along(-3).reverse()], true);
  for (const [a, b, , what] of paint.solid)
    if (!what.startsWith("unpainted"))
      poly(/centre|orange/.test(what) ? orange : white, [a, b]);
  for (const { points } of INTERCHANGE.paint.lines) poly(white, points);
  for (const [, outline] of paint.zones) poly(zones, outline, true);

  let pending = false;
  const redraw = () => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(draw);
  };
  const hue = (id: string) =>
    HUES[Object.keys(base.lanes).indexOf(id) % HUES.length];
  function arrowHead([x, y]: XZ, dx: number, dy: number, r: number) {
    const l = Math.hypot(dx, dy) || 1,
      [u, v] = [dx / l, dy / l];
    g.beginPath();
    g.moveTo(x + u * r, y + v * r);
    g.lineTo(x - u * r - v * r * 0.8, y - v * r + u * r * 0.8);
    g.lineTo(x - u * r + v * r * 0.8, y - v * r - u * r * 0.8);
    g.fill();
  }
  function draw() {
    pending = false;
    const dpr = devicePixelRatio,
      [w, h] = size();
    if (canvas.width !== Math.round(w * dpr))
      canvas.width = Math.round(w * dpr);
    if (canvas.height !== Math.round(h * dpr))
      canvas.height = Math.round(h * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = "#24333c";
    g.fillRect(0, 0, w, h);
    const [ox, oz] = screen([0, 0]);
    g.translate(ox, oz);
    g.scale(view.scale, view.scale);
    g.fillStyle = "#1d4a5e";
    g.fill(lake);
    g.fillStyle = "#3b3c3e";
    g.fill(ground, "nonzero");
    g.fillStyle = "#6a3f38";
    g.fill(ramp);
    g.lineWidth = Math.max(0.15, 1 / view.scale);
    g.strokeStyle = "#d8d7cf";
    g.stroke(white);
    g.strokeStyle = "#e89a2c";
    g.stroke(orange);
    g.strokeStyle = "#d8d7cf80";
    g.stroke(zones);

    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const inside = ([x, y]: XZ) =>
      x > -40 && y > -40 && x < w + 40 && y < h + 40;
    const every = Math.max(40, Math.round((60 / view.scale) * 2));
    g.font = "bold 12px system-ui";
    const labels: XZ[] = [];
    for (const [id, pts] of lineCache) {
      const on = id === chosen;
      g.strokeStyle = g.fillStyle = hue(id);
      g.lineWidth = on ? 3 : 1.5;
      g.globalAlpha = !chosen || on ? 1 : 0.55;
      g.beginPath();
      pts.forEach((p, i) => {
        const [x, y] = screen(p);
        i ? g.lineTo(x, y) : g.moveTo(x, y);
      });
      g.stroke();
      let labelled = 0;
      for (let i = every >> 1; i < pts.length - 1; i += every) {
        const a = screen(pts[i]),
          b = screen(pts[i + 1]);
        if (!inside(a)) continue;
        arrowHead(a, b[0] - a[0], b[1] - a[1], on ? 7 : 5);
        if (
          labelled < 6 &&
          !labels.some((q) => Math.hypot(q[0] - a[0], q[1] - a[1]) < 60)
        ) {
          g.fillText(id, a[0] + 6, a[1] - 6);
          labels.push(a);
          labelled++;
        }
      }
      // A short lane has its name in the middle.
      const middle = screen(pts[pts.length >> 1] ?? [0, 0]);
      if (!labelled && view.scale > 1.5 && inside(middle))
        g.fillText(id, middle[0] + 6, middle[1] - 6);
      g.globalAlpha = 1;
    }
    for (const [i, c] of flow.cars.entries()) {
      const [x, y] = screen([c.pos.x, c.pos.z]);
      if (!inside([x, y])) continue;
      g.save();
      g.translate(x, y);
      g.rotate(Math.atan2(c.forward.z, c.forward.x));
      const long = Math.max(8, 4.4 * view.scale),
        wide = Math.max(4, 1.8 * view.scale);
      g.fillStyle = i === car ? "#ffd24a" : "#f4f4f4cc";
      g.fillRect(-long / 2, -wide / 2, long, wide);
      g.fillStyle = "#1b2a33";
      g.fillRect(long / 2 - long * 0.22, -wide / 2 + 1, long * 0.14, wide - 2);
      g.restore();
    }
    for (const p of picking ?? []) {
      const { pos } = placeOn(base.lanes[p.lane], p.at);
      const [x, y] = screen([pos.x, pos.z]);
      g.strokeStyle = "#ff4fd8";
      g.lineWidth = 2;
      g.beginPath();
      g.arc(x, y, 7, 0, 7);
      g.stroke();
    }
    if (route()) {
      tools.size = size();
      pen.draw(g);
      // The two ends, which stay.
      g.strokeStyle = "#ff4fd8";
      g.lineWidth = 2;
      for (const p of [route()!.from, route()!.to]) {
        const [x, y] = screen(p);
        g.strokeRect(x - 7, y - 7, 14, 14);
      }
    }
    g.lineWidth = 2;
    for (const p of problems)
      if (p.at) {
        g.strokeStyle = p.kind === "warn" ? "#ffd24a" : "#ff3b3b";
        g.beginPath();
        g.arc(...screen(p.at), 10, 0, 7);
        g.stroke();
      }
    if (violation) {
      g.strokeStyle = "#ff3b3b";
      g.lineWidth = 3;
      g.beginPath();
      g.arc(...screen(violation.p as XZ), 18, 0, 7);
      g.stroke();
      g.fillStyle = "#ff9a9a";
      g.fillText(
        violation.text,
        screen(violation.p as XZ)[0] + 22,
        screen(violation.p as XZ)[1],
      );
    }
  }

  // --- Panels -----------------------------------------------------------------

  let clock = 0;
  function status() {
    $("ai-clock").textContent = `${clock.toFixed(1)} 秒`;
    $("ai-play").textContent = playing ? "暫停" : "執行";
    const c = car === undefined ? undefined : flow.cars[car];
    $("ai-car").textContent = c
      ? `車 ${car}：車道 ${c.lane.id}，里程 ${c.s.toFixed(1)} 公尺，下一段 ${c.plan.id}，時速 ${(c.speed * 3.6).toFixed(0)} 公里`
      : "點一下車子查看車道、里程與速度。";
  }
  const item = (text: string, className = "") => {
    const li = document.createElement("li");
    li.textContent = text;
    li.className = className;
    return li;
  };
  const button = (text: string, act: () => void) => {
    const b = document.createElement("button");
    b.textContent = text;
    b.onclick = () => {
      b.blur();
      act();
    };
    return b;
  };
  const look = (p: XZ, scale = Math.max(view.scale, 8)) => {
    Object.assign(view, { cx: p[0], cz: p[1], scale });
    redraw();
  };
  function panels() {
    $("ai-source").textContent = hasDraft ? "草稿" : "專案檔";
    $("ai-source").className = hasDraft ? "draft" : "";
    const lane = $<HTMLSelectElement>("ai-lane");
    lane.replaceChildren(
      new Option("（未選車道）", ""),
      ...Object.keys(base.lanes).map((id) => new Option(id, id)),
    );
    lane.value = chosen ?? "";
    $("ai-routes").replaceChildren(
      ...(data().routes.length ? data().routes : [undefined]).map((r) => {
        if (!r) return item("尚未修改任何區段");
        const mine = problems.filter((p) => p.id === r.id);
        const conflict = mine.some((p) => p.kind === "conflict"),
          bad = mine.some((p) => p.kind === "reject");
        const li = item(
          `${r.id}　${r.lane}　${r.length.toFixed(0)} 公尺　${
            conflict ? "衝突：未套用" : bad ? "未通過檢查" : "已套用"
          }${r.id === active ? "（編輯中）" : ""}`,
          conflict || bad ? "bad" : "",
        );
        li.append(
          document.createElement("br"),
          button("編輯", () => {
            active = r.id;
            chosen = r.lane;
            picking = undefined;
            syncTools(true);
            panels();
            look(r.from, Math.max(view.scale, 5));
          }),
          button("還原此段", () => {
            if (active === r.id) active = undefined;
            change({
              version: 1,
              routes: data().routes.filter((x) => x.id !== r.id),
            });
            say(`已還原 ${r.id}（可按復原取回）`);
          }),
        );
        return li;
      }),
    );
    const errors = problems.filter((p) => p.kind !== "warn").length;
    $("ai-count").textContent = problems.length
      ? `（錯誤 ${errors}、警告 ${problems.length - errors}）`
      : "";
    $("ai-problems").replaceChildren(
      ...(problems.length ? problems : [undefined]).map((p) => {
        if (!p) return item("沒有發現問題");
        const li = item("");
        const b = button(
          `${p.kind === "warn" ? "警告" : p.kind === "conflict" ? "衝突" : "錯誤"}　${p.text}`,
          () => p.at && look(p.at),
        );
        li.append(b);
        return li;
      }),
    );
    $<HTMLButtonElement>("ai-undo").disabled = !history.past.length;
    $<HTMLButtonElement>("ai-redo").disabled = !history.next.length;
    $<HTMLButtonElement>("ai-discard").disabled = !hasDraft;
    $("ai-stretch").classList.toggle("on", !!picking);
    for (const b of document.querySelectorAll<HTMLButtonElement>(
      "[data-curve]",
    )) {
      b.disabled = !route();
      b.classList.toggle(
        "on",
        !!route() && !picking && b.dataset.curve === tools.tool,
      );
    }
    $("ai-hint").textContent = picking
      ? picking.length
        ? "在同一車道上點終點（Esc 取消）"
        : "在車道上點起點（Esc 取消）"
      : route()
        ? "拖曳錨點或把手改線；粉紅方框是固定的起訖點"
        : "點車道或車子查看；按「選取區段」開始改線";
    status();
  }

  // --- The simulation ---------------------------------------------------------

  const step = (ticks: number) => {
    for (let i = 0; i < ticks; i++) flow.advance(1 / 60, []);
    clock += ticks / 60;
  };
  let last = 0;
  function play(now: number) {
    if (!playing) return;
    step(
      Math.round(Math.min(0.1, (now - last) / 1000) * 60) *
        Number($<HTMLSelectElement>("ai-speed").value),
    );
    last = now;
    status();
    redraw();
    requestAnimationFrame(play);
  }
  function first() {
    playing = false;
    const mine = ++run,
      search = violationRun(roads, paint, data().routes);
    flow = search.flow;
    violation = undefined;
    car = undefined;
    sampled();
    const chunk = () => {
      if (mine !== run) return;
      const found = search.step(120);
      clock = search.time;
      if (found) {
        car = found.car;
        chosen = found.lane in base.lanes ? found.lane : chosen;
        const text = `${found.time.toFixed(1)} 秒　${found.lane}　${words(found.what)}（${found.p[0].toFixed(0)}, ${found.p[1].toFixed(0)}）`;
        violation = { p: found.p, text };
        say(`第一次違規：${text}`);
        panels();
        return look(found.p as XZ);
      }
      if (search.time >= 600) {
        say("模擬 600 秒內沒有違規。");
        return (panels(), redraw());
      }
      say(`尋找違規中…已模擬 ${search.time.toFixed(0)} 秒`);
      status();
      redraw();
      setTimeout(chunk);
    };
    say("尋找違規中…");
    setTimeout(chunk);
  }

  // --- Pointer and keys -----------------------------------------------------

  const local = (e: MouseEvent): XZ => {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const mods = (e: MouseEvent | KeyboardEvent) => ({
    shift: e.shiftKey,
    alt: e.altKey,
  });
  canvas.onpointerdown = (e) => {
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(e.pointerId);
    const at = local(e),
      p = world(at);
    if (e.button !== 0 || space) {
      pan = { from: at, cx: view.cx, cz: view.cz };
      return;
    }
    say("");
    if (picking) return pickPoint(p);
    if (route()) {
      tools.size = size();
      const hit = tools.hit(at);
      if (hit.anchor || hit.handle || hit.segment) {
        tools.down(at, mods(e));
        return take();
      }
    }
    // A car, the next one each time where they overlap; else a lane.
    const cars = flow.cars.flatMap((c, i) => {
      const [x, y] = screen([c.pos.x, c.pos.z]);
      return Math.hypot(x - at[0], y - at[1]) < Math.max(9, 2.5 * view.scale)
        ? [i]
        : [];
    });
    if (cars.length) {
      car = cars[(cars.indexOf(car!) + 1) % cars.length];
      chosen = flow.cars[car].lane.id;
      return (panels(), redraw());
    }
    const near = lanesAt(p);
    if (near.length) {
      chosen = near[(near.indexOf(chosen!) + 1) % near.length];
      return (panels(), redraw());
    }
    pan = { from: at, cx: view.cx, cz: view.cz };
  };
  canvas.onpointermove = (e) => {
    const at = local(e);
    if (pan) {
      view.cx = pan.cx - (at[0] - pan.from[0]) / view.scale;
      view.cz = pan.cz - (at[1] - pan.from[1]) / view.scale;
      return redraw();
    }
    if (route() && !picking) {
      tools.size = size();
      tools.move(at, mods(e));
      redraw();
    }
  };
  canvas.onpointerup = canvas.onpointercancel = (e) => {
    if (pan) return void (pan = undefined);
    if (!tools.drag) return;
    if (e.type === "pointerup") tools.up(local(e), mods(e));
    else tools.cancel();
    take();
  };
  canvas.onwheel = (e) => {
    e.preventDefault();
    zoomAt(view, ...size(), local(e), Math.exp(-e.deltaY * 0.0015), 0.1, 200);
    redraw();
  };
  canvas.oncontextmenu = (e) => e.preventDefault();

  const travel = (to: H.History<A.Routes>) => {
    if (tools.cancel()) return redraw();
    history = to;
    settle();
  };
  const curveTool = (t: Tool) => {
    if (!route()) return;
    picking = undefined;
    tools.setTool(t);
    panels();
    redraw();
  };
  window.addEventListener("keydown", (e) => {
    const field = (e.target as HTMLElement).matches("input,select,textarea");
    if (field || document.querySelector("dialog[open]")) return;
    const key = e.key.toLowerCase(),
      command = e.ctrlKey || e.metaKey;
    if (command && (key === "z" || key === "y")) {
      e.preventDefault();
      return travel(
        key === "y" || e.shiftKey ? H.redo(history) : H.undo(history),
      );
    }
    if (command) return;
    if (key === " ") {
      space = true;
      e.preventDefault();
    } else if (key === "a") curveTool("direct");
    else if (key === "+" || key === "=") curveTool("insert");
    else if (key === "-") curveTool("remove");
    else if (key === "c" && e.shiftKey) curveTool("convert");
    else if (key === "escape") {
      if (picking) picking = undefined;
      else if (route()) {
        if (!tools.drag && !tools.state.anchors.length) active = undefined;
        tools.escape();
        syncTools();
      } else chosen = car = violation = undefined;
      panels();
      redraw();
    } else if (route() && (key === "delete" || key === "backspace")) {
      e.preventDefault();
      tools.remove();
      take();
    } else if (route() && key.startsWith("arrow")) {
      e.preventDefault();
      const by = e.shiftKey ? 1 : 0.1;
      const [x, z] = {
        arrowleft: [-1, 0],
        arrowright: [1, 0],
        arrowup: [0, -1],
        arrowdown: [0, 1],
      }[key]!;
      tools.nudge([x * by, z * by], false);
      take();
    }
  });
  window.addEventListener("keyup", (e) => {
    if (e.key === " ") space = false;
  });

  const on = (id: string, act: () => void) => {
    const b = $(id);
    if (b)
      b.onclick = () => {
        b.blur();
        act();
      };
  };
  on("ai-play", () => {
    playing = !playing;
    run++;
    if (playing) {
      violation = undefined;
      last = performance.now();
      requestAnimationFrame(play);
    }
    status();
  });
  on("ai-step", () => {
    playing = false;
    run++;
    step(6);
    status();
    redraw();
  });
  on("ai-reset", () => {
    say("");
    rebuild();
  });
  on("ai-first", first);
  on("ai-stretch", () => {
    picking = picking ? undefined : [];
    if (picking) active = undefined;
    syncTools();
    panels();
    redraw();
  });
  on("ai-undo", () => travel(H.undo(history)));
  on("ai-redo", () => travel(H.redo(history)));
  for (const b of document.querySelectorAll<HTMLElement>("[data-curve]"))
    b.onclick = () => {
      b.blur();
      curveTool(b.dataset.curve as Tool);
    };
  $<HTMLSelectElement>("ai-lane").onchange = () => {
    chosen = $<HTMLSelectElement>("ai-lane").value || undefined;
    $("ai-lane").blur();
    redraw();
  };
  $<HTMLSelectElement>("ai-go").onchange = () => {
    const place = PLACES[Number($<HTMLSelectElement>("ai-go").value)];
    Object.assign(view, { cx: place.cx, cz: place.cz, scale: place.scale });
    $<HTMLSelectElement>("ai-go").value = "";
    $("ai-go").blur();
    redraw();
  };
  on("ai-export", () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([A.serialise(data())], { type: "application/json" }),
    );
    a.download = "ai-routes.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  $<HTMLInputElement>("ai-import").onchange = async () => {
    const input = $<HTMLInputElement>("ai-import"),
      file = input.files?.[0];
    input.value = "";
    if (!file) return;
    try {
      if (file.size > 1e6) throw new Error("檔案太大");
      const next = A.validate(JSON.parse(await file.text()));
      active = undefined;
      change(next);
      say("已匯入（可按復原取回原本的草稿）。");
    } catch (e: any) {
      say(`匯入失敗：${e.message}`);
    }
  };
  on("ai-discard", () => {
    if (!confirm("丟棄瀏覽器草稿，回到專案檔的 AI 路線？（可再按復原取回）"))
      return;
    try {
      localStorage.removeItem(A.DRAFT);
    } catch {}
    hasDraft = false;
    active = undefined;
    history = H.commit(history, saved);
    syncTools(true);
    rebuild();
    say("已丟棄草稿。");
  });
  if (import.meta.env.DEV)
    on("ai-commit", async () => {
      const errors = problems.filter((p) => p.kind !== "warn");
      if (errors.length)
        return say(
          `不能寫入專案檔，請先修正或還原：${errors.map((p) => p.text).join("；")}`,
        );
      const now = data();
      const { saveAndCommit } = await import("./savecommit");
      const result = await saveAndCommit("routes", now);
      if (!result?.saved) return;
      saved = now;
      try {
        localStorage.removeItem(A.DRAFT);
      } catch {}
      hasDraft = false;
      say(result.message);
      panels();
    });
  window.addEventListener("resize", redraw);
  window.addEventListener("beforeunload", (e) => {
    if (storageFailed) e.preventDefault();
  });

  syncTools();
  const note = $("ai-message").textContent;
  rebuild();
  say(note ?? "");
  canvas.focus({ preventScroll: true });
  // For the browser test.
  if (new URLSearchParams(location.search).has("check"))
    (window as any).__airoutes = {
      data,
      problems: () => problems,
      applied: () => flow.applied,
      clock: () => clock,
      cars: () =>
        flow.cars.map((c) => ({
          lane: c.lane.id,
          s: c.s,
          p: [c.pos.x, c.pos.z],
        })),
      lane: (id: string, s: number) => {
        const { pos } = placeOn(flow.lanes[id], s);
        return [pos.x, pos.z];
      },
      screen: (p: XZ) => {
        const r = canvas.getBoundingClientRect(),
          [x, y] = screen(p);
        return [r.left + x, r.top + y];
      },
      view: (cx: number, cz: number, scale: number) => look([cx, cz], scale),
    };
}
