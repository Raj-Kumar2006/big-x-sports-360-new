import { useEffect, useState, type ReactNode, type RefObject } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';

/**
 * Tracks whether a horizontal scroll container actually overflows its viewport width.
 * Arrows should only be shown when `hasOverflow` is true.
 */
export function useHorizontalOverflow(
  scrollRef: RefObject<HTMLDivElement | null>,
  depKey: string | number
): boolean {
  const [hasOverflow, setHasOverflow] = useState(false);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) {
      setHasOverflow(false);
      return;
    }

    let rafId = 0;
    const measure = () => {
      rafId = 0;
      const node = scrollRef.current;
      if (!node) {
        setHasOverflow(false);
        return;
      }
      const next = node.scrollWidth > node.clientWidth + 2;
      setHasOverflow((prev) => (prev === next ? prev : next));
    };

    const scheduleMeasure = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(measure);
    };

    scheduleMeasure();

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(scheduleMeasure);
      ro.observe(el);
    }
    window.addEventListener('resize', scheduleMeasure, { passive: true });

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener('resize', scheduleMeasure);
    };
  }, [scrollRef, depKey]);

  return hasOverflow;
}

interface CarouselControlsProps {
  hasOverflow: boolean;
  onPrev: () => void;
  onNext: () => void;
  prevLabel?: string;
  nextLabel?: string;
  actionLabel?: string;
  onAction?: () => void;
  actionTo?: string;
  actionHref?: string;
  actionIcon?: ReactNode;
  className?: string;
}

const ARROW_BTN_CLASS =
  'w-9 h-8 sm:h-9 rounded-md bg-white border border-gray-200/90 text-gray-600 shadow-xs hover:bg-gray-50 hover:text-gray-950 hover:border-gray-300 flex items-center justify-center cursor-pointer transition-[background-color,border-color,color,transform,box-shadow] active:scale-95 shrink-0';

const ACTION_BTN_CLASS =
  'group/all px-4 sm:px-5 h-8 sm:h-9 rounded-md bg-white border border-gray-200/90 hover:border-red-300 hover:bg-red-50/40 text-xs sm:text-[13px] font-bold text-gray-900 hover:text-red-600 inline-flex items-center gap-1.5 shadow-xs hover:shadow-sm transition-[background-color,border-color,color,transform,box-shadow] active:scale-95 cursor-pointer whitespace-nowrap shrink-0';

export default function CarouselControls({
  hasOverflow,
  onPrev,
  onNext,
  prevLabel = 'Scroll left',
  nextLabel = 'Scroll right',
  actionLabel,
  onAction,
  actionTo,
  actionHref,
  actionIcon,
  className = 'mt-3.5 pt-0.5',
}: CarouselControlsProps) {
  const hasAction = Boolean(actionLabel && (onAction || actionTo || actionHref));
  if (!hasOverflow && !hasAction) return null;

  const actionInner = (
    <>
      {actionIcon}
      <span>{actionLabel}</span>
      <ArrowRight className="w-3.5 h-3.5 text-red-600 group-hover/all:translate-x-0.5 transition-transform stroke-[2.5] shrink-0" />
    </>
  );

  return (
    <div className={`flex items-center justify-center gap-2 sm:gap-3 ${className}`}>
      {hasOverflow && (
        <button
          type="button"
          onClick={onPrev}
          aria-label={prevLabel}
          className={ARROW_BTN_CLASS}
        >
          <ChevronLeft className="w-4 h-4 stroke-[2.25]" />
        </button>
      )}

      {actionLabel && onAction && (
        <button type="button" onClick={onAction} className={ACTION_BTN_CLASS}>
          {actionInner}
        </button>
      )}

      {actionLabel && actionTo && (
        <Link to={actionTo} className={ACTION_BTN_CLASS}>
          {actionInner}
        </Link>
      )}

      {actionLabel && actionHref && (
        <a
          href={actionHref}
          target="_blank"
          rel="noopener noreferrer"
          className={ACTION_BTN_CLASS}
        >
          {actionInner}
        </a>
      )}

      {hasOverflow && (
        <button
          type="button"
          onClick={onNext}
          aria-label={nextLabel}
          className={ARROW_BTN_CLASS}
        >
          <ChevronRight className="w-4 h-4 stroke-[2.25]" />
        </button>
      )}
    </div>
  );
}
