// 选人卡片的照片：scripts/hero/portrait.py 渲出的 PNG -> public/models/characters/<persona>.portrait.webp（360x450，带透明）
//   node scripts/hero/portrait.mjs .scratch/persona/chenye.png .scratch/persona/heroine.png
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
const dir = 'public/models/characters';
fs.mkdirSync(dir, { recursive: true });
for (const f of process.argv.slice(2)) {
  const out = path.join(dir, `${path.basename(f, '.png')}.portrait.webp`);
  await sharp(f).resize(360, 450).webp({ quality: 82, alphaQuality: 90 }).toFile(out);
  console.log(out, `${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
}
