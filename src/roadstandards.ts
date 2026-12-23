import structure from "./road-data/jp-road-structure.json" with { type: "json" };
import markings from "./road-data/jp-road-markings.json" with { type: "json" };
import trafficControl from "./road-data/jp-traffic-control.json" with { type: "json" };

// The catalogue contains source-backed reference values, not the dimensions
// of any particular existing road in Kawaguchiko.
export const JP_ROAD_STRUCTURE = structure;
export const JP_ROAD_MARKINGS = markings;
export const JP_TRAFFIC_CONTROL = trafficControl;

export type RoadProfileId = keyof typeof structure.widths;
export type DesignSpeedKph = 20 | 30 | 40 | 50 | 60;
export type WidthStandard = {
  laneWidthM?: number;
  exceptionLaneWidthM?: number[];
  carriagewayWidthM?: number;
  exceptionCarriagewayWidthM?: number;
  leftShoulderWidthM: number;
  exceptionLeftShoulderWidthM?: number;
};

export function widthStandard(id: RoadProfileId): WidthStandard {
  return structure.widths[id];
}

export function alignmentStandard(speed: DesignSpeedKph) {
  return structure.alignment[speed];
}
