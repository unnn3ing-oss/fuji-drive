// Run from the project root. OSM reference line, not the painted centre.
import { writeFileSync } from "node:fs";
import { rampProfile } from "./ramp-profile.mjs";
const rows = rampProfile
  .filter((p) => p.s >= 64 && p.s <= 208)
  .map(({ s, x, z, height }) => {
    if (!Number.isFinite(height)) throw Error("Missing ramp height at " + s);
    return [s, x, z, Number((height - 0.03).toFixed(4))];
  });
writeFileSync(
  "src/road-data/ramp.json",
  JSON.stringify(rows).replaceAll("],[", "],\n[") + "\n",
);
