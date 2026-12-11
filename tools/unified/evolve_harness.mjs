// Node harness: load a body's committed stage fields and run evolve-core.
import fs from "node:fs";
import zlib from "node:zlib";
import path from "node:path";
export const VIEWER = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../anti-kytera/viewer");
export function loadBody(id) {
  const cfg = JSON.parse(fs.readFileSync(`${VIEWER}/worlds/${id}/config.json`, "utf8"));
  let base;
  if (id === "kasoku-sekai") base = `${VIEWER}/../results/`;
  else base = `${VIEWER}/worlds/${id}/stages/`;
  const S = JSON.parse(fs.readFileSync(`${base}display.json`, "utf8"));
  let buf = fs.readFileSync(base + (S.binary || "fields.bin"));
  if ((S.binary || "").endsWith(".gz")) buf = zlib.gunzipSync(buf);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const F = {};
  for (const [k, f] of Object.entries(S.fields)) F[k] = new ({ i16: Int16Array, u8: Uint8Array, f32: Float32Array }[f.dtype])(ab, f.offset, f.w * f.h);
  return { cfg, F };
}
