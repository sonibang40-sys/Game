import { ArrowUp, Footprints, PersonStanding, Zap } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { CameraMode } from '../scene/buildWorld';

interface TouchControlsProps {
  cameraMode: CameraMode;
  sprinting: boolean;
  crouched: boolean;
  grounded: boolean;
  onMoveChange: (x: number, y: number) => void;
  onToggleSprint: () => void;
  onToggleCrouch: () => void;
  onJump: () => void;
}

const MAX_TRAVEL = 38;

export function TouchControls({
  cameraMode,
  sprinting,
  crouched,
  grounded,
  onMoveChange,
  onToggleSprint,
  onToggleCrouch,
  onJump,
}: TouchControlsProps) {
  const baseRef = useRef<HTMLDivElement | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);

  const resetStick = () => {
    pointerIdRef.current = null;
    setDragging(false);
    setKnob({ x: 0, y: 0 });
    onMoveChange(0, 0);
  };

  useEffect(() => {
    // Safety reset on mode change or window blur
    return () => {
      onMoveChange(0, 0);
    };
  }, [cameraMode, onMoveChange]);

  useEffect(() => {
    const onBlur = () => resetStick();
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  });

  const updateFromClient = (clientX: number, clientY: number) => {
    const base = baseRef.current;
    if (!base) return;
    const rect = base.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > MAX_TRAVEL) {
      dx = (dx / dist) * MAX_TRAVEL;
      dy = (dy / dist) * MAX_TRAVEL;
    }
    setKnob({ x: dx, y: dy });
    // Deadzone 0.08 to eliminate stick drift; invert Y so UP is +1 forward
    const nx = Math.abs(dx / MAX_TRAVEL) < 0.08 ? 0 : dx / MAX_TRAVEL;
    const ny = Math.abs(dy / MAX_TRAVEL) < 0.08 ? 0 : -dy / MAX_TRAVEL;
    onMoveChange(nx, ny);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (pointerIdRef.current !== null) return;
    pointerIdRef.current = e.pointerId;
    setDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events without capture support
    }
    updateFromClient(e.clientX, e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== pointerIdRef.current) return;
    e.stopPropagation();
    updateFromClient(e.clientX, e.clientY);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== pointerIdRef.current) return;
    e.stopPropagation();
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if already released
    }
    resetStick();
  };

  const isWalk = cameraMode === 'walk';

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-0 z-20 flex items-end justify-between px-4 pb-16 sm:px-6 sm:pb-6"
      style={{
        paddingLeft: 'max(1rem, env(safe-area-inset-left))',
        paddingRight: 'max(1rem, env(safe-area-inset-right))',
        paddingBottom: 'max(3.8rem, calc(env(safe-area-inset-bottom) + 3.4rem))',
      }}
    >
      {/* Left Virtual Analog Joystick */}
      <div
        ref={baseRef}
        role="application"
        aria-label="Analog gerak karakter"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="pointer-events-auto relative flex h-[112px] w-[112px] sm:h-[124px] sm:w-[124px] items-center justify-center rounded-full border border-white/25 shadow-xl touch-none select-none cursor-grab active:cursor-grabbing"
        style={{ backgroundColor: 'rgba(14, 19, 27, 0.62)' }}
      >
        {/* Subtle cardinal guide ticks */}
        <span aria-hidden="true" className="absolute top-2.5 h-2 w-0.5 rounded-full bg-white/30" />
        <span aria-hidden="true" className="absolute bottom-2.5 h-2 w-0.5 rounded-full bg-white/30" />
        <span aria-hidden="true" className="absolute left-2.5 h-0.5 w-2 rounded-full bg-white/30" />
        <span aria-hidden="true" className="absolute right-2.5 h-0.5 w-2 rounded-full bg-white/30" />

        {/* Inner track ring */}
        <div
          aria-hidden="true"
          className="h-[54px] w-[54px] rounded-full border border-white/15"
        />

        {/* Movable analog thumb knob */}
        <div
          aria-hidden="true"
          className="absolute flex h-[46px] w-[46px] items-center justify-center rounded-full border shadow-lg transition-transform duration-75"
          style={{
            transform: `translate(${knob.x}px, ${knob.y}px)`,
            transitionDuration: dragging ? '0ms' : '110ms',
            backgroundColor: dragging ? 'rgba(245, 158, 11, 0.92)' : 'rgba(241, 245, 249, 0.88)',
            borderColor: dragging ? 'rgba(255, 255, 255, 0.7)' : 'rgba(15, 23, 42, 0.35)',
          }}
        >
          <Footprints
            className={`h-4 w-4 ${dragging ? 'text-slate-950' : 'text-slate-900/80'}`}
            aria-hidden="true"
          />
        </div>
      </div>

      {/* Right Action Buttons: Lari, Jongkok, Loncat */}
      <div className="pointer-events-auto flex items-end gap-2.5 sm:gap-3 touch-none select-none">
        <div className="flex flex-col items-end gap-2.5">
          {/* Lari (Sprint Toggle) */}
          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
              e.preventDefault();
              onToggleSprint();
            }}
            onClick={(e) => {
              if (e.detail === 0) onToggleSprint();
            }}
            aria-pressed={sprinting}
            aria-label={sprinting ? 'Matikan lari' : 'Aktifkan lari'}
            data-testid="btn-sprint"
            className={`flex h-12 sm:h-[52px] min-w-[68px] sm:min-w-[74px] flex-col items-center justify-center rounded-full border px-3 shadow-lg transition-transform active:scale-95 cursor-pointer ${
              sprinting
                ? 'border-amber-300 bg-amber-500 text-slate-950'
                : 'border-white/25 text-white hover:bg-white/15'
            }`}
            style={sprinting ? undefined : { backgroundColor: 'rgba(14, 19, 27, 0.72)' }}
          >
            <Zap className="h-4 w-4" aria-hidden="true" />
            <span className="mt-0.5 text-[10px] font-semibold leading-none">Lari</span>
          </button>

          {/* Jongkok (Crouch Toggle — walk mode) */}
          {isWalk ? (
            <button
              type="button"
              onPointerDown={(e) => {
                e.stopPropagation();
                e.preventDefault();
                onToggleCrouch();
              }}
              onClick={(e) => {
                if (e.detail === 0) onToggleCrouch();
              }}
              aria-pressed={crouched}
              aria-label={crouched ? 'Berdiri' : 'Jongkok'}
              data-testid="btn-crouch"
              className={`flex h-12 sm:h-[52px] min-w-[68px] sm:min-w-[74px] flex-col items-center justify-center rounded-full border px-3 shadow-lg transition-transform active:scale-95 cursor-pointer ${
                crouched
                  ? 'border-sky-200 bg-white text-slate-950'
                  : 'border-white/25 text-white hover:bg-white/15'
              }`}
              style={crouched ? undefined : { backgroundColor: 'rgba(14, 19, 27, 0.72)' }}
            >
              <PersonStanding className="h-4 w-4" aria-hidden="true" />
              <span className="mt-0.5 text-[10px] font-semibold leading-none">Jongkok</span>
            </button>
          ) : null}
        </div>

        {/* Loncat (Jump Button — large primary thumb button in walk mode) */}
        {isWalk ? (
          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
              e.preventDefault();
              onJump();
            }}
            onClick={(e) => {
              if (e.detail === 0) onJump();
            }}
            aria-label="Loncat"
            data-testid="btn-jump"
            className={`flex h-[62px] w-[62px] sm:h-[68px] sm:w-[68px] flex-col items-center justify-center rounded-full border shadow-xl transition-transform active:scale-90 cursor-pointer ${
              grounded
                ? 'border-white/35 text-white hover:bg-white/20'
                : 'border-amber-400/60 text-amber-200 opacity-85'
            }`}
            style={{ backgroundColor: 'rgba(14, 19, 27, 0.78)' }}
          >
            <ArrowUp className="h-5 w-5" aria-hidden="true" />
            <span className="mt-0.5 text-[10px] font-semibold leading-none">Loncat</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}
