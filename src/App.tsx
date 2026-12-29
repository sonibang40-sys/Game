import { RotateCw, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { TouchControls } from './components/TouchControls';
import { WorldHUD } from './components/WorldHUD';
import {
  mountSanVerdiaWorld,
  type CameraMode,
  type CameraPresetId,
  type HudSnapshot,
  type TimeOfDay,
  type WorldController,
} from './scene/buildWorld';
import type { WorldData } from './world/terrain';

const INITIAL_HUD: HudSnapshot = {
  zone: 'San Verdia',
  x: -560,
  y: 320,
  z: 620,
  headingDeg: 42,
  groundElevation: 8,
  roadLengthKm: 0,
  crouched: false,
  sprinting: false,
  grounded: true,
};

type OrientationLockable = ScreenOrientation & {
  lock?: (orientation: 'landscape' | 'portrait' | 'any') => Promise<void>;
  unlock?: () => void;
};

async function enterFullscreenLandscape(): Promise<boolean> {
  try {
    const docEl = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void>;
    };
    if (!document.fullscreenElement) {
      if (docEl.requestFullscreen) {
        await docEl.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions);
      } else if (docEl.webkitRequestFullscreen) {
        await docEl.webkitRequestFullscreen();
      }
    }
  } catch {
    // Fullscreen may be blocked outside a direct user gesture or inside restricted iframes
  }

  try {
    const orient = window.screen?.orientation as OrientationLockable | undefined;
    if (orient?.lock) {
      await orient.lock('landscape');
    }
    return true;
  } catch {
    // Orientation lock is unsupported on desktop / iOS Safari or requires fullscreen
    return Boolean(document.fullscreenElement);
  }
}

async function exitFullscreenLandscape(): Promise<void> {
  try {
    const orient = window.screen?.orientation as OrientationLockable | undefined;
    orient?.unlock?.();
  } catch {
    // Ignore unsupported unlock
  }
  try {
    if (document.fullscreenElement && document.exitFullscreen) {
      await document.exitFullscreen();
    }
  } catch {
    // Ignore exit errors
  }
}

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<WorldController | null>(null);
  const autoTriedRef = useRef(false);

  const [world, setWorld] = useState<WorldData | null>(null);
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [activePreset, setActivePreset] = useState<CameraPresetId>('overview');
  const [cameraMode, setCameraMode] = useState<CameraMode>('orbit');
  const [timeOfDay, setTimeOfDay] = useState<TimeOfDay>('midday');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isPortraitMobile, setIsPortraitMobile] = useState(false);
  const [rotateDismissed, setRotateDismissed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;
    document.body.dataset.state = 'playing';

    try {
      const controller = mountSanVerdiaWorld(
        container,
        'midday',
        (snapshot) => {
          setHud(snapshot);
        },
        (data) => {
          setWorld(data);
        },
      );
      controllerRef.current = controller;
      return () => {
        controller.dispose();
        controllerRef.current = null;
      };
    } catch (err) {
      setError(err instanceof Error ? err.message : 'WebGL tidak dapat dimulai di perangkat ini.');
    }
  }, []);

  // Track fullscreen status, mobile portrait detection, and attempt automatic landscape fullscreen
  useEffect(() => {
    const updateViewport = () => {
      const portrait = window.innerHeight > window.innerWidth && window.innerWidth <= 900;
      const coarse =
        typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
      setIsPortraitMobile(portrait && (coarse || window.innerWidth <= 540));
      setIsFullscreen(Boolean(document.fullscreenElement));
    };

    updateViewport();
    window.addEventListener('resize', updateViewport);
    window.addEventListener('orientationchange', updateViewport);
    document.addEventListener('fullscreenchange', updateViewport);

    // Attempt immediate silent auto-landscape fullscreen on permissive WebViews/PWAs
    if (window.innerWidth <= 900 && window.innerHeight > window.innerWidth) {
      void enterFullscreenLandscape();
    }

    // Also attempt automatically on the user's VERY FIRST touch gesture on mobile
    const onFirstTouch = (e: PointerEvent) => {
      if (autoTriedRef.current) return;
      if (e.pointerType !== 'touch') return;
      autoTriedRef.current = true;
      void enterFullscreenLandscape();
    };
    window.addEventListener('pointerdown', onFirstTouch, { passive: true, once: true });

    return () => {
      window.removeEventListener('resize', updateViewport);
      window.removeEventListener('orientationchange', updateViewport);
      document.removeEventListener('fullscreenchange', updateViewport);
      window.removeEventListener('pointerdown', onFirstTouch);
    };
  }, []);

  const handleToggleFullscreenLandscape = useCallback(() => {
    if (document.fullscreenElement) {
      void exitFullscreenLandscape();
    } else {
      void enterFullscreenLandscape();
      setRotateDismissed(true);
    }
  }, []);

  const handleSelectPreset = useCallback((id: CameraPresetId) => {
    setActivePreset(id);
    setCameraMode('orbit');
    controllerRef.current?.setPreset(id);
  }, []);

  const handleSelectMode = useCallback((mode: CameraMode) => {
    setCameraMode(mode);
    controllerRef.current?.setCameraMode(mode);
    if (mode === 'walk' && window.innerWidth <= 900) {
      void enterFullscreenLandscape();
    }
  }, []);

  const handleSelectTime = useCallback((tod: TimeOfDay) => {
    setTimeOfDay(tod);
    controllerRef.current?.setTimeOfDay(tod);
  }, []);

  const handleMinimapClick = useCallback((x: number, z: number) => {
    setCameraMode('orbit');
    controllerRef.current?.flyToPoint(x, z);
  }, []);

  const handleMoveChange = useCallback((x: number, y: number) => {
    controllerRef.current?.setMoveInput(x, y);
  }, []);

  const hudStateRef = useRef({ sprinting: false, crouched: false });
  useEffect(() => {
    hudStateRef.current.sprinting = hud.sprinting;
    hudStateRef.current.crouched = hud.crouched;
  }, [hud.sprinting, hud.crouched]);

  const handleToggleSprint = useCallback(() => {
    const next = !hudStateRef.current.sprinting;
    hudStateRef.current.sprinting = next;
    if (next) hudStateRef.current.crouched = false;
    controllerRef.current?.setSprint(next);
    setHud((prev) => ({ ...prev, sprinting: next, crouched: next ? false : prev.crouched }));
  }, []);

  const handleToggleCrouch = useCallback(() => {
    const next = !hudStateRef.current.crouched;
    hudStateRef.current.crouched = next;
    if (next) hudStateRef.current.sprinting = false;
    controllerRef.current?.setCrouch(next);
    setHud((prev) => ({ ...prev, crouched: next, sprinting: next ? false : prev.sprinting }));
  }, []);

  const handleJump = useCallback(() => {
    controllerRef.current?.jump();
  }, []);

  if (error) {
    return (
      <main className="flex h-[100dvh] w-screen items-center justify-center bg-[#0e1520] p-6 text-center text-white">
        <div className="max-w-md space-y-2">
          <h1 className="font-display text-xl font-semibold">San Verdia</h1>
          <p className="text-sm text-white/75">{error}</p>
        </div>
      </main>
    );
  }

  return (
    <main className="relative h-[100dvh] w-screen overflow-hidden bg-[#0e1520]">
      {/* Dedicated isolated WebGL canvas mount */}
      <div ref={mountRef} className="absolute inset-0 h-full w-full" />

      <WorldHUD
        world={world}
        hud={hud}
        activePreset={activePreset}
        cameraMode={cameraMode}
        timeOfDay={timeOfDay}
        isFullscreen={isFullscreen}
        onRequestFullscreenLandscape={handleToggleFullscreenLandscape}
        onSelectPreset={handleSelectPreset}
        onSelectMode={handleSelectMode}
        onSelectTime={handleSelectTime}
        onMinimapClick={handleMinimapClick}
      />

      {/* Multi-touch Analog Joystick & Action Buttons (active in Jalan & Terbang modes) */}
      {cameraMode !== 'orbit' ? (
        <TouchControls
          cameraMode={cameraMode}
          sprinting={hud.sprinting}
          crouched={hud.crouched}
          grounded={hud.grounded}
          onMoveChange={handleMoveChange}
          onToggleSprint={handleToggleSprint}
          onToggleCrouch={handleToggleCrouch}
          onJump={handleJump}
        />
      ) : null}

      {/* Non-blocking mobile portrait helper to trigger fullscreen landscape cleanly */}
      {isPortraitMobile && !rotateDismissed ? (
        <div className="pointer-events-none fixed inset-x-0 top-[42%] z-30 flex justify-center px-4">
          <div
            className="pointer-events-auto flex items-center gap-2.5 rounded-lg border border-amber-400/40 px-3.5 py-2.5 shadow-2xl"
            style={{ backgroundColor: 'rgba(14, 19, 27, 0.92)' }}
          >
            <RotateCw className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
            <span className="text-xs font-medium text-white">Putar ke mode miring layar penuh</span>
            <button
              type="button"
              onClick={handleToggleFullscreenLandscape}
              className="rounded bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 hover:bg-amber-400 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Miringkan
            </button>
            <button
              type="button"
              onClick={() => setRotateDismissed(true)}
              aria-label="Tutup saran layar miring"
              className="rounded p-1 text-white/65 hover:text-white cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}
    </main>
  );
}
