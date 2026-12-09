import type { CatInput } from './cat';

const PAW_KEYS = ['KeyU', 'KeyI', 'KeyJ', 'KeyK'];

/** Keyboard, and on touch screens a stick, four paw buttons and a pounce button. */
export class Input {
  private readonly keys = new Set<string>();
  private readonly touchPaws = [false, false, false, false];
  private stickX = 0;
  private stickY = 0;
  private jumpQueued = false;
  private touchJump = false;
  onKey: (code: string) => void = () => {};

  constructor() {
    window.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
      if (!e.repeat) {
        if (e.code === 'Space') this.jumpQueued = true;
        this.onKey(e.code);
      }
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    this.bindTouch();
  }

  private bindTouch(): void {
    const stick = document.querySelector<HTMLElement>('#stick');
    const knob = document.querySelector<HTMLElement>('#stick-knob');
    if (stick !== null && knob !== null) {
      const move = (e: PointerEvent): void => {
        const rect = stick.getBoundingClientRect();
        const half = rect.width / 2;
        let x = (e.clientX - rect.left - half) / half;
        let y = (e.clientY - rect.top - half) / half;
        const len = Math.hypot(x, y);
        if (len > 1) {
          x /= len;
          y /= len;
        }
        this.stickX = x;
        this.stickY = -y;
        knob.style.transform = `translate(${x * 34}px, ${y * 34}px)`;
      };
      const end = (): void => {
        this.stickX = this.stickY = 0;
        knob.style.transform = '';
      };
      stick.addEventListener('pointerdown', (e) => {
        stick.setPointerCapture(e.pointerId);
        move(e);
      });
      stick.addEventListener('pointermove', (e) => {
        if (stick.hasPointerCapture(e.pointerId)) move(e);
      });
      stick.addEventListener('pointerup', end);
      stick.addEventListener('pointercancel', end);
    }
    document.querySelectorAll<HTMLElement>('[data-paw]').forEach((el) => {
      const i = Number(el.dataset.paw);
      const set = (down: boolean) => (e: PointerEvent) => {
        e.preventDefault();
        this.touchPaws[i] = down;
      };
      el.addEventListener('pointerdown', set(true));
      el.addEventListener('pointerup', set(false));
      el.addEventListener('pointercancel', set(false));
      el.addEventListener('pointerleave', set(false));
    });
    const pounce = document.querySelector<HTMLElement>('#touch-pounce');
    pounce?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.jumpQueued = true;
      this.touchJump = true;
    });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave'] as const) {
      pounce?.addEventListener(type, () => {
        this.touchJump = false;
      });
    }
  }

  private down(...codes: string[]): boolean {
    return codes.some((c) => this.keys.has(c));
  }

  /** The state for one physics step. The pounce is handed out once. */
  read(): CatInput {
    let mx = (this.down('KeyD', 'ArrowRight') ? 1 : 0) - (this.down('KeyA', 'ArrowLeft') ? 1 : 0) + this.stickX;
    let my = (this.down('KeyW', 'ArrowUp') ? 1 : 0) - (this.down('KeyS', 'ArrowDown') ? 1 : 0) + this.stickY;
    const len = Math.hypot(mx, my);
    if (len > 1) {
      mx /= len;
      my /= len;
    }
    const jump = this.jumpQueued;
    this.jumpQueued = false;
    return {
      mx,
      my,
      held: PAW_KEYS.map((k, i) => this.keys.has(k) || this.touchPaws[i] === true),
      jump,
      jumpHeld: this.keys.has('Space') || this.touchJump,
    };
  }
}
