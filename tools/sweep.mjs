// Run in the page: everything solid that stands in the space a car drives
// through, over any carriageway or junction surface. Vehicles are left out.
export function sweep() {
  const { T, scene, road } = window.__check;
  // Make every chunk of houses, trees and posts.
  road.update(new T.Vector3(), 1e6);
  scene.updateMatrixWorld(true);
  const CELL = 4,
    cells = new Map();
  const key = (i, j) => i * 100000 + j;
  function lane(a, b, half) {
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    for (let d = 0; d <= length; d += 1) {
      const t = d / (length || 1),
        x = a.x + (b.x - a.x) * t,
        y = a.y + (b.y - a.y) * t,
        z = a.z + (b.z - a.z) * t;
      const near = (v) => Math.floor(v / CELL);
      for (let u = near(x - half); u <= near(x + half); u++)
        for (let v = near(z - half); v <= near(z + half); v++) {
          if (!cells.has(key(u, v))) cells.set(key(u, v), []);
          cells.get(key(u, v)).push(x, y, z, half);
        }
    }
  }
  for (const path of road.paths) {
    const n = path.pts.length,
      // The scanned bypass has the hill's wall 2.25 m from its line at the
      // narrowest; its paving is covered as part of the slab below.
      half = { "slip-south": 2.75, bypass: 2.3 }[path.id] ?? 3.7;
    for (let i = 0; i < n - (path.closed ? 0 : 1); i++)
      lane(path.pts[i], path.pts[(i + 1) % n], half - 0.2);
  }
  for (const slab of road.slabs) {
    const p = slab.attributes.position,
      index = slab.index.array;
    for (let k = 0; k < index.length; k += 3) {
      const [a, b, c] = [0, 1, 2].map((m) =>
        new T.Vector3().fromBufferAttribute(p, index[k + m]),
      );
      lane(a, b, 0.1);
      lane(b, c, 0.1);
      const steps = Math.ceil(
        Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)) / 0.5,
      );
      for (let u = 0; u <= steps; u++) {
        const t = u / steps;
        lane(a.clone().lerp(b, t), a.clone().lerp(c, t), 0.1);
      }
    }
  }
  const found = new Map();
  const a = new T.Vector3(),
    b = new T.Vector3(),
    c = new T.Vector3(),
    q = new T.Vector3(),
    one = new T.Matrix4(),
    world = new T.Matrix4();
  const onIsland = (x, z) =>
    road.islands.some((o) =>
      o.reduce((odd, [a, b], i) => {
        const [c, d] = o[(i + 1) % o.length];
        return b > z !== d > z && x < ((c - a) * (z - b)) / (d - b) + a
          ? !odd
          : odd;
      }, false),
    );
  function hit(point, name) {
    const near = cells.get(
      key(Math.floor(point.x / CELL), Math.floor(point.z / CELL)),
    );
    if (!near) return;
    for (let k = 0; k < near.length; k += 4) {
      const up = point.y - near[k + 1];
      if (
        up > 0.5 &&
        up < 2.8 &&
        Math.hypot(point.x - near[k], point.z - near[k + 2]) < near[k + 3] &&
        !onIsland(point.x, point.z)
      ) {
        const id =
          name + " " + Math.round(point.x / 4) + "," + Math.round(point.z / 4);
        found.set(id, [
          name,
          +point.x.toFixed(1),
          +up.toFixed(1),
          +point.z.toFixed(1),
        ]);
        return;
      }
    }
  }
  function triangle(name) {
    const x0 = Math.min(a.x, b.x, c.x),
      x1 = Math.max(a.x, b.x, c.x),
      z0 = Math.min(a.z, b.z, c.z),
      z1 = Math.max(a.z, b.z, c.z);
    // The sky and other vast faces are nowhere near the road's height.
    if (x1 - x0 > 200 || z1 - z0 > 200) return;
    let beside = false;
    for (let i = Math.floor(x0 / CELL); i * CELL <= x1 && !beside; i++)
      for (let j = Math.floor(z0 / CELL); j * CELL <= z1 && !beside; j++)
        beside = cells.has(key(i, j));
    if (!beside) return;
    const steps = Math.min(
      200,
      Math.ceil(
        Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)) / 0.25,
      ) || 1,
    );
    for (let i = 0; i <= steps; i++)
      for (let j = 0; i + j <= steps; j++) {
        const u = i / steps,
          v = j / steps;
        q.set(0, 0, 0)
          .addScaledVector(a, u)
          .addScaledVector(b, v)
          .addScaledVector(c, 1 - u - v);
        hit(q, name);
      }
  }
  (function visit(object) {
    // Flexible posts: cars drive over them. check-paint.mjs keeps the ones at the
    // south junction inside the hatched zones.
    if (["vehicle", "centre-posts", "flex-posts"].includes(object.name)) return;
    if (object.isMesh) {
      const p = object.geometry.attributes.position,
        index = object.geometry.index?.array,
        count = index ? index.length : p.count;
      const name =
        object.geometry.type +
        " #" +
        (object.material.color?.getHexString() ?? "");
      for (let n = 0; n < (object.isInstancedMesh ? object.count : 1); n++) {
        world.copy(object.matrixWorld);
        if (object.isInstancedMesh) {
          object.getMatrixAt(n, one);
          world.multiply(one);
        }
        for (let k = 0; k < count; k += 3) {
          for (const [m, v] of [a, b, c].entries())
            v.fromBufferAttribute(p, index ? index[k + m] : k + m).applyMatrix4(
              world,
            );
          triangle(name);
        }
      }
    }
    object.children.forEach(visit);
  })(scene);
  return [...found.values()];
}
