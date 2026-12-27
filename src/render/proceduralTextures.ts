import * as THREE from 'three';

export interface ChipDenomSpec {
  value: number;
  baseHex: string;
  stripeHex: string;
  stripes: number;
}

/**
 * Color-blind friendly clay chip denominations (from DESIGN.md)
 */
export const CHIP_DENOMS: ChipDenomSpec[] = [
  { value: 1, baseHex: '#F2EFE9', stripeHex: '#1D3557', stripes: 3 },
  { value: 5, baseHex: '#C9332B', stripeHex: '#F4EBD0', stripes: 4 },
  { value: 25, baseHex: '#1E7E4E', stripeHex: '#A8E05F', stripes: 4 },
  { value: 100, baseHex: '#1F2328', stripeHex: '#E5B94C', stripes: 6 },
  { value: 500, baseHex: '#6E359B', stripeHex: '#E0B0FF', stripes: 6 },
  { value: 1000, baseHex: '#E0A82E', stripeHex: '#2B1B17', stripes: 8 },
];

export function createFeltTexture(themeId: 'classic-green' | 'vegas-gold'): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createRadialGradient(256, 220, 30, 256, 256, 300);
  if (themeId === 'vegas-gold') {
    grad.addColorStop(0, '#5a1626');
    grad.addColorStop(0.65, '#350c16');
    grad.addColorStop(1, '#1a050b');
  } else {
    grad.addColorStop(0, '#14533b');
    grad.addColorStop(0.65, '#0f3d2b');
    grad.addColorStop(1, '#071d14');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  // Subtle felt weave noise
  ctx.fillStyle = 'rgba(255,255,255,0.025)';
  for (let i = 0; i < 4500; i++) {
    const x = (i * 73) % 512;
    const y = (i * 197 + ((i >> 3) % 13)) % 512;
    ctx.fillRect(x, y, 2, 1);
  }

  // Subtle gold inner table rail oval
  ctx.strokeStyle =
    themeId === 'vegas-gold' ? 'rgba(246, 208, 102, 0.55)' : 'rgba(229, 185, 76, 0.35)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.ellipse(256, 256, 200, 226, 0, 0, Math.PI * 2);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Generates a clay chip top/edge texture (neutral base tinted per instance via InstancedMesh color)
 */
export function createClayChipTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 256, 256);

  // Outer clay edge stripes (6-way alternating)
  ctx.save();
  ctx.translate(128, 128);
  for (let i = 0; i < 6; i++) {
    ctx.rotate(Math.PI / 3);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.fillRect(-14, -128, 28, 36);
    ctx.fillStyle = 'rgba(20, 20, 20, 0.25)';
    ctx.fillRect(-14, -92, 28, 6);
  }
  ctx.restore();

  // Inner recessed clay ring + center inlay
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.28)';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(128, 128, 86, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = 'rgba(250, 247, 238, 0.92)';
  ctx.beginPath();
  ctx.arc(128, 128, 66, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = 'rgba(229, 185, 76, 0.85)';
  ctx.lineWidth = 4;
  ctx.setLineDash([8, 6]);
  ctx.beginPath();
  ctx.arc(128, 128, 56, 0, Math.PI * 2);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Breaks a chip amount into a visually satisfying array of denomination indices (capped for performance).
 */
export function decomposeToChipDenoms(amount: number, maxChips = 28): number[] {
  const result: number[] = [];
  let rem = Math.max(0, Math.floor(amount));
  for (let i = CHIP_DENOMS.length - 1; i >= 0; i--) {
    const val = CHIP_DENOMS[i].value;
    while (rem >= val && result.length < maxChips) {
      result.push(i);
      rem -= val;
    }
  }
  if (amount > 0 && result.length === 0) {
    result.push(0);
  }
  return result;
}
