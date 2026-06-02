/**
 * Detects a "throw" gesture from DeviceMotion.
 *
 * Coordinate convention (assumes phone held upright, screen facing user):
 *   +X = right (across the body)
 *   +Y = up    (toward top of phone)
 *   +Z = out of screen (toward user)
 *
 * A throw is a forward swing — the phone accelerates *away* from the user
 * (negative Z in the device frame) and is released near peak forward speed.
 * We integrate the acceleration during an armed window, then on release
 * use the peak forward velocity as speed and the lateral component as aim.
 */

export interface ThrowResult {
  /** forward-swing speed, m/s, always >= 0 */
  speed: number;
  /** lateral component, m/s. negative = aim left, positive = aim right */
  sideways: number;
  /** integrated yaw rotation in rad, used as ball spin (curl) */
  spin: number;
  /** raw peak acceleration magnitude in m/s² */
  peakAccel: number;
  /** duration of the swing in seconds */
  duration: number;
}

export type ThrowListener = (result: ThrowResult) => void;

interface MotionSample {
  t: number;
  ax: number;
  ay: number;
  az: number;
  rotY: number;
}

export class ThrowDetector {
  private armed = false;
  private samples: MotionSample[] = [];
  private armedAt = 0;
  private peakAccel = 0;
  private rotYAccum = 0;
  private lastSampleT = 0;
  private boundHandler = this.onMotion.bind(this);
  private listener: ThrowListener | null = null;
  private hasReceivedData = false;

  /** True once we've actually seen a non-zero motion event from the OS. */
  get isReceivingMotion(): boolean {
    return this.hasReceivedData;
  }

  static isSupported(): boolean {
    return typeof window !== 'undefined' && 'DeviceMotionEvent' in window;
  }

  /**
   * Requests OS permission on iOS 13+. On platforms that don't require
   * permission this resolves true immediately.
   */
  static async requestPermission(): Promise<boolean> {
    if (!ThrowDetector.isSupported()) return false;
    // iOS 13+ exposes requestPermission as a static method
    const anyDM = DeviceMotionEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (typeof anyDM.requestPermission === 'function') {
      try {
        const state = await anyDM.requestPermission();
        return state === 'granted';
      } catch {
        return false;
      }
    }
    return true;
  }

  attach(): void {
    window.addEventListener('devicemotion', this.boundHandler, { passive: true });
  }

  detach(): void {
    window.removeEventListener('devicemotion', this.boundHandler);
  }

  onThrow(fn: ThrowListener): void {
    this.listener = fn;
  }

  /** Begin sampling. Call when the user starts the throw gesture. */
  arm(): void {
    this.armed = true;
    this.samples.length = 0;
    this.peakAccel = 0;
    this.rotYAccum = 0;
    this.armedAt = performance.now();
    this.lastSampleT = this.armedAt;
  }

  /** End sampling and emit a throw. */
  release(): ThrowResult {
    this.armed = false;
    const result = this.computeThrow();
    this.samples.length = 0;
    this.listener?.(result);
    return result;
  }

  /** Cancel an armed window without producing a throw. */
  cancel(): void {
    this.armed = false;
    this.samples.length = 0;
    this.peakAccel = 0;
    this.rotYAccum = 0;
  }

  private onMotion(e: DeviceMotionEvent): void {
    // Use gravity-free acceleration. Some platforms only provide
    // accelerationIncludingGravity (Android <Chrome 71, some IoT); for those
    // we fall back, but estimate gravity-free magnitude by subtracting 9.81
    // from the magnitude so we don't always read ~9.8.
    let ax: number, ay: number, az: number;
    if (e.acceleration && (e.acceleration.x !== null || e.acceleration.y !== null || e.acceleration.z !== null)) {
      ax = e.acceleration.x ?? 0;
      ay = e.acceleration.y ?? 0;
      az = e.acceleration.z ?? 0;
    } else if (e.accelerationIncludingGravity) {
      const gx = e.accelerationIncludingGravity.x ?? 0;
      const gy = e.accelerationIncludingGravity.y ?? 0;
      const gz = e.accelerationIncludingGravity.z ?? 0;
      // crude high-pass: subtract a running estimate of gravity-aligned baseline
      const mag = Math.hypot(gx, gy, gz);
      const scale = mag > 0.001 ? Math.max(0, mag - 9.81) / mag : 0;
      ax = gx * scale;
      ay = gy * scale;
      az = gz * scale;
    } else {
      return;
    }
    if (ax !== 0 || ay !== 0 || az !== 0) this.hasReceivedData = true;

    const now = performance.now();
    const rotY = e.rotationRate?.beta ?? 0; // deg/s around horizontal axis
    const mag = Math.hypot(ax, ay, az);
    if (mag > this.peakAccel) this.peakAccel = mag;

    if (this.armed) {
      const dt = Math.max(0.001, (now - this.lastSampleT) / 1000);
      this.rotYAccum += (rotY * Math.PI / 180) * dt;
      this.samples.push({ t: now, ax, ay, az, rotY });
      // cap memory
      if (this.samples.length > 600) this.samples.shift();
    }
    this.lastSampleT = now;
  }

  private computeThrow(): ThrowResult {
    const duration = (performance.now() - this.armedAt) / 1000;
    if (this.samples.length < 3) {
      return { speed: 0, sideways: 0, spin: 0, peakAccel: 0, duration };
    }

    // Integrate forward acceleration (-Z in device frame is the forward swing
    // when the phone is held face-up and swung away from the body).
    // We bias toward negative Z and lateral X. We track peak forward velocity
    // by integrating clamped forward acceleration over time.
    let vForward = 0;
    let vSide = 0;
    let peakForward = 0;
    let peakSide = 0;
    let prevT = this.samples[0].t;
    let peakMag = 0;

    for (const s of this.samples) {
      const dt = Math.max(0.001, (s.t - prevT) / 1000);
      prevT = s.t;
      // forward = -z (swinging away from user). also accept positive y as a
      // "bowling underhand release" component (phone tilted forward).
      const forwardA = -s.az + Math.max(0, s.ay) * 0.3;
      vForward += forwardA * dt;
      // damp to keep it bounded
      vForward *= 0.985;
      vSide += s.ax * dt;
      vSide *= 0.985;
      if (Math.abs(vForward) > Math.abs(peakForward)) peakForward = vForward;
      if (Math.abs(vSide) > Math.abs(peakSide)) peakSide = vSide;
      const m = Math.hypot(s.ax, s.ay, s.az);
      if (m > peakMag) peakMag = m;
    }

    const speed = Math.max(0, peakForward);
    return {
      speed,
      sideways: peakSide,
      spin: this.rotYAccum,
      peakAccel: peakMag,
      duration,
    };
  }
}

/**
 * Maps a raw ThrowResult to in-game ball launch parameters.
 * Returns velocity vector (in lane coords, +z toward pins) and angular velocity.
 *
 * Tunable so a comfortable phone swing yields a realistic bowling speed
 * (~6–10 m/s on the lane).
 */
export interface BallLaunch {
  vx: number;
  vz: number;
  spin: number;
}

export function throwToLaunch(t: ThrowResult): BallLaunch {
  // Speed: clamp & scale. A vigorous swing peaks around 4-6 m/s in device
  // frame; we want about 7-10 m/s on the lane. So multiply by ~2 and clamp.
  const speed = clamp(t.speed * 2.0, 4.5, 13);
  // Lateral: a moderate side component (~1.5 m/s) bends the trajectory ~10°.
  // Negative sideways in the device frame means swing went left -> aim left.
  const sideways = clamp(t.sideways * 1.4, -3.5, 3.5);
  return {
    vx: sideways,
    vz: speed,
    spin: clamp(t.spin * 0.6, -8, 8),
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
