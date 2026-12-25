import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  ChevronRight,
  Clock,
  Newspaper,
  Search,
  X,
} from '../components/common/icons';
import FilterTabsBar, { buildUniqueCategories } from '../components/common/FilterTabsBar';
import SmartLink from '../components/common/SmartLink';
import {
  getPublishedBlogs,
  isCricketRelatedBlog,
  peekContentCache,
} from '../services/contentService';
import { formatAccurateRelativeTime } from '../lib/cricketUtils';
import type { Blog } from '../types';

const FALLBACK_BLOG_IMAGE =
  'https://images.unsplash.com/photo-1540747913346-19e32dc3e97e?q=80&w=720&auto=format&fit=crop';

export type NewsArchiveMode = 'cricket' | 'all';

interface NewsArchivePageProps {
  mode: NewsArchiveMode;
}

function formatBlogDate(dateStr?: string | null): string {
  if (!dateStr) return 'Recent';
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return 'Recent';
  return parsed.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatRelativeOrShortDate(dateStr?: string | null): string {
  return formatAccurateRelativeTime(dateStr);
}

export default function NewsArchivePage({ mode }: NewsArchivePageProps) {
  const isCricketOnly = mode === 'cricket';
  const allLabel = isCricketOnly ? 'All Cricket' : 'All Stories';

  const [blogs, setBlogs] = useState<Blog[]>(
    () => peekContentCache<Blog[]>('published_blogs') || []
  );
  const [loading, setLoading] = useState(() => blogs.length === 0);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<string>(allLabel);
  const [, setTimeTick] = useState(0);

  // Periodically refresh relative publication time labels (Issue 31)
  useEffect(() => {
    const bump = () => setTimeTick((t) => t + 1);
    const interval = setInterval(bump, 60_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') bump();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const loadBlogs = useCallback(() => {
    void getPublishedBlogs()
      .then((data) => {
        setBlogs(data || []);
      })
      .catch((err) => {
        console.warn('NewsArchivePage fetch error:', err);
      })
      .finally(() => {
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    loadBlogs();

    const handleUpdate = () => loadBlogs();
    window.addEventListener('storage', handleUpdate);
    window.addEventListener('bigx_content_updated', handleUpdate);
    return () => {
      window.removeEventListener('storage', handleUpdate);
      window.removeEventListener('bigx_content_updated', handleUpdate);
    };
  }, [loadBlogs]);

  const scopedBlogs = useMemo(() => {
    if (!isCricketOnly) return blogs;
    return blogs.filter(isCricketRelatedBlog);
  }, [blogs, isCricketOnly]);

  const categories = useMemo(
    () =>
      buildUniqueCategories(
        allLabel,
        scopedBlogs.map((b) => b.category)
      ),
    [allLabel, scopedBlogs]
  );

  const effectiveCategory = useMemo(
    () =>
      categories.find((c) => c.toLowerCase() === activeCategory.toLowerCase()) || allLabel,
    [categories, activeCategory, allLabel]
  );

  const filteredBlogs = useMemo(() => {
    const tokens = searchQuery
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);

    return scopedBlogs.filter((blog) => {
      if (effectiveCategory !== allLabel) {
        if ((blog.category || '').trim().toLowerCase() !== effectiveCategory.toLowerCase()) {
          return false;
        }
      }

      if (tokens.length > 0) {
        const haystack =
          `${blog.title || ''} ${blog.description || ''} ${blog.category || ''}`.toLowerCase();
        return tokens.every((tok) => haystack.includes(tok));
      }

      return true;
    });
  }, [scopedBlogs, effectiveCategory, allLabel, searchQuery]);

  const hasActiveFilter = effectiveCategory !== allLabel || searchQuery.trim().length > 0;

  // Editorial magazine split when browsing the full unfiltered feed
  const showEditorialSplit = !hasActiveFilter && filteredBlogs.length >= 3;
  const leadStory = showEditorialSplit ? filteredBlogs[0] : null;
  const sideHeadlines = showEditorialSplit ? filteredBlogs.slice(1, 7) : [];
  const remainingStories = showEditorialSplit ? filteredBlogs.slice(7) : filteredBlogs;

  const resetFilters = () => {
    setSearchQuery('');
    setActiveCategory(allLabel);
  };

  return (
    <div className="min-h-screen bg-[#f4f6f9] select-none pb-10">
      {/* Clean Compact Editorial Masthead */}
      <header className="bg-white border-b border-gray-200/90 shadow-2xs">
        <div className="max-w-[1480px] mx-auto px-3 sm:px-5 lg:px-6">
          {/* Row 1: Breadcrumb + Title on Left, Mode Switch + Search on Right */}
          <div className="py-3 sm:py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="min-w-0">
              <nav
                aria-label="Breadcrumb"
                className="flex items-center gap-1 text-[10.5px] font-semibold text-gray-400 mb-1"
              >
                <Link to="/" className="hover:text-red-600 transition-colors">
                  Home
                </Link>
                <ChevronRight className="w-3 h-3 text-gray-300" />
                <span className="text-gray-600">
                  {isCricketOnly ? 'Cricket News' : 'Latest Blogs & News'}
                </span>
              </nav>

              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl sm:text-2xl font-black tracking-tight text-gray-950 leading-none">
                  {isCricketOnly ? 'Cricket' : 'Latest Blogs'}{' '}
                  <span className="text-red-600">{isCricketOnly ? 'News' : '& News'}</span>
                </h1>
                <span className="inline-flex items-center px-2 py-0.5 rounded bg-gray-100 text-gray-600 border border-gray-200/80 text-[10px] font-bold uppercase tracking-wider tabular-nums leading-none">
                  {scopedBlogs.length} {scopedBlogs.length === 1 ? 'Story' : 'Stories'}
                </span>
              </div>
            </div>

            <div className="flex items-center lg:shrink-0">
              {/* Sleek Search Input */}
              <div className="relative w-full sm:w-72 lg:w-80">
                <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={
                    isCricketOnly
                      ? 'Search cricket news...'
                      : 'Search headlines, sports...'
                  }
                  aria-label={isCricketOnly ? 'Search cricket news' : 'Search blogs and news'}
                  className="w-full h-9 pl-8 pr-8 rounded-md bg-gray-50 focus:bg-white border border-gray-200 focus:border-red-500 text-xs text-gray-900 placeholder:text-gray-400 outline-none transition"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-gray-400 hover:text-gray-700 hover:bg-gray-100 cursor-pointer transition"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Row 2: Wide Filter Pills */}
          <div className="py-2 border-t border-gray-100 flex items-center gap-2">
            <FilterTabsBar
              categories={categories}
              activeCategory={effectiveCategory}
              onSelect={setActiveCategory}
              fullWidth
            />

            {hasActiveFilter && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 px-2.5 h-8 rounded-md bg-red-50 hover:bg-red-100 text-red-700 border border-red-200/70 text-[11px] font-bold cursor-pointer transition shrink-0"
              >
                <X className="w-3 h-3" />
                <span>Reset</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Editorial Workspace */}
      <main className="max-w-[1480px] mx-auto px-3 sm:px-5 lg:px-6 pt-4 space-y-5">
        {loading ? (
          <div className="space-y-5 animate-pulse">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-7 bg-white rounded-md border border-gray-200 overflow-hidden">
                <div className="h-[240px] sm:h-[290px] bg-gray-200" />
                <div className="p-4 space-y-2">
                  <div className="h-3 w-20 bg-gray-200 rounded" />
                  <div className="h-5 w-4/5 bg-gray-200 rounded" />
                  <div className="h-3 w-full bg-gray-100 rounded" />
                </div>
              </div>
              <div className="lg:col-span-5 bg-white rounded-md border border-gray-200 p-3.5 space-y-3">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="flex items-center gap-3">
                    <div className="w-6 h-5 bg-gray-100 rounded shrink-0" />
                    <div className="flex-1 space-y-1.5">
                      <div className="h-3 w-3/4 bg-gray-200 rounded" />
                      <div className="h-2.5 w-1/3 bg-gray-100 rounded" />
                    </div>
                    <div className="w-20 h-14 bg-gray-200 rounded shrink-0" />
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : filteredBlogs.length === 0 ? (
          <div className="py-14 px-4 text-center bg-white rounded-md border border-dashed border-gray-300 shadow-2xs">
            <div className="w-11 h-11 rounded-md bg-gray-100 flex items-center justify-center mx-auto mb-3">
              <Newspaper className="w-5 h-5 text-gray-500" />
            </div>
            <h2 className="text-sm sm:text-base font-extrabold text-gray-900">
              {searchQuery.trim()
                ? `No stories found for "${searchQuery.trim()}"`
                : `No stories in ${effectiveCategory}`}
            </h2>
            <p className="text-xs text-gray-500 mt-1 max-w-sm mx-auto">
              Try searching with a different keyword or view all available articles.
            </p>
            {hasActiveFilter && (
              <button
                type="button"
                onClick={resetFilters}
                className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-gray-900 hover:bg-red-600 text-white text-xs font-bold cursor-pointer transition"
              >
                <span>View {allLabel}</span>
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Editorial Magazine Top Section: Lead Story + Ranked Latest Headlines */}
            {showEditorialSplit && leadStory && (
              <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
                {/* Lead Story (6 Cols, Natural 16:9 Aspect — Zero Forced Crop/Zoom) */}
                <article className="lg:col-span-6 bg-white rounded-md border border-gray-200/90 hover:border-gray-300 shadow-2xs hover:shadow-sm transition-[border-color,box-shadow] overflow-hidden flex flex-col group">
                  <SmartLink
                    href={leadStory.original_url}
                    aria-label={leadStory.title}
                    className="relative block aspect-[16/9] bg-slate-900 overflow-hidden"
                  >
                    <img
                      src={leadStory.thumbnail_url || FALLBACK_BLOG_IMAGE}
                      alt={leadStory.title}
                      width={820}
                      height={461}
                      fetchPriority="high"
                      decoding="async"
                      className="w-full h-full object-cover object-top"
                      onError={(e) => {
                        (e.target as HTMLImageElement).src = FALLBACK_BLOG_IMAGE;
                      }}
                    />
                  </SmartLink>

                  <div className="p-3.5 sm:p-4 flex-1 flex flex-col justify-between bg-white">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 mb-1.5">
                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-red-600 text-white text-[9.5px] font-extrabold uppercase tracking-wider">
                          <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                          Top Story
                        </span>
                        {leadStory.category && (
                          <span className="text-[10px] font-extrabold uppercase tracking-wider text-red-600">
                            {leadStory.category}
                          </span>
                        )}
                      </div>

                      <h2 className="text-base sm:text-lg font-extrabold text-gray-950 leading-snug line-clamp-2 group-hover:text-red-600 transition-colors">
                        <SmartLink href={leadStory.original_url} className="focus:outline-none">
                          {leadStory.title}
                        </SmartLink>
                      </h2>
                      {leadStory.description &&
                        leadStory.description.trim() !== leadStory.title.trim() && (
                          <p className="text-xs sm:text-[13px] text-gray-600 mt-1.5 line-clamp-2 leading-relaxed">
                            {leadStory.description}
                          </p>
                        )}
                    </div>

                    <div className="mt-3 pt-2.5 border-t border-gray-100 flex items-center justify-between text-xs">
                      <div className="flex items-center gap-1.5 text-gray-500 font-medium">
                        <Clock className="w-3.5 h-3.5 text-red-600 shrink-0" />
                        <span>{formatBlogDate(leadStory.published_at)}</span>
                        <span className="text-gray-300">•</span>
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                          Big X News
                        </span>
                      </div>

                      <SmartLink
                        href={leadStory.original_url}
                        className="inline-flex items-center gap-1 text-red-600 hover:text-red-700 font-bold group/btn"
                      >
                        <span>Read Full Story</span>
                        <ArrowRight className="w-3.5 h-3.5 group-hover/btn:translate-x-0.5 transition-transform" />
                      </SmartLink>
                    </div>
                  </div>
                </article>

                {/* Latest Headlines Ranked List (6 Cols) */}
                <aside className="lg:col-span-6 bg-white rounded-md border border-gray-200/90 shadow-2xs flex flex-col overflow-hidden">
                  <div className="px-4 py-2.5 bg-gray-50/90 border-b border-gray-200/80 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-red-600" aria-hidden="true" />
                      <h2 className="text-xs font-extrabold uppercase tracking-[0.06em] text-gray-900">
                        Latest Headlines
                      </h2>
                    </div>
                    <span className="text-[10.5px] font-semibold text-gray-500 uppercase tracking-wider">
                      {isCricketOnly ? 'Cricket Desk' : 'Top Picks'}
                    </span>
                  </div>

                  <div className="divide-y divide-gray-100 flex-1 flex flex-col">
                    {sideHeadlines.map((story, idx) => (
                      <article
                        key={story.id}
                        className="flex-1 flex items-center gap-3 px-3.5 py-2 sm:py-2.5 hover:bg-gray-50/80 transition-colors group"
                      >
                        <span className="text-base font-black text-gray-200 group-hover:text-red-200 tabular-nums leading-none w-5 shrink-0 transition-colors">
                          0{idx + 1}
                        </span>

                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-1.5 text-[10px]">
                            {story.category && (
                              <span className="font-extrabold uppercase tracking-wider text-red-600 truncate max-w-[160px]">
                                {story.category}
                              </span>
                            )}
                            {story.category && <span className="text-gray-300">•</span>}
                            <span className="text-gray-500 font-medium shrink-0">
                              {formatRelativeOrShortDate(story.published_at)}
                            </span>
                          </div>

                          <h3 className="text-xs sm:text-[13px] font-bold text-gray-900 leading-snug line-clamp-2 group-hover:text-red-600 transition-colors">
                            <SmartLink href={story.original_url} className="focus:outline-none">
                              {story.title}
                            </SmartLink>
                          </h3>
                        </div>

                        <SmartLink
                          href={story.original_url}
                          aria-label={story.title}
                          className="w-24 sm:w-28 md:w-32 aspect-[16/9] rounded overflow-hidden bg-gray-900 shrink-0 border border-gray-200/80"
                        >
                          <img
                            src={story.thumbnail_url || FALLBACK_BLOG_IMAGE}
                            alt={story.title}
                            width={128}
                            height={72}
                            loading="lazy"
                            decoding="async"
                            className="w-full h-full object-cover object-top"
                            onError={(e) => {
                              (e.target as HTMLImageElement).src = FALLBACK_BLOG_IMAGE;
                            }}
                          />
                        </SmartLink>
                      </article>
                    ))}
                  </div>
                </aside>
              </section>
            )}

            {/* Compact Stories Section */}
            {remainingStories.length > 0 && (
              <section className="space-y-3">
                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="w-1 h-4 rounded-full bg-red-600" aria-hidden="true" />
                    <h2 className="text-sm sm:text-base font-extrabold text-gray-950 tracking-tight">
                      {hasActiveFilter
                        ? searchQuery.trim()
                          ? `Results for "${searchQuery.trim()}"`
                          : effectiveCategory
                        : showEditorialSplit
                        ? 'More Stories'
                        : isCricketOnly
                        ? 'All Cricket Stories'
                        : 'All Stories'}
                    </h2>
                  </div>
                  <div className="h-px bg-gray-200 flex-1" />
                  <span className="text-[11px] font-bold text-gray-500 tabular-nums shrink-0">
                    {remainingStories.length} {remainingStories.length === 1 ? 'story' : 'stories'}
                  </span>
                </div>

                {/* Compact Editorial Cards (Horizontal List on Mobile, 5-Col Grid on XL Desktop) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
                  {remainingStories.map((blog) => (
                    <article
                      key={blog.id}
                      className="bg-white rounded-md border border-gray-200/90 hover:border-gray-300 shadow-2xs hover:shadow-sm transition-[border-color,box-shadow] duration-200 flex flex-row sm:flex-col group overflow-hidden"
                    >
                      <SmartLink
                        href={blog.original_url}
                        aria-label={blog.title}
                        className="relative block w-32 sm:w-full aspect-[16/9] bg-gray-900 overflow-hidden shrink-0"
                      >
                        <img
                          src={blog.thumbnail_url || FALLBACK_BLOG_IMAGE}
                          alt={blog.title}
                          width={280}
                          height={158}
                          loading="lazy"
                          decoding="async"
                          className="w-full h-full object-cover object-top"
                          onError={(e) => {
                            (e.target as HTMLImageElement).src = FALLBACK_BLOG_IMAGE;
                          }}
                        />
                      </SmartLink>

                      <div className="p-2.5 sm:p-3 flex-1 flex flex-col justify-between min-w-0 bg-white">
                        <div>
                          <div className="flex items-center justify-between gap-2 text-[9.5px] mb-1">
                            {blog.category ? (
                              <span className="font-extrabold uppercase tracking-wider text-red-600 truncate">
                                {blog.category}
                              </span>
                            ) : (
                              <span className="font-extrabold uppercase tracking-wider text-gray-500">
                                News
                              </span>
                            )}
                            <span className="text-gray-400 font-medium shrink-0">
                              {formatRelativeOrShortDate(blog.published_at)}
                            </span>
                          </div>

                          <h3 className="font-bold text-gray-900 text-xs sm:text-[13px] leading-snug line-clamp-2 group-hover:text-red-600 transition-colors">
                            <SmartLink href={blog.original_url} className="focus:outline-none">
                              {blog.title}
                            </SmartLink>
                          </h3>

                          {blog.description && blog.description.trim() !== blog.title.trim() && (
                            <p className="hidden sm:line-clamp-1 text-gray-500 text-[11px] mt-1">
                              {blog.description}
                            </p>
                          )}
                        </div>

                        <div className="mt-2 pt-1.5 border-t border-gray-100 flex items-center justify-between text-[10px]">
                          <span className="font-semibold text-gray-400 uppercase tracking-wider">
                            Big X News
                          </span>

                          <SmartLink
                            href={blog.original_url}
                            className="text-gray-700 group-hover:text-red-600 font-bold inline-flex items-center gap-0.5 transition-colors"
                          >
                            <span>Read</span>
                            <ArrowRight className="w-2.5 h-2.5" />
                          </SmartLink>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}
