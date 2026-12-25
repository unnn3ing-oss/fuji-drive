// Run in the page: the player's low beam on a wall 30 m ahead and on an
// oncoming car at 20 m, high above the map where nothing else stands.
// Everything is linear light, with the light of the sky taken away.
export async function beamOnWall() {
  const { T, scene, v, lamps, renderer, traffic } = window.__check;
  const W = 240,
    H = 120; // 5 cm a pixel: 6 m either side, 2 m below to 4 m above the lamp
  const origin = new T.Vector3(0, 1500, 0);
  const lamp = [...lamps.lamps].find((l) => l.group === "own");
  const kept = {
    on: lamp.on,
    position: lamp.position.clone(),
    forward: lamp.forward.clone(),
    right: lamp.right.clone(),
  };
  const budgets = { ...lamps.budgets };
  lamp.on = true;
  lamp.position.copy(origin);
  lamp.forward.set(0, 0, -1);
  lamp.right.set(1, 0, 0);
  lamps.budgets.traffic = lamps.budgets.fixed = 0;

  const wall = new T.Mesh(
    new T.PlaneGeometry(36, 6),
    new T.MeshLambertMaterial({ color: 0xffffff }),
  );
  wall.position.set(0, 1501, -30);
  // The same wall again, in a cabin's material.
  const inside = new T.Mesh(
    new T.PlaneGeometry(0.5, 0.5),
    new T.MeshLambertMaterial({ color: 0xffffff }),
  );
  inside.position.set(-1, 1499.4, -29);
  inside.material.userData.sheltered = true;
  inside.material.customProgramCacheKey = () => "sheltered";
  // A car from the traffic, facing the lamp from the other lane.
  const { mesh } = traffic.cars[1];
  const car = mesh.clone();
  car.visible = true;
  car.position.set(3.2, 1500 - 0.7, -20);
  car.rotation.set(0, Math.PI, 0);
  scene.add(wall, inside, car);
  const fog = scene.fog;
  scene.fog = null;

  const camera = new T.OrthographicCamera(-6, 6, 4, -2, 0.1, 40);
  camera.position.copy(origin);
  // The same wall again from 6 to 18 m left of the lamp.
  const aside = camera.clone();
  aside.position.x -= 12;
  const target = new T.RenderTarget(W, H, { type: T.FloatType });
  const shots = [];
  for (const [view, on] of [
    [camera, true],
    [camera, false],
    [aside, true],
    [aside, false],
  ]) {
    lamp.on = on;
    lamps.update(origin);
    renderer.setRenderTarget(target);
    renderer.render(scene, view);
    renderer.setRenderTarget(null);
    shots.push(renderer.readRenderTargetPixelsAsync(target, 0, 0, W, H));
  }
  Object.assign(lamp, kept);
  Object.assign(lamps.budgets, budgets);
  scene.remove(wall, inside, car);
  scene.fog = fog;
  const [lit, plain, farLit, farPlain] = await Promise.all(shots);
  target.dispose();

  // Metres from the lamp's axis to a pixel; rows run upwards from the bottom.
  const at = (px, x, y) =>
    px[(Math.floor((y + 2) * 20) * W + Math.floor((x + 6) * 20)) * 4 + 1];
  const added = (x, y) => at(lit, x, y) - at(plain, x, y);
  const addedAside = (x, y) => at(farLit, x, y) - at(farPlain, x, y);
  // The brightest the lamp makes the wall high up, 7 to 17 m to the left.
  let highLeft = 0;
  for (let y = 1.3; y < 3.9; y += 0.05)
    for (let x = -5; x < 5; x += 0.25)
      highLeft = Math.max(highLeft, addedAside(x, y));
  /** Where the light falls off fastest going up, and by how much across it. */
  function cutOff(x, value, from, to) {
    let best = { drop: 0 };
    for (let y = from; y < to; y += 0.05) {
      const drop = value(x, y) - value(x, y + 0.05);
      if (drop > best.drop) best = { drop, height: y + 0.05 };
    }
    const { height } = best;
    return {
      height: +height.toFixed(2),
      ratio: +(value(x, height - 0.3) / value(x, height + 0.3)).toFixed(1),
    };
  }
  // Paint, glass and trim differ, so compare with the same car by sky light.
  const ratios = (from, to) => {
    const out = [];
    for (let y = from; y < to; y += 0.05)
      for (let x = 2.7; x < 3.7; x += 0.05)
        out.push(added(x, y) / at(plain, x, y));
    return out.sort((a, b) => a - b)[out.length >> 1];
  };
  return {
    left: cutOff(-4, added, -1.5, 3),
    right: cutOff(1.8, added, -1.5, 3),
    above: added(1.8, 2),
    highLeft,
    // 12 m left of the lamp: where the cut-off has got to, and the light near
    // its top against that at the road's level.
    farLeft: cutOff(0, addedAside, -1.5, 3.5),
    wedge: +(addedAside(0, 0.6) / addedAside(0, -0.35)).toFixed(2),
    below: added(1.8, -0.6),
    car: { ratio: +(ratios(-0.45, -0.3) / ratios(-0.05, 0.25)).toFixed(1) },
    sheltered: added(-1, -0.6),
    cabin: (() => {
      let all = true;
      v.cabin.traverse((o) => {
        for (const m of [o.material ?? []].flat())
          all &&= m.userData.sheltered === true;
      });
      return all;
    })(),
  };
}

// Run in the page: the lamps as the game's own loop leaves them, by day and
// after dark. Nothing here moves a lamp or sets a light. Cars are only put on
// their lanes, with the traffic held still so that they stay there.
export async function lampsInLoop() {
  const { T, v, lamps, road, traffic } = window.__check;
  const { flow } = road,
    { lanes } = flow;
  const wrong = [];
  const check = (ok, text) => ok || wrong.push(text);
  const clock = document.querySelector("#time"),
    hour = clock.value;
  const setTime = (minutes) => {
    clock.value = minutes;
    clock.dispatchEvent(new Event("input"));
  };
  const own = [...lamps.lamps].find((l) => l.group === "own");
  const end = (lane) => lane.at.at(-1);
  const at = v.car.position.clone();
  const home = road.pts.reduce(
    (b, p, i) => (p.distanceTo(at) < road.pts[b].distanceTo(at) ? i : b),
    0,
  );
  const kept = flow.cars.map(({ lane, s, plan, trips, speed }) => ({
    ...{ lane, s, plan, trips, speed },
  }));
  // Every pass of the loop with a step of the physics comes through here.
  const { advance } = flow;
  let passes = 0;
  flow.advance = () => passes++;
  const nextPass = async () => {
    const before = passes,
      limit = performance.now() + 60000;
    while (passes === before) {
      if (performance.now() > limit) throw new Error("the game loop stands");
      await new Promise(requestAnimationFrame);
    }
  };

  const up = new T.Vector3(0, 1, 0);
  /** Is the lamp on the front of a car standing at `pos`, aimed as it faces? */
  function follows(lamp, pos, forward, name) {
    const right = forward.clone().cross(up).normalize();
    const d = lamp.position.clone().sub(pos);
    const ahead = d.dot(forward),
      aside = d.dot(right);
    check(lamp.on, `${name}: lamp off`);
    check(
      ahead > 1 && ahead < 2.6 && Math.abs(aside) < 0.1 && Math.abs(d.y) < 1.3,
      `${name}: lamp ${ahead.toFixed(2)} m ahead, ${aside.toFixed(2)} m aside, ${d.y.toFixed(2)} m up`,
    );
    check(lamp.forward.dot(forward) > 0.999, `${name}: beam points elsewhere`);
    check(lamp.right.dot(right) > 0.99, `${name}: beam lies on its side`);
    // And it is among the lamps handed to the materials.
    let sent = false;
    for (let i = 0; i < lamps.active.value; i++) {
      const { x, y, z } = lamps.rows[i * 4];
      const aim = lamps.rows[i * 4 + 1];
      sent ||=
        lamp.position.distanceTo(new T.Vector3(x, y, z)) < 0.01 &&
        lamp.forward.dot(new T.Vector3(aim.x, aim.y, aim.z)) > 0.999;
    }
    check(sent, `${name}: lamp does not reach the materials`);
  }
  /** Which way a route bends beyond its stop line: 1 right, -1 left. */
  function bend({ pts, at, stops }) {
    let sum = 0,
      last;
    for (let i = 1; i < pts.length; i++) {
      if (at[i] <= stops[0].s) continue;
      const way = pts[i].clone().sub(pts[i - 1]);
      if (last)
        sum += Math.atan2(
          last.x * way.z - last.z * way.x,
          last.x * way.x + last.z * way.z,
        );
      last = way;
    }
    return Math.sign(sum);
  }
  /** Where a car wears an indicator: 1 on its right, -1 on its left. */
  function worn({ mesh, car }, material) {
    const right = car.forward.clone().cross(up);
    let side = 0;
    mesh.traverse((o) => {
      if (o.material !== material) return;
      o.geometry.computeBoundingBox();
      const c = o.geometry.boundingBox.getCenter(new T.Vector3());
      side = Math.sign(c.applyMatrix4(o.matrixWorld).sub(car.pos).dot(right));
    });
    return side;
  }

  const seen = { day: 0, night: [], blinks: [] };
  try {
    setTime(720);
    await nextPass();
    seen.day = lamps.active.value;
    check(seen.day === 0, `${seen.day} lamps lit at noon`);
    setTime(1290);
    // The two turns off the ring leg, each short of its own stop line. The
    // second round swaps the cars and moves the player: a lamp left behind,
    // or a light that never changes, cannot be right twice.
    // Just south of the north junction.
    const node = lanes.ringB.ring.start + 29;
    for (const [round, order] of [
      [0, 1, 2],
      [1, 0, 2],
    ].entries()) {
      const cars = order.map((i) => traffic.cars[i]);
      // Name, lane, the one after it, metres along, and the signal due.
      const short = (l, back) => l.stops[0].s - back;
      const routes = [
        ["left turn", lanes.onB, lanes.south, short(lanes.onB, 14), -1],
        [
          "right turn",
          lanes.throughB,
          lanes.ringB,
          short(lanes.throughB, 20),
          1,
        ],
        ["straight on", lanes.north, lanes.northS, end(lanes.north) - 20, 0],
      ];
      // The others wait across the lake, or their lamps might be the nearer.
      for (const car of flow.cars)
        Object.assign(car, { lane: lanes.ringF, s: end(lanes.ringF) / 2 });
      routes.forEach(([name, lane, plan, s, side], i) => {
        Object.assign(cars[i].car, { lane, plan, s });
        if (side) check(bend(lane) === side, `${name}: not that way`);
      });
      // No time passes; it only brings the cars to their places.
      advance(1e-6, []);
      v.reset(node + 20 + round * 12);
      await nextPass();
      const blinks = routes.map(() => ({ left: 0, right: 0, dark: 0 }));
      const done = () =>
        blinks[0].left && blinks[1].right && blinks[0].dark && blinks[1].dark;
      const limit = performance.now() + 20000;
      for (let k = 0; k < 8 || (!done() && performance.now() < limit); k++) {
        await nextPass();
        check(lamps.active.value > 1, `${lamps.active.value} lamps at night`);
        const facing = new T.Vector3(0, 0, -1).applyQuaternion(
          v.car.quaternion,
        );
        follows(own, v.car.position, facing, "own car");
        cars.forEach((c, i) => {
          follows(c.beam, c.car.pos, c.car.forward, routes[i][0]);
          let any = false;
          for (const m of [c.indicatorLeft, c.indicatorRight])
            if (m.emissive.r > 0) {
              any = true;
              blinks[i][worn(c, m) < 0 ? "left" : "right"]++;
            }
          if (!any) blinks[i].dark++;
        });
      }
      seen.night.push(lamps.active.value);
      seen.blinks.push(blinks);
      const [left, right, none] = blinks;
      check(left.left && left.dark && !left.right, "left turn: wrong signal");
      check(right.right && right.dark && !right.left, "right turn: wrong one");
      check(!none.left && !none.right, "straight on: a signal shows");
    }
  } finally {
    flow.advance = advance;
    flow.cars.forEach((car, i) => Object.assign(car, kept[i]));
    v.reset(home);
    setTime(hour);
  }
  return { ...seen, wrong: [...new Set(wrong)].slice(0, 12) };
}

// Run in the page: road sign faces send headlamp light back to the driver.
// The faces are copied high above the map, 20 m ahead of the player's lamp.
// Everything is linear light with the light of the sky taken away, but for
// `plain`, the face by the sky's light alone.
export async function signsInBeam() {
  const { T, scene, lamps, renderer } = window.__check;
  const origin = new T.Vector3(0, 1500, 0);
  const lamp = [...lamps.lamps].find((l) => l.group === "own");
  const kept = {
    on: lamp.on,
    group: lamp.group,
    position: lamp.position.clone(),
    forward: lamp.forward.clone(),
    right: lamp.right.clone(),
  };
  const budgets = { ...lamps.budgets };
  // After dark, once the game's loop has seen the clock.
  const clock = document.querySelector("#time"),
    hour = clock.value;
  const setTime = async (minutes) => {
    clock.value = minutes;
    clock.dispatchEvent(new Event("input"));
    for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
  };
  await setTime(1290);
  lamps.budgets.fixed = 0;

  const faces = new Map();
  let arrow;
  scene.updateMatrixWorld();
  scene.traverse((o) => {
    const m = o.material;
    if (m?.userData?.retro) faces.set(m, o);
    // The yellow left arrow under the bridge's name at the north junction.
    const p = o.isMesh && o.getWorldPosition(new T.Vector3());
    if (
      p &&
      o.geometry.parameters?.width === 0.8 &&
      m.map &&
      Math.hypot(p.x - 1648.2, p.z - 518.5) < 0.5 &&
      (!arrow || p.y < arrow.y)
    )
      arrow = { y: p.y, material: m };
  });

  const fog = scene.fog;
  scene.fog = null;
  const N = 48;
  const target = new T.RenderTarget(N, N, { type: T.FloatType });
  const camera = new T.PerspectiveCamera(2, 1, 0.1, 100);
  const board = new T.Mesh(new T.PlaneGeometry(0.8, 0.8));
  scene.add(board);
  /** The face by sky light, and what the lamp adds: middle of the picture. */
  async function look(
    material,
    { ahead = 20, up = 2.5, eye = [0.4, 0.5, 1.5], beam = -1, turn = 0 } = {},
  ) {
    board.material = material;
    board.position.set(0, 1500 + up, -ahead);
    board.rotation.y = turn;
    camera.position.set(eye[0], 1500 + eye[1], eye[2]);
    camera.fov =
      (2 * Math.atan(0.3 / camera.position.distanceTo(board.position)) * 180) /
      Math.PI;
    camera.updateProjectionMatrix();
    camera.lookAt(board.position);
    const shots = [];
    for (const on of [true, false]) {
      // The game's loop puts the lamp back on the car between two looks.
      lamp.position.copy(origin);
      lamp.right.set(1, 0, 0);
      lamp.forward.set(0, 0, beam);
      lamp.on = on;
      lamps.update(origin);
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      shots.push(renderer.readRenderTargetPixelsAsync(target, 0, 0, N, N));
    }
    const [lit, dark] = await Promise.all(shots);
    const added = [0, 0, 0],
      most = [0, 0, 0],
      plain = [0, 0, 0];
    let count = 0;
    // Away from the rim, where the plane does not fill the picture.
    for (let y = 8; y < N - 8; y++)
      for (let x = 8; x < N - 8; x++, count++)
        for (let k = 0; k < 3; k++) {
          const i = (y * N + x) * 4 + k;
          added[k] += lit[i] - dark[i];
          plain[k] += dark[i];
          most[k] = Math.max(most[k], lit[i] - dark[i]);
        }
    const round = (a) => a.map((v) => +(v / count).toFixed(3));
    return {
      added: round(added),
      plain: round(plain),
      most: most.map((v) => +v.toFixed(3)),
    };
  }

  const card = new T.MeshLambertMaterial({ color: 0xffffff });
  const out = { faces: faces.size };
  const face = arrow.material;
  // Above the cut-off, where only the lens's stray light reaches.
  out.high = await look(face);
  out.card = await look(card);
  out.near = await look(face, { ahead: 8, up: -0.2 });
  out.far = await look(face, { ahead: 60, up: 2.5 });
  out.away = await look(face, { beam: 1 });
  // Eyes well off the lamp's line: little comes back that way.
  out.aside = await look(face, { eye: [14, 0.5, -8] });
  // The same from a lamp of the traffic.
  lamp.group = "traffic";
  out.traffic = await look(face);
  lamp.group = kept.group;
  out.all = [];
  for (const [material] of faces) {
    const name = `${material.map?.image?.width}x${material.map?.image?.height}`;
    const front = await look(material);
    const back =
      material.side === T.DoubleSide
        ? await look(material, { turn: Math.PI })
        : null;
    const close = await look(material, { ahead: 8, up: -0.2 });
    out.all.push({
      name,
      most: Math.max(...front.most),
      close: Math.max(...close.most),
      back: back && Math.max(...back.most),
    });
  }

  Object.assign(lamp, kept);
  Object.assign(lamps.budgets, budgets);
  scene.remove(board);
  scene.fog = fog;
  target.dispose();
  await setTime(hour);
  return out;
}
