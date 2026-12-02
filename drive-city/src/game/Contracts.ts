/**
 * The only cross-module surface. Modules look each other up with `engine.get<Api>(name)` and talk
 * through these interfaces, never through each other's internals. Extend additively.
 */
import type * as THREE from 'three';
import type { Crowd } from '../character/Crowd';
import type { System } from '../core/Engine';
import type { Vehicle } from '../vehicle/Vehicle';
import type { VehicleControls } from '../vehicle/ControlFilter';
import type { CarModel, Livery } from '../vehicle/CarModel';
import type { BodyType } from '../vehicle/Bodies';
import type { PathPilot, PilotOptions } from '../vehicle/Autopilot';
import type { Props } from '../world/Props';
import type { Action } from '../character/Animator';
import type { Look } from '../character/Body';
import type { VoiceSpec } from '../character/Voice';
import type { Trigger as VoiceTrigger, Archetype as VoiceArchetype } from '../voice/Director';
export type { VoiceTrigger, VoiceArchetype };

export interface DriftState {
  active: boolean;
  /** Points in the current, unbanked drift. */
  score: number;
  multiplier: number;
  /** Degrees, for the HUD. */
  angle: number;
  best: number;
  /** Last banked (or lost) drift, and when (engine time), for the HUD's result line. */
  last: number;
  lastAt: number;
  lastCrashed: boolean;
}

/** A car's paint: golden top + company colour for taxis, one colour for private cars. */
export interface CarLook { upper: THREE.Color; lower: THREE.Color; taxi: boolean; parked?: boolean; body?: BodyType; /** Special vehicles keep their identity when taken or left parked. */ livery?: Livery }

/** Persistent street adventure; other mission systems yield while its encounter runs. */
export interface AdventureApi extends System { readonly active: boolean; readonly available: boolean; openNearby(): void; }

export interface VehicleApi extends System {
  /** The player's current car (drawn with the full model). Changes when the player takes another. */
  readonly car: Vehicle;
  /** The player is in the driver's seat; false while the car sits where the player left it. */
  occupied: boolean;
  /** Engine health as a throttle scale: 1 healthy, 0.55 failing, 0 dead (damage/). */
  power: number;
  readonly look: CarLook;
  /** Make `next` the player's car (recolouring the full model). Returns the previous car and its look. */
  swapCar(next: Vehicle, look: CarLook): { car: Vehicle; look: CarLook };
  /** The drawn body lean this frame (radians): a car rolls out of a corner, a bike leans into it. The rider is drawn with it. */
  readonly lean: { pitch: number; roll: number };
  readonly model: CarModel;
  readonly controls: VehicleControls;
  /** Interpolated pose the model is drawn at (use this, not the physics body, for anything visual). */
  readonly renderPos: THREE.Vector3;
  readonly renderQuat: THREE.Quaternion;
  readonly drift: DriftState;
  /** Slow motion someone asked for (a stunt ramp's flight): the world runs at this rate, 1 normal. A crash's hit-stop still wins. */
  slowMo: number;
  /** The nitro is burning this step (the car's bottle: `car.tune.nitro` seconds, `car.nitroFill` left). */
  readonly nitroActive: boolean;
  /** When set, drives the car instead of the player (shot poses, the title-screen attract loop). */
  autopilot: PathPilot | null;
  /** Player input reaches the car only when true (off behind menus). */
  inputEnabled: boolean;
  reset(pos?: THREE.Vector3Like, yaw?: number): void;
  /** Where R would put the car near (x, y, z): the nearest free lane within 40 m on that level, facing along it; null if none. */
  roadPoseNear?(x: number, y: number, z: number): { pos: { x: number; y: number; z: number }; yaw: number } | null;
}

export type CameraMode = 'chase' | 'high' | 'far' | 'near' | 'hood';

export interface CameraApi extends System {
  mode: CameraMode;
  shake(amount: number): void;
  /**
   * Jump straight to the target pose (after a reset or a pose change). `orbit` (radians, positive to the car's left): look
   * that far round from behind the car, as if the player had turned the camera (it drifts back once they drive).
   */
  snap(orbit?: number): void;
  /** While set, the rig hands the camera to this function (shot poses, title screen). */
  override: ((camera: THREE.PerspectiveCamera, dt: number) => void) | null;
  /**
   * 0 outdoors .. 1 in a small room (南锣鼓巷's shops, district/, 2026-11-03): the on-foot camera comes in close over the
   * shoulder and widens, eased. The owner sets it every frame it knows; nobody else touches it.
   */
  indoor?: number;
  /** The same for the player's own house (home/, 2026-12-02): its own slot, since district/ writes `indoor` every frame. */
  indoorHome?: number;
}

/** A shared bike standing in a street rack (city/): the player rides off on one with F. */
export interface SharedBike {
  /** Where it stands (the rack instance's origin), and the heading a Vehicle there would take. */
  x: number; y: number; z: number; heading: number;
  /** Its operator's colour (the frame). */
  colour: THREE.Color;
}

/** city/DeadEnds (system `deadEnds`, city only): the drivable graph's dead-end branches and their 此路不通 signs. */
export interface DeadEndApi extends System {
  /** Driving network node `from` -> `to` goes deeper into a dead-end branch. */
  inward(from: number, to: number): boolean;
  readonly signs: readonly { x: number; z: number; yaw: number; len: number }[];
}

export interface WorldApi extends System {
  readonly spawn: { x: number; y: number; z: number; yaw: number };
  /** Loose props (the driving-school yard only). */
  readonly props?: Props;
  /** What the taxi drives on the title screen: a path for the autopilot, its speed (m/s) and start. */
  readonly attract?: { path: [number, number][]; closed: boolean; speed: number; start: { x: number; z: number; yaw: number }; drift?: PilotOptions['drift'] };
  /** Street or place name at a point, for the HUD ('' if none). */
  placeName?(x: number, z: number): string;
  /** Streaming worlds: resolves once everything around (x, z) is loaded, colliders included. */
  preload?(x: number, z: number): Promise<void>;
  /**
   * Streaming worlds: whether the colliders round (x, z) (`r` m either way) are in. They are only kept near the camera, and
   * a car left parked on a deck is woken as its deck goes and falls through (2026-11-17): parked cars hold still while false.
   */
  solidAt?(x: number, z: number, r?: number): boolean;
  /** The nearest shared bike standing within `r` of (x, z), if the world has any. */
  sharedBike?(x: number, z: number, r: number): SharedBike | null;
  /** That bike leaves its rack (the player is riding it). */
  takeSharedBike?(b: SharedBike): void;
  /** Each landmark's footprints in world XZ as flat rings [x, z, ...], by its id: the city only. */
  readonly landmarkAreas?: readonly { id: string; rings: readonly number[][]; height: number }[];
  /** The underpasses' open trenches as rings [x, z, ...] (holes in the ground): the city only. */
  readonly trenches?: readonly number[][];
  /** R pressed in the car: a world that puts the car somewhere of its own (the drift park's 练习点) does it and says true. */
  respawn?(): boolean;
}

/** Cars other than the player's: traffic and cars left parked. Implemented by traffic/. */
export interface TrafficCars extends System {
  nearestCar(x: number, z: number, r: number): Vehicle | null;
  /** Take a car for the player: its AI stops and the traffic renderer lets go of it. */
  takeCar(car: Vehicle): CarLook | null;
  /** Leave a car parked in the world (simulated and drawn by traffic until far away). */
  parkCar(car: Vehicle, look: CarLook): void;
  /** A bicycle standing where a shared bike was, for the player to ride (not in the traffic pool). */
  rentBike?(b: SharedBike): Vehicle;
}

/** What the player wears (PlayerApi.dress): a hat or glasses by id, colours as '#rrggbb'; null or missing is the default. */
export interface Wear { hat?: string | null; hatColor?: string | null; glasses?: string | null; jacket?: string | null; pants?: string | null; hair?: string | null }

export interface PlayerApi extends System {
  readonly mode: 'driving' | 'onfoot';
  /** Where the player is: the car, or the feet. Streaming, HUD and AI use this. */
  readonly position: THREE.Vector3;
  /** The character while on foot (feet position, velocity, facing), else null. */
  readonly foot: { pos: THREE.Vector3; vel: THREE.Vector3; yaw: number } | null;
  /** A car is within reach (the HUD shows the get-in prompt). */
  readonly nearCar: boolean;
  /** Everyone drawn as a person (player first, then pedestrians) shares this crowd. */
  readonly crowd: Crowd;
  /** Settles when the player's own model has loaded (or failed to, or is off with ?hero=0). */
  readonly heroReady?: Promise<void>;
  /** Leave the car, as if F was pressed (missions, poses). */
  getOut(): void;
  /** 0..100; at 0 the player is wasted and wakes up at hospital. */
  readonly health: number;
  hurt(n: number): void;
  /** Patch the player up, clamped at 100 (a spell at home). `hurt` clamps at 0 but not at 100, so
   *  healing is not hurt(-n). */
  heal(n: number): void;
  /** Take only `scale` of every hurt for `secs` (a drink in 南锣鼓巷's tea shop, district/); a later call replaces it. */
  guard?(scale: number, secs: number): void;
  /** Seconds the guard has left (0: none). */
  readonly guarded?: number;
  /**
   * Dress the player (district/: 南锣鼓巷's clothes shop and barber, 2026-11-03): a hat and glasses on the model's head,
   * the jacket, trousers and hair recoloured (character/hero/Wear.ts). Applied to the model when it has loaded; emits
   * `player:dress` (online/ shows friends).
   */
  dress?(w: Wear): void;
  readonly wear?: Readonly<Wear>;
  /** Strapped into a fairground ride: the character is parked in a seat and physics is off. */
  readonly riding: boolean;
  /**
   * Sit the player in a moving seat, or put them back on their feet at `at`. The seat object is
   * kept and read every step, so the ride writes its own pose into it and the player follows.
   */
  setRiding(seat: { pos: THREE.Vector3; yaw: number } | null, at?: { x: number; y: number; z: number; yaw: number }): void;
  /**
   * Something on foot the player can use with F (talk to someone, pick something up). Offer it every
   * frame it is available; the player takes the nearest of the offers, the cars and the bikes in
   * reach (an offer's `r` is its reach) and shows its `label` as the prompt. Offers within reach of the car work
   * while driving too (2026-10-14: the hijack's leap), and take F over from getting out.
   */
  offer?(o: Interaction): void;
  /**
   * Leap from the driving seat into `to`, a car alongside (campaign/'s hijack, 2026-10-14, 「高速跳车夺车」): the world
   * slows, the camera swings out, Chen Ye jumps across. `done` gets `ok` and the car left behind once he is in (it is
   * the caller's to keep or hand to traffic), or `ok: false` when the cars drew apart mid-air and he fell to the road.
   * False when he cannot (on foot, already leaping).
   */
  leap?(to: Vehicle, look: CarLook, done: (r: { ok: boolean; prev: { car: Vehicle; look: CarLook } | null }) => void): boolean;
  /** Mid-leap. */
  readonly leaping?: boolean;
  /**
   * Held in a seat (`setRiding`) and drawn doing this (dancing in a square, tai chi in a park), or null.
   * The clock starts at `t` (a group's), so the player moves with them.
   */
  setPose?(a: Action | null, t?: number): void;
  /** The prompt the HUD shows (what F does now), or null. */
  readonly prompt?: string | null;
  /**
   * A fighting move on foot (combat/): play `action` for `secs`, turned to `yaw` and carried `lunge` metres along it
   * over the first part (stepping in to reach). False when the player cannot (down, in a car, already mid-move and
   * not yet able to chain: `chainFrom` seconds into a move it may be cut short).
   */
  strike?(action: Action, secs: number, yaw: number, lunge: number, chainFrom?: number): boolean;
  /** Hit by a fist: a flinch that cuts any move short (`knock`: thrown down, as by a slow car). */
  struck?(fromX: number, fromZ: number, knock: boolean): void;
  /** Seconds into the move being played, and its action, or null. */
  readonly move?: { action: Action; t: number; secs: number } | null;
}

export interface Interaction {
  x: number; z: number; r: number; label: string; use(): void;
  /** What sort of thing it is, for the funnel's counts (online/Funnel.ts): 'shop' a street counter, 'metro' a metro gate. */
  kind?: string;
  /**
   * Offered to the player sitting in a seat (`setRiding`: a passenger on a bus or in a taxi, travel/Ride.ts): F uses it
   * wherever it is. Offers without it are not for someone in a seat.
   */
  riding?: boolean;
}

// --- Amusement park (park/): 北京欢乐谷 and its rides -------------------------------------------

export interface ParkApi extends System {
  /** What the HUD should offer right now: board the ride in reach, or get off the one running. */
  readonly prompt: "board" | "exit" | null;
  /** The ride the player is on, if any. */
  readonly riding: string | null;
}

// --- Home (home/): the player's villa, its garage door and the save it makes ---------------------

export interface HomeApi extends System {
  /** The player is inside the plot walls. */
  readonly atHome: boolean;
  /** The garage door: 0 shut .. 1 fully open. */
  readonly doorOpen: number;
  /** When the last save happened (ms since epoch), 0 if none this session. */
  readonly savedAt: number;
  /** What there is to hear in the house (audio/HomeSounds.ts); null while it is not drawn. */
  readonly ambience?: HomeAmbience | null;
}

/** The house's sounds, in world coordinates: where each is, and what state it is in. */
export interface HomeAmbience {
  /** The listener (the camera) is in a room of the house (not the garage). */
  indoor: boolean;
  fridge: { x: number; y: number; z: number } | null;
  clocks: { x: number; y: number; z: number }[];
  /** `seq` goes up with each new line the set speaks. */
  tv: { x: number; y: number; z: number; on: boolean; text: string; seq: number } | null;
  /** `purr` 0..1; `meows` counts up. */
  cat: { x: number; y: number; z: number; purr: number; meows: number } | null;
  /** Counts up with each shower taken. */
  shower: number;
  /** He is sitting out on the terrace with the radio on: the car radio plays, and N changes the station. */
  radio?: boolean;
  /**
   * Out of doors (2026-12-02, 「做这两样吧」): the terrace's fire (`lit` 0..1) and the grill (`on` while skewers are on it).
   * Heard from outside at full strength, through the walls from in the house.
   */
  fire?: { x: number; y: number; z: number; lit: number } | null;
  grill?: { x: number; y: number; z: number; on: boolean } | null;
  /** The bath: `tap` seconds of the tap running left, `in` someone lying in it. */
  bath?: { x: number; y: number; z: number; tap: number; in: boolean } | null;
  /** The pool: someone in it. */
  pool?: { x: number; y: number; z: number; in: boolean } | null;
  /** One-off sounds (the hoop, a splash, the safe): home/ adds them, audio/ plays them and empties the list. */
  cues?: HomeCue[];
}
export type HomeCueKind = 'swish' | 'rim' | 'board' | 'bounce' | 'splash' | 'dial' | 'bolt' | 'bills';
/** `v` how hard (0..1); `out` out of doors (heard through the walls from inside, not the other way round). */
export interface HomeCue { kind: HomeCueKind; x: number; y: number; z: number; v?: number; out?: boolean }

// --- Navigation (nav/): routes, GPS target, minimap and map blips -------------------------------

export type BlipKind = 'police' | 'target' | 'pickup' | 'dropoff' | 'car' | 'landmark' | 'landmarkDone' | 'trial' | 'jump' | 'collect' | 'parking' | 'shortcut' | 'encounter' | 'suspect' | 'contact' | 'story' | 'friend' | 'shop' | 'estate' | 'estateSale' | 'safehouse' | 'life';
/** A marker on the minimap and map. `heading` (atan2(x, z)) turns it into an arrow. */
export interface Blip { kind: BlipKind; x: number; z: number; heading?: number; flash?: boolean; label?: string;
  /** The label's colour (a contact's own), else the map's default. */
  color?: string;
  /** A letter in the blip (`story`: who gives the chapter, as GTA's F, M, T). */
  glyph?: string }
/**
 * `story`: where the next chapter of the main story starts (campaign/, 2026-10-14), led to only while nothing else is:
 * the waypoint first, then a mission's target, then the story.
 */
export interface NavTarget { x: number; z: number; kind: 'waypoint' | 'mission' | 'story'; label?: string }

export interface NavApi extends System {
  /** Shortest legal drive (one-ways respected) from a point heading `heading` to a point: [x, z, ...] and metres. */
  /** `links`：开过的有向路段（交通车道图的编号），按顺序；看路上堵不堵用（`TrafficApi.jamSlack`）。 */
  route(fromX: number, fromZ: number, heading: number, toX: number, toZ: number): { pts: Float32Array; len: number; links?: readonly number[] } | null;
  /**
   * The same drive for a driver already on the lane graph (a taxi with a fare, travel/Ride.ts): from `s` metres along
   * directed link `link` (traffic/LaneGraph.ts) - the links in order starting with that one, where on the last it ends,
   * metres and estimated seconds.
   */
  routeFrom?(link: number, s: number, toX: number, toZ: number): { links: number[]; endS: number; len: number; time: number } | null;
  /**
   * Set the GPS target of its kind: the player's map waypoint, a mission's target or the story's start. All are
   * kept; the GPS leads to the waypoint while there is one, else the mission's. A mission target somewhere new (the
   * next objective) drops the waypoint: a stray tap on the map must not keep the player off the job. null clears the
   * waypoint and the mission's.
   */
  setTarget(t: NavTarget | null): void;
  /** Clear one kind of target (a mission ending must not clear the player's waypoint). */
  clearTarget(kind: NavTarget['kind']): void;
  /** What the GPS leads to now: the waypoint if set, else the mission target, else the story's. */
  readonly target: NavTarget | null;
  /** The mission's target, else the story's: what the waypoint (if any) is leading away from. */
  readonly goal: NavTarget | null;
  /** Metres left along the GPS route (Infinity without a target). */
  readonly routeLeft: number;
  /** Blip providers are asked for their blips on every minimap/map redraw. */
  addBlips(provider: () => Iterable<Blip>): void;
  /** The police search circle while wanted and unseen (GPS-style red area), or null. */
  searchArea: { x: number; z: number; r: number } | null;
  /** The full-screen map is open (gameplay input is off behind it). */
  readonly mapOpen: boolean;
}

// --- Wanted level (police/) -----------------------------------------------------------------------

/** `trespass`（2026-11-16）：闯进机场空侧（围界里），至少两星，不用人看见（police/ 自己按区域判断，也可以由别处直接报）。 */
export type Crime = 'hit_person' | 'carjack' | 'hit_police' | 'ram' | 'speeding' | 'report' | 'trespass';
/**
 * Fist fights (combat/, 2026-10-12, 「徒步近战」): gang members who fight back, a combo of strikes, counters when one
 * of them winds up. The player's attack and counter keys come here first while on foot.
 */
export interface CombatApi extends System {
  /** Enemies standing within reach of a fight (the HUD, the touch counter button, player/'s attack routing). */
  readonly engaged: boolean;
  /** Finishers landed so far this session (a fighter kicked into a car or a wall; missions count their own share). */
  readonly finishers: number;
  /** Attack pressed on foot (`heavy`: held and released). False when there is nobody to fight (player/ shoves instead). */
  attack(heavy: boolean): boolean;
  /** Counter pressed: counters an enemy winding up near the player, else a block. */
  counter(): boolean;
  /**
   * `n` gang members round (x, z), coming for the player. Resolves the brawl: 'won' when all are down for good,
   * 'lost' (the player wasted), 'fled' (the player more than 60 m off).
   */
  /**
   * `boss` (2026-10-18, chapter 5's 豹哥): the first of them is this one - a cast model (`id`), a look, and his own
   * toughness - and the brawl is won only when he is down too.
   * `at` (2026-11-04, 南锣鼓巷's protection money): where each stands, instead of spread round (x, z). `wait`: they stand
   * there facing that point, not fighting (nor counted, nor shown on the HUD) until `go()` - a shopkeeper being leaned on.
   */
  brawl(x: number, z: number, n: number, opts?: { tough?: number; boss?: { id: string; look: Look; tough: number }; at?: readonly { x: number; z: number }[]; wait?: { x: number; z: number } }): { done: Promise<'won' | 'lost' | 'fled'>; end(): void; go(): void; readonly actors: readonly Actor[] };
}

export interface WantedApi extends System {
  /** 0..5 stars. */
  readonly level: number;
  /** Police can see the player (stars solid); false while they search (stars flash). */
  readonly seen: boolean;
  /** A crime at (x, z). Counts if police are close enough to witness it (some always count). */
  crime(kind: Crime, x: number, z: number): void;
  clear(): void;
  /** Metres from the camera to the nearest police car with its siren on (Infinity: none). */
  readonly sirenDistance: number;
  /** Metres from the camera to the police helicopter (Infinity: none up). */
  readonly heliDistance: number;
  /** How far along losing them the player is while out of sight, 0..1 (0 when seen or not wanted). */
  readonly evade: number;
  /** 玩家在机场空侧（围界里）、在跑道上（2026-11-16，闯空侧）。可选：老实现没有。 */
  readonly airside?: boolean;
  readonly onRunway?: boolean;
  /** Police cars on the streets (collisions with people, traffic keeping its distance). */
  policeCars(): readonly Vehicle[];
}

// --- Street races (races/) -------------------------------------------------------------------------

export interface RaceApi extends System {
  /** A race is counting down or running (fares wait until it is over). */
  readonly active: boolean;
}

// --- Missions (missions/) --------------------------------------------------------------------------

export interface MissionApi extends System {
  /** Money, yuan. */
  readonly cash: number;
  addCash(n: number): void;
  /** One line for the HUD (what to do now), or null while free roaming. */
  readonly objective: string | null;
  /** A story beat's line (the intro, a street event): shown instead of the jobs' and the fares' while set. */
  story: string | null;
  /** A job is running or a passenger is aboard (street events wait). */
  readonly busy: boolean;
  /** Put an urgent fare on a kerb near the taxi (a street event): true if one appeared. */
  urgentFare?(): boolean;
  /** The people hailing the taxi now (still listed while another passenger gets in). */
  hailers?(): { id: number; x: number; z: number }[];
  /** Hailer `id` leaves with another car standing at (x, z) (the pirate cab: events/). */
  taken?(id: number, x: number, z: number): void;
  /** Hailer `id`'s fare pays `mult` times when they get in (a fare won from the pirate cab). */
  contest?(id: number, mult: number): void;
  /** Fast travel (the map's 快速前往: the starts of 送豆腐): where it goes. */
  travelSpots?(): readonly { id: number; label: string; x: number; z: number }[];
  /** Go to spot `id` now: null when on the way, else why not (a job on, wanted...). */
  travel?(id: number): string | null;
  /** Something on that no 快速前往 may cut short (a job, a fare, a race, a chapter, a ride...): travel/ asks. */
  travelBlocked?(): boolean;
}

/** Pedestrians on the pavements. Implemented by people/. */
export interface PeopleApi extends System {
  readonly count: number;
  /** Someone near (x, z) saw what the player did: they stop, phone the police, and `people:report` fires unless they are scared off first. */
  witness(x: number, z: number): void;
  /** Pedestrians on the carriageway right now (crossing or running): drivers brake for them. */
  inRoad(): readonly { x: number; z: number }[];
  /**
   * Someone thrown out of their car at (x, z): gets up and runs for the pavement. `voice` gives them that
   * archetype's voice (a carjacked driver, a delivery rider) and `say` a line straight away (voice/).
   */
  spawnFleeing(x: number, z: number, opts?: { voice?: VoiceArchetype; say?: VoiceTrigger }): void;
  /** The voice of the passer-by nearest (x, z) within `r` (voice/; the debug panel's test speaker). */
  voiceNear?(x: number, z: number, r: number): NpcVoice | null;
  /** Shove whoever is within reach in front of (x, z) along (dirX, dirZ). True if someone went over. */
  shove(x: number, z: number, dirX: number, dirZ: number): boolean;
  /**
   * A scripted person (npc/, missions/) standing at (x, z): moved and posed by its owner, drawn
   * before the crowd of passers-by (whose numbers make room), knocked over by cars and shoves like
   * anyone. Null when there is no slot.
   */
  /** `y`: where its feet stand (default the street; home/ puts friends on a floor upstairs). */
  spawnActor?(x: number, z: number, opts?: { look?: Look; yaw?: number; seed?: number; y?: number }): Actor | null;
  /**
   * 徒步对着路人按 F（2026-11-11，favours/：问路、路人的小委托）：`label` 给提示上的字（null 用原来的「交谈」），`use`
   * 返回 true 是这次搭话它接了，people/ 自己不再说那一句。
   */
  talk?: { label(p: Passer): string | null; use(p: Passer): boolean } | null;
  /** (x, z) 周围 `r` 米内站着、走着的路人，写进 `out`（复用）。favours/ 从里头挑 `ask` 的。 */
  passersNear?(x: number, z: number, r: number, out: Passer[]): Passer[];
}

/**
 * 一个路人（people/ 的人群里的一个，不是脚本人物）。对象跟着人群的槽走，槽换了人还是它：拿到手只在当帧用。
 */
export interface Passer {
  /** 还是个站着或走着的路人（没被撞、没在过马路、没被收编）。 */
  readonly alive: boolean;
  readonly pos: THREE.Vector3;
  readonly look: Look;
  readonly voice: VoiceSpec;
  /** 有事要求玩家（约八个里一个）；问过了清掉。 */
  ask: boolean;
  /** favours/ 自己记的事（招呼过、指过路）；换了人归零。 */
  note: number;
  /** 站住 `secs` 秒，转向 (x, z)，做 `a` 这个动作。 */
  hold(secs: number, x: number, z: number, a?: Action): void;
  /** 头顶一句话，用自己的嗓音。 */
  say(text: string, secs?: number, name?: string): void;
  /** 原地变成脚本人物（长相不变），路人槽空出来；没有空位返回 null，人还是路人。 */
  take(): Actor | null;
}

/** A scripted person. Everything is in world metres; the owner polls it (hits, arrived, alive). */
export interface Actor {
  readonly alive: boolean;
  /** Feet. */
  readonly pos: THREE.Vector3;
  readonly yaw: number;
  readonly look: Look;
  readonly voice: VoiceSpec;
  /** 'script': on its feet doing what it is told; 'down': knocked, lying or getting up. */
  readonly state: 'script' | 'down';
  /** Times knocked over (cars, shoves, `fall`). */
  readonly hits: number;
  /** Reached the end of its `goTo` / `follow`. */
  readonly arrived: boolean;
  /** Knocking it over is no crime (a thief, a scammer, someone who swung at you). */
  fair: boolean;
  /** Seconds to lie on the ground after a fall before getting up (default 2-4). */
  downFor: number;
  goTo(x: number, z: number, speed: number): void;
  /** Along [x0, z0, x1, z1, ...]. */
  follow(pts: ArrayLike<number>, speed: number): void;
  stop(): void;
  /** Face a point while standing (null: keep the walking heading). */
  face(x: number, z: number): void;
  /**
   * A gesture over whatever it is doing (talk, angry, point, cheer, phone, wave, stagger, sit, dance...), or
   * null. `t` sets its clock (a group on the same clock moves together), `seat` the seat height for sitting.
   */
  act(a: Action | null, opts?: { t?: number; seat?: number }): void;
  /** World matrix of skeleton joint `j` (character/Body.ts `J`) as drawn this frame (a prop in a hand). */
  joint(j: number, out: THREE.Matrix4): void;
  /** A bubble over its head (and its voice): `secs` on screen. */
  say(text: string, secs?: number, name?: string): void;
  /** Throw itself down here (a scammer's fall, a trip): `vx, vz` a little shove. */
  fall(vx: number, vz: number): void;
  /** Lying down: get up now (else after `downFor`). */
  getUp(): void;
  /** Hand back: an ordinary pedestrian from here (`flee`: running away), or gone at once (`vanish`). */
  release(how?: 'walk' | 'flee' | 'vanish'): void;
  /**
   * An authored model to draw this person with instead of the crowd's body (character/hero/Hero.ts on a cast glb:
   * scripts/characters/cast.json), posed by the same gait; null: the crowd's.
   */
  model: CharacterModel | null;
  /**
   * Moved by its owner frame by frame (combat/: a fighter shuffling round the player): feet at (x, z) facing `yaw`,
   * drawn moving at `speed`; people/ still knocks it over, and while it is down `puppet` is ignored. null hands the
   * walking back to `goTo` / `follow`.
   */
  puppet?(p: { x: number; z: number; yaw: number; speed: number } | null): void;
}
/** Something that draws a person from a gait (character/hero/Hero.ts). */
export interface CharacterModel {
  draw(root: THREE.Vector3, yaw: number, g: import('../character/Animator').Gait): void;
  hide(): void;
  /** Seconds the model's own get-up takes, if it has one (people/ and the player's knock wait for it; else 0.9). */
  readonly getupSecs?: number;
}

/** Who is talking in the dialogue box (dialogue/). */
export interface Speaker {
  name: string;
  /** The avatar's disc and the name's colour. */
  color: string;
  look?: Look;
  voice?: VoiceSpec;
  /** Where the voice comes from (a live point), or null/absent: in the car with the player. */
  at?: { readonly x: number; readonly z: number } | null;
}

/**
 * The dialogue box: lines from people in the world (a passenger, a stranger, a contact), one at a
 * time, each with the speaker's avatar and voice, and questions with two or three answers (keys
 * 1-3, the D-pad, a tap). The game goes on underneath. `prio`: 3 story, 2 encounters, 1
 * passengers, 0 chatter; a line of higher priority cuts in, a stale low one is dropped.
 */
export interface DialogueApi extends System {
  say(who: Speaker, text: string, opts?: { prio?: number; secs?: number }): void;
  ask(who: Speaker, text: string, options: string[], onPick: (i: number) => void, opts?: { prio?: number; timeout?: number; fallback?: number }): void;
  /** Drop everything of this priority or lower (default: all). */
  clear(prio?: number): void;
  /** Something is on screen or waiting. */
  readonly busy: boolean;
  /** A question is waiting for its answer. */
  readonly asking: boolean;
}

export interface HudApi extends System {
  setVisible(v: boolean): void;
  /** A short line mid-screen for `secs` (default 1.6). */
  toast(text: string, secs?: number): void;
}

// --- Rendering (render/) ---------------------------------------------------------------------------

/** Uniform objects shared with any material that reacts to light, time or weather. */
export interface EnvUniforms {
  /** 0 = full day .. 1 = full night: lit windows, street lamps, headlights, neon. */
  uNight: { value: number };
  /** 0 = dry .. 1 = soaked roads (darker, glossier, puddle reflections). */
  uWet: { value: number };
  /** Seconds since boot, for animated materials. */
  uTime: { value: number };
  /**
   * How late in the night it is, 0..1 (2026-11-10): 0 through the evening (to 21:30), 1 from half past midnight to five,
   * back to 0 by half past six. Homes go dark with it, offices sooner; without it every window stayed lit all night.
   */
  uLate?: { value: number };
  /** 季节（render/Season.ts）：x 国槐杨树转黄、y 落叶、z 银杏金黄、w 侧柏冬天发暗，各 0..1；没有就是夏天。 */
  uSeason?: { value: THREE.Vector4 };
}

export interface RenderApi extends System {
  /** World point the sun's shadow cascades follow (the player). */
  setFocus(p: THREE.Vector3): void;
  /** Local Beijing time in hours, 0..24. Writable. */
  timeOfDay: number;
  /** After the clock jumps: exposure and the environment map snap to it at once instead of adapting over seconds. */
  settle?(): void;
  /** In-game hours per real minute (0 freezes the clock). */
  timeScale: number;
  /** 0..1 rain; wetness follows with a lag. Writable. */
  rain: number;
  /**
   * 0..1 snow falling（2026-11-10，冬天的天气）; the cover (`snowCover`, roofs, lawns, trees and the road's edges white)
   * builds over a minute of it and melts over ~40 minutes. Writable. Optional: only render/ has it.
   */
  snow?: number;
  /** The snow lying, 0..1. Writable (weather/ sets it for a night's snow before the game starts). */
  snowCover?: number;
  /**
   * A place under an overcast sky without rain (2026-10-23, 藤原豆腐店: 「照片里那种阴天的柔光」): with the camera within
   * `inner` of (x, z) the sky is `amount` overcast (0..1), easing off to clear at `outer`; the sky follows over seconds.
   */
  addOvercast?(x: number, z: number, inner: number, outer: number, amount: number): void;
  /** 0 = day .. 1 = the city's lights fully on (from sunset; `look.night` is the sky's own darkness). */
  readonly night: number;
  readonly wetness: number;
  readonly sunDir: THREE.Vector3;
  readonly hazeColor: THREE.Color;
  readonly uniforms: EnvUniforms;
}

// --- Landmarks (city/landmarks/) -------------------------------------------------------------------

/** Static collision shapes in a landmark's local frame (metres, +X east, +Y up, +Z south). */
/**
 * `walkOnly` keeps vehicles out of a collider that exists so a person can climb. The villa's entry
 * ramp is the case: a wedge shallow enough to walk up is also shallow enough to drive a taxi up
 * onto the terrace, and a ramp narrow enough to exclude a car (track 1.54 m) is too narrow to
 * read as a stair. The physics layer turns this into a group mask; nothing here imports Rapier.
 * `carOnly` is the other half: only vehicles meet it (city/landmarks/CarStops.ts derives one for
 * each walk-only ramp, so a car stops at the foot of the steps instead of inside them).
 */
export type ColliderSpec =
  | { kind: 'box'; center: [number, number, number]; half: [number, number, number]; yaw?: number; walkOnly?: boolean; carOnly?: boolean }
  | { kind: 'cylinder'; center: [number, number, number]; radius: number; halfHeight: number; walkOnly?: boolean; carOnly?: boolean }
  | { kind: 'hull'; points: number[]; walkOnly?: boolean; carOnly?: boolean }
  /** Concave static geometry (a terrace, a sunken court) as triangles: xyz triples and their indices. */
  | { kind: 'trimesh'; points: number[]; indices: number[]; walkOnly?: boolean; carOnly?: boolean };

export interface LandmarkModel {
  group: THREE.Group;
  colliders: ColliderSpec[];
  /** Ground footprint in the local frame (x, z), used to remove the OSM building it replaces. */
  footprint: [number, number][];
  /** Further pieces of footprint, for a landmark in several parts (天安门 and its reviewing stands). */
  moreFootprints?: [number, number][][];
  /**
   * Polygons in the local frame the city keeps free of street trees, lamps and kerbside furniture:
   * a drive where it crosses the pavement. The footprint does not do this - it removes buildings only.
   */
  clear?: [number, number][][];
  /**
   * Trees the city's pools draw (the street trees' models, LOD and shadows) in the local frame: [x, z, species, scale]
   * per tree, species 0 国槐 1 杨树 2 柏树 3 银杏. For a landmark's grounds (欢乐谷's avenues), rather than its own.
   */
  trees?: number[];
  height: number;
}

export interface LandmarkDef {
  id: string;
  name: { zh: string; en: string };
  /** WGS84 anchor (the model's local origin) and heading of the model's local -Z axis, degrees clockwise from north. */
  lat: number; lon: number; headingDeg: number;
  /** A piece of another landmark (南锣鼓巷's north stretch, its own glb for its own LOD): no pin on the map, no check-in. */
  partOf?: string;
  /** `env` carries the shared night/wet/time uniforms: floodlights and lit windows follow uNight. */
  build(env: EnvUniforms): LandmarkModel;
  /**
   * A model that arrives later (a glb authored in Blender, city/landmarks/glb/). `build` then gives
   * what the city needs at boot - footprint, clear zones, height - with an empty group, and the city
   * places the loaded model and its colliders when this resolves. The boot never waits for it.
   */
  load?(env: EnvUniforms): Promise<LandmarkModel>;
}


/** One person's voice (voice/): their archetype, a fixed voice and speaking rate, and their cooldowns. */
export interface NpcVoice {
  readonly archetype: VoiceArchetype;
  /** Their speaking rate (inside the archetype's rateRange; each line adds a little jitter). */
  readonly rate: number;
  /** Talking now. */
  readonly speaking: boolean;
  /**
   * Say a line for this event: its text (for a speech bubble), or null when nothing is said (no recording,
   * the audio not loaded yet or muted, too far from the listener, the cooldown, outranked). `onDone` is
   * called once for a line that was said: true when it played to its end, false when it was cut off.
   */
  say(trigger: VoiceTrigger, onDone?: (completed: boolean) => void): string | null;
  /** Stop talking (knocked down, scared off the phone). */
  stop(): void;
}

/** The NPC barks recorded with CosyVoice (voice/, system `voices`). */
export interface VoiceApi extends System {
  /** sprite.json is in and the audio unlocked. */
  readonly ready: boolean;
  /** Must be called inside the start button's click, after the audio system's unlock. */
  unlock(): void;
  /**
   * The voice of whoever `key` is (a passer-by, a car), at `pos` (read while they talk, so it follows them).
   * The same key and seed give the same voice; a new seed (the slot reused by someone else) a new one.
   */
  npc(key: object, archetype: VoiceArchetype, pos: { readonly x: number; readonly y: number; readonly z: number }, opts?: { sex?: 'm' | 'f'; seed?: number }): NpcVoice;
  /**
   * Someone the player is listening to is talking (a line in the dialogue box, a cutscene): passers-by and drivers
   * keep quiet (2026-10-14, 「播放剧情人物说话时……不要让路人有声音」). Scripted actors still speak.
   */
  readonly hushed: boolean;
  /** The archetype a passer-by of this look at (x, z) speaks as. */
  archetypeFor(look: { fem?: number; age?: number; cap?: unknown }, seed: number, x: number, z: number): VoiceArchetype;
}
