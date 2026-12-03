import { onLangChange, t } from '../core/I18n';
import { personaPref, type PersonaId } from '../player/Persona';
import { C, F, css, el } from './theme';

/**
 * 新玩家选主角（2026-12-03，「我想把游戏的主角变成男女主角，在新用户进游戏的时候，可以选一个。老用户也可以兼容」）。
 *
 * 第一次来的玩家不进标题画面、直接进城（ui/index.ts `skipTitle`，10-23 的数据：到了标题画面的首次访问有 41% 走掉）；
 * 进城前先出这张卡：两张照片（scripts/hero/portrait.py 渲的），点一下就进城。这一下点击本来就要有（声音、鼠标锁定、
 * 手机全屏都只认点击），所以不多一道门槛。只问还没选过的人（`personaPref.chosen`）；老玩家存档里没有这一项也不问，
 * 他们的「陈野」就是男主，暂停菜单里随时能换。夜班司机不在这里，只在菜单里。
 */
const PICK: { id: PersonaId; img: string }[] = [
  { id: 'chenye', img: 'chenye' },
  { id: 'heroine', img: 'heroine' },
];

css(`
.ppick{position:fixed;inset:0;z-index:47;display:grid;place-items:center;padding:16px;box-sizing:border-box;font-family:${F.ui};color:${C.paper};
  background:radial-gradient(ellipse at 50% 60%,rgba(9,11,13,.45),rgba(9,11,13,.88))}
.ppick[hidden]{display:none}
.ppick .box{width:min(640px,100%);max-height:100%;display:flex;flex-direction:column;align-items:center;gap:14px}
.ppick .tag{font:800 12px/1 ${F.num};letter-spacing:.32em;color:${C.yellow}}
.ppick h2{margin:0;font:800 26px/1.15 ${F.ui};text-align:center}
.ppick .cards{display:grid;grid-template-columns:1fr 1fr;gap:14px;width:100%;min-height:0}
.ppick button{all:unset;box-sizing:border-box;cursor:pointer;touch-action:manipulation;display:flex;flex-direction:column;border-radius:12px;overflow:hidden;
  background:linear-gradient(180deg,#232a2e,#14181b);border:2px solid ${C.line};transition:border-color .15s,transform .15s}
.ppick button:hover,.ppick button:focus-visible{border-color:${C.yellow};transform:translateY(-2px)}
.ppick button img{display:block;width:100%;aspect-ratio:4/5;object-fit:cover;object-position:50% 0;min-height:0}
.ppick button .n{padding:10px 12px 2px;font:800 19px/1.2 ${F.ui}}
.ppick button .d{padding:0 12px 12px;font:500 13px/1.4 ${F.ui};color:${C.muted}}
.ppick .note{font:500 12px/1.4 ${F.ui};color:${C.muted};text-align:center}
@media (max-height:520px){.ppick .box{gap:8px}.ppick h2{font-size:20px}.ppick button img{aspect-ratio:auto;height:calc(100vh - 190px);object-position:50% 22%}.ppick button .n{padding-top:6px;font-size:16px}.ppick button .d{display:none}}
`);

export class PersonaPick {
  private readonly root: HTMLDivElement;
  private done: (() => void) | null = null;

  constructor(container: HTMLElement) {
    const root = this.root = el('div', 'ppick', container);
    root.hidden = true;
    root.id = 'persona-pick';
    root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true');
    // the game's own keys and clicks (the first-click handlers, the camera) stay out of it while it is up
    for (const ev of ['mousedown', 'touchstart', 'wheel']) root.addEventListener(ev, (e) => e.stopPropagation());
    root.addEventListener('keydown', (e) => {
      e.stopPropagation();
      const i = e.key === '1' ? 0 : e.key === '2' ? 1 : -1;
      if (i >= 0) this.pick(PICK[i].id);
      const btns = [...root.querySelectorAll('button')];
      const at = btns.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') btns[(at + (e.key === 'ArrowLeft' ? btns.length - 1 : 1)) % btns.length]?.focus();
    });
    this.build();
    onLangChange(() => this.build());
  }

  private build(): void {
    this.root.replaceChildren();
    const box = el('div', 'box', this.root);
    el('div', 'tag', box).textContent = t('pick.tag');
    el('h2', '', box).textContent = t('pick.title');
    const cards = el('div', 'cards', box);
    for (const p of PICK) {
      const b = el('button', '', cards);
      b.type = 'button'; b.id = `pick-${p.id}`;
      const img = el('img', '', b);
      img.crossOrigin = 'anonymous';
      img.alt = '';
      img.src = `${import.meta.env.BASE_URL}models/characters/${p.img}.portrait.webp`;
      el('div', 'n', b).textContent = t(`persona.${p.id}` as 'persona.chenye');
      el('div', 'd', b).textContent = t(`pick.${p.id}` as 'pick.chenye');
      b.addEventListener('click', () => this.pick(p.id));
    }
    el('div', 'note', box).textContent = t('pick.note');
  }

  /** Shows the card; `then` runs from the pick's own click (so it may start sound and lock the mouse). */
  open(then: () => void): void {
    this.done = then;
    this.root.hidden = false;
    this.root.querySelector('button')?.focus({ preventScroll: true });
  }

  private pick(id: PersonaId): void {
    if (this.root.hidden) return;
    personaPref.set(id);
    personaPref.confirm();
    this.root.hidden = true;
    const f = this.done; this.done = null;
    f?.();
  }
}
