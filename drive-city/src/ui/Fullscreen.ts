/**
 * 手机上全屏玩（2026-12-02，用户发来手机截图：「页面只是在浏览器里面，不能放全屏」）。两条路：
 *   - 浏览器有全屏接口的（安卓的 Chrome、微信以外的大多数安卓浏览器、iPad、电脑）：点「进入城市」「继续」的那一下顺手进全屏，
 *     再把方向锁成横屏（只有全屏时能锁）。设置里「全屏：开 / 关」，记在这台设备上（`drivecity.fullscreen`，默认开）。
 *   - iPhone 没有这个接口（Safari 和 iPhone 上的 Chrome 都一样，只有视频能全屏）：唯一的办法是「添加到主屏幕」，从桌面图标
 *     打开就没有地址栏和工具栏（`manifest.webmanifest` 的 `display: fullscreen` 和 `apple-mobile-web-app-capable`）。
 *     标题和暂停页给一行提示（`title.fsIos`）；已经是从桌面图标打开的（`standalone`）不提示。
 *     **坑**：桌面图标打开的是另一份存储，浏览器里的存档不跟过去——要先登录账号（云存档），提示里写了。
 */
const KEY = 'drivecity.fullscreen';
type FsDoc = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => void };
type FsEl = HTMLElement & { webkitRequestFullscreen?: () => void };
const doc = (): FsDoc => document as FsDoc;

export const fullscreen = {
  /** The player's choice on this device (asked for on every start while it is on). */
  wanted: (() => { try { return localStorage.getItem(KEY) !== '0'; } catch { return true; } })(),
  /** This browser can put the page full screen (not an iPhone's). */
  get can(): boolean {
    if (typeof document === 'undefined') return false;
    const e = document.documentElement as FsEl;
    return !!(e.requestFullscreen || e.webkitRequestFullscreen) && (document.fullscreenEnabled ?? true) !== false;
  },
  get on(): boolean { return !!(document.fullscreenElement ?? doc().webkitFullscreenElement); },
  /** Opened from the home screen's icon: no browser bars to begin with. */
  get standalone(): boolean {
    if (typeof window === 'undefined') return false;
    return (navigator as Navigator & { standalone?: boolean }).standalone === true || matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
  },
  /** An iPhone or iPad's browser (an iPad says it is a Mac, with a touch screen). */
  get ios(): boolean {
    if (typeof navigator === 'undefined') return false;
    return /iPhone|iPod|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && (navigator.maxTouchPoints ?? 0) > 1);
  },
  /** Must be called from a tap or a key (the browser refuses otherwise: that is swallowed). */
  enter(): void {
    if (!this.can || this.on) return;
    const e = document.documentElement as FsEl;
    const lock = (): void => {
      const o = screen.orientation as (ScreenOrientation & { lock?: (o: string) => Promise<void> }) | undefined;
      try { o?.lock?.('landscape').catch(() => { /* not on this device */ }); } catch { /* not on this device */ }
    };
    try {
      if (e.requestFullscreen) e.requestFullscreen({ navigationUI: 'hide' }).then(lock, () => { /* refused */ });
      else { e.webkitRequestFullscreen?.(); lock(); }
    } catch { /* refused */ }
  },
  exit(): void {
    if (!this.on) return;
    try { if (document.exitFullscreen) void document.exitFullscreen().catch(() => { /* already out */ }); else doc().webkitExitFullscreen?.(); } catch { /* already out */ }
  },
  set(on: boolean): void {
    this.wanted = on;
    try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* private mode */ }
    if (on) this.enter(); else this.exit();
  },
};
