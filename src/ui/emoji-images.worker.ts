// 絵文字を画像に描く。約 1,700 個で数秒かかるので、画面を止めないように別のスレッドで動かす。
import flags from "country-flag-emoji-polyfill/dist/TwemojiCountryFlags.woff2?url";
import type { DrawJob, Drawn } from "./emoji-images";

const FLAG_FAMILY = "Twemoji Country Flags";

self.onmessage = async ({ data }: MessageEvent<DrawJob>) => {
  const { fonts } = self as unknown as { fonts: FontFaceSet };
  const face = new FontFace(FLAG_FAMILY, `url(${flags})`, { unicodeRange: data.flagRange });
  fonts.add(face);
  await face.load();
  const { box, columns } = data;
  for (const { index, chars } of data.sheets) {
    // 描いた後に読み出すので、GPU は使わない
    const canvas = new OffscreenCanvas(box * columns, box * columns);
    const g = canvas.getContext("2d", { willReadFrequently: true });
    if (!g) return;
    g.font = `${data.font}px "${FLAG_FAMILY}", "Segoe UI Emoji"`;
    g.textAlign = "center";
    // 文字で表示したときと同じ高さに置く（line-height: 1 の行を、マスの中央に置いたとき）
    const m = g.measureText("😀");
    const ascent = Math.round(m.fontBoundingBoxAscent);
    const descent = Math.round(m.fontBoundingBoxDescent);
    const baseline = Math.round((box + ascent - descent) / 2);
    for (const [i, char] of chars.entries()) {
      const x = (i % columns) * box;
      const y = Math.floor(i / columns) * box;
      g.save();
      g.beginPath();
      g.rect(x, y, box, box);
      g.clip();
      g.fillText(char, x + box / 2, y + baseline);
      g.restore();
    }
    const drawn: Drawn = { index, blob: await canvas.convertToBlob() };
    self.postMessage(drawn);
  }
  self.postMessage(null);
};
