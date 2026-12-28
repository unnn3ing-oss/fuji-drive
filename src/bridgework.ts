import { rise, roadRoll } from "./crossfall";
// Everything on and under the deck, modelled after street photos of the real
// bridge. Dimensions not visible in a source are estimates.
import * as T from "three/webgpu";
import { retro } from "./lamps";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { junctionAreas } from "./junction";
import { TRACED } from "./northdata";
import { paintData } from "./northpaint";
import { orangeCover } from "./paintdraw";
import { LINES, roadPaint } from "./roadpaint";
import * as R from "./paintrecord";
import {
  flat,
  girderDepth,
  railSegments,
  roadEdge,
  roadPoint,
  laneDividerAt,
  laneAtPoint,
  inPolygon,
  WATER_Y,
  type Path,
} from "./network";
import { numeral } from "./markings";

const forward = new T.Vector3(0, 0, 1),
  up = new T.Vector3(0, 1, 0);
// Keep the photographed kerb lip and rail setback relative to the pavement
// and deck boundaries provided by the road section.
const kerbAt = (path: Path, i: number, sign: number) =>
  roadEdge(path, i, sign) + sign * 0.05;
const railAt = (path: Path, i: number, sign: number) =>
  roadEdge(path, i, sign, true) - sign * 0.1;

function pixels(
  w: number,
  h: number,
  paint: (x: number, y: number) => number[],
) {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) data.set(paint(x, y), (y * w + x) * 4);
  const t = new T.DataTexture(data, w, h);
  t.wrapS = t.wrapT = T.RepeatWrapping;
  t.colorSpace = T.SRGBColorSpace;
  t.magFilter = T.LinearFilter;
  t.minFilter = T.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

// Interlocking tan pavers, one tile per 1.6 m.
export const pavers = () =>
  pixels(64, 64, (x, y) => {
    const row = Math.floor(y / 4),
      col = Math.floor((x + (row % 2) * 4) / 8);
    const gap = y % 4 === 0 || (x + (row % 2) * 4) % 8 === 0;
    const v = ((col * 37 + row * 91) % 17) - 8;
    return gap ? [128, 112, 100, 255] : [182 + v, 152 + v, 132 + v, 255];
  });

/** A ribbon between two lateral offsets; `low` and `high` give heights. */
function ribbon(
  path: Path,
  keep: (i: number) => boolean,
  a: [number | ((i: number) => number), (i: number) => number],
  b: [number | ((i: number) => number), (i: number) => number],
  metresPerTile = 1.6,
) {
  const position = [],
    uv = [],
    index = [];
  let along = 0;
  path.pts.forEach((p, i) => {
    if (i) along += flat(p, path.pts[i - 1]);
    for (const [across, y] of [a, b]) {
      const w = typeof across === "number" ? across : across(i);
      const q = p.clone().addScaledVector(path.side[i], w);
      position.push(q.x, y(i) + rise(path.slopes?.[i], w), q.z);
      uv.push(along / metresPerTile, w / metresPerTile);
    }
    if (i && keep(i - 1) && keep(i)) {
      const k = i * 2;
      index.push(k - 2, k, k - 1, k - 1, k, k + 1);
    }
  });
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(position, 3));
  g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

function lampGeometry() {
  const arm = new T.CatmullRomCurve3([
    new T.Vector3(0, 6.6, 0),
    new T.Vector3(0.15, 7.6, 0),
    new T.Vector3(0.75, 8.15, 0),
    new T.Vector3(1.7, 8.25, 0),
  ]);
  return mergeGeometries([
    new T.CylinderGeometry(0.08, 0.13, 6.6, 8).translate(0, 3.3, 0),
    new T.TubeGeometry(arm, 10, 0.06, 6),
    new T.BoxGeometry(0.62, 0.14, 0.3).translate(1.95, 8.22, 0),
  ]);
}

export function furnish(
  group: T.Group,
  path: Path,
  {
    s,
    at,
    others,
    junctions,
    inLake,
    floor,
  }: {
    floor: (x: number, z: number) => number; // land height under the deck
    s: number[];
    at: number[];
    others: Path[];
    junctions: T.Vector3[];
    inLake: (x: number, z: number) => boolean;
  },
) {
  const { pts, side } = path;
  const lambert = (color: number, extra = {}) =>
    new T.MeshLambertMaterial({ color, side: T.DoubleSide, ...extra });
  const piers = [1, 2, 3, 4].map((k) => at[0] + ((at[1] - at[0]) * k) / 5);
  const supports = [at[0], ...piers, at[1]];
  // Both bridge junctions are wide: their own outlines replace deck and walks,
  // which begin at the mouth. The north one reaches to the abutment.
  const mouth = TRACED.bridge.eased;
  const radii = [flat(junctions[0], pts[mouth]) - 0.01, 34, 16];
  const clear = (i: number) =>
    !junctions.some((j, k) => flat(j, pts[i]) < radii[k]);
  const wet = (i: number) => inLake(pts[i].x, pts[i].z);
  const land = pts.map((p, i) => (wet(i) ? 0 : floor(p.x, p.z)));
  const raised = (i: number) => clear(i) && pts[i].y - land[i] > 0.4;
  const top = (dy: number) => (i: number) => pts[i].y + dy;
  // The last span before the south abutment crosses a road.
  const open = (i: number) => s[i] > at[1] - 60 && s[i] <= at[1] + 1;
  const soffit = (i: number) => {
    const most = pts[i].y - land[i] + 0.3;
    // It has a shallow girder, not a wall down to the ground.
    const depth = wet(i) ? girderDepth(s[i], supports) : open(i) ? 1.3 : most;
    return pts[i].y - Math.min(depth, most);
  };
  const add = (geometry: T.BufferGeometry, material: T.Material) =>
    group.add(new T.Mesh(geometry, material));

  // Sidewalks, kerbs and the deck edge.
  const paving = lambert(0xffffff, { map: pavers() }),
    stone = lambert(0xb9b7ae),
    steel = lambert(0xdde5ee);
  paving.userData.footway = true;
  // Beside the south junction the kerbs and walks move out around its
  // widened surface. The bridge's +side is the south-east.
  const surface = junctionAreas(junctions[1])[1];
  const moved = [-1, 1].map((sign) =>
    pts.map((p, i) => {
      const kerb = Math.abs(kerbAt(path, i, sign));
      let w = kerb;
      if (flat(p, junctions[1]) < 90)
        while (
          w < 16 &&
          inPolygon(
            p.x + side[i].x * sign * w,
            p.z + side[i].z * sign * w,
            surface,
          )
        )
          w += 0.1;
      return w - kerb;
    }),
  );
  const out = (i: number, sign: number) => moved[sign < 0 ? 0 : 1][i];
  for (const sign of [-1, 1]) {
    const kerb = (i: number) => kerbAt(path, i, sign) + sign * out(i, sign);
    const deck = (i: number) =>
      roadEdge(path, i, sign, true) + sign * out(i, sign);
    const web = (i: number) => deck(i) - sign * 0.6;
    add(ribbon(path, clear, [kerb, top(0.16)], [deck, top(0.16)]), paving);
    add(ribbon(path, clear, [kerb, top(0)], [kerb, top(0.16)]), stone);
    add(ribbon(path, raised, [deck, top(0.16)], [deck, top(-0.45)]), stone);
    // Girder web, set back under the slab: abutment walls where on land.
    add(ribbon(path, raised, [web, top(-0.45)], [web, soffit]), steel);
    add(ribbon(path, raised, [deck, top(-0.45)], [web, top(-0.45)]), stone);
  }
  add(
    ribbon(
      path,
      (i) => raised(i) && (wet(i) || open(i)),
      [(i) => roadEdge(path, i, -1, true) + 0.6, soffit],
      [(i) => roadEdge(path, i, 1, true) - 0.6, soffit],
    ),
    steel,
  );

  const lists = {
    orange: [] as T.Matrix4[],
    rail: [] as T.Matrix4[],
    post: [] as T.Matrix4[],
    band: [] as T.Matrix4[],
    pier: [] as T.Matrix4[],
    web: [] as T.Matrix4[],
  };
  function beam(
    a: T.Vector3,
    b: T.Vector3,
    y: number,
    w: number,
    h: number,
    list: T.Matrix4[],
  ) {
    const dir = b.clone().sub(a),
      length = dir.length();
    const q = new T.Quaternion().setFromUnitVectors(forward, dir.normalize());
    const mid = a.clone().lerp(b, 0.5);
    mid.y += y;
    list.push(
      new T.Matrix4().compose(mid, q, new T.Vector3(w, h, length + 0.02)),
    );
    return { p: mid, q, length };
  }
  const block = (
    list: T.Matrix4[],
    p: T.Vector3,
    i: number,
    w: number,
    h: number,
    d: number,
  ) =>
    list.push(
      new T.Matrix4().compose(
        p,
        new T.Quaternion().setFromAxisAngle(
          up,
          Math.atan2(-side[i].z, side[i].x),
        ),
        new T.Vector3(w, h, d),
      ),
    );
  const offset = (i: number, w: number) => roadPoint(path, i, w);
  const barriers = [];

  // Dimensions and road surface come from the same shared marking engine as the
  // ring. The north junction has the lines as far as the abutment.
  const marking = roadPaint(() => 0, 0.025);
  const lineOpen = (i: number) =>
    clear(i) && clear(i + 1) && i >= mouth && flat(junctions[1], pts[i]) >= 72;
  // Share of the segment from i that lies at least 72 m from the south node.
  const southPart = (i: number) => {
    const far = flat(junctions[1], pts[i]),
      next = flat(junctions[1], pts[i + 1]);
    return next < 72 && far >= 72 ? (far - 72) / (far - next) : 1;
  };
  marking.tag("bridge/edge");
  for (const sign of [-1, 1])
    marking.pathLine(
      path,
      (i) => roadEdge(path, i, sign) - sign * 0.45,
      LINES.edge,
      lineOpen,
      southPart,
    );
  add(
    orangeCover(paintData())(marking.geometry()),
    new T.MeshBasicMaterial({ vertexColors: true }),
  );

  // The orange centre line, taken as one line for the editor.
  const centreGone: boolean[] = [];
  if (R.watching()) {
    let trail: R.Spot[] = [],
      mine: number[] = [],
      run = 0;
    const close = () => {
      if (mine.length) {
        const road = R.roadSurface(path);
        const taken = R.claim(
          "bridge/centre",
          trail,
          { width: 0.3, color: 0xe89a2c },
          road,
          false,
          { look: "lambert" },
        );
        for (const k of mine) centreGone[k] = taken;
      }
      [trail, mine, run] = [[], [], 0];
    };
    for (let i = 0; i < pts.length - 1; i++) {
      if (
        !clear(i) ||
        !clear(i + 1) ||
        i < mouth ||
        flat(junctions[1], pts[i]) < 72
      ) {
        close();
        continue;
      }
      const from = offset(i, laneDividerAt(path, i) ?? 0),
        to = from
          .clone()
          .lerp(offset(i + 1, laneDividerAt(path, i + 1) ?? 0), southPart(i)),
        span = Math.hypot(to.x - from.x, to.z - from.z);
      if (run + span > R.LONGEST) close();
      if (!mine.length) trail.push([from.x, from.y + 0.024, from.z]);
      trail.push([to.x, to.y + 0.024, to.z]);
      mine.push(i);
      run += span;
    }
    close();
  }

  for (let i = 0; i < pts.length - 1; i++) {
    if (!clear(i) || !clear(i + 1)) continue;
    const a = pts[i],
      b = pts[i + 1];
    // Towards the south junction the paint stops exactly 72 m out, where the
    // traced lines take over (rules.ts).
    const end = (p: T.Vector3, q: T.Vector3) => p.clone().lerp(q, southPart(i));
    // Solid orange centre line, stopping at the north junction's mouth. Each
    // end takes its height from its own point of the deck.
    if (i >= mouth && flat(junctions[1], pts[i]) >= 72 && !centreGone[i])
      beam(
        offset(i, laneDividerAt(path, i) ?? 0),
        end(
          offset(i, laneDividerAt(path, i) ?? 0),
          offset(i + 1, laneDividerAt(path, i + 1) ?? 0),
        ),
        0.024,
        0.3,
        0.01,
        lists.orange,
      );
    // Flexible posts stand on it. The scan shows none on the north approach.
    if (flat(junctions[1], a) >= 72) {
      if (i % 3 === 0) {
        block(lists.post, a.clone().setY(a.y + 0.38), i, 0.1, 0.75, 0.1);
        for (const y of [0.6, 0.7])
          block(lists.band, a.clone().setY(a.y + y), i, 0.11, 0.045, 0.11);
      }
    }
    // Kerb collision: taller than the visible kerb so the car cannot mount it.
    for (const sign of [-1, 1]) {
      const p = offset(i, kerbAt(path, i, sign) + sign * out(i, sign)),
        q = offset(i + 1, kerbAt(path, i + 1, sign) + sign * out(i + 1, sign));
      if (p.y - land[i] > 1) barriers.push(beam(p, q, 0.45, 0.001, 0.001, []));
    }
    // Girder stiffeners every third segment.
    if (i % 3 === 0 && raised(i) && wet(i))
      for (const sign of [-1, 1]) {
        const low = soffit(i);
        block(
          lists.web,
          offset(i, roadEdge(path, i, sign, true) - sign * 0.57).setY(
            (a.y - 0.45 + low) / 2,
          ),
          i,
          0.05,
          a.y - 0.45 - low,
          0.14,
        );
      }
  }

  function nearest(sign: number, a: T.Vector3) {
    let best = 0;
    pts.forEach((_, i) => {
      if (
        flat(offset(i, railAt(path, i, sign)), a) <
        flat(offset(best, railAt(path, best, sign)), a)
      )
        best = i;
    });
    return best;
  }

  // White railings on the outer edges only.
  const balusters = lambert(0xf1f3f4, {
    map: pixels(16, 4, (x) => [255, 255, 255, x < 4 ? 255 : 0]),
    alphaTest: 0.35,
  });
  for (const sign of [-1, 1]) {
    const kept = new Set<number>();
    for (const [a, b] of railSegments(
      path,
      (i) => railAt(path, i, sign),
      others,
      junctions,
      radii,
    )) {
      // White parapet on the bridge only; a dark fence carries on south.
      const along = s[nearest(sign, a)];
      if (along > at[1]) continue;
      barriers.push(beam(a, b, 0.8, 0.1, 0.1, []));
      beam(a, b, 1.14, 0.12, 0.11, lists.rail);
      beam(a, b, 0.86, 0.07, 0.07, lists.rail);
      beam(a, b, 0.3, 0.07, 0.07, lists.rail);
      beam(
        a,
        a.clone().add(forward.clone().multiplyScalar(0.14)),
        0.62,
        0.13,
        0.98,
        lists.rail,
      );
      const best = nearest(sign, a);
      kept.add(best);
      kept.add(best + 1);
    }
    add(
      ribbon(
        path,
        (i) => kept.has(i),
        [(i) => railAt(path, i, sign), top(0.3)],
        [(i) => railAt(path, i, sign), top(0.86)],
        0.22,
      ),
      balusters,
    );
  }

  // Four concrete piers with a wider cap and footing.
  for (const d of piers) {
    const i = s.findIndex((v) => v >= d);
    const bottom = pts[i].y - girderDepth(d, supports);
    const centre = (y: number) => new T.Vector3(pts[i].x, y, pts[i].z);
    block(lists.pier, centre(bottom - 0.3), i, 11, 0.6, 4.6);
    block(
      lists.pier,
      centre((bottom + WATER_Y) / 2 - 1),
      i,
      9.6,
      bottom - WATER_Y + 1.4,
      3.6,
    );
    block(lists.pier, centre(WATER_Y + 0.2), i, 11.4, 0.9, 5.2);
  }

  const colors = {
    orange: 0xe89a2c,
    rail: 0xf1f3f4,
    post: 0x2b2f33,
    band: 0xf4f4f4,
    pier: 0xc3bfb4,
    web: 0xcfd9e4,
  };
  for (const [name, list] of Object.entries(lists)) {
    const mesh = new T.InstancedMesh(
      new T.BoxGeometry(),
      new T.MeshLambertMaterial({ color: colors[name] }),
      list.length,
    );
    list.forEach((m, i) => mesh.setMatrixAt(i, m));
    // Flexible posts stand on the centre line, between the two lanes.
    if (name === "post" || name === "band") mesh.name = "centre-posts";
    if (name === "orange") mesh.name = "centre-line";
    group.add(mesh);
  }

  barriers.push(...southEnd(group, path, s, at, clear, out, land, lambert));

  // Curved-arm street lamps, alternating sides about every 36 m.
  const lamps: T.Matrix4[] = [];
  for (let i = 8, sign = 1; i < pts.length - 8; i += 12, sign = -sign) {
    if (!clear(i) || s[i] > at[1] || s[i] < at[0]) continue;
    // The arm reaches from the outer edge towards the road.
    const inward = side[i].clone().multiplyScalar(-sign);
    lamps.push(
      new T.Matrix4().compose(
        offset(i, railAt(path, i, sign) - sign * 0.35),
        new T.Quaternion().setFromAxisAngle(
          up,
          Math.atan2(-inward.z, inward.x),
        ),
        new T.Vector3(1, 1, 1),
      ),
    );
  }
  const poles = new T.InstancedMesh(
    lampGeometry(),
    new T.MeshLambertMaterial({ color: 0xd5d9dc }),
    lamps.length,
  );
  lamps.forEach((m, i) => poles.setMatrixAt(i, m));
  group.add(poles);

  // Painted speed limit in both directions.
  const forty = numeral(40);
  for (const share of [0.28, 0.68])
    for (const dir of [1, -1]) {
      const i = Math.round(pts.length * (dir > 0 ? share : 1 - share));
      const travel = pts[i + dir].clone().sub(pts[i]);
      const mark = new T.Mesh(
        new T.PlaneGeometry(2.1, 5).rotateX(-Math.PI / 2),
        forty,
      );
      mark.position.copy(offset(i, laneAtPoint(path, i, dir) ?? 0));
      mark.position.y += 0.035;
      mark.rotation.order = "YXZ";
      mark.rotation.y = Math.atan2(-travel.x, -travel.z);
      mark.rotation.x = Math.atan2(travel.y, Math.hypot(travel.x, travel.z));
      mark.rotation.z = roadRoll(
        path.slopes?.[i],
        laneAtPoint(path, i, dir) ?? 0,
        dir,
      );
      group.add(mark);
    }
  return barriers;
}

/**
 * Off the south end, after a street photo: concrete end pillars where the
 * parapet stops, the abutment face, then a dark guard fence on the kerbs, a
 * tactile strip, a dark curved lamp and the blue direction sign. Sizes and
 * distances are estimates from the one photo.
 */
function southEnd(
  group: T.Group,
  path: Path,
  s: number[],
  at: number[],
  clear: (i: number) => boolean,
  out: (i: number, sign: number) => number,
  land: number[],
  lambert: (color: number) => T.Material,
) {
  const { pts, side } = path;
  const barriers = [];
  const end = s.findIndex((v) => v >= at[1]);
  const yaw = (i: number) => Math.atan2(-side[i].z, side[i].x);
  const spot = (i: number, w: number, y: number) =>
    pts[i]
      .clone()
      .addScaledVector(side[i], w)
      .setY(pts[i].y + y);
  const solid = (
    list: T.BufferGeometry[],
    i: number,
    w: number,
    y: number,
    size: [number, number, number],
  ) => {
    const p = spot(i, w, y);
    list.push(
      new T.BoxGeometry(...size).rotateY(yaw(i)).translate(p.x, p.y, p.z),
    );
  };
  const concrete: T.BufferGeometry[] = [],
    dark: T.BufferGeometry[] = [];
  for (const sign of [-1, 1])
    solid(concrete, end, railAt(path, end, sign), 0.6, [0.7, 1.5, 1.3]);
  // The abutment the last span rests on.
  const foot = Math.min(land[end], pts[end].y - 4);
  const height = pts[end].y - 0.45 - foot;
  solid(concrete, end, 0, -0.45 - height / 2, [11.4, height, 1.2]);
  let last = end;
  while (last < pts.length - 2 && clear(last + 1) && s[last + 1] < at[1] + 90)
    last++;
  barriers.push(
    ...darkFence(group, path, out, lambert, (i) => i > end && i <= last, clear),
  );
  const stop = pts.findIndex((_, i) => i > end && !clear(i));
  const walk = (i: number) => i >= end && (stop < 0 || i < stop);
  group.add(
    new T.Mesh(
      ribbon(
        path,
        walk,
        [(i) => 4.55 + out(i, 1), (i) => pts[i].y + 0.165],
        [(i) => 4.85 + out(i, 1), (i) => pts[i].y + 0.165],
      ),
      lambert(0xd8b53a),
    ),
  );
  // Dark lamp post on the west side, its arm curving over the road.
  const lamp = end + 2,
    inward = side[lamp];
  const post = spot(lamp, -5.2, 0);
  dark.push(
    lampGeometry()
      .rotateY(Math.atan2(-inward.z, inward.x))
      .translate(post.x, post.y, post.z),
  );
  // Direction sign over the southbound lane.
  const k = s.findIndex((v) => v >= at[1] + 75);
  const board = spot(k, 2.2, 5.9),
    mast = spot(k, 4.4, 3.4);
  dark.push(
    new T.CylinderGeometry(0.13, 0.16, 6.8, 8).translate(
      mast.x,
      mast.y,
      mast.z,
    ),
  );
  solid(dark, k, 3.2, 5.9, [2.4, 0.12, 0.12]);
  const merged = (list: T.BufferGeometry[], material: T.Material) =>
    group.add(
      new T.Mesh(
        mergeGeometries(list.map((g) => (g.index ? g.toNonIndexed() : g))),
        material,
      ),
    );
  merged(concrete, lambert(0x8d8b84));
  merged(dark, lambert(0x3a302b));
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const c = canvas.getContext("2d")!;
  c.fillStyle = "#1d5fbf";
  c.fillRect(0, 0, 256, 256);
  c.strokeStyle = c.fillStyle = "#fff";
  c.lineWidth = 6;
  c.strokeRect(5, 5, 246, 246);
  // Straight on, or left at the crossroads.
  c.lineWidth = 16;
  c.beginPath();
  c.moveTo(184, 232);
  c.lineTo(184, 90);
  c.moveTo(184, 182);
  c.lineTo(56, 182);
  c.stroke();
  for (const tip of [
    [184, 58, 160, 94, 208, 94],
    [24, 182, 60, 158, 60, 206],
  ]) {
    c.beginPath();
    c.moveTo(tip[0], tip[1]);
    c.lineTo(tip[2], tip[3]);
    c.lineTo(tip[4], tip[5]);
    c.fill();
  }
  c.textAlign = "center";
  c.font = "bold 30px sans-serif";
  c.fillText("国道139号", 128, 42);
  c.fillText("大池公園", 86, 138);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  const face = new T.Mesh(
    new T.PlaneGeometry(2.8, 2.8),
    retro(new T.MeshBasicMaterial({ map, side: T.DoubleSide })),
  );
  // Faces drivers heading south.
  const travel = pts[k + 1].clone().sub(pts[k]);
  face.position.copy(board);
  face.rotation.y = Math.atan2(-travel.x, -travel.z);
  face.position.addScaledVector(travel.normalize(), -0.1);
  group.add(face);
  return barriers;
}

/** Two dark rails on posts along both kerbs of the chosen stretch. */
function darkFence(
  group: T.Group,
  path: Path,
  out: (i: number, sign: number) => number,
  lambert: (color: number) => T.Material,
  here: (i: number) => boolean,
  clear: (i: number) => boolean,
) {
  const { pts, side } = path;
  const barriers = [],
    parts: T.BufferGeometry[] = [];
  for (let i = 1; i < pts.length - 1; i++) {
    if (!here(i) || !clear(i) || !clear(i + 1)) continue;
    for (const sign of [-1, 1]) {
      const spot = (k: number) =>
        pts[k]
          .clone()
          .addScaledVector(
            side[k],
            kerbAt(path, k, sign) + sign * (0.2 + out(k, sign)),
          );
      const a = spot(i),
        b = spot(i + 1);
      const way = b.clone().sub(a),
        turn = Math.atan2(way.x, way.z),
        pitch = -Math.atan2(way.y, Math.hypot(way.x, way.z));
      const mid = a.clone().lerp(b, 0.5);
      for (const y of [0.95, 0.62])
        parts.push(
          new T.BoxGeometry(0.07, 0.07, way.length() + 0.02)
            .rotateX(pitch)
            .rotateY(turn)
            .translate(mid.x, mid.y + y, mid.z),
        );
      for (const t of [0, 0.5]) {
        const p = a.clone().lerp(b, t);
        parts.push(
          new T.BoxGeometry(0.09, 0.85, 0.09).translate(p.x, p.y + 0.57, p.z),
        );
      }
      barriers.push({
        p: mid.clone().setY(a.y + 0.55),
        q: new T.Quaternion().setFromAxisAngle(up, turn),
        length: way.length(),
      });
    }
  }
  if (parts.length)
    group.add(new T.Mesh(mergeGeometries(parts), lambert(0x3a302b)));
  return barriers;
}
