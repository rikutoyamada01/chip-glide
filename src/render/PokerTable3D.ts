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

export interface RenderPerfSample {
  avgFps: number;
  avgWasmStepMs: number;
  maxWasmStepMs: number;
  frameCount: number;
}

export interface PokerTable3DCallbacks {
  onChipImpact?: (energy: number) => void;
  onPerfSample?: (sample: RenderPerfSample) => void;
  onWebGLContextLost?: () => void;
  onWebGLContextRestored?: () => void;
}

/**
 * Natural clustered positions for a player's own 3D chip stacks (one unified casino pile)
 */
const PLAYER_CLUSTER_SLOTS = [
  { x: -0.44, z: 1.98 },
  { x: 0.0, z: 2.08 },
  { x: 0.44, z: 1.98 },
  { x: -0.22, z: 1.66 },
  { x: 0.22, z: 1.66 },
];

/**
 * Ultra-lightweight Three.js 3D Poker Table Renderer
 * - Renders the player's own chips as one cohesive 3D casino stack cluster (GROUP_RACK)
 * - Live sliding preview stack (GROUP_STAGING) moves forward as the user drags up
 * - Single InstancedMesh for up to 256 clay chips (1 draw call)
 * - Zero-copy reads from C/WASM shared memory + on-demand sleep loop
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
  private sweepTimerId: number | null = null;
  private lastTime = 0;
  private hitstopRemainingMs = 0;
  private shakeIntensity = 0;
  private baseCamPos = new THREE.Vector3(0, 4.95, 4.25);

  // Zero-allocation scalar accumulators for active-frame FPS and WASM step duration
  private perfFrameCount = 0;
  private perfDtSumMs = 0;
  private perfWasmSumMs = 0;
  private perfWasmMaxMs = 0;

  private dummy = new THREE.Object3D();
  private tempColor = new THREE.Color();
  private denomColors = CHIP_DENOMS.map((d) => new THREE.Color(d.baseHex));
  private lastRackStack = -1;

  constructor(container: HTMLElement, callbacks: PokerTable3DCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;
    this.physics = new ChipPhysicsBridge();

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
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#071d14');

    const aspect = (container.clientWidth || 390) / (container.clientHeight || 844);
    this.camera = new THREE.PerspectiveCamera(44, aspect, 0.1, 30);
    this.camera.position.copy(this.baseCamPos);
    this.camera.lookAt(0, 0, 0.45);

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

    // Sharp Gold Bet Line (Commit boundary at z = 0.56)
    const lineGeo = new THREE.PlaneGeometry(3.5, 0.022);
    lineGeo.rotateX(-Math.PI / 2);
    const lineMat = new THREE.MeshBasicMaterial({
      color: '#d9ae43',
      transparent: true,
      opacity: 0.65,
    });
    const betLine = new THREE.Mesh(lineGeo, lineMat);
    betLine.position.set(0, 0.004, 0.56);
    this.scene.add(betLine);

    // Single InstancedMesh for all poker chips (1 draw call!)
    const chipGeo = new THREE.CylinderGeometry(0.205, 0.205, 0.048, 24);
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
      color: '#d9ae43',
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
    });
    this.shockwaveMesh = new THREE.Mesh(ringGeo, this.shockwaveMat);
    this.shockwaveMesh.position.set(0, 0.008, 0.1);
    this.scene.add(this.shockwaveMesh);

    // iOS Safari WebGL context loss resilience
    this.renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.stopLoop();
      this.callbacks.onWebGLContextLost?.();
    });
    this.renderer.domElement.addEventListener('webglcontextrestored', () => {
      this.callbacks.onWebGLContextRestored?.();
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
   * Renders the player's own chips as one natural casino stack cluster (GROUP_RACK).
   */
  public syncMyChipStacks(availableStack: number): void {
    if (!this.physics.isReady()) return;
    if (availableStack === this.lastRackStack) return;
    this.lastRackStack = availableStack;

    this.physics.clearGroup(GROUP_RACK);
    if (availableStack > 0) {
      const denoms = decomposeToChipDenoms(availableStack, 42);
      denoms.forEach((denomIdx, idx) => {
        const slot = PLAYER_CLUSTER_SLOTS[idx % PLAYER_CLUSTER_SLOTS.length];
        const layer = Math.floor(idx / PLAYER_CLUSTER_SLOTS.length);
        const jx = ((idx * 13) % 5 - 2) * 0.005;
        const jz = ((idx * 17) % 5 - 2) * 0.005;
        this.physics.spawnChip(
          slot.x + jx,
          0.024 + layer * 0.044,
          slot.z + jz,
          denomIdx,
          GROUP_RACK
        );
      });
    }

    this.syncInstancesFromWasm();
    this.renderSingleFrame();
  }

  /**
   * Updates the live 3D sliding preview stack as the player slides up/down.
   * progress01: 0 (near player) -> 1 (past bet line, all-in!)
   */
  public setLiveGlidePreview(amount: number, progress01: number): void {
    if (!this.physics.isReady()) return;
    this.physics.clearGroup(GROUP_STAGING);
    if (amount > 0) {
      const denoms = decomposeToChipDenoms(amount, 18);
      const baseZ = 1.28 - Math.min(1, Math.max(0, progress01)) * 0.92;
      denoms.forEach((denomIdx, idx) => {
        const col = Math.floor(idx / 9);
        const row = idx % 9;
        const x = (col === 0 ? -0.16 : 0.24) + ((idx % 3) - 1) * 0.006;
        this.physics.spawnChip(x, 0.024 + row * 0.044, baseZ, denomIdx, GROUP_STAGING);
      });
    }
    this.syncInstancesFromWasm();
    this.renderSingleFrame();
  }

  public clearStaging(): void {
    this.physics.clearGroup(GROUP_STAGING);
    this.syncInstancesFromWasm();
    this.renderSingleFrame();
  }

  /**
   * Adds dramatic camera pull-in & micro-tremor during ALL-IN charge ("tame")
   */
  public setAllInChargeTension(charging: boolean): void {
    if (charging) {
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.028);
      this.baseCamPos.set(0, 4.68, 3.98);
      this.wakeAndRender();
    } else {
      this.baseCamPos.set(0, 4.95, 4.25);
      this.wakeAndRender();
    }
  }

  /**
   * Glides staged (or auto-spawned) chips into the central Pot!
   */
  public commitGlideToPot(amount: number, isAllIn = false): void {
    if (!this.physics.isReady()) return;
    this.baseCamPos.set(0, 4.95, 4.25);
    if (isAllIn) {
      this.hitstopRemainingMs = 110;
      this.shakeIntensity = 0.11;
      this.triggerRipple('#c83e37', 0, -0.2);
      this.physics.glideGroupTo(GROUP_RACK, GROUP_POT, 0, -0.25, 4.4, true);
      this.lastRackStack = 0;
    } else {
      // Ensure chips exist in staging if committed via quick button/double-tap
      this.physics.clearGroup(GROUP_STAGING);
      const denoms = decomposeToChipDenoms(amount, 12);
      denoms.forEach((d, idx) => {
        const col = Math.floor(idx / 6);
        const row = idx % 6;
        this.physics.spawnChip(
          (col - 0.5) * 0.35,
          0.024 + row * 0.044,
          1.2,
          d,
          GROUP_STAGING
        );
      });
      this.shakeIntensity = 0.018;
      this.triggerRipple('#d9ae43', 0, 0.15);
    }
    this.physics.glideGroupTo(
      GROUP_STAGING,
      GROUP_POT,
      0,
      -0.28,
      isAllIn ? 4.4 : 3.3,
      isAllIn
    );
    this.wakeAndRender();
  }

  public tossOpponentChipsToPot(amount: number, fromX: number, fromZ: number, isAllIn = false): void {
    if (!this.physics.isReady()) return;
    const denoms = decomposeToChipDenoms(amount, isAllIn ? 18 : 8);
    denoms.forEach((d, idx) => {
      const dx = -fromX + (Math.random() - 0.5) * 0.5;
      const dz = -0.32 - fromZ + (Math.random() - 0.5) * 0.4;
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
      this.hitstopRemainingMs = 85;
      this.shakeIntensity = 0.09;
      this.triggerRipple('#c83e37', 0, -0.25);
    }
    this.wakeAndRender();
  }

  public triggerCheckKnock(): void {
    this.shakeIntensity = 0.014;
    this.triggerRipple('#d9ae43', 0, 1.0);
    this.wakeAndRender();
  }

  public sweepPotToSeat(targetX: number, targetZ: number): void {
    if (this.sweepTimerId !== null) {
      window.clearTimeout(this.sweepTimerId);
      this.sweepTimerId = null;
    }
    this.physics.glideGroupTo(GROUP_POT, GROUP_POT, targetX, targetZ, 3.6, false);
    this.triggerRipple('#34c77b', targetX, targetZ);
    this.wakeAndRender();
    this.sweepTimerId = window.setTimeout(() => {
      this.sweepTimerId = null;
      this.physics.clearGroup(GROUP_POT);
      this.syncInstancesFromWasm();
      this.renderSingleFrame();
    }, 650);
  }

  public resetTableChips(potAmount: number, myStack: number): void {
    if (this.sweepTimerId !== null) {
      window.clearTimeout(this.sweepTimerId);
      this.sweepTimerId = null;
    }
    this.physics.reset();
    this.lastRackStack = -1;
    if (potAmount > 0) {
      const denoms = decomposeToChipDenoms(potAmount, 16);
      denoms.forEach((d, i) => {
        const col = Math.floor(i / 8);
        const row = i % 8;
        this.physics.spawnChip(
          -0.2 + col * 0.4,
          0.024 + row * 0.044,
          -0.38 + (col % 2) * 0.22,
          d,
          GROUP_POT
        );
      });
    }
    this.syncMyChipStacks(myStack);
  }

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

  private flushPerfSample(): void {
    if (this.perfFrameCount <= 0 || this.perfDtSumMs <= 0) return;
    const frames = this.perfFrameCount;
    const effectiveDtMs = Math.max(this.perfDtSumMs, frames * (1000 / 120));
    const avgFps = Math.min(120, (frames * 1000) / effectiveDtMs);
    const avgWasmStepMs = this.perfWasmSumMs / frames;
    const maxWasmStepMs = this.perfWasmMaxMs;

    this.perfFrameCount = 0;
    this.perfDtSumMs = 0;
    this.perfWasmSumMs = 0;
    this.perfWasmMaxMs = 0;

    this.callbacks.onPerfSample?.({
      avgFps,
      avgWasmStepMs,
      maxWasmStepMs,
      frameCount: frames,
    });
  }

  private tick = (now: number): void => {
    const rawDtMs = Math.min(48, Math.max(4, now - this.lastTime));
    this.lastTime = now;

    let stillAnimating = false;
    let wasmMs = 0;

    if (this.hitstopRemainingMs > 0) {
      this.hitstopRemainingMs = Math.max(0, this.hitstopRemainingMs - rawDtMs);
      stillAnimating = true;
    } else if (this.physics.isReady()) {
      const t0 = performance.now();
      const active = this.physics.step(rawDtMs / 1000);
      wasmMs = Math.max(0, performance.now() - t0);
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

    // Lightweight scalar performance accumulation (flushed every 30 frames or on loop sleep)
    this.perfFrameCount += 1;
    this.perfDtSumMs += rawDtMs;
    this.perfWasmSumMs += wasmMs;
    if (wasmMs > this.perfWasmMaxMs) this.perfWasmMaxMs = wasmMs;

    if (stillAnimating) {
      if (this.perfFrameCount >= 30) {
        this.flushPerfSample();
      }
      this.rafId = requestAnimationFrame(this.tick);
    } else {
      this.flushPerfSample();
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
    if (this.sweepTimerId !== null) {
      window.clearTimeout(this.sweepTimerId);
      this.sweepTimerId = null;
    }
    this.stopLoop();
    window.removeEventListener('resize', this.handleResize);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
