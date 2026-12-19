import { useState, useRef, useEffect, useMemo } from 'react';
import { getActiveTournaments, getStorageUrl, peekContentCache } from '../../services/contentService';
import CarouselControls, { useHorizontalOverflow } from '../common/CarouselControls';
import FilterTabsBar, { buildUniqueCategories } from '../common/FilterTabsBar';
import SmartLink from '../common/SmartLink';
import { sanitizeHref } from '../../lib/validation';
import type { Tournament } from '../../types';

interface PopularCard {
  id: string | number;
  title: string;
  image: string;
  url: string;
  category?: string;
}

const resolveTournamentImage = (imagePath?: string): string => {
  const trimmed = imagePath?.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('http') || trimmed.startsWith('/')) {
    return trimmed;
  }
  return getStorageUrl('tournaments', trimmed);
};

export default function PopularTournaments() {
  const [dbTournaments, setDbTournaments] = useState<Tournament[]>(
    () => peekContentCache<Tournament[]>('active_tournaments') || []
  );
  const [loading, setLoading] = useState(() => dbTournaments.length === 0);
  const [activeCategory, setActiveCategory] = useState<string>('All');
  const scrollRef = useRef<HTMLDivElement>(null);

  const fetchTournaments = () => {
    getActiveTournaments()
      .then((data) => {
        setDbTournaments(data || []);
      })
      .catch((err) => {
        console.warn('PopularTournaments fetch error:', err);
      })
      .finally(() => {
        setLoading(false);
      });
  };

  useEffect(() => {
    fetchTournaments();

    const handleUpdate = () => fetchTournaments();
    window.addEventListener('storage', handleUpdate);
    window.addEventListener('bigx_content_updated', handleUpdate);
    return () => {
      window.removeEventListener('storage', handleUpdate);
      window.removeEventListener('bigx_content_updated', handleUpdate);
    };
  }, []);

  const scroll = (direction: 'left' | 'right') => {
    if (!scrollRef.current) return;
    const offset = direction === 'left' ? -220 : 220;
    scrollRef.current.scrollBy({ left: offset, behavior: 'smooth' });
  };

  // Build tournament cards strictly from database records (no manual fallback posters)
  const allCards = useMemo<PopularCard[]>(() => {
    return dbTournaments
      .map((t) => ({
        id: t.id,
        title: t.title,
        image: resolveTournamentImage(t.image_path),
        url: sanitizeHref(t.redirect_url, '/sports/cricket'),
        category: t.category || 'Cricket',
      }))
      .filter((card) => Boolean(card.image));
  }, [dbTournaments]);

  // Derive unique categories dynamically (case-insensitive dedup)
  const categories = useMemo(() => {
    return buildUniqueCategories(
      'All',
      allCards.map((c) => c.category)
    );
  }, [allCards]);

  // Filter cards based on selected filter
  const filteredCards = useMemo(() => {
    if (activeCategory === 'All') return allCards;
    return allCards.filter(
      (c) => (c.category || 'Cricket').toLowerCase() === activeCategory.toLowerCase()
    );
  }, [allCards, activeCategory]);

  const hasOverflow = useHorizontalOverflow(
    scrollRef,
    `${activeCategory}-${filteredCards.length}-${loading}`
  );

  const handleCategoryChange = (category: string) => {
    setActiveCategory(category);
    if (scrollRef.current) {
      scrollRef.current.scrollTo({ left: 0, behavior: 'smooth' });
    }
  };

  return (
    <section className="py-6 sm:py-7 bg-white select-none border-t border-gray-100">
      <div className="max-w-[1480px] mx-auto px-3 sm:px-5 lg:px-6">
        {/* Section Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3 mb-4">
          <div>
            <h2 className="text-lg sm:text-2xl font-extrabold text-gray-900 tracking-tight">
              Popular <span className="text-red-600">Tournaments</span>
            </h2>
            <p className="text-gray-500 text-xs sm:text-[13px] mt-0.5">
              Explore major international tournaments, leagues and series
            </p>
          </div>

          {/* Filter Tabs (bounded width with horizontal scroll on overflow) */}
          {loading ? (
            <div className="inline-flex items-center gap-1 bg-gray-100/90 p-1 rounded-md border border-gray-200/80 self-start sm:self-auto max-w-full" aria-hidden="true">
              <span className="px-2.5 sm:px-3 py-1 rounded-[4px] text-[11px] font-bold bg-gray-200/90 text-transparent select-none">All</span>
              <span className="px-2.5 sm:px-3 py-1 rounded-[4px] text-[11px] font-bold bg-gray-200/70 text-transparent select-none">T20 Leagues</span>
              <span className="px-2.5 sm:px-3 py-1 rounded-[4px] text-[11px] font-bold bg-gray-200/70 text-transparent select-none">ICC Tournaments</span>
            </div>
          ) : (
            <FilterTabsBar
              categories={categories}
              activeCategory={activeCategory}
              onSelect={handleCategoryChange}
            />
          )}
        </div>

        {/* Compact Horizontal Tournament Posters Carousel */}
        <div className="relative group">
          {/* Posters Scroll Track */}
          {loading ? (
            <div className="flex items-center gap-2.5 sm:gap-3.5 overflow-hidden py-1 px-0.5 select-none">
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <div
                  key={i}
                  className="flex-shrink-0 w-[170px] sm:w-[195px] md:w-[210px] aspect-[2.05/1] rounded-md overflow-hidden border border-gray-200/90 bg-gray-100 shadow-xs animate-pulse"
                >
                  <div className="w-full h-full bg-gradient-to-r from-gray-200 via-gray-100 to-gray-200" />
                </div>
              ))}
            </div>
          ) : filteredCards.length === 0 ? (
            <div className="py-6 text-center bg-gray-50 rounded-md border border-dashed border-gray-200">
              <p className="text-gray-500 text-xs sm:text-sm">
                {allCards.length === 0
                  ? 'No tournaments added yet.'
                  : `No tournaments found for ${activeCategory}.`}
              </p>
            </div>
          ) : (
            <div
              ref={scrollRef}
              className="flex items-center gap-2.5 sm:gap-3.5 overflow-x-auto scrollbar-hide py-1 px-0.5 scroll-smooth"
            >
              {filteredCards.map((card) => {
                const cardClassName =
                  'flex-shrink-0 w-[170px] sm:w-[195px] md:w-[210px] aspect-[2.05/1] rounded-md overflow-hidden shadow-xs hover:shadow-md transition-shadow duration-200 border border-gray-200/90 bg-white group block relative';

                return (
                  <SmartLink key={card.id} href={card.url} className={cardClassName}>
                    <img
                      src={card.image}
                      alt={card.title}
                      width={210}
                      height={102}
                      className="w-full h-full object-cover"
                      loading="lazy"
                      decoding="async"
                    />
                  </SmartLink>
                );
              })}
            </div>
          )}
        </div>

        {/* Left/Right Scroll Arrows (only when overflowing) */}
        <CarouselControls
          hasOverflow={hasOverflow}
          onPrev={() => scroll('left')}
          onNext={() => scroll('right')}
          prevLabel="Previous tournament"
          nextLabel="Next tournament"
        />
      </div>
    </section>
  );
}
