import {
  ChevronDown,
  ChevronUp,
  Compass,
  Footprints,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  Plane,
  Sun,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  CAMERA_PRESETS,
  type CameraMode,
  type CameraPresetId,
  type HudSnapshot,
  type TimeOfDay,
} from '../scene/buildWorld';
import type { WorldData } from '../world/terrain';
import { Minimap } from './Minimap';

interface WorldHUDProps {
  world: WorldData | null;
  hud: HudSnapshot;
  activePreset: CameraPresetId;
  cameraMode: CameraMode;
  timeOfDay: TimeOfDay;
  isFullscreen: boolean;
  onRequestFullscreenLandscape: () => void;
  onSelectPreset: (id: CameraPresetId) => void;
  onSelectMode: (mode: CameraMode) => void;
  onSelectTime: (tod: TimeOfDay) => void;
  onMinimapClick: (x: number, z: number) => void;
}

const TIME_OPTIONS: Array<{ id: TimeOfDay; label: string }> = [
  { id: 'morning', label: 'Pagi' },
  { id: 'midday', label: 'Siang' },
  { id: 'sunset', label: 'Senja' },
  { id: 'night', label: 'Malam' },
];

const MODE_OPTIONS: Array<{ id: CameraMode; label: string; icon: typeof Compass }> = [
  { id: 'orbit', label: 'Orbit', icon: Compass },
  { id: 'fly', label: 'Terbang', icon: Plane },
  { id: 'walk', label: 'Jalan', icon: Footprints },
];

const COMPASS_LABELS = ['U', 'TL', 'T', 'TG', 'S', 'BD', 'B', 'BL'];

function headingToCompass(deg: number): string {
  const idx = Math.round((((deg % 360) + 360) % 360) / 45) % 8;
  return COMPASS_LABELS[idx];
}

export function WorldHUD({
  world,
  hud,
  activePreset,
  cameraMode,
  timeOfDay,
  isFullscreen,
  onRequestFullscreenLandscape,
  onSelectPreset,
  onSelectMode,
  onSelectTime,
  onMinimapClick,
}: WorldHUDProps) {
  const [dockOpen, setDockOpen] = useState(true);
  const [mapOpen, setMapOpen] = useState(true);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'h' || e.key === 'H') setDockOpen((v) => !v);
      if (e.key === 'm' || e.key === 'M') setMapOpen((v) => !v);
    };
    const onResize = () => {
      if (cameraMode !== 'orbit' && window.innerHeight <= 520) {
        setDockOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    onResize();
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
    };
  }, [cameraMode]);

  // Auto-collapse bottom dock on short landscape mobile screens when entering Walk mode
  // so analog stick & action buttons stay completely unobstructed.
  const handleSelectMode = (mode: CameraMode) => {
    onSelectMode(mode);
    if (mode !== 'orbit' && window.innerHeight <= 520) {
      setDockOpen(false);
    }
  };

  const compass = headingToCompass(hud.headingDeg);

  return (
    <div
      className="pointer-events-none fixed inset-0 z-10 flex flex-col justify-between p-3 sm:p-4"
      style={{
        paddingTop: 'max(0.75rem, env(safe-area-inset-top))',
        paddingLeft: 'max(0.75rem, env(safe-area-inset-left))',
        paddingRight: 'max(0.75rem, env(safe-area-inset-right))',
        paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))',
      }}
    >
      {/* Top Perimeter Row: Unboxed title + live coordinates left, compact minimap right */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1
            className="font-display text-base sm:text-xl font-semibold tracking-tight text-white leading-tight"
            style={{ textShadow: '0 2px 12px rgba(8,14,24,0.9), 0 1px 3px rgba(8,14,24,0.95)' }}
          >
            San Verdia
          </h1>
          <div
            className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] sm:text-xs text-white/95"
            style={{ textShadow: '0 1px 8px rgba(8,14,24,0.95), 0 1px 2px rgba(8,14,24,0.98)' }}
          >
            <span className="font-medium">{hud.zone}</span>
            <span aria-hidden="true" className="text-white/50">
              ·
            </span>
            <span className="font-mono-num">{hud.groundElevation}m mdpl</span>
            <span aria-hidden="true" className="hidden sm:inline text-white/50">
              ·
            </span>
            <span className="hidden sm:inline font-mono-num">
              {hud.roadLengthKm.toFixed(1)} km jalan
            </span>
          </div>

          {/* Crisp Live Coordinates Readout */}
          <div
            data-testid="hud-coords"
            className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono-num text-[11px] sm:text-xs text-amber-200/95"
            style={{ textShadow: '0 1px 7px rgba(8,14,24,0.95), 0 1px 2px rgba(0,0,0,0.95)' }}
          >
            <span>X: {hud.x}</span>
            <span>Y: {hud.y}</span>
            <span>Z: {hud.z}</span>
            <span aria-hidden="true" className="text-white/45">
              |
            </span>
            <span className="text-white/95">
              {compass} {hud.headingDeg}°
            </span>
          </div>
        </div>

        <div className="pointer-events-auto flex flex-col items-end gap-1.5">
          {mapOpen ? (
            <Minimap
              world={world}
              playerX={hud.x}
              playerZ={hud.z}
              headingDeg={hud.headingDeg}
              onSelectPoint={onMinimapClick}
            />
          ) : null}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onRequestFullscreenLandscape}
              aria-label={isFullscreen ? 'Keluar layar penuh' : 'Layar penuh miring'}
              title={isFullscreen ? 'Keluar layar penuh' : 'Layar penuh & miring otomatis'}
              className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-white/90 hover:text-white border border-white/15 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              style={{ backgroundColor: 'rgba(14, 19, 27, 0.84)' }}
            >
              {isFullscreen ? (
                <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">{isFullscreen ? 'Normal' : 'Penuh'}</span>
            </button>

            <button
              type="button"
              onClick={() => setMapOpen((v) => !v)}
              aria-label={mapOpen ? 'Sembunyikan peta mini' : 'Tampilkan peta mini'}
              className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-white/90 hover:text-white border border-white/15 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              style={{ backgroundColor: 'rgba(14, 19, 27, 0.84)' }}
            >
              <MapIcon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{mapOpen ? 'Tutup Peta' : 'Peta'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Bottom Collapsible Control Dock (zero backdrop-filter over WebGL) */}
      <div className="flex flex-col items-center">
        <button
          type="button"
          onClick={() => setDockOpen((v) => !v)}
          aria-expanded={dockOpen}
          aria-label={dockOpen ? 'Sembunyikan kontrol peta' : 'Tampilkan kontrol peta'}
          className="pointer-events-auto inline-flex items-center gap-1.5 rounded-t-md px-3 py-1 text-[11px] font-medium text-white/90 hover:text-white border border-b-0 border-white/15 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          style={{ backgroundColor: 'rgba(14, 19, 27, 0.86)' }}
        >
          {dockOpen ? (
            <>
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sembunyikan</span>
            </>
          ) : (
            <>
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Kontrol</span>
            </>
          )}
        </button>

        {dockOpen ? (
          <nav
            aria-label="Kontrol eksplorasi peta San Verdia"
            className="pointer-events-auto flex flex-col sm:flex-row sm:flex-wrap items-center justify-center gap-x-2.5 gap-y-1.5 rounded-md border border-white/15 px-2 sm:px-3 py-1.5 sm:py-2 shadow-2xl max-w-[min(960px,96vw)]"
            style={{ backgroundColor: 'rgba(14, 19, 27, 0.88)' }}
          >
            {/* Landmark Camera Presets — wraps neatly on narrow portrait phones so nothing clips */}
            <div
              className="flex flex-wrap items-center justify-center gap-1 max-w-[92vw] sm:max-w-full"
              role="group"
              aria-label="Lokasi kamera"
            >
              {CAMERA_PRESETS.map((preset) => {
                const active = cameraMode === 'orbit' && activePreset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => onSelectPreset(preset.id)}
                    className={`px-2 sm:px-2.5 py-1 sm:py-1.5 rounded text-[11px] sm:text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      active
                        ? 'bg-amber-500 text-slate-950'
                        : 'text-white/85 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            <span aria-hidden="true" className="hidden md:block h-5 w-px bg-white/15" />

            {/* Camera Modes & Time of Day row */}
            <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
              <div className="flex items-center gap-1" role="group" aria-label="Mode kamera">
                {MODE_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const active = cameraMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleSelectMode(opt.id)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 sm:py-1.5 rounded text-[11px] sm:text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                        active
                          ? 'bg-white text-slate-950'
                          : 'text-white/80 hover:text-white hover:bg-white/10'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>

              <span aria-hidden="true" className="hidden md:block h-5 w-px bg-white/15" />

              {/* Time of Day */}
              <div className="flex items-center gap-1" role="group" aria-label="Waktu pencahayaan">
                <Sun className="h-3.5 w-3.5 text-amber-400 mr-0.5 shrink-0" aria-hidden="true" />
                {TIME_OPTIONS.map((opt) => {
                  const active = timeOfDay === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onSelectTime(opt.id)}
                      className={`px-2 py-1 sm:py-1.5 rounded text-[11px] sm:text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                        active
                          ? 'bg-white/20 text-white'
                          : 'text-white/70 hover:text-white hover:bg-white/10'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </nav>
        ) : null}

        {dockOpen && cameraMode !== 'orbit' ? (
          <p
            className="hidden sm:block mt-1 text-[11px] text-white/85"
            style={{ textShadow: '0 1px 4px rgba(0,0,0,0.85)' }}
          >
            {cameraMode === 'walk'
              ? 'WASD / Analog bergerak · Geser layar lihat sekitar · Shift Lari · C Jongkok · Space Loncat'
              : 'WASD / Analog bergerak · Geser layar lihat sekitar · Shift cepat · Q/E naik-turun'}
          </p>
        ) : null}
      </div>
    </div>
  );
}
