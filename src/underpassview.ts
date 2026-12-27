import * as T from "three/webgpu";
import { boxModel, ramp } from "./underpass";
import { interchange } from "./interchange";

export async function previewBox() {
  const renderer = new T.WebGPURenderer({ forceWebGL: true, antialias: true });
  await renderer.init();
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(58, 1, 0.05, 600);
  scene.background = new T.Color(0xc2d9e5);
  const sun = new T.DirectionalLight(0xfff6df, 2.1);
  sun.position.set(12, 28, -14);
  const box = boxModel(),
    upper = interchange();
  scene.add(box, sun, new T.HemisphereLight(0xe0f2ff, 0xffead1, 1.9));
  const pavement = new T.Mesh(
    upper.paving,
    new T.MeshStandardMaterial({ color: 0x464844, side: T.DoubleSide }),
  );
  const sidewalk = new T.Mesh(
    upper.walk,
    new T.MeshStandardMaterial({ color: 0xb1aa97, side: T.DoubleSide }),
  );
  const paint = new T.Mesh(
    upper.paint,
    new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide }),
  );
  scene.add(pavement, sidewalk, paint);
  const ui = document.createElement("section");
  ui.style.cssText =
    "position:fixed;left:4%;bottom:5%;width:min(92%,560px);padding:16px;background:#092226ed;color:white;z-index:100;font:15px/1.7 system-ui;border-radius:12px;box-sizing:border-box;touch-action:auto";
  ui.innerHTML =
    '<b>河口湖美術館前　21 → 137 南向匝道</b><br>箱涵研究模型 · 洞內高度、斷面與外觀推定<br><button>俯視</button> <button>車內視角</button> <button>側視</button>　<output></output><br><input aria-label="匝道里程" style="width:100%;touch-action:auto" type="range" min="76" max="188" step=".25" value="99"><br><a style="color:#98e5d3" href="./">返回遊戲</a>';
  document.body.replaceChildren(renderer.domElement, ui);
  const range = ui.querySelector("input")!,
    label = ui.querySelector("output")!;
  let view = 0;
  function render() {
    const s = +range.value;
    const p = ramp(s, 0, 1.35);
    label.textContent =
      s.toFixed(1) +
      " m · " +
      (s < 112 ? "入口前" : s <= 148 ? "涵洞內" : "出口後");
    camera.position.copy(p);
    if (view === 0) camera.position.add(new T.Vector3(-36, 52, -38));
    if (view === 2) camera.position.add(new T.Vector3(-40, 6, -12));
    camera.lookAt(view === 1 ? ramp(s + 10, 0, 1.35) : p);
    renderer.render(scene, camera);
  }
  ui.querySelectorAll("button").forEach((btn, i) => {
    btn.style.cssText =
      "display:inline-block;position:static;background:#237873;color:white;padding:5px 9px;border:0;border-radius:5px;cursor:pointer";
    btn.onclick = () => {
      view = i;
      render();
    };
  });
  range.oninput = render;
  window.onresize = () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    render();
  };
  window.dispatchEvent(new Event("resize"));
}
