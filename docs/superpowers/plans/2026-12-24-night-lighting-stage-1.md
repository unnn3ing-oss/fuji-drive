# Night lighting, stage 1: implementation plan

Spec: `docs/superpowers/specs/2026-12-24-night-lighting-design.md`. Stage 1 only: headlight pattern, AI lamps and turn signals.

## Architecture

```
Lamp { pattern, group, position, forward, right, spread, on }
  -> LampField.update(view): nearest per group, faded -> one uniform array
  -> LampNode: one light in the scene, so every lit material adds it up itself
```

- `src/lamps.ts` holds the lamp type, the pattern table (`lowBeam`, `downlight`), the choice of active lamps and the light node. No material is edited; no light object per lamp.
- A car's two headlamps are one lamp drawn out sideways (`spread`), so five cars cost five evaluations, not ten.
- Fading: a lamp's weight falls to 0 as its distance nears that of the first lamp left out. Two lamps that swap ranks are both dark at that moment, so nothing pops.
- Only diffuse light is added (as `HemisphereLight` does): one BRDF for all lamps. No highlights from lamps yet.
- Cabin materials are marked `sheltered` and leave the lamps out of their shader.
- Turn signals are windows in metres along a lane (`TrafficLane.signals`), set from the junction geometry. A window may start before the lane does: the car then looks at its planned lane.
- AI headlamp faces: one instanced mesh per model from the low model's own lamp surfaces, shown only when lit.

Stage 3 adds lamps with `field.install({ pattern: "downlight", group: "fixed", ... })`; stage 2 adds a term to `LampNode`.

## Tasks (test first)

1. `tools/check-lamps.mjs` (in `npm test`): choice and fading of lamps; signals before each turn, off afterwards, none on straight movements; lamp positions on the models.
2. `src/lamps.ts`, `src/traffic.ts`, `src/vehicles.ts`.
3. `tools/night.mjs`, run in the page by `test.mjs`: a wall and an oncoming car, linear light with the lamps' part isolated. Ratio across the cut-off at least 5, left cut-off higher than right, cabin unlit.
4. Wire up `car.ts`, `bridge.ts`, `main.ts`; remove the SpotLight.
5. Compare day pictures with the build before the change, pixel by pixel; frame times at night before and after; night pictures; full `npm test`.
