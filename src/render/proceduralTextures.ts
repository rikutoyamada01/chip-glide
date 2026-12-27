import * as THREE from 'three';
import type { ChipDenomPalette, ChipSkinSpec } from './chipSkins';
import type { TableSkinSpec } from './tableSkins';

export { CHIP_SKINS, decomposeToChipDenoms } from './chipSkins';

export interface ChipTextureBundle {
  topMap: THREE.CanvasTexture;
  topBump: THREE.CanvasTexture;
  sideMap: THREE.CanvasTexture;
  sideBump: THREE.CanvasTexture;
  dispose: () => void;
}

export interface TableTextureBundle {
  feltMap: THREE.CanvasTexture;
  feltBump: THREE.CanvasTexture;
  woodMap: THREE.CanvasTexture;
  leatherMap: THREE.CanvasTexture;
  leatherBump: THREE.CanvasTexture;
  dispose: () => void;
}

/**
 * Generates a zero-asset Poker Room Studio PMREM Environment Map so PBR
 * bevel highlights, brass inlays, clearcoat lacquer, and leather rails catch real light.
 */
export function createPokerRoomEnvironment(
  renderer: THREE.WebGLRenderer,
  lampHex = '#fff4de'
): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color('#09100d');

  // Overhead warm casino poker-table dome lightbox
  const domeGeo = new THREE.PlaneGeometry(7.5, 4.5);
  const domeMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(lampHex).multiplyScalar(2.6),
    side: THREE.DoubleSide,
  });
  const dome = new THREE.Mesh(domeGeo, domeMat);
  dome.position.set(0, 5.2, 0.6);
  dome.rotation.x = Math.PI / 2;
  envScene.add(dome);

  // Subtle side rim softboxes to make beveled chip edges sparkle from oblique angles
  const rimMatWarm = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#ffdfa8').multiplyScalar(1.35),
    side: THREE.DoubleSide,
  });
  const rimLeft = new THREE.Mesh(new THREE.PlaneGeometry(4.5, 1.8), rimMatWarm);
  rimLeft.position.set(-5.8, 2.4, 2.0);
  rimLeft.lookAt(0, 0, 0);
  envScene.add(rimLeft);

  const rimMatCool = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#b6d6cc').multiplyScalar(1.05),
    side: THREE.DoubleSide,
  });
  const rimRight = new THREE.Mesh(new THREE.PlaneGeometry(4.5, 1.8), rimMatCool);
  rimRight.position.set(5.8, 2.2, -1.6);
  rimRight.lookAt(0, 0, 0);
  envScene.add(rimRight);

  // Low emerald bounce from felt floor
  const floorBounce = new THREE.Mesh(
    new THREE.PlaneGeometry(10, 10),
    new THREE.MeshBasicMaterial({ color: '#143828', side: THREE.DoubleSide })
  );
  floorBounce.position.set(0, -3.5, 0);
  floorBounce.rotation.x = -Math.PI / 2;
  envScene.add(floorBounce);

  const renderTarget = pmrem.fromScene(envScene, 0.035);
  pmrem.dispose();
  domeGeo.dispose();
  domeMat.dispose();
  rimMatWarm.dispose();
  rimMatCool.dispose();
  return renderTarget.texture;
}

/**
 * Builds a true casino-proportioned beveled clay chip BufferGeometry (39mm x 3.3mm ratio)
 * with 2 clean material groups:
 *   Group 0: Cylindrical beveled side wall (cylindrical UVs -> crisp non-stretched edge spots!)
 *   Group 1: Top & Bottom recessed faces (planar circular UVs -> crisp inlay & numeral!)
 */
export function createBeveledChipGeometry(
  radius = 0.205,
  height = 0.044,
  radialSegments = 40
): THREE.BufferGeometry {
  const halfH = height * 0.5;
  const bevel = 0.0065;
  const recessOuter = radius * 0.66;
  const recessInner = radius * 0.62;
  const recessDepth = 0.0024;

  // Profile points (radius r, height y) from bottom center -> bottom face -> side bevel -> top face -> top center
  // We split vertices cleanly into Side group (0) and Face group (1) with tailored UVs.
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const pushSideRing = (r: number, y: number, ny: number, nr: number, vCoord: number) => {
    const start = positions.length / 3;
    const nLen = Math.hypot(nr, ny) || 1;
    const nnr = nr / nLen;
    const nny = ny / nLen;
    for (let s = 0; s <= radialSegments; s++) {
      const u = s / radialSegments;
      const theta = u * Math.PI * 2;
      const cos = Math.cos(theta);
      const sin = Math.sin(theta);
      positions.push(r * cos, y, r * sin);
      normals.push(nnr * cos, nny, nnr * sin);
      uvs.push(u, vCoord);
    }
    return start;
  };

  // --- GROUP 0: Cylindrical Side Wall + Upper/Lower Chamfer Bevels ---
  const sideRings = [
    pushSideRing(radius - bevel, -halfH, -0.7, 0.7, 0.0),
    pushSideRing(radius, -halfH + bevel, -0.15, 0.99, 0.16),
    pushSideRing(radius, halfH - bevel, 0.15, 0.99, 0.84),
    pushSideRing(radius - bevel, halfH, 0.7, 0.7, 1.0),
  ];

  const sideIndexStart = indices.length;
  for (let r = 0; r < sideRings.length - 1; r++) {
    const a0 = sideRings[r];
    const b0 = sideRings[r + 1];
    for (let s = 0; s < radialSegments; s++) {
      const i0 = a0 + s;
      const i1 = a0 + s + 1;
      const i2 = b0 + s;
      const i3 = b0 + s + 1;
      indices.push(i0, i2, i1);
      indices.push(i1, i2, i3);
    }
  }
  const sideIndexCount = indices.length - sideIndexStart;

  // --- GROUP 1: Recessed Top Face + Bottom Face (planar circular UVs aligned to side theta!) ---
  const faceIndexStart = indices.length;

  const buildDiscFace = (isTop: boolean) => {
    const sign = isTop ? 1 : -1;
    const yOuter = sign * halfH;
    const yRecess = sign * (halfH - recessDepth);
    // Concentric rings: center -> inlay inner -> recess bevel -> rim outer
    const ringSpecs = [
      { r: 0, y: yRecess, nr: 0, ny: sign },
      { r: recessInner, y: yRecess, nr: 0, ny: sign },
      { r: recessOuter, y: yOuter, nr: -0.35, ny: sign * 0.94 },
      { r: radius - bevel, y: yOuter, nr: 0, ny: sign },
    ];

    const ringStarts: number[] = [];
    for (const spec of ringSpecs) {
      const start = positions.length / 3;
      for (let s = 0; s <= radialSegments; s++) {
        const theta = (s / radialSegments) * Math.PI * 2;
        const cos = Math.cos(theta);
        const sin = Math.sin(theta);
        positions.push(spec.r * cos, spec.y, spec.r * sin);
        normals.push(spec.nr * cos, spec.ny, spec.nr * sin);
        // Align planar polar UV with cylindrical theta so top edge spots connect seamlessly to side spots!
        const rNorm = spec.r / radius;
        const u = 0.5 + 0.5 * rNorm * cos;
        const v = 0.5 - 0.5 * rNorm * sin;
        uvs.push(u, v);
      }
      ringStarts.push(start);
    }

    for (let r = 0; r < ringStarts.length - 1; r++) {
      const inner = ringStarts[r];
      const outer = ringStarts[r + 1];
      for (let s = 0; s < radialSegments; s++) {
        const a = inner + s;
        const b = inner + s + 1;
        const c = outer + s;
        const d = outer + s + 1;
        if (isTop) {
          indices.push(a, b, c);
          indices.push(b, d, c);
        } else {
          indices.push(a, c, b);
          indices.push(b, c, d);
        }
      }
    }
  };

  buildDiscFace(true);
  buildDiscFace(false);
  const faceIndexCount = indices.length - faceIndexStart;

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.addGroup(sideIndexStart, sideIndexCount, 0);
  geo.addGroup(faceIndexStart, faceIndexCount, 1);
  return geo;
}

/**
 * Creates crisp per-denomination Top + Side PBR Albedo & Bump maps for a given ChipSkin.
 */
export function createChipSkinDenomTextures(
  skin: ChipSkinSpec,
  denom: ChipDenomPalette
): ChipTextureBundle {
  // 1. TOP FACE ALBEDO (512x512)
  const topCanvas = document.createElement('canvas');
  topCanvas.width = 512;
  topCanvas.height = 512;
  const ctx = topCanvas.getContext('2d')!;
  const cx = 256;
  const cy = 256;

  // Base body with subtle radial lighting falloff
  const bodyGrad = ctx.createRadialGradient(cx, cy, 80, cx, cy, 256);
  bodyGrad.addColorStop(0, denom.baseHex);
  bodyGrad.addColorStop(1, denom.baseHex);
  ctx.fillStyle = bodyGrad;
  ctx.fillRect(0, 0, 512, 512);

  // Subtle clay / ceramic surface micro-grain
  const grainAlpha =
    skin.id === 'classic-clay' ? 0.055 : skin.id === 'kyoto-urushi' ? 0.018 : 0.03;
  for (let i = 0; i < 3600; i++) {
    const x = (i * 89 + (i >> 2)) % 512;
    const y = (i * 193 + ((i * 7) % 19)) % 512;
    ctx.fillStyle = i % 2 === 0 ? `rgba(255,255,255,${grainAlpha})` : `rgba(0,0,0,${grainAlpha})`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Edge Spots on Top Rim (aligned to theta=0..2PI matching cylindrical side UV!)
  for (let s = 0; s < denom.spots; s++) {
    const theta = (s / denom.spots) * Math.PI * 2;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(theta);

    if (skin.spotStyle === 'paulson') {
      // Classic 3-stripe Paulson edge spot (wide spot + thin inner accent)
      ctx.fillStyle = denom.spotHex;
      ctx.fillRect(184, -22, 74, 44);
      ctx.fillStyle = denom.accentHex;
      ctx.fillRect(194, -7, 64, 14);
    } else if (skin.spotStyle === 'ceramic-aligned') {
      // Crisp tournament trapezoidal bar + chevron tick
      ctx.fillStyle = denom.spotHex;
      ctx.fillRect(188, -26, 70, 52);
      ctx.fillStyle = denom.accentHex;
      ctx.fillRect(182, -10, 26, 20);
    } else if (skin.spotStyle === 'brass-inset') {
      // Metallic chamfered bar with hairline dark outline
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fillRect(184, -21, 74, 42);
      ctx.fillStyle = denom.spotHex;
      ctx.fillRect(188, -17, 70, 34);
      ctx.fillStyle = denom.accentHex;
      ctx.fillRect(196, -4, 62, 8);
    } else {
      // Kyoto Urushi gold leaf maki-e twin arcs + crimson/ivory dot
      ctx.fillStyle = denom.spotHex;
      ctx.fillRect(196, -18, 62, 8);
      ctx.fillRect(196, 10, 62, 8);
      ctx.fillStyle = denom.accentHex;
      ctx.beginPath();
      ctx.arc(216, 0, 6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // Molded outer ring & subtle recessed rim shadow
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.32)';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.arc(cx, cy, 174, 0, Math.PI * 2);
  ctx.stroke();

  if (skin.id === 'kyoto-urushi') {
    // Delicate maki-e gold speckle dust ring around the lacquer shoulder
    ctx.fillStyle = 'rgba(232, 189, 92, 0.55)';
    for (let k = 0; k < 140; k++) {
      const a = (k / 140) * Math.PI * 2 + (k % 5) * 0.02;
      const rr = 166 + ((k * 13) % 18);
      ctx.fillRect(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, 2.2, 2.2);
    }
  }

  // Center Recessed Inlay Medallion
  ctx.fillStyle = denom.inlayBgHex;
  ctx.beginPath();
  ctx.arc(cx, cy, 152, 0, Math.PI * 2);
  ctx.fill();

  // Inner decorative ring
  ctx.strokeStyle = denom.inlayRingHex;
  ctx.lineWidth = skin.id === 'tournament-ceramic' ? 8 : 5;
  ctx.beginPath();
  ctx.arc(cx, cy, 138, 0, Math.PI * 2);
  ctx.stroke();

  if (skin.id === 'classic-clay' || skin.id === 'obsidian-brass') {
    ctx.save();
    ctx.strokeStyle = denom.inlayRingHex;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 3;
    ctx.setLineDash([7, 7]);
    ctx.beginPath();
    ctx.arc(cx, cy, 124, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  } else if (skin.id === 'kyoto-urushi') {
    // Thin double gold hairline (Wajima lacquer motif)
    ctx.strokeStyle = denom.inlayRingHex;
    ctx.globalAlpha = 0.7;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, 126, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // Crisp Denomination Numeral in Center Inlay
  ctx.fillStyle = denom.inlayInkHex;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const fontSize = denom.label.length >= 3 ? 86 : denom.label.length === 2 ? 104 : 114;
  ctx.font = `700 ${fontSize}px "Outfit", "Zen Kaku Gothic New", sans-serif`;
  ctx.fillText(denom.label, cx, cy + 4);

  // Subtle top & bottom micro-label inside inlay
  ctx.font = '600 16px "Outfit", sans-serif';
  ctx.globalAlpha = 0.65;
  ctx.fillText('CHIP GLIDE', cx, cy - 88);
  ctx.fillText('CLAY', cx, cy + 88);
  ctx.globalAlpha = 1;

  const topMap = new THREE.CanvasTexture(topCanvas);
  topMap.colorSpace = THREE.SRGBColorSpace;
  topMap.anisotropy = 4;

  // 2. TOP FACE BUMP MAP (recessed inlay ring + mold impressions + subtle clay grain)
  const topBumpCanvas = document.createElement('canvas');
  topBumpCanvas.width = 256;
  topBumpCanvas.height = 256;
  const tb = topBumpCanvas.getContext('2d')!;
  tb.fillStyle = '#c8c8c8';
  tb.fillRect(0, 0, 256, 256);

  // Recessed center depression
  tb.fillStyle = '#888888';
  tb.beginPath();
  tb.arc(128, 128, 82, 0, Math.PI * 2);
  tb.fill();

  // Raised molded rim notches (Paulson hat-and-cane style micro-indentations)
  if (skin.id === 'classic-clay' || skin.id === 'obsidian-brass') {
    tb.strokeStyle = '#606060';
    tb.lineWidth = 4;
    tb.setLineDash([6, 8]);
    tb.beginPath();
    tb.arc(128, 128, 102, 0, Math.PI * 2);
    tb.stroke();
  }
  const topBump = new THREE.CanvasTexture(topBumpCanvas);

  // 3. SIDE EDGE ALBEDO STRIP (512x64 — crisp non-stretched horizontal edge spots!)
  const sideCanvas = document.createElement('canvas');
  sideCanvas.width = 512;
  sideCanvas.height = 64;
  const sc = sideCanvas.getContext('2d')!;
  sc.fillStyle = denom.baseHex;
  sc.fillRect(0, 0, 512, 64);

  for (let s = 0; s < denom.spots; s++) {
    const uCenter = (s / denom.spots) * 512;
    const drawWrappedRect = (x: number, y: number, w: number, h: number, color: string) => {
      sc.fillStyle = color;
      for (const offset of [-512, 0, 512]) {
        sc.fillRect(x + offset, y, w, h);
      }
    };

    if (skin.spotStyle === 'paulson') {
      drawWrappedRect(uCenter - 20, 0, 40, 64, denom.spotHex);
      drawWrappedRect(uCenter - 6, 0, 12, 64, denom.accentHex);
    } else if (skin.spotStyle === 'ceramic-aligned') {
      drawWrappedRect(uCenter - 22, 0, 44, 64, denom.spotHex);
      drawWrappedRect(uCenter - 12, 22, 24, 20, denom.accentHex);
    } else if (skin.spotStyle === 'brass-inset') {
      drawWrappedRect(uCenter - 19, 0, 38, 64, 'rgba(0,0,0,0.45)');
      drawWrappedRect(uCenter - 16, 0, 32, 64, denom.spotHex);
      drawWrappedRect(uCenter - 4, 16, 8, 32, denom.accentHex);
    } else {
      drawWrappedRect(uCenter - 15, 0, 8, 64, denom.spotHex);
      drawWrappedRect(uCenter + 7, 0, 8, 64, denom.spotHex);
      drawWrappedRect(uCenter - 3, 24, 6, 16, denom.accentHex);
    }
  }

  // Subtle top/bottom chamfer shading on the side strip so stacked barrels visibly separate!
  const edgeShade = sc.createLinearGradient(0, 0, 0, 64);
  edgeShade.addColorStop(0, 'rgba(0, 0, 0, 0.34)');
  edgeShade.addColorStop(0.16, 'rgba(255, 255, 255, 0.10)');
  edgeShade.addColorStop(0.5, 'rgba(0, 0, 0, 0)');
  edgeShade.addColorStop(0.84, 'rgba(255, 255, 255, 0.08)');
  edgeShade.addColorStop(1, 'rgba(0, 0, 0, 0.38)');
  sc.fillStyle = edgeShade;
  sc.fillRect(0, 0, 512, 64);

  const sideMap = new THREE.CanvasTexture(sideCanvas);
  sideMap.colorSpace = THREE.SRGBColorSpace;
  sideMap.wrapS = THREE.RepeatWrapping;
  sideMap.anisotropy = 4;

  // 4. SIDE EDGE BUMP MAP (tactile clay/metal rim ridges)
  const sideBumpCanvas = document.createElement('canvas');
  sideBumpCanvas.width = 512;
  sideBumpCanvas.height = 32;
  const sb = sideBumpCanvas.getContext('2d')!;
  sb.fillStyle = '#a0a0a0';
  sb.fillRect(0, 0, 512, 32);

  if (skin.material.edgeGrooves > 0) {
    const step = 512 / skin.material.edgeGrooves;
    sb.fillStyle = '#555555';
    for (let x = 0; x < 512; x += step) {
      sb.fillRect(x, 4, Math.max(1, step * 0.35), 24);
    }
  }
  const sideBump = new THREE.CanvasTexture(sideBumpCanvas);
  sideBump.wrapS = THREE.RepeatWrapping;

  return {
    topMap,
    topBump,
    sideMap,
    sideBump,
    dispose: () => {
      topMap.dispose();
      topBump.dispose();
      sideMap.dispose();
      sideBump.dispose();
    },
  };
}

/**
 * Generates high-resolution 1024x1024 Multi-Layer Poker Table Textures
 * (Wool or Suited Speed Cloth Felt + Bump, Walnut/Ash Wood Racetrack, Stitched Leather Rail).
 */
export function createTableSkinTextures(skin: TableSkinSpec): TableTextureBundle {
  // 1. FELT ALBEDO (1024x1024)
  const feltCanvas = document.createElement('canvas');
  feltCanvas.width = 1024;
  feltCanvas.height = 1024;
  const ctx = feltCanvas.getContext('2d')!;

  const grad = ctx.createRadialGradient(512, 460, 60, 512, 512, 540);
  grad.addColorStop(0, skin.feltCenterHex);
  grad.addColorStop(0.62, skin.feltMidHex);
  grad.addColorStop(1, skin.feltEdgeHex);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 1024);

  // Authentic felt micro-weave noise
  for (let i = 0; i < 16000; i++) {
    const x = (i * 113 + (i >> 3)) % 1024;
    const y = (i * 251 + ((i * 5) % 29)) % 1024;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.024)' : 'rgba(0,0,0,0.032)';
    ctx.fillRect(x, y, 2, 1);
  }

  // Optional Suited Speed Cloth micro-jacquard pattern (♠ ♥ ♦ ♣)
  if (skin.weave === 'suited') {
    ctx.save();
    ctx.font = '600 18px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const suits = ['♠', '♦', '♣', '♥'];
    ctx.fillStyle = 'rgba(255, 255, 255, 0.042)';
    for (let row = 0; row < 20; row++) {
      for (let col = 0; col < 20; col++) {
        const px = col * 54 + (row % 2 === 0 ? 14 : 41);
        const py = row * 54 + 20;
        ctx.fillText(suits[(row + col) % 4], px, py);
      }
    }
    ctx.restore();
  }

  // Printed Inner Betting Oval (double hairline — feels genuinely screen-printed onto felt!)
  ctx.strokeStyle = skin.ovalLineHex;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.ellipse(512, 512, 372, 424, 0, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = skin.ovalLineHex;
  ctx.globalAlpha = 0.45;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.ellipse(512, 512, 360, 412, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Printed Commit Betting Line (replaces floating yellow PlaneGeometry!)
  ctx.strokeStyle = skin.betLineHex;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(190, 594);
  ctx.lineTo(834, 594);
  ctx.stroke();

  // Subtle printed table watermark in center pot zone (very low opacity, classy)
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
  ctx.font = '600 34px "Outfit", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('CHIP GLIDE', 512, 472);
  ctx.restore();

  const feltMap = new THREE.CanvasTexture(feltCanvas);
  feltMap.colorSpace = THREE.SRGBColorSpace;
  feltMap.anisotropy = 4;

  // 2. FELT BUMP MAP (512x512 subtle wool/cloth texture)
  const feltBumpCanvas = document.createElement('canvas');
  feltBumpCanvas.width = 512;
  feltBumpCanvas.height = 512;
  const fb = feltBumpCanvas.getContext('2d')!;
  fb.fillStyle = '#808080';
  fb.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 12000; i++) {
    const x = (i * 67) % 512;
    const y = (i * 179 + (i % 11)) % 512;
    fb.fillStyle = i % 2 === 0 ? '#969696' : '#6c6c6c';
    fb.fillRect(x, y, 2, 2);
  }
  const feltBump = new THREE.CanvasTexture(feltBumpCanvas);
  feltBump.wrapS = THREE.RepeatWrapping;
  feltBump.wrapT = THREE.RepeatWrapping;
  feltBump.repeat.set(3, 4);

  // 3. WOOD RACETRACK GRAIN (512x256)
  const woodCanvas = document.createElement('canvas');
  woodCanvas.width = 512;
  woodCanvas.height = 256;
  const wc = woodCanvas.getContext('2d')!;
  wc.fillStyle = skin.racetrackBaseHex;
  wc.fillRect(0, 0, 512, 256);
  wc.strokeStyle = skin.racetrackGrainHex;
  for (let y = 0; y < 256; y += 3) {
    wc.globalAlpha = 0.18 + ((y * 7) % 10) * 0.025;
    wc.lineWidth = 1.5;
    wc.beginPath();
    wc.moveTo(0, y);
    for (let x = 0; x <= 512; x += 32) {
      wc.lineTo(x, y + Math.sin(x * 0.025 + y * 0.12) * 3.5);
    }
    wc.stroke();
  }
  wc.globalAlpha = 1;
  const woodMap = new THREE.CanvasTexture(woodCanvas);
  woodMap.colorSpace = THREE.SRGBColorSpace;
  woodMap.wrapS = THREE.RepeatWrapping;
  woodMap.wrapT = THREE.RepeatWrapping;
  woodMap.repeat.set(6, 1);

  // 4. PADDED LEATHER RAIL ALBEDO + STITCHING + BUMP (256x256)
  const leatherCanvas = document.createElement('canvas');
  leatherCanvas.width = 256;
  leatherCanvas.height = 256;
  const lc = leatherCanvas.getContext('2d')!;
  lc.fillStyle = skin.leatherHex;
  lc.fillRect(0, 0, 256, 256);

  // Leather pebble grain
  for (let i = 0; i < 4500; i++) {
    const x = (i * 53) % 256;
    const y = (i * 131 + (i % 7)) % 256;
    lc.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.08)';
    lc.fillRect(x, y, 2, 2);
  }

  // Subtle leather seam stitch line
  lc.strokeStyle = skin.leatherStitchHex;
  lc.lineWidth = 2;
  lc.setLineDash([6, 5]);
  lc.beginPath();
  lc.moveTo(0, 128);
  lc.lineTo(256, 128);
  lc.stroke();

  const leatherMap = new THREE.CanvasTexture(leatherCanvas);
  leatherMap.colorSpace = THREE.SRGBColorSpace;
  leatherMap.wrapS = THREE.RepeatWrapping;
  leatherMap.wrapT = THREE.RepeatWrapping;
  leatherMap.repeat.set(16, 2);

  const leatherBumpCanvas = document.createElement('canvas');
  leatherBumpCanvas.width = 256;
  leatherBumpCanvas.height = 256;
  const lb = leatherBumpCanvas.getContext('2d')!;
  lb.fillStyle = '#808080';
  lb.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 4500; i++) {
    const x = (i * 53) % 256;
    const y = (i * 131 + (i % 7)) % 256;
    lb.fillStyle = i % 2 === 0 ? '#a4a4a4' : '#5e5e5e';
    lb.fillRect(x, y, 2, 2);
  }
  const leatherBump = new THREE.CanvasTexture(leatherBumpCanvas);
  leatherBump.wrapS = THREE.RepeatWrapping;
  leatherBump.wrapT = THREE.RepeatWrapping;
  leatherBump.repeat.set(16, 2);

  return {
    feltMap,
    feltBump,
    woodMap,
    leatherMap,
    leatherBump,
    dispose: () => {
      feltMap.dispose();
      feltBump.dispose();
      woodMap.dispose();
      leatherMap.dispose();
      leatherBump.dispose();
    },
  };
}

/**
 * Generates a crisp ceramic casino DEALER button puck texture ("D" / "DEALER").
 */
export function createDealerButtonTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#F3EFE4';
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = '#1B2024';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(128, 128, 108, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = '#C99B38';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(128, 128, 96, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#14171A';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '700 104px "Outfit", sans-serif';
  ctx.fillText('D', 128, 120);

  ctx.font = '700 22px "Outfit", sans-serif';
  ctx.fillText('DEALER', 128, 192);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
