import { useEffect, useState } from 'react';
import { cn } from '../../lib/utils';

export type MascotMood =
  | 'idle'
  | 'typing'
  | 'covering'
  | 'peeking'
  | 'error'
  | 'locked'
  | 'busy'
  | 'happy';

interface BurstItem {
  id: number;
  x: number;
  y: number;
  dx: number;
  glyph: string;
  color: string;
}

interface AdminMascotPetsProps {
  mood: MascotMood;
  /** Horizontal eye tracking target in range [-1, 1]. */
  lookX?: number;
  /** Vertical eye tracking target in range [-1, 1]. */
  lookY?: number;
  /** Trigger celebratory sparkle burst when value increments. */
  burstKey?: number;
  /** Optional tiny speech caption shown cleanly above the center bear. */
  statusText?: string;
}

type PetId = 'pup' | 'bear' | 'cat';

/**
 * Interactive flat-illustrated cricket mascot trio perched on the login card edge.
 * Follows cursor/typing, covers eyes for secrets, reacts to errors/lockout, and can be booped/petted.
 */
export default function AdminMascotPets({
  mood,
  lookX = 0,
  lookY = 0,
  burstKey = 0,
  statusText,
}: AdminMascotPetsProps) {
  const [isBlinking, setIsBlinking] = useState(false);
  const [boopedPet, setBoopedPet] = useState<PetId | null>(null);
  const [bursts, setBursts] = useState<BurstItem[]>([]);

  // Occasional natural blink when awake
  useEffect(() => {
    if (mood === 'locked' || mood === 'covering') return;
    let closeTimer: ReturnType<typeof setTimeout> | null = null;
    const interval = setInterval(() => {
      setIsBlinking(true);
      closeTimer = setTimeout(() => setIsBlinking(false), 150);
    }, 3800);
    return () => {
      clearInterval(interval);
      if (closeTimer) clearTimeout(closeTimer);
    };
  }, [mood]);

  const spawnBurst = (baseX: number, baseY: number, glyphs: string[], colors: string[]) => {
    const now = Date.now() + Math.random();
    const created: BurstItem[] = glyphs.map((glyph, idx) => ({
      id: now + idx,
      x: baseX + (idx - (glyphs.length - 1) / 2) * 14,
      y: baseY,
      dx: (idx - (glyphs.length - 1) / 2) * 18,
      glyph,
      color: colors[idx % colors.length],
    }));
    setBursts((prev) => [...prev.slice(-9), ...created]);
    setTimeout(() => {
      const ids = new Set(created.map((c) => c.id));
      setBursts((prev) => prev.filter((item) => !ids.has(item.id)));
    }, 1050);
  };

  // Trigger happy sparkle burst on step success
  useEffect(() => {
    if (burstKey <= 0) return;
    spawnBurst(172, 14, ['✦', '★', '✦', '●'], ['#dc2626', '#f59e0b', '#10b981', '#dc2626']);
  }, [burstKey]);

  const handleBoop = (pet: PetId) => {
    setBoopedPet(pet);
    setTimeout(() => setBoopedPet((prev) => (prev === pet ? null : prev)), 500);
    if (pet === 'pup') {
      spawnBurst(68, 20, ['♥', '✦'], ['#f97316', '#dc2626']);
    } else if (pet === 'bear') {
      spawnBurst(172, 14, ['♥', '★', '♥'], ['#dc2626', '#f59e0b', '#e11d48']);
    } else {
      spawnBurst(276, 20, ['✦', '♥'], ['#fb7185', '#f59e0b']);
    }
  };

  const clampedX = Math.max(-1, Math.min(1, lookX));
  const clampedY = Math.max(-1, Math.min(1, lookY));
  const pupilDx = clampedX * 3.4;
  const pupilDy = mood === 'typing' ? 2.4 : mood === 'busy' ? -0.8 : clampedY * 2.2;
  const isCoveringAll = mood === 'covering';
  const isPeeking = mood === 'peeking';
  const isError = mood === 'error';
  const isLocked = mood === 'locked';
  const isBusy = mood === 'busy';
  const isHappy = mood === 'happy';

  return (
    <div className="relative w-full select-none flex flex-col items-center">
      {/* Cute Speech Bubble with Pointer Tail */}
      {statusText && (
        <div
          className={cn(
            'relative mb-1 inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-[11px] font-semibold shadow-2xs transition-colors duration-200 pointer-events-none',
            isError
              ? 'bg-red-50 border-red-200 text-red-700'
              : isLocked
              ? 'bg-amber-50 border-amber-200 text-amber-800'
              : isHappy
              ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
              : 'bg-white border-zinc-200 text-zinc-700'
          )}
        >
          <span>{statusText}</span>
          <span
            aria-hidden="true"
            className={cn(
              'absolute left-1/2 -bottom-[5px] -translate-x-1/2 w-2.5 h-2.5 rotate-45 border-r border-b transition-colors duration-200',
              isError
                ? 'bg-red-50 border-red-200'
                : isLocked
                ? 'bg-amber-50 border-amber-200'
                : isHappy
                ? 'bg-emerald-50 border-emerald-200'
                : 'bg-white border-zinc-200'
            )}
          />
        </div>
      )}

      {/* Mascot Trio Perched Flush on Card Top Border (Click any pet to boop!) */}
      <div className="relative w-full max-w-[352px] h-[94px] -mb-[10px] z-20 flex items-end justify-center">
        <svg
          viewBox="0 0 344 98"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="w-full h-full overflow-visible drop-shadow-[0_6px_8px_rgba(15,23,42,0.08)]"
          role="img"
          aria-label="Interactive animated mascots"
        >
          {/* Floating Hearts / Sparkles Bursts */}
          {bursts.map((item) => (
            <text
              key={item.id}
              x={item.x}
              y={item.y}
              fill={item.color}
              fontSize="13"
              fontWeight="800"
              textAnchor="middle"
              className="animate-pet-heart pointer-events-none"
              style={{ ['--heart-dx' as string]: `${item.dx}px` }}
            >
              {item.glyph}
            </text>
          ))}

          {/* Floating Sleepy Zzz when Locked */}
          {isLocked && (
            <g className="text-zinc-400 font-bold pointer-events-none" fontSize="11" fontFamily="ui-monospace, monospace">
              <text x="196" y="20" className="animate-pet-zzz" fill="currentColor">
                z
              </text>
              <text
                x="208"
                y="12"
                className="animate-pet-zzz"
                style={{ animationDelay: '0.9s' }}
                fill="currentColor"
                fontSize="13"
              >
                Z
              </text>
            </g>
          )}

          {/* ===================================================== */}
          {/* LEFT PET: SHIBA PUP (Click to boop!)                  */}
          {/* ===================================================== */}
          <g
            onClick={() => handleBoop('pup')}
            className={cn(
              'cursor-pointer transition-transform duration-300 ease-out origin-[68px_84px]',
              isBusy || isHappy || boopedPet === 'pup' ? 'animate-bounce' : !isLocked && 'animate-pet-bob-2'
            )}
            style={{
              transform: isLocked
                ? 'translateY(8px)'
                : isError
                ? 'rotate(-4deg) translateY(2px)'
                : undefined,
            }}
          >
            {/* Pointy Twitching Ears */}
            <g className="animate-pet-ear origin-[52px_36px]">
              <path d="M41 44 L45 18 L63 35 Z" fill="#ea580c" stroke="#18181b" strokeWidth="2.2" strokeLinejoin="round" />
              <path d="M47 39 L48 25 L57 34 Z" fill="#fed7aa" />
            </g>
            <path d="M95 44 L91 18 L73 35 Z" fill="#ea580c" stroke="#18181b" strokeWidth="2.2" strokeLinejoin="round" />
            <path d="M89 39 L88 25 L79 34 Z" fill="#fed7aa" />

            {/* Head */}
            <path
              d="M36 86 C36 51, 49 34, 68 34 C87 34, 100 51, 100 86 Z"
              fill="#f97316"
              stroke="#18181b"
              strokeWidth="2.4"
            />
            {/* Cream Face Markings */}
            <ellipse cx="68" cy="70" rx="22" ry="15" fill="#fff7ed" />
            <circle cx="53" cy="56" r="2.6" fill="#fed7aa" />
            <circle cx="83" cy="56" r="2.6" fill="#fed7aa" />
            {/* Happy Blush when booped */}
            {(boopedPet === 'pup' || isHappy) && (
              <>
                <ellipse cx="47" cy="67" rx="5" ry="2.8" fill="#fb7185" opacity="0.55" />
                <ellipse cx="89" cy="67" rx="5" ry="2.8" fill="#fb7185" opacity="0.55" />
              </>
            )}

            {/* Eyes */}
            {isLocked || isBlinking || isHappy || boopedPet === 'pup' ? (
              <g stroke="#18181b" strokeWidth="2.3" strokeLinecap="round">
                <path d={isHappy || boopedPet === 'pup' ? 'M51 61 Q55 54 59 61' : 'M51 60 Q55 64 59 60'} />
                <path d={isHappy || boopedPet === 'pup' ? 'M77 61 Q81 54 85 61' : 'M77 60 Q81 64 85 60'} />
              </g>
            ) : (
              <g>
                <circle cx="55" cy="59" r="4.6" fill="#18181b" />
                <circle cx="81" cy="59" r="4.6" fill="#18181b" />
                <g
                  style={{
                    transform: `translate(${pupilDx * 0.72}px, ${pupilDy * 0.72}px)`,
                    transition: 'transform 110ms ease-out',
                  }}
                >
                  <circle cx="55.8" cy="57.6" r="1.7" fill="#ffffff" />
                  <circle cx="81.8" cy="57.6" r="1.7" fill="#ffffff" />
                </g>
              </g>
            )}

            {/* Sad Eyebrows & Falling Teardrop on Error */}
            {isError && (
              <>
                <g stroke="#18181b" strokeWidth="2.3" strokeLinecap="round">
                  <line x1="48" y1="53" x2="59" y2="49" />
                  <line x1="88" y1="53" x2="77" y2="49" />
                </g>
                <path
                  d="M52 63 Q49 69 52 72 Q55 69 52 63 Z"
                  fill="#38bdf8"
                  className="animate-pet-tear"
                />
              </>
            )}

            {/* Nose & Mouth */}
            <ellipse cx="68" cy="68" rx="4.2" ry="3.1" fill="#18181b" />
            {isError ? (
              <path d="M61 78 Q68 71 75 78" stroke="#18181b" strokeWidth="2.2" strokeLinecap="round" />
            ) : isHappy ? (
              <path d="M61 73 Q68 81 75 73 Z" fill="#dc2626" stroke="#18181b" strokeWidth="1.8" strokeLinejoin="round" />
            ) : (
              <path d="M62 73 Q65 77 68 73 Q71 77 74 73" stroke="#18181b" strokeWidth="2" strokeLinecap="round" />
            )}

            {/* Paws */}
            <g
              style={{
                transform: isCoveringAll || isPeeking ? 'translateY(-24px)' : 'translateY(0px)',
                transition: 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1)',
              }}
            >
              <rect x="44" y="79" width="18" height="14" rx="7" fill="#fed7aa" stroke="#18181b" strokeWidth="2.2" />
              <rect x="74" y="79" width="18" height="14" rx="7" fill="#fed7aa" stroke="#18181b" strokeWidth="2.2" />
            </g>
          </g>

          {/* ===================================================== */}
          {/* RIGHT PET: PITCH CAT (Click to boop!)                 */}
          {/* ===================================================== */}
          <g transform="translate(24 0)">
            <g
              onClick={() => handleBoop('cat')}
              className={cn(
                'cursor-pointer transition-transform duration-300 ease-out origin-[252px_84px]',
                isBusy || isHappy || boopedPet === 'cat' ? 'animate-bounce' : !isLocked && 'animate-pet-bob-3'
              )}
              style={{
                animationDelay: isBusy ? '120ms' : undefined,
                transform: isLocked
                  ? 'translateY(8px)'
                  : isError
                  ? 'rotate(4deg) translateY(2px)'
                  : undefined,
              }}
            >
            {/* Cat Ears */}
            <path d="M225 46 L229 19 L247 36 Z" fill="#334155" stroke="#18181b" strokeWidth="2.2" strokeLinejoin="round" />
            <path d="M231 40 L232 26 L241 35 Z" fill="#fda4af" />
            <g className="animate-pet-ear origin-[266px_38px]" style={{ animationDelay: '1.8s' }}>
              <path d="M279 46 L275 19 L257 36 Z" fill="#334155" stroke="#18181b" strokeWidth="2.2" strokeLinejoin="round" />
              <path d="M273 40 L272 26 L263 35 Z" fill="#fda4af" />
            </g>

            {/* Head */}
            <path
              d="M220 86 C220 52, 233 36, 252 36 C271 36, 284 52, 284 86 Z"
              fill="#475569"
              stroke="#18181b"
              strokeWidth="2.4"
            />
            {/* Forehead Stripe */}
            <path d="M248 37 L252 46 L256 37" stroke="#1e293b" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />

            {/* Rosy Cheeks */}
            <ellipse cx="232" cy="67" rx="4.5" ry="2.6" fill="#fb7185" opacity={boopedPet === 'cat' ? '0.8' : '0.45'} />
            <ellipse cx="272" cy="67" rx="4.5" ry="2.6" fill="#fb7185" opacity={boopedPet === 'cat' ? '0.8' : '0.45'} />

            {/* Eyes */}
            {isLocked || isBlinking || isHappy || boopedPet === 'cat' ? (
              <g stroke="#f8fafc" strokeWidth="2.3" strokeLinecap="round">
                <path d={isHappy || boopedPet === 'cat' ? 'M235 61 Q239 54 243 61' : 'M235 60 Q239 64 243 60'} />
                <path d={isHappy || boopedPet === 'cat' ? 'M261 61 Q265 54 269 61' : 'M261 60 Q265 64 269 60'} />
              </g>
            ) : (
              <g>
                <circle cx="239" cy="59" r="5" fill="#fef9c3" stroke="#18181b" strokeWidth="1.6" />
                <circle cx="265" cy="59" r="5" fill="#fef9c3" stroke="#18181b" strokeWidth="1.6" />
                <g
                  style={{
                    transform: `translate(${pupilDx * 0.72}px, ${pupilDy * 0.72}px)`,
                    transition: 'transform 110ms ease-out',
                  }}
                >
                  <ellipse cx="239" cy="59" rx="2.2" ry="3.2" fill="#18181b" />
                  <ellipse cx="265" cy="59" rx="2.2" ry="3.2" fill="#18181b" />
                  <circle cx="240" cy="57.8" r="1" fill="#ffffff" />
                  <circle cx="266" cy="57.8" r="1" fill="#ffffff" />
                </g>
              </g>
            )}

            {/* Sad Eyebrows & Falling Teardrop on Error */}
            {isError && (
              <>
                <g stroke="#f8fafc" strokeWidth="2" strokeLinecap="round">
                  <line x1="232" y1="53" x2="243" y2="49" />
                  <line x1="272" y1="53" x2="261" y2="49" />
                </g>
                <path
                  d="M268 63 Q265 69 268 72 Q271 69 268 63 Z"
                  fill="#38bdf8"
                  className="animate-pet-tear"
                  style={{ animationDelay: '0.25s' }}
                />
              </>
            )}

            {/* Whiskers */}
            <g stroke="#cbd5e1" strokeWidth="1.5" strokeLinecap="round">
              <line x1="220" y1="67" x2="231" y2="68" />
              <line x1="221" y1="72" x2="231" y2="71" />
              <line x1="284" y1="67" x2="273" y2="68" />
              <line x1="283" y1="72" x2="273" y2="71" />
            </g>

            {/* Nose & Mouth */}
            <path d="M249 67 L255 67 L252 70 Z" fill="#fda4af" />
            {isError ? (
              <path d="M245 78 Q252 71 259 78" stroke="#f8fafc" strokeWidth="2" strokeLinecap="round" />
            ) : isHappy ? (
              <path d="M245 73 Q252 80 259 73 Z" fill="#fda4af" stroke="#f8fafc" strokeWidth="1.5" strokeLinejoin="round" />
            ) : (
              <path d="M246 73 Q249 77 252 73 Q255 77 258 73" stroke="#f8fafc" strokeWidth="1.9" strokeLinecap="round" />
            )}

            {/* Paws */}
            <g
              style={{
                transform: isCoveringAll || isPeeking ? 'translateY(-24px)' : 'translateY(0px)',
                transition: 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1)',
              }}
            >
              <rect x="228" y="79" width="18" height="14" rx="7" fill="#e2e8f0" stroke="#18181b" strokeWidth="2.2" />
              <rect x="258" y="79" width="18" height="14" rx="7" fill="#e2e8f0" stroke="#18181b" strokeWidth="2.2" />
            </g>
            </g>
          </g>

          {/* ===================================================== */}
          {/* CENTER PET: BIG X KEEPER BEAR (Click to boop!)        */}
          {/* ===================================================== */}
          <g transform="translate(12 0)">
            <g
              onClick={() => handleBoop('bear')}
              className={cn(
                'cursor-pointer transition-transform duration-300 ease-out origin-[160px_86px]',
                isBusy || isHappy || boopedPet === 'bear' ? 'animate-bounce' : !isLocked && 'animate-pet-bob-1'
              )}
              style={{
                transform: isLocked ? 'translateY(7px)' : undefined,
              }}
            >
            {/* Round Bear Ears */}
            <circle cx="122" cy="34" r="12" fill="#1e293b" stroke="#0f172a" strokeWidth="2.4" />
            <circle cx="122" cy="34" r="6" fill="#475569" />
            <circle cx="198" cy="34" r="12" fill="#1e293b" stroke="#0f172a" strokeWidth="2.4" />
            <circle cx="198" cy="34" r="6" fill="#475569" />

            {/* Bear Head */}
            <path
              d="M112 88 C112 46, 131 28, 160 28 C189 28, 208 46, 208 88 Z"
              fill="#1e293b"
              stroke="#0f172a"
              strokeWidth="2.6"
            />

            {/* Signature Red Cricket Cap */}
            <path
              d="M126 36 C128 15, 192 15, 194 36 Z"
              fill="#dc2626"
              stroke="#0f172a"
              strokeWidth="2.2"
              strokeLinejoin="round"
            />
            <path
              d="M121 36 Q160 29 199 36 Q197 41 160 39 Q123 41 121 36 Z"
              fill="#b91c1c"
              stroke="#0f172a"
              strokeWidth="2"
              strokeLinejoin="round"
            />
            {/* Tiny White "X" Cap Badge */}
            <g stroke="#ffffff" strokeWidth="2" strokeLinecap="round">
              <line x1="156" y1="22" x2="164" y2="30" />
              <line x1="164" y1="22" x2="156" y2="30" />
            </g>

            {/* Bear Snout */}
            <ellipse cx="160" cy="70" rx="22" ry="15" fill="#e2e8f0" stroke="#0f172a" strokeWidth="1.5" />

            {/* Happy Blush when booped */}
            {(boopedPet === 'bear' || isHappy) && (
              <>
                <ellipse cx="132" cy="65" rx="6" ry="3.2" fill="#fb7185" opacity="0.55" />
                <ellipse cx="188" cy="65" rx="6" ry="3.2" fill="#fb7185" opacity="0.55" />
              </>
            )}

            {/* Eyes */}
            {isLocked || isBlinking || isHappy || boopedPet === 'bear' ? (
              <g stroke="#f8fafc" strokeWidth="2.6" strokeLinecap="round">
                <path d={isHappy || boopedPet === 'bear' ? 'M137 56 Q142 48 147 56' : 'M137 54 Q142 59 147 54'} />
                <path d={isHappy || boopedPet === 'bear' ? 'M173 56 Q178 48 183 56' : 'M173 54 Q178 59 183 54'} />
              </g>
            ) : (
              <g>
                <circle cx="142" cy="54" r="6" fill="#ffffff" stroke="#0f172a" strokeWidth="1.5" />
                <circle cx="178" cy="54" r="6" fill="#ffffff" stroke="#0f172a" strokeWidth="1.5" />
                <g
                  style={{
                    transform: `translate(${pupilDx}px, ${pupilDy}px)`,
                    transition: 'transform 110ms ease-out',
                  }}
                >
                  <circle cx="142" cy="54" r="3" fill="#0f172a" />
                  <circle cx="178" cy="54" r="3" fill="#0f172a" />
                  <circle cx="143.1" cy="52.8" r="1.1" fill="#ffffff" />
                  <circle cx="179.1" cy="52.8" r="1.1" fill="#ffffff" />
                </g>
              </g>
            )}

            {/* Sad Eyebrows & Falling Teardrops on Error */}
            {isError && (
              <>
                <g stroke="#f8fafc" strokeWidth="2.4" strokeLinecap="round">
                  <line x1="133" y1="47" x2="147" y2="43" />
                  <line x1="187" y1="47" x2="173" y2="43" />
                </g>
                <path
                  d="M139 59 Q136 66 139 70 Q142 66 139 59 Z"
                  fill="#38bdf8"
                  className="animate-pet-tear"
                />
                <path
                  d="M181 59 Q178 66 181 70 Q184 66 181 59 Z"
                  fill="#38bdf8"
                  className="animate-pet-tear"
                  style={{ animationDelay: '0.4s' }}
                />
              </>
            )}

            {/* Nose & Smile */}
            <ellipse cx="160" cy="65" rx="6" ry="4.2" fill="#0f172a" />
            {isError ? (
              <path d="M149 79 Q160 70 171 79" stroke="#0f172a" strokeWidth="2.6" strokeLinecap="round" />
            ) : isHappy ? (
              <path d="M149 72 Q160 83 171 72 Z" fill="#dc2626" stroke="#0f172a" strokeWidth="2" strokeLinejoin="round" />
            ) : isBusy ? (
              <ellipse cx="160" cy="75" rx="5.5" ry="4" fill="#dc2626" stroke="#0f172a" strokeWidth="1.8" />
            ) : (
              <path d="M152 73 Q160 79 168 73" stroke="#0f172a" strokeWidth="2.4" strokeLinecap="round" />
            )}

            {/* Left Paw */}
            <g
              style={{
                transform: isCoveringAll || isPeeking ? 'translate(8px, -31px) rotate(-14deg)' : 'translate(0px, 0px)',
                transformOrigin: '132px 84px',
                transition: 'transform 270ms cubic-bezier(0.22, 1, 0.36, 1)',
              }}
            >
              <rect x="118" y="79" width="26" height="17" rx="8.5" fill="#334155" stroke="#0f172a" strokeWidth="2.4" />
              <circle cx="131" cy="87" r="4" fill="#94a3b8" opacity="0.45" />
            </g>

            {/* Right Paw (Drops slightly when peeking!) */}
            <g
              style={{
                transform: isCoveringAll
                  ? 'translate(-8px, -31px) rotate(14deg)'
                  : isPeeking
                  ? 'translate(-4px, -16px) rotate(6deg)'
                  : 'translate(0px, 0px)',
                transformOrigin: '188px 84px',
                transition: 'transform 270ms cubic-bezier(0.22, 1, 0.36, 1)',
              }}
            >
              <rect x="176" y="79" width="26" height="17" rx="8.5" fill="#334155" stroke="#0f172a" strokeWidth="2.4" />
              <circle cx="189" cy="87" r="4" fill="#94a3b8" opacity="0.45" />
            </g>
            </g>
          </g>
        </svg>
      </div>
    </div>
  );
}
