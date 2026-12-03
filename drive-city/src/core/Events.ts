/** Typed event bus. Systems talk to each other through this, not by direct references. */
export interface GameEvents {
  /** Chassis hit something. `strength` is the unexplained change in velocity over one step, m/s. */
  'vehicle:impact': { strength: number; point: [number, number, number] };
  /** All four wheels touched down after at least `airTime` seconds off the ground. */
  'vehicle:land': { airTime: number; speed: number };
  /** The player's car over something in the road (traffic/RoadFeel.ts): a deck's joint, a kerb. `strength` 0..1. */
  'road:bump': { strength: number; kind: 'joint' | 'kerb' };
  'vehicle:reset': Record<string, never>;
  'vehicle:shift': { gear: number };
  /** A drift ended; `score` is what it banked (0 when it ended in a crash). */
  'drift:end': { score: number; crashed: boolean };
  /** A car knocked a pedestrian over (or the player shoulder-charged one). */
  'people:hit': { x: number; z: number; speed: number; byPlayer: boolean; fair?: boolean };
  /** The player got in (`carjacked`: took a traffic car) or out of a car. */
  'player:mode': { mode: 'driving' | 'onfoot'; carjacked: boolean };
  /** F on something on offer while on foot (a shop, somebody to talk to, a bag): `label` is the prompt it showed. */
  'player:use': { label: string; kind?: string };
  /** Something bought over a shop counter in the street (street/): the sign's trade, what, and the price paid. */
  'street:buy': { trade: string; item: string; price: number };
  /** A ride on the underground (travel/Metro.ts): the stations' names and how many stops. */
  'metro:ride': { from: string; to: string; stops: number };
  /** 上了公交、坐上出租车定了去哪（travel/Ride.ts）：`n` 是这一局第几次。 */
  'ride:board': { kind: 'bus' | 'taxi'; n: number };
  /** 下车了：坐了多少米，付了多少；`skipped` 是出租车按跳跃键直接到的。 */
  'ride:end': { kind: 'bus' | 'taxi'; m: number; pay: number; skipped: boolean };
  /** Someone on the pavement shouted at the player (a bubble over their head). */
  'people:shout': { x: number; z: number; text: string; follow?: { readonly x: number; readonly y: number; readonly z: number } | null; name?: string; secs?: number };
  /**
   * Someone says `text` out loud (audio/Babble.ts gives it a voice): at (x, z), or in the player's
   * car when x is NaN (a passenger). `id` lets a new line from the same speaker cut the old one off.
   */
  'npc:voice': { text: string; voice: { pitch: number; rate: number; bright: number; fem?: number; age?: number; character?: string }; x: number; z: number; id?: string };
  /** A story chapter was done (story/): whose it was (laok, xiaoyu, daliu, wang). */
  'story:done': { chapter: string; who: string };
  /** A main-story chapter passed (campaign/), with its medal. */
  'campaign:passed': { id: string; medal: string };
  /** The next chapter's giver called: `go` is 「现在过去」. */
  'campaign:call': { id: string; go: boolean };
  /** A hailer is getting into the taxi (missions/): which one (`MissionApi.hailers`). */
  'taxi:board': { id: number };
  /** 帮路人办完了一件事（favours/）：哪一种（deliver、photo、lift、find）。 */
  'favour:done': { kind: string };
  /** 问了一回路（favours/）：指的是导航目标（`target`）还是附近的一件事。 */
  'favour:way': { target: boolean };
  /** 路人开口求了一件事，玩家应了（`taken`）还是回绝了。 */
  'favour:asked': { kind: string; taken: boolean };
  /** 街头合影的快门（audio/ 出声）。 */
  'favour:photo': Record<string, never>;
  /** A taxi fare was paid (missions/). */
  /** `stars`: 评星的乘客（普通、话痨）给了几颗，1–5；别的乘客是 0。 */
  'taxi:fare': { pay: number; kind: string; stars?: number };
  /** A street event's race against the red saloon ended (events/). */
  'challenge:result': { won: boolean };
  /** A traffic officer blew the whistle (life/). */
  'life:whistle': { x: number; z: number };
  /** A new face for the journal (人物志): `id` (npc/Journal.ts), its name, how many met of how many. */
  'npc:met': { id: string; name: string; n: number; of: number };
  /** A witness finished phoning the police about the player. */
  'people:report': { x: number; z: number };
  /** The player's car knocked a bin, a shared bike or a railing flying (city/Knock.ts). */
  'prop:hit': { kind: 'bin' | 'bike' | 'rail'; x: number; y: number; z: number; speed: number };
  /** A blow landed in a fist fight (combat/): `power` 0..1, `blocked` taken on the forearms, `toPlayer` the player was hit. */
  'combat:hit': { x: number; z: number; power: number; blocked: boolean; toPlayer: boolean };
  /** A fist or foot swung (the whoosh), whether it lands or not. */
  'combat:swing': { x: number; z: number; heavy: boolean };
  /** A gang member down for good. */
  'combat:ko': { x: number; z: number };
  /** A finisher: a fighter kicked into a car or a wall at (x, z), the point of impact. */
  'combat:finisher': { x: number; z: number; kind: 'car' | 'wall' };
  /** A counter: the player caught one winding up. */
  'combat:counter': { x: number; z: number };
  /** A move that scores in the street combo (stunts/): a near miss, a drift, a jump... `points` before the multiplier. */
  'stunt:event': { kind: 'near' | 'drift' | 'air' | 'oncoming' | 'redlight' | 'smash' | 'evade' | 'shortcut' | 'takedown' | 'underplane'; points: number };
  /** A stunt ramp or overpass flown (stunts/Jumps.ts): which (`ramp`), from where, how far (m). */
  'stunt:jump': { ramp: number; x: number; z: number; dist: number; over: boolean };
  /** The combo ended: banked as `cash`, or `lost` in a crash (cash 0). */
  'stunt:bank': { points: number; cash: number; lost: boolean };
  /** A 兔儿爷 collectible was picked up (collect/). */
  'collect:found': { x: number; z: number; found: number; total: number };
  /** A landmark checked in (checkin/): the first visit to it. */
  'checkin': { id: string; x: number; z: number; found: number; total: number };
  /** The landmark asked for (CheckinApi.want: the day's, daily/) reached, checked in before or not. */
  'checkin:visit': { id: string };
  /** 上了飞机（aircraft/，2026-12-03）：直升机还是小飞机，租的还是自己的。 */
  'air:board': { kind: 'heli' | 'plane'; own: boolean };
  /** 一段飞完（落地）：这段飞了多少米。 */
  'air:leg': { kind: 'heli' | 'plane'; m: number };
  /** 直升机落在一栋楼顶上（和上一次不是同一栋）。 */
  'air:roof': { key: string; n: number };
  /** 空中打卡（在地标上空悬停 3 秒）。 */
  'air:checkin': { id: string };
  /** 摔了。 */
  'air:crash': { kind: 'heli' | 'plane' };
  /** 南锣鼓巷 (district/): something bought at a counter, the studio's camera going off, a go on the dance machine. */
  'district:buy': { shop: string; item: string; price: number };
  'player:dress': { wear: import('../game/Contracts').Wear };
  'district:photo': Record<string, never>;
  'district:dance': { hits: number; of: number; prize: number };
  /** Round 3: a cat mewing at (x, z) (the café's lost cat, the café's own), a racket broken up, a delivery handed over. */
  'district:meow': { x: number; z: number };
  /** A 快速前往 (travel/) to (x, z): checkin/ holds the landmarks round it until the player has left. */
  'travel:jump': { x: number; z: number; id: string };
  /** 产业 (estate/): bought, improved, takings collected, the 东厢房 rented, a raid begun and over, a night's sleep. */
  'estate:bought': { id: string };
  'estate:upgraded': { id: string; up: string };
  'estate:collected': { id: string; n: number };
  'estate:safehouse': Record<string, never>;
  'estate:raid': { id: string };
  'estate:raidOver': { id: string; won: boolean };
  'estate:slept': { hours: number; wake: number };
  'district:racket': { shop: string; result: 'won' | 'lost' | 'fled' | 'paid' };
  'district:delivered': { pay: number; late: boolean };
  /** The police got the player (police/), just before the respawn: fines and the impound hang off it. */
  'wanted:busted': { level: number };
  /** A traffic car blew its horn at (x, z). */
  /** A bus pulled in at its stop (`arrive`) or pulled out, near the camera (audio/: the announcement). */
  'traffic:bus': { x: number; z: number; arrive: boolean };
  'traffic:horn': { x: number; z: number; /** The car honking (voice/: its driver may shout too). */ car?: { readonly pos: { readonly x: number; readonly y: number; readonly z: number } } };
  /** A police car was wrecked (police/); `nearPlayer`: the player was right there (a takedown). */
  'police:wrecked': { x: number; z: number; nearPlayer: boolean };
  /** The wanted level changed (`up`: it rose). */
  'wanted:level': { level: number; up: boolean };
  /** The police lost the player (not a bust): the stars they had. */
  'wanted:escaped': { level: number };
  /** 闯空侧（police/，2026-11-16）：玩家进了机场空侧（`runway`：上了跑道）。每次进去发一次。 */
  'wanted:airside': { runway: boolean };
  /** 跑道极速（trials/Runway.ts，2026-11-16）：开上跑道开始；离开跑道结束：这一趟的最高时速（km/h）、是不是个人最好。 */
  'runway:start': { id: string };
  'runway:finish': { id: string; kmh: number; best: boolean };
  /** 送豆腐 (missions/Tofu.ts): the tofu up at the top, with the water left in the cup (0..1). */
  'tofu:delivered': { water: number };
  /** 在柜台上接了一单活（errands/）：takeout、parcels、daijia。 */
  'errand:taken': { kind: string };
  /** 一单活送完了、给了钱（errands/；同时也发 `job:done`）。 */
  'errand:done': { kind: string; pay: number };
  /** A short job (missions/Jobs.ts) finished, paid; errands/ 的外卖和派件送完也发。 */
  'job:done': { kind: string };
  /**
   * 机场的乘客活送到了、给了钱（2026-11-16）：`fare` 城里接的去机场的长单、`rank` 蓄车池接的进城大单（missions/）、
   * `flight` 熟人的赶飞机、`meet` 接机（contacts/AirRuns.ts）。`toAirport`：这一单是把人送到机场的。
   */
  'airjob:done': { kind: 'fare' | 'rank' | 'flight' | 'meet'; toAirport: boolean; pay: number };
  /** 接下了熟人的赶飞机、接机（contacts/AirRuns.ts）。 */
  'airjob:taken': { kind: 'flight' | 'meet' };
  /** This player set a course's record (online/Leaderboard.ts): the board, the time (ms). */
  'rec:broken': { board: string; ms: number };
  /** 每日任务 (daily/): one done (its tier), and all three (the stamp it put on the card). */
  'daily:done': { id: string; tier: number };
  'daily:full': { stamp: number };
  /** A street race was finished (races/): which start line, the place, seconds from the green light. */
  'race:finish': { race: number; place: number; time: number };
  /** A time trial (trials/): started, a checkpoint passed, finished (medal -1 none, 0 bronze .. 2 gold). */
  'trial:start': { id: string };
  'trial:checkpoint': { id: string; i: number; of: number };
  'trial:finish': { id: string; time: number; medal: number; best: boolean };
  /** A Crazy-Taxi shift ended (missions/): what it earned. */
  'taxi:shift': { earned: number; fares: number };
  /** A text message arrived on the player's phone (story/). */
  'phone:sms': { from: string };
  'game:start': Record<string, never>;
  'game:pause': { paused: boolean };
  /** 省电档开了（core/Engine.ts 的 `lite`）：交通、行人、小地图跟着减量。 */
  'quality:lite': { on: boolean };
  /** The GPU dropped the WebGL context (driver reset / out of memory). Nothing renders after this. */
  'renderer:contextlost': Record<string, never>;
  'renderer:contextrestored': Record<string, never>;
}

type Handler<T> = (payload: T) => void;

export class EventBus {
  private handlers = new Map<string, Set<Handler<any>>>();

  on<K extends keyof GameEvents>(type: K, fn: Handler<GameEvents[K]>): () => void {
    let set = this.handlers.get(type);
    if (!set) { set = new Set(); this.handlers.set(type, set); }
    set.add(fn);
    return () => set!.delete(fn);
  }

  emit<K extends keyof GameEvents>(type: K, payload: GameEvents[K]): void {
    const set = this.handlers.get(type);
    if (!set) return;
    for (const fn of set) {
      try { fn(payload); } catch (e) { console.error(`[events] handler for ${type} threw`, e); }
    }
  }
}
