// Web Worker for the long-term change models (evolve-core.js): keeps the
// page responsive and reports progress. Cancelling terminates the worker
// (a synchronous run cannot read a "stop" message), so a cancelled or failed
// run returns nothing and the page keeps whatever it showed before.
import { runEnvironment } from "./evolve-core.js";

self.onmessage = (e) => {
  const msg = e.data;
  if (msg.type !== "run") return;
  const id = msg.id;
  let lastPost = 0;
  try {
    const result = runEnvironment(msg.input, (f) => {
      const now = Date.now();
      if (now - lastPost > 150) { lastPost = now; self.postMessage({ type: "progress", id, f }); }
    });
    const transfer = [result.bed, result.iceH, result.iceKind].filter(Boolean).map((a) => a.buffer);
    self.postMessage({ type: "done", id, result }, transfer);
  } catch (err) {
    self.postMessage({ type: "error", id, message: String((err && err.message) || err) });
  }
};
