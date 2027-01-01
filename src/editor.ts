// The road marking editor (?edit): the north junction and Route 137's
// north-east arm seen from straight above, north up. Loaded only when asked
// for. It draws with the game's own paint geometry (paintdraw.ts).
import "./editor.css";
import { editorTabs } from "./editortabs";
import * as P from "./paintdata";
import { PaintPen } from "./paintpen";
import type { Tool as PenTool } from "./anchor/controller";
import DATA_MUSEUM from "./road-data/interchange.json" with { type: "json" };
import { junctionAreas } from "./junction";
import { buildPaint } from "./paintdraw";
import { paintFaults, type Fault } from "./paintfaults";
import { paintData } from "./northpaint";
import { loadRoad, toScreen as screenOf, toWorld, zoomAt } from "./editorview";
import { route137Layout } from "./route137";
import { inPolygon } from "./network";
import { NORTH } from "./rules";
import * as E from "./paintedits";
import { chain, editsOf, hexOf, holder } from "./paintwork";
import { BaseLayer, css, linePath, nameOf, stroke } from "./baselayer";
import { collectPaint } from "./paintcollect";
import { carsOn, sampleOf } from "./lanecheck";
import { buildFlow, buildRoads } from "./lanebuild";

type Point = P.P;
/** Below this many pixels to a metre a built-in line is not picked up. */
const PICK_SCALE = 2;
type Grip = { ring: number; index: number };
type Tool = "select" | "line" | "place" | "align" | "curve";
/** The anchor tools, by the key that picks each. */
const CURVE: [PenTool, string, string][] = [
  ["pen", "P", "鋼筆"],
  ["direct", "A", "直接選取"],
  ["insert", "+", "新增錨點"],
  ["remove", "−", "刪除錨點"],
  ["convert", "Shift+C", "轉換錨點"],
  ["scissors", "C", "剪刀"],
];
const PLACES = [
  { name: "大橋北端路口", cx: 1625, cz: 535, scale: 7 },
  { name: "大橋南端路口", cx: 1052, cz: 1290, scale: 7 },
  { name: "美術館一帶", cx: 1926, cz: 303, scale: 4 },
  { name: "全地圖", cx: -1400, cz: 450, scale: 0.12 },
];
type Drag =
  | { kind: "pan"; from: Point; cx: number; cz: number }
  | { kind: "move"; from: Point; screen: Point; base: P.PaintData; on: boolean }
  | {
      kind: "point";
      grip: Grip;
      from: Point;
      screen: Point;
      base: P.PaintData;
      on: boolean;
    }
  | { kind: "turn"; centre: Point; from: number; base: P.PaintData }
  /** Shift-dragged on nothing: a box that adds what lies in it. */
  | { kind: "box"; from: Point; to: Point };

const COLOR = { white: "#f1f0e8", orange: "#e89a2c", worn: "#a09f98" };
const FAULT = {
  step: "橘線接合處錯位",
  crack: "橘線接合處有裂縫",
  gap: "橘線之間有缺口",
};
const KINDS = {
  arrow: "箭頭",
  letter: "文字筆畫",
  chevron: "人字標記",
  dash: "虛線段",
  bar: "橫條",
  nose: "分流端塗面",
  piece: "其他塗面",
};

export async function run() {
  const file = paintData();
  let fileData = file;
  const { data: draft, broken } = P.readDraft(
    { getItem: (k) => localStorage.getItem(k) },
    (data) => buildPaint(data, () => 0),
  );
  let history = P.history(draft ?? file),
    saved = history.now,
    hasDraft = !!draft,
    preview: P.PaintData | undefined;
  const now = () => preview ?? history.now;

  let tool: Tool = "select",
    chosen: string[] = [],
    grip: Grip | undefined,
    drawing: Point[] = [],
    drag: Drag | undefined,
    faults: Fault[] = [],
    cursor: Point = [1615, 540],
    space = false;
  const view = { cx: 1625, cz: 535, scale: 7 };
  const pen = new PaintPen();
  pen.c.view = view;
  // A whole run with Shift is for the markings that were there already; on
  // curves drawn here Shift adds points one by one.
  pen.c.ranges = (id) => {
    const line = history.now.lines.find((l) => l.id === id);
    return !!(line?.base || line?.picked);
  };
  // Pieces of a line split for its length are one line to the anchor tools.
  pen.c.joined = (a, b) => {
    const of = (id: string) => history.now.lines.find((l) => l.id === id)?.base;
    const [x, y] = [of(a), of(b)];
    return (
      !!x &&
      !!y &&
      (layer?.lines.get(x)?.prev === y || layer?.lines.get(y)?.prev === x)
    );
  };
  // The pen draws past the markings that were there unless one is chosen: a
  // new line may start on or beside one.
  pen.c.locked = (id) => {
    const line = history.now.lines.find((l) => l.id === id);
    if (!line?.base && !line?.picked) return false;
    const { doc, anchors, pen: drawn } = pen.c.state;
    return !(
      chosen.includes(id) ||
      drawn?.path === id ||
      doc.paths
        .find((p) => p.id === id)
        ?.anchors.some((a) => anchors.includes(a.id))
    );
  };
  // The data file's lines held as curves, and what they are written as.
  const files = holder();
  // The built-in markings, once they are collected.
  let layer: BaseLayer | undefined,
    fileStored = E.soundFileEdits(),
    stored = fileStored,
    warnings: { at?: Point; text: string; drop?: string }[] = [];
  const editsNow = (data = history.now): E.Edits =>
    layer ? editsOf(data, layer.taken, stored) : stored;
  const changedEdits = () =>
    E.serialise(editsNow()) !== E.serialise(fileStored);
  /** What was copied: the drawing as it was, and which of it. */
  let clip: { data: P.PaintData; ids: string[] } | undefined;
  // The picture underneath: its own pixels to map metres. Never stored.
  let pointerOver = false;
  let under: { image: HTMLImageElement; at: P.Transform } | undefined;
  let aligning: Point[] = [];

  document.title = "道路標線編輯器 · Fuji Drive";
  document.body.innerHTML = `
<div id="ed">
  <header>
    <b>道路標線編輯器</b><span id="ed-source"></span>
    <span class="group">${CURVE.map(
      ([tool, key, name]) =>
        `<button data-curve="${tool}" title="${key}">${name}</button>`,
    ).join("")}
      <label><input id="ed-snap" type="checkbox" checked />吸附</label>
      <label><input id="ed-grid" type="checkbox" />格線</label>
      <label><input id="ed-guides" type="checkbox" checked />輔助線</label>
    </span>
    <span class="group">
      <button data-tool="select">選取／移動</button>
      <button data-tool="line">畫線</button>
      <select id="ed-line">
        <option value="white">白實線</option>
        <option value="orange">橘實線</option>
        <option value="dashed">白虛線</option>
      </select>
      <label>線寬 <input id="ed-width" type="number" value="0.15" min="0.05" max="1" step="0.05" /></label>
    </span>
    <span class="group">
      <button data-tool="place">放置範本</button>
      <select id="ed-template">${P.TEMPLATES.map(
        (t) => `<option value="${t.id}">${t.label}</option>`,
      ).join("")}</select>
      <input id="ed-text" value="止まれ" size="6" aria-label="路面文字內容" />
      <label>方向 <input id="ed-heading" type="number" value="0" step="5" />°</label>
    </span>
    <span class="group">
      <button id="ed-undo">復原</button><button id="ed-redo">重做</button>
      <button id="ed-delete">刪除</button>
    </span>
    <select id="ed-go" aria-label="跳到地點">
      <option value="">跳到…</option>${PLACES.map(
        (p, i) => `<option value="${i}">${p.name}</option>`,
      ).join("")}
    </select>
    <a href="./">回到遊戲</a>
  </header>
  <canvas id="ed-map"></canvas>
  <aside>
    <section id="ed-props"></section>
    <section>
      <h3>警告 <span id="ed-count"></span></h3>
      <ul id="ed-faults"></ul>
    </section>
    <section>
      <h3>儲存</h3>
      <button id="ed-save">瀏覽器暫存</button>
      <button id="ed-discard">丟棄暫存</button>
      ${import.meta.env.DEV ? '<button id="ed-write">寫回專案檔</button><button id="ed-commit" title="寫回有改動的 src/road-data/north-paint.json、paint-edits.json，逐一只 commit 該檔案；不推送">存檔＋本機 commit</button>' : ""}
      <button id="ed-export">匯出 JSON</button>
      <button id="ed-export-edits">匯出原有標線修改</button>
      <label class="file">匯入 JSON<input id="ed-import" type="file" accept=".json,application/json" /></label>
      <p>暫存只存在這台裝置的這個瀏覽器，遊戲重新整理後套用。${
        import.meta.env.DEV
          ? ""
          : "寫回專案檔只在開發伺服器（npm run dev）提供。"
      }</p>
      <p id="ed-message" role="status"></p>
    </section>
    <section>
      <h3>底圖（街景截圖或地圖）</h3>
      <label class="file">載入圖片<input id="ed-image" type="file" accept="image/*" /></label>
      <button id="ed-align" disabled>兩點對齊</button>
      <button id="ed-unload" disabled>移除</button>
      <label>透明度 <input id="ed-opacity" type="range" min="0" max="100" value="60" /></label>
      <p>圖片只留在這個分頁的記憶體，不上傳、不存檔。</p>
    </section>
    <section>
      <p class="warn">AI 車道與停車位置是另一份資料，改標線不會讓車流跟著改。</p>
      <p>全地圖原有的線（中央線、邊線、虛線、停止線、導流帶外框）都能選取與修改：放大到看得清楚後點一下。斑馬線、斜紋、箭頭、菱形與路面文字目前只顯示，尚不能修改（大橋北端路口與國道 137 號東北段除外）。</p>
      <p>直接選取（A）：點錨點選單一點；在原有標線上按住 Shift 再點同一條線的另一點，選取兩點之間整段（閉合線走較短的一邊），可拖曳搬移，按 Delete 刪掉這段（線會分成兩條）。Shift＋點另一條線的點（或自己用鋼筆畫的曲線）則逐點加選。很長的線分成每段最多 200 m。</p>
      <p>曲線：用鋼筆（P）點一下放尖角，按住拖出把手，點起點閉合，Enter 結束。直接選取（A）拖錨點與把手，Shift＋點選或框選可多選；方向鍵移動錨點 0.1 m（Shift 1 m）。剪刀（C）點一下就剪開。⌘／Ctrl＋C 複製、V 貼到游標處、D 原地再製。</p>
      <p>滾輪縮放，拖曳空白處或按住空白鍵拖曳平移。點選物件（文字會整組選取，Alt 只選一筆）。Shift＋點選可加選或取消，Shift＋在空白處拖框加選框內物件；選多個時可一起拖曳、刪除、改共同屬性。拖曳方點移動節點，在線上雙擊新增節點，點選節點後按 Delete 刪除。上方圓點或 R／Shift+R 旋轉，方向鍵微調 1 cm（Shift 10 cm）。畫線時按 Enter 或雙擊結束，Esc 取消，端點會吸附（按住 Alt 停用）。</p>
    </section>
  </aside>
  <div id="ed-hint"></div>
</div>`;
  editorTabs("paint");
  const $ = <T extends HTMLElement = HTMLInputElement>(id: string) =>
    document.getElementById(id) as unknown as T;
  const canvas = $<HTMLCanvasElement>("ed-map"),
    g = canvas.getContext("2d")!;
  const say = (text: string) => ($("ed-message").textContent = text);

  // --- The road underneath, from the game's own geometry -------------------

  const background: { fill: string; outlines: Point[][] }[] = [];
  let ground: [string, Path2D][] | undefined;
  const middles = new Path2D();
  let road: Awaited<ReturnType<typeof loadRoad>> | undefined;
  try {
    road = await loadRoad();
    const { map, ring, links, centers, quads } = road;
    const roads: Point[][] = quads;
    const museum: Point[][] = [DATA_MUSEUM.outline as Point[]];
    const south = junctionAreas({ x: centers[1].x, z: centers[1].z }).slice(
      1,
    ) as Point[][];
    const widening = route137Layout(ring, centers[0]).outline;
    for (const path of [ring, ...links])
      path.pts.forEach((p, i) =>
        i ? middles.lineTo(p.x, p.z) : middles.moveTo(p.x, p.z),
      );
    background.push(
      {
        fill: "#3b3c3e",
        outlines: [...roads, NORTH.paving, widening, ...south, ...museum],
      },
      {
        fill: "#7d6c60",
        outlines: [[...NORTH.walk.inner, ...[...NORTH.walk.outer].reverse()]],
      },
      { fill: "#6c685c", outlines: [NORTH.gravel] },
      {
        fill: "#5f7444",
        outlines: [...NORTH.islands, ...Object.values(NORTH.beds)],
      },
    );
  } catch (e) {
    say(`道路底圖載入失敗：${e}`);
  }

  // --- Coordinates ----------------------------------------------------------

  const size = () => [canvas.clientWidth, canvas.clientHeight];
  const toScreen = (p: Point): Point => {
    const [w, h] = size();
    return screenOf(view, w, h, p);
  };
  const toMap = (p: Point): Point => {
    const [w, h] = size(),
      clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v)),
      [x, z] = toWorld(view, w, h, p);
    return [
      clamp(x, P.BOUNDS.x0, P.BOUNDS.x1),
      clamp(z, P.BOUNDS.z0, P.BOUNDS.z1),
    ];
  };
  const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

  // --- Geometry of the drawing, rebuilt when it changes --------------------

  let cached: P.PaintData | undefined,
    paths: [string, Path2D][] = [];
  function paint(data: P.PaintData) {
    if (data === cached) return paths;
    cached = data;
    // The built-in lines taken up are drawn as lines, below.
    data = files.plain(data);
    const byColor = new Map<string, Path2D>();
    const made = buildPaint(data, () => 0);
    for (const geometry of [made.faded, made.traced, made.edge]) {
      const p = geometry.getAttribute("position"),
        c = geometry.getAttribute("color");
      for (let i = 0; i < p.count; i += 3) {
        const kind =
          c.getZ(i) < 0.15 ? "orange" : c.getX(i) < 0.6 ? "worn" : "white";
        if (!byColor.has(kind)) byColor.set(kind, new Path2D());
        const path = byColor.get(kind)!;
        path.moveTo(p.getX(i), p.getZ(i));
        path.lineTo(p.getX(i + 1), p.getZ(i + 1));
        path.lineTo(p.getX(i + 2), p.getZ(i + 2));
        path.closePath();
      }
      geometry.dispose();
    }
    paths = ["worn", "white", "orange"].flatMap((k) =>
      byColor.has(k)
        ? [
            [COLOR[k as keyof typeof COLOR], byColor.get(k)!] as [
              string,
              Path2D,
            ],
          ]
        : [],
    );
    return paths;
  }

  // --- Drawing --------------------------------------------------------------

  let pending = false;
  const redraw = () => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(draw);
  };
  const trace = (points: Point[], close = false) => {
    points.forEach(([x, z], i) => (i ? g.lineTo(x, z) : g.moveTo(x, z)));
    if (close) g.closePath();
  };
  /** The outline of an item, for showing that it is chosen. */
  const outlineOf = (item: P.Item): { points: Point[]; close: boolean }[] =>
    "char" in item
      ? [{ points: P.textCorners(item), close: true }]
      : P.rings(item).map((points) => ({ points, close: !("points" in item) }));
  const chosenItems = (data = now()) =>
    chosen.flatMap((id) => P.find(data, id) ?? []);
  function bounds(items: P.Item[]) {
    const all = items.flatMap((i) => outlineOf(i).flatMap((o) => o.points));
    if (!all.length) return;
    const xs = all.map((p) => p[0]),
      zs = all.map((p) => p[1]);
    return {
      x0: Math.min(...xs),
      x1: Math.max(...xs),
      z0: Math.min(...zs),
      z1: Math.max(...zs),
    };
  }
  /** Where the handle that turns the chosen things is, on the screen. */
  function turner() {
    const box = bounds(chosenItems());
    if (!box) return;
    const centre: Point = [(box.x0 + box.x1) / 2, (box.z0 + box.z1) / 2];
    const top = toScreen([centre[0], box.z0]);
    return { centre, at: [top[0], top[1] - 28] as Point, top };
  }

  let frame = 0;
  function draw() {
    const began = performance.now();
    render();
    frame = performance.now() - began;
  }
  function render() {
    pending = false;
    const data = now(),
      dpr = devicePixelRatio,
      [w, h] = size();
    if (canvas.width !== Math.round(w * dpr))
      canvas.width = Math.round(w * dpr);
    if (canvas.height !== Math.round(h * dpr))
      canvas.height = Math.round(h * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = "#24333c";
    g.fillRect(0, 0, w, h);
    const world = () => {
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const [x, y] = toScreen([0, 0]);
      g.translate(x, y);
      g.scale(view.scale, view.scale);
    };
    world();
    // Built once: the whole map's roads are many pieces.
    ground ??= background.map(({ fill, outlines }) => {
      const path = new Path2D();
      for (const o of outlines) {
        o.forEach(([x, z], i) => (i ? path.lineTo(x, z) : path.moveTo(x, z)));
        path.closePath();
      }
      return [fill, path] as [string, Path2D];
    });
    for (const [fill, path] of ground) {
      g.fillStyle = fill;
      g.fill(path, "nonzero");
    }
    // The roads' middles, to draw by.
    g.strokeStyle = "#ffffff30";
    g.lineWidth = Math.max(0.1, 1 / view.scale);
    g.stroke(middles);
    if (under) {
      const { a, b, tx, ty } = under.at;
      g.save();
      g.transform(a, b, -b, a, tx, ty);
      g.globalAlpha = Number($("ed-opacity").value) / 100;
      g.drawImage(under.image, 0, 0);
      g.restore();
    }
    if (layer) {
      const [x0, z0] = toWorld(view, w, h, [0, 0]),
        [x1, z1] = toWorld(view, w, h, [w, h]);
      layer.draw(g, [x0 - 2, z0 - 2, x1 + 2, z1 + 2], view.scale);
      for (const l of data.lines)
        if (l.base)
          stroke(
            g,
            linePath(l.points, l.spans),
            l,
            css(hexOf(l)),
            view.scale,
            l.spans,
          );
    }
    // Orange is on top of everything, lettering too, as in the game.
    const drawn = paint(data),
      amber = drawn.filter(([color]) => color === COLOR.orange);
    for (const [color, path] of drawn.filter((p) => !amber.includes(p))) {
      g.fillStyle = color;
      g.fill(path);
    }
    for (const t of data.texts) {
      g.save();
      g.translate(...t.at);
      g.rotate(-t.angle);
      g.scale(t.width / 128, t.length / 256);
      g.transform(1, 0, 0, 2.1, 0, 0);
      g.fillStyle = COLOR.white;
      g.font = "bold 116px sans-serif";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(t.char, 0, 0);
      g.restore();
    }
    for (const [color, path] of amber) {
      g.fillStyle = color;
      g.fill(path);
    }
    g.globalAlpha = 0.45;
    // With the built-in lines themselves here, no stand-ins for them.
    for (const l of layer ? [] : data.outside) {
      g.strokeStyle = COLOR[l.color];
      g.lineWidth = l.width;
      g.beginPath();
      trace(l.points);
      g.stroke();
    }
    g.globalAlpha = 1;

    // What is chosen, what is being drawn, and the warnings, in screen sizes.
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const items = chosenItems(data);
    g.strokeStyle = "#45d7ff";
    g.lineWidth = 1.5;
    for (const item of items)
      for (const { points, close } of outlineOf(item)) {
        g.beginPath();
        trace(points.map(toScreen), close);
        g.stroke();
      }
    if (items.length === 1 && !(items[0] as P.Line).curve)
      P.rings(items[0]).forEach((points, ring) =>
        points.forEach((p, index) => {
          const [x, y] = toScreen(p),
            on = grip?.ring === ring && grip.index === index;
          g.fillStyle = on ? "#ffd24a" : "#45d7ff";
          const r = on ? 5 : 3;
          g.fillRect(x - r, y - r, 2 * r, 2 * r);
        }),
      );
    const turn = tool === "select" && turner();
    if (turn) {
      g.beginPath();
      g.moveTo(...turn.top);
      g.lineTo(...turn.at);
      g.stroke();
      g.beginPath();
      g.arc(...turn.at, 6, 0, 7);
      g.fillStyle = "#45d7ff";
      g.fill();
    }
    if (drawing.length) {
      g.strokeStyle = "#45d7ff";
      g.beginPath();
      trace([...drawing, cursor].map(toScreen));
      g.stroke();
    }
    if (drag?.kind === "box") {
      g.setLineDash([4, 3]);
      g.lineWidth = 1;
      g.strokeStyle = "#45d7ff";
      g.strokeRect(
        ...drag.from,
        drag.to[0] - drag.from[0],
        drag.to[1] - drag.from[1],
      );
      g.setLineDash([]);
    }
    if (tool === "curve") {
      pen.c.size = size() as Point;
      pen.draw(g);
    }
    g.strokeStyle = "#ff2d2d";
    g.fillStyle = "#ff2d2d55";
    g.lineWidth = 3;
    for (const f of faults) {
      g.beginPath();
      g.arc(...toScreen(f.at), Math.max(14, 1.2 * view.scale), 0, 7);
      g.fill();
      g.stroke();
    }
    g.font = "bold 13px system-ui";
    g.fillStyle = "#ffd24a";
    aligning.forEach((p, i) => {
      const [x, y] = toScreen(i % 2 ? p : under ? P.apply(under.at, p) : p);
      g.fillText(`✛ ${"AB"[i >> 1]}${i % 2 ? "′" : ""}`, x - 5, y + 4);
    });
  }

  // --- State ----------------------------------------------------------------

  let timer = 0,
    lanes: [string, number[][]][] | undefined;
  /** The edited solid lines that cars would now drive over, and the edits that
   * could not be applied. */
  function warn() {
    warnings = (layer?.conflicts(editsNow()) ?? []).map(({ id, why }) => ({
      text: `衝突：${why}，這筆修改未套用（${nameOf(id)} ${id.split(":")[1]}）`,
      drop: id,
    }));
    if (!layer || !road) return;
    const before = new Map(
      files.plain(fileData).lines.map((l) => [l.id, l.points]),
    );
    const changed: [P.Line, Point[]][] = [];
    for (const l of history.now.lines)
      if (l.base && !l.dash) {
        const held = layer.taken.get(l.base)!.line;
        if (JSON.stringify(l.curve) !== JSON.stringify(held.curve))
          changed.push([l, layer.lines.get(l.base)!.points]);
      }
    for (const l of files.plain(history.now).lines) {
      const was = before.get(l.id);
      if (!l.dash && JSON.stringify(was) !== JSON.stringify(l.points))
        changed.push([l, was ?? []]);
    }
    for (const [l, was] of changed) {
      lanes ??= Object.entries(
        buildFlow(
          buildRoads(road.map, road.profile, road.stretches, road.align),
        ).lanes,
      ).map(([id, lane]): [string, number[][]] => [id, sampleOf(lane)]);
      for (const { lane, p } of carsOn(lanes, l.points, l.width, was))
        warnings.push({
          at: p as Point,
          text: `${l.base ? nameOf(l.base) : "標線"}壓到 AI 車道 ${lane}（${p[0].toFixed(0)}, ${p[1].toFixed(0)}）`,
        });
    }
  }
  const goTo = (at: Point) => {
    Object.assign(view, {
      cx: at[0],
      cz: at[1],
      scale: Math.max(view.scale, 30),
    });
    redraw();
  };
  function check() {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      faults = paintFaults(files.plain(history.now));
      warn();
      const all = faults.length + warnings.length;
      $("ed-count").textContent = all ? `（${all}）` : "";
      const item = (text: string, at?: Point) => {
        const li = document.createElement("li");
        if (!at) li.textContent = text;
        else {
          const b = document.createElement("button");
          b.textContent = text;
          b.onclick = () => goTo(at);
          li.append(b);
        }
        return li;
      };
      $("ed-faults").replaceChildren(
        ...faults.map((f) =>
          item(
            `${FAULT[f.kind]}（${f.at[0].toFixed(0)}, ${f.at[1].toFixed(0)}）`,
            f.at,
          ),
        ),
        ...warnings.map((w) => {
          const li = item(w.text, w.at);
          if (w.drop) {
            const b = document.createElement("button");
            b.textContent = "捨棄這筆修改";
            b.onclick = () => {
              if (!confirm("捨棄這筆修改？儲存後就無法取回。")) return;
              const edits = { ...stored.edits };
              delete edits[w.drop!];
              stored = { version: 1, edits };
              check();
              refresh();
            };
            li.append(" ", b);
          }
          return li;
        }),
        ...(all ? [] : [item("沒有發現問題")]),
      );
      redraw();
    }, 120);
  }
  let savedStored = stored;
  function status() {
    const unsaved = history.now !== saved || stored !== savedStored;
    $("ed-source").textContent =
      (hasDraft ? "遊戲目前使用：瀏覽器暫存" : "遊戲目前使用：專案檔") +
      (unsaved ? "　●尚未儲存" : "");
    $("ed-source").className = hasDraft ? "draft" : "";
    $<HTMLButtonElement>("ed-undo").disabled = !history.past.length;
    $<HTMLButtonElement>("ed-redo").disabled = !history.next.length;
    $<HTMLButtonElement>("ed-discard").disabled = !hasDraft;
    $<HTMLButtonElement>("ed-delete").disabled = !chosen.length;
    for (const b of document.querySelectorAll<HTMLElement>("[data-tool]"))
      b.classList.toggle("on", b.dataset.tool === tool);
    for (const b of document.querySelectorAll<HTMLElement>("[data-curve]"))
      b.classList.toggle(
        "on",
        tool === "curve" && b.dataset.curve === pen.c.tool,
      );
    $("ed-hint").textContent =
      tool === "line"
        ? "點擊加入節點，Enter 或雙擊結束，Esc 取消"
        : tool === "place"
          ? "點擊地圖放置範本"
          : tool === "curve"
            ? pen.c.message ||
              (pen.c.tool === "pen"
                ? "點一下放尖角，按住拖出把手；點起點閉合；Enter 結束"
                : "拖錨點或把手；Shift 加選（原有標線的同一條線上為選取整段）；Esc 清除")
            : tool === "align"
              ? [
                  "點底圖上的特徵點 A",
                  "點地圖上 A 應在的位置",
                  "點底圖上的特徵點 B",
                  "點地圖上 B 應在的位置",
                ][aligning.length]
              : "";
  }
  /** Changes every step of the history alike: no change to the drawing. */
  function everywhere(act: (data: P.PaintData) => P.PaintData) {
    const made = new Map<P.PaintData, P.PaintData>();
    const to = (data: P.PaintData) => {
      if (!made.has(data)) made.set(data, act(data));
      return made.get(data)!;
    };
    history = {
      past: history.past.map(to),
      now: to(history.now),
      next: history.next.map(to),
    };
    saved = to(saved);
    fileData = to(fileData);
  }
  /** After any change of what is shown. */
  function refresh() {
    // Lines held for the anchor tools are plain lines again to the others.
    if (tool !== "curve") everywhere(files.release);
    pen.sync(history.now);
    chosen = chosen.filter((id) => P.find(history.now, id));
    if (chosen.length !== 1) grip = undefined;
    status();
    properties();
    redraw();
  }
  /** Throws if the drawing, or the edits it stands for, could not be read
   * back. */
  function sound(next: P.PaintData) {
    P.validate(next);
    E.validate(editsNow(next));
  }
  /** Brings built-in lines into the drawing, in every step of its history: as
   * they are there, they are no change to it. */
  function take(ids: string[]) {
    const lines = ids.flatMap((id) =>
      layer!.taken.has(id) ? [] : [layer!.take(id)],
    );
    if (lines.length)
      everywhere((data) => ({ ...data, lines: [...data.lines, ...lines] }));
  }
  /** The pieces that meet this line's, so that a joint may move as one. */
  function takeBeside(ids: string[]) {
    take(
      [...ids, ...ids.flatMap((id) => layer?.neighbours(id) ?? [])].filter(
        (id) => !stored.edits[id] || layer!.applies(stored, id),
      ),
    );
  }
  /** A straight line of the data file at a place, held as a curve from now on
   * in every step of the history: that is no change to it. */
  function holdAt(at: Point) {
    if (view.scale < PICK_SCALE) return;
    const found = history.now.lines.find(
      (l) =>
        !l.curve &&
        nearPath(at, l.points, false) - l.width / 2 < 6 / view.scale,
    );
    if (!found) return;
    const lines = new Map<P.Line, P.Line>();
    everywhere((data) => ({
      ...data,
      lines: data.lines.map((l) => {
        if (l.id !== found.id || l.curve) return l;
        if (!lines.has(l)) lines.set(l, files.hold(l));
        return lines.get(l)!;
      }),
    }));
    return found.id;
  }
  /** Takes up the built-in line at a place, if there is one and the view is
   * near enough to mean it. */
  function pickUp(at: Point) {
    if (!layer || view.scale < PICK_SCALE) return;
    const line = layer.near(at, 6 / view.scale, stored);
    if (line) take([line.id]);
    return line?.id;
  }
  const surround = () => {
    const [w, h] = size(),
      [x0, z0] = toWorld(view, w, h, [0, 0]),
      [x1, z1] = toWorld(view, w, h, [w, h]);
    pen.surroundings(history.now, layer?.around([x0, z0, x1, z1]));
  };
  /** Takes a new drawing into the history, if it is sound. */
  function change(next: P.PaintData) {
    preview = undefined;
    if (next !== history.now) {
      try {
        sound(next);
        history = P.commit(history, next);
        check();
      } catch (e: any) {
        say(e.message);
      }
    }
    refresh();
  }
  const travel = (to: P.History) => {
    history = to;
    preview = undefined;
    check();
    refresh();
  };
  const pick = (t: Tool) => {
    if (tool === "curve" && t !== "curve") {
      pen.c.setTool("direct");
      pen.release();
    }
    tool = t;
    drawing = [];
    aligning = [];
    refresh();
  };

  // --- Curves, drawn with the anchor tools ----------------------------------

  const look = (): P.Look => {
    const kind = $<HTMLSelectElement>("ed-line").value,
      width = Math.min(1, Math.max(0.05, Number($("ed-width").value) || 0.15));
    return {
      color: kind === "orange" ? "orange" : "white",
      width,
      ...(kind === "dashed" ? { dash: 5, gap: 5 } : {}),
    };
  };
  const mods = (e: MouseEvent | KeyboardEvent) => ({
    shift: e.shiftKey,
    alt: e.altKey,
  });
  /** Whatever the tools have done goes into the drawing and its history. */
  function settle(repeat = false) {
    // A cut or a join is shown first in the road editor; here it is taken up.
    if (pen.c.pending) pen.c.finish();
    if (pen.c.drag) {
      preview = pen.c.preview ? pen.preview(history.now, look()) : undefined;
      return redraw();
    }
    preview = undefined;
    const next = pen.result(history.now, look());
    if (next !== history.now) {
      try {
        sound(next);
        history = repeat ? { ...history, now: next } : P.commit(history, next);
        pen.taken(next);
        check();
      } catch (e: any) {
        say(e.message);
        pen.refused(history.now);
      }
    }
    // What is chosen with the anchors is chosen for the panel and for copying.
    chosen = pen.c.state.doc.paths
      .filter((p) => p.anchors.some((a) => pen.c.state.anchors.includes(a.id)))
      .map((p) => p.id);
    refresh();
  }
  const curveTool = (t: PenTool) => {
    pen.sync(history.now);
    pen.c.size = size() as Point;
    pen.use(t);
    tool = "curve";
    drawing = [];
    aligning = [];
    grip = undefined;
    refresh();
  };

  // --- Copies ---------------------------------------------------------------

  const copy = () => {
    if (!chosen.length) return false;
    clip = { data: history.now, ids: [...chosen] };
    say(`已複製 ${chosen.length} 個物件`);
    return true;
  };
  /** The copied things again, their middle at `to`, or a metre aside. */
  function paste(to?: Point) {
    if (!clip) return;
    const box = bounds(clip.ids.flatMap((id) => P.find(clip!.data, id) ?? []));
    if (!box) return;
    const [dx, dz] = to
      ? [to[0] - (box.x0 + box.x1) / 2, to[1] - (box.z0 + box.z1) / 2]
      : [1, 1];
    const made = P.duplicate(history.now, clip.ids, dx, dz, clip.data);
    if (tool === "curve") pick("select");
    chosen = made.ids;
    change(made.data);
  }

  function finishLine() {
    const points = drawing.filter(
      (p, i) => !i || dist(p, drawing[i - 1]) > 0.01,
    );
    drawing = [];
    if (points.length < 2) return redraw();
    const id = P.freeId(history.now, "line");
    const line: P.Line = {
      id,
      ...look(),
      added: true,
      points: points.map(([x, z]) => [
        Math.round(x * 1000) / 1000,
        Math.round(z * 1000) / 1000,
      ]),
    };
    chosen = [id];
    change({ ...history.now, lines: [...history.now.lines, line] });
  }

  /** The nearest line end or point to snap to, within 9 px. */
  function snap(at: Point, data: P.PaintData, but: string[] = []) {
    let best = 9 / view.scale,
      found = at;
    for (const l of [
      ...data.lines,
      ...data.outside.map((o) => ({ ...o, id: "" })),
    ])
      if (!but.includes(l.id))
        for (const p of [l.points[0], l.points.at(-1)!])
          if (dist(p, at) < best) [best, found] = [dist(p, at), p];
    return found;
  }

  function segmentDistance(p: Point, a: Point, b: Point) {
    const u = b[0] - a[0],
      v = b[1] - a[1],
      t = Math.max(
        0,
        Math.min(
          1,
          ((p[0] - a[0]) * u + (p[1] - a[1]) * v) / (u * u + v * v || 1),
        ),
      );
    return Math.hypot(p[0] - a[0] - u * t, p[1] - a[1] - v * t);
  }
  const nearPath = (p: Point, points: Point[], close: boolean) =>
    Math.min(
      ...points
        .slice(close ? 0 : 1)
        .map((b, i) => segmentDistance(p, points.at(close ? i - 1 : i)!, b)),
    );
  const area = (o: Point[]) =>
    Math.abs(
      o.reduce((s, [x, z], i) => {
        const [u, v] = o.at(i - 1)!;
        return (
          s + (u - o[0][0]) * (z - o[0][1]) - (x - o[0][0]) * (v - o[0][1])
        );
      }, 0),
    );

  /** What lies at a place: text, then the smallest shape, a line, a hatch. */
  function hit(at: Point): P.Item | undefined {
    const data = history.now,
      reach = 6 / view.scale;
    const text = data.texts.find((t) => inPolygon(...at, P.textCorners(t)));
    if (text) return text;
    let best: P.Item | undefined,
      least = Infinity;
    for (const s of data.shapes)
      if (
        inPolygon(...at, s.outline) ||
        nearPath(at, s.outline, true) < reach / 2
      )
        if (area(s.outline) < least) [best, least] = [s, area(s.outline)];
    if (best) return best;
    least = Infinity;
    for (const l of data.lines) {
      const d = nearPath(at, l.points, false) - l.width / 2;
      if (d < reach && d < least) [best, least] = [l, d];
    }
    return best ?? data.hatches.find((h) => inPolygon(...at, h.outline));
  }

  const groupOf = (item: P.Item) =>
    item.group
      ? P.itemsOf(history.now)
          .filter((i) => i.group === item.group)
          .map((i) => i.id)
      : [item.id];
  /** Adds what lies wholly in a box on the screen, with the rest of its group. */
  function boxTake(from: Point, to: Point) {
    const x = [from[0], to[0]].sort((a, b) => a - b),
      y = [from[1], to[1]].sort((a, b) => a - b);
    if (layer && view.scale >= PICK_SCALE) {
      const [a, b] = toMap([x[0], y[0]]),
        [c, d] = toMap([x[1], y[1]]);
      // Fitting takes a moment a line: not for half the lake at once.
      take(layer.inside([a, b, c, d], stored).slice(0, 40));
    }
    const inside = P.itemsOf(history.now).filter((item) =>
      outlineOf(item).every((o) =>
        o.points.every((p) => {
          const [u, v] = toScreen(p);
          return u >= x[0] && u <= x[1] && v >= y[0] && v <= y[1];
        }),
      ),
    );
    chosen = [...new Set([...chosen, ...inside.flatMap(groupOf)])];
  }

  // --- Pointer and keys -----------------------------------------------------

  const local = (e: MouseEvent): Point => {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const heading = () => (Number($("ed-heading").value) * Math.PI) / 180;

  canvas.onpointerdown = (e) => {
    // A value still being typed is taken for what was chosen then.
    (document.activeElement as HTMLElement | null)?.blur();
    canvas.setPointerCapture(e.pointerId);
    const screen = local(e),
      at = toMap(screen);
    if (e.button !== 0 || space) {
      drag = { kind: "pan", from: screen, cx: view.cx, cz: view.cz };
      return;
    }
    if (tool === "curve") {
      pen.c.size = size() as Point;
      surround();
      // With Shift, a point farther along a line that was split: every piece
      // between is brought in.
      const lead = pen.c.leading;
      if (e.shiftKey && pen.c.tool === "direct" && lead && layer) {
        const baseOf = (anchor?: string) =>
          history.now.lines.find((l) =>
            l.curve?.anchors.some((a) => a.id === anchor),
          )?.base;
        const hit = pen.c.hit(screen).anchor,
          from = baseOf(lead),
          to = baseOf(hit) ?? layer.near(at, 6 / view.scale, stored)?.id;
        const between = from && to && chain(layer.lines, from, to);
        if (between) {
          const had = layer.taken.size;
          takeBeside(between);
          pen.sync(history.now);
          // On the line itself, not on a point: only its points are shown.
          if (layer.taken.size > had && !pen.c.hit(screen).anchor)
            return refresh();
        }
      }
      // A built-in line under the pointer is taken up first, so that its
      // points may be pressed. Not by the pen, which draws there, nor while a
      // line is being drawn.
      const on = pen.c.hit(screen);
      if (
        pen.c.tool !== "pen" &&
        !pen.c.first &&
        !pen.c.penEnd() &&
        !on.anchor &&
        !on.segment
      ) {
        const id = holdAt(at) ?? pickUp(at);
        if (id) {
          pen.sync(history.now);
          // A first press on its line only shows its points: it neither bends
          // it nor adds to it. On a point, or with a tool meant for the line,
          // it goes on.
          if (
            !pen.c.hit(screen).anchor &&
            ["direct", "convert"].includes(pen.c.tool)
          ) {
            chosen = [id];
            return refresh();
          }
        }
      }
      // A line whose point is pressed brings the pieces that meet it.
      const pressed = pen.c.tool !== "pen" && pen.c.hit(screen).anchor;
      if (pressed) {
        const base = history.now.lines.find((l) =>
          l.curve?.anchors.some((a) => a.id === pressed),
        )?.base;
        if (base) takeBeside([base]);
        pen.sync(history.now);
      }
      // With Shift on a point already there, the pen is choosing, not drawing.
      if (
        e.shiftKey &&
        pen.c.tool === "pen" &&
        !pen.c.first &&
        pen.c.hit(screen).anchor
      )
        pen.use("direct");
      pen.c.down(screen, mods(e));
      return settle();
    }
    if (tool === "line") {
      drawing.push(e.altKey ? at : snap(at, history.now));
      return redraw();
    }
    if (tool === "place") {
      const made = P.place(
        history.now,
        $<HTMLSelectElement>("ed-template").value as P.TemplateId,
        at,
        heading(),
        $("ed-text").value,
      );
      tool = "select";
      chosen = made.ids;
      grip = undefined;
      const ids = new Set(made.ids),
        mark = <T extends P.Item>(items: T[]) =>
          items.map((i) => (ids.has(i.id) ? { ...i, added: true } : i));
      return change({
        ...made.data,
        lines: mark(made.data.lines),
        shapes: mark(made.data.shapes),
        texts: mark(made.data.texts),
        hatches: mark(made.data.hatches),
      });
    }
    if (tool === "align" && under) {
      // Picture points are kept in its own pixels, so it may be moved later.
      const { a, b, tx, ty } = under.at,
        d = a * a + b * b;
      const x = at[0] - tx,
        y = at[1] - ty;
      aligning.push(
        aligning.length % 2 ? at : [(a * x + b * y) / d, (a * y - b * x) / d],
      );
      if (aligning.length === 4) {
        const [p1, q1, p2, q2] = aligning,
          to = P.align(p1, p2, q1, q2);
        if (to) under.at = to;
        say(to ? "底圖已對齊" : "兩點太接近，請重新對齊");
        return pick("select");
      }
      status();
      return redraw();
    }
    const turn = turner();
    if (turn && dist(screen, turn.at) < 9) {
      drag = {
        kind: "turn",
        centre: turn.centre,
        from: Math.atan2(at[1] - turn.centre[1], at[0] - turn.centre[0]),
        base: history.now,
      };
      return;
    }
    // With Shift a press is about what is chosen, never about one of its points.
    const only =
      !e.shiftKey && chosen.length === 1 && P.find(history.now, chosen[0]);
    if (only && !(only as P.Line).curve)
      for (const [ring, points] of P.rings(only).entries()) {
        const index = points.findIndex((p) => dist(toScreen(p), screen) < 7);
        if (index >= 0) {
          grip = { ring, index };
          drag = {
            kind: "point",
            grip,
            from: at,
            screen,
            base: history.now,
            on: false,
          };
          return refresh();
        }
      }
    grip = undefined;
    const item = hit(at);
    const picked = !item && pickUp(at);
    if (picked) {
      // Chosen by the press; dragging from here moves the view, not the line.
      chosen = e.shiftKey ? [...new Set([...chosen, picked])] : [picked];
      drag = { kind: "pan", from: screen, cx: view.cx, cz: view.cz };
      return refresh();
    }
    if (!item) {
      if (e.shiftKey) {
        drag = { kind: "box", from: screen, to: screen };
        return refresh();
      }
      chosen = [];
      drag = { kind: "pan", from: screen, cx: view.cx, cz: view.cz };
      return refresh();
    }
    const group = e.altKey ? [item.id] : groupOf(item);
    if (e.shiftKey) {
      const off = chosen.includes(item.id);
      chosen = off
        ? chosen.filter((id) => !group.includes(id))
        : [...new Set([...chosen, ...group])];
      // What was taken out is not dragged, nor is the rest by its place.
      if (off) return refresh();
    } else if (!chosen.includes(item.id)) chosen = group;
    else if (e.altKey) chosen = group;
    drag = { kind: "move", from: at, screen, base: history.now, on: false };
    refresh();
  };

  canvas.onpointermove = (e) => {
    const screen = local(e),
      at = toMap(screen);
    cursor = at;
    if (tool === "curve" && !drag) {
      pen.c.size = size() as Point;
      if (!pen.c.drag) surround();
      pen.c.move(screen, mods(e));
      if (pen.c.drag) settle();
      else redraw();
      return;
    }
    if (!drag) {
      if (drawing.length) redraw();
      return;
    }
    if (drag.kind === "box") drag.to = screen;
    else if (drag.kind === "pan") {
      view.cx = drag.cx - (screen[0] - drag.from[0]) / view.scale;
      view.cz = drag.cz - (screen[1] - drag.from[1]) / view.scale;
    } else if (drag.kind === "move") {
      if (!drag.on && dist(screen, drag.screen) < 4) return;
      drag.on = true;
      preview = P.translate(
        drag.base,
        chosen,
        at[0] - drag.from[0],
        at[1] - drag.from[1],
      );
    } else if (drag.kind === "point") {
      if (!drag.on && dist(screen, drag.screen) < 4) return;
      drag.on = true;
      const item = P.find(drag.base, chosen[0])!,
        was = P.rings(item)[drag.grip.ring][drag.grip.index];
      // Moved by as much as the mouse, wherever beside it the press was.
      const to: Point = [
        was[0] + at[0] - drag.from[0],
        was[1] + at[1] - drag.from[1],
      ];
      preview = P.movePoint(
        drag.base,
        chosen[0],
        drag.grip.ring,
        drag.grip.index,
        "points" in item && !e.altKey ? snap(to, drag.base, chosen) : to,
      );
    } else {
      const to = Math.atan2(at[1] - drag.centre[1], at[0] - drag.centre[0]);
      preview = P.rotate(drag.base, chosen, to - drag.from, drag.centre);
    }
    redraw();
  };

  canvas.onpointerleave = () => {
    pointerOver = false;
    if (tool !== "curve" || pen.c.drag) return;
    pen.c.leave();
    redraw();
  };
  canvas.onpointerenter = () => (pointerOver = true);
  canvas.onpointerup = canvas.onpointercancel = (event) => {
    if (tool === "curve" && !drag) {
      if (event.type === "pointerup") pen.c.up(local(event), mods(event));
      else pen.c.cancel();
      return settle();
    }
    const was = drag;
    drag = undefined;
    if (preview) change(preview);
    else if (was?.kind === "box") {
      if (event.type === "pointerup") boxTake(was.from, was.to);
      refresh();
    }
  };

  canvas.ondblclick = (e) => {
    const at = toMap(local(e));
    if (tool === "line") return finishLine();
    // A curve is reshaped with the anchor tools.
    const only = chosen.length === 1 && P.find(history.now, chosen[0]);
    if (tool === "select" && only && (only as P.Line).curve)
      return curveTool("direct");
    if (tool !== "select" || chosen.length !== 1) return;
    const item = P.find(history.now, chosen[0])!;
    for (const [ring, points] of P.rings(item).entries()) {
      const close = !("points" in item);
      for (let i = 0; i < points.length - (close ? 0 : 1); i++) {
        const next = points[(i + 1) % points.length];
        if (segmentDistance(at, points[i], next) < 7 / view.scale) {
          if (points.some((p) => dist(p, at) < 7 / view.scale)) return;
          grip = { ring, index: i + 1 };
          return change(P.insertPoint(history.now, item.id, ring, i, at));
        }
      }
    }
  };

  canvas.onwheel = (e) => {
    e.preventDefault();
    const [w, h] = size();
    zoomAt(view, w, h, local(e), Math.exp(-e.deltaY * 0.0015), 0.1, 200);
    // What is under the pointer has changed.
    cursor = toMap(local(e));
    redraw();
  };
  canvas.oncontextmenu = (e) => e.preventDefault();

  function erase() {
    // A run chosen on a line is what goes, not the whole line.
    if (tool === "curve" && pen.c.chosenRun()) {
      pen.c.remove();
      return settle();
    }
    if (grip && chosen.length === 1) {
      const next = P.deletePoint(history.now, chosen[0], grip.ring, grip.index);
      if (next === history.now) say("節點已是最少數量，請刪除整個物件");
      grip = undefined;
      return change(next);
    }
    if (chosen.length) change(P.remove(history.now, chosen));
  }
  const turnBy = (degrees: number) => {
    const box = bounds(chosenItems(history.now));
    if (box)
      change(
        P.rotate(history.now, chosen, (degrees * Math.PI) / 180, [
          (box.x0 + box.x1) / 2,
          (box.z0 + box.z1) / 2,
        ]),
      );
  };

  window.onkeydown = (e) => {
    const field = (e.target as HTMLElement).matches("input,select,textarea");
    // Nor while a question is open over the drawing.
    if (field || document.querySelector("dialog[open]")) return;
    const key = e.key.toLowerCase();
    const command = e.ctrlKey || e.metaKey;
    if (command && (key === "z" || key === "y")) {
      e.preventDefault();
      // A drag or a first point under way is given up, and that is all.
      if (tool === "curve" && (pen.c.drag || pen.c.first)) {
        pen.c.undo();
        return settle();
      }
      return travel(
        key === "y" || e.shiftKey ? P.redo(history) : P.undo(history),
      );
    }
    if (command && key === "c") {
      if (copy()) e.preventDefault();
      return;
    }
    if (command && key === "v" && clip) {
      e.preventDefault();
      const middle = toMap(size().map((v) => v / 2) as Point);
      return paste(pointerOver ? cursor : middle);
    }
    if (command && key === "d" && chosen.length) {
      e.preventDefault();
      copy();
      return paste();
    }
    if (command && tool === "curve" && (key === "j" || key === "u")) {
      e.preventDefault();
      if (key === "j") pen.c.join();
      else {
        pen.c.snapOn = !pen.c.snapOn;
        $("ed-snap").checked = pen.c.snapOn;
        pen.c.resnap(mods(e));
      }
      return settle();
    }
    if (command) return;
    const picked =
      key === "p"
        ? "pen"
        : key === "a"
          ? "direct"
          : key === "+" || key === "="
            ? "insert"
            : key === "-"
              ? "remove"
              : key === "c"
                ? e.shiftKey
                  ? "convert"
                  : "scissors"
                : undefined;
    if (picked && !pen.c.drag) return curveTool(picked);
    if (tool === "curve" && key !== " ") {
      if (key === "shift" || key === "alt") pen.c.modifiers(mods(e));
      else if (key === "s") {
        pen.c.snapPaused = true;
        pen.c.resnap(mods(e));
      } else if (key === "enter") pen.c.finish();
      else if (key === "escape") {
        // With nothing left to give up, Escape leaves the anchor tools.
        if (!pen.c.drag && !pen.c.penEnd() && !pen.c.state.anchors.length)
          return pick("select");
        pen.c.escape();
      } else if (key === "r") return turnBy(e.shiftKey ? -5 : 5);
      else if (key === "delete" || key === "backspace") {
        e.preventDefault();
        pen.c.remove();
      } else if (key.startsWith("arrow")) {
        e.preventDefault();
        const by = e.shiftKey ? 1 : 0.1;
        const [x, z] = {
          arrowleft: [-1, 0],
          arrowright: [1, 0],
          arrowup: [0, -1],
          arrowdown: [0, 1],
        }[key]!;
        pen.c.nudge([x * by, z * by], e.repeat);
        return settle(e.repeat);
      } else return;
      return settle();
    }
    if (key === " ") {
      space = true;
      e.preventDefault();
    } else if (key === "delete" || key === "backspace") {
      e.preventDefault();
      if (tool === "line" && drawing.length) {
        drawing.pop();
        redraw();
      } else erase();
    } else if (key === "escape") {
      if (!drawing.length && tool === "select") chosen = [];
      pick("select");
    } else if (key === "enter" && tool === "line") finishLine();
    else if (key === "r") turnBy(e.shiftKey ? -5 : 5);
    else if (key.startsWith("arrow") && chosen.length) {
      e.preventDefault();
      const by = e.shiftKey ? 0.1 : 0.01;
      const [dx, dz] = {
        arrowleft: [-by, 0],
        arrowright: [by, 0],
        arrowup: [0, -by],
        arrowdown: [0, by],
      }[key]!;
      change(P.translate(history.now, chosen, dx, dz));
    }
  };
  window.onkeyup = (e) => {
    if (e.key === " ") space = false;
    if (tool !== "curve") return;
    if (e.key.toLowerCase() === "s") pen.c.snapPaused = false;
    else if (e.key.startsWith("Arrow")) return pen.c.nudgeEnd();
    else if (e.key !== "Shift" && e.key !== "Alt") return;
    pen.c.resnap(mods(e));
    if (pen.c.drag) settle();
    else redraw();
  };

  // --- Panels ---------------------------------------------------------------

  /** Changes some items' own settings. */
  const set = (ids: string[], values: Record<string, unknown>) => {
    const all = history.now;
    const map = (item: any) =>
      ids.includes(item.id) ? { ...item, ...values } : item;
    const next = {
      ...all,
      lines: all.lines.map(map),
      shapes: all.shapes.map(map),
      texts: all.texts.map(map),
      hatches: all.hatches.map(map),
    };
    // A setting given as undefined is taken away.
    change(JSON.parse(JSON.stringify(next)));
  };
  function properties() {
    const box = $("ed-props"),
      items = chosenItems(history.now),
      // The fields speak for these, whatever is chosen when they are left.
      ids = [...chosen];
    box.innerHTML = "<h3>屬性</h3>";
    if (!items.length) {
      box.insertAdjacentHTML("beforeend", "<p>尚未選取物件</p>");
      return;
    }
    const first: any = items[0];
    const name = first.base
      ? `原有標線（${nameOf(first.base)}）`
      : "char" in first
        ? "路面文字"
        : "points" in first
          ? first.role === "stop"
            ? "停止線"
            : first.role === "zone"
              ? "導流帶外框"
              : first.role === "edge"
                ? "路面邊線"
                : "線"
          : "kind" in first
            ? KINDS[first.kind as keyof typeof KINDS]
            : "導流帶（斜紋）";
    box.insertAdjacentHTML(
      "beforeend",
      `<p>${items.length > 1 ? `已選 ${items.length} 個物件` : name}</p>`,
    );
    const field = (
      label: string,
      input: HTMLInputElement | HTMLSelectElement,
      apply: (value: string) => void,
    ) => {
      const wrap = document.createElement("label");
      wrap.append(`${label} `, input);
      input.onchange = () => apply(input.value);
      box.append(wrap);
    };
    /** The value all of them have, or undefined where they differ. */
    const common = (key: string) =>
      items.every((i: any) => i[key] === first[key]) ? first[key] : undefined;
    const number = (
      label: string,
      value: number | undefined,
      key: string,
      step: number,
      scale = 1,
    ) => {
      const input = document.createElement("input");
      input.type = "number";
      input.step = String(step);
      input.value =
        value === undefined ? "" : String(+(value / scale).toFixed(3));
      field(label, input, (v) => {
        // Measured dashes give way to even ones when those are set.
        if (v !== "")
          set(ids, {
            [key]: Number(v) * scale,
            ...(key === "dash" || key === "gap" ? { spans: undefined } : {}),
          });
      });
    };
    if (items.every((i) => "color" in i)) {
      const select = document.createElement("select");
      select.innerHTML =
        '<option value="white">白</option><option value="orange">橘</option><option value="worn">磨損（灰）</option>';
      // Nothing shows where they differ.
      select.value = common("color") ?? "";
      field("顏色", select, (color) => set(ids, { color, tint: undefined }));
    }
    if (items.every((i) => "points" in i)) {
      number("線寬（公尺）", common("width"), "width", 0.05);
      const dashed = document.createElement("input");
      dashed.type = "checkbox";
      dashed.checked = items.every((i: any) => i.dash);
      dashed.indeterminate = !dashed.checked && items.some((i: any) => i.dash);
      field("虛線", dashed, () =>
        set(
          ids,
          dashed.checked
            ? { dash: 5, gap: 5, role: undefined }
            : {
                dash: undefined,
                gap: undefined,
                phase: undefined,
                spans: undefined,
              },
        ),
      );
      if (items.every((i: any) => i.dash)) {
        number("實段（公尺）", common("dash"), "dash", 0.5);
        number("間隔（公尺）", common("gap"), "gap", 0.5);
      }
    }
    if (items.length === 1 && "char" in first) {
      const input = document.createElement("input");
      input.value = first.char;
      input.maxLength = 2;
      field("字", input, (v) => {
        const char = [...v][0];
        if (char) set(ids, { char });
      });
    }
    if (items.every((i) => "char" in i)) {
      number("字寬", common("width"), "width", 0.1);
      number("字長", common("length"), "length", 0.1);
    }
    if (items.every((i) => "heading" in i)) {
      number("斜紋角度（度）", common("angle"), "angle", 5, Math.PI / 180);
      number("條寬（公尺）", common("width"), "width", 0.05);
      number("間距（公尺）", common("pitch"), "pitch", 0.1);
    }
    if (items.some((i) => "points" in i && !i.curve)) {
      const b = document.createElement("button");
      b.textContent = "轉成曲線（可拉錨點）";
      b.onclick = () => {
        change(P.toCurve(history.now, ids));
        curveTool("direct");
      };
      box.append(b);
    }
    const row = document.createElement("p");
    row.append("旋轉 ");
    for (const by of [-15, -1, 1, 15]) {
      const b = document.createElement("button");
      b.textContent = `${by > 0 ? "+" : ""}${by}°`;
      b.onclick = () => turnBy(by);
      row.append(b);
    }
    box.append(row);
  }

  for (const b of document.querySelectorAll<HTMLElement>("[data-tool]"))
    b.onclick = () => {
      b.blur();
      pick(b.dataset.tool as Tool);
    };
  $("ed-template").onchange = () => pick("place");
  for (const b of document.querySelectorAll<HTMLElement>("[data-curve]"))
    b.onclick = () => {
      b.blur();
      curveTool(b.dataset.curve as PenTool);
    };
  for (const [id, key] of [
    ["ed-snap", "snapOn"],
    ["ed-grid", "grid"],
    ["ed-guides", "guides"],
  ] as const)
    $(id).onchange = () => {
      pen.c[key] = $(id).checked;
      pen.c.snap = null;
      $(id).blur();
      redraw();
    };
  const places = [...PLACES];
  /** The whole lake and places round it, from the ring itself. */
  function addPlaces() {
    if (!road) return;
    const pts = road.ring.pts,
      xs = pts.map((p) => p.x),
      zs = pts.map((p) => p.z),
      [w, h] = size();
    const group = document.createElement("optgroup");
    group.label = "環湖";
    const add = (name: string, cx: number, cz: number, scale: number) => {
      group.append(new Option(name, String(places.length)));
      places.push({ name, cx, cz, scale });
    };
    add(
      "環湖全覽",
      (Math.min(...xs) + Math.max(...xs)) / 2,
      (Math.min(...zs) + Math.max(...zs)) / 2,
      0.9 *
        Math.min(
          w / (Math.max(...xs) - Math.min(...xs)),
          h / (Math.max(...zs) - Math.min(...zs)),
        ),
    );
    const at = (name: string, i: number) => add(name, pts[i].x, pts[i].z, 4);
    const nearest = (x: number, z: number) =>
      pts.reduce(
        (best, p, i) =>
          Math.hypot(p.x - x, p.z - z) <
          Math.hypot(pts[best].x - x, pts[best].z - z)
            ? i
            : best,
        0,
      );
    for (const [name, x, z] of [
      ["大石公園", -384, -321],
      ["長崎公園", 684, -382],
      ["船津", 1650, 1770],
      ["八木崎", 537, 1027],
      ["勝山", -1870, 2020],
    ] as const)
      at(name, nearest(x, z));
    const length = road.ring.lengthM;
    for (let s = 0; s < length; s += 1000) {
      const i = road.ring.stations.findIndex((v) => v >= s);
      at(`環線 ${s / 1000} km`, i);
    }
    $<HTMLSelectElement>("ed-go").append(group);
  }
  $("ed-go").onchange = () => {
    const place = places[Number($<HTMLSelectElement>("ed-go").value)];
    Object.assign(view, {
      cx: place.cx,
      cz: place.cz,
      scale: place.scale,
    });
    $<HTMLSelectElement>("ed-go").value = "";
    $("ed-go").blur();
    redraw();
  };
  const button = (id: string, act: () => void) => {
    const b = $(id);
    if (b)
      b.onclick = () => {
        b.blur();
        act();
      };
  };
  button("ed-undo", () => travel(P.undo(history)));
  button("ed-redo", () => travel(P.redo(history)));
  button("ed-delete", erase);
  /** Whether the data file's own markings are not as in the file. */
  const written = (data = history.now) => P.serialise(files.plain(data));
  const changedNorth = () => written() !== written(fileData);
  const keep = () => {
    if (!layer) return;
    fileStored = editsNow();
    E.clearEdits(localStorage);
  };
  const settled = (data: P.PaintData) => {
    saved = data;
    savedStored = stored;
  };
  button("ed-save", () => {
    try {
      const edits = editsNow(),
        own = changedEdits();
      E.keepEdits(localStorage, !!layer, own, edits);
      // A draft of the data file that changes nothing would only go stale.
      if (changedNorth() || !own)
        P.saveDraft(localStorage, files.plain(history.now));
      else P.clearDraft(localStorage);
      hasDraft = true;
      settled(history.now);
      say("已存到瀏覽器暫存，重新整理遊戲即套用（僅此裝置）。");
    } catch (e: any) {
      say(`無法暫存：${e.message}`);
    }
    status();
  });
  button("ed-discard", () => {
    if (!confirm("丟棄瀏覽器暫存，回到專案檔的標線？（可再按復原取回）"))
      return;
    P.clearDraft(localStorage);
    E.clearEdits(localStorage);
    hasDraft = false;
    // Lines let go for the draft's conflicts are back in every step, as they
    // were, before the file's edits are laid over them.
    take(
      Object.keys(fileStored.edits).filter((id) =>
        layer?.applies(fileStored, id),
      ),
    );
    const data = layer ? layer.compose(fileData, fileStored) : fileData;
    stored = fileStored;
    fileData = data;
    settled(data);
    say("已丟棄暫存。");
    change(data);
  });
  // Only the dev server can write the files; the built game has none of this.
  const post = async (route: string, body: string) => {
    const res = await fetch(route, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    });
    const reply = await res.json();
    if (!res.ok) throw new Error(reply.message || `HTTP ${res.status}`);
  };
  const writeBack = async () => {
    const data = history.now,
      edits = editsNow(),
      own = changedEdits();
    try {
      await post("/__paint", written(data));
      if (own) await post("/__paintedits", E.serialise(edits));
      P.clearDraft(localStorage);
      keep();
      hasDraft = false;
      fileData = data;
      settled(data);
      say(
        `已寫回 src/road-data/north-paint.json${own ? " 與 paint-edits.json" : ""}，請跑 npm test 後提交。`,
      );
    } catch (e: any) {
      say(`寫回失敗：${e.message}`);
    }
    status();
  };
  if (import.meta.env.DEV) {
    button("ed-write", writeBack);
    button("ed-commit", async () => {
      const data = history.now,
        edits = editsNow(),
        own = changedEdits(),
        north = changedNorth();
      const { saveAndCommit } = await import("./savecommit");
      const messages: string[] = [];
      if (north || !own) {
        const result = await saveAndCommit("paint", files.plain(data));
        if (!result?.saved) return;
        P.clearDraft(localStorage);
        fileData = data;
        messages.push(result.message);
      }
      if (own) {
        const result = await saveAndCommit("edits", edits);
        if (!result?.saved) return;
        keep();
        messages.push(result.message);
      }
      P.clearDraft(localStorage);
      hasDraft = false;
      settled(data);
      say(messages.join("　"));
      status();
    });
  }
  const download = (name: string, text: string) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([text], { type: "application/json" }),
    );
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  button("ed-export", () => download("north-paint.json", written()));
  button("ed-export-edits", () =>
    download("paint-edits.json", E.serialise(editsNow())),
  );
  $("ed-import").onchange = async () => {
    const chosenFile = $("ed-import").files?.[0];
    $("ed-import").value = "";
    if (!chosenFile) return;
    try {
      if (chosenFile.size > 2e6) throw new Error("檔案太大");
      const read = JSON.parse(await chosenFile.text());
      if (read?.edits) {
        if (!layer) throw new Error("原有標線尚未載入");
        const edits = E.validate(read);
        // Every line they name is taken up, then changed as they say.
        take(
          Object.keys(edits.edits).filter(
            (id) => layer!.lines.get(id)?.fp === edits.edits[id].fp,
          ),
        );
        stored = edits;
        change(layer.compose(history.now, edits));
      } else {
        const data = P.validate(read);
        change(layer ? layer.compose(data, editsNow()) : data);
      }
      check();
      say("已匯入，確認後請儲存。");
    } catch (e: any) {
      say(`匯入失敗：${e.message}`);
    }
  };

  const underlay = () => {
    $<HTMLButtonElement>("ed-align").disabled = !under;
    $<HTMLButtonElement>("ed-unload").disabled = !under;
    redraw();
  };
  $("ed-image").onchange = () => {
    const picture = $("ed-image").files?.[0];
    $("ed-image").value = "";
    if (!picture) return;
    const url = URL.createObjectURL(picture),
      image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      // Laid across the middle of the view until it is aligned.
      const a = (size()[0] * 0.6) / view.scale / image.width;
      under = {
        image,
        at: {
          a,
          b: 0,
          tx: view.cx - (a * image.width) / 2,
          ty: view.cz - (a * image.height) / 2,
        },
      };
      say("底圖已載入，請用「兩點對齊」。");
      underlay();
    };
    image.onerror = () => say("無法讀取這個圖片");
    image.src = url;
  };
  button("ed-align", () => pick("align"));
  button("ed-unload", () => {
    under = undefined;
    pick("select");
    underlay();
  });
  $("ed-opacity").oninput = redraw;

  window.onresize = redraw;
  window.onbeforeunload = (e) => {
    if (history.now !== saved || stored !== savedStored) e.preventDefault();
  };
  const param = new URLSearchParams(location.search);
  // Shown first, then the built-in markings are collected: it takes seconds.
  let collected = 0,
    held: ReturnType<typeof E.readEdits> = {};
  if (road) {
    say("正在收集全地圖的原有標線…");
    refresh();
    await new Promise((done) =>
      requestAnimationFrame(() => requestAnimationFrame(done)),
    );
    const began = performance.now();
    try {
      // For the browser test: the collection fails.
      if (param.has("check") && (window as any).__failPaint)
        throw new Error("check");
      layer = new BaseLayer(
        collectPaint(road.map, road.profile, road.stretches, road.align),
      );
      held = E.readEdits(localStorage);
      stored = savedStored = held.data ?? fileStored;
      hasDraft ||= !!held.data;
      // The file's edits first, so that every line they name is at hand.
      fileData = layer.compose(fileData, fileStored);
      history = P.history(layer.compose(history.now, stored));
      saved = history.now;
      say("");
    } catch (e: any) {
      say(`原有標線載入失敗：${e.message}`);
    }
    collected = performance.now() - began;
    addPlaces();
  }
  refresh();
  check();
  if (broken || held.broken)
    say("瀏覽器裡的暫存無法使用，已改開專案檔；再按「瀏覽器暫存」會蓋掉它。");
  // For the browser test.
  if (param.has("check"))
    (window as any).__editor = {
      data: () => history.now,
      faults: () => faults,
      screen: (at: Point) => {
        const r = canvas.getBoundingClientRect(),
          [x, y] = toScreen(at);
        return [r.left + x, r.top + y];
      },
      chosen: () => chosen,
      steps: () => history.past.length,
      view: (cx: number, cz: number, scale: number) => {
        Object.assign(view, { cx, cz, scale });
        redraw();
      },
      pen: () => ({ tool: pen.c.tool, anchors: pen.c.state.anchors }),
      /** For the browser test of the built-in markings. */
      base: () => [...layer!.lines.values()],
      edits: () => editsNow(),
      warnings: () => warnings,
      timing: () => ({ collected, frame }),
    };
}
