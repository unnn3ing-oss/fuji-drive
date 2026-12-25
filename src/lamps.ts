/**
 * Lamps that light the scene at night. A lamp is only a place, a direction and
 * the name of a pattern. One light node adds up the few lamps in use inside
 * every lit material, so a lamp costs neither a light object nor a cone.
 *
 * To add a kind of lamp, add a pattern to PATTERNS; to add a lamp, call
 * LampField.install(). Angles and strengths are estimates, not photometric data.
 *
 * A material marked by retro() is a sign's sheeting: it also sends the light
 * of the lamps back towards them.
 */
import * as T from "three/webgpu";
import {
  Fn,
  If,
  Loop,
  cameraPosition,
  float,
  frontFacing,
  max,
  mix,
  normalWorld,
  positionWorld,
  renderGroup,
  smoothstep,
  uniform,
  uniformArray,
  vec2,
  vec3,
} from "three/tsl";

/**
 * Japanese low beam, as tangents of the angle from straight ahead. The cut-off
 * is level on the right, towards oncoming traffic. On the left it climbs 15
 * degrees, then levels off a little above the lamp, for the verge and its
 * signs. The light is brightest below the level part; above it, in the raised
 * part, it fades. Above the cut-off only the stray light of the lens is left.
 * All the values are estimates after pictures of H4 beams, not photometry.
 */
export const LOW_BEAM = {
  dip: 0.01,
  climb: Math.tan((15 * Math.PI) / 180),
  /** Where the raised part levels off, above straight ahead. */
  shoulder: Math.tan((1.5 * Math.PI) / 180),
  /**
   * Above the level cut: the rise over which the light halves, about, and the
   * share it never falls below.
   */
  fade: 0.025,
  floor: 0.3,
  /** Half the depth of the soft edge. */
  edge: 0.009,
  /**
   * Just above the edge a faint haze trails off, so it is no ruled line on a
   * wall or a bush: its share of the light, and the rise it is gone in.
   */
  halo: 0.15,
  haze: 0.025,
  /** Light above the cut-off, as a share of the brightest. */
  stray: 0.08,
  /** Half-width of the beam. */
  width: 0.6,
};
/**
 * Retroreflective sheeting, as on Japanese road signs. What comes back is
 * lit as if by `gain` times the light falling on it, stray light included,
 * and never more than `level`, so the face keeps its colours. It comes back
 * to eyes near the line from the lamp: half of it at `spread`, the tangent of
 * the angle between the two. Real sheeting is narrower; this is widened so
 * that the chase view reads too. All three are estimates.
 */
export const SHEETING = { gain: 250, level: 2, spread: 0.1 };

/** Mark a sign face's material as retroreflective. */
export function retro<M extends T.Material>(material: M): M {
  material.userData.retro = true;
  // Not shared with the shader of an alike material without it.
  material.customProgramCacheKey = () => "retro";
  return material;
}

type Shape = (across: any, up: any, ahead: any) => any;
type PatternInfo = {
  /** Metres at which the light has faded to nothing. */
  reach: number;
  power: number;
  color: number;
  /**
   * Light on a surface levels off towards this much, as the eye adapts to
   * what is bright: near white things keep their shading, the dim road stays.
   */
  soft: number;
  /**
   * Towards a point, in the lamp's own axes: the share of full brightness,
   * and the share of that let through by a cut-off, which stays as sharp
   * however close the surface is.
   */
  shape: Shape;
};
export const PATTERNS = {
  lowBeam: {
    reach: 90,
    power: 1700,
    color: 0xfff2d6,
    soft: 3.5,
    shape: (across, up, ahead) => {
      const u = across.div(ahead),
        v = up.div(ahead);
      // Metres below the cut-off, one metre out.
      const under = max(u.negate(), 0)
        .mul(LOW_BEAM.climb)
        .min(LOW_BEAM.shoulder + LOW_BEAM.dip)
        .sub(LOW_BEAM.dip)
        .sub(v)
        .toVar();
      // Brightest just under the level cut, so the road is lit evenly; it
      // does not follow the raised part up.
      const above = v.add(LOW_BEAM.dip),
        drop = max(above.negate(), 0).div(0.05),
        rise = max(above, 0).div(LOW_BEAM.fade),
        spot = float(0.12)
          .add(float(0.88).div(drop.mul(drop).add(1)))
          .mul(
            float(LOW_BEAM.floor).add(
              float(1 - LOW_BEAM.floor).div(rise.mul(rise).add(1)),
            ),
          );
      const wide = u.div(LOW_BEAM.width),
        side = float(1).div(wide.mul(wide).add(1));
      const sharp = smoothstep(-LOW_BEAM.edge, LOW_BEAM.edge, under),
        lit = mix(
          sharp,
          float(1),
          smoothstep(-LOW_BEAM.haze, 0, under).mul(LOW_BEAM.halo),
        );
      return vec2(
        spot.mul(side).mul(side),
        mix(float(LOW_BEAM.stray), float(1), lit),
      );
    },
  },
  /** Street and tunnel lamps: a soft cone round `forward`. */
  downlight: {
    reach: 30,
    power: 60,
    color: 0xffffff,
    soft: 1000, // Hardly any, until there are street lamps to judge it by
    shape: (across, up, ahead) =>
      vec2(
        smoothstep(
          0.25,
          0.8,
          ahead.div(
            across.mul(across).add(up.mul(up), ahead.mul(ahead)).sqrt(),
          ),
        ),
        1,
      ),
  },
} satisfies Record<string, PatternInfo>;
export type Pattern = keyof typeof PATTERNS;
const KINDS = Object.keys(PATTERNS) as Pattern[];

export type Group = "own" | "traffic" | "fixed";
/** Lamps of each group that light the scene at once; the nearest ones do. */
export const BUDGETS: Record<Group, number> = { own: 1, traffic: 4, fixed: 8 };
const MOST = Object.values(BUDGETS).reduce((a, b) => a + b);
/** Metres over which a lamp fades before it gives way to a nearer one. */
const FADE = 8;

export type Lamp = {
  pattern: Pattern;
  group: Group;
  on: boolean;
  position: T.Vector3;
  forward: T.Vector3;
  right: T.Vector3;
  /** Half the width of a lamp drawn out sideways: a car's pair is one lamp. */
  spread: number;
};

/** Fix a lamp to an object whose front faces -Z, at a place in its own axes. */
export function mount(lamp: Lamp, object: T.Object3D, place: T.Vector3) {
  object.updateWorldMatrix(true, false);
  lamp.position.copy(place).applyMatrix4(object.matrixWorld);
  lamp.forward.set(0, 0, -1).transformDirection(object.matrixWorld);
  lamp.right.set(1, 0, 0).transformDirection(object.matrixWorld);
}

/** Every lamp of the scene, as one light. Lit materials pick it up by itself. */
export class LampField extends T.Light {
  lamps = new Set<Lamp>();
  budgets = { ...BUDGETS };
  active = uniform(0, "int").setGroup(renderGroup);
  // Four rows a lamp: place and spread, forward and pattern, right and
  // softness, and colour and reach.
  rows = Array.from({ length: MOST * 4 }, () => new T.Vector4());
  data = (uniformArray(this.rows, "vec4") as any).setGroup(renderGroup);

  install(lamp: Pick<Lamp, "pattern" | "group"> & Partial<Lamp>): Lamp {
    const whole = {
      on: true,
      position: new T.Vector3(),
      forward:
        lamp.pattern === "downlight"
          ? new T.Vector3(0, -1, 0)
          : new T.Vector3(0, 0, -1),
      right: new T.Vector3(1, 0, 0),
      spread: 0,
      ...lamp,
    };
    this.lamps.add(whole);
    return whole;
  }
  /** The lamps to light, seen from `view`, each with its brightness. */
  choose(view: T.Vector3) {
    const out: { lamp: Lamp; weight: number }[] = [];
    for (const group of Object.keys(this.budgets) as Group[]) {
      const near: { lamp: Lamp; d: number }[] = [];
      for (const lamp of this.lamps)
        if (lamp.on && lamp.group === group)
          near.push({ lamp, d: lamp.position.distanceTo(view) });
      near.sort((a, b) => a.d - b.d);
      const most = Math.min(this.budgets[group], BUDGETS[group]);
      // At the distance of the first one left out, a lamp is dark.
      const limit = near[most]?.d ?? Infinity;
      for (const { lamp, d } of near.slice(0, most)) {
        const weight = Math.min(1, (limit - d) / FADE);
        if (weight > 0) out.push({ lamp, weight });
      }
    }
    return out;
  }
  update(view: T.Vector3) {
    const lit = this.choose(view);
    lit.forEach(({ lamp, weight }, i) => {
      const { power, color, reach, soft } = PATTERNS[lamp.pattern];
      const [place, aim, across, light] = this.rows.slice(i * 4, i * 4 + 4);
      const { x, y, z } = lamp.position;
      place!.set(x, y, z, lamp.spread);
      const f = lamp.forward,
        r = lamp.right;
      aim!.set(f.x, f.y, f.z, KINDS.indexOf(lamp.pattern));
      across!.set(r.x, r.y, r.z, soft);
      tint.set(color).multiplyScalar(power * weight);
      light!.set(tint.r, tint.g, tint.b, reach);
    });
    this.active.value = lit.length;
  }
}
const tint = new T.Color();

/**
 * Light falling on a surface from all lamps in use. On sheeting, what comes
 * back towards the eye counts if it is more.
 */
const lampLight = (field: LampField, sheeting: boolean) =>
  Fn(([p, n]: any) => {
    const sum = vec3(0).toVar(),
      back = vec3(0).toVar();
    Loop(field.active, ({ i }: any) => {
      const row = (k: number) => field.data.element(i.mul(4).add(k));
      const place = row(0).toVar(),
        light = row(3).toVar();
      const to = p.sub(place.xyz).toVar();
      const far = to.dot(to).toVar();
      If(far.lessThan(light.w.mul(light.w)), () => {
        const aim = row(1).toVar();
        const ahead = to.dot(aim.xyz).toVar();
        const facing = n.dot(to).negate().toVar();
        // Behind the lamp, or a face turned away from it: nothing to add.
        If(ahead.greaterThan(0.05).and(facing.greaterThan(0)), () => {
          const wide = row(2).toVar(),
            right = wide.xyz;
          const across = to.dot(right).toVar();
          const side = across
            .sub(across.clamp(place.w.negate(), place.w))
            .toVar();
          const up = to.dot(right.cross(aim.xyz));
          const share = vec2(0).toVar();
          KINDS.forEach((kind, k) =>
            If(aim.w.equal(k), () => {
              share.assign(PATTERNS[kind].shape(side, up, ahead));
            }),
          );
          // Softer than the square of the distance: the eye adapts, the
          // picture does not. Of the exponent, 1/2 makes `facing` a cosine.
          const window = far.div(light.w.mul(light.w)).oneMinus();
          const full = light.xyz
            .mul(share.x)
            .mul(facing)
            .mul(far.max(0.25).pow(-1.15))
            .mul(window)
            .toVar();
          sum.addAssign(full.mul(share.y).div(full.div(wide.w).add(1)));
          if (sheeting) {
            const toLamp = to.normalize().negate(),
              toEye = cameraPosition.sub(p).normalize();
            // Twice the versine: the angle squared, when small.
            const apart = toLamp.dot(toEye).oneMinus().mul(2);
            const lobe = float(1).div(apart.div(SHEETING.spread ** 2).add(1));
            // A face turned far from the lamp returns nothing.
            const square = smoothstep(0, 0.5, n.dot(toLamp));
            back.addAssign(
              light.xyz
                .mul(share.x.mul(share.y))
                .mul(far.max(0.25).pow(-1.15))
                .mul(window)
                .mul(lobe.mul(square).mul(SHEETING.gain)),
            );
          }
        });
      });
    });
    if (!sheeting) return sum;
    const returned = back.div(back.add(1));
    return max(sum.min(SHEETING.level), returned.mul(SHEETING.level));
  });

class LampNode extends T.AnalyticLightNode<LampField> {
  static get type() {
    return "LampNode";
  }
  setup(builder: any): any {
    const { userData, side } = builder.material;
    if (userData.sheltered) return;
    const { irradiance } = builder.context;
    let light = (lampLight(this.light!, !!userData.retro) as any)(
      positionWorld,
      normalWorld,
    );
    // The back of a two-sided sign is bare metal.
    if (userData.retro && side === T.DoubleSide)
      light = light.mul(float(frontFacing));
    irradiance.addAssign(light);
  }
}
(T.Light as any).registerNode.call(LampField, LampNode);

/** Keep the lamps outside off everything under `root`, such as a car's cabin. */
export function shelter(root: T.Object3D) {
  root.traverse((o) => {
    const { material } = o as T.Mesh;
    if (!material) return;
    for (const m of [material].flat()) {
      m.userData.sheltered = true;
      // Not shared with the shader of an alike material outside.
      m.customProgramCacheKey = () => "sheltered";
    }
  });
}
