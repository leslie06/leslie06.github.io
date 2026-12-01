# 烘焙出来的线性浮点光照图（house.py 的 lm_*.npy）→ 游戏用的 8 位 WebP：除以 S（JSON 里记着）、sRGB 编码、上下翻转
# （Blender 的第 0 行在下面，glTF 的 UV 原点在左上）。python3 scripts/home/lightmap.py <dir> <out dir>
import json, os, sys
import numpy as np
from PIL import Image
src, dst = sys.argv[1], sys.argv[2]
os.makedirs(dst, exist_ok=True)
def denoise(a):
    """The bake's grain out of a lightmap, the shadows' edges kept: a bilateral filter on the logarithm (a sun patch is
    twenty times its surroundings, grain a fraction), after the unbaked texels are filled from their neighbours so that
    an island's border does not blur into black."""
    import cv2
    a = a.astype(np.float32)
    known = (a.sum(2) > 0).astype(np.float32)
    fill, w = a * known[:, :, None], known.copy()
    for _ in range(12):   # grow the islands outwards
        if w.min() > 0: break
        num = cv2.blur(fill * w[:, :, None], (3, 3)); den = cv2.blur(w, (3, 3))
        new = (w == 0) & (den > 0)
        fill[new] = num[new] / den[new][:, None]; w[new] = 1
    lg = np.log(fill + 4e-3)
    lg = cv2.medianBlur(lg, 5)   # 暗处采样不够，零星的黑点：先中值滤掉，双边滤波会把它们当成边缘留着
    for _ in range(5): lg = cv2.bilateralFilter(lg, 11, 0.6, 3.5)
    return np.clip(np.exp(lg) - 4e-3, 0, None)


S = 1.25   # 阳光直射的白墙大约 1；再亮的截掉
meta = {'scale': S, 'maps': {}}
for f in sorted(os.listdir(src)):
    if not (f.startswith('lm_') and f.endswith('.npy')): continue
    a = denoise(np.load(os.path.join(src, f)))
    if f.endswith('_night.npy'): a = a * np.array([0.86, 1.0, 1.22], dtype=np.float32)   # 灯泡烘的是 2700K 的橙色，眼睛在屋里会适应掉一半
    v = np.clip(a / S, 0, 1)
    enc = lambda v: Image.fromarray((np.where(v <= 0.0031308, v * 12.92, 1.055 * np.power(v, 1 / 2.4) - 0.055)[::-1] * 255 + 0.5).astype(np.uint8), 'RGB')
    img = enc(v)
    name = f[:-4] + '.webp'
    img.save(os.path.join(dst, name), quality=90, method=6)
    # 手机用的一半大小（House.ts 在触屏设备上取 .m.webp）：线性空间里 2×2 取平均。全尺寸的六张在显卡里 96 MB，iPhone 的网页撑不住
    h, w = v.shape[0] // 2, v.shape[1] // 2
    enc(v[:h * 2, :w * 2].reshape(h, 2, w, 2, 3).mean((1, 3))).save(os.path.join(dst, f[:-4] + '.m.webp'), quality=90, method=6)
    meta['maps'][f[:-4]] = name
    print(name, img.size, os.path.getsize(os.path.join(dst, name)) // 1024, 'KB', 'clipped %.2f%%' % (100 * float((a.max(2) > S).mean())))
# 光照图的清单：<name>.lm.json（房间、碰撞体在 src/home/house.json，随主包走）。
name = sys.argv[3] if len(sys.argv) > 3 else 'house'
json.dump(meta, open(os.path.join(dst, f'{name}.lm.json'), 'w'))
