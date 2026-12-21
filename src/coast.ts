import * as T from "three/webgpu";

function paint(
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D) => void,
) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext("2d")!);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.anisotropy = 4;
  return map;
}
export function surface(grass = false) {
  let seed = 934;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  return paint(512, 512, (c) => {
    const pixels = c.createImageData(512, 512);
    for (let i = 0; i < 512 * 512; i++) {
      const x = i % 512,
        y = i >> 9;
      const grain =
        rand() * 37 +
        rand() * 23 -
        30 +
        6 * Math.sin(0.049 * x) * Math.cos(0.074 * y);
      const shade = grain + (grass ? 0 : 7 * Math.cos((x * Math.PI) / 64));
      const rgb = grass ? [116, 137, 78] : [79, 81, 84];
      for (let k = 0; k < 3; k++) pixels.data[i * 4 + k] = rgb[k] + shade;
      pixels.data[4 * i + 3] = 255;
    }
    c.putImageData(pixels, 0, 0);
    if (!grass) {
      for (let j = 0; j < 5; j++) {
        let x = rand() * 512,
          y = rand() * 420;
        c.beginPath();
        c.moveTo(x, y);
        for (let i = 0; i < 18; i++)
          c.lineTo((x += rand() * 9 - 3), (y += rand() * 5));
        c.strokeStyle = "#17192088";
        c.stroke();
      }
    }
  });
}
export function windows() {
  return paint(512, 96, (c) => {
    c.fillStyle = "#433b32";
    c.fillRect(0, 0, 512, 96);
    for (let i = 0; i < 8; i++) {
      const x = i * 64;
      c.fillStyle = i % 4 === 0 ? "#dbcdb4" : "#517080";
      c.fillRect(x + 3, 4, 58, 88);
      c.fillStyle = "#ffffff28";
      c.fillRect(x + 4, 5, 56, 31);
      c.fillStyle = "#252829";
      c.fillRect(x + 31, 4, 3, 88);
    }
  });
}
export function lakeside(
  scene: T.Scene,
  pts: T.Vector3[],
  side: T.Vector3[],
  start: number,
  end: number,
) {
  const group = new T.Group();
  scene.add(group);
  const wire: number[] = [],
    rails: T.Matrix4[] = [],
    stripes: T.Matrix4[] = [],
    barriers = [];
  const shift = (i, w) => pts[i].clone().addScaledVector(side[i], w);
  const white = new T.MeshLambertMaterial({ color: 0xf3eee4 });
  const yaw = (i) =>
    Math.atan2(pts[i + 1].x - pts[i].x, pts[i + 1].z - pts[i].z);
  function board(i: number, text: string, sub: string, limit = false) {
    const p = shift(i, 4.36);
    const map = paint(512, limit ? 512 : 192, (c) => {
      c.fillStyle = "white";
      if (limit) {
        c.beginPath();
        c.arc(256, 256, 250, 0, Math.PI * 2);
        c.fill();
        c.lineWidth = 48;
        c.strokeStyle = "#cb302d";
        c.beginPath();
        c.arc(256, 256, 224, 0, Math.PI * 2);
        c.stroke();
        c.fillStyle = "#1c3956";
        c.font = "bold 256px Arial";
        c.textAlign = "center";
        c.fillText(text, 256, 346);
      } else {
        c.fillRect(0, 0, 512, 192);
        c.fillStyle = "#15569a";
        c.fillRect(5, 5, 502, 182);
        c.fillStyle = "white";
        c.font = "bold 66px sans-serif";
        c.fillText(text, 22, 88);
        c.font = "40px sans-serif";
        c.fillText(sub, 25, 151);
      }
    });
    const panel = new T.Mesh(
      new T.PlaneGeometry(limit ? 0.85 : 3.2, limit ? 0.85 : 1.2),
      new T.MeshBasicMaterial({ map, transparent: true, side: T.DoubleSide }),
    );
    panel.position.copy(p).setY(limit ? 2.4 : 3.2);
    panel.rotation.y = yaw(i) + Math.PI;
    group.add(panel);
    const pole = new T.Mesh(
      new T.CylinderGeometry(0.045, 0.065, 3.6, 8),
      white,
    );
    pole.position.copy(p).setY(1.3);
    group.add(pole);
  }
  board(start + 10, "長崎公園 ↑", "Nagasaki Park");
  board(end - 18, "河口湖美術館 ↑", "Kawaguchiko Museum");
  for (let i = start; i <= end; i++) {
    if ((i - start) % 95 === 24) board(i, "40", "", true);
    if ((i - start) % 110 === 42) {
      for (let j = -4; j <= 4; j++)
        stripes.push(
          new T.Matrix4()
            .makeRotationY(yaw(i))
            .scale(new T.Vector3(0.38, 0.008, 2.8))
            .setPosition(shift(i, j * 0.73).setY(0.03)),
        );
    }
    if (i % 12 === 0) {
      for (const offset of [-0.8, 0, 0.8]) {
        const a = shift(i, 5 + offset),
          b = shift(i + 12, 5 + offset);
        for (let j = 0; j < 10; j++)
          for (const t of [j / 10, (j + 1) / 10]) {
            const p = a.clone().lerp(b, t);
            wire.push(p.x, 8.05 - 0.85 * Math.sin(t * Math.PI), p.z);
          }
      }
    }
    if ((i - start) % 78 < 9) continue;
    const a = shift(i, -4),
      b = shift(i + 1, -4),
      p = a.clone().lerp(b, 0.5).setY(0.56);
    const angle = Math.atan2(b.x - a.x, b.z - a.z),
      length = a.distanceTo(b) + 0.04;
    rails.push(
      new T.Matrix4()
        .makeRotationY(angle)
        .scale(new T.Vector3(0.12, 0.23, length))
        .setPosition(p),
    );
    barriers.push({ p, angle, length });
  }
  for (const list of [rails, stripes]) {
    const mesh = new T.InstancedMesh(new T.BoxGeometry(), white, list.length);
    list.forEach((m, i) => mesh.setMatrixAt(i, m));
    group.add(mesh);
  }
  const lines = new T.BufferGeometry();
  lines.setAttribute("position", new T.Float32BufferAttribute(wire, 3));
  group.add(
    new T.LineSegments(lines, new T.LineBasicMaterial({ color: 0x262933 })),
  );
  return { barriers, group };
}

// Periodic value noise wraps the sky at the panorama seam.
export function cloudLayer() {
  let seed = 713;
  const table = Float32Array.from(
    { length: 256 * 256 },
    () => (seed = (seed * 16807) % 2147483647) / 2147483647,
  );
  function noise(x, y, n) {
    const i = Math.floor(x),
      j = Math.floor(y);
    const at = (a, b) => table[(a % n) + 256 * (b % 256)];
    const smooth = (t) => t * t * (3 - 2 * t);
    const u = smooth(x - i),
      v = smooth(y - j);
    return (
      (1 - v) * ((1 - u) * at(i, j) + u * at(i + 1, j)) +
      v * ((1 - u) * at(i, j + 1) + u * at(i + 1, j + 1))
    );
  }
  const map = paint(1024, 512, (c) => {
    const image = c.createImageData(1024, 512);
    for (let y = 12; y < 245; y++)
      for (let x = 0; x < 1024; x++) {
        let f = 0;
        for (let n = 8; n <= 256; n *= 2)
          f += ((noise((x * n) / 1024, (y * n) / 392, n) - 0.5) * 8) / n;
        const k = (y * 1024 + x) * 4;
        image.data[k] = image.data[k + 1] = image.data[k + 2] = 248;
        image.data[k + 3] =
          Math.max(0, Math.min(0.82, (f - 0.11) * 1.8)) *
          255 *
          Math.min(1, (245 - y) / 24, (y - 12) / 50);
      }
    c.putImageData(image, 0, 0);
  });
  return new T.Mesh(
    new T.SphereGeometry(37500, 48, 32),
    new T.MeshBasicMaterial({
      map,
      transparent: true,
      fog: false,
      depthWrite: false,
      side: T.BackSide,
    }),
  );
}
