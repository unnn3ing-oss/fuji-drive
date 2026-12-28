// The road width editor (?editor=edges): the two kerbs of a stretch of the
// ordinary ring road, seen from above and dragged in or out. roadedits.ts lays
// the widths on the road, the same for the game, and roadeditcheck.ts judges
// them. Lanes, dividers and line styles are not edited here. Loaded only when
// asked for.
import * as T from "three/webgpu";
import { editorTabs } from "./editortabs";
import { roadSurface, toScreen, toWorld, zoomAt, type XZ } from "./editorview";
import { judge } from "./roadeditjudge";
import * as E from "./roadedits";
import * as D from "./roadeditsdata";

/** Places to go to; the view opens on the first. */
const PLACES = [
  { name: "大石公園一帶", cx: -385, cz: -320, scale: 5 },
  { name: "長崎公園東側", cx: 700, cz: -390, scale: 5 },
  { name: "八木崎", cx: 540, cz: 1025, scale: 5 },
  { name: "勝山", cx: -1870, cz: 2015, scale: 5 },
  { name: "全地圖", cx: -400, cz: 450, scale: 0.15 },
];
const SIDES = ["left", "right"] as const;
type SideName = (typeof SIDES)[number];
const HUE: Record<SideName, string> = { left: "#ffb03a", right: "#45d7ff" };
const NAME: Record<SideName, string> = { left: "左", right: "右" };

export async function run() {
  editorTabs("edges");
  const root = document.createElement("div");
  root.id = "ed";
  root.className = "edges";
  root.innerHTML = `<header>
<strong>邊界與分道</strong><span id="re-source"></span>
<label>前往 <select id="re-place"></select></label>
<span class="group"><button id="re-undo" title="Ctrl/⌘+Z">復原</button><button id="re-redo" title="Shift+Ctrl/⌘+Z">重做</button></span>
<a id="re-drive" class="drive" href="./?roadedits=draft">用草稿試駕</a><a href="./">回遊戲</a></header>
<canvas id="re-map" tabindex="0" aria-label="道路俯視圖"></canvas>
<aside>
<section><h3>路段</h3><p><button id="re-pick">選路段（點兩端）</button></p><ul id="re-list"></ul></section>
<section id="re-detail" hidden><h3>這一段的寬度</h3><p id="re-length"></p>
<p><label>整段左側 <input id="re-all-left" type="number" step="0.05" min="${E.MIN_HALF}" max="${E.MAX_HALF}" /> m</label>
<label>整段右側 <input id="re-all-right" type="number" step="0.05" min="${E.MIN_HALF}" max="${E.MAX_HALF}" /> m</label></p>
<table><thead><tr><th>里程 m</th><th>左 m</th><th>右 m</th><th>合計</th><th></th></tr></thead><tbody id="re-handles"></tbody></table>
<p><button id="re-add">加控制點（點路段上）</button></p></section>
<section><h3>檢查</h3><p id="re-state" role="status"></p><ul id="re-problems"></ul></section>
<section><h3>檔案</h3><p><button id="re-export">匯出 JSON</button> <label class="file">匯入 JSON<input id="re-import" type="file" accept=".json,application/json" /></label> <button id="re-discard">捨棄草稿</button></p>
<p id="re-save"></p></section>
<section><p>寬度是中線到鋪面邊緣的公尺數，原本左右各 ${E.BASE_HALF} m；可調 ${E.MIN_HALF}–${E.MAX_HALF} m（下限讓 AI 車放得下），每公尺最多變 ${E.MAX_TAPER} m。兩端固定接回原寬度。外側線、車道與 AI 車跟著路緣走，中線不動。自訂寬度一律標為<b>推定</b>。車道數、分隔線與線型之後才做。</p></section>
</aside>
<footer><span id="re-message"></span><span>紅色路段不可編輯（指上去看原因）。拖曳空白處平移，滾輪縮放。</span></footer>`;
  document.body.append(root);
  const $ = <X extends HTMLElement = HTMLElement>(id: string) =>
    root.querySelector(`#${id}`) as X;
  const say = (words: string) => ($("re-message").textContent = words);

  const load = async (name: string) => {
    const res = await fetch(new URL(name, location.href));
    if (!res.ok) throw new Error(`${name}：HTTP ${res.status}`);
    return res.json();
  };
  const [map, profile, survey] = await Promise.all(
    ["world.json", "profile.json", "ring-survey.json"].map(load),
  );
  // The road as it is without any widths: what edits are drawn on.
  const base = roadSurface(map, profile, survey.stretches, D.emptyEdits());
  const ring = base.ring,
    pts = ring.pts;
  const around = { ...base.around, bridge: map.bridge };
  const zone = E.zones(ring, around);
  const blocked = pts.map((_, i) => zone(i));

  const project = E.roadEdits();
  const kept = D.readDraft(localStorage);
  if (kept.broken && kept.text) localStorage.setItem(D.ASIDE, kept.text);
  let data: D.RoadEdits = kept.data ?? project,
    drafted = !!kept.data;
  const undos: D.RoadEdits[] = [],
    redos: D.RoadEdits[] = [];
  let selected: string | undefined = data.edits[0]?.id;
  let picking: { first?: number } | undefined,
    adding = false;
  let problems: E.Problem[] = [],
    checking = false;
  const judging = judge({ map, profile, stretches: survey.stretches });
  const view = { cx: PLACES[0].cx, cz: PLACES[0].cz, scale: PLACES[0].scale };

  const edit = () => data.edits.find((e) => e.id === selected);
  const place = (e: D.RoadEdit) => {
    const at = E.locateEdit(ring, e);
    return "why" in at ? undefined : (at as { a: number; b: number });
  };
  /** Where `s` metres into a stretch is, and the way to its left there. */
  function on(a: number, s: number) {
    const at = ring.stations[a] + s;
    let i = a;
    while (i < pts.length - 2 && ring.stations[i + 1] <= at) i++;
    const t = T.MathUtils.clamp(
      (at - ring.stations[i]) / (ring.stations[i + 1] - ring.stations[i]),
      0,
      1,
    );
    const p = pts[i].clone().lerp(pts[i + 1], t),
      side = ring.side[i].clone().lerp(ring.side[i + 1], t).normalize();
    return { p, side };
  }
  const offset = (p: T.Vector3, side: T.Vector3, w: number): XZ => [
    p.x + side.x * w,
    p.z + side.z * w,
  ];
  const nearestPoint = ([x, z]: XZ) =>
    pts.reduce(
      (b, q, i) =>
        Math.hypot(q.x - x, q.z - z) < Math.hypot(pts[b].x - x, pts[b].z - z)
          ? i
          : b,
      0,
    );

  // --- Changes ---------------------------------------------------------------
  function keep() {
    localStorage.setItem(D.DRAFT, JSON.stringify(data));
    drafted = true;
  }
  function commit(next: D.RoadEdits) {
    if (JSON.stringify(next) === JSON.stringify(data)) return render();
    undos.push(data);
    if (undos.length > 200) undos.shift();
    redos.length = 0;
    data = next;
    keep();
    check();
  }
  const change = (id: string, f: (e: D.RoadEdit) => D.RoadEdit) =>
    commit({
      ...data,
      edits: data.edits.map((e) => (e.id === id ? f(e) : e)),
    });
  function step(from: D.RoadEdits[], to: D.RoadEdits[]) {
    const next = from.pop();
    if (!next) return;
    to.push(data);
    data = next;
    keep();
    check();
  }
  let timer = 0,
    asked = 0;
  /** Judges the widths a moment after the last change. */
  function check() {
    checking = true;
    problems = [];
    render();
    clearTimeout(timer);
    const mine = ++asked;
    timer = window.setTimeout(async () => {
      try {
        const found = data.edits.length ? await judging.ask(data) : [];
        if (mine !== asked) return;
        problems = found;
      } catch (e: any) {
        if (mine !== asked) return;
        problems = [{ id: "", kind: "reject", why: `無法檢查：${e.message}` }];
      }
      checking = false;
      render();
    }, 300);
  }

  function pick(i: number) {
    if (blocked[i]) return say(`這裡不可編輯：${blocked[i]}`);
    if (picking!.first === undefined) {
      picking!.first = i;
      say("再點路段的另一端。");
      return draw();
    }
    const [a, b] = [picking!.first, i].sort((u, v) => u - v);
    const long = ring.stations[b] - ring.stations[a];
    if (long < E.SHORTEST || long > E.LONGEST)
      return say(`路段長度要在 ${E.SHORTEST}–${E.LONGEST} m 之間。`);
    for (let k = a; k <= b; k++)
      if (blocked[k]) return say(`中間有不可編輯的路段：${blocked[k]}`);
    if (
      data.edits.some((e) => {
        const at = place(e);
        return at && a < at.b && b > at.a;
      })
    )
      return say("與另一段覆寫重疊。");
    let n = 1;
    while (data.edits.some((e) => e.id === `w${n}`)) n++;
    selected = `w${n}`;
    picking = undefined;
    $("re-pick").classList.remove("on");
    say("拖曳橘色（左）與藍色（右）控制點調整路緣。");
    commit({ ...data, edits: [...data.edits, E.makeEdit(ring, selected, a, b)] });
  }
  function addHandle(p: XZ) {
    const e = edit(),
      at = e && place(e);
    if (!e || !at) return;
    const i = nearestPoint(p);
    if (i <= at.a || i >= at.b) return say("請點在這一段路上。");
    const s = Math.round((ring.stations[i] - ring.stations[at.a]) * 10) / 10;
    if (e.handles.some((h) => Math.abs(h.at - s) < 3))
      return say("這附近已經有控制點。");
    const w = E.widthsAt(e, s);
    adding = false;
    $("re-add").classList.remove("on");
    change(e.id, (e) => ({
      ...e,
      handles: [...e.handles, { at: s, ...w }].sort((u, v) => u.at - v.at),
    }));
  }

  // --- The drawing -----------------------------------------------------------
  const canvas = $<HTMLCanvasElement>("re-map"),
    g = canvas.getContext("2d")!;
  const size = () => [canvas.clientWidth, canvas.clientHeight];
  const screen = (p: XZ) => toScreen(view, size()[0], size()[1], p);
  const world = (x: number, y: number) =>
    toWorld(view, size()[0], size()[1], [x, y]);

  /** The handles of the chosen stretch on the screen. */
  function grips() {
    const e = edit(),
      at = e && place(e);
    if (!e || !at) return [];
    return e.handles.flatMap((h, k) => {
      const { p, side } = on(at.a, h.at);
      return SIDES.map((name) => ({
        k,
        name,
        at: screen(offset(p, side, name === "left" ? h.left : -h.right)),
        width: h[name],
      }));
    });
  }
  function line(points: XZ[], color: string, width: number, dash: number[] = []) {
    g.strokeStyle = color;
    g.lineWidth = width;
    g.setLineDash(dash);
    g.beginPath();
    points.forEach((p, i) => {
      const [x, y] = screen(p);
      i ? g.lineTo(x, y) : g.moveTo(x, y);
    });
    g.stroke();
    g.setLineDash([]);
  }
  function fill(points: XZ[], color: string) {
    g.fillStyle = color;
    g.beginPath();
    points.forEach((p, i) => {
      const [x, y] = screen(p);
      i ? g.lineTo(x, y) : g.moveTo(x, y);
    });
    g.closePath();
    g.fill();
  }
  function draw() {
    const [w, h] = size();
    const dpr = devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * dpr))
      canvas.width = Math.round(w * dpr);
    if (canvas.height !== Math.round(h * dpr))
      canvas.height = Math.round(h * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = "#26392a";
    g.fillRect(0, 0, w, h);
    const [x0, z0] = world(-200, -200),
      [x1, z1] = world(w + 200, h + 200);
    const seen = ([x, z]: XZ) => x > x0 && x < x1 && z > z0 && z < z1;
    g.save();
    fill(map.lake as XZ[], "#2c5d72");
    for (const q of base.quads) if (seen(q[0])) fill(q, "#4a4d52");
    for (const [x, z] of map.homes as XZ[])
      if (seen([x, z]))
        fill(
          [
            [x - 4.5, z - 3.5],
            [x + 4.5, z - 3.5],
            [x + 4.5, z + 3.5],
            [x - 4.5, z + 3.5],
          ],
          "#b9ab8d",
        );
    // The stretches of the player, at their widths.
    for (const e of data.edits) {
      const at = place(e);
      if (!at) continue;
      const count = Math.max(1, Math.ceil(e.length));
      const rows = Array.from({ length: count + 1 }, (_, k) => {
        const s = (e.length * k) / count;
        return { ...on(at.a, s), ...E.widthsAt(e, s) };
      });
      if (!rows.some((r) => seen([r.p.x, r.p.z]))) continue;
      const kerb = (sign: number, inset = 0) =>
        rows.map((r) =>
          offset(r.p, r.side, sign * ((sign > 0 ? r.left : r.right) - inset)),
        );
      fill([...kerb(1), ...kerb(-1).reverse()], "#63676e");
      // The painted edge lines and the lines the AI cars keep to.
      for (const sign of [1, -1]) {
        line(kerb(sign, 0.4), "#e8e8e2", Math.max(1, 0.15 * view.scale));
        line(
          rows.map((r) =>
            offset(r.p, r.side, (sign * ((sign > 0 ? r.left : r.right) - 0.46)) / 2),
          ),
          "#7dff6b90",
          1,
          [6, 6],
        );
      }
      const bad = problems.some((p) => p.id === e.id);
      for (const [sign, name] of [
        [1, "left"],
        [-1, "right"],
      ] as const) {
        line(
          kerb(sign),
          bad ? "#ff5050" : e.id === selected ? HUE[name] : "#ffffffb0",
          2,
        );
        // Where the kerb was.
        line(
          rows.map((r) => offset(r.p, r.side, sign * E.BASE_HALF)),
          "#ffffff55",
          1,
          [3, 5],
        );
      }
    }
    line([...pts, pts[0]].map((p): XZ => [p.x, p.z]), "#ffffff70", 1, [8, 8]);
    // Where nothing may be changed.
    for (let i = 0; i + 1 < pts.length; i++)
      if (blocked[i] && blocked[i + 1] && seen([pts[i].x, pts[i].z]))
        line(
          [
            [pts[i].x, pts[i].z],
            [pts[i + 1].x, pts[i + 1].z],
          ],
          "#ff5a5a",
          3,
        );
    const dot = (p: XZ, color: string, r = 6) => {
      g.fillStyle = color;
      g.strokeStyle = "#000";
      g.lineWidth = 1;
      g.beginPath();
      g.arc(p[0], p[1], r, 0, 7);
      g.fill();
      g.stroke();
    };
    const e = edit(),
      at = e && place(e);
    if (e && at) {
      for (const i of [at.a, at.b]) dot(screen([pts[i].x, pts[i].z]), "#fff", 5);
      g.font = "12px system-ui";
      g.textBaseline = "middle";
      for (const grip of grips()) {
        dot(grip.at, HUE[grip.name]);
        if (view.scale < 2.5) continue;
        const { p, side } = on(at.a, e.handles[grip.k].at);
        const out = screen(
          offset(p, side, (grip.name === "left" ? 1 : -1) * (grip.width + 14 / view.scale)),
        );
        g.textAlign = out[0] < grip.at[0] ? "right" : "left";
        g.fillStyle = "#fff";
        g.fillText(`${grip.width.toFixed(2)} m`, out[0], out[1]);
      }
    }
    for (const p of problems)
      if (p.p) dot(screen(p.p), "#ff2020", 7);
    if (picking?.first !== undefined)
      dot(screen([pts[picking.first].x, pts[picking.first].z]), "#fff", 7);
    g.restore();
  }

  // --- The side panel --------------------------------------------------------
  const esc = (s: string) =>
    s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  function named(e: D.RoadEdit) {
    const at = place(e);
    return at
      ? `${e.id}　環線 ${(ring.stations[at.a] / 1000).toFixed(2)}–${(ring.stations[at.b] / 1000).toFixed(2)} km`
      : `${e.id}　(${e.from.map(Math.round).join(", ")}) 起`;
  }
  function panel() {
    $("re-source").textContent = drafted ? "目前：本機草稿" : "目前：專案檔";
    $("re-source").className = drafted ? "draft" : "";
    $<HTMLButtonElement>("re-undo").disabled = !undos.length;
    $<HTMLButtonElement>("re-redo").disabled = !redos.length;
    $("re-list").innerHTML = data.edits
      .map(
        (e) =>
          `<li data-id="${esc(e.id)}" class="${e.id === selected ? "on" : ""}">${esc(named(e))}（推定）${
            problems.some((p) => p.id === e.id)
              ? ' <span class="bad">未通過檢查</span>'
              : ""
          }<br><button data-act="edit">編輯</button><button data-act="restore">還原此段</button></li>`,
      )
      .join("");
    const e = edit();
    $("re-detail").hidden = !e;
    if (e) {
      $("re-length").textContent =
        `${named(e)}，長 ${e.length.toFixed(0)} m，推定。兩端為原寬度 ${(2 * E.BASE_HALF).toFixed(1)} m。`;
      for (const name of SIDES) {
        const all = e.handles.map((h) => h[name]);
        $<HTMLInputElement>(`re-all-${name}`).value = all.every(
          (v) => v === all[0],
        )
          ? all[0].toFixed(2)
          : "";
      }
      $("re-handles").innerHTML = e.handles
        .map(
          (h, k) =>
            `<tr data-k="${k}"><td>${h.at.toFixed(0)}</td>${SIDES.map(
              (name) =>
                `<td><input type="number" step="0.05" min="${E.MIN_HALF}" max="${E.MAX_HALF}" data-side="${name}" aria-label="${NAME[name]}側寬度" value="${h[name].toFixed(2)}" /></td>`,
            ).join(
              "",
            )}<td>${(h.left + h.right).toFixed(2)}</td><td><button data-act="drop"${e.handles.length < 2 ? " disabled" : ""}>刪</button></td></tr>`,
        )
        .join("");
    }
    $("re-state").textContent = checking
      ? "檢查中…"
      : problems.length
        ? "有問題，修好前不能存檔，試駕也不會套用這幾段。草稿與匯出不受影響。"
        : data.edits.length
          ? "檢查通過。"
          : "沒有任何寬度覆寫。";
    $("re-problems").innerHTML = problems
      .map(
        (p, k) =>
          `<li><button data-k="${k}">${esc(p.id)} ${p.kind === "conflict" ? "衝突（原道路已改變，不套用，資料保留）：" : ""}${esc(p.why)}</button></li>`,
      )
      .join("");
    const save = root.querySelector<HTMLButtonElement>("#re-commit");
    if (save) save.disabled = checking || problems.length > 0;
  }
  function render() {
    panel();
    draw();
  }

  // --- Controls --------------------------------------------------------------
  const places = $<HTMLSelectElement>("re-place");
  PLACES.forEach((p, i) => places.add(new Option(p.name, String(i))));
  places.onchange = () => {
    const { cx, cz, scale } = PLACES[+places.value];
    Object.assign(view, { cx, cz, scale });
    draw();
  };
  $("re-pick").onclick = () => {
    picking = picking ? undefined : {};
    adding = false;
    $("re-add").classList.remove("on");
    $("re-pick").classList.toggle("on", !!picking);
    say(picking ? "點路段的一端。" : "");
    draw();
  };
  $("re-add").onclick = () => {
    adding = !adding;
    picking = undefined;
    $("re-pick").classList.remove("on");
    $("re-add").classList.toggle("on", adding);
    say(adding ? "點路段上要加控制點的位置。" : "");
  };
  $("re-undo").onclick = () => step(undos, redos);
  $("re-redo").onclick = () => step(redos, undos);
  $("re-list").onclick = (ev) => {
    const button = (ev.target as HTMLElement).closest("button"),
      id = button?.closest("li")?.dataset.id;
    if (!button || !id) return;
    if (button.dataset.act === "restore") {
      if (selected === id) selected = undefined;
      return commit({ ...data, edits: data.edits.filter((e) => e.id !== id) });
    }
    selected = id;
    const e = edit()!;
    Object.assign(view, {
      cx: (e.from[0] + e.to[0]) / 2,
      cz: (e.from[1] + e.to[1]) / 2,
      scale: T.MathUtils.clamp((size()[0] * 0.7) / e.length, 1, 8),
    });
    render();
  };
  const typed = (input: HTMLInputElement) => {
    const v = Number(input.value);
    return input.value && v > 0 && v <= 20 ? v : undefined;
  };
  for (const name of SIDES)
    $<HTMLInputElement>(`re-all-${name}`).onchange = (ev) => {
      const v = typed(ev.target as HTMLInputElement),
        e = edit();
      if (e && v !== undefined)
        change(e.id, (e) => ({
          ...e,
          handles: e.handles.map((h) => ({ ...h, [name]: v })),
        }));
    };
  $("re-handles").onchange = (ev) => {
    const input = ev.target as HTMLInputElement,
      k = Number(input.closest("tr")!.dataset.k),
      v = typed(input),
      e = edit();
    if (e && v !== undefined)
      change(e.id, (e) => ({
        ...e,
        handles: e.handles.map((h, i) =>
          i === k ? { ...h, [input.dataset.side!]: v } : h,
        ),
      }));
    else render();
  };
  $("re-handles").onclick = (ev) => {
    const button = (ev.target as HTMLElement).closest("button");
    if (!button) return;
    const k = Number(button.closest("tr")!.dataset.k),
      e = edit()!;
    change(e.id, (e) => ({
      ...e,
      handles: e.handles.filter((_, i) => i !== k),
    }));
  };
  $("re-problems").onclick = (ev) => {
    const k = (ev.target as HTMLElement).closest("button")?.dataset.k;
    const p = k === undefined ? undefined : problems[+k];
    if (!p) return;
    if (p.id) selected = p.id;
    if (p.p) Object.assign(view, { cx: p.p[0], cz: p.p[1], scale: 7 });
    render();
  };
  $("re-export").onclick = () => {
    const url = URL.createObjectURL(
      new Blob([D.serialise(data)], { type: "application/json" }),
    );
    const a = Object.assign(document.createElement("a"), {
      href: url,
      download: "road-edits.json",
    });
    a.click();
    URL.revokeObjectURL(url);
  };
  $<HTMLInputElement>("re-import").onchange = async (ev) => {
    const input = ev.target as HTMLInputElement,
      file = input.files?.[0];
    input.value = "";
    if (!file) return;
    try {
      const next = D.validate(JSON.parse(await file.text()));
      selected = next.edits[0]?.id;
      say(`已匯入 ${next.edits.length} 段。`);
      commit(next);
    } catch (e: any) {
      say(`匯入失敗：${e.message}`);
    }
  };
  $("re-discard").onclick = () => {
    if (!confirm("捨棄本機草稿，回到專案檔的寬度？")) return;
    localStorage.removeItem(D.DRAFT);
    undos.push(data);
    redos.length = 0;
    data = project;
    drafted = false;
    selected = data.edits[0]?.id;
    check();
  };
  if (import.meta.env.DEV) {
    const button = document.createElement("button");
    button.id = "re-commit";
    button.textContent = "存檔＋本機 commit";
    button.onclick = async () => {
      const { saveAndCommit } = await import("./savecommit");
      const result = await saveAndCommit("edges", data);
      if (result) say(result.message);
    };
    $("re-save").append(button);
  }

  // --- The mouse and keys ----------------------------------------------------
  let drag:
    | { grip: { k: number; name: SideName }; was: D.RoadEdits }
    | { from: XZ; cx: number; cz: number; moved: boolean }
    | undefined;
  canvas.onpointerdown = (ev) => {
    canvas.setPointerCapture(ev.pointerId);
    canvas.focus();
    const hit = grips().find(
      (grip) => Math.hypot(grip.at[0] - ev.offsetX, grip.at[1] - ev.offsetY) < 10,
    );
    drag =
      hit && !picking && !adding
        ? { grip: hit, was: data }
        : { from: [ev.offsetX, ev.offsetY], cx: view.cx, cz: view.cz, moved: false };
  };
  canvas.onpointermove = (ev) => {
    const p = world(ev.offsetX, ev.offsetY);
    if (!drag) {
      const i = nearestPoint(p);
      canvas.title =
        blocked[i] && Math.hypot(pts[i].x - p[0], pts[i].z - p[1]) < 8
          ? `不可編輯：${blocked[i]}`
          : "";
      return;
    }
    if ("from" in drag) {
      const [dx, dy] = [ev.offsetX - drag.from[0], ev.offsetY - drag.from[1]];
      if (Math.hypot(dx, dy) > 4) drag.moved = true;
      if (!drag.moved) return;
      view.cx = drag.cx - dx / view.scale;
      view.cz = drag.cz - dy / view.scale;
      return draw();
    }
    const { k, name } = drag.grip,
      e = edit()!,
      at = place(e)!;
    const { p: c, side } = on(at.a, e.handles[k].at);
    let width =
      ((p[0] - c.x) * side.x + (p[1] - c.z) * side.z) *
      (name === "left" ? 1 : -1);
    width = T.MathUtils.clamp(
      Math.round(width * 20) / 20,
      E.MIN_HALF,
      E.MAX_HALF,
    );
    if (Math.abs(width - E.BASE_HALF) < 0.08) width = E.BASE_HALF;
    say(`${NAME[name]}側 ${width.toFixed(2)} m`);
    data = {
      ...data,
      edits: data.edits.map((x) =>
        x.id === e.id
          ? {
              ...x,
              handles: x.handles.map((h, i) =>
                i === k ? { ...h, [name]: width } : h,
              ),
            }
          : x,
      ),
    };
    problems = [];
    render();
  };
  canvas.onpointerup = canvas.onpointercancel = (ev) => {
    const done = drag;
    drag = undefined;
    if (!done) return;
    if ("grip" in done) {
      // One drag is one step to undo.
      const next = data;
      data = done.was;
      return commit(next);
    }
    if (done.moved || ev.type === "pointercancel") return;
    const p = world(ev.offsetX, ev.offsetY),
      i = nearestPoint(p);
    if (adding) return addHandle(p);
    if (picking) {
      if (Math.hypot(pts[i].x - p[0], pts[i].z - p[1]) > 8)
        return say("請點在環線上。");
      return pick(i);
    }
    const hit = data.edits.find((e) => {
      const at = place(e);
      return at && i >= at.a && i <= at.b;
    });
    if (hit && Math.hypot(pts[i].x - p[0], pts[i].z - p[1]) < 8) {
      selected = hit.id;
      render();
    }
  };
  canvas.addEventListener(
    "wheel",
    (ev) => {
      ev.preventDefault();
      zoomAt(
        view,
        size()[0],
        size()[1],
        [ev.offsetX, ev.offsetY],
        Math.exp(-ev.deltaY * 0.0015),
        0.08,
        30,
      );
      draw();
    },
    { passive: false },
  );
  window.addEventListener("keydown", (ev) => {
    if ((ev.target as HTMLElement).tagName === "INPUT") return;
    const key = ev.key.toLowerCase();
    if ((ev.ctrlKey || ev.metaKey) && (key === "z" || key === "y")) {
      ev.preventDefault();
      if (key === "y" || ev.shiftKey) step(redos, undos);
      else step(undos, redos);
    } else if (ev.key === "Escape") {
      picking = undefined;
      adding = false;
      $("re-pick").classList.remove("on");
      $("re-add").classList.remove("on");
      say("");
      draw();
    }
  });
  new ResizeObserver(draw).observe(canvas);
  if (kept.broken) say("本機草稿無法讀取，已另外保留，改用專案檔。");
  check();

  if (new URLSearchParams(location.search).has("check"))
    (window as any).__edges = {
      data: () => data,
      problems: () => problems,
      checking: () => checking,
      screen: (p: XZ) => {
        const box = canvas.getBoundingClientRect(),
          [x, y] = screen(p);
        return [box.x + x, box.y + y];
      },
      view(cx: number, cz: number, scale: number) {
        Object.assign(view, { cx, cz, scale });
        draw();
      },
      point: (i: number): XZ => [pts[i].x, pts[i].z],
      nearest: (p: XZ) => nearestPoint(p),
      grips: () => {
        const box = canvas.getBoundingClientRect();
        return grips().map((g) => ({
          ...g,
          at: [box.x + g.at[0], box.y + g.at[1]],
        }));
      },
    };
}
