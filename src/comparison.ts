import {
  Engine,
  WebGPUEngine,
  Scene,
  FreeCamera,
  Vector3,
  Color3,
  Color4,
  Mesh,
  StandardMaterial,
  VertexData,
  RenderTargetTexture,
} from "@babylonjs/core";
export async function setup(canvas, batches, gl) {
  let engine: Engine | WebGPUEngine;
  if (!gl && (await WebGPUEngine.IsSupportedAsync)) {
    const e = new WebGPUEngine(canvas, { antialias: false });
    await e.initAsync();
    engine = e;
  } else engine = new Engine(canvas, false);
  engine.setSize(1600, 900);
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  scene.clearColor = new Color4(170 / 255, 204 / 255, 238 / 255, 1);
  const camera = new FreeCamera("eye", Vector3.Zero(), scene);
  camera.minZ = 0.1;
  camera.maxZ = 45000;
  camera.fov = Math.PI / 3;
  for (const { geo, color, mats } of batches) {
    const m = new Mesh("batch", scene),
      v = new VertexData();
    v.positions = geo.attributes.position.array;
    v.indices = geo.index.array;
    v.applyToMesh(m);
    const material = new StandardMaterial("flat", scene);
    material.disableLighting = true;
    material.backFaceCulling = false;
    material.emissiveColor = Color3.FromHexString(
      "#" + color.toString(16).padStart(6, "0"),
    );
    m.material = material;
    m.thinInstanceSetBuffer(
      "matrix",
      new Float32Array(mats.flatMap((a) => a.elements)),
      16,
      true,
    );
    m.alwaysSelectAsActiveMesh = true;
  }
  const targets = [0, 1, 2, 3].map(
    (i) =>
      new RenderTargetTexture(
        "pass",
        i === 3 ? { width: 512, height: 288 } : { width: 256, height: 96 },
        scene,
        false,
      ),
  );
  for (const r of targets) r.renderList = scene.meshes;
  return {
    backend: engine.isWebGPU ? "WebGPU" : "WebGL",
    stats: () => ({
      calls: engine._drawCalls.current,
      triangles: scene.getActiveIndices() / 3,
    }),
    draw(views) {
      engine._drawCalls.fetchNewFrame();
      engine.beginFrame();
      views.forEach(([p, to], i) => {
        camera.position.copyFromFloats(p.x, p.y, p.z);
        camera.setTarget(new Vector3(to.x, to.y, to.z));
        if (targets[i]) targets[i].render();
        else scene.render();
      });
      engine.endFrame();
    },
  };
}
