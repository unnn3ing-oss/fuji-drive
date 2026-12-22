import * as T from "three/webgpu";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import {
  mergeGeometries,
  toCreasedNormals,
} from "three/addons/utils/BufferGeometryUtils.js";

// Cabin space: ground is about y = -0.6, forward is -Z, driver sits at +X.
// Dimensions follow a typical compact SUV and are not taken from one model.
export const eye = new T.Vector3(0.36, 0.68, 0.3);
let paint = 0xe26a3c;
/** Body colour seen from inside; call before building the cabin. */
export function setPaint(color: number) {
  paint = color;
}
const upper = 0x4c4e53,
  lower = 0x383a3e,
  black = 0x191a1d,
  gloss = 0x08090b,
  liner = 0xa9a69f,
  fabric = 0x595c62,
  metal = 0x9a9fa3;
// Inclined windshield, from the cowl to the header.
const cowl = { x: 0.8, y: 0.345, z: -1.1 },
  header = { x: 0.665, y: 0.915, z: -0.2 },
  rake = Math.atan2(header.z - cowl.z, header.y - cowl.y);
const at = (x, y, z) => new T.Vector3(x, y, z);

// Collects coloured parts into one mesh, so the trim costs a single draw call.
export class Parts {
  list: T.BufferGeometry[] = [];
  add(source: T.BufferGeometry, tint: number, x = 0, y = 0, z = 0, rx = 0) {
    const g = source.index ? source.toNonIndexed() : source;
    g.deleteAttribute("uv");
    g.clearGroups();
    if (rx) g.rotateX(rx);
    g.translate(x, y, z);
    const c = new T.Color(tint),
      n = g.attributes.position.count,
      colors = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) c.toArray(colors, i * 3);
    g.setAttribute("color", new T.BufferAttribute(colors, 3));
    this.list.push(g);
    return this;
  }
  box(w, h, d, x, y, z, tint, rx = 0) {
    return this.add(new T.BoxGeometry(w, h, d), tint, x, y, z, rx);
  }
  round(w, h, d, x, y, z, r, tint, rx = 0) {
    return this.add(new RoundedBoxGeometry(w, h, d, 2, r), tint, x, y, z, rx);
  }
  // Bar of w (sideways) by d (depth) whose long axis runs from a to b.
  beam(a: T.Vector3, b: T.Vector3, w, d, tint, r = 0.012) {
    const dir = b.clone().sub(a),
      length = dir.length();
    dir.normalize();
    const side = at(1, 0, 0).addScaledVector(dir, -dir.x).normalize();
    const g = new RoundedBoxGeometry(w, length, d, 1, r);
    g.applyMatrix4(
      new T.Matrix4()
        .makeBasis(side, dir, side.clone().cross(dir))
        .setPosition(a.clone().lerp(b, 0.5)),
    );
    return this.add(g, tint);
  }
  // Side profile given as [z, y], extended across the car from x0 to x1.
  profile(points: number[][], x0, x1, tint) {
    const shape = new T.Shape(points.map(([z, y]) => new T.Vector2(-z, y)));
    const g = new T.ExtrudeGeometry(shape, {
      depth: x1 - x0,
      bevelEnabled: false,
    });
    g.rotateY(Math.PI / 2);
    return this.add(toCreasedNormals(g, 0.7), tint, x0);
  }
  mesh(parent: T.Object3D) {
    const mesh = new T.Mesh(
      mergeGeometries(this.list),
      new T.MeshLambertMaterial({ vertexColors: true }),
    );
    parent.add(mesh);
    return mesh;
  }
}
function roundedRect(path, w, h, r) {
  const x = w / 2,
    y = h / 2;
  path.moveTo(-x + r, -y);
  path.lineTo(x - r, -y);
  path.quadraticCurveTo(x, -y, x, -y + r);
  path.lineTo(x, y - r);
  path.quadraticCurveTo(x, y, x - r, y);
  path.lineTo(-x + r, y);
  path.quadraticCurveTo(-x, y, -x, y - r);
  path.lineTo(-x, -y + r);
  path.quadraticCurveTo(-x, -y, -x + r, -y);
  return path;
}
// Open rectangular surround, front face at z and extending forward.
function surround(p: Parts, w, h, d, x, y, z, r, wall, tint) {
  const shape = roundedRect(new T.Shape(), w, h, r);
  shape.holes.push(
    roundedRect(new T.Path(), w - wall * 2, h - wall * 2, r * 0.7),
  );
  const g = new T.ExtrudeGeometry(shape, {
    depth: d,
    bevelEnabled: false,
    curveSegments: 5,
  });
  p.add(toCreasedNormals(g, 0.7), tint, x, y, z - d);
}
function vent(p: Parts, x, y, z, w, h) {
  p.box(w - 0.01, h - 0.01, 0.01, x, y, z - 0.022, gloss);
  surround(p, w, h, 0.03, x, y, z + 0.006, 0.014, 0.005, 0x74787c);
  for (let i = 0; i < 4; i++)
    p.box(
      w - 0.012,
      0.004,
      0.022,
      x,
      y + (i - 1.5) * h * 0.21,
      z - 0.008,
      upper,
      0.25,
    );
  p.box(0.012, 0.016, 0.012, x, y, z + 0.003, metal);
}
function hood(p: Parts) {
  const nx = 16,
    nz = 14,
    g = new T.PlaneGeometry(1, 1, nx, nz),
    a = g.attributes.position;
  for (let j = 0; j <= nz; j++)
    for (let i = 0; i <= nx; i++) {
      const u = 1 - (i / nx) * 2,
        t = j / nz,
        crease = Math.exp(-(((Math.abs(u) - 0.66) / 0.09) ** 2)) * 0.012;
      a.setXYZ(
        j * (nx + 1) + i,
        u * (0.875 - 0.05 * t ** 4),
        0.35 -
          0.055 * t -
          0.022 * u * u -
          0.1 * Math.abs(u) ** 14 -
          0.075 * t ** 9 +
          crease * (1 - t * 0.6),
        -2.1 + (1 - t) * 0.97,
      );
    }
  g.computeVertexNormals();
  p.add(g, paint);
}
export function frame(cabin: T.Group) {
  const p = new Parts();
  hood(p);
  // Cowl grille under the wiper pivots.
  p.box(1.62, 0.02, 0.1, 0, 0.342, -1.09, black);

  // Floor, firewall and rear bulkhead.
  p.box(1.72, 0.12, 2.78, 0, -0.27, 0.31, lower);
  p.box(1.66, 0.5, 0.08, 0, 0.02, -1.04, black);
  p.box(1.66, 0.55, 0.1, 0, 0.02, 1.6, lower);

  // Roof skin outside, pale headliner inside.
  p.round(1.42, 0.07, 1.84, 0, 0.985, 0.66, 0.034, paint);
  p.box(1.35, 0.03, 1.76, 0, 0.94, 0.66, liner);
  p.beam(at(-0.67, 0.928, -0.2), at(0.67, 0.928, -0.2), 0.035, 0.07, liner);
  p.beam(at(-0.67, 0.955, -0.235), at(0.67, 0.955, -0.235), 0.05, 0.04, paint);
  p.round(0.17, 0.028, 0.14, 0, 0.918, -0.07, 0.012, liner);
  p.box(0.05, 0.004, 0.04, 0, 0.903, -0.06, 0xd8d6cf);
  p.beam(at(-0.67, 0.935, 1.52), at(0.67, 0.935, 1.52), 0.07, 0.08, liner);

  for (const s of [-1, 1]) {
    // Front pillar: black skin outside, trim inside, on one shared line.
    const foot = at(s * cowl.x, cowl.y, cowl.z),
      head = at(s * header.x, header.y, header.z);
    p.beam(foot, head.clone().lerp(foot, -0.04), 0.07, 0.05, liner);
    p.beam(
      foot.clone().add(at(s * 0.018, 0.012, -0.02)),
      head.clone().add(at(s * 0.018, 0.012, -0.02)),
      0.06,
      0.04,
      black,
      0.015,
    );
    // Roof rail, centre pillar and rear pillar.
    p.beam(
      at(s * 0.665, 0.935, -0.16),
      at(s * 0.665, 0.935, 1.5),
      0.07,
      0.05,
      liner,
    );
    p.beam(
      at(s * 0.69, 0.945, -0.18),
      at(s * 0.69, 0.955, 1.54),
      0.05,
      0.06,
      paint,
    );
    p.beam(
      at(s * 0.8, 0.3, 0.62),
      at(s * 0.675, 0.92, 0.58),
      0.06,
      0.12,
      liner,
    );
    p.beam(at(s * 0.83, 0.3, 0.62), at(s * 0.7, 0.93, 0.58), 0.02, 0.13, black);
    p.beam(at(s * 0.79, 0.28, 1.58), at(s * 0.66, 0.93, 1.48), 0.1, 0.2, liner);
    p.beam(at(s * 0.82, 0.28, 1.6), at(s * 0.68, 0.95, 1.5), 0.09, 0.21, paint);
    // Corner panel that carries the door mirror.
    const sail = new T.BufferGeometry();
    const a = [s * 0.815, 0.31, -1.1],
      b = [s * 0.825, 0.31, -0.83],
      c = [s * 0.77, 0.52, -0.83];
    sail.setAttribute(
      "position",
      new T.Float32BufferAttribute([...a, ...b, ...c, ...a, ...c, ...b], 3),
    );
    sail.computeVertexNormals();
    p.add(sail, black);

    // Door: painted skin, trim, padded insert, armrest, switches and pull.
    p.box(0.07, 0.59, 2.7, s * 0.855, -0.015, 0.29, paint);
    p.box(0.03, 0.03, 2.7, s * 0.86, 0.29, 0.29, black);
    p.round(0.06, 0.56, 2.62, s * 0.795, 0.02, 0.29, 0.025, lower);
    p.round(0.09, 0.05, 2.62, s * 0.8, 0.302, 0.27, 0.02, upper);
    p.round(0.03, 0.12, 0.92, s * 0.762, 0.2, 0.02, 0.014, fabric);
    p.round(0.1, 0.05, 0.62, s * 0.735, 0.09, 0.06, 0.02, upper);
    p.box(0.055, 0.006, 0.2, s * 0.735, 0.118, -0.12, gloss);
    for (const j of [0, 1])
      p.box(0.018, 0.01, 0.04, s * 0.735, 0.122, -0.17 + j * 0.07, upper);
    p.round(0.016, 0.026, 0.12, s * 0.748, 0.215, -0.33, 0.007, metal);
    p.round(0.03, 0.12, 0.42, s * 0.76, -0.14, -0.2, 0.014, black);

    // Folded sun visor and grab handle.
    p.round(0.4, 0.018, 0.17, s * 0.36, 0.911, -0.07, 0.008, 0xb7b4ad, 0.08);
    p.round(0.018, 0.02, 0.2, s * 0.625, 0.895, 0.3, 0.008, liner);

    // Seats.
    const x = s * 0.36;
    p.round(0.5, 0.15, 0.54, x, 0.02, 0.26, 0.06, fabric, 0.1);
    p.round(0.48, 0.62, 0.14, x, 0.36, 0.62, 0.06, fabric, 0.2);
    p.round(0.09, 0.5, 0.18, x - 0.2, 0.34, 0.59, 0.04, lower, 0.2);
    p.round(0.09, 0.5, 0.18, x + 0.2, 0.34, 0.59, 0.04, lower, 0.2);
    p.round(0.26, 0.17, 0.1, x, 0.77, 0.7, 0.045, fabric, 0.12);
  }
  p.round(1.42, 0.2, 0.5, 0, 0.06, 1.25, 0.07, fabric);
  p.round(1.4, 0.52, 0.16, 0, 0.36, 1.5, 0.06, fabric);

  // Dashboard: soft top, brow, recessed fascia and knee panel in one profile.
  p.profile(
    [
      [-1.08, -0.1],
      [-1.08, 0.345],
      [-0.92, 0.372],
      [-0.72, 0.395],
      [-0.56, 0.4],
      [-0.5, 0.394],
      [-0.47, 0.378],
      [-0.465, 0.36],
      [-0.485, 0.345],
      [-0.5, 0.26],
      [-0.485, 0.238],
      [-0.455, 0.225],
      [-0.445, 0.2],
      [-0.46, 0.13],
      [-0.52, 0.02],
      [-0.64, -0.1],
    ],
    -0.77,
    0.77,
    upper,
  );
  // Padded passenger insert with a thin metal strip, and the glove box lid.
  p.round(0.44, 0.052, 0.02, -0.4, 0.314, -0.486, 0.009, fabric, -0.17);
  p.box(0.46, 0.006, 0.02, -0.4, 0.279, -0.488, metal);
  p.round(0.42, 0.12, 0.02, -0.42, 0.135, -0.459, 0.009, lower, 0.25);
  p.box(0.07, 0.014, 0.012, -0.42, 0.183, -0.439, metal);
  vent(p, -0.695, 0.305, -0.476, 0.1, 0.066);
  vent(p, 0.695, 0.305, -0.476, 0.1, 0.066);

  // Centre stack: display, vents, climate knobs and console.
  p.round(0.25, 0.27, 0.06, 0, 0.23, -0.482, 0.02, gloss, -0.12);
  p.round(0.246, 0.142, 0.022, 0, 0.392, -0.452, 0.01, gloss);
  vent(p, -0.058, 0.286, -0.446, 0.106, 0.052);
  vent(p, 0.058, 0.286, -0.446, 0.106, 0.052);
  for (const i of [-1, 0, 1]) {
    for (const [r, d, tint] of [
      [0.022, 0.018, metal],
      [0.019, 0.026, black],
    ]) {
      const knob = new T.CylinderGeometry(r, r, d, 20).rotateX(Math.PI / 2);
      p.add(knob, tint, i * 0.074, 0.208, -0.44);
    }
    p.box(0.003, 0.013, 0.003, i * 0.074, 0.217, -0.426, 0xe8e8e8);
  }
  for (let i = 0; i < 5; i++)
    p.box(0.034, 0.013, 0.01, (i - 2) * 0.041, 0.158, -0.438, upper);
  p.round(0.23, 0.26, 0.98, 0, -0.07, -0.02, 0.035, lower);
  p.box(0.15, 0.006, 0.36, 0, 0.061, -0.2, gloss);
  p.round(0.2, 0.09, 0.34, 0, 0.09, 0.32, 0.03, fabric);
  p.round(0.055, 0.03, 0.085, 0, 0.07, -0.27, 0.014, black);
  p.beam(at(0, 0.06, -0.27), at(0, 0.15, -0.255), 0.016, 0.016, metal, 0.005);
  p.round(0.046, 0.055, 0.062, 0, 0.165, -0.252, 0.02, black);
  for (const x of [-0.042, 0.042]) {
    const cup = new T.TorusGeometry(0.036, 0.004, 5, 18).rotateX(Math.PI / 2);
    p.add(cup, metal, x, 0.065, -0.09);
  }

  // Instrument binnacle, steering column and its stalks. Japanese cars carry
  // the turn signal on the right and the wiper on the left.
  surround(p, 0.41, 0.19, 0.15, eye.x, 0.337, -0.385, 0.05, 0.013, black);
  p.box(0.38, 0.16, 0.01, eye.x, 0.337, -0.47, gloss);
  p.round(0.13, 0.11, 0.3, eye.x, 0.24, -0.39, 0.035, lower, -0.3);
  for (const s of [-1, 1]) {
    const root = at(eye.x + s * 0.05, 0.285, -0.335),
      tip = at(eye.x + s * 0.2, 0.315, -0.325);
    p.beam(root, tip, 0.016, 0.014, black, 0.005);
    p.beam(tip.clone().lerp(root, 0.3), tip, 0.024, 0.018, black, 0.007);
  }
  // Accelerator and brake.
  p.box(0.055, 0.12, 0.02, eye.x + 0.13, -0.1, -0.76, metal, -0.45);
  p.box(0.095, 0.065, 0.02, eye.x, -0.07, -0.74, metal, -0.45);
  p.mesh(cabin);

  // All panes share one transparent mesh.
  const corners: number[] = [];
  const quad = (a, b, c, d) => corners.push(...a, ...b, ...c, ...a, ...c, ...d);
  quad(
    [-cowl.x, cowl.y, cowl.z],
    [cowl.x, cowl.y, cowl.z],
    [header.x, header.y, header.z],
    [-header.x, header.y, header.z],
  );
  quad(
    [0.76, 0.32, 1.66],
    [-0.76, 0.32, 1.66],
    [-0.64, 0.93, 1.54],
    [0.64, 0.93, 1.54],
  );
  for (const s of [-1, 1])
    quad(
      [s * 0.825, 0.32, -1.08],
      [s * 0.825, 0.32, 1.6],
      [s * 0.69, 0.93, 1.5],
      [s * 0.69, 0.93, -0.2],
    );
  const panes = new T.BufferGeometry();
  panes.setAttribute("position", new T.Float32BufferAttribute(corners, 3));
  panes.computeVertexNormals();
  cabin.add(
    new T.Mesh(
      panes,
      new T.MeshPhongMaterial({
        color: 0x98c9d9,
        specular: 0xeeeeff,
        shininess: 90,
        transparent: true,
        opacity: 0.07,
        depthWrite: false,
        side: T.DoubleSide,
      }),
    ),
  );
}
export function steeringWheel(cabin: T.Group) {
  // Outer diameter 0.37 m, tilted 25 degrees with the top away from the driver.
  const p = new Parts();
  p.add(new T.TorusGeometry(0.17, 0.0155, 10, 48), 0x45474c);
  for (const s of [-1, 1]) {
    p.beam(
      at(s * 0.045, 0.008, -0.004),
      at(s * 0.162, 0.012, 0),
      0.04,
      0.018,
      lower,
    );
    p.round(0.05, 0.028, 0.012, s * 0.088, 0.011, 0.007, 0.005, gloss);
    for (const i of [-1, 1])
      p.box(0.012, 0.01, 0.004, s * 0.088 + i * 0.012, 0.011, 0.014, metal);
  }
  p.beam(at(0, -0.04, -0.004), at(0, -0.162, 0), 0.045, 0.016, lower);
  p.beam(at(0, -0.06, 0.005), at(0, -0.15, 0.007), 0.012, 0.006, metal, 0.002);
  p.round(0.128, 0.105, 0.05, 0, -0.003, 0, 0.024, upper);
  p.add(new T.TorusGeometry(0.014, 0.0025, 6, 24), metal, 0, 0.004, 0.0255);
  p.add(
    new T.CylinderGeometry(0.035, 0.045, 0.08, 16).rotateX(Math.PI / 2),
    black,
    0,
    0,
    -0.055,
  );
  const wheel = p.mesh(cabin);
  wheel.position.set(eye.x, 0.332, -0.24);
  wheel.rotation.x = -0.436;
  return wheel;
}
// `squash` keeps the dials round in a cabin narrowed to fit a small car.
export function instruments(cabin: T.Group, squash = 1) {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 512;
  const c = canvas.getContext("2d")!,
    tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  tex.generateMipmaps = false;
  tex.minFilter = T.LinearFilter;
  // One texture serves both screens: gauges above, centre display below.
  function screen(w, h, x, y, z, u, v0, v1) {
    const g = new T.PlaneGeometry(w, h),
      uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++)
      uv.setXY(i, uv.getX(i) * u, v0 + uv.getY(i) * (v1 - v0));
    return g.translate(x, y, z);
  }
  const edge = 1 - 340 / 512;
  cabin.add(
    new T.Mesh(
      mergeGeometries([
        screen(0.34, 0.113 * squash, eye.x, 0.336, -0.462, 1, edge, 1),
        screen(0.226, 0.122 * squash, 0, 0.392, -0.4395, 318 / 1024, 0, edge),
      ]),
      new T.MeshBasicMaterial({ map: tex, toneMapped: false }),
    ),
  );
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
      if (major) label(String(i), 101 * Math.cos(a), 101 * Math.sin(a), 33);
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
  return (gear, speed, rpm, blink, lights, minutes) => {
    const clock =
      (Math.floor(minutes / 60) % 24) +
      ":" +
      String(minutes % 60).padStart(2, "0");
    const key = [gear, speed, rpm, blink, lights, clock].join("/");
    if (previous === key) return;
    previous = key;
    c.fillStyle = "#0b1219";
    c.fillRect(0, 0, 1024, 512);
    c.fillStyle = "#101a24";
    c.fillRect(0, 340, 318, 172);
    label(clock, 159, 420, 64, "#dbe4ec");
    c.fillStyle = "#33485a";
    c.fillRect(24, 474, 270, 3);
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
  // Both blades park toward the passenger side, as on right-hand-drive cars.
  const blades = [-0.09, 0.635].map((x, i) => {
    const base = new T.Group(),
      reach = i ? 0.4 : 0.36,
      span = i ? 0.6 : 0.48;
    // Just outside the glass; the local +Z axis points into the cabin.
    base.position.set(x, cowl.y + 0.024, cowl.z - 0.004 - i * 0.012);
    base.rotation.x = rake;
    cabin.add(base);
    const arm = new Parts()
      .box(0.014, reach, 0.01, 0, reach / 2, 0, black)
      .box(0.026, 0.05, 0.018, 0, reach, 0.003, lower)
      .box(0.03, 0.05, 0.02, 0, 0, 0, black)
      .mesh(base);
    const blade = new Parts()
      .box(0.014, span, 0.01, 0, 0, 0, black)
      .box(0.006, span + 0.01, 0.006, 0.01, 0, 0.006, gloss)
      .mesh(arm);
    blade.position.set(0, reach, 0.011);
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
      arm.rotation.z = 1.52 - sweep * (i ? 1.43 : 1.4);
      blade.rotation.z = -0.025 - 0.08 * sweep;
    }
  };
}
export function mirrors(cabin: T.Group) {
  return [-1, 0, 1].map((s) => {
    const center = s === 0,
      w = center ? 0.235 : 0.19,
      h = center ? 0.062 : 0.128;
    const target = new T.RenderTarget(center ? 384 : 256, center ? 112 : 144);
    const cam = new T.PerspectiveCamera(center ? 25 : 41, w / h, 0.1, 48000);
    const mount = new T.Group();
    cabin.add(mount);
    mount.position.set(
      center ? 0 : s * 0.98,
      center ? 0.805 : 0.5,
      center ? -0.235 : -0.86,
    );
    mount.rotation.y = center ? 0.3 : -s * (s < 0 ? 0.43 : 0.3);
    const shellParts = new Parts();
    if (center) {
      shellParts.round(w + 0.016, h + 0.016, 0.03, 0, 0, -0.017, 0.013, black);
      new Parts()
        .beam(at(0, 0.8, -0.25), at(0, 0.892, -0.262), 0.022, 0.018, black)
        .round(0.06, 0.03, 0.07, 0, 0.885, -0.262, 0.012, black)
        .mesh(cabin);
    } else {
      shellParts
        .round(w + 0.026, h + 0.026, 0.05, 0, 0, -0.027, 0.022, black)
        .round(w + 0.014, h + 0.014, 0.075, 0, 0, -0.055, 0.035, paint);
      new Parts()
        .beam(
          at(s * 0.82, 0.375, -0.92),
          at(s * 0.93, 0.43, -0.9),
          0.05,
          0.07,
          black,
        )
        .mesh(cabin);
    }
    shellParts.mesh(mount);
    const shape = roundedRect(new T.Shape(), w, h, center ? 0.012 : 0.022);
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
