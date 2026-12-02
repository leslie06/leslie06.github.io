// 我家的家具文件按区域拆成四份（2026-12-02，「第一次进游戏，房子几秒就建了，家具还是几十秒才加载出来」）：
// 院子 ext、车库 gar、一层 g、二层 u。House.ts 按人在哪先取哪份，眼前的家具不用等整个 5.6 MB。
//   node scripts/home/split-furn.mjs            （读 public/models/home/house.furn.glb 和 .m.glb，写 house.furn.<区>.glb / .m.glb）
// 不重新量化、不动贴图：读进来的就是 pack.mjs 打好的（量化过、meshopt 压过），只删别的区的节点，去掉没人用的贴图和网格，原样压回去。
// 哪间屋在哪个区看 src/home/house.json 的 rooms[*].zone；节点名是 `<屋>__furn`、`study__sv<n>`、`ext__furn`。
import fs from 'node:fs';
import { prune } from '@gltf-transform/functions';
import { createIO } from '../landmarks/lib.mjs';

const HOUSE = JSON.parse(fs.readFileSync('src/home/house.json', 'utf8'));
const zoneOf = (name) => { const room = name.split('__')[0]; return room === 'ext' ? 'ext' : HOUSE.rooms[room]?.zone; };
const ZONES = ['ext', 'gar', 'g', 'u'];
const dir = 'public/models/home/';
const tris = (doc) => doc.getRoot().listMeshes().reduce((n, m) => n + m.listPrimitives().reduce((k, p) => k + (p.getIndices()?.getCount() ?? 0) / 3, 0), 0);
const sizes = {};
for (const sfx of ['', '.m']) {
  const src = `${dir}house.furn${sfx}.glb`;
  let whole = 0, sum = 0;
  for (const zone of ZONES) {
    const io = await createIO();
    const doc = await io.read(src);
    whole = tris(doc);
    const kill = (n) => { for (const c of n.listChildren()) kill(c); n.dispose(); };
    for (const scene of doc.getRoot().listScenes()) for (const n of scene.listChildren()) {
      const z = zoneOf(n.getName());
      if (!z) throw new Error(`no zone for node "${n.getName()}"`);
      if (z !== zone) kill(n);
    }
    // keepAttributes: the second UV set is the lightmap's, and no texture in the file need use it
    await doc.transform(prune({ keepAttributes: true }));
    const dst = `${dir}house.furn.${zone}${sfx}.glb`;
    await io.write(dst, doc);
    const t = tris(doc); sum += t;
    sizes[`furn.${zone}${sfx}`] = fs.statSync(dst).size;
    console.log(`${dst}: ${(fs.statSync(dst).size / 1e6).toFixed(2)} MB, ${Math.round(t)} triangles, ${doc.getRoot().listTextures().length} textures, nodes ${doc.getRoot().listScenes()[0].listChildren().map((n) => n.getName()).join(' ')}`);
  }
  if (Math.round(sum) !== Math.round(whole)) throw new Error(`triangles: the parts have ${sum}, the whole ${whole}`);
  console.log(`${src}: ${(fs.statSync(src).size / 1e6).toFixed(2)} MB, ${Math.round(whole)} triangles = the four parts`);
}
console.log('sizes for House.ts SIZE:', JSON.stringify(sizes));
