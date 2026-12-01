// 我家的 glb（scripts/blender/home/*.py 导出的）→ 游戏用的：贴图转 WebP（外壳的地板墙面 1024，家具 512）、meshopt、去重。
//   node scripts/home/pack.mjs in.glb public/models/home/<name>.glb
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { dedup, meshopt, prune, textureCompress } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import { createIO } from '../landmarks/lib.mjs';

const [, , src, dst, mode] = process.argv;
// --phone：手机用的那份（House.ts 在触屏设备上取 house.m.glb）：图集边长减半，外壳 512，零散的 256。
// 电脑那份的贴图在显卡里约 350 MB，iPhone 的网页本来就贴着内存上限，一到家就被系统杀掉（2026-12-01）。
const phone = mode === '--phone';
const CAP = phone ? { shell: 512, furn: 256 } : { shell: 1024, furn: 512 };
const io = await createIO();
const doc = await io.read(src);
// which textures the shell uses (floors, walls: seen close and tiled), and the furniture's atlases (one image a zone,
// in the lightmap's layout: kept whole); the rest are single pieces (the yard's furniture, cut-out leaves)
const big = new Set(), atlas = new Set();
for (const mesh of doc.getRoot().listMeshes()) {
  for (const p of mesh.listPrimitives()) {
    const m = p.getMaterial(), t = m?.getBaseColorTexture();
    if (!t) continue;
    if (/^furnatlas/.test(m.getName())) atlas.add(t);
    else if (/^shell|__shell|^ext$|^ext_\d/i.test(mesh.getName()) && !/^ext__furn/.test(mesh.getName())) big.add(t);
  }
}
let i = 0;
for (const t of doc.getRoot().listTextures()) t.setName(`${atlas.has(t) ? 'atlas' : big.has(t) ? 'shell' : 'furn'}_${i++}`);
if (phone) for (const t of atlas) { const [w, h] = t.getSize(); t.setImage(await sharp(t.getImage()).resize(w >> 1, h >> 1).png().toBuffer()).setMimeType('image/png'); }
await doc.transform(
  // keepAttributes: the second UV set is the lightmap's, and no texture in the file need use it
  dedup(), prune({ keepAttributes: true }),
  textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [4096, 4096], quality: 84, pattern: /^atlas_/ }),
  textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [CAP.shell, CAP.shell], quality: 82, pattern: /^shell_/ }),
  textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [CAP.furn, CAP.furn], quality: 80, pattern: /^furn_/ }),
  meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
);
fs.mkdirSync(path.dirname(dst), { recursive: true });
await io.write(dst, doc);
const tris = doc.getRoot().listMeshes().reduce((n, m) => n + m.listPrimitives().reduce((k, p) => k + (p.getIndices()?.getCount() ?? 0) / 3, 0), 0);
console.log(`${dst}: ${(fs.statSync(dst).size / 1e6).toFixed(2)} MB, ${Math.round(tris)} triangles, ${doc.getRoot().listMaterials().length} materials, ${doc.getRoot().listTextures().length} textures`);
