/**
 * Boring Bowling — entry point.
 *
 * Pipeline:
 *   DeviceMotion → ThrowDetector → BallLaunch → Rapier physics → Three.js scene
 *   Game (scoring) ← pin count derived from physics
 *   UI mediates user intent (arm/release/reset) and renders score/toasts.
 *
 * The game state machine has 4 phases per roll:
 *   idle      — waiting for the player to arm the throw button
 *   arming    — button held, ThrowDetector sampling motion
 *   rolling   — ball in flight; waiting for it (and pins) to settle
 *   counting  — final pin count this turn, scoring, prep next state
 */
import { Game } from './game';
import { BowlingPhysics } from './physics';
import { BowlingScene } from './scene';
import { ThrowDetector, throwToLaunch } from './motion';
import { UI } from './ui';

type Phase = 'boot' | 'idle' | 'arming' | 'rolling' | 'counting' | 'gameover';

class App {
  private scene!: BowlingScene;
  private physics!: BowlingPhysics;
  private game = new Game();
  private throwDetector = new ThrowDetector();
  private ui!: UI;
  private phase: Phase = 'boot';
  private settleTimer = 0;
  private rollTimer = 0;
  private preDownCount = 0;
  private hasMotion = false;
  private fallbackArmedAt = 0;

  async init(): Promise<void> {
    // Rapier's WASM is instantiated at module import time via top-level await
    // (see src/physics.ts and vite.config.ts), so it's already live here.
    const canvas = document.querySelector<HTMLCanvasElement>('#stage')!;
    this.scene = new BowlingScene(canvas);
    this.physics = new BowlingPhysics();

    this.ui = new UI({
      onStart: () => this.onStart(),
      onArm: () => this.onArm(),
      onRelease: () => this.onRelease(),
      onCancel: () => this.onCancel(),
      onReset: () => this.onReset(),
      onToggleCamera: () => this.scene.toggleCamera(),
    });

    this.throwDetector.onThrow(() => { /* handled inline in onRelease */ });

    window.addEventListener('resize', () => this.scene.resize());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.phase === 'arming') this.onCancel();
    });

    // Motion availability hint on the overlay.
    if (!ThrowDetector.isSupported()) {
      this.ui.setMotionNote('お使いの端末では加速度センサーが利用できません。タップで投球します。', true);
    } else {
      this.ui.setMotionNote('「スタート」を押して加速度センサーを有効化します。');
    }

    this.startLoop();
  }

  private async onStart(): Promise<void> {
    const granted = await ThrowDetector.requestPermission();
    if (granted) {
      this.throwDetector.attach();
      // Watch briefly whether motion events actually arrive (some platforms grant
      // but never emit). If nothing arrives within 1.5s, we'll fall back to tap-to-throw.
      setTimeout(() => {
        this.hasMotion = this.throwDetector.isReceivingMotion;
        if (!this.hasMotion) {
          this.ui.setStatus('センサー未検出 → タップで投球', 'warn');
        } else {
          this.ui.setStatus('スマホをボールのように振って投球', 'good');
        }
      }, 1500);
    } else {
      this.ui.setStatus('センサー権限なし → タップで投球', 'warn');
    }
    this.ui.enterGame();
    this.phase = 'idle';
    this.beginRoll();
  }

  private onArm(): void {
    if (this.phase !== 'idle') return;
    this.phase = 'arming';
    this.fallbackArmedAt = performance.now();
    this.preDownCount = this.physics.countDownedPins();
    this.throwDetector.arm();
    this.ui.setStatus('振りかぶって → 離して投球', 'good');
  }

  private onRelease(): void {
    if (this.phase !== 'arming') return;
    const result = this.throwDetector.release();
    let launch = throwToLaunch(result);

    // Fallback: short hold or no motion → tap-style throw.
    const heldSec = (performance.now() - this.fallbackArmedAt) / 1000;
    const noMotion = !this.hasMotion || result.peakAccel < 1.5;
    if (noMotion || result.speed < 1.0) {
      const power = clamp(heldSec / 0.9, 0.4, 1.0); // 0.4..1.0
      launch = {
        vx: (Math.random() - 0.5) * 0.6,
        vz: 6.5 + power * 5.5, // 6.9..12 m/s
        spin: (Math.random() - 0.5) * 1.5,
      };
      this.ui.setStatus(`タップ投球 power ${(power * 100) | 0}%`, 'normal');
    } else {
      this.ui.setStatus(
        `${launch.vz.toFixed(1)} m/s ${launch.vx >= 0 ? '→' : '←'}${Math.abs(launch.vx).toFixed(1)}`,
        'normal',
      );
    }

    this.physics.launchBall(launch.vx, launch.vz, launch.spin);
    this.phase = 'rolling';
    this.settleTimer = 0;
    this.rollTimer = 0;
    this.ui.setThrowEnabled(false);
  }

  private onCancel(): void {
    if (this.phase !== 'arming') return;
    this.throwDetector.cancel();
    this.phase = 'idle';
    this.ui.setStatus('キャンセル', 'normal');
  }

  private onReset(): void {
    this.game.reset();
    this.physics.resetAll();
    this.phase = 'idle';
    this.ui.renderGameState(this.game);
    this.ui.setStatus('リセット完了', 'normal');
    this.beginRoll();
  }

  /** Prepare the rack and ball for the upcoming roll. */
  private beginRoll(): void {
    if (this.game.finished) {
      this.phase = 'gameover';
      this.ui.setThrowEnabled(false);
      this.ui.setStatus(`ゲーム終了 — 合計 ${this.game.totalScore}`, 'good');
      this.ui.showToast(`FINAL ${this.game.totalScore}`, 'strike', true);
      return;
    }
    // If we need a fresh rack (full 10), reset all. Otherwise clear the
    // pins that were just knocked down and leave the standing ones.
    if (this.game.pinsRemaining() === 10) {
      this.physics.resetAll();
    } else {
      this.physics.clearDownedPins();
      this.physics.resetBall();
    }
    this.preDownCount = this.physics.countDownedPins();
    this.phase = 'idle';
    this.scene.snapCamera(this.physics);
    this.ui.setThrowEnabled(true);
  }

  private finishRoll(): void {
    const postDown = this.physics.countDownedPins();
    const knocked = Math.max(0, postDown - this.preDownCount);
    const result = this.game.recordRoll(knocked);
    this.ui.renderGameState(this.game, result);

    setTimeout(() => this.beginRoll(), 900);
  }

  private startLoop(): void {
    let last = performance.now();
    let acc = 0;
    const fixedDt = 1 / 120;
    const tick = (now: number) => {
      requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      acc += dt;
      let steps = 0;
      while (acc >= fixedDt && steps < 8) {
        this.physics.step();
        acc -= fixedDt;
        steps++;
      }
      this.scene.syncFromPhysics(this.physics);
      this.scene.updateCamera(this.physics, dt);

      // aim preview while armed (visual cue from current accel)
      this.scene.setAimPreview(this.phase === 'arming');

      if (this.phase === 'rolling') {
        this.rollTimer += dt;
        const settled = this.physics.isThrowComplete() && !this.physics.pinsSettling();
        if (settled) {
          this.settleTimer += dt;
        } else {
          this.settleTimer = 0;
        }
        // Finish when settled long enough, OR after a hard timeout
        // (covers extremely weak throws that never reach the pins).
        if (this.settleTimer > 0.4 || this.rollTimer > 12) {
          this.phase = 'counting';
          this.finishRoll();
        }
      }

      this.scene.render();
    };
    requestAnimationFrame(tick);
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

new App().init().catch((err) => {
  console.error(err);
  const note = document.querySelector('#motion-note');
  if (note) note.textContent = '初期化に失敗しました: ' + String(err);
});
