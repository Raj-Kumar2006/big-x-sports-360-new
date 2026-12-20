import { ArrowRight, Globe } from '../common/icons';
import SmartLink from '../common/SmartLink';

export const NEWS_PORTAL_URL = 'https://news-bigxsports360.com/';

const HIGHLIGHTS = ['Match Analysis', 'IPL Exclusives', 'Breaking Stories'];

export default function NewsPortalPromo() {
  return (
    <section className="py-5 sm:py-6 bg-[#f8fafc] border-t border-gray-200/80 select-none">
      <div className="max-w-[1480px] mx-auto px-3 sm:px-5 lg:px-6">
        <div className="relative overflow-hidden rounded-md bg-[#090d16] border border-slate-800/90 border-t-2 border-t-red-600 text-white shadow-md">
          {/* Rich Stadium-Night Radial & Diagonal Lighting (No Graph Grid) */}
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                'radial-gradient(600px circle at 92% 15%, rgba(220, 38, 38, 0.28), transparent 58%), radial-gradient(500px circle at 10% 110%, rgba(30, 64, 175, 0.18), transparent 60%), linear-gradient(125deg, #0b1120 0%, #090d16 55%, #160c14 100%)',
            }}
            aria-hidden="true"
          />

          {/* Subtle Diagonal Broadcast Sheen */}
          <div
            className="pointer-events-none absolute inset-y-0 right-0 w-1/2 opacity-[0.06]"
            style={{
              backgroundImage:
                'repeating-linear-gradient(-45deg, #ffffff 0px, #ffffff 1px, transparent 1px, transparent 18px)',
            }}
            aria-hidden="true"
          />

          {/* Subtle Watermark Typography */}
          <span
            className="pointer-events-none select-none hidden md:block absolute -right-4 -bottom-5 text-[84px] lg:text-[98px] font-black italic tracking-tighter text-white/[0.035] leading-none"
            aria-hidden="true"
          >
            BIG X NEWS
          </span>

          <div className="relative z-10 px-4 py-4 sm:px-7 sm:py-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
            {/* Left: Editorial Copy */}
            <div className="min-w-0 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-red-600 text-white text-[9.5px] font-extrabold uppercase tracking-[0.09em]">
                  <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                  Official Blog Portal
                </span>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-white/5 border border-white/10 text-[11px] font-semibold text-slate-300">
                  <Globe className="w-3 h-3 text-red-400" />
                  <span>news-bigxsports360.com</span>
                </span>
              </div>

              <div className="space-y-1">
                <h3 className="text-lg sm:text-xl lg:text-2xl font-black tracking-tight text-white leading-tight">
                  Stay Ahead With{' '}
                  <span className="text-red-500 whitespace-nowrap">Big X News</span>
                </h3>
                <p className="text-xs text-slate-300/85">
                  Daily cricket &amp; global sports coverage — in-depth analysis, IPL exclusives &amp; breaking news.
                </p>
              </div>

              {/* Scannable Topic Pills */}
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-0.5">
                {HIGHLIGHTS.map((item, idx) => (
                  <span key={item} className="inline-flex items-center gap-2 text-[11px] text-slate-400 font-semibold">
                    <span>{item}</span>
                    {idx < HIGHLIGHTS.length - 1 && (
                      <span className="w-1 h-1 rounded-full bg-red-500/70" aria-hidden="true" />
                    )}
                  </span>
                ))}
              </div>
            </div>

            {/* Right: Crisp Action Button */}
            <SmartLink
              href={NEWS_PORTAL_URL}
              className="w-full md:w-auto shrink-0 inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-md bg-red-600 hover:bg-red-500 text-white text-xs sm:text-sm font-extrabold tracking-wide shadow-sm transition-colors whitespace-nowrap group"
            >
              <span>Explore Big X News</span>
              <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
            </SmartLink>
          </div>
        </div>
      </div>
    </section>
  );
}
