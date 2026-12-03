/** 手机按键的大小和拖动转视角的倍数（ui/Touch.ts；单列一个文件，测试不用带上界面）。 */
/** 0 small, 1 medium, 2 large / low, medium, high. */
export type Level3 = 0 | 1 | 2;

/**
 * The keys' size (`--ts` on the body, every key and gap multiplies by it). They were drawn for a tablet: 64 px, the gas
 * 82, the drift key 104 - on a phone on its side (390 px tall, 336 in a browser with its bars) the six on-foot keys
 * stood 172 px tall, half the screen's height. A phone's shooter has them at 45 to 55 px. So: full size from 520 px of
 * height up, 0.75 on a 390 px phone, never under 0.7 (45 px), times the player's choice.
 */
const SIZE_MUL = [0.86, 1, 1.22];
export const keyScale = (w: number, h: number, pref: Level3): number => Math.min(1.22, Math.max(0.7, Math.min(1, Math.min(w, h) / 520)) * SIZE_MUL[pref]);
/**
 * Driving and on-foot keys apart (2026-12-03, 「右边的油门和漂移按钮在开车的时候可以大点，下车的时侯右边按钮可以小点」):
 * the drive keys (drift, gas, brake, nitro, F: `--tsd`) a quarter over `keyScale`, never past their drawn size times the
 * player's choice (0.94 on a 390 px phone); the on-foot keys (`--tsf`) 0.85 of it, never under 0.6 (0.64 on that
 * phone: 41 px). The ◀ ▶ keys are not scaled at all (「左边的方向按钮太小，还原到以前的大小」: 92 x 84 px, 78 wide on a
 * narrow screen, as before 2026-12-02).
 */
export const driveScale = (w: number, h: number, pref: Level3): number => Math.min(SIZE_MUL[pref], keyScale(w, h, pref) * 1.25);
export const footScale = (w: number, h: number, pref: Level3): number => Math.max(0.6, keyScale(w, h, pref) * 0.85);
/**
 * A drag's pixels into the camera's (player/CameraRig.ts turns 0.0032 rad a pixel: a mouse's). A thumb has 300 px to
 * move in, not a desk: at 1 that was 55 degrees a swipe, three swipes to look behind. Now 93 degrees at an easy pace,
 * and up to 1.6 times that for a flick (a quick swipe turns further than a slow one of the same length, as phone
 * shooters do), so one flick looks behind and a slow drag still aims.
 */
const LOOK_GAIN = [1.2, 1.7, 2.4], LOOK_FLICK = 0.6, FLICK_V0 = 350, FLICK_V1 = 1500;
/** Up and down a little slower than round. */
export const LOOK_PITCH = 0.85;
/** Seconds the view trails the finger by: the touch screen's whole pixels (half a degree each now) run together. */
export const LOOK_TAU = 0.028;
/** A finger on a key has to move this far before it turns the view (a tap is not a drag). */
export const KEY_SLOP = 10;
export function lookGain(pxPerSec: number, pref: Level3): number {
  const u = Math.min(1, Math.max(0, (pxPerSec - FLICK_V0) / (FLICK_V1 - FLICK_V0)));
  return LOOK_GAIN[pref] * (1 + LOOK_FLICK * u * u * (3 - 2 * u));
}
