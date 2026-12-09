import RAPIER from '@dimforge/rapier3d-compat';
import './style.css';
import { Game, type Result } from './game';

function el<T extends HTMLElement = HTMLElement>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (found === null) throw new Error(`Missing ${selector} in index.html`);
  return found;
}

const app = el('#app');
const intro = el('#intro');
const outro = el('#outro');
const startButton = el<HTMLButtonElement>('#start');
const againButton = el<HTMLButtonElement>('#again');

if (window.matchMedia('(pointer: coarse)').matches) document.body.classList.add('touch');

function showResult(r: Result): void {
  el('#outro-title').textContent = r.title;
  el('#outro-text').textContent = r.text;
  const mins = Math.floor(r.timeLeft / 60);
  const secs = String(Math.floor(r.timeLeft % 60)).padStart(2, '0');
  const rows: [string, string][] = [
    ['Ornaments smashed', `${r.smashed} / ${r.total}`],
    ['Highest point', `${r.height.toFixed(1)} m`],
    ['Time to spare', r.won ? `${mins}:${secs}` : 'none'],
    ['Score', String(r.score)],
    ['Best', String(r.best)],
  ];
  el('#outro-stats').replaceChildren(
    ...rows.flatMap(([k, v]) => {
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = v;
      return [dt, dd];
    }),
  );
  // Not focused: a last press of Space, meant as a pounce, would restart the game at once.
  outro.hidden = false;
}

async function boot(): Promise<void> {
  await RAPIER.init();
  const game = new Game(app);
  if (import.meta.env.DEV) (window as unknown as { game: Game }).game = game;
  game.onEnd = (r) => setTimeout(() => showResult(r), r.won ? 300 : 1200);

  const start = (): void => {
    if (game.state !== 'ready') return;
    intro.hidden = true;
    game.start();
  };
  startButton.disabled = false;
  startButton.textContent = 'Start climbing';
  startButton.addEventListener('click', start);
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Enter') return;
    if (!intro.hidden) start();
    else if (!outro.hidden) againButton.click();
  });
  againButton.addEventListener('click', () => {
    try {
      sessionStorage.setItem('feline-havoc-again', '1');
    } catch {
      // Without storage the intro is simply shown again.
    }
    location.reload();
  });

  let again = false;
  try {
    again = sessionStorage.getItem('feline-havoc-again') === '1';
    sessionStorage.removeItem('feline-havoc-again');
  } catch {
    again = false;
  }
  if (again) start();
}

boot().catch((err: unknown) => {
  startButton.textContent = 'Could not start';
  el('#intro-error').textContent = `The game needs WebGL and WebAssembly. ${String(err)}`;
});
