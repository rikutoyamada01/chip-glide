import * as THREE from 'three';
import {
  type ChipSkinId,
  DEFAULT_CHIP_SKIN_ID,
  decomposeToChipDenoms,
  decomposeToPlayableStack,
  getChipSkin,
} from './chipSkins';
import {
  type ChipTextureBundle,
  type TableTextureBundle,
  createBeveledChipGeometry,
  createChipSkinDenomTextures,
  createDealerButtonTexture,
  createPokerRoomEnvironment,
  createTableSkinTextures,
} from './proceduralTextures';
import {
  DEFAULT_TABLE_SKIN_ID,
  type TableSkinId,
  getTableSkin,
} from './tableSkins';
import { ChipPhysicsBridge } from './wasmPhysics';

const MAX_INSTANCES = 256;
const DENOM_COUNT = 6;
export const GROUP_POT = 0;
export const GROUP_STAGING = 1;
export const GROUP_RACK = 2;

// Pot cluster center strictly behind the printed center betting line (z = +0.52)
const POT_CENTER_X = 0.0;
const POT_CENTER_Z = -0.18;
const POT_BASIN_RX = 0.72;
const POT_BASIN_RZ = 0.44;

export interface RenderPerfSample {
  avgFps: number;
  avgWasmStepMs: number;
  maxWasmStepMs: number;
  frameCount: number;
}

export interface PokerTable3DCallbacks {
  onPhysicsAudio?: (
    events: Float32Array | null,
    eventCount: number,
    feltSlideEnergy: number
  ) => void;
  onPerfSample?: (sample: RenderPerfSample) => void;
  onWebGLContextLost?: () => void;
  onWebGLContextRestored?: () => void;
}

/**
 * Natural casino barrel positions for the local player's chip stack cluster (GROUP_RACK)
 */
const PLAYER_CLUSTER_SLOTS = [
  { x: -0.46, z: 1.98 },
  { x: 0.0, z: 2.08 },
  { x: 0.46, z: 1.98 },
  { x: -0.23, z: 1.66 },
  { x: 0.23, z: 1.66 },
];

interface DenomPool {
  mesh: THREE.InstancedMesh;
  sideMat: THREE.MeshPhysicalMaterial;
  faceMat: THREE.MeshPhysicalMaterial;
  textures: ChipTextureBundle;
}

/**
 * Nerdy Real-Simulator 3D Poker Table Renderer
 * - True beveled casino chip geometry (separate cylindrical side & recessed face UVs)
 * - 6 denomination InstancedMesh pools (max 6 draw calls) with PBR MeshPhysicalMaterial
 * - Zero-asset PMREM studio poker-room IBL environment + 1024px soft shadow key light
 * - Multi-layer table: wool/suited speed cloth felt + walnut/ash wood racetrack + brass trim + stitched leather rail
 * - 3D physical Dealer Button puck smoothly gliding to the active dealer seat
 * - STRIDE=14 C/WASM rigid-body simulation (true 3D pitch/yaw/roll spin, wobble, lateral impulse, rack shuffle)
 * - On-demand sleep loop (0% idle GPU when chips and dealer button settle)
 */
export class PokerTable3D {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private physics: ChipPhysicsBridge;
  private callbacks: PokerTable3DCallbacks;

  private envTexture: THREE.Texture;
  private hemiLight: THREE.HemisphereLight;
  private keyLight: THREE.DirectionalLight;
  private rimLight: THREE.DirectionalLight;

  private tableTextures: TableTextureBundle;
  private feltMat: THREE.MeshStandardMaterial;
  private racetrackMat: THREE.MeshStandardMaterial;
  private brassTrimMat: THREE.MeshStandardMaterial;
  private leatherRailMat: THREE.MeshStandardMaterial;

  private dealerMesh: THREE.Mesh;
  private dealerTexture: THREE.CanvasTexture;
  private dealerPos = new THREE.Vector3(-0.78, 0.019, 1.56);
  private dealerTarget = new THREE.Vector3(-0.78, 0.019, 1.56);

  private chipGeo: THREE.BufferGeometry;
  private denomPools: DenomPool[] = [];
  private activeChipSkinId: ChipSkinId = DEFAULT_CHIP_SKIN_ID;
  private activeTableSkinId: TableSkinId = DEFAULT_TABLE_SKIN_ID;

  private shockwaveMesh: THREE.Mesh;
  private shockwaveMat: THREE.MeshBasicMaterial;
  private shockwaveProgress = 1;

  private rafId: number | null = null;
  private sweepTimerId: number | null = null;
  private lastTime = 0;
  private hitstopRemainingMs = 0;
  private shakeIntensity = 0;
  private baseCamPos = new THREE.Vector3(0, 4.92, 4.22);

  // Zero-allocation scalar accumulators for active-frame FPS and WASM step duration
  private perfFrameCount = 0;
  private perfDtSumMs = 0;
  private perfWasmSumMs = 0;
  private perfWasmMaxMs = 0;

  private dummy = new THREE.Object3D();
  private denomCounts = new Int32Array(DENOM_COUNT);
  private lastRackStack = -1;
  private lastStagingDenoms: number[] = [];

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
    this.renderer.toneMappingExposure = 1.12;
    container.appendChild(this.renderer.domElement);

    const initialTableSkin = getTableSkin(this.activeTableSkinId);
    const initialChipSkin = getChipSkin(this.activeChipSkinId);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(initialTableSkin.roomBgHex);
    this.envTexture = createPokerRoomEnvironment(this.renderer, initialTableSkin.keyLightHex);
    this.scene.environment = this.envTexture;
    this.scene.environmentIntensity = 0.92;

    const aspect = (container.clientWidth || 390) / (container.clientHeight || 844);
    this.camera = new THREE.PerspectiveCamera(44, aspect, 0.1, 30);
    this.camera.position.copy(this.baseCamPos);
    this.camera.lookAt(0, 0, 0.42);

    // Poker Room Lighting Rig: Overhead Table Lamp + Subtle Warm Rim + Hemisphere Bounce
    this.hemiLight = new THREE.HemisphereLight('#f8f6f0', initialTableSkin.hemiGroundHex, 0.95);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(initialTableSkin.keyLightHex, 1.85);
    this.keyLight.position.set(1.2, 6.6, 2.2);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 1.5;
    this.keyLight.shadow.camera.far = 14;
    this.keyLight.shadow.camera.left = -3.1;
    this.keyLight.shadow.camera.right = 3.1;
    this.keyLight.shadow.camera.top = 3.6;
    this.keyLight.shadow.camera.bottom = -3.6;
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.shadow.normalBias = 0.015;
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight('#d8efe4', 0.55);
    this.rimLight.position.set(-2.6, 3.2, -3.4);
    this.scene.add(this.rimLight);

    // Multi-Layer Casino Poker Table
    this.tableTextures = createTableSkinTextures(initialTableSkin);

    // Layer 1: Playing Felt Surface (wool / suited speed cloth + bump)
    const feltGeo = new THREE.CylinderGeometry(2.26, 2.26, 0.08, 64);
    // Align CylinderGeometry top-cap UV so canvas X runs left->right and canvas Y runs top->bottom
    feltGeo.rotateY(Math.PI / 2);
    feltGeo.scale(1.0, 1.0, 1.44);
    this.feltMat = new THREE.MeshStandardMaterial({
      map: this.tableTextures.feltMap,
      bumpMap: this.tableTextures.feltBump,
      bumpScale: 0.008,
      roughness: 0.92,
      metalness: 0.02,
      envMapIntensity: 0.45,
    });
    const feltMesh = new THREE.Mesh(feltGeo, this.feltMat);
    feltMesh.position.y = -0.04;
    feltMesh.receiveShadow = true;
    this.scene.add(feltMesh);

    // Layer 2: Inner Wood Racetrack Ring
    const racetrackGeo = new THREE.RingGeometry(2.18, 2.46, 64);
    racetrackGeo.rotateX(-Math.PI / 2);
    racetrackGeo.scale(1.0, 1.0, 1.44);
    this.racetrackMat = new THREE.MeshStandardMaterial({
      map: this.tableTextures.woodMap,
      roughness: 0.34,
      metalness: 0.08,
      envMapIntensity: 0.85,
    });
    const racetrackMesh = new THREE.Mesh(racetrackGeo, this.racetrackMat);
    racetrackMesh.position.y = 0.004;
    racetrackMesh.receiveShadow = true;
    this.scene.add(racetrackMesh);

    // Layer 3: Recessed Brass Inner Trim Bezel
    const trimGeo = new THREE.TorusGeometry(2.19, 0.014, 12, 72);
    trimGeo.rotateX(Math.PI / 2);
    trimGeo.scale(1.0, 1.0, 1.44);
    this.brassTrimMat = new THREE.MeshStandardMaterial({
      color: initialTableSkin.brassTrimHex,
      roughness: 0.24,
      metalness: 0.82,
      envMapIntensity: 1.25,
    });
    const trimMesh = new THREE.Mesh(trimGeo, this.brassTrimMat);
    trimMesh.position.y = 0.009;
    this.scene.add(trimMesh);

    // Layer 4: Outer Padded Stitched Leather Rail
    const railGeo = new THREE.TorusGeometry(2.50, 0.165, 18, 72);
    railGeo.rotateX(Math.PI / 2);
    railGeo.scale(1.0, 0.82, 1.44);
    this.leatherRailMat = new THREE.MeshStandardMaterial({
      map: this.tableTextures.leatherMap,
      bumpMap: this.tableTextures.leatherBump,
      bumpScale: 0.014,
      roughness: 0.56,
      metalness: 0.05,
      envMapIntensity: 0.75,
    });
    const railMesh = new THREE.Mesh(railGeo, this.leatherRailMat);
    railMesh.position.y = 0.065;
    railMesh.castShadow = true;
    railMesh.receiveShadow = true;
    this.scene.add(railMesh);

    // 3D Ceramic Dealer Button Puck ("D")
    this.dealerTexture = createDealerButtonTexture();
    const dealerGeo = new THREE.CylinderGeometry(0.155, 0.162, 0.036, 32);
    dealerGeo.rotateY(Math.PI / 2);
    const dealerSideMat = new THREE.MeshPhysicalMaterial({
      color: '#1A1E22',
      roughness: 0.34,
      metalness: 0.08,
      clearcoat: 0.3,
    });
    const dealerTopMat = new THREE.MeshPhysicalMaterial({
      map: this.dealerTexture,
      roughness: 0.28,
      metalness: 0.05,
      clearcoat: 0.35,
    });
    this.dealerMesh = new THREE.Mesh(dealerGeo, [dealerSideMat, dealerTopMat, dealerTopMat]);
    this.dealerMesh.castShadow = true;
    this.dealerMesh.receiveShadow = true;
    this.dealerMesh.position.copy(this.dealerPos);
    this.scene.add(this.dealerMesh);

    // True Beveled Casino Chip Geometry shared across all 6 denomination InstancedMesh pools
    this.chipGeo = createBeveledChipGeometry(0.205, 0.044, 40);
    this.buildDenomPools(initialChipSkin.id);

    // Subtle Impact / Check Ripple Ring
    const ringGeo = new THREE.RingGeometry(0.18, 0.26, 40);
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

  private buildDenomPools(skinId: ChipSkinId): void {
    // Clean up existing pools on skin change
    for (const pool of this.denomPools) {
      this.scene.remove(pool.mesh);
      pool.sideMat.dispose();
      pool.faceMat.dispose();
      pool.textures.dispose();
    }
    this.denomPools = [];

    const skin = getChipSkin(skinId);
    const matCfg = skin.material;

    for (let d = 0; d < DENOM_COUNT; d++) {
      const denom = skin.denoms[d];
      const textures = createChipSkinDenomTextures(skin, denom);

      const sideMat = new THREE.MeshPhysicalMaterial({
        map: textures.sideMap,
        bumpMap: textures.sideBump,
        bumpScale: matCfg.bumpScale,
        roughness: matCfg.roughness,
        metalness: matCfg.metalness,
        clearcoat: matCfg.clearcoat,
        clearcoatRoughness: matCfg.clearcoatRoughness,
        envMapIntensity: 1.05,
      });

      const faceMat = new THREE.MeshPhysicalMaterial({
        map: textures.topMap,
        bumpMap: textures.topBump,
        bumpScale: matCfg.bumpScale * 0.85,
        roughness: matCfg.roughness,
        metalness: matCfg.metalness,
        clearcoat: matCfg.clearcoat,
        clearcoatRoughness: matCfg.clearcoatRoughness,
        envMapIntensity: 1.05,
      });

      const mesh = new THREE.InstancedMesh(this.chipGeo, [sideMat, faceMat], MAX_INSTANCES);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.count = 0;
      this.scene.add(mesh);

      this.denomPools.push({ mesh, sideMat, faceMat, textures });
    }
  }

  public async init(): Promise<boolean> {
    const ok = await this.physics.init();
    const skin = getChipSkin(this.activeChipSkinId);
    this.physics.setParams(
      skin.physics.gravity,
      skin.physics.feltFriction,
      skin.physics.bounce
    );
    this.renderSingleFrame();
    return ok;
  }

  public setChipSkin(skinId: ChipSkinId): void {
    if (skinId === this.activeChipSkinId) return;
    this.activeChipSkinId = skinId;
    const skin = getChipSkin(skinId);
    this.buildDenomPools(skinId);
    if (this.physics.isReady()) {
      this.physics.setParams(
        skin.physics.gravity,
        skin.physics.feltFriction,
        skin.physics.bounce
      );
      this.syncInstancesFromWasm();
    }
    this.renderSingleFrame();
  }

  public setTableSkin(skinId: TableSkinId): void {
    if (skinId === this.activeTableSkinId) return;
    this.activeTableSkinId = skinId;
    const skin = getTableSkin(skinId);

    const prevTextures = this.tableTextures;
    this.tableTextures = createTableSkinTextures(skin);

    this.feltMat.map = this.tableTextures.feltMap;
    this.feltMat.bumpMap = this.tableTextures.feltBump;
    this.feltMat.needsUpdate = true;

    this.racetrackMat.map = this.tableTextures.woodMap;
    this.racetrackMat.needsUpdate = true;

    this.brassTrimMat.color.set(skin.brassTrimHex);

    this.leatherRailMat.map = this.tableTextures.leatherMap;
    this.leatherRailMat.bumpMap = this.tableTextures.leatherBump;
    this.leatherRailMat.needsUpdate = true;

    this.scene.background = new THREE.Color(skin.roomBgHex);
    this.keyLight.color.set(skin.keyLightHex);
    this.hemiLight.groundColor.set(skin.hemiGroundHex);

    const prevEnv = this.envTexture;
    this.envTexture = createPokerRoomEnvironment(this.renderer, skin.keyLightHex);
    this.scene.environment = this.envTexture;

    prevTextures.dispose();
    prevEnv.dispose();
    this.renderSingleFrame();
  }

  /**
   * Smoothly glides the 3D Ceramic Dealer Button to the current dealer's seat side.
   */
  public setDealerButtonPosition(x: number, z: number, instant = false): void {
    this.dealerTarget.set(x, 0.019, z);
    if (instant) {
      this.dealerPos.copy(this.dealerTarget);
      this.dealerMesh.position.copy(this.dealerPos);
      this.renderSingleFrame();
    } else {
      this.wakeAndRender();
    }
  }

  /**
   * Renders the player's own chips as neat denomination-grouped casino barrels (GROUP_RACK).
   */
  public syncMyChipStacks(availableStack: number): void {
    if (!this.physics.isReady()) return;
    if (availableStack === this.lastRackStack) return;
    this.lastRackStack = availableStack;

    this.physics.clearGroup(GROUP_RACK);
    if (availableStack > 0) {
      const denoms = decomposeToPlayableStack(availableStack, 42);
      // Group chips cleanly into barrels so same denominations stack naturally like a real player
      const buckets: number[][] = [];
      for (const d of denoms) {
        let placed = false;
        for (const b of buckets) {
          if (b[0] === d && b.length < 10) {
            b.push(d);
            placed = true;
            break;
          }
        }
        if (!placed) {
          if (buckets.length < PLAYER_CLUSTER_SLOTS.length) {
            buckets.push([d]);
          } else {
            buckets[buckets.length - 1].push(d);
          }
        }
      }

      // Order slots symmetrically from center outward so small stacks stay centered
      const symmetricOrder = [1, 0, 2, 3, 4];
      buckets.forEach((barrel, bIdx) => {
        const slot =
          PLAYER_CLUSTER_SLOTS[symmetricOrder[bIdx % symmetricOrder.length]];
        barrel.forEach((denomIdx, layer) => {
          const jx = (((layer * 13 + bIdx * 7) % 5) - 2) * 0.004;
          const jz = (((layer * 17 + bIdx * 11) % 5) - 2) * 0.004;
          this.physics.spawnChip(
            slot.x + jx,
            0.022 + layer * 0.044,
            slot.z + jz,
            denomIdx,
            GROUP_RACK
          );
        });
      });
    }

    this.syncInstancesFromWasm();
    this.renderSingleFrame();
  }

  /**
   * Tactile casino chip-shuffle hop on the player's own rack!
   */
  public shuffleMyRack(): void {
    if (!this.physics.isReady()) return;
    this.physics.shuffleGroup(GROUP_RACK);
    this.wakeAndRender();
  }

  /**
   * Updates the live 3D finger-pushed raise stack inside the WASM physics solver.
   * Staging chips remain physically alive and glide via kinematic spring toward `targetZ`,
   * colliding with and pushing pot chips out of the way in real time (zero penetration!).
   */
  public setLiveGlidePreview(amount: number, progress01: number): void {
    if (!this.physics.isReady()) return;
    if (amount <= 0) {
      this.clearStaging();
      return;
    }

    const clampedProgress = Math.min(1, Math.max(0, progress01));
    // Smoothly glides from player side (+1.06) across the middle betting line (+0.52)
    // right into the pot zone (-0.06), pushing pot chips physically deeper into the center pile
    const targetZ = 1.06 - clampedProgress * 1.12;
    this.physics.setStagingTarget(0, targetZ, true);

    const denoms = decomposeToChipDenoms(amount, 18);
    const prev = this.lastStagingDenoms;
    const isExactSame =
      denoms.length === prev.length && denoms.every((d, i) => d === prev[i]);

    if (!isExactSame) {
      const twoBarrels = denoms.length > 9;
      const prevTwoBarrels = prev.length > 9;
      const isPrefixAppend =
        prev.length > 0 &&
        denoms.length > prev.length &&
        twoBarrels === prevTwoBarrels &&
        prev.every((d, i) => d === denoms[i]);

      const computeOffset = (idx: number): { offX: number; layerY: number; offZ: number } => {
        const col = Math.floor(idx / 9);
        const row = idx % 9;
        const baseOffX = twoBarrels ? (col === 0 ? -0.22 : 0.22) : 0;
        const jx = ((idx % 3) - 1) * 0.005;
        const jz = (((idx * 7) % 3) - 1) * 0.004;
        return {
          offX: baseOffX + jx,
          layerY: 0.022 + row * 0.044,
          offZ: jz,
        };
      };

      if (isPrefixAppend) {
        // Append only newly added chips from slightly above so they land with real WASM clacks
        for (let idx = prev.length; idx < denoms.length; idx++) {
          const { offX, layerY, offZ } = computeOffset(idx);
          this.physics.spawnStagingChip(offX, layerY, offZ, denoms[idx], true);
        }
      } else {
        this.physics.clearGroup(GROUP_STAGING);
        this.physics.setStagingTarget(0, targetZ, true);
        denoms.forEach((denomIdx, idx) => {
          const { offX, layerY, offZ } = computeOffset(idx);
          this.physics.spawnStagingChip(offX, layerY, offZ, denomIdx, false);
        });
      }
      this.lastStagingDenoms = denoms;
    }

    this.syncInstancesFromWasm();
    this.wakeAndRender();
  }

  public clearStaging(): void {
    this.physics.setStagingTarget(0, 1.1, false);
    this.physics.clearGroup(GROUP_STAGING);
    this.lastStagingDenoms = [];
    this.syncInstancesFromWasm();
    this.wakeAndRender();
  }

  public setAllInChargeTension(charging: boolean): void {
    if (charging) {
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.026);
      this.baseCamPos.set(0, 4.66, 3.96);
      this.wakeAndRender();
    } else {
      this.baseCamPos.set(0, 4.92, 4.22);
      this.wakeAndRender();
    }
  }

  public commitGlideToPot(amount: number, isAllIn = false): void {
    if (!this.physics.isReady()) return;
    this.baseCamPos.set(0, 4.92, 4.22);
    this.physics.setStagingTarget(0, 1.1, false);
    this.physics.setPotBasin(POT_CENTER_X, POT_CENTER_Z, POT_BASIN_RX, POT_BASIN_RZ, true);

    if (isAllIn) {
      this.hitstopRemainingMs = 110;
      this.shakeIntensity = 0.11;
      this.triggerRipple('#c83e37', POT_CENTER_X, POT_CENTER_Z);
      this.physics.glideGroupTo(GROUP_RACK, GROUP_POT, POT_CENTER_X, POT_CENTER_Z, 3.6, true);
      this.physics.glideGroupTo(GROUP_STAGING, GROUP_POT, POT_CENTER_X, POT_CENTER_Z, 3.6, true);
      this.lastRackStack = 0;
      this.lastStagingDenoms = [];
    } else {
      // If the player was already pushing live physical staging chips, release them seamlessly!
      if (this.lastStagingDenoms.length > 0) {
        this.physics.glideGroupTo(GROUP_STAGING, GROUP_POT, POT_CENTER_X, POT_CENTER_Z, 2.5, false);
        this.lastStagingDenoms = [];
      } else {
        this.physics.clearGroup(GROUP_STAGING);
        const denoms = decomposeToChipDenoms(amount, 12);
        const twoCols = denoms.length > 6;
        denoms.forEach((d, idx) => {
          const col = Math.floor(idx / 6);
          const row = idx % 6;
          this.physics.spawnChip(
            twoCols ? (col - 0.5) * 0.44 : 0,
            0.022 + row * 0.044,
            1.1,
            d,
            GROUP_STAGING
          );
        });
        this.physics.glideGroupTo(GROUP_STAGING, GROUP_POT, POT_CENTER_X, POT_CENTER_Z, 2.9, false);
      }
      this.shakeIntensity = 0.018;
      this.triggerRipple('#d9ae43', POT_CENTER_X, POT_CENTER_Z);
    }
    this.wakeAndRender();
  }

  public tossOpponentChipsToPot(
    amount: number,
    fromX: number,
    fromZ: number,
    isAllIn = false
  ): void {
    if (!this.physics.isReady()) return;
    this.physics.setPotBasin(POT_CENTER_X, POT_CENTER_Z, POT_BASIN_RX, POT_BASIN_RZ, true);
    const denoms = decomposeToChipDenoms(amount, isAllIn ? 18 : 8);
    denoms.forEach((d, idx) => {
      const dx = POT_CENTER_X - fromX + (Math.random() - 0.5) * (isAllIn ? 0.42 : 0.28);
      const dz = POT_CENTER_Z - fromZ + (Math.random() - 0.5) * (isAllIn ? 0.34 : 0.24);
      this.physics.launchChip(
        fromX,
        0.18 + idx * 0.03,
        fromZ,
        dx * (isAllIn ? 2.0 : 1.55),
        isAllIn ? 1.85 + (idx % 4) * 0.28 : 0.92,
        dz * (isAllIn ? 2.0 : 1.55),
        d,
        GROUP_POT
      );
    });
    if (isAllIn) {
      this.hitstopRemainingMs = 85;
      this.shakeIntensity = 0.09;
      this.triggerRipple('#c83e37', POT_CENTER_X, POT_CENTER_Z);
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
    // Disable pot corral while sweeping the won pot all the way to the winner's seat
    this.physics.setPotBasin(POT_CENTER_X, POT_CENTER_Z, POT_BASIN_RX, POT_BASIN_RZ, false);
    this.physics.glideGroupTo(GROUP_POT, GROUP_POT, targetX, targetZ, 3.6, false);
    this.triggerRipple('#34c77b', targetX, targetZ);
    this.wakeAndRender();
    this.sweepTimerId = window.setTimeout(() => {
      this.sweepTimerId = null;
      this.physics.clearGroup(GROUP_POT);
      this.physics.setPotBasin(POT_CENTER_X, POT_CENTER_Z, POT_BASIN_RX, POT_BASIN_RZ, true);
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
    this.physics.setPotBasin(POT_CENTER_X, POT_CENTER_Z, POT_BASIN_RX, POT_BASIN_RZ, true);
    this.lastRackStack = -1;
    this.lastStagingDenoms = [];
    this.callbacks.onPhysicsAudio?.(null, 0, 0);
    if (potAmount > 0) {
      const denoms = decomposeToChipDenoms(potAmount, 16);
      denoms.forEach((d, i) => {
        const col = Math.floor(i / 8);
        const row = i % 8;
        this.physics.spawnChip(
          POT_CENTER_X + (col - (denoms.length > 8 ? 0.5 : 0)) * 0.44,
          0.022 + row * 0.044,
          POT_CENTER_Z - 0.06 + (col % 2) * 0.12,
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
    this.callbacks.onPhysicsAudio?.(null, 0, 0);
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

      const evCount = this.physics.getAudioEventCount();
      const slideEnergy = this.physics.getFeltSlideEnergy();
      this.callbacks.onPhysicsAudio?.(
        this.physics.getAudioEventsBuffer(),
        evCount,
        slideEnergy
      );
      this.physics.clearAudioEvents();

      this.syncInstancesFromWasm();
    }

    // Smoothly glide 3D Dealer Button puck toward target seat
    if (this.dealerPos.distanceToSquared(this.dealerTarget) > 0.0001) {
      const alpha = Math.min(1, rawDtMs * 0.014);
      this.dealerPos.lerp(this.dealerTarget, alpha);
      this.dealerMesh.position.copy(this.dealerPos);
      this.dealerMesh.rotation.y += rawDtMs * 0.004;
      stillAnimating = true;
    } else if (this.dealerPos.distanceToSquared(this.dealerTarget) > 0) {
      this.dealerPos.copy(this.dealerTarget);
      this.dealerMesh.position.copy(this.dealerPos);
    }

    if (this.shockwaveProgress < 1) {
      this.shockwaveProgress = Math.min(1, this.shockwaveProgress + rawDtMs / 480);
      const scale = 1 + this.shockwaveProgress * 9.5;
      this.shockwaveMesh.scale.set(scale, scale, 1);
      this.shockwaveMat.opacity = (1 - this.shockwaveProgress) * 0.72;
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
      this.callbacks.onPhysicsAudio?.(null, 0, 0);
      this.flushPerfSample();
      this.rafId = null;
    }
  };

  private syncInstancesFromWasm(): void {
    const buf = this.physics.getStateBuffer();
    if (!buf) return;
    const count = Math.min(MAX_INSTANCES, this.physics.getChipCount());
    const stride = this.physics.getStride();

    this.denomCounts.fill(0);

    for (let i = 0; i < count; i++) {
      const base = i * stride;
      const denomIdx = Math.min(
        DENOM_COUNT - 1,
        Math.max(0, Math.round(buf[base + 12]))
      );
      const slot = this.denomCounts[denomIdx];
      if (slot >= MAX_INSTANCES) continue;

      this.dummy.position.set(buf[base], buf[base + 1], buf[base + 2]);
      // Euler 'XZY': apply yaw spin (ry) on flat disc first, then world-space rim-leaning tilt (rx, rz)!
      this.dummy.rotation.set(buf[base + 6], buf[base + 7], buf[base + 8], 'XZY');
      this.dummy.updateMatrix();

      this.denomPools[denomIdx].mesh.setMatrixAt(slot, this.dummy.matrix);
      this.denomCounts[denomIdx] = slot + 1;
    }

    for (let d = 0; d < DENOM_COUNT; d++) {
      const pool = this.denomPools[d];
      pool.mesh.count = this.denomCounts[d];
      pool.mesh.instanceMatrix.needsUpdate = true;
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
    for (const pool of this.denomPools) {
      pool.sideMat.dispose();
      pool.faceMat.dispose();
      pool.textures.dispose();
    }
    this.chipGeo.dispose();
    this.tableTextures.dispose();
    this.dealerTexture.dispose();
    this.envTexture.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
