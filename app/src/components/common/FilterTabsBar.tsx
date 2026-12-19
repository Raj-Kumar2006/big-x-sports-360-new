import { useMemo, useRef } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useHorizontalOverflow } from './CarouselControls';
import { cn } from '../../lib/utils';

/**
 * Deduplicates category labels case-insensitively while preserving the best-cased label
 * (e.g. "International Cricket" wins over "International cricket").
 */
export function buildUniqueCategories(allLabel: string, rawValues: Array<string | null | undefined>): string[] {
  const byLower = new Map<string, string>();
  const allLower = allLabel.trim().toLowerCase();

  for (const raw of rawValues) {
    const clean = raw?.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (key === allLower) continue;

    const existing = byLower.get(key);
    if (!existing) {
      byLower.set(key, clean);
    } else {
      const existingCaps = (existing.match(/[A-Z]/g) || []).length;
      const nextCaps = (clean.match(/[A-Z]/g) || []).length;
      if (nextCaps > existingCaps) {
        byLower.set(key, clean);
      }
    }
  }

  const list = Array.from(byLower.values());
  return list.length === 0 ? [allLabel] : [allLabel, ...list];
}

interface FilterTabsBarProps {
  categories: string[];
  activeCategory: string;
  onSelect: (category: string) => void;
  fullWidth?: boolean;
  className?: string;
}

export default function FilterTabsBar({
  categories,
  activeCategory,
  onSelect,
  fullWidth = false,
  className,
}: FilterTabsBarProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const depKey = useMemo(() => categories.join('|'), [categories]);
  const hasOverflow = useHorizontalOverflow(trackRef, depKey);

  if (categories.length <= 1) return null;

  const scrollTabs = (dir: 'left' | 'right') => {
    const el = trackRef.current;
    if (!el) return;
    el.scrollBy({ left: dir === 'left' ? -180 : 180, behavior: 'smooth' });
  };

  return (
    <div
      className={cn(
        'inline-flex items-center gap-0.5 bg-gray-100/90 p-1 rounded-md border border-gray-200/80 self-start sm:self-auto max-w-full',
        fullWidth
          ? 'w-fit max-w-full'
          : 'sm:max-w-[380px] md:max-w-[430px] lg:max-w-[470px]',
        className
      )}
    >
      {hasOverflow && (
        <button
          type="button"
          onClick={() => scrollTabs('left')}
          aria-label="Scroll filters left"
          className="w-6 h-6 rounded-[4px] bg-white/90 hover:bg-white text-gray-600 hover:text-gray-900 border border-gray-200/80 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
        >
          <ChevronLeft className="w-3.5 h-3.5 stroke-[2.25]" />
        </button>
      )}

      <div
        ref={trackRef}
        className="flex items-center gap-1 overflow-x-auto scrollbar-hide scroll-smooth min-w-0 flex-1"
      >
        {categories.map((cat) => {
          const isActive = activeCategory.toLowerCase() === cat.toLowerCase();
          return (
            <button
              key={cat}
              type="button"
              onClick={(e) => {
                onSelect(cat);
                e.currentTarget.scrollIntoView({
                  inline: 'nearest',
                  block: 'nearest',
                  behavior: 'smooth',
                });
              }}
              className={cn(
                'px-2.5 sm:px-3 py-1 rounded-[4px] text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0',
                isActive
                  ? 'bg-red-600 text-white shadow-xs'
                  : 'text-gray-600 hover:text-gray-900 hover:bg-white/70'
              )}
            >
              {cat}
            </button>
          );
        })}
      </div>

      {hasOverflow && (
        <button
          type="button"
          onClick={() => scrollTabs('right')}
          aria-label="Scroll filters right"
          className="w-6 h-6 rounded-[4px] bg-white/90 hover:bg-white text-gray-600 hover:text-gray-900 border border-gray-200/80 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
        >
          <ChevronRight className="w-3.5 h-3.5 stroke-[2.25]" />
        </button>
      )}
    </div>
  );
}
