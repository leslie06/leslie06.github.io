// 桌面图标（「添加到主屏幕」、安卓安装）：从 art/icon/source.png 生成 public/icon-512.png、icon-192.png、apple-touch-icon.png。
// 用户设计的图自带圆角，圆角外面是半透明的浅色边：按透明度抠出画面，圆角外用画面自己放大模糊后的颜色填满（系统自己切圆角，
// 留着浅色边的话图标四角会露白），再裁到画面的外框。node scripts/icon.mjs [源图]
import sharp from 'sharp';
import fs from 'node:fs';
const src = process.argv[2] ?? 'art/icon/source.png';
const { data, info } = await sharp(src).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const W = info.width, H = info.height;
// the picture is where the alpha is solid; its bounding box
let x0 = W, y0 = H, x1 = 0, y1 = 0;
const solid = Buffer.alloc(W * H * 4);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const i = (y * W + x) * 4, in_ = data[i + 3] > 160;
  solid[i] = data[i]; solid[i + 1] = data[i + 1]; solid[i + 2] = data[i + 2]; solid[i + 3] = in_ ? 255 : 0;
  if (in_) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
}
const whole = x0 === 0 && y0 === 0 && x1 === W - 1 && y1 === H - 1;
const raw = { raw: { width: W, height: H, channels: 4 } };
// (the shape's rim is a pale bevel, blended with the border: the mask is eaten in by ~10 px, so the rim goes to the fill)
const eaten = await sharp(solid, raw).extractChannel(3).blur(7).threshold(250).blur(1.2).raw().toBuffer();
const art = await sharp(solid, raw).removeAlpha().joinChannel(eaten, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer();
const m = 8, bw = x1 - x0 + 1 - 2 * m, bh = y1 - y0 + 1 - 2 * m;
// behind it: the middle of the picture, stretched over the whole square and blurred
const back = await sharp(art).extract({ left: x0 + 90, top: y0 + 90, width: x1 - x0 - 180, height: y1 - y0 - 180 }).resize(W, H, { fit: 'fill' }).blur(28).flatten({ background: '#14161c' }).png().toBuffer();
const full = await sharp(back).composite([{ input: art }]).flatten({ background: '#14161c' }).png().toBuffer();
const side = Math.min(bw, bh);
const square = await sharp(full).extract({ left: x0 + m + Math.floor((bw - side) / 2), top: y0 + m + Math.floor((bh - side) / 2), width: side, height: side }).png().toBuffer();
const out = async (n, file, palette) => { const b = await sharp(square).resize(n, n, { kernel: 'lanczos3' }).removeAlpha().png(palette ? { palette: true, quality: 95, compressionLevel: 9 } : { compressionLevel: 9 }).toBuffer(); fs.writeFileSync(file, b); return `${file} ${n}px ${(b.length / 1024).toFixed(0)} KB`; };
console.log(`source ${W}x${H}, picture ${x0},${y0}..${x1},${y1}${whole ? ' (the whole image)' : ''}, square ${side}`);
console.log(await out(512, 'public/icon-512.png', true));
console.log(await out(192, 'public/icon-192.png', false));
console.log(await out(180, 'public/apple-touch-icon.png', false));
