/**
 * Rapier (WASM) physics world for the bowling scene.
 *
 * World units are meters. The lane runs along +Z, foul line at z = 0, head
 * pin at z = LANE_LENGTH. The lane surface is at y = 0. Gutters sit lower
 * on either side so the ball falls in when it leaves the lane.
 */
import RAPIER from '@dimforge/rapier3d';

export const LANE_WIDTH = 1.0668;       // 42 in
export const LANE_LENGTH = 18.288;      // 60 ft from foul line to head pin
export const GUTTER_WIDTH = 0.235;
export const GUTTER_DEPTH = 0.12;
export const BALL_RADIUS = 0.108;
export const BALL_MASS = 6.0;
export const PIN_HEIGHT = 0.38;
export const PIN_RADIUS = 0.06;
export const PIN_MASS = 1.55;
export const PIN_SPACING = 0.3048;      // 12 in

/** Head pin is pin index 0. Rows back from there. */
export const PIN_LAYOUT: Array<readonly [number, number]> = [
  [0, LANE_LENGTH],                                      // 1: head pin
  [-PIN_SPACING / 2, LANE_LENGTH + 0.264],               // 2
  [+PIN_SPACING / 2, LANE_LENGTH + 0.264],               // 3
  [-PIN_SPACING, LANE_LENGTH + 0.528],                   // 4
  [0, LANE_LENGTH + 0.528],                              // 5
  [+PIN_SPACING, LANE_LENGTH + 0.528],                   // 6
  [-PIN_SPACING * 1.5, LANE_LENGTH + 0.792],             // 7
  [-PIN_SPACING / 2, LANE_LENGTH + 0.792],               // 8
  [+PIN_SPACING / 2, LANE_LENGTH + 0.792],               // 9
  [+PIN_SPACING * 1.5, LANE_LENGTH + 0.792],             // 10
] as const;

/**
 * The non-compat `@dimforge/rapier3d` package ships its WebAssembly module
 * as a separate `.wasm` asset. With `vite-plugin-wasm` + `vite-plugin-top-level-await`
 * the WASM is instantiated at module-import time, so no explicit `init()`
 * call is needed — by the time any code below runs, the WASM module is live.
 *
 * Verify in DevTools → Network → filter "wasm": you should see
 *   `rapier_wasm3d_bg.wasm` (~1.4 MB) load once on page open.
 */

export interface PinBody {
  body: RAPIER.RigidBody;
  /** initial spawn position so we can re-rack */
  spawn: { x: number; z: number };
  /** true once this pin has tipped past the "down" threshold for this rack */
  downLatched: boolean;
}

export class BowlingPhysics {
  world: RAPIER.World;
  ball: RAPIER.RigidBody;
  pins: PinBody[] = [];
  /** Set true to enable the ball; false freezes it at the start. */
  ballActive = false;
  /** Distance behind the foul line where the ball spawns. */
  static readonly BALL_SPAWN_Z = -0.5;

  constructor() {
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = 1 / 120; // smaller dt = more stable pin stacks
    this.buildLane();
    this.ball = this.buildBall();
    this.buildPins();
  }

  private buildLane(): void {
    const halfLen = (LANE_LENGTH + 4) / 2;
    const laneCenterZ = (LANE_LENGTH + 4) / 2 - 2; // extends from z=-2 to z=LANE+2

    // Lane surface
    const laneDesc = RAPIER.RigidBodyDesc.fixed();
    const laneBody = this.world.createRigidBody(laneDesc);
    const lane = RAPIER.ColliderDesc.cuboid(LANE_WIDTH / 2, 0.05, halfLen)
      .setTranslation(0, -0.05, laneCenterZ)
      .setFriction(0.06)            // oiled lane: low friction
      .setRestitution(0.0);
    this.world.createCollider(lane, laneBody);

    // Gutters (lower troughs on each side)
    const gutterY = -GUTTER_DEPTH - 0.025;
    const gutterCx = LANE_WIDTH / 2 + GUTTER_WIDTH / 2;
    for (const sign of [-1, 1] as const) {
      const g = RAPIER.ColliderDesc.cuboid(GUTTER_WIDTH / 2, 0.025, halfLen)
        .setTranslation(sign * gutterCx, gutterY, laneCenterZ)
        .setFriction(0.4)
        .setRestitution(0.0);
      this.world.createCollider(g, laneBody);
      // outer wall to keep ball contained
      const w = RAPIER.ColliderDesc.cuboid(0.02, 0.2, halfLen)
        .setTranslation(sign * (gutterCx + GUTTER_WIDTH / 2), 0.1, laneCenterZ)
        .setFriction(0.2)
        .setRestitution(0.1);
      this.world.createCollider(w, laneBody);
      // inner curb between lane and gutter (very low, lets ball roll over)
      const curb = RAPIER.ColliderDesc.cuboid(0.01, 0.005, halfLen)
        .setTranslation(sign * (LANE_WIDTH / 2), 0.0, laneCenterZ)
        .setFriction(0.1)
        .setRestitution(0.05);
      this.world.createCollider(curb, laneBody);
    }

    // Back wall (catches the ball after the pin deck)
    const back = RAPIER.ColliderDesc.cuboid(2.0, 1.0, 0.1)
      .setTranslation(0, 1.0, LANE_LENGTH + 2.5)
      .setFriction(0.6)
      .setRestitution(0.15);
    this.world.createCollider(back, laneBody);

    // Bottom of pit (catches pins that fly off the deck)
    const pit = RAPIER.ColliderDesc.cuboid(2.0, 0.05, 1.5)
      .setTranslation(0, -0.7, LANE_LENGTH + 1.5)
      .setFriction(0.6);
    this.world.createCollider(pit, laneBody);
  }

  private buildBall(): RAPIER.RigidBody {
    const desc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(0, BALL_RADIUS, BowlingPhysics.BALL_SPAWN_Z)
      .setCcdEnabled(true)
      .setLinearDamping(0.05)
      .setAngularDamping(0.05)
      .setGravityScale(0); // disabled until released
    const body = this.world.createRigidBody(desc);
    // density tuned to give ~BALL_MASS
    const density = BALL_MASS / ((4 / 3) * Math.PI * BALL_RADIUS ** 3);
    const col = RAPIER.ColliderDesc.ball(BALL_RADIUS)
      .setDensity(density)
      .setFriction(0.35)
      .setRestitution(0.25);
    this.world.createCollider(col, body);
    return body;
  }

  private buildPins(): void {
    for (const [x, z] of PIN_LAYOUT) {
      const desc = RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(x, PIN_HEIGHT / 2, z)
        .setLinearDamping(0.15)
        .setAngularDamping(0.2)
        .setCcdEnabled(true);
      const body = this.world.createRigidBody(desc);
      const density = PIN_MASS / (Math.PI * PIN_RADIUS ** 2 * PIN_HEIGHT);
      const col = RAPIER.ColliderDesc.cylinder(PIN_HEIGHT / 2, PIN_RADIUS)
        .setDensity(density)
        .setFriction(0.5)
        .setRestitution(0.55);
      this.world.createCollider(col, body);
      this.pins.push({ body, spawn: { x, z }, downLatched: false });
    }
  }

  /** Reset the ball to the spawn position and freeze it. */
  resetBall(): void {
    this.ballActive = false;
    this.ball.setGravityScale(0, true);
    this.ball.setTranslation({ x: 0, y: BALL_RADIUS, z: BowlingPhysics.BALL_SPAWN_Z }, true);
    this.ball.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.ball.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.ball.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
  }

  /** Reset only the pins that are still standing (for second-throw racks). */
  rackStandingPins(): void {
    for (const p of this.pins) {
      if (!this.isPinDown(p)) {
        p.body.setTranslation({ x: p.spawn.x, y: PIN_HEIGHT / 2, z: p.spawn.z }, true);
        p.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
        p.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        p.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
        p.downLatched = false;
      }
    }
  }

  /** Reset everything for a new rack. */
  resetAll(): void {
    this.resetBall();
    for (const p of this.pins) {
      p.body.setTranslation({ x: p.spawn.x, y: PIN_HEIGHT / 2, z: p.spawn.z }, true);
      p.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
      p.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      p.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      p.downLatched = false;
    }
  }

  /** Remove pins that were knocked down this turn (after counting). */
  clearDownedPins(): void {
    for (const p of this.pins) {
      if (this.isPinDown(p)) {
        // park it far below; collider stays but won't affect play
        p.body.setTranslation({ x: 0, y: -5, z: p.spawn.z }, true);
        p.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        p.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
        p.downLatched = true;
      }
    }
  }

  /**
   * A pin is "down" if it's tilted past ~30° or below the lane surface, OR
   * if it has been latched as down from a previous count.
   */
  isPinDown(p: PinBody): boolean {
    if (p.downLatched) return true;
    const t = p.body.translation();
    if (t.y < PIN_HEIGHT * 0.25) return true;
    // tilt: rotate local up (0,1,0) by body quaternion, check world-y component
    const q = p.body.rotation();
    const up = rotateVec(q, 0, 1, 0);
    return up.y < 0.7; // cos(45°) ~ 0.707
  }

  /** True once the ball is past the pins and motion has nearly stopped. */
  isThrowComplete(): boolean {
    const t = this.ball.translation();
    if (t.z > LANE_LENGTH + 2) {
      const v = this.ball.linvel();
      const speed = Math.hypot(v.x, v.y, v.z);
      if (speed < 0.4) return true;
    }
    // ball in gutter and slowed to a crawl past the pin line
    if (t.y < -GUTTER_DEPTH / 2 && t.z > LANE_LENGTH - 1) {
      const v = this.ball.linvel();
      if (Math.hypot(v.x, v.y, v.z) < 0.5) return true;
    }
    return false;
  }

  /** True if any pin is currently moving meaningfully. */
  pinsSettling(): boolean {
    for (const p of this.pins) {
      const v = p.body.linvel();
      const w = p.body.angvel();
      if (Math.hypot(v.x, v.y, v.z) > 0.05) return true;
      if (Math.hypot(w.x, w.y, w.z) > 0.2) return true;
    }
    return false;
  }

  /** How many pins are currently down (latched + currently-tipped). */
  countDownedPins(): number {
    let n = 0;
    for (const p of this.pins) if (this.isPinDown(p)) n++;
    return n;
  }

  launchBall(vx: number, vz: number, spinY: number): void {
    this.ballActive = true;
    this.ball.setGravityScale(1, true);
    this.ball.setLinvel({ x: vx, y: 0, z: vz }, true);
    // Forward rolling without slipping: ωx = vz/r, ωz = -vx/r.
    // spinY is the hook (rotation around vertical).
    this.ball.setAngvel(
      { x: vz / BALL_RADIUS, y: spinY, z: -vx / BALL_RADIUS },
      true,
    );
  }

  step(): void {
    this.world.step();
  }
}

function rotateVec(
  q: { x: number; y: number; z: number; w: number },
  vx: number,
  vy: number,
  vz: number,
): { x: number; y: number; z: number } {
  // v' = q * v * q^-1
  const ix = q.w * vx + q.y * vz - q.z * vy;
  const iy = q.w * vy + q.z * vx - q.x * vz;
  const iz = q.w * vz + q.x * vy - q.y * vx;
  const iw = -q.x * vx - q.y * vy - q.z * vz;
  return {
    x: ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y,
    y: iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z,
    z: iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x,
  };
}
