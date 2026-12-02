/** 冰箱里有什么（home/Fridge.ts；单列一个文件，测试不用带上面板和画面）。 */
export interface Food { id: string; heal: number; guard?: [number, number]; verb: 'eat' | 'drink' | 'feed' }
/** What is in it, top of the list first. `guard`: [scale, seconds] of taking less hurt (player.guard). */
export const FOODS: Food[] = [
  { id: 'dumplings', heal: 100, verb: 'eat' },
  { id: 'duck', heal: 60, guard: [0.8, 180], verb: 'eat' },
  { id: 'luzhu', heal: 80, guard: [0.85, 120], verb: 'eat' },
  { id: 'eggs', heal: 40, verb: 'eat' },
  { id: 'watermelon', heal: 30, verb: 'eat' },
  { id: 'tanghulu', heal: 20, guard: [0.8, 90], verb: 'eat' },
  { id: 'yogurt', heal: 20, verb: 'drink' },
  { id: 'milk', heal: 25, verb: 'drink' },
  { id: 'beibingyang', heal: 15, guard: [0.85, 60], verb: 'drink' },
  { id: 'douzhi', heal: 30, guard: [0.6, 180], verb: 'drink' },
  { id: 'tea', heal: 15, verb: 'drink' },
  { id: 'catfood', heal: 0, verb: 'feed' },
];
