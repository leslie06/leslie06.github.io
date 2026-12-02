#!/bin/sh
# 我家的新房子：Blender 导出的东西（.scratch/home2/house，house.py --bake 和 --bake --night 之后）→ 游戏用的文件。
#   sh scripts/home/build-house.sh [dir]
set -e
SRC=${1:-.scratch/home2/house}
python3 scripts/home/lightmap.py "$SRC" public/models/home house
# 外壳和家具两个文件（House.ts 先取外壳），电脑和手机（.m）各一份
for P in shell furn; do
  node scripts/home/pack.mjs "$SRC/house.glb" public/models/home/house.$P.glb --part $P
  node scripts/home/pack.mjs "$SRC/house.glb" public/models/home/house.$P.m.glb --part $P --phone
done
cp "$SRC/house.json" src/home/house.json
# 家具再按区域拆成四份（House.ts 人在哪先取哪份；要在 house.json 拷过去之后：它按 rooms[*].zone 分）
node scripts/home/split-furn.mjs
ls -la public/models/home | grep -i house; ls public/models/home | grep "^lm_.*\(g\|gar\|u\)_"
