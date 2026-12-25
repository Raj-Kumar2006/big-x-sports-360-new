import { useState, useEffect, useCallback, useRef } from 'react';
import { ChevronLeft, ChevronRight } from '../common/icons';
import { getActiveBanners, getPrimaryActiveBanner, getStorageUrl } from '../../services/contentService';
import { sanitizeHref } from '../../lib/validation';
import SmartLink from '../common/SmartLink';
import type { Banner } from '../../types';

const BANNERS_CACHE_KEY = 'bigx_banners_cache_v1';

function readCachedBanners(): Banner[] {
  try {
    const raw = localStorage.getItem(BANNERS_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default function HeroBanner() {
  const [banners, setBanners] = useState<Banner[]>(() => readCachedBanners());
  const [current, setCurrent] = useState(0);
  const [loading, setLoading] = useState(() => banners.length === 0);
  const [dragOffsetPx, setDragOffsetPx] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const dragStartRef = useRef<{ x: number; y: number; active: boolean; pointerId: number | null }>({
    x: 0,
    y: 0,
    active: false,
    pointerId: null,
  });
  const suppressNextClickRef = useRef(false);
  const deferredTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fetchBanners = useCallback((forceAll = false) => {
    const loadAll = () => {
      void getActiveBanners()
        .then((data) => {
          const active = data || [];
          setBanners(active);
          try {
            localStorage.setItem(BANNERS_CACHE_KEY, JSON.stringify(active));
          } catch {
            // Ignore storage quota errors
          }
          setCurrent((prev) => (active.length > 0 && prev >= active.length ? 0 : prev));
        })
        .catch((err) => {
          console.warn('HeroBanner fetch error:', err);
        })
        .finally(() => {
          setLoading(false);
        });
    };

    if (forceAll || readCachedBanners().length > 0) {
      loadAll();
      return;
    }

    // Fetch only the first banner slide immediately for fast LCP, then hydrate remaining slides
    void getPrimaryActiveBanner()
      .then((firstOnly) => {
        if (firstOnly.length > 0) {
          setBanners((prev) => (prev.length > 1 ? prev : firstOnly));
        }
        setLoading(false);
      })
      .catch((err) => {
        console.warn('HeroBanner primary fetch error:', err);
        setLoading(false);
      })
      .finally(() => {
        if (deferredTimerRef.current) clearTimeout(deferredTimerRef.current);
        deferredTimerRef.current = setTimeout(() => {
          loadAll();
        }, 3500);
      });
  }, []);

  useEffect(() => {
    fetchBanners(false);

    const handleUpdate = () => fetchBanners(true);
    window.addEventListener('storage', handleUpdate);
    window.addEventListener('bigx_content_updated', handleUpdate);
    return () => {
      if (deferredTimerRef.current) {
        clearTimeout(deferredTimerRef.current);
        deferredTimerRef.current = null;
      }
      window.removeEventListener('storage', handleUpdate);
      window.removeEventListener('bigx_content_updated', handleUpdate);
    };
  }, [fetchBanners]);

  const total = banners.length;

  const next = useCallback(() => {
    if (total <= 1) return;
    setCurrent((prev) => (prev + 1) % total);
  }, [total]);

  const prev = useCallback(() => {
    if (total <= 1) return;
    setCurrent((prev) => (prev - 1 + total) % total);
  }, [total]);

  // Auto slide progression every 6s (paused while user drags)
  useEffect(() => {
    if (total <= 1 || isDragging) return;
    const timer = setInterval(next, 6000);
    return () => clearInterval(timer);
  }, [next, total, current, isDragging]);

  const resolveBannerUrl = (path?: string | null) => {
    const clean = path?.trim();
    if (!clean) return '';
    if (clean.startsWith('http') || clean.startsWith('/') || clean.startsWith('data:')) {
      return clean;
    }
    return getStorageUrl('banners', clean);
  };
  const isHttpAsset = (u: string) => /^https?:\/\//i.test(u) || u.startsWith('/');

  // Preload critical LCP Slide #1 image ONLY when URL is a real external/storage URL (never data: URIs)
  useEffect(() => {
    const first = banners[0];
    if (!first) return;
    const desktopUrl = resolveBannerUrl(first.image_path);
    const mobileUrl = resolveBannerUrl(first.mobile_image_path);
    const isSmallViewport = typeof window !== 'undefined' && window.innerWidth < 768;
    const targetHref = isSmallViewport && mobileUrl ? mobileUrl : desktopUrl || mobileUrl;
    if (!targetHref || !isHttpAsset(targetHref)) return;

    const existing = document.head.querySelector(`link[rel="preload"][data-hero-lcp="true"]`) as HTMLLinkElement | null;
    if (existing && existing.href === targetHref) return;
    const linkEl = existing || document.createElement('link');
    linkEl.rel = 'preload';
    linkEl.as = 'image';
    linkEl.setAttribute('data-hero-lcp', 'true');
    linkEl.setAttribute('fetchpriority', 'high');
    linkEl.href = targetHref;
    if (!existing) document.head.appendChild(linkEl);
  }, [banners]);

  // Fixed-height placeholder while initial banner resolves (prevents 0.19+ CLS when banner appears)
  if (loading) {
    return (
      <div className="max-w-[1480px] mx-auto px-3 sm:px-5 lg:px-6 mt-2 sm:mt-3.5 select-none">
        <div className="w-full h-[165px] sm:h-[215px] md:h-[260px] lg:h-[290px] xl:h-[345px] 2xl:h-[390px] rounded-md bg-slate-200/80 skeleton border border-slate-200/80" />
      </div>
    );
  }

  // If no active banners exist (e.g. deleted from admin), DO NOT render the banner card!
  if (total === 0) {
    return null;
  }

  const SWIPE_THRESHOLD_PX = 40;

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (total <= 1) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as HTMLElement)?.closest('button')) return;

    suppressNextClickRef.current = false;
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      active: true,
      pointerId: e.pointerId,
    };
    setIsDragging(true);
    setDragOffsetPx(0);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors on unsupported targets
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStartRef.current;
    if (!drag.active || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    // Ignore minor vertical scroll jitter
    if (Math.abs(dx) < 6 && Math.abs(dy) > Math.abs(dx)) return;
    if (Math.abs(dx) > 8) {
      suppressNextClickRef.current = true;
    }
    setDragOffsetPx(Math.max(-180, Math.min(180, dx)));
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>, cancelled = false) => {
    const drag = dragStartRef.current;
    if (!drag.active || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.x;
    dragStartRef.current = { x: 0, y: 0, active: false, pointerId: null };
    setIsDragging(false);
    setDragOffsetPx(0);

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors
    }

    if (!cancelled && Math.abs(dx) >= SWIPE_THRESHOLD_PX) {
      suppressNextClickRef.current = true;
      if (dx < 0) {
        next();
      } else {
        prev();
      }
    }
  };

  return (
    <div className="max-w-[1480px] mx-auto px-3 sm:px-5 lg:px-6 mt-2 sm:mt-3.5 select-none">
      {/* Outer Rounded Hero Banner Card - smooth GPU slide track with Desktop + Mobile artworks & swipe */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishDrag(e, false)}
        onPointerCancel={(e) => finishDrag(e, true)}
        className={`relative rounded-md overflow-hidden shadow-sm hover:shadow-md transition-shadow bg-slate-200/70 group touch-pan-y ${
          total > 1 ? (isDragging ? 'cursor-grabbing' : 'cursor-grab') : ''
        }`}
      >
        <div className="relative w-full h-[165px] sm:h-[215px] md:h-[260px] lg:h-[290px] xl:h-[345px] 2xl:h-[390px] overflow-hidden">
          <div
            style={{
              transform: `translate3d(calc(-${current * 100}% + ${dragOffsetPx}px), 0, 0)`,
            }}
            className={`flex w-full h-full will-change-transform ${
              isDragging
                ? ''
                : 'transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none'
            }`}
          >
            {banners.map((banner, idx) => {
              const imageUrl = resolveBannerUrl(banner.image_path);
              const mobileImageUrl = resolveBannerUrl(banner.mobile_image_path);
              const hasSeparateMobile = Boolean(mobileImageUrl);
              const targetLink = banner.target_url ? sanitizeHref(banner.target_url, '') : '';
              const isNearActive =
                idx === 0 ||
                idx === current ||
                idx === (current + 1) % total ||
                idx === (current - 1 + total) % total;

              const slideInner =
                imageUrl || mobileImageUrl ? (
                  <picture className="block w-full h-full pointer-events-none">
                    {mobileImageUrl && (
                      <source media="(max-width: 767px)" srcSet={mobileImageUrl} />
                    )}
                    <img
                      src={imageUrl || mobileImageUrl}
                      alt={`Promotional Banner ${idx + 1}`}
                      width={1480}
                      height={390}
                      sizes="(max-width: 767px) 100vw, min(1480px, 100vw)"
                      draggable={false}
                      fetchPriority={idx === 0 ? 'high' : 'low'}
                      loading={isNearActive ? 'eager' : 'lazy'}
                      decoding="async"
                      className={`w-full h-full object-cover pointer-events-none ${
                        hasSeparateMobile
                          ? 'object-center'
                          : 'object-[8%_center] sm:object-[15%_center] md:object-center'
                      } block select-none`}
                    />
                  </picture>
                ) : (
                  <div className="w-full h-full bg-slate-100 flex items-center justify-center text-slate-400 text-xs sm:text-sm">
                    No banner image uploaded
                  </div>
                );

              return targetLink ? (
                <SmartLink
                  key={banner.id}
                  href={targetLink}
                  draggable={false}
                  onClick={(e) => {
                    if (suppressNextClickRef.current) {
                      e.preventDefault();
                      suppressNextClickRef.current = false;
                    }
                  }}
                  className={`relative block w-full h-full shrink-0 overflow-hidden ${
                    !isDragging ? 'cursor-pointer' : ''
                  }`}
                >
                  {slideInner}
                </SmartLink>
              ) : (
                <div
                  key={banner.id}
                  className="relative block w-full h-full shrink-0 overflow-hidden"
                >
                  {slideInner}
                </div>
              );
            })}
          </div>
        </div>

        {/* Left Circular Navigation Arrow (placed near edge, away from headline) */}
        {total > 1 && (
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              prev();
            }}
            aria-label="Previous slide"
            className="hidden sm:flex absolute left-2 top-1/2 -translate-y-1/2 w-8 h-8 md:w-9 md:h-9 rounded-full bg-black/60 hover:bg-black/90 text-white items-center justify-center cursor-pointer transition-[opacity,transform,background-color] duration-200 z-30 opacity-0 group-hover:opacity-100 shadow-md active:scale-95"
          >
            <ChevronLeft className="w-4 h-4 md:w-5 md:h-5" />
          </button>
        )}

        {/* Right Circular Navigation Arrow (placed near edge, away from headline) */}
        {total > 1 && (
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              next();
            }}
            aria-label="Next slide"
            className="hidden sm:flex absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 md:w-9 md:h-9 rounded-full bg-black/60 hover:bg-black/90 text-white items-center justify-center cursor-pointer transition-[opacity,transform,background-color] duration-200 z-30 opacity-0 group-hover:opacity-100 shadow-md active:scale-95"
          >
            <ChevronRight className="w-4 h-4 md:w-5 md:h-5" />
          </button>
        )}
      </div>

      {/* Carousel Controls Below Banner (never overlaps banner text/STATS) */}
      {total > 1 && (
        <div className="flex items-center justify-center gap-3 mt-2">
          <button
            type="button"
            onClick={prev}
            aria-label="Previous slide"
            className="sm:hidden w-7 h-7 rounded-full bg-gray-100 hover:bg-gray-200 text-gray-700 flex items-center justify-center cursor-pointer transition"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-gray-100/90 border border-gray-200/80">
            {Array.from({ length: total }).map((_, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => setCurrent(idx)}
                aria-label={`Go to slide ${idx + 1}`}
                className={`rounded-full transition-[width,background-color] duration-200 cursor-pointer ${
                  current === idx
                    ? 'w-4 sm:w-5 h-1.5 sm:h-2 bg-red-600'
                    : 'w-1.5 sm:w-2 h-1.5 sm:h-2 bg-gray-300 hover:bg-gray-500'
                }`}
              />
            ))}
          </div>
          <button
            type="button"
            onClick={next}
            aria-label="Next slide"
            className="sm:hidden w-7 h-7 rounded-full bg-gray-100 hover:bg-gray-200 text-gray-700 flex items-center justify-center cursor-pointer transition"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}
