import './core/Polyfill';
import { Engine } from './core/Engine';
import { t } from './core/I18n';
import { installTabGuard } from './core/TabGuard';
import { afterTitle, boot as bootBar } from './core/Boot';
import { installShotMode, shotMode } from './debug/ShotMode';
import { Diagnostics } from './debug/Diagnostics';
import { registerPoses } from './debug/ShotPoses';
import * as render from './render';
import * as weather from './weather';
import * as world from './world';
import * as driftpark from './driftpark';
import * as city from './city';
import * as mountain from './mountain';
import * as airport from './airport';
import { installGround as airportGround } from './airport/Ground';
import { registerCityPoses } from './city/Poses';
import { registerTrafficPoses } from './traffic/Poses';
import * as vehicle from './vehicle';
import { readyBodies, type BodySource } from './vehicle/Bodies';
import * as player from './player';
import * as damage from './damage';
import * as traffic from './traffic';
import * as roadFeel from './traffic/RoadFeel';
import * as parking from './parking';
import * as standers from './people/Standers';
import * as people from './people';
import * as combat from './combat';
import { registerPeoplePoses } from './people/Poses';
import { registerCharacterPoses } from './character/Poses';
import * as nav from './nav';
import { registerNavPoses } from './nav/Poses';
import * as police from './police';
import { installAircraft } from './aircraft';
import { registerPolicePoses } from './police/Poses';
import { registerVehiclePoses } from './vehicle/Poses';
import * as missions from './missions';
import { registerMissionPoses } from './missions/Poses';
import * as races from './races';
import * as stunts from './stunts';
import * as garage from './garage';
import * as intro from './intro';
import * as collect from './collect';
import * as checkin from './checkin';
import * as trials from './trials';
import * as events from './events';
import * as npc from './npc';
import * as life from './life';
import * as contacts from './contacts';
import * as dialogue from './dialogue';
import * as story from './story';
import * as adventure from './adventure';
import * as district from './district';
import * as street from './street';
import * as favours from './favours';
import * as errands from './errands';
import * as metro from './travel/Metro';
import * as ride from './travel/Ride';
import * as resume from './resume';
import * as tollPlazas from './city/visual/TollPlazas';
import * as bridgeNames from './city/visual/BridgeNames';
import * as steam from './city/visual/Steam';
import * as roofSigns from './city/visual/RoofSigns';
import * as infoBoards from './city/visual/InfoBoards';
import * as busLanes from './city/visual/BusLanes';
import * as antiGlare from './city/visual/AntiGlare';
import * as hutongWires from './city/visual/HutongWires';
import * as ledScreens from './city/visual/LedScreens';
import * as soundWalls from './city/visual/SoundWalls';
import * as junctionGrid from './city/visual/JunctionGrid';
import * as funnel from './online/Funnel';
import * as leaderboard from './online/Leaderboard';
import * as feedback from './online/Feedback';
import * as presence from './online/Presence';
import * as promo from './online/Promo';
import * as mp from './online/Multiplayer';
import * as roomPlay from './online/RoomPlay';
import * as roomRide from './online/RoomRide';
import * as roomFeats from './online/RoomFeats';
import * as cloud from './online/Cloud';
import * as chat from './online/Chat';
import * as campaign from './campaign';
import * as underground from './underground';
import * as park from './park';
import { registerParkPoses } from './park/Poses';
import * as home from './home';
import * as travel from './travel';
import * as lightup from './lightup';
import * as estate from './estate';
import * as daily from './daily';
import { registerHomePoses } from './home/Poses';
import { registerRacePoses } from './races/Poses';
import { registerTitlePose } from './ui/TitlePose';
import * as fx from './fx';
import * as audio from './audio';
import * as voices from './voice';
import * as ui from './ui';

/**
 * Nothing of the game's in this browser's storage yet (index.html's test for the funnel's `ret`, made before any
 * script ran): skip the title and go straight into the city (`UiApi.skipTitle`). `?title=1` keeps the title, `?title=0` skips it.
 */
function firstVisit(): boolean {
  const q = new URLSearchParams(location.search).get('title');
  if (q === '0') return true;
  if (q === '1') return false;
  // index.html's own test, made before any script ran (a module may save something as it loads)
  const stat = (window as unknown as { __stat?: { ret?: number } }).__stat;
  if (stat) return !stat.ret;
  try {
    for (let i = 0; i < localStorage.length; i++) if (localStorage.key(i)?.startsWith('drivecity.')) return false;
  } catch { return false; }
  return true;
}

/**
 * Boot order: render -> world (yard or city) -> vehicle -> player (camera, on foot) -> traffic -> people -> fx -> audio -> ui.
 * A module's install may only `engine.get` modules earlier in this list.
 */
async function boot() {
  funnel.stat.mark('js');
  const skipTitle = firstVisit();
  const container = document.getElementById('app')!;
  const loading = document.getElementById('loading');
  if (loading) loading.querySelector('b')!.textContent = t('title.loading');
  const engine = new Engine(container);
  // one game page at a time: an older page stops and saves nothing (core/TabGuard.ts)
  installTabGuard(engine);
  // The Blender car bodies are their own chunks (~1.3 MB gzipped): fetched alongside the physics, render and city
  // setup, needed from the vehicle on (and by the yard's parked coach). Awaiting them before the city serialised
  // the two downloads: +12 s to playable at 500 KB/s.
  // The saloon and the wheels before the world, and the body of the player's saved car (the garage's or
  // the one parked at home); the other bodies after the spawn's tiles (below).
  const savedBodies = () => {
    const out: BodySource[] = [];
    for (const [key, pick] of [['drivecity.garage.v1', (j: { body?: string }) => j.body], ['drivecity.home.v1', (j: { car?: { body?: string } }) => j.car?.body]] as const) {
      try { const b = (pick as (j: unknown) => string | undefined)(JSON.parse(localStorage.getItem(key) ?? 'null') ?? {}); if (b && b !== 'sedan' && ['hatch', 'suv', 'mpv', 'bus', 'truck', 'coupe', 'limo', 'super', 'ae86'].includes(b)) out.push(b as BodySource); } catch { /* no save */ }
    }
    return out;
  };
  const saved = savedBodies();
  const bodies = readyBodies(shotMode ? undefined : ['sedan', 'wheels', ...saved]);
  const cloudReady = cloud.boot();
  bootBar.stage(0.27, 0.55, 'boot.engine', 16);
  await engine.physics.init();
  await render.install(engine);
  await weather.install(engine);
  // Central Beijing from OSM by default; ?world=yard is the M0 driving-school yard (handling sandbox).
  const worldName = new URLSearchParams(location.search).get('world') ?? 'city';
  if (worldName === 'city') await city.install(engine); else if (worldName === 'drift') { await readyBodies(); await driftpark.install(engine); } else { await readyBodies(); await world.install(engine); }
  // the roads and hills west of the city (mountain/): fetched when the camera comes near them
  if (worldName === 'city') mountain.install(engine);
  // 首都机场（airport/）：跑道上的漆等，开近了才取 airfield.json
  if (worldName === 'city') airport.install(engine);
  // a logged-in player's newer cloud save, before any system reads its save (the vehicle on); started alongside the
  // city, so it has usually answered by now
  await cloudReady;
  bootBar.stage(0.96, 0.97, 'boot.cars', 2);
  await bodies;
  // the cloud save's own car may be a body not fetched yet
  const later = savedBodies().filter((b) => !saved.includes(b));
  if (later.length) await readyBodies(later);
  // the rest of the bodies once the title is up (traffic adds their cars as they arrive)
  void afterTitle.then(() => readyBodies());
  bootBar.stage(0.97, 0.995, 'boot.world', 2);
  await vehicle.install(engine);
  await player.install(engine);
  await damage.install(engine);
  if (worldName === 'city') { await traffic.install(engine); roadFeel.install(engine); tollPlazas.install(engine); bridgeNames.install(engine); steam.install(engine); roofSigns.install(engine); infoBoards.install(engine); busLanes.install(engine); antiGlare.install(engine); hutongWires.install(engine); ledScreens.install(engine); soundWalls.install(engine); junctionGrid.install(engine); await parking.install(engine); await people.install(engine); standers.install(engine); await dialogue.install(engine); await combat.install(engine); }
  // 首都机场空侧的勤务车、登机梯车跳台（要 traffic 的 addExternalCars）
  if (worldName === 'city') airportGround(engine);
  if (worldName === 'city') await nav.install(engine);
  if (worldName === 'city') await travel.install(engine);
  if (worldName === 'city') lightup.install(engine);
  if (worldName === 'city') await estate.install(engine);
  if (worldName === 'city') { await police.install(engine); installAircraft(engine); await missions.install(engine); await races.install(engine); await park.install(engine); await home.install(engine); await garage.install(engine); await underground.install(engine); await stunts.install(engine); await collect.install(engine); await checkin.install(engine); await trials.install(engine); await intro.install(engine); await events.install(engine); await npc.install(engine); await life.install(engine); await contacts.install(engine); leaderboard.install(engine); await story.install(engine); campaign.install(engine); }
  if (worldName === 'city') await adventure.install(engine);
  if (worldName === 'city') await district.install(engine);
  if (worldName === 'city') street.install(engine);
  if (worldName === 'city') metro.install(engine);
  if (worldName === 'city') ride.install(engine);
  if (worldName === 'city') favours.install(engine);
  if (worldName === 'city') errands.install(engine);
  if (worldName === 'city') resume.install(engine);
  await fx.install(engine);
  await audio.install(engine);
  if (worldName === 'city') await voices.install(engine);
  feedback.install(engine);
  presence.install(engine);
  if (worldName === 'city') promo.install(engine);
  if (worldName === 'city') mp.install(engine);
  cloud.install(engine);
  if (worldName === 'city') funnel.install(engine);
  if (worldName === 'city') chat.install(engine);
  if (worldName === 'city') daily.install(engine);
  await ui.install(engine, container);
  // 漂移练习场's panel, menu and readings: after ui, whose state it follows
  if (worldName === 'drift') driftpark.installPlay(engine, container);
  // things to do together in a room (online/RoomPlay.ts): after ui, whose HUD its button sits in
  if (worldName === 'city' && engine.get('mp')) { roomPlay.install(engine); roomRide.install(engine); roomFeats.install(engine); }
  if (worldName === 'city') { registerCityPoses(); registerTrafficPoses(); registerPeoplePoses(); registerCharacterPoses(); registerNavPoses(); registerPolicePoses(); registerVehiclePoses(); registerMissionPoses(); registerRacePoses(); registerParkPoses(); registerHomePoses(); registerTitlePose(); } else if (worldName !== 'drift') registerPoses();
  engine.resize();
  (window as unknown as { drivecity?: Engine }).drivecity = engine;
  engine.add(new Diagnostics(engine, container));
  engine.events.on('renderer:contextlost', () => {
    const d = document.createElement('div');
    d.style.cssText = 'position:fixed;inset:auto 0 0 0;padding:14px 18px;background:#b3261e;color:#fff;font:600 14px system-ui;z-index:99999';
    d.textContent = t('err.context');
    document.body.appendChild(d);
  });
  if (shotMode) installShotMode(engine);
  else engine.start();
  bootBar.stage(1, 1, 'boot.ready', 0);
  funnel.markTitle();
  loading?.remove();
  bootBar.titleShown();
  if (skipTitle && !shotMode && worldName === 'city') engine.get<ui.UiApi>('ui')?.skipTitle();
}

boot().catch((e) => { console.error(e); document.body.innerHTML = `<pre style="color:#f66;padding:20px;white-space:pre-wrap">${String(e?.stack ?? e)}</pre>`; });
