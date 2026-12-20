import type { CSSProperties } from 'react';
import { Trophy, Sparkles, Flame, HeartCrack, Award } from '../common/icons';

export type CelebrationKind = 'four' | 'six' | 'win' | 'loss' | 'draw';

export interface LiveCelebrationEvent {
  id: string;
  kind: CelebrationKind;
  headline: string;
  subline?: string;
}

interface LiveEventCelebrationProps {
  event: LiveCelebrationEvent | null;
}

const PARTICLE_VECTORS = [
  { tx: '-150px', ty: '-120px', rot: '-210deg', delay: '0.00s' },
  { tx: '-115px', ty: '-145px', rot: '185deg', delay: '0.03s' },
  { tx: '-75px', ty: '-155px', rot: '-160deg', delay: '0.02s' },
  { tx: '-35px', ty: '-165px', rot: '220deg', delay: '0.04s' },
  { tx: '35px', ty: '-165px', rot: '-220deg', delay: '0.02s' },
  { tx: '75px', ty: '-155px', rot: '170deg', delay: '0.05s' },
  { tx: '115px', ty: '-145px', rot: '-190deg', delay: '0.01s' },
  { tx: '150px', ty: '-120px', rot: '240deg', delay: '0.04s' },
  { tx: '-170px', ty: '-45px', rot: '-130deg', delay: '0.06s' },
  { tx: '-130px', ty: '-75px', rot: '145deg', delay: '0.08s' },
  { tx: '130px', ty: '-75px', rot: '-145deg', delay: '0.05s' },
  { tx: '170px', ty: '-45px', rot: '135deg', delay: '0.07s' },
  { tx: '-95px', ty: '55px', rot: '160deg', delay: '0.04s' },
  { tx: '-40px', ty: '70px', rot: '-180deg', delay: '0.06s' },
  { tx: '40px', ty: '70px', rot: '180deg', delay: '0.05s' },
  { tx: '95px', ty: '55px', rot: '-160deg', delay: '0.07s' },
];

const LOSS_EMBER_VECTORS = [
  { tx: '-45px', rot: '45deg', delay: '0.00s', left: '16%' },
  { tx: '25px', rot: '-60deg', delay: '0.18s', left: '28%' },
  { tx: '-20px', rot: '80deg', delay: '0.08s', left: '42%' },
  { tx: '30px', rot: '-50deg', delay: '0.25s', left: '56%' },
  { tx: '-35px', rot: '70deg', delay: '0.12s', left: '70%' },
  { tx: '22px', rot: '-40deg', delay: '0.28s', left: '84%' },
];

const PALETTES: Record<
  CelebrationKind,
  {
    pillBg: string;
    border: string;
    accentBadge: string;
    particleColors: string[];
    durationSec: string;
  }
> = {
  four: {
    pillBg: 'bg-gradient-to-r from-emerald-950 via-emerald-900 to-teal-900 text-white shadow-xl',
    border: 'border-emerald-400/50',
    accentBadge: 'bg-emerald-500 text-white',
    particleColors: ['#10b981', '#34d399', '#fbbf24', '#ffffff'],
    durationSec: '2.3s',
  },
  six: {
    pillBg: 'bg-gradient-to-r from-violet-950 via-purple-900 to-fuchsia-900 text-white shadow-xl',
    border: 'border-violet-400/60',
    accentBadge: 'bg-gradient-to-br from-violet-500 to-fuchsia-500 text-white',
    particleColors: ['#a855f7', '#ec4899', '#facc15', '#38bdf8', '#ffffff'],
    durationSec: '2.6s',
  },
  win: {
    pillBg: 'bg-gradient-to-r from-slate-950 via-amber-950 to-slate-950 text-white shadow-2xl',
    border: 'border-amber-400/60',
    accentBadge: 'bg-gradient-to-br from-amber-400 to-orange-500 text-slate-950',
    particleColors: ['#fbbf24', '#10b981', '#ef4444', '#38bdf8', '#ffffff'],
    durationSec: '4.2s',
  },
  loss: {
    pillBg: 'bg-gradient-to-r from-slate-950 via-rose-950/90 to-slate-950 text-slate-100 shadow-xl',
    border: 'border-rose-500/40',
    accentBadge: 'bg-rose-900/90 text-rose-200 border border-rose-500/40',
    particleColors: ['#9f1239', '#64748b', '#e11d48', '#475569'],
    durationSec: '4.2s',
  },
  draw: {
    pillBg: 'bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 text-white shadow-xl',
    border: 'border-slate-500/40',
    accentBadge: 'bg-slate-700 text-slate-100',
    particleColors: ['#94a3b8', '#cbd5e1'],
    durationSec: '3.6s',
  },
};

/** Non-blocking GPU-accelerated broadcast celebration / match outcome overlay. */
export default function LiveEventCelebration({ event }: LiveEventCelebrationProps) {
  if (!event) return null;

  const palette = PALETTES[event.kind];
  const isLoss = event.kind === 'loss';
  const showBurst = event.kind === 'four' || event.kind === 'six' || event.kind === 'win';

  return (
    <div
      key={event.id}
      aria-live="polite"
      className="fixed inset-x-0 top-20 sm:top-24 z-50 flex justify-center px-4 pointer-events-none select-none"
    >
      <div
        style={{ '--dur': palette.durationSec } as CSSProperties}
        className={`relative max-w-md w-full sm:w-auto sm:min-w-[300px] rounded-md border px-4 py-3 flex items-center gap-3 backdrop-blur-md animate-celebration-banner ${palette.pillBg} ${palette.border}`}
      >
        {/* Confetti / Ember Particles (GPU transform+opacity only) */}
        {showBurst && (
          <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none">
            {PARTICLE_VECTORS.map((vec, idx) => (
              <span
                key={idx}
                style={
                  {
                    '--tx': vec.tx,
                    '--ty': vec.ty,
                    '--rot': vec.rot,
                    '--delay': vec.delay,
                    '--pdur': event.kind === 'win' ? '1.9s' : '1.35s',
                    backgroundColor: palette.particleColors[idx % palette.particleColors.length],
                  } as CSSProperties
                }
                className={`absolute block animate-confetti-burst ${
                  idx % 3 === 0 ? 'w-2.5 h-2.5 rounded-full' : 'w-2 h-3 rounded-xs'
                }`}
              />
            ))}
          </div>
        )}

        {isLoss && (
          <div className="absolute inset-0 overflow-visible pointer-events-none">
            {LOSS_EMBER_VECTORS.map((vec, idx) => (
              <span
                key={idx}
                style={
                  {
                    left: vec.left,
                    top: '4px',
                    '--tx': vec.tx,
                    '--rot': vec.rot,
                    '--delay': vec.delay,
                    '--pdur': '3.0s',
                    backgroundColor: palette.particleColors[idx % palette.particleColors.length],
                  } as CSSProperties
                }
                className="absolute w-1.5 h-1.5 rounded-full animate-ember-drift"
              />
            ))}
          </div>
        )}

        {/* Icon / Run Badge */}
        <div
          className={`w-10 h-10 rounded-md flex items-center justify-center shrink-0 font-black text-lg font-numeric shadow-sm ${palette.accentBadge}`}
        >
          {event.kind === 'four' && '4'}
          {event.kind === 'six' && '6'}
          {event.kind === 'win' && <Trophy className="w-5 h-5" />}
          {event.kind === 'loss' && <HeartCrack className="w-5 h-5" />}
          {event.kind === 'draw' && <Award className="w-5 h-5" />}
        </div>

        {/* Message */}
        <div className="min-w-0 flex-1 pr-1">
          <div className="flex items-center gap-1.5">
            {event.kind === 'six' && <Flame className="w-3.5 h-3.5 text-amber-300 shrink-0" />}
            {(event.kind === 'four' || event.kind === 'win') && (
              <Sparkles className="w-3.5 h-3.5 text-amber-300 shrink-0" />
            )}
            <span className="font-black text-xs sm:text-sm uppercase tracking-wider truncate">
              {event.headline}
            </span>
          </div>
          {event.subline && (
            <p className="text-[11px] sm:text-xs text-white/80 font-medium truncate mt-0.5">
              {event.subline}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
