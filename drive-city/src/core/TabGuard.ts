import type { Engine } from './Engine';
import { t } from './I18n';

/**
 * One game page at a time (2026-11-30, 「我以前的资产有60多万，现在怎么变成两万了？」): every system keeps its state
 * in memory and writes it to localStorage when it changes, so two pages of the same browser overwrite each other -
 * an older page still holding ¥20,000 writes that back over the ¥600,000 the newer one earned, and the cloud save
 * takes it up. A page that starts says so on a BroadcastChannel; every older page stops: the loop, the sound, and
 * any write of a `drivecity.*` key, with a notice and a button to play there instead (a reload, which in turn stops
 * the other). Off in shot mode and with `?tabs=1` (probes that open several pages in one browser).
 */
let stale = false;
/** This page was superseded by another: it must not save anything. */
export const tabStale = (): boolean => stale;

export function installTabGuard(engine: Engine): void {
  const q = new URLSearchParams(location.search);
  if (q.has('shot') || q.get('tabs') === '1' || typeof BroadcastChannel === 'undefined') return;
  const id = Math.random().toString(36).slice(2);
  const ch = new BroadcastChannel('drivecity.tab');
  ch.onmessage = (e: MessageEvent<{ hi?: string }>) => { if (e.data?.hi && e.data.hi !== id) stop(); };
  ch.postMessage({ hi: id });

  function stop(): void {
    if (stale) return;
    stale = true;
    ch.close();
    const set = Storage.prototype.setItem, remove = Storage.prototype.removeItem;
    Storage.prototype.setItem = function (this: Storage, k: string, v: string) { if (this === localStorage && k.startsWith('drivecity.')) return; set.call(this, k, v); };
    Storage.prototype.removeItem = function (this: Storage, k: string) { if (this === localStorage && k.startsWith('drivecity.')) return; remove.call(this, k); };
    engine.stop();
    engine.start = () => {};   // a page still loading when the newer one opened
    engine.get<{ name: string; setMuted?(m: boolean): void }>('audio')?.setMuted?.(true);
    const d = document.createElement('div');
    d.style.cssText = 'position:fixed;inset:0;z-index:100000;display:flex;align-items:center;justify-content:center;background:rgba(10,10,12,.88);color:#f4f1e8;font:600 16px/1.7 system-ui,sans-serif;text-align:center;padding:24px';
    const box = document.createElement('div');
    box.style.maxWidth = '440px';
    const p = document.createElement('p');
    p.textContent = t('tab.taken');
    const b = document.createElement('button');
    b.textContent = t('tab.here');
    b.style.cssText = 'margin-top:12px;padding:12px 22px;border:0;border-radius:8px;background:#f2c230;color:#15151a;font:800 15px/1 system-ui,sans-serif;cursor:pointer';
    b.addEventListener('click', () => location.reload());
    box.append(p, b);
    d.append(box);
    document.body.append(d);
  }
}
