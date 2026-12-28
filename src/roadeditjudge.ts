// Asks the worker to check road widths; the answers to older questions are
// dropped.
import type { World } from "./roadeditcheck";
import type { RoadEdits } from "./roadeditsdata";
import type { Problem } from "./roadedits";

export function judge(world: World) {
  const worker = new Worker(
    new URL("./roadeditcheck.worker.ts", import.meta.url),
    { type: "module" },
  );
  worker.postMessage({ world });
  let seq = 0;
  let waiting:
    | { seq: number; done(p: Problem[]): void; fail(e: Error): void }
    | undefined;
  worker.onmessage = (e) => {
    if (e.data.seq !== waiting?.seq) return;
    if (e.data.error) waiting!.fail(new Error(e.data.error));
    else waiting!.done(e.data.problems);
  };
  worker.onerror = (e) => waiting?.fail(new Error(e.message));
  return {
    ask: (data: RoadEdits) =>
      new Promise<Problem[]>((done, fail) => {
        waiting = { seq: ++seq, done, fail };
        worker.postMessage({ seq, data });
      }),
    close: () => worker.terminate(),
  };
}
