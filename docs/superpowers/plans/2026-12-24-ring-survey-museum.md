# Ring survey, museum stretch (vertices 527–577): implementation plan

Spec: `docs/superpowers/specs/2026-12-23-ring-road-survey-design.md`, step 2a. Step 2b (the southbound ramp under Route 137) is only designed: `docs/superpowers/specs/2026-12-24-route137-underpass-design.md`. 2a and 2b are released together.

## Goal

Old Route 21 from the pilot stretch past the museum junction, through the real bend, to Route 137: line, widths, lanes, paint, height, crossfall, walks, kerbs and mouths. Until now the ring drove through the museum's driveway here.

## Architecture

```
MMS + airborne LAS + 25 cm photo (not kept) -> tools/survey_strip.py --lp --photo -> strip.npz (not kept)
strip.npz + tools/survey-traces/museum.json (hand trace) -> tools/survey_photo.py -> joined onto the stretch in public/ring-survey.json
```

Decisions:

- `ring-survey.json` is fetched beside `world.json`, no longer bundled.
- The right way is chosen in the source: `tools/world.py` leaves out the driveway (OSM way 1073263844), and `world.json` and `profile.json` follow. Only the ring's heights and indices from the bend on move; `ground.bin` stays.
- One stretch, vertices 500–577: a join in the middle would fade to an estimate for no reason. `pieces` records which part came from which trace.
- The road scan covers only the first 30 m and the last 150 m of the piece. Elsewhere: heights from airborne ground points less 0.03 m (their median offset where both exist), outlines and paint from the photo.
- Lanes are three kinds by place: inner (turning), through, outer. The lane numbers of Route 137 keep their meaning at the join, which fades over 30 m because the road is wider there.
- Southbound between the loop and Route 137 there is no lane in reality. Until 2b there is one in the game, listed in `provisional`.
- What could not be read is listed in `unseen`, and guesses are `estimated` in `evidence`: the lane writing, the kerbs' height beside the walks where only airborne points exist, faces under trees.

## Global constraints

- No push, no change to main. Tests are not weakened: limits stay; where the real road is sharper than a limit for the estimate, the drawn road is compared with the measurement instead.
- Tolerances: centre line and kerb 0.3 m, height 0.1 m.
- Raw scans, photos and rasters are never committed. Python that reads downloads runs with `-I`.

## Tasks

- [x] Survey data loads with the map (`src/worker.ts`, `src/world.ts`, all checks that read it).
- [x] The ring takes the real bend (`tools/world.py`, `tools/network.py`, `public/world.json`, `public/profile.json`).
- [x] `tools/survey_strip.py` lays airborne points and the photo in the strip; `tools/survey_photo.py` turns the trace into data.
- [x] The game reads split lanes, open sides, grass sides, free lines, hatching, arrows, coloured paving and writing (`src/survey.ts`, `src/sidewalks.ts`, `src/world.ts`); Route 137 stops where the survey counts (`src/route137.ts`); traffic follows the through lane (`src/traffic.ts`).
- [x] `check-survey.mjs`: whole stretch, joins, lanes, dashes, colliders, holes. Independent sections: `tools/survey_sections_air.py` reads 30 (airborne height and photo) into `museum-sections.json`, `tools/survey_sections.py` reads 7 (road scan) into `museum-kerbs.json`.
- [x] `check-collision.mjs`: a car drives the whole stretch both ways at three speeds, and both ways out at its southern end.
- [x] Attribution, comparison images, build, `npm test`.

Left for the owner's session: `CLAUDE.md` rows for the new files, the version number.
