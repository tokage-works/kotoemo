// リリースに使う値を確かめる（scripts/release.mjs と .github/workflows/release.yml で使う）。
//   node scripts/release-info.mjs [--tag v0.1.0] [--repository <URL>] [--notes <書き出す先>]
// 版は package.json（tauri.conf.json もここを読む）、説明は CHANGELOG.md の「## <版>」の節、
// リポジトリは src-tauri/Cargo.toml の repository（アプリが更新を取りに行く先）。食い違えば止める。
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const read = (path) => readFileSync(path, "utf8").replace(/\r\n?/g, "\n");

export function packageInfo() {
  const { version } = JSON.parse(read("package.json"));
  const cargo = read("src-tauri/Cargo.toml");
  const cargoVersion = /\[workspace\.package\]\nversion = "([^"]+)"/.exec(cargo)?.[1];
  const repository = /^repository = "([^"]+)"/m.exec(cargo)?.[1];
  if (cargoVersion !== version) throw new Error(`package.json の版 ${version} と Cargo.toml の版 ${cargoVersion} が違います`);
  if (!repository) throw new Error("src-tauri/Cargo.toml に repository がありません");
  const crate = /^velopack = "=([^"]+)"/m.exec(cargo)?.[1];
  const tool = JSON.parse(read(".config/dotnet-tools.json")).tools.vpk.version;
  if (crate !== tool) throw new Error(`velopack の版 ${crate} と vpk の版 ${tool} が違います`);
  return { version, repository };
}

export function writeNotes(version, path) {
  const section = read("CHANGELOG.md")
    .split(/^## /m)
    .find((s) => s.split("\n")[0].split(" ")[0] === version);
  const body = section?.slice(section.indexOf("\n")).trim();
  if (!body) throw new Error(`CHANGELOG.md に「## ${version}」の節が無いか、空です`);
  if (path) writeFileSync(path, `${body}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({
    options: { tag: { type: "string" }, repository: { type: "string" }, notes: { type: "string" } },
  });
  const { version, repository } = packageInfo();
  if (values.tag !== undefined && values.tag !== `v${version}`)
    throw new Error(`タグ ${values.tag} と版 ${version} が一致しません`);
  if (values.repository !== undefined && values.repository !== repository)
    throw new Error(`Cargo.toml の repository（${repository}）が ${values.repository} と違います`);
  writeNotes(version, values.notes);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\nrepository=${repository}\n`);
  console.log(`版 ${version}、リポジトリ ${repository}`);
}
