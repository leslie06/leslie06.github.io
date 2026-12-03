import * as THREE from 'three';
import type { Engine, System } from '../core/Engine';
import type { CameraApi, DialogueApi, VehicleApi, VoiceApi, WorldApi } from '../game/Contracts';
import type { AudioApi } from '../audio';
import type { FxApi } from '../fx';
import { onLangChange, t } from '../core/I18n';
import { PathPilot, figureEight } from '../vehicle/Autopilot';
import { FIGURE8 } from '../world/Layout';
import { Hud } from './Hud';
import { TOUCH, TouchControls, touchPrefs } from './Touch';
import { fullscreen } from './Fullscreen';
import { L } from './lang';
import { Menu, type MenuState } from './Menu';
import { Minimap } from './Minimap';
import { MapScreen } from './MapScreen';
import { Boards } from './Boards';
import { Chapters } from './Chapters';
import { DailyPanel } from './Daily';
import type { DailyApi } from '../daily';
import { AccountPanel } from './Account';
import { formatPlaytime, readPlaytime, trackPlaytime } from './PlayTime';
import type { CloudApi } from '../online/Cloud';
import type { ChatApi } from '../online/Chat';
import { ChatPanel } from './ChatPanel';
import { FeedbackPanel } from './Feedback';
import { RoomPanel } from './RoomPanel';
import type { MultiplayerApi } from '../online/Multiplayer';
import type { FeedbackApi } from '../online/Feedback';
import type { PresenceApi } from '../online/Presence';
import type { DistrictApi } from '../district';
import { journalOf } from '../npc/Journal';
import { lowMemJustOn, steppedDownFrom } from '../core/Quality';
import { hudTip } from './HudMode';
import { SEEN_KEY, VERSION, WhatsNewPanel, versionLine } from './WhatsNew';
import { PersonaPick } from './PersonaPick';
import { personaPref } from '../player/Persona';

export interface UiApi extends System {
  state: MenuState;
  /** Title screen with the attract loop (the taxi drifting the figure-eight). */
  showTitle(): void;
  start(): void;
  /**
   * A first visit: straight into the city without the title (2026-10-23: 41% of first visits that reached the title left
   * there, half within 15 s), with a line of the controls. Sound and the mouse lock wait for the first click or key.
   */
  skipTitle(): void;
  pause(): void;
  /**
   * A screen of the game's own over the play (the garage): driving input off, the mouse free, the
   * touch pads hidden, the world still running. `false` goes back to driving (call it from a click
   * or key, which is what the pointer lock needs).
   */
  overlay(on: boolean): void;
}

/** A figure-eight drift pilot starting at the pad's crossing, for the title screen and the shots. */
export function attractPilot(): PathPilot {
  const per = 120;
  return new PathPilot(figureEight(FIGURE8.cx, FIGURE8.cz, FIGURE8.r, per), {
    speed: 13, lookahead: 10, closed: true,
    drift: { tap: 0.32, slip: 0.4, rekick: 0.2, entries: [6, per + 6], kickZones: [[16, per - 14], [per + 16, 2 * per - 14]] },
  });
}

export async function install(engine: Engine, container: HTMLElement): Promise<void> {
  const hud = new Hud(engine, container);
  if (TOUCH) engine.add(new TouchControls(engine, container));
  const menu = new Menu(engine, container);
  // 版本号和更新内容（ui/WhatsNew.ts）：标题和暂停界面的一行，点开是面板；没看过的这一版前面有红点
  const whatsNew = new WhatsNewPanel(container);
  const seenVersion = (): string | null => { try { return localStorage.getItem(SEEN_KEY); } catch { return null; } };
  const verLine = () => menu.setVersion(versionLine(), seenVersion() !== VERSION);
  menu.onWhatsNew = () => { whatsNew.show(); verLine(); };
  verLine();
  onLangChange(verLine);
  // The leaderboards, where there are any (the city).
  const boards = engine.get('leaderboard') ? new Boards(engine, container) : null;
  if (boards) menu.onBoards = () => boards.show();
  // The story's chapter select (campaign/), from the title and the pause screen: picking one starts (or resumes) the
  // game and the chapter; from the title it is the city's start too (the opening's adventure only sets up on it).
  const chapters = engine.get('campaign') ? new Chapters(engine, container, () => api.start()) : null;
  if (chapters) menu.onChapters = () => chapters.show();
  // 每日任务 (daily/, docs/gta-plan.md §15): the title's and the pause screen's line and button, and the 附近 panel's
  const dailyApi = engine.get<DailyApi>('daily');
  const daily = dailyApi ? new DailyPanel(engine, container, () => api.start()) : null;
  if (daily && dailyApi) { menu.onDaily = () => daily.show(); dailyApi.show = () => daily.show(); }
  const dailyLine = () => { if (dailyApi) menu.setDaily(dailyApi.line, dailyApi.open ? 3 - dailyApi.done : 0); };
  let dailyT = 0;
  // Accounts and the cloud save (online/Cloud.ts), from the title and the pause screen, where the server is on.
  const cloud = engine.get<CloudApi>('cloud');
  const account = cloud?.enabled ? new AccountPanel(engine, container, () => menu.setAccount(cloud.user)) : null;
  if (account && cloud) { menu.onAccount = () => account.show(); menu.setAccount(cloud.user); }
  // The in-game chat (online/Chat.ts): a button under the radar, new messages fading under it, Y to talk; in the game only.
  const chatApi = engine.get<ChatApi>('chat');
  const chat = chatApi?.enabled ? new ChatPanel(engine, hud.root, container, chatApi, () => api.state === 'playing') : null;
  chat?.setVisible(false);
  // Players' feedback (online/Feedback.ts), from the title and the pause screen.
  const feedback = engine.get('feedback') ? new FeedbackPanel(engine, container) : null;
  if (feedback) menu.onFeedback = () => feedback.show();
  // The developer's replies to it (2026-10-28): a count on the menu's button; a toast when one comes in during play.
  const fbApi = engine.get<FeedbackApi>('feedback');
  // The toast waits while a call or a line is on screen (on a phone the dialogue box covers it).
  let fbUnread = 0;
  const fbToast = (tries = 0) => {
    if (!fbApi?.unread) return;   // read meanwhile
    if ((engine.get<DialogueApi>('dialogue')?.busy || api.state !== 'playing') && tries < 60) { setTimeout(() => fbToast(tries + 1), 2000); return; }
    hud.toast(t('fb.toast'), 6);
  };
  fbApi?.listen(() => {
    menu.setFeedbackUnread(fbApi.unread);
    if (fbApi.unread > fbUnread && api.state === 'playing') fbToast();
    fbUnread = fbApi.unread;
  });
  // ...and once on going into the city if some came in before (the title's badge is easy to miss on a phone)
  engine.events.on('game:start', () => setTimeout(() => fbToast(1), 5000));
  // 和朋友联机 (online/Multiplayer.ts), from the title and the pause screen; the button says the room while in one.
  const mpApi = engine.get<MultiplayerApi>('mp');
  const rooms = mpApi ? new RoomPanel(engine, container, mpApi, () => { if (api.state === 'paused') api.start(); }) : null;
  if (rooms && mpApi) {
    menu.onFriends = () => rooms.show();
    mpApi.listen(() => menu.setRoom(mpApi.status === 'in' ? mpApi.room : null, mpApi.peers.length + 1));
  }
  // How many are playing (online/Presence.ts), on the title and pause screens.
  const presence = engine.get<PresenceApi>('presence');
  if (presence) presence.onChange = (n, d) => menu.setOnline(n, d);
  // 漂移练习场 (driftpark/, 2026-11-28): a page of its own, `?world=drift`; from there back to Beijing
  {
    const here = new URLSearchParams(location.search).get('world') ?? 'city';
    if (here === 'city' || here === 'drift') {
      menu.setWorldLabel(L(here === 'city' ? 'dp.enter' : 'dp.toCity'));
      menu.onWorld = () => { const u = new URL(location.href); if (here === 'city') u.searchParams.set('world', 'drift'); else u.searchParams.delete('world'); location.href = u.toString(); };
    }
  }
  engine.add(hud);
  // Radar and full-screen map (city only; before `api` so the map's Esc/Tab handling runs first).
  // `dc-radar` tells the HUD that the top-left corner is taken (the yard has no nav, no radar).
  let mapScreen: MapScreen | null = null;
  if (engine.get('nav')) { document.body.classList.add('dc-radar'); engine.add(new Minimap(engine, hud.root)); engine.add(mapScreen = new MapScreen(engine, container)); }
  // 快速前往 from the pause screen (travel/, docs/gta-plan.md §13): back into the game, the map open on its card
  if (mapScreen && engine.get('travel')) menu.onTravel = () => { api.start(); engine.input.exitLock(); mapScreen?.open({ travel: true }); };
  const v = () => engine.get<VehicleApi>('vehicle')!;
  const cam = () => engine.get<CameraApi>('camera')!;
  const world = engine.get<WorldApi>('world')!;
  let orbit = 0, stalled = 0;
  const startAttract = () => {
    const veh = v(), at = world.attract;
    if (at) {
      veh.reset({ x: at.start.x, y: world.spawn.y, z: at.start.z }, at.start.yaw);
      veh.autopilot = new PathPilot(at.path, { speed: at.speed, lookahead: at.drift ? 10 : 14, closed: at.closed, drift: at.drift });
    } else {
      veh.reset({ x: FIGURE8.cx, y: world.spawn.y, z: FIGURE8.cz }, Math.PI / 2);
      veh.autopilot = attractPilot();
    }
  };

  const attractCamera = (c: THREE.PerspectiveCamera, dt: number) => {
    orbit += dt * 0.12;
    const p = v().renderPos;
    c.position.set(p.x + Math.sin(orbit) * 11, p.y + 3.2, p.z + Math.cos(orbit) * 11);
    c.lookAt(p.x, p.y + 0.6, p.z);
    c.fov = 50; c.updateProjectionMatrix();
  };

  // the player's own play time (the pause screen, the account panel): counted while in the city
  trackPlaytime(engine, () => api.state === 'playing');

  let saidStepDown = false;
  const api: UiApi = {
    name: 'ui',
    state: 'title',
    showTitle() {
      api.state = 'title';
      menu.set('title');
      hud.setVisible(false); chat?.setVisible(false);
      const veh = v();
      veh.inputEnabled = false;
      startAttract();
      cam().override = attractCamera;
      engine.paused = false;
    },
    start() {
      boards?.hide(); chapters?.hide(); rooms?.hide(); daily?.hide(); whatsNew.hide();
      if (!cloud?.conflict) account?.hide();
      // a phone: full screen with this tap (ui/Fullscreen.ts; an iPhone has no such thing, and a probe's start() is no tap: refused, quietly)
      if (TOUCH && fullscreen.wanted) fullscreen.enter();
      engine.get<AudioApi>('audio')?.unlock();
      engine.get<VoiceApi>('voices')?.unlock();   // in the same click: three's audio shares the context
      const veh = v();
      if (api.state === 'title') {
        veh.autopilot = null;
        veh.reset({ x: world.spawn.x, y: world.spawn.y, z: world.spawn.z }, world.spawn.yaw);
        engine.get<FxApi>('fx')?.clear();
        cam().override = null;
        cam().snap();
        engine.events.emit('game:start', {});
      }
      api.state = 'playing';
      menu.set('playing');
      hud.setVisible(true); chat?.setVisible(true);
      // killed mid-game last time and the tier came down one (core/Quality.ts `stepDownAfterKill`): say so, once
      if (steppedDownFrom && !saidStepDown) {
        saidStepDown = true;
        hud.coach(t('quality.steppedDown', { from: t(`settings.q.${steppedDownFrom}` as 'settings.q.low'), to: t(`settings.q.${engine.quality.tier}` as 'settings.q.low') }), 9);
      }
      // killed on low last time: 省内存 is on now (core/Quality.ts), say so, once
      if (lowMemJustOn && !saidStepDown) { saidStepDown = true; hud.coach(t('quality.lowMemOn'), 10); }
      veh.inputEnabled = true;
      engine.paused = false;
      if (!TOUCH) engine.input.requestLock();
    },
    skipTitle() {
      if (api.state !== 'title') return;
      // a new player picks the lead first (ui/PersonaPick.ts): the pick's click starts the game, sound and all
      if (!personaPref.chosen && engine.get('player')) {
        menu.set('overlay');
        (personaPick ??= new PersonaPick(container)).open(() => { if (api.state === 'title') { api.start(); afterSkip(); } });
        return;
      }
      api.start();
      afterSkip();
    },
    overlay(on) {
      if (on) {
        if (api.state !== 'playing') return;
        api.state = 'overlay';
        menu.set('overlay');
        v().inputEnabled = false;
        engine.input.exitLock();
      } else if (api.state === 'overlay') api.start();
    },
    pause() {
      if (api.state !== 'playing') return;
      api.state = 'paused';
      chat?.close();
      // What there is to do and how far along it is: ramps, 兔儿爷, the best shift and combo.
      const jumps = engine.get<{ name: string; done: number; total: number }>('jumps'), rabbits = engine.get<{ name: string; found: number; total: number }>('collect');
      const checkins = engine.get<{ name: string; found: number; total: number }>('checkins'), trials = engine.get<{ name: string; medals: number; total: number }>('trials');
      const combo = engine.get<{ name: string; best: number }>('stunts');
      const journal = journalOf(engine);
      let taxiBest = 0;
      try { taxiBest = Number(localStorage.getItem('drivecity.taxi.best') ?? 0) || 0; } catch { /* private mode */ }
      const played = t('pause.playtime', { time: formatPlaytime(readPlaytime()) });
      // 南锣鼓巷 (district/): once anything has been done there
      const lane = engine.get<DistrictApi>('district')?.saved;
      const laneLine = lane && (lane.photos || lane.souvenirs || lane.danceBest) ? '\n' + t('nl.stats', { photos: lane.photos, souvenirs: lane.souvenirs, best: lane.danceBest }) : '';
      const estateLine = engine.get<{ name: string; line: string }>('estate')?.line;
      menu.setProgress(played + '\n' + (jumps && rabbits ? t('pause.progress', { j: jumps.done, jt: jumps.total, r: rabbits.found, rt: rabbits.total, c: checkins?.found ?? 0, ct: checkins?.total ?? 0, m: trials?.medals ?? 0, mt: (trials?.total ?? 0) * 3, taxi: taxiBest, combo: (combo?.best ?? 0).toLocaleString(), npc: journal.count, npct: journal.total }) : '') + laneLine + (estateLine ? '\n' + estateLine : ''));
      dailyLine();
      menu.set('paused');
      v().inputEnabled = false;
      engine.paused = true;
      engine.input.exitLock();
      engine.events.emit('game:pause', { paused: true });
    },
    update(dt) {
      const inp = engine.input.state;
      // the line on the title and the pause screen keeps up (the day turning, a cloud save coming in)
      if ((api.state === 'title' || api.state === 'paused') && (dailyT -= dt) <= 0) { dailyT = 1; dailyLine(); }
      // An open attract route (the city) loops back to its start when the taxi reaches the end.
      // It also restarts if the demo car is stuck (traffic in the way), so the title never sits still.
      const at = world.attract;
      const pilot = v().autopilot;
      stalled = api.state === 'title' && v().car.speed < 1 ? stalled + dt : 0;
      if (api.state === 'title' && at && ((!at.closed && pilot && pilot.index >= at.path.length - 4) || stalled > 4)) {
        stalled = 0;
        startAttract();
      }
      if (inp.pausePressed) {
        if (api.state === 'playing') api.pause();
        else if (api.state === 'paused') api.start();
      }
    },
  };
  let personaPick: PersonaPick | null = null;
  /** What a first visit gets once it is in (the controls' line; the first click's sound and mouse lock; full screen). */
  function afterSkip(): void {
    if (!steppedDownFrom && !lowMemJustOn) hud.coach(t(TOUCH ? (touchPrefs.autoGas ? 'title.touchAuto' : 'title.touch') : 'hud.coachKeys'), 14);
    // the browser lets sound start, and the mouse be captured, only from a click or a key
    const first = (e: Event) => {
      removeEventListener('pointerdown', first, true); removeEventListener('keydown', first, true);
      engine.get<AudioApi>('audio')?.unlock();
      engine.get<VoiceApi>('voices')?.unlock();
      if (!TOUCH && e.type === 'pointerdown' && e.target === engine.renderer.domElement && api.state === 'playing') engine.input.requestLock();
    };
    addEventListener('pointerdown', first, true); addEventListener('keydown', first, true);
    // A phone, full screen (ui/Fullscreen.ts): nobody tapped 进入城市, so the first finger lifted does it (the browser
    // takes a touch's end as the player's say-so, not its start).
    if (TOUCH && fullscreen.can) {
      const up = () => { removeEventListener('pointerup', up, true); if (fullscreen.wanted && api.state === 'playing') fullscreen.enter(); };
      addEventListener('pointerup', up, true);
    }
    // An iPhone's browser has no full screen: say once how to get it (the home screen icon), when the first minute's
    // other hints are over.
    if (TOUCH && !fullscreen.can && fullscreen.ios && !fullscreen.standalone) {
      let told = false;
      try { told = localStorage.getItem('drivecity.fstip') === '1'; } catch { /* private mode */ }
      if (!told) setTimeout(() => {
        if (api.state !== 'playing') return;
        hud.coach(t('title.fsIos'), 12);
        try { localStorage.setItem('drivecity.fstip', '1'); } catch { /* private mode */ }
      }, 40000);
    }
  }
  menu.onStart = () => api.start();
  if (mapScreen) hudTip(engine, () => api.state === 'playing', (text, secs) => hud.coach(text, secs));
  // Losing pointer lock (Esc, alt-tab) while driving pauses, as in any PC game.
  document.addEventListener('pointerlockchange', () => {
    if (!TOUCH && !document.pointerLockElement && api.state === 'playing' && !new URLSearchParams(location.search).has('nolock')) api.pause();
  });
  onLangChange(() => { document.title = t('title.name'); });
  document.title = t('title.name');
  engine.add(api);
  api.showTitle();
  // A player back for more (index.html saw a `drivecity.*` key before the game wrote any) who has not read this
  // version's notes: they open once on the title. A first visit (straight into the city) counts them as read.
  const returning = (window as { __stat?: { ret?: number } }).__stat?.ret === 1;
  if (!new URLSearchParams(location.search).has('shot') && seenVersion() !== VERSION) {
    if (!returning) { try { localStorage.setItem(SEEN_KEY, VERSION); } catch { /* private mode */ } verLine(); }
    else setTimeout(() => { if (api.state === 'title' && seenVersion() !== VERSION) menu.onWhatsNew?.(); }, 800);
  }
}
