# b城追车 / B CITY CHASE（目录：drive-city）— 北京背景的 GTA 式开放世界（three.js）

设计文档：https://claude.ai/code/artifact/f84d740e-9e09-4de4-8d47-41c433772ad6（里程碑 M0–M5）。机场：`docs/airport-design.md`（机场高速和首都机场，三批，2026-11-16 三批都做了：能开到机场、机场像机场、飞机滑行和空侧玩法）。直升机和飞机：`docs/flight-design.md`（2026-12-03；三批都做了：远景层 `city/far/`、直升机和小飞机 `aircraft/`）。计划文档：`docs/gta-plan.md`（剧情任务，没有枪）、`docs/characters.md`（写实人物管线和人物标准）、`docs/melee.md`（徒步近战）、`docs/open-world-play-design.md`、`docs/street-level-design.md`（开车沉浸感和下车玩法，分三批；第一批和第二批已做，第三批做了 A7 乘客评星、C4 路人问路和小委托、C5 柜台接活、A6 车流的北京规矩、B7 名片街（11-12 收尾，待提交），剩 B6 路面断面）。

现状：M0 车辆沙盒完成（操控评审 7.0/10）；M1–M3 完成（按 OSM 还原北京到五环（2026-10-16 从四环扩出去；2026-11-08 南边沿 4 号线扩到枣园、清源路；2026-11-16 沿机场高速到首都机场；2026-11-17 接上机场二高；2026-11-30 通州：通燕高速到河北燕郊立交、京通快速路到通州万达，燕郊那一小块读河北的 OSM 提取）、分块流式加载、交通、抢车、行人）；M4 进行中——警察、地图/GPS、任务已完成，剧情战役（`campaign/`）第一幕五章已完成（见 `docs/gta-plan.md` §5–9），近战在 `combat/`。默认 `?world=city`；`?world=drift` 是漂移练习场（`driftpark/`，城里暂停菜单有入口，见 `gameplay.md`）；其他值（如 `?world=yard`）进入 M0 沙盒，只有沙盒里注册了 `ui_hud` / `ui_menu` 两个 pose。

**详细笔记在 `docs/notes/`**（从本文件原样搬过去的：每个功能的设计、数字、坑和 probe 命令，带日期，「」里是用户的原话）。动某块之前先读对应文件；新的细节写到那里，不要写到这里——本文件只放每次会话都需要的内容。

| 文件 | 内容 |
|---|---|
| `vehicles.md` | 九种车身、Blender 车辆/摩托管线（`car.py`、`import.mjs`、`pack.mjs`）、两轮车、电动车、撞击顿帧、车损 |
| `render.md` | 路灯光照图、Blender 行道树及变体、一帧的开销分布（`budget.mjs`）、车辆视锥剔除、远景层（远处的地面、矮楼、细节分块掩码） |
| `street.md` | 近处路灯和信号灯杆、护栏 LOD、街道设施、屋顶杂物、撞飞街道设施、路灯/候车亭避开车道、沿街店面 |
| `city-data.md` | OSM 数据源（pbf + osmium）、区域和走廊（新框要写 `since`，否则全图编号挪位）、机器学习建筑轮廓与高度、住宅类型、树冠与绿地、指路标志、挡路建筑、建筑下穿通道 |
| `roads-elevation.md` | 立交与高程模型（含各种坑和审计脚本）、过街天桥、地铁口、铁路、大院围墙、河道、下穿隧道、死胡同、可通行性普查 |
| `traffic.md` | 车道图、每个路口的红绿灯、单行道尽头卡死、火车、公交进站、路边停车、远景车流（ghost）、路况表和高峰（`Flow.ts`）、变道打灯、倒计时牌、电动车抢灯 |
| `people.md` | 人群身体、主角模型、行人与密度、热点和站立人群、写实 MPFB 人物和动画、近战、徒步下陷 |
| `police.md` | 通缉/目击者报警、GTA 式追捕、直升机、特警 |
| `nav-map.md` | 寻路、GPS 转向提示、地图标注（`Labeller`）、地图上的地铁 |
| `gameplay.md` | 电台、开局逃亡、战役框架与第一章、氮气/连击/车库/出租车（乘客评星、等红灯不走表）、特技坡道、断桥飞跃、兔儿爷、街头事件、地下车库、胡同捷径、短信剧情、排行榜、地标打卡、计时赛、短任务、快速前往（`travel/`）、每日任务（`daily/`）、玩法 probe |
| `npc.md` | 脚本 NPC、对话框、配音（CosyVoice 录制管线、VoiceManager）、街头遭遇、按时间的街头生活、熟人和好感度福利、问路和路人的小委托（`favours/`） |
| `online.md` | 玩家反馈（`/fb`）和回复、在线人数、账号云存档、聊天、促销兑换码、联机、赛道纪录史（`/rec`） |
| `home-park.md` | 我家（大门、车道的坑）、欢乐谷游乐设施和过山车；我家的房子（Blender 脚本、现成模型、烘焙光照，2026-12 重做，老别墅已删）的设计和做法在 `docs/home-design.md` |
| `district.md` | 精华街区南锣鼓巷：Blender 脚本 `nanluo.py`（从地安门东大街到鼓楼东大街，三处拐弯，拆成 `nanluo` / `nanluo_n1` / `nanluo_n2` 三个地标）、能进的 11 家店、店主和人流、室内相机、照相馆和跳舞机、换装（`character/hero/Wear.ts`）、小酒馆驻唱、四合院、送外卖、找猫（`district/Cats.ts`）、黑豹收保护费、小飞龙和小雨碰头；后海（地标 `houhai`、`district/Houhai.ts`：酒吧街、银锭桥、划船、冬天冰场、能进的蓝莲花酒吧）；产业和安全屋（`estate/` 记账、`district/Owned.ts`：烤串摊、小酒馆、蓝莲花能买能升级、日结进账、黑豹砸店、四合院东厢房能睡觉） |
| `landmarks.md` | Blender 地标管线（`import.mjs`、`Glb.ts` 命名约定、Blender 插件）、楼梯/挡车块、每个地标和每批次 |
| `hosting-phones.md` | 静态托管第 1-5 轮（启动下载量和时间）、加载进度条、手机分辨率、触屏操作 |
| `flight.md` | 直升机和小飞机（`aircraft/`）：飞行手感、停机坪和租买、楼顶落地（大地图楼高 + 临时顶盖）、坠毁、和通缉/客机/打卡/每日任务的关系、触屏、探针 |
| `airport.md` | 首都机场：空侧怎么划、围界、跑道/滑行道/机坪地面（`scripts/city/airfield.mjs`）、`airfield.json`、跑道漆、飞机（模型、停机、起降时刻表、复飞、碰撞体）、灯、廊桥、发动机声音、航站楼地标、机场高速的杨树和收费站 |

## 技术栈
- Vite 8 + TypeScript（strict）、three r185、@dimforge/rapier3d-compat 0.20。开发服务器：`npx vite --port 5195 --strictPort`。类型检查：`npx tsc --noEmit`。测试：`npx vitest run`。
- `npm install` 必须加 `--legacy-peer-deps`（npm 10 的 arborist 处理 vitest 的可选 peer 依赖会崩）。
- 运行时不从网络拉内容：贴图用 canvas 画（`world/Textures.ts`）或是项目自带文件，声音是 Web Audio 合成（`audio/`）加 `public/voice/` 里的录音。联网的例外（`online/`：排行榜、反馈、在线人数，都走统计服务）从不阻塞任何东西；在开发服务器和 shot mode 下默认关闭，除非传 `?lb=<base url>`。

## 架构（src/）
- `core/` — 从 gunFight 拷来精简过：Engine（固定 60 Hz `fixedUpdate` → `physics.step()` → `postStep`，然后每帧 `update(dt, alpha)`）、Input（GTA-V 键位 + 手柄 + `Input.touch`）、Physics（Rapier；碰撞组 `CG.WORLD/CAR/PROP/PED`）、Quality（low/medium/high 三档）、分辨率调节器、I18n（中/英；屏幕上每个字符串都走 `t()`）、Assets.compact、`Retry.ts`、`Boot.ts`（加载进度条）。
- `game/Contracts.ts` — 唯一的跨模块接口（VehicleApi、CameraApi、WorldApi、HudApi……）。只能增量扩展。
- `main.ts` 启动顺序：render → world（yard 或 city）→ mountain（城市西边的出城路和妙峰山，开近了才下载）→ airport（首都机场，开近了才取 `airfield.json`）→ vehicle → player → traffic → people → police → aircraft → nav → travel → estate → missions → races → park → home → garage → underground → stunts → collect → checkin → trials → intro → events → leaderboard → story →（campaign、combat、npc、life、contacts……）→ fx → audio → daily → ui。`install()` 里只能 `engine.get` 比自己早的模块；更晚的模块在运行时惰性获取。只属于城市的模块在 yard 里跳过。
- 模块一览：`vehicle/`（Rapier 刚体上的射线车，自带轮胎模型；`Spec.ts` 调校参数、`ControlFilter`、`Autopilot` 的 PathPilot、`CarKit` 实例化车涂装）、`world/`（沙盒场地）、`driftpark/`（漂移练习场 `?world=drift`：测试路口、城市街区、连续弯、定圆、8字，练习点和读数）、`render/`（天空/时间 `?tod=`、`?rain=`、CSM 阴影、后处理链、`Lighting` 材质补丁、路灯）、`city/`（OSM 分块、worker 建网格、流式加载、地标在 `city/landmarks/`、可视层在 `city/visual/`）、`mountain/`（数据边缘以西的京拉路和妙峰山山路：`scripts/city/mountain.mjs` 生成，见 `city-data.md`）、`airport/`（首都机场：跑道漆、夜里的跑道灯、停着的和起降的飞机（程序生成、确定性时刻表、复飞）、滑行进位推出（按圈排班，`Flights.ts`/`Taxi.ts`）、尾流、钻飞机、空侧查询（`Airside.ts`）、廊桥、勤务车和登机梯（`Ground.ts`）；地面和围界在城市地块里，航站楼是地标；见 `airport.md`）、`traffic/`、`parking/`、`player/`、`character/`、`people/`、`police/`、`nav/`、`ui/`、`missions/`、`campaign/`、`combat/`、`npc/`、`life/`、`contacts/`、`dialogue/`、`voice/`、`story/`、`stunts/`、`collect/`、`checkin/`、`trials/`、`events/`、`garage/`、`home/`、`park/`、`underground/`、`district/`（南锣鼓巷的店、后海）、`aircraft/`（直升机和小飞机：四个停机坪租、车行买，楼顶能落，小飞机在首都机场公务机坪；玩家坐在里面用 `setRiding`，`AircraftApi.flying`；见 `flight.md`）、`travel/`（快速前往的表：只收要下车或玩法起点的地方；`Metro.ts` 坐地铁；`Ride.ts` 坐公交、打车，系统名 `transit`）、`street/`（全城店面的柜台：徒步走到沿街店面前按 F，按招牌的行当吃、买、修车、换装；「吃遍北京」）、`errands/`（柜台上接的活：外卖、派件、代驾，最后一段下车走）、`favours/`（徒步对着路人按 F：问路；约八分之一的路人头顶有「！」，带一件小委托——捎东西、合影、搭车、找钥匙）、`estate/`（产业的账：按游戏时钟进账、柜上最多 3 天、半夜日结、砸店排期、睡觉；店本身由所在的系统 `register()`）、`daily/`（每日任务：按现实日子早上 5 点换三个，只听现有事件记进度，集章换限定车漆和衣服）、`lightup/`（点亮北京：开过的路记成 32 米的格子，大地图上亮起来，环路一圈给车漆）、`weather/`（阵雨，冬天是雪）、`damage/`、`audio/`（含交通台、街头声景、语音导航）、`online/`。
- 材质用 `userData.wet = 'ground' | 'surface' | true` 开启湿润效果；`uniforms.uNight` 驱动灯和窗户；`RenderSystem.prepare(root)` 在流式加载的分块加入场景前打补丁。

## 重建城市（改了 `scripts/city/` 或 OSM 数据之后）
- `node scripts/city/extract-pbf.mjs`（需要 `brew install osmium-tool`；改了它的过滤条件后要删掉 `.cache/osm-pbf/filtered.osm.pbf`），然后 `node --max-old-space-size=12000 scripts/city/build.mjs`（约 6 分钟；末尾会自动跑 signs、entrances、footbridges、railways、tunnels、shelters、metro、places、sites、netpack 这些步骤）。重建后再跑 `node scripts/city/flavours.mjs`（店招的片区口味，读 `places.json` 和 `network.json`，见 `street.md`）。
- **重建后必须重启 Vite 开发服务器**：它可能对改写过的 `public/city/*.json` 返回 `index.html`（报 `SyntaxError: Unexpected token '<'`）。
- **扩图不能让老地块变**（2026-11-16 机场那次第一遍改了 3556 个老地块）：新框写 `since`；按顺序编号的东西（填充小区楼和围挡、机器学习建筑、绿地）新批次排在后面或用自己的编号段；高度栅格的原点钉死（`HG_ORIGIN`）；跨在新旧框边上的多边形只按自己那批的框处理；新读进来的标签（如 `aeroway`）只在新框里输出。重建后 `git status --short public/city | grep "^ M.*t_"` 数老地块，应该只剩新框边上和新加东西经过的那些（见 `city-data.md`「机场高速和首都机场」）。
- 不要随便重跑 `Spots.gen`（会挪动所有坡道、打乱存档进度编号）。改了任何城市图层后，重跑 `jumpprobe`、`shortcutprobe`、`underprobe`（在 `.scratch/`）；改了道路或桥面还要跑 `roads-elevation.md` 里的审计脚本。

## 到处都会踩的坑
- **瞬移车辆或手动 tick 的 probe 测不出真实帧循环里的 bug。** 单行道尽头的游戏卡死、开局卡在「准备中」、别墅车道和大门卡车，用这种 probe 都没发现。玩家报告的问题，一律从标题画面开始跑真实帧循环来测（参考 `introlive.mjs`、`homefreeze.mjs`、`nightreal.mjs` 的写法）。`stepFixed` 不会跑 `update`，也不会调 `input.poll()`。
- shot mode（`?shot=1`）会关掉很多系统（story、campaign、npc、life、standers、contacts、打卡、intro、延后加载的内容），要用得传对应参数（`?campaign=1`、`?contacts=1`、`?checkin=1`……）。
- 普通开发服务器上跑长时间 probe 时不要改 `src/`（HMR 会在中途重载页面）；长测用 `FROZEN=1 npx vite --port 5198`，改代码或重建城市后要重启它。
- **高架和桥面的碰撞体只在镜头附近才建**：任务里的脚本车（`ScriptCar`）开到离镜头几百米外的高架上会穿过桥面掉下去（第五章车队就这样掉到了桥下）。远处的任务车要放在地面路段，或者像 `m5.ts` 的 `deckGuard` 那样托住。
- **资源地址只能用相对路径**：拼地址用 `import.meta.env.BASE_URL` 或 `new URL(…, document.baseURI)`，**不能用 `location.href`**；`<audio>`、`<img>` 这类元素要设 `crossOrigin = 'anonymous'`。国内玩家的页面带一个指向阿里云镜像的 `<base>`（见 `hosting-phones.md`「国内镜像」）。`npm run deploy` 会同步镜像，所以要有服务器的 ssh 权限，没有就设 `NO_MIRROR=1`。
- **实体车只在玩家身边**（2026-11-11 轻量车，见 `traffic.md`）：`TrafficApi.cars()`、`nearestCar()` 只有玩家身边 55–115 米内的车，再远的是 `Ghosts.ts` 的轻量车，没有刚体，撞不到也抢不了。别的模块要在远处用一辆真车，得自己造（`spawnRunner`、`ExternalCars`）；任务车带 `blocking()` 的话周围 22 米会有实体车。`?lightcars=0` 回到老做法。
- **坐在公交、出租车里的玩家**（2026-11-11，`travel/Ride.ts`）：`pl.mode` 还是 `'onfoot'`，`pl.riding` 为真，`pl.position` 跟着那辆车走，自己的车留在原地。按「徒步的玩家在哪」做事的代码（让行、搭话、柜台）要先看 `pl.riding`；给坐着的人的 F 提示要带 `Interaction.riding`，别的提示坐着时不生效。
- **`LaneGraph.project(l, x, z, hint)` 只在 `hint` 附近（前 25 米、后 40 米）找**，是给跟着车走的司机用的；问「这个点离这条路多远、在它的多少米处」要用 `nearestOn(l, x, z)`（2026-11-11，见 `traffic.md`）。
- `world.contactPairsWith` 返回的是 broad-phase 配对：说"碰到了"之前要确认 manifold 里真有接触点。
- `render/Lighting` 串联 `onBeforeCompile` 钩子，并在第一次打补丁时冻结材质的 program key——永远不要覆盖钩子（否则人群全部塌回绑定姿势），也不要事后改 shader define（会复用旧 program）。
- 人爬楼梯靠的是 walk-only 坡道（`walkOnly`）：用盒子拼的台阶能站不能走；而人能走的坡车也能开，所以坡道的碰撞过滤去掉了 CAR，另外再配一个只挡车的块（`CarStops`）。有楼梯的地标必须传 `colliders`。详见 `landmarks.md` / `home-park.md`。
- 地标的 footprint 只会删掉 OSM 建筑；树、路灯和街道设施要用 `clear` 区域（或 `streetClear`）清掉。
- Rapier 0.20 每步积分 4 个子步，靠每步冲量托住的刚体静止时会报 vy ≈ -0.375·g·dt（判断静止用水平速度）。冲量会立即改变速度：先收集所有车轮的力，再统一施加（见 `Vehicle.step`）。角色控制器会慢慢陷进巨大的碰撞体；`OnFoot.step` 用一条向下的射线把脚抬回地面。
- zsh 里 `for a in "8 -60"; do node probe.mjs $a` 只传了一个参数；probe 会拒绝非数字参数。
- 热路径性能：游戏里 `Matrix4.toArray` / `setMatrixAt` 比普通循环慢约 30 倍；`CarKit` 用 `put16`。热路径里每帧不分配内存。
- 提交不等于部署：统计服务器（`../stats`）要把 `worker.js`、`server.mjs`、`schema.sql`、`mp.mjs`（联机，2026-10-29 起）拷上去并重启（见 `../stats/README.md`）。伪造心跳的 probe 绝不能指向线上服务器。
- 配音台词：改了要说的台词后，依次重跑 `scripts/voice/lines.mts` / `dialogue.mts`、synth、`dialogue-pack.mjs`（见 `npc.md`）。改 `assets/voice/lines.json`，不要改 `bcity/` 里那份。

## 操控测试（M0 验收）
- `npx vitest run` — `vehicle/Handling.test.ts` 在 Node 里无头运行（Rapier，<1 秒），用真实的 Vehicle 和真实的 ControlFilter 开车，结果写到 `.scratch/handling-report.txt`。Vitest 会隐藏通过用例的控制台输出：看报告文件。
- `TRACE=fig8|fig8key|powerdrift|park|slope|accel|brake|handbrake npx vitest run src/vehicle/Trace.test.ts` 把时间轨迹写到 `.scratch/trace-<name>.txt`。
- 评审循环：一个严格的操控评审子代理按 GTA-V 街机手感打分，必须 >= 7/10（第一轮报告和 probe 在 `.scratch/critic/`）。它发现的每个问题在 `Handling.test.ts` 里都有回归测试。
- 键盘转向（`ControlFilter` 的 `KEYBOARD`）是一阶滞后，不是速率限制器（速率限制器会让点按的平均效果约等于占空比的平方）；按键的舵量和转弯力成正比（`Vehicle.ts` `keyAngle`，2026-11-25），车身另有一个只对按键起作用的转向力矩（`KEYAID`）：改它要跑全车身普查 `.scratch/feel/stab.test.ts`（低速给多了，踩着油门按住方向就甩圈）；松键回中另有一个滞后（`tauRelease`）。`.scratch/sweep/keys.test.ts` 会扫这些参数。
- 一次只改一处，改完跑全套：修一个问题常常会让别的 probe 结果变化。

## 截图
- `node scripts/shot.mjs --poses all --out shots/rN [--hud] [--lang zh]` 渲染 `debug/ShotPoses.ts` 里的每个 pose（`?shot=1`，固定 dt，结果确定）。城市：`--world city`，额外参数 `--params "tod=22&rain=1"`。所有 pose 在同一个页面里跑，每个 pose 必须重置共享状态（`wanted.clear()`；重置车辆会把玩家放回车里）。`ui_*` pose 总是显示 HUD。

## 实测数据（M2 Pro，1600x900，城市出生点）
- high 约 324 次 draw call / 0.8M 三角形，low 约 140 / 0.34M；low GPU 约 7 ms，high 约 13.5 ms。固定步约 0.4 ms。
- `node .scratch/render/perf.mjs http://127.0.0.1:5195 high,low run "world=city"`；`node .scratch/tam/budget.mjs "fx,fy,fz>tx,ty,tz" [quality]` 按网格类别拆分一帧的开销；`node .scratch/soak.mjs 90 high` 查内存泄漏。GPU 同步的数字随机器负载波动很大：要对比就前后紧挨着跑。
- 慢网速下的启动：`MODE=play KBPS=100 node .scratch/bootbytes.mjs <url>`，被测的构建用 `node .scratch/serve.mjs` 提供（见 `hosting-phones.md`）。

## 约定
- 物理和玩法逻辑放在 `fixedUpdate`/`postStep`，画面放在 `update`（用 `alpha` 插值；`VehicleApi.renderPos/renderQuat`）。
- 重复的东西用实例化；刹车印和烟各只占一次 draw call。
- **省电档 `engine.lite`**：弱手机在最低画质下自动打开，CPU 是瓶颈。新功能如果按数量花 CPU（车、人、每帧重画的界面），要在省电档下减量（读 `engine.lite`，或者听 `'quality:lite'` 事件）。看手机帧率用 `.scratch/phone/` 里的探针（见 `hosting-phones.md`「手机帧率」）。
- **支线内容不能自己抢导航**：主线靠委托人来电和黄线引导；支线（冒险、街头事件……）可以在玩家面前发生，但不能自己设 `mission` 导航目标盖掉主线的 `story` 目标，等玩家接了再指路（2026-10-18：开局冒险第 14 秒自己开始、抢走指向老K的黄线，进城的 32 个会话只有 2 个开始主线；见 `gameplay.md`「主线来电」）。
- macOS 文件系统不区分大小写：不要建两个只有大小写不同的文件（`poses.ts` 曾覆盖掉 `Poses.ts`）。
- 新功能的说明：在对应的 `docs/notes/` 文件里加一条带日期的条目，「」里写用户原话，用中文写（代码标识符、命令保持原样）；只有跨模块的规则才写到这里。`docs/notes/` 里现有的英文笔记按需翻译：改到哪块功能，就把那块的条目顺手翻成中文。
- 提交信息用中文，前缀 `driveCity：`，用户要求时才提交。
- **每次发布先写更新内容**（2026-12-02 起）：在 `src/ui/changelog.json` 最前面加一条，版本号比上一条大 1（`1.113` → `1.114`），日期，给玩家看的中文和英文几句（不是开发笔记）。没写 `npm run deploy` 会拒绝；发布完它自动存到统计服务器的更新记录（见 `online.md`「版本号和更新内容」）。
