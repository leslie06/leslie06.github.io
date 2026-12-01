# 我家重新设计（设计稿，2026-12-01，还没动代码）

用户：「我的家当时是根据几张图片建造的，感觉体验感很差。可以借鉴GTA6或者同类型的游戏，重新设计我的家。要让我的家有真实感和生活气息。」「先不要写代码，先设计。有没有现成的模型可以直接做的？要求做成类似gta6那种家」

带户型图和模型图片的完整版：https://claude.ai/artifact/5a5GyUgDC9fcxvyiMuyfEJ （源文件是会话里的临时文件，改设计时以本文件为准再重新发布）。

状态：**第 1、2 步做完了，新房子是默认的家**（`?home=old` 回老别墅），2026-12-02 已提交上线。剩第 3 步（猫、朋友串门、电视、声音）和收尾（删老别墅的代码、远处的 LOD）。风格按「车手的家」、住户按「猫加朋友串门」、缺的模型用脚本搭。

## 现在的家差在哪（`home/`，截图 `.scratch/home2/before/`）

- 一楼是 50 × 22 米的通间（`HOUSE` x -8..42、z -15..7），家具散在里面，像酒店大堂。
- 材质是纯色块，屋里没有光影。
- 能做的只有车进车库存档、主卧睡觉。没有人，没有会动的东西。

## 现成模型

- **家具和摆设有**：Poly Haven（CC0，免费可商用不署名，glTF 带 PBR 贴图，1k/2k/4k）。522 个模型里挑了 45 件，按房间：
  - 客厅：`sofa_02`、`mid_century_lounge_chair`、`modern_arm_chair_01`、`modern_coffee_table_01`、`modern_wooden_cabinet`、`gaming_console`、`boombox`、`modern_ceiling_lamp_01`、`potted_plant_02`、`hanging_picture_frame_01`
  - 餐厨：`dining_table`、`dining_chair_02`、`electric_stove`、`vintage_microwave`、`vintage_electric_kettle`、`tea_set_01`、`wine_bottles_01`、`food_apple_01`、`wall_clock`、`ceiling_fan`
  - 书房和游戏室：`metal_office_desk`、`desk_lamp_arm_01`、`classic_laptop`、`wooden_display_shelves_01`、`wooden_bookshelf_worn`、`dartboard`、`television_02`、`Ukulele_01`
  - 卧室：`painted_wooden_nightstand`、`side_table_01`、`drawer_cabinet`、`ornate_mirror_01`、`vintage_day_bed`、`potted_plant_04`
  - 车库：`steel_frame_shelves_01`、`tool_cart`、`rollershutter_door`、`bar_chair_round_01`
  - 院子和露台：`chinese_tea_table`、`chinese_armchair`、`chinese_screen_panels`、`outdoor_table_chair_set_01`、`stone_fire_pit`、`plastic_monobloc_chair_01`、`planter_box_01`
  - 清单接口：`https://api.polyhaven.com/assets?t=models`，文件 `https://api.polyhaven.com/files/<id>`（1k 的 glTF 一件约 0.4 MB，`potted_plant_02` 有 7 万面，要减面）。
- **缺的**：大床、冰箱、橱柜、衣柜、卫浴、洗衣机、平板电视、猫。补法：用户用生成出租车司机的工具再生成（猫、大床、冰箱），方正的东西脚本建，或用户下载了放进项目。
- **整栋房子和整间房间也有**（用户追问「家有现成的模型吗？」后重查；第一次只查了 CC0 的库就说没有，结论下早了）。Sketchfab 搜索接口 `https://api.sketchfab.com/v3/search?type=models&downloadable=true&q=…`，都是 CC BY（免费可商用，游戏里要写作者名），下载要登录账号，得用户来下：
  - 整套：`Appartement`（SrMonteiro，16.5 万面，装修好的公寓，uid `6a7a5fe208344b2e8123a88923dbd5b3`）；`Modern luxury villa house building with pool`（zigurat architecture studio，13.4 万面，`0e858284939343cb994233d40a48a20a`）；`American House`（AleixoAlonso，4.2 万面，带车库的坡顶独栋，屋里有没有房间未知，`798ffaeadacf4e08a2665785422fb45d`）；`Modern apartment interior`（Katydid，6 万面，`400c9069181a4342a7142433dfa3466e`）。
  - 按房间的一套（dylanheyes，风格统一）：White Modern Living Room `afb8cb0cbee1488caf61471ef14041e9`、Modern Dining Room `df3f3c9f6233447eb8b7ee129f3bace5`、Modern Kitchen `9843a830b96142a9a53f45f25304d93c`、Modern Bedroom `507aeb748bc04d1ea923cd8bac6783dc`、Modern Bathroom `9ba7e0a094694335bd8f4656611c0676`、Minimalistic Modern Office `5540183da1c7452f810f8de33734879a`。
  - 不能用的：Visthétique 的 `Modern Apartment`（300 万面）、标 NonCommercial 的、「Free Standard」授权的（dasy444 的 loft 系列：公开网页游戏会把模型文件放到网上，这条授权不稳妥）、同人作品。
  - 用之前要做的：对齐尺寸、加碰撞、压贴图（原文件 7–60 MB）、减面；屋里是否完整（天花板、背面的墙、每间都做了没有）要下载后打开才知道。
  - **下一步**：用户下载公寓、泳池别墅、dylanheyes 的客厅三个（glTF，放 `art/home/`），检查后再定用哪个；都不理想才走下面自己建的方案。
- CC0 的整屋只有卡通低模（Kenney、KayKit、Tiny Treats）。

## 借鉴什么

学做法，不照搬某一栋具体的房子：房间是人住的大小；东西讲主人的事；光是真的（白天斜阳、晚上暖灯）；在家有事可做；家会变。

## 方案：车手的两层小楼（原地重建）

- 围墙、大门、车道、车库位置不动（`GATE`、`DRIVE`、`GARAGE` x -26..-12 / z -16..-4、卷帘门 `DOOR.z -10`），存档键、快速前往、车库门逻辑照旧。
- 房子接在车库东边：x -12..0、z -13..-4，每层约 110 m²；南边门廊 z -4..-2.2。不要 1.05 米的台基，地面抬 0.3 米、两级台阶。楼梯用直跑梯（不再用螺旋梯）。
- 一层：玄关、客厅（6.5 × 4.5）、餐厅、厨房、书房、卫生间、楼梯。
- 二层：主卧、衣帽间、主卫、游戏室、客房、阳台；车库顶是屋顶露台。
- 院子：泳池缩小，木平台、葡萄架和中式茶桌、菜畦和晾衣、烧烤和火塘、半场篮球，其余草地和树。
- 做法：外壳用 Blender 脚本建（`.scratch/bpyenv` 的 bpy，和南锣鼓巷 `nanluo.py` 一套管线），家具用现成模型，光照用 Cycles 烘焙成光照图（白天、晚上各一套，按 `uNight` 混合），墙地用 CC0 实拍 PBR 贴图。预算：屋里 ≤ 18 万面、≤ 60 次绘制，开近了才下载（预计 4 MB 左右），远处只画外壳，省电档减杂物。

## 在家能做什么（F）

车库停车存档、改装、换自己的车；床睡觉；衣帽间换装（买过的随便换）；冰箱和餐桌吃东西回血；沙发看电视（交通台新闻跟剧情进度走）；书房电脑看产业账、时长、名次、主线进度；主卫洗澡回血；露台坐下看夜景听电台。

## 家记得你做过的事

兔儿爷 → 游戏室格子架；地标打卡 → 楼梯厅照片墙；主线每章 → 书房线索墙一件纪念品；计时赛和比赛 → 奖杯柜；新车型 → 车库车牌墙；钱 → 保险柜现金；产业 → 玄关钥匙和照片。

## 人气

一只猫（白天睡、晚上走动、回家到门口，能摸）；朋友按剧情进度晚上来串门（小雨打游戏、大刘烤串、老K喝茶，聊最近的剧情）；一天四种样子（早、白天、晚上、深夜）；回家时院灯和屋灯依次亮；屋里的环境声。

## 分步

0. **样板间**：只做客厅，十来件现成模型加烘焙光照，截图给用户看质感，对了再往下。
1. 房子外壳、车库、一层、楼梯、灯光；接存档、睡觉、换装、冰箱。
2. 二层、院子、进度陈列。
3. 猫、朋友串门、电视新闻、一天四种样子、声音。

## 第 0 步样板间（2026-12-01，「开始做样板间」；用户先问了「我是推倒之前的家重做，还是选现成的建筑的模型？」，定的是：推倒重做，房子自己建，现成模型只用在家具上）

一间客厅（6.5 × 4.6 × 2.75 米），当时用 `?showroom=1` 放在别墅地块南边的草地上看质感。用户认可后做整栋，样板间的代码（`Showroom.ts`、`showroom.py`）在第 1 步并进了 `House.ts`、`kit.py`、`house.py`，已删掉；下面的管线和坑照旧适用，命令以「第 1 步」的为准。

- **管线**：
  1. `python3 scripts/home/fetch-polyhaven.py model:<id> … tex:<id> …` → `art/home/polyhaven/<id>/`（glTF 1k、材质 2k jpg；CC0）。
  2. `.scratch/bpyenv/bin/python3 scripts/blender/home/showroom.py --out .scratch/home2/showroom --bake [--night] [--preview] [--samples 320]`：外壳用脚本建（朝屋里的面片：地、顶、四面墙绕开门窗、窗套、踢脚线、门、窗框、窗帘、地毯、电视），家具 `place(id, x, y, z, 朝向, decimate=…)`，Cycles（Metal GPU）把漫反射的直接光加间接光烘成两张 2048 的光照图（外壳、家具），导出 `showroom.glb`（只带颜色贴图，两套 UV）和 `lm_*.npy`。白天约 6 分钟，晚上（点光源）约 15 分钟。
  3. `python3 scripts/home/lightmap.py .scratch/home2/showroom public/models/home`：去噪（对数域双边滤波）、除以 1.25、sRGB、WebP，写 `showroom.json`。
  4. `node scripts/home/pack.mjs in.glb public/models/home/showroom.glb`：贴图 WebP（外壳 1024、家具 512）、meshopt。
  5. 游戏：`src/home/Showroom.ts`。截图 `PORT=5198 [NIGHT=1] node .scratch/home2/shots.mjs 前缀 "quality=high&tod=15"`（FROZEN 的 vite，改了代码要重启）。
- **画法**：不受场景灯影响的 `MeshBasicMaterial`，颜色贴图 × 光照图（第二套 UV，`lightMap.channel = 1`）。亮度 = π × 1.25 ×（游戏太阳强度 ÷ 烘焙太阳 4.2）× 室内提亮 2.2，所以屋里和窗外是同一个曝光。光泽：房间中心拍一张立方体贴图，材质里按菲涅耳加上去，反射方向按房间盒子做视差修正；每种材质的强度在 `GLOSS` 里按名字给。
- **数字**：46 件现成模型（含杂物），13.1 万三角形、71 个材质（71 次绘制，以后要合图集）；`showroom.glb` 3.7 MB，光照图白天 0.76 MB、晚上另一套。
- **坑**：
  - glTF 导入的物体是四元数旋转，设 `rotation_euler` 没用，先 `rotation_mode = 'XYZ'`（挂画和挂钟第一遍全是侧着的）。
  - 墙的面片朝向反了的话：烘焙时被天光照得雪白，游戏里被背面剔除。法线 = (b−a)×(d−a)，写完算一遍。
  - 家具的光照图 UV 不能用 smart project（11 万三角形的叶子茶杯切成几千个碎片，图集九成是空的）。用每件模型自己的 UV（Poly Haven 的贴图是烘的，UV 不重叠），按表面积分格子排进图集（`furniture_lightmap_uvs`）。
  - 金属材质的漫反射烘出来是黑的：烘之前把所有材质的 Metallic 断开设 0。
  - gltf-transform 的 `prune()` 默认会删掉没有贴图用到的第二套 UV，游戏里光照图全黑：`prune({ keepAttributes: true })`。
  - Blender 里用节点给贴图调色（提亮墙面），导出的 glb 里没有：改成先生成一张调好的贴图（`derived()`）。
  - 面光源朝自己的 −Z：窗口的 portal 要绕 X 转 +90° 才朝屋里。
  - 相框和钟面的玻璃是半透明材质，按不透明画就是一块黑板：单独做成带反光的透明片。`postcard_set_01` 是一张朝墙的单面片，烘出来是黑的，先隐藏。
  - `potted_plant_02` 7 万面、`tea_set_01` 4 万面……小东西要狠减面（`decimate=0.1–0.3`）。
- **还差的**（做整栋时补）：人物在屋里的受光（现在场景的太阳会直接照进来）、白天晚上两套光照图按 `uNight` 渐变、材质合图集、碰撞、平板电视的画面、更多杂物（缺的那几样：大床、冰箱、橱柜、卫浴）。

## 第 1 步：房子、车库、一层（2026-12-02，用户看了样板间：「质感可以，按这个做」）

当时 `?home=new` 才换成新房子；第 2 步做完后新房子是默认（见「第 2 步」）。

- **户型**（Blender 坐标，Y = −游戏 z；`house.py` 里 `ROOMS`、`OPENINGS` 两张表）：
  - 车库 x −26..−12、y 4..16（位置和卷帘门不变）；小楼 x −12..0、y 4..13，每层 108 m²；南边门廊 y 2.2..3.9。
  - 一层：门厅（x −12..−9.5，北半边是楼梯）、客厅连餐厅（x −9.5..0、y 4..8.5）、书房、卫生间、厨房（y 8.5..13）。
  - 二层（房间下一步装修，门先关着）：楼梯厅、走廊、主卧、衣帽间、主卫、游戏室、客房；车库顶是露台。
  - 楼梯：两跑、中间一个平台，每跑 9 级（踏步 0.27、踢面 0.167），碰撞是每跑一个斜面凸包加平台的盒子。
  - 高度：车库地面 0.04，一层地面 0.20（门廊一级台阶、车库进门一级，都是 walkOnly 斜面），二层 3.20，屋顶 6.25。
- **管线**：`showroom.py` 拆成 `kit.py`（材质、面片、光照图排布、现成模型、烘焙）和 `house.py`（户型、固定家具、摆放、灯）。
  1. `.scratch/bpyenv/bin/python3 scripts/blender/home/house.py --out .scratch/home2/house --bake [--night] [--preview --views a,b] [--export]`
  2. `sh scripts/home/build-house.sh`：`lightmap.py`（→ `public/models/home/lm_<区>_<shell|furn>[_night].webp`、`house.lm.json`）、`pack.mjs`（→ `house.glb`）、`house.json` 拷到 `src/home/`（房间盒子、碰撞体、能用的东西的位置：开局就要，随主包走）。
  - 墙面不再用 smart project：每个面片在图集里一个矩形，按高度排架子（`kit.pack_lightmap`），全区一个密度。
  - 每个房间一个 `<room>__shell`、一个 `<room>__furn`；光照图按区（`g` 一层、`gar` 车库、`u` 二层）各一张墙地的、一张家具的。
  - 橱柜、冰箱、灶台上的烟机、洗手台、马桶、洗衣机、保险柜、线索板、车库工作台是脚本搭的盒子（进墙地那张光照图），其余是 Poly Haven 的模型。
- **游戏**（`src/home/House.ts`，`home/index.ts` 里 `NEW_HOME` 的分支）：
  - 离家 260 米内才下载；70 米外不画家具。屋里是不受灯影响的材质（颜色 × 光照图），屋外（`ext`）是普通材质走 `render.prepare`。
  - 每个房间一张反射贴图，一帧拍一个房间（离得近的先拍），换昼夜后重拍。
  - 天黑（`uNight` > 0.6，回到 0.35 以下才换回来）换晚上那套光照图，白天那套释放；灯泡、灯管、电视屏幕自己发亮。
  - 室内相机：`CameraApi.indoorHome`（新加的；`indoor` 每帧被 district 写，不能共用）。
  - 能用的：车库停车存档（原来的逻辑，位置没变）、冰箱吃东西回满血（20 秒一次）、沙发睡觉（`EstateApi.sleep`，卧室装修好之前先睡沙发）。
  - 地块：`Villa.ts` 的 `plotEdge`（围墙、树篱、大门）老别墅和新房子共用；`newGrounds` 是草地、车道、回车场、门廊前的路、不挡房子的树；碰撞体 = 围墙 + `house.json`。
- **验证**：
  - `PORT=5198 node .scratch/home2/housewalk.mjs`：真的人物控制器从回车场上门廊，进门厅、客厅（沙发后面和电视柜前面两条过道）、餐厅、厨房、卫生间、书房，上两跑楼梯到二层走廊，下来进车库、出卷帘门。第一遍客厅过不去：沙发和茶几、茶几和电视柜之间只有 0.39 米，人物胶囊宽 0.56 米——**过道至少留 0.8 米**（现在电视柜前 0.8、沙发后 1.2）。
  - `PORT=5198 node .scratch/home2/houseshots.mjs 前缀 "quality=high&tod=15" [机位]`：游戏里的截图。
  - `npx vitest run src/home/House.test.ts`：房间、碰撞体、车位和卷帘门口是空的、能用的东西站得到、门是通的窗是实的。
- **数字**（2026-12-02）：`house.glb` 6.55 MB、14.2 万三角形、133 个材质；光照图白天 5 张约 1.5 MB、晚上 5 张约 0.8 MB（各区 2048，二层和车库家具 1024）；200 个碰撞体；`house.json` 进主包。在家里时一帧约 820–890 次绘制（城里平时 320–380）：**上线前要把家具按房间合图集**。烘焙：白天约 12 分钟、晚上约 7 分钟（192 / 128 采样，机器不干别的时）。
- **每个房间的亮度拉平**：朝北只有一扇窗的房间烘出来只有客厅的三分之一亮。`house.py` 导出时算每个房间墙地的平均亮度（`rooms[id].lum` / `lumNight`），游戏里把光照图强度乘 `clamp(0.13 / lum, 1, 2.6)`，像眼睛进了暗屋会适应。
- **坑**：
  - 外墙的网格不能 `attach` 到一个还没进场景的组里再挂上去：世界矩阵按没有父节点算，挂上后整体偏出去一个锚点的距离（外墙跑到 4.5 公里外，从屋外看到的是屋里墙面的背面，上面还印着家具的影子）。现在外墙留在原位，逐个 `render.prepare`。
  - glTF 导出的材质默认是双面的（Blender 不开背面剔除）：屋里的墙面要设回 `FrontSide`，外墙也是（双面进阴影图，屋顶边上一条黑缝）。
  - 窗洞、门洞侧面的四个面，两种朝向的墙绕向正好相反，第一遍 `flip` 写反了：全部朝墙里，烘焙时没光、设成单面后又看不见。
  - 一层的地面离城市地面只有几厘米，城里的草地和铺地带深度偏移（`layer`）：屋里的地板不给偏移的话，斜着看草地会盖在地板上（车库里一片草）。`House.ts` 的 `lift()`；地块的草地和回车场也不铺到房子底下（`tileAround`）。
  - 暗房间的光照图有零星黑点（采样不够的像素接近 0，对数域的双边滤波把它们当边缘留着）：先 5×5 中值滤波。
  - 窗玻璃晚上要换成深色，浅色的膜盖在黑夜上像磨砂玻璃。
  - 有形态键的模型（`rusted_wheel_rim_01`）上不了减面修改器：先 `ob.shape_key_clear()`。
  - `steel_frame_shelves_01`、`bench_vice_01` 导进来大了十倍（`scale=0.1`）。
  - Python 写到文件的输出是整块缓冲的，烘焙进度要 `flush=True` 才看得到。
  - `pgrep -f 脚本名` 的等待循环会把自己（命令行里也有这个名字）算进去，两个这样的循环互相等，永远不结束：等日志里的结束标记。

## 第 2 步：二层、露台、院子、进度陈列，换成默认（2026-12-02，用户：「继续」）

新房子现在是默认的家，`?home=old` 回老别墅。2026-12-02 提交上线（「提交上线」）。老别墅的代码（`Villa.ts` 里房子的部分、`Furniture.ts`、`Stair.test.ts`、`Villa.test.ts`、`Poses.ts` 的 `home_*`）还留着，Node 里的测试没有 `location`，测的还是它；确认新房子没问题后再删。

- **二层**（门都开了）：主卧（脚本搭的床：底座、床垫、被子、枕头、床头板；床头柜、五斗柜、扶手椅、吊扇、窗帘）、衣帽间（西墙一排柜子，一半敞开挂着衣服；长镜、换鞋凳）、主卫（浴缸、洗手台和镜子、马桶、淋浴隔断）、走廊（长地毯、照片墙）、游戏室（三层搁板、旧电视和游戏机、沙发床、货架）、客房（单人床、柜子、盆栽）。楼梯厅西墙开了门通车库顶的露台。
- **露台和院子**（屋外，普通材质，不烘焙）：露台有桌椅、火塘、塑料椅、花箱、烤炉；院子有葡萄架（下面中式茶桌和四个凳子）、回车场边的篮球架、东墙边的花箱、车库北墙的空调外机。泳池、木平台、躺椅、葡萄架下的铺地在 `Villa.ts` 的 `newGrounds`（`Layout.ts` `NEW_POOL`、`NEW_TRELLIS`）：泳池是 0.45 米高的石砌池沿围起来的，人进不去。
- **能用的**（`home/index.ts`）：主卧的床睡觉；衣帽间换衣服（`district.wearPanel('owned', …)`，新加的 `'owned'` 只列买过的，不卖东西）；主卫淋浴回 40 点血（一分钟一次）；冰箱、沙发、车库照旧。
- **进度陈列**（`home/Progress.ts`，位置在 `house.json` 的 `slots` / `walls`）：兔儿爷 → 游戏室搁板（用 `collect.figure` 的模型，27 个位置）；地标打卡 → 走廊南墙的照片（画出来的卡片：天色、楼的剪影、地名，68 个位置）；计时赛奖牌 → 书房搁板的奖杯；车库里有过的车 → 车库南墙的车牌；钱 → 保险柜上的钞票（1 千、5 千、2 万、5 万、15 万、50 万各一摞）；主线通关章数 → 书房搁板上的纪念品（保温杯、相机、账本、望远镜、怀表：它们在 glb 里是单独的 `study__sv1…5`，`House.setKeeps` 开关）。不在烘焙里的东西颜色乘 `House.shade(房间)`。
- **合并**（上线前说好要做的）：
  - 纯色材质（踢脚线、门框、门扇、天花板、五金……）不再各是一个材质：`kit.flat_mat` 把颜色写到顶点上，由一个 `flat` 材质画（电视、玻璃、镜子除外）。
  - 家具的颜色贴图按区烘成一张图集（`kit.furniture_atlas`，用光照图那套 UV：一层和二层 4096、车库 2048），一个区的家具一个材质；镂空的叶子、玻璃、夜里要亮的灯留着自己的材质。一层 113 个材质合成 1 个。
  - 结果：glb 里 133 → 64 个材质（房间多了一倍）；在客厅里看，房子占的绘制次数约 500 → 130（高画质 741 对 609，低画质 389 对 269：`PORT=5198 node .scratch/home2/calls.mjs [low]`）。院子里的小家具不投影子。
- **数字**：`house.glb` 9.41 MB、23.2 万三角形、64 个材质、57 张贴图；光照图 12 张；`public/models/home` 共 12 MB；238 个碰撞体。三角形超了原来说的 18 万（二层和院子加进来的），远处只画外壳的 LOD 还没做。
- **验证**：`housewalk.mjs` 70 个路点全过（一层、两跑楼梯、二层每个房间、露台、车库）；`homedrive-new.mjs` 开车进车库存档；`PORT=5198 node .scratch/home2/progress.mjs 前缀`（存档里放上兔儿爷、钱、通关章节再打卡 23 处，截陈列的图）；`House.test.ts` 加了位置够不够（兔儿爷 ≥ 25、照片 ≥ 62）。全套 486 条通过。
- **坑**：
  - 把家具并成一个物体之后，被并掉的那些 Python 引用就失效了（`ReferenceError: StructRNA … has been removed`）：要单独留着的（纪念品）先记下来再并。
  - `fabric_pattern_05` 这类布料没有 `Diffuse`，只有几种 `col_*`；毯子改成用 `cotton_jersey` 调色。
  - 照片墙第一版只够 51 张（62 个地标）：墙面从 0.95 米高加到 1.3 米，4 排。
- **地面铺装的层**：新地块的回车场、车道、葡萄架下的石板、泳池边的木平台用 `vCourt` / `vPave` / `vDeckLow`（深度偏移 5.5，压过城里草地和铺地的层）。原来的 `vConcrete` 只有 2，从车道上斜着看，卷帘门前那段回车场是一片草；`vTravertine`、`vDeck` 根本没有偏移，铺在地上整块看不见。
- **原文件不进仓库**：`art/home/polyhaven/`（约 300 MB）在 `.gitignore` 里，清单是 `scripts/home/polyhaven.txt`，`python3 scripts/home/fetch-polyhaven.py $(grep -v "^#" scripts/home/polyhaven.txt)` 重新下载。
- **真实帧循环**：`PORT=5198 node .scratch/home2/reallive.mjs out.png`——从标题进城、快速前往「我家」，新房子加载出来、卷帘门开着、没有报错。
- **还差的**（第 3 步和收尾）：猫、朋友串门、电视画面、屋里的声音、一天四种样子（现在只有白天和晚上两套）；房产钥匙；马桶浴缸这些还是方块；远处的 LOD；删老别墅的代码。

## 手机：一到家网页就被系统杀掉（2026-12-01，上线当天用户发来 iPhone 上 Chrome 的「无法打开此网页」：「苹果手机一直报这个错」）

- **原因**：新房子上线时没有手机档。贴图全按电脑的尺寸加载（两张 4096 的家具图集、一张 2048、17 张 1024、37 张 512，加六张 2048 的光照图），显卡里约 450 MB；而 iPhone 的网页在低画质下本来就贴着系统的内存上限（`docs/notes/hosting-phones.md`「iPhone 玩一分钟网页崩溃」起的几条）。房子离家 260 米内才加载，所以城里没事，一回家就被杀。上线前我只在电脑上量过 draw call，没量手机内存。
- **量**（`node .scratch/phone/homemem.mjs <地址> low intro=0`，iPhone 横屏模拟、正式构建放本地 `serve.mjs`，进城 4 秒快速前往「我家」，每 2 秒记网页进程 + 显卡进程的物理占用；`AWAY=1` 再开到 1 公里外、再回来、镜头放进客厅截图）：

  | 构建 | 在家时显卡进程 | 两进程合计 |
  | --- | --- | --- |
  | 上一版（老别墅，`881773db1`） | 约 765 MB | 约 2.68 GB |
  | 新房子上线那版（`02e0e8091`） | 约 1220 MB | 约 3.16 GB |
  | 改完 | 约 900–940 MB | 约 2.7–3.0 GB（网页进程本身每次差 ±150 MB） |

- **改了的**（`House.ts` 的 `PHONE`：`matchMedia('(pointer: coarse)')`，和地标的手机档同一个判断）：
  - 手机取小一半的文件：`house.m.glb`（`pack.mjs … --phone`：图集边长减半、外壳 512、零散的 256，6.2 MB）和 `lm_*.m.webp`（`lightmap.py` 在线性空间 2×2 取平均，1024）。`build-house.sh` 两份一起出；电脑那份逐字节不变。
  - 光照图在手机上用 `ImageBitmapLoader`：上传显卡后 `Assets.compact` 会关掉位图。`<img>` 的那种只有 `blob:` 地址的才释放，光照图是普通地址，解码后的副本在 iPhone 上会一直留在网页进程里。
  - 手机上离家超过 `UNLOAD`（420 米）整个卸掉（几何体、材质、贴图、每个房间的反射贴图），回来从浏览器缓存再加载；几何体上传显卡后不留内存副本（`freeAfterUpload`）；房间的反射贴图 128 → 64（模糊级数减 1，看着一样）。
- **验证**：手机模拟下白天、夜里的客厅、主卧、车库截图和电脑版对得上（`PHONE=1 PORT=… node .scratch/home2/houseshots.mjs …`）；走远后 `house.ready` 变假、贴图数 242 → 168，回来重新加载、画面一样，没有报错；测试 486 条全过。
- **没法在这台机器上验证的**：真 iPhone。模拟用的是 Chrome，iPhone 上是 Safari 内核，数字只能作参考。在家时显卡里还是比老别墅多约 150 MB；如果真机还崩，下一步是图集再减半（1024）、外壳 256。
- **以后**：给家里加东西（第 3 步的猫、电视画面）要用 `homemem.mjs` 量手机内存，不只是 draw call。

## 等用户定的四件事（括号里是建议）

1. 房子：原地重建成两层小楼，还是保留现在的外形只改里面，或别的类型（建议重建）。
2. 风格：车手的家——皮沙发、旧电器、工具，加一点中式家具（建议这个；要更新更豪华的装修，现成模型少）。
3. 家里有谁：猫加朋友串门、只有猫、或同住的家人（建议猫加朋友）。
4. 缺的模型：用户是否自己生成或下载几件（猫、大床、冰箱），否则全部脚本建，质感差一些。
