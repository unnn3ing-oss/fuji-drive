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
    new T.PlaneGeometry(12, 6),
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
  const target = new T.RenderTarget(W, H, { type: T.FloatType });
  const shots = [];
  for (const on of [true, false]) {
    lamp.on = on;
    lamps.update(origin);
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    shots.push(renderer.readRenderTargetPixelsAsync(target, 0, 0, W, H));
  }
  Object.assign(lamp, kept);
  Object.assign(lamps.budgets, budgets);
  scene.remove(wall, inside, car);
  scene.fog = fog;
  const [lit, plain] = await Promise.all(shots);
  target.dispose();

  // Metres from the lamp's axis to a pixel; rows run upwards from the bottom.
  const at = (px, x, y) =>
    px[(Math.floor((y + 2) * 20) * W + Math.floor((x + 6) * 20)) * 4 + 1];
  const added = (x, y) => at(lit, x, y) - at(plain, x, y);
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
