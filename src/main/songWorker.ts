// The song worker (round 2 review #7): measures a decoded song off the main process, so the window, the queue and
// everything else keep running. Gets the raw samples (transferred, not copied), answers with the measure or an error.
// Kept out of app.asar in the packaged app (package.json build.asarUnpack), so it loads as a plain file.

import { parentPort, workerData } from "node:worker_threads";
import { measureSamples } from "./songMeasure";

try {
  parentPort?.postMessage({ ok: true, value: measureSamples(new Uint8Array(workerData as ArrayBuffer)) });
} catch (err) {
  parentPort?.postMessage({ ok: false, message: (err as Error).message });
}
