import {
  atRampWall,
  buildRamp,
  withRamp,
  rampFloor,
  locateRamp,
} from "./rampway";
import { northSurface } from "./northsurface";
import { corridor, oisaka } from "./oisaka";
import { drawOisaka } from "./oisakadraw";
import { drape, interchange } from "./interchange";
import { addedGeometry, paintHeight } from "./addedpaint";
import { bridgeRoad } from "./bridge";
import { junctions, junctionAreas } from "./junction";
import { paintData, ringCovered, ringSpans, roadPaintData } from "./northpaint";
import { orangeCover } from "./paintdraw";
import {
  makePath,
  deckAt,
  flat,
  clearOfRoads,
  onOtherRoad,
  inPolygon,
  offLine,
  roadway,
  roadEdge,
  roadPoint,
  laneDividerAt,
  widening,
} from "./network";
import { ringPaint } from "./ringpaint";
import { beginPaint, endPaint } from "./paintrecord";
import { paintEdits } from "./paintedits";
import { editedPaint } from "./editedpaint";
import {
  groundModel,
  roadColliders,
  roadNetwork,
  type Profile,
} from "./elevation";
import type { Align } from "./ringalign";
import {
  poleFrame,
  cableSpan,
  roadPavement,
  asphaltMaterial,
} from "./roadside";
import { lakeside, grassTexture, windows } from "./coast";
import { markings } from "./markings";
import { scenery } from "./scenery";
import { southJunction, southCovered } from "./south";
import { hillFoot, northJunction } from "./north";
import { glyphs, route137, route137Layout } from "./route137";
import { distant } from "./furniture";
import { NO_PASSING, NORTH, LAKESIDE, span } from "./rules";
import { pavers } from "./bridgework";
import {
  edgeLineAt,
  inSurvey,
  lengthOf,
  placeAt,
  sideNodes,
  type Stretch,
} from "./survey";
import {
  sidewalkGeometry,
  surveyLetters,
  surveyPaint,
  walkAreas,
} from "./sidewalks";
import * as T from "three/webgpu";
import { terrain, farHeight } from "./terrain";
export const vec = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
export function box(parent, w, h, d, x, y, z, color) {
  const m = new T.Mesh(
    new T.BoxGeometry(w, h, d),
    new T.MeshLambertMaterial({ color }),
  );
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}
export function build(
  scene,
  map,
  dem,
  profile: Profile,
  ground: ArrayBuffer,
  stretches: Stretch[],
  align: Align,
  roadside?: ArrayBuffer,
  /** Keeps what was painted, for the checks. */
  taking = false,
) {
  // The lines edits take the place of are left out as they are come to.
  beginPaint(
    Object.entries(paintEdits().edits).map(([id, e]) => [id, e.fp]),
    taking,
  );
  scene.add(terrain(new Uint16Array(dem)));
  const lake = new T.Shape(map.lake.map(([x, z]) => new T.Vector2(x, -z)));
  const water = new T.Mesh(
    new T.ShapeGeometry(lake).rotateX(-Math.PI / 2),
    new T.MeshPhongMaterial({ color: 0x448ba0, shininess: 65 }),
  );
  water.position.y = -0.36;
  scene.add(water);
  const grass = grassTexture();
  grass.repeat.setScalar(1 / 14.47);
  // The plain far from the roads, cut out over the lake: two layers 14 cm
  // apart cannot be told apart by the depth buffer in the distance.
  const plain = new T.Shape(
    [
      [-5500, -3850],
      [5500, -3850],
      [5500, 3850],
      [-5500, 3850],
    ].map(([x, z]) => new T.Vector2(x, -z)),
  );
  plain.holes.push(new T.Path(lake.getPoints()));
  const land = new T.Mesh(
    new T.ShapeGeometry(plain).rotateX(-Math.PI / 2),
    new T.MeshBasicMaterial({ map: grass }),
  );
  land.position.y = -0.5;
  land.userData.far = true;
  scene.add(land);
  const { curve, ring, links, centers } = roadNetwork(
    map,
    profile,
    stretches,
    align,
  );
  const { pts, side } = ring,
    n = pts.length,
    at = (i) => pts[(i + n) % n];
  const asphalt = asphaltMaterial();
  scene.add(new T.Mesh(roadPavement(ring), asphalt));
  const heights = new Uint16Array(ground);
  // The survey alone, for the bridge before all the roads are known.
  const survey = groundModel(
    profile.grid,
    heights,
    [],
    undefined,
    [],
    map.lake,
  );
  const bridge = bridgeRoad(scene, map.bridge, asphalt, {
    heights: profile.paths.bridge,
    // The land beside the deck, or the ring where it passes lower.
    floor: (x, z) =>
      pts.reduce(
        (low, q) =>
          Math.hypot(q.x - x, q.z - z) < 14 ? Math.min(low, q.y - 0.08) : low,
        survey.natural(x, z),
      ),
    abutments: map.abutments,
    inLake,
    others: [ring, ...links],
    junctions: centers,
  });
  const paths = [ring, bridge.path, ...links];
  const meadow = new T.MeshBasicMaterial({ map: grassTexture() });
  // Route 137 beyond the north junction: its paving first, for what follows.
  const r137 = route137Layout(ring, centers[0]);
  const slabs = junctions(scene, asphalt, meadow, paths, centers);
  const museum = interchange();
  const areas = [
    ...junctionAreas(centers[1]),
    r137.outline,
    ...museum.areas,
    corridor(),
  ];
  const model = groundModel(
    profile.grid,
    heights,
    paths,
    bridge.path,
    centers,
    map.lake,
    LAKESIDE,
    roadside && new Int16Array(roadside),
  );
  // The road below the south end of the bridge, on the ground.
  const curving = new T.CatmullRomCurve3(
    LAKESIDE.map(([x, z]) => vec(x, 0, z)),
  );
  const under = makePath(
    "lakeside",
    curving.getSpacedPoints(Math.ceil(curving.getLength() / 2)),
  );
  // Above the highest ground across its width.
  under.pts.forEach((p, i) => {
    p.y =
      0.12 +
      Math.max(
        ...[-2.5, 0, 2.5].map((w) => {
          const q = p.clone().addScaledVector(under.side[i], w);
          return model.height(q.x, q.z);
        }),
      );
  });
  scene.add(new T.Mesh(roadPavement(under), asphalt));
  // Nothing stands on a carriageway or a junction surface.
  const paved = roadway([...paths, under], areas);
  // The ring as it was before its alignment was measured. Trees still stand
  // and draw their chance by it, and go only where the road has moved onto
  // them.
  const was = makePath("ring", ring.unaligned!, true);
  const wasPaved = roadway([was, ...paths.slice(1), under], areas);
  const junction = (p) => centers.some((c, i) => flat(c, p) < [14, 12, 8][i]);
  const nearBridge = (p) =>
    [bridge.path, ...links].some((path) =>
      path.pts.some((v) => flat(v, p) < 7),
    );
  function strip(a, b, y, color, keep = (_i) => true) {
    const uv = [],
      pos = [],
      idx = [];
    for (let i = 0; i < n; i++) {
      for (const w of [a, b]) {
        // Out with the paving where it was measured wider.
        const out = Math.sign(w) * widening(ring, i, w);
        const p = roadPoint(ring, i, w + out);
        uv.push((w + 3.7) / 7.4, i / 3);
        pos.push(p.x, p.y + y, p.z);
      }
      let j = i * 2,
        k = (j + 2) % (2 * n);
      if (keep(i)) idx.push(j, k, j + 1, k, k + 1, j + 1);
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
    scene.add(
      new T.Mesh(
        g,
        new T.MeshBasicMaterial({
          color,
          side: T.DoubleSide,
        }),
      ),
    );
  }
  // Gravel shoulders, except through the north junction, whose sides are traced.
  const spans = ringSpans(ring);
  strip(
    -5.5,
    5.5,
    -0.04,
    0x99978c,
    (i) => !ringCovered(spans, 0, i) && !inSurvey(ring, i),
  );
  // Where the road was surveyed: its walks, kerbs, side roads and own paint.
  const walks = sidewalkGeometry(ring);
  // Where the survey's sides reach onto the interchange they lie just under
  // its paving, which was scanned there.
  for (const g of Object.values(walks)) drape(g, -0.015);
  drape(walks.asphalt, -0.02);
  // Tints matched by eye to the scan's own colours.
  const tinted = (r: number, g: number, b: number) =>
    new T.MeshLambertMaterial({
      map: pavers(),
      color: new T.Color().setRGB(r, g, b),
    });
  const concrete = new T.MeshLambertMaterial({
    color: 0xaeaba2,
    side: T.DoubleSide,
  });
  for (const [geometry, material] of [
    [walks.gutter, concrete],
    [walks.kerb, concrete],
    [walks.pavers, tinted(1.25, 1.55, 1.5)],
    [walks.grey, tinted(0.55, 0.83, 1.1)],
    [walks.asphalt, asphalt],
    [walks.bed, new T.MeshBasicMaterial({ map: grass })],
    ...Object.values(surveyPaint(ring)).map(
      (g) =>
        [drape(g), new T.MeshBasicMaterial({ vertexColors: true })] as const,
    ),
    [museum.paving, asphalt],
    [museum.verge, new T.MeshBasicMaterial({ map: grass, side: T.DoubleSide })],
    [museum.walk, tinted(0.55, 0.83, 1.1)],
    [museum.faces, concrete],
    [museum.paint, new T.MeshBasicMaterial({ vertexColors: true })],
  ] as const) {
    if (geometry === walks.pavers || geometry === walks.grey)
      material.userData.footway = true;
    scene.add(new T.Mesh(geometry, material));
  }
  scene.add(roadLetters(surveyLetters(ring)));
  const besideWalk = roadway([], walkAreas(ring));
  const paint = markings(scene, ring, closest);
  scene.add(
    new T.Mesh(
      ringPaint({
        ring,
        paths,
        centers,
        areas,
        r137,
        crossings: paint.crossings,
        closest,
      }),
      new T.MeshBasicMaterial({ vertexColors: true }),
    ),
  );
  const start = closest(vec(-384, 0, -321)),
    end = closest(vec(500, 0, -293)); // the west mouth of the tunnel
  const coast = lakeside(
    scene,
    pts,
    side,
    start,
    end,
    ring.slopes,
    ring.beat,
    (i, w) => widening(ring, i, w),
  );
  const gate = scenery(scene, paths, closest, inLake, model, profile.grid);
  const far = farHeight(new Uint16Array(dem));
  /** The ground as drawn: near the roads, the plain or the hills beyond. */
  const top = (x: number, z: number) =>
    Math.max(gate.drawn(x, z) ?? -0.5, far(x, z));
  /** The state of chance in v0.5.6 where the ring's trees pass the museum. */
  const REJOIN_SEED = 1534637430;
  /** And that just past the measured alignment (v0.5.17), likewise. */
  const ALIGN_SEED = 1160391227;
  const pastAligned =
    ring.aligned!.reduce((last, a, i) => (a ? i : last), -1) + 1;
  /** Ring points whose roadside tree is judged to be under a hill, or not,
   * otherwise than before the alignment: the hills are built from the road's
   * line. As the ring was (v0.5.17). */
  const REHILLED = new Set([
    2584, 2588, 2732, 2792, 2800, 2832, 2948, 3564, 3576, 3596,
  ]);
  let seed = 72;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const chunks = new Map<string, any>(),
    matrix = new T.Matrix4();
  function add(k, x, y, z, w, h, d) {
    const key = Math.floor(x / 512) + "," + Math.floor(z / 512);
    if (!chunks.has(key))
      chunks.set(key, {
        x: Math.floor(x / 512) * 512 + 256,
        z: Math.floor(z / 512) * 512 + 256,
        lists: [[], [], [], [], [], [], []],
      });
    const transform = matrix.makeScale(w, h, d).setPosition(x, y, z).clone();
    chunks.get(key).lists[k].push(transform);
  }
  function tree(x, z) {
    const walk = [...NORTH.walk.outer, ...[...NORTH.walk.inner].reverse()];
    if ([...NORTH.islands, NORTH.gravel, walk].some((o) => inPolygon(x, z, o)))
      return;
    const s = 4 + random() * 7;
    if (r137.keepClear(x, z, s * 0.4)) return;
    if (model.height(x, z) < -0.3) return; // under water
    if (wasPaved(x, z, s * 0.36 + 0.3)) return; // the crown clears the road
    if (
      paved(x, z, s * 0.36 + 0.3) ||
      Math.abs(locateRamp(x, z)?.w ?? Infinity) < 8 ||
      besideWalk(x, z, 0.8) ||
      inPolygon(x, z, NORTH.apron)
    ) {
      random(); // the trees after this one stay as they are
      return;
    }
    const y = top(x, z);
    add(0, x, y + 1, z, 0.3, 4, 0.3);
    if (random() < 0.48) {
      add(6, x, y + s * 0.59, z, s * 0.33, s * 0.42, s * 0.36);
    } else {
      add(1, x, y + s * 0.48, z, s * 0.32, s * 0.66, s * 0.32);
      add(1, x, y + s * 0.77, z, s * 0.23, s * 0.55, s * 0.23);
    }
  }
  // Tall pines crowd both sides of the road off the south abutment, after a
  // street photo and the GSI aerial; each tree is placed by chance.
  const south = bridge.path.pts.findIndex(
    (p) => flat(p, vec(map.abutments[1][0], 0, map.abutments[1][1])) < 2,
  );
  const clearing = [ring, bridge.path, ...links, under];
  for (let i = south - 4; i < bridge.path.pts.length - 6; i++)
    for (const s of [-1, 1])
      for (let k = 0; k < 3; k++) {
        const p = bridge.path.pts[i]
          .clone()
          .addScaledVector(bridge.path.side[i], s * (10 + random() * 22));
        p.x += random() * 3 - 1.5;
        p.z += random() * 3 - 1.5;
        const tall = 11 + random() * 8,
          y = top(p.x, p.z);
        if (
          y < 0.5 ||
          inLake(p.x, p.z) ||
          clearing.some((path) => offLine(p, path) < 7.5) ||
          paved(p.x, p.z, tall * 0.24 + 0.3) ||
          areas.some((o) => inPolygon(p.x, p.z, o)) ||
          map.homes.some(([x, z]) => Math.hypot(x - p.x, z - p.z) < 8)
        )
          continue;
        add(0, p.x, y + 2, p.z, 0.45, 5, 0.45);
        add(1, p.x, y + tall * 0.5, p.z, tall * 0.24, tall * 0.7, tall * 0.24);
        add(1, p.x, y + tall * 0.82, p.z, tall * 0.16, tall * 0.5, tall * 0.16);
      }
  // Woods on the hill behind the wall at the north end of the bridge.
  const foot = hillFoot(paths);
  for (const f of foot)
    for (let k = 0; k < 8; k++) {
      const s = 3.5 + random() * 4.5;
      const far = 2 + s * 0.6 + random() * 36;
      const x = f.x + f.out.x * far + random() * 4 - 2,
        z = f.z + f.out.z * far + random() * 4 - 2;
      if (inLake(x, z) || paved(x, z, s * 0.5 + 1)) continue;
      if (r137.keepClear(x, z, s * 0.5)) continue;
      const y = top(x, z);
      if (random() < 0.7)
        add(6, x, y + s * 0.45, z, s * 0.55, s * 0.62, s * 0.55);
      else add(1, x, y + s * 0.8, z, s * 0.36, s * 1.6, s * 0.36);
    }
  // However many trees that made, those placed after them stay where they are.
  seed = 1548028200;
  const wire = [],
    utility = [];
  // Where walks were surveyed a pole stands behind them, and moves along to
  // keep out of the drives. Where the real ones stand was not traced.
  function polePlace(i: number) {
    if (!inSurvey(ring, i))
      return poleFrame(
        pts[i].clone().addScaledVector(side[i], widening(ring, i, 1)),
        side[i],
      );
    for (const step of [0, 1, -1, 2, -2, 3, -3, 4, -4]) {
      const k = i + step;
      if (!inSurvey(ring, k)) continue;
      const { stretch, s } = ring.survey.rows[k];
      const outer = sideNodes(ring, placeAt(ring, stretch, s), "left").outer[0];
      const frame = poleFrame(
        pts[k].clone().addScaledVector(side[k], outer - 5 + 0.5),
        side[k],
      );
      if (!besideWalk(frame.center.x, frame.center.z, 0.3)) return frame;
    }
  }
  // Poles that would stand on a crossing road are left out.
  const frames = pts.flatMap((point, i) => {
    if (ring.beat[i] % 12) return [];
    const frame = polePlace(i);
    if (!frame) return [];
    // The junction pads are wider than the roads that meet on them.
    const blocked =
      paved(frame.center.x, frame.center.z, 0.6) ||
      r137.keepClear(frame.center.x, frame.center.z) ||
      centers.some((c) => flat(c, frame.center) < 17) ||
      [...areas, ...NORTH.islands, NORTH.gravel].some((o) =>
        inPolygon(frame.center.x, frame.center.z, o),
      ) ||
      (centers.some((c) => flat(c, point) < 60) &&
        !clearOfRoads(frame.center, [bridge.path, ...links]));
    return blocked ||
      gate.covered(point.x, point.z) ||
      southCovered(frame.center.x, frame.center.z)
      ? []
      : [frame];
  });
  frames.forEach(({ center, arm, anchors }, i) => {
    const { x, z } = center;
    utility.push(
      new T.Matrix4().makeScale(0.22, 9, 0.22).setPosition(x, center.y - 4, z),
      arm,
    );
    anchors.forEach((p, j) => {
      utility.push(
        new T.Matrix4()
          .makeScale(0.095, 0.19, 0.095)
          .setPosition(p.x, p.y - 0.09, p.z),
      );
      const next = frames[(i + 1) % frames.length];
      // No cable bridges a gap left by missing poles, such as the tunnel.
      if (next.center.distanceTo(center) > 50) return;
      const span = cableSpan(p, next.anchors[j]);
      for (let k = 1; k < span.length; k++)
        wire.push(...span[k - 1].toArray(), ...span[k].toArray());
    });
  });
  const poles = new T.InstancedMesh(
    new T.BoxGeometry(),
    new T.MeshLambertMaterial({ color: 0x584c3d }),
    utility.length,
  );
  utility.forEach((m, i) => poles.setMatrixAt(i, m));
  scene.add(poles);
  const lines = new T.BufferGeometry();
  lines.setAttribute("position", new T.Float32BufferAttribute(wire, 3));
  scene.add(
    new T.LineSegments(lines, new T.LineBasicMaterial({ color: 0x262933 })),
  );
  const roadCells = new Set<string>();
  // What stands every so many points is counted on the old line's numbers.
  const beat = ring.beat;
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    if (i === pastAligned) seed = ALIGN_SEED;
    // Past the replaced bend the trees draw from the same place as before.
    if (i === ring.rejoin) seed = REJOIN_SEED;
    for (let a = -2; a <= 2; a++)
      for (let b = -2; b <= 2; b++)
        roadCells.add(
          [Math.floor(p.x / 6) + a, Math.floor(p.z / 6) + b].join(),
        );
    if (junction(p)) continue;
    if (beat[i] % 4 === 0) {
      const t = was.pts[i]
        .clone()
        .addScaledVector(was.side[i], 9 + random() * 18);
      const under = gate.covered(t.x, t.z) !== REHILLED.has(i);
      if (!nearBridge(t) && !under && !southCovered(t.x, t.z)) tree(t.x, t.z);
    }
    if (beat[i] % 2 === 0) {
      const r = p.clone().addScaledVector(side[i], -4 - widening(ring, i, -1));
      if (
        !nearBridge(r) &&
        !inSurvey(ring, i) &&
        !paved(r.x, r.z, 0.1) &&
        !r137.keepClear(r.x, r.z)
      )
        add(4, r.x, r.y + 0.28, r.z, 0.14, 0.8, 0.14);
    }
  }
  const beside = (cells: Set<string>, points: T.Vector3[]) => {
    for (const p of points)
      for (let x = -2; x <= 2; x++)
        for (let z = -2; z <= 2; z++)
          cells.add([Math.floor(p.x / 6) + x, Math.floor(p.z / 6) + z].join());
    return cells;
  };
  const others = [bridge.path, ...links].flatMap((path) => path.pts);
  // Each thing that stands takes the next of one run of chance: whether it
  // does is judged by the road before its alignment was measured, so that
  // none elsewhere changes. What the measured road has moved onto goes.
  const oldCells = beside(beside(new Set(), ring.unaligned!), others);
  beside(roadCells, others);
  const cell = (x, z) => [Math.floor(x / 6), Math.floor(z / 6)].join();
  const safe = (x, z) => !roadCells.has(cell(x, z));
  const wasSafe = (x, z) => !oldCells.has(cell(x, z));
  // The bend by the museum of art moved the road off one house's plot and onto
  // another's: the one still draws, the other does not, and all the houses
  // after them keep their heights.
  const at1 = ([x, z], [a, b]) => Math.hypot(x - a, z - b) < 1;
  // On the measured alignment these are judged otherwise than before it: the
  // first still stands, the next drew their heights without standing, and the
  // others did not stand at all.
  const kept = [[-500, -453]],
    stood = [
      [1286, -529],
      [1218, -579],
    ],
    absent = [
      [667, -312],
      [660, -261],
      [-602, -332],
      [-741, -277],
      [-730, -299],
    ];
  const listed = (list: number[][], x, z) =>
    list.some((p) => at1([x, z], p as [number, number]));
  for (let [x, z] of map.homes)
    if (at1([x, z], [1942, -105])) random();
    else if (listed(stood, x, z)) random();
    else if (
      !listed(absent, x, z) &&
      wasSafe(x, z) &&
      // The mapped house at the south junction stands on level land above the
      // ring, which falls away beside it: no hillside.
      (listed(kept, x, z) ||
        !gate.covered(x, z) ||
        flat(vec(x, 0, z), centers[1]) < 60) &&
      !southCovered(x, z) &&
      Math.abs(z) < 2600 &&
      !(x > -490 && x < -320 && z > -400 && z < -210)
    ) {
      let h = at1([x, z], [1879, 292]) ? 5 : 3 + Math.floor(random() * 3) * 2;
      if (!safe(x, z)) continue;
      const spots = [-4.5, 0, 4.5].flatMap((a) =>
        [-3.5, 0, 3.5].map((b): [number, number] => [x + a, z + b]),
      );
      // The corners are enough to find water.
      const corner = (k: number) => model.height(...spots[k]) < -0.3;
      if ([0, 2, 6, 8].some(corner)) continue;
      // On the drawn ground: from the lowest corner, so no side floats, to a
      // floor level with the highest, so none is buried. Too steep, no house.
      const heights = spots.map(([a, b]) => top(a, b)),
        low = Math.min(...heights),
        high = Math.max(...heights);
      if (high - low > 3 || spots.some(([a, b]) => paved(a, b, 0.5))) continue;
      if (spots.some(([a, b]) => besideWalk(a, b, 0.3))) continue;
      const wall = h + high - low;
      add(2, x, low - 0.5 + wall / 2, z, 9, wall, 7);
      add(3, x, high + h - 0.25, z, 10, 2.1, 8);
      add(5, x, high + h * 0.5, z, 9.1, 1, 7.1);
    }
  for (let i = 0; i < 10000; i++) {
    let x = random() * 9000 - 4500,
      z = random() * 6300 - 3000;
    if (wasSafe(x, z) && (z < -750 || z > 2300 || x < -3200 || x > 2350))
      tree(x, z);
  }
  // Flower rows at Oishi Park, staggered to leave a walking path.
  const petals = new T.InstancedMesh(
    new T.IcosahedronGeometry(1, 0),
    new T.MeshLambertMaterial({ color: 0xffffff }),
    4000,
  );
  let flowers = 0;
  for (let row = 0; row < 36; row++)
    for (let i = 0; i < 108; i++) {
      const x = -467 + row * 3 + random() * 0.9,
        z = -366 + i + random() * 0.5;
      if (inLake(x, z) || !wasSafe(x, z) || Math.abs(x + 424) < 2) continue;
      const tall = 0.65 + random() * 0.35,
        colour = new T.Color().setHSL(
          0.705 + random() * 0.05,
          0.45,
          0.44 + random() * 0.24,
        );
      if (!safe(x, z)) continue;
      petals.setMatrixAt(
        flowers,
        matrix
          .makeScale(0.91, tall, 0.93)
          .setPosition(x, model.height(x, z) - 0.15, z),
      );
      petals.setColorAt(flowers++, colour);
    }
  petals.count = flowers;
  scene.add(petals);
  const geo: T.BufferGeometry[] = [
    new T.BoxGeometry(),
    new T.ConeGeometry(1, 1, 7),
    ...Array.from({ length: 4 }, () => new T.BoxGeometry()),
  ];
  const ridge = geo[3].attributes.position;
  for (let i = 0; i < ridge.count; i++) if (ridge.getY(i) > 0) ridge.setZ(i, 0);
  geo[3].computeVertexNormals();
  geo.push(new T.IcosahedronGeometry(1, 0));
  const mat = [
    0x594d42, 0x295d41, 0xe4d9c4, 0x4e5863, 0xf9faf5, 0xffffff, 0x527e38,
  ].map((color) => new T.MeshLambertMaterial({ color }));
  mat[5].map = windows();
  function update(p, range) {
    coast.group.visible = p.x > -1600 && p.x < 1900 && p.z < 900;
    petals.visible = p.distanceToSquared(pts[start]) < 700 * 700;
    let count = 0;
    for (const c of chunks.values()) {
      const distance = Math.hypot(c.x - p.x, c.z - p.z);
      if (distance > range + 512 && c.group) {
        scene.remove(c.group);
        c.group.children.forEach((m) => m.dispose());
        c.group = null;
      }
      if (distance > range) continue;
      count++;
      if (!c.group) {
        c.group = new T.Group();
        scene.add(c.group);
        c.lists.forEach((list, i) => {
          if (!list.length) return;
          const mesh = new T.InstancedMesh(geo[i], mat[i], list.length);
          list.forEach((m, j) => mesh.setMatrixAt(j, m));
          c.group.add(mesh);
        });
      }
    }
    return count;
  }
  function closest(p) {
    let best = Infinity,
      id = 0;
    pts.forEach((v, i) => {
      const d = v.distanceToSquared(p);
      if (d < best) {
        best = d;
        id = i;
      }
    });
    return id;
  }
  function inLake(x, z) {
    let inside = false;
    for (let i = 1; i < map.lake.length; i++) {
      const [a, b] = map.lake[i - 1],
        [c, d] = map.lake[i];
      if (b > z !== d > z && x < ((c - a) * (z - b)) / (d - b) + a)
        inside = !inside;
    }
    return inside;
  }
  const hill = oisaka((p) => model.height(p.x, p.z));
  const rampway = buildRamp(asphalt);
  scene.add(rampway.group);
  const tunnelPaint = drawOisaka(
    scene,
    hill,
    new T.MeshBasicMaterial({
      map: grass,
      vertexColors: true,
      side: T.DoubleSide,
    }),
    asphalt,
  );
  const north = northJunction(scene, (p) => model.surface(p), paths);
  const lakeRoad = route137(
    scene,
    (p) => model.surface(p),
    paved,
    r137,
    asphalt,
    ring,
  );
  slabs.push(...lakeRoad.slabs);
  const corner = southJunction(
    scene,
    centers[1],
    (p) => model.surface(p),
    paved,
  );
  // What was drawn anew with the marking editor, over everything built.
  const mark = (mesh: T.Mesh) => ((mesh.userData.added = true), mesh);
  const general = paintHeight(
    paths,
    under,
    (x, z) => model.height(x, z),
    centers[1],
    [r137.outline],
  );
  const drawn = addedGeometry(paintData(), general);
  for (const geometry of drawn.paint)
    if (geometry.getAttribute("position").count)
      scene.add(
        mark(
          new T.Mesh(geometry, new T.MeshBasicMaterial({ vertexColors: true })),
        ),
      );
  if (drawn.texts.length) {
    const chars = [...new Set(drawn.texts.map((t) => t.char))];
    const material = new T.MeshBasicMaterial({
      map: glyphs(chars),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    for (const { char, geometry } of drawn.texts) {
      const uv = geometry.getAttribute("uv");
      for (let i = 0; i < uv.count; i++)
        uv.setX(i, (chars.indexOf(char) + uv.getX(i)) / chars.length);
      scene.add(mark(new T.Mesh(geometry, material)));
    }
  }
  const surfaceAt = northSurface(scene, asphalt, model.surface);
  // Last, the curves painted in place of the lines the editor changed.
  const painted = endPaint();
  // Each line keeps the kind of material it was painted with.
  const usual = () => new T.MeshBasicMaterial({ vertexColors: true });
  const looks: Record<string, () => T.Material> = {
    lit: () => tunnelPaint.lit,
    ramp: () =>
      new T.MeshStandardMaterial({ vertexColors: true, side: T.DoubleSide }),
    lambert: () => new T.MeshLambertMaterial({ vertexColors: true }),
  };
  for (const geometry of editedPaint(painted, general)) {
    const mesh = new T.Mesh(
      geometry,
      (looks[geometry.userData.look] ?? usual)(),
    );
    mesh.name = "paint-edits";
    mesh.userData.line = geometry.userData.line;
    scene.add(mesh);
  }
  for (const { id, why } of painted.conflicts)
    console.warn(
      `標線修改未套用（${why === "changed" ? "原標線已改變" : "找不到原標線"}）：${id}`,
    );
  return {
    painted,
    barriers: [
      ...coast.barriers,
      ...gate.barriers,
      ...bridge.barriers,
      ...corner.barriers,
      ...north.barriers,
      ...lakeRoad.barriers,
      ...hill.barriers.list,
      ...rampway.walls,
    ],
    bridge,
    lamps: corner.lamps, // the south junction's
    paint,
    paths,
    junctions: centers,
    ground: (p) => rampFloor(p) ?? surfaceAt(p),
    walkable: (p) =>
      !atRampWall(p) &&
      (deckAt(p, bridge.path) !== undefined ||
        model.tunnel.top(p.x, p.z) !== undefined ||
        (!inLake(p.x, p.z) && flat(p, pts[closest(p)]) < 250)),
    // The bridge has its own collider, as narrow as its deck.
    slabs: slabs.filter((s) => !s.userData.unseen),
    islands: [...NORTH.islands, NORTH.gravel], // raised: signs stand on them
    surface: withRamp(
      roadColliders(
        [ring, ...links],
        centers,
        [
          ...slabs,
          walks.bed,
          museum.paving,
          museum.verge,
          museum.walk,
          hill.floor.concrete,
          hill.floor.asphalt,
          ...hill.floor.walks,
          ...hill.floor.verges,
        ],
        [bridge.path],
      ),
      rampway.floor,
    ),
    model,
    bridgeIndex(p) {
      let id = 0,
        best = Infinity;
      bridge.pts.forEach((v, i) => {
        const d = v.distanceToSquared(p);
        if (d < best) {
          id = i;
          best = d;
        }
      });
      return id;
    },
    inLake,
    pts,
    side,
    at,
    closest,
    update,
    furniture: distant([
      ...north.furniture,
      ...lakeRoad.furniture,
      ...corner.furniture,
    ]),
    water,
    curve,
  };
}

/** Painted characters laid on the surveyed road. */
function roadLetters(letters: ReturnType<typeof surveyLetters>) {
  const chars = [...new Set(letters.map((l) => l.char))];
  const position: number[] = [],
    uv: number[] = [];
  for (const { char, corners } of letters)
    for (const k of [0, 2, 1, 1, 2, 3]) {
      const { x, y, z } = corners[k];
      position.push(x, y + 0.03, z);
      uv.push((chars.indexOf(char) + (k % 2)) / chars.length, k < 2 ? 1 : 0);
    }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(position, 3));
  g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return new T.Mesh(
    g,
    new T.MeshBasicMaterial({
      map: glyphs(chars.length ? chars : [" "]),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    }),
  );
}
