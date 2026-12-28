// The road anchor editor (?editor=roads): paths of anchors drawn over the
// game's road seen from straight above, north up. A mode of the top-view
// editor: it shares its page styles, view, road underlay and undo history.
// Loaded only when asked for.
import "../editor.css";
import { editorTabs } from "../editortabs";
import { loadRoad, toScreen, zoomAt, type XZ } from "../editorview";
import {
  add,
  controls,
  dist,
  len,
  pointAt,
  sub,
  tangentAt,
  type Vec,
} from "./geometry";
import * as M from "./model";
import * as O from "./ops";
import {
  Controller,
  KINDS,
  REACH,
  type Kind,
  type Mods,
  type Tool,
} from "./controller";

/** Pixels to a metre at 100 %. */
const FULL = 8,
  LEAST = 0.08,
  MOST = 256;
/** Drafts set aside are kept under keys of their own, never written over. */
const ASIDE = M.DRAFT_KEY + ":";
const WAIT = "請先在右側選擇「恢復」或「略過」上次的暫存";
const MOD = /Mac/.test(navigator.platform) ? "⌘" : "Ctrl";
const TOOLS: { id: Tool; name: string; key: string; hint: string }[] = [
  {
    id: "path",
    name: "路徑選取",
    key: "V",
    hint: "點線選整條路徑並可拖動；Option／Alt 拖出副本；Delete 刪除",
  },
  {
    id: "direct",
    name: "直接選取",
    key: "A",
    hint: "點選錨點、拖把手、拖曲線；拖空白框選；Shift 加選",
  },
  {
    id: "pen",
    name: "鋼筆",
    key: "P",
    hint: "點一下放尖角，按住拖出把手；拖曲線可彎曲，點曲線插點；點起點閉合；Enter 結束",
  },
  { id: "insert", name: "新增錨點", key: "+", hint: "點在線上插入錨點" },
  { id: "remove", name: "刪除錨點", key: "−", hint: "點錨點刪除" },
  {
    id: "convert",
    name: "轉換錨點",
    key: "Shift+C",
    hint: "點一下轉尖角；拖出對稱把手；Option／Alt 拖單側",
  },
  {
    id: "scissors",
    name: "剪刀",
    key: "C",
    hint: "點曲線或錨點看剪開的預覽，按 Enter 套用、Esc 取消",
  },
];
const EXPLAIN =
  "圖示說明：方框是錨點，圓點是把手；洋紅線是吸附。高度沿用遊戲原本的資料，這裡只編輯平面位置，不會改動遊戲道路。";

export async function run() {
  const c = new Controller();
  c.view = { cx: 1625, cz: 535, scale: FULL };
  document.title = "道路錨點編輯器 · Fuji Drive";
  document.body.innerHTML = `
<div id="ed" class="roads">
  <header>
    <b>道路錨點編輯器</b>
    <span class="group">
      <button id="rd-new" title="清空成空白草稿">新增空白</button>
      <button id="rd-sample" title="載入測試彎道">重設範例</button>
      <label class="file" title="匯入 JSON 草稿">匯入 JSON<input id="rd-import" type="file" accept=".json,application/json" /></label>
      <button id="rd-export" title="下載 JSON 草稿">匯出 JSON</button>
      ${
        import.meta.env.DEV
          ? '<button id="rd-commit" title="寫入專案檔 src/road-data/road-anchors.json（遊戲不會讀取），並只 commit 這個檔案；不推送">存檔＋本機 commit</button>'
          : ""
      }
    </span>
    <span class="group">
      <span><button id="rd-undo">復原</button></span>
      <span><button id="rd-redo">重做</button></span>
    </span>
    <span class="group">
      <span><button id="rd-reverse">反轉路徑</button></span>
      <span><button id="rd-join">接合</button></span>
    </span>
    <span class="group">
      ${Object.entries(KINDS)
        .map(
          ([kind, k]) =>
            `<span><button data-kind="${kind}">${k.name}</button></span>`,
        )
        .join("")}
    </span>
    <span class="group">
      <button id="rd-snap" title="吸附開關（${MOD}+U；按住 S 暫停）">吸附</button>
      <label title="格線吸附，間距 1 公尺"><input id="rd-grid" type="checkbox" checked />格線 1 m</label>
      <label title="平行、垂直、延伸、等距、切線吸附"><input id="rd-guides" type="checkbox" checked />輔助線</label>
      <label title="唯讀的真實道路底圖"><input id="rd-under" type="checkbox" checked />道路底圖</label>
    </span>
    <span class="group">
      <button id="rd-out" title="縮小">－</button>
      <button id="rd-full" title="回到 100%"></button>
      <button id="rd-in" title="放大">＋</button>
      <button id="rd-go-sample" title="移到原點附近的範例">看範例</button>
      <button id="rd-go-north" title="移到河口湖大橋北端">北端路口</button>
      <button id="rd-go-all" title="顯示整條環湖道路">全圖</button>
    </span>
    <span id="rd-status" role="status"></span>
    <a id="rd-leave" href="./">回到遊戲</a>
  </header>
  <nav id="rd-tools" aria-label="工具">
    ${TOOLS.map(
      (t) =>
        `<span><button data-tool="${t.id}"><kbd>${t.key}</kbd>${t.name}</button></span>`,
    ).join("")}
  </nav>
  <canvas id="rd-map" tabindex="0" aria-label="道路俯視畫布"></canvas>
  <aside>
    <section id="rd-restore" hidden></section>
    <section id="rd-kept" hidden></section>
    <section id="rd-props"></section>
    <section>
      <h3>底圖</h3>
      <p id="rd-under-note">載入中…</p>
    </section>
    <section>
      <h3>操作</h3>
      <p>快捷鍵只在畫布取得焦點時有效。空白鍵拖曳平移，滾輪以游標為中心縮放。方向鍵移動 0.1 m（Shift 1 m）。${MOD}+Z 復原，Shift+${MOD}+Z 重做。Esc 取消拖曳、結束鋼筆、清除選取。Shift＋點選可複選錨點（直接選取）或整條路徑（路徑選取），Shift＋拖框加選。拖曳時按 Shift 限制 45°，Option／Alt 解除把手連動。</p>
      <p>剪刀、反轉路徑、接合（${MOD}+J，先用直接選取選兩個開放端點）都先顯示預覽，按 Enter 套用、Esc 取消。在屬性欄勾「鎖定」的錨點（橘色）不能移動、刪除或改形。</p>
      <p>簡化、平滑、擬合刪點、圓角、偏移也先預覽；下方欄位可改數值，改完按 Enter 更新預覽，再按一次才套用。虛線是原本的線。圓角只支援兩段直線的轉角；曲線之間的尖角偏移尚未實作。</p>
      <p>吸附輔助線（可用「輔助線」開關）：延伸與切線是開放端直線、曲線繼續走的方向；鋼筆續畫或拖錨點時，另有與線段平行、垂直，以及和相鄰線段等長的位置。</p>
      <p>鋼筆：拖曲線可直接彎曲（正在畫的路徑不會中斷），點一下曲線插入錨點；太靠近端點時請改拖端點。</p>
      <p>${EXPLAIN}</p>
      ${
        import.meta.env.DEV
          ? "<p>「存檔＋本機 commit」寫入 src/road-data/road-anchors.json（遊戲不會讀取），只 commit 這個檔案，不推送。開啟時：沒有本機暫存或內容相同就載入專案檔；專案檔較新也載入專案檔，舊暫存收在「保留的暫存」；暫存較新則先問你。</p>"
          : ""
      }
    </section>
  </aside>
  <footer>
    <span id="rd-at"></span>
    <span id="rd-hint"></span>
    <span id="rd-message" role="alert"></span>
    <span id="rd-pending" hidden>
      <span id="rd-pending-words"></span>
      <label id="rd-value-box"><span></span> <input id="rd-value" inputmode="decimal" /></label>
      <button id="rd-apply">套用（Enter）</button>
      <button id="rd-discard">取消（Esc）</button>
    </span>
    <button id="rd-download" hidden>下載 JSON</button>
  </footer>
</div>`;
  editorTabs("roads");
  const $ = <T extends HTMLElement = HTMLButtonElement>(id: string) =>
    document.getElementById(id) as unknown as T;
  const canvas = $<HTMLCanvasElement>("rd-map"),
    g = canvas.getContext("2d")!;

  // --- The road underneath: read only, never picked or moved ----------------

  type Under = {
    road: Path2D;
    centre: Path2D;
    lake: Path2D;
    bridge: Path2D;
    box: [XZ, XZ];
  };
  let under: Under | undefined;
  const polyline = (path: Path2D, points: number[][], close = false) => {
    points.forEach(([x, z], i) => (i ? path.lineTo(x, z) : path.moveTo(x, z)));
    if (close) path.closePath();
  };
  loadRoad().then(
    ({ map, ring, quads }) => {
      const u: Under = {
        road: new Path2D(),
        centre: new Path2D(),
        lake: new Path2D(),
        bridge: new Path2D(),
        box: [
          [Infinity, Infinity],
          [-Infinity, -Infinity],
        ],
      };
      // Each quad wound the same way, so that overlaps fill and do not hole.
      for (const q of quads) polyline(u.road, q, true);
      polyline(
        u.centre,
        ring.pts.map((p) => [p.x, p.z]),
        true,
      );
      polyline(u.lake, map.lake, true);
      polyline(u.bridge, map.bridge);
      for (const [x, z] of map.road) {
        u.box[0] = [Math.min(u.box[0][0], x), Math.min(u.box[0][1], z)];
        u.box[1] = [Math.max(u.box[1][0], x), Math.max(u.box[1][1], z)];
      }
      under = u;
      $("rd-under-note").textContent =
        "環湖道路、連絡道與大橋（OpenStreetMap 中心線，遊戲內的推定路寬）。唯讀，僅供描線。公尺座標：X 向東、Z 向南。";
      redraw();
    },
    (e) => {
      $("rd-under-note").textContent = `⚠ 底圖載入失敗：${e.message}`;
      c.say(`底圖載入失敗：${e.message}`, true);
      redraw();
    },
  );

  // --- Drawing ---------------------------------------------------------------

  let frame = 0,
    spent = 0;
  const perf: number[] = [];
  let measured = false;
  function redraw() {
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      const start = performance.now();
      draw();
      refresh();
      if (measured) perf.push(spent + performance.now() - start);
      spent = 0;
      measured = false;
    });
  }
  const size = (): Vec => [canvas.clientWidth, canvas.clientHeight];
  const screen = (p: Vec): Vec => toScreen(c.view, ...c.size, p);

  /** Traces a path's segments on the canvas, in screen pixels. */
  function tracePath(path: M.Path) {
    g.beginPath();
    g.moveTo(...screen(path.anchors[0].p));
    for (let i = 0; i < M.segments(path); i++) {
      const [, p1, p2, p3] = controls(...M.ends(path, i));
      g.bezierCurveTo(...screen(p1), ...screen(p2), ...screen(p3));
    }
    if (path.closed) g.closePath();
  }
  const dot = (p: Vec, r: number, fill: string, stroke: string) => {
    g.beginPath();
    g.arc(p[0], p[1], r, 0, 7);
    g.fillStyle = fill;
    g.fill();
    g.strokeStyle = stroke;
    g.stroke();
  };
  const square = (p: Vec, on: boolean) => {
    g.fillStyle = on ? "#1673e6" : "#ffffff";
    g.strokeStyle = on ? "#ffffff" : "#1673e6";
    g.lineWidth = 1.5;
    g.fillRect(p[0] - 4, p[1] - 4, 8, 8);
    g.strokeRect(p[0] - 4, p[1] - 4, 8, 8);
  };
  const line = (a: Vec, b: Vec) => {
    g.beginPath();
    g.moveTo(...a);
    g.lineTo(...b);
    g.stroke();
  };
  const handles = (p: Vec, list: (Vec | null)[]) => {
    for (const h of list) {
      if (!h) continue;
      const tip = screen(add(p, h));
      g.lineWidth = 1;
      g.strokeStyle = "#7cc4ff";
      line(screen(p), tip);
      g.lineWidth = 1.5;
      dot(tip, 3.5, "#ffffff", "#1673e6");
    }
  };

  function draw() {
    const dpr = devicePixelRatio,
      [w, h] = size();
    c.size = [w, h];
    if (canvas.width !== Math.round(w * dpr))
      canvas.width = Math.round(w * dpr);
    if (canvas.height !== Math.round(h * dpr))
      canvas.height = Math.round(h * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = "#24333c";
    g.fillRect(0, 0, w, h);
    const { scale } = c.view;
    if (under && $<HTMLInputElement>("rd-under").checked) {
      const [x, y] = screen([0, 0]);
      g.save();
      g.translate(x, y);
      g.scale(scale, scale);
      g.fillStyle = "#1d3f52";
      g.fill(under.lake);
      g.fillStyle = "#43464a";
      g.fill(under.road, "nonzero");
      g.lineWidth = Math.max(8, 2 / scale);
      g.strokeStyle = "#43464a";
      g.stroke(under.bridge);
      // From far off the road is thinner than a pixel: its line stays to be seen.
      g.setLineDash(scale < 1 ? [] : [5, 5]);
      g.lineWidth = 1 / scale;
      g.strokeStyle = scale < 1 ? "#c9c4a6" : "#c9c4a655";
      g.stroke(under.centre);
      g.restore();
    }
    if (c.grid && scale >= 12) {
      g.strokeStyle = "#ffffff14";
      g.lineWidth = 1;
      const [x0, z0] = c.world([0, 0]),
        [x1, z1] = c.world([w, h]);
      for (let x = Math.ceil(x0); x <= x1; x++)
        line([screen([x, 0])[0], 0], [screen([x, 0])[0], h]);
      for (let z = Math.ceil(z0); z <= z1; z++)
        line([0, screen([0, z])[1]], [w, screen([0, z])[1]]);
    }
    const doc = c.doc,
      state = c.state,
      chosen = new Set(state.anchors),
      whole = new Set(c.tool === "path" ? state.paths : []);
    if (c.pending) {
      g.setLineDash([3, 4]);
      g.lineWidth = 1.5;
      g.strokeStyle = "#ffb020";
      for (const path of state.doc.paths) {
        tracePath(path);
        g.stroke();
      }
      g.setLineDash([]);
    }
    for (const path of doc.paths) {
      // A copy under way is chosen before it is committed.
      const on =
        whole.has(path.id) ||
        (c.tool === "path" &&
          !!c.preview &&
          !state.doc.paths.some((p) => p.id === path.id));
      tracePath(path);
      g.lineWidth = on ? 5 : 4;
      g.strokeStyle = "#00000080";
      g.stroke();
      g.lineWidth = on ? 3 : 2;
      g.strokeStyle = on ? "#45d7ff" : "#f4f1e4";
      g.stroke();
    }
    // The curve the pen would take hold of.
    const bend = c.penBend(),
      held = bend && doc.paths.find((p) => p.id === bend.path);
    if (held) {
      const [a, b] = M.ends(held, bend.seg),
        [p0, p1, p2, p3] = controls(a, b).map(screen);
      g.beginPath();
      g.moveTo(...p0);
      g.bezierCurveTo(...p1, ...p2, ...p3);
      g.lineWidth = 4;
      g.strokeStyle = "#45d7ff";
      g.stroke();
    }
    // What deleting the point under the pointer would leave.
    if (c.tool === "remove" && c.hover.anchor && !c.drag) {
      const r = O.deleteAnchors(state.doc, [c.hover.anchor], state.born);
      if (!r.error) {
        const id = M.locate(state.doc, c.hover.anchor)!.path.id;
        tracePath(r.doc.paths.find((p) => p.id === id)!);
        g.setLineDash([6, 4]);
        g.lineWidth = 2;
        g.strokeStyle = "#ffb020";
        g.stroke();
        g.setLineDash([]);
      }
    }
    const owners = new Set(c.handleOwners());
    for (const path of doc.paths)
      for (const a of path.anchors)
        if (owners.has(a.id)) handles(a.p, [a.in, a.out]);
    for (const path of doc.paths) {
      const all = whole.has(path.id);
      for (const a of path.anchors) {
        const p = screen(a.p);
        square(p, all || (c.tool !== "path" && chosen.has(a.id)));
        if (c.hover.anchor === a.id && !c.drag) {
          g.lineWidth = 1.5;
          g.strokeStyle = "#45d7ff";
          g.strokeRect(p[0] - 7, p[1] - 7, 14, 14);
        }
      }
    }
    for (const a of M.anchorsOf(doc))
      if (a.locked) {
        const p = screen(a.p);
        g.fillStyle = "#ff9b21";
        g.fillRect(p[0] - 3, p[1] - 3, 6, 6);
      }
    if (c.pending) drawPending();
    if (c.hover.handle && !c.drag) {
      const a = M.locate(doc, c.hover.handle.id)?.anchor,
        v = a?.[c.hover.handle.side];
      if (a && v) {
        g.lineWidth = 1.5;
        g.strokeStyle = "#45d7ff";
        g.beginPath();
        g.arc(...screen(add(a.p, v)), 6.5, 0, 7);
        g.stroke();
      }
    }
    if (c.tool === "pen") drawPen();
    if (
      (c.tool === "insert" || c.tool === "pen") &&
      c.hover.segment &&
      !c.hover.anchor &&
      !c.drag
    ) {
      const p = screen(c.hover.segment.p);
      g.lineWidth = 1.5;
      dot(p, 4, "#00000000", "#8cff9b");
      g.fillStyle = "#8cff9b";
      g.fillText("＋", p[0] + 6, p[1] - 6);
    }
    const drag = c.drag;
    const marquee = drag?.intent.k === "marquee" ? drag.intent : null;
    if (drag?.moved && marquee && (c.tool !== "path" || marquee.union)) {
      g.setLineDash([4, 3]);
      g.lineWidth = 1;
      g.strokeStyle = "#45d7ff";
      g.strokeRect(
        drag.start[0],
        drag.start[1],
        drag.last[0] - drag.start[0],
        drag.last[1] - drag.start[1],
      );
      g.setLineDash([]);
    }
    if (c.snap) {
      const p = screen(c.snap.p);
      g.strokeStyle = g.fillStyle = "#ff2bd6";
      g.lineWidth = 1;
      for (const [a, b] of c.snap.guides) line(screen(a), screen(b));
      line([p[0] - 9, p[1]], [p[0] + 9, p[1]]);
      line([p[0], p[1] - 9], [p[0], p[1] + 9]);
      g.font = "bold 12px system-ui";
      g.lineWidth = 3;
      g.strokeStyle = "#111111";
      g.strokeText(c.snap.label, p[0] + 10, p[1] + 18);
      g.fillText(c.snap.label, p[0] + 10, p[1] + 18);
    }
    g.font = "13px system-ui";
  }

  /** Rings the points an operation is about, and shows which way each path
   * it touches would run. */
  function drawPending() {
    const ids = new Set(c.pending!.ids);
    for (const path of c.doc.paths) {
      if (!path.anchors.some((a) => ids.has(a.id))) continue;
      for (let i = 0; i < M.segments(path); i++) {
        const k = controls(...M.ends(path, i)),
          at = screen(pointAt(k, 0.5)),
          t = tangentAt(k, 0.5),
          l = len(t);
        if (!l) continue;
        const u: Vec = [t[0] / l, t[1] / l];
        g.beginPath();
        g.moveTo(at[0] + u[0] * 7, at[1] + u[1] * 7);
        g.lineTo(at[0] - u[0] * 5 - u[1] * 5, at[1] - u[1] * 5 + u[0] * 5);
        g.lineTo(at[0] - u[0] * 5 + u[1] * 5, at[1] - u[1] * 5 - u[0] * 5);
        g.closePath();
        g.fillStyle = "#ff2bd6";
        g.fill();
      }
      for (const a of path.anchors)
        if (ids.has(a.id) && ids.size <= 2) {
          g.lineWidth = 1.5;
          dot(screen(a.p), 10, "#00000000", "#ff2bd6");
        }
    }
  }

  /** The pen's waiting point, the line it would draw next and its handles. */
  function drawPen() {
    const end = c.penEnd(),
      drag = c.drag;
    if (drag?.intent.k === "resume" && drag.moved && drag.intent.v) {
      const a = M.locate(drag.base, drag.intent.anchor)?.anchor;
      if (a) handles(a.p, [drag.intent.v]);
    }
    if (c.first) {
      square(screen(c.first.p), true);
      handles(c.first.p, [c.first.drag]);
    }
    if (drag?.intent.k === "pen" && drag.intent.laid) {
      const { p, drag: out, back } = drag.intent.laid;
      handles(p, [out, back !== undefined ? back : out && [-out[0], -out[1]]]);
      if (c.preview === drag.base) square(screen(p), true);
    }
    if (end && !drag) {
      // To the pointer, or to where it would snap.
      const to = c.snap?.p ?? c.world(c.cursor);
      const [, p1, p2, p3] = controls(
        { p: end.p, out: end.handle },
        { p: to, in: null },
      );
      g.beginPath();
      g.moveTo(...screen(end.p));
      g.bezierCurveTo(...screen(p1), ...screen(p2), ...screen(p3));
      g.setLineDash([5, 4]);
      g.lineWidth = 1.5;
      g.strokeStyle = "#45d7ff";
      g.stroke();
      g.setLineDash([]);
      if (end.handle) handles(end.p, [end.handle]);
    }
    const pen = c.state.pen,
      path = pen && c.state.doc.paths.find((p) => p.id === pen.path);
    if (path && !path.closed && path.anchors.length >= 3) {
      const far = path.anchors.at(pen.atStart ? -1 : 0)!,
        p = screen(far.p);
      if (dist(p, c.cursor) <= REACH.anchor) {
        g.lineWidth = 2;
        dot(p, 8, "#00000000", "#8cff9b");
        g.fillStyle = "#8cff9b";
        g.fillText("閉合", p[0] + 10, p[1] - 10);
      }
    }
  }

  // --- Saving ----------------------------------------------------------------

  let exported = M.serialise(M.empty()),
    savedDoc = c.state.doc,
    savedExported = exported,
    saving = "",
    timer = 0,
    deciding = false,
    /** A stored draft that could neither be read nor set aside: until it has
     * been downloaded, nothing is written over it. */
    held: string | null = null,
    /** What the project's file is known to hold, under the dev server. */
    onDisk: string | undefined,
    text: { doc: M.Doc; value: string } | undefined;
  const textOf = (doc: M.Doc) =>
    text?.doc === doc
      ? text.value
      : (text = { doc, value: M.serialise(doc) }).value;
  function store() {
    clearTimeout(timer);
    timer = 0;
    if (deciding) return;
    if (held !== null) {
      saving = "⚠ 暫停暫存（舊暫存尚未下載）";
      $("rd-download").hidden = false;
      return redraw();
    }
    // Nothing half dragged is ever written: only what is committed, later.
    if (c.drag) {
      timer = window.setTimeout(store, 500);
      return;
    }
    try {
      M.saveDraft(localStorage, {
        doc: c.state.doc,
        exported,
        at: Date.now(),
      });
      saving = `本機已暫存 ${new Date().toLocaleTimeString("zh-TW", { hour12: false })}`;
      $("rd-download").hidden = true;
    } catch (e: any) {
      saving = "⚠ 本機暫存失敗";
      c.say(`無法暫存到瀏覽器（${e.message}），請下載 JSON 保存`, true);
      $("rd-download").hidden = false;
    }
    redraw();
  }
  function changed() {
    if (c.state.doc === savedDoc && exported === savedExported) return;
    savedDoc = c.state.doc;
    savedExported = exported;
    saving = "暫存中…";
    clearTimeout(timer);
    timer = window.setTimeout(store, 500);
  }
  const unexported = () => textOf(c.state.doc) !== exported;

  // --- Panels -----------------------------------------------------------------

  const two = (v: number) => (Math.abs(v) < 0.005 ? "0.00" : v.toFixed(2));
  const degrees = (v: Vec) => (Math.atan2(v[1], v[0]) * 180) / Math.PI;
  let panel = "";
  /** Sets each field to what the draft says, unless it is being typed in. */
  let fill: (() => void)[] = [];

  function fieldError(input: HTMLElement, why: string) {
    input.setAttribute("aria-invalid", "true");
    c.say(why, true);
    redraw();
  }
  /** A number field that takes effect once, on Enter or on leaving. */
  function field(
    box: HTMLElement,
    name: string,
    value: () => string,
    apply: (v: number) => string | void,
  ) {
    const label = document.createElement("label"),
      input = document.createElement("input");
    input.inputMode = "decimal";
    input.dataset.field = name;
    label.append(`${name} `, input);
    box.append(label);
    const show = () => {
      const v = value();
      if (v === input.dataset.shown && document.activeElement === input) return;
      input.value = input.dataset.shown = v;
      input.removeAttribute("aria-invalid");
    };
    const submit = () => {
      if (input.value === input.dataset.shown) return;
      const typed = input.value.trim(),
        v = Number(typed);
      if (!typed) return fieldError(input, `${name}：不可空白`);
      if (!Number.isFinite(v))
        return fieldError(input, `${name}：需為有限的數值`);
      if (Math.abs(v) > 1e5)
        return fieldError(input, `${name}：超出範圍（±100000 公尺）`);
      // Only what this value brings about counts, not an earlier message.
      c.say("");
      const why = apply(v) || (c.error && c.message);
      if (why) return fieldError(input, `${name}：${why}`);
      input.removeAttribute("aria-invalid");
      input.dataset.shown = input.value;
      const next = value();
      input.value = input.dataset.shown = next;
      redraw();
    };
    input.onkeydown = (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Enter") submit();
      if (e.key === "Escape") {
        input.value = input.dataset.shown!;
        input.removeAttribute("aria-invalid");
        c.say("");
        input.blur();
        redraw();
      }
    };
    input.onblur = submit;
    fill.push(() => {
      if (document.activeElement !== input) show();
    });
    show();
  }
  function modeSelect(box: HTMLElement, ids: string[]) {
    const label = document.createElement("label"),
      select = document.createElement("select");
    select.dataset.field = "模式";
    select.innerHTML =
      '<option value="" disabled>（多種）</option>' +
      M.MODES.map(
        (m) => `<option value="${m}">${M.MODE_NAMES[m]}</option>`,
      ).join("");
    label.append("模式 ", select);
    box.append(label);
    select.onchange = () => {
      c.setMode(ids, select.value as M.Mode);
      redraw();
    };
    fill.push(() => {
      const modes = new Set(ids.map((id) => M.locate(c.doc, id)?.anchor.mode));
      select.value = modes.size === 1 ? [...modes][0]! : "";
    });
  }
  /** A handle's direction when only a length is typed for an empty side. */
  function fallback(id: string, side: M.Side): Vec {
    const { path, index, anchor } = M.locate(c.state.doc, id)!,
      mate = anchor[M.other(side)];
    if (mate) return [-mate[0] / len(mate), -mate[1] / len(mate)];
    const n = path.anchors.length,
      next = path.anchors[(index + (side === "out" ? 1 : n - 1)) % n],
      v = sub(next.p, anchor.p);
    return [v[0] / len(v), v[1] / len(v)];
  }

  function lockBox(box: HTMLElement, ids: string[]) {
    const label = document.createElement("label"),
      input = document.createElement("input");
    input.type = "checkbox";
    input.dataset.field = "鎖定";
    label.append(input, " 鎖定（不能移動、刪除或改形）");
    box.append(label);
    input.onchange = () => {
      c.setLock(ids, input.checked);
      redraw();
    };
    fill.push(() => {
      const n = ids.filter((id) => M.locate(c.doc, id)?.anchor.locked).length;
      input.checked = n === ids.length;
      input.indeterminate = n > 0 && n < ids.length;
    });
  }

  function properties() {
    const state = c.state,
      ids = c.tool === "path" ? [] : state.anchors.slice(),
      paths = c.tool === "path" ? state.paths : [];
    const found = ids.length === 1 ? M.locate(c.doc, ids[0]) : undefined;
    const key = JSON.stringify([
      c.tool === "path",
      !!c.pending,
      ids,
      paths,
      found && [found.path.closed, found.index, found.path.anchors.length],
    ]);
    if (key === panel) return fill.forEach((f) => f());
    // Fields about to go take what was typed in them first.
    const active = document.activeElement as HTMLElement | null;
    if (active?.closest("#rd-props")) active.blur();
    panel = key;
    fill = [];
    const box = $<HTMLElement>("rd-props");
    box.innerHTML = "<h3>屬性</h3>";
    const note = (words: string) => {
      const p = document.createElement("p");
      p.textContent = words;
      box.append(p);
    };
    // The fields would read the preview and write to what is committed.
    if (c.pending) return note("預覽中：套用或取消後才能改屬性");
    if (paths.length) return note(`已選 ${paths.length} 條路徑`);
    if (!ids.length) return note("尚未選取");
    if (ids.length > 1) {
      note(`已選 ${ids.length} 個錨點`);
      modeSelect(box, ids);
      lockBox(box, ids);
      for (const [name, axis] of [
        ["ΔX (m)", 0],
        ["ΔZ (m)", 1],
      ] as const)
        field(
          box,
          name,
          () => "0.00",
          (v) => {
            const by: Vec = [0, 0];
            by[axis] = v;
            c.shift(ids, by);
          },
        );
      return fill.forEach((f) => f());
    }
    if (!found) return;
    const id = ids[0],
      now = () => M.locate(c.doc, id)?.anchor ?? found.anchor;
    note(
      `錨點 ${id}（${found.path.closed ? "閉合" : "開放"}路徑 ${found.path.id}，第 ${found.index + 1}／${found.path.anchors.length} 點）`,
    );
    for (const [name, axis] of [
      ["X (m)", 0],
      ["Z (m)", 1],
    ] as const)
      field(
        box,
        name,
        () => two(now().p[axis]),
        (v) => {
          const p: Vec = [...now().p];
          p[axis] = v;
          c.setPosition(id, p);
        },
      );
    modeSelect(box, ids);
    lockBox(box, ids);
    for (const [side, word] of [
      ["in", "入"],
      ["out", "出"],
    ] as const) {
      if (!M.hasSide(found.path, found.index, side)) {
        note(`${word}把手：開放路徑的端點沒有這一側`);
        continue;
      }
      field(
        box,
        `${word}長度 (m)`,
        () => two(now()[side] ? len(now()[side]!) : 0),
        (v) => {
          if (v < 0) return "長度不可為負";
          const h = now()[side],
            dir: Vec = h ? [h[0] / len(h), h[1] / len(h)] : fallback(id, side);
          c.setHandle(id, side, v ? [dir[0] * v, dir[1] * v] : null);
        },
      );
      field(
        box,
        `${word}角度 (°)`,
        () => (now()[side] ? two(degrees(now()[side]!)) : ""),
        (v) => {
          const h = now()[side];
          if (!h) return "這一側沒有把手，請先輸入長度";
          const a = (v * Math.PI) / 180;
          c.setHandle(id, side, [Math.cos(a) * len(h), Math.sin(a) * len(h)]);
        },
      );
    }
    note("角度從 +X（向東）朝 +Z（向南）增加。");
    fill.forEach((f) => f());
  }

  // --- The rest of the page ---------------------------------------------------

  const why = (t: Tool) =>
    t !== "pen" && !c.state.doc.paths.length
      ? "尚無路徑，請先用鋼筆描線或按「重設範例」"
      : "";
  function button(id: string, off: string, title: string) {
    const b = $<HTMLButtonElement>(id);
    b.disabled = !!off;
    b.title = b.parentElement!.title = off ? `${title}：${off}` : title;
  }
  /** What the number field was last filled with. */
  let valueShown = "";
  function refresh() {
    changed();
    for (const b of document.querySelectorAll<HTMLButtonElement>(
      "#rd-tools button",
    )) {
      const tool = TOOLS.find((t) => t.id === b.dataset.tool)!,
        off = why(tool.id);
      b.classList.toggle("on", c.tool === tool.id);
      b.disabled = !!off && c.tool !== tool.id;
      b.title =
        b.parentElement!.title = `${tool.name}（${tool.key}）：${off || tool.hint}`;
    }
    button(
      "rd-undo",
      c.history.past.length || c.first ? "" : "沒有可復原的步驟",
      `復原（${MOD}+Z）`,
    );
    const picked =
      c.tool === "path" ? c.state.paths.length : c.state.anchors.length;
    button("rd-reverse", picked ? "" : "請先選取路徑或其上的錨點", "反轉路徑");
    button(
      "rd-join",
      c.tool !== "path" && c.state.anchors.length === 2
        ? ""
        : "請先用直接選取（A）選兩個開放端點",
      `接合（${MOD}+J）`,
    );
    for (const b of document.querySelectorAll<HTMLButtonElement>(
      "#ed [data-kind]",
    )) {
      const kind = b.dataset.kind as Kind,
        direct = c.tool !== "path" && c.state.anchors.length,
        off =
          kind === "simplify" || kind === "offset"
            ? picked
              ? ""
              : "請先選取路徑或其上的錨點"
            : kind === "smooth"
              ? direct && c.state.anchors.length >= 3
                ? ""
                : "請先用直接選取（A）連續選至少 3 點"
              : direct && c.state.anchors.length === 1
                ? ""
                : "請先用直接選取（A）選一個錨點";
      b.disabled = deciding || !!off;
      const title = deciding
        ? WAIT
        : off
          ? `${KINDS[kind].name}：${off}`
          : KINDS[kind].name;
      b.title = b.parentElement!.title = title;
    }
    const op = c.op;
    $<HTMLElement>("rd-pending").hidden = !c.pending && !op;
    $("rd-pending-words").textContent = c.pending
      ? `預覽：${c.pending.label}（尚未套用）`
      : op
        ? `${KINDS[op.kind].name}：目前無法預覽`
        : "";
    $<HTMLButtonElement>("rd-apply").disabled = !c.pending;
    $<HTMLElement>("rd-value-box").hidden = !op;
    if (op) {
      $("rd-value-box").firstElementChild!.textContent = KINDS[op.kind].field;
      // What is being typed is not written over.
      const shown = `${op.kind} ${op.value}`;
      if (valueShown !== shown) {
        valueShown = shown;
        $<HTMLInputElement>("rd-value").value = Number.isNaN(op.value)
          ? $<HTMLInputElement>("rd-value").value
          : String(op.value);
      }
    } else valueShown = "";
    button(
      "rd-redo",
      c.history.next.length ? "" : "沒有可重做的步驟",
      `重做（Shift+${MOD}+Z）`,
    );
    const snap = $("rd-snap");
    snap.classList.toggle("on", c.snapOn && !c.snapPaused);
    snap.setAttribute("aria-pressed", String(c.snapOn));
    snap.textContent = !c.snapOn
      ? "吸附：關"
      : c.snapPaused
        ? "吸附：暫停"
        : "吸附：開";
    for (const el of document.querySelectorAll<HTMLInputElement>(
      "#ed header button:not(#rd-undo, #rd-redo, #rd-reverse, #rd-join, [data-kind]), #ed header input, #rd-kept [data-use]",
    ))
      el.disabled = deciding;
    if (deciding)
      for (const b of document.querySelectorAll<HTMLButtonElement>(
        "#rd-tools button, #rd-undo, #rd-redo, #rd-reverse, #rd-join",
      )) {
        b.disabled = true;
        b.title = b.parentElement!.title = WAIT;
      }
    $("rd-full").textContent = `${Math.round((c.view.scale / FULL) * 100)}%`;
    const status = $<HTMLElement>("rd-status"),
      words = [
        textOf(c.state.doc) === onDisk
          ? "與專案檔相同"
          : !c.state.doc.paths.length && !unexported()
            ? "空白草稿"
            : unexported()
              ? "● 未匯出"
              : "已匯出",
        saving,
      ].filter(Boolean);
    status.textContent = words.join("　");
    status.classList.toggle("draft", unexported());
    const at = c.world(c.cursor);
    $("rd-at").textContent = `X ${two(at[0])}　Z ${two(at[1])}　（公尺）`;
    $("rd-hint").textContent = TOOLS.find((t) => t.id === c.tool)!.hint;
    const message = $<HTMLElement>("rd-message");
    message.textContent = c.message ? `${c.error ? "⚠ " : ""}${c.message}` : "";
    message.classList.toggle("error", c.error);
    canvas.style.cursor =
      c.drag?.intent.k === "pan"
        ? "grabbing"
        : c.space
          ? "grab"
          : c.penBend()
            ? "move"
            : c.tool === "path" || c.tool === "direct"
              ? "default"
              : "crosshair";
    properties();
  }

  // --- Pointer, wheel and keys ------------------------------------------------

  const local = (e: MouseEvent): Vec => {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const mods = (e: MouseEvent | KeyboardEvent): Mods => ({
    shift: e.shiftKey,
    alt: e.altKey,
  });
  let pointer: number | undefined;
  const timed = (act: () => void) => {
    const start = performance.now();
    act();
    spent += performance.now() - start;
    redraw();
  };
  canvas.onpointerdown = (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    e.preventDefault();
    // Leaving a field commits it, before the press is acted on.
    canvas.focus({ preventScroll: true });
    if (deciding) {
      c.say(WAIT, true);
      return redraw();
    }
    canvas.setPointerCapture(e.pointerId);
    pointer = e.pointerId;
    c.size = size();
    c.down(local(e), mods(e));
    redraw();
  };
  canvas.onpointermove = (e) => {
    if (!e.isPrimary || deciding) return;
    measured = !!c.drag;
    timed(() => c.move(local(e), mods(e)));
  };
  canvas.onpointerup = (e) => {
    if (e.pointerId !== pointer || e.button !== 0) return;
    // The change ends first, so that letting go of the capture undoes nothing.
    c.up(local(e), mods(e));
    pointer = undefined;
    if (canvas.hasPointerCapture(e.pointerId))
      canvas.releasePointerCapture(e.pointerId);
    redraw();
  };
  // Only a drag goes with the pointer: a preview outlives the click that
  // asked for it, whose capture ends right after.
  const abandon = () => {
    pointer = undefined;
    if (c.drag && c.cancel()) redraw();
  };
  canvas.onpointercancel = canvas.onlostpointercapture = abandon;
  canvas.onpointerleave = () => {
    if (c.drag) return;
    c.leave();
    redraw();
  };
  canvas.oncontextmenu = (e) => e.preventDefault();
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      // The view holds still while something is being dragged.
      if (c.drag) return;
      zoomAt(
        c.view,
        ...size(),
        local(e),
        Math.exp(-e.deltaY * 0.0015),
        LEAST,
        MOST,
      );
      c.snap = null;
      redraw();
    },
    { passive: false },
  );

  function setTool(tool: Tool) {
    const off = why(tool);
    if (off && c.tool !== tool) c.say(off, true);
    else c.setTool(tool);
  }
  const ARROWS: Record<string, Vec> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  };
  const KEYS: Record<string, Tool> = {
    v: "path",
    a: "direct",
    p: "pen",
    c: "scissors",
    "+": "insert",
    "=": "insert",
    "-": "remove",
    _: "remove",
  };
  canvas.onkeydown = (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (deciding) {
      c.say(WAIT, true);
      return redraw();
    }
    if (e.key === "Shift" || e.key === "Alt") {
      if (c.drag) e.preventDefault();
      return timed(() => c.modifiers(mods(e)));
    }
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (e.metaKey || e.ctrlKey) {
      // Only these are taken; the browser keeps the rest.
      if (key === "z") {
        e.preventDefault();
        if (e.shiftKey) c.redo();
        else c.undo();
      } else if (key === "u") {
        e.preventDefault();
        c.snapOn = !c.snapOn;
        c.resnap(mods(e));
      } else if (key === "j") {
        // The browser would open its downloads.
        e.preventDefault();
        if (!e.repeat) c.join();
      }
      return redraw();
    }
    if (key in ARROWS) {
      e.preventDefault();
      const by = e.shiftKey ? 1 : 0.1;
      c.nudge([ARROWS[key][0] * by, ARROWS[key][1] * by], e.repeat);
    } else if (key === " ") {
      e.preventDefault();
      c.space = true;
    } else if (e.altKey) return;
    else if (key === "s") {
      if (!c.snapPaused) {
        c.snapPaused = true;
        c.resnap(mods(e));
      }
    } else if (key === "c" && e.shiftKey) setTool("convert");
    else if (key in KEYS) setTool(KEYS[key]);
    else if (key === "Delete" || key === "Backspace") {
      e.preventDefault();
      c.remove();
    } else if (key === "Escape") {
      e.preventDefault();
      c.escape();
    } else if (key === "Enter") {
      e.preventDefault();
      c.finish();
    } else return;
    redraw();
  };
  const onKeyUp = (e: KeyboardEvent) => {
    if (e.key === " ") c.space = false;
    else if (e.key.toLowerCase() === "s" && c.snapPaused) {
      c.snapPaused = false;
      c.resnap(mods(e));
    } else if (e.key in ARROWS) c.nudgeEnd();
    else if (e.key === "Shift" || e.key === "Alt") {
      if (c.drag) e.preventDefault();
      c.modifiers(mods(e));
    } else return;
    redraw();
  };
  const onBlur = () => {
    c.space = false;
    c.snapPaused = false;
    c.nudgeEnd();
    abandon();
    c.cancel();
    redraw();
  };
  const onPageHide = () => {
    abandon();
    if (timer) store();
  };
  const onUnload = (e: BeforeUnloadEvent) => {
    if (unexported() && !$("rd-download").hidden) e.preventDefault();
  };
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onBlur);
  window.addEventListener("resize", redraw);
  window.addEventListener("pagehide", onPageHide);
  window.addEventListener("beforeunload", onUnload);
  /** Leaving: nothing of the editor stays listening or waiting. */
  function dispose() {
    onPageHide();
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    window.removeEventListener("keyup", onKeyUp);
    window.removeEventListener("blur", onBlur);
    window.removeEventListener("resize", redraw);
    window.removeEventListener("pagehide", onPageHide);
    window.removeEventListener("beforeunload", onUnload);
  }
  $("rd-leave").addEventListener("click", dispose);

  // --- Buttons ----------------------------------------------------------------

  const act = (id: string, run: () => void) => {
    $(id).onclick = () => {
      canvas.focus({ preventScroll: true });
      if (!deciding) run();
      redraw();
    };
  };
  for (const b of document.querySelectorAll<HTMLButtonElement>(
    "#rd-tools button",
  ))
    b.onclick = () => {
      canvas.focus({ preventScroll: true });
      setTool(b.dataset.tool as Tool);
      redraw();
    };
  for (const b of document.querySelectorAll<HTMLButtonElement>(
    "#ed [data-kind]",
  ))
    b.onclick = () => {
      canvas.focus({ preventScroll: true });
      if (!deciding) c.ask(b.dataset.kind as Kind);
      redraw();
    };
  const value = $<HTMLInputElement>("rd-value");
  /** Works the preview out again with the number typed. */
  const retry = () => {
    if (!c.op || deciding) return;
    const typed = value.value.trim(),
      v = typed ? Number(typed) : NaN;
    if (Object.is(v, c.op.value)) return;
    c.ask(c.op.kind, v);
    valueShown = c.op ? `${c.op.kind} ${c.op.value}` : "";
    redraw();
  };
  value.onchange = retry;
  value.onkeydown = (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter") retry();
    else if (e.key === "Escape") c.cancel();
    else return;
    // The next Enter, on the map, takes the preview up.
    e.preventDefault();
    canvas.focus({ preventScroll: true });
    redraw();
  };
  act("rd-reverse", () => c.reverse());
  act("rd-join", () => c.join());
  act("rd-apply", () => c.finish());
  act("rd-discard", () => c.cancel());
  act("rd-undo", () => c.undo());
  act("rd-redo", () => c.redo());
  act("rd-snap", () => {
    c.snapOn = !c.snapOn;
    c.snap = null;
  });
  $<HTMLInputElement>("rd-grid").onchange = (e) => {
    c.grid = (e.target as HTMLInputElement).checked;
    canvas.focus({ preventScroll: true });
    redraw();
  };
  $<HTMLInputElement>("rd-guides").onchange = (e) => {
    c.guides = (e.target as HTMLInputElement).checked;
    c.snap = null;
    canvas.focus({ preventScroll: true });
    redraw();
  };
  $("rd-under").onchange = () => {
    canvas.focus({ preventScroll: true });
    redraw();
  };
  const zoom = (factor: number) => {
    const [w, h] = size();
    zoomAt(c.view, w, h, [w / 2, h / 2], factor, LEAST, MOST);
  };
  act("rd-in", () => zoom(Math.SQRT2));
  act("rd-out", () => zoom(Math.SQRT1_2));
  act("rd-full", () => zoom(FULL / c.view.scale));
  const look = (cx: number, cz: number, scale: number) =>
    Object.assign(c.view, { cx, cz, scale });
  act("rd-go-sample", () => look(5, 5, 4 * FULL));
  act("rd-go-north", () => look(1625, 535, FULL));
  act("rd-go-all", () => {
    if (!under) return;
    const [[x0, z0], [x1, z1]] = under.box,
      [w, h] = size();
    look(
      (x0 + x1) / 2,
      (z0 + z1) / 2,
      Math.max(LEAST, 0.92 * Math.min(w / (x1 - x0), h / (z1 - z0))),
    );
  });
  const mayReplace = () =>
    !c.state.doc.paths.length ||
    !unexported() ||
    confirm("目前的草稿還沒匯出。要換掉它嗎？（可以按復原取回）");
  act("rd-new", () => {
    if (!mayReplace()) return;
    c.load(M.empty());
    c.setTool("pen");
  });
  act("rd-sample", () => {
    if (!mayReplace()) return;
    c.load(M.sample());
    c.setTool("direct");
    look(5, 5, 4 * FULL);
  });
  function download() {
    const value = textOf(c.state.doc),
      a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([value], { type: "application/json" }),
    );
    a.download = "road-anchors.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    exported = value;
    c.say("已匯出 JSON。");
  }
  act("rd-export", download);
  act("rd-download", download);
  $<HTMLInputElement>("rd-import").onchange = async (e) => {
    const input = e.target as HTMLInputElement,
      file = input.files?.[0];
    input.value = "";
    canvas.focus({ preventScroll: true });
    if (!file || deciding) return;
    try {
      if (file.size > 5e6) throw new Error("檔案太大（上限 5 MB）");
      const doc = M.parse(await file.text());
      c.load(doc);
      exported = textOf(c.state.doc);
      c.say(`已匯入 ${file.name}。可按復原回到匯入前。`);
    } catch (err: any) {
      c.say(`匯入失敗。${err.message}`, true);
    }
    redraw();
  };

  // --- The draft from last time -------------------------------------------------

  function use(value: M.Saved) {
    exported = value.exported;
    c.load(value.doc);
    c.setTool(value.doc.paths.length ? "direct" : "pen");
    // Show what was restored.
    const all = M.anchorsOf(value.doc);
    if (all.length) {
      const xs = all.map((a) => a.p[0]),
        zs = all.map((a) => a.p[1]),
        [w, h] = size(),
        x = [Math.min(...xs), Math.max(...xs)],
        z = [Math.min(...zs), Math.max(...zs)];
      look(
        (x[0] + x[1]) / 2,
        (z[0] + z[1]) / 2,
        Math.min(
          4 * FULL,
          Math.max(
            LEAST,
            0.7 * Math.min(w / (x[1] - x[0] || 1), h / (z[1] - z[0] || 1)),
          ),
        ),
      );
    }
  }
  const storage = { getItem: (k: string) => localStorage.getItem(k) };
  const raw = (key: string) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  };
  /** The drafts set aside, newest first. */
  function asideKeys() {
    const keys: string[] = [];
    try {
      for (let i = 0; i < localStorage.length; i++)
        if (localStorage.key(i)!.startsWith(ASIDE))
          keys.push(localStorage.key(i)!);
    } catch {}
    const when = (k: string) => Number(k.split(":").at(-1)) || 0;
    return keys.sort((a, b) => when(b) - when(a));
  }
  /** Keeps a stored text under a new key; false if there is no room. One
   * already kept is not kept twice. */
  function setAside(kind: "skipped" | "unreadable", text: string) {
    const draft = (t: string | null) => {
      try {
        return JSON.stringify(JSON.parse(t!).doc) ?? t;
      } catch {
        return t;
      }
    };
    if (asideKeys().some((k) => draft(raw(k)) === draft(text))) return true;
    let stamp = Date.now();
    while (raw(`${ASIDE}${kind}:${stamp}`) !== null) stamp++;
    try {
      localStorage.setItem(`${ASIDE}${kind}:${stamp}`, text);
      return true;
    } catch {
      return false;
    }
  }
  function save(value: string, name: string) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([value], { type: "application/json" }),
    );
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  /** Lists what has been set aside, each to be restored or downloaded. */
  function listKept() {
    const box = $<HTMLElement>("rd-kept"),
      list = document.createElement("ul");
    const entry = (text: string, key: string | null) => {
      const read = key ? M.readDraft(storage, key) : {},
        li = document.createElement("li"),
        words = document.createElement("span"),
        when = key && Number(key.split(":").at(-1));
      words.textContent =
        (when ? `${new Date(when).toLocaleString("zh-TW")}　` : "") +
        (read.saved
          ? `${read.saved.doc.paths.length} 條路徑、${M.anchorsOf(read.saved.doc).length} 個錨點 `
          : `無法讀取的暫存${read.error ? `（${read.error}）` : ""} `);
      li.append(words);
      const add = (label: string, run: () => void, use = false) => {
        const b = document.createElement("button");
        b.textContent = label;
        if (use) b.dataset.use = "";
        b.onclick = () => {
          canvas.focus({ preventScroll: true });
          run();
          redraw();
        };
        li.append(b);
      };
      if (read.saved) add("恢復", () => recover(read.saved!), true);
      add("下載", () => {
        save(text, "road-anchors-kept.json");
        if (held === text) {
          held = null;
          $("rd-download").hidden = true;
          listKept();
          store();
        }
      });
      list.append(li);
    };
    if (held !== null) entry(held, null);
    for (const key of asideKeys()) entry(raw(key)!, key);
    box.innerHTML = "<h3>保留的暫存</h3>";
    box.append(list);
    box.hidden = !list.children.length;
  }
  /** Takes up a draft set aside; the one in hand is set aside first. */
  function recover(value: M.Saved) {
    const now = JSON.stringify({ doc: c.state.doc, exported });
    if (c.state.doc.paths.length && !setAside("skipped", now))
      return c.say("沒有空間保留目前的草稿，請先匯出 JSON", true);
    use(value);
    listKept();
  }

  type Project = { doc: M.Doc; text: string; modified: number };
  /** Takes up a stored or project draft as the starting point. */
  function begin(value: M.Saved, words: string) {
    use(value);
    // What was just read need not be written back, nor undone.
    c.history = { ...c.history, past: [] };
    savedDoc = c.state.doc;
    savedExported = exported;
    saving = words;
  }
  /** Which to start from: the draft kept in this browser, or the project's
   * saved file where there is one. Whatever is passed over is kept. */
  function start(project: Project | null) {
    const fromFile = () =>
      project &&
      begin({ doc: project.doc, exported: project.text }, "已載入專案檔");
    const last = M.readDraft(storage);
    if (last.error) {
      c.say(
        `上次的暫存無法使用（${last.error}），沒有載入；可在右側下載`,
        true,
      );
      const text = raw(M.DRAFT_KEY)!;
      if (!setAside("unreadable", text)) held = text;
    }
    const draft = last.saved?.doc.paths.length ? last.saved : null;
    if (
      !draft ||
      (project && M.serialise(draft.doc) === M.serialise(project.doc))
    )
      fromFile();
    else if (
      project &&
      draft.at !== undefined &&
      draft.at < project.modified &&
      setAside("skipped", raw(M.DRAFT_KEY)!)
    ) {
      fromFile();
      c.say("專案檔比本機暫存新，已載入專案檔；舊暫存收在右側「保留的暫存」");
    } else ask(draft, project ? fromFile : null);
    listKept();
  }
  function ask(draft: M.Saved, fromFile: (() => void) | null) {
    deciding = true;
    c.say(WAIT);
    const box = $<HTMLElement>("rd-restore");
    box.hidden = false;
    box.innerHTML = `<h3>上次的暫存</h3><p></p><button id="rd-resume">恢復</button><button id="rd-skip">${fromFile ? "用專案檔" : "略過"}</button><button id="rd-restore-download">下載</button>`;
    box.querySelector("p")!.textContent =
      `${fromFile ? "本機暫存比專案檔新，內容不同。" : ""}找到 ${draft.doc.paths.length} 條路徑、${M.anchorsOf(draft.doc).length} 個錨點。要接著編輯嗎？`;
    const done = () => {
      deciding = false;
      box.hidden = true;
      c.say("");
      canvas.focus({ preventScroll: true });
      redraw();
    };
    $("rd-resume").onclick = () => {
      done();
      begin(draft, "已恢復上次暫存");
    };
    $("rd-skip").onclick = () => {
      // Passed over only once it is kept somewhere the next save cannot reach.
      if (!setAside("skipped", raw(M.DRAFT_KEY)!)) {
        c.say("沒有空間保留上次的暫存，尚未略過。請先下載，或按恢復", true);
        return redraw();
      }
      done();
      fromFile?.();
      listKept();
    };
    $("rd-restore-download").onclick = () => {
      save(raw(M.DRAFT_KEY)!, "road-anchors-kept.json");
    };
  }
  if (import.meta.env.DEV) {
    // Nothing is drawn before it is known what there is to start from.
    deciding = true;
    c.say("載入專案檔…");
    import("../savecommit").then(async ({ loadProject, saveAndCommit }) => {
      let project: Project | null = null,
        problem = "";
      try {
        const got = await loadProject();
        if (got.text !== null) {
          const doc = M.parse(got.text);
          onDisk = M.serialise(doc);
          project = { doc, text: onDisk, modified: got.modified! };
        }
      } catch (e: any) {
        problem = `專案檔無法讀取：${e.message}`;
      }
      deciding = false;
      c.say("");
      start(project);
      if (problem) c.say(problem, true);
      redraw();
      act("rd-commit", async () => {
        const doc = c.state.doc,
          result = await saveAndCommit("anchors", doc);
        canvas.focus({ preventScroll: true });
        if (!result?.saved) return;
        exported = onDisk = textOf(doc);
        c.say(result.message, !result.committed);
        redraw();
      });
    });
  } else start(null);

  c.size = size();
  redraw();
  canvas.focus({ preventScroll: true });
  // For the browser test: read only, apart from placing the view.
  if (new URLSearchParams(location.search).has("check"))
    (window as any).__anchor = {
      doc: () => c.doc,
      committed: () => c.state.doc,
      state: () => c.state,
      tool: () => c.tool,
      steps: () => c.history.past.length,
      snap: () =>
        c.snap && {
          kind: c.snap.kind,
          p: c.snap.p,
          label: c.snap.label,
          guides: c.snap.guides,
        },
      view: () => ({ ...c.view }),
      look: (cx: number, cz: number, percent: number) => {
        look(cx, cz, (percent / 100) * FULL);
        redraw();
      },
      screen: (p: Vec) => {
        const r = canvas.getBoundingClientRect(),
          [x, y] = toScreen(c.view, r.width, r.height, p);
        return [r.left + x, r.top + y];
      },
      perf,
      underlay: () => !!under,
    };
}
