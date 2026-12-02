// Build and copy the game into the GitHub Pages site next door (ai-games/bcity, served at /bcity/).
// Photo textures are shrunk for the web: the loader downsizes at runtime anyway, and a visitor
// should not download 65 MB to drive down Chang'an Avenue. macOS only (uses sips).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist');
const out = path.resolve(root, '..', 'bcity');
const MAX = 1024, QUALITY = 62;
/** Maps nobody reads on the web build: ao barely shows on tiling ground, disp is never requested. */
const DROP = ['arm', 'ao', 'disp'];
/** Only the colour map needs full size; normals and roughness hold up at half. */
const HALF = ['normal', 'rough'];

const mb = (p) => {
  let n = 0;
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); e.isDirectory() ? walk(f) : (n += fs.statSync(f).size); } };
  walk(p);
  return (n / 1048576).toFixed(1);
};

// 更新内容（2026-12-02，「在后台保存每次更新的内容」）：src/ui/changelog.json 最前面那条是这次发布。它的版本号要比线上那版
// （git 里提交过的 bcity/version.json）大：没写这次的更新内容就不让发布。本地连发两次、中间没推送，同一个版本可以重发。
const releases = JSON.parse(fs.readFileSync(path.join(root, 'src/ui/changelog.json'), 'utf8'));
const top = releases[0];
const order = (v) => { const [a, b] = String(v).split('.').map(Number); return a * 1e6 + b; };
let liveV = null;
try { liveV = JSON.parse(execFileSync('git', ['show', 'HEAD:bcity/version.json'], { cwd: path.resolve(root, '..'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })).v; } catch { /* the first release with a version */ }
if (!top?.v || !top.zh?.length || !top.en?.length) throw new Error('src/ui/changelog.json：最前面那条要有版本号 v、中文 zh 和英文 en');
if (liveV && order(top.v) <= order(liveV)) {
  console.error(`\n这次发布的更新内容还没写：线上是 v${liveV}，src/ui/changelog.json 最前面也是 v${top.v}。\n在最前面加一条 v${liveV.split('.')[0]}.${Number(liveV.split('.')[1]) + 1}（日期、给玩家看的中文和英文几句），再发布。\n`);
  process.exit(1);
}
console.log(`发布 v${top.v}（线上 ${liveV ? 'v' + liveV : '还没有版本号'}）`);

execFileSync('npm', ['run', 'build'], { cwd: root, stdio: 'inherit' });
// The last deploy's program files stay one more round. Pages caches index.html for up to 10 minutes, so a visitor can
// get the old page after a deploy, and it asks for the old hashed bundles: deleted, the game died on a 404 before the
// loading bar moved (2026-10-18, the funnel's 「资源下载失败」 on index-VEDhqTrW.js). `deploy-assets.json` lists a
// deploy's own files, so only one generation is carried, not every one since.
const assetsOut = path.join(out, 'assets'), genFile = path.join(out, 'deploy-assets.json');
const carried = new Map();
if (fs.existsSync(assetsOut)) {
  const mine = fs.existsSync(genFile) ? JSON.parse(fs.readFileSync(genFile, 'utf8')) : fs.readdirSync(assetsOut);
  for (const f of mine) { const p = path.join(assetsOut, f); if (fs.existsSync(p)) carried.set(f, fs.readFileSync(p)); }
}
// 线上那一版也留着（2026-10-18）：本地连着部署两次、中间没推送时，「上一次部署」是没上线的那次，线上页面正在用的
// 程序文件就被当成上上版删了。线上的 = git 里提交过的 bcity/deploy-assets.json，文件从 git 里取。
try {
  const repo = path.resolve(root, '..');
  const live = JSON.parse(execFileSync('git', ['show', 'HEAD:bcity/deploy-assets.json'], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  for (const f of live) if (!carried.has(f)) {
    try { carried.set(f, execFileSync('git', ['show', `HEAD:bcity/assets/${f}`], { cwd: repo, maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] })); } catch { /* not committed */ }
  }
} catch { /* no git history for bcity */ }
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(dist, out, { recursive: true });
fs.writeFileSync(genFile, JSON.stringify(fs.readdirSync(assetsOut)));
// 这次的版本（下次发布拿它比：见上面）
fs.writeFileSync(path.join(out, 'version.json'), JSON.stringify({ v: top.v, date: top.date }) + '\n');
let kept = 0;
for (const [f, b] of carried) if (!fs.existsSync(path.join(assetsOut, f))) { fs.writeFileSync(path.join(assetsOut, f), b); kept++; }
if (kept) console.log(`kept ${kept} files of the last deploy in assets/ for cached pages`);
const before = mb(out);

// Shrink the textures and drop the maps the loader never asks for.
const texDir = path.join(out, 'textures');
if (fs.existsSync(texDir)) {
  for (const set of fs.readdirSync(texDir)) {
    const dir = path.join(texDir, set);
    if (!fs.statSync(dir).isDirectory()) continue;
    const manifestPath = path.join(dir, 'manifest.json');
    if (fs.existsSync(manifestPath)) {
      const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      for (const k of DROP) {
        if (!m.maps?.[k]) continue;
        fs.rmSync(path.join(dir, m.maps[k]), { force: true });
        delete m.maps[k];
      }
      m.res = `${MAX}`;
      fs.writeFileSync(manifestPath, JSON.stringify(m));
    }
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.jpg')) continue;
      const size = HALF.includes(f.replace('.jpg', '')) ? MAX / 2 : MAX;
      execFileSync('sips', ['-Z', String(size), '-s', 'formatOptions', String(QUALITY), path.join(dir, f)], { stdio: 'ignore' });
    }
  }
}
// The site's anonymous play stats (stats/apply.mjs) live in each game's index.html, and the copy
// above replaced ours, so every deploy since 2026-09-17 had shipped bcity without them - no data at
// all on how long anyone played. Put them back, following the site: the endpoint the site's own
// index.html reports to, and nothing if stats are switched off there (`apply.mjs --off`).
const site = fs.readFileSync(path.resolve(root, '..', 'index.html'), 'utf8');
const api = site.match(/const API = '([^']+)', GAME = 'index'/)?.[1];
if (api && !api.includes('STATS-ENDPOINT')) execFileSync('node', [path.resolve(root, '..', 'stats', 'apply.mjs'), api, 'bcity'], { stdio: 'inherit' });
else console.log('stats are off on the site: bcity deployed without them');
console.log(`deployed to ${out}: ${before} MB -> ${mb(out)} MB`);

// 国内镜像（2026-10-18）：同一份构建传到阿里云服务器的 /srv/bcity（Caddy 在 https://stats.fishai.asia/bcity/
// 提供，见 docs/notes/hosting-phones.md），中国时区的玩家从那儿下载（index.html 开头的 <base>）。要在推送 GitHub
// 之前传完：新的 index.html 一上线就会去镜像取新文件。--delete 和本地的 bcity 对齐，上一版的程序文件上面已经留着。
// NO_MIRROR=1 跳过（例如没有服务器的 ssh 权限），这时国内玩家取不到新文件会自动换回 GitHub。
if (process.env.NO_MIRROR) console.log('NO_MIRROR: 没有同步国内镜像');
else {
  const host = 'root@47.95.248.104';
  const t0 = Date.now();
  // 不带 -t、按内容比（--checksum）：内容没变的文件服务器上原样不动，修改时间不变，Caddy 的 ETag（按修改时间和大小算）
  // 也就不变，玩家浏览器里缓存的那份还作数。原来用 -a：本地每次发布都重写一遍文件，修改时间全变成发布时刻，镜像上所有文件
  // 的 ETag 跟着变，每发布一次所有玩家的缓存全部作废（2026-12-02，「现在看不到我家了，只有一条黑线」：房子 6.2 MB 重新下了二十多秒）。
  execFileSync('rsync', ['-rlpz', '--checksum', '--delete', `${out}/`, `${host}:/srv/bcity/`], { stdio: 'inherit' });
  execFileSync('ssh', [host, 'chmod -R a+rX /srv/bcity'], { stdio: 'inherit' });
  console.log(`国内镜像已同步（${((Date.now() - t0) / 1000).toFixed(0)} 秒）`);
}

// 后台存一份更新记录（统计服务器的 rel 表，看板里「更新记录」）：整张表 POST 一遍，有就改、没有就加。服务器连不上不挡发布，
// 下次发布会补上。密钥在 stats/.dash-key（不在仓库里）。
{
  const keyFile = path.resolve(root, '..', 'stats', '.dash-key');
  const base = api && !api.includes('STATS-ENDPOINT') ? new URL(api).origin : null;
  if (!base || !fs.existsSync(keyFile)) console.log('更新记录没存到后台：没有统计服务器的地址或密钥');
  else {
    const key = fs.readFileSync(keyFile, 'utf8').trim();
    try {
      const r = await fetch(`${base}/rel/put?k=${encodeURIComponent(key)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ game: 'bcity', list: releases }), signal: AbortSignal.timeout(20000) });
      const j = await r.json().catch(() => ({}));
      console.log(r.ok ? `更新记录已存到后台（${j.n} 条，最新 v${top.v}）` : `更新记录没存上：${r.status} ${JSON.stringify(j)}（下次发布会补上）`);
    } catch (e) { console.log(`更新记录没存上：${e.message}（下次发布会补上）`); }
  }
}
