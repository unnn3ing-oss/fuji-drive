import * as T from "three/webgpu";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { box } from "./world";

const trim = 0x262e37,
  black = 0x151b22,
  metal = 0x858e95;
function rounded(parent, w, h, d, x, y, z, r, tint = trim) {
  const mesh = new T.Mesh(
    new RoundedBoxGeometry(w, h, d, 2, r),
    new T.MeshLambertMaterial({ color: tint }),
  );
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}
export function frame(cabin: T.Group) {
  // Vertical bounds relative to the sprung chassis, with the eye at +0.68 m.
  box(cabin, 1.76, 0.12, 2.78, 0, -0.27, 0.31, black);
  box(cabin, 1.74, 0.57, 0.12, 0, 0.02, -1.02, black);
  box(cabin, 1.72, 0.55, 0.15, 0, 0.02, 1.59, trim);
  rounded(cabin, 1.77, 0.11, 2.42, 0, 1.1, 0.43, 0.04, 0xe26a3c);
  box(cabin, 1.73, 0.05, 2.37, 0, 1.036, 0.43, 0x51555c);
  rounded(cabin, 1.75, 0.115, 0.18, 0, 1, -0.72, 0.035);
  const glass = new T.MeshPhongMaterial({
    color: 0x98c9d9,
    specular: 0xeeeeff,
    shininess: 90,
    transparent: true,
    opacity: 0.105,
    depthWrite: false,
    side: T.DoubleSide,
  });
  function pane(w, h, x, y, z, rx = 0, ry = 0) {
    const m = new T.Mesh(new T.PlaneGeometry(w, h), glass);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, 0);
    cabin.add(m);
  }
  pane(1.68, 0.78, 0, 0.68, -0.88, 0.36);
  pane(1.71, 0.76, 0, 0.65, 1.59);
  for (const s of [-1, 1]) {
    const x = s * 0.84;
    box(cabin, 0.08, 0.82, 0.1, x, 0.68, -0.88, trim).rotation.x = 0.36;
    box(cabin, 0.095, 0.79, 0.11, x, 0.66, 0.44, trim);
    box(cabin, 0.12, 0.8, 0.16, x, 0.66, 1.56, trim);

    box(cabin, 0.1, 0.08, 2.45, x, 1, 0.43, trim);
    box(cabin, 0.108, 0.62, 2.7, x, 0.015, 0.29, 0xe26a3c);
    rounded(cabin, 0.085, 0.58, 2.6, x * 0.94, 0.02, 0.3, 0.035);
    box(cabin, 0.13, 0.055, 2.67, x * 0.969, 0.31, 0.29, black);
    rounded(cabin, 0.115, 0.065, 0.59, x * 0.88, 0.135, -0.08, 0.028, black);
    box(cabin, 0.018, 0.026, 0.21, x * 0.879, 0.236, -0.24, metal);
    // Match the leading edge of the side glass to the inclined A-pillar.
    const sideWindow = new T.PlaneGeometry(2.6, 0.7);
    const positions = sideWindow.attributes.position;
    for (let i = 0; i < positions.count; i++) {
      const y = 0.665 + positions.getY(i);
      const z =
        positions.getX(i) < 0 ? -0.88 + (y - 0.68) * Math.tan(0.36) : 1.59;
      positions.setXYZ(i, x, y, z);
    }
    sideWindow.computeVertexNormals();
    cabin.add(new T.Mesh(sideWindow, glass));
    rounded(cabin, 0.56, 0.17, 0.64, s * 0.37, 0.045, 0.17, 0.075);
    rounded(cabin, 0.54, 0.61, 0.16, s * 0.37, 0.375, 0.49, 0.075).rotation.x =
      0.12;
    rounded(cabin, 0.28, 0.18, 0.13, s * 0.37, 0.76, 0.55, 0.055);
  }
  rounded(cabin, 1.48, 0.25, 0.53, 0, 0.11, 1.21, 0.085);
  rounded(cabin, 1.47, 0.5, 0.19, 0, 0.36, 1.48, 0.07);
  rounded(cabin, 0.19, 0.33, 1, 0, -0.025, -0.12, 0.042);
  for (const x of [0.34, 0.5])
    box(cabin, 0.075, 0.1, 0.034, x, -0.092, -0.74, metal).rotation.x = -0.45;
}
export function instruments(cabin: T.Group) {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 340;
  const c = canvas.getContext("2d")!,
    tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  tex.generateMipmaps = false;
  tex.minFilter = T.LinearFilter;
  rounded(cabin, 0.57, 0.21, 0.2, 0.37, 0.414, -0.787, 0.056, black);
  const panel = new T.Mesh(
    new T.PlaneGeometry(0.492, 0.163),
    new T.MeshBasicMaterial({ map: tex, toneMapped: false }),
  );
  panel.position.set(0.37, 0.418, -0.682);
  cabin.add(panel);
  let previous = "";
  function label(str, x, y, size, color = "#f0f5fa") {
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.font = "600 " + size + "px Arial";
    c.fillStyle = color;
    c.fillText(str, x, y);
  }
  function dial(x, value, max, step, units) {
    c.save();
    c.translate(x, 173);
    c.beginPath();
    c.arc(0, 0, 151, 0, 2 * Math.PI);
    c.strokeStyle = "#526273";
    c.lineWidth = 6;
    c.stroke();
    const angle = (i) => Math.PI * (0.78 + (1.44 * i) / max);
    for (let i = 0; i <= max; i += step / 4) {
      const a = angle(i),
        major = i % step === 0;
      c.strokeStyle = i >= max * 0.85 ? "#ff6b46" : "#e4ecf5";
      c.lineWidth = major ? 5 : 2;
      c.beginPath();
      c.moveTo(144 * Math.cos(a), 144 * Math.sin(a));
      c.lineTo(
        (major ? 123 : 135) * Math.cos(a),
        (major ? 123 : 135) * Math.sin(a),
      );
      c.stroke();
      if (major) label(String(i), 101 * Math.cos(a), 101 * Math.sin(a), 27);
    }
    label(units, 0, 96, 22, "#afbcca");
    c.rotate(angle(Math.min(value, max)));
    c.fillStyle = "#ff6438";
    c.beginPath();
    c.moveTo(-17, -7);
    c.lineTo(138, 0);
    c.lineTo(-17, 7);
    c.fill();
    c.fillStyle = "#81909c";
    c.beginPath();
    c.arc(0, 0, 12, 0, 7);
    c.fill();
    c.restore();
  }
  return (gear, speed, rpm, blink, lights) => {
    const key = [gear, speed, rpm, blink, lights].join("/");
    if (previous === key) return;
    previous = key;
    c.fillStyle = "#0b1219";
    c.fillRect(0, 0, 1024, 340);
    dial(176, rpm / 1000, 8, 1, "×1000 rpm");
    dial(848, speed, 160, 20, "km/h");
    for (const s of [-1, 1]) {
      c.save();
      c.translate(512 + 117 * s, 51);
      c.scale(s, 1);
      c.fillStyle = blink === s ? "#4dff88" : "#2e4443";
      c.beginPath();
      c.moveTo(45, 0);
      c.lineTo(4, -34);
      c.lineTo(4, -15);
      c.lineTo(-39, -15);
      c.lineTo(-39, 15);
      c.lineTo(4, 15);
      c.lineTo(4, 34);
      c.fill();
      c.restore();
    }
    label(gear, 512, 54, 56, "#ffbc75");
    label(speed, 512, 176, 132);
    label("km/h", 512, 273, 34);
    if (lights) label("LIGHTS", 512, 319, 24, "#75dfff");
    tex.needsUpdate = true;
  };
}
export function wipers(cabin: T.Group) {
  const blades = [-0.105, 0.674].map((x, i) => {
    const base = new T.Group(),
      arm = new T.Group();
    base.position.set(x, 0.346, -1.046 - i * 0.014);
    base.rotation.x = 0.36;
    cabin.add(base);
    base.add(arm);
    const length = i ? 0.427 : 0.39;
    box(arm, 0.014, length, 0.014, 0, length / 2, 0, black);
    box(arm, 0.026, 0.05, 0.022, 0, length, 0.004, trim);
    const blade = new T.Group();
    arm.add(blade);
    blade.position.set(0, length, 0.013);
    box(blade, 0.014, 0.54, 0.012, 0, 0, 0, black);
    box(blade, 0.006, 0.55, 0.006, 0.01, 0, 0.006, 0x111416);
    return { arm, blade, i };
  });
  let phase = 0;
  return (dt, on) => {
    if (on || phase > 0) {
      phase += dt / 1.42;
      if (phase >= 1) phase = on ? phase % 1 : 0;
    }
    const sweep = 0.5 - 0.5 * Math.cos(phase * 2 * Math.PI);
    for (const { arm, blade, i } of blades) {
      arm.rotation.z = 1.52 - sweep * (i ? 1.6 : 1.46);
      blade.rotation.z = -0.025 - 0.08 * sweep;
    }
  };
}
export function mirrors(cabin: T.Group) {
  return [-1, 0, 1].map((s) => {
    const center = s === 0,
      w = center ? 0.306 : s < 0 ? 0.292 : 0.24,
      h = center ? 0.09 : s < 0 ? 0.165 : 0.136;
    const target = new T.RenderTarget(center ? 384 : 256, center ? 112 : 144);
    const cam = new T.PerspectiveCamera(center ? 25 : 41, w / h, 0.1, 48000);
    const mount = new T.Group();
    cabin.add(mount);
    mount.position.set(
      center ? 0.115 : s * 1.012,
      center ? 0.915 : 0.57,
      center ? -0.575 : s < 0 ? -1.54 : -0.69,
    );
    mount.rotation.y = center ? 0.12 : -s * 0.37;
    rounded(mount, w + 0.033, h + 0.033, 0.062, 0, 0, -0.034, 0.026, black);
    if (center) box(cabin, 0.026, 0.12, 0.038, 0.115, 0.986, -0.607, black);
    else {
      const a = new T.Vector3(s * 0.842, 0.378, -0.925),
        b = mount.position
          .clone()
          .add(new T.Vector3(-s * 0.04, -h / 2 - 0.018, -0.035));
      const stem = box(cabin, 0.04, a.distanceTo(b), 0.04, 0, 0, 0, trim);
      stem.position.lerpVectors(a, b, 0.5);
      stem.quaternion.setFromUnitVectors(
        new T.Vector3(0, 1, 0),
        b.sub(a).normalize(),
      );
    }
    const shape = new T.Shape(),
      r = 0.019,
      x = w / 2,
      y = h / 2;
    shape.moveTo(-x + r, -y);
    shape.lineTo(x - r, -y);
    shape.quadraticCurveTo(x, -y, x, -y + r);
    shape.lineTo(x, y - r);
    shape.quadraticCurveTo(x, y, x - r, y);
    shape.lineTo(-x + r, y);
    shape.quadraticCurveTo(-x, y, -x, y - r);
    shape.lineTo(-x, -y + r);
    shape.quadraticCurveTo(-x, -y, -x + r, -y);
    const geometry = new T.ShapeGeometry(shape),
      uv = geometry.attributes.uv;
    for (let i = 0; i < uv.count; i++)
      uv.setXY(i, 0.5 - uv.getX(i) / w, 0.5 - uv.getY(i) / h);
    const glass = new T.Mesh(
      geometry,
      new T.MeshBasicMaterial({ map: target.texture }),
    );
    mount.add(glass);
    return { cam, s, target, mount };
  });
}
