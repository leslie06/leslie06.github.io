# 猫的录音

## 猫叫（2026-12-02 第二版，用户从 8 声候选里挑的：先「选1 7 8」，又「换成1 2」）

Freesound 上 CC0（公有领域，可商用、不用署名）的录音，原文件（Freesound 的高质量试听版）在 `freesound/`：
- `public/sounds/cat/meow_kitten.mp3` ← 725043「Kitten_Meows」by Countrygirls13，第 1.24 秒起的一声（1.18 秒，约 850 Hz）
- `meow_kitten2.mp3` ← 同一条录音第 2.88 秒起的一声（0.94 秒，约 850 Hz）
  https://freesound.org/people/Countrygirls13/sounds/725043/

怎么挑的：在 Freesound 上只搜 CC0 的猫叫（`f=license:"Creative Commons 0"`），下了 80 多条，用 `.scratch/cat/meows.py` 切成一声一声，
量时长、音高（McLeod 法）、清晰度（周期性）和信噪比，留下长的、高的、干净的 8 声给用户听（`.scratch/cat/pick/`）。

做法：ffmpeg 截那一声（前 0.08 秒、后 0.35 秒留余量）、高通 150 Hz、去掉首尾静音、峰值统一到 -3 dB、首尾淡入淡出、单声道 mp3 80k。

## 呼噜（第一版留下的）

OpenGameArt「Cat Purr & Meow」，作者 Kerzoven，CC0：https://opengameart.org/content/cat-purr-meow
- `public/sounds/cat/purr.mp3` ← cat_purractive_loop.wav（整段，循环用，峰值 -6 dB，mp3 64k）

第一版的五声喵（cat_mewfood、cat_mewpurr、cat_mewpurr2、cat_softmew）用户说「还不像，猫叫应该是细长的」，已经不用了，原文件还留在这里。
