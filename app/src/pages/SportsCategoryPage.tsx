import { useEffect, useMemo, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
  ArrowLeft,
  AlertCircle,
  ExternalLink,
  Calendar,
  Newspaper,
  Video as VideoIcon,
  Trophy,
} from '../components/common/icons';
import { getPublishedBlogsByCategory, getActiveVideosByCategory } from '../services/contentService';
import {
  getAllMatches,
  getCompetitions,
  getCompetitionMatches,
} from '../services/cricketApi';
import MatchScoreCard from '../components/common/MatchScoreCard';
import PageHeroHeader from '../components/common/PageHeroHeader';
import YouTubePlayLogo from '../components/common/YouTubePlayLogo';
import SmartLink from '../components/common/SmartLink';
import { normalizeBblSeasonLabel } from '../lib/cricketUtils';
import type { Blog, Video } from '../types';

const CRICKET_MATCH_SLUGS = new Set(['cricket', 'ipl', 'international', 'bbl']);

function formatCategoryDisplayName(slug?: string): string {
  if (!slug) return 'Sports';
  const upperMap: Record<string, string> = {
    ipl: 'IPL',
    bbl: 'BBL 2026–27',
  };
  if (upperMap[slug.toLowerCase()]) return upperMap[slug.toLowerCase()];
  return slug
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function matchBelongsToCategory(match: any, slug: string): boolean {
  const s = slug.toLowerCase();
  if (s === 'cricket') return true;
  const comp = `${match?.competition?.title || ''} ${match?.title || ''}`;
  if (s === 'ipl') return /\bindian premier league\b|\bipl\b/i.test(comp) && !/\bwomen|\bwpl\b/i.test(comp);
  if (s === 'bbl') return /\bbig bash\b|\bbbl\b/i.test(comp) && !/\bwomen|\bwbbl\b/i.test(comp);
  if (s === 'international') {
    const cat = String(match?.competition?.category || '').toLowerCase();
    return cat === 'international' || cat === 'women' || /tour of|world cup|champions trophy|asia cup/i.test(comp);
  }
  return false;
}

const TOURNAMENT_COMP_FILTERS: Record<string, { include: RegExp; exclude?: RegExp }> = {
  bbl: { include: /\bbig bash\b|\bbbl\b/i, exclude: /\bwomen|\bwbbl\b/i },
  ipl: { include: /\bindian premier league\b|\bipl\b/i, exclude: /\bwomen|\bwpl\b/i },
};

async function fetchTournamentSlugMatches(cleanSlug: string): Promise<any[]> {
  const matcher = TOURNAMENT_COMP_FILTERS[cleanSlug];
  if (!matcher) return [];

  const statuses: Array<'live' | 'fixture' | 'result'> = ['live', 'fixture', 'result'];
  for (const status of statuses) {
    try {
      const compsRes = await getCompetitions(status, 1, 50);
      const items = compsRes?.items || [];
      const targetComp =
        items.find(
          (c) =>
            matcher.include.test(`${c.title || ''} ${c.abbr || ''}`) &&
            !(matcher.exclude && matcher.exclude.test(`${c.title || ''} ${c.abbr || ''}`))
        ) || items.find((c) => matcher.include.test(`${c.title || ''} ${c.abbr || ''}`));

      if (targetComp?.cid) {
        const compMatchesRes = await getCompetitionMatches(targetComp.cid, 1, 50);
        if (Array.isArray(compMatchesRes?.items) && compMatchesRes.items.length > 0) {
          return compMatchesRes.items;
        }
      }
    } catch {
      // Try next competition status
    }
  }
  return [];
}

export default function SportsCategoryPage() {
  const { slug } = useParams<{ slug: string }>();
  const [blogs, setBlogs] = useState<Blog[]>([]);
  const [videos, setVideos] = useState<Video[]>([]);
  const [matches, setMatches] = useState<any[]>([]);
  const [playingVideoId, setPlayingVideoId] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<'all' | 'matches' | 'blogs' | 'videos'>('all');
  const [matchStatusFilter, setMatchStatusFilter] = useState<'all' | 'live' | 'upcoming' | 'result'>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const sportName = formatCategoryDisplayName(slug);

  useEffect(() => {
    if (!slug) return;
    setPlayingVideoId(null);
    setActiveSection('all');
    setMatchStatusFilter('all');

    async function fetchData() {
      setLoading(true);
      setError(null);
      try {
        const cleanSlug = slug!.toLowerCase();
        const promises: Promise<any>[] = [
          getPublishedBlogsByCategory(slug!),
          getActiveVideosByCategory(slug!),
        ];

        if (CRICKET_MATCH_SLUGS.has(cleanSlug)) {
          promises.push(getAllMatches());
          if (TOURNAMENT_COMP_FILTERS[cleanSlug]) {
            promises.push(fetchTournamentSlugMatches(cleanSlug));
          }
        }

        const results = await Promise.allSettled(promises);

        setBlogs(results[0].status === 'fulfilled' ? results[0].value || [] : []);
        setVideos(results[1].status === 'fulfilled' ? results[1].value || [] : []);

        const allRaw =
          results[2] && results[2].status === 'fulfilled' ? results[2].value?.items || [] : [];
        const compRaw =
          results[3] && results[3].status === 'fulfilled' && Array.isArray(results[3].value)
            ? results[3].value
            : [];

        const mergedById = new Map<number, any>();
        for (const m of [...allRaw.filter((item: any) => matchBelongsToCategory(item, cleanSlug)), ...compRaw]) {
          const id = Number(m?.match_id);
          if (!id) continue;
          if (!mergedById.has(id) || Number(m.status) === 3) {
            mergedById.set(id, m);
          }
        }
        setMatches(Array.from(mergedById.values()));
      } catch (err: any) {
        setError(err.message || 'Failed to load content');
      } finally {
        setLoading(false);
      }
    }

    fetchData();
  }, [slug]);

  const sortedMatches = useMemo(() => {
    const rank = (s: number) => (s === 3 ? 0 : s === 1 ? 1 : s === 2 ? 2 : 3);
    return [...matches].sort((a, b) => {
      const sa = Number(a.status);
      const sb = Number(b.status);
      const ra = rank(sa);
      const rb = rank(sb);
      if (ra !== rb) return ra - rb;
      const ta = Number(a.timestamp_start || 0);
      const tb = Number(b.timestamp_start || 0);
      if (sa === 1) return ta - tb; // Upcoming: soonest first
      if (sa === 2) return tb - ta; // Completed: most recent first
      return 0;
    });
  }, [matches]);

  const filteredMatches = useMemo(() => {
    if (matchStatusFilter === 'live') {
      return sortedMatches.filter((m) => Number(m.status) === 3 || Boolean(m.is_live));
    }
    if (matchStatusFilter === 'upcoming') {
      return sortedMatches.filter((m) => Number(m.status) === 1 || Boolean(m.is_upcoming));
    }
    if (matchStatusFilter === 'result') {
      return sortedMatches.filter((m) => Number(m.status) === 2);
    }
    return sortedMatches;
  }, [sortedMatches, matchStatusFilter]);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#f8fafc] py-5 sm:py-6 select-none">
        <div className="max-w-[1480px] mx-auto px-3 sm:px-5 lg:px-6 space-y-6 animate-pulse">
          <div className="h-32 sm:h-40 rounded-md bg-[#0f172a] border border-slate-800" />
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-36 bg-white rounded-md border border-gray-200" />
            ))}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-60 bg-white rounded-md border border-gray-200" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f8fafc] px-4">
        <div className="text-center max-w-md bg-white border border-gray-200 rounded-md p-8 shadow-xs">
          <AlertCircle className="w-11 h-11 text-red-600 mx-auto mb-3" />
          <h2 className="text-lg font-extrabold text-gray-900 mb-1.5">Unable to Load Section</h2>
          <p className="text-gray-500 text-xs sm:text-sm mb-5">{error}</p>
          <Link
            to="/"
            className="inline-flex items-center gap-2 bg-red-600 text-white px-5 py-2.5 rounded-md hover:bg-red-700 transition font-bold text-xs sm:text-sm"
          >
            <ArrowLeft className="w-4 h-4" /> Back to Home
          </Link>
        </div>
      </div>
    );
  }

  const hasContent = sortedMatches.length > 0 || blogs.length > 0 || videos.length > 0;
  const showMatches = sortedMatches.length > 0 && (activeSection === 'all' || activeSection === 'matches');
  const showBlogs = blogs.length > 0 && (activeSection === 'all' || activeSection === 'blogs');
  const showVideos = videos.length > 0 && (activeSection === 'all' || activeSection === 'videos');
  const isCricketSlug = CRICKET_MATCH_SLUGS.has((slug || '').toLowerCase());
  const liveCount = sortedMatches.filter((m) => Number(m.status) === 3 || Boolean(m.is_live)).length;
  const upcomingCount = sortedMatches.filter((m) => Number(m.status) === 1 || Boolean(m.is_upcoming)).length;
  const completedCount = sortedMatches.filter((m) => Number(m.status) === 2).length;
  const matchCountSummary =
    sortedMatches.length > 0
      ? `${sortedMatches.length} Matches (${[
          liveCount ? `${liveCount} Live` : '',
          upcomingCount ? `${upcomingCount} Upcoming` : '',
          completedCount ? `${completedCount} Completed` : '',
        ]
          .filter(Boolean)
          .join(' · ')})`
      : null;

  return (
    <div className="min-h-screen bg-[#f8fafc] py-5 sm:py-6">
      <div className="max-w-[1480px] mx-auto px-3 sm:px-5 lg:px-6 space-y-6">
        <PageHeroHeader
          badge={isCricketSlug ? `${sportName} Arena` : `${sportName} · Editorial Coverage`}
          title={normalizeBblSeasonLabel(sportName)}
          accentWord="Center"
          subtitle={
            isCricketSlug
              ? `Live scores, fixtures, match stories and video highlights curated for ${normalizeBblSeasonLabel(sportName)}.`
              : `Curated articles and video highlights for ${sportName}. Live score coverage is currently available for cricket.`
          }
          rightSlot={
            <div className="flex flex-wrap items-center gap-2">
              {matchCountSummary ? (
                <span className="px-3 py-1.5 rounded-md bg-white/10 border border-white/10 text-xs font-bold text-slate-200 font-numeric">
                  {matchCountSummary}
                </span>
              ) : isCricketSlug ? (
                <span className="px-3 py-1.5 rounded-md bg-white/10 border border-white/10 text-xs font-bold text-slate-200">
                  Fixtures not announced yet
                </span>
              ) : null}
              {blogs.length > 0 && (
                <span className="px-3 py-1.5 rounded-md bg-white/10 border border-white/10 text-xs font-bold text-slate-200 font-numeric">
                  {blogs.length} {blogs.length === 1 ? 'Story' : 'Stories'}
                </span>
              )}
              {videos.length > 0 && (
                <span className="px-3 py-1.5 rounded-md bg-white/10 border border-white/10 text-xs font-bold text-slate-200 font-numeric">
                  {videos.length} {videos.length === 1 ? 'Video' : 'Videos'}
                </span>
              )}
            </div>
          }
          bottomSlot={
            hasContent ? (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-hide">
                  {[
                    { id: 'all', label: 'All Coverage' },
                    ...(sortedMatches.length > 0 ? [{ id: 'matches', label: `Matches (${sortedMatches.length})` }] : []),
                    ...(blogs.length > 0 ? [{ id: 'blogs', label: `Articles (${blogs.length})` }] : []),
                    ...(videos.length > 0 ? [{ id: 'videos', label: `Videos (${videos.length})` }] : []),
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveSection(tab.id as any)}
                      className={`px-3 py-1.5 rounded-md text-xs font-bold transition whitespace-nowrap cursor-pointer shrink-0 ${
                        activeSection === tab.id
                          ? 'bg-red-600 text-white shadow-xs'
                          : 'bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {sortedMatches.length > 0 && (
                  <div className="inline-flex items-center gap-1 bg-white/10 p-1 rounded-md border border-white/10 overflow-x-auto scrollbar-hide self-start sm:self-auto shrink-0">
                    {[
                      { id: 'all', label: 'All', activeClass: 'bg-red-600 text-white shadow-xs' },
                      { id: 'live', label: 'Live', dot: true, activeClass: 'bg-[#0f7b3f] text-white shadow-xs' },
                      { id: 'upcoming', label: 'Upcoming', activeClass: 'bg-[#1e40af] text-white shadow-xs' },
                      { id: 'result', label: 'Result', activeClass: 'bg-slate-700 text-white shadow-xs' },
                    ].map((st) => {
                      const active = matchStatusFilter === st.id;
                      return (
                        <button
                          key={st.id}
                          type="button"
                          onClick={() => {
                            setMatchStatusFilter(st.id as any);
                            if (activeSection === 'blogs' || activeSection === 'videos') {
                              setActiveSection('matches');
                            }
                          }}
                          className={`px-3 py-1 rounded-[4px] text-xs font-bold transition whitespace-nowrap cursor-pointer inline-flex items-center gap-1.5 shrink-0 ${
                            active
                              ? st.activeClass
                              : 'text-slate-300 hover:text-white hover:bg-white/10'
                          }`}
                        >
                          {st.dot && (
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                active ? 'bg-white animate-pulse' : 'bg-emerald-400 animate-pulse'
                              }`}
                            />
                          )}
                          <span>{st.label}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : undefined
          }
        />

        {!hasContent && (
          <div className="bg-white rounded-md border border-gray-200 p-12 text-center shadow-2xs space-y-3">
            <div className="w-12 h-12 rounded-md bg-red-50 border border-red-100 flex items-center justify-center mx-auto">
              <Trophy className="w-6 h-6 text-red-600" />
            </div>
            <h2 className="text-base sm:text-lg font-extrabold text-gray-900">
              No live {sportName} coverage right now
            </h2>
            <p className="text-gray-500 text-xs sm:text-sm max-w-md mx-auto">
              Matches, breaking news, and highlights for {sportName} will appear here automatically once active.
            </p>
            <div className="pt-2 flex items-center justify-center gap-2.5">
              <Link
                to="/series"
                className="px-4 py-2 rounded-md bg-red-600 hover:bg-red-700 text-white text-xs font-bold transition"
              >
                Explore All Series
              </Link>
              <Link
                to="/"
                className="px-4 py-2 rounded-md bg-gray-100 hover:bg-gray-200 text-gray-800 text-xs font-bold transition"
              >
                Back to Home
              </Link>
            </div>
          </div>
        )}

        {/* Matches & Fixtures Grid */}
        {showMatches && (
          <section className="space-y-3.5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg sm:text-xl font-extrabold text-gray-900 flex items-center gap-2 tracking-tight">
                <Calendar className="w-4 h-4 text-red-600" />
                <span>Matches <span className="text-red-600">&amp; Fixtures</span></span>
              </h2>
            </div>

            {filteredMatches.length === 0 ? (
              <div className="bg-white border border-gray-200 rounded-md p-8 text-center space-y-2.5">
                <p className="text-sm font-bold text-gray-700 capitalize">
                  No {matchStatusFilter === 'all' ? '' : `${matchStatusFilter} `}matches right now
                </p>
                <button
                  type="button"
                  onClick={() => setMatchStatusFilter('all')}
                  className="px-3.5 py-1.5 rounded-md bg-gray-900 hover:bg-gray-800 text-white text-xs font-bold transition cursor-pointer"
                >
                  Show all matches
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredMatches.map((m) => (
                  <MatchScoreCard key={m.match_id} match={m} className="w-full" />
                ))}
              </div>
            )}
          </section>
        )}

        {/* Blogs Section */}
        {showBlogs && (
          <section className="space-y-3.5">
            <h2 className="text-lg sm:text-xl font-extrabold text-gray-900 flex items-center gap-2 tracking-tight">
              <Newspaper className="w-4 h-4 text-red-600" />
              <span>Latest <span className="text-red-600">Articles</span></span>
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3.5 sm:gap-4">
              {blogs.map((blog) => (
                <SmartLink
                  key={blog.id}
                  href={blog.original_url}
                  className="group bg-white rounded-md shadow-2xs border border-gray-200/90 hover:border-red-300 overflow-hidden hover:shadow-md transition-[box-shadow,border-color] duration-200 flex flex-col justify-between"
                >
                  <div>
                    <div className="relative aspect-[16/9] bg-slate-900 overflow-hidden">
                      {blog.thumbnail_url ? (
                        <img
                          src={blog.thumbnail_url}
                          alt={blog.title}
                          loading="lazy"
                          decoding="async"
                          className="w-full h-full object-cover object-top"
                        />
                      ) : (
                        <div className="w-full h-full bg-gradient-to-br from-[#0f172a] via-[#1e293b] to-red-900 flex items-center justify-center">
                          <span className="text-white/90 text-sm font-extrabold uppercase tracking-wider">
                            {sportName}
                          </span>
                        </div>
                      )}
                    </div>
                    <div className="p-3.5">
                      <h3 className="font-bold text-gray-900 text-xs sm:text-sm line-clamp-2 group-hover:text-red-600 transition-colors leading-snug">
                        {blog.title}
                      </h3>
                      {blog.description && (
                        <p className="text-xs text-gray-500 mt-1.5 line-clamp-2 leading-relaxed">
                          {blog.description}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="px-4 pb-3.5 pt-2 border-t border-gray-100 flex items-center justify-between text-xs text-red-600 font-bold">
                    <span>Read Full Story</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </div>
                </SmartLink>
              ))}
            </div>
          </section>
        )}

        {/* Videos Section */}
        {showVideos && (
          <section className="space-y-3.5">
            <h2 className="text-lg sm:text-xl font-extrabold text-gray-900 flex items-center gap-2 tracking-tight">
              <VideoIcon className="w-4 h-4 text-red-600" />
              <span>Video <span className="text-red-600">Highlights</span></span>
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5">
              {videos.map((video) => {
                const videoId = video.youtube_video_id;
                const isPlaying = playingVideoId === video.id;
                const thumbUrl =
                  video.thumbnail_url ||
                  (videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : '');

                return (
                  <div
                    key={video.id}
                    className="group bg-white rounded-md shadow-2xs border border-gray-200/90 hover:border-red-300 overflow-hidden hover:shadow-md transition-[box-shadow,border-color] duration-200 flex flex-col justify-between"
                  >
                    <div className="aspect-video overflow-hidden relative bg-slate-900">
                      {videoId && isPlaying ? (
                        <iframe
                          src={`https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1`}
                          title={video.title}
                          className="w-full h-full border-0"
                          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                          allowFullScreen
                        />
                      ) : videoId ? (
                        <button
                          type="button"
                          onClick={() => setPlayingVideoId(video.id)}
                          aria-label={`Play ${video.title}`}
                          className="relative w-full h-full block cursor-pointer"
                        >
                          <img
                            src={thumbUrl}
                            alt={video.title}
                            loading="lazy"
                            decoding="async"
                            className="w-full h-full object-cover object-top"
                          />
                          <div className="absolute inset-0 flex items-center justify-center bg-black/25 group-hover:bg-black/15 transition">
                            <YouTubePlayLogo className="w-10 h-7 drop-shadow-md" />
                          </div>
                        </button>
                      ) : (
                        <div className="w-full h-full bg-gradient-to-br from-[#0f172a] to-red-900 flex items-center justify-center">
                          <span className="text-white/80 text-sm font-bold">Video</span>
                        </div>
                      )}
                    </div>
                    <div className="p-3 flex-1 flex flex-col justify-between">
                      <div>
                        {video.category && (
                          <span className="inline-block mb-1 text-[9.5px] font-bold uppercase tracking-wider bg-red-600/10 text-red-600 border border-red-500/20 px-1.5 py-0.5 rounded">
                            {video.category}
                          </span>
                        )}
                        <h3 className="font-bold text-gray-900 text-xs sm:text-[13px] line-clamp-2 group-hover:text-red-600 transition-colors leading-snug">
                          {video.title}
                        </h3>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
