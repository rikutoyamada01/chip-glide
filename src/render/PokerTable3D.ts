import * as THREE from 'three';
import { ChipPhysicsBridge } from './wasmPhysics';
import {
  CHIP_DENOMS,
  createClayChipTexture,
  createFeltTexture,
  decomposeToChipDenoms,
} from './proceduralTextures';

const MAX_INSTANCES = 256;
export const GROUP_POT = 0;
export const GROUP_STAGING = 1;
export const GROUP_RACK = 2;

export interface RackColumnSpec {
  denomIdx: number;
  value: number;
  x: number;
  z: number;
}

/**
 * 4 real 3D clay chip stacks positioned in front of the player (flat-on-table ergonomics)
 */
export const RACK_COLUMNS: RackColumnSpec[] = [
  { denomIdx: 1, value: 5, x: -0.78, z: 1.92 },
  { denomIdx: 2, value: 25, x: -0.26, z: 1.98 },
  { denomIdx: 3, value: 100, x: 0.26, z: 1.98 },
  { denomIdx: 4, value: 500, x: 0.78, z: 1.92 },
];

export interface PokerTable3DCallbacks {
  onChipImpact?: (energy: number) => void;
  onRackChipTap?: (denomIdx: number, value: number) => void;
  onSwipeGlide?: () => void;
  onSwipeClear?: () => void;
  onDoubleTapCheck?: () => void;
}

/**
 * Computes realistic stack counts across the 4 physical rack denominations
 * so the player's 3D stacks visually shrink as they bet and grow when they win.
 */
function distributeStackToRack(amount: number): number[] {
  const counts = [0, 0, 0, 0]; // [5, 25, 100, 500]
  let rem = Math.max(0, Math.floor(amount));
  if (rem === 0) return counts;

  // Allocate a natural home-game mix so all affordable columns have realistic height
  const reserveTargets = [
    { col: 0, val: 5, max: 10 },
    { col: 1, val: 25, max: 8 },
    { col: 2, val: 100, max: 8 },
  ];
  for (const r of reserveTargets) {
    while (rem >= r.val * 2 && counts[r.col] < r.max) {
      counts[r.col]++;
      rem -= r.val;
    }
  }
  // Remainder goes top-down into 500 -> 100 -> 25 -> 5
  const vals = [5, 25, 100, 500];
  for (let i = 3; i >= 0; i--) {
    const add = Math.floor(rem / vals[i]);
    if (add > 0) {
      counts[i] += add;
      rem -= add * vals[i];
    }
  }
  // Visual cap per stack column to keep 3D height crisp and readable
  return counts.map((c) => Math.min(c, 14));
}

/**
 * Ultra-lightweight Three.js 3D Poker Table Renderer
 * - Real 3D player chip stacks (GROUP_RACK) directly touchable via Raycaster
 * - Single InstancedMesh for up to 256 clay chips (1 draw call)
 * - Zero-copy reads from C/WASM shared memory
 * - On-demand rendering loop: sleeps completely when chips are settled
 */
export class PokerTable3D {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private physics: ChipPhysicsBridge;
  private callbacks: PokerTable3DCallbacks;

  private chipMesh: THREE.InstancedMesh;
  private feltMat: THREE.MeshStandardMaterial;
  private railMat: THREE.MeshStandardMaterial;
  private shockwaveMesh: THREE.Mesh;
  private shockwaveMat: THREE.MeshBasicMaterial;
  private shockwaveProgress = 1;

  private rafId: number | null = null;
  private lastTime = 0;
  private hitstopRemainingMs = 0;
  private shakeIntensity = 0;
  private baseCamPos = new THREE.Vector3(0, 4.95, 4.25);

  private dummy = new THREE.Object3D();
  private tempColor = new THREE.Color();
  private denomColors = CHIP_DENOMS.map((d) => new THREE.Color(d.baseHex));

  // Direct 3D touch / raycasting state
  private raycaster = new THREE.Raycaster();
  private tablePlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private pointerDownPos: { x: number; y: number } | null = null;
  private pointerDownWorld = new THREE.Vector3();
  private lastFeltTapTime = 0;
  private lastRackStack = -1;

  constructor(container: HTMLElement, callbacks: PokerTable3DCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;
    this.physics = new ChipPhysicsBridge();

    // Renderer with iOS DPR <= 2 clamp
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(container.clientWidth || 390, container.clientHeight || 844);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.domElement.style.touchAction = 'none';
    container.appendChild(this.renderer.domElement);

    // Scene & First-Person Flat-on-Table Camera (framed to show pot + bet line + real 3D player stacks)
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#071d14');

    const aspect = (container.clientWidth || 390) / (container.clientHeight || 844);
    this.camera = new THREE.PerspectiveCamera(44, aspect, 0.1, 30);
    this.camera.position.copy(this.baseCamPos);
    this.camera.lookAt(0, 0, 0.48);

    // Overhead casino lighting so clay chips & stripes pop clearly
    const hemi = new THREE.HemisphereLight('#ffffff', '#1b4332', 1.5);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight('#fff8ea', 1.65);
    keyLight.position.set(1.5, 6.8, 2.8);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(512, 512);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 15;
    keyLight.shadow.camera.left = -3.4;
    keyLight.shadow.camera.right = 3.4;
    keyLight.shadow.camera.top = 3.8;
    keyLight.shadow.camera.bottom = -3.8;
    keyLight.shadow.bias = -0.001;
    this.scene.add(keyLight);

    // Elliptical Felt Table Surface
    const feltGeo = new THREE.CylinderGeometry(2.42, 2.42, 0.08, 48);
    feltGeo.scale(1.0, 1.0, 1.44);
    this.feltMat = new THREE.MeshStandardMaterial({
      map: createFeltTexture('classic-green'),
      roughness: 0.9,
      metalness: 0.02,
    });
    const feltMesh = new THREE.Mesh(feltGeo, this.feltMat);
    feltMesh.position.y = -0.04;
    feltMesh.receiveShadow = true;
    this.scene.add(feltMesh);

    // Walnut Wood Rail
    const railGeo = new THREE.TorusGeometry(2.45, 0.14, 14, 56);
    railGeo.rotateX(Math.PI / 2);
    railGeo.scale(1.0, 1.0, 1.44);
    this.railMat = new THREE.MeshStandardMaterial({
      color: '#3a2315',
      roughness: 0.42,
      metalness: 0.12,
    });
    const railMesh = new THREE.Mesh(railGeo, this.railMat);
    railMesh.position.y = 0.04;
    this.scene.add(railMesh);

    // Sharp Gold Bet Line (Commit boundary at z = 0.52)
    const lineGeo = new THREE.PlaneGeometry(3.5, 0.022);
    lineGeo.rotateX(-Math.PI / 2);
    const lineMat = new THREE.MeshBasicMaterial({
      color: '#e5b94c',
      transparent: true,
      opacity: 0.72,
    });
    const betLine = new THREE.Mesh(lineGeo, lineMat);
    betLine.position.set(0, 0.004, 0.52);
    this.scene.add(betLine);

    // Subtle felt base rings under the 4 player chip stack columns
    const padGeo = new THREE.RingGeometry(0.22, 0.255, 28);
    padGeo.rotateX(-Math.PI / 2);
    const padMat = new THREE.MeshBasicMaterial({
      color: '#e5b94c',
      transparent: true,
      opacity: 0.28,
    });
    for (const col of RACK_COLUMNS) {
      const pad = new THREE.Mesh(padGeo, padMat);
      pad.position.set(col.x, 0.003, col.z);
      this.scene.add(pad);
    }

    // Single InstancedMesh for all poker chips (1 draw call!)
    const chipGeo = new THREE.CylinderGeometry(0.21, 0.21, 0.05, 24);
    const chipMat = new THREE.MeshStandardMaterial({
      map: createClayChipTexture(),
      roughness: 0.42,
      metalness: 0.08,
    });
    this.chipMesh = new THREE.InstancedMesh(chipGeo, chipMat, MAX_INSTANCES);
    this.chipMesh.castShadow = true;
    this.chipMesh.receiveShadow = true;
    this.chipMesh.frustumCulled = false;
    const white = new THREE.Color('#ffffff');
    for (let i = 0; i < MAX_INSTANCES; i++) {
      this.chipMesh.setColorAt(i, white);
    }
    if (this.chipMesh.instanceColor) {
      this.chipMesh.instanceColor.needsUpdate = true;
    }
    this.chipMesh.count = 0;
    this.scene.add(this.chipMesh);

    // Shockwave / Check Ripple Ring
    const ringGeo = new THREE.RingGeometry(0.18, 0.28, 36);
    ringGeo.rotateX(-Math.PI / 2);
    this.shockwaveMat = new THREE.MeshBasicMaterial({
      color: '#e5b94c',
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
    });
    this.shockwaveMesh = new THREE.Mesh(ringGeo, this.shockwaveMat);
    this.shockwaveMesh.position.set(0, 0.008, 0.1);
    this.scene.add(this.shockwaveMesh);

    // Bind direct 3D pointer interaction on the canvas
    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.addEventListener('pointerup', this.handlePointerUp);

    // iOS Safari WebGL context loss resilience
    this.renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.stopLoop();
    });
    this.renderer.domElement.addEventListener('webglcontextrestored', () => {
      this.wakeAndRender();
    });

    window.addEventListener('resize', this.handleResize);
  }

  public async init(): Promise<boolean> {
    const ok = await this.physics.init();
    this.renderSingleFrame();
    return ok;
  }

  public setTheme(themeId: 'classic-green' | 'vegas-gold'): void {
    this.feltMat.map?.dispose();
    this.feltMat.map = createFeltTexture(themeId);
    this.feltMat.needsUpdate = true;
    if (themeId === 'vegas-gold') {
      this.scene.background = new THREE.Color('#19050a');
      this.railMat.color.set('#b8892c');
      this.railMat.metalness = 0.65;
    } else {
      this.scene.background = new THREE.Color('#071d14');
      this.railMat.color.set('#3a2315');
      this.railMat.metalness = 0.12;
    }
    this.renderSingleFrame();
  }

  /**
   * Renders the player's real 3D clay chip stacks in front of them (GROUP_RACK).
   */
  public syncMyChipStacks(availableStack: number): void {
    if (!this.physics.isReady()) return;
    if (availableStack === this.lastRackStack) return;
    this.lastRackStack = availableStack;

    this.physics.clearGroup(GROUP_RACK);
    const counts = distributeStackToRack(availableStack);

    RACK_COLUMNS.forEach((col, colIdx) => {
      const n = counts[colIdx];
      for (let h = 0; h < n; h++) {
        // Tiny organic stack jitter so it looks like real hand-stacked clay chips
        const jx = ((h * 17 + colIdx * 7) % 5 - 2) * 0.004;
        const jz = ((h * 13 + colIdx * 11) % 5 - 2) * 0.004;
        this.physics.spawnChip(
          col.x + jx,
          0.025 + h * 0.044,
          col.z + jz,
          col.denomIdx,
          GROUP_RACK
        );
      }
    });

    this.syncInstancesFromWasm();
    this.renderSingleFrame();
  }

  /**
   * Launches a single clay chip from its 3D rack column onto the staging stack (Zone 2).
   */
  public dropStagingChip(denomIdx: number, stackIndex: number): void {
    if (!this.physics.isReady()) return;
    const rackCol = RACK_COLUMNS.find((c) => c.denomIdx === denomIdx) ?? RACK_COLUMNS[2];
    const stageCol = Math.floor(stackIndex / 8);
    const tx = -0.24 + stageCol * 0.44 + (Math.random() - 0.5) * 0.03;
    const tz = 1.02 + (Math.random() - 0.5) * 0.04;
    const dx = tx - rackCol.x;
    const dz = tz - rackCol.z;

    this.physics.launchChip(
      rackCol.x,
      0.42,
      rackCol.z,
      dx * 3.1,
      1.35,
      dz * 3.1,
      denomIdx,
      GROUP_STAGING
    );
    this.wakeAndRender();
  }

  public clearStaging(): void {
    this.physics.clearGroup(GROUP_STAGING);
    this.syncInstancesFromWasm();
    this.renderSingleFrame();
  }

  /**
   * Glides all staged chips across the Bet Line into the central Pot!
   */
  public commitGlideToPot(isAllIn = false): void {
    if (!this.physics.isReady()) return;
    if (isAllIn) {
      this.hitstopRemainingMs = 80;
      this.shakeIntensity = 0.085;
      this.triggerRipple('#e8453c', 0, -0.1);
      // Push all remaining 3D rack stacks forward into the pot as an avalanche!
      this.physics.glideGroupTo(GROUP_RACK, GROUP_POT, 0, -0.15, 4.2, true);
      this.lastRackStack = 0;
    } else {
      this.shakeIntensity = 0.018;
      this.triggerRipple('#e5b94c', 0, 0.25);
    }
    this.physics.glideGroupTo(
      GROUP_STAGING,
      GROUP_POT,
      0,
      -0.18,
      isAllIn ? 4.4 : 3.2,
      isAllIn
    );
    this.wakeAndRender();
  }

  public tossOpponentChipsToPot(amount: number, fromX: number, fromZ: number, isAllIn = false): void {
    if (!this.physics.isReady()) return;
    const denoms = decomposeToChipDenoms(amount, isAllIn ? 20 : 8);
    denoms.forEach((d, idx) => {
      const dx = -fromX + (Math.random() - 0.5) * 0.55;
      const dz = -0.25 - fromZ + (Math.random() - 0.5) * 0.45;
      this.physics.launchChip(
        fromX,
        0.18 + idx * 0.03,
        fromZ,
        dx * (isAllIn ? 2.4 : 1.7),
        isAllIn ? 1.8 : 0.9,
        dz * (isAllIn ? 2.4 : 1.7),
        d,
        GROUP_POT
      );
    });
    if (isAllIn) {
      this.hitstopRemainingMs = 80;
      this.shakeIntensity = 0.09;
      this.triggerRipple('#e8453c', 0, -0.18);
    }
    this.wakeAndRender();
  }

  public triggerCheckKnock(): void {
    this.shakeIntensity = 0.014;
    this.triggerRipple('#e5b94c', 0, 0.95);
    this.wakeAndRender();
  }

  public sweepPotToSeat(targetX: number, targetZ: number): void {
    this.physics.glideGroupTo(GROUP_POT, GROUP_POT, targetX, targetZ, 3.6, false);
    this.triggerRipple('#2ee58e', targetX, targetZ);
    this.wakeAndRender();
    window.setTimeout(() => {
      this.physics.clearGroup(GROUP_POT);
      this.syncInstancesFromWasm();
      this.renderSingleFrame();
    }, 650);
  }

  public resetTableChips(potAmount: number, myStack: number): void {
    this.physics.reset();
    this.lastRackStack = -1;
    if (potAmount > 0) {
      const denoms = decomposeToChipDenoms(potAmount, 18);
      denoms.forEach((d, i) => {
        const col = Math.floor(i / 8);
        const row = i % 8;
        this.physics.spawnChip(
          -0.25 + col * 0.42,
          0.025 + row * 0.044,
          -0.28 + (col % 2) * 0.25,
          d,
          GROUP_POT
        );
      });
    }
    this.syncMyChipStacks(myStack);
  }

  /**
   * Converts screen pointer coordinates to a point on the 3D felt plane (y = 0)
   */
  private screenToTablePlane(clientX: number, clientY: number, out: THREE.Vector3): boolean {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    return this.raycaster.ray.intersectPlane(this.tablePlane, out) !== null;
  }

  private findHitRackColumn(worldPoint: THREE.Vector3): RackColumnSpec | null {
    // Generous hit radius around each 3D chip stack for effortless flat-on-table tapping
    let best: RackColumnSpec | null = null;
    let bestDist = 0.42;
    for (const col of RACK_COLUMNS) {
      const dx = worldPoint.x - col.x;
      const dz = worldPoint.z - col.z;
      const dist = Math.hypot(dx, dz * 0.72); // Vertical tolerance for tall stacks
      if (dist < bestDist) {
        bestDist = dist;
        best = col;
      }
    }
    return best;
  }

  private handlePointerDown = (e: PointerEvent): void => {
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
    this.screenToTablePlane(e.clientX, e.clientY, this.pointerDownWorld);
  };

  private handlePointerUp = (e: PointerEvent): void => {
    if (!this.pointerDownPos) return;
    const dx = e.clientX - this.pointerDownPos.x;
    const dy = e.clientY - this.pointerDownPos.y;
    const distPx = Math.hypot(dx, dy);
    this.pointerDownPos = null;

    // 1. Upward Glide gesture across the Bet Line
    if (dy < -36 && Math.abs(dy) > Math.abs(dx)) {
      this.callbacks.onSwipeGlide?.();
      return;
    }

    // 2. Downward pull gesture to return staged chips
    if (dy > 48 && Math.abs(dy) > Math.abs(dx)) {
      this.callbacks.onSwipeClear?.();
      return;
    }

    // 3. Crisp tap on one of the 4 real 3D player chip stacks
    if (distPx < 24) {
      const hitCol = this.findHitRackColumn(this.pointerDownWorld);
      if (hitCol) {
        this.callbacks.onRackChipTap?.(hitCol.denomIdx, hitCol.value);
        return;
      }

      // 4. Double-tap on empty felt -> CHECK knock
      const now = Date.now();
      if (now - this.lastFeltTapTime < 360) {
        this.lastFeltTapTime = 0;
        this.callbacks.onDoubleTapCheck?.();
      } else {
        this.lastFeltTapTime = now;
      }
    }
  };

  private triggerRipple(hex: string, x: number, z: number): void {
    this.shockwaveMat.color.set(hex);
    this.shockwaveMesh.position.set(x, 0.008, z);
    this.shockwaveProgress = 0;
  }

  public wakeAndRender(): void {
    if (this.rafId !== null) return;
    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.tick);
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private tick = (now: number): void => {
    const rawDtMs = Math.min(48, Math.max(4, now - this.lastTime));
    this.lastTime = now;

    let stillAnimating = false;

    if (this.hitstopRemainingMs > 0) {
      this.hitstopRemainingMs = Math.max(0, this.hitstopRemainingMs - rawDtMs);
      stillAnimating = true;
    } else if (this.physics.isReady()) {
      const active = this.physics.step(rawDtMs / 1000);
      if (active) stillAnimating = true;
      const energy = this.physics.consumeImpactEnergy();
      if (energy > 0.35) {
        this.callbacks.onChipImpact?.(energy);
      }
      this.syncInstancesFromWasm();
    }

    if (this.shockwaveProgress < 1) {
      this.shockwaveProgress = Math.min(1, this.shockwaveProgress + rawDtMs / 480);
      const scale = 1 + this.shockwaveProgress * 9.5;
      this.shockwaveMesh.scale.set(scale, scale, 1);
      this.shockwaveMat.opacity = (1 - this.shockwaveProgress) * 0.85;
      stillAnimating = true;
    } else {
      this.shockwaveMat.opacity = 0;
    }

    if (this.shakeIntensity > 0.001) {
      this.camera.position.set(
        this.baseCamPos.x + (Math.random() - 0.5) * this.shakeIntensity,
        this.baseCamPos.y + (Math.random() - 0.5) * this.shakeIntensity,
        this.baseCamPos.z
      );
      this.shakeIntensity *= 0.82;
      stillAnimating = true;
    } else {
      this.camera.position.copy(this.baseCamPos);
      this.shakeIntensity = 0;
    }

    this.renderer.render(this.scene, this.camera);

    if (stillAnimating) {
      this.rafId = requestAnimationFrame(this.tick);
    } else {
      this.rafId = null;
    }
  };

  private syncInstancesFromWasm(): void {
    const buf = this.physics.getStateBuffer();
    if (!buf) return;
    const count = Math.min(MAX_INSTANCES, this.physics.getChipCount());
    const stride = this.physics.getStride();
    this.chipMesh.count = count;

    for (let i = 0; i < count; i++) {
      const base = i * stride;
      this.dummy.position.set(buf[base], buf[base + 1], buf[base + 2]);
      this.dummy.rotation.set(buf[base + 6], i * 0.7, buf[base + 7]);
      this.dummy.updateMatrix();
      this.chipMesh.setMatrixAt(i, this.dummy.matrix);

      const denomIdx = Math.min(
        this.denomColors.length - 1,
        Math.max(0, Math.round(buf[base + 8]))
      );
      this.tempColor.copy(this.denomColors[denomIdx]);
      this.chipMesh.setColorAt(i, this.tempColor);
    }

    this.chipMesh.instanceMatrix.needsUpdate = true;
    if (this.chipMesh.instanceColor) {
      this.chipMesh.instanceColor.needsUpdate = true;
    }
  }

  private renderSingleFrame(): void {
    this.renderer.render(this.scene, this.camera);
  }

  private handleResize = (): void => {
    const w = this.container.clientWidth || 390;
    const h = this.container.clientHeight || 844;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.renderSingleFrame();
  };

  public dispose(): void {
    this.stopLoop();
    this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('resize', this.handleResize);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
