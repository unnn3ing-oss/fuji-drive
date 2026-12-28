import { installTraffic } from "./bridge";
import { cloudLayer } from "./coast";
import { daylight, nightfall } from "./night";
import { BUDGETS, LampField } from "./lamps";
import { sunAt } from "./sun";
import { starLayer } from "./stars";
import {
  pass,
  reflector,
  uniform,
  color,
  mix,
  sin,
  positionWorld,
  time,
  vec2,
} from "three/tsl";
import { dof } from "three/addons/tsl/display/DepthOfFieldNode.js";
import * as T from "three/webgpu";
import { build, vec } from "./world";
import { vehicle } from "./car";
import type { ModelId } from "./vehicles";
import { eye } from "./cockpit";
import { db, download, album } from "./photo";
import { readDraft as readRoutes } from "./airoutesdata";
import { useRoadEdits } from "./roadedits";
import { readDraft as readWidths } from "./roadeditsdata";
import { DRAFT, clearDraft, readDraft } from "./paintdata";
import { buildPaint } from "./paintdraw";
import { usePaint } from "./northpaint";
import { recall, remember, stage, startMenu } from "./menu";
import { miniMap } from "./minimap";
import { isTouch, portrait, touchControls, type TouchInput } from "./touch";
const $ = (s: string): any => document.querySelector(s);
const clockText = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const param = new URLSearchParams(location.search);
/** Paint saved in this browser by the editor takes the file's place, and the
 * screen says so. */
function useDraft() {
  // Drawn once on trial: a draft that fails must not keep the game from loading.
  const { data: draft, broken } = readDraft(
    { getItem: (k) => localStorage.getItem(k) },
    (data) => buildPaint(data, () => 0),
  );
  const note = document.createElement("div");
  note.id = "paint-draft";
  const show = (text: string) => {
    note.innerHTML = `<span></span><a href="?edit">編輯器</a><button>捨棄暫存</button>`;
    note.querySelector("span")!.textContent = text;
    note.querySelector("button")!.onclick = () => {
      clearDraft(localStorage);
      location.reload();
    };
    document.body.append(note);
  };
  if (draft) {
    usePaint(draft);
    show("使用本機暫存標線（僅此裝置）");
  } else if (broken) show("暫存標線無法使用，已改用專案檔的標線");
  window.addEventListener("storage", (e) => {
    if (e.key === DRAFT) show("標線暫存已變更，重新整理後套用");
  });
}
/** For a test drive: the road widths of the editor's draft, without the
 * stretches that do not pass its checks, and a note that says so. */
async function useWidthDraft(world: any) {
  const draft = readWidths({ getItem: (k) => localStorage.getItem(k) });
  const note = document.createElement("div");
  note.id = "road-draft";
  note.innerHTML = `<span></span><a href="?editor=edges">邊界與分道編輯器</a>`;
  let words = draft.broken
    ? "路寬草稿無法讀取，改用專案檔"
    : "沒有路寬草稿，使用專案檔";
  if (draft.data) {
    let data = draft.data;
    try {
      const { judge } = await import("./roadeditjudge");
      const judging = judge(world);
      const bad = new Set((await judging.ask(data)).map((p) => p.id));
      judging.close();
      data = { ...data, edits: data.edits.filter((e) => !bad.has(e.id)) };
      words = bad.size
        ? `路寬草稿：${bad.size} 段衝突或未通過檢查，未套用`
        : "使用本機路寬草稿（僅此裝置）";
      useRoadEdits(data);
    } catch {
      words = "路寬草稿無法檢查，改用專案檔";
    }
  }
  note.querySelector("span")!.textContent = words;
  document.body.append(note);
}
/** Says on screen whose AI routes are being driven. */
function routeNotice(
  draft: ReturnType<typeof readRoutes>,
  problems: { id: string }[],
) {
  const note = document.createElement("div");
  note.id = "ai-draft";
  note.innerHTML = `<span></span><a href="?editor=ai">AI 路線編輯器</a>`;
  const left = new Set(problems.map((p) => p.id)).size;
  note.querySelector("span")!.textContent = draft.data
    ? left
      ? `AI 路線草稿：${left} 段衝突或未通過檢查，未套用`
      : "使用本機 AI 路線草稿（僅此裝置）"
    : draft.broken
      ? "AI 路線草稿無法讀取，改用專案檔"
      : "沒有 AI 路線草稿，使用專案檔";
  document.body.append(note);
}
async function start() {
  if (param.has("underpass"))
    return (await import("./underpassview")).previewBox();
  // The road anchor editor: its own page, with none of the game's controls.
  if (param.get("editor") === "roads")
    return (await import("./anchor/mode")).run();
  // The AI route editor, the third tab of the editor page.
  if (param.get("editor") === "ai") return (await import("./aieditor")).run();
  // The road width editor, the fourth.
  if (param.get("editor") === "edges")
    return (await import("./edgeeditor")).run();
  // The road marking editor, fetched only when asked for.
  if (param.has("edit")) return (await import("./editor")).run();
  useDraft();
  // Phones start lighter unless the player has chosen otherwise.
  // The date is always today in Japan until the player picks another.
  $("#date").value = new Date(Date.now() + 9 * 3600000)
    .toISOString()
    .slice(0, 10);
  const slider = $("#time") as HTMLInputElement;
  slider.value = recall("fuji-time") ?? "720";
  slider.addEventListener("input", () => remember("fuji-time", slider.value));
  for (const [id, key, phone] of [
    ["#quality", "fuji-quality", "Economy"],
    ["#fps", "fuji-fps", "30 FPS"],
  ]) {
    const select = $(id) as HTMLSelectElement,
      first = select.value;
    select.value = recall(key!) ?? (isTouch && phone ? phone : first);
    if (!select.value) select.value = first;
    select.addEventListener("change", () => remember(key!, select.value));
  }
  await stage(0.1, "下載地圖與地形…");
  const worker = new Worker(new URL("./worker.ts", import.meta.url), {
    type: "module",
  });
  const data = new Promise<any>((resolve, reject) => {
    worker.onmessage = (e) =>
      e.data.error ? reject(e.data.error) : resolve(e.data);
    worker.onerror = reject;
    worker.postMessage(new URL(".", location.href).href);
  });
  const { map, profile, survey, dem, ground, roadside } = await data;
  worker.terminate();
  if (param.has("bench")) return (await import("./bench")).run(map, dem, param);
  if (param.get("roadedits") === "draft") {
    await stage(0.4, "檢查路寬草稿…");
    await useWidthDraft({ map, profile, stretches: survey.stretches });
  }
  await stage(0.45, "啟動繪圖…");
  const adapter = param.has("gl")
    ? null
    : await navigator.gpu?.requestAdapter().catch(() => null);
  const software =
    adapter?.info?.isFallbackAdapter ||
    /swiftshader|llvmpipe/i.test(adapter?.info?.description || "");
  const renderer = new T.WebGPURenderer({
    forceWebGL: !adapter || software,
    antialias: true,
  });
  renderer.onDeviceLost = () => {
    if (!param.has("gl")) {
      param.set("gl", "1");
      location.replace("?" + param);
    } else alert("繪圖裝置中斷，請重新載入遊戲。");
  };
  await renderer.init();
  document.body.append(renderer.domElement);
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(64, 1, 0.06, 48000);
  await stage(0.6, "建立道路、地形與景物…");
  const road: any = build(
    scene,
    map,
    dem,
    profile,
    ground,
    survey.stretches,
    roadside,
  );
  await stage(0.9, "配置車流…");
  const lamps = new LampField();
  scene.add(lamps);
  // The routes of the project, or for a test drive the editor's draft.
  const drafted =
    param.get("airoutes") === "draft"
      ? readRoutes({ getItem: (k) => localStorage.getItem(k) })
      : undefined;
  const traffic = installTraffic(
    scene,
    road,
    road.closest(vec(-384, 0, -321)),
    lamps,
    drafted?.data?.routes,
  );
  if (drafted) routeNotice(drafted, traffic.flow.problems);
  road.flow = traffic.flow;
  const picker = $("#car") as HTMLSelectElement;
  let chosen = param.get("car");
  chosen ??= recall("fuji-car");
  // An unknown value leaves the select empty; fall back to the first car.
  picker.value = chosen ?? "";
  if (!picker.value) picker.selectedIndex = 0;
  picker.onchange = () => {
    remember("fuji-car", picker.value);
    // Body size, wheels and paint differ, so the car is rebuilt from scratch,
    // and the reload goes straight back to the road.
    try {
      sessionStorage.setItem("fuji-resume", "1");
    } catch {}
    param.set("car", picker.value);
    location.search = param.toString();
  };
  const stops = [
    ["大石公園", -384, -321],
    // The park is at the tip of the cape, off this road; the tunnel passes
    // under it, so the car starts just past the east mouth.
    ["長崎公園", 684, -382],
    ["美術館", 1836, 69],
    ["船津", 1650, 1770],
    ["八木崎", 537, 1027],
    ["勝山", -1870, 2020],
  ];
  let resume = param.has("autostart");
  try {
    resume ||= !!sessionStorage.getItem("fuji-resume");
    sessionStorage.removeItem("fuji-resume");
  } catch {}
  const spot = await startMenu(
    [...stops.map(([name]) => String(name)), "河口湖大橋"],
    resume,
  );
  nightfall(scene);
  const v = await vehicle(scene, road, picker.value as ModelId, lamps);
  const normalWater = road.water.material,
    shiny = new T.MeshBasicNodeMaterial();
  const reflection = reflector({ resolutionScale: 0.4, bounces: false });
  reflection.target.rotation.x = -Math.PI / 2;
  road.water.add(reflection.target);
  const wave = sin(positionWorld.z.mul(2).add(time)).mul(0.0018);
  reflection.uvNode = reflection.uvNode.add(vec2(0, wave));
  // The tint of the water fades with the day; what it reflects is already dim.
  shiny.colorNode = mix(color(0x29718c).mul(daylight), reflection.rgb, 0.62);
  const focus = uniform(12),
    pipeline = new T.RenderPipeline(renderer),
    view = pass(scene, camera);
  pipeline.outputNode = dof(
    view.getTextureNode("output"),
    view.getViewZNode(),
    focus,
    8,
    2,
  );
  let depth = false;
  function render() {
    if (depth && mode === "photo") pipeline.render();
    else renderer.render(scene, camera);
  }
  const ambient = new T.HemisphereLight(0xfff9eb, 0xb4bbd0, 1.65),
    sun = new T.DirectionalLight(0xffedd1, 2);
  sun.position.set(-1, 1, 0.5);
  scene.add(ambient, sun);
  const sky = new T.Mesh(
    new T.SphereGeometry(41000, 48, 64),
    new T.MeshBasicMaterial({
      side: T.BackSide,
      vertexColors: true,
      fog: false,
    }),
  );
  scene.add(sky);
  const clouds = cloudLayer();
  clouds.userData.far = true;
  nightfall(clouds);
  const stars = starLayer();
  scene.add(clouds, stars);
  // Colours of the day, by the height of the sun in degrees: horizon, zenith,
  // sunlight, its strength, ambient strength and water.
  const HOURS = [
    [-12, 0x141b2b, 0x03060d, 0xff8541, 0, 0.22, 0x0d1c26],
    [-5, 0x4d4a70, 0x1b2448, 0xff8541, 0, 0.45, 0x2b3a50],
    [1, 0xffaa81, 0x585785, 0xff8541, 1.2, 0.91, 0xb18279],
    [9, 0xffd5b5, 0x7594c8, 0xffc3a0, 2, 1.3, 0x899ea9],
    [25, 0xe4f1fa, 0x337ec4, 0xffedd1, 2, 1.65, 0x498fa7],
  ];
  let dark = false;
  function lighting() {
    const minutes = Number($("#time").value);
    $("#clock").textContent = clockText(minutes);
    const { elevation, azimuth } = sunAt($("#date").value, minutes);
    dark = elevation < 0;
    let i = 0;
    while (i < HOURS.length - 2 && elevation > HOURS[i + 1]![0]!) i++;
    const from = HOURS[i]!,
      to = HOURS[i + 1]!,
      k = T.MathUtils.clamp((elevation - from[0]!) / (to[0]! - from[0]!), 0, 1);
    const blend = (n: number) =>
      new T.Color(from[n]!).lerp(new T.Color(to[n]!), k);
    const value = (n: number) => T.MathUtils.lerp(from[n]!, to[n]!, k);
    const base = blend(1),
      top = blend(2);
    const a = sky.geometry.attributes.position,
      c = [];
    for (let j = 0; j < a.count; j++) {
      const shade = base
        .clone()
        .lerp(
          top,
          Math.min(1, Math.pow(Math.max(0, a.getY(j) / 41000) * 2, 0.55)),
        );
      c.push(...shade.toArray());
    }
    sky.geometry.setAttribute("color", new T.Float32BufferAttribute(c, 3));
    scene.fog = new T.FogExp2(base, 0.000032);
    sun.color.copy(blend(3));
    sun.intensity = value(4);
    ambient.intensity = value(5);
    normalWater.color.copy(blend(6));
    daylight.value = T.MathUtils.smoothstep(elevation, -6, 2);
    stars.visible = elevation < -4;
    // Azimuth runs clockwise from north; north is -Z. The light stays a
    // little above the horizon so that faces do not flip as the sun sets.
    const rise = T.MathUtils.degToRad(Math.max(elevation, 6)),
      turn = T.MathUtils.degToRad(azimuth);
    sun.position.set(
      Math.sin(turn) * Math.cos(rise),
      Math.sin(rise),
      -Math.cos(turn) * Math.cos(rise),
    );
  }
  lighting();
  $("#time").oninput = lighting;
  $("#date").onchange = lighting;
  let audio: AudioContext, engine: OscillatorNode, volume: GainNode;
  const level = $("#level") as HTMLInputElement;
  try {
    level.value = localStorage.getItem("fuji-volume") ?? "50";
  } catch {}
  let previous = level.valueAsNumber || 50;
  let muted = true;
  function refresh() {
    $("#percent").textContent = level.value + "%";
    $("#sound").textContent =
      muted || level.valueAsNumber === 0 ? "音效" : "靜音";
    if (audio)
      volume.gain.setTargetAtTime(
        muted
          ? 0
          : level.valueAsNumber * 0.0005 * (mode === "drive" ? 1 : 0.16),
        audio.currentTime,
        0.03,
      );
    try {
      localStorage.setItem("fuji-volume", level.value);
    } catch {}
  }
  function activate() {
    if (!audio) {
      audio = new AudioContext();
      engine = audio.createOscillator();
      volume = audio.createGain();
      engine.type = "triangle";
      volume.gain.value = 0;
      engine.connect(volume).connect(audio.destination);
      engine.start();
    }
    if (audio.state === "suspended") void audio.resume();
  }
  refresh();
  level.oninput = () => {
    activate();
    muted = level.valueAsNumber === 0;
    if (!muted) previous = level.valueAsNumber;
    refresh();
  };
  $("#sound").onclick = () => {
    activate();
    if (level.valueAsNumber === 0) level.valueAsNumber = previous;
    muted = !muted;
    refresh();
  };
  let indicator = 0,
    switched: boolean | undefined, // the driver's own choice of headlights
    wiper = false;
  let gear = "D",
    mode = "drive",
    chase = false,
    yaw = 0,
    pitch = 0,
    focal = 40,
    scale = 1,
    cap = 900,
    range = 1250,
    frame = 0,
    tiles = 0,
    ev = 0,
    busy = false;
  const keys = new Set<string>(),
    walk = vec(),
    dialog = $("dialog");
  let touch: ReturnType<typeof touchControls> | undefined;
  const ids = stops.map(([name, x, z], i) => {
    const button = document.createElement("button");
    button.textContent = String(name);
    button.onclick = () => jump(i);
    $("#spots").append(button);
    return road.closest(vec(+x, 0, +z));
  });
  const bridgeStop = document.createElement("button");
  bridgeStop.textContent = "河口湖大橋";
  bridgeStop.onclick = () => jump(-1);
  $("#spots").append(bridgeStop);
  function jump(i) {
    if (i < 0) v.reset(100, true);
    else v.reset(ids[i]);
    mode = "drive";
    gear = "D";
    yaw = pitch = 0;
    chase = false;
    touch?.release();
  }
  jump(spot === stops.length ? -1 : spot);
  // Each spot where its button puts the car.
  const map2d = miniMap(
    road,
    map.lake,
    [
      ...stops.map(([name], i) => ({ name: String(name), ...road.at(ids[i]) })),
      { name: "河口湖大橋", ...road.bridge.pts[100] },
    ],
    isTouch,
  );
  // For the browser test, which sweeps the scene for things on the road.
  if (param.has("check"))
    (window as any).__check = {
      ...{ T, scene, camera, road, v, traffic },
      ...{ lamps, renderer, minimap: map2d },
    };
  function size() {
    cap = [900, 720, 900, 1080, 1440][$("#quality").selectedIndex];
    range = cap * 1.4;
    lamps.budgets.traffic =
      $("#quality").value === "Economy" ? 2 : BUDGETS.traffic;
    const h = Math.round(Math.min(innerHeight * devicePixelRatio, cap) * scale);
    camera.aspect = innerWidth / innerHeight;
    renderer.setSize(Math.round(h * camera.aspect), h, false);
  }
  size();
  window.onresize = size;
  $("#quality").onchange = () => {
    scale = 1;
    size();
  };
  function show(html) {
    $("article").innerHTML = html;
    dialog.showModal();
    keys.clear();
    touch?.release();
  }
  $("#close").onclick = () => dialog.close();
  $("#help").onclick = () =>
    show(
      isTouch
        ? "<h2>湖畔自駕</h2>左下滑桿轉向　右下油門、煞車<br>P 停車　R 倒車　N 空檔　D 前進（先踩煞車停穩再換檔；D、R 放開煞車會緩慢蠕行）<br>拖曳畫面環顧　停穩入 P 檔後按「下車」<br>點小地圖切換近景／全湖／隱藏（隱藏後按「地圖」叫回）<br>步行用左下搖桿　「攝影」後可變焦、曝光、景深與拍照<br>「☰ 選單」可換景點、車款、畫質與音效"
        : '<h2>湖畔自駕</h2>W 加速　S 煞車　A / D 轉向　空白鍵 手煞車<br>P 停車　R 倒車　N 空檔　Shift+D 前進（D、R 放開煞車會緩慢蠕行，換檔前按住 S 停穩）<br>拖曳環顧　V 切換視角　T 回正　E 上下車（先停穩入 P 檔）<br>步行 WASD（按住 Shift 跑步）　C 攝影　L 湖畔　G 回車旁　F 面向富士山　B 景深　[ ] 對焦　滾輪變焦　＋ / − 曝光　Enter 拍照　Shift+Enter 4K<br>Q / Z 左右方向燈　H 車燈　J 雨刷　手把左搖桿、RT 油門、LT 煞車<br>M 小地圖（近景／全湖／隱藏）　F3 效能　Esc 暫停　點景點快速移動<br><a href="?bench=three">Three.js 測試</a>　<a href="?bench=babylon">Babylon.js 測試</a>',
    );
  $("#album").onclick = () => {
    show("讀取中…");
    album($("article")).catch(() => show("無法讀取相簿"));
  };
  window.onblur = () => keys.clear();
  window.onkeyup = (e) => keys.delete(e.key.toLowerCase());
  window.onkeydown = (e) => {
    if (dialog.open || e.repeat) return;
    const k = e.key.toLowerCase();
    if ((k === "enter" && mode === "photo") || (k === " " && mode === "drive"))
      e.preventDefault();
    if (k === "f3") e.preventDefault();
    if (press(k, e.shiftKey)) keys.add(k);
  };
  /** One key or on-screen button press; true if the key should stay held. */
  function press(k: string, shift = false) {
    const before = mode;
    const hold = command(k, shift);
    // Touch controls change with the mode, so let go of what was held.
    if (mode !== before) touch?.release();
    return hold;
  }
  function command(k: string, shift: boolean) {
    if (mode === "drive") {
      if (k === "q" || k === "z") {
        const next = k === "q" ? -1 : 1;
        indicator = indicator === next ? 0 : next;
      }
      if (k === "h") {
        // Back to automatic once the switch agrees with it again.
        const on = !(switched ?? dark);
        switched = on === dark ? undefined : on;
      }
      if (k === "j") wiper = !wiper;
    }
    // Not while taking pictures, where there is no map.
    if (k === "m" && mode !== "photo") map2d.cycle();
    if (k === "f3") {
      $("pre").hidden = !$("pre").hidden;
    }
    if (k === "escape") {
      $("#help").click();
      return;
    }
    if (k === "l" && mode !== "drive") {
      const nearest = map.lake.reduce((best, p) =>
        Math.hypot(p[0] - v.car.position.x, p[1] - v.car.position.z) <
        Math.hypot(best[0] - v.car.position.x, best[1] - v.car.position.z)
          ? p
          : best,
      );
      const shore = vec(nearest[0], 1.62, nearest[1]);
      for (let j = 4; j < 80; j++) {
        const p = shore.clone().lerp(v.car.position, j / 100);
        if (!road.inLake(p.x, p.z)) {
          walk.set(p.x, road.ground(p) + 1.62, p.z);
          break;
        }
      }
    }
    if (k === "g" && mode !== "drive")
      walk.copy(
        vec(1.6, 0, 0).applyQuaternion(v.car.quaternion).add(v.car.position),
      );
    if (k === "g" && mode !== "drive") walk.y = road.ground(walk) + 1.62;
    if ((k === "f" || k === "l") && mode !== "drive") {
      yaw = Math.atan2(walk.x + 2025, walk.z - 17700);
      pitch = 0.075;
      return;
    }
    if (k === "t") {
      yaw = pitch = 0;
      return;
    }
    if (mode === "drive") {
      if (
        v.speed() < 0.4 &&
        (["p", "r", "n"].includes(k) || (shift && k === "d"))
      ) {
        gear = k.toUpperCase();
        return;
      }
      if (k === "v") {
        chase = !chase;
        yaw = pitch = 0;
      }
      if (k === "e" && gear === "P" && v.speed() < 0.4) {
        walk.copy(
          vec(1.6, 0, 0).applyQuaternion(v.car.quaternion).add(v.car.position),
        );
        walk.y = road.ground(walk) + 1.62;
        yaw = new T.Euler().setFromQuaternion(v.car.quaternion, "YXZ").y;
        pitch = 0;
        mode = "walk";
      }
    } else if (
      k === "e" &&
      mode === "walk" &&
      walk.distanceTo(v.car.position) < 4
    ) {
      mode = "drive";
      yaw = pitch = 0;
    } else if (k === "c") {
      mode = mode === "walk" ? "photo" : "walk";
    } else if (mode === "photo") {
      if (k === "enter") snap(shift);
      if (k === "b") depth = !depth;
      if (k === "[" || k === "]")
        focus.value = T.MathUtils.clamp(
          focus.value * (k === "[" ? 0.5 : 2),
          1,
          24000,
        );
      if (["=", "+", "-"].includes(k))
        ev = T.MathUtils.clamp(ev + (k === "-" ? -0.33 : 0.33), -3, 3);
    }
    return true;
  }
  function look(dx: number, dy: number) {
    yaw -= dx * 0.004;
    pitch = T.MathUtils.clamp(pitch - dy * 0.004, -1.35, 1.35);
  }
  // A finger reports positions, not movement, and other fingers may be on the
  // controls: follow the one that started the drag.
  let finger: { id: number; x: number; y: number } | null = null;
  const canvas = renderer.domElement;
  canvas.onpointerdown = (e) => {
    if (e.pointerType !== "mouse" && !finger)
      finger = { id: e.pointerId, x: e.clientX, y: e.clientY };
  };
  canvas.onpointermove = (e) => {
    if (e.pointerType === "mouse") {
      if (e.buttons === 1) look(e.movementX, e.movementY);
    } else if (finger?.id === e.pointerId) {
      look(e.clientX - finger.x, e.clientY - finger.y);
      finger.x = e.clientX;
      finger.y = e.clientY;
    }
  };
  canvas.onpointerup = canvas.onpointercancel = (e) => {
    if (finger?.id === e.pointerId) finger = null;
  };
  touch = isTouch ? touchControls(press) : undefined;
  window.onwheel = (e) => {
    if (mode === "photo")
      focal = T.MathUtils.clamp(focal - e.deltaY * 0.08, 24, 200);
  };
  async function snap(large = false) {
    if (busy) return;
    busy = true;
    try {
      camera.aspect = 16 / 9;
      camera.updateProjectionMatrix();
      const width = large ? 3840 : 1920;
      try {
        renderer.setSize(width, (width * 9) / 16, false);
        render();
      } catch {
        renderer.setSize(1920, 1080, false);
        render();
      }
      const blob = await new Promise<Blob>((resolve, reject) =>
        renderer.domElement.toBlob((b) => (b ? resolve(b) : reject())),
      );
      const name = "Fuji-" + Date.now() + "-" + Math.round(focal) + "mm.png";
      download(blob, name);
      const store = (await db())
        .transaction("pictures", "readwrite")
        .objectStore("pictures");
      store.add({ name, blob, x: walk.x, z: walk.z, focal, ev });
    } catch {
      alert("無法儲存至本機相簿");
    } finally {
      busy = false;
      size();
    }
  }
  const mirrors = v.rearViews;
  let mirrorIndex = 0;
  scene.add(camera);
  let lastMirror = 0,
    last = 0,
    acc = 0,
    count = 0,
    stamp = 0,
    fps = 0,
    ms = 0;
  function rpm() {
    const speed = v.speed() * 3.6;
    return (
      Math.round(
        (850 + (speed % 24) * 100 + Math.min(4, Math.floor(speed / 24)) * 240) /
          50,
      ) * 50
    );
  }
  function tick(t) {
    if (busy || document.hidden || dialog.open || portrait()) {
      last = t;
      return;
    }
    const limit = parseInt($("#fps").value);
    if (t - last < 1000 / limit - 1) return;
    const dt = Math.min(0.1, (t - last) / 1000);
    last = t;
    acc += dt;
    // The phone's panel hides the pedals: the car waits, the picture goes on.
    if (document.body.classList.contains("panel")) acc = 0;
    const pad =
      mode === "drive"
        ? Array.from(navigator.getGamepads?.() ?? []).find(
            (p) => p?.mapping === "standard",
          )
        : undefined;
    // Dash clock: the chosen time of day, running on from there.
    const minutes = Number($("#time").value) + Math.floor(t / 60000);
    const lights = switched ?? dark;
    v.accessories(t, indicator, lights, wiper, dt, gear, rpm(), minutes);
    while (acc >= 1 / 60) {
      traffic.flow.advance(
        1 / 60,
        mode === "drive" ? [v.car.position] : [v.car.position, walk],
      );
      const held: TouchInput | undefined =
        mode === "drive" ? touch?.input : undefined;
      v.step(mode === "drive" ? keys : new Set(), gear, pad, held);
      acc -= 1 / 60;
    }
    if (audio) {
      engine.frequency.setTargetAtTime(rpm() / 16, audio.currentTime, 0.1);
      volume.gain.setTargetAtTime(
        muted
          ? 0
          : level.valueAsNumber * 0.0005 * (mode === "drive" ? 1 : 0.16),
        audio.currentTime,
        0.15,
      );
    }
    const drive = mode === "drive",
      photo = mode === "photo";
    v.shell.visible = !drive || chase;
    const seated = drive && !chase;
    // The shared cabin is wider than the small bodies, so hide it outside.
    v.cabin.visible = seated;
    const rot = new T.Quaternion().setFromEuler(
      new T.Euler(pitch, yaw, 0, "YXZ"),
    );
    if (drive) {
      camera.position
        .copy(chase ? vec(0, 2.6, 6) : eye.clone().multiply(v.cabin.scale))
        .applyQuaternion(v.car.quaternion)
        .add(v.car.position);
      camera.quaternion.copy(v.car.quaternion).multiply(rot);
      camera.rotateX(chase ? -0.24 : -0.085);
    } else {
      if (!photo) {
        const d = vec(
          +keys.has("d") - +keys.has("a"),
          0,
          +keys.has("s") - +keys.has("w"),
        ).normalize();
        // The stick gives a partial step for a partial push.
        if (touch && !d.lengthSq()) d.set(touch.input.x, 0, touch.input.y);
        d.applyAxisAngle(vec(0, 1), yaw);
        // Holding Shift runs.
        const pace = keys.has("shift") ? 8 : 4;
        const p = walk.clone().addScaledVector(d, dt * pace);
        // Step height limits how the deck can be entered and left.
        const floor = road.ground(p);
        if (
          Math.abs(floor + 1.62 - walk.y) < 0.6 &&
          road.walkable(p) &&
          p.distanceTo(v.car.position) > 1.5
        )
          walk.copy(p).setY(floor + 1.62);
      }
      camera.position.copy(walk);
      camera.quaternion.copy(rot);
    }
    if (photo && touch?.input.zoom)
      focal = T.MathUtils.clamp(
        focal * Math.exp(touch.input.zoom * dt),
        24,
        200,
      );
    camera.fov = photo
      ? T.MathUtils.radToDeg(2 * Math.atan(18 / (camera.aspect * focal)))
      : seated
        ? T.MathUtils.clamp(
            T.MathUtils.radToDeg(2 * Math.atan(1.08 / camera.aspect)),
            56,
            84,
          )
        : 64;
    // The driver sits right of centre. Shifting the frustum, not the view
    // direction, brings the far door mirror in without a wider lens.
    camera.filmOffset = seated ? -0.2 * camera.getFilmWidth() : 0;
    camera.updateProjectionMatrix();
    renderer.toneMapping = T.ACESFilmicToneMapping;
    renderer.toneMappingExposure = photo ? Math.pow(2, ev) : 1;
    sky.position.copy(camera.position);
    stars.position.copy(camera.position);
    clouds.position.copy(camera.position);
    clouds.rotation.y = t * 0.000002;
    if (frame % 12 === 0) tiles = road.update(camera.position, range);
    traffic.update(camera.position, t, dark);
    road.furniture(camera.position, range, camera.fov);
    v.aimLamps();
    lamps.update(camera.position);
    camera.visible = false;
    if (seated && (mirrorIndex < 3 || t - lastMirror >= 21)) {
      lastMirror = t;
      v.car.visible = false;
      const { target, cam, s, mount } = mirrors[mirrorIndex++ % 3];
      cam.position.copy(
        (s === 0
          ? vec(0, 0.92, 1.58)
          : mount.position.clone().multiply(v.cabin.scale)
        )
          .applyQuaternion(v.car.quaternion)
          .add(v.car.position),
      );
      cam.quaternion.copy(v.car.quaternion);
      cam.rotateY(Math.PI + s * 0.26);
      renderer.setRenderTarget(target);
      renderer.render(scene, cam);
      renderer.setRenderTarget(null);
      v.car.visible = true;
    }
    camera.visible = true;
    road.water.material = photo || cap >= 1080 ? shiny : (normalWater as any);
    render();
    frame++;
    count++;
    if (t - stamp > 1500) {
      ms = (t - stamp) / count;
      fps = Math.round(1000 / ms);
      count = 0;
      stamp = t;
      const before = scale;
      if (!photo)
        scale = T.MathUtils.clamp(
          scale +
            (fps < Math.min(limit, 30) * 0.92
              ? -0.1
              : fps >= Math.min(limit, 40) * 0.98
                ? 0.05
                : 0),
          0.65,
          1,
        );
      if (scale !== before) size();
      const info = renderer.info.render;
      $("pre").textContent = [
        (renderer.backend as any).isWebGPUBackend ? "WebGPU" : "WebGL 2",
        $("#quality").value,
        fps + " FPS · " + ms.toFixed(1) + " ms",
        info.drawCalls + " calls · " + info.triangles + " triangles",
        tiles + " tiles · 60 Hz physics",
        renderer.domElement.width + " × " + renderer.domElement.height,
      ].join("\n");
    }
    if (frame % 4 === 1 || fps < 15) {
      const near = ids.map((i) => camera.position.distanceTo(road.at(i))),
        idx = near.indexOf(Math.min(...near));
      const deck = road.bridge.pts[road.bridgeIndex(camera.position)];
      $("h1").textContent =
        Math.hypot(deck.x - camera.position.x, deck.z - camera.position.z) < 12
          ? "河口湖大橋"
          : near[idx] < 350
            ? stops[idx][0]
            : "河口湖畔";
      $("main").className = photo ? "photo" : seated ? "seated" : "";
      $("#dash").innerHTML = drive
        ? ((switched ?? dark) ? "☀ " : "") +
          (indicator && t % 900 < 450 ? (indicator < 0 ? "◀ " : "▶ ") : "") +
          "<b>" +
          gear +
          "</b>　" +
          Math.round(v.speed() * 3.6) +
          " km/h" +
          "<br><small>" +
          rpm() +
          " rpm</small>"
        : photo
          ? Math.round(focal) +
            " mm　EV " +
            ev.toFixed(1) +
            (depth ? "　" + focus.value + " m" : "")
          : "步行探索";
      $("#hint").textContent = drive
        ? "W 加速　S 煞車　A D 轉向　V 視角　P 停車 → E 下車"
        : photo
          ? "L 湖畔　F 富士山　B 景深　滾輪變焦　± 曝光　Enter 拍照　C 返回"
          : "WASD 步行　L 湖畔　G 回車旁　C 攝影　E 上車";
    }
    map2d.update(t, () => {
      if (mode === "photo") return null;
      const driving = mode === "drive",
        who = driving ? v.car.position : walk,
        // A walker faces where they look.
        facing = driving
          ? vec(0, 0, -1).applyQuaternion(v.car.quaternion)
          : vec(-Math.sin(yaw), 0, -Math.cos(yaw));
      return {
        x: who.x,
        z: who.z,
        fx: facing.x,
        fz: facing.z,
        parked: driving ? null : v.car.position,
        dark,
      };
    });
    touch?.update({
      mode,
      gear,
      stopped: v.speed() < 0.4,
      canEnter: walk.distanceTo(v.car.position) < 4,
      indicator,
      lights: switched ?? dark,
      wiper,
      chase,
      depth,
    });
    $("#loading")?.remove();
  }
  renderer.setAnimationLoop(tick);
}
start().catch((e) => {
  console.error(e);
  $("#loading").textContent = "啟動失敗 " + e;
});
