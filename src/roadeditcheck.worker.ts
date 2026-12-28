// judgeEdits off the main thread: the editor stays responsive while the road
// and its traffic are built again.
import { judgeEdits, type World } from "./roadeditcheck";
import type { RoadEdits } from "./roadeditsdata";

let world: World;
self.onmessage = (e: MessageEvent) => {
  if (e.data.world) return void (world = e.data.world);
  const { seq, data } = e.data as { seq: number; data: RoadEdits };
  try {
    self.postMessage({ seq, problems: judgeEdits(world, data) });
  } catch (error) {
    self.postMessage({ seq, error: String(error) });
  }
};
