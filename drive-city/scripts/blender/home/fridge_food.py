# 冰箱里的现成食物（2026-12-02，「冰箱里面的食物太丑了，有没有现成的模型可以用的？」）：Poly Haven（CC0，和家具同一个来源）
# 的水果、蔬菜、蛋糕、面包、罐头，各减到一两千面，底面中心放在原点，只留颜色贴图（游戏里不受灯影响，颜色乘厨房的光照），
# 每样一个节点（名字就是 Poly Haven 的 id），打成一个文件。游戏（src/home/Fridge.ts）按名字取出来摆到搁板上，同一样摆几个就是几个实例。
#   python3 scripts/home/fetch-polyhaven.py $(grep -v "^#" scripts/home/polyhaven.txt)     # 先把模型下到 art/home/polyhaven
#   .scratch/bpyenv/bin/python3 scripts/blender/home/fridge_food.py .scratch/fridge/food
#   node scripts/home/pack.mjs .scratch/fridge/food/fridge_food.glb public/models/home/fridge_food.glb --tex 256
#   node scripts/home/pack.mjs .scratch/fridge/food/fridge_food.glb public/models/home/fridge_food.m.glb --tex 128
import bpy, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import kit

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
OUT = os.path.abspath(argv[0] if argv else '.scratch/fridge/food')
kit.setup(OUT)
col = bpy.context.scene.collection

# id: triangles at most (small things seen from two metres: a thousand is plenty)
FOODS = {
    'food_apple_01': 900, 'food_pears_asian_01': 2400, 'food_kiwi_01': 700, 'food_lime_01': 600, 'lemon': 700,
    'food_lychee_01': 500, 'food_pomegranate_01': 900, 'food_avocado_01': 800, 'yellow_onion': 800, 'sweet_potato': 700,
    'croissant': 1200, 'hamburger_buns': 2400, 'carrot_cake': 2400, 'strawberry_chocolate_cake': 2600, 'russian_food_cans_01': 1200,
}
obs = []
for id, budget in FOODS.items():
    ob = kit.load(id, budget)
    # glTF's +Y up: the loader's base-centre-at-origin stays a base on the shelf
    obs.append(ob)
    print(id, len(ob.data.polygons), 'faces', [round(x, 3) for x in ob['dims']])

kit.export_only_colour()
bpy.ops.object.select_all(action='DESELECT')
for o in obs: o.select_set(True)
os.makedirs(OUT, exist_ok=True)
bpy.ops.export_scene.gltf(filepath=f'{OUT}/fridge_food.glb', export_format='GLB', use_selection=True, export_apply=True,
                          export_yup=True, export_materials='EXPORT', export_image_format='JPEG')
print('wrote', f'{OUT}/fridge_food.glb', os.path.getsize(f'{OUT}/fridge_food.glb') // 1024, 'KB')
