// PC 内の意味検索に使うモデル（ruri-v3-30m の 8 ビット版、37MB）を取ってくる。あって中身が正しければ何もしない。
//   npm run model
// 大きいので Git と Dropbox には入れず、%LOCALAPPDATA%\kotoemo\model に置く（環境変数 KOTOEMO_MODEL_DIR で変えられる）。
// 開発版のアプリとテストはここから読み、配布物には scripts/release.mjs が入れる。
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** モデルを替えたら、npm run data:vocab と npm run data:embed:local で data/ も作り直す */
const MODEL = {
  name: "ruri-v3-30m-int8.onnx",
  url: "https://huggingface.co/onnx-community/ruri-v3-30m-ONNX/resolve/1b41a27f31213fc55a9c4653c067770e39406408/onnx/model_int8.onnx",
  sha256: "bd07545fa4eb8e7765939536944da1138a7e61441d81633adfa1faf218df6bb1",
};
const DIR = process.env.KOTOEMO_MODEL_DIR ?? join(process.env.LOCALAPPDATA ?? join(homedir(), ".cache"), "kotoemo", "model");

export async function fetchChecked(url, sha256) {
  const res = await fetch(url, { signal: AbortSignal.timeout(300_000) });
  if (!res.ok) throw new Error(`取得できません（${res.status}）: ${url}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (hash(bytes) !== sha256) throw new Error(`中身が想定と違います: ${url}`);
  return bytes;
}

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** モデルの場所を返す。無いか壊れていれば取り直す */
export async function ensureModel() {
  const path = join(DIR, MODEL.name);
  if (existsSync(path) && hash(readFileSync(path)) === MODEL.sha256) return path;
  const bytes = await fetchChecked(MODEL.url, MODEL.sha256);
  mkdirSync(DIR, { recursive: true });
  writeFileSync(`${path}.part`, bytes);
  renameSync(`${path}.part`, path);
  return path;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) console.log(await ensureModel());
