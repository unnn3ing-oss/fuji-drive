# North junction from the road scan, and cars that obey the paint: plan

## Goal

- The junction at the north end of the bridge (map x 1500-1720, z 420-670) follows Yamanashi's road scan (MMS, meshes 08LE7690, 08LE7680, 08LE7691) instead of street-photo estimates: lanes, paint, islands, kerbs, walk, fences, heights.
- AI cars on the whole map keep to the painted lanes, stop at stop lines, and cross no solid line, island or hatching.
- Every visual defect the owner reported is found, explained and fixed, and a check exists that fails without the fix.

## Decisions

- The ring's and the bridge's centrelines stay. Within about 0.5 m they already lie on the painted centre, and every index, station and height elsewhere hangs on them. Only the two one-way links (`slip-south`, `bypass`) move onto their scanned lanes.
- One traced file, `src/road-data/north-junction.json`: kerb outlines, paint as strokes and polygons, lane middles, walk, posts. `tools/north_trace.py` pulls rough hand guides (`tools/survey-traces/north-guides.json`) onto the scan; the file is not edited by hand.
- One paved outline from kerb to kerb replaces the mouth pad, the gore, the widening and the fill patches. Nothing else is drawn between those kerbs.
- One builder draws the lake walk, its kerb and its fence from the bridge deck to Route 137's walk. The neighbours stop where it starts.
- Heights: the south junction's method (`tools/elevation.py`, readings along each road plus crossfall), and one blended surface.
- A car's lane through the junction is the traced middle of its painted lane, from the arrows' lane choice to the exit.

## Order

1. `tools/check-visual.mjs`, `tools/check-lanes.mjs`; show both fail on the current build.
2. Trace, precision measured against the scan.
3. Heights, links, paving, paint, islands, walk, furniture.
4. Lanes and stops, then the south junction, bridge and ring.
5. Existing checks, full test, pictures before and after.

## Constraints

Existing checks are not weakened; an expected value moves only to a measurement. What the scan does not show is labelled in the data. No raw scan in version control.
