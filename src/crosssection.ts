import legacy from "./road-data/kawaguchiko-legacy.json" with { type: "json" };
import {
  widthStandard,
  type RoadProfileId,
  type DesignSpeedKph,
} from "./roadstandards";

export type Evidence = {
  field: string;
  source:
    | "gsi"
    | "osm"
    | "official-standard"
    | "street-photo"
    | "mms" // the prefecture's road scan
    | "lp+ortho" // its airborne scan and aerial photos
    | "estimated"
    | "legacy-game";
  reference: string | string[];
  note?: string;
  observedAt?: string;
  accuracyM?: number;
};

export type LaneSpec = {
  id: string;
  widthM: number;
  direction: "forward" | "backward" | "both";
  type: "driving" | "turn" | "parking" | "bicycle" | "shared";
};

export type RoadsideElement = {
  type:
    | "shoulder"
    | "sidewalk"
    | "curb"
    | "gutter"
    | "guardrail"
    | "verge"
    | "paved-margin";
  widthM: number;
  heightM?: number;
  material?: string;
};

export type CrossSection = {
  // Lateral offsets relative to the path reference line, positive to its left.
  // Paved bounds exclude sidewalks, even when they are paved separately.
  pavedLeftM: number;
  pavedRightM: number;
  // Ordered from the leftmost lane to the rightmost.
  lanes: LaneSpec[];
  leftSide: RoadsideElement[];
  rightSide: RoadsideElement[];
  crownPercent: number;
  superelevationPercent: number;
};

export type RoadSection = {
  id: string;
  pathId: string;
  // Plan distance in metres along the path; the end is exclusive except
  // for the final endpoint of an open path.
  startS: number;
  endS: number;
  roadProfileId?: RoadProfileId;
  designSpeedKph?: DesignSpeedKph;
  speedLimitKph?: number;
  roadNumber?: string;
  structure?: "ground" | "bridge" | "tunnel";
  crossSection: CrossSection;
  evidence: Evidence[];
  surveyed?: boolean; // measured, so no estimate is laid over it
};

const { profiles } = legacy;
export const LEGACY_HALF_WIDTH = profiles.default.pavedHalfWidthM;
export const LEGACY_LANE_OFFSET = profiles.default.laneCenterOffsetM;

export function legacyCrossSection(pathId: string): CrossSection {
  const pavedHalfWidthM =
    pathId === "slip-south"
      ? profiles["slip-south"].pavedHalfWidthM
      : pathId === "lakeside"
        ? profiles.lakeside.pavedHalfWidthM
        : LEGACY_HALF_WIDTH;
  // The ring, bridge and south stub have a directly modelled pair of
  // lanes with this centre offset. Other paths have special routing or
  // unknown lane geometry, so retain their paved extent without guessing.
  const twoLanes =
    pathId === "ring" || pathId === "bridge" || pathId === "stub-south";
  const laneWidthM = LEGACY_LANE_OFFSET * 2;
  const margin = {
    type: "paved-margin" as const,
    widthM: pavedHalfWidthM - laneWidthM,
  };
  const roadside = (): RoadsideElement[] => {
    const elements: RoadsideElement[] = twoLanes ? [{ ...margin }] : [];
    if (pathId === "bridge")
      elements.push({
        type: "sidewalk",
        widthM: profiles.bridge.sidewalkWidthM,
      });
    return elements;
  };
  return {
    pavedLeftM: pavedHalfWidthM,
    pavedRightM: pavedHalfWidthM,
    lanes: twoLanes
      ? [
          {
            id: "forward",
            widthM: laneWidthM,
            direction: "forward",
            type: "driving",
          },
          {
            id: "backward",
            widthM: laneWidthM,
            direction: "backward",
            type: "driving",
          },
        ]
      : [],
    leftSide: roadside(),
    rightSide: roadside(),
    crownPercent: 0,
    superelevationPercent: 0,
  };
}

// Baseline section for existing paths. Individual north/south junction
// polygons and Route 137 widening are still handled by
// their existing specialised geometry.
export function legacySections(pathId: string, lengthM: number): RoadSection[] {
  return [
    {
      id: pathId + ":base",
      pathId,
      startS: 0,
      endS: lengthM,
      crossSection: legacyCrossSection(pathId),
      evidence: [
        {
          field: "crossSection",
          source: "legacy-game",
          reference: legacy.source,
        },
      ],
    },
  ];
}

/** A symmetric, two-way reference cross section using the selected standard.
 * Single-carriageway classes use one shared carriageway. Site-specific
 * shoulders, sidewalk requirements and exceptions require explicit data.
 */
export function standardCrossSection(profileId: RoadProfileId): CrossSection {
  const standard = widthStandard(profileId);
  const shoulderM = standard.leftShoulderWidthM;
  const laneWidthM = standard.laneWidthM;
  const lanes: LaneSpec[] =
    laneWidthM === undefined
      ? [
          {
            id: "shared",
            widthM: standard.carriagewayWidthM!,
            direction: "both",
            type: "shared",
          },
        ]
      : [
          {
            id: "forward",
            widthM: laneWidthM,
            direction: "forward",
            type: "driving",
          },
          {
            id: "backward",
            widthM: laneWidthM,
            direction: "backward",
            type: "driving",
          },
        ];
  const half =
    lanes.reduce((sum, lane) => sum + lane.widthM, 0) / 2 + shoulderM;
  return {
    pavedLeftM: half,
    pavedRightM: half,
    lanes,
    leftSide: [{ type: "shoulder", widthM: shoulderM }],
    rightSide: [{ type: "shoulder", widthM: shoulderM }],
    crownPercent: 2,
    superelevationPercent: 0,
  };
}

// Accepts already ordered sections, including closed rings: at total
// length a closed path wraps to its first section.
export function sectionAt(
  sections: readonly RoadSection[],
  s: number,
  closed = false,
): RoadSection | undefined {
  const end = sections.at(-1)?.endS;
  if (end === undefined || !Number.isFinite(s)) return undefined;
  if (closed && end > 0 && (s < 0 || s >= end)) {
    s = ((s % end) + end) % end;
  }
  // The last section starting at or before s: a surveyed ring has thousands.
  let lo = 0,
    hi = sections.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sections[mid].startS <= s) lo = mid + 1;
    else hi = mid;
  }
  const section = sections[lo - 1];
  return section &&
    (s < section.endS || (!closed && s === end && section.endS === end))
    ? section
    : undefined;
}

// Legacy offsets measured from the ring centre toward the hill.
// Distance runs northeast from the north bridge junction, opposite the ring.
export const ROUTE137_NORTH = legacy.route137North;

export function route137Section(d: number) {
  const p = ROUTE137_NORTH;
  const remaining = (t: number) => {
    const u = Math.max(0, Math.min(1, 1 - t));
    return u * u * (3 - 2 * u);
  };
  const expansion = remaining((d - p.wideToM) / p.taperM);
  const pavedLeftM =
    LEGACY_HALF_WIDTH + (p.wideEdgeM - LEGACY_HALF_WIDTH) * expansion;
  return {
    pavedLeftM,
    expansion,
    slabInnerM: LEGACY_HALF_WIDTH - p.slabOverlapM,
    edgeLineM:
      pavedLeftM -
      p.edgeInsetM +
      p.joinOffsetM * remaining((d - p.edgeStartM) / p.joinLengthM),
  };
}

// The taper is merging space, not a second usable lane until full width.
export function northApproach(base: CrossSection, d: number): CrossSection {
  const p = ROUTE137_NORTH;
  if (d < p.wideFromM || d >= p.wideToM + p.taperM) return base;
  const { pavedLeftM, expansion } = route137Section(d);
  const inner =
    base.lanes[0].widthM + (p.dividerM - base.lanes[0].widthM) * expansion;
  const full = d <= p.wideToM;
  const limit = full ? p.wideEdgeM - p.edgeInsetM : inner;
  const lanes: LaneSpec[] = [
    { ...base.lanes[0], widthM: inner },
    ...base.lanes.slice(1),
  ];
  if (full)
    lanes.unshift({
      id: "fujiyoshida",
      direction: "forward",
      type: "driving",
      widthM: limit - inner,
    });
  return {
    ...base,
    pavedLeftM,
    lanes,
    leftSide: [{ type: "paved-margin", widthM: pavedLeftM - limit }],
  };
}
