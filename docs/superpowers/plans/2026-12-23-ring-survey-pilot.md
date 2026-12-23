# Ring survey, pilot stretch (vertices 500–527): implementation plan

Spec: `docs/superpowers/specs/2026-12-23-ring-road-survey-design.md`. The spec's step 1 only.

## Goal

About 340 m of old Route 21 follows Yamanashi's road scan (MMS): centre line, kerbs, lanes, paint, height, crossfall, walks, verges and road mouths. The rest of the ring stays as it is. The flow and format must carry to the other stretches.

## Architecture

```
LAS (not kept) -> tools/survey_strip.py -> strip.npz (not kept)
strip.npz + tools/survey-traces/<stretch>.json (hand trace) -> tools/survey_trace.py -> src/road-data/ring-survey.json
ring-survey.json -> src/survey.ts -> roadNetwork() -> every existing consumer of Path
                 -> src/sidewalks.ts -> meshes, paint and colliders beside and on the road
```

Decisions:

- The survey is laid over the sampled ring after its points are spaced, so the number of points, `profile.json`, and every index and place outside the stretch stay the same. `world.json`, `profile.json` and `ground.bin` are not rewritten.
- Reference line = the painted centre line. `s` runs along it from vertex 500, `w` is metres to its left. Rows every 2 m on the road, 1 m beside it.
- `survey_trace.py` finds lines, kerbs and heights by itself near a rough hand trace; zebras, stop lines, hatching, walk outlines, verges and mouths are traced by hand.
- Each part has `evidence` (source, accuracy, note). What the scan did not see is listed in `unseen`, or marked per row (`seen` bits), and has source `estimated`.
- Joins: over the first and last 15 m the survey fades in (smoothstep) from the old line, height, crossfall and width. `exactM` gives the part between, where the tolerances of the spec apply.
- Heights beside the road are relative to the road at the centre line, so they follow it through the joins.
- One height function per road row (`sideNodes`, `riseAt`) serves the drawn walks, the ground below, the walker and the collider.

## Global constraints

- Only vertices 500–527 change. No push, no change to main.
- Tolerances: centre line and kerb 0.3 m, road height 0.1 m.
- Tests are not weakened: a rule about the *estimated* crossfall keeps its limits on estimated rows; surveyed rows are compared with the survey instead.
- Raw scans and rasters are never committed. Python that reads downloads runs with `-I`.
- Out of scope and left out: parapets, fences, trees, poles, signs, text in the car park. Existing poles and posts that would stand on a walk move behind it or go.

## Tasks

### 1. Scan to data
- Files: `tools/survey_strip.py`, `tools/survey_trace.py`, `tools/survey-traces/old-r21.json`, `tools/requirements.txt` (laspy), `src/road-data/ring-survey.json`, `public/ATTRIBUTIONS.md` (meshes 08LE7660, 08LE7661).
- Test: overlay of the data on the scan; the paint in the scan lies within 3 cm of the traced lines.

### 2. The road follows the survey
- Files: `src/survey.ts`, `src/elevation.ts`, `src/network.ts`, `src/crosssection.ts`, `src/crossfall.ts`; `tools/check-survey.mjs` first.
- `surveyRing(pts): SurveyRow[]` moves and lifts the ring's points and returns per point `{ s, k, shift, stretch }`; `surveySections(ring, rows)` gives one `RoadSection` per surveyed point; `surveySlopes(slopes, rows)` replaces the estimates. `Path.survey` holds the rows. `Evidence.source` gains `"mms"`, `"lp+ortho"`.
- `sectionAt` becomes a binary search, as there will be thousands of sections.
- Test (`check-survey.mjs`, in `npm test`): every ring point outside the stretch is bit-for-bit what it was without the survey; inside `exactM` the drawn pavement mesh matches the data (centre, both kerbs, height at centre, lane lines and kerbs); no step at the joins; lane widths.

### 3. Walks, verges, mouths and paint
- Files: `src/sidewalks.ts`, `src/world.ts`, `src/roadpaint.ts`, `src/markings.ts`, `src/bridge.ts` (measured stop line), `src/elevation.ts` (ground and collider beside the road).
- `sideNodes(path, place, side)` and `riseAt(path, place, w)` in `survey.ts`; `sidewalkGeometry(path)`, `surveyPaint(path)`, `walkAreas(path)` in `sidewalks.ts`; `roadColliders` lays the sides itself.
- Test: no gap between pavement and kerb; walk width and height as in the data; the collider under a walk matches what is drawn; no ground above a walk; painted lengths of the centre line match the measured dashes; no estimated paint left in the stretch.

### 4. Verify
- `npm ci`, build, preview, `npm test`; comparison images. `CLAUDE.md` guide rows for the new files are left for the owner's session to add.

### 6. After the independent review

- [x] `tools/survey_sections.py` reads 27 cross sections straight from the point cloud into `tools/survey-traces/old-r21-sections.json`, apart from the tracing. `check-survey.mjs` compares the drawn road with them: place and height of the kerb faces, the bare surface, no kerb across the side roads, no groove beside the beds.
- [x] The kerb round both east corners is traced at its foot. It ends at the side roads (left s 332.0, right s 335.0).
- [x] Behind the kerb in a planted bed the soil is level with the kerb. Kerb tops over 0.21 m beside a bed are leaves: the step of the neighbours is used. Both are estimates, marked by the missing bits of `seen`.
- [x] The colliders meet at both ends of the stretch, and `check-collision.mjs` drives both lanes through it.

## For the next stage

- Size: `ring-survey.json` is 60 kB for 340 m and is part of the main bundle. The whole ring at this density would be roughly 3 MB. Load it as a separate file (like `world.json`), or thin the rows, before adding more stretches.
