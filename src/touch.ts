// On-screen controls for touch devices. Held controls fill `input`, which the
// game reads beside the keyboard and gamepad; taps go to the same handler as
// key presses. Everything uses pointer events so several fingers work at once.

/** A phone or tablet: the main pointer is a finger. */
export const isTouch =
  matchMedia("(pointer: coarse)").matches && navigator.maxTouchPoints > 0;
export const portrait = () => isTouch && innerHeight > innerWidth;

export type TouchInput = {
  steer: number | null; // -1 left to 1 right, null when not held
  throttle: number;
  brake: number;
  x: number; // Walking stick, right and back positive
  y: number;
  zoom: number; // -1, 0 or 1 while a zoom button is held
};

export type HudState = {
  mode: string;
  gear: string;
  stopped: boolean;
  canEnter: boolean;
  indicator: number;
  lights: boolean;
  wiper: boolean;
  chase: boolean;
  depth: boolean;
};

const tap = (key: string, label: string, extra = "") =>
  `<button data-key="${key}" ${extra}>${label}</button>`;
const hold = (name: string, label: string) =>
  `<button data-hold="${name}">${label}</button>`;

export function touchControls(press: (key: string, shift?: boolean) => void) {
  const input: TouchInput = {
    steer: null,
    throttle: 0,
    brake: 0,
    x: 0,
    y: 0,
    zoom: 0,
  };
  const root = document.createElement("div");
  root.id = "touch";
  root.innerHTML =
    `<button id="t-menu" aria-label="選單">☰ 選單</button>
    <div class="drive" id="t-gears">` +
    ["p", "r", "n"].map((k) => tap(k, k.toUpperCase())).join("") +
    tap("d", "D", "data-shift") +
    `</div>
    <div class="drive" id="t-signals">` +
    tap("q", "◀", 'aria-label="左方向燈"') +
    tap("z", "▶", 'aria-label="右方向燈"') +
    `</div>
    <div class="drive" id="t-extras">` +
    tap("h", "車燈") +
    tap("j", "雨刷") +
    tap("v", "視角") +
    tap("t", "回正") +
    tap("e", "下車") +
    `</div>
    <div class="drive" id="t-steer" role="slider" aria-label="轉向"><i></i></div>
    <div class="drive" id="t-pedals">` +
    hold("brake", "煞車") +
    hold("throttle", "油門") +
    `</div>
    <div class="walk photo" id="t-stick" aria-label="移動"><i></i></div>
    <div class="walk photo" id="t-places">` +
    tap("l", "湖畔") +
    tap("f", "富士山") +
    tap("g", "回車旁") +
    `</div>
    <div class="walk" id="t-walk">` +
    tap("e", "上車") +
    tap("c", "攝影") +
    `</div>
    <div class="photo" id="t-camera">` +
    hold("out", "變焦 −") +
    hold("in", "變焦 ＋") +
    tap("-", "曝光 −") +
    tap("+", "曝光 ＋") +
    tap("b", "景深") +
    tap("[", "對焦 近") +
    tap("]", "對焦 遠") +
    `</div>
    <div class="photo" id="t-shoot">` +
    tap("c", "返回") +
    tap("enter", "快門", 'id="t-shutter"') +
    `</div>`;
  document.body.append(root);
  const rotate = document.createElement("div");
  rotate.id = "rotate";
  rotate.innerHTML = "<b>⟳</b>請將手機轉為橫向";
  document.body.append(rotate);
  document.body.classList.add("touch");

  const el = (s: string) => root.querySelector(s) as HTMLElement;
  const releases: (() => void)[] = [];
  /** Follow one finger on an element until it lifts or is cancelled. */
  function held(
    node: HTMLElement,
    move: (e: PointerEvent) => void,
    end: () => void,
  ) {
    let id: number | null = null;
    function release() {
      if (id === null) return;
      id = null;
      node.classList.remove("down");
      end();
    }
    node.addEventListener("pointerdown", (e) => {
      if (id !== null) return;
      id = e.pointerId;
      try {
        node.setPointerCapture(id);
      } catch {}
      node.classList.add("down");
      move(e);
    });
    node.addEventListener("pointermove", (e) => {
      if (e.pointerId === id) move(e);
    });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"])
      node.addEventListener(type, (e) => {
        if ((e as PointerEvent).pointerId === id) release();
      });
    releases.push(release);
  }

  const clamp = (v: number) => Math.max(-1, Math.min(1, v));
  const steer = el("#t-steer"),
    steerKnob = steer.firstElementChild as HTMLElement;
  held(
    steer,
    (e) => {
      const r = steer.getBoundingClientRect(),
        travel = (r.width - steerKnob.offsetWidth) / 2;
      const x = clamp((e.clientX - r.left - r.width / 2) / travel);
      // Gentle round the middle, full lock still at the ends: a thumb is far
      // coarser than a wheel.
      const beyond = Math.max(0, Math.abs(x) - 0.06) / 0.94;
      input.steer = Math.sign(x) * beyond ** 2.2;
      steerKnob.style.translate = x * travel + "px";
    },
    () => {
      input.steer = null;
      steerKnob.style.translate = "";
    },
  );
  const stick = el("#t-stick"),
    stickKnob = stick.firstElementChild as HTMLElement;
  held(
    stick,
    (e) => {
      const r = stick.getBoundingClientRect(),
        travel = r.width / 2 - stickKnob.offsetWidth / 4;
      let x = (e.clientX - r.left - r.width / 2) / travel,
        y = (e.clientY - r.top - r.height / 2) / travel;
      const length = Math.max(1, Math.hypot(x, y));
      input.x = x /= length;
      input.y = y /= length;
      stickKnob.style.translate = `${x * travel}px ${y * travel}px`;
    },
    () => {
      input.x = input.y = 0;
      stickKnob.style.translate = "";
    },
  );
  for (const node of root.querySelectorAll<HTMLElement>("[data-hold]")) {
    const name = node.dataset.hold!;
    const set = (on: number) => {
      if (name === "throttle" || name === "brake") input[name] = on;
      else input.zoom = name === "in" ? on : -on;
    };
    held(
      node,
      () => set(1),
      () => set(0),
    );
  }
  // A click is only sent for the first finger, so act on the pointer itself:
  // a gear or a signal must work while another finger holds a pedal.
  for (const node of root.querySelectorAll<HTMLElement>("[data-key]"))
    node.addEventListener("pointerdown", () =>
      press(node.dataset.key!, "shift" in node.dataset),
    );

  function release() {
    releases.forEach((r) => r());
  }
  const panel = (open: boolean) =>
    document.body.classList.toggle("panel", open);
  el("#t-menu").addEventListener("pointerdown", () => {
    release();
    panel(!document.body.classList.contains("panel"));
  });
  // Choosing from the panel closes it.
  document
    .querySelector("#spots")!
    .addEventListener("click", () => panel(false));
  for (const id of ["#help", "#album"])
    document.querySelector(id)!.addEventListener("click", () => panel(false));
  // No scrolling, zooming, long-press menu or delayed clicks over the game.
  for (const node of [root, document.querySelector("canvas")!]) {
    node.addEventListener("touchstart", (e) => e.preventDefault(), {
      passive: false,
    });
    node.addEventListener("contextmenu", (e) => e.preventDefault());
  }
  document.addEventListener("gesturestart", (e) => e.preventDefault());
  window.addEventListener("blur", release);
  document.addEventListener("visibilitychange", release);
  window.addEventListener("resize", () => {
    if (portrait()) release();
  });

  let shown = "";
  function update(s: HudState) {
    const signature = JSON.stringify(s);
    if (signature === shown) return;
    shown = signature;
    root.dataset.mode = s.mode;
    const on = (selector: string, name: string, value: boolean) =>
      el(selector).classList.toggle(name, value);
    for (const k of ["p", "r", "n", "d"]) {
      const node = `#t-gears [data-key="${k}"]`;
      on(node, "active", s.gear === k.toUpperCase());
      on(node, "off", !s.stopped);
    }
    on('[data-key="q"]', "active", s.indicator < 0);
    on('[data-key="z"]', "active", s.indicator > 0);
    on('[data-key="h"]', "active", s.lights);
    on('[data-key="j"]', "active", s.wiper);
    on('[data-key="v"]', "active", s.chase);
    on('[data-key="b"]', "active", s.depth);
    on('#t-extras [data-key="e"]', "off", !(s.stopped && s.gear === "P"));
    on('#t-walk [data-key="e"]', "off", !s.canEnter);
  }

  return { input, release, update };
}
