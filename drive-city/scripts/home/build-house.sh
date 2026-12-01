#!/bin/sh
# 我家的新房子：Blender 导出的东西（.scratch/home2/house，house.py --bake 和 --bake --night 之后）→ 游戏用的文件。
#   sh scripts/home/build-house.sh [dir]
set -e
SRC=${1:-.scratch/home2/house}
python3 scripts/home/lightmap.py "$SRC" public/models/home house
node scripts/home/pack.mjs "$SRC/house.glb" public/models/home/house.glb
node scripts/home/pack.mjs "$SRC/house.glb" public/models/home/house.m.glb --phone
cp "$SRC/house.json" src/home/house.json
ls -la public/models/home | grep -i house; ls public/models/home | grep "^lm_.*\(g\|gar\|u\)_"
