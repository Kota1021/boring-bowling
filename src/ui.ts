/**
 * DOM bindings for the HUD, overlay, throw button, and scoreboard.
 *
 * The UI knows nothing about physics or the 3D scene — it just emits user
 * intents (start, arm, release, reset, camera-toggle) and renders state
 * (scoreboard, status text, transient toasts).
 */
import type { Game, RollResult } from './game';

export interface UIHandlers {
  onStart: () => void;
  onArm: () => void;
  onRelease: () => void;
  onCancel: () => void;
  onReset: () => void;
  onToggleCamera: () => void;
}

export class UI {
  private throwBtn: HTMLButtonElement;
  private resetBtn: HTMLButtonElement;
  private camBtn: HTMLButtonElement;
  private startBtn: HTMLButtonElement;
  private overlay: HTMLElement;
  private controls: HTMLElement;
  private framesEl: HTMLElement;
  private totalEl: HTMLElement;
  private statusEl: HTMLElement;
  private motionNote: HTMLElement;
  private toast: HTMLElement;
  private toastTimer = 0;
  private holding = false;

  constructor(private handlers: UIHandlers) {
    this.throwBtn = required<HTMLButtonElement>('#throw-btn');
    this.resetBtn = required<HTMLButtonElement>('#reset-btn');
    this.camBtn = required<HTMLButtonElement>('#cam-btn');
    this.startBtn = required<HTMLButtonElement>('#start-btn');
    this.overlay = required<HTMLElement>('#overlay');
    this.controls = required<HTMLElement>('#controls');
    this.framesEl = required<HTMLElement>('#frames');
    this.totalEl = required<HTMLElement>('#total');
    this.statusEl = required<HTMLElement>('#status');
    this.motionNote = required<HTMLElement>('#motion-note');
    this.toast = required<HTMLElement>('#toast');

    this.startBtn.addEventListener('click', () => this.handlers.onStart());
    this.resetBtn.addEventListener('click', () => this.handlers.onReset());
    this.camBtn.addEventListener('click', () => this.handlers.onToggleCamera());

    // Throw button: pointerdown arms, pointerup releases, leave/cancel aborts.
    const onDown = (e: PointerEvent) => {
      if (this.throwBtn.disabled) return;
      e.preventDefault();
      this.throwBtn.setPointerCapture(e.pointerId);
      this.holding = true;
      this.throwBtn.dataset.armed = 'true';
      this.handlers.onArm();
    };
    const onUp = (e: PointerEvent) => {
      if (!this.holding) return;
      this.holding = false;
      this.throwBtn.dataset.armed = 'false';
      try { this.throwBtn.releasePointerCapture(e.pointerId); } catch {}
      this.handlers.onRelease();
    };
    const onCancel = () => {
      if (!this.holding) return;
      this.holding = false;
      this.throwBtn.dataset.armed = 'false';
      this.handlers.onCancel();
    };
    this.throwBtn.addEventListener('pointerdown', onDown);
    this.throwBtn.addEventListener('pointerup', onUp);
    this.throwBtn.addEventListener('pointercancel', onCancel);

    this.renderFrames();
  }

  /** Hide the overlay and reveal the in-game controls. */
  enterGame(): void {
    this.overlay.classList.add('hidden');
    this.overlay.style.display = 'none';
    this.controls.hidden = false;
  }

  /** Update the throw button availability. */
  setThrowEnabled(enabled: boolean): void {
    this.throwBtn.disabled = !enabled;
    this.throwBtn.style.opacity = enabled ? '1' : '0.5';
  }

  setStatus(text: string, kind: 'normal' | 'warn' | 'good' = 'normal'): void {
    this.statusEl.textContent = text;
    this.statusEl.classList.toggle('warn', kind === 'warn');
    this.statusEl.classList.toggle('good', kind === 'good');
  }

  setMotionNote(text: string, warn = false): void {
    this.motionNote.textContent = text;
    this.motionNote.classList.toggle('warn', warn);
  }

  showToast(text: string, kind: 'normal' | 'strike' | 'spare' | 'gutter' = 'normal', big = false): void {
    this.toast.textContent = text;
    this.toast.hidden = false;
    this.toast.classList.toggle('big', big);
    this.toast.classList.toggle('spare', kind === 'spare');
    this.toast.classList.toggle('gutter', kind === 'gutter');
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toast.hidden = true;
    }, 1600);
  }

  renderGameState(game: Game, rollResult?: RollResult): void {
    this.renderFrames(game);
    this.totalEl.textContent = String(game.totalScore);
    if (rollResult) {
      if (rollResult.kind === 'strike') this.showToast('STRIKE!', 'strike', true);
      else if (rollResult.kind === 'spare') this.showToast('SPARE!', 'spare', true);
      else if (rollResult.kind === 'gutter') this.showToast('ガター…', 'gutter');
      else this.showToast(`${rollResult.pins} pin`);
    }
  }

  private renderFrames(game?: Game): void {
    const frames = game?.frames ?? Array.from({ length: 10 }, () => ({ rolls: [], cumulative: null }));
    const currentIdx = game?.currentFrame ?? 0;
    this.framesEl.innerHTML = '';
    for (let i = 0; i < 10; i++) {
      const f = frames[i];
      const el = document.createElement('div');
      el.className = 'frame' + (i === currentIdx && !(game?.finished) ? ' current' : '');
      const idx = document.createElement('div');
      idx.className = 'idx';
      idx.textContent = String(i + 1);
      el.appendChild(idx);
      const rolls = document.createElement('div');
      rolls.className = 'rolls';
      f.rolls.forEach((r, j) => {
        const span = document.createElement('span');
        span.className = 'roll';
        span.textContent = formatRoll(r, j, f.rolls, i);
        if (span.textContent === 'X') span.classList.add('strike');
        if (span.textContent === '/') span.classList.add('spare');
        rolls.appendChild(span);
      });
      el.appendChild(rolls);
      const tot = document.createElement('div');
      tot.className = 'total';
      tot.textContent = f.cumulative === null ? '' : String(f.cumulative);
      el.appendChild(tot);
      this.framesEl.appendChild(el);
    }
  }
}

function formatRoll(pins: number, idx: number, rolls: number[], frameIdx: number): string {
  if (pins === 0) return '–';
  if (frameIdx === 9) {
    if (pins === 10) return 'X';
    if (idx >= 1 && rolls[idx - 1] !== 10 && rolls[idx - 1] + pins === 10) return '/';
    return String(pins);
  }
  if (idx === 0 && pins === 10) return 'X';
  if (idx === 1 && rolls[0] + pins === 10) return '/';
  return String(pins);
}

function required<T extends Element>(sel: string): T {
  const el = document.querySelector<T>(sel);
  if (!el) throw new Error(`Missing element: ${sel}`);
  return el;
}
