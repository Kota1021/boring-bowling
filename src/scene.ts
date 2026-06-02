/**
 * Three.js scene for the bowling lane. The visual side is fully decoupled
 * from physics — meshes are positioned each frame from physics bodies.
 */
import * as THREE from 'three';
import {
  BALL_RADIUS,
  GUTTER_DEPTH,
  GUTTER_WIDTH,
  LANE_LENGTH,
  LANE_WIDTH,
  PIN_HEIGHT,
  PIN_LAYOUT,
  PIN_RADIUS,
  type BowlingPhysics,
} from './physics';

export type CameraMode = 'chase' | 'overhead';

export class BowlingScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly ballMesh: THREE.Mesh;
  readonly pinMeshes: THREE.Object3D[] = [];
  private cameraMode: CameraMode = 'chase';
  /** Smoothed camera target — follows ball with damping. */
  private camTarget = new THREE.Vector3(0, 0.4, 0);
  private camPos = new THREE.Vector3(0, 1.8, -2.6);
  /** Arrow/dot showing aim guess while armed. */
  private aimLine: THREE.Line | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.scene.background = new THREE.Color(0x07091a);
    this.scene.fog = new THREE.Fog(0x07091a, 14, 35);

    this.camera = new THREE.PerspectiveCamera(60, 1, 0.05, 100);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(0, 0.4, LANE_LENGTH / 2);

    this.buildLights();
    this.buildLane();
    this.buildPinDeckMarkings();
    this.ballMesh = this.buildBallMesh();
    this.scene.add(this.ballMesh);
    this.buildPinMeshes();
    this.buildBackdrop();
    this.buildAimLine();

    this.resize();
  }

  private buildLights(): void {
    const ambient = new THREE.HemisphereLight(0xb6c6ff, 0x202238, 0.55);
    this.scene.add(ambient);

    const key = new THREE.DirectionalLight(0xfff2d4, 1.05);
    key.position.set(2.5, 6, LANE_LENGTH - 2);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 30;
    key.shadow.camera.left = -3;
    key.shadow.camera.right = 3;
    key.shadow.camera.top = 3;
    key.shadow.camera.bottom = -3;
    key.shadow.bias = -0.0008;
    this.scene.add(key);

    const rim = new THREE.DirectionalLight(0x6ea7ff, 0.4);
    rim.position.set(-3, 4, -2);
    this.scene.add(rim);

    const accent = new THREE.PointLight(0xff9a3a, 0.7, 6, 1.5);
    accent.position.set(0, 1.4, -0.5);
    this.scene.add(accent);
  }

  private buildLane(): void {
    const laneGeo = new THREE.BoxGeometry(LANE_WIDTH, 0.1, LANE_LENGTH + 4);
    const laneMat = new THREE.MeshStandardMaterial({
      color: 0xd8a35a,
      roughness: 0.32,
      metalness: 0.05,
    });
    // simple plank stripe texture via canvas
    const tex = makePlankTexture();
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 24);
    laneMat.map = tex;
    const lane = new THREE.Mesh(laneGeo, laneMat);
    lane.position.set(0, -0.05, (LANE_LENGTH + 4) / 2 - 2);
    lane.receiveShadow = true;
    this.scene.add(lane);

    // arrow markers (downlane targeting arrows)
    const arrowMat = new THREE.MeshBasicMaterial({ color: 0x7a4626, transparent: true, opacity: 0.7 });
    const arrowGeo = new THREE.ShapeGeometry(makeArrowShape());
    const arrowOffsets = [-0.4, -0.2, 0, 0.2, 0.4];
    for (const dx of arrowOffsets) {
      const m = new THREE.Mesh(arrowGeo, arrowMat);
      m.rotation.x = -Math.PI / 2;
      m.position.set(dx, 0.001, 4.5);
      this.scene.add(m);
    }

    // foul line
    const foulGeo = new THREE.PlaneGeometry(LANE_WIDTH + 0.4, 0.04);
    const foulMat = new THREE.MeshBasicMaterial({ color: 0xff3c54 });
    const foul = new THREE.Mesh(foulGeo, foulMat);
    foul.rotation.x = -Math.PI / 2;
    foul.position.set(0, 0.002, 0);
    this.scene.add(foul);

    // gutters
    const gutterMat = new THREE.MeshStandardMaterial({
      color: 0x1c2238,
      roughness: 0.5,
      metalness: 0.2,
    });
    for (const sign of [-1, 1] as const) {
      const g = new THREE.Mesh(
        new THREE.BoxGeometry(GUTTER_WIDTH, GUTTER_DEPTH, LANE_LENGTH + 4),
        gutterMat,
      );
      const cx = LANE_WIDTH / 2 + GUTTER_WIDTH / 2;
      g.position.set(sign * cx, -GUTTER_DEPTH / 2 - 0.025, (LANE_LENGTH + 4) / 2 - 2);
      g.receiveShadow = true;
      this.scene.add(g);

      // outer wall (low rail)
      const wall = new THREE.Mesh(
        new THREE.BoxGeometry(0.04, 0.2, LANE_LENGTH + 4),
        new THREE.MeshStandardMaterial({ color: 0x0e1226, roughness: 0.6 }),
      );
      wall.position.set(sign * (cx + GUTTER_WIDTH / 2), 0.1, (LANE_LENGTH + 4) / 2 - 2);
      wall.receiveShadow = true;
      this.scene.add(wall);
    }
  }

  private buildPinDeckMarkings(): void {
    // dim ring under each pin position
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x3a2310, transparent: true, opacity: 0.5 });
    const ringGeo = new THREE.RingGeometry(PIN_RADIUS * 0.9, PIN_RADIUS * 1.1, 24);
    for (const [x, z] of PIN_LAYOUT) {
      const r = new THREE.Mesh(ringGeo, ringMat);
      r.rotation.x = -Math.PI / 2;
      r.position.set(x, 0.001, z);
      this.scene.add(r);
    }
  }

  private buildBallMesh(): THREE.Mesh {
    const geo = new THREE.SphereGeometry(BALL_RADIUS, 48, 32);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xff5d8f,
      roughness: 0.18,
      metalness: 0.4,
      emissive: 0x220612,
      emissiveIntensity: 0.4,
    });
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true;
    m.receiveShadow = false;

    // 3 finger holes (just slightly darker dimples)
    const dimpleMat = new THREE.MeshStandardMaterial({ color: 0x110108, roughness: 1 });
    const dimpleGeo = new THREE.SphereGeometry(BALL_RADIUS * 0.13, 16, 12);
    const positions: Array<[number, number, number]> = [
      [0, BALL_RADIUS * 0.92, 0],
      [BALL_RADIUS * 0.18, BALL_RADIUS * 0.88, BALL_RADIUS * 0.18],
      [-BALL_RADIUS * 0.18, BALL_RADIUS * 0.88, BALL_RADIUS * 0.18],
    ];
    for (const [px, py, pz] of positions) {
      const d = new THREE.Mesh(dimpleGeo, dimpleMat);
      d.position.set(px, py, pz);
      m.add(d);
    }
    return m;
  }

  private buildPinMeshes(): void {
    const profile = makePinProfile();
    const lathe = new THREE.LatheGeometry(profile, 24);
    lathe.computeVertexNormals();
    const baseMat = new THREE.MeshStandardMaterial({
      color: 0xfafafa,
      roughness: 0.45,
      metalness: 0.0,
    });
    // red stripe overlay: instead of texture we'll add a thin red ring mesh
    const ringMat = new THREE.MeshStandardMaterial({ color: 0xd61f3e, roughness: 0.5 });
    for (let i = 0; i < PIN_LAYOUT.length; i++) {
      const group = new THREE.Group();
      const pin = new THREE.Mesh(lathe, baseMat);
      pin.castShadow = true;
      pin.receiveShadow = true;
      group.add(pin);
      // two thin red rings near the neck
      for (const y of [PIN_HEIGHT * 0.74, PIN_HEIGHT * 0.79]) {
        const ringGeo = new THREE.TorusGeometry(0.028, 0.004, 8, 32);
        const ring = new THREE.Mesh(ringGeo, ringMat);
        ring.position.y = y - PIN_HEIGHT / 2;
        ring.rotation.x = Math.PI / 2;
        group.add(ring);
      }
      this.scene.add(group);
      this.pinMeshes.push(group);
    }
  }

  private buildBackdrop(): void {
    // back wall
    const wall = new THREE.Mesh(
      new THREE.PlaneGeometry(8, 4),
      new THREE.MeshStandardMaterial({ color: 0x14193a, roughness: 0.7, metalness: 0.1 }),
    );
    wall.position.set(0, 1.5, LANE_LENGTH + 2.6);
    wall.receiveShadow = true;
    this.scene.add(wall);

    // ceiling strip lights (just emissive bars for ambience)
    for (let i = 0; i < 6; i++) {
      const bar = new THREE.Mesh(
        new THREE.BoxGeometry(0.06, 0.06, 2),
        new THREE.MeshBasicMaterial({ color: 0xffd28a }),
      );
      bar.position.set(0, 3.0, -1 + i * 4);
      this.scene.add(bar);
    }

    // approach floor (behind the foul line)
    const approach = new THREE.Mesh(
      new THREE.BoxGeometry(4, 0.04, 4),
      new THREE.MeshStandardMaterial({ color: 0x251a2c, roughness: 0.8 }),
    );
    approach.position.set(0, -0.02, -2);
    approach.receiveShadow = true;
    this.scene.add(approach);
  }

  private buildAimLine(): void {
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array([0, 0.02, 0, 0, 0.02, 6]);
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.LineDashedMaterial({
      color: 0xff5d8f,
      dashSize: 0.18,
      gapSize: 0.12,
      transparent: true,
      opacity: 0.0,
    });
    const line = new THREE.Line(geo, mat);
    line.computeLineDistances();
    this.scene.add(line);
    this.aimLine = line;
  }

  setAimPreview(active: boolean, sideways = 0): void {
    if (!this.aimLine) return;
    const mat = this.aimLine.material as THREE.LineDashedMaterial;
    mat.opacity = active ? 0.55 : 0.0;
    if (active) {
      const positions = this.aimLine.geometry.getAttribute('position') as THREE.BufferAttribute;
      positions.setXYZ(0, this.ballMesh.position.x, 0.02, this.ballMesh.position.z);
      positions.setXYZ(1, this.ballMesh.position.x + sideways * 1.5, 0.02, this.ballMesh.position.z + 8);
      positions.needsUpdate = true;
      this.aimLine.computeLineDistances();
    }
  }

  toggleCamera(): void {
    this.cameraMode = this.cameraMode === 'chase' ? 'overhead' : 'chase';
  }

  syncFromPhysics(physics: BowlingPhysics): void {
    const bt = physics.ball.translation();
    const br = physics.ball.rotation();
    this.ballMesh.position.set(bt.x, bt.y, bt.z);
    this.ballMesh.quaternion.set(br.x, br.y, br.z, br.w);

    for (let i = 0; i < physics.pins.length; i++) {
      const p = physics.pins[i].body;
      const t = p.translation();
      const r = p.rotation();
      const mesh = this.pinMeshes[i];
      mesh.position.set(t.x, t.y - PIN_HEIGHT / 2, t.z);
      mesh.quaternion.set(r.x, r.y, r.z, r.w);
    }
  }

  updateCamera(physics: BowlingPhysics, dt: number): void {
    // Compute a target view (pos + lookAt) per frame, then lerp camera state
    // toward it. The view is mostly *fixed* — pin-deck cam from behind the
    // foul line — so the framing doesn't swing when the ball travels 18 m
    // and snaps back to its spawn.
    const view = this.computeView(physics);
    const k = 1 - Math.exp(-5 * dt);
    this.camPos.lerp(view.pos, k);
    this.camTarget.lerp(view.target, k);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camTarget);
  }

  private computeView(physics: BowlingPhysics): { pos: THREE.Vector3; target: THREE.Vector3 } {
    if (this.cameraMode === 'overhead') {
      return {
        pos: new THREE.Vector3(0, 7, LANE_LENGTH * 0.45),
        target: new THREE.Vector3(0, 0.4, LANE_LENGTH * 0.7),
      };
    }
    const bt = physics.ball.translation();
    // Stationary cinematic "broadcast from behind the bowler" view.
    // Only a small horizontal sway tracks the ball; depth stays fixed so we
    // never end up looking behind ourselves when the ball passes the pins.
    const swayX = THREE.MathUtils.clamp(bt.x * 0.12, -0.25, 0.25);
    const targetX = THREE.MathUtils.clamp(bt.x * 0.35, -0.55, 0.55);
    return {
      pos: new THREE.Vector3(swayX, 1.75, -3.0),
      target: new THREE.Vector3(targetX, 0.35, LANE_LENGTH * 0.78),
    };
  }

  /**
   * Hard-snap camera state to its target view. Use when switching phases
   * (e.g. ball reset) to avoid a long lerp from the previous chase pose.
   */
  snapCamera(physics: BowlingPhysics): void {
    const view = this.computeView(physics);
    this.camPos.copy(view.pos);
    this.camTarget.copy(view.target);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camTarget);
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}

function makePinProfile(): THREE.Vector2[] {
  // Bottle shape profile (x = radius from axis, y = height from base).
  // Heights are in meters.
  const h = PIN_HEIGHT;
  return [
    new THREE.Vector2(0.0, 0),
    new THREE.Vector2(0.052, 0.002),
    new THREE.Vector2(0.060, 0.04),
    new THREE.Vector2(0.062, 0.10),
    new THREE.Vector2(0.058, 0.18),
    new THREE.Vector2(0.046, 0.24),
    new THREE.Vector2(0.030, 0.27),
    new THREE.Vector2(0.024, 0.30),
    new THREE.Vector2(0.030, 0.33),
    new THREE.Vector2(0.038, 0.36),
    new THREE.Vector2(0.034, h - 0.005),
    new THREE.Vector2(0.0, h),
  ];
}

function makeArrowShape(): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(-0.04, -0.1);
  s.lineTo(0.04, -0.1);
  s.lineTo(0, 0.06);
  s.lineTo(-0.04, -0.1);
  return s;
}

function makePlankTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 256, 0);
  grad.addColorStop(0, '#c89058');
  grad.addColorStop(1, '#d8a35a');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  // wood grain streaks
  ctx.strokeStyle = 'rgba(60,32,10,0.18)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 30; i++) {
    const y = Math.random() * 256;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(60, y + (Math.random() - 0.5) * 6, 180, y + (Math.random() - 0.5) * 6, 256, y);
    ctx.stroke();
  }
  // plank dividers
  ctx.strokeStyle = 'rgba(40,20,5,0.5)';
  ctx.lineWidth = 1.5;
  for (let i = 1; i < 4; i++) {
    const x = (256 / 4) * i;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 256);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
