export interface HudState {
  score: number;
  smashed: number;
  combo: number;
  timeLeft: number;
  /** The tree is on fire: the clock runs fast and shows it. */
  fire: boolean;
  stamina: number;
  staminaScale: number;
  exhausted: boolean;
  /** There is an ornament to cut off the bough the cat is on. */
  cut: boolean;
  height: number;
  tether: number;
  buffs: string[];
}

function el<T extends HTMLElement = HTMLElement>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (found === null) throw new Error(`Missing ${selector} in index.html`);
  return found;
}

/** The numbers and bars drawn over the game, in plain HTML. */
export class Hud {
  readonly muteButton = el<HTMLButtonElement>('#mute');
  readonly snapButton = el<HTMLButtonElement>('#snap-yarn');
  readonly cutButton = el<HTMLButtonElement>('#cut');
  private readonly root = el('#hud');
  private readonly captionEl = el('#caption');
  private readonly score = el('#score');
  private readonly orn = el('#orn');
  private readonly combo = el('#combo');
  private readonly timer = el('#timer');
  private readonly stamina = el('#stamina');
  private readonly staminaFill = el('#stamina-fill');
  private readonly heightCat = el('#height-cat');
  private readonly heightYarn = el('#height-yarn');
  private readonly buffs = el('#buffs');
  private readonly toasts = el('#toasts');
  private readonly popups = el('#popups');
  private total = 0;
  private lastText = new Map<HTMLElement, string>();
  private lastToast = '';
  private lastToastAt = 0;

  show(visible: boolean): void {
    this.root.hidden = !visible;
  }

  setTotals(total: number): void {
    this.total = total;
  }

  private text(target: HTMLElement, value: string): void {
    if (this.lastText.get(target) === value) return;
    this.lastText.set(target, value);
    target.textContent = value;
  }

  update(s: HudState): void {
    this.text(this.score, String(s.score));
    this.text(this.orn, `${s.smashed} / ${this.total} smashed`);
    this.text(this.combo, s.combo > 1 ? `combo ×${s.combo}` : '');
    const t = Math.max(0, Math.ceil(s.timeLeft));
    this.text(this.timer, `${s.fire ? '🔥 ' : ''}Humans home in ${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`);
    this.timer.classList.toggle('urgent', t <= 30);
    this.timer.classList.toggle('fire', s.fire);
    this.root.classList.toggle('fire', s.fire);
    this.stamina.style.width = `${Math.min(340, 180 * s.staminaScale)}px`;
    this.staminaFill.style.transform = `scaleX(${Math.max(0, s.stamina).toFixed(3)})`;
    this.stamina.classList.toggle('exhausted', s.exhausted);
    this.stamina.classList.toggle('low', s.stamina < 0.3);
    this.heightCat.style.bottom = `${(s.height * 100).toFixed(1)}%`;
    this.heightYarn.hidden = s.tether < 0;
    this.snapButton.hidden = s.tether < 0;
    this.cutButton.hidden = !s.cut;
    if (s.tether >= 0) this.heightYarn.style.bottom = `${(s.tether * 100).toFixed(1)}%`;
    this.text(this.buffs, s.buffs.join('   '));
  }

  /** A line of the last scene, across the bottom like a subtitle. Empty takes it away. */
  caption(text: string): void {
    this.captionEl.textContent = text;
    this.captionEl.hidden = text === '';
    this.root.classList.toggle('ending', text !== '');
  }

  toast(text: string, cls: 'good' | 'bad'): void {
    const now = performance.now();
    if (text === this.lastToast && now - this.lastToastAt < 1500) return;
    this.lastToast = text;
    this.lastToastAt = now;
    const node = document.createElement('div');
    node.className = `toast ${cls}`;
    node.textContent = text;
    this.toasts.append(node);
    while (this.toasts.childElementCount > 3) this.toasts.firstElementChild?.remove();
    setTimeout(() => node.remove(), 2400);
  }

  popup(x: number, y: number, text: string, cls: string): void {
    const node = document.createElement('div');
    node.className = `popup ${cls}`;
    node.textContent = text;
    node.style.left = `${x}px`;
    node.style.top = `${y}px`;
    this.popups.append(node);
    setTimeout(() => node.remove(), 1000);
  }
}
