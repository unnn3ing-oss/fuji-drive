import * as T from "three/webgpu";
import { vec } from "./world";
import { terrain } from "./terrain";
import { download } from "./photo";
export async function run(map, dem, param) {
  const start = 0,
    short = param.has("quick"),
    gl = param.has("gl"),
    babylon = param.get("bench") === "babylon";
  const canvas = document.createElement("canvas");
  document.body.append(canvas);
  const panel = document.querySelector("main")!;
  panel.innerHTML = '<pre style="pointer-events:auto"></pre>';
  const status = panel.querySelector("pre")!;
  const curve = new T.CatmullRomCurve3(
    map.road.map(([x, z]) => vec(x, 0, z)),
    true,
  );
  curve.arcLengthDivisions = 16000;
  let seed = 17;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  // Shared object-space geometry and column-major transforms for both engines.
  const batches = [];
  function batch(geo, color, mats) {
    batches.push({ geo, color, mats });
  }
  for (const m of terrain(new Uint16Array(dem)).children as T.Mesh[]) {
    m.updateMatrix();
    batch(m.geometry, 0x426751, [m.matrix]);
  }
  const tree = [],
    house = [],
    asphalt = [],
    rail = [];
  for (let i = 0; i < 10000; i++) {
    const u = i / 10000,
      p = curve.getPointAt(u),
      d = curve.getTangentAt(u),
      angle = Math.atan2(d.x, d.z);
    const matrix = (offset, y, w, h, l) =>
      new T.Matrix4()
        .makeRotationY(angle)
        .scale(vec(w, h, l))
        .setPosition(p.x + d.z * offset, y, p.z - d.x * offset);
    tree.push(matrix(10 + rand() * 110, 4, 3, 9, 3));
    if (i % 20 === 0) house.push(matrix(30 + rand() * 45, 4, 12, 8, 9));
    asphalt.push(matrix(0, 0, 8, 0.2, 1.86));
    rail.push(matrix(-4, 0.6, 0.16, 0.22, 1.88));
  }
  batch(new T.ConeGeometry(1, 1, 7), 0x235642, tree);
  for (const [m, color] of [
    [house, 0xdab995],
    [asphalt, 0x454954],
    [rail, 0xeeeeee],
  ] as const)
    batch(new T.BoxGeometry(), color, m);
  batch(
    new T.ShapeGeometry(
      new T.Shape(map.lake.map(([x, z]) => new T.Vector2(x, -z))),
    ).rotateX(-Math.PI / 2),
    0x408ca1,
    [new T.Matrix4().makeTranslation(0, -0.4, 0)],
  );
  let draw, backend, stats;
  if (babylon) {
    const { setup } = await import("./comparison");
    ({ draw, backend, stats } = await setup(canvas, batches, gl));
  } else {
    const renderer = new T.WebGPURenderer({ canvas, forceWebGL: gl });
    await renderer.init();
    renderer.setSize(1600, 900, false);
    renderer.info.autoReset = false;
    backend = (renderer.backend as any).isWebGPUBackend ? "WebGPU" : "WebGL 2";
    const scene = new T.Scene(),
      cam = new T.PerspectiveCamera(60, 16 / 9, 0.1, 45000);
    scene.background = new T.Color(0xaaccee);
    for (const { geo, color, mats } of batches) {
      const m = new T.InstancedMesh(
        geo,
        new T.MeshBasicMaterial({ color, side: T.DoubleSide }),
        mats.length,
      );
      mats.forEach((matrix, i) => m.setMatrixAt(i, matrix));
      m.frustumCulled = false;
      scene.add(m);
    }
    const targets = [0, 1, 2, 3].map(
      (i) => new T.RenderTarget(i === 3 ? 512 : 256, i === 3 ? 288 : 96),
    );
    draw = (views) => {
      renderer.info.reset();
      views.forEach(([p, to], i) => {
        cam.position.copy(p);
        cam.lookAt(to);
        cam.aspect = i < 3 ? 256 / 96 : 16 / 9;
        cam.updateProjectionMatrix();
        renderer.setRenderTarget(targets[i] || null);
        renderer.render(scene, cam);
      });
    };
    stats = () => ({
      calls: renderer.info.render.drawCalls,
      triangles: renderer.info.render.triangles,
    });
  }
  const loaded = performance.now() - start;
  document.querySelector("#loading")?.remove();
  const duration = short ? 1 : 90,
    warm = short ? 0.25 : 5,
    runs = [];
  let origin = 0,
    prev = 0,
    samples = [],
    discard = false;
  document.addEventListener("visibilitychange", () => {
    discard = true;
  });
  function tick(t) {
    if (!origin || discard) {
      origin = t;
      prev = t;
      samples = [];
      discard = false;
    }
    const seconds = (t - origin) / 1000 - warm;
    if (seconds >= 0 && prev !== t) samples.push(t - prev);
    prev = t;
    const u = 0.495 + (Math.max(0, seconds) * 14) / curve.getLength(),
      p = curve.getPointAt(u).add(vec(0, 1.8, 0)),
      d = curve.getTangentAt(u);
    const views = [-0.35, 0, 0.35].map((angle) => [
      p,
      p.clone().sub(d.clone().applyAxisAngle(vec(0, 1, 0), angle)),
    ]);
    views.push([vec(p.x, -p.y, p.z), vec(p.x, 200, 18000)]);
    views.push([p, p.clone().add(d)]);
    if (seconds / duration > 0.88)
      for (let j = 0; j < 4; j++)
        views.push([
          p
            .clone()
            .add(vec(0.04 * Math.cos(j * 1.57), 0.04 * Math.sin(j * 1.57), 0)),
          vec(-2025, 2800, 17700),
        ]);
    draw(views);
    status.textContent =
      backend + " · " + (runs.length + 1) + "/3 · " + seconds.toFixed(1) + " s";
    if (seconds >= duration && samples.length) {
      samples.sort((a, b) => a - b);
      const q = (f) =>
        +samples[Math.floor((samples.length - 1) * f)].toFixed(2);
      runs.push({
        median: q(0.5),
        p95: q(0.95),
        p99: q(0.99),
        frames: samples.length,
        ...stats(),
        heap: (performance as any).memory?.usedJSHeapSize ?? null,
      });
      if (runs.length === 3) {
        const report = {
          engine: babylon ? "Babylon" : "Three",
          backend,
          short,
          loaded,
          agent: navigator.userAgent,
          runs,
        };
        status.textContent = JSON.stringify(report, null, 2);
        const btn = document.createElement("button");
        btn.textContent = "下載 JSON";
        btn.onclick = () =>
          download(new Blob([JSON.stringify(report)]), "fuji-bench.json");
        status.prepend(btn);
        return;
      }
      origin = 0;
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}
