import { useEffect, useRef } from 'react';
import { HALF_WORLD, WORLD_SIZE, computeBiomeColor, type WorldData } from '../world/terrain';

interface MinimapProps {
  world: WorldData | null;
  playerX: number;
  playerZ: number;
  headingDeg: number;
  onSelectPoint: (x: number, z: number) => void;
}

const SIZE = 168;

export function Minimap({ world, playerX, playerZ, headingDeg, onSelectPoint }: MinimapProps) {
  const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Bake static island topography + road network once
  useEffect(() => {
    const canvas = baseCanvasRef.current;
    if (!canvas || !world) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const img = ctx.createImageData(SIZE, SIZE);
    for (let py = 0; py < SIZE; py++) {
      const wz = -HALF_WORLD + (py / (SIZE - 1)) * WORLD_SIZE;
      for (let px = 0; px < SIZE; px++) {
        const wx = -HALF_WORLD + (px / (SIZE - 1)) * WORLD_SIZE;
        const h = world.heightAt(wx, wz);
        const idx = (py * SIZE + px) * 4;

        if (h <= 0.1) {
          // Ocean / lake / river shading by depth
          const depthT = Math.min(1, Math.max(0, -h / 18));
          img.data[idx] = Math.round(28 - depthT * 14);
          img.data[idx + 1] = Math.round(108 - depthT * 52);
          img.data[idx + 2] = Math.round(138 - depthT * 42);
          img.data[idx + 3] = 255;
        } else {
          const slope = world.slopeAt(wx, wz);
          const [r, g, b] = computeBiomeColor(wx, wz, h, slope, null);
          const hillShade = 0.85 + Math.min(0.32, h / 190);
          img.data[idx] = Math.min(255, Math.round(r * 255 * hillShade));
          img.data[idx + 1] = Math.min(255, Math.round(g * 255 * hillShade));
          img.data[idx + 2] = Math.min(255, Math.round(b * 255 * hillShade));
          img.data[idx + 3] = 255;
        }
      }
    }
    ctx.putImageData(img, 0, 0);

    // Draw subtle flat urban blocks
    const toPx = (wx: number) => ((wx + HALF_WORLD) / WORLD_SIZE) * SIZE;
    const toPy = (wz: number) => ((wz + HALF_WORLD) / WORLD_SIZE) * SIZE;

    ctx.fillStyle = 'rgba(218, 214, 206, 0.36)';
    for (const blk of world.network.urbanBlocks) {
      const x = toPx(blk.minX);
      const y = toPy(blk.minZ);
      ctx.fillRect(x, y, toPx(blk.maxX) - x, toPy(blk.maxZ) - y);
    }

    // Draw every connected road segment clearly on top
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const seg of world.network.segments) {
      ctx.beginPath();
      seg.points.forEach((pt, idx) => {
        if (idx === 0) ctx.moveTo(toPx(pt.x), toPy(pt.z));
        else ctx.lineTo(toPx(pt.x), toPy(pt.z));
      });
      if (seg.type === 'bridge') {
        ctx.strokeStyle = '#f5e6c4';
        ctx.lineWidth = 3.0;
      } else if (seg.type === 'highway') {
        ctx.strokeStyle = '#e5e7eb';
        ctx.lineWidth = 2.6;
      } else if (seg.type === 'mountain') {
        ctx.strokeStyle = '#d6b27c';
        ctx.lineWidth = 1.9;
      } else {
        ctx.strokeStyle = 'rgba(241, 245, 249, 0.9)';
        ctx.lineWidth = 1.7;
      }
      ctx.stroke();
    }

    // Soft inner vignette
    const grad = ctx.createRadialGradient(SIZE / 2, SIZE / 2, SIZE * 0.38, SIZE / 2, SIZE / 2, SIZE * 0.72);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(8, 12, 20, 0.38)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, SIZE, SIZE);
  }, [world]);

  // Draw live camera marker & viewing cone
  useEffect(() => {
    const canvas = overlayCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, SIZE, SIZE);

    const mx = Math.max(6, Math.min(SIZE - 6, ((playerX + HALF_WORLD) / WORLD_SIZE) * SIZE));
    const my = Math.max(6, Math.min(SIZE - 6, ((playerZ + HALF_WORLD) / WORLD_SIZE) * SIZE));
    const rad = ((headingDeg - 90) * Math.PI) / 180;

    // Direction cone
    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(rad);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 18, -0.45, 0.45);
    ctx.closePath();
    ctx.fillStyle = 'rgba(245, 158, 11, 0.32)';
    ctx.fill();

    // Camera arrow
    ctx.beginPath();
    ctx.moveTo(6.5, 0);
    ctx.lineTo(-4.5, -4.5);
    ctx.lineTo(-2.5, 0);
    ctx.lineTo(-4.5, 4.5);
    ctx.closePath();
    ctx.fillStyle = '#f59e0b';
    ctx.fill();
    ctx.strokeStyle = '#0e1520';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();
  }, [playerX, playerZ, headingDeg]);

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const rx = (e.clientX - rect.left) / rect.width;
    const rz = (e.clientY - rect.top) / rect.height;
    const wx = -HALF_WORLD + rx * WORLD_SIZE;
    const wz = -HALF_WORLD + rz * WORLD_SIZE;
    onSelectPoint(wx, wz);
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-label="Peta mini San Verdia — klik untuk pindah kamera ke lokasi"
      className="relative block h-[112px] w-[112px] sm:h-[164px] sm:w-[164px] rounded-md overflow-hidden border border-white/20 shadow-lg cursor-crosshair transition-opacity hover:opacity-100 focus-visible:outline-amber-400"
      style={{ backgroundColor: '#132736' }}
    >
      <canvas ref={baseCanvasRef} width={SIZE} height={SIZE} className="block w-full h-full" />
      <canvas
        ref={overlayCanvasRef}
        width={SIZE}
        height={SIZE}
        className="pointer-events-none absolute inset-0 w-full h-full"
      />
      <span className="pointer-events-none absolute bottom-1.5 right-2 text-[10px] font-mono-num tracking-wide text-white/80 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]">
        U ↑
      </span>
    </button>
  );
}
