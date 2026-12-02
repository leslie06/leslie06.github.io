/**
 * 眼前的东西先下（2026-12-02，「第一次进游戏，房子几秒就建了，家具还是几十秒才加载出来」）。
 *
 * 第一次进游戏缓存是空的，进城后后台一直在下东西：路人的配音包（约 7 MB）、地标、人物模型和动作、照片贴图。玩家这时回家，
 * 5.6 MB 的家具文件和它们平分网速：限速 600 KB/s 量下来家具只分到约 150 KB/s，等了 41 秒（`.scratch/phone3/firsthome.mjs`）。
 *
 * 所以：玩家正对着、等着的东西（我家的外壳和家具）下载时 `hold()` 一下，后台的下载在**开始之前**先等 `idle()`——
 * 已经在路上的不打断，没开始的排到后面。走 `core/Retry.ts` 的下载（地标、人物、动作）自动等；配音包和照片贴图各自等。
 * 城市地块不等（那是脚下的路）。一次 hold 最多 `maxSecs` 秒，到时自己放开：文件下不下来也不能把后台卡死。
 */
let holds = 0;
let waiting: (() => void)[] = [];
const letGo = (): void => { if (holds > 0) return; const w = waiting; waiting = []; for (const f of w) f(); };

export const net = {
  /** Background downloads not yet begun wait from now until the returned function is called (once), or `maxSecs` pass. */
  hold(maxSecs = 45): () => void {
    holds++;
    let open = true;
    const release = (): void => { if (!open) return; open = false; clearTimeout(timer); holds--; letGo(); };
    const timer = setTimeout(release, maxSecs * 1000);
    return release;
  },
  get held(): boolean { return holds > 0; },
  /** For a background download, before it begins: resolves at once when nothing holds, else when the hold lets go. */
  idle(): Promise<void> { return holds > 0 ? new Promise<void>((r) => { waiting.push(r); }) : Promise.resolve(); },
};
