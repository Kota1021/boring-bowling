# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```sh
npm run dev        # Vite dev server, bound to all interfaces (LAN-accessible for mobile testing)
npm run build      # TypeScript typecheck + Vite production build (writes to dist/)
npm run preview    # serve the dist/ build
npm run typecheck  # `tsc --noEmit`
```

No test framework is wired up yet. Manual smoke test: `npm run dev`, open the URL on a phone, complete one frame.

## Architecture

A mobile-first 3D bowling game. Phone accelerometer → throw motion → ball launch. The visual side (Three.js) is fully decoupled from the simulation (Rapier WASM): meshes are written from physics bodies every frame.

```
DeviceMotion ──▶ ThrowDetector ──▶ throwToLaunch ──▶ BowlingPhysics (Rapier) ──▶ BowlingScene (Three.js)
                                                              │
                                                              ▼
                                                   Game (frames/score) ──▶ UI (HUD, toasts)
```

State machine in `src/main.ts` per roll: `idle → arming → rolling → counting`, then back to `idle` (or `gameover`). The game loop steps physics at a fixed 1/120 s with an accumulator, then renders.

### Coordinate system

Meters, right-handed. `+Z` is downlane (toward the pins), `+X` is to the right, `+Y` is up. Foul line at `z = 0`, head pin at `z = LANE_LENGTH` (18.288 m). Ball spawns at `z = -0.5`.

### Module map

- `src/main.ts` — entry. Wires modules, owns the phase state machine.
- `src/physics.ts` — Rapier world. Defines lane, gutters, walls, ball, 10 pins; pin-down detection (tilt > 45° **or** translation y below threshold, with latch); rack/ball reset helpers.
- `src/scene.ts` — Three.js scene. Lane mesh + plank texture, lathe-geometry pins, ball, lights, chase/overhead camera with damped lerp.
- `src/motion.ts` — DeviceMotion handler. Integrates gravity-free acceleration during the armed window; computes peak forward speed, lateral, and yaw spin. `throwToLaunch` maps raw swing → `(vx, vz, spin)` for the ball.
- `src/game.ts` — 10-frame bowling scorer. Handles strike/spare bonuses and 10th-frame three-roll logic.
- `src/ui.ts` — DOM bindings only. Throw button uses pointer events with `setPointerCapture`. No game logic.

### Mobile / permission gotchas

- iOS 13+ requires `DeviceMotionEvent.requestPermission()` from a **user gesture** in a **secure context** (HTTPS or `localhost`). The "スタート" button is the gesture; if running over plain HTTP on the LAN, the prompt never appears. `src/main.ts:onStart` does the request.
- Some Android browsers report `event.acceleration === null` and only fill `event.accelerationIncludingGravity`. `ThrowDetector.onMotion` falls back by subtracting `|g|` from the magnitude — crude but works for detecting swings.
- If no motion events arrive within 1.5 s of starting, the app switches to "tap-to-throw" where the hold duration becomes a power meter (`src/main.ts:onRelease`).

### Physics tuning notes

- Lane friction is **0.06** (oiled-lane feel); pin–pin friction 0.5, restitution 0.55; ball friction 0.35.
- `BowlingPhysics.world.timestep = 1/120` for stable pin stacks under 10× collisions.
- Pin "down" is latched per-rack (`PinBody.downLatched`) — a momentarily-airborne pin won't flicker between standing/down. `clearDownedPins()` parks latched pins at y = -5 so they don't influence further play.
- Ball forward roll: `ωx = vz / r`, `ωz = -vx / r` (no-slip rolling). `spinY` is the user's hook.

### Build / bundle

`@dimforge/rapier3d-compat` inlines the WASM as base64, so the rapier chunk is ~2 MB raw (~750 KB gzipped). `vite.config.ts` splits `three` and `@dimforge/rapier3d-compat` into separate chunks for caching.

If bundle size becomes an issue, switch to the non-compat `@dimforge/rapier3d` package + `vite-plugin-wasm` so the `.wasm` ships as a separate binary asset.
