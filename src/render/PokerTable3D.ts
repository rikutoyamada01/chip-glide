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

export interface PokerTable3DCallbacks {
  onChipImpact?: (energy: number) => void;
}

/**
 * Ultra-lightweight Three.js 3D Poker Table Renderer
 * - Single InstancedMesh for up to 256 clay chips (1 draw call)
 * - Zero-copy reads from C/WASM shared memory
 * - On-demand rendering loop: sleeps completely when chips are settled (0% GPU idle!)
 * - iOS Safari resilient: pixelRatio <= 2 clamp + webglcontextlost auto-recovery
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
  private baseCamPos = new THREE.Vector3(0, 4.35, 3.65);

  private dummy = new THREE.Object3D();
  private tempColor = new THREE.Color();
  private denomColors = CHIP_DENOMS.map((d) => new THREE.Color(d.baseHex));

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
    container.appendChild(this.renderer.domElement);

    // Scene & First-Person Flat-on-Table Camera
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#071d14');

    const aspect = (container.clientWidth || 390) / (container.clientHeight || 844);
    this.camera = new THREE.PerspectiveCamera(42, aspect, 0.1, 30);
    this.camera.position.copy(this.baseCamPos);
    this.camera.lookAt(0, 0, 0.18);

    // Warm overhead casino lighting so clay chips & stripes pop clearly
    const hemi = new THREE.HemisphereLight('#ffffff', '#1b4332', 1.45);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight('#fff8ea', 1.65);
    keyLight.position.set(1.5, 6.5, 2.5);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(512, 512);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 14;
    keyLight.shadow.camera.left = -3.2;
    keyLight.shadow.camera.right = 3.2;
    keyLight.shadow.camera.top = 3.6;
    keyLight.shadow.camera.bottom = -3.6;
    keyLight.shadow.bias = -0.001;
    this.scene.add(keyLight);

    // Elliptical Felt Table Surface
    const feltGeo = new THREE.CylinderGeometry(2.35, 2.35, 0.08, 48);
    feltGeo.scale(1.0, 1.0, 1.38);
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
    const railGeo = new THREE.TorusGeometry(2.38, 0.14, 14, 56);
    railGeo.rotateX(Math.PI / 2);
    railGeo.scale(1.0, 1.0, 1.38);
    this.railMat = new THREE.MeshStandardMaterial({
      color: '#3a2315',
      roughness: 0.42,
      metalness: 0.12,
    });
    const railMesh = new THREE.Mesh(railGeo, this.railMat);
    railMesh.position.y = 0.04;
    this.scene.add(railMesh);

    // Gold Bet Line (Commit boundary at z = 0.68)
    const lineGeo = new THREE.PlaneGeometry(3.4, 0.024);
    lineGeo.rotateX(-Math.PI / 2);
    const lineMat = new THREE.MeshBasicMaterial({
      color: '#e5b94c',
      transparent: true,
      opacity: 0.72,
    });
    const betLine = new THREE.Mesh(lineGeo, lineMat);
    betLine.position.set(0, 0.004, 0.68);
    this.scene.add(betLine);

    // Single InstancedMesh for all poker chips (1 draw call!)
    const chipGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.052, 24);
    const chipMat = new THREE.MeshStandardMaterial({
      map: createClayChipTexture(),
      roughness: 0.42,
      metalness: 0.08,
    });
    this.chipMesh = new THREE.InstancedMesh(chipGeo, chipMat, MAX_INSTANCES);
    this.chipMesh.castShadow = true;
    this.chipMesh.receiveShadow = true;
    this.chipMesh.frustumCulled = false;
    // Initialize instanceColor buffer upfront so Three.js compiles USE_INSTANCING_COLOR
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
   * Launches a single clay chip onto the staging stack (Zone 2) with crisp arc.
   */
  public dropStagingChip(denomIdx: number, stackIndex: number): void {
    if (!this.physics.isReady()) return;
    const col = Math.floor(stackIndex / 10);
    const tx = -0.35 + col * 0.44 + (Math.random() - 0.5) * 0.03;
    const tz = 1.18 + (Math.random() - 0.5) * 0.04;
    const startY = 0.55 + (stackIndex % 10) * 0.046;
    this.physics.launchChip(
      tx,
      startY,
      tz + 0.55,
      (Math.random() - 0.5) * 0.15,
      0.7,
      -2.2,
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
      this.hitstopRemainingMs = 80; // 80ms hitstop for dramatic All-In feel!
      this.shakeIntensity = 0.085;
      this.triggerRipple('#e8453c', 0, -0.05);
    } else {
      this.shakeIntensity = 0.018;
      this.triggerRipple('#e5b94c', 0, 0.25);
    }
    this.physics.glideGroupTo(
      GROUP_STAGING,
      GROUP_POT,
      0,
      -0.15,
      isAllIn ? 4.4 : 3.1,
      isAllIn
    );
    this.wakeAndRender();
  }

  /**
   * Spawns chips directly into the pot (e.g., blinds or opponent actions).
   */
  public tossOpponentChipsToPot(amount: number, fromX: number, fromZ: number, isAllIn = false): void {
    if (!this.physics.isReady()) return;
    const denoms = decomposeToChipDenoms(amount, isAllIn ? 24 : 10);
    denoms.forEach((d, idx) => {
      const dx = -fromX + (Math.random() - 0.5) * 0.55;
      const dz = -0.18 - fromZ + (Math.random() - 0.5) * 0.45;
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
      this.triggerRipple('#e8453c', 0, -0.12);
    }
    this.wakeAndRender();
  }

  public triggerCheckKnock(): void {
    this.shakeIntensity = 0.014;
    this.triggerRipple('#e5b94c', 0, 1.05);
    this.wakeAndRender();
  }

  public sweepPotToSeat(targetX: number, targetZ: number): void {
    this.physics.glideGroupTo(GROUP_POT, GROUP_POT, targetX, targetZ, 3.6, false);
    this.triggerRipple('#3ce896', targetX, targetZ);
    this.wakeAndRender();
    window.setTimeout(() => {
      this.physics.clearGroup(GROUP_POT);
      this.syncInstancesFromWasm();
      this.renderSingleFrame();
    }, 650);
  }

  public resetTableChips(potAmount: number): void {
    this.physics.reset();
    if (potAmount > 0) {
      const denoms = decomposeToChipDenoms(potAmount, 22);
      denoms.forEach((d, i) => {
        const col = Math.floor(i / 8);
        const row = i % 8;
        this.physics.spawnChip(
          -0.25 + col * 0.42,
          0.021 + row * 0.043,
          -0.22 + (col % 2) * 0.25,
          d,
          GROUP_POT
        );
      });
    }
    this.syncInstancesFromWasm();
    this.renderSingleFrame();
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

  private tick = (now: number): void => {
    const rawDtMs = Math.min(48, Math.max(4, now - this.lastTime));
    this.lastTime = now;

    let stillAnimating = false;

    // 1. Hitstop freeze-frame (keeps shockwave/shake alive while freezing chips)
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

    // 2. Shockwave ripple animation
    if (this.shockwaveProgress < 1) {
      this.shockwaveProgress = Math.min(1, this.shockwaveProgress + rawDtMs / 480);
      const scale = 1 + this.shockwaveProgress * 9.5;
      this.shockwaveMesh.scale.set(scale, scale, 1);
      this.shockwaveMat.opacity = (1 - this.shockwaveProgress) * 0.85;
      stillAnimating = true;
    } else {
      this.shockwaveMat.opacity = 0;
    }

    // 3. Micro camera shake (Pseudo-Haptics for iOS Safari)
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

    // On-demand sleep: stop rAF loop completely when settled!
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
    window.removeEventListener('resize', this.handleResize);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
