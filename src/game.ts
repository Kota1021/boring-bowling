/**
 * Bowling scoring + frame state machine.
 *
 * 10 frames. Each frame has up to 2 rolls (3 in the 10th if a strike or spare).
 * Strike  = 10 + next 2 rolls
 * Spare   = 10 + next 1 roll
 * Open    = sum of the two rolls
 */

export interface Frame {
  /** Pins knocked down on each roll within the frame, in order. */
  rolls: number[];
  /** Cumulative score through this frame, or null if not yet final. */
  cumulative: number | null;
}

export type RollResult =
  | { kind: 'strike' }
  | { kind: 'spare' }
  | { kind: 'open'; pins: number }
  | { kind: 'gutter' };

export class Game {
  frames: Frame[] = [];
  /** 0..9 index of the frame currently being rolled. */
  currentFrame = 0;
  /** True when no more rolls are possible. */
  finished = false;

  constructor() {
    this.reset();
  }

  reset(): void {
    this.frames = Array.from({ length: 10 }, () => ({ rolls: [], cumulative: null }));
    this.currentFrame = 0;
    this.finished = false;
  }

  /** Pins remaining at the start of the next throw in this rack. */
  pinsRemaining(): number {
    if (this.finished) return 0;
    const f = this.frames[this.currentFrame];
    if (this.currentFrame === 9) {
      // 10th-frame logic: rack resets on a strike or spare
      const r = f.rolls;
      if (r.length === 0) return 10;
      if (r.length === 1) {
        if (r[0] === 10) return 10; // strike → fresh rack
        return 10 - r[0];
      }
      if (r.length === 2) {
        // third roll only if first was strike or first+second was spare
        if (r[0] === 10) {
          // after a strike: second roll started fresh; if it was 10 again, fresh again
          if (r[1] === 10) return 10;
          return 10 - r[1];
        }
        if (r[0] + r[1] === 10) return 10; // spare bonus
        // open frame → no third roll
        return 0;
      }
      return 0;
    }
    if (f.rolls.length === 0) return 10;
    return 10 - f.rolls[0];
  }

  /** Apply a roll and advance frame state. Returns categorized result. */
  recordRoll(pins: number): RollResult {
    if (this.finished) return { kind: 'gutter' };
    const f = this.frames[this.currentFrame];
    pins = Math.max(0, Math.min(pins, this.pinsRemaining()));
    f.rolls.push(pins);

    const result = this.categorize(pins, f);

    if (this.shouldAdvance()) {
      this.currentFrame++;
      if (this.currentFrame >= 10) this.finished = true;
    }
    this.recomputeCumulative();
    return result;
  }

  private categorize(pins: number, f: Frame): RollResult {
    const idx = f.rolls.length - 1;
    if (this.currentFrame < 9) {
      if (idx === 0 && pins === 10) return { kind: 'strike' };
      if (idx === 1 && pins + f.rolls[0] === 10) return { kind: 'spare' };
    } else {
      // 10th frame: a roll of 10 on a fresh rack is a "strike-style" 10
      if (pins === 10 && (idx === 0 || f.rolls[idx - 1] === 10)) {
        return { kind: 'strike' };
      }
      if (idx === 1 && f.rolls[0] !== 10 && pins + f.rolls[0] === 10) {
        return { kind: 'spare' };
      }
    }
    if (pins === 0) return { kind: 'gutter' };
    return { kind: 'open', pins };
  }

  private shouldAdvance(): boolean {
    const f = this.frames[this.currentFrame];
    if (this.currentFrame < 9) {
      if (f.rolls[0] === 10) return true; // strike
      return f.rolls.length === 2;
    }
    // 10th frame
    const r = f.rolls;
    if (r.length < 2) return false;
    if (r.length === 3) return true;
    // length 2: advance only on open frame
    if (r[0] === 10) return false; // strike → needs 3rd roll
    if (r[0] + r[1] === 10) return false; // spare → needs 3rd roll
    return true;
  }

  private recomputeCumulative(): void {
    const flat: number[] = [];
    const frameStart: number[] = []; // index in flat where each frame starts
    for (let i = 0; i < 10; i++) {
      frameStart.push(flat.length);
      flat.push(...this.frames[i].rolls);
    }
    let running = 0;
    for (let i = 0; i < 10; i++) {
      const start = frameStart[i];
      const rolls = this.frames[i].rolls;
      if (rolls.length === 0) {
        this.frames[i].cumulative = null;
        continue;
      }
      if (i < 9) {
        if (rolls[0] === 10) {
          if (flat.length >= start + 3) {
            running += 10 + flat[start + 1] + flat[start + 2];
            this.frames[i].cumulative = running;
          } else {
            this.frames[i].cumulative = null;
          }
        } else if (rolls.length === 2) {
          if (rolls[0] + rolls[1] === 10) {
            if (flat.length >= start + 3) {
              running += 10 + flat[start + 2];
              this.frames[i].cumulative = running;
            } else {
              this.frames[i].cumulative = null;
            }
          } else {
            running += rolls[0] + rolls[1];
            this.frames[i].cumulative = running;
          }
        } else {
          this.frames[i].cumulative = null;
        }
      } else {
        // 10th frame is its own self-contained total once complete
        if (this.shouldAdvanceFor10th(rolls)) {
          running += rolls.reduce((a, b) => a + b, 0);
          this.frames[i].cumulative = running;
        } else {
          this.frames[i].cumulative = null;
        }
      }
    }
  }

  private shouldAdvanceFor10th(r: number[]): boolean {
    if (r.length < 2) return false;
    if (r.length === 3) return true;
    if (r[0] === 10) return false;
    if (r[0] + r[1] === 10) return false;
    return true;
  }

  get totalScore(): number {
    for (let i = 9; i >= 0; i--) {
      const c = this.frames[i].cumulative;
      if (c !== null) return c;
    }
    return 0;
  }
}
